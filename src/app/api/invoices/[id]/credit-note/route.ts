import { isValidUuid } from "@/lib/rent-roll/uuid";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { invoice, invoice_line, auditLogs, adjustmentNotes, contract, space, building, property, occupant } from "@/db/schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  resolveWorkspaceDelegationScope,
  resolvePropertyRightsForScope,
} from "@/lib/rent-roll/delegation-access";
import { eq, and, sql, inArray } from "drizzle-orm";

/**
 * POST /api/invoices/[id]/credit-note — Issue Credit Note / Billing Adjustment (§RR-FIN-05, §S-12, §S-13)
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const ALLOWED_CN_ROLES = new Set([
      "owner",
      "org_admin",
      "owner_principal",
      "client_principal",
      "asset_manager",
      "property_manager",
      "finance_manager",
      "finance_checker",
      "finance_controller",
      "finance",
      "super_admin",
    ]);
    if (!auth.isSuperAdmin && !ALLOWED_CN_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Insufficient permissions to issue credit notes" }, { status: 403 });
    }
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const body = await req.json().catch(() => ({}));

    if (!body.reason) {
      return NextResponse.json({ error: "Reason for credit note is required." }, { status: 400 });
    }

    const creditAmount = parseFloat(body.amount);
    if (isNaN(creditAmount) || creditAmount <= 0) {
      return NextResponse.json({ error: "A valid positive credit amount is required." }, { status: 400 });
    }

    const scope = await resolveWorkspaceDelegationScope(auth);

    // 1. Fetch original invoice within authorized workspace / delegated scope
    const [origRow] = await db
      .select({
        inv: invoice,
        resolved_property_id: sql<string | null>`COALESCE(${invoice.property_id}, ${property.id})`,
        occupant_name: occupant.occupant_name,
        floor_name: space.floor_name,
        space_name: space.space_name,
      })
      .from(invoice)
      .leftJoin(occupant, eq(invoice.occupant_id, occupant.id))
      .leftJoin(contract, eq(invoice.contract_id, contract.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .where(
        and(
          eq(invoice.id, id),
          auth.isSuperAdmin
            ? sql`1=1`
            : scope.authorizedOrgIds.length > 0
              ? inArray(invoice.org_id, scope.authorizedOrgIds)
              : eq(invoice.org_id, auth.orgId)
        )
      )
      .limit(1);

    if (!origRow) {
      return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
    }
    const origInvoice = origRow.inv;

    if (
      !auth.isSuperAdmin &&
      !scope.canAccessPropertyRecord({
        recordOrgId: origInvoice.org_id,
        propertyId: origRow.resolved_property_id,
        occupantName: origRow.occupant_name,
        floorName: origRow.floor_name,
        spaceName: origRow.space_name,
      })
    ) {
      return NextResponse.json({ error: "Forbidden: Cross-property invoice credit note denied" }, { status: 403 });
    }

    const pmRights = resolvePropertyRightsForScope(scope, {
      propertyId: origRow.resolved_property_id,
      recordOrgId: origInvoice.org_id,
      isSuperAdmin: auth.isSuperAdmin,
    });
    if (pmRights) {
      if (pmRights.concessionLimit <= 0) {
        return NextResponse.json(
          { error: "Restricted: Credit notes & rent concessions are disabled (0% authority) by the Property Owner." },
          { status: 403 }
        );
      }
      const basis = Math.max(
        Number(origInvoice.gross_total || 0),
        Number(origInvoice.subtotal || 0),
        Number(origInvoice.base_rent || 0)
      );
      if (basis > 0) {
        const pct = (creditAmount / basis) * 100;
        if (pct > pmRights.concessionLimit + 0.0001) {
          return NextResponse.json(
            {
              error: `Credit note (${pct.toFixed(1)}%) exceeds your delegated maximum discount limit of ${pmRights.concessionLimit}%. Owner approval required.`,
            },
            { status: 403 }
          );
        }
      }
    }

    if (["draft", "cancelled", "paid", "written_off"].includes(String(origInvoice.status || "").toLowerCase())) {
      return NextResponse.json(
        { error: `Cannot issue a credit note against an invoice with status '${origInvoice.status}'.` },
        { status: 400 }
      );
    }

    const currentBalance = parseFloat(origInvoice.balance_due || "0");
    const origGross = parseFloat(origInvoice.gross_total || "0");
    const origTds = parseFloat(origInvoice.tds_deducted || "0");
    const origSubtotal = parseFloat(origInvoice.subtotal || "0");
    const origNetPayable = parseFloat(origInvoice.net_payable || "0") || Math.max(0, origGross - origTds);
    if (origGross <= 0 || String(origInvoice.invoice_number || "").startsWith("CN-")) {
      return NextResponse.json(
        { error: "Cannot issue a credit note against another credit note or zero-value invoice." },
        { status: 400 }
      );
    }
    if (currentBalance <= 0.01) {
      return NextResponse.json(
        { error: "Invoice has no open balance remaining. Refund workflows must be used for settled invoices." },
        { status: 400 }
      );
    }

    // Reconcile gross credit value cleanly against net-of-TDS balance_due:
    // ratio = netPayable / gross (e.g. 108,000 / 118,000), so maxGrossCredit allows full gross cancellation (₹118,000)
    // AND settling by exact net balance (₹108,000) clears the entire remaining balance_due with zero ghost residual.
    const netToGrossRatio = origGross > 0 && origNetPayable > 0 ? origNetPayable / origGross : 1;
    const maxGrossCreditAllowed =
      origTds > 0 && currentBalance >= origNetPayable - 0.01
        ? origGross
        : Math.round((currentBalance / netToGrossRatio) * 100) / 100;
    if (creditAmount > maxGrossCreditAllowed + 0.01) {
      return NextResponse.json(
        {
          error: `Credit amount (₹${creditAmount.toLocaleString("en-IN")}) exceeds open invoice value (₹${maxGrossCreditAllowed.toLocaleString("en-IN")}).`,
        },
        { status: 400 }
      );
    }

    const targetOrgId = origInvoice.org_id || auth.orgId;
    const baseCnPrefix = `CN-${origInvoice.invoice_number.replace(/^INV-/, "")}`;
    const existingCns = await db
      .select({ id: invoice.id, invoice_number: invoice.invoice_number })
      .from(invoice)
      .where(
        and(
          eq(invoice.org_id, targetOrgId),
          sql`${invoice.invoice_number} LIKE ${baseCnPrefix + "%"}`
        )
      );
    const creditNoteNumber =
      existingCns.length === 0 ? baseCnPrefix : `${baseCnPrefix}-${existingCns.length + 1}`;

    // Validate credit_lines sum matches creditAmount when supplied
    const roundedGrossCredit = Math.round(creditAmount * 100) / 100;
    const creditLines = Array.isArray(body.credit_lines) && body.credit_lines.length > 0
      ? body.credit_lines
      : [
          {
            description: `Credit Note Adjustment: ${body.reason}`,
            reduction_amount: roundedGrossCredit,
          },
        ];
    const linesSum = Math.round(
      creditLines.reduce((s: number, cl: any) => s + (parseFloat(cl?.reduction_amount ?? "0") || 0), 0) * 100
    ) / 100;
    if (Array.isArray(body.credit_lines) && body.credit_lines.length > 0 && Math.abs(linesSum - roundedGrossCredit) > 0.05) {
      return NextResponse.json(
        { error: `Credit line items total (₹${linesSum}) must match credit note amount (₹${roundedGrossCredit}).` },
        { status: 400 }
      );
    }

    // 2. Compute GST & TDS reversal accurately
    const todayIst = new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0];
    const taxRate = parseFloat(origInvoice.gst_rate || "18.00");
    // If caller passes exact open net_payable (e.g. ₹108,000 on a ₹118,000-gross / ₹10,000-TDS invoice), treat it as full net settlement
    const isExactNetSettlement =
      origTds > 0 &&
      Math.abs(roundedGrossCredit - currentBalance) <= 0.01 &&
      Math.abs(currentBalance - origNetPayable) <= 0.01;
    const effectiveGrossReduction = isExactNetSettlement ? origGross : roundedGrossCredit;
    const absTaxAmount = Math.round(((effectiveGrossReduction * taxRate) / (100 + taxRate)) * 100) / 100;
    const absBaseCredit = Math.round((effectiveGrossReduction - absTaxAmount) * 100) / 100;
    const absTdsCredit =
      isExactNetSettlement
        ? origTds
        : origGross > 0 && origTds > 0 && origSubtotal > 0
          ? Math.round((absBaseCredit * (origTds / origSubtotal)) * 100) / 100
          : 0;
    const absNetCredit = isExactNetSettlement
      ? currentBalance
      : Math.max(0, Math.round((effectiveGrossReduction - absTdsCredit) * 100) / 100);
    const negativeGross = (-effectiveGrossReduction).toFixed(2);
    const taxAmount = (-absTaxAmount).toFixed(2);
    const baseCreditAmount = (-absBaseCredit).toFixed(2);
    const negativeNetPayable = (-absNetCredit).toFixed(2);
    const newBalance = isExactNetSettlement
      ? 0
      : Math.max(0, Math.round((currentBalance - absNetCredit) * 100) / 100);
    const paidSoFar = Number(origInvoice.amount_paid || 0);
    const newStatus = newBalance <= 0.01 ? (paidSoFar > 0 ? "paid" : "cancelled") : origInvoice.status;

    // 3. Persist credit note, line items, original invoice balance update, and adjustment_notes atomically
    const creditNote = await db.transaction(async (tx) => {
      const [insertedCn] = await tx
        .insert(invoice)
        .values({
          org_id: targetOrgId,
          client_account_id: origInvoice.client_account_id || null,
          contract_id: origInvoice.contract_id || null,
          occupant_id: origInvoice.occupant_id || null,
          property_id: origInvoice.property_id || null,
          invoice_number: creditNoteNumber,
          fy_year: origInvoice.fy_year || null,
          invoice_date: todayIst,
          due_date: todayIst,
          period_start: origInvoice.period_start || null,
          period_end: origInvoice.period_end || null,
          base_rent: baseCreditAmount,
          subtotal: baseCreditAmount,
          gst_rate: taxRate.toFixed(2),
          gst_amount: taxAmount,
          gross_total: negativeGross,
          tds_deducted: (-absTdsCredit).toFixed(2),
          net_payable: negativeNetPayable,
          amount_paid: "0.00",
          balance_due: "0.00",
          status: "issued",
          sent_at: new Date(),
        })
        .returning();

      for (const cl of creditLines) {
        const lineGross = Math.round((parseFloat(cl.reduction_amount || String(roundedGrossCredit)) || 0) * 100) / 100;
        const lineTax = Math.round(((lineGross * taxRate) / (100 + taxRate)) * 100) / 100;
        const lineBase = Math.round((lineGross - lineTax) * 100) / 100;
        await tx.insert(invoice_line).values({
          org_id: targetOrgId,
          client_account_id: origInvoice.client_account_id || null,
          invoice_id: insertedCn.id,
          description: cl.description || `Credit Note: ${body.reason}`,
          quantity: "1.00",
          rate: (-lineBase).toFixed(2),
          amount_inr: (-lineBase).toFixed(2),
          tax_rate_percent: taxRate.toFixed(2),
          tax_amount_inr: (-lineTax).toFixed(2),
          created_by: auth.userId,
          updated_by: auth.userId,
          version: 1,
        });
      }

      await tx
        .update(invoice)
        .set({
          balance_due: newBalance.toFixed(2),
          status: newStatus,
          updated_at: new Date(),
        })
        .where(eq(invoice.id, id));

      await tx.insert(adjustmentNotes).values({
        orgId: targetOrgId,
        invoiceId: origInvoice.id,
        noteType: "credit_note",
        noteNumber: creditNoteNumber,
        reason: String(body.reason),
        amount: absBaseCredit.toFixed(2),
        gstAmount: absTaxAmount.toFixed(2),
        totalAdjustment: effectiveGrossReduction.toFixed(2),
        issuedDate: todayIst,
        status: "applied",
      });

      return insertedCn;
    });

    // Audit log
    try {
      await db.insert(auditLogs).values({
        traceId: `CN-ISSUE-${id.slice(0, 8)}-${Date.now()}`,
        module: "Rent Roll Credit Notes",
        action: `Credit note ${creditNoteNumber} issued for invoice ${origInvoice.invoice_number} by User ${auth.userId} (${auth.role}). Amount: ₹${creditAmount}. Reason: ${body.reason}`,
        ipAddress: req.headers.get("x-forwarded-for") || "127.0.0.1",
        severity: "info",
      });
    } catch (e) {
      // safe fallback
    }

    return NextResponse.json({
      success: true,
      credit_note_id: creditNote.id,
      credit_note_number: creditNoteNumber,
      credited_amount: creditAmount,
      original_invoice_new_balance: newBalance,
      message: `Credit note ${creditNoteNumber} issued for ₹${creditAmount.toLocaleString("en-IN")}`,
    });
  } catch (err: any) {
    console.error("POST /api/invoices/[id]/credit-note error:", err);
    return NextResponse.json({ error: err?.message || "Failed to issue credit note" }, { status: 500 });
  }
}
