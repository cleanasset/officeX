import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { cmIncidents, cmCapa } from "@/db/visitor-compliance-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canRoleLogIncident,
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

// GET /api/cm/incidents — List EHS & security incidents scoped to org properties (CM-07)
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
    const status = searchParams.get("status");

    const orgPropIds = await getOrgCmPropertyIds(orgId);
    const incidents =
      orgPropIds.length > 0
        ? await db
            .select()
            .from(cmIncidents)
            .where(inArray(cmIncidents.propertyId, orgPropIds))
            .orderBy(desc(cmIncidents.occurredAt))
        : [];

    const filtered = incidents.filter((inc) => {
      if (propertyId && propertyId !== "ALL" && inc.propertyId !== propertyId) return false;
      if (status && status !== "all" && inc.status !== status) return false;
      return true;
    });

    return NextResponse.json({
      success: true,
      data: filtered,
      count: filtered.length,
    });
  } catch (err: any) {
    console.error("GET /api/cm/incidents error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to fetch incidents" },
      { status: 500 }
    );
  }
}

// POST /api/cm/incidents — Report safety/security incident & auto-create CAPA for critical/high (C-024, C-025)
export async function POST(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleLogIncident(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json();
    const orgId = resolveComplianceOrgId(auth, body.orgId);
    const subGate = await requireComplianceSubscription(orgId, auth.isSuperAdmin);
    if (subGate) return subGate;

    const {
      propertyId: rawPropertyId,
      propertyName: rawPropertyName,
      location,
      incidentType = "safety",
      severity = "medium",
      occurredAt,
      reportedBy = auth.userEmail || "Facility Operations",
      personsInvolved = "",
      description,
      immediateAction = "",
    } = body;

    if (!location || !description) {
      return NextResponse.json(
        { success: false, message: "Location and description are required" },
        { status: 400 }
      );
    }

    const resolvedProp = await resolveOrValidateOrgProperty(orgId, rawPropertyId, rawPropertyName);
    if (resolvedProp.error || !resolvedProp.propertyId) {
      return NextResponse.json(
        {
          success: false,
          message: resolvedProp.error || "Please add at least one Compliance Property before logging an incident.",
        },
        { status: 400 }
      );
    }

    const sev = String(severity).toLowerCase();
    const occurredDate = occurredAt ? new Date(occurredAt) : new Date();

    const [created] = await db
      .insert(cmIncidents)
      .values({
        propertyId: resolvedProp.propertyId,
        propertyName: resolvedProp.propertyName,
        location: String(location).trim(),
        incidentType,
        severity: sev,
        occurredAt: Number.isNaN(occurredDate.getTime()) ? new Date() : occurredDate,
        reportedBy: String(reportedBy).trim(),
        personsInvolved: personsInvolved ? String(personsInvolved).trim() : null,
        description: String(description).trim(),
        immediateAction: immediateAction ? String(immediateAction).trim() : null,
        status: "reported",
      })
      .returning();

    let linkedCapaId: string | null = null;
    if (sev === "critical" || sev === "high") {
      const [capa] = await db
        .insert(cmCapa)
        .values({
          sourceType: "incident",
          sourceId: created.id,
          title: `Incident Response: ${incidentType} at ${location}`.slice(0, 200),
          actionType: "corrective",
          action: immediateAction
            ? `Root cause investigation & containment: ${immediateAction}`
            : `Investigate and resolve ${sev} incident: ${String(description).slice(0, 140)}`,
          ownerId: orgId,
          ownerName: auth.userEmail || "EHS Manager",
          dueDate: new Date(Date.now() + (sev === "critical" ? 2 : 7) * 24 * 60 * 60 * 1000)
            .toISOString()
            .split("T")[0],
          priority: sev,
          status: "open",
        })
        .returning();

      linkedCapaId = capa.id;
      await db
        .update(cmIncidents)
        .set({ capaId: capa.id })
        .where(eq(cmIncidents.id, created.id));
    }

    await recordCmAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      severity: sev === "critical" ? "critical" : sev === "high" ? "warning" : "info",
      action: `Incident reported [${sev.toUpperCase()}]: ${incidentType} at ${location}${
        linkedCapaId ? ` (Auto-CAPA ${linkedCapaId})` : ""
      }`,
    });

    return NextResponse.json({
      success: true,
      criticalEscalated: sev === "critical",
      message:
        sev === "critical"
          ? "Critical incident recorded, escalation alert raised, and mandatory CAPA created (C-025)."
          : "Incident recorded successfully.",
      data: { ...created, capaId: linkedCapaId },
    });
  } catch (err: any) {
    console.error("POST /api/cm/incidents error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to report incident" },
      { status: 500 }
    );
  }
}

// PATCH /api/cm/incidents — Update investigation status or close incident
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
    const { id, status, immediateAction, orgId: bodyOrgId } = body;
    if (!id || !status) {
      return NextResponse.json({ success: false, message: "Incident id and status required" }, { status: 400 });
    }

    const orgId = resolveComplianceOrgId(auth, bodyOrgId);
    const orgPropIds = await getOrgCmPropertyIds(orgId);
    if (orgPropIds.length === 0) {
      return NextResponse.json({ success: false, message: "Incident not found" }, { status: 404 });
    }

    const [updated] = await db
      .update(cmIncidents)
      .set({
        status: String(status).toLowerCase(),
        immediateAction: immediateAction ? String(immediateAction).trim() : undefined,
      })
      .where(and(eq(cmIncidents.id, id), inArray(cmIncidents.propertyId, orgPropIds)))
      .returning();

    if (!updated) {
      return NextResponse.json({ success: false, message: "Incident not found" }, { status: 404 });
    }

    await recordCmAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Updated incident ${id} status -> ${updated.status}`,
    });

    return NextResponse.json({
      success: true,
      message: `Incident marked as ${updated.status}`,
      data: updated,
    });
  } catch (err: any) {
    console.error("PATCH /api/cm/incidents error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to update incident" },
      { status: 500 }
    );
  }
}
