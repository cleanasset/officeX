import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { cmObligations } from "@/db/visitor-compliance-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canRoleReadCompliance,
  canRoleWriteCompliance,
  getOrgCmProperties,
  recordCmAuditLog,
  requireComplianceSubscription,
  resolveComplianceOrgId,
  resolveOrValidateOrgProperty,
} from "@/lib/cm-compliance-helpers";
import {
  getRecommendedTemplatesForPropertyType,
  STATUTORY_DOCUMENT_TEMPLATES,
} from "@/lib/cm-checklist-templates";
import { and, eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

// GET /api/cm/properties/checklist — Return recommended Indian CRE statutory documents by building type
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
    const propertyTypeParam = searchParams.get("propertyType");

    let resolvedType = propertyTypeParam || "office";
    let existingReqs = new Set<string>();

    if (propertyId && orgId) {
      const orgProps = await getOrgCmProperties(orgId);
      const matchedProp = orgProps.find((p) => p.id === propertyId);
      if (matchedProp?.propertyType) resolvedType = matchedProp.propertyType;

      const propObs = await db
        .select({ requirement: cmObligations.requirement })
        .from(cmObligations)
        .where(and(eq(cmObligations.orgId, orgId), eq(cmObligations.propertyId, propertyId)));
      existingReqs = new Set(propObs.map((o) => o.requirement.trim().toLowerCase()));
    }

    const templates = getRecommendedTemplatesForPropertyType(resolvedType).map((t) => ({
      ...t,
      alreadyAdded: existingReqs.has(t.requirement.trim().toLowerCase()),
    }));

    return NextResponse.json({
      success: true,
      propertyType: resolvedType,
      count: templates.length,
      data: templates,
    });
  } catch (err: any) {
    console.error("GET /api/cm/properties/checklist error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to load checklist templates" },
      { status: 500 }
    );
  }
}

// POST /api/cm/properties/checklist — Initialize selected statutory document requirements for a property (status = "pending" until proof uploaded)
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

    const propertyId = String(body.propertyId || "").trim();
    if (!propertyId) {
      return NextResponse.json({ success: false, message: "propertyId is required" }, { status: 400 });
    }

    const resolvedProp = await resolveOrValidateOrgProperty(orgId, propertyId);
    if (resolvedProp.error || !resolvedProp.propertyId) {
      return NextResponse.json({ success: false, message: resolvedProp.error || "Property not found" }, { status: 404 });
    }

    const templateKeys: string[] = Array.isArray(body.templateKeys)
      ? body.templateKeys.map((k: any) => String(k))
      : [];
    const customItems: Array<{
      requirement: string;
      category?: string;
      authority?: string;
      frequency?: string;
      criticality?: string;
    }> = Array.isArray(body.customItems) ? body.customItems : [];

    const chosenTemplates = STATUTORY_DOCUMENT_TEMPLATES.filter((t) => templateKeys.includes(t.key));
    const existingObs = await db
      .select({ requirement: cmObligations.requirement })
      .from(cmObligations)
      .where(and(eq(cmObligations.orgId, orgId), eq(cmObligations.propertyId, resolvedProp.propertyId)));
    const existingSet = new Set(existingObs.map((o) => o.requirement.trim().toLowerCase()));

    const itemsToCreate = [
      ...chosenTemplates.map((t) => ({
        requirement: t.requirement,
        category: t.category,
        authority: t.authority,
        frequency: t.frequency,
        criticality: t.criticality,
      })),
      ...customItems
        .filter((c) => c && String(c.requirement || "").trim().length > 0)
        .map((c) => ({
          requirement: String(c.requirement).trim(),
          category: String(c.category || "statutory").trim(),
          authority: String(c.authority || "Statutory Authority").trim(),
          frequency: String(c.frequency || "annual").trim(),
          criticality: String(c.criticality || "high").trim(),
        })),
    ].filter((item) => !existingSet.has(item.requirement.toLowerCase()));

    const createdRows = [];
    for (const item of itemsToCreate) {
      existingSet.add(item.requirement.toLowerCase());
      const [inserted] = await db
        .insert(cmObligations)
        .values({
          orgId,
          propertyId: resolvedProp.propertyId,
          propertyName: resolvedProp.propertyName,
          category: item.category,
          authority: item.authority,
          requirement: item.requirement,
          frequency: item.frequency,
          ownerId: auth.userId || null,
          ownerName: auth.userEmail || "Compliance Lead",
          criticality: item.criticality,
          evidenceRequired: true,
          status: "pending", // Missing uploaded certificate until user uploads PDF/image proof
          nextDueDate: null,
        })
        .returning();
      createdRows.push(inserted);
    }

    await recordCmAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Initialized ${createdRows.length} required document checklist slots for "${resolvedProp.propertyName}"`,
    });

    return NextResponse.json({
      success: true,
      message: `${createdRows.length} required document slots added for ${resolvedProp.propertyName}.`,
      createdCount: createdRows.length,
      data: createdRows,
    });
  } catch (err: any) {
    console.error("POST /api/cm/properties/checklist error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to initialize document checklist" },
      { status: 500 }
    );
  }
}
