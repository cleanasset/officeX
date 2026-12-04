import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  vcVisitors,
  vcVisits,
  vcAccessPasses,
  vcAccessEvents,
  vcVehicles,
} from "@/db/visitor-compliance-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canAccessVisitForRole,
  canRoleWriteVisitors,
  checkDuplicateVisit,
  checkVehicleConflict,
  findActiveWatchlistMatch,
  getOrgVcSettings,
  isVisitorHostScopedRole,
  recordVcAuditLog,
  resolveVisitorOrgId,
} from "@/lib/vc-visitor-helpers";
import { sendVisitorNotificationEmail } from "@/lib/email-service";
import { eq, and, desc, inArray } from "drizzle-orm";
import crypto from "crypto";

export const dynamic = "force-dynamic";

// GET /api/vc/visitors — List visitors and visits with real filters & live overstay status
export async function GET(req: NextRequest) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const { searchParams } = new URL(req.url);
    const orgId = resolveVisitorOrgId(auth, searchParams.get("orgId"));
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }

    const status = searchParams.get("status"); // scheduled, inside, checked_in, checked_out, overstay, pending_approval, denied, all
    const visitorType = searchParams.get("visitorType");
    const search = searchParams.get("search");
    const propertyId = searchParams.get("propertyId");

    const settings = await getOrgVcSettings(orgId);
    const overstayGraceMs = (settings.approvalRules.overstay_grace_minutes ?? 15) * 60 * 1000;

    const records = await db
      .select({
        visitId: vcVisits.id,
        visitorId: vcVisitors.id,
        name: vcVisitors.name,
        company: vcVisitors.company,
        mobile: vcVisitors.mobile,
        email: vcVisitors.email,
        visitorType: vcVisitors.visitorType,
        photoUrl: vcVisitors.photoUrl,
        identityType: vcVisitors.identityType,
        identityRefToken: vcVisitors.identityRefToken,
        consentFlag: vcVisitors.consentFlag,
        propertyId: vcVisits.propertyId,
        propertyName: vcVisits.propertyName,
        buildingId: vcVisits.buildingId,
        floor: vcVisits.floor,
        zoneId: vcVisits.zoneId,
        hostUserId: vcVisits.hostUserId,
        hostName: vcVisits.hostName,
        hostEmail: vcVisits.hostEmail,
        hostPhone: vcVisits.hostPhone,
        tenantId: vcVisits.tenantId,
        tenantName: vcVisits.tenantName,
        purpose: vcVisits.purpose,
        visitStart: vcVisits.visitStart,
        visitEnd: vcVisits.visitEnd,
        status: vcVisits.status,
        approvalStatus: vcVisits.approvalStatus,
        checkinAt: vcVisits.checkinAt,
        checkoutAt: vcVisits.checkoutAt,
        checkinMethod: vcVisits.checkinMethod,
        checkoutNotes: vcVisits.checkoutNotes,
        riskLevel: vcVisits.riskLevel,
        specialInstructions: vcVisits.specialInstructions,
        passNumber: vcAccessPasses.passNumber,
        qrToken: vcAccessPasses.qrToken,
        passStatus: vcAccessPasses.status,
        validFrom: vcAccessPasses.validFrom,
        validTo: vcAccessPasses.validTo,
      })
      .from(vcVisits)
      .innerJoin(vcVisitors, eq(vcVisits.visitorId, vcVisitors.id))
      .leftJoin(vcAccessPasses, eq(vcAccessPasses.visitId, vcVisits.id))
      .where(eq(vcVisits.orgId, orgId))
      .orderBy(desc(vcVisits.createdAt));

    // Fetch vehicle regs & latest delivery events in batch
    const visitIds = records.map((r) => r.visitId);
    const vehicleMap = new Map<string, { registrationNo: string; status: string | null }>();
    const deliveryStatusMap = new Map<string, { status: string; timestamp: Date }>();

    if (visitIds.length > 0) {
      const vehicles = await db
        .select({
          visitId: vcVehicles.visitId,
          registrationNo: vcVehicles.registrationNo,
          status: vcVehicles.status,
        })
        .from(vcVehicles)
        .where(inArray(vcVehicles.visitId, visitIds));

      for (const veh of vehicles) {
        if (veh.visitId) {
          vehicleMap.set(veh.visitId, {
            registrationNo: veh.registrationNo,
            status: veh.status,
          });
        }
      }

      const deliveryEvents = await db
        .select({
          visitId: vcAccessEvents.visitId,
          result: vcAccessEvents.result,
          timestamp: vcAccessEvents.timestamp,
        })
        .from(vcAccessEvents)
        .where(
          and(
            inArray(vcAccessEvents.visitId, visitIds),
            eq(vcAccessEvents.sourceSystem, "delivery_desk")
          )
        )
        .orderBy(desc(vcAccessEvents.timestamp));

      for (const ev of deliveryEvents) {
        if (ev.visitId && !deliveryStatusMap.has(ev.visitId)) {
          deliveryStatusMap.set(ev.visitId, {
            status: ev.result,
            timestamp: ev.timestamp,
          });
        }
      }
    }

    const nowMs = Date.now();
    const scopedRecords = records
      .filter((r) => canAccessVisitForRole(auth, r))
      .map((r) => {
        const endMs = new Date(r.visitEnd).getTime();
        const isOverstay =
          (r.status === "checked_in" || r.status === "overstay") &&
          Boolean(r.checkinAt) &&
          !r.checkoutAt &&
          nowMs > endMs + overstayGraceMs;
        const effectiveStatus = isOverstay ? "overstay" : r.status;
        const veh = vehicleMap.get(r.visitId);
        const deliv = deliveryStatusMap.get(r.visitId);
        return {
          ...r,
          status: effectiveStatus,
          isOverstay,
          vehicleReg: veh?.registrationNo || null,
          vehicleStatus: veh?.status || null,
          deliveryStatus: deliv?.status || (r.visitorType === "delivery" ? "waiting_at_lobby" : null),
        };
      });

    // Summary KPIs for the org (before search/status filter)
    const summary = {
      totalExpected: scopedRecords.length,
      insideCount: scopedRecords.filter(
        (r) => (r.status === "checked_in" || r.status === "overstay") && !r.checkoutAt
      ).length,
      checkedOutCount: scopedRecords.filter((r) => r.status === "checked_out").length,
      overstayCount: scopedRecords.filter((r) => r.isOverstay).length,
      pendingApprovalCount: scopedRecords.filter((r) => r.approvalStatus === "pending").length,
      contractorCount: scopedRecords.filter(
        (r) => r.visitorType === "contractor" || r.visitorType === "vendor"
      ).length,
      deliveryCount: scopedRecords.filter((r) => r.visitorType === "delivery").length,
      deniedCount: scopedRecords.filter(
        (r) => r.status === "denied" || r.approvalStatus === "rejected"
      ).length,
      vipCount: scopedRecords.filter((r) => r.visitorType === "vip").length,
    };

    const filtered = scopedRecords.filter((r) => {
      if (propertyId && propertyId !== "ALL" && r.propertyId && r.propertyId !== propertyId) {
        return false;
      }
      if (visitorType && visitorType !== "all") {
        if (visitorType === "contractor") {
          if (r.visitorType !== "contractor" && r.visitorType !== "vendor") return false;
        } else if (r.visitorType !== visitorType) {
          return false;
        }
      }
      if (search) {
        const q = search.toLowerCase();
        const matches =
          (r.name && r.name.toLowerCase().includes(q)) ||
          (r.company && r.company.toLowerCase().includes(q)) ||
          (r.mobile && r.mobile.includes(q)) ||
          (r.hostName && r.hostName.toLowerCase().includes(q)) ||
          (r.passNumber && r.passNumber.toLowerCase().includes(q));
        if (!matches) return false;
      }
      if (status && status !== "all") {
        if (status === "inside") {
          return (
            (r.status === "checked_in" || r.status === "overstay") &&
            Boolean(r.checkinAt) &&
            !r.checkoutAt
          );
        }
        if (status === "overstay") {
          return r.isOverstay;
        }
        if (status === "expected") {
          return r.status === "scheduled" && !r.checkinAt;
        }
        if (status === "pending_approval") {
          return r.approvalStatus === "pending";
        }
        return r.status === status;
      }
      return true;
    });

    return NextResponse.json({
      success: true,
      summary,
      data: filtered,
      count: filtered.length,
    });
  } catch (err: any) {
    console.error("Error fetching visitors:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to fetch visitors" },
      { status: 500 }
    );
  }
}

