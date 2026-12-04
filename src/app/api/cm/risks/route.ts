import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { cmRisks } from "@/db/visitor-compliance-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canRoleReadCompliance,
  canRoleWriteCompliance,
  getOrgCmPropertyIds,
  recordCmAuditLog,
  requireComplianceSubscription,
  resolveComplianceOrgId,
  resolveOrValidateOrgProperty,
} from "@/lib/cm-compliance-helpers";
import { and, desc, eq, inArray } from "drizzle-orm";

export const dynamic = "force-dynamic";

function clampScale(n: any, fallback = 3): number {
  const num = Math.round(Number(n));
  if (!Number.isFinite(num)) return fallback;
  return Math.max(1, Math.min(5, num));
}

// GET /api/cm/risks — List facility & compliance risk register (CM-13)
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
    const risks =
      orgPropIds.length > 0
        ? await db
            .select()
            .from(cmRisks)
            .where(inArray(cmRisks.propertyId, orgPropIds))
            .orderBy(desc(cmRisks.inherentScore), desc(cmRisks.createdAt))
        : [];

    const filtered =
      propertyId && propertyId !== "ALL"
        ? risks.filter((r) => r.propertyId === propertyId)
        : risks;

    return NextResponse.json({
      success: true,
      data: filtered,
      count: filtered.length,
    });
  } catch (err: any) {
    console.error("GET /api/cm/risks error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to fetch risk register" },
      { status: 500 }
    );
  }
}

// POST /api/cm/risks — Create risk assessment computing inherent & residual scores (BR-C10, C-026, C-027)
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
      category = "statutory",
      statement,
      likelihood = 3,
      impact = 4,
      mitigation,
      residualLikelihood,
      residualImpact,
      ownerName = auth.userEmail || "Risk Owner",
    } = body;

    if (!statement || !mitigation) {
      return NextResponse.json(
        { success: false, message: "Risk statement and control mitigation plan are required" },
        { status: 400 }
      );
    }

    const resolvedProp = await resolveOrValidateOrgProperty(orgId, rawPropertyId, rawPropertyName);
    if (resolvedProp.error || !resolvedProp.propertyId) {
      return NextResponse.json(
        {
          success: false,
          message: resolvedProp.error || "Please add at least one Compliance Property before adding a Risk entry.",
        },
        { status: 400 }
      );
    }

    const l = clampScale(likelihood, 3);
    const i = clampScale(impact, 4);
    const inherentScore = l * i;

    const rl = residualLikelihood !== undefined && residualLikelihood !== null ? clampScale(residualLikelihood, l) : Math.max(1, l - 1);
    const ri = residualImpact !== undefined && residualImpact !== null ? clampScale(residualImpact, i) : i;
    const residualScore = rl * ri;

    const [created] = await db
      .insert(cmRisks)
      .values({
        propertyId: resolvedProp.propertyId,
        propertyName: resolvedProp.propertyName,
        category,
        statement: String(statement).trim(),
        likelihood: l,
        impact: i,
        inherentScore,
        mitigation: String(mitigation).trim(),
        residualLikelihood: rl,
        residualImpact: ri,
        residualScore,
        ownerName: String(ownerName).trim(),
        status: "active",
      })
      .returning();

    await recordCmAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      severity: inherentScore >= 15 ? "warning" : "info",
      action: `Created risk "${created.statement.slice(0, 80)}" (Inherent=${inherentScore}, Residual=${residualScore})`,
    });

    return NextResponse.json({
      success: true,
      message: `Risk assessment saved (Inherent ${inherentScore}/25, Residual ${residualScore}/25)`,
      data: created,
    });
  } catch (err: any) {
    console.error("POST /api/cm/risks error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to save risk assessment" },
      { status: 500 }
    );
  }
}

// PATCH /api/cm/risks — Update mitigation & recalculate residual risk score (C-027)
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
    const { id, mitigation, residualLikelihood, residualImpact, status, orgId: bodyOrgId } = body;
    if (!id) {
      return NextResponse.json({ success: false, message: "Risk id is required" }, { status: 400 });
    }

    const orgId = resolveComplianceOrgId(auth, bodyOrgId);
    const orgPropIds = await getOrgCmPropertyIds(orgId);
    if (orgPropIds.length === 0) {
      return NextResponse.json({ success: false, message: "Risk record not found" }, { status: 404 });
    }

    const [existing] = await db
      .select()
      .from(cmRisks)
      .where(and(eq(cmRisks.id, id), inArray(cmRisks.propertyId, orgPropIds)))
      .limit(1);

    if (!existing) {
      return NextResponse.json({ success: false, message: "Risk record not found" }, { status: 404 });
    }

    const rl = clampScale(residualLikelihood ?? existing.residualLikelihood ?? existing.likelihood, 1);
    const ri = clampScale(residualImpact ?? existing.residualImpact ?? existing.impact, 1);
    const residualScore = rl * ri;

    const [updated] = await db
      .update(cmRisks)
      .set({
        mitigation: mitigation ? String(mitigation).trim() : existing.mitigation,
        residualLikelihood: rl,
        residualImpact: ri,
        residualScore,
        status: status ? String(status).toLowerCase() : existing.status,
      })
      .where(eq(cmRisks.id, existing.id))
      .returning();

    await recordCmAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Recalculated risk ${id}: residualScore ${existing.residualScore ?? "-"} -> ${residualScore}, status=${updated.status}`,
    });

    return NextResponse.json({
      success: true,
      message: `Residual score recalculated to ${residualScore}/25`,
      data: updated,
    });
  } catch (err: any) {
    console.error("PATCH /api/cm/risks error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to update risk" },
      { status: 500 }
    );
  }
}
