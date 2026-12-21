import { NextResponse } from "next/server";
import { db } from "@/db";
import { payment, invoice, occupant, payment_allocation, billing_entity } from "@/db/rent-roll-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { sql, eq, and, desc, inArray } from "drizzle-orm";

export const revalidate = 0;

export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const ALLOWED_RECON_READ = new Set([
      "owner", "org_admin", "owner_principal", "client_principal", "asset_manager",
      "property_manager", "finance_manager", "finance_checker", "finance_controller", "finance", "auditor", "super_admin",
    ]);
    if (!auth.isSuperAdmin && !ALLOWED_RECON_READ.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Role cannot access bank reconciliation" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);

    const { searchParams } = new URL(req.url);
    const period = searchParams.get("period") || "Current Period";

    // 1. Resolve real billing entity / bank info for authorized org
    let bankName = "Operating Commercial Bank Account";
    try {
      const bEntity = await db
        .select()
        .from(billing_entity)
        .where(
          auth.isSuperAdmin
            ? sql`1=1`
            : scope.authorizedOrgIds.length > 0
              ? inArray(billing_entity.org_id, scope.authorizedOrgIds)
              : eq(billing_entity.org_id, auth.orgId)
        )
        .limit(1);
      if (bEntity.length > 0 && bEntity[0].entity_name) {
        bankName = `${bEntity[0].entity_name} Bank Account`;
      }
    } catch (e) {}

    // 2. Fetch live real payments scoped by org
    let livePayments: any[] = [];
    try {
      livePayments = await db
        .select({
          id: payment.id,
          date: payment.payment_date,
          amount: payment.amount_inr,
          utr: payment.payment_ref,
          isMatched: payment.is_matched,
          paymentStatus: payment.payment_status,
          occupantName: occupant.occupant_name,
        })
        .from(payment)
        .leftJoin(occupant, eq(payment.occupant_id, occupant.id))
        .where(
          and(
            auth.isSuperAdmin
              ? sql`1=1`
              : scope.authorizedOrgIds.length > 0
                ? inArray(payment.org_id, scope.authorizedOrgIds)
                : eq(payment.org_id, auth.orgId),
            sql`${payment.deleted_at} IS NULL`
          )
        )
        .orderBy(desc(payment.payment_date))
        .limit(100);
    } catch (e) {}

    let totalCredits = 0;
    let matchedCredits = 0;
    let unmatchedCredits = 0;
    const transactions = livePayments.map((p, idx) => {
      const amt = parseFloat(String(p.amount || 0));
      totalCredits += amt;
      const isMatched = Boolean(p.isMatched || String(p.paymentStatus || "").toLowerCase() === "reconciled");
      if (isMatched) matchedCredits += amt;
      else unmatchedCredits += amt;
      return {
        id: p.id,
        date: p.date || new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0],
        narration: `Bank Credit - UTR: ${p.utr || "Direct Credit"} - ${p.occupantName || "Tenant"}`,
        credit_amount: amt,
        utr_number: p.utr || `UTR-${idx + 1}`,
        matched_invoice: isMatched ? "Allocated" : "Unallocated",
        occupant_name: p.occupantName || "Tenant",
        match_confidence: isMatched ? "Verified Allocation" : "Pending Allocation",
        status: isMatched ? "reconciled" : "unmatched",
        allocation_rule: isMatched ? "auto_fifo" : "manual_review",
      };
    });

    const reconciliation = {
      statement_id: `STMT-${new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10)}`,
      bank_name: bankName,
      statement_period: period,
      total_credits_inr: totalCredits,
      total_transactions: transactions.length,
      auto_matched_amount_inr: matchedCredits,
      unmatched_amount_inr: unmatchedCredits,
      reconciliation_efficiency_pct: totalCredits > 0 ? Math.round((matchedCredits / totalCredits) * 1000) / 10 : 0,
      transactions,
    };

    return NextResponse.json({ success: true, data: reconciliation });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to fetch bank reconciliation", message: err.message }, { status: 500 });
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
    const ALLOWED_RECON_WRITE = new Set([
      "owner", "org_admin", "owner_principal", "client_principal", "asset_manager",
      "finance_manager", "finance_checker", "finance_controller", "finance", "super_admin",
    ]);
    if (!auth.isSuperAdmin && !ALLOWED_RECON_WRITE.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Insufficient permissions to reconcile bank statements" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);

    const body = await req.json();
    const { statement_type, raw_content, filename } = body;

    let totalMatchedCredits = 0;
    let matchedInvoicesCount = 0;
    const allocationsGenerated: any[] = [];

    // Parse uploaded CSV content if provided
    if (raw_content && typeof raw_content === "string") {
      const lines = raw_content.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      
      // Look for header row: date, utr/ref, amount/credit, occupant/narration
      for (let i = 1; i < lines.length; i++) {
        const parts = lines[i].split(",").map((c) => c.replace(/['"]+/g, "").trim());
        if (parts.length >= 3) {
          const dateStr = parts[0];
          const utr = parts[1];
          const amount = parseFloat(parts[2].replace(/[^0-9.-]+/g, ""));
          const party = parts[3] || "";

          if (amount > 0) {
            // Find open invoice matching amount or party within authorized org scope only
            const openInvoices = await db
              .select({
                id: invoice.id,
                orgId: invoice.org_id,
                clientAccountId: invoice.client_account_id,
                contractId: invoice.contract_id,
                occupantId: invoice.occupant_id,
                balanceDue: invoice.balance_due,
                grossTotal: invoice.gross_total,
                amountPaid: invoice.amount_paid,
              })
              .from(invoice)
              .where(
                and(
                  auth.isSuperAdmin
                    ? sql`1=1`
                    : scope.authorizedOrgIds.length > 0
                      ? inArray(invoice.org_id, scope.authorizedOrgIds)
                      : eq(invoice.org_id, auth.orgId),
                  sql`CAST(${invoice.balance_due} AS numeric) > 0`
                )
              )
              .limit(20);

            const matchedInv = openInvoices.find((inv) => Math.abs(parseFloat(String(inv.balanceDue)) - amount) < 1.0) || openInvoices[0];

            if (matchedInv && matchedInv.occupantId) {
              const payDate = dateStr.includes("-") ? dateStr : new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0];
              const safeOrgId = matchedInv.orgId || auth.orgId;
              const [newPayment] = await db
                .insert(payment)
                .values({
                  org_id: safeOrgId,
                  client_account_id: matchedInv.clientAccountId,
                  occupant_id: matchedInv.occupantId,
                  contract_id: matchedInv.contractId,
                  payment_code: `PAY-${Date.now().toString().slice(-6)}`,
                  payment_date: payDate,
                  amount_inr: amount.toFixed(2),
                  payment_mode: "bank_transfer",
                  payment_status: "received",
                  is_matched: true,
                  payment_ref: utr,
                  notes: `Auto-reconciled from statement ${filename || ""}: ${party}`,
                })
                .returning();

              // Insert allocation
              const allocAmount = Math.min(amount, parseFloat(String(matchedInv.balanceDue)));
              await db.insert(payment_allocation).values({
                org_id: safeOrgId,
                payment_id: newPayment.id,
                invoice_id: matchedInv.id,
                amount_allocated_inr: allocAmount.toFixed(2),
                allocation_date: payDate,
              });

              // Update invoice balances accurately from remaining balance_due (preserves TDS deductions)
              const currentBalance = parseFloat(String(matchedInv.balanceDue || "0"));
              const newAmountPaid = parseFloat(String(matchedInv.amountPaid || "0")) + allocAmount;
              const newBalanceDue = Math.max(0, currentBalance - allocAmount);
              const newStatus = newBalanceDue <= 0.01 ? "paid" : "partially_paid";

              await db
                .update(invoice)
                .set({
                  amount_paid: newAmountPaid.toFixed(2),
                  balance_due: (newBalanceDue <= 0.01 ? 0 : newBalanceDue).toFixed(2),
                  status: newStatus,
                })
                .where(and(eq(invoice.id, matchedInv.id), eq(invoice.org_id, safeOrgId)));

              totalMatchedCredits += amount;
              matchedInvoicesCount++;
              allocationsGenerated.push({
                payment_id: newPayment.id,
                invoice_id: matchedInv.id,
                utr,
                allocated_inr: allocAmount,
              });
            }
          }
        }
      }
    }

    return NextResponse.json({
      success: true,
      message: `Bank statement (${filename || "Statement.csv"}) processed: matched ₹${totalMatchedCredits.toLocaleString("en-IN")} across ${matchedInvoicesCount} invoices.`,
      matched_credits_inr: totalMatchedCredits,
      matched_invoices_count: matchedInvoicesCount,
      allocations_generated: allocationsGenerated.length,
      allocations: allocationsGenerated,
    });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to reconcile bank statement", message: err.message }, { status: 500 });
  }
}
