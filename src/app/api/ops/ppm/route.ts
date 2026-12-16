import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { ppmAssets, ppmSchedules } from "@/db/ppm-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canRoleReadPpm,
  canRoleWritePpm,
  computePpmStats,
  emitPpmOverdueAlertsIfNeeded,
  evaluateEffectiveTaskStatus,
  formatWeekLabel,
  getDefaultChecklistForCategory,
  getQuarterWeeks,
  getScheduledDateForWeek,
  recordPpmAuditLog,
  requirePpmSubscription,
  resolvePpmOrgIdForCaller,
} from "@/lib/ppm/ppm-engine";
import { toIstDateKey } from "@/lib/vc-visitor-helpers";

export const dynamic = "force-dynamic";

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
    const subErr = await requirePpmSubscription(orgId, auth.isSuperAdmin, auth.userEmail);
    if (subErr) return subErr;

    const propertyId = searchParams.get("propertyId");
    const category = searchParams.get("category");
    const quarter = searchParams.get("quarter");
    const todayIst = toIstDateKey(new Date());
    const fiscalYear = Number(searchParams.get("year")) || Number(todayIst.slice(0, 4));
    const quarterWeeks = getQuarterWeeks(quarter);

    const [assets, tasks] = await Promise.all([
      db
        .select()
        .from(ppmAssets)
        .where(and(eq(ppmAssets.orgId, orgId), eq(ppmAssets.status, "active")))
        .orderBy(asc(ppmAssets.name)),
      db
        .select()
        .from(ppmSchedules)
        .where(and(eq(ppmSchedules.orgId, orgId), eq(ppmSchedules.fiscalYear, fiscalYear))),
    ]);

    const scopedAssets = assets.filter((a) => {
      if (propertyId && propertyId !== "ALL" && a.propertyId !== propertyId) return false;
      if (category && category !== "All" && a.category.toLowerCase() !== category.toLowerCase()) return false;
      return true;
    });
    const scopedAssetIds = new Set(scopedAssets.map((a) => a.id));

    const scopedTasks = tasks.filter((t) => {
      if (!scopedAssetIds.has(t.assetId)) return false;
      if (quarterWeeks && !quarterWeeks.includes(t.weekNumber)) return false;
      return true;
    });

    const overdueAlerts: Array<{ taskId: string; assetName: string; weekLabel: string; propertyName: string }> = [];
    const assetNameMap = new Map(scopedAssets.map((a) => [a.id, a]));
    const tasksByAsset = new Map<string, Record<string, any>>();

    for (const t of scopedTasks) {
      const effectiveStatus = evaluateEffectiveTaskStatus(t.status, t.scheduledDate, todayIst);
      if (effectiveStatus === "overdue") {
        const asset = assetNameMap.get(t.assetId);
        if (asset) {
          overdueAlerts.push({
            taskId: t.id,
            assetName: asset.name,
            weekLabel: t.weekLabel,
            propertyName: asset.propertyName,
          });
        }
      }
      const mapForAsset = tasksByAsset.get(t.assetId) || {};
      mapForAsset[t.weekLabel] = {
        taskId: t.id,
        weekNumber: t.weekNumber,
        weekLabel: t.weekLabel,
        scheduledDate: t.scheduledDate,
        status: effectiveStatus,
        assignedTo: t.assignedTo,
        checklistResponses: t.checklistResponses || [],
        readings: t.readings || {},
        evidenceUrls: t.evidenceUrls || [],
        remarks: t.remarks || "",
        workOrderRef: t.workOrderRef || "",
        completedBy: t.completedBy || null,
        completedAt: t.completedAt || null,
      };
      tasksByAsset.set(t.assetId, mapForAsset);
    }

    void emitPpmOverdueAlertsIfNeeded(orgId, overdueAlerts);

    const scheduleRows = scopedAssets.map((a) => {
      const taskDetails = tasksByAsset.get(a.id) || {};
      const statusMap: Record<string, string> = {};
      for (const [wk, det] of Object.entries(taskDetails)) {
        statusMap[wk] = det.status;
      }
      return {
        assetId: a.id,
        assetCode: a.assetCode,
        assetName: a.name,
        category: a.category,
        propertyId: a.propertyId,
        propertyName: a.propertyName,
        location: a.floorOrZone || a.buildingName || a.propertyName,
        assignedVendor: a.vendorName || "In-House FM",
        technician: a.technicianName || "Assigned Engineer",
        frequency: a.frequency,
        qrToken: a.qrToken,
        checklistTemplate: a.checklistTemplate || [],
        schedule: statusMap,
        tasks: taskDetails,
      };
    });

    // Overall stats for property/category across entire year (not truncated to quarter view)
    const allTasksForAssetScope = tasks.filter((t) => scopedAssetIds.has(t.assetId));
    const stats = computePpmStats(allTasksForAssetScope, todayIst);

    const activePropertyName =
      propertyId && propertyId !== "ALL"
        ? scopedAssets[0]?.propertyName || "Selected Property"
        : scopedAssets.length > 0
        ? "All Licensed Buildings"
        : "Commercial Portfolio";

    return NextResponse.json({
      success: true,
      fiscalYear,
      property: { id: propertyId || "ALL", name: activePropertyName },
      schedule: scheduleRows,
      stats,
    });
  } catch (err: any) {
    console.error("GET /api/ops/ppm error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to load 52-week PPM schedule" },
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
    const subErr = await requirePpmSubscription(orgId, auth.isSuperAdmin, auth.userEmail);
    if (subErr) return subErr;

    const {
      taskId,
      assetId,
      week,
      status,
      remarks,
      checklistResponses,
      readings,
      evidenceUrls,
      workOrderRef,
      assignedTo,
    } = body;

    const validStatuses = new Set(["sched", "progress", "done", "overdue", "skipped"]);
    if (!status || !validStatuses.has(String(status))) {
      return NextResponse.json(
        { success: false, message: "Valid status (sched, progress, done, overdue, skipped) is required." },
        { status: 400 }
      );
    }

    const todayIst = toIstDateKey(new Date());
    const year = Number(body.fiscalYear) || Number(todayIst.slice(0, 4));

    let targetTask: any = null;
    if (taskId) {
      const rows = await db
        .select()
        .from(ppmSchedules)
        .where(and(eq(ppmSchedules.id, taskId), eq(ppmSchedules.orgId, orgId)))
        .limit(1);
      targetTask = rows[0] || null;
    } else if (assetId && week) {
      const weekLabel = String(week).toUpperCase().trim();
      const rows = await db
        .select()
        .from(ppmSchedules)
        .where(
          and(
            eq(ppmSchedules.orgId, orgId),
            eq(ppmSchedules.assetId, assetId),
            eq(ppmSchedules.fiscalYear, year),
            eq(ppmSchedules.weekLabel, weekLabel)
          )
        )
        .limit(1);
      targetTask = rows[0] || null;

      // Allow scheduling an unscheduled week cell directly on click!
      if (!targetTask) {
        const assetRows = await db
          .select()
          .from(ppmAssets)
          .where(and(eq(ppmAssets.id, assetId), eq(ppmAssets.orgId, orgId)))
          .limit(1);
        if (assetRows.length === 0) {
          return NextResponse.json({ success: false, message: "Asset not found" }, { status: 404 });
        }
        const asset = assetRows[0];
        const wkNum = Number(weekLabel.replace(/[^0-9]/g, "")) || 1;
        const clampedWk = Math.max(1, Math.min(52, wkNum));
        const defaultChecklist =
          asset.checklistTemplate && asset.checklistTemplate.length > 0
            ? asset.checklistTemplate
            : getDefaultChecklistForCategory(asset.category);

        const [inserted] = await db
          .insert(ppmSchedules)
          .values({
            orgId,
            propertyId: asset.propertyId,
            assetId: asset.id,
            fiscalYear: year,
            weekNumber: clampedWk,
            weekLabel: formatWeekLabel(clampedWk),
            scheduledDate: getScheduledDateForWeek(year, clampedWk),
            status: String(status),
            assignedTo: assignedTo || asset.technicianName || asset.vendorName || null,
            checklistResponses: Array.isArray(checklistResponses)
              ? checklistResponses
              : defaultChecklist.map((item) => ({ item, checked: status === "done" })),
            readings: readings && typeof readings === "object" ? readings : {},
            evidenceUrls: Array.isArray(evidenceUrls) ? evidenceUrls : [],
            remarks: remarks || null,
            workOrderRef: workOrderRef || null,
            completedBy: status === "done" ? auth.userEmail : null,
            completedAt: status === "done" ? new Date() : null,
          })
          .returning();

        await recordPpmAuditLog({
          orgId,
          actorEmail: auth.userEmail,
          action: `Added & updated PPM task ${inserted.weekLabel} for asset ${asset.name} -> ${status}`,
          entityId: inserted.id,
        });
        return NextResponse.json({ success: true, task: inserted });
      }
    }

    if (!targetTask) {
      return NextResponse.json({ success: false, message: "PPM task not found" }, { status: 404 });
    }

    const updates: Record<string, any> = {
      status: String(status),
      updatedAt: new Date(),
    };
    if (remarks !== undefined) updates.remarks = remarks;
    if (Array.isArray(checklistResponses)) updates.checklistResponses = checklistResponses;
    if (readings && typeof readings === "object") updates.readings = readings;
    if (Array.isArray(evidenceUrls)) updates.evidenceUrls = evidenceUrls;
    if (workOrderRef !== undefined) updates.workOrderRef = workOrderRef;
    if (assignedTo !== undefined) updates.assignedTo = assignedTo;
    if (status === "done") {
      updates.completedBy = auth.userEmail;
      updates.completedAt = new Date();
    } else if (status === "sched" || status === "progress") {
      updates.completedBy = null;
      updates.completedAt = null;
    }

    const [updated] = await db
      .update(ppmSchedules)
      .set(updates)
      .where(and(eq(ppmSchedules.id, targetTask.id), eq(ppmSchedules.orgId, orgId)))
      .returning();

    await recordPpmAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Updated PPM ${updated.weekLabel} status: ${targetTask.status} -> ${updated.status}`,
      entityId: updated.id,
      before: { status: targetTask.status },
      after: { status: updated.status, remarks: updated.remarks },
    });

    return NextResponse.json({ success: true, task: updated });
  } catch (err: any) {
    console.error("PATCH /api/ops/ppm error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to update PPM task" },
      { status: 500 }
    );
  }
}
