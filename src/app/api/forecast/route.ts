import { NextResponse } from "next/server";
import { db } from "@/db";
import { contract, contract_charge, space, building, deals, rent_step } from "@/db/schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_FINANCIAL_READ_ROLES } from "@/lib/rent-roll/permissions";
import { requireActiveRentRollSubscription } from "@/lib/rent-roll/subscription-guard";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import {
  addMonthsYmd,
  getTodayYmdIst,
} from "@/lib/rent-roll/billing/lease-financial-engine";
import {
  getDaysInMonth,
  getOverlapDays,
} from "@/lib/rent-roll/billing/billing-calculator";
import { eq, sql, and, inArray } from "drizzle-orm";

interface MonthForecast {
  month: string; // e.g. "Oct-2026"
  year_month: string; // "2026-10"
  contracted_rent: number;
  scheduled_escalations: number;
  renewals_projected: number;
  pipeline_weighted: number;
  total_projected_revenue: number;
}

export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    // RBAC: Allow auditor (read-only) & property_manager; block occupant/tenant/facility_manager/leasing_manager
    if (!hasAllowedRole(auth, RR_FINANCIAL_READ_ROLES)) {
      return NextResponse.json({ error: "Forbidden: Portfolio forecast restricted to owner/PM/finance/auditor" }, { status: 403 });
    }
    const subGate = await requireActiveRentRollSubscription(auth);
    if (subGate) return subGate;

    const { searchParams } = new URL(req.url);
    const includeAllOrgs = searchParams.get("all_orgs") === "1" && auth.isSuperAdmin;
    const scope = await resolveWorkspaceDelegationScope(auth);
    const orgIds = includeAllOrgs
      ? null
      : scope.authorizedOrgIds.length > 0
        ? scope.authorizedOrgIds
        : [auth.orgId];

    const renewalPct = parseFloat(searchParams.get("renewal_pct") || "70") / 100;
    const propertyId = searchParams.get("property_id");
    const hasPropFilter = Boolean(propertyId && propertyId !== "all");

    // 1. Fetch live active contracts strictly scoped to authorized orgs & optional selected property
    const contractConditions = [
      ...(orgIds ? [inArray(contract.org_id, orgIds)] : []),
      sql`${contract.deleted_at} IS NULL`,
      sql`COALESCE(${contract.direction}::text, 'receivable') != 'payable'`,
      sql`COALESCE(${contract.contract_type}::text, 'lease') != 'head_lease'`,
      // RR-53 + RR-72: Include future approved contracts; exclude unapproved submitted/rejected leases
      sql`COALESCE(${contract.approval_status}::text, 'approved') NOT IN ('submitted', 'rejected')`,
      sql`${contract.contract_status} IN ('active', 'future', 'notice_served', 'holding_over')`,
      ...(hasPropFilter ? [eq(building.property_id, propertyId!)] : []),
    ];

    const activeContracts = await db
      .select({
        id: contract.id,
        code: contract.contract_code,
        startDate: contract.start_date,
        endDate: contract.end_date,
        deposit: contract.deposit_amount_inr,
        spaceArea: space.chargeable_area_sqft,
      })
      .from(contract)
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .where(and(...contractConditions));

    const activeContractIds = activeContracts.map((c) => c.id);

    // Fetch contract charges strictly for org contracts
    let allCharges: any[] = [];
    if (activeContractIds.length > 0) {
      try {
        allCharges = await db
          .select()
          .from(contract_charge)
          .where(and(inArray(contract_charge.contract_id, activeContractIds), sql`${contract_charge.deleted_at} IS NULL`));
      } catch (e) {}
    }

    const chargeIds = allCharges.map((ch) => ch.id);

    // Fetch scheduled rent steps strictly for org contract charges
    let allSteps: any[] = [];
    if (chargeIds.length > 0) {
      try {
        allSteps = await db
          .select()
          .from(rent_step)
          .where(and(inArray(rent_step.contract_charge_id, chargeIds), sql`${rent_step.deleted_at} IS NULL`));
      } catch (e) {}
    }

    // Fetch open pipeline deals strictly for auth.orgId
    let openDeals: any[] = [];
    try {
      openDeals = await db
        .select()
        .from(deals)
        .where(
          and(
            eq(deals.orgId, auth.orgId),
            sql`${deals.stage} NOT IN ('lost', 'closed_lost')`,
            hasPropFilter ? eq(deals.propertyId, propertyId!) : undefined
          )
        );
    } catch (e) {}

    // Build contract monthly rent & per-charge quantity map (no fabricated fallback rate)
    const contractRentMap = new Map<string, { baseRent: number; charges: Array<any & { computedMonthly: number }> }>();
    activeContracts.forEach((c) => {
      const cCharges = allCharges.filter((ch) => ch.contract_id === c.id);
      let monthlyRent = 0;
      const area = parseFloat(c.spaceArea || "0");
      const enrichedCharges: Array<any & { computedMonthly: number }> = [];

      cCharges.forEach((ch) => {
        if (ch.is_included) return;
        const comp = String(ch.component || "").toLowerCase();
        const basis = String(ch.calc_basis || "").toLowerCase();
        // RR-69: Skip turnover_rent / pct_of_turnover from forecast base rent
        if (comp === "turnover_rent" || basis === "pct_of_turnover") return;
        const rawRate = parseFloat(ch.rate || "0") || 0;
        const rate = ch.rate_period === "year" ? rawRate / 12 : rawRate;
        let computedMonthly = 0;
        if (ch.calc_basis === "per_sqft" || ch.calc_basis === "per_area") {
          const qty = parseFloat(ch.quantity_basis || String(area || 0)) || 0;
          computedMonthly = rate * qty;
        } else if (ch.calc_basis === "per_seat") {
          const seats = parseFloat(ch.quantity_basis || "1") || 0;
          computedMonthly = rate * seats;
        } else {
          const qty = parseFloat(ch.quantity_basis || "1") || 1;
          computedMonthly = rate * (ch.calc_basis === "fixed" ? 1 : qty);
        }
        monthlyRent += computedMonthly;
        enrichedCharges.push({ ...ch, computedMonthly });
      });

      contractRentMap.set(c.id, { baseRent: monthlyRent, charges: enrichedCharges });
    });

    // 2. Generate 12 months sequence starting current IST calendar month
    const months: MonthForecast[] = [];
    const todayIst = getTodayYmdIst();
    const baseMonthFirst = `${todayIst.slice(0, 7)}-01`;
    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

    for (let i = 0; i < 12; i++) {
      const monthStartStr = addMonthsYmd(baseMonthFirst, i);
      const [yStr, mStrNum] = monthStartStr.split("-");
      const yearNum = parseInt(yStr, 10);
      const monthIdx = parseInt(mStrNum, 10) - 1;
      const mStr = `${monthNames[monthIdx]}-${yearNum}`;
      const ymStr = `${yStr}-${mStrNum}`;
      const lastDay = getDaysInMonth(yearNum, monthIdx + 1);
      const monthEndStr = `${ymStr}-${String(lastDay).padStart(2, "0")}`;

      let contractedRent = 0;
      let scheduledEscalations = 0;
      let renewalsProjected = 0;

      // Evaluate each contract in this month window
      activeContracts.forEach((c) => {
        const rentInfo = contractRentMap.get(c.id);
        const baseRent = rentInfo?.baseRent || 0;
        if (baseRent <= 0) return;

        // Check if contract has already started
        if (c.startDate && c.startDate > monthEndStr) return;

        // Check if contract has expired before or during this month
        const isExpiredBeforeMonth = Boolean(c.endDate && c.endDate < monthStartStr);
        const isExpiringDuringMonth = Boolean(c.endDate && c.endDate >= monthStartStr && c.endDate <= monthEndStr);

        // Compute escalation uplift using ONLY the latest unapplied step effective on/before monthEndStr per charge
        let escalationAdd = 0;
        for (const ch of rentInfo?.charges || []) {
          const chSteps = allSteps
            .filter(
              (st) =>
                st.contract_charge_id === ch.id &&
                st.status !== "applied" &&
                st.effective_date &&
                st.effective_date <= monthEndStr
            )
            .sort((a, b) => String(b.effective_date).localeCompare(String(a.effective_date)));

          if (chSteps.length === 0) continue;
          const latestStep = chSteps[0];
          const stepRate = parseFloat(latestStep.rate || "0") || 0;
          const baseRate = parseFloat(ch.rate || "0") || 0;
          if (stepRate > baseRate && baseRate > 0) {
            escalationAdd += ch.computedMonthly * ((stepRate - baseRate) / baseRate);
          } else if (latestStep.escalation_type === "percentage" || latestStep.escalation_type === "fixed_percentage") {
            const pct = (parseFloat(latestStep.escalation_value || "0") || 0) / 100;
            escalationAdd += ch.computedMonthly * pct;
          } else if (latestStep.escalation_type === "fixed_amount") {
            const qty = baseRate > 0 ? ch.computedMonthly / baseRate : 1;
            escalationAdd += (parseFloat(latestStep.escalation_value || "0") || 0) * qty;
          }
        }

        if (isExpiredBeforeMonth) {
          renewalsProjected += baseRent * renewalPct;
        } else if (isExpiringDuringMonth && c.endDate) {
          const activeDays = getOverlapDays(monthStartStr, monthEndStr, monthStartStr, c.endDate);
          const activeRatio = Math.max(0, Math.min(1, activeDays / Math.max(1, lastDay)));
          const renewalRatio = 1 - activeRatio;
          contractedRent += baseRent * activeRatio;
          scheduledEscalations += escalationAdd * activeRatio;
          renewalsProjected += (baseRent + escalationAdd) * renewalRatio * renewalPct;
        } else {
          contractedRent += baseRent;
          scheduledEscalations += escalationAdd;
        }
      });

      // Pipeline deals weighted by probability_pct (Formula D-22 / F-24)
      let pipelineWeighted = 0;
      openDeals.forEach((deal) => {
        const area = parseFloat(deal.proposedAreaSqft || "0");
        const psf = parseFloat(deal.targetRentPsf || "0");
        const proposedRent = (deal as any).proposedMonthlyRent ? parseFloat((deal as any).proposedMonthlyRent) : (area * psf);
        const prob = (deal.probabilityPct != null ? Number(deal.probabilityPct) : 50) / 100;
        
        // Deals expected after 1-2 months lead time
        if (i >= 1 && proposedRent > 0) {
          pipelineWeighted += proposedRent * prob;
        }
      });

      const totalRevenue = contractedRent + scheduledEscalations + renewalsProjected + pipelineWeighted;

      months.push({
        month: mStr,
        year_month: ymStr,
        contracted_rent: Math.round(contractedRent),
        scheduled_escalations: Math.round(scheduledEscalations),
        renewals_projected: Math.round(renewalsProjected),
        pipeline_weighted: Math.round(pipelineWeighted),
        total_projected_revenue: Math.round(totalRevenue),
      });
    }

    // Formula K-15: 12-month forecast total (Σ D-24 over next 12 months)
    const k15ForecastTotal = months.reduce((sum, m) => sum + m.total_projected_revenue, 0);
    const averageMonthlyRunRate = Math.round(k15ForecastTotal / 12);
    const contractedSharePct = k15ForecastTotal > 0
      ? Math.round((months.reduce((sum, m) => sum + m.contracted_rent, 0) / k15ForecastTotal) * 100)
      : 0;

    return NextResponse.json({
      success: true,
      period_start: months[0]?.month || "Current",
      period_end: months[11]?.month || "12M Out",
      kpis: {
        k15_12m_forecast_total_inr: k15ForecastTotal,
        average_monthly_run_rate_inr: averageMonthlyRunRate,
        contracted_share_pct: contractedSharePct,
        pipeline_deals_count: openDeals.length,
        active_leases_count: activeContracts.length,
        retention_assumption_pct: Math.round(renewalPct * 100),
      },
      monthly_timeline: months,
    });
  } catch (err: any) {
    console.error("GET /api/forecast error:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to generate revenue forecast" },
      { status: 500 }
    );
  }
}
