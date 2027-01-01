import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { invoice, task } from "@/db/rent-roll-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { eq, and, sql } from "drizzle-orm";

const ALLOWED_WRITEOFF_APPROVER_ROLES = [
  "owner",
  "owner_principal",
  "finance",
  "finance_manager",
  "finance_checker",
  "finance_controller",
  "approver",
  "client_principal",
  "super_admin",
  "org_admin",
];

export async function POST(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!auth.isSuperAdmin && !ALLOWED_WRITEOFF_APPROVER_ROLES.includes(auth.role)) {
      return NextResponse.json(
        { error: "Forbidden: Only Owner or Finance Principal can approve bad-debt write-offs" },
        { status: 403 }
      );
    }

    const body = await req.json();

    const invoiceId = body.invoice_id;
    if (!invoiceId) {
      return NextResponse.json({ error: "invoice_id is required" }, { status: 400 });
    }

    const [inv] = await db
      .select()
      .from(invoice)
      .where(and(eq(invoice.id, invoiceId), auth.isSuperAdmin ? sql`1=1` : eq(invoice.org_id, auth.orgId)));

    if (!inv) {
      return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
    }

    const previousBalance = inv.balance_due;

    const scopedOrgId = inv.org_id || auth.orgId;
    // 1. Mark invoice as written_off and clear balance_due
    const [updatedInv] = await db
      .update(invoice)
      .set({
        status: "written_off",
        balance_due: "0.00",
        updated_at: new Date(),
      })
      .where(and(eq(invoice.id, invoiceId), scopedOrgId ? eq(invoice.org_id, scopedOrgId) : sql`1=1`))
      .returning();

    // 2. If task_id provided, mark task completed within same org
    if (body.task_id) {
      await db
        .update(task)
        .set({
          status: "completed",
          completed_at: new Date(),
          updated_at: new Date(),
          updated_by: auth.userId,
        })
        .where(and(eq(task.id, body.task_id), scopedOrgId ? eq(task.org_id, scopedOrgId) : sql`1=1`));
    }

    return NextResponse.json({
      success: true,
      message: `Invoice ${inv.invoice_number} written off successfully. Outstanding balance ₹${previousBalance} adjusted as bad debt.`,
      invoice: updatedInv,
    });
  } catch (err: any) {
    console.error("Approve write-off failed:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
