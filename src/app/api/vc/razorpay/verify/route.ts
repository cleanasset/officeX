import Razorpay from "razorpay";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { entitlements } from "@/db/schema";
import { vcSubscriptions } from "@/db/visitor-compliance-schema";
import { and, eq } from "drizzle-orm";
import { validateCsrf } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { ensureTenantOrgRecord } from "@/lib/rent-roll/ensure-org";
import { verifyRazorpayTransaction } from "@/lib/subscription-billing";
import { getOrgVcSettings, upsertOrgVcSettings } from "@/lib/vc-visitor-helpers";
import {
  COMPLIANCE_PRICE_PER_PROPERTY_INR,
  VISITOR_PRICE_PER_BUILDING_INR,
} from "@/lib/vc-entitlements";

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
      productCode = "COMPLIANCE",
      billingCycle = "monthly",
      couponCode = "",
      propertyCount: rawPropertyCount = 1,
    } = body;
    let propertyCount = Math.max(1, Math.floor(Number(rawPropertyCount) || 1));
    let canonicalProduct = String(productCode || "COMPLIANCE").toUpperCase() === "VISITOR" ? "VISITOR" : "COMPLIANCE";
    let effectiveBillingCycle = billingCycle === "annual" ? "annual" : "monthly";
    let effectiveCouponCode = String(couponCode || "");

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

    // Pull authoritative order notes directly from Razorpay so client cannot tamper with propertyCount/productCode/billingCycle
    const keyId = process.env.RAZORPAY_KEY_ID || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    if (keyId && keySecret) {
      try {
        const rzp = new Razorpay({ key_id: keyId, key_secret: keySecret });
        const order: any = await rzp.orders.fetch(razorpay_order_id);
        const notes = (order?.notes || {}) as Record<string, string>;
        if (notes.productCode) {
          canonicalProduct = String(notes.productCode).toUpperCase() === "VISITOR" ? "VISITOR" : "COMPLIANCE";
        }
        if (notes.propertyCount) {
          const noteCount = Math.floor(Number(notes.propertyCount));
          if (Number.isFinite(noteCount) && noteCount >= 1) propertyCount = noteCount;
        }
        if (notes.billingCycle === "annual" || notes.billingCycle === "monthly") {
          effectiveBillingCycle = notes.billingCycle;
        }
        if (notes.couponCode !== undefined) {
          effectiveCouponCode = String(notes.couponCode || "");
        }
        if (order?.amount && verify.amountPaise < Number(order.amount)) {
          return NextResponse.json(
            { success: false, message: "Paid amount does not match the authorized order amount." },
            { status: 400 }
          );
        }
      } catch {
        // Fallback: reject tampered high-count claims if order fetch fails
        const minUnDiscounted =
          (canonicalProduct === "VISITOR" ? VISITOR_PRICE_PER_BUILDING_INR : COMPLIANCE_PRICE_PER_PROPERTY_INR) *
          propertyCount *
          (effectiveBillingCycle === "annual" ? 12 * 0.85 : 1);
        if (!effectiveCouponCode && verify.amountInr < Math.floor(minUnDiscounted)) {
          return NextResponse.json(
            { success: false, message: "Verified payment amount is less than the required plan price." },
            { status: 400 }
          );
        }
      }
    }

    const effectivePlanName =
      canonicalProduct === "VISITOR" && !String(planName).toLowerCase().includes("visitor")
        ? "Visitor Flow & Speed-Gates"
        : planName;
    const unitPriceInr =
      canonicalProduct === "VISITOR"
        ? VISITOR_PRICE_PER_BUILDING_INR
        : COMPLIANCE_PRICE_PER_PROPERTY_INR;

    const resolvedOrgId = auth.orgId || (auth.isSuperAdmin ? String(body.orgId || "platform") : "");
    if (!resolvedOrgId) {
      return NextResponse.json({ success: false, message: "Organization context required" }, { status: 403 });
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
        planName: `${effectivePlanName} (${propertyCount} ${
          canonicalProduct === "VISITOR"
            ? propertyCount === 1
              ? "Building"
              : "Buildings"
            : propertyCount === 1
              ? "Property"
              : "Properties"
        })`,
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

    try {
      const existingEnt = await db
        .select({ id: entitlements.id })
        .from(entitlements)
        .where(and(eq(entitlements.orgId, resolvedOrgId), eq(entitlements.productCode, canonicalProduct)))
        .limit(1);
      if (existingEnt.length > 0) {
        await db
          .update(entitlements)
          .set({
            status: "active",
            validUntil: endsAt,
            edition: canonicalProduct === "VISITOR" ? "per_building" : "per_property",
            updatedAt: new Date(),
          })
          .where(eq(entitlements.id, existingEnt[0].id));
      } else {
        await db.insert(entitlements).values({
          orgId: resolvedOrgId,
          productCode: canonicalProduct,
          edition: canonicalProduct === "VISITOR" ? "per_building" : "per_property",
          addons: [{ propertyCount, unitPrice: unitPriceInr }],
          status: "active",
          validUntil: endsAt,
        });
      }
    } catch {}

    const curSettings = await getOrgVcSettings(resolvedOrgId);
    const prevLicensed = Number((curSettings.approvalRules as any)?.licensed_property_count || 0);
    const prevVisitorLicensed = Number((curSettings.approvalRules as any)?.visitor_licensed_building_count || 0);
    const isVisitorProduct = ["VISITOR", "VC", "CAFM"].includes(canonicalProduct);
    await upsertOrgVcSettings(resolvedOrgId, {
      approvalRules: {
        ...curSettings.approvalRules,
        licensed_property_count: prevLicensed + propertyCount,
        ...(isVisitorProduct
          ? {
              visitor_licensed_building_count: prevVisitorLicensed + propertyCount,
              visitor_unlimited_buildings: canonicalProduct === "CAFM",
            }
          : {}),
        unit_price_inr: unitPriceInr,
      } as any,
    });

    const res = NextResponse.json({
      success: true,
      propertyCount,
      message: `Payment successfully verified! License active for ${propertyCount} ${propertyCount === 1 ? "property" : "properties"}.`,
      subscription,
      redirectUrl: canonicalProduct === "VISITOR" ? "/vc/dashboard" : "/vc/compliance",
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
