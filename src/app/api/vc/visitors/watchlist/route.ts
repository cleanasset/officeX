import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { vcWatchlist } from "@/db/visitor-compliance-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canRoleApproveVisitors,
  canRoleManageWatchlist,
  recordVcAuditLog,
  requireVisitorSubscription,
  resolveVisitorOrgIdForCaller,
} from "@/lib/vc-visitor-helpers";
import { eq, and, desc } from "drizzle-orm";

export const dynamic = "force-dynamic";

// GET /api/vc/visitors/watchlist — Get active watchlist (restricted from tenant/occupant)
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
    const subErr = await requireVisitorSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;

    const list = await db
      .select()
      .from(vcWatchlist)
      .where(eq(vcWatchlist.orgId, orgId))
      .orderBy(desc(vcWatchlist.createdAt));

    // Audit every watchlist view (PDF Section 13: "Watchlist access must be restricted and every view/change audited")
    await recordVcAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Viewed restricted security watchlist (${list.length} records)`,
      entityType: "watchlist",
      severity: "info",
    });

    return NextResponse.json({
      success: true,
      data: list,
      count: list.length,
    });
  } catch (err: any) {
    console.error("Watchlist fetch error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to fetch watchlist" },
      { status: 500 }
    );
  }
}

// POST /api/vc/visitors/watchlist — Add to blacklist/watchlist (V-033 role-restricted)
export async function POST(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleManageWatchlist(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json();
    const {
      orgId: bodyOrgId,
      name,
      mobile,
      email,
      identityReference,
      reason,
      severity = "high",
      activeFrom,
      activeTo,
      requireManagerApproval = false,
      createdBy = auth.userEmail || "Security Manager",
    } = body;
    const orgId = await resolveVisitorOrgIdForCaller(auth, bodyOrgId);
    const subErr = await requireVisitorSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;

    if (!name || !reason) {
      return NextResponse.json(
        { success: false, message: "Name and Reason are required" },
        { status: 400 }
      );
    }

    const initialApprovalStatus = requireManagerApproval ? "pending_approval" : "active";
    const inserted = await db
      .insert(vcWatchlist)
      .values({
        orgId,
        name: String(name).trim(),
        mobile: mobile ? String(mobile).trim() : null,
        email: email ? String(email).trim() : null,
        identityReference: identityReference ? String(identityReference).trim() : null,
        reason: String(reason).trim(),
        severity,
        activeFrom: activeFrom ? new Date(activeFrom) : new Date(),
        activeTo: activeTo ? new Date(activeTo) : null,
        createdBy,
        approvalStatus: initialApprovalStatus,
      })
      .returning();

    await recordVcAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Added "${name}" (${mobile || identityReference || "no-id"}) to security watchlist | Severity: ${severity} | Status: ${initialApprovalStatus} | Reason: ${reason}`,
      entityType: "watchlist",
      entityId: inserted[0].id,
      after: inserted[0],
      severity: "warning",
    });

    return NextResponse.json({
      success: true,
      message: "Entity added to watchlist",
      data: inserted[0],
    });
  } catch (err: any) {
    console.error("Watchlist insert error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to add to watchlist" },
      { status: 500 }
    );
  }
}

// DELETE /api/vc/visitors/watchlist — Remove from watchlist
export async function DELETE(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleManageWatchlist(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");
    const orgId = await resolveVisitorOrgIdForCaller(auth, searchParams.get("orgId"));
    const subErr = await requireVisitorSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;

    if (!id) {
      return NextResponse.json(
        { success: false, message: "id is required" },
        { status: 400 }
      );
    }

    const deleted = await db
      .delete(vcWatchlist)
      .where(and(eq(vcWatchlist.id, id), auth.isSuperAdmin ? undefined : eq(vcWatchlist.orgId, auth.orgId)))
      .returning({ id: vcWatchlist.id, orgId: vcWatchlist.orgId, name: vcWatchlist.name });

    if (deleted.length === 0) {
      return NextResponse.json({ error: "Watchlist entry not found" }, { status: 404 });
    }

    await recordVcAuditLog({
      orgId: deleted[0].orgId,
      actorEmail: auth.userEmail,
      action: `Removed "${deleted[0].name}" (${deleted[0].id}) from security watchlist`,
      severity: "warning",
    });

    return NextResponse.json({
      success: true,
      message: "Entity removed from watchlist",
    });
  } catch (err: any) {
    console.error("Watchlist delete error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to remove from watchlist" },
      { status: 500 }
    );
  }
}

// PATCH /api/vc/visitors/watchlist — Approve, suspend, or update watchlist validity (PDF Page 7 & VC-14)
export async function PATCH(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleApproveVisitors(auth.role) && !canRoleManageWatchlist(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json();
    const { id, approvalStatus, activeTo, reason } = body;
    const orgId = await resolveVisitorOrgIdForCaller(auth, body.orgId);
    const subErr = await requireVisitorSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;

    if (!id) {
      return NextResponse.json({ success: false, message: "id is required" }, { status: 400 });
    }

    const existing = await db
      .select()
      .from(vcWatchlist)
      .where(and(eq(vcWatchlist.id, id), auth.isSuperAdmin ? undefined : eq(vcWatchlist.orgId, orgId)))
      .limit(1);

    if (existing.length === 0) {
      return NextResponse.json({ success: false, message: "Watchlist entry not found" }, { status: 404 });
    }

    const updates: Record<string, any> = {};
    if (approvalStatus && ["active", "pending_approval", "suspended"].includes(approvalStatus)) {
      updates.approvalStatus = approvalStatus;
    }
    if (activeTo !== undefined) {
      updates.activeTo = activeTo ? new Date(activeTo) : null;
    }
    if (reason && String(reason).trim()) {
      updates.reason = String(reason).trim();
    }

    const [updated] = await db
      .update(vcWatchlist)
      .set(updates)
      .where(eq(vcWatchlist.id, existing[0].id))
      .returning();

    await recordVcAuditLog({
      orgId: existing[0].orgId,
      actorEmail: auth.userEmail,
      action: `Updated watchlist entry "${existing[0].name}" -> status=${updated.approvalStatus}`,
      entityType: "watchlist",
      entityId: existing[0].id,
      before: existing[0],
      after: updated,
      reason: reason || null,
      severity: "warning",
    });

    return NextResponse.json({
      success: true,
      message: `Watchlist entry updated (${updated.approvalStatus})`,
      data: updated,
    });
  } catch (err: any) {
    console.error("Watchlist PATCH error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to update watchlist" },
      { status: 500 }
    );
  }
}
