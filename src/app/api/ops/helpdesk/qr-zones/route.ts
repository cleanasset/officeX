import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { helpdeskQrZones } from "@/db/helpdesk-schema";
import { ppmAssets } from "@/db/ppm-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canRoleManageHelpdesk,
  canRoleReadHelpdesk,
  generateHelpdeskQrToken,
  normalizeTicketCategory,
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
      .from(helpdeskQrZones)
      .where(
        propertyId && propertyId !== "ALL"
          ? and(eq(helpdeskQrZones.orgId, orgId), eq(helpdeskQrZones.corePropertyId, propertyId))
          : eq(helpdeskQrZones.orgId, orgId)
      )
      .orderBy(desc(helpdeskQrZones.createdAt));

    return NextResponse.json({ success: true, zones: rows });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to load QR dispatch zones" },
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

    const corePropertyId = String(body.corePropertyId || "").trim();
    const zoneName = String(body.zoneName || "").trim();
    const floorOrZone = String(body.floorOrZone || "").trim();
    if (!corePropertyId || !zoneName || !floorOrZone) {
      return NextResponse.json(
        { error: "Building, floor/zone, and sticker location name are required." },
        { status: 400 }
      );
    }

    const validProp = await validateHelpdeskOrgProperty(
      orgId,
      corePropertyId,
      auth.isSuperAdmin
    );
    if (!validProp) {
      return NextResponse.json(
        { error: "Building not found or not activated for your organization" },
        { status: 404 }
      );
    }

    let linkedAssetId: string | null = null;
    let linkedAssetName: string | null = null;
    if (body.linkedAssetId && UUID_REGEX.test(String(body.linkedAssetId))) {
      const [asset] = await db
        .select({ id: ppmAssets.id, name: ppmAssets.name, assetCode: ppmAssets.assetCode })
        .from(ppmAssets)
        .where(and(eq(ppmAssets.id, String(body.linkedAssetId)), eq(ppmAssets.orgId, orgId)))
        .limit(1);
      if (!asset) {
        return NextResponse.json(
          { error: "Selected asset does not belong to your organization" },
          { status: 404 }
        );
      }
      linkedAssetId = asset.id;
      linkedAssetName = `${asset.name} (${asset.assetCode})`;
    }

    const qrToken = generateHelpdeskQrToken();
    const [created] = await db
      .insert(helpdeskQrZones)
      .values({
        orgId,
        corePropertyId,
        propertyName: validProp.propertyName,
        buildingName: body.buildingName ? String(body.buildingName).trim() : null,
        floorOrZone,
        zoneName,
        defaultCategory: normalizeTicketCategory(body.defaultCategory || "Facility"),
        linkedAssetId,
        linkedAssetName,
        qrToken,
        isActive: true,
      })
      .returning();

    await recordHelpdeskAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Generated Helpdesk QR Sticker ${qrToken} for ${validProp.propertyName} · ${zoneName}`,
    });

    return NextResponse.json({ success: true, zone: created }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to create QR zone" },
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
      return NextResponse.json({ error: "Valid QR Zone UUID is required" }, { status: 400 });
    }
    const orgId = await resolveHelpdeskOrgIdForCaller(auth, searchParams.get("orgId"));
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }
    const subErr = await requireHelpdeskSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;

    const deleted = await db
      .delete(helpdeskQrZones)
      .where(and(eq(helpdeskQrZones.id, id), eq(helpdeskQrZones.orgId, orgId)))
      .returning({ id: helpdeskQrZones.id });
    if (deleted.length === 0) {
      return NextResponse.json({ error: "QR zone not found" }, { status: 404 });
    }
    return NextResponse.json({ success: true, deletedId: id });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to delete QR zone" },
      { status: 500 }
    );
  }
}
