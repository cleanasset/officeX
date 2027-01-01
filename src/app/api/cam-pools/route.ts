import { NextResponse } from "next/server";
import { db } from "@/db";
import { camPools, camPoolCosts, property, contract, space } from "@/db/schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_OPS_READ_ROLES, RR_OPS_WRITE_ROLES } from "@/lib/rent-roll/permissions";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { eq, desc, and, sql, inArray } from "drizzle-orm";

export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!hasAllowedRole(auth, RR_OPS_READ_ROLES)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const { searchParams } = new URL(req.url);
    const propertyId = searchParams.get("property_id");

    const rawPools = await db
      .select()
      .from(camPools)
      .where(
        auth.isSuperAdmin
          ? sql`1=1`
          : scope.authorizedOrgIds.length > 0
            ? inArray(camPools.org_id, scope.authorizedOrgIds)
            : eq(camPools.org_id, auth.orgId)
      )
      .orderBy(desc(camPools.created_at));

    let pools = rawPools.filter((p) =>
      scope.canAccessPropertyRecord({
        recordOrgId: p.org_id,
        propertyId: p.property_id,
      })
    );

    if (propertyId && propertyId !== "all") {
      pools = pools.filter((p) => p.property_id === propertyId);
    }

    // Fetch costs for each pool
    const poolsWithDetails = await Promise.all(
      pools.map(async (p) => {
        const costs = await db
          .select()
          .from(camPoolCosts)
          .where(eq(camPoolCosts.pool_id, p.id));

        const totalBudget = costs.reduce(
          (sum, c) => sum + parseFloat(c.budget_amount || "0"),
          0
        );
        const totalActual = costs.reduce(
          (sum, c) => sum + parseFloat(c.actual_cost || "0"),
          0
        );
        const totalVariance = totalActual - totalBudget;

        return {
          ...p,
          costs,
          calculated_budget: totalBudget,
          calculated_actual: totalActual,
          variance: totalVariance,
        };
      })
    );

    return NextResponse.json({
      success: true,
      pools: poolsWithDetails,
      count: poolsWithDetails.length,
    });
  } catch (err: any) {
    console.error("GET /api/cam-pools error:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to fetch CAM pools" },
      { status: 500 }
    );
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
    if (!hasAllowedRole(auth, RR_OPS_WRITE_ROLES)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const body = await req.json().catch(() => ({}));

    if (!body.pool_name || !body.financial_year) {
      return NextResponse.json(
        { error: "Pool name and financial year (e.g. FY 2026-27) are required" },
        { status: 400 }
      );
    }

    // Resolve target property strictly from authorized / delegated properties
    const candidateProps = await db
      .select({ id: property.id, org_id: property.org_id })
      .from(property)
      .where(
        and(
          sql`${property.deleted_at} IS NULL`,
          auth.isSuperAdmin
            ? sql`1=1`
            : scope.authorizedOrgIds.length > 0
              ? inArray(property.org_id, scope.authorizedOrgIds)
              : eq(property.org_id, auth.orgId)
        )
      );

    const accessibleProps = candidateProps.filter((p) =>
      scope.canAccessPropertyRecord({ recordOrgId: p.org_id, propertyId: p.id })
    );

    const targetProp = body.property_id
      ? accessibleProps.find((p) => p.id === body.property_id)
      : accessibleProps[0];

    if (!targetProp) {
      return NextResponse.json(
        { error: body.property_id ? "Forbidden: Property access denied" : "No accessible property found to attach CAM pool" },
        { status: body.property_id ? 403 : 400 }
      );
    }

    const annualBudget = parseFloat(body.annual_budget || "0");
    const totalArea = parseFloat(body.total_apportionment_area || "0");

    // 1. Create CAM Pool under property owner org
    const [newPool] = await db
      .insert(camPools)
      .values({
        org_id: targetProp.org_id,
        property_id: targetProp.id,
        pool_name: body.pool_name,
        financial_year: body.financial_year,
        annual_budget: annualBudget.toFixed(2),
        apportionment_method: body.apportionment_method || "area_weighted",
        total_apportionment_area: totalArea.toFixed(2),
        status: "active",
      })
      .returning();

    // 2. Insert standard CAM cost categories if provided or use standard CRE breakdown
    const defaultCategories = body.categories || [
      { category: "Security & Guarding Services", budget: annualBudget * 0.22, actual: annualBudget * 0.22 },
      { category: "Housekeeping & Waste Management", budget: annualBudget * 0.18, actual: annualBudget * 0.18 },
      { category: "HVAC & Electrical Substation AMC", budget: annualBudget * 0.28, actual: annualBudget * 0.28 },
      { category: "Common Area Power & DG Fuel", budget: annualBudget * 0.16, actual: annualBudget * 0.16 },
      { category: "Water Supply & Sewage Treatment (STP)", budget: annualBudget * 0.08, actual: annualBudget * 0.08 },
      { category: "Landscaping, Horticulture & Façade", budget: annualBudget * 0.08, actual: annualBudget * 0.08 },
    ];

    for (const cat of defaultCategories) {
      const bAmt = parseFloat(cat.budget || cat.budget_amount || "0");
      const aAmt = parseFloat(cat.actual || cat.actual_cost || "0");
      await db.insert(camPoolCosts).values({
        pool_id: newPool.id,
        category: cat.category,
        budget_amount: bAmt.toFixed(2),
        actual_cost: aAmt.toFixed(2),
        variance: (aAmt - bAmt).toFixed(2),
        period: body.financial_year,
        notes: cat.notes || "Annual audited operational expenses",
      });
    }

    return NextResponse.json({
      success: true,
      pool: newPool,
      message: `CAM Pool ${newPool.pool_name} created successfully with categories.`,
    });
  } catch (err: any) {
    console.error("POST /api/cam-pools error:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to create CAM pool" },
      { status: 500 }
    );
  }
}
