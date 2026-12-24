import { NextRequest, NextResponse } from "next/server";
import Razorpay from "razorpay";
import { db } from "@/db";
import { vcSubscriptions } from "@/db/visitor-compliance-schema";
import { entitlements } from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { validateCsrf } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { ensureTenantOrgRecord } from "@/lib/rent-roll/ensure-org";
import { incrementAdminCouponUsage, validateAdminCouponForUser } from "@/lib/subscription-billing";
import {
  COMPLIANCE_PRICE_PER_PROPERTY_INR,
  VISITOR_PRICE_PER_BUILDING_INR,
} from "@/lib/vc-entitlements";
import { getOrgVcSettings, upsertOrgVcSettings } from "@/lib/vc-visitor-helpers";
import { supabase } from "@/lib/supabase";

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
      planName = "Compliance Per-Property Pass",
      billingCycle = "monthly",
      couponCode = "",
      orgName = "Commercial Enterprise",
      productCode = "COMPLIANCE",
    } = body;

    const propertyCount = Math.max(1, Math.floor(Number(body.propertyCount) || 1));
    const resolvedOrgId = auth.orgId || (auth.isSuperAdmin ? String(body.orgId || "platform") : "");
    if (!resolvedOrgId) {
      return NextResponse.json({ success: false, message: "Organization context required" }, { status: 403 });
    }

    const cycle = billingCycle === "annual" ? "annual" : "monthly";
    const canonicalProduct = String(productCode || "COMPLIANCE").toUpperCase() === "VISITOR" ? "VISITOR" : "COMPLIANCE";
    const unitPrice =
      canonicalProduct === "VISITOR"
        ? VISITOR_PRICE_PER_BUILDING_INR
        : COMPLIANCE_PRICE_PER_PROPERTY_INR;
    const basePrice =
      cycle === "annual"
        ? Math.round(unitPrice * propertyCount * 12 * 0.85)
        : unitPrice * propertyCount;

    let discountPct = 0;
    let verifiedCouponCode = "";
    if (String(couponCode || "").trim()) {
      const couponCheck = await validateAdminCouponForUser({
        code: String(couponCode),
        userEmail: auth.userEmail,
        planId: String(productCode || "COMPLIANCE").toLowerCase(),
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

    const discountAmount = Math.round(((basePrice * discountPct) / 100) * 100) / 100;
    const finalAmount = Math.max(0, Math.round((basePrice - discountAmount) * 100) / 100);

    // If an admin-approved 100% discount coupon verified cleanly, activate without Razorpay charge
    if (finalAmount === 0 && verifiedCouponCode) {
      await ensureTenantOrgRecord(resolvedOrgId, auth.clientAccountId, auth.userEmail || undefined);

      const startsAt = new Date();
      const endsAt = new Date();
      endsAt.setMonth(endsAt.getMonth() + (cycle === "annual" ? 12 : 1));

      const [newSub] = await db
        .insert(vcSubscriptions)
        .values({
          orgId: resolvedOrgId,
          orgName: String(orgName || "Commercial Enterprise"),
          planName: `${planName} (${propertyCount} ${propertyCount === 1 ? "Property" : "Properties"})`,
          billingCycle: cycle,
          amount: "0.00",
          currency: "INR",
          couponCode: verifiedCouponCode,
          discountAmount: discountAmount.toFixed(2),
          razorpayOrderId: `ADMIN_COUPON_${verifiedCouponCode}_${Date.now()}`,
          status: "active",
          startsAt,
          endsAt,
        })
        .returning();

      // Persist licensed property count & coupon bypass metadata in vc_settings
      const canonicalProduct = String(productCode || "COMPLIANCE").toUpperCase();
      const curSettings = await getOrgVcSettings(resolvedOrgId);
      const prevLicensed = Number((curSettings.approvalRules as any)?.licensed_property_count || 0);
      const prevVisitorLicensed = Number((curSettings.approvalRules as any)?.visitor_licensed_building_count || 0);
      const isVisitorProduct = ["VISITOR", "VC", "CAFM"].includes(canonicalProduct);
      await upsertOrgVcSettings(resolvedOrgId, {
        approvalRules: {
          ...curSettings.approvalRules,
          licensed_property_count: Math.max(prevLicensed, propertyCount),
          ...(isVisitorProduct
            ? {
                visitor_licensed_building_count: Math.max(prevVisitorLicensed, propertyCount),
                visitor_unlimited_buildings: canonicalProduct === "CAFM",
              }
            : {}),
          unlimited_test_coupon: verifiedCouponCode === "OFFICEX001",
          unit_price_inr: unitPrice,
        } as any,
      });

      // Mirror active entitlement into `entitlements` + `officex_user_subscriptions` so all status checks stay synced
      try {
        const existingEnt = await db
          .select({ id: entitlements.id })
          .from(entitlements)
          .where(and(eq(entitlements.orgId, resolvedOrgId), eq(entitlements.productCode, canonicalProduct)))
          .limit(1);
        if (existingEnt.length > 0) {
          await db
            .update(entitlements)
            .set({ edition: "per_property", status: "active", validUntil: endsAt, updatedAt: startsAt })
            .where(eq(entitlements.id, existingEnt[0].id));
        } else {
          await db.insert(entitlements).values({
            orgId: resolvedOrgId,
            productCode: canonicalProduct,
            edition: "per_property",
            status: "active",
            validUntil: endsAt,
            addons: [{ propertyCount, unitPrice, couponCode: verifiedCouponCode }],
          });
        }
      } catch {}

      if (auth.userEmail) {
        try {
          const { data: kvData } = await supabase
            .from("system_kv_store")
            .select("data")
            .eq("key", "officex_user_subscriptions")
            .maybeSingle();
          const subsMap = (kvData?.data as Record<string, any>) || {};
          subsMap[auth.userEmail] = {
            status: "active",
            plan: canonicalProduct.toLowerCase(),
            plan_name: `${planName} (${propertyCount} Properties)`,
            billing_cycle: cycle,
            coupon: verifiedCouponCode,
            propertyCount,
            starts_at: startsAt.toISOString(),
            ends_at: endsAt.toISOString(),
            amount: 0,
            updatedAt: startsAt.toISOString(),
          };
          await supabase
            .from("system_kv_store")
            .upsert({ key: "officex_user_subscriptions", data: subsMap, updated_at: startsAt.toISOString() }, { onConflict: "key" });
        } catch {}
      }

      await incrementAdminCouponUsage(verifiedCouponCode);

      const res = NextResponse.json({
        success: true,
        freeAccess: true,
        propertyCount,
        unitPrice,
        message: `Coupon '${verifiedCouponCode}' applied cleanly (100% OFF). License activated for ${propertyCount} ${propertyCount === 1 ? "property" : "properties"}.`,
        subscription: newSub,
        redirectUrl: canonicalProduct === "VISITOR" ? "/vc/visitors" : "/vc/compliance",
      });
      res.cookies.set("officex_vc_sub_active", "active", { path: "/", maxAge: 2592000, sameSite: "lax" });
      res.cookies.set("officex_subscription", "active", { path: "/", maxAge: 2592000, sameSite: "lax" });
      return res;
    }

    // Create live Razorpay Order
    const keyId = process.env.RAZORPAY_KEY_ID || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;

    if (!keyId || !keySecret) {
      return NextResponse.json(
        {
          success: false,
          message: "Razorpay credentials not configured in environment.",
        },
        { status: 500 }
      );
    }

    const razorpay = new Razorpay({
      key_id: keyId,
      key_secret: keySecret,
    });

    const amountPaise = Math.max(100, Math.round(finalAmount * 100));
    const order = await razorpay.orders.create({
      amount: amountPaise,
      currency: "INR",
      receipt: `rcpt_vc_${Date.now()}`.slice(0, 40),
      notes: {
        orgId: resolvedOrgId,
        orgName: String(orgName || "Commercial Enterprise"),
        planName,
        productCode: canonicalProduct,
        propertyCount: String(propertyCount),
        billingCycle: cycle,
        userEmail: auth.userEmail || "",
        couponCode: verifiedCouponCode,
      },
    });

    return NextResponse.json({
      success: true,
      freeAccess: false,
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      keyId: process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || keyId,
      planName,
      billingCycle: cycle,
    });
  } catch (err: any) {
    console.error("Razorpay order creation error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to create payment order" },
      { status: 500 }
    );
  }
}
