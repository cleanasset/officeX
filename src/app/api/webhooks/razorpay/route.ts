import crypto from "crypto";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { invoice, payment, payment_allocation } from "@/db/rent-roll-schema";
import { readOrgKv } from "@/lib/org-kv-store";
import { eq, and, sql } from "drizzle-orm";

/**
 * POST /api/webhooks/razorpay
 * Payment Architecture Option 2: Signed Razorpay webhook receiver for instant invoice settlement
 * (supports platform secret or per-org BYO Razorpay webhook secret).
 */
export async function POST(req: Request) {
  try {
    const rawBody = await req.text();
    const sig = req.headers.get("x-razorpay-signature") || "";
    if (!sig) {
      return NextResponse.json({ error: "Missing x-razorpay-signature" }, { status: 401 });
    }

    const parsed = JSON.parse(rawBody || "{}");
    const entity = parsed?.payload?.payment?.entity || {};
    const notes = entity?.notes || {};
    const orgId = typeof notes?.org_id === "string" ? notes.org_id : "";

    let webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET || process.env.RAZORPAY_KEY_SECRET || "";
    if (orgId) {
      const orgCfg = await readOrgKv<{ webhook_secret?: string } | null>("payment_gateway_config", orgId, null);
      if (orgCfg?.webhook_secret) webhookSecret = orgCfg.webhook_secret;
    }
    if (!webhookSecret) {
      return NextResponse.json({ error: "Webhook secret not configured" }, { status: 503 });
    }

    const expected = crypto.createHmac("sha256", webhookSecret).update(rawBody).digest("hex");
    if (expected.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig))) {
      return NextResponse.json({ error: "Invalid webhook signature" }, { status: 401 });
    }

    const eventType = String(parsed?.event || "");
    if (eventType !== "payment.captured" && eventType !== "order.paid") {
      return NextResponse.json({ ok: true, ignored: true, event: eventType });
    }

    const rzpPaymentId = String(entity?.id || "").trim();
    const invoiceId = typeof notes?.invoice_id === "string" ? notes.invoice_id : "";
    const amountInr = Math.round((Number(entity?.amount || 0) / 100) * 100) / 100;

    if (!rzpPaymentId || !invoiceId || amountInr <= 0) {
      return NextResponse.json({ ok: true, skipped: "Missing invoice_id or amount" });
    }

    // Idempotency check
    const [existingPmt] = await db
      .select({ id: payment.id })
      .from(payment)
      .where(and(eq(payment.payment_ref, rzpPaymentId), sql`${payment.deleted_at} IS NULL`))
      .limit(1);
    if (existingPmt) {
      return NextResponse.json({ ok: true, duplicate: true, payment_id: existingPmt.id });
    }

    const [inv] = await db.select().from(invoice).where(eq(invoice.id, invoiceId)).limit(1);
    if (!inv || !inv.org_id || !inv.occupant_id) {
      return NextResponse.json({ ok: true, skipped: "Invoice not found" });
    }
    const targetOrgId = inv.org_id;

    const paymentId = crypto.randomUUID();
    const today = new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);
    const paidBefore = Number(inv.amount_paid || 0);
    const balBefore = Number(inv.balance_due || 0);
    const applied = Math.min(amountInr, Math.max(0, balBefore));
    const newPaid = Math.round((paidBefore + applied) * 100) / 100;
    const newBal = Math.max(0, Math.round((balBefore - applied) * 100) / 100);

    await db.transaction(async (tx) => {
      await tx.insert(payment).values({
        id: paymentId,
        org_id: targetOrgId,
        client_account_id: inv.client_account_id || undefined,
        occupant_id: inv.occupant_id!,
        contract_id: inv.contract_id,
        payment_code: `RZP-${today.replace(/-/g, "")}-${crypto.randomInt(1000, 9999)}`,
        payment_date: today,
        amount_inr: amountInr.toFixed(2),
        payment_mode: "bank_transfer",
        payment_ref: rzpPaymentId,
        payment_status: "reconciled",
        is_matched: true,
        notes: `[RAZORPAY_WEBHOOK_CAPTURED] Order ${entity?.order_id || ""}`,
      });
      if (applied > 0) {
        await tx.insert(payment_allocation).values({
          org_id: targetOrgId,
          client_account_id: inv.client_account_id || undefined,
          payment_id: paymentId,
          invoice_id: inv.id,
          amount_allocated_inr: applied.toFixed(2),
          allocation_date: today,
        });
        await tx
          .update(invoice)
          .set({
            amount_paid: newPaid.toFixed(2),
            balance_due: newBal.toFixed(2),
            status: newBal <= 0.01 ? "paid" : "partially_paid",
            updated_at: new Date(),
          })
          .where(eq(invoice.id, inv.id));
      }
    });

    return NextResponse.json({ ok: true, payment_id: paymentId, settled: newBal <= 0.01 });
  } catch (err) {
    console.error("POST /api/webhooks/razorpay error:", err);
    return NextResponse.json({ error: "Webhook processing failed" }, { status: 500 });
  }
}
