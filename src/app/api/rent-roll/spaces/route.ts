import { NextResponse } from "next/server";
import { db } from "@/db";
import { space, building, property } from "@/db/schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { eq, and, sql, desc, inArray } from "drizzle-orm";

export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const auth = getAuthContext(req);
    const scope = await resolveWorkspaceDelegationScope(auth);
    const { searchParams } = new URL(req.url);
    const buildingId = searchParams.get("building_id");

    const conditions = [
      auth.isSuperAdmin
        ? sql`1=1`
        : inArray(space.org_id, scope.authorizedOrgIds),
      sql`${space.deleted_at} IS NULL`,
    ];
    if (buildingId) conditions.push(eq(space.building_id, buildingId));

    const list = await db
      .select({
        space: space,
        building_name: building.building_name,
        property_id: property.id,
        property_name: property.property_name,
      })
      .from(space)
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .where(
        and(
          ...conditions,
          sql`(${building.id} IS NULL OR ${building.deleted_at} IS NULL)`,
          sql`(${property.id} IS NULL OR ${property.deleted_at} IS NULL)`
        )
      )
      .orderBy(desc(space.created_at));

    const filteredList = list.filter((l) =>
      scope.canAccessPropertyRecord({
        recordOrgId: l.space.org_id,
        propertyId: l.property_id,
        floorName: l.space.floor_name,
        spaceName: l.space.space_name,
      })
    );

    return NextResponse.json({
      success: true,
      data: filteredList.map((l) => ({
        ...l.space,
        building_name: l.building_name,
        property_id: l.property_id,
        property_name: l.property_name,
      })),
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: "Failed to fetch spaces", message: err.message },
      { status: 500 }
    );
  }
}
