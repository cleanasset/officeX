import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { vcSubscriptions } from "@/db/visitor-compliance-schema";
import { entitlements } from "@/db/schema";
import { and, eq, desc } from "drizzle-orm";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { getVisitorEntitlements, getComplianceEntitlements, COMPLIANCE_PRICE_PER_PROPERTY_INR } from "@/lib/vc-entitlements";
import { getOrgVcSettings } from "@/lib/vc-visitor-helpers";
import { resolveOrgSuiteSubscriptions } from "@/lib/subscription/org-plan-resolver";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json(
        {
          subscribed: false,
          status: "unauthenticated",
          visitorEntitlements: getVisitorEntitlements("none"),
          complianceEntitlements: getComplianceEntitlements("none"),
        },
        { status: 401 }
      );
    }

    const auth = getAuthContext(req);
    if (auth.isSuperAdmin) {
      return NextResponse.json({
        subscribed: true,
        status: "active",
        planName: "CAFM Enterprise Sovereign Pass",
        visitorEntitlements: getVisitorEntitlements("cafm"),
        complianceEntitlements: getComplianceEntitlements("cafm"),
      });
    }

    const { searchParams } = new URL(req.url);
    const orgId = auth.orgId || searchParams.get("orgId") || "";
    if (!orgId) {
      return NextResponse.json({
        subscribed: false,
        status: "inactive",
        visitorEntitlements: getVisitorEntitlements("none"),
        complianceEntitlements: getComplianceEntitlements("none"),
      });
    }

    const now = new Date();
    const [subs, entRows, suiteSubs] = await Promise.all([
      db
        .select()
        .from(vcSubscriptions)
        .where(and(eq(vcSubscriptions.orgId, orgId), eq(vcSubscriptions.status, "active")))
        .orderBy(desc(vcSubscriptions.createdAt)),
      db
        .select()
        .from(entitlements)
        .where(and(eq(entitlements.orgId, orgId), eq(entitlements.status, "active")))
        .orderBy(desc(entitlements.updatedAt)),
      resolveOrgSuiteSubscriptions(orgId, auth.userEmail),
    ]);

    const activeSubs = subs.filter((s) => !s.endsAt || new Date(s.endsAt) >= now);
    const activeEnts = entRows.filter((e) => !e.validUntil || new Date(e.validUntil) >= now);

    const visitorRank: Record<string, number> = { none: 0, starter: 1, pro: 2, cafm: 3 };
    const complianceRank: Record<string, number> = { none: 0, essential: 1, enterprise: 2, cafm: 3 };

    let bestVisitor = getVisitorEntitlements("none");
    let bestCompliance = getComplianceEntitlements("none");

    for (const s of activeSubs) {
      const vEnt = getVisitorEntitlements(s.planName);
      if ((visitorRank[vEnt.tier] ?? 0) > (visitorRank[bestVisitor.tier] ?? 0)) {
        bestVisitor = vEnt;
      }
      const cEnt = getComplianceEntitlements(s.planName);
      if ((complianceRank[cEnt.tier] ?? 0) > (complianceRank[bestCompliance.tier] ?? 0)) {
        bestCompliance = cEnt;
      }
    }

    for (const e of activeEnts) {
      const code = String(e.productCode || "").toUpperCase();
      if (!["CAFM", "COMPLIANCE", "VISITOR", "VC"].includes(code)) continue;
      const planStr =
        code === "CAFM" ? "cafm" : code === "COMPLIANCE" ? "compliance" : code === "VC" ? "commercial pass" : "visitor pro";
      const vEnt = getVisitorEntitlements(planStr);
      if ((visitorRank[vEnt.tier] ?? 0) > (visitorRank[bestVisitor.tier] ?? 0)) {
        bestVisitor = vEnt;
      }
      const cEnt = getComplianceEntitlements(planStr);
      if ((complianceRank[cEnt.tier] ?? 0) > (complianceRank[bestCompliance.tier] ?? 0)) {
        bestCompliance = cEnt;
      }
    }

    let suitePrimaryPlanName = "";
    let suiteEndsAt: string | null = null;
    let suiteCoupon: string | null = null;
    for (const s of suiteSubs) {
      const planStr = s.isAllInOne ? "cafm" : s.planName || s.planId;
      const vEnt = getVisitorEntitlements(planStr);
      if ((visitorRank[vEnt.tier] ?? 0) > (visitorRank[bestVisitor.tier] ?? 0)) {
        bestVisitor = vEnt;
        suitePrimaryPlanName = s.planName || suitePrimaryPlanName;
        suiteEndsAt = s.endsAt || suiteEndsAt;
        suiteCoupon = s.couponCode || suiteCoupon;
      }
      const cEnt = getComplianceEntitlements(planStr);
      if ((complianceRank[cEnt.tier] ?? 0) > (complianceRank[bestCompliance.tier] ?? 0)) {
        bestCompliance = cEnt;
        suitePrimaryPlanName = s.planName || suitePrimaryPlanName;
        suiteEndsAt = s.endsAt || suiteEndsAt;
        suiteCoupon = s.couponCode || suiteCoupon;
      }
    }

    const visitorSubscribed = bestVisitor.tier !== "none";
    const complianceSubscribed = bestCompliance.tier !== "none";

    if (visitorSubscribed || complianceSubscribed) {
      const primarySub = activeSubs[0];
      const settings = await getOrgVcSettings(orgId).catch(() => null);
      const licensedPropertyCount = Number((settings?.approvalRules as any)?.licensed_property_count || 1);
      const unlimitedTestCoupon = Boolean(
        (settings?.approvalRules as any)?.unlimited_test_coupon ||
          activeSubs.some((s) => s.couponCode === "OFFICEX001") ||
          suiteSubs.some((s) => s.couponCode === "OFFICEX001")
      );

      return NextResponse.json({
        subscribed: true,
        visitorSubscribed,
        complianceSubscribed,
        status: "active",
        planName: primarySub?.planName || suitePrimaryPlanName || bestCompliance.tierName || bestVisitor.tierName,
        couponCode: primarySub?.couponCode || suiteCoupon || null,
        amount: primarySub?.amount || "0.00",
        endsAt: primarySub?.endsAt || suiteEndsAt || null,
        unitPriceInr: COMPLIANCE_PRICE_PER_PROPERTY_INR,
        licensedPropertyCount: activeSubs.length === 0 ? 99 : licensedPropertyCount,
        unlimitedProperties:
          unlimitedTestCoupon || bestCompliance.tier === "cafm" || activeSubs.length === 0,
        visitorEntitlements: bestVisitor,
        complianceEntitlements: bestCompliance,
      });
    }

    return NextResponse.json({
      subscribed: false,
      visitorSubscribed: false,
      complianceSubscribed: false,
      status: "inactive",
      visitorEntitlements: getVisitorEntitlements("none"),
      complianceEntitlements: getComplianceEntitlements("none"),
    });
  } catch (err: any) {
    console.error("Error checking subscription status:", err);
    return NextResponse.json(
      { subscribed: false, error: err.message },
      { status: 500 }
    );
  }
}
