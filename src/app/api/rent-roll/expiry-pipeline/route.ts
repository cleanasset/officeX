import { NextResponse } from "next/server";
import { db } from "@/db";
import { contract, contract_charge, space, building, property, occupant, deal } from "@/db/schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_CONTRACT_WRITE_ROLES } from "@/lib/rent-roll/permissions";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { eq, and, sql, asc, inArray } from "drizzle-orm";

/**
 * RR-CONT-09, §S-24: Expiry Pipeline & Alerts
 * - Buckets contracts by 1, 3, 6, 12 months before expiry (plus UI 0_90 / 91_180 / 181_365 / 365_plus)
 * - Enforces multi-tenant delegation scoping via resolveWorkspaceDelegationScope
 */
export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const auth = getAuthContext(req);
    if (auth.role === "occupant" || auth.role === "tenant") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const scope = await resolveWorkspaceDelegationScope(auth);
    const { searchParams } = new URL(req.url);
    const windowFilter = searchParams.get("window"); // 1 | 3 | 6 | 12 | all
    const propertyId = searchParams.get("property_id");
    const allOrgs = searchParams.get("all_orgs") === "1";

    const today = new Date();

    const orgScopeClause =
      auth.isSuperAdmin && allOrgs
        ? sql`1=1`
        : scope.authorizedOrgIds.length > 0
          ? inArray(contract.org_id, scope.authorizedOrgIds)
          : auth.orgId
            ? eq(contract.org_id, auth.orgId)
            : sql`FALSE`;

    const conditions = [
      orgScopeClause,
      sql`${contract.deleted_at} IS NULL`,
      sql`COALESCE(${contract.direction}::text, 'receivable') != 'payable'`,
      sql`COALESCE(${contract.contract_type}::text, 'lease') != 'head_lease'`,
      sql`${contract.contract_status} IN ('active', 'notice_served', 'holding_over')`,
    ];

    if (propertyId && propertyId !== "all") {
      conditions.push(eq(property.id, propertyId));
    }

    if (!scope.hasDelegatedAccess && !auth.isSuperAdmin && !auth.isPortfolioRole && auth.clientAccountId) {
      conditions.push(eq(contract.client_account_id, auth.clientAccountId));
    }

    const contractsList = await db
      .select({
        contract: contract,
        space: space,
        building: building,
        property: property,
        occupant: occupant,
      })
      .from(contract)
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .leftJoin(occupant, eq(contract.occupant_id, occupant.id))
      .where(and(...conditions))
      .orderBy(asc(contract.end_date));

    const scopedContracts = contractsList.filter((c) =>
      scope.canAccessPropertyRecord({
        recordOrgId: c.contract.org_id,
        propertyId: c.property?.id || null,
        occupantName: c.occupant?.occupant_name || null,
        floorName: c.space?.floor_name || null,
        spaceName: c.space?.space_name || null,
      })
    );

    const contractIds = scopedContracts.map((c) => c.contract.id);
    const chargesByContract = new Map<string, number>();
    if (contractIds.length > 0) {
      const chargeRows = await db
        .select()
        .from(contract_charge)
        .where(and(inArray(contract_charge.contract_id, contractIds), sql`${contract_charge.deleted_at} IS NULL`));
      for (const ch of chargeRows) {
        if (ch.is_included) continue;
        const rawRate = parseFloat(String(ch.rate || "0"));
        const rate = ch.rate_period === "year" ? rawRate / 12 : rawRate;
        const qty = parseFloat(String(ch.quantity_basis || "1")) || 1;
        const basis = String(ch.calc_basis || "").toLowerCase();
        const amt =
          basis === "fixed" || basis === "lump_sum"
            ? rate
            : basis === "per_area" || basis === "per_sqft" || basis === "per_seat" || basis === "per_slot"
            ? rate * qty
            : rate;
        chargesByContract.set(ch.contract_id, (chargesByContract.get(ch.contract_id) || 0) + amt);
      }
    }

    const pipelineItems = scopedContracts.map((c) => {
      const expDate = new Date(c.contract.end_date);
      const diffTime = expDate.getTime() - today.getTime();
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
      const monthsLeft = Math.round(diffDays / 30);

      let alertBucket = "upcoming_12m";
      let priority = "low";
      if (diffDays <= 30) {
        alertBucket = "critical_1m";
        priority = "critical";
      } else if (diffDays <= 90) {
        alertBucket = "urgent_3m";
        priority = "high";
      } else if (diffDays <= 180) {
        alertBucket = "planning_6m";
        priority = "medium";
      }

      const timeBucket =
        diffDays <= 90 ? "0_90" : diffDays <= 180 ? "91_180" : diffDays <= 365 ? "181_365" : "365_plus";

      const renewalStage =
        c.contract.contract_status === "holding_over"
          ? "overholding"
          : c.contract.contract_status === "notice_served"
          ? "notice_served"
          : diffDays <= 30
          ? "in_negotiation"
          : "upcoming";

      const areaSqft = parseFloat(String(c.space?.chargeable_area_sqft || "0")) || 0;
      const monthlyRent = chargesByContract.get(c.contract.id) || 0;

      return {
        id: c.contract.id,
        contract_code: c.contract.contract_code,
        contract_name: `Contract ${c.contract.contract_code}`,
        space_id: c.contract.space_id,
        space_name: c.space?.space_name || "—",
        space_code: c.space?.space_code || "—",
        property_name: c.property?.property_name || "—",
        occupant_id: c.contract.occupant_id,
        occupant_name: c.occupant?.occupant_name || "—",
        occupant_code: c.occupant?.occupant_code || "—",
        chargeable_area: areaSqft,
        monthly_rent: Math.round(monthlyRent),
        start_date: c.contract.start_date,
        end_date: c.contract.end_date,
        expiry_date: c.contract.end_date,
        days_to_expiry: diffDays,
        days_left: diffDays,
        months_left: monthsLeft,
        time_bucket: timeBucket,
        alert_bucket: alertBucket,
        priority,
        status: c.contract.contract_status,
        renewal_stage: renewalStage,
        notice_period_days: Number((c.contract as any).notice_period_days || 60),
        lock_in_end_date: (c.contract as any).lock_in_end_date || undefined,
      };
    });

    const filtered = windowFilter && windowFilter !== "all"
      ? pipelineItems.filter((p) => {
          if (windowFilter === "1") return p.alert_bucket === "critical_1m";
          if (windowFilter === "3") return ["critical_1m", "urgent_3m"].includes(p.alert_bucket);
          if (windowFilter === "6") return ["critical_1m", "urgent_3m", "planning_6m"].includes(p.alert_bucket);
          return true;
        })
      : pipelineItems;

    return NextResponse.json({
      success: true,
      counts: {
        critical_1m: pipelineItems.filter((p) => p.alert_bucket === "critical_1m").length,
        urgent_3m: pipelineItems.filter((p) => p.alert_bucket === "urgent_3m").length,
        planning_6m: pipelineItems.filter((p) => p.alert_bucket === "planning_6m").length,
        upcoming_12m: pipelineItems.filter((p) => p.alert_bucket === "upcoming_12m").length,
      },
      data: filtered,
      leases: filtered,
    });
  } catch (err: any) {
    console.error("Error fetching expiry pipeline:", err);
    return NextResponse.json(
      { error: "Failed to fetch expiry pipeline", message: err.message },
      { status: 500 }
    );
  }
}

