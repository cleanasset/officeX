import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { invoice, dispute, occupant, contract, space, building } from "@/db/rent-roll-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_FINANCIAL_READ_ROLES, RR_FINANCIAL_MAKER_WRITE_ROLES } from "@/lib/rent-roll/permissions";
import { isTenantAuthorizedForOccupant } from "@/lib/rent-roll/portal-occupant";
import { resolveWorkspaceDelegationScope, resolveScopedAccessTargets } from "@/lib/rent-roll/delegation-access";
import { notifyPartiesOnDisputeRaised, notifyOnDisputeUpdated } from "@/lib/rent-roll/dispute-notifications";
import { eq, and, desc, inArray, or, sql } from "drizzle-orm";

export async function POST(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (auth.role === "auditor") {
      return NextResponse.json({ error: "Forbidden: Auditors have read-only access" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const body = await req.json();

    const invoiceId = body.invoice_id;
    const disputeType = body.dispute_type || "incorrect_amount";
    const disputeReason = body.dispute_reason;
    const occupantResponse = body.occupant_response || null;

    if (!invoiceId || !disputeReason) {
      return NextResponse.json(
        { error: "invoice_id and dispute_reason are required" },
        { status: 400 }
      );
    }

    const [inv] = await db
      .select()
      .from(invoice)
      .where(
        and(
          eq(invoice.id, invoiceId),
          auth.isSuperAdmin
            ? sql`1=1`
            : scope.authorizedOrgIds.length > 0
              ? inArray(invoice.org_id, scope.authorizedOrgIds)
              : eq(invoice.org_id, auth.orgId)
        )
      );

    if (!inv) {
      return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
    }
    if (auth.role === "occupant" || auth.role === "tenant") {
      if (!inv.occupant_id) {
        return NextResponse.json({ error: "Forbidden: Invoice access denied" }, { status: 403 });
      }
      const [occRow] = await db
        .select()
        .from(occupant)
        .where(eq(occupant.id, inv.occupant_id))
        .limit(1);
      if (!occRow || !isTenantAuthorizedForOccupant(req, auth, occRow)) {
        return NextResponse.json({ error: "Forbidden: You can only dispute your own invoices" }, { status: 403 });
      }
    } else if (!auth.isSuperAdmin && scope.hasDelegatedAccess && !(scope.ownOrgId && inv.org_id === scope.ownOrgId)) {
      const accessible = await resolveScopedAccessTargets(scope, false);
      const allowed = inv.contract_id
        ? accessible.contractIds.has(inv.contract_id)
        : Boolean(inv.property_id && accessible.propertyIds.has(inv.property_id));
      if (!allowed) {
        return NextResponse.json({ error: "Forbidden: Invoice access denied" }, { status: 403 });
      }
    }

    const counter = Math.floor(1000 + Math.random() * 9000);
    const disputeCode = `DISP-${new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10).replace(/-/g, "")}-${counter}`;

    const [newDispute] = await db
      .insert(dispute)
      .values({
        org_id: inv.org_id || auth.orgId,
        client_account_id: inv.client_account_id,
        invoice_id: inv.id,
        contract_id: inv.contract_id || null,
        occupant_id: inv.occupant_id || null,
        dispute_code: disputeCode,
        dispute_type: disputeType,
        dispute_reason: disputeReason,
        occupant_response: occupantResponse,
        dispute_status: "open",
        created_by: auth.userId,
        updated_by: auth.userId,
      })
      .returning();

    // Update invoice status to disputed
    await db
      .update(invoice)
      .set({
        status: "disputed",
        updated_at: new Date(),
      })
      .where(eq(invoice.id, inv.id));

    await notifyPartiesOnDisputeRaised({
      disputeRow: {
        id: newDispute.id,
        org_id: newDispute.org_id,
        dispute_code: newDispute.dispute_code,
        dispute_type: newDispute.dispute_type,
        dispute_reason: newDispute.dispute_reason,
        invoice_id: newDispute.invoice_id,
        contract_id: newDispute.contract_id,
        occupant_id: newDispute.occupant_id,
      },
      invoiceRow: {
        id: inv.id,
        org_id: inv.org_id,
        invoice_number: inv.invoice_number,
        gross_total: inv.gross_total,
        property_id: inv.property_id,
        contract_id: inv.contract_id,
        occupant_id: inv.occupant_id,
      },
      description: disputeReason,
    });

    return NextResponse.json({
      success: true,
      message: "Dispute registered and alert dispatched",
      dispute: newDispute,
    });
  } catch (err: any) {
    console.error("Dispute error:", err);
    return NextResponse.json({ error: err.message || "Failed to record dispute" }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!hasAllowedRole(auth, RR_FINANCIAL_READ_ROLES)) {
      return NextResponse.json({ error: "Forbidden: Tenants cannot view organization disputes" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const accessible = !auth.isSuperAdmin && scope.hasDelegatedAccess ? await resolveScopedAccessTargets(scope, false) : null;
    const { searchParams } = new URL(req.url);
    const invoiceId = searchParams.get("invoice_id");
    const status = searchParams.get("status");
    const propertyId = searchParams.get("property_id");

    const conditions = [
      auth.isSuperAdmin
        ? sql`1=1`
        : scope.authorizedOrgIds.length > 0
          ? inArray(dispute.org_id, scope.authorizedOrgIds)
          : eq(dispute.org_id, auth.orgId),
    ];
    if (invoiceId) {
      conditions.push(eq(dispute.invoice_id, invoiceId));
    }
    if (status && status !== "all") {
      conditions.push(eq(dispute.dispute_status, status as any));
    }
    if (propertyId && propertyId !== "all") {
      conditions.push(
        or(eq(invoice.property_id, propertyId), eq(building.property_id, propertyId))!
      );
    }

    const rawList = await db
      .select({
        id: dispute.id,
        org_id: dispute.org_id,
        contract_id: dispute.contract_id,
        occupant_id: dispute.occupant_id,
        dispute_code: dispute.dispute_code,
        dispute_type: dispute.dispute_type,
        dispute_reason: dispute.dispute_reason,
        occupant_response: dispute.occupant_response,
        dispute_status: dispute.dispute_status,
        resolution: dispute.resolution,
        resolved_at: dispute.resolved_at,
        created_at: dispute.created_at,
        invoice_id: dispute.invoice_id,
        invoice_number: invoice.invoice_number,
        invoice_gross_total: invoice.gross_total,
        invoice_balance_due: invoice.balance_due,
        invoice_due_date: invoice.due_date,
        invoice_status: invoice.status,
        occupant_name: occupant.occupant_name,
      })
      .from(dispute)
      .leftJoin(invoice, eq(dispute.invoice_id, invoice.id))
      .leftJoin(contract, eq(invoice.contract_id, contract.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(occupant, eq(dispute.occupant_id, occupant.id))
      .where(and(...conditions))
      .orderBy(desc(dispute.created_at));

    const list = accessible
      ? rawList.filter((d) => {
          if (scope.ownOrgId && d.org_id === scope.ownOrgId) return true;
          if (d.contract_id && accessible.contractIds.has(d.contract_id)) return true;
          return Boolean(d.occupant_id && accessible.occupantIds.has(d.occupant_id));
        })
      : rawList;

    return NextResponse.json({ success: true, count: list.length, data: list, disputes: list });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Failed to list disputes" }, { status: 500 });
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
    if (!hasAllowedRole(auth, RR_FINANCIAL_MAKER_WRITE_ROLES)) {
      return NextResponse.json(
        { error: "Forbidden: Only Landlord / Finance / Authorized Manager can resolve or close billing disputes" },
        { status: 403 }
      );
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const body = await req.json();

    const { id, dispute_status, resolution, issue_credit_note } = body;
    if (!id || !dispute_status) {
      return NextResponse.json(
        { error: "id and dispute_status are required" },
        { status: 400 }
      );
    }

    const [existing] = await db
      .select()
      .from(dispute)
      .where(
        and(
          eq(dispute.id, id),
          auth.isSuperAdmin
            ? sql`1=1`
            : scope.authorizedOrgIds.length > 0
              ? inArray(dispute.org_id, scope.authorizedOrgIds)
              : eq(dispute.org_id, auth.orgId)
        )
      );

    if (!existing) {
      return NextResponse.json({ error: "Dispute not found" }, { status: 404 });
    }
    if (!auth.isSuperAdmin && scope.hasDelegatedAccess && !(scope.ownOrgId && existing.org_id === scope.ownOrgId)) {
      const accessible = await resolveScopedAccessTargets(scope, false);
      const allowed =
        (existing.contract_id && accessible.contractIds.has(existing.contract_id)) ||
        (existing.occupant_id && accessible.occupantIds.has(existing.occupant_id));
      if (!allowed) {
        return NextResponse.json({ error: "Forbidden: Dispute access denied" }, { status: 403 });
      }
    }

    const [updated] = await db
      .update(dispute)
      .set({
        dispute_status: dispute_status as any,
        resolution: resolution || existing.resolution,
        resolved_at: dispute_status === "resolved" || dispute_status === "rejected" ? new Date() : existing.resolved_at,
        resolved_by: dispute_status === "resolved" || dispute_status === "rejected" ? auth.userId : existing.resolved_by,
        updated_at: new Date(),
        updated_by: auth.userId,
      })
      .where(eq(dispute.id, id))
      .returning();

    // If dispute is resolved or rejected, restore accurate underlying invoice status (never fake 'paid' with zero payment or 'cancelled' without a Credit Note)
    const [invRow] = await db
      .select({
        invoice_number: invoice.invoice_number,
        amount_paid: invoice.amount_paid,
        balance_due: invoice.balance_due,
        due_date: invoice.due_date,
      })
      .from(invoice)
      .where(eq(invoice.id, existing.invoice_id))
      .limit(1);

    if (dispute_status === "resolved" || dispute_status === "rejected") {
      const paidAmt = parseFloat(invRow?.amount_paid || "0");
      const balDue = parseFloat(invRow?.balance_due || "0");
      const todayIst = new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0];
      const isPastDue = Boolean(invRow?.due_date && String(invRow.due_date).slice(0, 10) < todayIst);
      const nextInvStatus =
        balDue <= 0.01 && paidAmt > 0
          ? "paid"
          : paidAmt > 0
            ? "partially_paid"
            : isPastDue
              ? "overdue"
              : "issued";
      await db
        .update(invoice)
        .set({
          status: nextInvStatus,
          updated_at: new Date(),
        })
        .where(eq(invoice.id, existing.invoice_id));
    }

    await notifyOnDisputeUpdated({
      disputeId: updated.id,
      disputeCode: updated.dispute_code,
      invoiceNumber: invRow?.invoice_number || "Tax Invoice",
      occupantId: updated.occupant_id,
      newStatus: dispute_status,
      resolution: updated.resolution,
    });

    return NextResponse.json({
      success: true,
      message: `Dispute marked as ${dispute_status}`,
      dispute: updated,
    });
  } catch (err: any) {
    console.error("Dispute update error:", err);
    return NextResponse.json({ error: err.message || "Failed to update dispute" }, { status: 500 });
  }
}
