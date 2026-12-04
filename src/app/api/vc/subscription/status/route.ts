import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { vcSubscriptions } from "@/db/visitor-compliance-schema";
import { entitlements } from "@/db/schema";
import { and, eq, desc } from "drizzle-orm";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { getVisitorEntitlements, getComplianceEntitlements, COMPLIANCE_PRICE_PER_PROPERTY_INR } from "@/lib/vc-entitlements";
import { getOrgVcSettings } from "@/lib/vc-visitor-helpers";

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

    const subs = await db
      .select()
      .from(vcSubscriptions)
      .where(and(eq(vcSubscriptions.orgId, orgId), eq(vcSubscriptions.status, "active")))
      .orderBy(desc(vcSubscriptions.createdAt))
      .limit(1);

    if (subs.length > 0) {
      const sub = subs[0];
      const isExpired = sub.endsAt ? new Date(sub.endsAt) < new Date() : false;

      if (!isExpired) {
        const visitorEntitlements = getVisitorEntitlements(sub.planName);
        const complianceEntitlements = getComplianceEntitlements(sub.planName);
        const settings = await getOrgVcSettings(orgId).catch(() => null);
        const licensedPropertyCount = Number((settings?.approvalRules as any)?.licensed_property_count || 1);
        const unlimitedTestCoupon = Boolean((settings?.approvalRules as any)?.unlimited_test_coupon || sub.couponCode === "OFFICEX001");

        return NextResponse.json({
          subscribed: true,
          status: "active",
          planName: sub.planName,
          couponCode: sub.couponCode,
          amount: sub.amount,
          endsAt: sub.endsAt,
          unitPriceInr: COMPLIANCE_PRICE_PER_PROPERTY_INR,
          licensedPropertyCount,
          unlimitedProperties: unlimitedTestCoupon || complianceEntitlements.tier === "cafm",
          visitorEntitlements,
          complianceEntitlements,
        });
      }
    }

    // Fallback: check general platform entitlements table (in case subscribed via /operate/pricing)
    const entRows = await db
      .select()
      .from(entitlements)
      .where(and(eq(entitlements.orgId, orgId), eq(entitlements.status, "active")))
      .orderBy(desc(entitlements.updatedAt))
      .limit(5);

    const activeVcEnt = entRows.find((e) =>
      ["CAFM", "COMPLIANCE", "VISITOR"].includes(String(e.productCode || "").toUpperCase())
    );
    if (activeVcEnt) {
      const code = String(activeVcEnt.productCode || "").toUpperCase();
      const planStr = code === "CAFM" ? "cafm" : code === "COMPLIANCE" ? "compliance" : "visitor pro";
      return NextResponse.json({
        subscribed: true,
        status: "active",
        planName: planStr,
        unitPriceInr: COMPLIANCE_PRICE_PER_PROPERTY_INR,
        licensedPropertyCount: 99,
        unlimitedProperties: true,
        visitorEntitlements: getVisitorEntitlements(planStr),
        complianceEntitlements: getComplianceEntitlements(planStr),
      });
    }

    return NextResponse.json({
      subscribed: false,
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
