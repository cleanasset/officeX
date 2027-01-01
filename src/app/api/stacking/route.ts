import { NextResponse } from "next/server";
import { db } from "@/db";
import { space, building, property, contract, occupant, contractCharge } from "@/db/schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { sanitizeApiError } from "@/lib/rent-roll/sanitize-error";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { eq, and, sql, desc, asc, inArray } from "drizzle-orm";

export const revalidate = 0;

const isUuid = (val?: string | null): boolean =>
  Boolean(val && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(val));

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
    const includeAllOrgs = searchParams.get("all_orgs") === "1" && auth.isSuperAdmin;
    const propertyId = searchParams.get("property_id");
    const buildingId = searchParams.get("building_id");

    const validAuthorizedOrgIds = scope.authorizedOrgIds.filter(isUuid);

    // 1. Fetch available properties scoped by organization and delegation
    const propConditions = [
      includeAllOrgs
        ? sql`1=1`
        : validAuthorizedOrgIds.length > 0
          ? inArray(property.org_id, validAuthorizedOrgIds)
          : eq(property.org_id, auth.orgId),
      sql`${property.deleted_at} IS NULL`,
    ];

    const rawProps = await db
      .select({
        id: property.id,
        name: property.property_name,
        code: property.property_code,
        orgId: property.org_id,
        spaceCount: sql<number>`(
          SELECT count(*)::int
          FROM space s
          JOIN building b ON s.building_id = b.id
          WHERE b.property_id = property.id
            AND s.deleted_at IS NULL
            AND b.deleted_at IS NULL
        )`,
      })
      .from(property)
      .where(and(...propConditions))
      .orderBy(
        desc(sql`(
          SELECT count(*)::int
          FROM space s
          JOIN building b ON s.building_id = b.id
          WHERE b.property_id = property.id
            AND s.deleted_at IS NULL
            AND b.deleted_at IS NULL
        )`),
        asc(property.property_name)
      );

    const scopedProps = rawProps.filter((p) =>
      scope.canAccessPropertyRecord({
        recordOrgId: p.orgId,
        propertyId: p.id,
      })
    );

    // Deduplicate properties by normalized name, prioritizing ones with active spaces
    const seenNames = new Set<string>();
    const propertiesList: Array<{ id: string; name: string; code: string; spaceCount: number }> = [];
    for (const p of scopedProps) {
      const norm = (p.name || "").trim().toLowerCase();
      if (!norm || seenNames.has(norm)) continue;
      seenNames.add(norm);
      propertiesList.push({
        id: p.id,
        name: p.name,
        code: p.code,
        spaceCount: p.spaceCount,
      });
    }

    let targetPropId: string | null = null;
    if (propertyId && propertyId !== "all") {
      const exactMatch = scopedProps.find((p) => p.id === propertyId);
      if (exactMatch) {
        const richProp = propertiesList.find(
          (p) => (p.name || "").trim().toLowerCase() === (exactMatch.name || "").trim().toLowerCase()
        );
        targetPropId = richProp ? richProp.id : exactMatch.id;
      }
    }
    if (!targetPropId && propertiesList.length > 0) {
      targetPropId = propertiesList[0].id;
    }

    const rawBuildingsList = targetPropId
      ? await db
          .select({
            id: building.id,
            name: building.building_name,
            code: building.building_code,
            property_id: building.property_id,
            spaceCount: sql<number>`(
              SELECT count(*)::int
              FROM space s
              WHERE s.building_id = building.id
                AND s.deleted_at IS NULL
            )`,
          })
          .from(building)
          .where(and(eq(building.property_id, targetPropId), sql`${building.deleted_at} IS NULL`))
          .orderBy(
            desc(sql`(
              SELECT count(*)::int
              FROM space s
              WHERE s.building_id = building.id
                AND s.deleted_at IS NULL
            )`),
            asc(building.building_name)
          )
      : [];

    // RR-67: Deduplicate duplicate building names (keep entry with highest spaceCount)
    const seenBldgNames = new Set<string>();
    const buildingsList = rawBuildingsList.filter((b) => {
      const k = String(b.name || "").trim().toLowerCase();
      if (!k || seenBldgNames.has(k)) return false;
      seenBldgNames.add(k);
      return true;
    });

    const targetBldgId =
      buildingId && buildingId !== "all" && buildingsList.some((b) => b.id === buildingId)
        ? buildingId
        : buildingsList.length > 0
          ? buildingsList[0].id
          : null;

    // 2. Query spaces strictly scoped to authorized org + selected property/building
    const spaceConditions = [
      sql`${space.deleted_at} IS NULL`,
      includeAllOrgs
        ? sql`1=1`
        : validAuthorizedOrgIds.length > 0
          ? inArray(space.org_id, validAuthorizedOrgIds)
          : eq(space.org_id, auth.orgId),
    ];
    if (targetBldgId && targetBldgId !== "all") {
      spaceConditions.push(eq(space.building_id, targetBldgId));
    } else if (targetPropId) {
      spaceConditions.push(eq(building.property_id, targetPropId));
    }

    const rawSpaces =
      !targetPropId && !targetBldgId
        ? []
        : await db
      .select({
        space_id: space.id,
        space_code: space.space_code,
        space_name: space.space_name,
        floor_name: space.floor_name,
        space_type: space.space_type,
        chargeable_area_sqft: space.chargeable_area_sqft,
        carpet_area_sqft: space.carpet_area_sqft,
        occupancy_status: space.occupancy_status,
        building_id: space.building_id,
        building_name: building.building_name,
        contract_id: contract.id,
        contract_code: contract.contract_code,
        contract_status: contract.contract_status,
        billing_model: contract.billing_model,
        start_date: contract.start_date,
        end_date: contract.end_date,
        occupant_id: contract.occupant_id,
        occupant_name: occupant.occupant_name,
        base_rate: contractCharge.rate,
        base_calc_basis: contractCharge.calc_basis,
        base_quantity_basis: contractCharge.quantity_basis,
        base_rate_period: contractCharge.rate_period,
      })
      .from(space)
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(
        contract,
        and(
          eq(contract.space_id, space.id),
          sql`${contract.deleted_at} IS NULL`,
          sql`COALESCE(${contract.direction}::text, 'receivable') != 'payable'`,
          sql`COALESCE(${contract.contract_type}::text, 'lease') != 'head_lease'`,
          // RR-72: Exclude unapproved ('submitted'/'rejected') leases from stacking plan occupancy & rent roll
          sql`COALESCE(${contract.approval_status}::text, 'approved') NOT IN ('submitted', 'rejected')`,
          sql`${contract.contract_status} IN ('active', 'notice_served', 'holding_over')`
        )
      )
      .leftJoin(occupant, eq(contract.occupant_id, occupant.id))
      .leftJoin(
        contractCharge,
        and(
          eq(contractCharge.contract_id, contract.id),
          eq(contractCharge.component, "base_rent"),
          sql`${contractCharge.deleted_at} IS NULL`
        )
      )
      .where(and(...spaceConditions))
      .orderBy(desc(space.floor_name), asc(space.space_code));

    // Group shared spaces so multi-member co-working suites never double-count floor/building area
    const dedupedBySpace = new Map<string, (typeof rawSpaces)[0] & { occupantNames: string[]; combinedMonthlyRent: number }>();
    for (const row of rawSpaces) {
      const area = parseFloat(row.chargeable_area_sqft || "0") || 0;
      const rawRate = parseFloat(row.base_rate || "0") || 0;
      const monthlyRate = row.base_rate_period === "year" ? rawRate / 12 : rawRate;
      const basis = String(row.base_calc_basis || "").toLowerCase();
      const qtyBasis = parseFloat(row.base_quantity_basis || "0") || 0;
      let rowRent = 0;
      if (row.contract_id && monthlyRate > 0) {
        if (basis === "fixed" || basis === "lump_sum") {
          rowRent = monthlyRate;
        } else if (basis === "per_seat" || basis === "per_slot" || row.billing_model === "seats") {
          rowRent = monthlyRate * (qtyBasis > 0 ? qtyBasis : 1);
        } else {
          rowRent = monthlyRate * (qtyBasis > 0 ? qtyBasis : area);
        }
      }

      const existingEntry = dedupedBySpace.get(row.space_id);
      if (!existingEntry) {
        dedupedBySpace.set(row.space_id, {
          ...row,
          occupantNames: row.occupant_name ? [row.occupant_name] : [],
          combinedMonthlyRent: rowRent,
        });
      } else {
        if (row.occupant_name && !existingEntry.occupantNames.includes(row.occupant_name)) {
          existingEntry.occupantNames.push(row.occupant_name);
        }
        existingEntry.combinedMonthlyRent += rowRent;
      }
    }
    const spacesData = Array.from(dedupedBySpace.values());

    // 3. Group spaces by floor
    const floorGroupsMap = new Map<string, typeof spacesData>();
    spacesData.forEach((sp) => {
      const fl = sp.floor_name || "Ground Floor";
      if (!floorGroupsMap.has(fl)) {
        floorGroupsMap.set(fl, []);
      }
      floorGroupsMap.get(fl)!.push(sp);
    });

    let totalBuildingArea = 0;
    let totalOccupiedArea = 0;
    let totalVacantArea = 0;
    let totalUnderNoticeArea = 0;
    let totalFittingOutArea = 0;
    let totalMonthlyRentRoll = 0;
    let waleWeightedSum = 0;
    let waleRentBase = 0;
    const nowMs = Date.now();

    // RR-67: Sort floors numerically descending (e.g. 10th -> 9th -> ... -> 1st -> Ground (0) -> Basement (-1))
    const parseFloorRank = (label: string): number => {
      const s = String(label || "").trim().toLowerCase();
      if (!s) return 0;
      if (s.includes("basement") || /^b\s*\d+/.test(s)) {
        const m = s.match(/\d+/);
        return m ? -parseInt(m[0], 10) : -1;
      }
      if (s === "g" || s.includes("ground") || s === "gf" || s.includes("lobby")) return 0;
      if (s.includes("mezz")) return 0.5;
      const m = s.match(/-?\d+/);
      if (m) return parseInt(m[0], 10);
      return 0;
    };

    const floors = Array.from(floorGroupsMap.entries())
      .sort(([a], [b]) => {
        const diff = parseFloorRank(b) - parseFloorRank(a);
        return diff !== 0 ? diff : a.localeCompare(b);
      })
      .map(([floorName, units]) => {
      let floorTotalArea = 0;
      let floorOccupiedArea = 0;

      const unitsFormatted = units.map((u) => {
        const area = parseFloat(u.chargeable_area_sqft || "0");
        floorTotalArea += area;
        totalBuildingArea += area;

        const monthlyRent = u.combinedMonthlyRent || 0;
        const ratePsf = area > 0 && monthlyRent > 0 ? Math.round((monthlyRent / area) * 100) / 100 : 0;

        let statusKey: string = String(u.occupancy_status || "vacant");
        if (u.contract_status === "notice_served") {
          statusKey = "under_notice";
        } else if (u.contract_id && statusKey === "vacant") {
          statusKey = "occupied";
        }

        if ((statusKey === "occupied" || statusKey === "under_notice") && monthlyRent > 0 && u.end_date) {
          const endMs = new Date(`${String(u.end_date).slice(0, 10)}T00:00:00Z`).getTime();
          const remYears = Math.max(0, (endMs - nowMs) / (365.25 * 86400000));
          waleWeightedSum += monthlyRent * remYears;
          waleRentBase += monthlyRent;
        }

        if (statusKey === "occupied") {
          floorOccupiedArea += area;
          totalOccupiedArea += area;
          totalMonthlyRentRoll += monthlyRent;
        } else if (statusKey === "vacant") {
          totalVacantArea += area;
        } else if (statusKey === "under_notice") {
          floorOccupiedArea += area;
          totalOccupiedArea += area;
          totalUnderNoticeArea += area;
          totalMonthlyRentRoll += monthlyRent;
        } else if (statusKey === "fitting_out") {
          floorOccupiedArea += area;
          totalOccupiedArea += area;
          totalFittingOutArea += area;
        }

        return {
          space_id: u.space_id,
          space_code: u.space_code,
          space_name: u.space_name,
          area_sqft: area,
          carpet_sqft: parseFloat(u.carpet_area_sqft || "0"),
          status: statusKey,
          occupant_name: u.occupantNames.length > 0 ? u.occupantNames.join(", ") : null,
          contract_code: u.contract_code || null,
          contract_id: u.contract_id || null,
          rate_psf: ratePsf,
          monthly_rent: Math.round(monthlyRent),
          expiry_date: u.end_date || null,
        };
      });

      const floorOccPct = floorTotalArea > 0 ? (floorOccupiedArea / floorTotalArea) * 100 : 0;

      return {
        floor_name: floorName,
        total_area_sqft: floorTotalArea,
        occupied_area_sqft: floorOccupiedArea,
        occupancy_pct: parseFloat(floorOccPct.toFixed(1)),
        units: unitsFormatted,
      };
    });

    const buildingOccPct = totalBuildingArea > 0 ? (totalOccupiedArea / totalBuildingArea) * 100 : 0;

    return NextResponse.json({
      success: true,
      data: {
        property_id: targetPropId,
        property_name: propertiesList.find((p) => p.id === targetPropId)?.name || (targetPropId ? "Property" : "No Property Registered"),
        building_id: targetBldgId,
        building_name: buildingsList.find((b) => b.id === targetBldgId)?.name || (targetBldgId ? "Building" : "All Buildings"),
        properties: propertiesList,
        buildings: buildingsList,
        metrics: {
          total_building_area_sqft: totalBuildingArea,
          occupied_area_sqft: totalOccupiedArea,
          vacant_area_sqft: totalVacantArea,
          under_notice_area_sqft: totalUnderNoticeArea,
          fitting_out_area_sqft: totalFittingOutArea,
          occupancy_rate_pct: parseFloat(buildingOccPct.toFixed(1)),
          monthly_rent_roll: Math.round(totalMonthlyRentRoll),
          wale_years: waleRentBase > 0 ? parseFloat((waleWeightedSum / waleRentBase).toFixed(1)) : 0,
        },
        floors,
      },
    });
  } catch (err: any) {
    console.error("[Stacking API Error]", err);
    return NextResponse.json({ error: "Failed to generate stacking plan", message: sanitizeApiError(err, "Failed to generate stacking plan") }, { status: 500 });
  }
}
