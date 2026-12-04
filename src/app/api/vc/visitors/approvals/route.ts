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
  canRoleWriteVisitors,
  recordVcAuditLog,
  resolveVisitorOrgId,
} from "@/lib/vc-visitor-helpers";
import { eq, and, desc } from "drizzle-orm";

export const dynamic = "force-dynamic";

// GET /api/vc/visitors/approvals — Queue of pending approvals
export async function GET(req: NextRequest) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const { searchParams } = new URL(req.url);
    const orgId = resolveVisitorOrgId(auth, searchParams.get("orgId"));

    const pending = await db
      .select({
        visitId: vcVisits.id,
        visitorId: vcVisitors.id,
        visitorName: vcVisitors.name,
        company: vcVisitors.company,
        mobile: vcVisitors.mobile,
        visitorType: vcVisitors.visitorType,
        photoUrl: vcVisitors.photoUrl,
        propertyName: vcVisits.propertyName,
        floor: vcVisits.floor,
        hostUserId: vcVisits.hostUserId,
        hostEmail: vcVisits.hostEmail,
        hostName: vcVisits.hostName,
        tenantId: vcVisits.tenantId,
        tenantName: vcVisits.tenantName,
        purpose: vcVisits.purpose,
        visitStart: vcVisits.visitStart,
        visitEnd: vcVisits.visitEnd,
        riskLevel: vcVisits.riskLevel,
        approvalStatus: vcVisits.approvalStatus,
        createdAt: vcVisits.createdAt,
      })
      .from(vcVisits)
      .innerJoin(vcVisitors, eq(vcVisits.visitorId, vcVisitors.id))
      .where(and(eq(vcVisits.orgId, orgId), eq(vcVisits.approvalStatus, "pending")))
      .orderBy(desc(vcVisits.createdAt));

    const scoped = pending.filter((p) => canAccessVisitForRole(auth, p));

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
    if (!canRoleWriteVisitors(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json();
    const {
      visitId,
      decision, // approved, rejected, waiting
      approverId = auth.userId || "host_user",
      approverName = auth.userEmail || "Authorized Host",
      reason,
    } = body;

    if (!visitId || !decision) {
      return NextResponse.json(
        { success: false, message: "visitId and decision are required" },
        { status: 400 }
      );
    }

    if (!["approved", "rejected", "waiting"].includes(decision)) {
      return NextResponse.json(
        { success: false, message: "decision must be approved, rejected, or waiting" },
        { status: 400 }
      );
    }

    const orgId = resolveVisitorOrgId(auth, body.orgId);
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

    // 1. Log approval decision
    await db.insert(vcApprovals).values({
      visitId,
      approverId,
      approverName,
      decision,
      reason: reason || `Decision: ${decision}`,
      createdAt: now,
    });

    // 2. Update visit status
    const newStatus = decision === "rejected" ? "denied" : visit[0].status;
    await db
      .update(vcVisits)
      .set({
        approvalStatus: decision === "waiting" ? "pending" : decision,
        status: newStatus,
        updatedAt: now,
      })
      .where(eq(vcVisits.id, visitId));

    // 3. Revoke access pass if rejected
    if (decision === "rejected") {
      await db
        .update(vcAccessPasses)
        .set({ status: "revoked" })
        .where(eq(vcAccessPasses.visitId, visitId));
    }

    // 4. Audit log (V-006 / V-034)
    await recordVcAuditLog({
      orgId: visit[0].orgId,
      actorEmail: auth.userEmail,
      action: `Approval decision "${decision.toUpperCase()}" on visit ${visitId} | Reason: ${reason || "None"}`,
      severity: decision === "rejected" ? "warning" : "info",
    });

    return NextResponse.json({
      success: true,
      message: `Visit has been ${decision}`,
      data: {
        visitId,
        decision,
        approvalStatus: decision === "waiting" ? "pending" : decision,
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
