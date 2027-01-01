import { NextResponse } from "next/server";
import { isValidUuid } from "@/lib/rent-roll/uuid";
import { db } from "@/db";
import { contract, contractDocument, task, occupant, space, auditLogs } from "@/db/schema";
import { writeRentRollAuditLog } from "@/lib/rent-roll/audit-helper";
import {
  validateMakerCannotApprove,
  validateContractActivationDocs,
} from "@/db/validation";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolveWorkspaceDelegationScope, isSoloOwnerOrg } from "@/lib/rent-roll/delegation-access";
import { eq, and, sql, inArray } from "drizzle-orm";

const ALLOWED_APPROVER_ROLES = [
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

/**
 * POST /api/contracts/bulk-approve
 * Strict per-contract maker-checker batch approval (RR-73).
 */
export async function POST(req: Request) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const auth = getAuthContext(req);
    if (!ALLOWED_APPROVER_ROLES.includes(auth.role)) {
      return NextResponse.json(
        {
          error: "Permission denied",
          message: `Role '${auth.role}' is not authorized to approve contracts. Approver, Finance Manager, or Owner role required.`,
        },
        { status: 403 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const rawIds: unknown[] = Array.isArray(body.contract_ids) ? body.contract_ids : [];
    const uniqueIds = Array.from(
      new Set(rawIds.filter((v): v is string => typeof v === "string" && isValidUuid(v)))
    ).slice(0, 500);

    if (uniqueIds.length === 0) {
      return NextResponse.json(
        { error: "Provide at least one valid contract ID in contract_ids." },
        { status: 400 }
      );
    }

    const comment = typeof body.comment === "string" && body.comment.trim()
      ? body.comment.trim()
      : "Bulk approved";

    const scope = await resolveWorkspaceDelegationScope(auth);
    const allowedOrgIds = scope.authorizedOrgIds.length > 0 ? scope.authorizedOrgIds : [auth.orgId];

    const rows = await db
      .select()
      .from(contract)
      .where(
        and(
          inArray(contract.id, uniqueIds),
          inArray(contract.org_id, allowedOrgIds),
          sql`${contract.deleted_at} IS NULL`
        )
      );

    const byId = new Map(rows.map((r) => [r.id, r]));
    const todayStr = new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0];

    const SOLO_OWNER_ROLES = new Set(["owner", "org_admin", "owner_principal", "client_principal"]);
    const soloOrgCache = new Map<string, boolean>();
    const canSoloApproveOrg = async (orgId?: string | null) => {
      if (!orgId || !SOLO_OWNER_ROLES.has(auth.role)) return false;
      if (!soloOrgCache.has(orgId)) {
        soloOrgCache.set(orgId, await isSoloOwnerOrg(orgId));
      }
      return Boolean(soloOrgCache.get(orgId));
    };

    const approvedIds: string[] = [];
    const failed: Array<{ id: string; contract_code?: string | null; error: string }> = [];

    for (const id of uniqueIds) {
      const existing = byId.get(id);
      if (!existing) {
        failed.push({ id, error: "Contract not found or access denied" });
        continue;
      }

      if (existing.approval_status !== "submitted") {
        failed.push({
          id,
          contract_code: existing.contract_code,
          error: `Status is '${existing.approval_status}', not 'submitted'`,
        });
        continue;
      }

      // Strict maker-checker per contract (RR-73) when 2+ approvers exist; solo owner allowed when alone
      const makerCheck = validateMakerCannotApprove(existing.created_by, auth.userId);
      if (!makerCheck.isValid && !(await canSoloApproveOrg(existing.org_id))) {
        failed.push({
          id,
          contract_code: existing.contract_code,
          error: "Maker-checker violation: creator/importer cannot approve own lease",
        });
        continue;
      }

      const targetStatus = existing.start_date > todayStr ? "future" : "active";
      const isBulkImported =
        typeof existing.source_row_id === "string" &&
        existing.source_row_id.includes('"imported_via":"bulk_import"');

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
          failed.push({
            id,
            contract_code: existing.contract_code,
            error: docCheck.errors?.[0]?.message || "Missing required activation document (RR-CON-05)",
          });
          continue;
        }
      }

      await db
        .update(contract)
        .set({
          approval_status: "approved",
          contract_status: targetStatus,
          remarks: existing.remarks
            ? `${existing.remarks}\n[Approval]: ${comment}`
            : `[Approval]: ${comment}`,
          updated_by: auth.userId,
          updated_at: new Date(),
        })
        .where(eq(contract.id, id));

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
        .where(and(eq(task.contract_id, id), eq(task.task_type, "contract_approval")));

      if (targetStatus === "active") {
        if (existing.occupant_id) {
          await db
            .update(occupant)
            .set({ occupant_status: "active", updated_by: auth.userId, updated_at: new Date() })
            .where(eq(occupant.id, existing.occupant_id));
        }
        if (existing.space_id) {
          await db
            .update(space)
            .set({ occupancy_status: "occupied", updated_by: auth.userId, updated_at: new Date() })
            .where(eq(space.id, existing.space_id));
        }
      }

      approvedIds.push(id);

      try {
        await Promise.all([
          db.insert(auditLogs).values({
            traceId: `APPR-BLK-${id.slice(0, 8)}-${Date.now()}`,
            module: "Rent Roll Contracts",
            action: `Contract ${existing.contract_code || id} bulk-approved by User ${auth.userId} (Role: ${auth.role}). Target status: ${targetStatus}. Comment: ${comment}`,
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
              source: "Approvals Inbox (Bulk)",
            },
          }),
        ]);
      } catch {}
    }

    return NextResponse.json({
      success: true,
      approvedCount: approvedIds.length,
      approvedIds,
      failed,
    });
  } catch (err: any) {
    console.error("POST /api/contracts/bulk-approve error:", err);
    return NextResponse.json(
      { error: "Failed to bulk approve contracts", message: err?.message },
      { status: 500 }
    );
  }
}
