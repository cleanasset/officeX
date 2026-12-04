import { NextRequest, NextResponse } from "next/server";
import { extractVerifiedSession } from "@/lib/auth-server";
import { validateAdminCouponForUser } from "@/lib/subscription-billing";

export async function GET(req: NextRequest) {
  try {
    const session = extractVerifiedSession(req);
    if (!session.authenticated) {
      return NextResponse.json(
        { valid: false, message: "Authentication required to validate coupon." },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(req.url);
    const code = (searchParams.get("code") || "").trim().toUpperCase();
    const planId = searchParams.get("planId");

    const outcome = await validateAdminCouponForUser({
      code,
      userEmail: session.email,
      planId,
    });

    if (!outcome.valid) {
      return NextResponse.json(
        { valid: false, message: outcome.message },
        { status: code ? 200 : 400 }
      );
    }

    return NextResponse.json({
      valid: true,
      discountPct: outcome.discountPct,
      code: outcome.code,
      message: `Special discount '${outcome.code}' applied: ${outcome.discountPct}% off!`,
    });
  } catch (err: any) {
    return NextResponse.json({ valid: false, message: "Error validating coupon" }, { status: 500 });
  }
}

