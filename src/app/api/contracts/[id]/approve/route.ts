import { isValidUuid } from "@/lib/rent-roll/uuid";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { contract, contractDocument, task, occupant, space, auditLogs } from "@/db/schema";
import { writeRentRollAuditLog } from "@/lib/rent-roll/audit-helper";
import {
  validateMakerCannotApprove,
  validateContractActivationDocs,
} from "@/db/validation";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { eq, and, sql, inArray } from "drizzle-orm";

/**
 * RR-CONT-01, RR-CONT-03, RR-CONT-13: Approve Contract
 * - Maker cannot approve own submission (RR-CON-09)
 * - Required document: lease_agreement or leave_and_licence (RR-CON-05)
 * - On approval: status = future (if start_date > today) or active
 * - Auto-sets occupant.occupant_status = active (RR-CONT-10)
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const auth = getAuthContext(req);
    const scope = await resolveWorkspaceDelegationScope(auth);
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const body = await req.json().catch(() => ({}));
    const comment = body.comment || "Approved";

    // 0. Role verification (§5.14): Property Manager cannot approve contracts; Approver, Finance Manager, or Owner required
    const allowedApproverRoles = [
      "finance_manager",
      "finance_checker",
      "finance_controller",
      "asset_manager",
      "finance",
      "approver",
      "owner",
      "owner_principal",
      "client_principal",
      "super_admin",
      "org_admin",
    ];
    if (!allowedApproverRoles.includes(auth.role)) {
      return NextResponse.json(
        {
          error: "Permission denied",
          message: `Role '${auth.role}' is not authorized to approve contracts. Approver, Finance Manager, or Owner role required. Property Managers cannot approve contracts.`,
        },
        { status: 403 }
      );
    }

    const allowedOrgIds = scope.authorizedOrgIds.length > 0 ? scope.authorizedOrgIds : [auth.orgId];

    const [existing] = await db
      .select()
      .from(contract)
      .where(
        and(
          eq(contract.id, id),
          inArray(contract.org_id, allowedOrgIds),
          sql`${contract.deleted_at} IS NULL`
        )
      );

    if (!existing) {
      return NextResponse.json({ error: "Contract not found" }, { status: 404 });
    }

    if (existing.approval_status !== "submitted") {
      return NextResponse.json(
        { error: "Only contracts with status 'submitted' can be approved" },
        { status: 400 }
      );
    }

    // 1. Maker-Checker (RR-CON-09): enforce strict 4-eyes approval for multi-user teams
    // or when maker_checker_enabled=true. Allow single-user solo owners to approve their own
    // submission (with audit marker) so 1-person landlord accounts never deadlock.
    const makerCheck = validateMakerCannotApprove(existing.created_by, auth.userId);
    let soloOwnerSelfApproved = false;
    if (!makerCheck.isValid) {
      const { readOrgKv } = await import("@/lib/org-kv-store");
      const { organizationMemberships, users } = await import("@/db/schema");
      const orgSettings = await readOrgKv<{ financial_controls?: { maker_checker_enabled?: boolean } } | null>(
        "org_settings",
        existing.org_id,
        null
      );
      const makerCheckerRequired = orgSettings?.financial_controls?.maker_checker_enabled === true;
      const isOwnerRole =
        auth.isSuperAdmin || ["owner", "owner_principal", "org_admin", "super_admin"].includes(auth.role);
      const otherMembers = await db
        .select({ userId: organizationMemberships.userId, email: users.email })
        .from(organizationMemberships)
        .leftJoin(users, eq(organizationMemberships.userId, users.id))
        .where(
          and(
            eq(organizationMemberships.organizationId, existing.org_id),
            eq(organizationMemberships.status, "active")
          )
        );
      const callerEmail = (auth.userEmail || "").toLowerCase().trim();
      const distinctOtherApprovers = otherMembers.filter(
        (m) => m.userId !== auth.userId && (!callerEmail || (m.email || "").toLowerCase().trim() !== callerEmail)
      ).length;
      if (!makerCheckerRequired && isOwnerRole && distinctOtherApprovers === 0) {
        soloOwnerSelfApproved = true;
      } else {
        return NextResponse.json(
          { error: "Approval failed", details: makerCheck.errors },
          { status: 403 }
        );
      }
    }

    // 2. Determine target status based on dates
    const todayStr = new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0];
    const startDateStr = existing.start_date;
    const targetStatus = startDateStr > todayStr ? "future" : "active";

    // 3. Document requirement check (RR-CON-05) if transitioning to active (skip for migrated bulk-import leases)
    let isBulkImported = false;
    if (existing.source_row_id && typeof existing.source_row_id === "string" && existing.source_row_id.includes('"imported_via":"bulk_import"')) {
      isBulkImported = true;
    }
    if (targetStatus === "active" && !isBulkImported) {
      const docs = await db
        .select({
          doc_type: contractDocument.doc_type,
          status: contractDocument.status,
          is_current: contractDocument.is_current,
        })
        .from(contractDocument)
        .where(
          and(
            eq(contractDocument.contract_id, id),
            sql`${contractDocument.deleted_at} IS NULL`
          )
        );

      const docCheck = validateContractActivationDocs(existing.contract_type, docs);
      if (!docCheck.isValid) {
        return NextResponse.json(
          {
            error: "Activation blocked",
            details: docCheck.errors,
            code: "RR-CON-05",
          },
          { status: 422 }
        );
      }
    }

    // 4. Update contract status
    const [updated] = await db
      .update(contract)
      .set({
        approval_status: "approved",
        contract_status: targetStatus,
        remarks: existing.remarks ? `${existing.remarks}\n[Approval]: ${comment}` : `[Approval]: ${comment}`,
        updated_by: auth.userId,
        updated_at: new Date(),
      })
      .where(eq(contract.id, id))
      .returning();

    // 5. Update task to completed
    await db
      .update(task)
      .set({
        status: "completed",
        resolution_comment: comment,
        completed_at: new Date(),
        completed_by: auth.userId,
        updated_by: auth.userId,
        updated_at: new Date(),
      })
      .where(
        and(
          eq(task.contract_id, id),
          eq(task.task_type, "contract_approval")
        )
      );

    // 6. If activated, auto-set occupant status to active (RR-CONT-10) and space to occupied
    if (targetStatus === "active") {
      if (existing.occupant_id) {
        await db
          .update(occupant)
          .set({
            occupant_status: "active",
            updated_by: auth.userId,
            updated_at: new Date(),
          })
          .where(eq(occupant.id, existing.occupant_id));
      }
      if (existing.space_id) {
        await db
          .update(space)
          .set({
            occupancy_status: "occupied",
            updated_by: auth.userId,
            updated_at: new Date(),
          })
          .where(eq(space.id, existing.space_id));
      }
    }

    // 7. Audit log action with user_id and role
    try {
      await Promise.all([
        db.insert(auditLogs).values({
          traceId: `APPR-${id.slice(0, 8)}-${Date.now()}`,
          module: "Rent Roll Contracts",
          action: `Contract ${existing.contract_code || id} approved by User ${auth.userId} (Role: ${auth.role}${soloOwnerSelfApproved ? ", soloOwnerSelfApproved: true" : ""}). Target status: ${targetStatus}. Comment: ${comment}`,
          ipAddress: req.headers.get("x-forwarded-for") || "127.0.0.1",
          severity: "info",
        }),
        writeRentRollAuditLog({
          orgId: existing.org_id || auth.orgId,
          actorEmail: auth.userEmail,
          actorRole: auth.role,
          leaseId: existing.id,
          entityName: `Contract ${existing.contract_code || id}`,
          action: "CONTRACT_APPROVED",
          oldValues: { approval_status: existing.approval_status },
          newValues: {
            approval_status: "approved",
            contract_status: targetStatus,
            comment,
            soloOwnerSelfApproved,
            source: "Approvals Inbox",
          },
        }),
      ]);
    } catch (auditErr) {
      console.warn("Audit logging non-fatal exception:", auditErr);
    }

    return NextResponse.json({
      success: true,
      message: `Contract approved successfully. Status set to '${targetStatus}'.`,
      contract: updated,
    });
  } catch (err: any) {
    console.error("Error approving contract:", err);
    return NextResponse.json(
      { error: "Failed to approve contract", message: err.message },
      { status: 500 }
    );
  }
}
