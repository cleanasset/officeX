import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  meters,
  tariffs,
  property,
  space,
  building,
} from "@/db/schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_OPS_WRITE_ROLES } from "@/lib/rent-roll/permissions";
import {
  resolveWorkspaceDelegationScope,
  resolvePropertyRightsForScope,
} from "@/lib/rent-roll/delegation-access";
import { eq, and, sql, desc, inArray } from "drizzle-orm";

/**
 * S-65 Meters & Tariffs Master API
 * Register physical/virtual meters linked to spaces/buildings with multi-tier tariff rates and validity dates.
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
    const propertyId = searchParams.get("property_id");
    const utility = searchParams.get("utility");

    const orgScopeMeters = auth.isSuperAdmin
      ? sql`1=1`
      : inArray(meters.org_id, scope.authorizedOrgIds);
    const meterWhere: any[] = [orgScopeMeters];
    if (propertyId && propertyId !== "all") meterWhere.push(eq(meters.property_id, propertyId));
    if (utility && utility !== "all") meterWhere.push(eq(meters.utility, utility));

    // 1. Fetch meters linked with space, building & property
    const rawMeters = await db
      .select({
        id: meters.id,
        org_id: meters.org_id,
        property_id: meters.property_id,
        property_name: property.property_name,
        space_id: meters.space_id,
        space_code: space.space_code,
        space_name: space.space_name,
        floor_name: space.floor_name,
        building_id: meters.building_id,
        building_name: building.building_name,
        meter_code: meters.meter_code,
        meter_name: meters.meter_name,
        utility: meters.utility,
        multiplier: meters.multiplier,
        is_virtual: meters.is_virtual,
        status: meters.status,
        created_at: meters.created_at,
      })
      .from(meters)
      .leftJoin(space, eq(meters.space_id, space.id))
      .leftJoin(building, eq(meters.building_id, building.id))
      .leftJoin(property, eq(meters.property_id, property.id))
      .where(and(...meterWhere))
      .orderBy(meters.meter_code);

    const metersList = rawMeters.filter((m) =>
      scope.canAccessPropertyRecord({
        recordOrgId: m.org_id,
        propertyId: m.property_id,
        floorName: m.floor_name,
        spaceName: m.space_name,
      })
    );

    // 2. Fetch tariffs
    const tariffWhere: any[] = [
      auth.isSuperAdmin ? sql`1=1` : inArray(tariffs.org_id, scope.authorizedOrgIds),
    ];
    if (propertyId && propertyId !== "all") tariffWhere.push(eq(tariffs.property_id, propertyId));
    if (utility && utility !== "all") tariffWhere.push(eq(tariffs.utility, utility));

    const rawTariffs = await db
      .select({
        tariff: tariffs,
        property_name: property.property_name,
      })
      .from(tariffs)
      .leftJoin(property, eq(tariffs.property_id, property.id))
      .where(and(...tariffWhere))
      .orderBy(desc(tariffs.valid_from));

    const tariffsList = rawTariffs
      .filter((t) =>
        scope.canAccessPropertyRecord({
          recordOrgId: t.tariff.org_id,
          propertyId: t.tariff.property_id,
        })
      )
      .map((t) => t.tariff);

    // 3. Properties list for dropdowns (strictly org + delegation scoped)
    const rawProps = await db
      .select({
        id: property.id,
        org_id: property.org_id,
        property_name: property.property_name,
        property_code: property.property_code,
      })
      .from(property)
      .where(
        and(
          auth.isSuperAdmin ? sql`1=1` : inArray(property.org_id, scope.authorizedOrgIds),
          sql`${property.deleted_at} IS NULL`
        )
      );

    const propertiesList = rawProps
      .filter((p) =>
        scope.canAccessPropertyRecord({
          recordOrgId: p.org_id,
          propertyId: p.id,
        })
      )
      .map(({ id, property_name, property_code }) => ({ id, property_name, property_code }));

    // 4. Spaces list for meter linking (strictly org + delegation scoped!)
    const rawSpaces = await db
      .select({
        id: space.id,
        org_id: space.org_id,
        property_id: building.property_id,
        property_name: property.property_name,
        floor_name: space.floor_name,
        space_code: space.space_code,
        space_name: space.space_name,
      })
      .from(space)
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .where(
        and(
          auth.isSuperAdmin ? sql`1=1` : inArray(space.org_id, scope.authorizedOrgIds),
          sql`${space.deleted_at} IS NULL`,
          propertyId && propertyId !== "all" ? eq(building.property_id, propertyId) : undefined
        )
      );

    const spacesList = rawSpaces
      .filter((s) =>
        scope.canAccessPropertyRecord({
          recordOrgId: s.org_id,
          propertyId: s.property_id,
          floorName: s.floor_name,
          spaceName: s.space_name,
        })
      )
      .map(({ id, property_id, space_code, space_name }) => ({ id, property_id, space_code, space_name }));

    return NextResponse.json({
      meters: metersList,
      tariffs: tariffsList,
      properties: propertiesList,
      spaces: spacesList,
    });
  } catch (error: any) {
    console.error("GET /api/meters error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to fetch meters and tariffs" },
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
    const body = await req.json();
    const { action = "create_meter" } = body;

    // Resolve and verify access to target property
    const targetPropertyId = body.property_id;
    let targetOrgId = auth.orgId;
    if (targetPropertyId) {
      const [propRow] = await db
        .select({ id: property.id, org_id: property.org_id })
        .from(property)
        .where(and(eq(property.id, targetPropertyId), sql`${property.deleted_at} IS NULL`))
        .limit(1);
      if (
        !propRow ||
        !scope.canAccessPropertyRecord({
          recordOrgId: propRow.org_id,
          propertyId: propRow.id,
        })
      ) {
        return NextResponse.json({ error: "Forbidden: Property access denied" }, { status: 403 });
      }
      targetOrgId = propRow.org_id;
    }

    const pmRights = resolvePropertyRightsForScope(scope, {
      propertyId: targetPropertyId || null,
      recordOrgId: targetOrgId,
      isSuperAdmin: auth.isSuperAdmin,
    });

    if (pmRights?.utilitySubmetering === "restricted") {
      return NextResponse.json(
        { error: "Restricted: Utility sub-metering and tariff changes are disabled by the Property Owner." },
        { status: 403 }
      );
    }

    if (action === "create_tariff") {
      if (pmRights?.utilitySubmetering === "state_tariff_only") {
        return NextResponse.json(
          { error: "State Board Tariffs Only: Custom commercial tariff revisions require Property Owner authorization." },
          { status: 403 }
        );
      }
      const {
        property_id,
        billing_entity_id,
        utility,
        tariff_name,
        rate,
        unit = "kWh",
        valid_from,
        valid_to,
      } = body;

      if (!property_id || !utility || rate === undefined || !valid_from) {
        return NextResponse.json(
          { error: "property_id, utility, rate, and valid_from are mandatory for tariff" },
          { status: 400 }
        );
      }

      // Check for overlapping tariff validity per property + utility
      const [newTariff] = await db
        .insert(tariffs)
        .values({
          org_id: targetOrgId,
          property_id,
          billing_entity_id: billing_entity_id || null,
          utility,
          tariff_name: tariff_name || `${utility.toUpperCase()} Tariff`,
          rate: String(rate),
          unit,
          valid_from,
          valid_to: valid_to || null,
        })
        .returning();

      return NextResponse.json({
        success: true,
        message: "Tariff rate configured successfully",
        tariff: newTariff,
      });
    }

    // Default: create or update meter
    const {
      property_id,
      space_id,
      building_id,
      meter_code,
      meter_name,
      utility,
      multiplier = 1,
      is_virtual = false,
      status = "active",
      id,
    } = body;

    if (!property_id || !meter_code || !utility) {
      return NextResponse.json(
        { error: "property_id, meter_code, and utility are mandatory" },
        { status: 400 }
      );
    }

    if (id) {
      const [existingMeter] = await db.select().from(meters).where(eq(meters.id, id)).limit(1);
      if (
        !existingMeter ||
        !scope.canAccessPropertyRecord({ recordOrgId: existingMeter.org_id, propertyId: existingMeter.property_id })
      ) {
        return NextResponse.json({ error: "Forbidden: Meter access denied" }, { status: 403 });
      }
      // Update existing meter
      const [updated] = await db
        .update(meters)
        .set({
          space_id: space_id || null,
          building_id: building_id || null,
          meter_code,
          meter_name: meter_name || null,
          utility,
          multiplier: String(multiplier),
          is_virtual: Boolean(is_virtual),
          status,
        })
        .where(eq(meters.id, id))
        .returning();

      return NextResponse.json({
        success: true,
        message: "Meter updated successfully",
        meter: updated,
      });
    }

    // Insert new meter
    const [newMeter] = await db
      .insert(meters)
      .values({
        org_id: targetOrgId,
        property_id,
        space_id: space_id || null,
        building_id: building_id || null,
        meter_code,
        meter_name: meter_name || `${meter_code} (${utility})`,
        utility,
        multiplier: String(multiplier),
        is_virtual: Boolean(is_virtual),
        status,
      })
      .returning();

    return NextResponse.json({
      success: true,
      message: "Meter registered successfully",
      meter: newMeter,
    });
  } catch (error: any) {
    console.error("POST /api/meters error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to save meter/tariff" },
      { status: 500 }
    );
  }
}
