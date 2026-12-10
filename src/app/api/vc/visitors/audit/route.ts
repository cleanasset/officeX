import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { auditLogs } from "@/db/schema";
import { vcAccessEvents, vcApprovals, vcVisits } from "@/db/visitor-compliance-schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canAccessVisitForRole,
  canRoleExportVisitorData,
  requireVisitorSubscription,
  resolveVisitorOrgIdForCaller,
} from "@/lib/vc-visitor-helpers";
import { and, desc, eq, like } from "drizzle-orm";

export const dynamic = "force-dynamic";

// GET /api/vc/visitors/audit?visitId=... — Detailed Visit Audit Timeline & Before/After Diffs (V-034, Section 13)
export async function GET(req: NextRequest) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const { searchParams } = new URL(req.url);
    const orgId = await resolveVisitorOrgIdForCaller(auth, searchParams.get("orgId"));
    const visitId = searchParams.get("visitId");

    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }
    const subErr = await requireVisitorSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;

    if (!visitId) {
      if (!canRoleExportVisitorData(auth.role)) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      const orgAudit = await db
        .select()
        .from(auditLogs)
        .where(and(eq(auditLogs.module, "visitor_management"), like(auditLogs.action, `%[Org: ${orgId}]%`)))
        .orderBy(desc(auditLogs.createdAt))
        .limit(100);
      return NextResponse.json({ success: true, data: { auditLogs: orgAudit, approvals: [], accessEvents: [] } });
    }

    const [visit] = await db
      .select()
      .from(vcVisits)
      .where(and(eq(vcVisits.id, visitId), eq(vcVisits.orgId, orgId)))
      .limit(1);

    if (!visit) {
      return NextResponse.json({ success: false, message: "Visit not found" }, { status: 404 });
    }
    if (!canAccessVisitForRole(auth, visit)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const [logs, approvals, accessEvents] = await Promise.all([
      db
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.module, "visitor_management"),
            like(auditLogs.action, `%${visitId}%`)
          )
        )
        .orderBy(desc(auditLogs.createdAt))
        .limit(50),
      db
        .select()
        .from(vcApprovals)
        .where(eq(vcApprovals.visitId, visitId))
        .orderBy(desc(vcApprovals.createdAt)),
      db
        .select()
        .from(vcAccessEvents)
        .where(eq(vcAccessEvents.visitId, visitId))
        .orderBy(desc(vcAccessEvents.timestamp)),
    ]);

    return NextResponse.json({
      success: true,
      data: {
        visitId,
        auditLogs: logs.map((l) => {
          let diff: any = null;
          if (l.humanOverrideAction && l.humanOverrideAction.startsWith("{")) {
            try {
              diff = JSON.parse(l.humanOverrideAction);
            } catch {}
          }
          return {
            id: l.id,
            traceId: l.traceId,
            action: l.action,
            severity: l.severity,
            timestamp: l.createdAt,
            diff,
          };
        }),
        approvals,
        accessEvents,
      },
    });
  } catch (err: any) {
    console.error("GET /api/vc/visitors/audit error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to load audit log" },
      { status: 500 }
    );
  }
}
