import { isValidUuid } from "@/lib/rent-roll/uuid";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { occupant, invoice, payment } from "@/db/rent-roll-schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_FINANCIAL_READ_ROLES } from "@/lib/rent-roll/permissions";
import { resolveWorkspaceDelegationScope, resolveScopedAccessTargets } from "@/lib/rent-roll/delegation-access";
import { eq, and, desc, isNull, inArray, sql } from "drizzle-orm";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!hasAllowedRole(auth, RR_FINANCIAL_READ_ROLES)) {
      return NextResponse.json({ error: "Forbidden: Role cannot view occupant collections ledger" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const accessible = !auth.isSuperAdmin && scope.hasDelegatedAccess ? await resolveScopedAccessTargets(scope, false) : null;
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const [occ] = await db
      .select()
      .from(occupant)
      .where(
        and(
          eq(occupant.id, id),
          auth.isSuperAdmin
            ? sql`1=1`
            : scope.authorizedOrgIds.length > 0
              ? inArray(occupant.org_id, scope.authorizedOrgIds)
              : eq(occupant.org_id, auth.orgId),
          isNull(occupant.deleted_at)
        )
      );

    if (!occ || (accessible && !(scope.ownOrgId && occ.org_id === scope.ownOrgId) && !accessible.occupantIds.has(occ.id))) {
      return NextResponse.json({ error: "Occupant not found" }, { status: 404 });
    }

    // Invoices history
    const rawInvoicesList = await db
      .select()
      .from(invoice)
      .where(and(eq(invoice.occupant_id, id), eq(invoice.org_id, occ.org_id)))
      .orderBy(desc(invoice.invoice_date));

    const invoicesList = accessible
      ? rawInvoicesList.filter((i) => !i.contract_id || accessible.contractIds.has(i.contract_id))
      : rawInvoicesList;

    // Payments history
    const rawPaymentsList = await db
      .select()
      .from(payment)
      .where(and(eq(payment.occupant_id, id), eq(payment.org_id, occ.org_id), isNull(payment.deleted_at)))
      .orderBy(desc(payment.payment_date));

    const paymentsList = accessible
      ? rawPaymentsList.filter((p) => !p.contract_id || accessible.contractIds.has(p.contract_id))
      : rawPaymentsList;

    const totalBilled = invoicesList.reduce((acc, i) => acc + (parseFloat(i.gross_total || "0") || 0), 0);
    const totalPaid = invoicesList.reduce((acc, i) => acc + (parseFloat(i.amount_paid || "0") || 0), 0);
    const totalOutstanding = invoicesList.reduce((acc, i) => acc + (parseFloat(i.balance_due || "0") || 0), 0);

    return NextResponse.json({
      occupant: occ,
      summary: {
        total_billed_inr: Math.round(totalBilled * 100) / 100,
        total_paid_inr: Math.round(totalPaid * 100) / 100,
        total_outstanding_inr: Math.round(totalOutstanding * 100) / 100,
        unpaid_invoices_count: invoicesList.filter((i) => parseFloat(i.balance_due) > 0).length,
      },
      invoices: invoicesList,
      payments: paymentsList,
    });
  } catch (err: any) {
    console.error("Get occupant collections history failed:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
