import { NextResponse } from "next/server";
import { db } from "@/db";
import { space, building, property } from "@/db/schema";
import { validateRequiredFields } from "@/db/validation";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_PROPERTY_WRITE_ROLES } from "@/lib/rent-roll/permissions";
import { writeRentRollAuditLog } from "@/lib/rent-roll/audit-helper";
import { sanitizeApiError } from "@/lib/rent-roll/sanitize-error";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { eq, and, sql, desc, inArray } from "drizzle-orm";

/**
 * RR-CONT-11, §S-13: Spaces CRUD
 */
export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const auth = getAuthContext(req);
    const scope = await resolveWorkspaceDelegationScope(auth);
    const { searchParams } = new URL(req.url);
    const buildingId = searchParams.get("building_id");
    const occupancyStatus = searchParams.get("occupancy_status");

    const conditions = [
      auth.isSuperAdmin
        ? sql`1=1`
        : inArray(space.org_id, scope.authorizedOrgIds),
      sql`${space.deleted_at} IS NULL`,
    ];
    if (buildingId) conditions.push(eq(space.building_id, buildingId));
    if (occupancyStatus) conditions.push(eq(space.occupancy_status, occupancyStatus as any));
    if (!scope.hasDelegatedAccess && !auth.isSuperAdmin && !auth.isPortfolioRole && auth.clientAccountId) {
      conditions.push(eq(space.client_account_id, auth.clientAccountId));
    }

    const list = await db
      .select({
        space: space,
        building_name: building.building_name,
        property_name: property.property_name,
        property_id: property.id,
      })
      .from(space)
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .where(and(...conditions))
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
      data: filteredList.map(l => {
        let meta: any = {};
        if (l.space.source_row_id && typeof l.space.source_row_id === "string" && l.space.source_row_id.startsWith("{")) {
          try {
            meta = JSON.parse(l.space.source_row_id);
          } catch {}
        }
        return {
          ...l.space,
          building_name: l.building_name,
          property_name: l.property_name,
          property_id: l.property_id,
          fitout_condition: meta.fitout_condition || "Fully Furnished",
          workstations_count: meta.workstations_count || null,
          cabins_count: meta.cabins_count || null,
          meeting_rooms_count: meta.meeting_rooms_count || null,
          standard_rate_psf: meta.standard_rate_psf || null,
        };
      }),
    });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to fetch spaces", message: sanitizeApiError(err, "Failed to fetch spaces") }, { status: 500 });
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
      return NextResponse.json({ error: "Forbidden: Insufficient permissions to create spaces" }, { status: 403 });
    }

    const scope = await resolveWorkspaceDelegationScope(auth);
    const body = await req.json();

    const VALID_SPACE_TYPES = [
      "entire_building",
      "floor",
      "wing",
      "suite",
      "cabin",
      "desk",
      "parking",
      "shed",
      "shop",
      "warehouse",
      "kiosk",
      "atm",
      "ad_space",
      "anchor",
      "meeting_room",
      "open_land",
      "food_court",
    ];

    // Check if batch/array insertion was requested
    const rawItems: any[] = Array.isArray(body)
      ? body
      : Array.isArray(body.spaces)
      ? body.spaces.map((sp: any) => ({
          ...sp,
          building_id: sp.building_id || body.building_id,
          floor_name: sp.floor_name || body.floor_name,
          org_id: sp.org_id || body.org_id,
          client_account_id: sp.client_account_id || body.client_account_id,
        }))
      : [body];

    const insertedSpaces: any[] = [];

    for (let i = 0; i < rawItems.length; i++) {
      const item = rawItems[i];
      const spaceName = (item.space_name || item.name || `Unit ${i + 1}`).trim();
      const randomSuffix = Math.floor(1000 + Math.random() * 9000);
      const spaceCode = item.space_code || `SP-${Date.now().toString().slice(-4)}-${i + 1}`;

      let resolvedOrgId = auth.orgId;
      if (item.building_id) {
        const [bldCheck] = await db
          .select({
            id: building.id,
            org_id: building.org_id,
            property_id: property.id,
            source_row_id: property.source_row_id,
            bldArea: building.total_area_sqft,
            propArea: property.total_leasable_area_sqft,
          })
          .from(building)
          .leftJoin(property, eq(building.property_id, property.id))
          .where(and(eq(building.id, item.building_id), sql`${building.deleted_at} IS NULL`))
          .limit(1);

        if (!bldCheck) {
          return NextResponse.json({ error: `Parent building not found for space "${spaceName}"` }, { status: 404 });
        }
        const allowedBld =
          auth.isSuperAdmin ||
          scope.canAccessPropertyRecord({
            recordOrgId: bldCheck.org_id,
            propertyId: bldCheck.property_id,
            floorName: item.floor_name || item.floor_label,
            spaceName,
          });
        if (!allowedBld) {
          return NextResponse.json({ error: "Forbidden: Cross-organization building access denied" }, { status: 403 });
        }
        resolvedOrgId = bldCheck.org_id;
      }

      if (item.org_id && item.org_id !== resolvedOrgId && !auth.isSuperAdmin && !scope.authorizedOrgIds.includes(item.org_id)) {
        return NextResponse.json({ error: "Forbidden: Cross-organization space creation denied" }, { status: 403 });
      }

      const rawOccupancyInput = String(item.occupancy_status || "vacant").toLowerCase().trim();
      const isSelfOccupied = rawOccupancyInput === "occupied_self" || rawOccupancyInput.includes("self") || rawOccupancyInput.includes("offline");
      const payload = {
        ...item,
        org_id: resolvedOrgId,
        client_account_id: auth.isSuperAdmin ? (item.client_account_id || auth.clientAccountId) : auth.clientAccountId,
        building_id: item.building_id,
        space_code: spaceCode,
        space_name: spaceName,
        chargeable_area_sqft: item.chargeable_area_sqft || item.area_sqft || item.area || "1000",
        is_leasable: item.is_leasable ?? true,
        occupancy_status: rawOccupancyInput.includes("occup") ? "occupied" : "vacant",
      };

      const reqVal = validateRequiredFields("space", payload);
      if (!reqVal.isValid) {
        return NextResponse.json({ error: `Validation failed for space "${spaceName}"`, details: reqVal.errors }, { status: 422 });
      }

      let normalizedSpaceType: any = "suite";
      if (item.space_type || item.unit_type) {
        const st = String(item.space_type || item.unit_type).toLowerCase().trim();
        if (VALID_SPACE_TYPES.includes(st)) {
          normalizedSpaceType = st;
        } else if (st.includes("retail") || st.includes("showroom") || st.includes("shop")) {
          normalizedSpaceType = "shop";
        } else if (st.includes("warehouse") || st.includes("godown") || st.includes("logistics")) {
          normalizedSpaceType = "warehouse";
        } else if (st.includes("shed") || st.includes("industrial") || st.includes("factory")) {
          normalizedSpaceType = "shed";
        } else if (st.includes("kiosk")) {
          normalizedSpaceType = "kiosk";
        } else if (st.includes("atm")) {
          normalizedSpaceType = "atm";
        } else if (st.includes("meeting") || st.includes("conference") || st.includes("boardroom")) {
          normalizedSpaceType = "meeting_room";
        } else if (st.includes("open land") || st.includes("open_land") || st.includes("plot") || st.includes("yard")) {
          normalizedSpaceType = "open_land";
        } else if (st.includes("food court") || st.includes("food_court") || st.includes("foodcourt")) {
          normalizedSpaceType = "food_court";
        } else if (st.includes("anchor")) {
          normalizedSpaceType = "anchor";
        } else if (st.includes("parking")) {
          normalizedSpaceType = "parking";
        } else if (st === "office" || st === "unit" || st === "room" || st === "commercial" || st.includes("suite")) {
          normalizedSpaceType = "suite";
        } else if (st.includes("desk") || st.includes("cowork") || st.includes("workstation")) {
          normalizedSpaceType = "desk";
        } else if (st.includes("cabin")) {
          normalizedSpaceType = "cabin";
        } else if (st.includes("floor")) {
          normalizedSpaceType = "floor";
        } else if (st.includes("building")) {
          normalizedSpaceType = "entire_building";
        }
      }

      const cleanCarpet =
        item.carpet_area_sqft !== undefined &&
        item.carpet_area_sqft !== null &&
        String(item.carpet_area_sqft).trim() !== "" &&
        !isNaN(Number(item.carpet_area_sqft))
          ? String(item.carpet_area_sqft).trim()
          : null;

      const cleanChargeable =
        payload.chargeable_area_sqft !== undefined &&
        payload.chargeable_area_sqft !== null &&
        String(payload.chargeable_area_sqft).trim() !== "" &&
        !isNaN(Number(payload.chargeable_area_sqft))
          ? String(payload.chargeable_area_sqft).trim()
          : "1000";

      // Strict Hierarchy Capacity Check: Single space cannot exceed total building/property leasable area
      if (payload.building_id) {
        const [bldRecord] = await db
          .select({
            bldArea: building.total_area_sqft,
            propArea: property.total_leasable_area_sqft,
          })
          .from(building)
          .leftJoin(property, eq(building.property_id, property.id))
          .where(eq(building.id, payload.building_id))
          .limit(1);

        if (bldRecord) {
          const maxCapacity = Number(bldRecord.bldArea) || Number(bldRecord.propArea) || 0;
          const requestedSpaceArea = Number(cleanChargeable) || 0;
          if (maxCapacity > 0 && requestedSpaceArea > maxCapacity) {
            return NextResponse.json(
              {
                error: `Area capacity exceeded: Space area (${requestedSpaceArea.toLocaleString()} Sq.Ft) cannot exceed total property leasable capacity (${maxCapacity.toLocaleString()} Sq.Ft).`,
              },
              { status: 422 }
            );
          }
        }
      }

      const [inserted] = await db
        .insert(space)
        .values({
          org_id: payload.org_id,
          client_account_id: payload.client_account_id,
          building_id: payload.building_id,
          space_code: payload.space_code,
          space_name: payload.space_name,
          floor_name: item.floor_name || item.floor_label || null,
          space_type: normalizedSpaceType,
          chargeable_area_sqft: cleanChargeable,
          carpet_area_sqft: cleanCarpet,
          area_unit: item.area_unit || "sqft",
          is_leasable: payload.is_leasable,
          occupancy_status: payload.occupancy_status,
          source_row_id: JSON.stringify({
            fitout_condition: item.fitout_condition || item.fitout || "Warm Shell",
            default_fitout_days: item.default_fitout_days ?? null,
            power_load_kva: item.power_load_kva ?? item.powerLoadKva ?? null,
            frontage_ft: item.frontage_ft ?? item.frontageFt ?? null,
            clear_height_ft: item.clear_height_ft ?? item.clearHeightFt ?? null,
            occupancy_mode: isSelfOccupied ? "occupied_self" : payload.occupancy_status,
            self_occupied: isSelfOccupied || undefined,
            workstations_count: item.workstations_count ?? item.workstations ?? null,
            cabins_count: item.cabins_count ?? item.cabins ?? null,
            meeting_rooms_count: item.meeting_rooms_count ?? item.meeting_rooms ?? null,
            standard_rate_psf: item.standard_rate_psf ?? item.rate_per_sqft ?? item.rate_psf ?? null,
          }),
          created_by: auth.userId,
          updated_by: auth.userId,
        })
        .returning();

      insertedSpaces.push(inserted);
      await writeRentRollAuditLog({
        orgId: payload.org_id,
        actorEmail: auth.userEmail,
        actorRole: auth.role,
        entityName: `space:${inserted.space_code || inserted.space_name}`,
        action: "CREATE_SPACE",
        newValues: { id: inserted.id, building_id: inserted.building_id, chargeable_area_sqft: inserted.chargeable_area_sqft, space_type: inserted.space_type },
      });
    }

    if (rawItems.length === 1 && !Array.isArray(body) && !Array.isArray(body.spaces)) {
      return NextResponse.json({ success: true, data: insertedSpaces[0] }, { status: 201 });
    }

    return NextResponse.json({
      success: true,
      count: insertedSpaces.length,
      data: insertedSpaces,
      message: `Successfully created ${insertedSpaces.length} unit(s)`
    }, { status: 201 });
  } catch (err: any) {
    console.error("POST /api/spaces error:", err);
    return NextResponse.json({ error: "Failed to create space", message: sanitizeApiError(err, "Failed to create space") }, { status: 500 });
  }
}
