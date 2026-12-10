import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { vcVisits, vcAccessPasses } from "@/db/visitor-compliance-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canAccessVisitForRole,
  canRoleWriteVisitors,
  recordVcAuditLog,
  requireVisitorSubscription,
  resolveVisitorOrgIdForCaller,
} from "@/lib/vc-visitor-helpers";
import { and, eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

// POST /api/vc/visitors/extend — Extend active visit validity window (V-023)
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
    const { visitId, newVisitEnd, reason } = body;
    const extraMinutes = Number(body.extraMinutes ?? body.extendMinutes ?? 60);

    if (!visitId) {
      return NextResponse.json({ success: false, message: "visitId is required" }, { status: 400 });
    }
    if (!String(reason || "").trim()) {
      return NextResponse.json(
        { success: false, message: "Extension reason is required for audit trail (V-023)." },
        { status: 400 }
      );
    }

    const orgId = await resolveVisitorOrgIdForCaller(auth, body.orgId);
    const subErr = await requireVisitorSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;
    const rows = await db
      .select()
      .from(vcVisits)
      .where(and(eq(vcVisits.id, visitId), eq(vcVisits.orgId, orgId)))
      .limit(1);

    if (rows.length === 0) {
      return NextResponse.json({ success: false, message: "Visit not found" }, { status: 404 });
    }

    const visit = rows[0];
    if (!canAccessVisitForRole(auth, visit)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    if (visit.status === "checked_out" || visit.checkoutAt) {
      return NextResponse.json(
        { success: false, message: "Cannot extend an already checked-out visit" },
        { status: 400 }
      );
    }

    const currentEnd = new Date(visit.visitEnd);
    const baseTime = Math.max(currentEnd.getTime(), Date.now());
    const nextEnd = newVisitEnd
      ? new Date(newVisitEnd)
      : new Date(baseTime + Number(extraMinutes) * 60 * 1000);

    if (isNaN(nextEnd.getTime()) || nextEnd <= new Date(visit.visitStart)) {
      return NextResponse.json(
        { success: false, message: "Invalid extended end time" },
        { status: 400 }
      );
    }

    const nextStatus = visit.status === "overstay" ? "checked_in" : visit.status;

    await db
      .update(vcVisits)
      .set({
        visitEnd: nextEnd,
        status: nextStatus,
        updatedAt: new Date(),
      })
      .where(eq(vcVisits.id, visit.id));

    await db
      .update(vcAccessPasses)
      .set({
        validTo: nextEnd,
        status: "active",
      })
      .where(eq(vcAccessPasses.visitId, visit.id));

    await recordVcAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Extended visit ${visit.id} from ${currentEnd.toISOString()} to ${nextEnd.toISOString()} | Reason: ${reason}`,
      severity: "info",
    });

    return NextResponse.json({
      success: true,
      message: `Visit validity extended until ${nextEnd.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}`,
      data: {
        visitId: visit.id,
        previousEnd: currentEnd,
        visitEnd: nextEnd,
        status: nextStatus,
      },
    });
  } catch (err: any) {
    console.error("Extend visit error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to extend visit" },
      { status: 500 }
    );
  }
}
