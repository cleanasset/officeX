import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { entitlements } from "@/db/schema";
import { vcSubscriptions } from "@/db/visitor-compliance-schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  getAuthoritativePricingConfig,
  getPpmEntitlements,
  PPM_TIERS,
} from "@/lib/ppm/ppm-entitlements";
import {
  getPpmBuildingCapacity,
  resolvePpmOrgIdForCaller,
} from "@/lib/ppm/ppm-engine";
import { resolveOrgSuiteSubscriptions } from "@/lib/subscription/org-plan-resolver";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const pricing = await getAuthoritativePricingConfig();
    if (!isAuthenticated(req)) {
      return NextResponse.json(
        {
          subscribed: false,
          status: "unauthenticated",
          ppmEntitlements: PPM_TIERS.none,
          unitPriceInr: pricing.ppmModuleMonthly,
        },
        { status: 401 }
      );
    }

    const auth = getAuthContext(req);
    const { searchParams } = new URL(req.url);
    const orgId = await resolvePpmOrgIdForCaller(auth, searchParams.get("orgId"));

    if (auth.isSuperAdmin) {
      return NextResponse.json({
        subscribed: true,
        status: "active",
        planName: "CAFM Enterprise Sovereign Pass",
        ppmEntitlements: PPM_TIERS.cafm,
        unitPriceInr: pricing.ppmModuleMonthly,
        licensedBuildings: 99,
        unlimited: true,
      });
    }

    if (!orgId) {
      return NextResponse.json({
        subscribed: false,
        status: "inactive",
        ppmEntitlements: PPM_TIERS.none,
        unitPriceInr: pricing.ppmModuleMonthly,
        licensedBuildings: 0,
        unlimited: false,
      });
    }

    const now = new Date();
    const [subs, entRows, suiteSubs, capacity] = await Promise.all([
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
      getPpmBuildingCapacity(orgId, auth.isSuperAdmin, auth.userEmail),
    ]);

    const rank: Record<string, number> = { none: 0, essentials: 1, pro: 2, cafm: 3 };
    let best = PPM_TIERS.none;
    let activePlanName = "";
    let endsAt: string | null = null;

    for (const s of subs) {
      if (s.endsAt && new Date(s.endsAt) < now) continue;
      const ent = getPpmEntitlements(s.planName);
      if ((rank[ent.tier] ?? 0) > (rank[best.tier] ?? 0)) {
        best = ent;
        activePlanName = s.planName;
        endsAt = s.endsAt ? new Date(s.endsAt).toISOString() : null;
      }
    }

    for (const e of entRows) {
      if (e.validUntil && new Date(e.validUntil) < now) continue;
      const code = String(e.productCode || "").toUpperCase();
      if (!["PPM", "CAFM"].includes(code)) continue;
      const ent = getPpmEntitlements(code === "CAFM" ? "cafm" : "ppm");
      if ((rank[ent.tier] ?? 0) > (rank[best.tier] ?? 0)) {
        best = ent;
        activePlanName = code === "CAFM" ? "CAFM Enterprise Suite" : "52-Week PPM & Asset QR";
        endsAt = e.validUntil ? new Date(e.validUntil).toISOString() : null;
      }
    }

    for (const s of suiteSubs) {
      const candidatePlan = s.isAllInOne ? "cafm" : s.planName || s.planId;
      const ent = getPpmEntitlements(candidatePlan);
      if ((rank[ent.tier] ?? 0) > (rank[best.tier] ?? 0)) {
        best = ent;
        activePlanName = s.planName || "OfficeX Commercial Suite";
        endsAt = s.endsAt;
      }
    }

    const subscribed = best.tier !== "none";
    return NextResponse.json({
      subscribed,
      status: subscribed ? "active" : "inactive",
      planName: subscribed ? activePlanName : null,
      endsAt,
      ppmEntitlements: best,
      unitPriceInr: pricing.ppmModuleMonthly,
      licensedBuildings: subscribed ? capacity.licensedBuildings : 0,
      unlimited: subscribed && capacity.unlimited,
    });
  } catch (err: any) {
    console.error("GET /api/ops/ppm/subscription/status error:", err);
    return NextResponse.json(
      { subscribed: false, status: "error", message: err?.message || "Failed to load status" },
      { status: 500 }
    );
  }
}
