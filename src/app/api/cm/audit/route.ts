import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { cmAuditFindings, cmCapa } from "@/db/visitor-compliance-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canRoleReadCompliance,
  canRoleWriteCompliance,
  recordCmAuditLog,
  requireComplianceSubscription,
  resolveComplianceOrgId,
  resolveOrValidateOrgProperty,
} from "@/lib/cm-compliance-helpers";
import { and, desc, eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

// GET /api/cm/audit — List org-isolated audit findings (CM-14)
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

    // Strictly scoped through linked CAPA ownerId = orgId for C-035 multi-tenant isolation
    const rows = await db
      .select({
        id: cmAuditFindings.id,
        auditId: cmAuditFindings.auditId,
        propertyName: cmAuditFindings.propertyName,
        severity: cmAuditFindings.severity,
        finding: cmAuditFindings.finding,
        clauseReference: cmAuditFindings.clauseReference,
        ownerName: cmAuditFindings.ownerName,
        dueDate: cmAuditFindings.dueDate,
        capaId: cmAuditFindings.capaId,
        closureStatus: cmAuditFindings.closureStatus,
        createdAt: cmAuditFindings.createdAt,
        capaStatus: cmCapa.status,
        capaEvidenceUrl: cmCapa.evidenceUrl,
      })
      .from(cmAuditFindings)
      .innerJoin(cmCapa, eq(cmAuditFindings.capaId, cmCapa.id))
      .where(eq(cmCapa.ownerId, orgId))
      .orderBy(desc(cmAuditFindings.createdAt));

    return NextResponse.json({
      success: true,
      data: rows,
      count: rows.length,
    });
  } catch (err: any) {
    console.error("GET /api/cm/audit error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to fetch audit findings" },
      { status: 500 }
    );
  }
}

// POST /api/cm/audit — Log an audit non-conformance & link CAPA (CM-14)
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
      auditId,
      propertyId: rawPropertyId,
      propertyName: rawPropertyName,
      severity = "high",
      finding,
      clauseReference = "",
      ownerName = auth.userEmail || "Audit Owner",
      dueDate,
    } = body;

    if (!finding || !String(finding).trim()) {
      return NextResponse.json(
        { success: false, message: "Audit finding description is required" },
        { status: 400 }
      );
    }

    const resolvedProp = await resolveOrValidateOrgProperty(orgId, rawPropertyId, rawPropertyName);
    const resolvedDueDate =
      dueDate || new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString().split("T")[0];
    const resolvedAuditId = String(auditId || `AUD-${Date.now().toString().slice(-6)}`).trim();

    // Always create linked CAPA owned by orgId so closure evidence & tenant isolation stay airtight
    const [capa] = await db
      .insert(cmCapa)
      .values({
        sourceType: "audit",
        sourceId: resolvedAuditId,
        title: `Audit Action: ${String(finding).slice(0, 95)}`,
        actionType: "corrective",
        action: `Close audit finding (${resolvedAuditId}): ${String(finding).trim()}`,
        ownerId: orgId,
        ownerName: String(ownerName).trim(),
        dueDate: resolvedDueDate,
        priority: String(severity).toLowerCase(),
        status: "open",
      })
      .returning();

    const [created] = await db
      .insert(cmAuditFindings)
      .values({
        auditId: resolvedAuditId,
        propertyName: resolvedProp.propertyName,
        severity: String(severity).toLowerCase(),
        finding: String(finding).trim(),
        clauseReference: clauseReference ? String(clauseReference).trim() : null,
        ownerName: String(ownerName).trim(),
        dueDate: resolvedDueDate,
        capaId: capa.id,
        closureStatus: "open",
      })
      .returning();

    await recordCmAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      severity: String(severity).toLowerCase() === "critical" ? "critical" : "info",
      action: `Logged audit finding [${resolvedAuditId}] with linked CAPA ${capa.id}`,
    });

    return NextResponse.json({
      success: true,
      message: "Audit finding recorded with linked CAPA action",
      data: created,
    });
  } catch (err: any) {
    console.error("POST /api/cm/audit error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to record audit finding" },
      { status: 500 }
    );
  }
}

// PATCH /api/cm/audit — Update audit finding closure status (requires CAPA closed/evidence for closure)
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
    const { id, closureStatus, evidenceUrl, orgId: bodyOrgId } = body;
    if (!id || !closureStatus) {
      return NextResponse.json({ success: false, message: "Finding id and closureStatus required" }, { status: 400 });
    }

    const orgId = resolveComplianceOrgId(auth, bodyOrgId);
    const [existing] = await db
      .select({
        finding: cmAuditFindings,
        capa: cmCapa,
      })
      .from(cmAuditFindings)
      .innerJoin(cmCapa, eq(cmAuditFindings.capaId, cmCapa.id))
      .where(and(eq(cmAuditFindings.id, id), eq(cmCapa.ownerId, orgId)))
      .limit(1);

    if (!existing) {
      return NextResponse.json({ success: false, message: "Audit finding not found" }, { status: 404 });
    }

    const nextStatus = String(closureStatus).toLowerCase();
    if (nextStatus === "closed") {
      const proof = evidenceUrl || existing.capa.evidenceUrl;
      if (!proof) {
        return NextResponse.json(
          { success: false, message: "Closure proof evidence URL is required to close an audit finding & linked CAPA." },
          { status: 400 }
        );
      }
      await db
        .update(cmCapa)
        .set({
          status: "closed",
          evidenceUrl: proof,
          verificationStatus: "verified",
          closedAt: new Date(),
        })
        .where(eq(cmCapa.id, existing.capa.id));
    }

    const [updated] = await db
      .update(cmAuditFindings)
      .set({ closureStatus: nextStatus })
      .where(eq(cmAuditFindings.id, id))
      .returning();

    await recordCmAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Audit finding ${existing.finding.auditId} updated -> ${nextStatus}`,
    });

    return NextResponse.json({
      success: true,
      message: `Audit finding updated to ${nextStatus}`,
      data: updated,
    });
  } catch (err: any) {
    console.error("PATCH /api/cm/audit error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to update audit finding" },
      { status: 500 }
    );
  }
}
