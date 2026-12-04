import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { vcWatchlist } from "@/db/visitor-compliance-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canRoleManageWatchlistOrSettings,
  recordVcAuditLog,
  resolveVisitorOrgId,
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
    const orgId = resolveVisitorOrgId(auth, searchParams.get("orgId"));

    const list = await db
      .select()
      .from(vcWatchlist)
      .where(eq(vcWatchlist.orgId, orgId))
      .orderBy(desc(vcWatchlist.createdAt));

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
    if (!canRoleManageWatchlistOrSettings(auth.role)) {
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
      createdBy = auth.userEmail || "Security Manager",
    } = body;
    const orgId = resolveVisitorOrgId(auth, bodyOrgId);

    if (!name || !reason) {
      return NextResponse.json(
        { success: false, message: "Name and Reason are required" },
        { status: 400 }
      );
    }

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
        approvalStatus: "active",
      })
      .returning();

    await recordVcAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Added "${name}" (${mobile || identityReference || "no-id"}) to security watchlist | Severity: ${severity} | Reason: ${reason}`,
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
    if (!canRoleManageWatchlistOrSettings(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");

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
