import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { entitlements } from "@/db/schema";
import { vcSubscriptions } from "@/db/visitor-compliance-schema";
import { validateCsrf } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { ensureTenantOrgRecord } from "@/lib/rent-roll/ensure-org";
import {
  incrementAdminCouponUsage,
  validateAdminCouponForUser,
  verifyRazorpayTransaction,
} from "@/lib/subscription-billing";
import { computeAuthoritativeSubscriptionAmountInr } from "@/lib/ppm/ppm-entitlements";
import { recordPpmAuditLog, resolvePpmOrgIdForCaller } from "@/lib/ppm/ppm-engine";
import { getOrgVcSettings, upsertOrgVcSettings } from "@/lib/vc-visitor-helpers";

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
      return NextResponse.json({ success: false, message: "Authentication required" }, { status: 401 });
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

    const orgId = await resolvePpmOrgIdForCaller(auth, body.orgId);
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
        planId: "ppm",
      });
      if (couponCheck.valid) {
        discountPct = couponCheck.discountPct;
        verifiedCouponCode = couponCheck.code;
      }
    }

    const expectedPricing = await computeAuthoritativeSubscriptionAmountInr({
      productCode: "PPM",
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

    await ensureTenantOrgRecord(orgId, auth.clientAccountId, auth.userEmail || undefined);
    const startsAt = new Date();
    const endsAt = new Date();
    endsAt.setMonth(endsAt.getMonth() + (cycle === "annual" ? 12 : 1));
    const planLabel = `52-Week PPM & Asset QR (${propertyCount} ${propertyCount === 1 ? "Building" : "Buildings"})`;

    const [subscription] = await db
      .insert(vcSubscriptions)
      .values({
        orgId,
        orgName: String(orgName || "Commercial Enterprise"),
        planName: planLabel,
        billingCycle: cycle,
        amount: verify.amountInr.toFixed(2),
        currency: verify.currency || "INR",
        couponCode: verifiedCouponCode,
        discountAmount: expectedPricing.discountAmountInr.toFixed(2),
        razorpayOrderId: razorpay_order_id,
        razorpayPaymentId: razorpay_payment_id,
        razorpaySignature: razorpay_signature,
        status: "active",
        startsAt,
        endsAt,
      })
      .returning();

    const existingEnt = await db
      .select({ id: entitlements.id })
      .from(entitlements)
      .where(and(eq(entitlements.orgId, orgId), eq(entitlements.productCode, "PPM")))
      .limit(1);
    if (existingEnt.length > 0) {
      await db
        .update(entitlements)
        .set({ edition: "standalone", status: "active", validUntil: endsAt, updatedAt: new Date() })
        .where(eq(entitlements.id, existingEnt[0].id));
    } else {
      await db.insert(entitlements).values({
        orgId,
        productCode: "PPM",
        edition: "standalone",
        status: "active",
        validUntil: endsAt,
        addons: [],
      });
    }

    const curSettings = await getOrgVcSettings(orgId);
    const prevPpmLicensed = Number((curSettings.approvalRules as any)?.ppm_licensed_building_count || 0);
    await upsertOrgVcSettings(orgId, {
      approvalRules: {
        ...curSettings.approvalRules,
        ppm_licensed_building_count: Math.max(prevPpmLicensed, propertyCount),
      } as any,
    });

    if (verifiedCouponCode) {
      await incrementAdminCouponUsage(verifiedCouponCode);
    }

    await recordPpmAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Activated 52-Week PPM via Razorpay payment ${razorpay_payment_id} (₹${verify.amountInr}, ${propertyCount} building(s))`,
      entityId: subscription?.id,
    });

    const res = NextResponse.json({
      success: true,
      message: "52-Week PPM subscription activated cleanly!",
      subscription,
    });
    res.cookies.set("officex_subscription", "active", { path: "/", maxAge: 2592000, sameSite: "lax" });
    return res;
  } catch (err: any) {
    console.error("POST /api/ops/ppm/razorpay/verify error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Payment verification failed" },
      { status: 500 }
    );
  }
}
