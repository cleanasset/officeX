import { NextRequest, NextResponse } from "next/server";
import { getAdminPool } from "@/lib/admin-db";
import { requireAdmin } from "@/lib/api-auth-guard";
import { validateCsrf } from "@/lib/csrf";
import { buildAdminDirectoryData } from "@/lib/admin-platform-directory";

export async function GET(request: NextRequest) {
  try {
    const guard = requireAdmin(request);
    if (guard.error) return guard.error;

    const directory = await buildAdminDirectoryData();
    return NextResponse.json({
      success: true,
      ...directory,
    });
  } catch (err: any) {
    console.error("Admin users GET error:", err);
    return NextResponse.json(
      { error: "Failed to fetch users and asset mappings", details: err.message },
      { status: 500 }
    );
  }
}

export async function PUT(request: NextRequest) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed." }, { status: 403 });
    }
    const guard = requireAdmin(request);
    if (guard.error) return guard.error;

    const pool = getAdminPool();
    const body = await request.json();
    const { orgId, subscriptionStatus, userId, userRole } = body;

    if (orgId && subscriptionStatus) {
      await pool.query(
        `UPDATE public.organizations SET subscription_status = $1, updated_at = NOW() WHERE id = $2`,
        [subscriptionStatus, orgId]
      );
    }

    if (userId && userRole) {
      await pool.query(
        `UPDATE public.profiles SET role = $1, updated_at = NOW() WHERE id = $2`,
        [userRole, userId]
      ).catch(() => {});
      await pool.query(
        `UPDATE public.users SET role = $1, updated_at = NOW() WHERE id = $2`,
        [userRole, userId]
      ).catch(() => {});
    }

    return NextResponse.json({ success: true, message: "Updated successfully" });
  } catch (err: any) {
    console.error("Admin users PUT error:", err);
    return NextResponse.json(
      { error: "Failed to update user or organization", details: err.message },
      { status: 500 }
    );
  }
}
