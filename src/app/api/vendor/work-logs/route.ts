import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { vendorWorkLogs } from "@/db/marketplace-schema";
import { and, desc, eq } from "drizzle-orm";
import { validateCsrf } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { getWorkOrderById, updateWorkOrderStatus } from "@/lib/rfq-store";
import { getTodayYmdIst } from "@/lib/rent-roll/billing/lease-financial-engine";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest) {
  try {
    if (!isAuthenticated(request)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(request);
    if (["occupant", "tenant", "auditor", "leasing_manager"].includes(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const workOrderId = String(searchParams.get("workOrderId") || "").trim().replace(/^#/, "");

    if (workOrderId) {
      const wo = await getWorkOrderById(workOrderId, {
        orgId: auth.orgId,
        isSuperAdmin: auth.isSuperAdmin,
        vendorEmail: auth.userEmail,
        role: auth.role,
      });
      if (!wo) {
        return NextResponse.json({ error: "Work order not found or access denied." }, { status: 404 });
      }
      const logs = await db
        .select()
        .from(vendorWorkLogs)
        .where(eq(vendorWorkLogs.workOrderId, wo.id))
        .orderBy(desc(vendorWorkLogs.createdAt))
        .limit(50);
      return NextResponse.json({ success: true, logs });
    }

    const isVendorRole = ["vendor", "vendor_admin", "contractor"].includes(auth.role);
    const conds: any[] = [];
    if (!auth.isSuperAdmin) {
      if (isVendorRole && auth.userEmail) {
        conds.push(eq(vendorWorkLogs.vendorEmail, auth.userEmail.trim().toLowerCase()));
      } else {
        conds.push(eq(vendorWorkLogs.orgId, auth.orgId));
      }
    }

    const logs = await db
      .select()
      .from(vendorWorkLogs)
      .where(conds.length > 0 ? and(...conds) : undefined)
      .orderBy(desc(vendorWorkLogs.createdAt))
      .limit(100);

    return NextResponse.json({ success: true, logs });
  } catch (error) {
    console.error("Vendor work-logs GET error:", error);
    return NextResponse.json({ error: "Failed to fetch work logs." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed." }, { status: 403 });
    }
    if (!isAuthenticated(request)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(request);
    if (["occupant", "tenant", "auditor", "leasing_manager"].includes(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await request.json().catch(() => ({}));
    const rawWoId = String(body.workOrderId || "").trim().replace(/^#/, "");
    if (!rawWoId) {
      return NextResponse.json({ error: "workOrderId is required." }, { status: 400 });
    }

    const wo = await getWorkOrderById(rawWoId, {
      orgId: auth.orgId,
      isSuperAdmin: auth.isSuperAdmin,
      vendorEmail: auth.userEmail,
      role: auth.role,
    });
    if (!wo) {
      return NextResponse.json({ error: "Work order not found or access denied." }, { status: 404 });
    }

    const attendanceTotal = Math.max(0, Math.round(Number(body.attendanceTotal ?? wo.manpowerCount ?? 4)));
    const attendancePresent = Math.min(attendanceTotal, Math.max(0, Math.round(Number(body.attendancePresent ?? attendanceTotal))));
    const checklistItems = Array.isArray(body.checklistItems) ? body.checklistItems : [];

    const [created] = await db
      .insert(vendorWorkLogs)
      .values({
        workOrderId: wo.id,
        orgId: wo.orgId || auth.orgId,
        vendorEmail: wo.vendorEmail || (auth.userEmail ? auth.userEmail.trim().toLowerCase() : null),
        logDate: String(body.logDate || getTodayYmdIst()).slice(0, 20),
        shift: String(body.shift || "Morning"),
        attendancePresent,
        attendanceTotal,
        checklistItems,
        gpsCoords: body.gpsCoords ? String(body.gpsCoords).trim() : null,
        notes: body.notes ? String(body.notes).trim() : null,
        clientVerified: false,
      })
      .returning();

    // Advance work order progress smoothly if checklist completed
    const nextPct = Math.min(95, Math.max(wo.pct || 10, (wo.pct || 10) + 15));
    await updateWorkOrderStatus(wo.id, { pct: nextPct });

    return NextResponse.json({ success: true, log: created }, { status: 201 });
  } catch (error) {
    console.error("Vendor work-logs POST error:", error);
    return NextResponse.json({ error: "Failed to save work log." }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed." }, { status: 403 });
    }
    if (!isAuthenticated(request)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(request);
    if (["vendor", "vendor_admin", "contractor", "occupant", "tenant", "auditor"].includes(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Only property management can verify site logs." }, { status: 403 });
    }

    const body = await request.json().catch(() => ({}));
    const id = String(body.id || "").trim();
    if (!id || !UUID_RE.test(id)) {
      return NextResponse.json({ error: "Valid log UUID id is required." }, { status: 400 });
    }

    const [existing] = await db
      .select()
      .from(vendorWorkLogs)
      .where(eq(vendorWorkLogs.id, id))
      .limit(1);
    if (!existing) {
      return NextResponse.json({ error: "Work log not found." }, { status: 404 });
    }
    if (!auth.isSuperAdmin && existing.orgId !== auth.orgId) {
      return NextResponse.json({ error: "Forbidden: Cross-org site log verification denied." }, { status: 403 });
    }

    const [updated] = await db
      .update(vendorWorkLogs)
      .set({ clientVerified: Boolean(body.clientVerified ?? true) })
      .where(eq(vendorWorkLogs.id, id))
      .returning();

    return NextResponse.json({ success: true, log: updated });
  } catch (error) {
    console.error("Vendor work-logs PATCH error:", error);
    return NextResponse.json({ error: "Failed to verify work log." }, { status: 500 });
  }
}
