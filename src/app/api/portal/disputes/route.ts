import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { dispute, invoice } from "@/db/rent-roll-schema";
import { getAuthContext } from "@/lib/rent-roll/auth-context";
import { authorizePortalMutation, resolvePortalOccupant } from "@/lib/rent-roll/portal-occupant";
import { notifyPartiesOnDisputeRaised } from "@/lib/rent-roll/dispute-notifications";
import { validateCsrf } from "@/lib/csrf";
import { eq, and, sql, desc } from "drizzle-orm";

export async function GET(req: NextRequest) {
  try {
    const auth = getAuthContext(req);
    if (!auth.isAuthenticated) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { searchParams } = new URL(req.url);
    const requestedOccupantId = searchParams.get("occupant_id");

    const resolved = await resolvePortalOccupant(req, auth, {
      requestedOccupantId,
    });
    if (resolved.forbidden) {
      return NextResponse.json({ error: "Access denied to requested disputes" }, { status: 403 });
    }
    const occupantId = resolved.occupantId;

    if (!occupantId) {
      return NextResponse.json({ success: true, disputes: [] });
    }

    const disputesList = await db
      .select({
        id: dispute.id,
        dispute_code: dispute.dispute_code,
        invoice_id: dispute.invoice_id,
        invoice_number: invoice.invoice_number,
        invoice_gross: invoice.gross_total,
        dispute_type: dispute.dispute_type,
        dispute_reason: dispute.dispute_reason,
        occupant_response: dispute.occupant_response,
        dispute_status: dispute.dispute_status,
        resolution: dispute.resolution,
        resolved_at: dispute.resolved_at,
        created_at: dispute.created_at,
      })
      .from(dispute)
      .leftJoin(invoice, eq(dispute.invoice_id, invoice.id))
      .where(
        and(
          eq(dispute.occupant_id, occupantId),
          sql`${dispute.deleted_at} IS NULL`
        )
      )
      .orderBy(desc(dispute.created_at));

    // Calculate 7-day SLA countdown (§T-05 / AL-21)
    const enhanced = disputesList.map((d) => {
      const createdDate = new Date(d.created_at);
      const slaDeadline = new Date(createdDate.getTime() + 7 * 86400000);
      const now = new Date();
      const daysOpen = Math.floor((now.getTime() - createdDate.getTime()) / 86400000);
      const isSlaBreached = daysOpen > 7 && d.dispute_status !== "resolved";

      return {
        ...d,
        days_open: daysOpen,
        sla_deadline: slaDeadline.toISOString().split("T")[0],
        sla_breached: isSlaBreached,
      };
    });

    return NextResponse.json({ success: true, disputes: enhanced });
  } catch (err: any) {
    console.error("GET /api/portal/disputes error:", err);
    return NextResponse.json({ error: err?.message || "Internal server error" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const csrf = validateCsrf(req);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed" }, { status: 403 });
    }
    const auth = getAuthContext(req);
    if (!auth.isAuthenticated) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const body = await req.json();
    const { invoice_id, reason_code, description, disputed_amount, occupant_id, attachment_name } = body;

    if (!invoice_id || !reason_code) {
      return NextResponse.json({ error: "Invoice ID and reason code are required" }, { status: 400 });
    }

    if (!description || description.trim().length < 5) {
      return NextResponse.json(
        { error: "Please enter at least 5 characters explaining the billing discrepancy." },
        { status: 400 }
      );
    }

    const authz = await authorizePortalMutation(req, auth, {
      occupantId: occupant_id,
      invoiceIds: [invoice_id],
    });
    if (!authz.allowed) {
      return NextResponse.json({ error: authz.error || "Access denied" }, { status: authz.status });
    }

    // Verify invoice
    const [inv] = await db
      .select()
      .from(invoice)
      .where(eq(invoice.id, invoice_id));

    if (!inv) {
      return NextResponse.json({ error: "Target invoice not found" }, { status: 404 });
    }

    const resolvedOccupantId = occupant_id || inv.occupant_id;
    const disputeCode = `DISP-${Date.now().toString().slice(-6)}`;

    // Map reason code to enum
    let typeEnum: any = "incorrect_amount";
    if (reason_code.includes("rate") || reason_code.includes("price")) typeEnum = "incorrect_rate";
    else if (reason_code.includes("service")) typeEnum = "service_issue";
    else if (reason_code.includes("tax")) typeEnum = "tax_mismatch";

    const responseNotes: string[] = [];
    if (disputed_amount) responseNotes.push(`Disputed Amount: ₹${disputed_amount}`);
    if (attachment_name) responseNotes.push(`Attachment: ${attachment_name}`);

    const [newDispute] = await db
      .insert(dispute)
      .values({
        org_id: inv.org_id || auth.orgId,
        client_account_id: inv.client_account_id,
        invoice_id: inv.id,
        contract_id: inv.contract_id,
        occupant_id: resolvedOccupantId,
        dispute_code: disputeCode,
        dispute_type: typeEnum,
        dispute_reason: `[${reason_code.toUpperCase()}] ${description.trim()}`,
        occupant_response: responseNotes.length > 0 ? responseNotes.join(" · ") : null,
        dispute_status: "open",
      })
      .returning();

    // Flag target invoice as disputed so late fees & collections halt pending review
    await db
      .update(invoice)
      .set({
        status: "disputed",
        updated_at: new Date(),
      })
      .where(eq(invoice.id, inv.id));

    const slaDeadline = new Date(Date.now() + 7 * 86400000).toISOString().split("T")[0];
    const notifyResult = await notifyPartiesOnDisputeRaised({
      disputeRow: {
        id: newDispute.id,
        org_id: newDispute.org_id,
        dispute_code: newDispute.dispute_code,
        dispute_type: newDispute.dispute_type,
        dispute_reason: newDispute.dispute_reason,
        invoice_id: newDispute.invoice_id,
        contract_id: newDispute.contract_id,
        occupant_id: newDispute.occupant_id,
      },
      invoiceRow: {
        id: inv.id,
        org_id: inv.org_id,
        invoice_number: inv.invoice_number,
        gross_total: inv.gross_total,
        property_id: inv.property_id,
        contract_id: inv.contract_id,
        occupant_id: inv.occupant_id,
      },
      reasonCode: reason_code,
      description: description.trim(),
      disputedAmount: disputed_amount ? Number(disputed_amount) : null,
      attachmentName: attachment_name || null,
      slaDeadline,
    });

    return NextResponse.json({
      success: true,
      message: "Dispute submitted successfully and dispatched to the Property Owner & Property Manager.",
      dispute: newDispute,
      sla_deadline: slaDeadline,
      notifications: notifyResult,
    });
  } catch (err: any) {
    console.error("POST /api/portal/disputes error:", err);
    return NextResponse.json({ error: err?.message || "Internal server error" }, { status: 500 });
  }
}
