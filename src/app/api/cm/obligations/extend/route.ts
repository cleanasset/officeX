import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { cmObligations, cmSchedules } from "@/db/visitor-compliance-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canRoleApproveCompliance,
  recordCmAuditLog,
  requireComplianceSubscription,
  resolveComplianceOrgId,
} from "@/lib/cm-compliance-helpers";
import { and, desc, eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

// POST /api/cm/obligations/extend — Approved due-date extension keeping original history (BR-C07, C-013, C-014)
export async function POST(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleApproveCompliance(auth.role)) {
      return NextResponse.json(
        { error: "Only authorized Approvers / Compliance or Property Managers can approve due-date extensions." },
        { status: 403 }
      );
    }

    const body = await req.json();
    const {
      obligationId,
      extendedTo,
      reason,
      orgId: bodyOrgId,
    } = body;

    if (!obligationId || !extendedTo) {
      return NextResponse.json(
        { success: false, message: "obligationId and extendedTo date are required" },
        { status: 400 }
      );
    }
    if (!String(reason || "").trim()) {
      return NextResponse.json(
        { success: false, message: "Extension reason is mandatory for audit history." },
        { status: 400 }
      );
    }

    const parsedExt = new Date(extendedTo);
    if (Number.isNaN(parsedExt.getTime())) {
      return NextResponse.json({ success: false, message: "Invalid extendedTo date" }, { status: 400 });
    }
    const extYmd = parsedExt.toISOString().split("T")[0];

    const orgId = resolveComplianceOrgId(auth, bodyOrgId);
    const subGate = await requireComplianceSubscription(orgId, auth.isSuperAdmin);
    if (subGate) return subGate;

    const [existing] = await db
      .select()
      .from(cmObligations)
      .where(and(eq(cmObligations.id, obligationId), eq(cmObligations.orgId, orgId)))
      .limit(1);

    if (!existing) {
      return NextResponse.json({ success: false, message: "Compliance obligation not found" }, { status: 404 });
    }

    const originalDueDate = existing.nextDueDate || extYmd;

    // Update latest pending schedule preserving original due_date column intact (Rule BR-C07)
    const schedules = await db
      .select()
      .from(cmSchedules)
      .where(eq(cmSchedules.obligationId, existing.id))
      .orderBy(desc(cmSchedules.createdAt))
      .limit(1);

    if (schedules.length > 0) {
      await db
        .update(cmSchedules)
        .set({
          status: "extended",
          extendedTo: extYmd,
          extensionReason: String(reason).trim(),
        })
        .where(eq(cmSchedules.id, schedules[0].id));
    } else {
      await db.insert(cmSchedules).values({
        obligationId: existing.id,
        dueDate: originalDueDate,
        reminderDays: 30,
        recurrenceRule: existing.frequency,
        status: "extended",
        extendedTo: extYmd,
        extensionReason: String(reason).trim(),
      });
    }

    const [updatedOb] = await db
      .update(cmObligations)
      .set({
        nextDueDate: extYmd,
        status: "in_progress",
        updatedAt: new Date(),
      })
      .where(eq(cmObligations.id, existing.id))
      .returning();

    await recordCmAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      severity: "warning",
      action: `Extended due date for "${existing.requirement}": original=${originalDueDate} -> extendedTo=${extYmd} (Reason: ${String(reason).trim()})`,
    });

    return NextResponse.json({
      success: true,
      message: `Due date extended to ${extYmd}; original due date (${originalDueDate}) preserved in schedule & audit history.`,
      data: updatedOb,
      originalDueDate,
      extendedTo: extYmd,
    });
  } catch (err: any) {
    console.error("POST /api/cm/obligations/extend error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to extend obligation due date" },
      { status: 500 }
    );
  }
}