/**
 * [Create renewal deal] action from expiry pipeline
 */
export async function POST(req: Request) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!hasAllowedRole(auth, RR_CONTRACT_WRITE_ROLES)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const body = await req.json();
    const { contract_id } = body;

    if (!contract_id) {
      return NextResponse.json({ error: "contract_id is required" }, { status: 400 });
    }

    const [c] = await db
      .select({
        contract: contract,
        space: space,
        building: building,
        property: property,
        occupant: occupant,
      })
      .from(contract)
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .leftJoin(occupant, eq(contract.occupant_id, occupant.id))
      .where(
        and(
          eq(contract.id, contract_id),
          auth.isSuperAdmin
            ? sql`1=1`
            : scope.authorizedOrgIds.length > 0
              ? inArray(contract.org_id, scope.authorizedOrgIds)
              : auth.orgId
                ? eq(contract.org_id, auth.orgId)
                : sql`FALSE`,
          sql`${contract.deleted_at} IS NULL`
        )
      );

    if (
      !c ||
      !scope.canAccessPropertyRecord({
        recordOrgId: c.contract.org_id,
        propertyId: c.property?.id || null,
        occupantName: c.occupant?.occupant_name || null,
        floorName: c.space?.floor_name || null,
        spaceName: c.space?.space_name || null,
      })
    ) {
      return NextResponse.json({ error: "Contract not found or access denied" }, { status: 404 });
    }

    const renewalDealCode = `RNW-${c.contract.contract_code}`;
    const [createdDeal] = await db
      .insert(deal)
      .values({
        org_id: c.contract.org_id,
        client_account_id: c.contract.client_account_id,
        deal_code: renewalDealCode,
        deal_name: `Renewal: ${c.occupant?.occupant_name || c.contract.contract_code}`,
        deal_stage: "proposal",
        probability_percent: 75,
        space_id: c.contract.space_id,
        occupant_id: c.contract.occupant_id,
        estimated_area_sqft: c.space?.chargeable_area_sqft || null,
        estimated_start_date: c.contract.end_date,
        created_by: auth.userId,
        updated_by: auth.userId,
      })
      .returning();

    return NextResponse.json({
      success: true,
      message: `Renewal deal ${createdDeal.deal_code} created successfully`,
      deal: createdDeal,
    }, { status: 201 });
  } catch (err: any) {
    console.error("Error creating renewal deal:", err);
    return NextResponse.json(
      { error: "Failed to create renewal deal", message: err.message },
      { status: 500 }
    );
  }
}
