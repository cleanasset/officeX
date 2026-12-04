import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  cmObligations,
  cmSchedules,
  cmEvidence,
} from "@/db/visitor-compliance-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canRoleApproveCompliance,
  canRoleReadCompliance,
  canRoleWriteCompliance,
  computeNextDueDate,
  computeWeightedComplianceSummary,
  evaluateObligationStatus,
  isScopedExternalComplianceRole,
  recordCmAuditLog,
  requireComplianceSubscription,
  resolveComplianceOrgId,
  resolveOrValidateOrgProperty,
} from "@/lib/cm-compliance-helpers";
import { eq, and, desc } from "drizzle-orm";

export const dynamic = "force-dynamic";

// GET /api/cm/obligations — Master compliance register with weighted score (BR-C01..C04)
export async function GET(req: NextRequest) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleReadCompliance(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const orgId = resolveComplianceOrgId(auth, searchParams.get("orgId"));
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }
    const propertyId = searchParams.get("propertyId");
    const category = searchParams.get("category");
    const status = searchParams.get("status");

    let records = await db
      .select({
        id: cmObligations.id,
        orgId: cmObligations.orgId,
        propertyId: cmObligations.propertyId,
        propertyName: cmObligations.propertyName,
        category: cmObligations.category,
        subcategory: cmObligations.subcategory,
        authority: cmObligations.authority,
        requirement: cmObligations.requirement,
        frequency: cmObligations.frequency,
        ownerId: cmObligations.ownerId,
        ownerName: cmObligations.ownerName,
        criticality: cmObligations.criticality,
        evidenceRequired: cmObligations.evidenceRequired,
        status: cmObligations.status,
        nextDueDate: cmObligations.nextDueDate,
        createdAt: cmObligations.createdAt,
        updatedAt: cmObligations.updatedAt,
      })
      .from(cmObligations)
      .where(eq(cmObligations.orgId, orgId))
      .orderBy(desc(cmObligations.createdAt));

    // Vendor / Tenant external roles see only records assigned to their email/ID
    if (isScopedExternalComplianceRole(auth.role)) {
      const emailLower = (auth.userEmail || "").toLowerCase();
      records = records.filter(
        (r) =>
          (r.ownerId && r.ownerId === auth.userId) ||
          (emailLower && String(r.ownerName || "").toLowerCase().includes(emailLower))
      );
    }

    const propertyScopedRecords =
      propertyId && propertyId !== "ALL"
        ? records.filter((r) => r.propertyId === propertyId)
        : records;

    const { evaluated, summary } = computeWeightedComplianceSummary(propertyScopedRecords, 30);

    const filtered = evaluated.filter((r) => {
      if (category && category !== "all" && r.category !== category) return false;
      if (status && status !== "all" && r.computedStatus !== status) return false;
      return true;
    });

    return NextResponse.json({
      success: true,
      summary,
      data: filtered,
      count: filtered.length,
    });
  } catch (err: any) {
    console.error("Error fetching obligations:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to fetch compliance obligations" },
      { status: 500 }
    );
  }
}

