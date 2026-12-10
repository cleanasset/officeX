import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { vcSubscriptions } from "@/db/visitor-compliance-schema";
import { validateCsrf } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  validateAdminCouponForUser,
  verifyRazorpayTransaction,
} from "@/lib/subscription-billing";
import { computeAuthoritativeSubscriptionAmountInr } from "@/lib/ppm/ppm-entitlements";
import { resolveHelpdeskOrgIdForCaller } from "@/lib/helpdesk/helpdesk-engine";
import { activateHelpdeskSubscription } from "@/lib/helpdesk/helpdesk-billing";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const csrf = validateCsrf(req);
    if (!csrf.valid) {
      return NextResponse.json(
        { success: false, message: csrf.error || "CSRF validation failed" },
        { status: 403 }
      );
    }
    if (!isAuthenticated(req)) {
      return NextResponse.json(
        { success: false, message: "Authentication required" },
        { status: 401 }
      );
    }
    const auth = getAuthContext(req);
    const body = await req.json();

    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      orgName = "Commercial Enterprise",
      billingCycle = "monthly",
      couponCode = "",
      propertyCount: rawPropertyCount = 1,
    } = body;

    const propertyCount = Math.max(1, Math.floor(Number(rawPropertyCount) || 1));
    const cycle = billingCycle === "annual" ? "annual" : "monthly";

    const orgId = await resolveHelpdeskOrgIdForCaller(auth, body.orgId);
    if (!orgId) {
      return NextResponse.json(
        { success: false, message: "Organization context required" },
        { status: 403 }
      );
    }

    let discountPct = 0;
    let verifiedCouponCode = "";
    if (String(couponCode || "").trim()) {
      const couponCheck = await validateAdminCouponForUser({
        code: String(couponCode),
        userEmail: auth.userEmail,
        planId: "helpdesk",
      });
      if (couponCheck.valid) {
        discountPct = couponCheck.discountPct;
        verifiedCouponCode = couponCheck.code;
      }
    }

    const expectedPricing = await computeAuthoritativeSubscriptionAmountInr({
      productCode: "HELPDESK",
      billingCycle: cycle,
      propertyCount,
      discountPct,
    });
    const minAmountPaise = Math.max(100, Math.round(expectedPricing.finalAmountInr * 100));

    const verify = await verifyRazorpayTransaction({
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      signature: razorpay_signature,
      minAmountPaise,
    });
    if (!verify.verified) {
      return NextResponse.json(
        { success: false, message: verify.error || "Payment verification failed." },
        { status: 400 }
      );
    }

    const [dup] = await db
      .select({ id: vcSubscriptions.id })
      .from(vcSubscriptions)
      .where(eq(vcSubscriptions.razorpayPaymentId, razorpay_payment_id))
      .limit(1);
    if (dup) {
      return NextResponse.json(
        { success: false, message: "Payment has already been used to activate a subscription." },
        { status: 409 }
      );
    }

    const { subscription } = await activateHelpdeskSubscription({
      orgId,
      clientAccountId: auth.clientAccountId || undefined,
      actorEmail: auth.userEmail,
      orgName: String(orgName || "Commercial Enterprise"),
      billingCycle: cycle,
      propertyCount,
      amountInr: verify.amountInr,
      discountAmountInr: expectedPricing.discountAmountInr,
      currency: verify.currency || "INR",
      couponCode: verifiedCouponCode,
      razorpayOrderId: razorpay_order_id,
      razorpayPaymentId: razorpay_payment_id,
      razorpaySignature: razorpay_signature,
    });

    const res = NextResponse.json({
      success: true,
      subscription,
      licensedBuildings: propertyCount,
      message: `Tenant Helpdesk & Rooms unlocked for ${propertyCount} building(s).`,
    });
    res.cookies.set("officex_subscription", "active", {
      path: "/",
      maxAge: 2592000,
      sameSite: "lax",
    });
    return res;
  } catch (err: any) {
    console.error("POST /api/ops/helpdesk/razorpay/verify error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to verify Helpdesk payment" },
      { status: 500 }
    );
  }
}
