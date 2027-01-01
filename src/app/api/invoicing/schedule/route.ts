import { NextResponse } from "next/server";
import { db } from "@/db";
import { invoice } from "@/db/schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_FINANCIAL_READ_ROLES } from "@/lib/rent-roll/permissions";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { addMonthsYmd, getTodayYmdIst } from "@/lib/rent-roll/billing/lease-financial-engine";
import { eq, and, inArray, sql } from "drizzle-orm";

/**
 * GET /api/invoicing/schedule — Invoicing cycle schedule & approval queue counts (§RR-FIN-01, §S-05)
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

    // Calculate next billing run date in IST (1st of next calendar month)
    const todayStr = getTodayYmdIst();
    const nextBillingDate = addMonthsYmd(`${todayStr.slice(0, 7)}-01`, 1);

    const orgCondition = auth.isSuperAdmin
      ? sql`1=1`
      : scope.authorizedOrgIds.length > 0
        ? inArray(invoice.org_id, scope.authorizedOrgIds)
        : eq(invoice.org_id, auth.orgId);

    // Query status counts strictly for accessible orgs/records
    const rawInvoices = await db
      .select({
        org_id: invoice.org_id,
        property_id: invoice.property_id,
        status: invoice.status,
        due_date: invoice.due_date,
        balance_due: invoice.balance_due,
      })
      .from(invoice)
      .where(
        and(
          orgCondition,
          !scope.hasDelegatedAccess && !auth.isPortfolioRole && auth.clientAccountId
            ? eq(invoice.client_account_id, auth.clientAccountId)
            : undefined
        )
      );

    const invoices = rawInvoices.filter((inv) =>
      auth.isSuperAdmin ||
      scope.canAccessPropertyRecord({
        recordOrgId: inv.org_id,
        propertyId: inv.property_id,
      })
    );

    let draftCount = 0;
    let approvedCount = 0;
    let overdueCount = 0;
    let paidCount = 0;

    for (const inv of invoices) {
      const balance = parseFloat(inv.balance_due || "0");
      if (inv.status === "draft") {
        draftCount++;
      } else if (inv.status === "issued" || inv.status === "partially_paid") {
        if (inv.due_date && inv.due_date < todayStr && balance > 0) {
          overdueCount++;
        } else {
          approvedCount++;
        }
      } else if (inv.status === "paid") {
        paidCount++;
      } else if (inv.status === "overdue") {
        overdueCount++;
      }
    }

    return NextResponse.json({
      success: true,
      next_billing_date: nextBillingDate,
      invoices_due_for_approval: draftCount,
      aging_summary: {
        draft: draftCount,
        approved: approvedCount,
        overdue: overdueCount,
        paid: paidCount,
      },
      billing_cycles: [
        { cycle_name: "Advance Commercial Rent", frequency: "Monthly", cut_off_day: 1, grace_period_days: 15 },
        { cycle_name: "CAM True-up Reconciliation", frequency: "Quarterly", cut_off_day: 5, grace_period_days: 30 },
        { cycle_name: "Flex Workspace Desks", frequency: "Monthly", cut_off_day: 1, grace_period_days: 7 },
      ],
    });
  } catch (err: any) {
    console.error("GET /api/invoicing/schedule error:", err);
    return NextResponse.json({ error: err?.message || "Failed to fetch schedule" }, { status: 500 });
  }
}
