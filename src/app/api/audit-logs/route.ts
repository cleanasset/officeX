import { db } from "@/db";
import { auditLogs, organizationMemberships, users } from "@/db/schema";
import { desc, eq, inArray, like, or, sql } from "drizzle-orm";
import { NextResponse } from 'next/server';
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";

export const revalidate = 0;

export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const ALLOWED_AUDIT_ROLES = new Set([
      "owner",
      "org_admin",
      "owner_principal",
      "client_principal",
      "asset_manager",
      "finance_manager",
      "finance_controller",
      "auditor",
      "super_admin",
    ]);
    if (!auth.isSuperAdmin && !ALLOWED_AUDIT_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Role cannot view audit logs" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const allowedOrgIds = (scope.authorizedOrgIds.length ? scope.authorizedOrgIds : [auth.orgId]).filter(Boolean);

    let whereClause: any = undefined;
    if (!auth.isSuperAdmin) {
      if (allowedOrgIds.length === 0) {
        return NextResponse.json({ logs: [] }, { status: 200 });
      }
      const memberRows = await db
        .select({ userId: organizationMemberships.userId })
        .from(organizationMemberships)
        .where(inArray(organizationMemberships.organizationId, allowedOrgIds));
      const orgUserIds = memberRows.map((m) => m.userId).filter(Boolean);
      const orgActionMatchers = allowedOrgIds.map((oid) => like(auditLogs.action, `%Org: ${oid}%`));
      whereClause = orgUserIds.length > 0
        ? or(inArray(auditLogs.actorId, orgUserIds), ...orgActionMatchers)
        : or(...orgActionMatchers);
    }

    // Select logs strictly scoped to caller org(s)
    const logs = await db.select({
      id: auditLogs.id,
      traceId: auditLogs.traceId,
      module: auditLogs.module,
      action: auditLogs.action,
      ipAddress: auditLogs.ipAddress,
      severity: auditLogs.severity,
      isAiPrediction: auditLogs.isAiPrediction,
      createdAt: auditLogs.createdAt,
      actorName: users.fullName
    })
    .from(auditLogs)
    .leftJoin(users, eq(auditLogs.actorId, users.id))
    .where(whereClause || sql`1=1`)
    .orderBy(desc(auditLogs.createdAt))
    .limit(100);

    return NextResponse.json({ logs }, { status: 200 });
  } catch (error) {
    console.error("Failed to query audit logs:", error);
    return NextResponse.json({ error: "Failed to query audit logs." }, { status: 500 });
  }
}