// POST /api/cm/obligations — Register a new compliance obligation (WF-C01, C-001, C-002)
export async function POST(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleWriteCompliance(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json();
    const {
      orgId: bodyOrgId,
      propertyId: rawPropertyId,
      propertyName: rawPropertyName,
      category,
      subcategory,
      authority,
      requirement,
      frequency = "annual",
      ownerId,
      ownerName = auth.userEmail || "Compliance Officer",
      criticality = "medium",
      evidenceRequired = true,
      nextDueDate,
    } = body;

    const orgId = resolveComplianceOrgId(auth, bodyOrgId);
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }
    const subGate = await requireComplianceSubscription(orgId, auth.isSuperAdmin);
    if (subGate) return subGate;

    if (!category || !requirement || !String(requirement).trim()) {
      return NextResponse.json(
        { success: false, message: "Category and Requirement are mandatory." },
        { status: 400 }
      );
    }

    const resolvedProp = await resolveOrValidateOrgProperty(orgId, rawPropertyId, rawPropertyName);
    if (resolvedProp.error) {
      return NextResponse.json({ success: false, message: resolvedProp.error }, { status: 404 });
    }

    const calculatedDue = nextDueDate
      ? nextDueDate
      : new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().split("T")[0];

    const initialStatus = evaluateObligationStatus(
      { status: "compliant", nextDueDate: calculatedDue, criticality },
      30
    );
    const dbInitialStatus = initialStatus === "due_soon" ? "due_soon" : "compliant";

    const [obligation] = await db
      .insert(cmObligations)
      .values({
        orgId,
        propertyId: resolvedProp.propertyId || "",
        propertyName: resolvedProp.propertyName,
        category,
        subcategory: subcategory || null,
        authority: authority || null,
        requirement: String(requirement).trim(),
        frequency,
        ownerId: ownerId || auth.userId || null,
        ownerName: String(ownerName || "Compliance Officer").trim(),
        criticality,
        evidenceRequired: Boolean(evidenceRequired),
        status: dbInitialStatus,
        nextDueDate: calculatedDue,
      })
      .returning();

    await db.insert(cmSchedules).values({
      obligationId: obligation.id,
      dueDate: calculatedDue,
      reminderDays: 30,
      recurrenceRule: frequency,
      status: "pending",
    });

    await recordCmAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Created obligation "${obligation.requirement}" [${obligation.criticality}] due ${calculatedDue} for ${resolvedProp.propertyName}`,
    });

    return NextResponse.json({
      success: true,
      message: "Compliance obligation registered successfully",
      data: obligation,
    });
  } catch (err: any) {
    console.error("Error creating obligation:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to create obligation" },
      { status: 500 }
    );
  }
}

// PATCH /api/cm/obligations — Update status / mark complete (BR-C05, BR-C06, C-009, C-034)
export async function PATCH(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleWriteCompliance(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json();
    const {
      id,
      status,
      ownerName,
      waiverReason,
      reason,
      orgId: bodyOrgId,
    } = body;

    if (!id) {
      return NextResponse.json({ success: false, message: "Obligation id is required" }, { status: 400 });
    }

    const orgId = resolveComplianceOrgId(auth, bodyOrgId);
    const subGate = await requireComplianceSubscription(orgId, auth.isSuperAdmin);
    if (subGate) return subGate;

    const [existing] = await db
      .select()
      .from(cmObligations)
      .where(and(eq(cmObligations.id, id), eq(cmObligations.orgId, orgId)))
      .limit(1);

    if (!existing) {
      return NextResponse.json({ success: false, message: "Obligation not found" }, { status: 404 });
    }

    const nextStatus = status ? String(status).toLowerCase() : existing.status;

    // Rule BR-C06 & C-009: Mandatory evidence prevents marking compliant unless an authorized waiver is recorded
    if (nextStatus === "compliant" && existing.evidenceRequired) {
      const evRows = await db
        .select({ id: cmEvidence.id, verificationStatus: cmEvidence.verificationStatus, expiryDate: cmEvidence.expiryDate })
        .from(cmEvidence)
        .where(eq(cmEvidence.obligationId, existing.id));

      const hasVerifiedValidEvidence = evRows.some(
        (ev) =>
          ev.verificationStatus === "verified" &&
          (!ev.expiryDate || new Date(ev.expiryDate) >= new Date())
      );

      if (!hasVerifiedValidEvidence && !waiverReason) {
        return NextResponse.json(
          {
            success: false,
            code: "EVIDENCE_REQUIRED",
            message:
              "Mandatory verified evidence is missing for this obligation. Upload a valid certificate or record an authorized waiver reason.",
          },
          { status: 400 }
        );
      }
    }

    if (nextStatus === "waived") {
      if (!canRoleApproveCompliance(auth.role)) {
        return NextResponse.json(
          { success: false, message: "Only an authorized Approver / Compliance Manager can waive obligations." },
          { status: 403 }
        );
      }
      if (!String(waiverReason || reason || "").trim()) {
        return NextResponse.json(
          { success: false, message: "A written waiver reason is mandatory for audit compliance." },
          { status: 400 }
        );
      }
    }

    let updatedDueDate = existing.nextDueDate;
    let nextScheduleCreated: string | null = null;

    // Rule BR-C05 & C-003/C-004: Marking recurring obligation compliant auto-generates next cycle schedule
    if (
      nextStatus === "compliant" &&
      existing.status !== "compliant" &&
      existing.nextDueDate
    ) {
      const nextDate = computeNextDueDate(existing.nextDueDate, existing.frequency);
      if (nextDate) {
        updatedDueDate = nextDate;
        nextScheduleCreated = nextDate;

        await db
          .update(cmSchedules)
          .set({ status: "completed" })
          .where(and(eq(cmSchedules.obligationId, existing.id), eq(cmSchedules.status, "pending")));

        await db.insert(cmSchedules).values({
          obligationId: existing.id,
          dueDate: nextDate,
          reminderDays: 30,
          recurrenceRule: existing.frequency,
          status: "pending",
        });
      }
    }

    const [updated] = await db
      .update(cmObligations)
      .set({
        status: nextStatus,
        ownerName: ownerName ? String(ownerName).trim() : existing.ownerName,
        nextDueDate: updatedDueDate,
        updatedAt: new Date(),
      })
      .where(and(eq(cmObligations.id, existing.id), eq(cmObligations.orgId, orgId)))
      .returning();

    await recordCmAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Updated obligation "${existing.requirement}": status ${existing.status} -> ${nextStatus}${
        ownerName && ownerName !== existing.ownerName ? `, owner ${existing.ownerName} -> ${ownerName}` : ""
      }${waiverReason || reason ? ` (Reason: ${waiverReason || reason})` : ""}${
        nextScheduleCreated ? ` [Next cycle generated: ${nextScheduleCreated}]` : ""
      }`,
    });

    return NextResponse.json({
      success: true,
      message: nextScheduleCreated
        ? `Obligation marked ${nextStatus} and next ${existing.frequency} due date scheduled for ${nextScheduleCreated}.`
        : `Obligation updated to ${nextStatus}.`,
      data: updated,
      nextScheduledDueDate: nextScheduleCreated,
    });
  } catch (err: any) {
    console.error("PATCH /api/cm/obligations error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to update obligation" },
      { status: 500 }
    );
  }
}
