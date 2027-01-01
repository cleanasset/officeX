import { isValidUuid } from "@/lib/rent-roll/uuid";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { contract, space, building, property, occupant } from "@/db/schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  resolveWorkspaceDelegationScope,
  resolvePropertyRightsForScope,
} from "@/lib/rent-roll/delegation-access";
import { eq, and, sql, inArray } from "drizzle-orm";

/**
 * POST /api/contracts/[id]/terminate
 * Action: Surrender / Terminate Space (Screen S-22 & §4.13)
 * Transitions contract_status to 'terminated', frees the space (occupancy_status='vacant'),
 * and records handover/dilapidations.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const ALLOWED_TERMINATE_ROLES = new Set(["owner", "org_admin", "owner_principal", "property_manager", "super_admin"]);
    if (!auth.isSuperAdmin && !ALLOWED_TERMINATE_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Insufficient permissions to terminate contract" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const body = await req.json();

    const {
      termination_date = new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0],
      reason = "early_surrender",
      dilapidations_amount = "0.00",
      deposit_adjustment_notes = "",
      remarks = "",
    } = body;

    // Fetch existing contract within authorized orgs + delegated properties
    const [existingRow] = await db
      .select({
        contract: contract,
        property_id: property.id,
        floor_name: space.floor_name,
        space_name: space.space_name,
        occupant_name: occupant.occupant_name,
      })
      .from(contract)
      .leftJoin(occupant, eq(contract.occupant_id, occupant.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .where(
        and(
          eq(contract.id, id),
          auth.isSuperAdmin
            ? sql`1=1`
            : scope.authorizedOrgIds.length > 0
              ? inArray(contract.org_id, scope.authorizedOrgIds)
              : eq(contract.org_id, auth.orgId),
          sql`${contract.deleted_at} IS NULL`
        )
      )
      .limit(1);

    if (!existingRow) {
      return NextResponse.json({ error: "Contract not found" }, { status: 404 });
    }

    const existing = existingRow.contract;
    if (
      !auth.isSuperAdmin &&
      !scope.canAccessPropertyRecord({
        recordOrgId: existing.org_id,
        propertyId: existingRow.property_id,
        occupantName: existingRow.occupant_name,
        floorName: existingRow.floor_name,
        spaceName: existingRow.space_name,
      })
    ) {
      return NextResponse.json({ error: "Forbidden: Contract access denied" }, { status: 403 });
    }

    const pmRights = resolvePropertyRightsForScope(scope, {
      propertyId: existingRow.property_id,
      recordOrgId: existing.org_id,
      isSuperAdmin: auth.isSuperAdmin,
    });

    if (pmRights?.evictionNotice === "owner_only") {
      return NextResponse.json(
        {
          error:
            "Owner Reserved Only: Formal lease termination and eviction notices are reserved for the Property Owner.",
        },
        { status: 403 }
      );
    }

    if (existing.contract_status === "terminated") {
      return NextResponse.json(
        { error: "Contract is already terminated." },
        { status: 400 }
      );
    }

    const terminationRemarks = `[Contract Terminated / Surrendered on ${termination_date}] Reason: ${reason}. Dilapidations charged: ₹${dilapidations_amount}.${
      deposit_adjustment_notes ? ` Deposit adjustment: ${deposit_adjustment_notes}.` : ""
    }${remarks ? ` Notes: ${remarks}` : ""}`;

    // 1. Transition contract to terminated
    const [updated] = await db
      .update(contract)
      .set({
        contract_status: "terminated",
        end_date: termination_date,
        remarks: existing.remarks
          ? `${existing.remarks}\n${terminationRemarks}`
          : terminationRemarks,
        updated_by: auth.userId,
        updated_at: new Date(),
      })
      .where(eq(contract.id, id))
      .returning();

    // 2. Free demised space back to vacant ONLY when this is not a payable head-lease and no other active/future receivable leases share the space (UC4/UC5)
    let spaceReleased = false;
    if (existing.space_id && existing.direction !== "payable" && existing.contract_type !== "head_lease") {
      const remainingActive = await db
        .select({ id: contract.id })
        .from(contract)
        .where(
          and(
            eq(contract.space_id, existing.space_id),
            sql`${contract.id} != ${id}`,
            sql`${contract.deleted_at} IS NULL`,
            sql`COALESCE(${contract.direction}::text, 'receivable') != 'payable'`,
            sql`COALESCE(${contract.contract_type}::text, 'lease') != 'head_lease'`,
            sql`${contract.contract_status} IN ('active', 'future', 'notice_served', 'holding_over')`
          )
        )
        .limit(1);

      if (remainingActive.length === 0) {
        await db
          .update(space)
          .set({ occupancy_status: "vacant" })
          .where(eq(space.id, existing.space_id));
        spaceReleased = true;
      }
    }

    return NextResponse.json({
      success: true,
      space_released: spaceReleased,
      message: spaceReleased
        ? `Contract ${existing.contract_code} terminated and demised space released back to 'vacant'.`
        : `Contract ${existing.contract_code} terminated; demised space remains occupied by active co-working/member lease(s).`,
      contract: updated,
    });
  } catch (error: any) {
    console.error("POST /api/contracts/[id]/terminate error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to terminate contract" },
      { status: 500 }
    );
  }
}