// POST /api/vc/visitors — Pre-register a visitor, walk-in, contractor, or delivery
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
      orgId: bodyOrgId,
      name,
      company,
      mobile,
      email,
      visitorType = "guest",
      propertyId = "",
      propertyName = "OfficeX Facility",
      buildingId,
      floor = "Lobby",
      zoneId = "General Access",
      hostUserId,
      hostName,
      hostEmail,
      hostPhone,
      tenantId,
      tenantName,
      purpose = "Business Meeting",
      visitStart,
      visitEnd,
      riskLevel = "low",
      specialInstructions,
      vehicleReg,
      isWalkIn = false,
      requiresApproval = false,
      allowDuplicate = false,
      photoUrl,
      identityType,
      identityRefToken,
      consentFlag = true,
    } = body;

    const orgId = resolveVisitorOrgId(auth, bodyOrgId);
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }

    if (!name?.trim() || !mobile?.trim()) {
      return NextResponse.json(
        { success: false, message: "Name and Mobile number are required" },
        { status: 400 }
      );
    }

    const settings = await getOrgVcSettings(orgId);
    const defaultDurationHrs = settings.approvalRules.max_visit_hours || 4;
    const startDate = visitStart ? new Date(visitStart) : new Date();
    const endDate = visitEnd
      ? new Date(visitEnd)
      : new Date(startDate.getTime() + Math.min(defaultDurationHrs, 8) * 60 * 60 * 1000);

    if (isNaN(startDate.getTime()) || isNaN(endDate.getTime()) || endDate <= startDate) {
      return NextResponse.json(
        { success: false, message: "Visit end time must be strictly after start time" },
        { status: 400 }
      );
    }

    // 1. Watchlist Screening (BR-V10)
    const watchlistMatch = await findActiveWatchlistMatch(orgId, {
      mobile,
      name,
      email,
      identityReference: identityRefToken,
    });
    const isWatchlisted = Boolean(watchlistMatch);
    const computedRisk = isWatchlisted
      ? "critical"
      : visitorType === "contractor" && riskLevel === "low"
      ? "medium"
      : riskLevel;

    // 2. Duplicate Overlapping Visit Check (BR-V08 / V-029)
    const dupCheck = await checkDuplicateVisit(orgId, mobile, startDate, endDate);
    if (dupCheck.duplicate && settings.approvalRules.block_duplicate_visits && !allowDuplicate) {
      return NextResponse.json(
        {
          success: false,
          code: "DUPLICATE_VISIT",
          message:
            "An overlapping active or scheduled visit already exists for this mobile number.",
        },
        { status: 409 }
      );
    }

    // 3. Vehicle Uniqueness Check (BR-V09)
    if (vehicleReg?.trim()) {
      const vehConflict = await checkVehicleConflict(orgId, vehicleReg);
      if (vehConflict.conflict) {
        return NextResponse.json(
          {
            success: false,
            code: "VEHICLE_CONFLICT",
            message: `Vehicle ${vehicleReg.toUpperCase()} is already registered for an active simultaneous visit.`,
          },
          { status: 409 }
        );
      }
    }

    // 4. Mask identity reference if raw ID provided (Privacy Section 13)
    const maskedIdentityRef = identityRefToken
      ? identityRefToken.startsWith("ID-MASKED-")
        ? identityRefToken
        : `ID-MASKED-****-${String(identityRefToken).slice(-4)}`
      : undefined;

    // 5. Insert or update Visitor Profile
    const visitorRecord = await db
      .select()
      .from(vcVisitors)
      .where(and(eq(vcVisitors.orgId, orgId), eq(vcVisitors.mobile, mobile.trim())))
      .limit(1);

    let visitorId: string;
    if (visitorRecord.length > 0) {
      visitorId = visitorRecord[0].id;
      await db
        .update(vcVisitors)
        .set({
          name: name.trim(),
          company: company?.trim() || visitorRecord[0].company,
          email: email?.trim() || visitorRecord[0].email,
          visitorType,
          photoUrl: photoUrl || visitorRecord[0].photoUrl,
          identityType: identityType || visitorRecord[0].identityType,
          identityRefToken: maskedIdentityRef || visitorRecord[0].identityRefToken,
          consentFlag: Boolean(consentFlag),
          updatedAt: new Date(),
        })
        .where(eq(vcVisitors.id, visitorId));
    } else {
      const newVisitor = await db
        .insert(vcVisitors)
        .values({
          orgId,
          name: name.trim(),
          company: company?.trim() || null,
          mobile: mobile.trim(),
          email: email?.trim() || null,
          visitorType,
          photoUrl,
          identityType,
          identityRefToken: maskedIdentityRef,
          consentFlag: Boolean(consentFlag),
          status: isWatchlisted ? "flagged" : "active",
        })
        .returning();
      visitorId = newVisitor[0].id;
    }

    // 6. Generate Unique Pass Number & Token
    const passNumber = `PASS-${Date.now().toString().slice(-6)}-${crypto
      .randomBytes(2)
      .toString("hex")
      .toUpperCase()}`;
    const qrToken = `OXPASS:${visitorId}:${passNumber}:${Date.now()}`;

    // 7. Determine Approval Routing (BR-V02 / BR-V03 / VC-15)
    let initialApproval = "auto_approved";
    if (isWatchlisted || requiresApproval) {
      initialApproval = "pending";
    } else if (visitorType === "vip" && settings.approvalRules.auto_approve_vip) {
      initialApproval = "auto_approved";
    } else if (isWalkIn && settings.approvalRules.require_host_approval_walkin) {
      initialApproval = "pending";
    } else if (!isWalkIn && settings.approvalRules.require_host_approval_prereg) {
      initialApproval = "pending";
    }

    const resolvedHostUserId =
      hostUserId || (isVisitorHostScopedRole(auth.role) ? auth.userId : null);
    const resolvedHostEmail =
      hostEmail || (isVisitorHostScopedRole(auth.role) ? auth.userEmail : null);

    const newVisit = await db
      .insert(vcVisits)
      .values({
        visitorId,
        orgId,
        propertyId,
        propertyName,
        buildingId,
        floor,
        zoneId,
        hostUserId: resolvedHostUserId,
        hostName: hostName?.trim() || auth.userEmail || "Reception Desk",
        hostEmail: resolvedHostEmail,
        hostPhone: hostPhone || null,
        tenantId: tenantId || (isVisitorHostScopedRole(auth.role) ? auth.userId : null),
        tenantName: tenantName?.trim() || "General Office",
        purpose: purpose?.trim() || "Business Meeting",
        visitStart: startDate,
        visitEnd: endDate,
        approvalStatus: initialApproval,
        status: "scheduled",
        riskLevel: computedRisk,
        specialInstructions,
        checkinMethod: isWalkIn ? "kiosk" : "reception",
      })
      .returning();

    const visitId = newVisit[0].id;

    // 8. Create Access Pass
    await db.insert(vcAccessPasses).values({
      visitId,
      passNumber,
      passType: "digital_qr",
      qrToken,
      validFrom: startDate,
      validTo: endDate,
      accessZones: [floor, zoneId, "Lobby"],
      status: "active",
    });

    // 9. Optional Vehicle Registration
    if (vehicleReg?.trim()) {
      await db.insert(vcVehicles).values({
        visitId,
        registrationNo: vehicleReg.trim().toUpperCase(),
        type: "four_wheeler",
        status: "expected",
      });
    }

    // 10. Delivery initial event if delivery type
    if (visitorType === "delivery") {
      await db.insert(vcAccessEvents).values({
        visitId,
        visitorId,
        accessPoint: "Mailroom / Reception Desk",
        direction: "in",
        sourceSystem: "delivery_desk",
        result: "waiting_at_lobby",
      });
    }

    // 11. Audit Log (V-034)
    await recordVcAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `${isWalkIn ? "Walk-In" : "Pre-Registered"} ${visitorType} visit ${passNumber} for ${name.trim()} (${mobile.trim()}) | Approval: ${initialApproval}${isWatchlisted ? " | WATCHLIST HIT" : ""}`,
      severity: isWatchlisted ? "critical" : "info",
    });

    // 12. Optional Host Approval Email Notification
    if (
      initialApproval === "pending" &&
      resolvedHostEmail &&
      settings.notificationChannels.email
    ) {
      void sendVisitorNotificationEmail({
        to: resolvedHostEmail,
        subject: isWatchlisted
          ? `[SECURITY ALERT] Watchlist Match for Visitor ${name.trim()}`
          : `[Approval Required] Visitor ${name.trim()} (${passNumber})`,
        headline: isWatchlisted
          ? `Watchlist Match Alert: ${name.trim()}`
          : `Visitor Approval Requested: ${name.trim()}`,
        bodyText: isWatchlisted
          ? `A visitor matching an active security watchlist entry (${watchlistMatch?.reason || "Restricted"}) attempted registration.`
          : `A ${isWalkIn ? "walk-in" : "scheduled"} visitor has requested entry to meet you. Please review and approve or decline from your Approval Queue.`,
        visitorName: name.trim(),
        passNumber,
        hostName: hostName?.trim() || "Host",
        zone: `${floor} (${zoneId})`,
        visitWindow: `${startDate.toLocaleString("en-IN")} – ${endDate.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}`,
      });
    }

    return NextResponse.json({
      success: true,
      message: isWatchlisted
        ? "SECURITY ALERT: Visitor matches active watchlist and has been routed for mandatory security review."
        : isWalkIn
        ? "Walk-in visitor registered"
        : "Visitor pre-registered successfully",
      duplicateWarning: dupCheck.duplicate
        ? "Note: An overlapping visit already exists for this mobile number."
        : null,
      data: {
        visitId,
        visitorId,
        passNumber,
        qrToken,
        approvalStatus: initialApproval,
        status: "scheduled",
        riskLevel: computedRisk,
        isWatchlisted,
        watchlistReason: watchlistMatch?.reason || null,
        validFrom: startDate,
        validTo: endDate,
      },
    });
  } catch (err: any) {
    console.error("Error creating visitor:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to create visitor" },
      { status: 500 }
    );
  }
}

