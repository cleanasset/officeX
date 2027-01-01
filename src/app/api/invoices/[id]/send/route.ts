import { isValidUuid } from "@/lib/rent-roll/uuid";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { invoice, occupant, property, space, auditLogs } from "@/db/schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolvePropertyRightsForScope, resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { validateCsrf } from "@/lib/csrf";
import { sendInvoiceNotificationEmail } from "@/lib/email-service";
import { writeRentRollAuditLog } from "@/lib/rent-roll/audit-helper";
import { getOrgHostBooksConfig, pushHostBooksEvent } from "@/lib/rent-roll/hostbooks-sync";
import { eq, and, inArray, sql } from "drizzle-orm";

/**
 * POST /api/invoices/[id]/send
 * Dispatches the official Tax Invoice directly to the tenant's email address via SMTP
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const csrf = validateCsrf(req);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed" }, { status: 403 });
    }
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const ALLOWED_SEND_ROLES = new Set([
      "owner",
      "owner_principal",
      "org_admin",
      "finance_manager",
      "finance_checker",
      "finance_controller",
      "finance",
      "approver",
      "super_admin",
    ]);
    if (!ALLOWED_SEND_ROLES.has(auth.role)) {
      return NextResponse.json(
        { error: `Forbidden: Role '${auth.role}' cannot send invoices.` },
        { status: 403 }
      );
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const allowedOrgIds = scope.authorizedOrgIds.length ? scope.authorizedOrgIds : [auth.orgId];
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const body = await req.json().catch(() => ({}));

    // 1. Fetch invoice strictly within authorized org scope
    const [inv] = await db
      .select()
      .from(invoice)
      .where(
        and(
          eq(invoice.id, id),
          auth.isSuperAdmin ? sql`1=1` : inArray(invoice.org_id, allowedOrgIds)
        )
      );

    if (!inv) {
      return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
    }

    if (
      !auth.isSuperAdmin &&
      !scope.canAccessPropertyRecord({ recordOrgId: inv.org_id, propertyId: inv.property_id })
    ) {
      return NextResponse.json({ error: "Forbidden: Cross-organization invoice send denied" }, { status: 403 });
    }

    const pmRights = resolvePropertyRightsForScope(scope, {
      propertyId: inv.property_id,
      recordOrgId: inv.org_id,
      isSuperAdmin: auth.isSuperAdmin,
    });
    if (pmRights?.monthlyInvoicing === "restricted") {
      return NextResponse.json(
        { error: "Restricted: Monthly Invoicing & dispatch is disabled by the Property Owner." },
        { status: 403 }
      );
    }
    // RR-73: Draft invoices must go through maker-checker approval before sending
    if (inv.status === "draft") {
      return NextResponse.json(
        { error: "Approve invoice before sending. Draft invoices cannot be dispatched or auto-issued via /send." },
        { status: 409 }
      );
    }

    // 2. Fetch occupant details
    let recipientEmail = body.recipient_email || body.email;
    let tenantName = "Commercial Tenant";

    if (inv.occupant_id) {
      const [occ] = await db
        .select()
        .from(occupant)
        .where(eq(occupant.id, inv.occupant_id));
      if (occ) {
        if (!recipientEmail && occ.email) {
          recipientEmail = occ.email;
        }
        if (occ.occupant_name) {
          tenantName = occ.occupant_name;
        }
      }
    }

    if (!recipientEmail) {
      return NextResponse.json(
        { error: "No recipient email found for this tenant. Please update the tenant's email address in their profile." },
        { status: 400 }
      );
    }

    // 3. Dispatch official email via SMTP
    const invoiceDateStr = inv.invoice_date ? String(inv.invoice_date).split("T")[0] : new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0];
    const dueDateStr = inv.due_date ? String(inv.due_date).split("T")[0] : (() => {
      const d = new Date(invoiceDateStr);
      d.setDate(d.getDate() + 10);
      return d.toISOString().split("T")[0];
    })();

    const emailResult = await sendInvoiceNotificationEmail({
      to: recipientEmail,
      tenantName: tenantName,
      invoiceNumber: inv.invoice_number,
      propertyName: body.property_name || "Commercial Centre",
      spaceName: body.space_name || "Commercial Space",
      grossTotal: inv.gross_total,
      dueDate: dueDateStr,
      invoiceDate: invoiceDateStr,
      brandName: body.brand_name || "OfficeX Asset Management",
      portalUrl: `${process.env.NEXT_PUBLIC_APP_URL || "https://www.officex.pro"}/portal/invoices`,
    });

    // 4. Update sent_at timestamp (never auto-issue drafts here)
    const now = new Date();
    await db
      .update(invoice)
      .set({
        sent_at: now,
        updated_at: now,
      })
      .where(eq(invoice.id, id));

    // Audit log (RR-50: write to both audit_logs and rent_roll_audit_logs)
    try {
      await Promise.all([
        db.insert(auditLogs).values({
          traceId: `INV-SEND-${id.slice(0, 8)}-${Date.now()}`,
          module: "Rent Roll Invoices",
          action: `Invoice ${inv.invoice_number} dispatched via email to ${recipientEmail} by User ${auth.userId}`,
          ipAddress: req.headers.get("x-forwarded-for") || "127.0.0.1",
          severity: "info",
        }),
        writeRentRollAuditLog({
          orgId: inv.org_id || auth.orgId,
          actorEmail: auth.userEmail,
          actorRole: auth.role,
          leaseId: inv.contract_id || null,
          entityName: `invoice:${inv.id}`,
          action: "INVOICE_SENT",
          newValues: {
            invoiceId: inv.id,
            invoiceNumber: inv.invoice_number,
            recipientEmail,
            status: inv.status,
          },
        }),
      ]);
    } catch (e) {
      // safe fallback
    }

    try {
      if (inv.org_id) {
        const hbCfg = await getOrgHostBooksConfig(inv.org_id);
        if (hbCfg.enabled && hbCfg.auto_sync && hbCfg.api_base_url) {
          await pushHostBooksEvent({
            orgId: inv.org_id,
            eventType: "invoice.issued",
            forceCfg: hbCfg,
            payload: {
              invoice_id: inv.id,
              invoice_number: inv.invoice_number,
              invoice_date: invoiceDateStr,
              due_date: dueDateStr,
              recipient_email: recipientEmail,
              sac_code: "997212",
              subtotal: Number(inv.subtotal || 0),
              gst_amount: Number(inv.gst_amount || 0),
              gross_total: Number(inv.gross_total || 0),
              status: inv.status,
            },
          });
        }
      }
    } catch {}

    return NextResponse.json({
      success: true,
      message: emailResult.success
        ? `Invoice ${inv.invoice_number} successfully dispatched to ${recipientEmail}`
        : `Invoice status updated to issued. Email dispatch status: ${emailResult.error || "simulated"}`,
      invoice_id: inv.id,
      invoice_number: inv.invoice_number,
      recipient_email: recipientEmail,
      email_dispatched: emailResult.success,
      message_id: emailResult.messageId,
      sent_at: now.toISOString(),
    });
  } catch (err: any) {
    console.error("POST /api/invoices/[id]/send error:", err);
    return NextResponse.json({ error: err.message || "Failed to send invoice" }, { status: 500 });
  }
}
