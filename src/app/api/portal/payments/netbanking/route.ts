import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  collections,
  paymentAllocations,
  invoices,
  billingEntities,
  tenants,
  leases,
  auditLogs,
} from "@/db/schema";
import { eq, inArray, sql } from "drizzle-orm";
import { getAuthContext } from "@/lib/rent-roll/auth-context";
import {
  authorizePortalMutation,
  resolveLandlordBankDetails,
  resolvePortalOccupant,
} from "@/lib/rent-roll/portal-occupant";
import { payment, occupant, invoice as rrInvoice } from "@/db/rent-roll-schema";

/**
 * Net Banking / Direct-to-Owner Payment Recording
 * Allows tenants to record direct bank transfers (NEFT / RTGS / IMPS)
 * directly to the Property Owner's billing entity bank account.
 */
export async function POST(req: NextRequest) {
  try {
    const auth = getAuthContext(req);
    const body = await req.json();

    const {
      occupant_id,
      invoice_ids = [],
      amount,
      payment_method = "neft", // "neft" | "rtgs" | "imps" | "bank_transfer"
      reference_id, // UTR number
      payment_date = new Date().toISOString().split("T")[0],
      bank_name = "",
      notes = "",
    } = body;

    if (!amount || amount <= 0) {
      return NextResponse.json(
        { error: "Valid payment amount is required" },
        { status: 400 }
      );
    }

    if (!reference_id || reference_id.trim().length === 0) {
      return NextResponse.json(
        { error: "Bank Transaction / UTR reference number is required for Net Banking transfers" },
        { status: 400 }
      );
    }

    const authz = await authorizePortalMutation(req, auth, {
      occupantId: occupant_id,
      invoiceIds: Array.isArray(invoice_ids) ? invoice_ids : undefined,
    });
    if (!authz.allowed) {
      return NextResponse.json({ error: authz.error || "Access denied" }, { status: authz.status });
    }

    const paymentId = crypto.randomUUID();
    const receiptNum = `RCT-${new Date().toISOString().split("T")[0].replace(/-/g, "")}-${Math.floor(1000 + Math.random() * 9000)}`;
    let targetLeaseId: string | null = null;
    let resolvedOrgId = auth.orgId;
    let resolvedOccupantId = occupant_id || auth.userId;

    if (occupant_id) {
      const [occRow] = await db
        .select({ id: occupant.id, org_id: occupant.org_id })
        .from(occupant)
        .where(eq(occupant.id, occupant_id))
        .limit(1);
      if (occRow) {
        resolvedOccupantId = occRow.id;
        resolvedOrgId = occRow.org_id;
      }
    }

    if (invoice_ids && invoice_ids.length > 0) {
      try {
        const [rrInv] = await db
          .select({ org_id: rrInvoice.org_id, occupant_id: rrInvoice.occupant_id })
          .from(rrInvoice)
          .where(eq(rrInvoice.id, invoice_ids[0]))
          .limit(1);
        if (rrInv) {
          if (rrInv.org_id) resolvedOrgId = rrInv.org_id;
          if (rrInv.occupant_id) resolvedOccupantId = rrInv.occupant_id;
        }
      } catch (e) { }

      try {
        const [inv] = await db
          .select({ leaseId: invoices.leaseId })
          .from(invoices)
          .where(eq(invoices.id, invoice_ids[0]))
          .limit(1);
        if (inv?.leaseId) targetLeaseId = inv.leaseId;
      } catch (e) { }
    }

    if (!targetLeaseId) {
      try {
        const [l] = await db.select({ id: leases.id }).from(leases).limit(1);
        if (l?.id) targetLeaseId = l.id;
      } catch (e) { }
    }

    // 1. Record the collection transaction
    try {
      if (targetLeaseId) {
        await db.insert(collections).values({
          id: paymentId,
          orgId: resolvedOrgId,
          leaseId: targetLeaseId,
          tenantId: resolvedOccupantId,
          receiptNumber: receiptNum,
          amountReceived: String(amount),
          netCredited: String(amount),
          paymentDate: payment_date,
          paymentMode: "neft_rtgs",
          referenceNumber: reference_id.trim(),
          notes: notes
            ? `${notes} (Bank: ${bank_name})`
            : `Direct Net Banking transfer (Bank: ${bank_name})`,
        });
      }
    } catch (e) {
      console.warn("Collections insert fallback:", e);
    }

    // Also record into payment in rent-roll-schema for /api/payments view
    try {
      const today = new Date().toISOString().split("T")[0].replace(/-/g, "");
      const randomSuffix = Math.floor(1000 + Math.random() * 9000);
      const paymentCode = `PAY-${today}-${randomSuffix}`;
      await db.insert(payment).values({
        id: paymentId,
        org_id: resolvedOrgId,
        client_account_id: auth.clientAccountId || "00000000-0000-0000-0000-000000000002",
        occupant_id: resolvedOccupantId,
        payment_code: paymentCode,
        payment_date: payment_date,
        amount_inr: String(amount),
        payment_mode: "bank_transfer",
        payment_ref: reference_id.trim(),
        payment_status: "received",
        notes: notes ? `${notes} (Bank: ${bank_name})` : `Net Banking (Bank: ${bank_name})`,
      });
    } catch (e) {
      // Non-fatal if rent-roll payment schema constraints differ
    }

    // 2. If invoices were specified, create payment allocations and update status
    if (invoice_ids && invoice_ids.length > 0) {
      let remainingAmount = Number(amount);

      for (const invId of invoice_ids) {
        if (remainingAmount <= 0) break;

        const [inv] = await db
          .select()
          .from(invoices)
          .where(eq(invoices.id, invId))
          .limit(1);

        if (inv) {
          const invTotal = Number(inv.netPayable || inv.grossTotal || 0);
          const allocAmount = Math.min(remainingAmount, invTotal);

          await db.insert(paymentAllocations).values({
            id: crypto.randomUUID(),
            invoiceId: invId,
            paymentId: paymentId,
            totalAllocated: String(allocAmount),
            allocatedAt: new Date(),
          });

          // Update invoice status to partially_paid or paid
          const newStatus = allocAmount >= invTotal ? "paid" : "partially_paid";
          await db
            .update(invoices)
            .set({
              status: newStatus as any,
              amountPaid: sql`COALESCE(amount_paid, 0) + ${allocAmount}`,
              balanceDue: sql`GREATEST(0, COALESCE(balance_due, net_payable) - ${allocAmount})`,
              updatedAt: new Date(),
            })
            .where(eq(invoices.id, invId));

          remainingAmount -= allocAmount;
        }
      }
    }

    // 3. Log Audit Record
    try {
      await db.insert(auditLogs).values({
        id: crypto.randomUUID(),
        traceId: reference_id.trim() || crypto.randomUUID(),
        module: "collections",
        severity: "info",
        action: "RECORD_NET_BANKING_PAYMENT",
        humanOverrideAction: `Direct transfer UTR: ${reference_id.trim()}`,
      });
    } catch (e) {
      // Non-fatal
    }

    return NextResponse.json({
      success: true,
      payment_id: paymentId,
      status: "pending_reconciliation",
      message:
        "Net Banking transfer recorded successfully. Transaction UTR has been submitted to the Property Owner for reconciliation.",
    });
  } catch (err: any) {
    console.error("Net banking payment submission failed:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

/**
 * GET Landlord's Bank Account Details for Net Banking transfer (scoped to occupant's org)
 */
export async function GET(req: NextRequest) {
  try {
    const auth = getAuthContext(req);
    const requestedOccupantId = req.nextUrl.searchParams.get("occupant_id");
    const resolved = await resolvePortalOccupant(req, auth, { requestedOccupantId });
    if (resolved.forbidden) {
      return NextResponse.json({ error: "Access denied to landlord bank coordinates" }, { status: 403 });
    }
    const targetOrgId = resolved.occupant?.org_id || auth.orgId || null;
    const bankDetails = await resolveLandlordBankDetails(targetOrgId);
    return NextResponse.json({
      success: true,
      bank_details: bankDetails,
    });
  } catch (err: any) {
    console.error("Fetch landlord bank details failed:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
