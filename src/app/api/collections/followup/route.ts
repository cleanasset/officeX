import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { task, occupant } from "@/db/rent-roll-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_FINANCIAL_MAKER_WRITE_ROLES } from "@/lib/rent-roll/permissions";
import { resolveWorkspaceDelegationScope, resolveScopedAccessTargets } from "@/lib/rent-roll/delegation-access";
import { eq, and, inArray, sql } from "drizzle-orm";

/**
 * Screen S-45 Ageing & Collections Follow-up API
 * Handles:
 * - Follow-up logging (call, email, whatsapp, visit, legal_notice)
 * - Outcomes (promised, disputed, no_response, paid, other)
 * - Promise-to-Pay (PTP) recording (AL-10 tracking)
 */
export async function POST(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!hasAllowedRole(auth, RR_FINANCIAL_MAKER_WRITE_ROLES)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const body = await req.json();

    if (!body.occupant_id) {
      return NextResponse.json({ error: "occupant_id is required" }, { status: 400 });
    }

    const channel = body.channel || "call";
    const outcome = body.outcome || "promised";
    const ptpDate = body.ptp_date || null;
    const ptpAmount = body.ptp_amount ? parseFloat(body.ptp_amount) : null;
    const notes = body.notes || "";
    const nextFollowUp = body.due_date || body.next_followup_date || null;

    // Verify occupant access & resolve target owner org
    const [occ] = await db
      .select({ id: occupant.id, name: occupant.occupant_name, org_id: occupant.org_id })
      .from(occupant)
      .where(
        and(
          eq(occupant.id, body.occupant_id),
          auth.isSuperAdmin
            ? sql`1=1`
            : scope.authorizedOrgIds.length > 0
              ? inArray(occupant.org_id, scope.authorizedOrgIds)
              : eq(occupant.org_id, auth.orgId)
        )
      );

    let targetOrgId = auth.orgId;
    if (!occ) {
      return NextResponse.json({ error: "Occupant not found" }, { status: 404 });
    }
    if (!auth.isSuperAdmin && scope.hasDelegatedAccess && !(scope.ownOrgId && occ.org_id === scope.ownOrgId)) {
      const accessible = await resolveScopedAccessTargets(scope, false);
      if (!accessible.occupantIds.has(occ.id)) {
        return NextResponse.json({ error: "Forbidden: Occupant access denied" }, { status: 403 });
      }
      targetOrgId = occ.org_id;
    }

    const occupantName = occ.name || "Occupant";
    let title = `Collection Follow-up (${channel.toUpperCase()}): ${occupantName}`;
    if (outcome === "promised" && ptpDate) {
      title = `PTP: ${occupantName} promised ₹${(ptpAmount || 0).toLocaleString("en-IN")} by ${ptpDate}`;
    }

    const description = [
      `Channel: ${channel}`,
      `Outcome: ${outcome}`,
      ptpDate ? `Promise to Pay Date: ${ptpDate}` : null,
      ptpAmount ? `Promise to Pay Amount: ₹${ptpAmount.toLocaleString("en-IN")}` : null,
      notes ? `Notes: ${notes}` : null,
    ]
      .filter(Boolean)
      .join(" | ");

    const [newTask] = await db
      .insert(task)
      .values({
        org_id: targetOrgId,
        client_account_id: auth.clientAccountId || "00000000-0000-0000-0000-000000000002",
        contract_id: body.contract_id || null,
        task_type: "dispute_followup", // Maps to collection/dispute followup
        title,
        description,
        assigned_to: auth.userId,
        assigned_role: "finance",
        status: outcome === "paid" ? "completed" : "pending",
        priority: outcome === "promised" ? "high" : "medium",
        due_date: nextFollowUp || ptpDate || new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0],
        created_by: auth.userId,
        updated_by: auth.userId,
      })
      .returning();

    return NextResponse.json({
      success: true,
      message:
        outcome === "promised"
          ? `Promise to pay of ₹${(ptpAmount || 0).toLocaleString("en-IN")} logged for ${ptpDate}.`
          : `Follow-up ${channel} logged successfully.`,
      task: newTask,
    });
  } catch (err: any) {
    console.error("Log follow-up failed:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
