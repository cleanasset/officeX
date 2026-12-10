import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  vcVisitors,
  vcVisits,
  vcAccessPasses,
  vcVehicles,
} from "@/db/visitor-compliance-schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canAccessVisitForRole,
  checkContractorPermitScoped,
  evaluateVisitorClearance,
  findActiveWatchlistMatch,
  getOrgVcSettings,
  normalizeVisitorQrToken,
  requireVisitorSubscription,
  resolveVisitorOrgIdForCaller,
} from "@/lib/vc-visitor-helpers";
import { eq, and, or, ilike, desc } from "drizzle-orm";

export const dynamic = "force-dynamic";

// GET /api/vc/visitors/verify?token=... or ?query=...
export async function GET(req: NextRequest) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const { searchParams } = new URL(req.url);
    const token = searchParams.get("token");
    const query = searchParams.get("query"); // passNumber, qrToken, mobile, or name
    const orgId = await resolveVisitorOrgIdForCaller(auth, searchParams.get("orgId"));

    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }
    const subErr = await requireVisitorSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;

    if (!token && !query) {
      return NextResponse.json(
        { success: false, message: "Token or query parameter is required" },
        { status: 400 }
      );
    }

    const selectShape = {
      visitId: vcVisits.id,
      visitorId: vcVisitors.id,
      name: vcVisitors.name,
      company: vcVisitors.company,
      mobile: vcVisitors.mobile,
      email: vcVisitors.email,
      visitorType: vcVisitors.visitorType,
      photoUrl: vcVisitors.photoUrl,
      consentFlag: vcVisitors.consentFlag,
      consentCapturedAt: vcVisitors.consentCapturedAt,
      identityType: vcVisitors.identityType,
      identityRefToken: vcVisitors.identityRefToken,
      propertyId: vcVisits.propertyId,
      propertyName: vcVisits.propertyName,
      floor: vcVisits.floor,
      zoneId: vcVisits.zoneId,
      vendorName: vcVisits.vendorName,
      workOrderRef: vcVisits.workOrderRef,
      permitRef: vcVisits.permitRef,
      permitValidTo: vcVisits.permitValidTo,
      hostActionStatus: vcVisits.hostActionStatus,
      hostActionNote: vcVisits.hostActionNote,
      hostUserId: vcVisits.hostUserId,
      hostEmail: vcVisits.hostEmail,
      hostName: vcVisits.hostName,
      tenantId: vcVisits.tenantId,
      tenantName: vcVisits.tenantName,
      purpose: vcVisits.purpose,
      visitStart: vcVisits.visitStart,
      visitEnd: vcVisits.visitEnd,
      approvalStatus: vcVisits.approvalStatus,
      status: vcVisits.status,
      riskLevel: vcVisits.riskLevel,
      checkinAt: vcVisits.checkinAt,
      checkoutAt: vcVisits.checkoutAt,
      passId: vcAccessPasses.id,
      passNumber: vcAccessPasses.passNumber,
      qrToken: vcAccessPasses.qrToken,
      passStatus: vcAccessPasses.status,
      validFrom: vcAccessPasses.validFrom,
      validTo: vcAccessPasses.validTo,
      accessZones: vcAccessPasses.accessZones,
    };

    let records;
    if (token) {
      const cleanToken = normalizeVisitorQrToken(token);
      records = await db
        .select(selectShape)
        .from(vcAccessPasses)
        .innerJoin(vcVisits, eq(vcAccessPasses.visitId, vcVisits.id))
        .innerJoin(vcVisitors, eq(vcVisits.visitorId, vcVisitors.id))
        .where(
          and(
            eq(vcVisits.orgId, orgId),
            or(
              eq(vcAccessPasses.qrToken, cleanToken),
              eq(vcAccessPasses.passNumber, cleanToken),
              eq(vcAccessPasses.passNumber, cleanToken.toUpperCase())
            )
          )
        )
        .orderBy(desc(vcVisits.createdAt))
        .limit(1);
    } else {
      const rawQ = query!.trim();
      const q = normalizeVisitorQrToken(rawQ);
      const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      const isUuidQuery = uuidRegex.test(q);
      records = await db
        .select(selectShape)
        .from(vcVisits)
        .innerJoin(vcVisitors, eq(vcVisits.visitorId, vcVisitors.id))
        .leftJoin(vcAccessPasses, eq(vcAccessPasses.visitId, vcVisits.id))
        .where(
          and(
            eq(vcVisits.orgId, orgId),
            or(
              isUuidQuery ? eq(vcVisits.id, q) : undefined,
              eq(vcAccessPasses.qrToken, q),
              eq(vcAccessPasses.passNumber, q.toUpperCase()),
              eq(vcVisitors.mobile, q),
              ilike(vcVisitors.name, `%${q}%`)
            )
          )
        )
        .orderBy(desc(vcVisits.createdAt))
        .limit(1);
    }

    if (records.length === 0) {
      return NextResponse.json(
        { success: false, message: "No active pass or scheduled visit found for this query" },
        { status: 404 }
      );
    }

    const visit = records[0];
    if (!canAccessVisitForRole(auth, visit)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const settings = await getOrgVcSettings(orgId);

    // 1. Watchlist Screening (BR-V10)
    const watchlistMatch = await findActiveWatchlistMatch(orgId, {
      mobile: visit.mobile,
      name: visit.name,
      email: visit.email,
    });
    const isWatchlisted = Boolean(watchlistMatch);

    // 2. Org-Scoped Contractor Work Permit (PTW) Check (BR-C11 & V-026)
    let contractorPermit: { allowed: boolean; permitNumber: string | null; reason?: string } | null =
      null;
    if (visit.visitorType === "contractor" || visit.visitorType === "vendor") {
      contractorPermit = await checkContractorPermitScoped(orgId, visit.name, visit.company, {
        permitRef: visit.permitRef,
        permitValidTo: visit.permitValidTo,
        workOrderRef: visit.workOrderRef,
      });
    }

    // 3. Vehicle lookup
    const vehicles = await db
      .select()
      .from(vcVehicles)
      .where(eq(vcVehicles.visitId, visit.visitId))
      .limit(1);

    // 4. Unified Clearance Evaluation (BR-V01..BR-V10)
    const evalResult = evaluateVisitorClearance({
      visitStatus: visit.status,
      approvalStatus: visit.approvalStatus,
      checkoutAt: visit.checkoutAt,
      validFrom: visit.validFrom || visit.visitStart,
      validTo: visit.validTo || visit.visitEnd,
      passStatus: visit.passStatus,
      isWatchlisted,
      watchlistReason: watchlistMatch?.reason || null,
      contractorPermit,
      earlyArrivalMinutes: settings.approvalRules.early_arrival_minutes,
      earlyArrivalMode: settings.approvalRules.early_arrival_mode,
      lateArrivalMinutes: settings.approvalRules.late_arrival_minutes,
      enforceLateArrival: settings.approvalRules.enforce_late_arrival,
    });

    return NextResponse.json({
      success: true,
      data: {
        ...visit,
        vehicleReg: vehicles.length > 0 ? vehicles[0].registrationNo : null,
        isWatchlisted,
        watchlistReason: watchlistMatch?.reason || null,
        contractorComplianceBlocked: Boolean(contractorPermit && !contractorPermit.allowed),
        contractorBlockReason:
          contractorPermit && !contractorPermit.allowed ? contractorPermit.reason || null : null,
        activePermitNumber: contractorPermit?.permitNumber || null,
        clearance: evalResult.clearance,
        clearanceReason: evalResult.reason || null,
        isEarly: evalResult.isEarly,
        isLate: evalResult.isLate,
        isExpired: evalResult.isExpired,
        canCheckIn: evalResult.canCheckIn,
      },
    });
  } catch (err: any) {
    console.error("Verification error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to verify visitor" },
      { status: 500 }
    );
  }
}