// PATCH /api/vc/visitors — Update host/time/delivery status with audit trail (V-034, VC-12)
export async function PATCH(req: NextRequest) {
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
    const { visitId, hostName, floor, zoneId, visitStart, visitEnd, deliveryStatus, reason } = body;
    if (!visitId) {
      return NextResponse.json({ success: false, message: "visitId is required" }, { status: 400 });
    }

    const orgId = resolveVisitorOrgId(auth, body.orgId);
    const existing = await db
      .select()
      .from(vcVisits)
      .where(and(eq(vcVisits.id, visitId), eq(vcVisits.orgId, orgId)))
      .limit(1);

    if (existing.length === 0) {
      return NextResponse.json({ success: false, message: "Visit not found" }, { status: 404 });
    }

    const visit = existing[0];
    if (!canAccessVisitForRole(auth, visit)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    if (deliveryStatus) {
      await db.insert(vcAccessEvents).values({
        visitId,
        visitorId: visit.visitorId,
        accessPoint: "Mailroom / Delivery Desk",
        direction: deliveryStatus === "delivered" ? "out" : "in",
        sourceSystem: "delivery_desk",
        result: String(deliveryStatus),
      });
    }

    const updates: Record<string, any> = { updatedAt: new Date() };
    const changes: string[] = [];

    if (hostName && hostName !== visit.hostName) {
      changes.push(`hostName: "${visit.hostName}" -> "${hostName}"`);
      updates.hostName = hostName;
    }
    if (floor && floor !== visit.floor) {
      changes.push(`floor: "${visit.floor}" -> "${floor}"`);
      updates.floor = floor;
    }
    if (zoneId && zoneId !== visit.zoneId) {
      changes.push(`zoneId: "${visit.zoneId}" -> "${zoneId}"`);
      updates.zoneId = zoneId;
    }
    if (visitStart) {
      updates.visitStart = new Date(visitStart);
      changes.push(`visitStart updated`);
    }
    if (visitEnd) {
      const nextEnd = new Date(visitEnd);
      const refStart = updates.visitStart ? updates.visitStart : new Date(visit.visitStart);
      if (nextEnd <= refStart) {
        return NextResponse.json(
          { success: false, message: "visitEnd must be after visitStart" },
          { status: 400 }
        );
      }
      updates.visitEnd = nextEnd;
      changes.push(`visitEnd updated`);
    }

    if (Object.keys(updates).length > 1) {
      await db.update(vcVisits).set(updates).where(eq(vcVisits.id, visitId));
      if (updates.visitStart || updates.visitEnd) {
        await db
          .update(vcAccessPasses)
          .set({
            ...(updates.visitStart ? { validFrom: updates.visitStart } : {}),
            ...(updates.visitEnd ? { validTo: updates.visitEnd } : {}),
          })
          .where(eq(vcAccessPasses.visitId, visitId));
      }
    }

    await recordVcAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Updated visit ${visitId}: ${changes.join(", ") || `deliveryStatus=${deliveryStatus}`} | Reason: ${reason || "Admin update"}`,
      severity: "info",
    });

    return NextResponse.json({
      success: true,
      message: "Visit updated successfully",
    });
  } catch (err: any) {
    console.error("Update visit error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to update visit" },
      { status: 500 }
    );
  }
}
