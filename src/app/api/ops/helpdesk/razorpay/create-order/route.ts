import { NextRequest, NextResponse } from "next/server";
import Razorpay from "razorpay";
import { validateCsrf } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { validateAdminCouponForUser } from "@/lib/subscription-billing";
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

    const propertyCount = Math.max(1, Math.floor(Number(body.propertyCount) || 1));
    const billingCycle = body.billingCycle === "annual" ? "annual" : "monthly";
    const couponCode = String(body.couponCode || "").trim();
    const orgName = String(body.orgName || "Commercial Enterprise").trim();

    const orgId = await resolveHelpdeskOrgIdForCaller(auth, body.orgId);
    if (!orgId) {
      return NextResponse.json(
        { success: false, message: "Organization context required" },
        { status: 403 }
      );
    }

    let discountPct = 0;
    let verifiedCouponCode = "";
    if (couponCode) {
      const couponCheck = await validateAdminCouponForUser({
        code: couponCode,
        userEmail: auth.userEmail,
        planId: "helpdesk",
      });
      if (!couponCheck.valid) {
        return NextResponse.json(
          { success: false, message: couponCheck.message || "Invalid coupon code" },
          { status: 400 }
        );
      }
      discountPct = couponCheck.discountPct;
      verifiedCouponCode = couponCheck.code;
    }

    const pricing = await computeAuthoritativeSubscriptionAmountInr({
      productCode: "HELPDESK",
      billingCycle,
      propertyCount,
      discountPct,
    });

    if (pricing.finalAmountInr === 0 && verifiedCouponCode) {
      const { subscription } = await activateHelpdeskSubscription({
        orgId,
        clientAccountId: auth.clientAccountId || undefined,
        actorEmail: auth.userEmail,
        orgName,
        billingCycle,
        propertyCount,
        amountInr: 0,
        discountAmountInr: pricing.discountAmountInr,
        couponCode: verifiedCouponCode,
        razorpayOrderId: `ADMIN_COUPON_${verifiedCouponCode}_${Date.now()}`,
      });

      const res = NextResponse.json({
        success: true,
        freeAccess: true,
        subscription,
        message: `Tenant Helpdesk & Rooms activated for ${propertyCount} building(s) via coupon ${verifiedCouponCode}.`,
      });
      res.cookies.set("officex_subscription", "active", {
        path: "/",
        maxAge: 2592000,
        sameSite: "lax",
      });
      return res;
    }

    const keyId = process.env.RAZORPAY_KEY_ID || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    if (!keyId || !keySecret) {
      return NextResponse.json(
        { success: false, message: "Razorpay gateway credentials are not configured on the server." },
        { status: 500 }
      );
    }

    const razorpay = new Razorpay({ key_id: keyId, key_secret: keySecret });
    const amountPaise = Math.max(100, Math.round(pricing.finalAmountInr * 100));
    const order = await razorpay.orders.create({
      amount: amountPaise,
      currency: "INR",
      receipt: `hd_${orgId.slice(0, 8)}_${Date.now()}`,
      notes: {
        orgId,
        module: "HELPDESK",
        billingCycle,
        propertyCount: String(propertyCount),
        couponCode: verifiedCouponCode || "",
        userEmail: auth.userEmail || "",
      },
    });

    return NextResponse.json({
      success: true,
      freeAccess: false,
      orderId: order.id,
      amount: order.amount,
      amountPaise: order.amount,
      amountInr: pricing.finalAmountInr,
      currency: order.currency,
      key: keyId,
      keyId,
      billingCycle,
      propertyCount,
    });
  } catch (err: any) {
    console.error("POST /api/ops/helpdesk/razorpay/create-order error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to initialize Helpdesk payment order" },
      { status: 500 }
    );
  }
}
