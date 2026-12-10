import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { ppmAssets, ppmSchedules } from "@/db/ppm-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canRoleReadPpm,
  canRoleWritePpm,
  formatWeekLabel,
  generatePpmQrToken,
  generateWeeklySlots,
  getDefaultChecklistForCategory,
  getPpmBuildingCapacity,
  getScheduledDateForWeek,
  recordPpmAuditLog,
  requirePpmSubscription,
  resolvePpmOrgIdForCaller,
  validateOrgOwnedProperty,
} from "@/lib/ppm/ppm-engine";
import { toIstDateKey } from "@/lib/vc-visitor-helpers";

export const dynamic = "force-dynamic";

function getCurrentIstYear(): number {
  return Number(toIstDateKey(new Date()).slice(0, 4));
}

export async function GET(req: NextRequest) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleReadPpm(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const { searchParams } = new URL(req.url);
    const orgId = await resolvePpmOrgIdForCaller(auth, searchParams.get("orgId"));
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }
    const subErr = await requirePpmSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;

    const propertyId = searchParams.get("propertyId");
    const category = searchParams.get("category");
    const qrToken = searchParams.get("qrToken");

    const rows = await db
      .select()
      .from(ppmAssets)
      .where(eq(ppmAssets.orgId, orgId))
      .orderBy(desc(ppmAssets.createdAt));

    const filtered = rows.filter((a) => {
      if (qrToken && a.qrToken !== qrToken.trim()) return false;
      if (propertyId && propertyId !== "ALL" && a.propertyId !== propertyId) return false;
      if (category && category !== "All" && a.category.toLowerCase() !== category.toLowerCase()) return false;
      return true;
    });

    const todayIst = toIstDateKey(new Date());
    const taskRows = await db
      .select({
        assetId: ppmSchedules.assetId,
        status: ppmSchedules.status,
        scheduledDate: ppmSchedules.scheduledDate,
      })
      .from(ppmSchedules)
      .where(eq(ppmSchedules.orgId, orgId));

    const overdueByAsset = new Map<string, number>();
    const doneByAsset = new Map<string, number>();
    for (const t of taskRows) {
      if (t.status === "done") {
        doneByAsset.set(t.assetId, (doneByAsset.get(t.assetId) || 0) + 1);
      } else if (t.status === "overdue" || ((t.status === "sched" || t.status === "progress") && t.scheduledDate < todayIst)) {
        overdueByAsset.set(t.assetId, (overdueByAsset.get(t.assetId) || 0) + 1);
      }
    }

    const enriched = filtered.map((a) => ({
      ...a,
      overdueTasksCount: overdueByAsset.get(a.id) || 0,
      completedTasksCount: doneByAsset.get(a.id) || 0,
      isWarrantyActive: a.warrantyExpiry ? a.warrantyExpiry >= todayIst : false,
      isAmcActive: a.amcExpiry ? a.amcExpiry >= todayIst : false,
    }));

    return NextResponse.json({
      success: true,
      data: enriched,
      count: enriched.length,
    });
  } catch (err: any) {
    console.error("GET /api/ops/assets error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to load assets" },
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
    if (!canRoleWritePpm(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json();
    const orgId = await resolvePpmOrgIdForCaller(auth, body.orgId);
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }
    const subErr = await requirePpmSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;

    const {
      propertyId,
      buildingName,
      floorOrZone,
      assetCode,
      name,
      category = "HVAC",
      oemMake,
      serialNumber,
      criticality = "standard",
      frequency = "monthly",
      startWeek = 1,
      vendorName,
      technicianName,
      amcContractRef,
      amcExpiry,
      warrantyExpiry,
      installDate,
      checklistTemplate,
      fiscalYear,
    } = body;

    if (!name?.trim() || !propertyId) {
      return NextResponse.json(
        { success: false, message: "Asset name and building/propertyId are required." },
        { status: 400 }
      );
    }

    const ownedProp = await validateOrgOwnedProperty(orgId, String(propertyId));
    if (!ownedProp) {
      return NextResponse.json(
        { success: false, message: "Selected property does not belong to your organization." },
        { status: 404 }
      );
    }

    const capacity = await getPpmBuildingCapacity(orgId, auth.isSuperAdmin);
    if (
      !capacity.unlimited &&
      capacity.hasExplicitSelection &&
      !capacity.activatedPropertyIds.includes(ownedProp.id)
    ) {
      return NextResponse.json(
        {
          success: false,
          code: "PPM_BUILDING_NOT_ACTIVATED",
          message: "Selected building is not activated under your PPM plan slot.",
        },
        { status: 403 }
      );
    }

    const cleanCode =
      String(assetCode || "").trim().toUpperCase() ||
      `${String(category).replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(0, 4)}-${Date.now().toString().slice(-4)}`;

    const checklist =
      Array.isArray(checklistTemplate) && checklistTemplate.length > 0
        ? checklistTemplate.map((s: any) => String(s).trim()).filter(Boolean)
        : getDefaultChecklistForCategory(category);

    const qrToken = generatePpmQrToken();
    const safeStartWeek = Math.max(1, Math.min(52, Math.floor(Number(startWeek) || 1)));

    const [createdAsset] = await db
      .insert(ppmAssets)
      .values({
        orgId,
        propertyId: ownedProp.id,
        propertyName: ownedProp.propertyName,
        buildingName: buildingName?.trim() || ownedProp.propertyName,
        floorOrZone: floorOrZone?.trim() || "Service Core",
        assetCode: cleanCode,
        name: name.trim(),
        category: String(category).trim(),
        oemMake: oemMake?.trim() || null,
        serialNumber: serialNumber?.trim() || null,
        criticality: ["critical", "high", "standard"].includes(String(criticality).toLowerCase())
          ? String(criticality).toLowerCase()
          : "standard",
        frequency: String(frequency).toLowerCase(),
        startWeek: safeStartWeek,
        vendorName: vendorName?.trim() || null,
        technicianName: technicianName?.trim() || null,
        amcContractRef: amcContractRef?.trim() || null,
        amcExpiry: amcExpiry || null,
        warrantyExpiry: warrantyExpiry || null,
        installDate: installDate || null,
        checklistTemplate: checklist,
        qrToken,
        status: "active",
      })
      .returning();

    const year = Number(fiscalYear) || getCurrentIstYear();
    const weekSlots = generateWeeklySlots(frequency, safeStartWeek);
    const scheduleValues = weekSlots.map((wk) => ({
      orgId,
      propertyId: ownedProp.id,
      assetId: createdAsset.id,
      fiscalYear: year,
      weekNumber: wk,
      weekLabel: formatWeekLabel(wk),
      scheduledDate: getScheduledDateForWeek(year, wk),
      status: "sched",
      assignedTo: technicianName?.trim() || vendorName?.trim() || null,
      checklistResponses: checklist.map((item) => ({ item, checked: false })),
      readings: {},
      evidenceUrls: [],
    }));

    if (scheduleValues.length > 0) {
      await db.insert(ppmSchedules).values(scheduleValues);
    }

    await recordPpmAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Registered PPM asset "${createdAsset.name}" (${createdAsset.assetCode}) with ${scheduleValues.length} weekly slots (${frequency})`,
      entityId: createdAsset.id,
    });

    return NextResponse.json({
      success: true,
      message: `Asset registered with ${scheduleValues.length} scheduled PPM slots for ${year}.`,
      data: createdAsset,
      scheduledWeeksCount: scheduleValues.length,
    });
  } catch (err: any) {
    console.error("POST /api/ops/assets error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to register asset" },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleWritePpm(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json();
    const orgId = await resolvePpmOrgIdForCaller(auth, body.orgId);
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }
    const subErr = await requirePpmSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;

    const { id } = body;
    if (!id) {
      return NextResponse.json({ success: false, message: "Asset id is required" }, { status: 400 });
    }

    const existing = await db
      .select()
      .from(ppmAssets)
      .where(and(eq(ppmAssets.id, id), eq(ppmAssets.orgId, orgId)))
      .limit(1);
    if (existing.length === 0) {
      return NextResponse.json({ success: false, message: "Asset not found" }, { status: 404 });
    }

    const updates: Record<string, any> = { updatedAt: new Date() };
    for (const k of [
      "name",
      "category",
      "floorOrZone",
      "vendorName",
      "technicianName",
      "amcContractRef",
      "amcExpiry",
      "warrantyExpiry",
      "status",
    ] as const) {
      if (body[k] !== undefined) updates[k] = body[k];
    }

    const [updated] = await db
      .update(ppmAssets)
      .set(updates)
      .where(and(eq(ppmAssets.id, id), eq(ppmAssets.orgId, orgId)))
      .returning();

    await recordPpmAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Updated PPM asset "${updated.name}" (${updated.assetCode})`,
      entityId: updated.id,
    });

    return NextResponse.json({ success: true, data: updated });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to update asset" },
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
    if (!canRoleWritePpm(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");
    const orgId = await resolvePpmOrgIdForCaller(auth, searchParams.get("orgId"));
    if (!id) {
      return NextResponse.json({ success: false, message: "Asset id is required" }, { status: 400 });
    }
    const subErr = await requirePpmSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;

    const deleted = await db
      .delete(ppmAssets)
      .where(and(eq(ppmAssets.id, id), eq(ppmAssets.orgId, orgId)))
      .returning({ id: ppmAssets.id, name: ppmAssets.name });

    if (deleted.length === 0) {
      return NextResponse.json({ success: false, message: "Asset not found" }, { status: 404 });
    }

    await recordPpmAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Removed PPM asset "${deleted[0].name}"`,
      entityId: deleted[0].id,
      severity: "warning",
    });

    return NextResponse.json({ success: true, message: "Asset removed cleanly." });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to delete asset" },
      { status: 500 }
    );
  }
}
