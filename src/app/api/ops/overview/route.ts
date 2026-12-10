import { NextRequest, NextResponse } from "next/server";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { helpdeskTickets, property } from "@/db/schema";
import { ppmAssets, ppmSchedules } from "@/db/ppm-schema";
import { cmObligations } from "@/db/visitor-compliance-schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { computeWeightedComplianceSummary } from "@/lib/cm-compliance-helpers";
import { computeLiveSlaState, normalizeTicketStatus } from "@/lib/helpdesk/helpdesk-engine";
import {
  canRoleReadPpm,
  computePpmStats,
  resolvePpmOrgIdForCaller,
} from "@/lib/ppm/ppm-engine";
import { toIstDateKey } from "@/lib/vc-visitor-helpers";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleReadPpm(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const { searchParams } = new URL(req.url);
    const orgId = await resolvePpmOrgIdForCaller(auth, searchParams.get("orgId"));
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }

    const todayIst = toIstDateKey(new Date());
    const year = Number(todayIst.slice(0, 4));

    const [orgProps, assets, tasks, obligations, tickets] = await Promise.all([
      db
        .select({ id: property.id, name: property.property_name, city: property.city })
        .from(property)
        .where(and(eq(property.org_id, orgId), isNull(property.deleted_at))),
      db.select().from(ppmAssets).where(eq(ppmAssets.orgId, orgId)),
      db
        .select()
        .from(ppmSchedules)
        .where(and(eq(ppmSchedules.orgId, orgId), eq(ppmSchedules.fiscalYear, year))),
      db.select().from(cmObligations).where(eq(cmObligations.orgId, orgId)),
      db.select().from(helpdeskTickets).where(eq(helpdeskTickets.orgId, orgId)),
    ]);

    const ppmStats = computePpmStats(tasks, todayIst);
    const comp = computeWeightedComplianceSummary(obligations, 30);

    const openTickets = tickets.filter(
      (t) => !["resolved", "closed"].includes(normalizeTicketStatus(t.status))
    );
    const breachedTickets = openTickets.filter(
      (t) => computeLiveSlaState(t).slaState === "Breached"
    );

    const propertyHealth = orgProps.map((p) => {
      const pAssets = assets.filter((a) => a.propertyId === p.id);
      const pTasks = tasks.filter((t) => t.propertyId === p.id);
      const pStats = computePpmStats(pTasks, todayIst);
      const pObs = obligations.filter((o) => o.propertyId === p.id);
      const pComp = computeWeightedComplianceSummary(pObs, 30);

      const hvacAssets = pAssets.filter((a) => a.category.toLowerCase().includes("hvac")).length;
      const elecAssets = pAssets.filter((a) => a.category.toLowerCase().includes("elec")).length;
      const elevAssets = pAssets.filter((a) => a.category.toLowerCase().includes("vert") || a.category.toLowerCase().includes("lift")).length;
      const fireAssets = pAssets.filter((a) => a.category.toLowerCase().includes("fire")).length;

      return {
        id: p.id,
        name: p.name,
        city: p.city || "",
        assetCount: pAssets.length,
        ppmAdherencePct: pStats.onSchedulePct,
        overduePpm: pStats.overdueTasks,
        complianceScore: pComp.summary.complianceScore,
        hvacCount: hvacAssets,
        electricalCount: elecAssets,
        elevatorCount: elevAssets,
        fireCount: fireAssets,
      };
    });

    return NextResponse.json({
      success: true,
      data: {
        openTicketsCount: openTickets.length,
        breachedTicketsCount: breachedTickets.length,
        totalAssetsCount: assets.length,
        ppmStats,
        complianceScore: comp.summary.complianceScore,
        complianceOverdue: comp.summary.overdueCount,
        propertyHealth,
        urgentTasks: tasks
          .filter((t) => t.status !== "done" && t.status !== "skipped" && t.scheduledDate <= todayIst)
          .slice(0, 8),
      },
    });
  } catch (err: any) {
    console.error("GET /api/ops/overview error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to load ops overview" },
      { status: 500 }
    );
  }
}
