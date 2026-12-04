import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { assets, properties, vendorProfiles, organizations } from "@/db/schema";
import { cmObligations, cmPermits, cmInspections } from "@/db/visitor-compliance-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canRoleReadCompliance,
  canRoleWriteCompliance,
  evaluateObligationStatus,
  getOrgCmProperties,
  getOrgCmPropertyIds,
  recordCmAuditLog,
  requireComplianceSubscription,
  resolveComplianceOrgId,
  resolveOrValidateOrgProperty,
} from "@/lib/cm-compliance-helpers";
import { ensureLegacyPropertyRecord } from "@/lib/rent-roll/ensure-org";
import { desc, eq, inArray } from "drizzle-orm";

export const dynamic = "force-dynamic";

// GET /api/cm/portfolio — Real Asset, Vendor & Contract Compliance views backed by PostgreSQL (CM-10, CM-11, CM-12)
export async function GET(req: NextRequest) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleReadCompliance(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const orgId = resolveComplianceOrgId(auth, searchParams.get("orgId"));
    const propertyId = searchParams.get("propertyId");

    const [orgProps, orgPropIds, obligations] = await Promise.all([
      getOrgCmProperties(orgId),
      getOrgCmPropertyIds(orgId),
      db.select().from(cmObligations).where(eq(cmObligations.orgId, orgId)).orderBy(desc(cmObligations.createdAt)),
    ]);

    const now = new Date();
    const evaluatedObs = obligations.map((o) => ({
      ...o,
      computedStatus: evaluateObligationStatus(o, 30, now),
    }));

    const scopedObs =
      propertyId && propertyId !== "ALL"
        ? evaluatedObs.filter((o) => o.propertyId === propertyId)
        : evaluatedObs;

    // 1. Assets linked to org's `properties` + asset-related obligations (`hvac_lift`, `fire_safety`, `structural`, etc.)
    const legacyProps = await db.select({ id: properties.id }).from(properties).where(eq(properties.orgId, orgId));
    const assetPropIds = Array.from(new Set([...orgPropIds, ...legacyProps.map((p) => p.id)]));

    const dbAssets =
      assetPropIds.length > 0
        ? await db.select().from(assets).where(inArray(assets.propertyId, assetPropIds)).orderBy(desc(assets.createdAt))
        : [];

    const propNameMap = new Map(orgProps.map((p) => [p.id, p.propertyName]));
    const inspections =
      orgPropIds.length > 0
        ? await db.select().from(cmInspections).where(inArray(cmInspections.propertyId, orgPropIds))
        : [];

    const assetObligations = scopedObs.filter((o) =>
      ["hvac_lift", "fire_safety", "structural", "environmental"].includes(o.category) ||
      String(o.subcategory || "").toLowerCase().includes("asset")
    );

    const assetCompliance = [
      ...dbAssets
        .filter((a) => !propertyId || propertyId === "ALL" || a.propertyId === propertyId)
        .map((a) => {
          const linkedInsp = inspections.find((i) => i.assetId === a.id);
          return {
            id: a.id,
            code: a.code,
            name: a.name,
            category: a.category,
            propertyName: propNameMap.get(a.propertyId) || "Property Asset",
            statutoryCertificate: a.locationDetails || `${a.category} Certification`,
            authority: a.manufacturer || "Statutory Authority",
            nextInspectionDue: a.warrantyExpiry || linkedInsp?.scheduledDate || null,
            status: linkedInsp?.status === "failed" ? "critical_overdue" : a.status,
            source: "assets_table",
          };
        }),
      ...assetObligations.map((o) => ({
        id: o.id,
        code: `OBL-${o.id.slice(0, 6).toUpperCase()}`,
        name: o.requirement,
        category: o.category,
        propertyName: o.propertyName || "Facility",
        statutoryCertificate: o.requirement,
        authority: o.authority || "Statutory Inspector",
        nextInspectionDue: o.nextDueDate,
        status: o.computedStatus,
        source: "cm_obligations",
      })),
    ];

    // 2. Vendor compliance (real vendor_profiles + vendor_contract/labor_law obligations + permits)
    const vendorObligations = scopedObs.filter((o) =>
      ["vendor_contract", "labor_law", "insurance"].includes(o.category)
    );
    const permits =
      orgPropIds.length > 0
        ? await db.select().from(cmPermits).where(inArray(cmPermits.propertyId, orgPropIds))
        : [];

    const vendorProfilesList = await db
      .select({
        id: vendorProfiles.id,
        orgName: organizations.name,
        categories: vendorProfiles.vendorCategory,
        pf: vendorProfiles.pfRegistration,
        esic: vendorProfiles.esicRegistration,
        insurance: vendorProfiles.insuranceAvailable,
      })
      .from(vendorProfiles)
      .leftJoin(organizations, eq(vendorProfiles.organizationId, organizations.id))
      .where(eq(vendorProfiles.organizationId, orgId));

    const vendorMap = new Map<string, any>();
    for (const vp of vendorProfilesList) {
      vendorMap.set(vp.id, {
        id: vp.id,
        vendorName: vp.orgName || "Registered Vendor",
        serviceScope: Array.isArray(vp.categories) ? vp.categories.join(", ") : "Facility Services",
        esiPfStatus: vp.pf && vp.esic ? "Verified Valid" : "Pending PF/ESIC",
        insuranceAvailable: vp.insurance,
        dueDate: null,
        status: vp.pf && vp.esic && vp.insurance ? "compliant" : "due_soon",
        activePermits: 0,
      });
    }

    for (const o of vendorObligations) {
      vendorMap.set(`obl-${o.id}`, {
        id: o.id,
        vendorName: o.ownerName || o.requirement,
        serviceScope: o.subcategory || o.requirement,
        authority: o.authority || "Labour / Insurance",
        esiPfStatus: o.computedStatus === "compliant" ? "Verified Valid" : o.computedStatus.toUpperCase(),
        insuranceAvailable: o.computedStatus === "compliant",
        dueDate: o.nextDueDate,
        status: o.computedStatus,
        propertyName: o.propertyName || "Facility",
        activePermits: permits.filter((pt) =>
          String(pt.contractorName || "").toLowerCase().includes(String(o.ownerName || "").toLowerCase()) &&
          (pt.status === "approved" || pt.status === "active")
        ).length,
      });
    }

    // 3. Contract & SLA Compliance (CM-12)
    const contractCompliance = scopedObs
      .filter((o) => o.category === "vendor_contract" || String(o.subcategory || "").toLowerCase().includes("contract"))
      .map((o) => ({
        id: o.id,
        vendor: o.ownerName || "Contract Party",
        scope: o.requirement,
        authority: o.authority || "Contractual SLA",
        propertyName: o.propertyName || "Facility",
        dueDate: o.nextDueDate,
        criticality: o.criticality,
        status: o.computedStatus,
      }));

    return NextResponse.json({
      success: true,
      data: {
        assets: assetCompliance,
        vendors: Array.from(vendorMap.values()),
        contracts: contractCompliance,
      },
    });
  } catch (err: any) {
    console.error("GET /api/cm/portfolio error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to load compliance portfolio" },
      { status: 500 }
    );
  }
}

