import { NextRequest, NextResponse } from "next/server";
import Razorpay from "razorpay";
import { db } from "@/db";
import { invoice } from "@/db/rent-roll-schema";
import { getAuthContext } from "@/lib/rent-roll/auth-context";
import { authorizePortalMutation } from "@/lib/rent-roll/portal-occupant";
import { validateCsrf } from "@/lib/csrf";
import { inArray } from "drizzle-orm";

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
    const { invoice_ids, pay_amount_inr, occupant_id } = body;

    if (!invoice_ids || !Array.isArray(invoice_ids) || invoice_ids.length === 0) {
      return NextResponse.json({ error: "No invoices selected for payment" }, { status: 400 });
    }

    const authz = await authorizePortalMutation(req, auth, {
      occupantId: occupant_id,
      invoiceIds: invoice_ids,
    });
    if (!authz.allowed) {
      return NextResponse.json({ error: authz.error || "Access denied" }, { status: authz.status });
    }

    // 1. Fetch invoices
    const selectedInvoices = await db
      .select()
      .from(invoice)
      .where(inArray(invoice.id, invoice_ids));

    if (!selectedInvoices.length) {
      return NextResponse.json({ error: "Selected invoices not found" }, { status: 404 });
    }

    // Calculate sum of balance due
    const totalBalance = selectedInvoices.reduce(
      (sum, inv) => sum + Math.max(0, Number(inv.balance_due) || 0),
      0
    );
    if (totalBalance <= 0) {
      return NextResponse.json(
        { error: "Selected invoices have zero balance due." },
        { status: 400 }
      );
    }

    // Determine payment amount (default to full selected balance or custom amount, min ₹1,000 for partial)
    let finalAmount = totalBalance;
    if (pay_amount_inr !== undefined && pay_amount_inr !== null) {
      const parsed = Number(pay_amount_inr);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        return NextResponse.json(
          { error: "Payment amount must be a positive number." },
          { status: 400 }
        );
      }
      if (parsed < 1000 && parsed < totalBalance) {
        return NextResponse.json(
          { error: "Minimum payment amount is ₹1,000 for partial settlements." },
          { status: 400 }
        );
      }
      finalAmount = Math.min(parsed, totalBalance);
    }

    const amountPaise = Math.round(finalAmount * 100);
    if (amountPaise < 100) {
      return NextResponse.json(
        { error: "Minimum Razorpay order amount is ₹1.00." },
        { status: 400 }
      );
    }

    const keyId = process.env.RAZORPAY_KEY_ID || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    if (!keyId || !keySecret) {
      return NextResponse.json(
        { error: "Razorpay gateway credentials are not configured on the server." },
        { status: 500 }
      );
    }

    const razorpay = new Razorpay({ key_id: keyId, key_secret: keySecret });
    const receipt = `RCPT-${Date.now().toString().slice(-8)}`.slice(0, 40);
    let order: any;
    try {
      order = await razorpay.orders.create({
        amount: amountPaise,
        currency: "INR",
        receipt,
        notes: {
          occupant_id: String(authz.occupantId || occupant_id || selectedInvoices[0].occupant_id || ""),
          invoice_ids: invoice_ids.slice(0, 10).join(","),
          org_id: String(selectedInvoices[0].org_id || auth.orgId || ""),
        },
      });
    } catch (rzpErr: any) {
      const rzpDesc = rzpErr?.error?.description || rzpErr?.message || "Payment gateway rejected order creation.";
      const isAmountLimit =
        String(rzpDesc).toLowerCase().includes("maximum amount") ||
        String(rzpDesc).toLowerCase().includes("exceeds");
      const statusCode =
        Number(rzpErr?.statusCode) >= 400 && Number(rzpErr?.statusCode) < 500
          ? Number(rzpErr.statusCode)
          : 502;
      const friendlyError = isAmountLimit
        ? `₹${finalAmount.toLocaleString("en-IN")} exceeds your Razorpay single-transaction limit (${rzpDesc}). Please use "Custom Partial Payment" in smaller tranches or pay via "Submit Bank Wire UTR (NEFT / RTGS)".`
        : rzpDesc;
      console.warn("POST /api/portal/payments/create-order Razorpay error:", {
        statusCode,
        code: rzpErr?.error?.code,
        description: rzpDesc,
        amountPaise,
      });
      return NextResponse.json(
        { error: friendlyError, gateway_code: rzpErr?.error?.code || "GATEWAY_ERROR" },
        { status: statusCode }
      );
    }

    return NextResponse.json({
      success: true,
      order_id: order.id,
      key: process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || keyId,
      amount_inr: Math.round(finalAmount * 100) / 100,
      amount_paise: Number(order.amount),
      currency: order.currency || "INR",
      invoices_count: selectedInvoices.length,
      receipt: order.receipt || receipt,
    });
  } catch (err: any) {
    const fallbackMsg = err?.error?.description || err?.message || "Internal server error";
    const statusCode = Number(err?.statusCode) >= 400 && Number(err?.statusCode) < 500 ? Number(err.statusCode) : 500;
    console.error("POST /api/portal/payments/create-order error:", err);
    return NextResponse.json({ error: fallbackMsg }, { status: statusCode });
  }
}
