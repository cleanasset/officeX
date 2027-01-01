import { isValidUuid } from "@/lib/rent-roll/uuid";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { alertNotifications } from "@/db/schema";
import { payment, payment_allocation, invoice, occupant } from "@/db/rent-roll-schema";
import { sendUtrConfirmationEmail } from "@/lib/email-service";
import { getCanonicalAppUrl } from "@/lib/app-url";
import { getOrgHostBooksConfig, markHostBooksSynced, pushHostBooksEvent } from "@/lib/rent-roll/hostbooks-sync";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolveWorkspaceDelegationScope, resolveScopedAccessTargets } from "@/lib/rent-roll/delegation-access";
import { eq, and, asc, isNull, inArray, sql } from "drizzle-orm";

async function findAuthorizedPayment(req: NextRequest, id: string) {
  const auth = getAuthContext(req);
  const scope = await resolveWorkspaceDelegationScope(auth);
  const [pmt] = await db
    .select()
    .from(payment)
    .where(
      and(
        eq(payment.id, id),
        auth.isSuperAdmin
          ? sql`1=1`
          : scope.authorizedOrgIds.length > 0
            ? inArray(payment.org_id, scope.authorizedOrgIds)
            : eq(payment.org_id, auth.orgId),
        isNull(payment.deleted_at)
      )
    );
  if (!pmt) return { auth, scope, pmt: null };
  if (!auth.isSuperAdmin && scope.hasDelegatedAccess && !(scope.ownOrgId && pmt.org_id === scope.ownOrgId)) {
    const accessible = await resolveScopedAccessTargets(scope, false);
    const allowed =
      (pmt.contract_id && accessible.contractIds.has(pmt.contract_id)) ||
      accessible.occupantIds.has(pmt.occupant_id);
    if (!allowed) return { auth, scope, pmt: null };
  }
  return { auth, scope, pmt };
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const { auth, pmt } = await findAuthorizedPayment(req, id);
    if (["facility_manager", "leasing_manager"].includes(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Role lacks payments access" }, { status: 403 });
    }

    if (!pmt) {
      return NextResponse.json({ error: "Payment not found" }, { status: 404 });
    }

    // Retrieve occupant details
    const [occ] = await db
      .select({
        id: occupant.id,
        occupant_name: occupant.occupant_name,
        occupant_code: occupant.occupant_code,
        pan_number: occupant.pan_number,
        gst_number: occupant.gst_number,
      })
      .from(occupant)
      .where(eq(occupant.id, pmt.occupant_id));

    // Retrieve allocations with invoice details
    const allocations = await db
      .select({
        allocation_id: payment_allocation.id,
        amount_allocated_inr: payment_allocation.amount_allocated_inr,
        allocation_date: payment_allocation.allocation_date,
        invoice_id: invoice.id,
        invoice_number: invoice.invoice_number,
        invoice_date: invoice.invoice_date,
        gross_total: invoice.gross_total,
        amount_paid: invoice.amount_paid,
        balance_due: invoice.balance_due,
        status: invoice.status,
      })
      .from(payment_allocation)
      .innerJoin(invoice, eq(payment_allocation.invoice_id, invoice.id))
      .where(eq(payment_allocation.payment_id, id));

    return NextResponse.json({
      payment: pmt,
      occupant: occ || null,
      allocations,
    });
  } catch (err: any) {
    console.error("Get payment detail failed:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const body = await req.json();
    const { auth, pmt } = await findAuthorizedPayment(req, id);
    const ALLOWED_PAYMENT_WRITE = new Set([
      "owner", "org_admin", "owner_principal", "finance_manager", "finance_checker", "finance_controller", "finance", "super_admin",
    ]);
    if (!auth.isSuperAdmin && !ALLOWED_PAYMENT_WRITE.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Insufficient permissions to update payment" }, { status: 403 });
    }

    if (!pmt) {
      return NextResponse.json({ error: "Payment not found" }, { status: 404 });
    }

    if (pmt.payment_status === "reversed") {
      return NextResponse.json({ error: "Cannot modify a reversed payment." }, { status: 400 });
    }

    if (body.action === "reject_utr") {
      if (pmt.is_matched) {
        return NextResponse.json({ error: "Cannot reject an already reconciled/matched payment." }, { status: 400 });
      }
      const cleanNotes = (pmt.notes || "").replace(/\[PENDING_UTR_APPROVAL[^\]]*\]\s*/g, "").trim();
      const rejectTag = `[UTR_REJECTED by ${auth.userEmail || auth.userId}: ${String(body.reason || "Bank credit not found").slice(0, 140)}]`;
      const [rejected] = await db
        .update(payment)
        .set({
          payment_status: "reversed",
          is_matched: false,
          notes: `${rejectTag} ${cleanNotes}`.trim(),
          updated_at: new Date(),
          updated_by: auth.userId || null,
        })
        .where(eq(payment.id, id))
        .returning();

      try {
        await db
          .update(alertNotifications)
          .set({ isRead: true })
          .where(
            and(
              eq(alertNotifications.entityType, "payment"),
              eq(alertNotifications.entityId, id)
            )
          );
        const [occ] = await db
          .select({ occupant_name: occupant.occupant_name, email: occupant.email })
          .from(occupant)
          .where(eq(occupant.id, pmt.occupant_id))
          .limit(1);
        if (occ?.email) {
          await sendUtrConfirmationEmail({
            to: occ.email,
            tenantName: occ.occupant_name || "Tenant",
            paymentCode: pmt.payment_code,
            utrReference: pmt.payment_ref || pmt.payment_code,
            amountInr: Number(pmt.amount_inr || 0),
            verified: false,
            reasonOrNotes: String(body.reason || "Bank credit not matched"),
            portalUrl: `${getCanonicalAppUrl()}/portal/invoices`,
          });
        }
      } catch {}

      return NextResponse.json({
        success: true,
        message: "Bank transfer UTR proof rejected. Linked invoices remain unpaid.",
        payment: rejected,
      });
    }

    if (body.action === "approve_utr") {
      if (pmt.is_matched) {
        return NextResponse.json({ error: "Payment is already verified and matched." }, { status: 400 });
      }
      const todayIst = new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0];
      let targetInvIds: string[] = Array.isArray(body.invoice_ids) ? body.invoice_ids : [];
      if (targetInvIds.length === 0 && pmt.notes) {
        const match = pmt.notes.match(/invoices=(\[[^\]]*\])/);
        if (match) {
          try {
            const parsed = JSON.parse(match[1]);
            if (Array.isArray(parsed)) targetInvIds = parsed.map(String);
          } catch {}
        }
      }

      const approvalResult = await db.transaction(async (tx) => {
        const candidateInvoices = targetInvIds.length > 0
          ? await tx
              .select()
              .from(invoice)
              .where(
                and(
                  eq(invoice.org_id, pmt.org_id),
                  eq(invoice.occupant_id, pmt.occupant_id),
                  inArray(invoice.id, targetInvIds),
                  sql`${invoice.status} IN ('issued', 'partially_paid', 'overdue')`,
                  sql`CAST(${invoice.balance_due} AS numeric) > 0`
                )
              )
              .orderBy(asc(invoice.due_date), asc(invoice.created_at))
          : await tx
              .select()
              .from(invoice)
              .where(
                and(
                  eq(invoice.org_id, pmt.org_id),
                  eq(invoice.occupant_id, pmt.occupant_id),
                  sql`CAST(${invoice.balance_due} AS numeric) > 0`,
                  sql`${invoice.status} IN ('issued', 'partially_paid', 'overdue')`
                )
              )
              .orderBy(asc(invoice.due_date), asc(invoice.created_at));

        let remaining = Number(pmt.amount_inr || 0);
        const allocationsCreated: any[] = [];

        for (const inv of candidateInvoices) {
          if (remaining <= 0.005) break;
          const curBal = Number(inv.balance_due || 0);
          if (curBal <= 0) continue;

          const allocAmt = Math.round(Math.min(remaining, curBal) * 100) / 100;
          remaining = Math.round((remaining - allocAmt) * 100) / 100;

          const [allocRow] = await tx
            .insert(payment_allocation)
            .values({
              org_id: pmt.org_id,
              client_account_id: pmt.client_account_id,
              payment_id: pmt.id,
              invoice_id: inv.id,
              amount_allocated_inr: allocAmt.toFixed(2),
              allocation_date: todayIst,
              allocated_by: auth.userId || null,
              notes: `UTR verified & allocated by ${auth.userEmail || "Owner"}`,
              created_by: auth.userId || null,
              updated_by: auth.userId || null,
            })
            .returning();

          const newPaid = Math.round((Number(inv.amount_paid || 0) + allocAmt) * 100) / 100;
          const newBal = Math.max(0, Math.round((curBal - allocAmt) * 100) / 100);
          const newStatus = newBal <= 0.01 ? "paid" : "partially_paid";

          await tx
            .update(invoice)
            .set({
              amount_paid: newPaid.toFixed(2),
              balance_due: newBal.toFixed(2),
              status: newStatus,
              updated_at: new Date(),
            })
            .where(eq(invoice.id, inv.id));

          allocationsCreated.push({
            id: allocRow.id,
            invoice_id: inv.id,
            invoice_number: inv.invoice_number,
            amount_allocated_inr: allocAmt,
            new_balance_due: newBal,
            status: newStatus,
          });
        }

        const isFullyAllocated = remaining <= 0.01;
        const cleanNotes = (pmt.notes || "").replace(/\[PENDING_UTR_APPROVAL[^\]]*\]\s*/g, "").trim();
        const verifiedTag = `[UTR_VERIFIED by ${auth.userEmail || auth.userId} on ${todayIst}]`;

        const [updatedPmt] = await tx
          .update(payment)
          .set({
            is_matched: true,
            payment_status: isFullyAllocated ? "reconciled" : "received",
            notes: `${verifiedTag} ${cleanNotes}`.trim(),
            updated_at: new Date(),
            updated_by: auth.userId || null,
          })
          .where(eq(payment.id, id))
          .returning();

        return { updatedPmt, allocationsCreated, isFullyAllocated };
      });

      try {
        await db
          .update(alertNotifications)
          .set({ isRead: true })
          .where(
            and(
              eq(alertNotifications.entityType, "payment"),
              eq(alertNotifications.entityId, id)
            )
          );
        const [occ] = await db
          .select({ occupant_name: occupant.occupant_name, email: occupant.email })
          .from(occupant)
          .where(eq(occupant.id, pmt.occupant_id))
          .limit(1);
        if (occ?.email) {
          await sendUtrConfirmationEmail({
            to: occ.email,
            tenantName: occ.occupant_name || "Tenant",
            paymentCode: pmt.payment_code,
            utrReference: pmt.payment_ref || pmt.payment_code,
            amountInr: Number(pmt.amount_inr || 0),
            verified: true,
            portalUrl: `${getCanonicalAppUrl()}/portal/invoices`,
          });
        }
        const hbCfg = await getOrgHostBooksConfig(pmt.org_id);
        if (hbCfg.enabled && hbCfg.auto_sync && hbCfg.api_base_url) {
          const hbRes = await pushHostBooksEvent({
            orgId: pmt.org_id,
            eventType: "payment.verified",
            idempotencyKey: `officex:${pmt.org_id}:payment.verified:${pmt.id}`,
            forceCfg: hbCfg,
            payload: {
              payment_id: pmt.id,
              payment_code: pmt.payment_code,
              payment_date: pmt.payment_date,
              utr_reference: pmt.payment_ref,
              amount_inr: Number(pmt.amount_inr || 0),
              party_name: occ?.occupant_name || "Corporate Tenant",
              allocations: approvalResult.allocationsCreated,
            },
          });
          if (hbRes.sent) {
            await markHostBooksSynced(pmt.org_id, "paymentIds", [pmt.id]);
          }
        }
      } catch {}

      return NextResponse.json({
        success: true,
        message: "Bank transfer UTR verified and allocated to invoices.",
        payment: approvalResult.updatedPmt,
        allocations: approvalResult.allocationsCreated,
      });
    }

    if (pmt.is_matched) {
      return NextResponse.json({ error: "Cannot edit matched payment. Unallocate invoices first." }, { status: 400 });
    }

    const [updated] = await db
      .update(payment)
      .set({
        payment_date: body.payment_date || pmt.payment_date,
        amount_inr: body.amount_inr ? String(body.amount_inr) : pmt.amount_inr,
        payment_mode: body.payment_mode || pmt.payment_mode,
        payment_ref: body.payment_ref || pmt.payment_ref,
        notes: body.notes !== undefined ? body.notes : pmt.notes,
        cheque_number: body.cheque_number !== undefined ? body.cheque_number : pmt.cheque_number,
        updated_at: new Date(),
        updated_by: auth.userId,
      })
      .where(eq(payment.id, id))
      .returning();

    return NextResponse.json({ success: true, payment: updated });
  } catch (err: any) {
    console.error("Edit payment failed:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const { auth, pmt } = await findAuthorizedPayment(req, id);
    const ALLOWED_PAYMENT_DEL = new Set([
      "owner", "org_admin", "owner_principal", "finance_manager", "finance_checker", "finance_controller", "finance", "super_admin",
    ]);
    if (!auth.isSuperAdmin && !ALLOWED_PAYMENT_DEL.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Insufficient permissions to delete payment" }, { status: 403 });
    }

    if (!pmt) {
      return NextResponse.json({ error: "Payment not found" }, { status: 404 });
    }

    if (pmt.is_matched) {
      return NextResponse.json({ error: "Cannot delete matched payment. Unallocate invoices first." }, { status: 400 });
    }

    await db
      .update(payment)
      .set({
        deleted_at: new Date(),
        updated_at: new Date(),
        updated_by: auth.userId,
      })
      .where(eq(payment.id, id));

    return NextResponse.json({ success: true, message: "Payment soft-deleted successfully" });
  } catch (err: any) {
    console.error("Delete payment failed:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
