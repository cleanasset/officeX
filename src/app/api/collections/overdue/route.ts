import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { invoice, occupant } from "@/db/rent-roll-schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_FINANCIAL_READ_ROLES } from "@/lib/rent-roll/permissions";
import { resolveWorkspaceDelegationScope, resolveScopedAccessTargets } from "@/lib/rent-roll/delegation-access";
import { eq, and, sql, desc, inArray } from "drizzle-orm";

export async function GET(req: NextRequest) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!hasAllowedRole(auth, RR_FINANCIAL_READ_ROLES)) {
      return NextResponse.json({ error: "Forbidden: Role cannot view overdue collections" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const accessible = !auth.isSuperAdmin && scope.hasDelegatedAccess ? await resolveScopedAccessTargets(scope, false) : null;
    const { searchParams } = new URL(req.url);

    const occupantId = searchParams.get("occupant_id");

    const conditions = [
      auth.isSuperAdmin
        ? sql`1=1`
        : scope.authorizedOrgIds.length > 0
          ? inArray(invoice.org_id, scope.authorizedOrgIds)
          : eq(invoice.org_id, auth.orgId),
      sql`${invoice.balance_due} > 0`,
      sql`${invoice.due_date} < CURRENT_DATE`,
      sql`${invoice.status} NOT IN ('written_off', 'draft', 'cancelled', 'paid')`,
    ];

    if (!scope.hasDelegatedAccess && !auth.isSuperAdmin && auth.clientAccountId && auth.clientAccountId !== "all") {
      conditions.push(eq(invoice.client_account_id, auth.clientAccountId));
    }
    if (occupantId) {
      conditions.push(eq(invoice.occupant_id, occupantId));
    }

    const rawOverdueList = await db
      .select({
        id: invoice.id,
        org_id: invoice.org_id,
        property_id: invoice.property_id,
        invoice_number: invoice.invoice_number,
        invoice_date: invoice.invoice_date,
        due_date: invoice.due_date,
        gross_total: invoice.gross_total,
        amount_paid: invoice.amount_paid,
        balance_due: invoice.balance_due,
        status: invoice.status,
        contract_id: invoice.contract_id,
        occupant_id: invoice.occupant_id,
        occupant_name: occupant.occupant_name,
        occupant_code: occupant.occupant_code,
        days_overdue: sql<number>`GREATEST(0, (CURRENT_DATE - ${invoice.due_date}))::integer`,
      })
      .from(invoice)
      .leftJoin(occupant, eq(invoice.occupant_id, occupant.id))
      .where(and(...conditions))
      .orderBy(desc(sql`(CURRENT_DATE - ${invoice.due_date})`));

    const overdueList = accessible
      ? rawOverdueList.filter((inv) => {
          if (scope.ownOrgId && inv.org_id === scope.ownOrgId) return true;
          if (inv.contract_id && accessible.contractIds.has(inv.contract_id)) return true;
          return scope.canAccessPropertyRecord({
            recordOrgId: inv.org_id,
            propertyId: inv.property_id,
            occupantName: inv.occupant_name,
          });
        })
      : rawOverdueList;

    const enrichedList = overdueList.map((item) => {
      const days = item.days_overdue || 0;
      let alertTier = "1-6 days";
      if (days >= 90) alertTier = "90+ days";
      else if (days >= 60) alertTier = "60 days";
      else if (days >= 30) alertTier = "30 days";
      else if (days >= 7) alertTier = "7 days";

      return {
        ...item,
        alert_tier: alertTier,
      };
    });

    return NextResponse.json({
      success: true,
      total_overdue_count: enrichedList.length,
      data: enrichedList,
      overdue_invoices: enrichedList,
    });
  } catch (err: any) {
    console.error("List overdue invoices failed:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
