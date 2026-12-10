import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  building,
  contract,
  occupant,
  organizationMemberships,
  organizations,
  properties as propertiesTable,
  property,
  rfqs,
  space,
  users,
  vendorProfiles,
  workOrders,
} from "@/db/schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { ensureTenantOrgRecord } from "@/lib/rent-roll/ensure-org";
import {
  canRoleManageVisitorSettings,
  getOrgVcSettings,
  getVisitorBuildingCapacity,
  recordVcAuditLog,
  requireVisitorSubscription,
  resolveVisitorOrgIdForCaller,
  upsertOrgVcSettings,
} from "@/lib/vc-visitor-helpers";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";

export const dynamic = "force-dynamic";

// GET /api/vc/core-context — Shared OfficeX Core Properties, Buildings, Spaces, Tenants & Hosts for Visitor Management
export async function GET(req: NextRequest) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const { searchParams } = new URL(req.url);
    const orgId = await resolveVisitorOrgIdForCaller(auth, searchParams.get("orgId"));
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }

    const subErr = await requireVisitorSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;

    const [rawProperties, rawBuildings, rawSpaces, rawOccupants, settings] = await Promise.all([
      db
        .select({
          id: property.id,
          propertyName: property.property_name,
          propertyCode: property.property_code,
          city: property.city,
          address: property.address,
          propertyType: property.property_type,
        })
        .from(property)
        .where(and(eq(property.org_id, orgId), isNull(property.deleted_at)))
        .orderBy(asc(property.property_name)),
      db
        .select({
          id: building.id,
          propertyId: building.property_id,
          buildingName: building.building_name,
          buildingCode: building.building_code,
        })
        .from(building)
        .where(and(eq(building.org_id, orgId), isNull(building.deleted_at))),
      db
        .select({
          id: space.id,
          buildingId: space.building_id,
          spaceName: space.space_name,
          floorName: space.floor_name,
          spaceType: space.space_type,
        })
        .from(space)
        .where(and(eq(space.org_id, orgId), isNull(space.deleted_at)))
        .limit(250),
      db
        .select({
          id: occupant.id,
          name: occupant.occupant_name,
          email: occupant.email,
          phone: occupant.phone,
          type: occupant.occupant_type,
        })
        .from(occupant)
        .where(
          and(
            eq(occupant.org_id, orgId),
            isNull(occupant.deleted_at),
            sql`${occupant.occupant_status} = 'active'`
          )
        )
        .orderBy(asc(occupant.occupant_name)),
      getOrgVcSettings(orgId),
    ]);

    let orgHosts: Array<{ id: string; name: string; email: string; role: string }> = [];
    try {
      const memberRows = await db
        .select({
          id: users.id,
          name: users.fullName,
          email: users.email,
          role: organizationMemberships.role,
        })
        .from(organizationMemberships)
        .innerJoin(users, eq(organizationMemberships.userId, users.id))
        .where(eq(organizationMemberships.organizationId, orgId));
      orgHosts = memberRows.map((m) => ({
        id: m.id,
        name: m.name,
        email: m.email,
        role: m.role,
      }));
    } catch {
      orgHosts = [];
    }

    if (auth.userEmail && !orgHosts.some((h) => h.email.toLowerCase() === auth.userEmail!.toLowerCase())) {
      orgHosts.unshift({
        id: auth.userId || "current-user",
        name: auth.userEmail.split("@")[0],
        email: auth.userEmail,
        role: auth.role,
      });
    }

    // Shared Core Vendors, Contracts & Work Orders for Contractor Visitors (VC-11 / Appendix A)
    let coreVendors: Array<{ id: string; name: string; categories: string[] }> = [];
    let coreContracts: Array<{ id: string; contractCode: string; status: string }> = [];
    let coreWorkOrders: Array<{ id: string; label: string; status: string }> = [];

    try {
      const [contractRows, woRows] = await Promise.all([
        db
          .select({
            id: contract.id,
            contractCode: contract.contract_code,
            status: contract.contract_status,
          })
          .from(contract)
          .where(and(eq(contract.org_id, orgId), isNull(contract.deleted_at)))
          .limit(50),
        db
          .select({
            id: workOrders.id,
            status: workOrders.status,
            vendorId: workOrders.vendorId,
            createdAt: workOrders.createdAt,
          })
          .from(workOrders)
          .innerJoin(rfqs, eq(workOrders.rfqId, rfqs.id))
          .innerJoin(propertiesTable, eq(rfqs.propertyId, propertiesTable.id))
          .where(eq(propertiesTable.orgId, orgId))
          .limit(50),
      ]);

      const scopedVendorUserIds = Array.from(
        new Set(woRows.map((w) => w.vendorId).filter((id): id is string => Boolean(id)))
      );
      let vendorOrgIds: string[] = [orgId];
      if (scopedVendorUserIds.length > 0) {
        const memOrgs = await db
          .select({ organizationId: organizationMemberships.organizationId })
          .from(organizationMemberships)
          .where(inArray(organizationMemberships.userId, scopedVendorUserIds));
        vendorOrgIds = Array.from(new Set([orgId, ...memOrgs.map((m) => m.organizationId)]));
      }

      const vpRows = await db
        .select({
          id: vendorProfiles.id,
          orgName: organizations.name,
          vendorCategory: vendorProfiles.vendorCategory,
        })
        .from(vendorProfiles)
        .innerJoin(organizations, eq(vendorProfiles.organizationId, organizations.id))
        .where(inArray(vendorProfiles.organizationId, vendorOrgIds))
        .limit(50);

      coreVendors = vpRows.map((v) => ({
        id: v.id,
        name: v.orgName,
        categories: Array.isArray(v.vendorCategory) ? (v.vendorCategory as string[]) : [],
      }));
      coreContracts = contractRows.map((c) => ({
        id: c.id,
        contractCode: c.contractCode,
        status: c.status,
      }));
      coreWorkOrders = woRows.map((w) => ({
        id: w.id,
        label: `WO-${w.id.slice(0, 8).toUpperCase()}`,
        status: String(w.status || "issued"),
      }));
    } catch {
      // Optional Core links stay non-blocking on standalone setups
    }

    const buildingsByProperty = new Map<string, typeof rawBuildings>();
    for (const b of rawBuildings) {
      const list = buildingsByProperty.get(b.propertyId) || [];
      list.push(b);
      buildingsByProperty.set(b.propertyId, list);
    }

    const spacesByBuilding = new Map<string, typeof rawSpaces>();
    for (const s of rawSpaces) {
      const list = spacesByBuilding.get(s.buildingId) || [];
      list.push(s);
      spacesByBuilding.set(s.buildingId, list);
    }

    const capacity = await getVisitorBuildingCapacity(orgId, auth.isSuperAdmin, settings);
    const activatedSet = new Set(capacity.activatedPropertyIds);

    const allPortfolioProperties = rawProperties.map((p) => {
      const pBuildings = buildingsByProperty.get(p.id) || [];
      const pSpaces = pBuildings.flatMap((b) => spacesByBuilding.get(b.id) || []);
      return {
        ...p,
        activatedForVisitor: capacity.hasExplicitSelection ? activatedSet.has(p.id) : false,
        buildings: pBuildings,
        floors: Array.from(
          new Set(
            pSpaces
              .map((s) => s.floorName || s.spaceName)
              .filter((v): v is string => Boolean(v && v.trim()))
          )
        ),
      };
    });

    const properties = capacity.hasExplicitSelection
      ? allPortfolioProperties.filter((p) => activatedSet.has(p.id))
      : [];
    const needsBuildingSelection = !capacity.hasExplicitSelection && allPortfolioProperties.length > 0;
    const usedBuildings = properties.length;

    return NextResponse.json({
      success: true,
      data: {
        properties,
        allPortfolioProperties,
        visitorQuota: {
          licensedBuildings: capacity.licensedBuildings,
          usedBuildings,
          remainingBuildings: capacity.unlimited ? 99 : Math.max(0, capacity.licensedBuildings - usedBuildings),
          unlimited: capacity.unlimited,
          needsBuildingSelection,
        },
        tenants: rawOccupants,
        hosts: orgHosts,
        vendors: coreVendors,
        contracts: coreContracts,
        workOrders: coreWorkOrders,
        visitorTypes: settings.visitorTypes,
        accessZones: settings.accessZones,
        requiredFields: settings.requiredFields,
      },
    });
  } catch (err: any) {
    console.error("GET /api/vc/core-context error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to load shared OfficeX Core context" },
      { status: 500 }
    );
  }
}

