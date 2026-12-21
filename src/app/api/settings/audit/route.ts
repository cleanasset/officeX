import { NextResponse } from "next/server";
import { db } from "@/db";
import { rentRollAuditLogs, contract, leases, organizationMemberships, users } from "@/db/schema";
import { desc, inArray, or, sql, eq } from "drizzle-orm";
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

    const { searchParams } = new URL(req.url);
    const format = searchParams.get("format");

    let logs: any[] = [];
    try {
      let whereClause: any = undefined;
      if (allowedOrgIds.length === 0) {
        whereClause = sql`FALSE`;
      } else {
        const [rrContracts, legacyLeases, orgMembers] = await Promise.all([
          db.select({ id: contract.id }).from(contract).where(inArray(contract.org_id, allowedOrgIds)),
          db.select({ id: leases.id }).from(leases).where(inArray(leases.orgId, allowedOrgIds)),
          db.select({ userId: organizationMemberships.userId }).from(organizationMemberships).where(inArray(organizationMemberships.organizationId, allowedOrgIds)),
        ]);
        const scopedLeaseIds = [...rrContracts.map((r) => r.id), ...legacyLeases.map((r) => r.id)];
        const scopedUserIds = Array.from(new Set([...orgMembers.map((m) => m.userId).filter(Boolean), auth.userId].filter(Boolean)));
        whereClause = or(
          scopedLeaseIds.length ? inArray(rentRollAuditLogs.leaseId, scopedLeaseIds) : sql`FALSE`,
          scopedUserIds.length ? inArray(rentRollAuditLogs.changedBy, scopedUserIds) : sql`FALSE`,
          sql`${rentRollAuditLogs.newValues}->>'orgId' IN (${sql.join(allowedOrgIds.map((id) => sql`${id}`), sql`, `)})`
        );
      }

      const records = await db
        .select()
        .from(rentRollAuditLogs)
        .where(whereClause)
        .orderBy(desc(rentRollAuditLogs.createdAt))
        .limit(150);

      const actorIds = Array.from(new Set(records.map((r) => r.changedBy).filter(Boolean) as string[]));
      const userMap = new Map<string, { fullName: string; email: string; role: string }>();
      if (actorIds.length > 0) {
        const userRows = await db
          .select({ id: users.id, fullName: users.fullName, email: users.email, role: users.role })
          .from(users)
          .where(inArray(users.id, actorIds));
        for (const u of userRows) {
          userMap.set(u.id, { fullName: u.fullName, email: u.email, role: u.role });
        }
      }

      logs = records.map((r) => {
        const newObj = (r.newValues && typeof r.newValues === "object" ? r.newValues : {}) as Record<string, any>;
        const actor = r.changedBy ? userMap.get(r.changedBy) : undefined;
        const userName =
          newObj.actorEmail ||
          (actor ? `${actor.fullName} (${actor.email})` : auth.userEmail || "Authorized User");
        const userRole = newObj.actorRole || actor?.role || auth.role;
        const source = newObj.source || "Rent Roll";

        return {
          id: r.id,
          timestamp: r.createdAt ? new Date(r.createdAt).toLocaleString("en-IN") : "—",
          user_name: userName,
          user_role: userRole,
          action: r.action,
          entity: r.entityName,
          record_id: r.leaseId || r.id,
          field_changed: "attributes",
          old_value: r.oldValues ? JSON.stringify(r.oldValues) : null,
          new_value: r.newValues ? JSON.stringify(r.newValues) : null,
          source,
          ip_address: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "Session Verified",
          details: `${r.action} performed on ${r.entityName}`,
        };
      });
    } catch (e) {
      console.warn("Audit query notice:", e);
    }

    if (format === "csv") {
      const headers = "Timestamp,User,Role,Action,Entity,Record ID,Field,Old Value,New Value,Source,Details\n";
      const csvEsc = (v: any) => {
        const s = String(v ?? "");
        const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
        return `"${safe.replace(/"/g, '""')}"`;
      };
      const rows = logs
        .map((r) =>
          [
            csvEsc(r.timestamp),
            csvEsc(r.user_name),
            csvEsc(r.user_role),
            csvEsc(r.action),
            csvEsc(r.entity),
            csvEsc(r.record_id),
            csvEsc(r.field_changed || ""),
            csvEsc(r.old_value || ""),
            csvEsc(r.new_value || ""),
            csvEsc(r.source),
            csvEsc(r.details),
          ].join(",")
        )
        .join("\n");

      return new NextResponse(headers + rows, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="OFFICEX_Audit_Log.csv"',
        },
      });
    }

    return NextResponse.json({ success: true, data: logs });
  } catch (err: any) {
    console.error("GET /api/settings/audit error:", err);
    return NextResponse.json({ error: "Failed to fetch audit log" }, { status: 500 });
  }
}
