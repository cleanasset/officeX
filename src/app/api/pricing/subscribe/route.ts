import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { entitlements } from "@/db/schema";
import { vcSubscriptions } from "@/db/visitor-compliance-schema";
import { eq, and } from "drizzle-orm";
import { getAdminPool } from "@/lib/admin-db";
import { ensureTenantOrgRecord, getDeterministicOrgId } from "@/lib/rent-roll/ensure-org";
import { getOrgVcSettings, upsertOrgVcSettings } from "@/lib/vc-visitor-helpers";
import { COMPLIANCE_PRICE_PER_PROPERTY_INR } from "@/lib/vc-entitlements";
import { supabase } from "@/lib/supabase";
import { validateCsrf } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  incrementAdminCouponUsage,
  validateAdminCouponForUser,
  verifyRazorpayTransaction,
} from "@/lib/subscription-billing";
import { computeAuthoritativeSubscriptionAmountInr } from "@/lib/ppm/ppm-entitlements";

export async function POST(req: NextRequest) {
  try {
    const csrf = validateCsrf(req);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed" }, { status: 403 });
    }
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);

    const body = await req.json();
    const {
      productCode = "CAFM", // CAFM, RR, PPM, VISITOR, COMPLIANCE, CRM, HELPDESK
      planName = "CAFM Pro Suite",
      edition = "professional",
      razorpay_payment_id,
      razorpay_order_id,
      razorpay_signature,
      orgId,
      userEmail,
      billingCycle = "monthly",
      subscribed_sqft = null,
      propertyCount: rawPropertyCount = 1,
      coupon = "",
    } = body;
    const propertyCount = Math.max(1, Math.floor(Number(rawPropertyCount) || 1));

    const callerEmail = (auth.userEmail || "").toLowerCase().trim();
    const cleanEmail = auth.isSuperAdmin && userEmail ? String(userEmail).toLowerCase().trim() : callerEmail;
    if (!cleanEmail) {
      return NextResponse.json({ error: "Authenticated user email required" }, { status: 400 });
    }

    const targetOrgId =
      auth.isSuperAdmin && orgId
        ? String(orgId)
        : auth.orgId || getDeterministicOrgId(cleanEmail);

    let verifiedPaidAmount = Number(body.amount) || 0;
    let verifiedPayId = "";
    let verifiedOrderId = "";
    let appliedCouponCode = "";

    const rawCoupon = String(coupon || "").trim();
    if (auth.isSuperAdmin && rawCoupon === "ADMIN_GRANT") {
      verifiedPaidAmount = 0;
      verifiedPayId = `ADMIN_GRANT_${Date.now()}`;
      verifiedOrderId = `ORD_${verifiedPayId}`;
      appliedCouponCode = "ADMIN_GRANT";
    } else if (razorpay_payment_id && razorpay_order_id && razorpay_signature) {
      // Idempotency guard: block replay of already-used Razorpay payment ID
      const { data: dupRow } = await supabase
        .from("user_subscriptions")
        .select("id")
        .eq("payment_id", String(razorpay_payment_id))
        .limit(1);
      if (Array.isArray(dupRow) && dupRow.length > 0) {
        return NextResponse.json(
          { error: "This Razorpay payment has already been used for an activation." },
          { status: 409 }
        );
      }

      let couponDiscountPct = 0;
      if (rawCoupon) {
        const couponOutcome = await validateAdminCouponForUser({
          code: rawCoupon,
          userEmail: cleanEmail,
          planId: productCode,
        });
        if (!couponOutcome.valid) {
          return NextResponse.json(
            { error: couponOutcome.message || "Invalid coupon code." },
            { status: 400 }
          );
        }
        couponDiscountPct = couponOutcome.discountPct;
        appliedCouponCode = couponOutcome.code;
      }

      const expectedPricing = await computeAuthoritativeSubscriptionAmountInr({
        productCode,
        edition,
        billingCycle,
        propertyCount,
        subscribedSqft: subscribed_sqft ? Number(subscribed_sqft) : null,
        discountPct: couponDiscountPct,
      });
      const expectedMinPaise = Math.max(100, Math.round(expectedPricing.finalAmountInr * 100));

      const rzpVerify = await verifyRazorpayTransaction({
        orderId: String(razorpay_order_id),
        paymentId: String(razorpay_payment_id),
        signature: String(razorpay_signature),
        minAmountPaise: expectedMinPaise,
      });
      if (!rzpVerify.verified) {
        return NextResponse.json(
          { error: rzpVerify.error || "Payment verification failed." },
          { status: 400 }
        );
      }
      verifiedPaidAmount = rzpVerify.amountInr;
      verifiedPayId = rzpVerify.paymentId;
      verifiedOrderId = rzpVerify.orderId;

      if (appliedCouponCode) {
        await incrementAdminCouponUsage(appliedCouponCode);
      }
    } else if (rawCoupon) {
      const couponOutcome = await validateAdminCouponForUser({
        code: rawCoupon,
        userEmail: cleanEmail,
        planId: productCode,
      });
      if (!couponOutcome.valid || couponOutcome.discountPct < 100) {
        return NextResponse.json(
          { error: couponOutcome.valid ? "Partial discount coupon still requires verified Razorpay payment." : couponOutcome.message },
          { status: 400 }
        );
      }
      verifiedPaidAmount = 0;
      appliedCouponCode = couponOutcome.code;
      verifiedPayId = `COUPON_${couponOutcome.code}_${Date.now()}`;
      verifiedOrderId = `ORD_${verifiedPayId}`;
      await incrementAdminCouponUsage(couponOutcome.code);
    } else if (!auth.isSuperAdmin) {
      return NextResponse.json(
        { error: "Payment verification required: provide Razorpay order, payment ID, and signature or an approved 100% admin discount coupon." },
        { status: 402 }
      );
    }

    const isPerpetual = billingCycle === "perpetual";
    const durationMonths = isPerpetual ? 0 : (billingCycle === "annual" ? 12 : 1);
    const daysToAdd = isPerpetual ? 365 : (durationMonths === 12 ? 365 : 30);
    const startsAt = new Date();
    const validUntil = isPerpetual
      ? new Date("2099-12-31T23:59:59.000Z")
      : new Date(startsAt.getTime() + daysToAdd * 24 * 3600 * 1000);

    // Upsert entitlement
    const existing = await db
      .select()
      .from(entitlements)
      .where(
        and(
          eq(entitlements.orgId, targetOrgId),
          eq(entitlements.productCode, productCode)
        )
      )
      .limit(1);

    if (existing.length > 0) {
      await db
        .update(entitlements)
        .set({
          edition,
          status: "active",
          validUntil,
          updatedAt: new Date(),
        })
        .where(eq(entitlements.id, existing[0].id));
    } else {
      await db.insert(entitlements).values({
        orgId: targetOrgId,
        productCode,
        edition,
        status: "active",
        validUntil,
        addons: [],
      });
    }

    // Dual persist to user_subscriptions & system_kv_store so /api/subscription/status always recognizes it
    const canonicalPlanId =
      productCode === "CAFM" ? `cafm-${edition}` :
      productCode === "RR" ? "rent-roll" :
      productCode.toLowerCase();
    const payId = verifiedPayId || `SUB_${productCode}_${Date.now()}`;
    const orderId = verifiedOrderId || `ORD_${payId}`;

    try {
      await supabase.from("user_subscriptions").insert({
        email: cleanEmail,
        plan_id: canonicalPlanId,
        plan_name: planName,
        billing_cycle: billingCycle,
        duration_months: durationMonths,
        status: "active",
        starts_at: startsAt.toISOString(),
        ends_at: validUntil.toISOString(),
        amount: verifiedPaidAmount,
        currency: "INR",
        payment_id: payId,
        razorpay_order_id: orderId,
        coupon_code: appliedCouponCode || null,
        metadata: {
          productCode,
          edition,
          subscribed_sqft: subscribed_sqft ? Number(subscribed_sqft) : null,
        },
      });
    } catch {}

    try {
      const { data: kvData } = await supabase
        .from("system_kv_store")
        .select("data")
        .eq("key", "officex_user_subscriptions")
        .maybeSingle();

      const subsMap = (kvData?.data as Record<string, any>) || {};
      subsMap[cleanEmail] = {
        status: "active",
        plan: canonicalPlanId,
        plan_name: planName,
        billing_cycle: billingCycle,
        duration_months: durationMonths,
        coupon: appliedCouponCode || "PAID_CHECKOUT",
        paymentId: payId,
        starts_at: startsAt.toISOString(),
        ends_at: validUntil.toISOString(),
        amount: verifiedPaidAmount,
        subscribed_sqft: subscribed_sqft ? Number(subscribed_sqft) : null,
        updatedAt: startsAt.toISOString(),
      };

      await supabase
        .from("system_kv_store")
        .upsert({
          key: "officex_user_subscriptions",
          data: subsMap,
          updated_at: startsAt.toISOString(),
        }, { onConflict: "key" });
    } catch {}

    // Record payment in system_kv_store audit log
    const pool = getAdminPool();
    await pool.query(
      `INSERT INTO system_kv_store (key, data, updated_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (key) DO UPDATE SET data = $2, updated_at = NOW()`,
      [
        `sub_tx_${payId}`,
        JSON.stringify({
          productCode,
          planName,
          edition,
          amount: verifiedPaidAmount,
          razorpay_payment_id: payId,
          razorpay_order_id: orderId,
          userEmail: cleanEmail,
          subscribed_sqft,
          activatedAt: startsAt.toISOString(),
          validUntil: validUntil.toISOString(),
        }),
      ]
    ).catch(() => {});

    // Dual persist to vc_subscriptions & quota settings when Compliance / Visitor / PPM / Helpdesk / CAFM activated
    if (["COMPLIANCE", "VISITOR", "PPM", "HELPDESK", "CAFM"].includes(String(productCode).toUpperCase())) {
      try {
        await ensureTenantOrgRecord(targetOrgId, orgId ? undefined : cleanEmail, cleanEmail);
        await db.insert(vcSubscriptions).values({
          orgId: targetOrgId,
          orgName: cleanEmail,
          planName: `${planName} (${propertyCount} ${propertyCount === 1 ? "Property" : "Properties"})`,
          billingCycle,
          amount: Number(verifiedPaidAmount || 0).toFixed(2),
          currency: "INR",
          couponCode: appliedCouponCode || null,
          razorpayOrderId: orderId,
          razorpayPaymentId: payId,
          status: "active",
          startsAt,
          endsAt: validUntil,
        });
        const curSettings = await getOrgVcSettings(targetOrgId);
        const prevLicensed = Number((curSettings.approvalRules as any)?.licensed_property_count || 0);
        const prevVisitorLicensed = Number((curSettings.approvalRules as any)?.visitor_licensed_building_count || 0);
        const prevPpmLicensed = Number((curSettings.approvalRules as any)?.ppm_licensed_building_count || 0);
        const prevHelpdeskLicensed = Number((curSettings.approvalRules as any)?.helpdesk_licensed_building_count || 0);
        const upperCode = String(productCode || "").toUpperCase();
        const isVisitorProduct = ["VISITOR", "VC", "CAFM"].includes(upperCode);
        const isPpmProduct = ["PPM", "CAFM"].includes(upperCode);
        const isHelpdeskProduct = ["HELPDESK", "CAFM"].includes(upperCode);
        await upsertOrgVcSettings(targetOrgId, {
          approvalRules: {
            ...curSettings.approvalRules,
            licensed_property_count: Math.max(prevLicensed, propertyCount),
            ...(isVisitorProduct
              ? {
                  visitor_licensed_building_count: Math.max(prevVisitorLicensed, propertyCount),
                  visitor_unlimited_buildings: upperCode === "CAFM",
                }
              : {}),
            ...(isPpmProduct
              ? {
                  ppm_licensed_building_count: Math.max(prevPpmLicensed, propertyCount),
                  ppm_unlimited_buildings: upperCode === "CAFM",
                }
              : {}),
            ...(isHelpdeskProduct
              ? {
                  helpdesk_licensed_building_count: Math.max(prevHelpdeskLicensed, propertyCount),
                  helpdesk_unlimited_buildings: upperCode === "CAFM",
                }
              : {}),
            unlimited_test_coupon: appliedCouponCode === "OFFICEX001" || productCode === "CAFM",
            unit_price_inr: COMPLIANCE_PRICE_PER_PROPERTY_INR,
          } as any,
        });
      } catch {}
    }

    const res = NextResponse.json({
      success: true,
      message: `Subscription successfully activated for ${planName}`,
      productCode,
      edition,
      propertyCount,
      validUntil: validUntil.toISOString(),
    });
    res.cookies.set("officex_subscription", "active", { path: "/", maxAge: daysToAdd * 86400, sameSite: "lax" });
    res.cookies.set("officex_vc_sub_active", "active", { path: "/", maxAge: daysToAdd * 86400, sameSite: "lax" });
    res.cookies.set("officex_owner_subscribed", "true", { path: "/", maxAge: daysToAdd * 86400, sameSite: "lax" });
    res.cookies.set("officex_subscription_status", "active", { path: "/", maxAge: daysToAdd * 86400, sameSite: "lax" });
    return res;
  } catch (err: any) {
    console.error("Subscription activation error:", err);
    return NextResponse.json(
      { error: "Failed to activate subscription", message: err.message },
      { status: 500 }
    );
  }
}

