import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { property } from "@/db/schema";
import { cmObligations, cmPermits, cmIncidents } from "@/db/visitor-compliance-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { ensureTenantOrgRecord } from "@/lib/rent-roll/ensure-org";
import {
  canRoleReadCompliance,
  canRoleWriteCompliance,
  computeWeightedComplianceSummary,
  getOrgCmProperties,
  getOrgLicenseCapacity,
  recordCmAuditLog,
  resolveComplianceOrgId,
} from "@/lib/cm-compliance-helpers";
import { and, eq, inArray, sql } from "drizzle-orm";
import { COMPLIANCE_PRICE_PER_PROPERTY_INR } from "@/lib/vc-entitlements";
import { getOrgVcSettings, upsertOrgVcSettings } from "@/lib/vc-visitor-helpers";

export const dynamic = "force-dynamic";

const ALLOWED_PROPERTY_TYPES = ["office", "residential", "retail", "flex_workspace", "mixed"] as const;

// GET /api/cm/properties — List real PostgreSQL properties for Compliance + score & license capacity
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
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }

    const [props, obligations, licenseInfo, vcCfg] = await Promise.all([
      getOrgCmProperties(orgId),
      db.select().from(cmObligations).where(eq(cmObligations.orgId, orgId)),
      getOrgLicenseCapacity(orgId),
      getOrgVcSettings(orgId),
    ]);

    const rawRules = (vcCfg?.approvalRules || {}) as Record<string, any>;
    const hasExplicitEnrollmentList = Array.isArray(rawRules.compliance_property_ids);
    const enrolledSet = new Set<string>(
      hasExplicitEnrollmentList
        ? rawRules.compliance_property_ids.map((v: any) => String(v))
        : []
    );

    const propIds = props.map((p) => p.id);
    const [permits, incidents] =
      propIds.length > 0
        ? await Promise.all([
            db.select().from(cmPermits).where(inArray(cmPermits.propertyId, propIds)),
            db.select().from(cmIncidents).where(inArray(cmIncidents.propertyId, propIds)),
          ])
        : [[], []];

    const enriched = props.map((p) => {
      const propObs = obligations.filter((o) => o.propertyId === p.id);
      const { summary } = computeWeightedComplianceSummary(propObs);
      const propPermits = permits.filter((pt) => pt.propertyId === p.id);
      const propIncidents = incidents.filter((inc) => inc.propertyId === p.id);
      const hasComplianceActivity =
        propObs.length > 0 || propPermits.length > 0 || propIncidents.length > 0;
      const enrolledForCompliance = hasExplicitEnrollmentList
        ? enrolledSet.has(p.id)
        : hasComplianceActivity;

      return {
        ...p,
        enrolledForCompliance,
        obligationsCount: propObs.length,
        complianceScore: propObs.length > 0 ? summary.complianceScore : 0,
        overdueCount: summary.overdueCount,
        criticalOverdueCount: summary.criticalOverdueCount,
        activePermits: propPermits.filter((pt) => pt.status === "active" || pt.status === "approved").length,
        openIncidents: propIncidents.filter((inc) => inc.status !== "closed").length,
      };
    });

    const enrolledCount = enriched.filter((p) => p.enrolledForCompliance).length;

    return NextResponse.json({
      success: true,
      data: enriched,
      count: enriched.length,
      enrolledCount,
      portfolioCount: enriched.length,
      pricing: {
        unitPriceInr: COMPLIANCE_PRICE_PER_PROPERTY_INR,
        ...licenseInfo,
      },
    });
  } catch (err: any) {
    console.error("GET /api/cm/properties error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to fetch compliance properties" },
      { status: 500 }
    );
  }
}