// POST /api/cm/portfolio — Register real Asset / Vendor / Contract compliance item directly in PostgreSQL
export async function POST(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleWriteCompliance(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json();
    const orgId = resolveComplianceOrgId(auth, body.orgId);
    const subGate = await requireComplianceSubscription(orgId, auth.isSuperAdmin);
    if (subGate) return subGate;
    const {
      entityType = "asset", // asset | vendor | contract
      propertyId: rawPropertyId,
      propertyName: rawPropertyName,
      name,
      category,
      authority,
      ownerName,
      nextDueDate,
      frequency = "annual",
      criticality = "high",
    } = body;

    if (!name || !String(name).trim()) {
      return NextResponse.json({ success: false, message: "Name / requirement is required" }, { status: 400 });
    }

    const resolvedProp = await resolveOrValidateOrgProperty(orgId, rawPropertyId, rawPropertyName);
    if (resolvedProp.error || !resolvedProp.propertyId) {
      return NextResponse.json(
        {
          success: false,
          message: resolvedProp.error || "Please add a Compliance Property first.",
        },
        { status: 400 }
      );
    }

    const calculatedDue =
      nextDueDate || new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().split("T")[0];

    if (entityType === "asset") {
      await ensureLegacyPropertyRecord(resolvedProp.propertyId);
      const assetCode = `AST-${Date.now().toString().slice(-6)}`;
      const [createdAsset] = await db
        .insert(assets)
        .values({
          propertyId: resolvedProp.propertyId,
          name: String(name).trim(),
          code: assetCode,
          category: category || "Fire / Lift / MEP",
          locationDetails: String(authority || "Statutory Safety Certificate").trim(),
          manufacturer: authority ? String(authority).trim() : null,
          warrantyExpiry: calculatedDue,
          status: "operational",
        })
        .returning();

      await recordCmAuditLog({
        orgId,
        actorEmail: auth.userEmail,
        action: `Registered compliance asset "${createdAsset.name}" (${createdAsset.code}) due ${calculatedDue}`,
      });

      return NextResponse.json({
        success: true,
        message: `Asset "${createdAsset.name}" registered for compliance tracking.`,
        data: createdAsset,
      });
    }

    const [createdOb] = await db
      .insert(cmObligations)
      .values({
        orgId,
        propertyId: resolvedProp.propertyId,
        propertyName: resolvedProp.propertyName,
        category: entityType === "vendor" ? category || "vendor_contract" : "vendor_contract",
        subcategory: entityType === "contract" ? "Contract SLA" : "Vendor Statutory",
        authority: authority || (entityType === "contract" ? "Client / Owner SLA" : "CLRA / Labour Commissioner"),
        requirement: String(name).trim(),
        frequency,
        ownerName: String(ownerName || name).trim(),
        criticality,
        evidenceRequired: true,
        status: "compliant",
        nextDueDate: calculatedDue,
      })
      .returning();

    await recordCmAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Registered ${entityType} compliance "${createdOb.requirement}"`,
    });

    return NextResponse.json({
      success: true,
      message: `${entityType === "vendor" ? "Vendor" : "Contract"} compliance obligation created.`,
      data: createdOb,
    });
  } catch (err: any) {
    console.error("POST /api/cm/portfolio error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to register portfolio compliance item" },
      { status: 500 }
    );
  }
}
