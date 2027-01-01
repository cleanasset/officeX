import { isValidUuid } from "@/lib/rent-roll/uuid";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { space, building, property, contract } from "@/db/schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_PROPERTY_WRITE_ROLES } from "@/lib/rent-roll/permissions";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { eq, and, sql } from "drizzle-orm";

async function findAuthorizedSpace(req: Request, id: string) {
  const auth = getAuthContext(req);
  const scope = await resolveWorkspaceDelegationScope(auth);

  const [row] = await db
    .select({
      space: space,
      property_id: property.id,
      property_name: property.property_name,
    })
    .from(space)
    .leftJoin(building, eq(space.building_id, building.id))
    .leftJoin(property, eq(building.property_id, property.id))
    .where(and(eq(space.id, id), sql`${space.deleted_at} IS NULL`))
    .limit(1);

  if (!row) return { auth, scope, row: null };
  const allowed = scope.canAccessPropertyRecord({
    recordOrgId: row.space.org_id,
    propertyId: row.property_id,
    floorName: row.space.floor_name,
    spaceName: row.space.space_name,
  });
  return { auth, scope, row: allowed ? row.space : null, forbidden: !allowed };
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const access = await findAuthorizedSpace(req, id);
    if (access.forbidden) {
      return NextResponse.json({ error: "Forbidden: Cross-organization space access denied" }, { status: 403 });
    }
    if (!access.row) return NextResponse.json({ error: "Space not found" }, { status: 404 });
    return NextResponse.json({ success: true, data: access.row });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to fetch space", message: err.message }, { status: 500 });
  }
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const access = await findAuthorizedSpace(req, id);
    if (access.forbidden || !hasAllowedRole(access.auth, RR_PROPERTY_WRITE_ROLES)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    if (!access.row) return NextResponse.json({ error: "Space not found" }, { status: 404 });

    const body = await req.json();

    const [updated] = await db
      .update(space)
      .set({
        space_name: body.space_name,
        chargeable_area_sqft: body.chargeable_area_sqft !== undefined ? String(body.chargeable_area_sqft) : undefined,
        carpet_area_sqft:
          body.carpet_area_sqft === undefined
            ? undefined
            : String(body.carpet_area_sqft).trim() !== ""
              ? String(body.carpet_area_sqft)
              : null,
        occupancy_status: body.occupancy_status,
        asset_class:
          body.asset_class !== undefined
            ? ["office", "retail", "industrial", "flex", "parking", "common"].includes(String(body.asset_class))
              ? String(body.asset_class)
              : undefined
            : undefined,
        built_up_area_sqft:
          body.built_up_area_sqft === undefined
            ? undefined
            : String(body.built_up_area_sqft).trim() !== ""
              ? String(body.built_up_area_sqft)
              : null,
        super_area_sqft:
          body.super_area_sqft === undefined
            ? undefined
            : String(body.super_area_sqft).trim() !== ""
              ? String(body.super_area_sqft)
              : null,
        updated_by: access.auth.userId,
        updated_at: new Date(),
      })
      .where(and(eq(space.id, id), eq(space.org_id, access.row.org_id)))
      .returning();

    return NextResponse.json({ success: true, data: updated });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to update space", message: err.message }, { status: 500 });
  }
}

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const access = await findAuthorizedSpace(req, id);
    const ALLOWED_SPACE_DELETE_ROLES = new Set([
      "owner",
      "org_admin",
      "owner_principal",
      "super_admin",
    ]);
    if (access.forbidden || (!access.auth.isSuperAdmin && !ALLOWED_SPACE_DELETE_ROLES.has(access.auth.role))) {
      return NextResponse.json(
        { error: "Forbidden: Only owners or organization admins can delete spaces" },
        { status: 403 }
      );
    }
    if (!access.row) return NextResponse.json({ error: "Space not found" }, { status: 404 });

    // Safeguard: never delete a space linked to an active/future/notice lease
    const [activeLease] = await db
      .select({ id: contract.id, code: contract.contract_code, status: contract.contract_status })
      .from(contract)
      .where(
        and(
          eq(contract.space_id, id),
          eq(contract.org_id, access.row.org_id),
          sql`${contract.deleted_at} IS NULL`,
          sql`${contract.contract_status} IN ('active', 'future', 'notice_served', 'holding_over')`
        )
      )
      .limit(1);

    if (activeLease) {
      return NextResponse.json(
        {
          error: "ACTIVE_LEASE_LINKED",
          message: `Cannot delete unit "${access.row.space_name}" because it has an active lease (${activeLease.code}). Terminate or reassign the lease first.`,
        },
        { status: 409 }
      );
    }

    await db
      .update(space)
      .set({ deleted_at: new Date(), updated_by: access.auth.userId })
      .where(and(eq(space.id, id), eq(space.org_id, access.row.org_id)));

    return NextResponse.json({ success: true, message: "Space deleted successfully" });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to delete space", message: err.message }, { status: 500 });
  }
}
