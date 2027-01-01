import { isValidUuid } from "@/lib/rent-roll/uuid";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { payment, payment_allocation, invoice, occupant, organization, client_account } from "@/db/rent-roll-schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { isTenantAuthorizedForOccupant } from "@/lib/rent-roll/portal-occupant";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { generateReceiptHtml } from "@/lib/rent-roll/payments/receipt-generator";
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
    if (["facility_manager", "leasing_manager"].includes(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Role lacks payment receipt access" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const isTenant = auth.role === "occupant" || auth.role === "tenant";

    const [pmt] = await db
      .select()
      .from(payment)
      .where(
        isTenant
          ? and(eq(payment.id, id), sql`${payment.deleted_at} IS NULL`)
          : auth.isSuperAdmin
            ? and(eq(payment.id, id), sql`${payment.deleted_at} IS NULL`)
            : scope.authorizedOrgIds.length > 0
              ? and(eq(payment.id, id), inArray(payment.org_id, scope.authorizedOrgIds), sql`${payment.deleted_at} IS NULL`)
              : and(eq(payment.id, id), eq(payment.org_id, auth.orgId), sql`${payment.deleted_at} IS NULL`)
      );

    if (!pmt) {
      return NextResponse.json({ error: "Payment not found" }, { status: 404 });
    }
    const pmtSt = String(pmt.payment_status || "").toLowerCase();
    if (["reversed", "bounced", "failed", "rejected"].includes(pmtSt) || (!pmt.is_matched && pmtSt !== "reconciled")) {
      return NextResponse.json(
        { error: "Official receipt is only available after the payment is verified/reconciled." },
        { status: 400 }
      );
    }

    const [occ] = await db
      .select()
      .from(occupant)
      .where(eq(occupant.id, pmt.occupant_id));

    if (isTenant && (!occ || !isTenantAuthorizedForOccupant(req, auth, occ))) {
      return NextResponse.json({ error: "Access denied to this payment receipt" }, { status: 403 });
    }

    const [org] = await db
      .select()
      .from(organization)
      .where(eq(organization.id, pmt.org_id));

    let clientName: string | null = null;
    if (pmt.client_account_id) {
      const [cli] = await db
        .select()
        .from(client_account)
        .where(eq(client_account.id, pmt.client_account_id));
      if (cli) clientName = cli.client_name;
    }

    // Fetch allocations
    const allocationsList = await db
      .select({
        invoice_number: invoice.invoice_number,
        invoice_date: invoice.invoice_date,
        gross_total: invoice.gross_total,
        allocated_amount: payment_allocation.amount_allocated_inr,
        remaining_balance: invoice.balance_due,
      })
      .from(payment_allocation)
      .innerJoin(invoice, eq(payment_allocation.invoice_id, invoice.id))
      .where(eq(payment_allocation.payment_id, id));

    const receiptHtml = generateReceiptHtml({
      receipt_number: `RCP-${pmt.payment_code}`,
      payment_code: pmt.payment_code,
      payment_ref: pmt.payment_ref,
      payment_date: pmt.payment_date,
      payment_mode: pmt.payment_mode,
      total_amount_inr: parseFloat(pmt.amount_inr),
      occupant_name: occ?.occupant_name || "Valued Occupant",
      occupant_pan: occ?.pan_number,
      occupant_gst: occ?.gst_number,
      org_name: org?.name || "OFFICEX Commercial Real Estate",
      client_name: clientName,
      allocations: allocationsList.map((a) => ({
        invoice_number: a.invoice_number,
        invoice_date: a.invoice_date,
        gross_total: parseFloat(a.gross_total),
        allocated_amount: parseFloat(a.allocated_amount),
        remaining_balance: parseFloat(a.remaining_balance),
      })),
    });

    return new NextResponse(receiptHtml, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
      },
    });
  } catch (err: any) {
    console.error("Generate receipt failed:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
