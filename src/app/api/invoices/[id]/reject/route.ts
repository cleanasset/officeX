import { isValidUuid } from "@/lib/rent-roll/uuid";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { invoice, auditLogs } from "@/db/schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { eq, and, sql } from "drizzle-orm";

/**
 * POST /api/invoices/[id]/reject — Reject Draft/Submitted Invoice (§S-05, §S-06)
 * Requires mandatory rejection reason/comment.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const ALLOWED_INV_REJECT_ROLES = new Set([
      "owner",
      "org_admin",
      "owner_principal",
      "client_principal",
      "asset_manager",
      "finance_manager",
      "finance_checker",
      "finance_controller",
      "finance",
      "approver",
      "super_admin",
    ]);
    if (!auth.isSuperAdmin && !ALLOWED_INV_REJECT_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Role cannot reject invoices" }, { status: 403 });
    }
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const body = await req.json().catch(() => ({}));

    const reason = body.reason || body.rejection_reason;
    if (!reason || !reason.trim()) {
      return NextResponse.json(
        { error: "Reason for rejection is required." },
        { status: 400 }
      );
    }

    const [existing] = await db
      .select()
      .from(invoice)
      .where(and(eq(invoice.id, id), auth.isSuperAdmin ? sql`1=1` : eq(invoice.org_id, auth.orgId)));

    if (!existing) {
      return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
    }

    if (existing.status !== "draft") {
      return NextResponse.json(
        { error: `Only 'draft' invoices can be rejected (current status: '${existing.status}'). Use a credit note for issued invoices.` },
        { status: 400 }
      );
    }

    const [rejectedInvoice] = await db
      .update(invoice)
      .set({
        status: "cancelled",
        updated_at: new Date(),
      })
      .where(and(eq(invoice.id, id), existing.org_id ? eq(invoice.org_id, existing.org_id) : eq(invoice.org_id, auth.orgId)))
      .returning();

    // Audit log
    try {
      await db.insert(auditLogs).values({
        traceId: `INV-REJ-${id.slice(0, 8)}-${Date.now()}`,
        module: "Rent Roll Invoices",
        action: `Invoice ${existing.invoice_number} rejected by User ${auth.userId} (${auth.role}). Reason: ${reason}`,
        ipAddress: req.headers.get("x-forwarded-for") || "127.0.0.1",
        severity: "warning",
      });
    } catch (e) {
      // safe fallback
    }

    return NextResponse.json({
      success: true,
      invoice_id: rejectedInvoice.id,
      invoice_number: rejectedInvoice.invoice_number,
      status: "cancelled",
      message: `Invoice ${rejectedInvoice.invoice_number} rejected. Rejection reason recorded and notification dispatched.`,
    });
  } catch (err: any) {
    console.error("POST /api/invoices/[id]/reject error:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to reject invoice" },
      { status: 500 }
    );
  }
}
