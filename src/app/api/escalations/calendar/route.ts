import { NextResponse } from "next/server";
import { db } from "@/db";
import { rentStep, contract, contractCharge, space, occupant, building, property } from "@/db/schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_FINANCIAL_READ_ROLES } from "@/lib/rent-roll/permissions";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import {
  getTodayYmdIst,
  roundInr,
  signedDiffDaysYmd,
} from "@/lib/rent-roll/billing/lease-financial-engine";
import { eq, and, sql, asc, inArray } from "drizzle-orm";

/**
 * RR-CONT-07, §S-25: Escalations Calendar & Apply API
 * - Wireframe S-25: Filters [Next 90 days | Next 180 days | Next 365 days | All], Status [Due, Scheduled, Applied, Overdue]
 * - Formulas D-08 (Next escalation date), D-09 (Next escalation uplift: (next rate - current rate) * quantity), D-21 (Escalation schedule)
 * - Alerts AL-03 (Due at 30d, Action), AL-04 (Due <= today and not applied, Critical)
 * - Returns both .data and .escalations arrays for 100% frontend compatibility
 */
export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const auth = getAuthContext(req);
    if (!hasAllowedRole(auth, RR_FINANCIAL_READ_ROLES)) {
      return NextResponse.json({ error: "Forbidden: Role cannot view escalation financials" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const { searchParams } = new URL(req.url);
    const windowFilter = searchParams.get("window") || "all"; // "90d" | "180d" | "365d" | "all"
    const statusFilter = searchParams.get("status") || "all"; // "due" | "scheduled" | "applied" | "overdue" | "all"
    const propertyId = searchParams.get("property_id");
    const search = searchParams.get("search")?.toLowerCase();

    const conditions = [
      auth.isSuperAdmin
        ? sql`1=1`
        : scope.authorizedOrgIds.length > 0
          ? inArray(rentStep.org_id, scope.authorizedOrgIds)
          : eq(rentStep.org_id, auth.orgId),
      sql`${rentStep.deleted_at} IS NULL`,
      sql`${contract.deleted_at} IS NULL`,
      sql`${contract.contract_status} != 'terminated'`,
    ];

    if (propertyId && propertyId !== "all") {
      conditions.push(eq(property.id, propertyId));
    }

    if (!scope.hasDelegatedAccess && !auth.isPortfolioRole && auth.clientAccountId) {
      conditions.push(eq(rentStep.client_account_id, auth.clientAccountId));
    }

    const rawSteps = await db
      .select({
        step: rentStep,
        contract: contract,
        charge: contractCharge,
        space: space,
        occupant: occupant,
        building: building,
        property: property,
      })
      .from(rentStep)
      .innerJoin(contractCharge, eq(rentStep.contract_charge_id, contractCharge.id))
      .innerJoin(contract, eq(contractCharge.contract_id, contract.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .leftJoin(occupant, eq(contract.occupant_id, occupant.id))
      .where(and(...conditions))
      .orderBy(asc(rentStep.step_no), asc(rentStep.effective_date));

    const scopedSteps = rawSteps.filter((s) =>
      scope.canAccessPropertyRecord({
        recordOrgId: s.contract?.org_id,
        propertyId: s.property?.id,
        occupantName: s.occupant?.occupant_name,
        floorName: s.space?.floor_name,
        spaceName: s.space?.space_name,
      })
    );

    const todayStr = getTodayYmdIst();

    let totalDue90dCount = 0;
    let totalDue90dUplift = 0;
    let totalOverdueAl04Count = 0;
    let totalAppliedCount = 0;

    // Seed baseline rate per charge before iterating positive escalation steps
    const prevRateByCharge = new Map<string, number>();
    for (const s of scopedSteps) {
      if (s.charge?.id && !prevRateByCharge.has(s.charge.id)) {
        const baseline =
          Number(s.step.escalation_value || 0) <= 0 && Number(s.step.rate || 0) > 0
            ? parseFloat(s.step.rate!)
            : parseFloat(s.charge.rate || "0") || 0;
        prevRateByCharge.set(s.charge.id, baseline);
      }
    }

    // Filter out initial step_no=1 / 0% baseline rows so calendar reflects genuine escalations
    const positiveSteps = scopedSteps.filter((s) => {
      const escVal = Number(s.step.escalation_value || 0);
      return escVal > 0 || (s.step.step_no || 1) > 1;
    });

    positiveSteps.sort((a, b) =>
      String(a.step.effective_date || "").localeCompare(String(b.step.effective_date || ""))
    );

    const allEvents = positiveSteps.map((s) => {
      const chargeId = s.charge?.id || s.step.contract_charge_id;
      const chargeRate = s.charge?.rate ? parseFloat(s.charge.rate) : 0;
      const oldRate = prevRateByCharge.get(chargeId) ?? chargeRate;
      const storedStepRate = parseFloat(s.step.rate || "0") || 0;
      let calculatedNewRate = storedStepRate;

      let pctValue = s.step.escalation_value ? parseFloat(s.step.escalation_value) : 0;
      if (s.step.escalation_type === "percentage") {
        if (storedStepRate > 0) {
          calculatedNewRate = storedStepRate;
          if (pctValue <= 0 && oldRate > 0) {
            pctValue = Math.round(((storedStepRate - oldRate) / oldRate) * 10000) / 100;
          }
        } else {
          calculatedNewRate = roundInr(oldRate * (1 + pctValue / 100));
        }
      } else if (s.step.escalation_type === "fixed_amount") {
        const increment = s.step.escalation_value ? parseFloat(s.step.escalation_value) : 0;
        calculatedNewRate = storedStepRate > 0 ? storedStepRate : roundInr(oldRate + increment);
        pctValue = oldRate > 0 ? Math.round(((calculatedNewRate - oldRate) / oldRate) * 1000) / 10 : 0;
      }

      if (calculatedNewRate > 0) {
        prevRateByCharge.set(chargeId, calculatedNewRate);
      }

      const basis = (s.charge?.calc_basis || "").toLowerCase();
      const rawQty = parseFloat(s.charge?.quantity_basis || "0") || 0;
      const spArea = parseFloat(s.space?.chargeable_area_sqft || "0") || 0;
      const qtyMultiplier =
        basis === "fixed" || basis === "lump_sum"
          ? rawQty > 0 ? rawQty : 1
          : rawQty > 0
            ? rawQty
            : spArea > 0
              ? spArea
              : 1;

      const effectiveDateStr = s.step.effective_date;
      const daysUntilEffective = signedDiffDaysYmd(todayStr, effectiveDateStr) ?? 0;

      // Determine computed status:
      // §S-25: A step becomes "Due" 30 days before effective date.
      // AL-04: If effective <= today and status != applied, it is Overdue / Critical.
      let computedStatus: "upcoming" | "due" | "applied" | "overdue" | "paused" = "upcoming";
      if (s.step.status === "applied") {
        computedStatus = "applied";
      } else if (daysUntilEffective <= 0) {
        computedStatus = "overdue";
      } else if (daysUntilEffective <= 30) {
        computedStatus = "due";
      } else {
        computedStatus = "upcoming";
      }

      const oldMonthlyRent = Math.round(oldRate * qtyMultiplier);
      const newMonthlyRent = Math.round(calculatedNewRate * qtyMultiplier);
      const monthlyUpliftInr = Math.max(0, newMonthlyRent - oldMonthlyRent); // Formula D-09

      // Tally summary KPI metrics
      if (computedStatus === "applied") {
        totalAppliedCount++;
      } else {
        if (daysUntilEffective <= 90) {
          totalDue90dCount++;
          totalDue90dUplift += monthlyUpliftInr;
        }
        if (computedStatus === "overdue") {
          totalOverdueAl04Count++;
        }
      }

      const cycleMonths = Number(s.step.cycle_months || 12);
      const chargeName = s.charge?.component ? s.charge.component.replace("_", " ").toUpperCase() + " (SAC: 997212)" : "Base Rent (SAC: 997212)";

      return {
        id: s.step.id,
        contract_id: s.contract?.id,
        contract_code: s.contract?.contract_code || "CTR-UNKNOWN",
        property_id: s.property?.id || null,
        property_name: s.property?.property_name || "Commercial Complex",
        space_id: s.space?.id,
        space_name: s.space?.space_name || "Suite Space",
        space_code: s.space?.space_code || "SP-01",
        chargeable_area: spArea || qtyMultiplier,
        occupant_id: s.occupant?.id,
        occupant_name: s.occupant?.occupant_name || "Enterprise Tenant",
        component: s.charge?.component || "base_rent",
        charge_name: chargeName,
        effective_date: effectiveDateStr,
        days_until_effective: daysUntilEffective,
        escalation_type: s.step.escalation_type,
        escalation_value: s.step.escalation_value,
        escalation_pct: pctValue,
        current_rate_psf: Math.round(oldRate * 100) / 100,
        new_rate_psf: Math.round(calculatedNewRate * 100) / 100,
        current_monthly_rent: oldMonthlyRent,
        new_monthly_rent: newMonthlyRent,
        old_rent: Math.round(oldRate * 100) / 100,
        new_rent: Math.round(calculatedNewRate * 100) / 100,
        monthly_uplift_inr: monthlyUpliftInr,
        status: computedStatus,
        db_status: s.step.status,
        applied_at: s.step.applied_at?.toISOString(),
        applied_by: s.step.applied_by,
        source_clause: `${pctValue}% every ${cycleMonths} months compounding`,
        notice_template_al03t: `${chargeName} for ${s.contract?.contract_code} (${s.occupant?.occupant_name}) rises ${pctValue}% on ${effectiveDateStr}: ₹${Math.round(oldRate * 100) / 100} → ₹${Math.round(calculatedNewRate * 100) / 100} (+₹${monthlyUpliftInr.toLocaleString("en-IN")}/month).`,
      };
    });

    // Apply filtering
    const filteredEvents = allEvents.filter((ev) => {
      // Window filter
      if (windowFilter === "90d" && ev.days_until_effective > 90) return false;
      if (windowFilter === "180d" && ev.days_until_effective > 180) return false;
      if (windowFilter === "365d" && ev.days_until_effective > 365) return false;

      // Status filter
      if (statusFilter !== "all") {
        if (statusFilter === "due" && ev.status !== "due") return false;
        if (statusFilter === "scheduled" && ev.status !== "upcoming") return false;
        if (statusFilter === "applied" && ev.status !== "applied") return false;
        if (statusFilter === "overdue" && ev.status !== "overdue") return false;
      }

      // Search filter
      if (search) {
        const matchesContract = ev.contract_code.toLowerCase().includes(search);
        const matchesOccupant = ev.occupant_name.toLowerCase().includes(search);
        const matchesProperty = ev.property_name.toLowerCase().includes(search);
        const matchesSpace = ev.space_name.toLowerCase().includes(search);
        if (!matchesContract && !matchesOccupant && !matchesProperty && !matchesSpace) return false;
      }

      return true;
    });

    return NextResponse.json({
      success: true,
      data: filteredEvents,
      escalations: filteredEvents,
      summary: {
        total_count: allEvents.length,
        filtered_count: filteredEvents.length,
        k10_due_90d_count: totalDue90dCount,
        k10_due_90d_uplift: totalDue90dUplift,
        overdue_al04_count: totalOverdueAl04Count,
        applied_count: totalAppliedCount,
      },
    });
  } catch (err: any) {
    console.error("Error fetching escalation calendar:", err);
    return NextResponse.json(
      { error: "Failed to fetch escalation calendar", message: err.message },
      { status: 500 }
    );
  }
}
