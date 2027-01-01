import { isValidUuid } from "@/lib/rent-roll/uuid";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { building } from "@/db/schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_PROPERTY_WRITE_ROLES, RR_OWNER_ADMIN_ROLES } from "@/lib/rent-roll/permissions";
import { writeRentRollAuditLog } from "@/lib/rent-roll/audit-helper";
import { sanitizeApiError } from "@/lib/rent-roll/sanitize-error";
import { eq, and, sql } from "drizzle-orm";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const [b] = await db
      .select()
      .from(building)
      .where(
        and(
          eq(building.id, id),
          auth.isSuperAdmin ? sql`1=1` : eq(building.org_id, auth.orgId),
          sql`${building.deleted_at} IS NULL`
        )
      );

    if (!b) return NextResponse.json({ error: "Building not found" }, { status: 404 });
    return NextResponse.json({ success: true, data: b });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to fetch building", message: err.message }, { status: 500 });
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
    const auth = getAuthContext(req);
    if (!hasAllowedRole(auth, RR_PROPERTY_WRITE_ROLES)) {
      return NextResponse.json({ error: "Forbidden: Insufficient permissions to update building" }, { status: 403 });
    }
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const body = await req.json();

    const [updated] = await db
      .update(building)
      .set({
        building_name: body.building_name,
        floors: body.floors !== undefined ? Number(body.floors) : body.floors_count !== undefined ? Number(body.floors_count) : undefined,
        total_area_sqft: body.total_area_sqft !== undefined ? String(body.total_area_sqft) : undefined,
        total_seats: body.total_seats !== undefined ? Number(body.total_seats) : undefined,
        updated_by: auth.userId,
        updated_at: new Date(),
      })
      .where(
        and(
          eq(building.id, id),
          auth.isSuperAdmin ? sql`1=1` : eq(building.org_id, auth.orgId),
          sql`${building.deleted_at} IS NULL`
        )
      )
      .returning();

    if (!updated) {
      return NextResponse.json({ error: "Building not found" }, { status: 404 });
    }

    await writeRentRollAuditLog({
      orgId: updated.org_id,
      actorEmail: auth.userEmail,
      actorRole: auth.role,
      entityName: `building:${updated.building_code || updated.building_name}`,
      action: "UPDATE_BUILDING",
      newValues: { id: updated.id, building_name: updated.building_name, floors: updated.floors, total_area_sqft: updated.total_area_sqft },
    });

    return NextResponse.json({ success: true, data: updated });
  } catch (err: any) {
    console.error("PATCH /api/buildings/[id] error:", err);
    return NextResponse.json({ error: "Failed to update building", message: sanitizeApiError(err, "Failed to update building") }, { status: 500 });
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
    const auth = getAuthContext(req);
    if (!hasAllowedRole(auth, RR_OWNER_ADMIN_ROLES)) {
      return NextResponse.json({ error: "Forbidden: Insufficient permissions to delete building" }, { status: 403 });
    }
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const deleted = await db
      .update(building)
      .set({ deleted_at: new Date(), updated_by: auth.userId })
      .where(
        and(
          eq(building.id, id),
          auth.isSuperAdmin ? sql`1=1` : eq(building.org_id, auth.orgId),
          sql`${building.deleted_at} IS NULL`
        )
      )
      .returning({ id: building.id });

    if (deleted.length === 0) {
      return NextResponse.json({ error: "Building not found" }, { status: 404 });
    }

    await writeRentRollAuditLog({
      orgId: auth.orgId,
      actorEmail: auth.userEmail,
      actorRole: auth.role,
      entityName: `building:${id}`,
      action: "DELETE_BUILDING",
      oldValues: { id },
    });

    return NextResponse.json({ success: true, message: "Building deleted successfully" });
  } catch (err: any) {
    console.error("DELETE /api/buildings/[id] error:", err);
    return NextResponse.json({ error: "Failed to delete building", message: sanitizeApiError(err, "Failed to delete building") }, { status: 500 });
  }
}
