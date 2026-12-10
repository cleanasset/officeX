import { NextRequest, NextResponse } from "next/server";
import { validateCsrf } from "@/lib/csrf";
import { extractVerifiedSession } from "@/lib/auth-server";
import { validateAdminCouponForUser } from "@/lib/subscription-billing";
import { computeAuthoritativeSubscriptionAmountInr } from "@/lib/ppm/ppm-entitlements";

export async function POST(req: NextRequest) {
  try {
    const csrf = validateCsrf(req);
    if (!csrf.valid) {
      return NextResponse.json(
        { valid: false, message: csrf.error || "CSRF validation failed" },
        { status: 403 }
      );
    }
    const session = extractVerifiedSession(req);
    if (!session.authenticated) {
      return NextResponse.json(
        { valid: false, message: "Authentication required" },
        { status: 401 }
      );
    }

    const body = await req.json();
    const code = String(body.code || "").trim();
    const propertyCount = Math.max(1, Math.floor(Number(body.propertyCount) || 1));
    const billingCycle = body.billingCycle === "annual" ? "annual" : "monthly";

    if (!code) {
      return NextResponse.json(
        { valid: false, message: "Please enter a coupon code" },
        { status: 400 }
      );
    }

    const outcome = await validateAdminCouponForUser({
      code,
      userEmail: session.email,
      planId: "helpdesk",
    });
    if (!outcome.valid) {
      return NextResponse.json(
        { valid: false, message: outcome.message || "Invalid or expired coupon code." },
        { status: 400 }
      );
    }

    const pricing = await computeAuthoritativeSubscriptionAmountInr({
      productCode: "HELPDESK",
      billingCycle,
      propertyCount,
      discountPct: outcome.discountPct,
    });

    return NextResponse.json({
      valid: true,
      code: outcome.code,
      discountPercent: outcome.discountPct,
      unitPrice: pricing.unitPriceInr,
      propertyCount,
      billingCycle,
      basePrice: pricing.billedTotalBeforeDiscountInr,
      discountAmount: pricing.discountAmountInr,
      finalPrice: pricing.finalAmountInr,
      badge: `${outcome.discountPct}% OFF`,
      message: outcome.message,
    });
  } catch (err: any) {
    return NextResponse.json(
      { valid: false, message: err?.message || "Failed to validate coupon" },
      { status: 500 }
    );
  }
}
