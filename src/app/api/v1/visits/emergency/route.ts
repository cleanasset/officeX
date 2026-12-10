import { NextResponse } from "next/server";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { getVisitorComplianceDb, updateEmergencyEvacuationStatus } from "@/lib/visitor-compliance-store";
import { computeEmergencyRollCall } from "@/lib/visitor-compliance-engine";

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
    const db = await getVisitorComplianceDb(orgId);
    const activeVisits = (db.visits || []).filter(v => v.status === "checked_in" || v.status === "overstay");
    
    const rollCall = computeEmergencyRollCall(
      activeVisits.map(v => ({
        id: v.id,
        visitorName: v.visitorName,
        company: v.company,
        hostName: v.hostName,
        tenantName: v.tenantName,
        building: v.building || "Tower A",
        floor: v.floor || "G",
        zone: v.zone,
        checkinAt: v.checkinAt || v.visitStart,
        visitEnd: v.visitEnd,
        status: v.status || "checked_in",
        evacuationStatus: v.evacuationStatus || "UNACCOUNTED"
      }))
    );

    return NextResponse.json({
      emergencyEvacuationActive: !!db.config.emergencyEvacuationActive,
      emergencyDeclaredAt: db.config.emergencyDeclaredAt,
      rollCall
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
    const { active, markedSafeVisits } = body;

    if (typeof active !== "boolean") {
      return NextResponse.json({ error: "'active' boolean flag is required." }, { status: 400 });
    }

    const orgId = auth.orgId || (auth.isSuperAdmin ? (body?.orgId || "platform") : "");
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }

    const result = await updateEmergencyEvacuationStatus(orgId, active, markedSafeVisits);
    return NextResponse.json({
      success: true,
      message: active ? "🚨 EMERGENCY EVACUATION PROTOCOL ACTIVATED. Live roll call initiated." : "Emergency evacuation stood down.",
      ...result
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
