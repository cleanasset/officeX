import { NextResponse } from "next/server";
import { db } from "@/db";
import { auditLogs, organizationMemberships } from "@/db/schema";
import { eq, like, and, desc, inArray, or, sql } from "drizzle-orm";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";

export const revalidate = 0;

export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const scope = await resolveWorkspaceDelegationScope(auth);
    const allowedOrgIds = (scope.authorizedOrgIds.length ? scope.authorizedOrgIds : [auth.orgId]).filter(Boolean);

    let orgFilter: any = sql`1=1`;
    if (!auth.isSuperAdmin) {
      if (allowedOrgIds.length === 0) {
        return NextResponse.json({ leads: [] }, { status: 200 });
      }
      const memberRows = await db
        .select({ userId: organizationMemberships.userId })
        .from(organizationMemberships)
        .where(inArray(organizationMemberships.organizationId, allowedOrgIds));
      const orgUserIds = memberRows.map((m) => m.userId).filter(Boolean);
      const orgActionMatchers = allowedOrgIds.map((oid) => like(auditLogs.action, `%Org: ${oid}%`));
      orgFilter = orgUserIds.length > 0
        ? or(inArray(auditLogs.actorId, orgUserIds), ...orgActionMatchers)
        : or(...orgActionMatchers);
    }

    // Fetch Leasing CRM audit logs strictly scoped to authorized organization(s)
    const logs = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.module, "Leasing CRM"),
          like(auditLogs.action, "Lead Requirement Logged:%"),
          orgFilter
        )
      )
      .orderBy(desc(auditLogs.createdAt));

    // Parse logs into lead objects
    const parsedLeads = logs.map((log) => {
      // Action format: `Lead Requirement Logged: ${companyName} | SqFt: ${desiredSqft} | Budget: ₹${budgetRange}`
      const actionText = log.action;
      const cleanText = actionText.replace("Lead Requirement Logged:", "").trim();
      const parts = cleanText.split("|").map(p => p.trim());
      
      const companyName = parts[0] || "Unknown Client";
      const sqftPart = parts[1] ? parts[1].replace("SqFt:", "").trim() : "8,500";
      const budgetPart = parts[2] ? parts[2].replace("Budget:", "").trim() : "Flexible";

      return {
        id: log.traceId,
        company: companyName,
        contact: "Web Lead Prospect",
        area: sqftPart.includes("sq.ft") ? sqftPart : `${sqftPart} sq.ft`,
        budget: budgetPart.startsWith("₹") ? budgetPart : `₹${budgetPart}`,
        status: "New Lead",
        date: new Date(log.createdAt || new Date()).toLocaleDateString("en-IN", {
          day: "2-digit",
          month: "short",
          year: "numeric"
        })
      };
    });

    return NextResponse.json(parsedLeads);
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
