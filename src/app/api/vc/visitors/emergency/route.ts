import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  vcVisits,
  vcVisitors,
  vcAccessPasses,
  vcAccessEvents,
} from "@/db/visitor-compliance-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canRoleManageWatchlist,
  canRoleWriteVisitors,
  getOrgVcSettings,
  recordVcAuditLog,
  recordVcNotification,
  requireVisitorSubscription,
  resolveVisitorOrgIdForCaller,
  upsertOrgVcSettings,
} from "@/lib/vc-visitor-helpers";
import { eq, and, isNotNull, isNull, desc, inArray } from "drizzle-orm";

export const dynamic = "force-dynamic";

// GET /api/vc/visitors/emergency — Real-time live evacuation roll-call
export async function GET(req: NextRequest) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (auth.role === "occupant" || auth.role === "tenant") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const orgId = await resolveVisitorOrgIdForCaller(auth, searchParams.get("orgId"));
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }
    const subErr = await requireVisitorSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;
    const propertyId = searchParams.get("propertyId");

    const settings = await getOrgVcSettings(orgId);
    const overstayGraceMs = (settings.approvalRules.overstay_grace_minutes ?? 15) * 60 * 1000;

    const rawOccupants = await db
      .select({
        visitId: vcVisits.id,
        visitorId: vcVisitors.id,
        name: vcVisitors.name,
        company: vcVisitors.company,
        mobile: vcVisitors.mobile,
        visitorType: vcVisitors.visitorType,
        propertyId: vcVisits.propertyId,
        propertyName: vcVisits.propertyName,
        buildingId: vcVisits.buildingId,
        floor: vcVisits.floor,
        zoneId: vcVisits.zoneId,
        hostName: vcVisits.hostName,
        tenantName: vcVisits.tenantName,
        checkinAt: vcVisits.checkinAt,
        visitEnd: vcVisits.visitEnd,
        riskLevel: vcVisits.riskLevel,
        passNumber: vcAccessPasses.passNumber,
      })
      .from(vcVisits)
      .innerJoin(vcVisitors, eq(vcVisits.visitorId, vcVisitors.id))
      .leftJoin(vcAccessPasses, eq(vcAccessPasses.visitId, vcVisits.id))
      .where(
        and(
          eq(vcVisits.orgId, orgId),
          inArray(vcVisits.status, ["checked_in", "overstay"]),
          isNotNull(vcVisits.checkinAt),
          isNull(vcVisits.checkoutAt)
        )
      )
      .orderBy(desc(vcVisits.checkinAt));

    const filteredOccupants = propertyId && propertyId !== "ALL"
      ? rawOccupants.filter((o) => !o.propertyId || o.propertyId === propertyId)
      : rawOccupants;

    // Fetch latest emergency roll-call status per visit from vc_access_events
    const visitIds = filteredOccupants.map((o) => o.visitId);
    const rollcallMap = new Map<string, { status: string; timestamp: Date }>();
    if (visitIds.length > 0) {
      const events = await db
        .select({
          visitId: vcAccessEvents.visitId,
          result: vcAccessEvents.result,
          accessPoint: vcAccessEvents.accessPoint,
          timestamp: vcAccessEvents.timestamp,
        })
        .from(vcAccessEvents)
        .where(
          and(
            inArray(vcAccessEvents.visitId, visitIds),
            eq(vcAccessEvents.sourceSystem, "emergency_rollcall")
          )
        )
        .orderBy(desc(vcAccessEvents.timestamp));

      for (const ev of events) {
        if (ev.visitId && !rollcallMap.has(ev.visitId)) {
          rollcallMap.set(ev.visitId, {
            status: ev.result.toLowerCase(),
            markedBy: ev.accessPoint || null,
            timestamp: ev.timestamp,
          } as any);
        }
      }
    }

    const nowMs = Date.now();
    const occupants = filteredOccupants.map((occ) => {
      const rc: any = rollcallMap.get(occ.visitId);
      const isOverstay = nowMs > new Date(occ.visitEnd).getTime() + overstayGraceMs;
      return {
        ...occ,
        isOverstay,
        evacuationStatus: rc?.status || "inside", // "safe" | "missing" | "inside"
        evacuationMarkedBy: rc?.markedBy || null,
        evacuationUpdatedAt: rc?.timestamp || null,
      };
    });

    // Group by building and floor
    const grouped: Record<string, typeof occupants> = {};
    for (const occ of occupants) {
      const key = `${occ.propertyName || "Main Campus"} - ${occ.floor || "Lobby"}`;
      if (!grouped[key]) grouped[key] = [];
      grouped[key].push(occ);
    }

    return NextResponse.json({
      success: true,
      emergencyActive: Boolean(settings.badgeTemplate.emergency_active),
      emergencyDeclaredAt: settings.badgeTemplate.emergency_declared_at || null,
      totalOccupants: occupants.length,
      safeCount: occupants.filter((o) => o.evacuationStatus === "safe").length,
      missingCount: occupants.filter((o) => o.evacuationStatus === "missing").length,
      unaccountedCount: occupants.filter((o) => o.evacuationStatus === "inside").length,
      occupants,
      zones: Object.entries(grouped).map(([zoneName, people]) => ({
        zoneName,
        count: people.length,
        people,
      })),
      timestamp: new Date().toISOString(),
    });
  } catch (err: any) {
    console.error("Emergency rollcall error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to fetch emergency roll call" },
      { status: 500 }
    );
  }
}

