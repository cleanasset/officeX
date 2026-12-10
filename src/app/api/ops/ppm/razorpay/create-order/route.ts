import { NextRequest, NextResponse } from "next/server";
import Razorpay from "razorpay";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { entitlements } from "@/db/schema";
import { vcSubscriptions } from "@/db/visitor-compliance-schema";
import { validateCsrf } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { ensureTenantOrgRecord } from "@/lib/rent-roll/ensure-org";
import { incrementAdminCouponUsage, validateAdminCouponForUser } from "@/lib/subscription-billing";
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

    const propertyCount = Math.max(1, Math.floor(Number(body.propertyCount) || 1));
    const billingCycle = body.billingCycle === "annual" ? "annual" : "monthly";
    const couponCode = String(body.couponCode || "").trim();
    const orgName = String(body.orgName || "Commercial Enterprise").trim();

    const orgId = await resolvePpmOrgIdForCaller(auth, body.orgId);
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
        planId: "ppm",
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
      productCode: "PPM",
      billingCycle,
      propertyCount,
      discountPct,
    });

    if (pricing.finalAmountInr === 0 && verifiedCouponCode) {
      await ensureTenantOrgRecord(orgId, auth.clientAccountId, auth.userEmail || undefined);
      const startsAt = new Date();
      const endsAt = new Date();
      endsAt.setMonth(endsAt.getMonth() + (billingCycle === "annual" ? 12 : 1));
      const planLabel = `52-Week PPM & Asset QR (${propertyCount} ${propertyCount === 1 ? "Building" : "Buildings"})`;

      const [sub] = await db
        .insert(vcSubscriptions)
        .values({
          orgId,
          orgName,
          planName: planLabel,
          billingCycle,
          amount: "0.00",
          currency: "INR",
          couponCode: verifiedCouponCode,
          discountAmount: pricing.discountAmountInr.toFixed(2),
          razorpayOrderId: `ADMIN_COUPON_${verifiedCouponCode}_${Date.now()}`,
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

      await incrementAdminCouponUsage(verifiedCouponCode);
      await recordPpmAuditLog({
        orgId,
        actorEmail: auth.userEmail,
        action: `Activated 52-Week PPM via 100% voucher ${verifiedCouponCode} (${propertyCount} building(s))`,
        entityId: sub?.id,
      });

      const res = NextResponse.json({
        success: true,
        freeAccess: true,
        subscription: sub,
        message: `52-Week PPM activated for ${propertyCount} building(s) via coupon ${verifiedCouponCode}.`,
      });
      res.cookies.set("officex_subscription", "active", { path: "/", maxAge: 2592000, sameSite: "lax" });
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
      receipt: `ppm_${orgId.slice(0, 8)}_${Date.now()}`,
      notes: {
        orgId,
        productCode: "PPM",
        propertyCount: String(propertyCount),
        billingCycle,
        couponCode: verifiedCouponCode,
      },
    });

    return NextResponse.json({
      success: true,
      freeAccess: false,
      orderId: order.id,
      amount: order.amount,
      amountInr: pricing.finalAmountInr,
      currency: order.currency,
      key: keyId,
      propertyCount,
      billingCycle,
    });
  } catch (err: any) {
    console.error("POST /api/ops/ppm/razorpay/create-order error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to initialize payment" },
      { status: 500 }
    );
  }
}