// POST /api/vc/core-context — Lightweight Building / Facility creation into Shared OfficeX Core property table
export async function POST(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleManageVisitorSettings(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json();
    const orgId = await resolveVisitorOrgIdForCaller(auth, body.orgId);
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }

    const subErr = await requireVisitorSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;

    const curSettings = await getOrgVcSettings(orgId);
    const capacity = await getVisitorBuildingCapacity(orgId, auth.isSuperAdmin, curSettings);
    if (!capacity.unlimited && capacity.activatedPropertyIds.length >= capacity.licensedBuildings) {
      return NextResponse.json(
        {
          success: false,
          code: "VISITOR_BUILDING_LIMIT_REACHED",
          licensedBuildings: capacity.licensedBuildings,
          usedBuildings: capacity.activatedPropertyIds.length,
          message: `Building limit reached (${capacity.activatedPropertyIds.length}/${capacity.licensedBuildings} active). Upgrade your Visitor plan slots in Billing to add more buildings.`,
        },
        { status: 403 }
      );
    }

    const propertyName = String(body.propertyName || body.buildingName || "").trim();
    if (!propertyName) {
      return NextResponse.json(
        { success: false, message: "Building / Property name is required" },
        { status: 400 }
      );
    }

    const { clientAccountId } = await ensureTenantOrgRecord(orgId, undefined, auth.userEmail || undefined);
    const cleanPrefix =
      propertyName
        .replace(/[^a-zA-Z0-9]/g, "")
        .toUpperCase()
        .slice(0, 4) || "BLDG";
    const suffix = Date.now().toString().slice(-5);
    const propertyCode = `${cleanPrefix}-${suffix}`;

    const [createdProperty] = await db
      .insert(property)
      .values({
        org_id: orgId,
        client_account_id: clientAccountId,
        property_code: propertyCode,
        property_name: propertyName,
        property_type: "office",
        city: body.city ? String(body.city).trim() : null,
        address: body.address ? String(body.address).trim() : null,
        total_leasable_area_sqft: "0.00",
        source_row_id: JSON.stringify({ scope_module: "visitor_management" }),
      })
      .returning();

    const buildingName = String(body.towerName || body.propertyName || propertyName).trim();
    const [createdBuilding] = await db
      .insert(building)
      .values({
        org_id: orgId,
        client_account_id: clientAccountId,
        property_id: createdProperty.id,
        building_name: buildingName,
        building_code: `B-${suffix}`,
        address: body.address ? String(body.address).trim() : null,
      })
      .returning();

    const nextActivatedIds = Array.from(new Set([...capacity.activatedPropertyIds, createdProperty.id]));
    await upsertOrgVcSettings(orgId, {
      approvalRules: {
        ...curSettings.approvalRules,
        visitor_property_ids: nextActivatedIds,
      },
    });

    await recordVcAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Added & activated building "${createdProperty.property_name}" (${createdProperty.property_code}) for Visitor Management (${nextActivatedIds.length}/${capacity.unlimited ? "unlimited" : capacity.licensedBuildings})`,
      entityType: "property",
      entityId: createdProperty.id,
      severity: "info",
    });

    return NextResponse.json({
      success: true,
      message: `Building "${createdProperty.property_name}" added and activated`,
      data: {
        id: createdProperty.id,
        propertyName: createdProperty.property_name,
        propertyCode: createdProperty.property_code,
        city: createdProperty.city,
        address: createdProperty.address,
        activatedForVisitor: true,
        buildings: [
          {
            id: createdBuilding.id,
            propertyId: createdBuilding.property_id,
            buildingName: createdBuilding.building_name,
            buildingCode: createdBuilding.building_code,
          },
        ],
        floors: [],
      },
    });
  } catch (err: any) {
    console.error("POST /api/vc/core-context error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to add building" },
      { status: 500 }
    );
  }
}

// PATCH /api/vc/core-context — Explicitly choose which Core buildings are activated for Visitor Management (within paid building quota)
export async function PATCH(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleManageVisitorSettings(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json();
    const orgId = await resolveVisitorOrgIdForCaller(auth, body.orgId);
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }
    const subErr = await requireVisitorSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;

    const requestedIds: string[] = Array.isArray(body.propertyIds)
      ? Array.from(new Set(body.propertyIds.map((v: any) => String(v).trim()).filter(Boolean)))
      : [];

    if (requestedIds.length === 0) {
      return NextResponse.json(
        { success: false, message: "Select at least 1 building to activate for Visitor Management." },
        { status: 400 }
      );
    }

    const orgProps = await db
      .select({ id: property.id, propertyName: property.property_name })
      .from(property)
      .where(and(eq(property.org_id, orgId), isNull(property.deleted_at)));
    const validIdSet = new Set(orgProps.map((p) => p.id));
    const verifiedIds = requestedIds.filter((id) => validIdSet.has(id));

    if (verifiedIds.length !== requestedIds.length) {
      return NextResponse.json(
        { success: false, message: "One or more selected buildings do not belong to your organization." },
        { status: 400 }
      );
    }

    const curSettings = await getOrgVcSettings(orgId);
    const capacity = await getVisitorBuildingCapacity(orgId, auth.isSuperAdmin, curSettings);
    if (!capacity.unlimited && verifiedIds.length > capacity.licensedBuildings) {
      return NextResponse.json(
        {
          success: false,
          code: "VISITOR_BUILDING_LIMIT_REACHED",
          licensedBuildings: capacity.licensedBuildings,
          requestedCount: verifiedIds.length,
          message: `Your Visitor plan covers ${capacity.licensedBuildings} active building(s). You selected ${verifiedIds.length}. Upgrade building slots in Billing or reduce selection.`,
        },
        { status: 403 }
      );
    }

    await upsertOrgVcSettings(orgId, {
      approvalRules: {
        ...curSettings.approvalRules,
        visitor_property_ids: verifiedIds,
      },
    });

    await recordVcAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Updated active Visitor buildings: ${verifiedIds.length}/${capacity.unlimited ? "unlimited" : capacity.licensedBuildings} active`,
      entityType: "settings",
      before: { visitor_property_ids: capacity.activatedPropertyIds },
      after: { visitor_property_ids: verifiedIds },
      severity: "info",
    });

    return NextResponse.json({
      success: true,
      message: `Activated ${verifiedIds.length} building(s) for Visitor Management.`,
      data: {
        activatedPropertyIds: verifiedIds,
        licensedBuildings: capacity.licensedBuildings,
      },
    });
  } catch (err: any) {
    console.error("PATCH /api/vc/core-context error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to update active buildings" },
      { status: 500 }
    );
  }
}
