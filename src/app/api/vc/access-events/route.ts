import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  vcAccessEvents,
  vcAccessPasses,
  vcVisitors,
  vcVisits,
} from "@/db/visitor-compliance-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canRoleWriteVisitors,
  checkContractorPermitScoped,
  evaluateVisitorClearance,
  findActiveWatchlistMatch,
  getOrgVcSettings,
  normalizeVisitorQrToken,
  recordVcAuditLog,
  requireVisitorSubscription,
  resolveVisitorOrgIdForCaller,
} from "@/lib/vc-visitor-helpers";
import { and, desc, eq, or } from "drizzle-orm";

export const dynamic = "force-dynamic";

// GET /api/vc/access-events — List recent turnstile / access reader events for org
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

    const propertyId = searchParams.get("propertyId");
    const resultFilter = searchParams.get("result");

    const rows = await db
      .select({
        id: vcAccessEvents.id,
        visitId: vcAccessEvents.visitId,
        visitorId: vcAccessEvents.visitorId,
        visitorName: vcVisitors.name,
        company: vcVisitors.company,
        visitorType: vcVisitors.visitorType,
        propertyId: vcVisits.propertyId,
        propertyName: vcVisits.propertyName,
        floor: vcVisits.floor,
        passNumber: vcAccessPasses.passNumber,
        accessPoint: vcAccessEvents.accessPoint,
        direction: vcAccessEvents.direction,
        timestamp: vcAccessEvents.timestamp,
        sourceSystem: vcAccessEvents.sourceSystem,
        result: vcAccessEvents.result,
      })
      .from(vcAccessEvents)
      .innerJoin(vcVisits, eq(vcAccessEvents.visitId, vcVisits.id))
      .leftJoin(vcVisitors, eq(vcAccessEvents.visitorId, vcVisitors.id))
      .leftJoin(vcAccessPasses, eq(vcAccessEvents.passId, vcAccessPasses.id))
      .where(eq(vcVisits.orgId, orgId))
      .orderBy(desc(vcAccessEvents.timestamp))
      .limit(150);

    const events = rows.filter((e) => {
      if (propertyId && propertyId !== "ALL" && e.propertyId !== propertyId) return false;
      if (resultFilter && resultFilter !== "all" && e.result !== resultFilter) return false;
      return true;
    });

    return NextResponse.json({
      success: true,
      data: events,
      count: events.length,
    });
  } catch (err: any) {
    console.error("GET /api/vc/access-events error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to fetch access events" },
      { status: 500 }
    );
  }
}

