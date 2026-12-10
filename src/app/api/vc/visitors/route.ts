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
  canRoleExportVisitorData,
  canRoleWriteVisitors,
  checkDuplicateVisit,
  checkVehicleConflict,
  computeVisitorAnalytics,
  emitOverstayAlertsIfNeeded,
  findActiveWatchlistMatch,
  getOrgVcSettings,
  getVisitorBuildingCapacity,
  isVisitorHostScopedRole,
  isWithinQuietHours,
  recordVcAuditLog,
  recordVcNotification,
  renderVcTemplate,
  requireVisitorSubscription,
  resolveVisitorOrgIdForCaller,
  syncApprovalSlaEscalations,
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
    const orgId = await resolveVisitorOrgIdForCaller(auth, searchParams.get("orgId"));
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }
    const status = searchParams.get("status"); // scheduled, inside, checked_in, checked_out, overstay, pending_approval, denied, all
    const visitorType = searchParams.get("visitorType");
    const search = searchParams.get("search");
    const propertyId = searchParams.get("propertyId");
    const floorFilter = searchParams.get("floor");
    const dateFrom = searchParams.get("dateFrom");
    const dateTo = searchParams.get("dateTo");
    const exportFormat = searchParams.get("exportFormat");

    if (exportFormat && !canRoleExportVisitorData(auth.role)) {
      return NextResponse.json(
        { error: "Forbidden: Role does not have permission to export visitor history." },
        { status: 403 }
      );
    }

    const subErr = await requireVisitorSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;

    if (exportFormat) {
      await recordVcAuditLog({
        orgId,
        actorEmail: auth.userEmail,
        action: `Exported visitor history report (${String(exportFormat).toUpperCase()})`,
        entityType: "visitor_report",
        severity: "info",
      });
    }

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
        consentCapturedAt: vcVisitors.consentCapturedAt,
        documentUrls: vcVisitors.documentUrls,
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
        seriesId: vcVisits.seriesId,
        recurrenceRule: vcVisits.recurrenceRule,
        vendorName: vcVisits.vendorName,
        contractRef: vcVisits.contractRef,
        workOrderRef: vcVisits.workOrderRef,
        permitRef: vcVisits.permitRef,
        supervisorName: vcVisits.supervisorName,
        permitValidTo: vcVisits.permitValidTo,
        hostActionStatus: vcVisits.hostActionStatus,
        hostActionNote: vcVisits.hostActionNote,
        delegatedToEmail: vcVisits.delegatedToEmail,
        delegatedToName: vcVisits.delegatedToName,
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
    const dateFromMs = dateFrom ? new Date(`${dateFrom}T00:00:00+05:30`).getTime() : null;
    const dateToMs = dateTo ? new Date(`${dateTo}T23:59:59+05:30`).getTime() : null;

    const scopedRecords = records
      .filter((r) => canAccessVisitForRole(auth, r))
      .filter((r) => {
        if (propertyId && propertyId !== "ALL") {
          if (!r.propertyId || r.propertyId !== propertyId) return false;
        }
        if (floorFilter && floorFilter !== "all") {
          if (!(r.floor || "").toLowerCase().includes(floorFilter.toLowerCase())) return false;
        }
        if (dateFromMs || dateToMs) {
          const vs = r.visitStart ? new Date(r.visitStart).getTime() : 0;
          if (dateFromMs && vs < dateFromMs) return false;
          if (dateToMs && vs > dateToMs) return false;
        }
        return true;
      })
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

    void emitOverstayAlertsIfNeeded(
      orgId,
      scopedRecords
        .filter((r) => r.isOverstay)
        .map((r) => ({
          visitId: r.visitId,
          name: r.name,
          passNumber: r.passNumber,
          propertyName: r.propertyName,
          hostName: r.hostName,
        }))
    );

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

    const analytics = computeVisitorAnalytics(filtered, nowMs);

    void syncApprovalSlaEscalations(
      orgId,
      scopedRecords
        .filter((r) => r.approvalStatus === "pending")
        .map((r) => ({
          visitId: r.visitId,
          name: r.name,
          hostName: r.hostName,
          propertyName: r.propertyName,
          createdAt: r.visitStart,
        })),
      settings.approvalRules.approval_sla_minutes || 30
    );

    return NextResponse.json({
      success: true,
      summary,
      analytics,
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
      documentUrls = [],
      strictValidation = false,
      recurrenceRule = "none",
      recurrenceUntil,
      vendorName,
      contractRef,
      workOrderRef,
      permitRef,
      supervisorName,
      permitValidTo,
    } = body;

    const orgId = await resolveVisitorOrgIdForCaller(auth, bodyOrgId);
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }
    const subErr = await requireVisitorSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;

    const settings = await getOrgVcSettings(orgId);
    if (propertyId && String(propertyId).trim() !== "") {
      const capacity = await getVisitorBuildingCapacity(orgId, auth.isSuperAdmin, settings);
      if (capacity.hasExplicitSelection && !capacity.activatedPropertyIds.includes(String(propertyId))) {
        return NextResponse.json(
          {
            success: false,
            code: "VISITOR_BUILDING_NOT_ACTIVATED",
            message:
              "Selected building is not activated under your Visitor Management plan. Activate it from your building quota first.",
          },
          { status: 403 }
        );
      }
    }

    if (strictValidation) {
      const missingFields: string[] = [];
      if (!name?.trim()) missingFields.push("name");
      if (!mobile?.trim()) missingFields.push("mobile");
      if (!hostName?.trim()) missingFields.push("hostName");
      if (!visitStart) missingFields.push("visitStart");
      if (!visitEnd) missingFields.push("visitEnd");
      if (settings.requiredFields.consent_required && consentFlag === false) {
        missingFields.push("consentFlag");
      }
      if (missingFields.length > 0) {
        return NextResponse.json(
          {
            success: false,
            code: "MISSING_REQUIRED_FIELDS",
            missingFields,
            message: `Missing required fields: ${missingFields.join(", ")} (V-002)`,
          },
          { status: 400 }
        );
      }
    }

    if (!name?.trim() || !mobile?.trim()) {
      return NextResponse.json(
        { success: false, message: "Name and Mobile number are required" },
        { status: 400 }
      );
    }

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
    if (isWatchlisted && settings.approvalRules.watchlist_policy === "block") {
      await recordVcAuditLog({
        orgId,
        actorEmail: auth.userEmail,
        action: `WATCHLIST HARD BLOCK: Registration denied for ${name.trim()} (${mobile.trim()}) | Reason: ${watchlistMatch?.reason || "Restricted"}`,
        entityType: "watchlist",
        severity: "critical",
      });
      await recordVcNotification({
        orgId,
        alertType: "watchlist_match",
        title: `CRITICAL: Watchlist Registration Blocked (${name.trim()})`,
        message: `${name.trim()} matched active watchlist (${watchlistMatch?.reason || "Restricted"}) and was hard-blocked per policy.`,
        entityType: "watchlist",
        severity: "critical",
      });
      return NextResponse.json(
        {
          success: false,
          code: "WATCHLIST_BLOCKED",
          message: `Registration blocked: identity matches active security watchlist (${watchlistMatch?.reason || "Restricted"}).`,
        },
        { status: 403 }
      );
    }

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
    const nowTs = new Date();
    const docList = Array.isArray(documentUrls) ? documentUrls.slice(0, 5) : [];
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
          consentCapturedAt: consentFlag ? nowTs : visitorRecord[0].consentCapturedAt,
          documentUrls: docList.length > 0 ? docList : visitorRecord[0].documentUrls,
          updatedAt: nowTs,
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
          consentCapturedAt: consentFlag ? nowTs : null,
          documentUrls: docList,
          status: isWatchlisted ? "flagged" : "active",
        })
        .returning();
      visitorId = newVisitor[0].id;
    }

    const resolvedHostUserId =
      hostUserId || (isVisitorHostScopedRole(auth.role) ? auth.userId : null);
    const resolvedHostEmail =
      hostEmail || (isVisitorHostScopedRole(auth.role) ? auth.userEmail : null);
    const createdByHostSelf =
      !isWalkIn &&
      auth.role !== "receptionist" &&
      auth.role !== "security_manager" &&
      (!resolvedHostEmail ||
        resolvedHostEmail.trim().toLowerCase() === String(auth.userEmail || "").trim().toLowerCase());

    // 7. Determine Approval Routing (BR-V02 / BR-V03 / V-019 / VC-15)
    // Hosts/Owners inviting guests for themselves are auto-approved unless watchlisted or explicitly flagged.
    let initialApproval = "auto_approved";
    if (isWatchlisted || requiresApproval) {
      initialApproval = "pending";
    } else if (
      isWalkIn &&
      (computedRisk === "high" ||
        computedRisk === "critical" ||
        visitorType === "contractor" ||
        visitorType === "vendor")
    ) {
      initialApproval = "pending";
    } else if (visitorType === "vip" && settings.approvalRules.auto_approve_vip) {
      initialApproval = "auto_approved";
    } else if (isWalkIn && settings.approvalRules.require_host_approval_walkin) {
      initialApproval = "pending";
    } else if (!isWalkIn && !createdByHostSelf && settings.approvalRules.require_host_approval_prereg) {
      initialApproval = "pending";
    }

    // Build occurrence windows (single visit or recurring series V-024)
    const durationMs = endDate.getTime() - startDate.getTime();
    const normalizedRule = String(recurrenceRule || "none").toLowerCase();
    const seriesId =
      normalizedRule !== "none" ? `SER-${Date.now().toString().slice(-6)}` : null;

    const occurrenceWindows: Array<{ start: Date; end: Date }> = [{ start: startDate, end: endDate }];
    if (seriesId && recurrenceUntil) {
      const untilMs = new Date(`${String(recurrenceUntil).slice(0, 10)}T23:59:59`).getTime();
      if (!Number.isNaN(untilMs) && untilMs > startDate.getTime()) {
        let cursor = new Date(startDate.getTime());
        while (occurrenceWindows.length < 14) {
          cursor = new Date(cursor.getTime());
          if (normalizedRule === "weekly") {
            cursor.setDate(cursor.getDate() + 7);
          } else {
            cursor.setDate(cursor.getDate() + 1);
          }
          if (cursor.getTime() > untilMs) break;
          if (normalizedRule === "weekdays") {
            const dow = cursor.getDay();
            if (dow === 0 || dow === 6) continue;
          }
          occurrenceWindows.push({
            start: new Date(cursor.getTime()),
            end: new Date(cursor.getTime() + durationMs),
          });
        }
      }
    }

    let primaryVisitId = "";
    let primaryPassNumber = "";
    let primaryQrToken = "";
    const createdOccurrences: Array<{ visitId: string; passNumber: string; visitStart: Date; visitEnd: Date }> = [];

    for (let idx = 0; idx < occurrenceWindows.length; idx++) {
      const win = occurrenceWindows[idx];
      const passNumber = `PASS-${Date.now().toString().slice(-6)}-${crypto
        .randomBytes(2)
        .toString("hex")
        .toUpperCase()}`;
      const qrToken = `OXP-${crypto.randomBytes(18).toString("base64url")}`;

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
          visitStart: win.start,
          visitEnd: win.end,
          approvalStatus: initialApproval,
          status: "scheduled",
          riskLevel: computedRisk,
          specialInstructions,
          checkinMethod: isWalkIn ? "kiosk" : "reception",
          seriesId,
          recurrenceRule: normalizedRule !== "none" ? normalizedRule : null,
          vendorName: vendorName ? String(vendorName).trim() : null,
          contractRef: contractRef ? String(contractRef).trim() : null,
          workOrderRef: workOrderRef ? String(workOrderRef).trim() : null,
          permitRef: permitRef ? String(permitRef).trim() : null,
          supervisorName: supervisorName ? String(supervisorName).trim() : null,
          permitValidTo: permitValidTo ? new Date(permitValidTo) : null,
        })
        .returning();

      const visitId = newVisit[0].id;

      await db.insert(vcAccessPasses).values({
        visitId,
        passNumber,
        passType: "digital_qr",
        qrToken,
        validFrom: win.start,
        validTo: win.end,
        accessZones: [floor, zoneId, "Lobby"],
        status: "active",
      });

      if (idx === 0) {
        primaryVisitId = visitId;
        primaryPassNumber = passNumber;
        primaryQrToken = qrToken;
        if (vehicleReg?.trim()) {
          await db.insert(vcVehicles).values({
            visitId,
            registrationNo: vehicleReg.trim().toUpperCase(),
            type: "four_wheeler",
            status: "expected",
          });
        }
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
      }

      createdOccurrences.push({
        visitId,
        passNumber,
        visitStart: win.start,
        visitEnd: win.end,
      });
    }

    const visitId = primaryVisitId;
    const passNumber = primaryPassNumber;
    const qrToken = primaryQrToken;

    // 11. Audit Log (V-034) + In-App Security/Approval Alerts (Sec 10)
    await recordVcAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `${isWalkIn ? "Walk-In" : "Pre-Registered"} ${visitorType} visit ${passNumber} for ${name.trim()} (${mobile.trim()}) | Property: ${propertyName} | Approval: ${initialApproval}${seriesId ? ` | Recurring Series (${createdOccurrences.length})` : ""}${isWatchlisted ? " | WATCHLIST HIT" : ""}`,
      entityType: "visit",
      entityId: visitId,
      severity: isWatchlisted ? "critical" : "info",
    });

    if (isWatchlisted) {
      await recordVcNotification({
        orgId,
        alertType: "watchlist_match",
        title: `CRITICAL: Watchlist Match Registered (${name.trim()})`,
        message: `${name.trim()} (${mobile.trim()}) matched security watchlist (${watchlistMatch?.reason || "Restricted"}). Blocked pending security review.`,
        entityType: "visit",
        entityId: visitId,
        severity: "critical",
      });
    } else if (initialApproval === "pending") {
      await recordVcNotification({
        orgId,
        alertType: "visitor_approval_pending",
        title: `Visitor Approval Needed: ${name.trim()}`,
        message: `${isWalkIn ? "Walk-in" : "Scheduled"} ${visitorType} for ${hostName?.trim() || "Host"} at ${propertyName} is waiting in Approval Queue.`,
        entityType: "visit",
        entityId: visitId,
        severity: computedRisk === "high" || computedRisk === "critical" ? "warning" : "info",
      });
    }

    // 12. Optional Host Approval / Pass Invitation Email Notification
    if (
      initialApproval === "pending" &&
      resolvedHostEmail &&
      settings.notificationChannels.email &&
      (isWatchlisted || !isWithinQuietHours(settings.approvalRules))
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
    } else if (
      initialApproval === "auto_approved" &&
      email?.trim() &&
      settings.notificationChannels.email &&
      !isWithinQuietHours(settings.approvalRules)
    ) {
      const inviteText = renderVcTemplate(
        settings.notificationTemplates.visitor_invite,
        {
          visitor: name.trim(),
          building: propertyName,
          host: hostName?.trim() || "Host",
          passNumber,
        },
        `You are invited to ${propertyName} to meet ${hostName?.trim() || "your host"}. Present pass ${passNumber} at reception.`
      );
      const publicOrigin =
        process.env.NEXT_PUBLIC_APP_URL ||
        (req.nextUrl?.origin && !req.nextUrl.origin.includes("null") ? req.nextUrl.origin : "");
      const passLink = publicOrigin
        ? `${publicOrigin}/pass/${encodeURIComponent(qrToken)}`
        : undefined;
      void sendVisitorNotificationEmail({
        to: email.trim(),
        subject: `Your Digital Visitor Pass: ${passNumber} (${propertyName})`,
        headline: `You Are Invited to ${propertyName}`,
        bodyText: inviteText,
        visitorName: name.trim(),
        passNumber,
        qrToken,
        hostName: hostName?.trim() || "Host",
        zone: `${floor} (${zoneId})`,
        visitWindow: `${startDate.toLocaleString("en-IN")} – ${endDate.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}`,
        ctaUrl: passLink,
        ctaLabel: "Open Digital QR Pass",
      });
    }

    return NextResponse.json({
      success: true,
      message: isWatchlisted
        ? "SECURITY ALERT: Visitor matches active watchlist and has been routed for mandatory security review."
        : seriesId
        ? `Recurring visit series issued (${createdOccurrences.length} visits created).`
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
        seriesId,
        occurrenceCount: createdOccurrences.length,
        occurrences: createdOccurrences,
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
    const { visitId, hostName, floor, zoneId, visitStart, visitEnd, deliveryStatus, action: patchAction, reason } = body;
    if (!visitId) {
      return NextResponse.json({ success: false, message: "visitId is required" }, { status: 400 });
    }

    const isVisitDetailEdit = Boolean(hostName || floor || zoneId || visitStart || visitEnd || patchAction === "cancel" || patchAction === "cancel_series");
    if (isVisitDetailEdit && !deliveryStatus && !String(reason || "").trim()) {
      return NextResponse.json(
        { success: false, message: "Change reason is required for visitor change audit (V-034)." },
        { status: 400 }
      );
    }

    const orgId = await resolveVisitorOrgIdForCaller(auth, body.orgId);
    const subErr = await requireVisitorSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;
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

    if (patchAction === "cancel" || patchAction === "cancel_series") {
      const targetWhere =
        patchAction === "cancel_series" && visit.seriesId
          ? and(eq(vcVisits.orgId, orgId), eq(vcVisits.seriesId, visit.seriesId), eq(vcVisits.status, "scheduled"))
          : eq(vcVisits.id, visitId);
      const cancelledRows = await db
        .update(vcVisits)
        .set({ status: "cancelled", updatedAt: new Date() })
        .where(targetWhere)
        .returning({ id: vcVisits.id });
      const cancelledIds = cancelledRows.map((r) => r.id);
      if (cancelledIds.length > 0) {
        await db
          .update(vcAccessPasses)
          .set({ status: "revoked" })
          .where(inArray(vcAccessPasses.visitId, cancelledIds));
      }
      await recordVcAuditLog({
        orgId,
        actorEmail: auth.userEmail,
        action: `Cancelled ${cancelledIds.length} scheduled visit(s) (ref ${visitId}) | Reason: ${reason}`,
        entityType: "visit",
        entityId: visitId,
        before: { status: visit.status, seriesId: visit.seriesId },
        after: { status: "cancelled", count: cancelledIds.length },
        reason: reason || null,
        severity: "warning",
      });
      return NextResponse.json({
        success: true,
        message: `Cancelled ${cancelledIds.length} visit pass(es).`,
      });
    }

    const beforeSnapshot = {
      hostName: visit.hostName,
      floor: visit.floor,
      zoneId: visit.zoneId,
      visitStart: visit.visitStart,
      visitEnd: visit.visitEnd,
    };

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

    const afterSnapshot = {
      hostName: updates.hostName ?? visit.hostName,
      floor: updates.floor ?? visit.floor,
      zoneId: updates.zoneId ?? visit.zoneId,
      visitStart: updates.visitStart ?? visit.visitStart,
      visitEnd: updates.visitEnd ?? visit.visitEnd,
    };

    await recordVcAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Updated visit ${visitId}: ${changes.join(", ") || `deliveryStatus=${deliveryStatus}`} | Reason: ${reason || "Admin update"}`,
      entityType: "visit",
      entityId: visitId,
      before: beforeSnapshot,
      after: afterSnapshot,
      reason: reason || null,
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
