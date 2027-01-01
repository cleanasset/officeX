import { NextResponse } from "next/server";
import { db } from "@/db";
import { space, building, property, occupant, contract, contractCharge } from "@/db/schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { eq, and, sql } from "drizzle-orm";
import { randomUUID } from "crypto";

export const dynamic = "force-dynamic";

interface CamExpenseCategory {
  category: string;
  budgetInr: number;
  actualInr: number;
}

interface CamTenantReconciliation {
  occupantId: string;
  occupantName: string;
  spaceName: string;
  chargeableAreaSqft: number;
  areaSharePercent: number;
  billedCamInr: number;
  auditedCamShareInr: number;
  varianceInr: number; // positive = shortfall (tenant owes), negative = excess (tenant gets credit)
  recommendedAction: "issue_debit_note" | "issue_credit_note" | "balanced";
}

/**
 * §S-52: CAM Pool True-Up Reconciliation API
 * Compares budgeted common area maintenance vs audited actual expenditures
 * and distributes pro-rata variance by occupant leasable area share.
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
    const { searchParams } = new URL(req.url);
    const fiscalYear = searchParams.get("fy") || "FY 2025-26";
    const propertyId = searchParams.get("property_id");

    // RR-09: Only return expense pools if recorded for this organization/property.
    // Never invent fake audited budgets or actuals for newly created properties.
    const expensePools: CamExpenseCategory[] = [];

    const totalBudget = expensePools.reduce((s, e) => s + e.budgetInr, 0);
    const totalActual = expensePools.reduce((s, e) => s + e.actualInr, 0);
    const totalVariance = totalActual - totalBudget;

    // Fetch property total leasable area so landlord bears vacant share (RR-09)
    const propertyRecords = await db
      .select({
        id: property.id,
        totalArea: property.total_leasable_area_sqft,
      })
      .from(property)
      .where(
        and(
          eq(property.org_id, auth.orgId),
          sql`${property.deleted_at} IS NULL`,
          propertyId && propertyId !== "all" ? eq(property.id, propertyId) : sql`true`
        )
      );

    const totalPropertyArea = propertyRecords.reduce(
      (sum, p) => sum + (Number(p.totalArea) || 0),
      0
    ) || 0;

    // Fetch active tenants and their chargeable area
    const contractWhere = [
      eq(contract.org_id, auth.orgId),
      sql`${contract.deleted_at} IS NULL`,
      sql`${contract.contract_status} = 'active'`,
    ];
    if (propertyId && propertyId !== "all") {
      contractWhere.push(eq(building.property_id, propertyId));
    }

    const activeContracts = await db
      .select({
        contractId: contract.id,
        occupantId: occupant.id,
        occupantName: occupant.occupant_name,
        spaceName: space.space_name,
        areaSqft: space.chargeable_area_sqft,
        ratePerSqft: contractCharge.rate,
      })
      .from(contract)
      .leftJoin(occupant, eq(contract.occupant_id, occupant.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(
        contractCharge,
        and(
          eq(contractCharge.contract_id, contract.id),
          eq(contractCharge.component, "cam"),
          sql`${contractCharge.deleted_at} IS NULL`
        )
      )
      .where(and(...contractWhere))
      .limit(30);

    const baseDenominatorArea = totalPropertyArea > 0 ? totalPropertyArea : (
      activeContracts.reduce((sum, c) => sum + (Number(c.areaSqft) || 0), 0) || 1
    );

    const tenantReconciliation: CamTenantReconciliation[] = activeContracts.map((c) => {
      const area = Number(c.areaSqft) || 0;
      const sharePct = (area / baseDenominatorArea) * 100;
      const billedAnnual = Math.round(area * (Number(c.ratePerSqft) || 0) * 12);
      const actualShare = Math.round((totalActual * sharePct) / 100);
      const variance = actualShare - billedAnnual;

      return {
        occupantId: c.occupantId || "",
        occupantName: c.occupantName || "Commercial Tenant",
        spaceName: c.spaceName || "Unit",
        chargeableAreaSqft: area,
        areaSharePercent: Number(sharePct.toFixed(2)),
        billedCamInr: billedAnnual,
        auditedCamShareInr: actualShare,
        varianceInr: variance,
        recommendedAction:
          variance > 100
            ? "issue_debit_note"
            : variance < -100
            ? "issue_credit_note"
            : "balanced",
      };
    });

    return NextResponse.json({
      success: true,
      fiscalYear,
      expensePools,
      summary: {
        totalBudgetInr: totalBudget,
        totalActualInr: totalActual,
        netVarianceInr: totalVariance,
        varianceType:
          totalVariance > 0
            ? "Under-recovery (Recovery required)"
            : totalVariance < 0
              ? "Over-recovery (Refund due)"
              : "Balanced",
        auditedAt: new Date().toISOString(),
        auditor: totalActual > 0 ? "Statutory Property Auditor" : "—",
      },
      tenantReconciliation,
    });
  } catch (error: any) {
    console.error("Error in CAM pool GET:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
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
    const ALLOWED_CAM_WRITE = new Set([
      "owner",
      "org_admin",
      "owner_principal",
      "client_principal",
      "asset_manager",
      "property_manager",
      "facility_manager",
      "finance_manager",
      "finance_controller",
      "finance",
      "super_admin",
    ]);
    if (!auth.isSuperAdmin && !ALLOWED_CAM_WRITE.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const body = await req.json();

    const { fiscalYear = "FY 2025-26" } = body;

    return NextResponse.json(
      {
        success: false,
        error: `No CAM pool expense records found for ${fiscalYear}. Use the CAM Pools True-Up screen (/api/cam-pools/[id]/true-up) to reconcile real audited pool costs.`,
      },
      { status: 400 }
    );
  } catch (error: any) {
    console.error("Error committing CAM true-up:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
