import { isValidUuid } from "@/lib/rent-roll/uuid";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { invoice, invoice_line, auditLogs, rentRollAuditLogs, occupant, contract, space, building, property } from "@/db/schema";
import { writeRentRollAuditLog } from "@/lib/rent-roll/audit-helper";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  resolveWorkspaceDelegationScope,
  resolvePropertyRightsForScope,
  isSoloOwnerOrg,
} from "@/lib/rent-roll/delegation-access";
import { issueAndNotifyInvoice } from "@/lib/rent-roll/billing/auto-billing-engine";
import { getOrgHostBooksConfig, markHostBooksSynced, pushHostBooksEvent } from "@/lib/rent-roll/hostbooks-sync";
import { eq, and, inArray, desc, sql } from "drizzle-orm";

/**
 * POST /api/invoices/[id]/approve — Approve Draft Invoice (§RR-FIN-02, §S-05, §S-13)
 * Enforces Maker-Checker role permissions and delegated Owner rights (`monthlyInvoicing`).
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

    const allowedRoles = [
      "finance_manager",
      "finance_checker",
      "finance_controller",
      "finance",
      "approver",
      "owner",
      "owner_principal",
      "org_admin",
      "super_admin",
    ];
    const userRoleKey = (auth.role || "").toLowerCase();

    if (!allowedRoles.includes(userRoleKey)) {
      return NextResponse.json(
        {
          error: `Role '${auth.role}' is unauthorized to approve invoices.`,
        },
        { status: 403 }
      );
    }

    const [row] = await db
      .select({
        invoice: invoice,
        property_id: sql<string | null>`COALESCE(${invoice.property_id}, ${property.id})`,
        occupant_name: occupant.occupant_name,
        floor_name: space.floor_name,
        space_name: space.space_name,
      })
      .from(invoice)
      .leftJoin(occupant, eq(invoice.occupant_id, occupant.id))
      .leftJoin(contract, eq(invoice.contract_id, contract.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .where(
        and(
          eq(invoice.id, id),
          auth.isSuperAdmin
            ? sql`1=1`
            : scope.authorizedOrgIds.length > 0
              ? inArray(invoice.org_id, scope.authorizedOrgIds)
              : eq(invoice.org_id, auth.orgId)
        )
      )
      .limit(1);

    if (!row) {
      return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
    }

    const existing = row.invoice;
    if (
      !auth.isSuperAdmin &&
      !scope.canAccessPropertyRecord({
        recordOrgId: existing.org_id,
        propertyId: row.property_id,
        occupantName: row.occupant_name,
        floorName: row.floor_name,
        spaceName: row.space_name,
      })
    ) {
      return NextResponse.json({ error: "Forbidden: Invoice access denied" }, { status: 403 });
    }

    const pmRights = resolvePropertyRightsForScope(scope, {
      propertyId: row.property_id,
      recordOrgId: existing.org_id,
      isSuperAdmin: auth.isSuperAdmin,
    });

    if (pmRights) {
      if (pmRights.monthlyInvoicing === "restricted") {
        return NextResponse.json(
          { error: "Restricted: Monthly Invoicing & CAM Billing is frozen by the Property Owner." },
          { status: 403 }
        );
      }
      if (pmRights.monthlyInvoicing === "draft_only") {
        return NextResponse.json(
          { error: "Draft Only: Property Owner approval is required before issuing invoices." },
          { status: 403 }
        );
      }
    } else if (userRoleKey === "property_manager" && !auth.isSuperAdmin) {
      return NextResponse.json(
        { error: "Forbidden: Property Manager cannot approve non-delegated org invoices." },
        { status: 403 }
      );
    }

    if (existing.status !== "draft") {
      return NextResponse.json(
        { error: `Invoice is already '${existing.status}'. Only draft invoices can be approved.` },
        { status: 400 }
      );
    }

    // RR-73: Strict maker-checker when 2+ approvers exist in org.
    // Solo Property Owner (only 1 active approver in org) can approve their own draft with audit flag.
    const SOLO_OWNER_ROLES = new Set(["owner", "org_admin", "owner_principal", "client_principal"]);
    const isSoloOwner =
      SOLO_OWNER_ROLES.has(auth.role) &&
      (await isSoloOwnerOrg(existing.org_id || auth.orgId));

    const lineMakers = await db
      .select({ created_by: invoice_line.created_by })
      .from(invoice_line)
      .where(and(eq(invoice_line.invoice_id, id), sql`${invoice_line.deleted_at} IS NULL`));
    const createdByCurrentUser = lineMakers.some(
      (ln) => ln.created_by && auth.userId && ln.created_by === auth.userId
    );
    if (createdByCurrentUser && !isSoloOwner) {
      return NextResponse.json(
        {
          error:
            "Maker-checker violation: The user who generated this draft invoice cannot approve it. A second authorized approver must sign off.",
        },
        { status: 403 }
      );
    }

    // RR-73: Persistent 2-approver gate for high-value invoices (> ₹10,00,000) when 2+ approvers exist
    const DUAL_APPROVAL_THRESHOLD = 1_000_000;
    const grossTotalNum = Number(existing.gross_total || 0);
    const dualEntityKey = `invoice:${existing.id}`;
    let stage1Approver: { userId?: string | null; email?: string | null } | null = null;

    if (grossTotalNum > DUAL_APPROVAL_THRESHOLD && !isSoloOwner) {
      const [stage1Log] = await db
        .select({ newValues: rentRollAuditLogs.newValues })
        .from(rentRollAuditLogs)
        .where(
          and(
            eq(rentRollAuditLogs.entityName, dualEntityKey),
            eq(rentRollAuditLogs.action, "INVOICE_DUAL_APPROVAL_STAGE_1")
          )
        )
        .orderBy(desc(rentRollAuditLogs.createdAt))
        .limit(1);

      if (!stage1Log) {
        try {
          await Promise.all([
            writeRentRollAuditLog({
              orgId: existing.org_id || auth.orgId,
              actorEmail: auth.userEmail,
              actorRole: auth.role,
              leaseId: existing.contract_id || null,
              entityName: dualEntityKey,
              action: "INVOICE_DUAL_APPROVAL_STAGE_1",
              oldValues: { status: existing.status },
              newValues: {
                invoiceId: existing.id,
                invoiceNumber: existing.invoice_number,
                grossTotal: grossTotalNum,
                firstApproverUserId: auth.userId,
                firstApproverEmail: auth.userEmail || null,
                comment: body.approval_comment || "Stage 1 approval recorded",
              },
            }),
            db.insert(auditLogs).values({
              traceId: `INV-APPR1-${id.slice(0, 8)}-${Date.now()}`,
              module: "Rent Roll Invoices",
              action: `Invoice ${existing.invoice_number} dual-approval stage 1/2 by User ${auth.userId} (${auth.role}). Gross: ₹${existing.gross_total}. Awaiting second distinct approver.`,
              ipAddress: req.headers.get("x-forwarded-for") || "127.0.0.1",
              severity: "info",
            }),
          ]);
        } catch (auditErr) {
          console.error("Failed to persist dual-approval stage 1:", auditErr);
          return NextResponse.json(
            { error: "Unable to record stage-1 approval audit trail. Please retry." },
            { status: 500 }
          );
        }

        return NextResponse.json(
          {
            success: true,
            status: "draft",
            awaiting_second_approver: true,
            approval_stage: "1/2",
            invoice_id: existing.id,
            invoice_number: existing.invoice_number,
            first_approver_id: auth.userId,
            message: `First approval recorded (1/2) for ${existing.invoice_number}. Because gross total (₹${Math.round(grossTotalNum).toLocaleString("en-IN")}) exceeds ₹10,00,000, a second distinct authorized approver must approve before it can be issued.`,
          },
          { status: 202 }
        );
      }

      const nv = (stage1Log.newValues || {}) as Record<string, any>;
      stage1Approver = {
        userId: nv.firstApproverUserId || null,
        email: nv.firstApproverEmail || null,
      };
      const sameUser =
        (stage1Approver.userId && auth.userId && stage1Approver.userId === auth.userId) ||
        (stage1Approver.email &&
          auth.userEmail &&
          String(stage1Approver.email).toLowerCase() === String(auth.userEmail).toLowerCase());
      if (sameUser) {
        return NextResponse.json(
          {
            error:
              "Dual-approval violation: Invoices above ₹10,00,000 require a second distinct approver. You already provided the first approval.",
          },
          { status: 403 }
        );
      }
    }

    const released = await issueAndNotifyInvoice({ invoiceId: id });
    if (!released.released) {
      return NextResponse.json(
        { error: "Unable to approve and issue invoice." },
        { status: 400 }
      );
    }

    const approvedInvoice = {
      id: existing.id,
      invoice_number: existing.invoice_number,
    };

    // Audit log
    try {
      await Promise.all([
        db.insert(auditLogs).values({
          traceId: `INV-APPR-${id.slice(0, 8)}-${Date.now()}`,
          module: "Rent Roll Invoices",
          action: `Invoice ${existing.invoice_number} approved by User ${auth.userId} (${auth.role})${stage1Approver ? ` [Stage 2/2; Stage 1: ${stage1Approver.userId}]` : ""}. Gross: ₹${existing.gross_total}. Comment: ${body.approval_comment || "Approved by Finance"}`,
          ipAddress: req.headers.get("x-forwarded-for") || "127.0.0.1",
          severity: "info",
        }),
        writeRentRollAuditLog({
          orgId: existing.org_id || auth.orgId,
          actorEmail: auth.userEmail,
          actorRole: auth.role,
          leaseId: existing.contract_id || null,
          entityName: dualEntityKey,
          action: stage1Approver ? "INVOICE_DUAL_APPROVAL_STAGE_2" : "INVOICE_APPROVED",
          oldValues: { status: existing.status },
          newValues: {
            invoiceId: existing.id,
            invoiceNumber: existing.invoice_number,
            status: "issued",
            grossTotal: grossTotalNum,
            firstApproverUserId: stage1Approver?.userId || null,
            secondApproverUserId: stage1Approver ? auth.userId : null,
            comment: body.approval_comment || "Approved by Finance",
          },
        }),
      ]);
    } catch (e) {
      // safe fallback
    }

    try {
      if (existing.org_id) {
        const hbCfg = await getOrgHostBooksConfig(existing.org_id);
        if (hbCfg.enabled && hbCfg.auto_sync && hbCfg.api_base_url) {
          const hbRes = await pushHostBooksEvent({
            orgId: existing.org_id,
            eventType: "invoice.issued",
            idempotencyKey: `officex:${existing.org_id}:invoice.issued:${existing.id}`,
            forceCfg: hbCfg,
            payload: {
              invoice_id: existing.id,
              invoice_number: existing.invoice_number,
              invoice_date: existing.invoice_date,
              due_date: existing.due_date,
              party_name: row.occupant_name,
              sac_code: "997212",
              subtotal: Number(existing.subtotal || 0),
              gst_amount: Number(existing.gst_amount || 0),
              gross_total: Number(existing.gross_total || 0),
              tds_deducted: Number(existing.tds_deducted || 0),
              net_payable: Number(existing.net_payable ?? existing.gross_total ?? 0),
              status: "issued",
            },
          });
          if (hbRes.sent) {
            await markHostBooksSynced(existing.org_id, "invoiceIds", [existing.id]);
          }
        }
      }
    } catch {}

    return NextResponse.json({
      success: true,
      invoice_id: approvedInvoice.id,
      invoice_number: approvedInvoice.invoice_number,
      status: "issued",
      message: `Invoice ${approvedInvoice.invoice_number} approved and issued successfully`,
    });
  } catch (err: any) {
    console.error("POST /api/invoices/[id]/approve error:", err);
    return NextResponse.json({ error: err?.message || "Failed to approve invoice" }, { status: 500 });
  }
}
