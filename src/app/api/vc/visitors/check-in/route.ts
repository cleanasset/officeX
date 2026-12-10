import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  vcVisits,
  vcVisitors,
  vcAccessEvents,
  vcVehicles,
  vcAccessPasses,
} from "@/db/visitor-compliance-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canAccessVisitForRole,
  canRoleWriteVisitors,
  checkContractorPermitScoped,
  checkVehicleConflict,
  dispatchSignedVcWebhook,
  evaluateVisitorClearance,
  findActiveWatchlistMatch,
  getOrgVcSettings,
  isWithinQuietHours,
  normalizeVisitorQrToken,
  recordVcAuditLog,
  recordVcNotification,
  renderVcTemplate,
  requireVisitorSubscription,
  resolveVisitorOrgIdForCaller,
} from "@/lib/vc-visitor-helpers";
import { sendVisitorNotificationEmail } from "@/lib/email-service";
import { eq, and, or } from "drizzle-orm";

export const dynamic = "force-dynamic";

// POST /api/vc/visitors/check-in — Official gate / reception check-in
export async function POST(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleWriteVisitors(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json();
    const {
      visitId,
      passNumber,
      qrToken,
      photoUrl,
      identityType,
      identityRefToken,
      consentFlag = true,
      vehicleReg,
      checkinMethod = "reception",
      accessPoint = "Main Lobby Speed-Gate #1",
    } = body;

    const callerOrgId = await resolveVisitorOrgIdForCaller(auth, body.orgId);
    const subErr = await requireVisitorSubscription(callerOrgId, auth.isSuperAdmin);
    if (subErr) return subErr;

    if (!visitId && !passNumber && !qrToken) {
      return NextResponse.json(
        { success: false, message: "visitId, passNumber, or qrToken is required" },
        { status: 400 }
      );
    }

    // Lookup visit by ID or pass token/number (strictly scoped to caller org unless super_admin)
    let targetVisitId = visitId;
    if (!targetVisitId && (passNumber || qrToken)) {
      const passRows = await db
        .select({ visitId: vcAccessPasses.visitId })
        .from(vcAccessPasses)
        .where(
          or(
            passNumber ? eq(vcAccessPasses.passNumber, String(passNumber).trim().toUpperCase()) : undefined,
            qrToken ? eq(vcAccessPasses.qrToken, normalizeVisitorQrToken(String(qrToken))) : undefined
          )
        )
        .limit(1);
      if (passRows.length > 0) {
        targetVisitId = passRows[0].visitId;
      }
    }

    if (!targetVisitId) {
      return NextResponse.json({ success: false, message: "Visit or Pass not found" }, { status: 404 });
    }

    const visitRecord = await db
      .select({
        visit: vcVisits,
        visitor: vcVisitors,
      })
      .from(vcVisits)
      .innerJoin(vcVisitors, eq(vcVisits.visitorId, vcVisitors.id))
      .where(
        and(
          eq(vcVisits.id, targetVisitId),
          auth.isSuperAdmin ? undefined : eq(vcVisits.orgId, auth.orgId)
        )
      )
      .limit(1);

    if (visitRecord.length === 0) {
      return NextResponse.json({ success: false, message: "Visit not found" }, { status: 404 });
    }

    const { visit, visitor } = visitRecord[0];
    if (!canAccessVisitForRole(auth, visit)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const orgId = visit.orgId;
    const now = new Date();
    const settings = await getOrgVcSettings(orgId);

    const passRows = await db
      .select()
      .from(vcAccessPasses)
      .where(eq(vcAccessPasses.visitId, visit.id))
      .limit(1);
    const pass = passRows[0] || null;

    // 1. Server-side Watchlist Check (BR-V10)
    const watchlistMatch = await findActiveWatchlistMatch(orgId, {
      mobile: visitor.mobile,
      name: visitor.name,
      email: visitor.email,
      identityReference: visitor.identityRefToken,
    });
    const isWatchlisted = Boolean(watchlistMatch);

    // 2. Server-side Org-Scoped Contractor Work Permit Check (BR-C11 & V-026)
    let contractorPermit: { allowed: boolean; permitNumber: string | null; reason?: string } | null =
      null;
    if (visitor.visitorType === "contractor" || visitor.visitorType === "vendor") {
      contractorPermit = await checkContractorPermitScoped(orgId, visitor.name, visitor.company, {
        permitRef: visit.permitRef,
        permitValidTo: visit.permitValidTo,
        workOrderRef: visit.workOrderRef,
      });
    }

    // 3. Enforce All Check-In Rules (BR-V01, BR-V02, BR-V04, BR-V10, BR-C11, V-009, V-010)
    const clearance = evaluateVisitorClearance({
      visitStatus: visit.status,
      approvalStatus: visit.approvalStatus,
      checkoutAt: visit.checkoutAt,
      validFrom: pass?.validFrom || visit.visitStart,
      validTo: pass?.validTo || visit.visitEnd,
      passStatus: pass?.status || null,
      isWatchlisted,
      watchlistReason: watchlistMatch?.reason || null,
      contractorPermit,
      earlyArrivalMinutes: settings.approvalRules.early_arrival_minutes,
      earlyArrivalMode: settings.approvalRules.early_arrival_mode,
      lateArrivalMinutes: settings.approvalRules.late_arrival_minutes,
      enforceLateArrival: settings.approvalRules.enforce_late_arrival,
      now,
    });

    if (
      clearance.isEarly &&
      settings.approvalRules.early_arrival_mode === "route_approval" &&
      visit.hostActionStatus !== "accepted"
    ) {
      await db
        .update(vcVisits)
        .set({
          approvalStatus: "pending",
          hostActionStatus: "early_arrival_pending",
          hostActionNote: `Arrived before scheduled window (${settings.approvalRules.early_arrival_minutes}m grace). Routed for host early approval (V-009).`,
          updatedAt: now,
        })
        .where(eq(vcVisits.id, visit.id));

      await recordVcAuditLog({
        orgId,
        actorEmail: auth.userEmail,
        action: `Early arrival routed to host approval for ${visitor.name} (${pass?.passNumber || visit.id}) (V-009)`,
        entityType: "visit",
        entityId: visit.id,
        severity: "info",
      });

      await recordVcNotification({
        orgId,
        alertType: "visitor_early_arrival",
        title: `Early Arrival Approval Needed: ${visitor.name}`,
        message: `${visitor.name} arrived before scheduled window and awaits host early-entry approval.`,
        entityType: "visit",
        entityId: visit.id,
        severity: "warning",
      });

      return NextResponse.json(
        {
          success: false,
          routedForApproval: true,
          clearance: "EARLY_ARRIVAL_APPROVAL_REQUIRED",
          message:
            clearance.reason ||
            "Early arrival routed to host approval queue before check-in (V-009).",
        },
        { status: 202 }
      );
    }

    if (!clearance.canCheckIn) {
      // Log denied gate attempt into vc_access_events
      const deniedResult =
        clearance.clearance === "WATCHLIST_MATCH"
          ? "denied_watchlist"
          : clearance.clearance === "PASS_EXPIRED"
          ? "denied_expired"
          : "denied_policy";

      await db.insert(vcAccessEvents).values({
        visitId: visit.id,
        visitorId: visit.visitorId,
        passId: pass?.id || null,
        accessPoint,
        direction: "in",
        timestamp: now,
        sourceSystem: checkinMethod,
        result: deniedResult,
      });

      const httpStatus =
        clearance.clearance === "ALREADY_INSIDE" || clearance.clearance === "PASS_ALREADY_USED"
          ? 400
          : 403;

      return NextResponse.json(
        {
          success: false,
          clearance: clearance.clearance,
          message: clearance.reason || "Check-in blocked by security policy",
        },
        { status: httpStatus }
      );
    }

    if (settings.requiredFields.photo_required && !photoUrl && !visitor.photoUrl) {
      return NextResponse.json(
        { success: false, message: "Visitor photo capture is mandatory per facility configuration (V-013)." },
        { status: 400 }
      );
    }
    if (settings.requiredFields.consent_required && consentFlag === false) {
      return NextResponse.json(
        { success: false, message: "Visitor privacy/NDA consent is mandatory before check-in (V-014)." },
        { status: 400 }
      );
    }

    // 4. Vehicle uniqueness check (BR-V09)
    if (vehicleReg?.trim()) {
      const conflict = await checkVehicleConflict(orgId, vehicleReg, visit.id);
      if (conflict.conflict) {
        return NextResponse.json(
          {
            success: false,
            message: `Vehicle ${vehicleReg.toUpperCase()} is already parked on an active visit.`,
          },
          { status: 409 }
        );
      }
    }

    // 5. Update Visit status
    await db
      .update(vcVisits)
      .set({
        status: "checked_in",
        checkinAt: now,
        checkinMethod,
        updatedAt: now,
      })
      .where(eq(vcVisits.id, visit.id));

    // 6. Update visitor photo/ID/consent timestamp if provided (V-013, V-014)
    if (visit.visitorId) {
      const maskedId = identityRefToken
        ? String(identityRefToken).startsWith("ID-MASKED-")
          ? String(identityRefToken)
          : `ID-MASKED-****-${String(identityRefToken).slice(-4)}`
        : undefined;
      await db
        .update(vcVisitors)
        .set({
          ...(photoUrl ? { photoUrl } : {}),
          ...(identityType ? { identityType } : {}),
          ...(maskedId ? { identityRefToken: maskedId } : {}),
          consentFlag: Boolean(consentFlag),
          ...(consentFlag ? { consentCapturedAt: now } : {}),
          updatedAt: now,
        })
        .where(eq(vcVisitors.id, visit.visitorId));
    }

    // 7. Log Access Event (Turnstile entry)
    await db.insert(vcAccessEvents).values({
      visitId: visit.id,
      visitorId: visit.visitorId,
      passId: pass?.id || null,
      accessPoint,
      direction: "in",
      timestamp: now,
      sourceSystem: checkinMethod,
      result: "granted",
    });

    // 8. Update Vehicle if present
    if (vehicleReg?.trim()) {
      const existingVehicle = await db
        .select()
        .from(vcVehicles)
        .where(eq(vcVehicles.visitId, visit.id))
        .limit(1);

      if (existingVehicle.length > 0) {
        await db
          .update(vcVehicles)
          .set({
            registrationNo: vehicleReg.trim().toUpperCase(),
            inAt: now,
            status: "parked",
          })
          .where(eq(vcVehicles.id, existingVehicle[0].id));
      } else {
        await db.insert(vcVehicles).values({
          visitId: visit.id,
          registrationNo: vehicleReg.trim().toUpperCase(),
          inAt: now,
          status: "parked",
        });
      }
    }

    // 9. Audit Log, In-App Host Notification & Arrival Email (V-016)
    await recordVcAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Checked in visitor ${visitor.name} (${pass?.passNumber || visit.id}) at ${accessPoint} via ${checkinMethod}`,
      entityType: "visit",
      entityId: visit.id,
      severity: "info",
    });

    const renderedArrivalBody = renderVcTemplate(
      settings.notificationTemplates.visitor_arrived,
      {
        visitor: visitor.name,
        company: visitor.company || "Guest",
        building: visit.propertyName || "OfficeX Facility",
        host: visit.hostName || "Host",
        accessPoint,
        passNumber: pass?.passNumber || "",
      },
      `${visitor.name} (${visitor.company || "Guest"}) just checked in at ${accessPoint}.`
    );

    await recordVcNotification({
      orgId,
      alertType: "visitor_arriving",
      title: `Visitor Checked In: ${visitor.name}`,
      message: renderedArrivalBody,
      entityType: "visit",
      entityId: visit.id,
      severity: "info",
    });

    if (visit.hostEmail && settings.notificationChannels.email && !isWithinQuietHours(settings.approvalRules)) {
      void sendVisitorNotificationEmail({
        to: visit.hostEmail,
        subject: `Visitor Arrived: ${visitor.name} checked in at ${accessPoint}`,
        headline: `Your Visitor Has Arrived`,
        bodyText: renderedArrivalBody,
        visitorName: visitor.name,
        passNumber: pass?.passNumber,
        hostName: visit.hostName || undefined,
        zone: `${visit.floor || "Lobby"} (${visit.zoneId || "General"})`,
      });
    }

    void dispatchSignedVcWebhook({
      orgId,
      eventType: "visitor.checked_in",
      payload: {
        visitId: visit.id,
        passNumber: pass?.passNumber || null,
        visitorName: visitor.name,
        propertyId: visit.propertyId || "",
        propertyName: visit.propertyName || "OfficeX Facility",
        floor: visit.floor,
        accessPoint,
        checkinAt: now.toISOString(),
      },
    });

    return NextResponse.json({
      success: true,
      message: "Visitor successfully checked in",
      data: {
        visitId: visit.id,
        passNumber: pass?.passNumber || null,
        checkinAt: now,
        status: "checked_in",
        accessPoint,
        isLate: clearance.isLate,
      },
    });
  } catch (err: any) {
    console.error("Checkin error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to process check-in" },
      { status: 500 }
    );
  }
}