// POST /api/vc/visitors/emergency — Toggle emergency mode or mark occupant Safe/Missing (V-031)
export async function POST(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const body = await req.json();
    const { active, visitId, evacuationStatus, assemblyPoint = "Assembly Point A", incidentNote } = body;

    // Toggling building emergency alarm is restricted to security/property/admin roles;
    // marking occupants Safe/Missing during active drill allows receptionists too.
    if (typeof active === "boolean") {
      if (!canRoleManageWatchlist(auth.role)) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
    } else if (!canRoleWriteVisitors(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const orgId = await resolveVisitorOrgIdForCaller(auth, body.orgId);
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }
    const subErr = await requireVisitorSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;

    // 1. Toggle emergency alarm mode if `active` boolean passed
    if (typeof active === "boolean") {
      const current = await getOrgVcSettings(orgId);
      await upsertOrgVcSettings(orgId, {
        badgeTemplate: {
          ...current.badgeTemplate,
          emergency_active: active,
          emergency_declared_at: active ? new Date().toISOString() : null,
        },
      });

      await recordVcAuditLog({
        orgId,
        actorEmail: auth.userEmail,
        action: active
          ? "EMERGENCY EVACUATION DECLARED: Roll-call mode activated"
          : "Emergency evacuation stood down; normal access resumed",
        entityType: "emergency",
        severity: active ? "critical" : "info",
      });

      await recordVcNotification({
        orgId,
        alertType: "visitor_emergency",
        title: active ? "CRITICAL: Building Emergency Evacuation Activated" : "Emergency Evacuation Stood Down",
        message: active
          ? `Emergency mode activated by ${auth.userEmail || auth.role}. Open Emergency Roll Call to account for all visitors.`
          : `Emergency stand-down issued by ${auth.userEmail || auth.role}.`,
        entityType: "emergency",
        severity: active ? "critical" : "info",
      });
    }

    if (incidentNote && String(incidentNote).trim()) {
      await recordVcAuditLog({
        orgId,
        actorEmail: auth.userEmail,
        action: `Emergency Incident Summary Logged (WF-V04): ${String(incidentNote).trim()}`,
        entityType: "emergency_incident",
        severity: "critical",
      });
    }

    // 2. Persist occupant roll-call status if `visitId` & `evacuationStatus` passed
    if (visitId && evacuationStatus) {
      const normalized = String(evacuationStatus).toLowerCase();
      if (!["safe", "missing", "inside"].includes(normalized)) {
        return NextResponse.json(
          { success: false, message: "evacuationStatus must be safe, missing, or inside" },
          { status: 400 }
        );
      }

      const [visit] = await db
        .select({ id: vcVisits.id, visitorId: vcVisits.visitorId, orgId: vcVisits.orgId })
        .from(vcVisits)
        .where(and(eq(vcVisits.id, visitId), eq(vcVisits.orgId, orgId)))
        .limit(1);

      if (!visit) {
        return NextResponse.json({ success: false, message: "Visit not found" }, { status: 404 });
      }

      const actorStamp = `${assemblyPoint} • Marked by ${auth.userEmail || auth.role}`;
      await db.insert(vcAccessEvents).values({
        visitId: visit.id,
        visitorId: visit.visitorId,
        accessPoint: actorStamp,
        direction: "rollcall",
        sourceSystem: "emergency_rollcall",
        result: normalized,
      });

      await recordVcAuditLog({
        orgId,
        actorEmail: auth.userEmail,
        action: `Emergency Roll Call updated visit ${visitId} -> ${normalized.toUpperCase()} (${actorStamp})`,
        entityType: "visit",
        entityId: visitId,
        severity: normalized === "missing" ? "critical" : "info",
      });
    }

    return NextResponse.json({
      success: true,
      message: "Emergency roll-call status updated",
    });
  } catch (err: any) {
    console.error("Emergency rollcall update error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to update emergency roll call" },
      { status: 500 }
    );
  }
}
