import { NextResponse } from "next/server";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { validateCsrf } from "@/lib/csrf";
import { verifyRazorpayTransaction } from "@/lib/subscription-billing";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed" }, { status: 403 });
    }
    if (!isAuthenticated(request)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const auth = getAuthContext(request);
    const ALLOWED_VERIFY_ROLES = new Set([
      "owner", "org_admin", "owner_principal", "finance_manager", "finance", "tenant", "occupant", "super_admin",
    ]);
    if (!auth.isSuperAdmin && !ALLOWED_VERIFY_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Role cannot verify payment orders" }, { status: 403 });
    }
    const body = await request.json();
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = body;

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return NextResponse.json(
        { error: "Missing required payment verification parameters" },
        { status: 400 }
      );
    }

    const verify = await verifyRazorpayTransaction({
      orderId: String(razorpay_order_id),
      paymentId: String(razorpay_payment_id),
      signature: String(razorpay_signature),
    });

    if (!verify.verified) {
      return NextResponse.json(
        { error: verify.error || "Payment verification failed" },
        { status: 400 }
      );
    }

    return NextResponse.json(
      {
        verified: true,
        paymentId: verify.paymentId,
        orderId: verify.orderId,
        amount_inr: verify.amountInr,
        currency: verify.currency,
        method: verify.method,
        message: "Payment verified successfully",
      },
      { status: 200 }
    );
  } catch (error: any) {
    console.error("Razorpay verify error:", error);
    return NextResponse.json(
      { error: error.message || "Payment verification failed" },
      { status: 500 }
    );
  }
}
