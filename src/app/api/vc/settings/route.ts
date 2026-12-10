import { NextRequest, NextResponse } from "next/server";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canRoleManageVisitorSettings,
  getOrgVcSettings,
  recordVcAuditLog,
  resolveVisitorOrgIdForCaller,
  upsertOrgVcSettings,
} from "@/lib/vc-visitor-helpers";

export const dynamic = "force-dynamic";

// GET /api/vc/settings — Load organization Visitor & Compliance configuration (VC-15)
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

    const settings = await getOrgVcSettings(orgId);
    return NextResponse.json({
      success: true,
      data: settings,
    });
  } catch (err: any) {
    console.error("GET /api/vc/settings error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to load settings" },
      { status: 500 }
    );
  }
}

// POST /api/vc/settings — Save organization Visitor configuration (VC-15)
export async function POST(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleManageVisitorSettings(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json();
    const orgId = await resolveVisitorOrgIdForCaller(auth, body.orgId);
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }

    const previous = await getOrgVcSettings(orgId);
    const updated = await upsertOrgVcSettings(orgId, {
      visitorTypes: Array.isArray(body.visitorTypes) ? body.visitorTypes : undefined,
      accessZones: Array.isArray(body.accessZones) ? body.accessZones : undefined,
      approvalRules: body.approvalRules || undefined,
      requiredFields: body.requiredFields || undefined,
      badgeTemplate: body.badgeTemplate || undefined,
      notificationChannels: body.notificationChannels || undefined,
      notificationTemplates: body.notificationTemplates || undefined,
      retentionDays: body.retentionDays !== undefined ? Number(body.retentionDays) : undefined,
    });

    await recordVcAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Updated Visitor Configuration (VC-15): approvalRules=${JSON.stringify(updated.approvalRules)}`,
      entityType: "settings",
      before: previous,
      after: updated,
      severity: "info",
    });

    return NextResponse.json({
      success: true,
      message: "Visitor configuration saved to database",
      data: updated,
    });
  } catch (err: any) {
    console.error("POST /api/vc/settings error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to save settings" },
      { status: 500 }
    );
  }
}
