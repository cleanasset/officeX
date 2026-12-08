import { NextRequest, NextResponse } from "next/server";
import { validateCsrf } from "@/lib/csrf";
import { extractVerifiedSession } from "@/lib/auth-server";
import { validateAdminCouponForUser } from "@/lib/subscription-billing";

import {
  COMPLIANCE_PRICE_PER_PROPERTY_INR,
  VISITOR_PRICE_PER_BUILDING_INR,
} from "@/lib/vc-entitlements";

export async function POST(req: NextRequest) {
  try {
    const csrf = validateCsrf(req);
    if (!csrf.valid) {
      return NextResponse.json({ valid: false, message: csrf.error || "CSRF validation failed" }, { status: 403 });
    }
    const session = extractVerifiedSession(req);
    if (!session.authenticated) {
      return NextResponse.json({ valid: false, message: "Authentication required" }, { status: 401 });
    }

    const body = await req.json();
    const code = String(body.code || "").trim();
    const propertyCount = Math.max(1, Math.floor(Number(body.propertyCount) || 1));
    const productCode = String(body.productCode || "COMPLIANCE").toUpperCase();
    const unitPrice =
      productCode === "VISITOR"
        ? VISITOR_PRICE_PER_BUILDING_INR
        : COMPLIANCE_PRICE_PER_PROPERTY_INR;
    const basePrice = unitPrice * propertyCount;

    if (!code) {
      return NextResponse.json(
        { valid: false, message: "Please enter a coupon code" },
        { status: 400 }
      );
    }

    const outcome = await validateAdminCouponForUser({
      code,
      userEmail: session.email,
      planId: "vc-commercial-pass",
    });

    if (!outcome.valid) {
      return NextResponse.json(
        {
          valid: false,
          message: outcome.message || "Invalid or expired coupon code.",
        },
        { status: 400 }
      );
    }

    const discountAmount = Math.round(((basePrice * outcome.discountPct) / 100) * 100) / 100;
    const finalPrice = Math.max(0, Math.round((basePrice - discountAmount) * 100) / 100);

    return NextResponse.json({
      valid: true,
      code: outcome.code,
      discountPercent: outcome.discountPct,
      unitPrice,
      propertyCount,
      basePrice,
      discountAmount,
      finalPrice,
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
