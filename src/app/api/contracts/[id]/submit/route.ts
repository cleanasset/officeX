import { isValidUuid } from "@/lib/rent-roll/uuid";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { contract, building, property, space, task } from "@/db/schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_CONTRACT_WRITE_ROLES } from "@/lib/rent-roll/permissions";
import { resolvePropertyRightsForScope, resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { validateCsrf } from "@/lib/csrf";
import { eq, and, sql, inArray } from "drizzle-orm";

/**
 * RR-CONT-01, RR-CONT-13: Submit Contract for Approval
 * - approval_status = submitted, contract_status = draft (pending approval)
 * - Approvers notified via task creation (§S-66, §S-06)
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const csrf = validateCsrf(req);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed" }, { status: 403 });
    }
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!hasAllowedRole(auth, RR_CONTRACT_WRITE_ROLES)) {
      return NextResponse.json({ error: "Forbidden: Insufficient permissions to submit contracts" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const allowedOrgIds = scope.authorizedOrgIds.length ? scope.authorizedOrgIds : [auth.orgId];
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const [row] = await db
      .select({ contract: contract, propertyId: property.id })
      .from(contract)
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .where(
        and(
          eq(contract.id, id),
          auth.isSuperAdmin ? sql`1=1` : inArray(contract.org_id, allowedOrgIds),
          sql`${contract.deleted_at} IS NULL`
        )
      );

    const existing = row?.contract;
    if (!existing || (!auth.isSuperAdmin && !scope.canAccessPropertyRecord({ recordOrgId: existing.org_id, propertyId: row?.propertyId }))) {
      return NextResponse.json({ error: "Contract not found" }, { status: 404 });
    }

    const pmRights = resolvePropertyRightsForScope(scope, {
      propertyId: row?.propertyId || null,
      recordOrgId: existing.org_id,
      isSuperAdmin: auth.isSuperAdmin,
    });
    if (pmRights?.leaseIssuance === "restricted") {
      return NextResponse.json(
        { error: "Restricted: Lease Agreement Issuance is disabled by the Property Owner." },
        { status: 403 }
      );
    }

    if (existing.contract_status !== "draft") {
      return NextResponse.json(
        { error: `Cannot submit contract with status '${existing.contract_status}'. Only draft contracts can be submitted.` },
        { status: 400 }
      );
    }
    if (existing.approval_status === "submitted") {
      return NextResponse.json(
        { error: "Contract is already submitted for approval" },
        { status: 400 }
      );
    }

    // Update contract status
    const [updated] = await db
      .update(contract)
      .set({
        approval_status: "submitted",
        updated_by: auth.userId,
        updated_at: new Date(),
      })
      .where(eq(contract.id, id))
      .returning();

    // Create approval task for approvers (§S-06)
    const [approvalTask] = await db
      .insert(task)
      .values({
        org_id: existing.org_id,
        client_account_id: existing.client_account_id,
        task_type: "contract_approval",
        title: `Contract Approval Required: ${existing.contract_code}`,
        description: `Contract ${existing.contract_code} submitted for approval by user ${auth.userId}`,
        priority: "high",
        status: "pending",
        contract_id: existing.id,
        created_by: auth.userId,
        updated_by: auth.userId,
      })
      .returning();

    return NextResponse.json({
      success: true,
      message: "Contract submitted for approval successfully",
      contract: updated,
      task: approvalTask,
    });
  } catch (err: any) {
    console.error("Error submitting contract:", err);
    return NextResponse.json(
      { error: "Failed to submit contract", message: err.message },
      { status: 500 }
    );
  }
}
