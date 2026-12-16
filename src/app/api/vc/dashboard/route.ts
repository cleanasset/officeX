import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  vcVisitors,
  vcVisits,
  vcAccessPasses,
  vcSubscriptions,
  cmObligations,
  cmIncidents,
  cmCapa,
  cmPermits,
} from "@/db/visitor-compliance-schema";
import { property } from "@/db/schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canAccessVisitForRole,
  computeVisitorAnalytics,
  emitOverstayAlertsIfNeeded,
  getOrgVcSettings,
  resolveVisitorOrgIdForCaller,
  toIstDateKey,
} from "@/lib/vc-visitor-helpers";
import { computeWeightedComplianceSummary } from "@/lib/cm-compliance-helpers";
import { getVisitorEntitlements, getComplianceEntitlements } from "@/lib/vc-entitlements";
import { resolveOrgSuiteSubscriptions } from "@/lib/subscription/org-plan-resolver";
import { eq, and, desc, inArray, sql } from "drizzle-orm";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const { searchParams } = new URL(req.url);
    const orgId = await resolveVisitorOrgIdForCaller(auth, searchParams.get("orgId"));
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }
    const propertyId = searchParams.get("propertyId");
    const dateFrom = searchParams.get("dateFrom");
    const dateTo = searchParams.get("dateTo");

    const settings = await getOrgVcSettings(orgId);
    const overstayGraceMs = (settings.approvalRules.overstay_grace_minutes ?? 15) * 60 * 1000;

    // 0. Fetch Active Subscription strictly scoped to this org (vcSubscriptions + suite subscriptions)
    const [subscriptionRecord, suiteSubs] = await Promise.all([
      db
        .select()
        .from(vcSubscriptions)
        .where(and(eq(vcSubscriptions.orgId, orgId), eq(vcSubscriptions.status, "active")))
        .orderBy(desc(vcSubscriptions.createdAt))
        .limit(1),
      resolveOrgSuiteSubscriptions(orgId, auth.userEmail),
    ]);

    const suiteMatch = suiteSubs.find(
      (s) =>
        s.isAllInOne ||
        getVisitorEntitlements(s.planName || s.planId).tier !== "none" ||
        getComplianceEntitlements(s.planName || s.planId).tier !== "none"
    );

    const vcSub = subscriptionRecord[0] || null;
    const vcVisitorTier = getVisitorEntitlements(vcSub?.planName).tier;
    const suiteIsHigher =
      Boolean(suiteMatch) &&
      (!vcSub || (suiteMatch!.isAllInOne && vcVisitorTier !== "cafm"));

    const subscription =
      suiteIsHigher && suiteMatch
        ? {
            status: "active",
            planName: suiteMatch.planName,
            billingCycle: "annual",
            couponCode: suiteMatch.couponCode,
            amount: "0.00",
            createdAt: vcSub?.createdAt || null,
          }
        : vcSub
        ? {
            status: vcSub.status,
            planName: vcSub.planName,
            billingCycle: vcSub.billingCycle,
            couponCode: vcSub.couponCode,
            amount: vcSub.amount,
            createdAt: vcSub.createdAt,
          }
        : null;

    // 1. Fetch visits with visitor & pass info
    const rawVisits = await db
      .select({
        id: vcVisits.id,
        visitorId: vcVisits.visitorId,
        visitorName: vcVisitors.name,
        company: vcVisitors.company,
        mobile: vcVisitors.mobile,
        visitorType: vcVisitors.visitorType,
        photoUrl: vcVisitors.photoUrl,
        propertyId: vcVisits.propertyId,
        propertyName: vcVisits.propertyName,
        floor: vcVisits.floor,
        zoneId: vcVisits.zoneId,
        hostUserId: vcVisits.hostUserId,
        hostEmail: vcVisits.hostEmail,
        hostName: vcVisits.hostName,
        tenantId: vcVisits.tenantId,
        tenantName: vcVisits.tenantName,
        purpose: vcVisits.purpose,
        visitStart: vcVisits.visitStart,
        visitEnd: vcVisits.visitEnd,
        status: vcVisits.status,
        approvalStatus: vcVisits.approvalStatus,
        checkinAt: vcVisits.checkinAt,
        checkoutAt: vcVisits.checkoutAt,
        riskLevel: vcVisits.riskLevel,
        passNumber: vcAccessPasses.passNumber,
      })
      .from(vcVisits)
      .leftJoin(vcVisitors, eq(vcVisits.visitorId, vcVisitors.id))
      .leftJoin(vcAccessPasses, eq(vcAccessPasses.visitId, vcVisits.id))
      .where(eq(vcVisits.orgId, orgId))
      .orderBy(desc(vcVisits.createdAt))
      .limit(1000);

    const nowMs = Date.now();
    const dateFromMs = dateFrom ? new Date(`${dateFrom}T00:00:00+05:30`).getTime() : null;
    const dateToMs = dateTo ? new Date(`${dateTo}T23:59:59+05:30`).getTime() : null;

    const visits = rawVisits
      .filter((v) => canAccessVisitForRole(auth, v))
      .filter((v) => {
        if (propertyId && propertyId !== "ALL") {
          if (v.propertyId && v.propertyId !== propertyId) return false;
          if (!v.propertyId) return false;
        }
        if (dateFromMs || dateToMs) {
          const vs = v.visitStart ? new Date(v.visitStart).getTime() : 0;
          if (dateFromMs && vs < dateFromMs) return false;
          if (dateToMs && vs > dateToMs) return false;
        }
        return true;
      })
      .map((v) => {
        const isOverstay =
          (v.status === "checked_in" || v.status === "overstay") &&
          Boolean(v.checkinAt) &&
          !v.checkoutAt &&
          nowMs > new Date(v.visitEnd).getTime() + overstayGraceMs;
        return {
          ...v,
          status: isOverstay ? "overstay" : v.status,
          isOverstay,
        };
      });

    void emitOverstayAlertsIfNeeded(
      orgId,
      visits
        .filter((v) => v.isOverstay)
        .map((v) => ({
          visitId: v.id,
          name: v.visitorName || "Visitor",
          passNumber: v.passNumber,
          propertyName: v.propertyName,
          hostName: v.hostName,
        }))
    );

    const analytics = computeVisitorAnalytics(visits, nowMs);

    // Compute real Visitor KPIs (scoped to IST today unless user explicitly selects a dateFrom/dateTo range)
    const todayIstKey = toIstDateKey(new Date(nowMs));
    const totalExpected =
      dateFromMs || dateToMs
        ? visits.length
        : visits.filter((v) => {
            const vsKey = v.visitStart ? toIstDateKey(new Date(v.visitStart)) : "";
            const ciKey = v.checkinAt ? toIstDateKey(new Date(v.checkinAt)) : "";
            return vsKey === todayIstKey || ciKey === todayIstKey;
          }).length;
    const checkedIn = visits.filter((v) => v.status === "checked_in" || v.status === "overstay").length;
    const insideNow = visits.filter(
      (v) => (v.status === "checked_in" || v.status === "overstay") && !v.checkoutAt
    ).length;
    const checkedOut = visits.filter((v) => v.status === "checked_out").length;
    const overstays = visits.filter((v) => v.isOverstay).length;
    const pendingApprovals = visits.filter((v) => v.approvalStatus === "pending").length;
    const vipCount = visits.filter((v) => v.visitorType === "vip").length;
    const deniedCount = visits.filter(
      (v) => v.status === "denied" || v.approvalStatus === "rejected"
    ).length;

    // 2. Fetch Compliance Obligations (only non-tenant roles) & evaluate BR-C03 weighted score
    const isHostOnly = auth.role === "tenant" || auth.role === "occupant";
    const allObligations = !isHostOnly
      ? await db
          .select()
          .from(cmObligations)
          .where(eq(cmObligations.orgId, orgId))
          .orderBy(desc(cmObligations.nextDueDate))
      : [];

    const { evaluated: evalObs, summary: compSummary } = computeWeightedComplianceSummary(allObligations, 30);
    const obligations = evalObs.slice(0, 10);
    const totalObligations = compSummary.totalObligations;
    const compliantObligations = compSummary.compliantCount;
    const dueSoonObligations = compSummary.dueSoonCount;
    const overdueObligations = compSummary.overdueCount;
    const complianceScore = totalObligations > 0 ? compSummary.complianceScore : 0;

    // 3. Fetch Incidents, CAPAs & Permits strictly scoped to org's properties/owner
    const orgProps = !isHostOnly
      ? await db
          .select({ id: property.id })
          .from(property)
          .where(and(eq(property.org_id, orgId), sql`${property.deleted_at} IS NULL`))
      : [];
    const orgPropIds = orgProps.map((p) => p.id);

    const incidents =
      orgPropIds.length > 0
        ? await db
            .select()
            .from(cmIncidents)
            .where(inArray(cmIncidents.propertyId, orgPropIds))
            .orderBy(desc(cmIncidents.occurredAt))
            .limit(5)
        : [];

    const capas = !isHostOnly
      ? await db
          .select()
          .from(cmCapa)
          .where(auth.isSuperAdmin ? sql`1=1` : eq(cmCapa.ownerId, orgId))
          .orderBy(desc(cmCapa.dueDate))
          .limit(5)
      : [];

    const permits =
      orgPropIds.length > 0
        ? await db
            .select()
            .from(cmPermits)
            .where(inArray(cmPermits.propertyId, orgPropIds))
            .orderBy(desc(cmPermits.validTo))
            .limit(5)
        : [];

    return NextResponse.json({
      success: true,
      data: {
        visitorStats: {
          expectedToday: totalExpected,
          checkedIn,
          insideNow,
          checkedOut,
          overstays,
          pendingApprovals,
          vipCount,
          deniedCount,
          emergencyActive: Boolean(settings.badgeTemplate.emergency_active),
        },
        visitorAnalytics: analytics,
        recentVisits: visits.slice(0, 20),
        complianceStats: {
          score: complianceScore,
          totalObligations,
          compliantCount: compliantObligations,
          dueSoonCount: dueSoonObligations,
          overdueCount: overdueObligations,
          openIncidents: incidents.filter((i) => i.status !== "closed").length,
          openCapa: capas.filter((c) => c.status !== "closed").length,
          activePermits: permits.filter(
            (p) => p.status === "active" || p.status === "approved"
          ).length,
        },
        recentObligations: obligations,
        recentIncidents: incidents,
        recentCapas: capas,
        recentPermits: permits,
        subscription,
        entitlements: {
          visitor: getVisitorEntitlements(subscription?.planName),
          compliance: getComplianceEntitlements(subscription?.planName),
        },
      },
    });
  } catch (err: any) {
    console.error("Dashboard data fetch error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to load dashboard data" },
      { status: 500 }
    );
  }
}
