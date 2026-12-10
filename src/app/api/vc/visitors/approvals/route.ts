import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  vcVisits,
  vcVisitors,
  vcApprovals,
  vcAccessPasses,
} from "@/db/visitor-compliance-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canAccessVisitForRole,
  canRoleApproveVisitors,
  getOrgVcSettings,
  recordVcAuditLog,
  recordVcNotification,
  requireVisitorSubscription,
  resolveVisitorOrgIdForCaller,
  syncApprovalSlaEscalations,
} from "@/lib/vc-visitor-helpers";
import { sendVisitorNotificationEmail } from "@/lib/email-service";
import { eq, and, desc, inArray, or } from "drizzle-orm";

export const dynamic = "force-dynamic";

// GET /api/vc/visitors/approvals — Queue of pending approvals
export async function GET(req: NextRequest) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const { searchParams } = new URL(req.url);
    const orgId = await resolveVisitorOrgIdForCaller(auth, searchParams.get("orgId"));
    const subErr = await requireVisitorSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;

    const scopeMode = searchParams.get("scope") || "pending";
    const settings = await getOrgVcSettings(orgId);

    const statusCondition =
      scopeMode === "all_recent"
        ? or(
            eq(vcVisits.approvalStatus, "pending"),
            inArray(vcVisits.status, ["checked_in", "overstay"])
          )
        : eq(vcVisits.approvalStatus, "pending");

    const rows = await db
      .select({
        visitId: vcVisits.id,
        visitorId: vcVisitors.id,
        visitorName: vcVisitors.name,
        company: vcVisitors.company,
        mobile: vcVisitors.mobile,
        visitorType: vcVisitors.visitorType,
        photoUrl: vcVisitors.photoUrl,
        visitorEmail: vcVisitors.email,
        propertyId: vcVisits.propertyId,
        propertyName: vcVisits.propertyName,
        floor: vcVisits.floor,
        zoneId: vcVisits.zoneId,
        hostActionStatus: vcVisits.hostActionStatus,
        hostActionNote: vcVisits.hostActionNote,
        delegatedToName: vcVisits.delegatedToName,
        delegatedToEmail: vcVisits.delegatedToEmail,
        hostUserId: vcVisits.hostUserId,
        hostEmail: vcVisits.hostEmail,
        hostName: vcVisits.hostName,
        tenantId: vcVisits.tenantId,
        tenantName: vcVisits.tenantName,
        purpose: vcVisits.purpose,
        status: vcVisits.status,
        checkinAt: vcVisits.checkinAt,
        visitStart: vcVisits.visitStart,
        visitEnd: vcVisits.visitEnd,
        riskLevel: vcVisits.riskLevel,
        approvalStatus: vcVisits.approvalStatus,
        createdAt: vcVisits.createdAt,
      })
      .from(vcVisits)
      .innerJoin(vcVisitors, eq(vcVisits.visitorId, vcVisitors.id))
      .where(and(eq(vcVisits.orgId, orgId), statusCondition))
      .orderBy(desc(vcVisits.createdAt))
      .limit(100);

    const scoped = rows.filter((p) => canAccessVisitForRole(auth, p));

    void syncApprovalSlaEscalations(
      orgId,
      scoped
        .filter((p) => p.approvalStatus === "pending")
        .map((p) => ({
          visitId: p.visitId,
          name: p.visitorName,
          hostName: p.hostName,
          propertyName: p.propertyName,
          createdAt: p.createdAt,
        })),
      settings.approvalRules.approval_sla_minutes || 30
    );

    return NextResponse.json({
      success: true,
      data: scoped,
      count: scoped.length,
    });
  } catch (err: any) {
    console.error("Error fetching approvals:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to fetch approvals" },
      { status: 500 }
    );
  }
}

