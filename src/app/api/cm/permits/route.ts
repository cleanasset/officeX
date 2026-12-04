import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { cmPermits } from "@/db/visitor-compliance-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canRoleApproveCompliance,
  canRoleReadCompliance,
  canRoleWriteCompliance,
  checkVendorPrerequisiteStatus,
  getOrgCmPropertyIds,
  recordCmAuditLog,
  requireComplianceSubscription,
  resolveComplianceOrgId,
  resolveOrValidateOrgProperty,
} from "@/lib/cm-compliance-helpers";
import { and, desc, eq, inArray } from "drizzle-orm";

export const dynamic = "force-dynamic";

// GET /api/cm/permits — List work permits scoped to org properties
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
    const vendorId = searchParams.get("vendorId");
    const status = searchParams.get("status");
    const propertyId = searchParams.get("propertyId");

    const orgPropIds = await getOrgCmPropertyIds(orgId);
    const permits =
      orgPropIds.length > 0
        ? await db
            .select()
            .from(cmPermits)
            .where(inArray(cmPermits.propertyId, orgPropIds))
            .orderBy(desc(cmPermits.createdAt))
        : [];

    const now = new Date();
    const filtered = permits
      .map((p) => {
        const isTimeExpired = p.validTo && new Date(p.validTo) < now && (p.status === "approved" || p.status === "active");
        return {
          ...p,
          effectiveStatus: isTimeExpired ? "expired" : p.status,
        };
      })
      .filter((p) => {
        if (propertyId && propertyId !== "ALL" && p.propertyId !== propertyId) return false;
        if (vendorId && p.vendorId !== vendorId) return false;
        if (status && status !== "all" && p.effectiveStatus !== status) return false;
        return true;
      });

    return NextResponse.json({
      success: true,
      data: filtered,
      count: filtered.length,
    });
  } catch (err: any) {
    console.error("Permits fetch error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to fetch permits" },
      { status: 500 }
    );
  }
}

