import { NextResponse } from "next/server";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { getVisitorComplianceDb, logIncident } from "@/lib/visitor-compliance-store";

export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (auth.role === "occupant" || auth.role === "tenant") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const { searchParams } = new URL(req.url);
    const orgId = auth.orgId || (auth.isSuperAdmin ? (searchParams.get("orgId") || "platform") : "");
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }
    const propertyId = searchParams.get("propertyId") || "";

    const db = await getVisitorComplianceDb(orgId);
    let incidents = db.incidents || [];

    if (propertyId && propertyId !== "ALL") {
      incidents = incidents.filter(i => !i.propertyId || i.propertyId === propertyId);
    }

    return NextResponse.json({
      totalIncidents: incidents.length,
      openCount: incidents.filter(i => i.status !== "closed").length,
      criticalCount: incidents.filter(i => i.severity === "critical").length,
      incidents
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (["occupant", "tenant", "auditor", "leasing_manager"].includes(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const body = await req.json();
    const {
      title,
      location,
      type = "Safety Hazard",
      severity = "moderate",
      description,
      immediateAction,
      reportedBy = "Operations Staff",
      propertyId
    } = body;

    if (!title || !location || !immediateAction) {
      return NextResponse.json(
        { error: "Incident Title, Location, and Immediate Action are required." },
        { status: 400 }
      );
    }

    const orgId = auth.orgId || (auth.isSuperAdmin ? (body?.orgId || "platform") : "");
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }

    const result = await logIncident(orgId, {
      title,
      location,
      type,
      severity,
      description,
      immediateAction,
      reportedBy,
      propertyId
    });

    return NextResponse.json({
      success: true,
      message: result.isCritical
        ? "🚨 CRITICAL INCIDENT LOGGED. High-priority EHS escalation and SMS broadcast dispatched."
        : "Incident recorded and corrective action assigned.",
      incident: result.incident,
      capa: result.capa
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
