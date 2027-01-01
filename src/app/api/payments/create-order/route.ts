import { NextResponse } from "next/server";
import Razorpay from "razorpay";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { validateCsrf } from "@/lib/csrf";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed." }, { status: 403 });
    }
    if (!isAuthenticated(request)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const auth = getAuthContext(request);
    const ALLOWED_ORDER_ROLES = new Set([
      "owner", "org_admin", "owner_principal", "finance_manager", "finance", "tenant", "occupant", "super_admin",
    ]);
    if (!auth.isSuperAdmin && !ALLOWED_ORDER_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Role cannot initiate payment orders" }, { status: 403 });
    }
    const key_id = process.env.RAZORPAY_KEY_ID || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
    const key_secret = process.env.RAZORPAY_KEY_SECRET;

    if (!key_id || !key_secret) {
      return NextResponse.json(
        {
          error: "Razorpay credentials not configured. Please set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in Vercel environment variables.",
        },
        { status: 500 }
      );
    }

    const body = await request.json();
    const {
      amount,
      currency = "INR",
      receipt = `rcpt_${Date.now()}`,
      notes = {},
    } = body;

    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount < 100) {
      return NextResponse.json(
        { error: "Valid payment amount in paise (minimum 100 = ₹1.00) is required." },
        { status: 400 }
      );
    }
    const validAmount = Math.round(numericAmount);

    const cleanReceipt = String(receipt || `rcpt_${Date.now()}`)
      .replace(/[^\w-]/g, "_")
      .slice(0, 40);

    const sanitizedNotes: Record<string, string> = {};
    if (notes && typeof notes === "object") {
      for (const [k, v] of Object.entries(notes)) {
        if (v !== undefined && v !== null) {
          sanitizedNotes[String(k).slice(0, 40)] = String(v).slice(0, 255);
        }
      }
    }

    const razorpay = new Razorpay({
      key_id,
      key_secret,
    });

    const order = await razorpay.orders.create({
      amount: validAmount,
      currency: currency || "INR",
      receipt: cleanReceipt,
      notes: sanitizedNotes,
    });

    return NextResponse.json(
      {
        orderId: order.id,
        amount: order.amount,
        currency: order.currency,
        key: key_id,
      },
      { status: 201 }
    );
  } catch (error: any) {
    const rzpDesc = error?.error?.description || error?.message || "Failed to create Razorpay order";
    const statusCode = Number(error?.statusCode) >= 400 && Number(error?.statusCode) < 500 ? Number(error.statusCode) : 500;
    console.error("Razorpay create-order error:", error);
    return NextResponse.json(
      { error: rzpDesc },
      { status: statusCode }
    );
  }
}
