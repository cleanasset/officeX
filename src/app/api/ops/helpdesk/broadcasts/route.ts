import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { tenantBroadcasts } from "@/db/helpdesk-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canRoleManageHelpdesk,
  canRoleReadHelpdesk,
  recordHelpdeskAuditLog,
  requireHelpdeskSubscription,
  resolveHelpdeskOrgIdForCaller,
  validateHelpdeskOrgProperty,
} from "@/lib/helpdesk/helpdesk-engine";

export const dynamic = "force-dynamic";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(req: NextRequest) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleReadHelpdesk(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const { searchParams } = new URL(req.url);
    const orgId = await resolveHelpdeskOrgIdForCaller(auth, searchParams.get("orgId"));
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }
    const subErr = await requireHelpdeskSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;

    const propertyId = searchParams.get("propertyId");
    const rows = await db
      .select()
      .from(tenantBroadcasts)
      .where(eq(tenantBroadcasts.orgId, orgId))
      .orderBy(desc(tenantBroadcasts.createdAt))
      .limit(100);

    const filtered =
      propertyId && propertyId !== "ALL"
        ? rows.filter((b) => !b.corePropertyId || b.corePropertyId === propertyId)
        : rows;

    return NextResponse.json({ success: true, broadcasts: filtered });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to load broadcasts" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleManageHelpdesk(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const body = await req.json();
    const orgId = await resolveHelpdeskOrgIdForCaller(auth, body.orgId);
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }
    const subErr = await requireHelpdeskSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;

    const title = String(body.title || "").trim();
    const message = String(body.message || "").trim();
    if (!title || !message) {
      return NextResponse.json({ error: "Title and message are required" }, { status: 400 });
    }

    let corePropertyId: string | null = null;
    let propertyName = "All Buildings";
    if (body.corePropertyId && body.corePropertyId !== "ALL") {
      const validProp = await validateHelpdeskOrgProperty(
        orgId,
        String(body.corePropertyId),
        auth.isSuperAdmin
      );
      if (!validProp) {
        return NextResponse.json(
          { error: "Building not found or not activated for your organization" },
          { status: 404 }
        );
      }
      corePropertyId = validProp.id;
      propertyName = validProp.propertyName;
    }

    const severity =
      body.severity === "urgent" || body.severity === "maintenance" ? body.severity : "info";
    const [broadcast] = await db
      .insert(tenantBroadcasts)
      .values({
        orgId,
        corePropertyId,
        propertyName,
        title,
        message,
        severity,
        audience: String(body.audience || "All Occupants").trim(),
        authorEmail: auth.userEmail || null,
      })
      .returning();

    await recordHelpdeskAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Published tenant broadcast "${title}" to ${propertyName}`,
    });

    return NextResponse.json({ success: true, broadcast }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to publish broadcast" },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleManageHelpdesk(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id") || "";
    if (!UUID_REGEX.test(id)) {
      return NextResponse.json({ error: "Valid broadcast UUID required" }, { status: 400 });
    }
    const orgId = await resolveHelpdeskOrgIdForCaller(auth, searchParams.get("orgId"));
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }
    const subErr = await requireHelpdeskSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;

    const deleted = await db
      .delete(tenantBroadcasts)
      .where(and(eq(tenantBroadcasts.id, id), eq(tenantBroadcasts.orgId, orgId)))
      .returning({ id: tenantBroadcasts.id });
    if (deleted.length === 0) {
      return NextResponse.json({ error: "Broadcast not found" }, { status: 404 });
    }
    return NextResponse.json({ success: true, deletedId: id });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to delete broadcast" },
      { status: 500 }
    );
  }
}