// POST /api/cm/permits — Create & check prerequisite compliance (BR-C11, C-028, C-029)
export async function POST(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleWriteCompliance(auth.role) && auth.role !== "vendor") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json();
    const orgId = resolveComplianceOrgId(auth, body.orgId);
    const subGate = await requireComplianceSubscription(orgId, auth.isSuperAdmin);
    if (subGate) return subGate;

    const {
      propertyId: rawPropertyId,
      propertyName: rawPropertyName,
      vendorId = null,
      contractorName,
      permitType = "hot_work",
      riskControls,
      validFrom,
      validTo,
      approverName = auth.userEmail || "Safety Officer",
      status: requestedStatus,
    } = body;

    if (!contractorName || !permitType) {
      return NextResponse.json(
        { success: false, message: "Contractor Name and Permit Type are required" },
        { status: 400 }
      );
    }

    const resolvedProp = await resolveOrValidateOrgProperty(orgId, rawPropertyId, rawPropertyName);
    if (resolvedProp.error || !resolvedProp.propertyId) {
      return NextResponse.json(
        {
          success: false,
          message: resolvedProp.error || "Please add at least one Compliance Property before issuing a Work Permit.",
        },
        { status: 400 }
      );
    }

    const startDate = validFrom ? new Date(validFrom) : new Date();
    const endDate = validTo ? new Date(validTo) : new Date(startDate.getTime() + 8 * 60 * 60 * 1000);
    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate <= startDate) {
      return NextResponse.json(
        { success: false, message: "Permit validTo must be after validFrom." },
        { status: 400 }
      );
    }

    // Rule BR-C11 & C-029: Check if contractor/vendor has an expired prerequisite compliance obligation or certificate
    const prereqCheck = await checkVendorPrerequisiteStatus(orgId, String(contractorName), vendorId);
    const wantsApproval = auth.role !== "vendor" && requestedStatus !== "pending" && requestedStatus !== "draft";

    if (wantsApproval && prereqCheck.hasExpiredPrerequisite) {
      return NextResponse.json(
        {
          success: false,
          code: "PREREQUISITE_EXPIRED",
          message: `Cannot approve Permit: ${prereqCheck.reason}`,
        },
        { status: 400 }
      );
    }

    const initialStatus =
      auth.role === "vendor"
        ? "pending"
        : requestedStatus || "approved";

    const permitNumber = `PTW-${permitType.slice(0, 3).toUpperCase()}-${Date.now().toString().slice(-6)}`;

    const [inserted] = await db
      .insert(cmPermits)
      .values({
        propertyId: resolvedProp.propertyId,
        propertyName: resolvedProp.propertyName,
        permitNumber,
        vendorId,
        contractorName: String(contractorName).trim(),
        permitType,
        riskControls: riskControls || "Safety harness, fire extinguisher, PPE verified.",
        validFrom: startDate,
        validTo: endDate,
        approverId: initialStatus === "approved" ? auth.userId || null : null,
        approverName: initialStatus === "approved" ? approverName : null,
        status: initialStatus,
      })
      .returning();

    await recordCmAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Created permit ${inserted.permitNumber} (${inserted.permitType}) for ${inserted.contractorName} [${inserted.status}]`,
    });

    return NextResponse.json({
      success: true,
      message:
        initialStatus === "approved"
          ? `Work Permit (${inserted.permitNumber}) generated and approved`
          : `Work Permit (${inserted.permitNumber}) submitted for safety approval`,
      data: inserted,
    });
  } catch (err: any) {
    console.error("Permit creation error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to create permit" },
      { status: 500 }
    );
  }
}

// PATCH /api/cm/permits — Approve, activate, complete, or revoke Work Permit (C-029, WF-C06)
export async function PATCH(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleApproveCompliance(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json();
    const { id, status, reason, orgId: bodyOrgId } = body;
    if (!id || !status) {
      return NextResponse.json({ success: false, message: "Permit id and status are required" }, { status: 400 });
    }

    const orgId = resolveComplianceOrgId(auth, bodyOrgId);
    const orgPropIds = await getOrgCmPropertyIds(orgId);
    if (orgPropIds.length === 0) {
      return NextResponse.json({ success: false, message: "Permit not found" }, { status: 404 });
    }

    const [existing] = await db
      .select()
      .from(cmPermits)
      .where(and(eq(cmPermits.id, id), inArray(cmPermits.propertyId, orgPropIds)))
      .limit(1);

    if (!existing) {
      return NextResponse.json({ success: false, message: "Permit not found" }, { status: 404 });
    }

    const nextStatus = String(status).toLowerCase();
    if (nextStatus === "approved" || nextStatus === "active") {
      if (new Date(existing.validTo) < new Date()) {
        return NextResponse.json(
          { success: false, message: "Cannot approve or activate an already expired Work Permit." },
          { status: 400 }
        );
      }
      const prereqCheck = await checkVendorPrerequisiteStatus(orgId, existing.contractorName, existing.vendorId);
      if (prereqCheck.hasExpiredPrerequisite) {
        return NextResponse.json(
          {
            success: false,
            code: "PREREQUISITE_EXPIRED",
            message: `Permit approval blocked: ${prereqCheck.reason}`,
          },
          { status: 400 }
        );
      }
    }

    const [updated] = await db
      .update(cmPermits)
      .set({
        status: nextStatus,
        approverId: auth.userId || existing.approverId,
        approverName: auth.userEmail || existing.approverName,
      })
      .where(eq(cmPermits.id, existing.id))
      .returning();

    await recordCmAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      severity: nextStatus === "revoked" ? "warning" : "info",
      action: `Permit ${existing.permitNumber} updated: ${existing.status} -> ${nextStatus}${reason ? ` (${reason})` : ""}`,
    });

    return NextResponse.json({
      success: true,
      message: `Work Permit ${existing.permitNumber} marked ${nextStatus}`,
      data: updated,
    });
  } catch (err: any) {
    console.error("PATCH /api/cm/permits error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to update permit" },
      { status: 500 }
    );
  }
}
