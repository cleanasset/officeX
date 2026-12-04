import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  cmEvidence,
  cmObligations,
  cmSchedules,
} from "@/db/visitor-compliance-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canRoleApproveCompliance,
  canRoleReadCompliance,
  canRoleWriteCompliance,
  computeNextDueDate,
  evaluateEvidenceExpiryStatus,
  evaluateObligationStatus,
  recordCmAuditLog,
  requireComplianceSubscription,
  resolveComplianceOrgId,
  resolveOrValidateOrgProperty,
} from "@/lib/cm-compliance-helpers";
import { and, desc, eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

// GET /api/cm/evidence — Get uploaded evidence documents with live expiry state (BR-C02, C-010, C-011)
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
    const obligationId = searchParams.get("obligationId");
    const propertyId = searchParams.get("propertyId");

    const records = await db
      .select({
        id: cmEvidence.id,
        obligationId: cmEvidence.obligationId,
        propertyId: cmObligations.propertyId,
        requirement: cmObligations.requirement,
        category: cmObligations.category,
        propertyName: cmObligations.propertyName,
        documentName: cmEvidence.documentName,
        documentUrl: cmEvidence.documentUrl,
        issueDate: cmEvidence.issueDate,
        expiryDate: cmEvidence.expiryDate,
        verificationStatus: cmEvidence.verificationStatus,
        verifiedBy: cmEvidence.verifiedBy,
        verifiedAt: cmEvidence.verifiedAt,
        createdAt: cmEvidence.createdAt,
      })
      .from(cmEvidence)
      .innerJoin(cmObligations, eq(cmEvidence.obligationId, cmObligations.id))
      .where(eq(cmObligations.orgId, orgId))
      .orderBy(desc(cmEvidence.createdAt));

    const now = new Date();
    const evaluated = records
      .filter((r) => {
        if (obligationId && r.obligationId !== obligationId) return false;
        if (propertyId && propertyId !== "ALL" && r.propertyId !== propertyId) return false;
        return true;
      })
      .map((r) => ({
        ...r,
        expiryStatus: evaluateEvidenceExpiryStatus(r.expiryDate, r.verificationStatus, 30, now),
      }));

    return NextResponse.json({
      success: true,
      data: evaluated,
      count: evaluated.length,
    });
  } catch (err: any) {
    console.error("Evidence fetch error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to fetch evidence" },
      { status: 500 }
    );
  }
}

