import { isValidUuid } from "@/lib/rent-roll/uuid";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { payment, payment_allocation, invoice } from "@/db/rent-roll-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolveWorkspaceDelegationScope, resolveScopedAccessTargets } from "@/lib/rent-roll/delegation-access";
import { eq, and, sql, inArray } from "drizzle-orm";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const scope = await resolveWorkspaceDelegationScope(auth);
    const accessible = !auth.isSuperAdmin && scope.hasDelegatedAccess ? await resolveScopedAccessTargets(scope, false) : null;
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const [pmt] = await db
      .select({
        id: payment.id,
        org_id: payment.org_id,
        payment_code: payment.payment_code,
        payment_date: payment.payment_date,
        amount_inr: payment.amount_inr,
        payment_mode: payment.payment_mode,
        payment_ref: payment.payment_ref,
        payment_status: payment.payment_status,
        is_matched: payment.is_matched,
        notes: payment.notes,
        occupant_id: payment.occupant_id,
        contract_id: payment.contract_id,
      })
      .from(payment)
      .where(
        and(
          eq(payment.id, id),
          auth.isSuperAdmin
            ? sql`1=1`
            : scope.authorizedOrgIds.length > 0
              ? inArray(payment.org_id, scope.authorizedOrgIds)
              : eq(payment.org_id, auth.orgId)
        )
      );

    if (!pmt || (accessible && !(scope.ownOrgId && pmt.org_id === scope.ownOrgId) && !accessible.occupantIds.has(pmt.occupant_id) && !(pmt.contract_id && accessible.contractIds.has(pmt.contract_id)))) {
      return NextResponse.json({ error: "Payment not found" }, { status: 404 });
    }

    // Existing allocations for this payment
    const existingAllocations = await db
      .select({
        id: payment_allocation.id,
        invoice_id: payment_allocation.invoice_id,
        amount_allocated_inr: payment_allocation.amount_allocated_inr,
        allocation_date: payment_allocation.allocation_date,
        notes: payment_allocation.notes,
        invoice_number: invoice.invoice_number,
        gross_total: invoice.gross_total,
        balance_due: invoice.balance_due,
      })
      .from(payment_allocation)
      .leftJoin(invoice, eq(payment_allocation.invoice_id, invoice.id))
      .where(eq(payment_allocation.payment_id, id));

    const alreadyAllocated = existingAllocations.reduce(
      (sum, a) => sum + parseFloat(a.amount_allocated_inr || "0"),
      0
    );
    const pmtTotal = parseFloat(pmt.amount_inr);
    const availableToAllocate = Math.max(0, pmtTotal - alreadyAllocated);

    // Open invoices for this occupant
    const rawOpenInvoices = await db
      .select({
        id: invoice.id,
        contract_id: invoice.contract_id,
        invoice_number: invoice.invoice_number,
        invoice_date: invoice.invoice_date,
        due_date: invoice.due_date,
        gross_total: invoice.gross_total,
        amount_paid: invoice.amount_paid,
        balance_due: invoice.balance_due,
        status: invoice.status,
      })
      .from(invoice)
      .where(
        and(
          eq(invoice.org_id, pmt.org_id),
          eq(invoice.occupant_id, pmt.occupant_id),
          sql`CAST(${invoice.balance_due} AS numeric) > 0`,
          sql`${invoice.status} NOT IN ('draft', 'cancelled', 'written_off')`
        )
      )
      .orderBy(invoice.due_date, invoice.created_at);

    const openInvoices = accessible
      ? rawOpenInvoices.filter((inv) => !inv.contract_id || accessible.contractIds.has(inv.contract_id))
      : rawOpenInvoices;

    return NextResponse.json({
      success: true,
      payment: pmt,
      already_allocated: alreadyAllocated,
      available_to_allocate: availableToAllocate,
      existing_allocations: existingAllocations,
      open_invoices: openInvoices,
    });
  } catch (err: any) {
    console.error("Fetch payment allocation data failed:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const ALLOWED_ALLOC_ROLES = new Set([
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
    if (!auth.isSuperAdmin && !ALLOWED_ALLOC_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Role cannot allocate payments" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const accessible = !auth.isSuperAdmin && scope.hasDelegatedAccess ? await resolveScopedAccessTargets(scope, false) : null;
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const body = await req.json();

    const [pmt] = await db
      .select()
      .from(payment)
      .where(
        and(
          eq(payment.id, id),
          auth.isSuperAdmin
            ? sql`1=1`
            : scope.authorizedOrgIds.length > 0
              ? inArray(payment.org_id, scope.authorizedOrgIds)
              : eq(payment.org_id, auth.orgId)
        )
      );

    if (!pmt || (accessible && !(scope.ownOrgId && pmt.org_id === scope.ownOrgId) && !accessible.occupantIds.has(pmt.occupant_id) && !(pmt.contract_id && accessible.contractIds.has(pmt.contract_id)))) {
      return NextResponse.json({ error: "Payment not found" }, { status: 404 });
    }

    if (["bounced", "failed", "reversed", "cancelled"].includes(String(pmt.payment_status || "").toLowerCase())) {
      return NextResponse.json(
        { error: `Cannot allocate a payment with status '${pmt.payment_status}'.` },
        { status: 400 }
      );
    }

    // Calculate existing total allocated for this payment
    const existingAllocations = await db
      .select({
        total: sql<string>`COALESCE(SUM(CAST(${payment_allocation.amount_allocated_inr} AS numeric)), 0)`,
      })
      .from(payment_allocation)
      .where(eq(payment_allocation.payment_id, id));

    const alreadyAllocated = parseFloat(existingAllocations[0]?.total || "0");
    const pmtTotal = parseFloat(pmt.amount_inr);
    const availableToAllocate = pmtTotal - alreadyAllocated;

    let allocations = body.allocations as Array<{
      invoice_id: string;
      amount_allocated: number;
      notes?: string;
    }>;

    // Support FIFO Rule 18 Auto-allocation if mode === "auto_oldest"
    if ((!allocations || allocations.length === 0) && body.mode === "auto_oldest") {
      const rawOpenInvoices = await db
        .select()
        .from(invoice)
        .where(
          and(
            eq(invoice.org_id, pmt.org_id),
            eq(invoice.occupant_id, pmt.occupant_id),
            sql`CAST(${invoice.balance_due} AS numeric) > 0`,
            sql`${invoice.status} NOT IN ('draft', 'cancelled', 'written_off')`
          )
        )
        .orderBy(invoice.due_date, invoice.created_at);

      const openInvoices = accessible
        ? rawOpenInvoices.filter((inv) => !inv.contract_id || accessible.contractIds.has(inv.contract_id))
        : rawOpenInvoices;

      let rem = availableToAllocate;
      allocations = [];
      for (const inv of openInvoices) {
        if (rem <= 0.001) break;
        const b = parseFloat(inv.balance_due || "0");
        if (b <= 0) continue;
        const toAlloc = Math.min(rem, b);
        allocations.push({
          invoice_id: inv.id,
          amount_allocated: toAlloc,
          notes: "Rule 18 FIFO Allocation (Oldest Due First)",
        });
        rem -= toAlloc;
      }
    }

    if (!Array.isArray(allocations) || allocations.length === 0) {
      return NextResponse.json({ error: "No open invoices or allocations provided" }, { status: 400 });
    }

    // Validate every allocation line strictly (no negative offsets, NaN, zero, or duplicate invoice IDs)
    const seenInvoiceIds = new Set<string>();
    const normalizedAllocations: Array<{ invoice_id: string; amount_allocated: number; notes?: string }> = [];
    for (const a of allocations as any[]) {
      const invId = String(a?.invoice_id || "").trim();
      const rawAmt = Number(a?.amount_allocated ?? a?.amount_allocated_inr);
      if (!invId) {
        return NextResponse.json({ error: "Each allocation must include a valid invoice_id." }, { status: 400 });
      }
      if (!Number.isFinite(rawAmt) || rawAmt <= 0) {
        return NextResponse.json(
          { error: "All allocation amounts must be strictly positive numbers." },
          { status: 400 }
        );
      }
      if (seenInvoiceIds.has(invId)) {
        return NextResponse.json(
          { error: `Duplicate allocation entry for invoice ${invId}. Combine into a single line.` },
          { status: 400 }
        );
      }
      seenInvoiceIds.add(invId);
      normalizedAllocations.push({
        invoice_id: invId,
        amount_allocated: Math.round(rawAmt * 100) / 100,
        notes: a?.notes,
      });
    }

    const requestedTotal = Math.round(
      normalizedAllocations.reduce((sum, a) => sum + a.amount_allocated, 0) * 100
    ) / 100;

    if (requestedTotal > availableToAllocate + 0.01) {
      return NextResponse.json(
        {
          error: `Total allocation (₹${requestedTotal.toLocaleString("en-IN")}) exceeds available payment balance (₹${availableToAllocate.toLocaleString("en-IN")})`,
        },
        { status: 400 }
      );
    }

    const today = new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0];

    // Execute all checks, allocation inserts, invoice updates, and payment status update atomically
    const txOutcome = await db.transaction(async (tx) => {
      const [lockedPmt] = await tx
        .select()
        .from(payment)
        .where(eq(payment.id, id))
        .for("update");
      const [existingSum] = await tx
        .select({
          total: sql<string>`COALESCE(SUM(CAST(${payment_allocation.amount_allocated_inr} AS numeric)), 0)`,
        })
        .from(payment_allocation)
        .where(eq(payment_allocation.payment_id, id));
      const txAlreadyAlloc = parseFloat(existingSum?.total || "0");
      const txAvailable = parseFloat(lockedPmt?.amount_inr || "0") - txAlreadyAlloc;
      if (requestedTotal > txAvailable + 0.01) {
        return {
          error: `Total allocation (₹${requestedTotal.toLocaleString("en-IN")}) exceeds available payment balance (₹${txAvailable.toLocaleString("en-IN")})`,
          status: 400 as const,
        };
      }

      const created: any[] = [];
      for (const alloc of normalizedAllocations) {
        const allocAmt = alloc.amount_allocated;

        const [targetInv] = await tx
          .select()
          .from(invoice)
          .where(and(eq(invoice.id, alloc.invoice_id), eq(invoice.org_id, pmt.org_id)))
          .for("update");

        if (!targetInv || (accessible && targetInv.contract_id && !accessible.contractIds.has(targetInv.contract_id))) {
          throw Object.assign(new Error(`Invoice ${alloc.invoice_id} not found.`), { statusCode: 404 });
        }
        if (targetInv.occupant_id && pmt.occupant_id && targetInv.occupant_id !== pmt.occupant_id) {
          throw Object.assign(
            new Error(`Cannot allocate payment to another tenant's invoice (${targetInv.invoice_number}).`),
            { statusCode: 403 }
          );
        }
        if (["draft", "cancelled", "written_off"].includes(String(targetInv.status || "").toLowerCase())) {
          throw Object.assign(
            new Error(`Cannot allocate payment to ${targetInv.status} invoice (${targetInv.invoice_number}).`),
            { statusCode: 400 }
          );
        }

        const currentPaid = parseFloat(targetInv.amount_paid || "0");
        const grossTotal = parseFloat(targetInv.gross_total || "0");
        const tdsDeducted = parseFloat(targetInv.tds_deducted || "0");
        const netCollectible =
          targetInv.net_payable != null && parseFloat(targetInv.net_payable) > 0
            ? parseFloat(targetInv.net_payable)
            : Math.max(0, grossTotal - tdsDeducted);
        const currentBalance =
          targetInv.balance_due != null ? parseFloat(targetInv.balance_due) : netCollectible;
        if (allocAmt > currentBalance + 0.01) {
          throw Object.assign(
            new Error(`Allocation (₹${allocAmt.toLocaleString("en-IN")}) exceeds open balance (₹${currentBalance.toLocaleString("en-IN")}) on invoice ${targetInv.invoice_number}.`),
            { statusCode: 400 }
          );
        }

        const [newAlloc] = await tx
          .insert(payment_allocation)
          .values({
            org_id: pmt.org_id,
            client_account_id: pmt.client_account_id,
            payment_id: id,
            invoice_id: alloc.invoice_id,
            amount_allocated_inr: allocAmt.toFixed(2),
            allocation_date: today,
            allocated_by: auth.userId,
            notes: alloc.notes || null,
            created_by: auth.userId,
            updated_by: auth.userId,
          })
          .returning();

        created.push(newAlloc);

        const newPaid = Math.round((currentPaid + allocAmt) * 100) / 100;
        const newBalance = Math.max(0, Math.round((currentBalance - allocAmt) * 100) / 100);
        const newStatus = newBalance <= 0.01 ? "paid" : "partially_paid";

        await tx
          .update(invoice)
          .set({
            amount_paid: newPaid.toFixed(2),
            balance_due: newBalance.toFixed(2),
            status: newStatus,
            updated_at: new Date(),
          })
          .where(eq(invoice.id, alloc.invoice_id));
      }

      const remainingUnallocated = Math.max(0, Math.round((txAvailable - requestedTotal) * 100) / 100);
      const isFullyAllocated = remainingUnallocated <= 0.01;

      let updatedNotes = pmt.notes || "";
      if (body.remaining_action === "refund_request" && remainingUnallocated > 0) {
        updatedNotes = `${updatedNotes} [Refund Requested for remaining ₹${remainingUnallocated.toLocaleString("en-IN")}]`.trim();
      } else if (body.remaining_action === "on_account_credit" && remainingUnallocated > 0) {
        updatedNotes = `${updatedNotes} [On-Account Credit retained: ₹${remainingUnallocated.toLocaleString("en-IN")}]`.trim();
      }

      await tx
        .update(payment)
        .set({
          is_matched: true,
          payment_status: isFullyAllocated ? "reconciled" : "received",
          notes: updatedNotes || null,
          updated_at: new Date(),
          updated_by: auth.userId,
        })
        .where(eq(payment.id, id));

      return { created, remainingUnallocated, isFullyAllocated };
    });

    if ("error" in txOutcome) {
      return NextResponse.json({ error: txOutcome.error }, { status: txOutcome.status });
    }
    const { created: createdAllocations, remainingUnallocated, isFullyAllocated } = txOutcome;

    return NextResponse.json({
      success: true,
      message: isFullyAllocated
        ? "Payment fully allocated and marked reconciled."
        : `Allocated ₹${requestedTotal.toLocaleString("en-IN")}. ₹${remainingUnallocated.toLocaleString("en-IN")} remaining as ${body.remaining_action || "unallocated"}.`,
      allocations: createdAllocations,
      remaining_unallocated: remainingUnallocated,
      is_fully_allocated: isFullyAllocated,
    });
  } catch (err: any) {
    console.error("Payment allocation failed:", err);
    const code = typeof err?.statusCode === "number" ? err.statusCode : 500;
    return NextResponse.json({ error: code === 500 ? "Payment allocation failed" : err.message }, { status: code });
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const ALLOWED_UNALLOC_ROLES = new Set([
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
    if (!auth.isSuperAdmin && !ALLOWED_UNALLOC_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Role cannot delete payment allocations" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const accessible = !auth.isSuperAdmin && scope.hasDelegatedAccess ? await resolveScopedAccessTargets(scope, false) : null;
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const { searchParams } = new URL(req.url);

    const allocationId = searchParams.get("allocation_id");
    if (!allocationId) {
      return NextResponse.json({ error: "allocation_id query parameter is required" }, { status: 400 });
    }

    // 1. Fetch allocation strictly within authorized orgs
    const [alloc] = await db
      .select()
      .from(payment_allocation)
      .where(
        and(
          eq(payment_allocation.id, allocationId),
          eq(payment_allocation.payment_id, id),
          auth.isSuperAdmin
            ? sql`1=1`
            : scope.authorizedOrgIds.length > 0
              ? inArray(payment_allocation.org_id, scope.authorizedOrgIds)
              : eq(payment_allocation.org_id, auth.orgId)
        )
      );

    if (!alloc) {
      return NextResponse.json({ error: "Allocation not found" }, { status: 404 });
    }

    const allocAmt = parseFloat(alloc.amount_allocated_inr);

    // 2. Fetch invoice and revert balance (with delegation check)
    const [targetInv] = await db
      .select()
      .from(invoice)
      .where(eq(invoice.id, alloc.invoice_id));

    if (targetInv && accessible && !(scope.ownOrgId && targetInv.org_id === scope.ownOrgId) && targetInv.contract_id && !accessible.contractIds.has(targetInv.contract_id)) {
      return NextResponse.json({ error: "Forbidden: Allocation outside delegated property scope" }, { status: 403 });
    }

    if (targetInv) {
      const currentPaid = parseFloat(targetInv.amount_paid || "0");
      const grossTotal = parseFloat(targetInv.gross_total || "0");
      const tdsDeducted = parseFloat(targetInv.tds_deducted || "0");
      const netCollectible =
        targetInv.net_payable != null && parseFloat(targetInv.net_payable) > 0
          ? parseFloat(targetInv.net_payable)
          : Math.max(0, grossTotal - tdsDeducted);
      const currentBalance =
        targetInv.balance_due != null ? parseFloat(targetInv.balance_due) : netCollectible;
      const newPaid = Math.max(0, Math.round((currentPaid - allocAmt) * 100) / 100);
      const newBalance = Math.min(netCollectible, Math.round((currentBalance + allocAmt) * 100) / 100);
      const todayIst = new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0];
      const isPastDue = Boolean(targetInv.due_date && String(targetInv.due_date).slice(0, 10) < todayIst);
      const newStatus = newPaid <= 0 ? (isPastDue ? "overdue" : "issued") : "partially_paid";

      await db
        .update(invoice)
        .set({
          amount_paid: newPaid.toFixed(2),
          balance_due: newBalance.toFixed(2),
          status: newStatus,
          updated_at: new Date(),
        })
        .where(eq(invoice.id, alloc.invoice_id));
    }

    // 3. Delete allocation
    await db.delete(payment_allocation).where(eq(payment_allocation.id, allocationId));

    // 4. Check if any allocations remain on payment
    const remainingCount = await db
      .select({ count: sql<number>`count(*)` })
      .from(payment_allocation)
      .where(eq(payment_allocation.payment_id, id));

    const hasRemaining = Number(remainingCount[0]?.count || 0) > 0;

    await db
      .update(payment)
      .set({
        is_matched: hasRemaining,
        payment_status: hasRemaining ? "received" : "received",
        updated_at: new Date(),
        updated_by: auth.userId,
      })
      .where(eq(payment.id, id));

    return NextResponse.json({
      success: true,
      message: "Allocation reversed successfully.",
      is_matched: hasRemaining,
    });
  } catch (err: any) {
    console.error("Unallocate payment failed:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
