import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  cmInspections,
  cmFindings,
  cmCapa,
} from "@/db/visitor-compliance-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canRoleReadCompliance,
  canRoleWriteCompliance,
  evaluateChecklistResult,
  getOrgCmPropertyIds,
  recordCmAuditLog,
  requireComplianceSubscription,
  resolveComplianceOrgId,
  resolveOrValidateOrgProperty,
} from "@/lib/cm-compliance-helpers";
import { and, desc, eq, inArray } from "drizzle-orm";

export const dynamic = "force-dynamic";

// GET /api/cm/inspections — List audits, inspections, and their linked findings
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

    const orgPropIds = await getOrgCmPropertyIds(orgId);
    const inspections =
      orgPropIds.length > 0
        ? await db
            .select()
            .from(cmInspections)
            .where(inArray(cmInspections.propertyId, orgPropIds))
            .orderBy(desc(cmInspections.scheduledDate))
        : [];

    const filtered =
      propertyId && propertyId !== "ALL"
        ? inspections.filter((i) => i.propertyId === propertyId)
        : inspections;

    const inspIds = filtered.map((i) => i.id);
    const findingsList =
      inspIds.length > 0
        ? await db.select().from(cmFindings).where(inArray(cmFindings.inspectionId, inspIds))
        : [];

    const enriched = filtered.map((insp) => ({
      ...insp,
      findings: findingsList.filter((f) => f.inspectionId === insp.id),
      findingsCount: findingsList.filter((f) => f.inspectionId === insp.id).length,
    }));

    return NextResponse.json({
      success: true,
      data: enriched,
      count: enriched.length,
    });
  } catch (err: any) {
    console.error("Inspections fetch error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to fetch inspections" },
      { status: 500 }
    );
  }
}

// POST /api/cm/inspections — Schedule or execute a site inspection with checklist weighting & critical fail (BR-C09, C-015..C-018)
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
      propertyId: rawPropertyId,
      propertyName: rawPropertyName,
      assetId = null,
      vendorId = null,
      type = "fire_safety_audit",
      title,
      scheduledDate,
      inspectorName = auth.userEmail || "Safety Auditor",
      score: explicitScore,
      status: explicitStatus,
      checklist = [],
      findings = [],
    } = body;

    if (!title || !scheduledDate) {
      return NextResponse.json(
        { success: false, message: "Title and scheduledDate are required" },
        { status: 400 }
      );
    }

    const resolvedProp = await resolveOrValidateOrgProperty(orgId, rawPropertyId, rawPropertyName);
    if (resolvedProp.error || !resolvedProp.propertyId) {
      return NextResponse.json(
        {
          success: false,
          message: resolvedProp.error || "Please add at least one Compliance Property before logging an inspection.",
        },
        { status: 400 }
      );
    }

    let finalScore: number | null = explicitScore !== undefined && explicitScore !== null ? Number(explicitScore) : null;
    let finalStatus = explicitStatus || "scheduled";
    let checklistOutcome = { criticalFailed: false, failedItems: [] as any[] };

    if (Array.isArray(checklist) && checklist.length > 0) {
      const calc = evaluateChecklistResult(checklist);
      finalScore = calc.score;
      finalStatus = calc.status;
      checklistOutcome = calc;
    }

    const [inspection] = await db
      .insert(cmInspections)
      .values({
        propertyId: resolvedProp.propertyId,
        propertyName: resolvedProp.propertyName,
        assetId,
        vendorId,
        type,
        title: String(title).trim(),
        scheduledDate,
        conductedDate: Array.isArray(checklist) && checklist.length > 0 ? scheduledDate : null,
        inspectorId: auth.userId || null,
        inspectorName,
        score: finalScore !== null ? String(finalScore) : null,
        status: finalStatus,
        checklist: Array.isArray(checklist) ? checklist : [],
      })
      .returning();

    const allFindingsInput = [
      ...(Array.isArray(findings) ? findings : []),
      ...checklistOutcome.failedItems.map((fi) => ({
        category: type,
        severity: fi.isCritical ? "critical" : fi.severity || "high",
        observation: fi.remarks ? `${fi.label} — ${fi.remarks}` : `Failed checklist check: ${fi.label}`,
        location: resolvedProp.propertyName,
      })),
    ];

    for (const finding of allFindingsInput) {
      if (!finding.observation) continue;
      const sev = String(finding.severity || "medium").toLowerCase();
      const [newFinding] = await db
        .insert(cmFindings)
        .values({
          inspectionId: inspection.id,
          category: finding.category || type,
          severity: sev,
          observation: finding.observation,
          location: finding.location || resolvedProp.propertyName,
          status: "open",
        })
        .returning();

      if (sev === "critical" || sev === "high") {
        const [newCapa] = await db
          .insert(cmCapa)
          .values({
            sourceType: "inspection",
            sourceId: String(inspection.id),
            title: `CAPA: ${String(finding.observation).slice(0, 100)}`,
            actionType: "corrective",
            action: `Resolve inspection observation: ${finding.observation}`,
            ownerId: orgId,
            ownerName: auth.userEmail || "FM Lead",
            dueDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().split("T")[0],
            priority: sev,
            status: "open",
          })
          .returning();

        await db
          .update(cmFindings)
          .set({ capaId: newCapa.id })
          .where(eq(cmFindings.id, newFinding.id));
      }
    }

    await recordCmAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      severity: checklistOutcome.criticalFailed ? "critical" : "info",
      action: `Logged inspection "${inspection.title}" (${finalStatus}, score=${finalScore ?? "N/A"})${
        checklistOutcome.criticalFailed ? " [CRITICAL FAIL OVERRIDE]" : ""
      }`,
    });

    return NextResponse.json({
      success: true,
      message: checklistOutcome.criticalFailed
        ? "Inspection completed — Critical checklist item failed (BR-C09 overall failure triggered & CAPA created)."
        : "Inspection logged successfully",
      data: {
        ...inspection,
        criticalFailed: checklistOutcome.criticalFailed,
      },
    });
  } catch (err: any) {
    console.error("Inspection error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to save inspection" },
      { status: 500 }
    );
  }
}