// POST /api/cm/evidence — Upload renewal certificate/evidence (C-008)
export async function POST(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleWriteCompliance(auth.role) && auth.role !== "vendor" && auth.role !== "tenant") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json();
    const {
      obligationId: rawObligationId,
      propertyId: rawPropertyId,
      propertyName: rawPropertyName,
      requirement: rawRequirement,
      category: rawCategory,
      documentName,
      documentUrl,
      issueDate,
      expiryDate,
      verifiedBy,
      orgId: bodyOrgId,
    } = body;

    if (!documentName || !documentUrl) {
      return NextResponse.json(
        { success: false, message: "documentName and documentUrl are required" },
        { status: 400 }
      );
    }

    const orgId = resolveComplianceOrgId(auth, bodyOrgId);
    const subGate = await requireComplianceSubscription(orgId, auth.isSuperAdmin);
    if (subGate) return subGate;

    let targetObligationId = rawObligationId ? String(rawObligationId).trim() : "";
    let obl: any = null;

    if (targetObligationId) {
      const [found] = await db
        .select()
        .from(cmObligations)
        .where(and(eq(cmObligations.id, targetObligationId), eq(cmObligations.orgId, orgId)))
        .limit(1);
      if (!found) {
        return NextResponse.json({ error: "Compliance obligation not found" }, { status: 404 });
      }
      obl = found;
    } else {
      // Allow uploading a property document directly by auto-creating its linked statutory requirement
      const resolvedProp = await resolveOrValidateOrgProperty(orgId, rawPropertyId, rawPropertyName);
      if (resolvedProp.error) {
        return NextResponse.json({ success: false, message: resolvedProp.error }, { status: 404 });
      }
      const reqTitle = String(rawRequirement || documentName).trim();
      const cat = String(rawCategory || "statutory").trim();
      const dueDateFallback =
        expiryDate || new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().split("T")[0];
      const evalState = evaluateObligationStatus(
        { status: "compliant", nextDueDate: dueDateFallback, criticality: "high" },
        30
      );

      const [createdOb] = await db
        .insert(cmObligations)
        .values({
          orgId,
          propertyId: resolvedProp.propertyId || "",
          propertyName: resolvedProp.propertyName,
          category: cat,
          authority: "Statutory Authority",
          requirement: reqTitle,
          frequency: "annual",
          ownerId: auth.userId || null,
          ownerName: verifiedBy || auth.userEmail || "Compliance Officer",
          criticality: "high",
          evidenceRequired: true,
          status: evalState === "due_soon" ? "due_soon" : "compliant",
          nextDueDate: dueDateFallback,
        })
        .returning();

      await db.insert(cmSchedules).values({
        obligationId: createdOb.id,
        dueDate: dueDateFallback,
        reminderDays: 30,
        recurrenceRule: "annual",
        status: "completed",
      });

      obl = createdOb;
      targetObligationId = createdOb.id;
    }

    const now = new Date();
    const isAutoApprover = canRoleApproveCompliance(auth.role);
    const verificationStatus = isAutoApprover ? "verified" : "pending";

    const [inserted] = await db
      .insert(cmEvidence)
      .values({
        obligationId: targetObligationId,
        documentName: String(documentName).trim(),
        documentUrl: String(documentUrl).trim(),
        issueDate: issueDate || new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0],
        expiryDate: expiryDate || null,
        verificationStatus,
        verifiedBy: isAutoApprover ? verifiedBy || auth.userEmail || "Compliance Approver" : null,
        verifiedAt: isAutoApprover ? now : null,
      })
      .returning();

    if (isAutoApprover && rawObligationId) {
      const nextDateToSave = expiryDate || obl.nextDueDate || null;
      await db
        .update(cmObligations)
        .set({
          status: "compliant",
          nextDueDate: nextDateToSave,
          updatedAt: now,
        })
        .where(eq(cmObligations.id, targetObligationId));

      // Also keep recurrence schedule in sync when an expiry/due date is provided
      if (expiryDate) {
        const nextCycleDate = computeNextDueDate(expiryDate, obl.frequency);
        if (nextCycleDate) {
          await db
            .update(cmSchedules)
            .set({ status: "completed" })
            .where(and(eq(cmSchedules.obligationId, targetObligationId), eq(cmSchedules.status, "pending")));
        }
      }
    }

    await recordCmAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Uploaded evidence "${documentName}" (${verificationStatus}) for obligation "${obl.requirement}"`,
    });

    return NextResponse.json({
      success: true,
      message: isAutoApprover
        ? "Compliance certificate uploaded and verified"
        : "Compliance certificate uploaded and queued for Compliance Manager verification",
      data: inserted,
    });
  } catch (err: any) {
    console.error("Evidence upload error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to save evidence" },
      { status: 500 }
    );
  }
}

// PATCH /api/cm/evidence — Verify/reject evidence OR update extracted dates/metadata
export async function PATCH(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const body = await req.json();
    const {
      id,
      decision,
      reason,
      documentName,
      issueDate,
      expiryDate,
      orgId: bodyOrgId,
    } = body;

    const hasDecision = decision !== undefined && decision !== null && String(decision).trim() !== "";
    const hasMetadataEdit =
      documentName !== undefined || issueDate !== undefined || expiryDate !== undefined;

    if (!id || (!hasDecision && !hasMetadataEdit)) {
      return NextResponse.json(
        {
          success: false,
          message: "Evidence id and either a verification decision or updated certificate fields are required",
        },
        { status: 400 }
      );
    }

    if (hasDecision) {
      if (!canRoleApproveCompliance(auth.role)) {
        return NextResponse.json(
          { error: "Only authorized Compliance Approvers can verify or reject evidence." },
          { status: 403 }
        );
      }
      if (!["verified", "rejected"].includes(String(decision).toLowerCase())) {
        return NextResponse.json(
          { success: false, message: "Decision must be 'verified' or 'rejected'" },
          { status: 400 }
        );
      }
    } else if (!canRoleWriteCompliance(auth.role)) {
      return NextResponse.json(
        { error: "Only Compliance Admins or Facility Managers can update certificate dates." },
        { status: 403 }
      );
    }

    const orgId = resolveComplianceOrgId(auth, bodyOrgId);
    const [existingRow] = await db
      .select({
        evidence: cmEvidence,
        obligation: cmObligations,
      })
      .from(cmEvidence)
      .innerJoin(cmObligations, eq(cmEvidence.obligationId, cmObligations.id))
      .where(and(eq(cmEvidence.id, id), eq(cmObligations.orgId, orgId)))
      .limit(1);

    if (!existingRow) {
      return NextResponse.json({ success: false, message: "Evidence record not found" }, { status: 404 });
    }

    const now = new Date();
    const normalizedDecision = hasDecision ? String(decision).toLowerCase() : null;
    const nextDocumentName =
      documentName !== undefined && String(documentName).trim()
        ? String(documentName).trim()
        : existingRow.evidence.documentName;
    const nextIssueDate =
      issueDate !== undefined ? (issueDate ? String(issueDate).trim() : null) : existingRow.evidence.issueDate;
    const nextExpiryDate =
      expiryDate !== undefined
        ? expiryDate
          ? String(expiryDate).trim()
          : null
        : existingRow.evidence.expiryDate;

    const updateFields: Record<string, any> = {
      documentName: nextDocumentName,
      issueDate: nextIssueDate,
      expiryDate: nextExpiryDate,
    };

    if (normalizedDecision) {
      updateFields.verificationStatus = normalizedDecision;
      updateFields.verifiedBy = auth.userEmail || "Compliance Manager";
      updateFields.verifiedAt = now;
    }

    const [updated] = await db
      .update(cmEvidence)
      .set(updateFields)
      .where(eq(cmEvidence.id, id))
      .returning();

    const shouldSyncObligation =
      normalizedDecision === "verified" ||
      (expiryDate !== undefined && existingRow.evidence.verificationStatus === "verified");

    if (shouldSyncObligation) {
      await db
        .update(cmObligations)
        .set({
          status: "compliant",
          nextDueDate: nextExpiryDate ?? existingRow.obligation.nextDueDate,
          updatedAt: now,
        })
        .where(eq(cmObligations.id, existingRow.obligation.id));
    }

    const actionDetails = normalizedDecision
      ? `${normalizedDecision === "verified" ? "Verified" : "Rejected"} evidence "${nextDocumentName}" for "${existingRow.obligation.requirement}"${
          reason ? ` (Note: ${reason})` : ""
        }`
      : `Updated dates/details for "${nextDocumentName}" (Issue: ${nextIssueDate || "—"}, Expiry: ${nextExpiryDate || "—"})`;

    await recordCmAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      severity: normalizedDecision === "rejected" ? "warning" : "info",
      action: actionDetails,
    });

    const expiryStatus = evaluateEvidenceExpiryStatus(nextExpiryDate, updated.verificationStatus);

    return NextResponse.json({
      success: true,
      message: normalizedDecision
        ? `Evidence marked as ${normalizedDecision}`
        : "Certificate details updated",
      data: {
        ...updated,
        expiryStatus,
      },
    });
  } catch (err: any) {
    console.error("PATCH /api/cm/evidence error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to update evidence" },
      { status: 500 }
    );
  }
}