// POST /api/cm/properties — Create a real PostgreSQL property directly inside Compliance (unlimited properties supported)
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
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }

    const propertyName = String(body.propertyName || body.name || "").trim();
    if (!propertyName) {
      return NextResponse.json(
        { success: false, message: "Property name is required" },
        { status: 400 }
      );
    }

    const { clientAccountId } = await ensureTenantOrgRecord(
      orgId,
      auth.clientAccountId,
      auth.userEmail || undefined
    );

    const existingProps = await getOrgCmProperties(orgId);
    const license = await getOrgLicenseCapacity(orgId);

    // If org has an active finite paid license (without OFFICEX001/CAFM), inform UI cleanly if slot limit reached
    if (
      !auth.isSuperAdmin &&
      license.isSubscribed &&
      !license.unlimitedProperties &&
      existingProps.length >= license.licensedPropertyCount
    ) {
      return NextResponse.json(
        {
          success: false,
          code: "ADDITIONAL_PROPERTY_LICENSE_REQUIRED",
          unitPriceInr: COMPLIANCE_PRICE_PER_PROPERTY_INR,
          currentCount: existingProps.length,
          licensedCount: license.licensedPropertyCount,
          message: `Your current plan covers ${license.licensedPropertyCount} properties. Expand your Compliance plan (₹${COMPLIANCE_PRICE_PER_PROPERTY_INR}/property/mo) in Plan & Billing to add "${propertyName}".`,
        },
        { status: 402 }
      );
    }

    const rawType = String(body.propertyType || "office").toLowerCase().trim();
    const propertyType = (ALLOWED_PROPERTY_TYPES as readonly string[]).includes(rawType)
      ? (rawType as (typeof ALLOWED_PROPERTY_TYPES)[number])
      : "office";

    const cleanCodePrefix = propertyName
      .replace(/[^a-zA-Z0-9]/g, "")
      .toUpperCase()
      .slice(0, 4) || "SITE";
    const propertyCode = body.propertyCode
      ? String(body.propertyCode).trim().toUpperCase().slice(0, 24)
      : `${cleanCodePrefix}-${Date.now().toString().slice(-5)}`;

    const areaNum = Math.max(0, Number(body.totalAreaSqft || 0) || 0);

    const [created] = await db
      .insert(property)
      .values({
        org_id: orgId,
        client_account_id: clientAccountId,
        property_code: propertyCode,
        property_name: propertyName,
        property_type: propertyType,
        address: body.address ? String(body.address).trim() : null,
        city: body.city ? String(body.city).trim() : null,
        state: body.state ? String(body.state).trim() : null,
        postal_code: body.postalCode ? String(body.postalCode).trim().slice(0, 10) : null,
        total_leasable_area_sqft: areaNum.toFixed(2),
        source_row_id: JSON.stringify({ scope_module: "compliance_only", compliance_only: true }),
      })
      .returning();

    // Automatically enroll properties created directly inside Compliance
    try {
      const vcCfg = await getOrgVcSettings(orgId);
      const rules = (vcCfg?.approvalRules || {}) as Record<string, any>;
      const existingIds: string[] = Array.isArray(rules.compliance_property_ids)
        ? rules.compliance_property_ids.map((v: any) => String(v))
        : [];
      if (!existingIds.includes(created.id)) {
        await upsertOrgVcSettings(orgId, {
          approvalRules: {
            ...vcCfg.approvalRules,
            compliance_property_ids: [...existingIds, created.id],
          } as any,
        });
      }
    } catch (enrollErr) {
      console.warn("Compliance auto-enrollment notice:", enrollErr);
    }

    await recordCmAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Added compliance property "${created.property_name}" (${created.property_code})`,
    });

    return NextResponse.json({
      success: true,
      message: `Property "${created.property_name}" added successfully`,
      data: {
        id: created.id,
        orgId: created.org_id,
        propertyCode: created.property_code,
        propertyName: created.property_name,
        propertyType: created.property_type,
        city: created.city,
        state: created.state,
        address: created.address,
        enrolledForCompliance: true,
      },
    });
  } catch (err: any) {
    console.error("POST /api/cm/properties error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to add property" },
      { status: 500 }
    );
  }
}

// PATCH /api/cm/properties — Update property details
export async function PATCH(req: NextRequest) {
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

    // Handle per-property Compliance enrollment toggle (Rent Roll vs Compliance scope)
    if (body.action === "set_compliance_enrollment") {
      const vcCfg = await getOrgVcSettings(orgId);
      const rules = (vcCfg?.approvalRules || {}) as Record<string, any>;
      const orgProps = await getOrgCmProperties(orgId);
      const validIds = new Set(orgProps.map((p) => p.id));

      let nextIds: string[];
      if (Array.isArray(body.enrolledPropertyIds)) {
        nextIds = Array.from(
          new Set(body.enrolledPropertyIds.map((v: any) => String(v).trim()).filter((id: string) => validIds.has(id)))
        );
      } else {
        const targetId = String(body.propertyId || body.id || "").trim();
        if (!targetId || !validIds.has(targetId)) {
          return NextResponse.json({ success: false, message: "Valid propertyId is required" }, { status: 400 });
        }
        const currentIds = new Set<string>(
          Array.isArray(rules.compliance_property_ids)
            ? rules.compliance_property_ids.map((v: any) => String(v))
            : []
        );
        if (body.enrolled === false) {
          currentIds.delete(targetId);
        } else {
          currentIds.add(targetId);
        }
        nextIds = Array.from(currentIds).filter((id) => validIds.has(id));
      }

      await upsertOrgVcSettings(orgId, {
        approvalRules: {
          ...vcCfg.approvalRules,
          compliance_property_ids: nextIds,
        } as any,
      });

      await recordCmAuditLog({
        orgId,
        actorEmail: auth.userEmail,
        action: `Updated Compliance property scope (${nextIds.length} properties selected)`,
      });

      return NextResponse.json({
        success: true,
        message: "Compliance property selection updated",
        enrolledPropertyIds: nextIds,
        enrolledCount: nextIds.length,
      });
    }

    const id = String(body.id || body.propertyId || "").trim();
    if (!id) {
      return NextResponse.json({ success: false, message: "Property id is required" }, { status: 400 });
    }

    const updates: Record<string, any> = { updated_at: new Date() };
    if (body.propertyName) updates.property_name = String(body.propertyName).trim();
    if (body.city !== undefined) updates.city = body.city ? String(body.city).trim() : null;
    if (body.state !== undefined) updates.state = body.state ? String(body.state).trim() : null;
    if (body.address !== undefined) updates.address = body.address ? String(body.address).trim() : null;

    const updated = await db
      .update(property)
      .set(updates)
      .where(and(eq(property.id, id), eq(property.org_id, orgId), sql`${property.deleted_at} IS NULL`))
      .returning();

    if (updated.length === 0) {
      return NextResponse.json({ success: false, message: "Property not found" }, { status: 404 });
    }

    await recordCmAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Updated compliance property "${updated[0].property_name}" (${id})`,
    });

    return NextResponse.json({
      success: true,
      message: "Property updated successfully",
      data: updated[0],
    });
  } catch (err: any) {
    console.error("PATCH /api/cm/properties error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to update property" },
      { status: 500 }
    );
  }
}

// DELETE /api/cm/properties — Soft archive property (Rule BR-C12: no hard delete)
export async function DELETE(req: NextRequest) {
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

    const { searchParams } = new URL(req.url);
    const id = String(searchParams.get("id") || "").trim();
    const orgId = resolveComplianceOrgId(auth, searchParams.get("orgId"));
    if (!id) {
      return NextResponse.json({ success: false, message: "Property id is required" }, { status: 400 });
    }

    const updated = await db
      .update(property)
      .set({ deleted_at: new Date(), updated_at: new Date() })
      .where(and(eq(property.id, id), eq(property.org_id, orgId), sql`${property.deleted_at} IS NULL`))
      .returning({ id: property.id, propertyName: property.property_name });

    if (updated.length === 0) {
      return NextResponse.json({ success: false, message: "Property not found" }, { status: 404 });
    }

    await recordCmAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Archived compliance property "${updated[0].propertyName}" (${id})`,
      severity: "warning",
    });

    return NextResponse.json({
      success: true,
      message: `Property "${updated[0].propertyName}" archived`,
    });
  } catch (err: any) {
    console.error("DELETE /api/cm/properties error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to archive property" },
      { status: 500 }
    );
  }
}
