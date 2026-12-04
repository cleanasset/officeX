import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { vcSubscriptions } from "@/db/visitor-compliance-schema";
import { eq } from "drizzle-orm";
import { validateCsrf } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { ensureTenantOrgRecord } from "@/lib/rent-roll/ensure-org";
import { verifyRazorpayTransaction } from "@/lib/subscription-billing";
import { getOrgVcSettings, upsertOrgVcSettings } from "@/lib/vc-visitor-helpers";
import { COMPLIANCE_PRICE_PER_PROPERTY_INR } from "@/lib/vc-entitlements";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const csrf = validateCsrf(req);
    if (!csrf.valid) {
      return NextResponse.json({ success: false, message: csrf.error || "CSRF validation failed" }, { status: 403 });
    }
    if (!isAuthenticated(req)) {
      return NextResponse.json({ success: false, message: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const body = await req.json();
    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      orgName = "Commercial Enterprise",
      planName = "Compliance Per-Property Pass",
      billingCycle = "monthly",
      couponCode = "",
      propertyCount: rawPropertyCount = 1,
    } = body;
    const propertyCount = Math.max(1, Math.floor(Number(rawPropertyCount) || 1));

    const resolvedOrgId = auth.orgId || (auth.isSuperAdmin ? String(body.orgId || "platform") : "");
    if (!resolvedOrgId) {
      return NextResponse.json({ success: false, message: "Organization context required" }, { status: 403 });
    }

    const verify = await verifyRazorpayTransaction({
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      signature: razorpay_signature,
      minAmountPaise: 100,
    });
    if (!verify.verified) {
      return NextResponse.json(
        { success: false, message: verify.error || "Payment verification failed." },
        { status: 400 }
      );
    }

    // Idempotency guard
    const [existing] = await db
      .select({ id: vcSubscriptions.id })
      .from(vcSubscriptions)
      .where(eq(vcSubscriptions.razorpayPaymentId, razorpay_payment_id))
      .limit(1);
    if (existing) {
      return NextResponse.json(
        { success: false, message: "Payment has already been used to activate a subscription." },
        { status: 409 }
      );
    }

    await ensureTenantOrgRecord(resolvedOrgId, auth.clientAccountId, auth.userEmail || undefined);
    // Insert active subscription record using authoritative paid amount from Razorpay
    const endsAt = new Date();
    endsAt.setMonth(endsAt.getMonth() + (billingCycle === "annual" ? 12 : 1));

    const [subscription] = await db
      .insert(vcSubscriptions)
      .values({
        orgId: resolvedOrgId,
        orgName: String(orgName || "Commercial Enterprise"),
        planName: `${planName} (${propertyCount} ${propertyCount === 1 ? "Property" : "Properties"})`,
        billingCycle,
        amount: verify.amountInr.toFixed(2),
        currency: verify.currency || "INR",
        couponCode: String(couponCode || ""),
        razorpayOrderId: razorpay_order_id,
        razorpayPaymentId: razorpay_payment_id,
        razorpaySignature: razorpay_signature,
        status: "active",
        startsAt: new Date(),
        endsAt,
      })
      .returning();

    const curSettings = await getOrgVcSettings(resolvedOrgId);
    const prevLicensed = Number((curSettings.approvalRules as any)?.licensed_property_count || 0);
    await upsertOrgVcSettings(resolvedOrgId, {
      approvalRules: {
        ...curSettings.approvalRules,
        licensed_property_count: prevLicensed + propertyCount,
        unit_price_inr: COMPLIANCE_PRICE_PER_PROPERTY_INR,
      } as any,
    });

    const res = NextResponse.json({
      success: true,
      propertyCount,
      message: `Payment successfully verified! License active for ${propertyCount} ${propertyCount === 1 ? "property" : "properties"}.`,
      subscription,
      redirectUrl: "/vc/compliance",
    });
    res.cookies.set("officex_vc_sub_active", "active", { path: "/", maxAge: 2592000, sameSite: "lax" });
    return res;
  } catch (err: any) {
    console.error("Payment verification error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Payment verification failed" },
      { status: 500 }
    );
  }
}
