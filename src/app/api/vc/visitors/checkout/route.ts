import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  vcVisits,
  vcVisitors,
  vcAccessEvents,
  vcAccessPasses,
  vcVehicles,
} from "@/db/visitor-compliance-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canAccessVisitForRole,
  canRoleWriteVisitors,
  dispatchSignedVcWebhook,
  normalizeVisitorQrToken,
  recordVcAuditLog,
  requireVisitorSubscription,
  resolveVisitorOrgIdForCaller,
} from "@/lib/vc-visitor-helpers";
import { and, desc, eq, isNull, or } from "drizzle-orm";

export const dynamic = "force-dynamic";

// POST /api/vc/visitors/checkout — Visitor exit & badge return (supports visitId, passNumber, qrToken, or mobile)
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
      query,
      checkoutNotes,
      isManualOverride = false,
      accessPoint = "Main Exit Gate 01",
      badgeReturned = true,
    } = body;

    const orgId = await resolveVisitorOrgIdForCaller(auth, body.orgId);
    const subErr = await requireVisitorSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;
    const rawLookupQuery = String(passNumber || qrToken || query || "").trim();
    const lookupQuery = normalizeVisitorQrToken(rawLookupQuery);

    if (!visitId && !lookupQuery) {
      return NextResponse.json(
        { success: false, message: "visitId, passNumber, or mobile is required" },
        { status: 400 }
      );
    }

    if (isManualOverride && !String(checkoutNotes || "").trim()) {
      return NextResponse.json(
        {
          success: false,
          message: "Checkout reason or notes are mandatory for manual checkout overrides.",
        },
        { status: 400 }
      );
    }

    let targetVisit: any = null;
    if (visitId) {
      const rows = await db
        .select()
        .from(vcVisits)
        .where(
          and(
            eq(vcVisits.id, visitId),
            auth.isSuperAdmin ? undefined : eq(vcVisits.orgId, orgId)
          )
        )
        .limit(1);
      targetVisit = rows[0] || null;
    } else {
      const rows = await db
        .select({ visit: vcVisits })
        .from(vcVisits)
        .innerJoin(vcVisitors, eq(vcVisits.visitorId, vcVisitors.id))
        .leftJoin(vcAccessPasses, eq(vcAccessPasses.visitId, vcVisits.id))
        .where(
          and(
            eq(vcVisits.orgId, orgId),
            isNull(vcVisits.checkoutAt),
            or(
              eq(vcAccessPasses.passNumber, lookupQuery.toUpperCase()),
              eq(vcAccessPasses.qrToken, lookupQuery),
              eq(vcVisitors.mobile, lookupQuery)
            )
          )
        )
        .orderBy(desc(vcVisits.createdAt))
        .limit(1);
      targetVisit = rows[0]?.visit || null;
    }

    if (!targetVisit) {
      return NextResponse.json(
        { success: false, message: "Active visit not found for checkout" },
        { status: 404 }
      );
    }

    if (!canAccessVisitForRole(auth, targetVisit)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    if (targetVisit.checkoutAt) {
      return NextResponse.json(
        { success: false, message: "Visitor has already checked out" },
        { status: 400 }
      );
    }

    const now = new Date();

    // 1. Update Visit status
    await db
      .update(vcVisits)
      .set({
        status: "checked_out",
        checkoutAt: now,
        checkoutNotes: checkoutNotes || (badgeReturned ? "Badge returned at exit" : "Checked out"),
        updatedAt: now,
      })
      .where(eq(vcVisits.id, targetVisit.id));

    // 2. Mark Access Pass returned/used
    const pass = await db
      .select()
      .from(vcAccessPasses)
      .where(eq(vcAccessPasses.visitId, targetVisit.id))
      .limit(1);

    if (pass.length > 0) {
      await db
        .update(vcAccessPasses)
        .set({
          status: badgeReturned ? "returned" : "expired",
          returnedAt: now,
        })
        .where(eq(vcAccessPasses.id, pass[0].id));
    }

    // 3. Mark Vehicle Out
    await db
      .update(vcVehicles)
      .set({
        outAt: now,
        status: "exited",
      })
      .where(eq(vcVehicles.visitId, targetVisit.id));

    // 4. Log Exit Event
    await db.insert(vcAccessEvents).values({
      visitId: targetVisit.id,
      visitorId: targetVisit.visitorId,
      passId: pass.length > 0 ? pass[0].id : null,
      accessPoint,
      direction: "out",
      timestamp: now,
      sourceSystem: isManualOverride ? "manual_override_checkout" : "reception_checkout",
      result: "granted",
    });

    // 5. Audit Log (BR-V05 / V-021) + Signed Webhook (Sec 12)
    await recordVcAuditLog({
      orgId: targetVisit.orgId,
      actorEmail: auth.userEmail,
      action: `Checked out visit ${pass[0]?.passNumber || targetVisit.id} | BadgeReturned: ${Boolean(badgeReturned)} | Notes: ${checkoutNotes || "Normal exit"}`,
      entityType: "visit",
      entityId: targetVisit.id,
      severity: isManualOverride ? "warning" : "info",
      humanOverrideAction: isManualOverride ? `Manual checkout override: ${checkoutNotes}` : null,
    });

    void dispatchSignedVcWebhook({
      orgId: targetVisit.orgId,
      eventType: "visitor.checked_out",
      payload: {
        visitId: targetVisit.id,
        passNumber: pass[0]?.passNumber || null,
        propertyId: targetVisit.propertyId || "",
        propertyName: targetVisit.propertyName || "OfficeX Facility",
        checkoutAt: now.toISOString(),
        badgeReturned: Boolean(badgeReturned),
        isManualOverride: Boolean(isManualOverride),
      },
    });

    return NextResponse.json({
      success: true,
      message: "Visitor successfully checked out",
      data: {
        visitId: targetVisit.id,
        passNumber: pass[0]?.passNumber || null,
        checkoutAt: now,
        status: "checked_out",
        badgeReturned: Boolean(badgeReturned),
      },
    });
  } catch (err: any) {
    console.error("Checkout error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to process checkout" },
      { status: 500 }
    );
  }
}
