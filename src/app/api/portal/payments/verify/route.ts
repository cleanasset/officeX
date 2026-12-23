import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import Razorpay from "razorpay";
import { db } from "@/db";
import {
  payment,
  payment_allocation,
  invoice,
} from "@/db/rent-roll-schema";
import { getAuthContext } from "@/lib/rent-roll/auth-context";
import { authorizePortalMutation } from "@/lib/rent-roll/portal-occupant";
import { timingSafeEqualStr } from "@/lib/password-utils";
import { validateCsrf } from "@/lib/csrf";
import { eq, and, asc, inArray, isNull, sql } from "drizzle-orm";

function getTodayYmdIst(): string {
  return new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0];
}

export async function POST(req: NextRequest) {
  try {
    const csrf = validateCsrf(req);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed" }, { status: 403 });
    }
    const auth = getAuthContext(req);
    if (!auth.isAuthenticated) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const body = await req.json();
    const {
      razorpay_payment_id,
      razorpay_order_id,
      order_id,
      razorpay_signature,
      invoice_ids,
      amount_inr,
      occupant_id,
      payment_mode = "online",
    } = body;

    const resolvedOrderId = String(razorpay_order_id || order_id || "").trim();
    const resolvedPaymentId = String(razorpay_payment_id || "").trim();
    const resolvedSignature = String(razorpay_signature || "").trim();

    if (!invoice_ids || !Array.isArray(invoice_ids) || !invoice_ids.length) {
      return NextResponse.json({ error: "No target invoices provided" }, { status: 400 });
    }
    if (
      !resolvedOrderId ||
      !resolvedPaymentId ||
      !resolvedSignature ||
      resolvedPaymentId.startsWith("DEMO_PAY_") ||
      resolvedPaymentId.startsWith("pay_portal_")
    ) {
      return NextResponse.json(
        { error: "Valid Razorpay order, payment ID, and signature are required. Direct bank wires must be submitted via /api/portal/payments/netbanking." },
        { status: 400 }
      );
    }

    const keyId = process.env.RAZORPAY_KEY_ID || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    if (!keyId || !keySecret) {
      return NextResponse.json(
        { error: "Razorpay credentials are not configured on the server." },
        { status: 500 }
      );
    }

    // Verify HMAC-SHA256 signature
    const expectedSignature = crypto
      .createHmac("sha256", keySecret)
      .update(`${resolvedOrderId}|${resolvedPaymentId}`)
      .digest("hex");

    if (!timingSafeEqualStr(expectedSignature, resolvedSignature)) {
      return NextResponse.json(
        { error: "Razorpay signature verification failed." },
        { status: 400 }
      );
    }

    const authz = await authorizePortalMutation(req, auth, {
      occupantId: occupant_id,
      invoiceIds: invoice_ids,
    });
    if (!authz.allowed) {
      return NextResponse.json({ error: authz.error || "Access denied" }, { status: authz.status });
    }

    // Verify captured/authorized state and exact paid amount directly from Razorpay API
    const razorpay = new Razorpay({ key_id: keyId, key_secret: keySecret });
    let rzpPayment: any;
    try {
      rzpPayment = await razorpay.payments.fetch(resolvedPaymentId);
    } catch (fetchErr: any) {
      return NextResponse.json(
        { error: fetchErr?.error?.description || fetchErr?.message || "Unable to verify payment status with Razorpay." },
        { status: 400 }
      );
    }

    if (!rzpPayment || rzpPayment.order_id !== resolvedOrderId) {
      return NextResponse.json(
        { error: "Razorpay payment does not match the specified order." },
        { status: 400 }
      );
    }
    if (!["captured", "authorized"].includes(String(rzpPayment.status || "").toLowerCase())) {
      return NextResponse.json(
        { error: `Razorpay payment is in '${rzpPayment.status}' state and not settled.` },
        { status: 400 }
      );
    }
    if (String(rzpPayment.currency || "").toUpperCase() !== "INR") {
      return NextResponse.json(
        { error: `Invalid payment currency '${rzpPayment.currency}'. Only INR payments are accepted.` },
        { status: 400 }
      );
    }

    const verifiedAmountInr = Math.round(Number(rzpPayment.amount || 0)) / 100;
    if (!Number.isFinite(verifiedAmountInr) || verifiedAmountInr <= 0) {
      return NextResponse.json({ error: "Verified Razorpay amount is invalid." }, { status: 400 });
    }
    if (amount_inr !== undefined && Math.abs(Number(amount_inr) - verifiedAmountInr) > 1) {
      return NextResponse.json(
        { error: "Payment amount mismatch detected against Razorpay record." },
        { status: 400 }
      );
    }

    // Idempotency guard: prevent replay of already-recorded Razorpay payment ID
    const [existingPayment] = await db
      .select({ id: payment.id, payment_code: payment.payment_code })
      .from(payment)
      .where(and(eq(payment.payment_ref, resolvedPaymentId), isNull(payment.deleted_at)))
      .limit(1);

    if (existingPayment) {
      return NextResponse.json(
        { error: `Payment ${resolvedPaymentId} has already been verified and allocated (${existingPayment.payment_code}).` },
        { status: 409 }
      );
    }

    // 1. Fetch invoices to allocate to (exclude draft/cancelled/written_off; sorted by due_date ascending)
    const targetInvoices = await db
      .select()
      .from(invoice)
      .where(
        and(
          inArray(invoice.id, invoice_ids),
          sql`${invoice.status} NOT IN ('draft', 'cancelled', 'written_off')`
        )
      )
      .orderBy(asc(invoice.due_date));

    if (!targetInvoices.length) {
      return NextResponse.json({ error: "No payable target invoices found" }, { status: 404 });
    }

    // Bind Razorpay order notes to target occupant/invoice(s) when present (prevents cross-invoice replay)
    const rzpNotes = (rzpPayment as any)?.notes;
    if (rzpNotes && typeof rzpNotes === "object") {
      if (rzpNotes.invoice_id && !invoice_ids.includes(String(rzpNotes.invoice_id))) {
        return NextResponse.json(
          { error: "Razorpay order does not match the specified invoice." },
          { status: 400 }
        );
      }
      if (rzpNotes.invoice_ids) {
        const allowedSet = new Set(
          String(rzpNotes.invoice_ids)
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        );
        if (allowedSet.size > 0 && invoice_ids.some((id: string) => !allowedSet.has(String(id)))) {
          return NextResponse.json(
            { error: "Razorpay order does not cover the specified invoice(s)." },
            { status: 400 }
          );
        }
      }
      if (rzpNotes.occupant_id && String(rzpNotes.occupant_id) !== String(authz.occupantId || occupant_id || "")) {
        return NextResponse.json(
          { error: "Razorpay order does not match the specified occupant." },
          { status: 400 }
        );
      }
    }

    // Financial Safety Guard: Prevent double-settlement if invoice is already ₹0
    const totalDue = targetInvoices.reduce((sum, inv) => sum + Math.max(0, Number(inv.balance_due) || 0), 0);
    if (totalDue <= 0) {
      return NextResponse.json(
        { error: "Selected invoice is already fully settled (Balance due is ₹0.00). Double payment prevented." },
        { status: 400 }
      );
    }

    const firstInv = targetInvoices[0];
    const resolvedOccupantId = occupant_id || authz.occupantId || firstInv.occupant_id;
    const todayIst = getTodayYmdIst();
    const paymentCode = `PAY-${todayIst.replace(/-/g, "")}-${crypto.randomInt(1000, 9999)}`;
    const validModes = ["bank_transfer", "cheque", "upi", "cash", "credit", "other"] as const;
    type PaymentChannel = (typeof validModes)[number];
    const rzpMethod = String(rzpPayment.method || payment_mode || "").toLowerCase();
    const actualPaymentMode: PaymentChannel =
      rzpMethod === "upi" || payment_mode === "upi"
        ? "upi"
        : rzpMethod === "netbanking" || rzpMethod === "card" || payment_mode === "online"
        ? "credit"
        : validModes.includes(payment_mode as PaymentChannel)
        ? (payment_mode as PaymentChannel)
        : "credit";

    const txResult = await db.transaction(async (tx) => {
      const [newPayment] = await tx
        .insert(payment)
        .values({
          org_id: firstInv.org_id || auth.orgId,
          client_account_id: firstInv.client_account_id,
          occupant_id: resolvedOccupantId!,
          contract_id: firstInv.contract_id,
          payment_code: paymentCode,
          payment_date: todayIst,
          payment_mode: actualPaymentMode,
          amount_inr: verifiedAmountInr.toFixed(2),
          payment_ref: resolvedPaymentId,
          payment_status: "received",
          is_matched: true,
          notes: `Razorpay Verified (${rzpMethod || "gateway"} | Order: ${resolvedOrderId} | Ref: ${resolvedPaymentId})`,
        })
        .returning();

      let remainingToAllocate = verifiedAmountInr;
      const allocationsResult: any[] = [];

      for (const inv of targetInvoices) {
        if (remainingToAllocate <= 0.005) break;

        const currentBalance = Number(inv.balance_due) || 0;
        if (currentBalance <= 0) continue;

        const allocAmount = Math.round(Math.min(remainingToAllocate, currentBalance) * 100) / 100;
        remainingToAllocate = Math.round((remainingToAllocate - allocAmount) * 100) / 100;

        const [newAlloc] = await tx
          .insert(payment_allocation)
          .values({
            org_id: firstInv.org_id || auth.orgId,
            client_account_id: firstInv.client_account_id,
            payment_id: newPayment.id,
            invoice_id: inv.id,
            amount_allocated_inr: allocAmount.toFixed(2),
            allocation_date: todayIst,
            notes: `Razorpay verified auto-allocation from ${paymentCode}`,
          })
          .returning();

        const newAmountPaid = Math.round(((Number(inv.amount_paid) || 0) + allocAmount) * 100) / 100;
        const newBalanceDue = Math.max(0, Math.round((currentBalance - allocAmount) * 100) / 100);
        const newStatus = newBalanceDue <= 0.01 ? "paid" : "partially_paid";

        await tx
          .update(invoice)
          .set({
            amount_paid: newAmountPaid.toFixed(2),
            balance_due: newBalanceDue.toFixed(2),
            status: newStatus,
            updated_at: new Date(),
          })
          .where(eq(invoice.id, inv.id));

        allocationsResult.push({
          allocation_id: newAlloc.id,
          invoice_id: inv.id,
          invoice_number: inv.invoice_number,
          amount_allocated_inr: allocAmount,
          new_balance_due: newBalanceDue,
          status: newStatus,
        });
      }

      if (remainingToAllocate <= 0.01) {
        await tx
          .update(payment)
          .set({ payment_status: "reconciled", updated_at: new Date() })
          .where(eq(payment.id, newPayment.id));
      }

      return { newPayment, allocationsResult, remainingToAllocate };
    });

    return NextResponse.json({
      success: true,
      message: "Razorpay payment verified and allocated",
      payment: txResult.newPayment,
      allocations: txResult.allocationsResult,
      total_allocated_inr: Math.round((verifiedAmountInr - txResult.remainingToAllocate) * 100) / 100,
      unallocated_inr: Math.max(0, txResult.remainingToAllocate),
    });
  } catch (err: any) {
    console.error("POST /api/portal/payments/verify error:", err);
    return NextResponse.json({ error: err?.message || "Internal server error" }, { status: 500 });
  }
}
