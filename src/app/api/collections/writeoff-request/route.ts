import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { invoice, task } from "@/db/rent-roll-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_FINANCIAL_MAKER_WRITE_ROLES } from "@/lib/rent-roll/permissions";
import { resolveWorkspaceDelegationScope, resolveScopedAccessTargets } from "@/lib/rent-roll/delegation-access";
import { eq, and, inArray, sql } from "drizzle-orm";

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

    const invoiceId = body.invoice_id;
    const reason = body.reason;

    if (!invoiceId || !reason) {
      return NextResponse.json({ error: "invoice_id and reason are required" }, { status: 400 });
    }

    const [inv] = await db
      .select()
      .from(invoice)
      .where(
        and(
          eq(invoice.id, invoiceId),
          auth.isSuperAdmin
            ? sql`1=1`
            : scope.authorizedOrgIds.length > 0
              ? inArray(invoice.org_id, scope.authorizedOrgIds)
              : eq(invoice.org_id, auth.orgId)
        )
      );

    if (!inv) {
      return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
    }
    if (!auth.isSuperAdmin && scope.hasDelegatedAccess && !(scope.ownOrgId && inv.org_id === scope.ownOrgId)) {
      const accessible = await resolveScopedAccessTargets(scope, false);
      if (inv.contract_id && !accessible.contractIds.has(inv.contract_id)) {
        return NextResponse.json({ error: "Forbidden: Invoice access denied" }, { status: 403 });
      }
      if (!inv.contract_id && inv.property_id && !accessible.propertyIds.has(inv.property_id)) {
        return NextResponse.json({ error: "Forbidden: Invoice access denied" }, { status: 403 });
      }
    }

    if (parseFloat(inv.balance_due) <= 0) {
      return NextResponse.json({ error: "Invoice has zero balance due; cannot request write-off" }, { status: 400 });
    }

    // Create approval task for Finance Approver
    const [approvalTask] = await db
      .insert(task)
      .values({
        org_id: inv.org_id || auth.orgId,
        client_account_id: inv.client_account_id,
        contract_id: inv.contract_id || null,
        title: `Write-Off Approval Request: Invoice ${inv.invoice_number}`,
        description: `Request to write off outstanding balance of ₹${inv.balance_due} on invoice ${inv.invoice_number}. Justification: ${reason}`,
        task_type: "contract_approval",
        status: "pending",
        priority: "high",
        created_by: auth.userId,
        updated_by: auth.userId,
      })
      .returning();

    // Update invoice status
    await db
      .update(invoice)
      .set({
        status: "writeoff_requested",
        updated_at: new Date(),
      })
      .where(eq(invoice.id, invoiceId));

    return NextResponse.json({
      success: true,
      message: "Write-off request submitted successfully for approval.",
      task: approvalTask,
      invoice_number: inv.invoice_number,
      balance_due: inv.balance_due,
    });
  } catch (err: any) {
    console.error("Submit write-off request failed:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
