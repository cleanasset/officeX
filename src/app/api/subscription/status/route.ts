import { NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { db } from "@/db";
import { entitlements } from "@/db/schema";
import { vcSubscriptions } from "@/db/visitor-compliance-schema";
import { eq, and, desc, inArray } from "drizzle-orm";
import { getDeterministicOrgId } from "@/lib/rent-roll/ensure-org";
import { resolveWorkspaceDelegationScopeByEmail } from "@/lib/rent-roll/delegation-access";
import { extractVerifiedSession } from "@/lib/auth-server";
import { getAuthContext } from "@/lib/rent-roll/auth-context";
import { validateCsrf } from "@/lib/csrf";
import {
  incrementAdminCouponUsage,
  validateAdminCouponForUser,
  verifyRazorpayTransaction,
} from "@/lib/subscription-billing";

export const dynamic = "force-dynamic";

type ModuleEntitlements = {
  allInOne: boolean;
  rentRoll: boolean;
  visitors: boolean;
  ppm: boolean;
  compliance: boolean;
  helpdesk: boolean;
  leaseCrm: boolean;
};

function resolveModules(planId: string, isAdmin: boolean): ModuleEntitlements {
  const p = (planId || "").toLowerCase().trim();
  const isRentRollOnly =
    p === "rr" ||
    p === "commercial-suite" ||
    p.includes("rentroll") ||
    p.includes("rent-roll");

  const isAllInOne =
    isAdmin ||
    (!isRentRollOnly && (
      p.includes("cafm") ||
      p.includes("all-in-one") ||
      p.includes("all_in_one") ||
      p.includes("bundle") ||
      p.includes("reit") ||
      p === "enterprise"
    ));

  const isRentRoll =
    isAllInOne ||
    isRentRollOnly ||
    p.includes("starter") ||
    p.includes("growth") ||
    p.includes("campus") ||
    p.includes("techpark");
  const isVisitors = isAllInOne || p.includes("visitor") || p === "vc";
  const isPpm = isAllInOne || p === "ppm" || p.includes("ppm") || p.includes("maintenance");
  const isCompliance = isAllInOne || p.includes("compliance") || p === "vc";
  const isHelpdesk = isAllInOne || p.includes("helpdesk");
  const isLeaseCrm = isAllInOne || p === "crm" || p.includes("crm") || p.includes("lease");

  return {
    allInOne: isAllInOne,
    rentRoll: isRentRoll,
    visitors: isVisitors,
    ppm: isPpm,
    compliance: isCompliance,
    helpdesk: isHelpdesk,
    leaseCrm: isLeaseCrm,
  };
}

function mergeModules(a: ModuleEntitlements, b: ModuleEntitlements): ModuleEntitlements {
  const allInOne = a.allInOne || b.allInOne;
  return {
    allInOne,
    rentRoll: allInOne || a.rentRoll || b.rentRoll,
    visitors: allInOne || a.visitors || b.visitors,
    ppm: allInOne || a.ppm || b.ppm,
    compliance: allInOne || a.compliance || b.compliance,
    helpdesk: allInOne || a.helpdesk || b.helpdesk,
    leaseCrm: allInOne || a.leaseCrm || b.leaseCrm,
  };
}

const EMPTY_MODULES = {
  allInOne: false,
  rentRoll: false,
  visitors: false,
  ppm: false,
  compliance: false,
  helpdesk: false,
  leaseCrm: false,
};

export async function GET(request: Request) {
  try {
    const verifiedSession = extractVerifiedSession(request);
    const auth = getAuthContext(request);
    const hasAuth = verifiedSession.authenticated || auth.isAuthenticated;

    if (!hasAuth) {
      return NextResponse.json({ error: "Authentication required to view subscription status." }, { status: 401 });
    }

    const callerEmail = (verifiedSession.email || auth.userEmail || "").toLowerCase().trim() || null;
    const isMasterAdmin = verifiedSession.isSuperAdmin || auth.isSuperAdmin;

    const { searchParams } = new URL(request.url);
    const requestedEmail = searchParams.get("email")?.toLowerCase().trim();

    // Prevent cross-user subscription probing
    if (requestedEmail && callerEmail && requestedEmail !== callerEmail && !isMasterAdmin) {
      return NextResponse.json(
        { error: "Access denied. You may only check your own subscription status." },
        { status: 403 }
      );
    }

    const email = requestedEmail || callerEmail;

    if (isMasterAdmin && (!requestedEmail || requestedEmail === callerEmail)) {
      const adminModules = resolveModules("reit-mega", true);
      const res = NextResponse.json({
        subscribed: true,
        email,
        plan: "reit-mega",
        plan_name: "REIT Mega-Portfolio",
        billing_cycle: "annual",
        duration_months: 12,
        isAdmin: true,
        role: "super_admin",
        days_remaining: 365,
        subscribed_sqft: 500000000,
        totalPortfolioSqft: 0,
        remaining_sqft: 500000000,
        starts_at: new Date(Date.now() - 30 * 86400000).toISOString(),
        ends_at: new Date(Date.now() + 365 * 86400000).toISOString(),
        modules: adminModules,
        activeModuleKeys: Object.keys(adminModules).filter(k => k !== "allInOne"),
        activeModulesCount: 6,
        message: "Executive Super Administrator Sovereign Access"
      }, { status: 200 });
      res.cookies.set("officex_subscription", "active", { path: "/", maxAge: 31536000, sameSite: "lax" });
      res.cookies.set("officex_owner_subscribed", "true", { path: "/", maxAge: 31536000, sameSite: "lax" });
      res.cookies.set("officex_subscription_status", "active", { path: "/", maxAge: 31536000, sameSite: "lax" });
      return res;
    }

    if (!email) {
      return NextResponse.json({
        subscribed: false,
        plan: "none",
        subscribed_sqft: 0,
        totalPortfolioSqft: 0,
        remaining_sqft: 0,
        modules: EMPTY_MODULES,
        activeModuleKeys: [],
        activeModulesCount: 0,
        message: "No email provided"
      }, { status: 200 });
    }

    const userOrgId = getDeterministicOrgId(email);

    // Calculate current portfolio sqft strictly for the user's organization
    let totalPortfolioSqft = 0;
    try {
      const { data: propRows } = await supabase
        .from("property")
        .select("total_leasable_area_sqft")
        .eq("org_id", userOrgId)
        .is("deleted_at", null);
      if (Array.isArray(propRows)) {
        totalPortfolioSqft = propRows.reduce((sum, p) => sum + (Number(p.total_leasable_area_sqft) || 0), 0);
      }
    } catch {
      // Non-blocking
    }

    // 2. Check users table for super_admin role
    try {
      const { data: userData } = await supabase
        .from("users")
        .select("role")
        .eq("email", email)
        .maybeSingle();

      if (userData?.role === "super_admin") {
        const adminModules = resolveModules("reit-mega", true);
        const res = NextResponse.json({
          subscribed: true,
          email,
          plan: "reit-mega",
          plan_name: "REIT Mega-Portfolio",
          billing_cycle: "annual",
          duration_months: 12,
          isAdmin: true,
          role: "super_admin",
          days_remaining: 365,
          subscribed_sqft: 500000000,
          totalPortfolioSqft,
          remaining_sqft: 500000000,
          modules: adminModules,
          activeModuleKeys: Object.keys(adminModules).filter(k => k !== "allInOne"),
          activeModulesCount: 6,
        }, { status: 200 });
        res.cookies.set("officex_subscription", "active", { path: "/", maxAge: 31536000, sameSite: "lax" });
        return res;
      }
    } catch {
      // Non-blocking
    }

    // Collect unified active subscriptions across user_subscriptions, system_kv_store, entitlements & vc_subscriptions
    let isSubscribedAny = false;
    let mergedModules: ModuleEntitlements = { ...EMPTY_MODULES };
    let primaryPlan = "none";
    let primaryPlanName = "";
    let primaryBillingCycle = "monthly";
    let primaryDurationMonths = 1;
    let primaryStartsAt = "";
    let primaryEndsAt = "";
    let primaryPaymentId: string | null = null;
    let primaryCoupon: string | null = null;
    let maxEndsAtMs = 0;
    let bestSubscribedSqft: number | null = null;

    // 3. Query PostgreSQL user_subscriptions table for all active unexpired subscriptions
    try {
      const nowIso = new Date().toISOString();
      const { data: dbSubs, error: dbErr } = await supabase
        .from("user_subscriptions")
        .select("*")
        .eq("email", email)
        .eq("status", "active")
        .gt("ends_at", nowIso)
        .order("ends_at", { ascending: false })
        .limit(20);

      if (!dbErr && Array.isArray(dbSubs) && dbSubs.length > 0) {
        for (const dbSub of dbSubs) {
          isSubscribedAny = true;
          const planKey = dbSub.plan_id || "commercial-suite";
          mergedModules = mergeModules(mergedModules, resolveModules(planKey, false));
          const endsAtMs = new Date(dbSub.ends_at).getTime();
          if (endsAtMs >= maxEndsAtMs) {
            maxEndsAtMs = endsAtMs;
            primaryPlan = planKey;
            primaryPlanName = dbSub.plan_name || "OfficeX Commercial Suite";
            primaryBillingCycle = dbSub.billing_cycle || "monthly";
            primaryDurationMonths = dbSub.duration_months || 1;
            primaryStartsAt = dbSub.starts_at;
            primaryEndsAt = dbSub.ends_at;
            primaryPaymentId = dbSub.payment_id;
            primaryCoupon = dbSub.coupon_code;
          }
          const subSqft = Number(dbSub.metadata?.subscribed_sqft || 0);
          if (subSqft > 0) {
            bestSubscribedSqft = Math.max(bestSubscribedSqft || 0, subSqft);
          }
        }
      }
    } catch (e) {
      console.warn("user_subscriptions lookup error:", e);
    }

    // 4. Secondary lookup: check system_kv_store for unexpired active subscription
    try {
      const { data: kvData } = await supabase
        .from("system_kv_store")
        .select("data")
        .eq("key", "officex_user_subscriptions")
        .maybeSingle();

      const subsMap = (kvData?.data as Record<string, any>) || {};
      const userSub = subsMap[email];

      if (userSub && userSub.status === "active") {
        const endsAtStr = userSub.endsAt || userSub.ends_at;
        const endsAtMs = endsAtStr ? new Date(endsAtStr).getTime() : Date.now() + 30 * 86400000;

        if (endsAtMs > Date.now()) {
          isSubscribedAny = true;
          const planKey = userSub.plan || "commercial-suite";
          mergedModules = mergeModules(mergedModules, resolveModules(planKey, false));
          if (endsAtMs >= maxEndsAtMs) {
            maxEndsAtMs = endsAtMs;
            primaryPlan = planKey;
            primaryPlanName = userSub.plan_name || primaryPlanName || "OfficeX Commercial Suite";
            primaryBillingCycle = userSub.billing_cycle || "monthly";
            primaryDurationMonths = userSub.duration_months || 1;
            primaryStartsAt = userSub.startsAt || userSub.starts_at || new Date().toISOString();
            primaryEndsAt = endsAtStr || new Date(endsAtMs).toISOString();
            primaryPaymentId = userSub.paymentId || primaryPaymentId;
            primaryCoupon = userSub.coupon || primaryCoupon;
          }
          const subSqft = Number(userSub.subscribed_sqft || 0);
          if (subSqft > 0) {
            bestSubscribedSqft = Math.max(bestSubscribedSqft || 0, subSqft);
          }
        }
      }
    } catch {
      // Non-blocking
    }

    // 5. Tertiary lookup: check modular entitlements table (written by /api/pricing/subscribe)
    try {
      const now = new Date();
      const orgEnts = await db
        .select()
        .from(entitlements)
        .where(and(eq(entitlements.orgId, userOrgId), eq(entitlements.status, "active")));

      for (const ent of orgEnts) {
        if (ent.validUntil && new Date(ent.validUntil).getTime() <= now.getTime()) continue;
        isSubscribedAny = true;
        const code = (ent.productCode || "").toLowerCase().trim();
        const modPlanKey =
          code === "cafm" ? `cafm-${ent.edition || "pro"}` :
          code === "rr" ? "rent-roll" :
          code === "ppm" ? "ppm" :
          code === "visitor" ? "visitor" :
          code === "compliance" ? "compliance" :
          code === "crm" ? "crm" :
          code === "helpdesk" ? "helpdesk" : code;
        mergedModules = mergeModules(mergedModules, resolveModules(modPlanKey, false));
        const endsAtMs = ent.validUntil ? new Date(ent.validUntil).getTime() : Date.now() + 30 * 86400000;
        if (endsAtMs >= maxEndsAtMs) {
          maxEndsAtMs = endsAtMs;
          if (primaryPlan === "none") {
            primaryPlan = modPlanKey;
            primaryPlanName = code === "cafm" ? `CAFM ${ent.edition || "Pro"}` : modPlanKey.toUpperCase();
            primaryEndsAt = new Date(endsAtMs).toISOString();
            primaryStartsAt = ent.updatedAt ? new Date(ent.updatedAt).toISOString() : new Date().toISOString();
          }
        }
      }
    } catch {
      // Non-blocking
    }

    // 6. Check Visitor, Compliance & PPM standalone subscription table
    try {
      const vcSubs = await db
        .select()
        .from(vcSubscriptions)
        .where(and(eq(vcSubscriptions.orgId, userOrgId), eq(vcSubscriptions.status, "active")))
        .orderBy(desc(vcSubscriptions.createdAt))
        .limit(10);

      for (const sub of vcSubs) {
        const endsAtMs = sub.endsAt ? new Date(sub.endsAt).getTime() : Date.now() + 30 * 86400000;
        if (endsAtMs > Date.now()) {
          isSubscribedAny = true;
          const inferred = resolveModules(sub.planName || "vc", false);
          const hasSpecific =
            inferred.allInOne ||
            inferred.visitors ||
            inferred.compliance ||
            inferred.ppm ||
            inferred.helpdesk;
          mergedModules = mergeModules(
            mergedModules,
            hasSpecific ? inferred : resolveModules("vc", false)
          );
          if (primaryPlan === "none") {
            maxEndsAtMs = Math.max(maxEndsAtMs, endsAtMs);
            primaryPlan =
              inferred.helpdesk && !inferred.visitors && !inferred.ppm
                ? "helpdesk"
                : inferred.ppm && !inferred.visitors
                ? "ppm"
                : "vc-commercial-pass";
            primaryPlanName = sub.planName || "Visitor & Compliance Pass";
            primaryEndsAt = new Date(endsAtMs).toISOString();
          }
        }
      }
    } catch {
      // Non-blocking
    }

    if (isSubscribedAny) {
      const isPerpetual =
        primaryBillingCycle === "perpetual" ||
        maxEndsAtMs >= Date.UTC(2090, 0, 1);
      const daysRemaining = isPerpetual
        ? null
        : maxEndsAtMs > 0
          ? Math.max(1, Math.ceil((maxEndsAtMs - Date.now()) / (1000 * 60 * 60 * 24)))
          : 30;
      const activeKeys = Object.entries(mergedModules).filter(([k, v]) => v && k !== "allInOne").map(([k]) => k);
      const effectiveSqftCap = bestSubscribedSqft && bestSubscribedSqft > 0
        ? bestSubscribedSqft
        : (totalPortfolioSqft > 0 ? totalPortfolioSqft : null);

      const res = NextResponse.json({
        subscribed: true,
        email,
        plan: primaryPlan,
        plan_name: primaryPlanName || "OfficeX Commercial Suite",
        billing_cycle: isPerpetual ? "perpetual" : primaryBillingCycle,
        is_perpetual: isPerpetual,
        duration_months: isPerpetual ? 0 : primaryDurationMonths,
        starts_at: primaryStartsAt || new Date().toISOString(),
        ends_at: isPerpetual
          ? "2099-12-31T23:59:59.000Z"
          : (primaryEndsAt || new Date(Date.now() + (daysRemaining || 30) * 86400000).toISOString()),
        days_remaining: daysRemaining,
        payment_id: primaryPaymentId,
        coupon: primaryCoupon,
        subscribed_sqft: effectiveSqftCap,
        totalPortfolioSqft,
        remaining_sqft: effectiveSqftCap ? Math.max(0, effectiveSqftCap - totalPortfolioSqft) : null,
        modules: mergedModules,
        activeModuleKeys: activeKeys,
        activeModulesCount: activeKeys.length,
      }, { status: 200 });
      res.cookies.set("officex_subscription", "active", { path: "/", maxAge: 2592000, sameSite: "lax" });
      res.cookies.set("officex_owner_subscribed", "true", { path: "/", maxAge: 2592000, sameSite: "lax" });
      res.cookies.set("officex_subscription_status", "active", { path: "/", maxAge: 2592000, sameSite: "lax" });
      return res;
    }

    // 7. Delegated third-party workspace inheritance:
    // If user holds no personal owner subscription, check whether any property owner who delegated
    // a property/workspace to this user holds an active OfficeX subscription.
    if (!isSubscribedAny && email) {
      try {
        const delegationScope = await resolveWorkspaceDelegationScopeByEmail({ email });
        const ownerOrgIds = delegationScope.authorizedOrgIds.filter(Boolean);
        if (delegationScope.hasDelegatedAccess && ownerOrgIds.length > 0) {
          const ownerOrgSet = new Set(ownerOrgIds);
          let ownerSubscribed = false;

          // 7a. Check Postgres entitlements by owner orgId
          try {
            const now = new Date();
            const ownerEnts = await db
              .select()
              .from(entitlements)
              .where(and(inArray(entitlements.orgId, ownerOrgIds), eq(entitlements.status, "active")));
            for (const ent of ownerEnts) {
              if (!ent.validUntil || new Date(ent.validUntil).getTime() > now.getTime()) {
                ownerSubscribed = true;
                maxEndsAtMs = Math.max(
                  maxEndsAtMs,
                  ent.validUntil ? new Date(ent.validUntil).getTime() : Date.now() + 30 * 86400000
                );
              }
            }
          } catch {}

          // 7b. Check active user_subscriptions whose deterministic orgId matches any delegating owner org
          if (!ownerSubscribed) {
            try {
              const nowIso = new Date().toISOString();
              const { data: activeSubs } = await supabase
                .from("user_subscriptions")
                .select("email, ends_at, plan_name")
                .eq("status", "active")
                .gt("ends_at", nowIso)
                .limit(200);
              if (Array.isArray(activeSubs)) {
                for (const s of activeSubs) {
                  const sEmail = String(s.email || "").toLowerCase().trim();
                  if (sEmail && ownerOrgSet.has(getDeterministicOrgId(sEmail))) {
                    ownerSubscribed = true;
                    maxEndsAtMs = Math.max(maxEndsAtMs, new Date(s.ends_at).getTime());
                    break;
                  }
                }
              }
            } catch {}
          }

          // 7c. Check system_kv_store subscription map & persistent subscription file by owner orgId
          if (!ownerSubscribed) {
            try {
              const { data: kvData } = await supabase
                .from("system_kv_store")
                .select("data")
                .eq("key", "officex_user_subscriptions")
                .maybeSingle();
              const subsMap = (kvData?.data as Record<string, any>) || {};
              for (const [kEmail, uSub] of Object.entries(subsMap)) {
                if (uSub?.status === "active" && ownerOrgSet.has(getDeterministicOrgId(kEmail.toLowerCase().trim()))) {
                  const endsAtStr = uSub.endsAt || uSub.ends_at;
                  const endsAtMs = endsAtStr ? new Date(endsAtStr).getTime() : Date.now() + 30 * 86400000;
                  if (endsAtMs > Date.now()) {
                    ownerSubscribed = true;
                    maxEndsAtMs = Math.max(maxEndsAtMs, endsAtMs);
                    break;
                  }
                }
              }
            } catch {}
          }

          if (ownerSubscribed) {
            const delegatedModules = resolveModules("commercial-suite", false);
            const activeKeys = Object.entries(delegatedModules)
              .filter(([k, v]) => v && k !== "allInOne")
              .map(([k]) => k);
            const daysRemaining = maxEndsAtMs > 0
              ? Math.max(1, Math.ceil((maxEndsAtMs - Date.now()) / (1000 * 60 * 60 * 24)))
              : 30;
            const res = NextResponse.json({
              subscribed: true,
              delegated: true,
              email,
              plan: "delegated-owner-suite",
              plan_name: "Delegated Commercial Operations Suite",
              billing_cycle: "delegated",
              duration_months: 1,
              starts_at: new Date().toISOString(),
              ends_at: new Date(maxEndsAtMs || Date.now() + 30 * 86400000).toISOString(),
              days_remaining: daysRemaining,
              payment_id: null,
              coupon: null,
              subscribed_sqft: null,
              totalPortfolioSqft,
              remaining_sqft: null,
              modules: delegatedModules,
              activeModuleKeys: activeKeys,
              activeModulesCount: activeKeys.length,
            }, { status: 200 });
            res.cookies.set("officex_subscription", "active", { path: "/", maxAge: 2592000, sameSite: "lax" });
            res.cookies.set("officex_owner_subscribed", "true", { path: "/", maxAge: 2592000, sameSite: "lax" });
            res.cookies.set("officex_subscription_status", "active", { path: "/", maxAge: 2592000, sameSite: "lax" });
            return res;
          }
        }
      } catch {
        // Non-blocking
      }
    }

    // 8. Default: User has no active paid subscription
    const unverifiedRes = NextResponse.json({
      subscribed: false,
      email,
      plan: "none",
      subscribed_sqft: 0,
      totalPortfolioSqft,
      remaining_sqft: 0,
      modules: EMPTY_MODULES,
      activeModuleKeys: [],
      activeModulesCount: 0,
      message: "Pro subscription required for Rent Roll & Financial Suite"
    }, { status: 200 });

    unverifiedRes.cookies.delete("officex_subscription");
    unverifiedRes.cookies.delete("officex_owner_subscribed");
    unverifiedRes.cookies.delete("officex_subscription_status");
    return unverifiedRes;
  } catch (error: any) {
    return NextResponse.json({
      subscribed: false,
      plan: "none",
      error: error.message
    }, { status: 200 });
  }
}

export async function POST(request: Request) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed" }, { status: 403 });
    }

    const verifiedSession = extractVerifiedSession(request);
    const auth = getAuthContext(request);
    if (!verifiedSession.authenticated && !auth.isAuthenticated) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const callerEmail = (verifiedSession.email || auth.userEmail || "").toLowerCase().trim();
    const isMasterAdmin = verifiedSession.isSuperAdmin || auth.isSuperAdmin;

    const body = await request.json();
    const email = isMasterAdmin && body.email
      ? String(body.email).toLowerCase().trim()
      : callerEmail;

    if (!email) {
      return NextResponse.json({ error: "Authenticated email is required" }, { status: 400 });
    }

    const rawCoupon = String(body.coupon || "").trim().toUpperCase();
    const rawOrderId = String(body.razorpay_order_id || body.orderId || "").trim();
    const rawPaymentId = String(body.razorpay_payment_id || body.paymentId || "").trim();
    const rawSignature = String(body.razorpay_signature || body.signature || "").trim();

    let verifiedAmount = Number(body.amount) || 0;
    let verifiedPaymentId = rawPaymentId;
    let verifiedOrderId = rawOrderId;
    let appliedCouponCode = "";

    if (isMasterAdmin && rawCoupon === "ADMIN_GRANT") {
      verifiedPaymentId = verifiedPaymentId || `ADMIN_GRANT_${Date.now()}`;
      verifiedOrderId = verifiedOrderId || `ORD_${verifiedPaymentId}`;
      appliedCouponCode = "ADMIN_GRANT";
    } else if (rawPaymentId && rawOrderId && rawSignature) {
      // Idempotency guard against replay of previously consumed Razorpay payment IDs
      const { data: dupRows } = await supabase
        .from("user_subscriptions")
        .select("id")
        .eq("payment_id", rawPaymentId)
        .limit(1);
      if (Array.isArray(dupRows) && dupRows.length > 0) {
        return NextResponse.json(
          { error: "This Razorpay payment has already been used for a subscription." },
          { status: 409 }
        );
      }

      const expectedPlanMinInr =
        body.amount && Number(body.amount) >= 1 ? Math.round(Number(body.amount)) : 1;
      const rzpVerify = await verifyRazorpayTransaction({
        orderId: rawOrderId,
        paymentId: rawPaymentId,
        signature: rawSignature,
        minAmountPaise: expectedPlanMinInr * 100,
      });
      if (!rzpVerify.verified) {
        return NextResponse.json(
          { error: rzpVerify.error || "Razorpay payment verification failed." },
          { status: 400 }
        );
      }
      verifiedAmount = rzpVerify.amountInr;
      verifiedPaymentId = rzpVerify.paymentId;
      verifiedOrderId = rzpVerify.orderId;

      if (rawCoupon && rawCoupon !== "NONE") {
        const cOutcome = await validateAdminCouponForUser({
          code: rawCoupon,
          userEmail: email,
          planId: body.plan,
        });
        if (cOutcome.valid) {
          appliedCouponCode = cOutcome.code;
          await incrementAdminCouponUsage(cOutcome.code);
        }
      }
    } else if (rawCoupon && rawCoupon !== "NONE") {
      const cOutcome = await validateAdminCouponForUser({
        code: rawCoupon,
        userEmail: email,
        planId: body.plan,
      });
      if (!cOutcome.valid || cOutcome.discountPct < 100) {
        return NextResponse.json(
          { error: cOutcome.valid ? "Partial coupons require verified Razorpay checkout." : cOutcome.message },
          { status: 400 }
        );
      }
      verifiedAmount = 0;
      appliedCouponCode = cOutcome.code;
      verifiedPaymentId = `COUPON_${cOutcome.code}_${Date.now()}`;
      verifiedOrderId = `ORD_${verifiedPaymentId}`;
      await incrementAdminCouponUsage(cOutcome.code);
    } else if (!isMasterAdmin) {
      return NextResponse.json(
        { error: "Payment verification required: supply Razorpay order, payment ID, and signature or a valid 100% admin coupon." },
        { status: 402 }
      );
    }

    const plan = (body.plan || "commercial-suite").toLowerCase().trim();
    const planName = body.plan_name || (plan === "commercial-suite" ? "OfficeX Commercial Suite" : plan === "starter" ? "Commercial Starter" : plan === "reit-mega" ? "REIT Mega-Portfolio" : "Commercial Operating Suite");

    const requestedCycle = String(body.billing_cycle || "").toLowerCase().trim();
    const isPerpetual =
      requestedCycle === "perpetual" ||
      (!requestedCycle && Number(body.duration_months) === 0) ||
      (!requestedCycle && body.duration_months === undefined);
    const durationMonths = isPerpetual
      ? 0
      : (Number(body.duration_months) || (requestedCycle === "annual" ? 12 : requestedCycle === "half_yearly" ? 6 : requestedCycle === "quarterly" ? 3 : 1));
    const billingCycle = isPerpetual
      ? "perpetual"
      : (requestedCycle || (durationMonths === 12 ? "annual" : durationMonths === 6 ? "half_yearly" : durationMonths === 3 ? "quarterly" : "monthly"));

    // One-time sq.ft capacity plans never expire (far-future sentinel keeps all existing ends_at > now checks working)
    const startsAt = new Date();
    const endsAt = isPerpetual
      ? new Date("2099-12-31T23:59:59.000Z")
      : new Date(startsAt.getTime() + (durationMonths === 12 ? 365 : durationMonths * 30) * 24 * 60 * 60 * 1000);

    // 1. Persist directly to PostgreSQL user_subscriptions table (fail honestly if BOTH DB stores fail)
    let persistedSub = false;
    let lastSubErr = "";
    try {
      const { error: insertErr } = await supabase.from("user_subscriptions").insert({
        email,
        plan_id: plan,
        plan_name: planName,
        billing_cycle: billingCycle,
        duration_months: durationMonths,
        status: "active",
        starts_at: startsAt.toISOString(),
        ends_at: endsAt.toISOString(),
        amount: verifiedAmount,
        currency: "INR",
        payment_id: verifiedPaymentId,
        razorpay_order_id: verifiedOrderId,
        coupon_code: appliedCouponCode || null,
        metadata: {
          userAgent: request.headers.get("user-agent") || "",
          subscribedAt: startsAt.toISOString(),
          requestedDuration: `${durationMonths} month(s)`,
          subscribed_sqft: body.subscribed_sqft ? Number(body.subscribed_sqft) : null,
        }
      });
      if (insertErr) {
        lastSubErr = insertErr.message;
        console.error("user_subscriptions insert error:", insertErr);
      } else {
        persistedSub = true;
      }
    } catch (insertErr: any) {
      lastSubErr = insertErr?.message || String(insertErr);
      console.error("user_subscriptions insert error:", insertErr);
    }

    // 2. Dual redundancy: sync to PostgreSQL system_kv_store
    try {
      const { data: kvData } = await supabase
        .from("system_kv_store")
        .select("data")
        .eq("key", "officex_user_subscriptions")
        .maybeSingle();

      const subsMap = (kvData?.data as Record<string, any>) || {};
      subsMap[email] = {
        status: "active",
        plan,
        plan_name: planName,
        billing_cycle: billingCycle,
        duration_months: durationMonths,
        coupon: appliedCouponCode || "PAID_CHECKOUT",
        paymentId: verifiedPaymentId,
        starts_at: startsAt.toISOString(),
        ends_at: endsAt.toISOString(),
        amount: verifiedAmount,
        subscribed_sqft: body.subscribed_sqft ? Number(body.subscribed_sqft) : null,
        updatedAt: startsAt.toISOString()
      };

      const { error: kvErr } = await supabase
        .from("system_kv_store")
        .upsert({
          key: "officex_user_subscriptions",
          data: subsMap,
          updated_at: startsAt.toISOString()
        }, { onConflict: "key" });
      if (kvErr) {
        lastSubErr = lastSubErr || kvErr.message;
        console.error("system_kv_store sync error:", kvErr);
      } else {
        persistedSub = true;
      }
    } catch (kvErr: any) {
      lastSubErr = lastSubErr || kvErr?.message || String(kvErr);
      console.error("system_kv_store sync error:", kvErr);
    }

    if (!persistedSub) {
      return NextResponse.json(
        { success: false, error: `Failed to persist subscription: ${lastSubErr || "Database error"}` },
        { status: 500 }
      );
    }

    const response = NextResponse.json({
      success: true,
      subscribed: true,
      email,
      plan,
      plan_name: planName,
      billing_cycle: billingCycle,
      duration_months: durationMonths,
      is_perpetual: isPerpetual,
      starts_at: startsAt.toISOString(),
      ends_at: endsAt.toISOString(),
      days_remaining: isPerpetual ? null : durationMonths * 30,
      subscribed_sqft: body.subscribed_sqft ? Number(body.subscribed_sqft) : null,
      message: isPerpetual
        ? `Commercial Pro capacity (${body.subscribed_sqft ? Number(body.subscribed_sqft).toLocaleString("en-IN") + " sq.ft" : "unlimited"}) activated — never expires`
        : `Commercial Pro subscription activated for ${durationMonths} month(s) until ${endsAt.toLocaleDateString("en-IN")}`
    }, { status: 200 });

    const cookieMaxAge = isPerpetual ? 365 * 86400 : durationMonths * 30 * 86400;
    response.cookies.set("officex_subscription", "active", { path: "/", maxAge: cookieMaxAge, sameSite: "lax" });
    response.cookies.set("officex_owner_subscribed", "true", { path: "/", maxAge: cookieMaxAge, sameSite: "lax" });
    response.cookies.set("officex_subscription_status", "active", { path: "/", maxAge: cookieMaxAge, sameSite: "lax" });

    return response;
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
