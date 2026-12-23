import crypto from "crypto";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { invoice, occupant, payment, payment_allocation } from "@/db/rent-roll-schema";
import { readOrgKv } from "@/lib/org-kv-store";
import { eq, and, sql, asc } from "drizzle-orm";

/**
 * POST /api/webhooks/bank-cms
 * Payment Architecture Option 3: HDFC / ICICI Smart Virtual Account (VAN) webhook receiver.
 * Verifies HMAC-SHA256 `x-cms-signature`, resolves tenant by VAN, prevents duplicate UTRs,
 * and auto-allocates oldest open issued invoices FIFO at ₹0 gateway fee.
 */
export async function POST(req: Request) {
  try {
    const rawBody = await req.text();
    const sig = req.headers.get("x-cms-signature") || "";
    const body = JSON.parse(rawBody || "{}");
    const orgId = String(body.org_id || "").trim();
    const van = String(body.virtual_account_number || body.van || "").trim().toUpperCase();
    const utr = String(body.utr || body.reference_id || "").trim();
    const amountInr = Math.round(Number(body.amount || 0) * 100) / 100;

    if (!orgId || !van || !utr || !Number.isFinite(amountInr) || amountInr <= 0) {
      return NextResponse.json({ error: "org_id, virtual_account_number, utr, and positive amount required" }, { status: 400 });
    }

    const cmsConfig = await readOrgKv<{ webhook_secret?: string; vans?: Record<string, string> } | null>(
      "bank_cms_config",
      orgId,
      null
    );
    const secret = cmsConfig?.webhook_secret || process.env.BANK_CMS_WEBHOOK_SECRET || "";
    if (!secret) {
      return NextResponse.json({ error: "Bank CMS webhook secret not configured" }, { status: 503 });
    }
    const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
    if (!sig || expected.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig))) {
      return NextResponse.json({ error: "Invalid CMS webhook signature" }, { status: 401 });
    }

    // Duplicate UTR idempotency
    const [dup] = await db
      .select({ id: payment.id })
      .from(payment)
      .where(and(eq(payment.org_id, orgId), eq(payment.payment_ref, utr), sql`${payment.deleted_at} IS NULL`))
      .limit(1);
    if (dup) {
      return NextResponse.json({ ok: true, duplicate: true, payment_id: dup.id });
    }

    const mappedOccupantId = cmsConfig?.vans?.[van];
    let occRow: { id: string; client_account_id: string | null } | undefined;
    if (mappedOccupantId) {
      const [found] = await db
        .select({ id: occupant.id, client_account_id: occupant.client_account_id })
        .from(occupant)
        .where(and(eq(occupant.id, mappedOccupantId), eq(occupant.org_id, orgId)))
        .limit(1);
      occRow = found;
    }
    if (!occRow) {
      return NextResponse.json({ error: "Unknown Virtual Account Number for organization" }, { status: 404 });
    }

    const today = String(body.value_date || new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10)).slice(0, 10);
    const paymentId = crypto.randomUUID();
    let remaining = amountInr;
    const allocatedIds: string[] = [];

    await db.transaction(async (tx) => {
      await tx.insert(payment).values({
        id: paymentId,
        org_id: orgId,
        client_account_id: occRow!.client_account_id,
        occupant_id: occRow!.id,
        payment_code: `CMS-${today.replace(/-/g, "")}-${crypto.randomInt(1000, 9999)}`,
        payment_date: today,
        amount_inr: amountInr.toFixed(2),
        payment_mode: "bank_transfer",
        payment_ref: utr,
        payment_status: "reconciled",
        is_matched: true,
        notes: `[BANK_CMS_VAN:${van}] Auto-reconciled NEFT/RTGS credit`,
      });

      const openInvs = await tx
        .select()
        .from(invoice)
        .where(
          and(
            eq(invoice.org_id, orgId),
            eq(invoice.occupant_id, occRow!.id),
            sql`${invoice.status} IN ('issued', 'partially_paid', 'overdue')`,
            sql`CAST(${invoice.balance_due} AS numeric) > 0`
          )
        )
        .orderBy(asc(invoice.due_date), asc(invoice.invoice_date));

      for (const inv of openInvs) {
        if (remaining <= 0.01) break;
        const bal = Number(inv.balance_due || 0);
        const take = Math.min(remaining, bal);
        if (take <= 0) continue;
        remaining = Math.round((remaining - take) * 100) / 100;
        const newBal = Math.max(0, Math.round((bal - take) * 100) / 100);
        const newPaid = Math.round((Number(inv.amount_paid || 0) + take) * 100) / 100;
        await tx.insert(payment_allocation).values({
          org_id: orgId,
          client_account_id: inv.client_account_id || undefined,
          payment_id: paymentId,
          invoice_id: inv.id,
          amount_allocated_inr: take.toFixed(2),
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
        allocatedIds.push(inv.id);
      }
    });

    return NextResponse.json({
      ok: true,
      payment_id: paymentId,
      allocated_invoice_ids: allocatedIds,
      unallocated_residual: remaining,
    });
  } catch (err) {
    console.error("POST /api/webhooks/bank-cms error:", err);
    return NextResponse.json({ error: "CMS webhook processing failed" }, { status: 500 });
  }
}