// POST /api/vc/visitors/approvals — Host or Security decides on visit (approved, rejected, waiting)
export async function POST(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleApproveVisitors(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json();
    const {
      visitId,
      decision, // approved, rejected, waiting, security_assist, delegated, modified
      approverId = auth.userId || "host_user",
      approverName = auth.userEmail || "Authorized Host",
      reason,
      delegatedToEmail,
      delegatedToName,
      visitStart,
      visitEnd,
      floor,
      zoneId,
      requireRejectReason = false,
    } = body;

    if (!visitId || !decision) {
      return NextResponse.json(
        { success: false, message: "visitId and decision are required" },
        { status: 400 }
      );
    }

    if (!["approved", "rejected", "waiting", "security_assist", "delegated", "modified"].includes(decision)) {
      return NextResponse.json(
        { success: false, message: "Invalid approval decision" },
        { status: 400 }
      );
    }

    if (decision === "rejected" && requireRejectReason && !String(reason || "").trim()) {
      return NextResponse.json(
        { success: false, message: "Rejection reason is mandatory (V-006)" },
        { status: 400 }
      );
    }

    if (decision === "delegated" && !String(delegatedToEmail || delegatedToName || "").trim()) {
      return NextResponse.json(
        { success: false, message: "Delegate host name or email is required" },
        { status: 400 }
      );
    }

    const orgId = await resolveVisitorOrgIdForCaller(auth, body.orgId);
    const subErr = await requireVisitorSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;
    const visit = await db
      .select()
      .from(vcVisits)
      .where(and(eq(vcVisits.id, visitId), auth.isSuperAdmin ? undefined : eq(vcVisits.orgId, orgId)))
      .limit(1);

    if (visit.length === 0) {
      return NextResponse.json({ success: false, message: "Visit not found" }, { status: 404 });
    }

    if (!canAccessVisitForRole(auth, visit[0])) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const now = new Date();
    const currentVisit = visit[0];
    const orgIdResolved = currentVisit.orgId;
    const settings = await getOrgVcSettings(orgIdResolved);

    // 1. Log approval decision
    await db.insert(vcApprovals).values({
      visitId,
      approverId,
      approverName,
      decision,
      reason: reason || `Decision: ${decision}`,
      createdAt: now,
    });

    // 2. Update visit status & host arrival action (VC-03, VC-06, V-005, V-006, V-017)
    const nextApprovalStatus =
      decision === "approved"
        ? "approved"
        : decision === "rejected"
        ? "rejected"
        : "pending";
    const newStatus = decision === "rejected" ? "denied" : currentVisit.status;
    const nextHostAction =
      decision === "approved"
        ? "accepted"
        : decision === "rejected"
        ? "declined"
        : decision === "waiting" || decision === "security_assist"
        ? decision
        : currentVisit.hostActionStatus;

    const visitUpdates: Record<string, any> = {
      approvalStatus: nextApprovalStatus,
      status: newStatus,
      hostActionStatus: nextHostAction,
      hostActionNote: reason || currentVisit.hostActionNote,
      updatedAt: now,
    };

    if (decision === "delegated") {
      visitUpdates.delegatedToEmail = delegatedToEmail || null;
      visitUpdates.delegatedToName = delegatedToName || delegatedToEmail || null;
      if (delegatedToEmail) visitUpdates.hostEmail = delegatedToEmail;
      if (delegatedToName) visitUpdates.hostName = delegatedToName;
    }

    if (decision === "modified") {
      if (visitStart) visitUpdates.visitStart = new Date(visitStart);
      if (visitEnd) {
        const refStart = visitUpdates.visitStart || currentVisit.visitStart;
        const parsedEnd = new Date(visitEnd);
        if (parsedEnd <= new Date(refStart)) {
          return NextResponse.json(
            { success: false, message: "Modified visit end time must be after start time" },
            { status: 400 }
          );
        }
        visitUpdates.visitEnd = parsedEnd;
      }
      if (floor) visitUpdates.floor = floor;
      if (zoneId) visitUpdates.zoneId = zoneId;
    }

    await db.update(vcVisits).set(visitUpdates).where(eq(vcVisits.id, visitId));

    // 3. Sync pass validity / revoke on reject
    if (decision === "rejected") {
      await db
        .update(vcAccessPasses)
        .set({ status: "revoked" })
        .where(eq(vcAccessPasses.visitId, visitId));
    } else if (decision === "modified" && (visitUpdates.visitStart || visitUpdates.visitEnd)) {
      await db
        .update(vcAccessPasses)
        .set({
          ...(visitUpdates.visitStart ? { validFrom: visitUpdates.visitStart } : {}),
          ...(visitUpdates.visitEnd ? { validTo: visitUpdates.visitEnd } : {}),
        })
        .where(eq(vcAccessPasses.visitId, visitId));
    }

    // 4. Send QR invitation upon approval (V-005) & Reception/Security alerts (V-017)
    const [visitorInfo, passInfo] = await Promise.all([
      currentVisit.visitorId
        ? db.select().from(vcVisitors).where(eq(vcVisitors.id, currentVisit.visitorId)).limit(1)
        : Promise.resolve([]),
      db.select().from(vcAccessPasses).where(eq(vcAccessPasses.visitId, visitId)).limit(1),
    ]);
    const visitorRow = visitorInfo[0];
    const passRow = passInfo[0];

    if (decision === "approved" && visitorRow?.email && settings.notificationChannels.email) {
      void sendVisitorNotificationEmail({
        to: visitorRow.email,
        subject: `Visit Approved: Pass ${passRow?.passNumber || ""} for ${currentVisit.propertyName || "OfficeX Facility"}`,
        headline: `Your Visit Pass Is Approved`,
        bodyText: `Your visit to meet ${currentVisit.hostName || "your host"} at ${currentVisit.propertyName || "our facility"} has been approved. Present pass ${passRow?.passNumber || ""} at reception.`,
        visitorName: visitorRow.name,
        passNumber: passRow?.passNumber,
        hostName: currentVisit.hostName || undefined,
        zone: `${currentVisit.floor || "Lobby"} (${currentVisit.zoneId || "General"})`,
      });
    }

    if (decision === "rejected" || decision === "waiting" || decision === "security_assist") {
      await recordVcNotification({
        orgId: orgIdResolved,
        alertType:
          decision === "security_assist"
            ? "security_assistance_requested"
            : decision === "rejected"
            ? "host_declined_visitor"
            : "host_requested_wait",
        title:
          decision === "security_assist"
            ? `Security Assistance Requested: ${visitorRow?.name || "Visitor"}`
            : decision === "rejected"
            ? `Host Declined Visitor: ${visitorRow?.name || "Visitor"}`
            : `Host Requested Visitor Wait: ${visitorRow?.name || "Visitor"}`,
        message: `Reception Instruction from ${approverName}: ${reason || decision}.`,
        entityType: "visit",
        entityId: visitId,
        severity: decision === "security_assist" || decision === "rejected" ? "warning" : "info",
      });
    }

    // 5. Structured Before/After Audit log (V-006 / V-034)
    await recordVcAuditLog({
      orgId: orgIdResolved,
      actorEmail: auth.userEmail,
      action: `Approval decision "${decision.toUpperCase()}" on visit ${visitId} | Reason: ${reason || "None"}`,
      entityType: "visit_approval",
      entityId: visitId,
      before: {
        approvalStatus: currentVisit.approvalStatus,
        status: currentVisit.status,
        hostActionStatus: currentVisit.hostActionStatus,
      },
      after: {
        approvalStatus: nextApprovalStatus,
        status: newStatus,
        hostActionStatus: nextHostAction,
      },
      reason: reason || null,
      severity: decision === "rejected" || decision === "security_assist" ? "warning" : "info",
    });

    return NextResponse.json({
      success: true,
      message: `Visit has been ${decision}`,
      data: {
        visitId,
        decision,
        approvalStatus: nextApprovalStatus,
        hostActionStatus: nextHostAction,
        updatedAt: now,
      },
    });
  } catch (err: any) {
    console.error("Approval error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to process approval" },
      { status: 500 }
    );
  }
}