// PATCH /api/cm/inspections — Complete a scheduled inspection checklist & generate findings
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
    const { id, checklist, conductedDate, orgId: bodyOrgId } = body;
    if (!id) {
      return NextResponse.json({ success: false, message: "Inspection id is required" }, { status: 400 });
    }

    const orgId = resolveComplianceOrgId(auth, bodyOrgId);
    const orgPropIds = await getOrgCmPropertyIds(orgId);
    if (orgPropIds.length === 0) {
      return NextResponse.json({ success: false, message: "Inspection not found" }, { status: 404 });
    }

    const [existing] = await db
      .select()
      .from(cmInspections)
      .where(and(eq(cmInspections.id, id), inArray(cmInspections.propertyId, orgPropIds)))
      .limit(1);

    if (!existing) {
      return NextResponse.json({ success: false, message: "Inspection not found" }, { status: 404 });
    }

    const calc = evaluateChecklistResult(Array.isArray(checklist) ? checklist : []);
    const [updated] = await db
      .update(cmInspections)
      .set({
        checklist: Array.isArray(checklist) ? checklist : existing.checklist,
        score: String(calc.score),
        status: calc.status,
        conductedDate: conductedDate || new Date().toISOString().split("T")[0],
      })
      .where(eq(cmInspections.id, id))
      .returning();

    for (const fi of calc.failedItems) {
      const sev = fi.isCritical ? "critical" : fi.severity || "high";
      const [newFinding] = await db
        .insert(cmFindings)
        .values({
          inspectionId: id,
          category: existing.type,
          severity: sev,
          observation: fi.remarks ? `${fi.label} — ${fi.remarks}` : `Failed checklist check: ${fi.label}`,
          location: existing.propertyName || "Facility",
          status: "open",
        })
        .returning();

      if (sev === "critical" || sev === "high") {
        const [newCapa] = await db
          .insert(cmCapa)
          .values({
            sourceType: "inspection",
            sourceId: String(id),
            title: `CAPA: ${fi.label.slice(0, 95)}`,
            actionType: "corrective",
            action: fi.remarks || `Remediate failed inspection item: ${fi.label}`,
            ownerId: orgId,
            ownerName: auth.userEmail || "FM Lead",
            dueDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().split("T")[0],
            priority: sev,
            status: "open",
          })
          .returning();

        await db
          .update(cmFindings)
          .set({ capaId: newCapa.id })
          .where(eq(cmFindings.id, newFinding.id));
      }
    }

    await recordCmAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      severity: calc.criticalFailed ? "critical" : "info",
      action: `Completed inspection checklist "${existing.title}": score=${calc.score}%, status=${calc.status}, criticalFailed=${calc.criticalFailed}`,
    });

    return NextResponse.json({
      success: true,
      message: calc.criticalFailed
        ? "Inspection completed with CRITICAL FAIL override."
        : `Inspection completed (${calc.score}% — ${calc.status}).`,
      data: { ...updated, criticalFailed: calc.criticalFailed },
    });
  } catch (err: any) {
    console.error("PATCH /api/cm/inspections error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to update inspection" },
      { status: 500 }
    );
  }
}