// POST /api/vc/access-events — Idempotent access-control / turnstile event ingestion (V-035)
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
      qrToken,
      passNumber,
      visitId,
      direction = "in",
      accessPoint = "Optical Turnstile #1",
      sourceSystem = "turnstile_qr",
      idempotencyKey,
    } = body;

    if (!qrToken && !passNumber && !visitId) {
      return NextResponse.json(
        { success: false, message: "qrToken, passNumber, or visitId is required" },
        { status: 400 }
      );
    }

    const orgId = await resolveVisitorOrgIdForCaller(auth, body.orgId);
    const subErr = await requireVisitorSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;

    const rows = await db
      .select({
        visit: vcVisits,
        visitor: vcVisitors,
        pass: vcAccessPasses,
      })
      .from(vcVisits)
      .innerJoin(vcVisitors, eq(vcVisits.visitorId, vcVisitors.id))
      .leftJoin(vcAccessPasses, eq(vcAccessPasses.visitId, vcVisits.id))
      .where(
        and(
          eq(vcVisits.orgId, orgId),
          or(
            visitId ? eq(vcVisits.id, visitId) : undefined,
            qrToken ? eq(vcAccessPasses.qrToken, normalizeVisitorQrToken(String(qrToken))) : undefined,
            passNumber ? eq(vcAccessPasses.passNumber, String(passNumber).trim().toUpperCase()) : undefined
          )
        )
      )
      .limit(1);

    if (rows.length === 0) {
      return NextResponse.json({ success: false, message: "Pass / Visit not found" }, { status: 404 });
    }

    const { visit, visitor, pass } = rows[0];
    const now = new Date();

    // Idempotency: if already in target state from an identical scan within 60s, return idempotent success
    if (
      direction === "in" &&
      visit.status === "checked_in" &&
      !visit.checkoutAt &&
      (idempotencyKey || (visit.checkinAt && now.getTime() - new Date(visit.checkinAt).getTime() < 60000))
    ) {
      return NextResponse.json({
        success: true,
        idempotent: true,
        message: "Access entry event already processed idempotently",
        data: { visitId: visit.id, status: visit.status, result: "granted" },
      });
    }

    if (
      direction === "out" &&
      visit.status === "checked_out" &&
      visit.checkoutAt
    ) {
      return NextResponse.json({
        success: true,
        idempotent: true,
        message: "Access exit event already processed idempotently",
        data: { visitId: visit.id, status: visit.status, result: "granted" },
      });
    }

    if (direction === "out") {
      await db
        .update(vcVisits)
        .set({ status: "checked_out", checkoutAt: now, updatedAt: now })
        .where(eq(vcVisits.id, visit.id));
      if (pass) {
        await db
          .update(vcAccessPasses)
          .set({ status: "returned", returnedAt: now })
          .where(eq(vcAccessPasses.id, pass.id));
      }
      await db.insert(vcAccessEvents).values({
        visitId: visit.id,
        visitorId: visitor.id,
        passId: pass?.id || null,
        accessPoint,
        direction: "out",
        timestamp: now,
        sourceSystem,
        result: "granted",
      });
      await recordVcAuditLog({
        orgId,
        actorEmail: auth.userEmail,
        action: `Access event OUT processed for ${visitor.name} at ${accessPoint} (${sourceSystem})`,
      });
      return NextResponse.json({
        success: true,
        idempotent: false,
        data: { visitId: visit.id, status: "checked_out", result: "granted" },
      });
    }

    // Direction === "in": evaluate clearance rules
    const settings = await getOrgVcSettings(orgId);
    const watchlistMatch = await findActiveWatchlistMatch(orgId, {
      mobile: visitor.mobile,
      name: visitor.name,
      email: visitor.email,
    });
    const contractorPermit =
      visitor.visitorType === "contractor" || visitor.visitorType === "vendor"
        ? await checkContractorPermitScoped(orgId, visitor.name, visitor.company)
        : null;

    const clearance = evaluateVisitorClearance({
      visitStatus: visit.status,
      approvalStatus: visit.approvalStatus,
      checkoutAt: visit.checkoutAt,
      validFrom: pass?.validFrom || visit.visitStart,
      validTo: pass?.validTo || visit.visitEnd,
      passStatus: pass?.status || null,
      isWatchlisted: Boolean(watchlistMatch),
      watchlistReason: watchlistMatch?.reason || null,
      contractorPermit,
      earlyArrivalMinutes: settings.approvalRules.early_arrival_minutes,
      lateArrivalMinutes: settings.approvalRules.late_arrival_minutes,
      now,
    });

    if (!clearance.canCheckIn) {
      const deniedCode =
        clearance.clearance === "WATCHLIST_MATCH"
          ? "denied_watchlist"
          : clearance.clearance === "PASS_EXPIRED"
          ? "denied_expired"
          : "denied_policy";

      await db.insert(vcAccessEvents).values({
        visitId: visit.id,
        visitorId: visitor.id,
        passId: pass?.id || null,
        accessPoint,
        direction: "in",
        timestamp: now,
        sourceSystem,
        result: deniedCode,
      });

      return NextResponse.json(
        {
          success: false,
          clearance: clearance.clearance,
          message: clearance.reason || "Turnstile entry denied",
        },
        { status: 403 }
      );
    }

    await db
      .update(vcVisits)
      .set({
        status: "checked_in",
        checkinAt: now,
        checkinMethod: sourceSystem,
        updatedAt: now,
      })
      .where(eq(vcVisits.id, visit.id));

    await db.insert(vcAccessEvents).values({
      visitId: visit.id,
      visitorId: visitor.id,
      passId: pass?.id || null,
      accessPoint,
      direction: "in",
      timestamp: now,
      sourceSystem,
      result: "granted",
    });

    await recordVcAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Access event IN granted for ${visitor.name} at ${accessPoint} (${sourceSystem})`,
    });

    return NextResponse.json({
      success: true,
      idempotent: false,
      data: { visitId: visit.id, status: "checked_in", result: "granted" },
    });
  } catch (err: any) {
    console.error("POST /api/vc/access-events error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to process access event" },
      { status: 500 }
    );
  }
}
