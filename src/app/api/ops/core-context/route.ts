import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { building, contract, organizationMemberships, organizations, property, space, users, vendorProfiles } from "@/db/schema";
import { ppmAssets } from "@/db/ppm-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { ensureTenantOrgRecord } from "@/lib/rent-roll/ensure-org";
import {
  canRoleReadPpm,
  canRoleWritePpm,
  getPpmBuildingCapacity,
  recordPpmAuditLog,
  requirePpmSubscription,
  resolvePpmOrgIdForCaller,
} from "@/lib/ppm/ppm-engine";
import {
  canRoleReadHelpdesk,
  getHelpdeskBuildingCapacity,
  recordHelpdeskAuditLog,
  requireHelpdeskSubscription,
  resolveHelpdeskOrgIdForCaller,
} from "@/lib/helpdesk/helpdesk-engine";
import { getOrgVcSettings, upsertOrgVcSettings } from "@/lib/vc-visitor-helpers";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const { searchParams } = new URL(req.url);
    const mod = searchParams.get("module") === "helpdesk" ? "helpdesk" : "ppm";
    if (mod === "ppm" && !canRoleReadPpm(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    if (mod === "helpdesk" && !canRoleReadHelpdesk(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const orgId =
      mod === "helpdesk"
        ? await resolveHelpdeskOrgIdForCaller(auth, searchParams.get("orgId"))
        : await resolvePpmOrgIdForCaller(auth, searchParams.get("orgId"));
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }
    const subErr =
      mod === "helpdesk"
        ? await requireHelpdeskSubscription(orgId, auth.isSuperAdmin, auth.userEmail)
        : await requirePpmSubscription(orgId, auth.isSuperAdmin, auth.userEmail);
    if (subErr) return subErr;

    const [rawProperties, rawBuildings, rawSpaces, capacity] = await Promise.all([
      db
        .select({
          id: property.id,
          propertyName: property.property_name,
          propertyCode: property.property_code,
          city: property.city,
          address: property.address,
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
        })
        .from(space)
        .where(and(eq(space.org_id, orgId), isNull(space.deleted_at)))
        .limit(200),
      mod === "helpdesk"
        ? getHelpdeskBuildingCapacity(orgId, auth.isSuperAdmin, auth.userEmail)
        : getPpmBuildingCapacity(orgId, auth.isSuperAdmin, auth.userEmail),
    ]);

    const contractRows = await db
      .select({
        id: contract.id,
        contractCode: contract.contract_code,
        status: contract.contract_status,
      })
      .from(contract)
      .where(and(eq(contract.org_id, orgId), isNull(contract.deleted_at)))
      .limit(50)
      .catch(() => []);

    const buildingsByProp = new Map<string, typeof rawBuildings>();
    for (const b of rawBuildings) {
      const list = buildingsByProp.get(b.propertyId) || [];
      list.push(b);
      buildingsByProp.set(b.propertyId, list);
    }
    const spacesByBldg = new Map<string, typeof rawSpaces>();
    for (const s of rawSpaces) {
      const list = spacesByBldg.get(s.buildingId) || [];
      list.push(s);
      spacesByBldg.set(s.buildingId, list);
    }

    const activatedSet = new Set(capacity.activatedPropertyIds);
    const allPortfolioProperties = rawProperties.map((p) => {
      const pBuildings = buildingsByProp.get(p.id) || [];
      const pSpaces = pBuildings.flatMap((b) => spacesByBldg.get(b.id) || []);
      return {
        ...p,
        activatedForPpm: capacity.hasExplicitSelection ? activatedSet.has(p.id) : true,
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

    // Enforce building slot quota: if no explicit selection yet, auto-expose up to licensedBuildings (or all if unlimited)
    const properties = capacity.hasExplicitSelection
      ? allPortfolioProperties.filter((p) => activatedSet.has(p.id))
      : capacity.unlimited
      ? allPortfolioProperties
      : allPortfolioProperties.slice(0, capacity.licensedBuildings);

    let teamAssignees: Array<{ name: string; email: string; role: string }> = [];
    let linkedAssets: Array<{ id: string; name: string; assetCode: string; propertyId: string; category: string }> = [];
    if (mod === "helpdesk") {
      const [memberRows, vendorRows, assetRows] = await Promise.all([
        db
          .select({
            fullName: users.fullName,
            email: users.email,
            role: organizationMemberships.role,
          })
          .from(organizationMemberships)
          .innerJoin(users, eq(organizationMemberships.userId, users.id))
          .where(
            and(
              eq(organizationMemberships.organizationId, orgId),
              eq(organizationMemberships.status, "active")
            )
          )
          .limit(50)
          .catch(() => []),
        db
          .select({ companyName: organizations.name })
          .from(vendorProfiles)
          .innerJoin(organizations, eq(vendorProfiles.organizationId, organizations.id))
          .limit(30)
          .catch(() => []),
        db
          .select({
            id: ppmAssets.id,
            name: ppmAssets.name,
            assetCode: ppmAssets.assetCode,
            propertyId: ppmAssets.propertyId,
            category: ppmAssets.category,
          })
          .from(ppmAssets)
          .where(eq(ppmAssets.orgId, orgId))
          .limit(200)
          .catch(() => []),
      ]);
      const seenEmails = new Set<string>();
      for (const m of memberRows) {
        const em = String(m.email || "").trim().toLowerCase();
        if (!em || seenEmails.has(em)) continue;
        seenEmails.add(em);
        teamAssignees.push({
          name: m.fullName || em.split("@")[0],
          email: em,
          role: m.role || "team",
        });
      }
      for (const v of vendorRows) {
        const name = String(v.companyName || "").trim();
        if (!name) continue;
        teamAssignees.push({
          name: `${name} (Vendor)`,
          email: "",
          role: "vendor",
        });
      }
      linkedAssets = assetRows;
    }

    const quotaObj = {
      licensedBuildings: capacity.licensedBuildings,
      usedBuildings: properties.length,
      remainingBuildings: capacity.unlimited
        ? 99
        : Math.max(0, capacity.licensedBuildings - properties.length),
      unlimited: capacity.unlimited,
      needsBuildingSelection:
        !capacity.unlimited &&
        !capacity.hasExplicitSelection &&
        allPortfolioProperties.length > capacity.licensedBuildings,
    };

    return NextResponse.json({
      success: true,
      data: {
        properties,
        allPortfolioProperties,
        ppmQuota: quotaObj,
        helpdeskQuota: quotaObj,
        teamAssignees,
        assets: linkedAssets,
        contracts: contractRows,
      },
    });
  } catch (err: any) {
    console.error("GET /api/ops/core-context error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to load Ops Core context" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleWritePpm(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const body = await req.json();
    const mod = body.module === "helpdesk" ? "helpdesk" : "ppm";
    const orgId =
      mod === "helpdesk"
        ? await resolveHelpdeskOrgIdForCaller(auth, body.orgId)
        : await resolvePpmOrgIdForCaller(auth, body.orgId);
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }
    const subErr =
      mod === "helpdesk"
        ? await requireHelpdeskSubscription(orgId, auth.isSuperAdmin, auth.userEmail)
        : await requirePpmSubscription(orgId, auth.isSuperAdmin, auth.userEmail);
    if (subErr) return subErr;

    const capacity =
      mod === "helpdesk"
        ? await getHelpdeskBuildingCapacity(orgId, auth.isSuperAdmin, auth.userEmail)
        : await getPpmBuildingCapacity(orgId, auth.isSuperAdmin, auth.userEmail);
    const existingProps = await db
      .select({ id: property.id })
      .from(property)
      .where(and(eq(property.org_id, orgId), isNull(property.deleted_at)));
    const activeCount = capacity.hasExplicitSelection
      ? capacity.activatedPropertyIds.length
      : existingProps.length;

    if (!capacity.unlimited && activeCount >= capacity.licensedBuildings) {
      return NextResponse.json(
        {
          success: false,
          code: mod === "helpdesk" ? "HELPDESK_BUILDING_LIMIT_REACHED" : "PPM_BUILDING_LIMIT_REACHED",
          message: `Building limit reached (${activeCount}/${capacity.licensedBuildings} licensed). Upgrade building slots to add more buildings.`,
        },
        { status: 403 }
      );
    }

    const propertyName = String(body.propertyName || "").trim();
    if (!propertyName) {
      return NextResponse.json({ success: false, message: "Building name is required" }, { status: 400 });
    }

    const { clientAccountId } = await ensureTenantOrgRecord(orgId, undefined, auth.userEmail || undefined);
    const prefix = propertyName.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 4) || "BLDG";
    const suffix = Date.now().toString().slice(-5);

    const [createdProperty] = await db
      .insert(property)
      .values({
        org_id: orgId,
        client_account_id: clientAccountId,
        property_code: `${prefix}-${suffix}`,
        property_name: propertyName,
        property_type: "office",
        city: body.city ? String(body.city).trim() : null,
        address: body.address ? String(body.address).trim() : null,
        total_leasable_area_sqft: "0.00",
        source_row_id: JSON.stringify({ scope_module: mod === "helpdesk" ? "helpdesk_ops" : "ppm_ops" }),
      })
      .returning();

    const curSettings = await getOrgVcSettings(orgId);
    const nextIds = Array.from(new Set([...capacity.activatedPropertyIds, createdProperty.id]));
    const propKey = mod === "helpdesk" ? "helpdesk_property_ids" : "ppm_property_ids";
    await upsertOrgVcSettings(orgId, {
      approvalRules: {
        ...curSettings.approvalRules,
        [propKey]: nextIds,
      } as any,
    });

    if (mod === "helpdesk") {
      await recordHelpdeskAuditLog({
        orgId,
        actorEmail: auth.userEmail,
        action: `Created & activated building "${createdProperty.property_name}" for Tenant Helpdesk & Rooms`,
      });
    } else {
      await recordPpmAuditLog({
        orgId,
        actorEmail: auth.userEmail,
        action: `Created & activated building "${createdProperty.property_name}" for 52-Week PPM`,
        entityId: createdProperty.id,
      });
    }

    return NextResponse.json({
      success: true,
      data: {
        id: createdProperty.id,
        propertyName: createdProperty.property_name,
        propertyCode: createdProperty.property_code,
        city: createdProperty.city,
      },
    });
  } catch (err: any) {
    console.error("POST /api/ops/core-context error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to add building" },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleWritePpm(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const body = await req.json();
    const mod = body.module === "helpdesk" ? "helpdesk" : "ppm";
    const orgId =
      mod === "helpdesk"
        ? await resolveHelpdeskOrgIdForCaller(auth, body.orgId)
        : await resolvePpmOrgIdForCaller(auth, body.orgId);
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }
    const subErr =
      mod === "helpdesk"
        ? await requireHelpdeskSubscription(orgId, auth.isSuperAdmin, auth.userEmail)
        : await requirePpmSubscription(orgId, auth.isSuperAdmin, auth.userEmail);
    if (subErr) return subErr;

    const requestedIds: string[] = Array.isArray(body.propertyIds)
      ? Array.from(new Set(body.propertyIds.map((v: any) => String(v).trim()).filter(Boolean)))
      : [];
    if (requestedIds.length === 0) {
      return NextResponse.json({ success: false, message: "Select at least 1 building." }, { status: 400 });
    }

    const orgProps = await db
      .select({ id: property.id })
      .from(property)
      .where(and(eq(property.org_id, orgId), isNull(property.deleted_at)));
    const validSet = new Set(orgProps.map((p) => p.id));
    const verifiedIds = requestedIds.filter((id) => validSet.has(id));
    if (verifiedIds.length !== requestedIds.length) {
      return NextResponse.json(
        { success: false, message: "One or more buildings do not belong to your organization." },
        { status: 400 }
      );
    }

    const capacity =
      mod === "helpdesk"
        ? await getHelpdeskBuildingCapacity(orgId, auth.isSuperAdmin, auth.userEmail)
        : await getPpmBuildingCapacity(orgId, auth.isSuperAdmin, auth.userEmail);
    if (!capacity.unlimited && verifiedIds.length > capacity.licensedBuildings) {
      return NextResponse.json(
        {
          success: false,
          code: mod === "helpdesk" ? "HELPDESK_BUILDING_LIMIT_REACHED" : "PPM_BUILDING_LIMIT_REACHED",
          message: `Your ${mod === "helpdesk" ? "Helpdesk" : "PPM"} plan covers ${capacity.licensedBuildings} building(s). Selected ${verifiedIds.length}.`,
        },
        { status: 403 }
      );
    }

    const curSettings = await getOrgVcSettings(orgId);
    const propKey = mod === "helpdesk" ? "helpdesk_property_ids" : "ppm_property_ids";
    await upsertOrgVcSettings(orgId, {
      approvalRules: {
        ...curSettings.approvalRules,
        [propKey]: verifiedIds,
      } as any,
    });

    return NextResponse.json({
      success: true,
      data: { activatedPropertyIds: verifiedIds },
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to update active buildings" },
      { status: 500 }
    );
  }
}
