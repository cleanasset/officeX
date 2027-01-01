import { NextResponse } from "next/server";
import { db } from "@/db";
import { building, property } from "@/db/schema";
import { validateRequiredFields } from "@/db/validation";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_PROPERTY_WRITE_ROLES } from "@/lib/rent-roll/permissions";
import { writeRentRollAuditLog } from "@/lib/rent-roll/audit-helper";
import { sanitizeApiError } from "@/lib/rent-roll/sanitize-error";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { eq, and, sql, desc } from "drizzle-orm";

/**
 * RR-CONT-11, §S-12: Buildings CRUD
 */
export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const auth = getAuthContext(req);
    const { searchParams } = new URL(req.url);
    const propertyId = searchParams.get("property_id");

    const conditions = [
      eq(building.org_id, auth.orgId),
      sql`${building.deleted_at} IS NULL`,
    ];
    if (propertyId) conditions.push(eq(building.property_id, propertyId));
    if (!auth.isPortfolioRole && auth.clientAccountId) {
      conditions.push(eq(building.client_account_id, auth.clientAccountId));
    }

    const list = await db
      .select({
        building: building,
        property_name: property.property_name,
      })
      .from(building)
      .leftJoin(property, eq(building.property_id, property.id))
      .where(and(...conditions))
      .orderBy(desc(building.created_at));

    return NextResponse.json({ success: true, data: list.map(l => ({ ...l.building, property_name: l.property_name })) });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to fetch buildings", message: sanitizeApiError(err, "Failed to fetch buildings") }, { status: 500 });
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
    if (!hasAllowedRole(auth, RR_PROPERTY_WRITE_ROLES)) {
      return NextResponse.json({ error: "Forbidden: Insufficient permissions to create buildings" }, { status: 403 });
    }

    const scope = await resolveWorkspaceDelegationScope(auth);
    const body = await req.json();

    let resolvedOrgId = auth.orgId;
    if (body.property_id) {
      const [propRow] = await db
        .select({ id: property.id, org_id: property.org_id, source_row_id: property.source_row_id })
        .from(property)
        .where(and(eq(property.id, body.property_id), sql`${property.deleted_at} IS NULL`))
        .limit(1);

      if (!propRow) {
        return NextResponse.json({ error: "Parent property not found" }, { status: 404 });
      }
      const allowedProp =
        auth.isSuperAdmin ||
        scope.canAccessPropertyRecord({
          recordOrgId: propRow.org_id,
          propertyId: propRow.id,
        });
      if (!allowedProp) {
        return NextResponse.json({ error: "Forbidden: Cross-organization property access denied" }, { status: 403 });
      }
      resolvedOrgId = propRow.org_id;
    }

    if (body.org_id && body.org_id !== resolvedOrgId && !auth.isSuperAdmin) {
      if (!scope.authorizedOrgIds.includes(body.org_id)) {
        return NextResponse.json({ error: "Forbidden: Cross-organization building creation denied" }, { status: 403 });
      }
      resolvedOrgId = body.org_id;
    }

    const payload = {
      ...body,
      org_id: resolvedOrgId,
      client_account_id: auth.isSuperAdmin ? (body.client_account_id || auth.clientAccountId) : auth.clientAccountId,
      building_name: body.building_name,
      building_code: body.building_code,
      property_id: body.property_id,
    };

    const reqVal = validateRequiredFields("building", payload);
    if (!reqVal.isValid) {
      return NextResponse.json({ error: "Validation failed", details: reqVal.errors }, { status: 422 });
    }

    const [inserted] = await db
      .insert(building)
      .values({
        org_id: payload.org_id,
        client_account_id: payload.client_account_id,
        property_id: payload.property_id,
        building_name: payload.building_name,
        building_code: payload.building_code,
        floors: body.floors ? Number(body.floors) : body.floors_count ? Number(body.floors_count) : null,
        total_area_sqft: body.total_area_sqft ? String(body.total_area_sqft) : null,
        total_seats: body.total_seats ? Number(body.total_seats) : null,
        created_by: auth.userId,
        updated_by: auth.userId,
      })
      .returning();

    await writeRentRollAuditLog({
      orgId: payload.org_id,
      actorEmail: auth.userEmail,
      actorRole: auth.role,
      entityName: `building:${inserted.building_code || inserted.building_name}`,
      action: "CREATE_BUILDING",
      newValues: { id: inserted.id, building_name: inserted.building_name, property_id: inserted.property_id },
    });

    return NextResponse.json({ success: true, data: inserted }, { status: 201 });
  } catch (err: any) {
    console.error("POST /api/buildings error:", err);
    return NextResponse.json({ error: "Failed to create building", message: sanitizeApiError(err, "Failed to create building") }, { status: 500 });
  }
}
