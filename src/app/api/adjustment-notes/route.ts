import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  adjustmentNotes,
  invoice,
  invoice_line,
  occupant,
  contract,
  space,
  building,
  property,
  auditLogs,
} from "@/db/schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_FINANCIAL_READ_ROLES } from "@/lib/rent-roll/permissions";
import {
  resolveWorkspaceDelegationScope,
  resolveScopedAccessTargets,
  resolvePropertyRightsForScope,
} from "@/lib/rent-roll/delegation-access";
import { eq, and, desc, sql, inArray } from "drizzle-orm";
import { formatDate } from "@/lib/rent-roll/billing/billing-calculator";
import { GST_REASON_CODES } from "@/lib/rent-roll/adjustment-reason-codes";

/**
 * S-42 Credit / Debit Notes API (§RR-BIL-08, Table 75)
 * GET /api/adjustment-notes - List all adjustment notes with parent invoice metadata
 * POST /api/adjustment-notes - Issue Credit / Debit Note with reverse GST and balance adjustment
 */
export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!hasAllowedRole(auth, RR_FINANCIAL_READ_ROLES)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const accessible = !auth.isSuperAdmin && scope.hasDelegatedAccess ? await resolveScopedAccessTargets(scope, false) : null;
    const { searchParams } = new URL(req.url);
    const invoiceId = searchParams.get("invoice_id");
    const noteType = searchParams.get("type"); // credit_note or debit_note
    const propertyId = searchParams.get("property_id");

    const orgCondition = auth.isSuperAdmin
      ? sql`1=1`
      : scope.authorizedOrgIds.length > 0
        ? inArray(adjustmentNotes.orgId, scope.authorizedOrgIds)
        : eq(adjustmentNotes.orgId, auth.orgId);

    const rawNotes = await db
      .select({
        id: adjustmentNotes.id,
        orgId: adjustmentNotes.orgId,
        invoiceId: adjustmentNotes.invoiceId,
        noteType: adjustmentNotes.noteType,
        noteNumber: adjustmentNotes.noteNumber,
        reason: adjustmentNotes.reason,
        amount: adjustmentNotes.amount,
        gstAmount: adjustmentNotes.gstAmount,
        totalAdjustment: adjustmentNotes.totalAdjustment,
        issuedDate: adjustmentNotes.issuedDate,
        status: adjustmentNotes.status,
        createdAt: adjustmentNotes.createdAt,
        invoiceNumber: invoice.invoice_number,
        invoiceDate: invoice.invoice_date,
        invoiceGrossTotal: invoice.gross_total,
        invoiceBalanceDue: invoice.balance_due,
        occupantId: invoice.occupant_id,
        contractId: invoice.contract_id,
        propertyId: sql<string | null>`COALESCE(${invoice.property_id}, ${property.id})`,
        occupantName: occupant.occupant_name,
        floorName: space.floor_name,
        spaceName: space.space_name,
      })
      .from(adjustmentNotes)
      .leftJoin(invoice, eq(adjustmentNotes.invoiceId, invoice.id))
      .leftJoin(contract, eq(invoice.contract_id, contract.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .leftJoin(occupant, eq(invoice.occupant_id, occupant.id))
      .where(orgCondition)
      .orderBy(desc(adjustmentNotes.createdAt));

    let filtered = rawNotes.filter((n) => {
      if (auth.isSuperAdmin) return true;
      if (scope.ownOrgId && n.orgId === scope.ownOrgId && !scope.hasDelegatedAccess) return true;
      if (accessible && n.contractId && accessible.contractIds.has(n.contractId)) return true;
      if (accessible && n.propertyId && accessible.propertyIds.has(n.propertyId)) return true;
      return scope.canAccessPropertyRecord({
        recordOrgId: n.orgId,
        propertyId: n.propertyId,
        occupantName: n.occupantName,
        floorName: n.floorName,
        spaceName: n.spaceName,
      });
    });

    if (invoiceId) {
      filtered = filtered.filter((n) => n.invoiceId === invoiceId);
    }
    if (noteType) {
      filtered = filtered.filter((n) => n.noteType === noteType);
    }
    if (propertyId && propertyId !== "all") {
      filtered = filtered.filter((n) => n.propertyId === propertyId);
    }

    return NextResponse.json({
      success: true,
      notes: filtered,
      count: filtered.length,
    });
  } catch (err: any) {
    console.error("GET /api/adjustment-notes error:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to fetch adjustment notes" },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const ALLOWED_ADJUSTMENT_WRITE_ROLES = new Set([
      "owner",
      "org_admin",
      "owner_principal",
      "finance_manager",
      "finance_checker",
      "finance_controller",
      "finance",
      "super_admin",
    ]);
    if (!auth.isSuperAdmin && !ALLOWED_ADJUSTMENT_WRITE_ROLES.has(auth.role)) {
      return NextResponse.json(
        { error: "Forbidden: Only owners or authorized finance roles can issue credit or debit notes" },
        { status: 403 }
      );
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const body = await req.json().catch(() => ({}));

    const invoiceId = body.invoice_id || body.invoiceId;
    if (!invoiceId) {
      return NextResponse.json(
        { error: "Parent invoice ID (invoice_id) is required" },
        { status: 400 }
      );
    }

    const rawAmount = parseFloat(body.amount);
    if (isNaN(rawAmount) || rawAmount <= 0) {
      return NextResponse.json(
        { error: "A valid positive taxable adjustment amount is required" },
        { status: 400 }
      );
    }

    const noteType = body.note_type || body.noteType || "credit_note"; // credit_note or debit_note
    const isCredit = noteType === "credit_note";
    const reasonCode = body.reason || "04";
    const reasonLabel = GST_REASON_CODES[reasonCode] || reasonCode;
    const requestedGstRate =
      body.gst_rate !== undefined && body.gst_rate !== null && String(body.gst_rate).trim() !== ""
        ? parseFloat(String(body.gst_rate))
        : null;
    const requestedIssuedDateRaw = String(body.issued_date || body.issuedDate || "").trim();
    if (requestedIssuedDateRaw && !/^\d{4}-\d{2}-\d{2}$/.test(requestedIssuedDateRaw)) {
      return NextResponse.json(
        { error: "Invalid issued_date format. Use YYYY-MM-DD." },
        { status: 400 }
      );
    }

    // 1. Fetch parent invoice strictly within authorized orgs / delegated properties
    const [origInvoice] = await db
      .select()
      .from(invoice)
      .where(
        and(
          sql`(${invoice.id}::text = ${invoiceId} OR ${invoice.invoice_number} = ${invoiceId})`,
          auth.isSuperAdmin
            ? sql`1=1`
            : scope.authorizedOrgIds.length > 0
              ? inArray(invoice.org_id, scope.authorizedOrgIds)
              : eq(invoice.org_id, auth.orgId)
        )
      )
      .limit(1);

    if (!origInvoice) {
      return NextResponse.json(
        { error: "Parent invoice not found" },
        { status: 404 }
      );
    }

    if (!auth.isSuperAdmin && scope.hasDelegatedAccess && !(scope.ownOrgId && origInvoice.org_id === scope.ownOrgId)) {
      const accessible = await resolveScopedAccessTargets(scope, false);
      const allowed = origInvoice.contract_id
        ? accessible.contractIds.has(origInvoice.contract_id)
        : Boolean(origInvoice.property_id && accessible.propertyIds.has(origInvoice.property_id));
      if (!allowed) {
        return NextResponse.json({ error: "Forbidden: Invoice access denied" }, { status: 403 });
      }
    }

    let resolvedPropId = origInvoice.property_id || null;
    if (!resolvedPropId && origInvoice.contract_id) {
      const [cProp] = await db
        .select({ property_id: building.property_id })
        .from(contract)
        .leftJoin(space, eq(contract.space_id, space.id))
        .leftJoin(building, eq(space.building_id, building.id))
        .where(eq(contract.id, origInvoice.contract_id))
        .limit(1);
      resolvedPropId = cProp?.property_id || null;
    }

    const pmRights = resolvePropertyRightsForScope(scope, {
      propertyId: resolvedPropId,
      recordOrgId: origInvoice.org_id,
      isSuperAdmin: auth.isSuperAdmin,
    });

    if (pmRights && isCredit) {
      if (pmRights.concessionLimit <= 0) {
        return NextResponse.json(
          { error: "Restricted: Rent concessions & credit notes are disabled (0% authority) by the Property Owner." },
          { status: 403 }
        );
      }
      const invoiceBasis = Math.max(
        Number(origInvoice.subtotal || 0),
        Number(origInvoice.base_rent || 0),
        Number(origInvoice.gross_total || 0)
      );
      if (invoiceBasis > 0) {
        const discountPct = (rawAmount / invoiceBasis) * 100;
        if (discountPct > pmRights.concessionLimit + 0.0001) {
          return NextResponse.json(
            {
              error: `Concession (${discountPct.toFixed(1)}%) exceeds your delegated maximum rent discount limit of ${pmRights.concessionLimit}%. Owner confirmation required.`,
            },
            { status: 403 }
          );
        }
      }
    }

    // 2. Derive GST rate from parent invoice (reject mismatched caller gst_rate)
    const invoiceGstRate = parseFloat(String(origInvoice.gst_rate ?? "0"));
    if (requestedGstRate !== null && (!Number.isFinite(requestedGstRate) || Math.abs(requestedGstRate - invoiceGstRate) > 0.01)) {
      return NextResponse.json(
        {
          error: `GST rate (${requestedGstRate}%) must match parent invoice GST rate (${invoiceGstRate}%).`,
        },
        { status: 400 }
      );
    }
    const gstRate = Number.isFinite(invoiceGstRate) && invoiceGstRate >= 0 ? invoiceGstRate : 0;
    const baseAmount = rawAmount;
    const gstAmount = Math.round(((baseAmount * gstRate) / 100) * 100) / 100;
    const totalAdjustment = Math.round((baseAmount + gstAmount) * 100) / 100;

    // 3. Generate sequential note number
    const prefix = isCredit ? "CN" : "DN";
    const cleanInvNum = origInvoice.invoice_number.replace(/^(INV|CN|DN)-/, "");
    const randomSuffix = Math.floor(100 + Math.random() * 900);
    const noteNumber = `${prefix}-${cleanInvNum}-${randomSuffix}`;
    const todayStr = requestedIssuedDateRaw || formatDate(new Date());

    // Block adjustments on draft/cancelled/written_off invoices & prevent over-crediting
    if (["draft", "cancelled", "written_off"].includes(String(origInvoice.status || ""))) {
      return NextResponse.json(
        { error: `Cannot issue an adjustment note against a '${origInvoice.status}' invoice.` },
        { status: 400 }
      );
    }
    const currentBalanceCheck = parseFloat(origInvoice.balance_due || "0");
    if (isCredit && totalAdjustment > currentBalanceCheck + 0.01 && Number(origInvoice.amount_paid || 0) <= 0) {
      return NextResponse.json(
        { error: `Credit note total (₹${totalAdjustment.toFixed(2)}) exceeds open invoice balance (₹${currentBalanceCheck.toFixed(2)}).` },
        { status: 400 }
      );
    }

    // 4. Insert into adjustment_notes table under the parent invoice's owner org
    const [createdNote] = await db
      .insert(adjustmentNotes)
      .values({
        orgId: origInvoice.org_id || auth.orgId,
        invoiceId: origInvoice.id,
        noteType: noteType,
        noteNumber: noteNumber,
        reason: `${reasonCode}: ${reasonLabel}`,
        amount: baseAmount.toFixed(2),
        gstAmount: gstAmount.toFixed(2),
        totalAdjustment: totalAdjustment.toFixed(2),
        issuedDate: todayStr,
        status: "applied",
      })
      .returning();

    // 5. Update parent invoice balance accurately
    const currentBalance = currentBalanceCheck;
    let newBalance = currentBalance;
    if (isCredit) {
      newBalance = Math.max(0, Math.round((currentBalance - totalAdjustment) * 100) / 100);
    } else {
      newBalance = Math.round((currentBalance + totalAdjustment) * 100) / 100;
    }

    const paidSoFar = Number(origInvoice.amount_paid || 0);
    const newStatus =
      newBalance <= 0.01
        ? (paidSoFar > 0 ? "paid" : "cancelled")
        : !isCredit && origInvoice.status === "paid"
          ? "partially_paid"
          : origInvoice.status;

    await db
      .update(invoice)
      .set({
        balance_due: newBalance.toFixed(2),
        status: newStatus,
        updated_at: new Date(),
      })
      .where(eq(invoice.id, origInvoice.id));

    // 6. Insert corresponding note record in invoices table for ledger visibility
    const signedMultiplier = isCredit ? -1 : 1;
    await db.insert(invoice).values({
      org_id: origInvoice.org_id,
      client_account_id: origInvoice.client_account_id || null,
      contract_id: origInvoice.contract_id || null,
      occupant_id: origInvoice.occupant_id || null,
      property_id: origInvoice.property_id || null,
      invoice_number: noteNumber,
      fy_year: origInvoice.fy_year || null,
      invoice_date: todayStr,
      due_date: todayStr,
      period_start: origInvoice.period_start || null,
      period_end: origInvoice.period_end || null,
      base_rent: (signedMultiplier * baseAmount).toFixed(2),
      subtotal: (signedMultiplier * baseAmount).toFixed(2),
      gst_rate: gstRate.toFixed(2),
      gst_amount: (signedMultiplier * gstAmount).toFixed(2),
      gross_total: (signedMultiplier * totalAdjustment).toFixed(2),
      net_payable: (signedMultiplier * totalAdjustment).toFixed(2),
      amount_paid: "0.00",
      balance_due: "0.00",
      status: "issued",
      sent_at: new Date(),
    });

    // 7. Audit Log
    try {
      await db.insert(auditLogs).values({
        traceId: `NOTE-${noteNumber}-${Date.now()}`,
        module: "Rent Roll Credit / Debit Notes",
        action: `${isCredit ? "Credit Note" : "Debit Note"} ${noteNumber} issued against invoice ${origInvoice.invoice_number}. Base: ₹${baseAmount}, Reverse GST: ₹${gstAmount}, Total: ₹${totalAdjustment}. Reason: ${reasonLabel}`,
        ipAddress: req.headers.get("x-forwarded-for") || "127.0.0.1",
        severity: "info",
      });
    } catch (e) {
      // safe fallback
    }

    return NextResponse.json({
      success: true,
      note: createdNote,
      note_number: noteNumber,
      note_type: noteType,
      reason: reasonLabel,
      taxable_amount: baseAmount,
      reverse_gst: gstAmount,
      total_adjustment: totalAdjustment,
      parent_invoice_number: origInvoice.invoice_number,
      parent_invoice_previous_balance: currentBalance,
      parent_invoice_new_balance: newBalance,
      message: `${isCredit ? "Credit Note" : "Debit Note"} ${noteNumber} issued successfully for ₹${totalAdjustment.toLocaleString("en-IN")}`,
    });
  } catch (err: any) {
    console.error("POST /api/adjustment-notes error:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to create adjustment note" },
      { status: 500 }
    );
  }
}
