import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { alertNotifications } from "@/db/schema";
import { occupant, invoice } from "@/db/rent-roll-schema";
import { and, eq, inArray } from "drizzle-orm";
import { getAuthContext } from "@/lib/rent-roll/auth-context";
import {
  authorizePortalMutation,
  resolveLandlordBankDetails,
} from "@/lib/rent-roll/portal-occupant";
import { resolveOwnerRecipientEmails } from "@/lib/rent-roll/billing/auto-billing-engine";
import { getTodayYmdIst } from "@/lib/rent-roll/billing/lease-financial-engine";
import { sendBankDetailsRequestEmail } from "@/lib/email-service";
import { getCanonicalAppUrl } from "@/lib/app-url";
import { validateCsrf } from "@/lib/csrf";

/**
 * POST /api/portal/payments/request-bank-details
 * Allows a tenant to ask their Property Owner to configure bank account coordinates for Net Banking.
 */
export async function POST(req: NextRequest) {
  try {
    const csrf = validateCsrf(req);
    if (!csrf.valid) {
      return NextResponse.json(
        { error: csrf.error || "CSRF validation failed" },
        { status: 403 }
      );
    }

    const auth = getAuthContext(req);
    if (!auth.isAuthenticated) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const {
      occupant_id,
      invoice_ids = [],
      amount_inr,
      note = "",
    } = body;

    const authz = await authorizePortalMutation(req, auth, {
      occupantId: occupant_id,
      invoiceIds: Array.isArray(invoice_ids) && invoice_ids.length > 0 ? invoice_ids : undefined,
    });
    if (!authz.allowed) {
      return NextResponse.json(
        { error: authz.error || "Access denied" },
        { status: authz.status }
      );
    }

    const resolvedOccupantId = occupant_id || authz.occupantId || null;
    if (!resolvedOccupantId) {
      return NextResponse.json(
        { error: "Occupant profile required to send bank setup request" },
        { status: 400 }
      );
    }

    const [occRow] = await db
      .select({
        id: occupant.id,
        org_id: occupant.org_id,
        occupant_name: occupant.occupant_name,
        email: occupant.email,
      })
      .from(occupant)
      .where(eq(occupant.id, resolvedOccupantId))
      .limit(1);

    if (!occRow) {
      return NextResponse.json({ error: "Occupant not found" }, { status: 404 });
    }

    const existingBank = await resolveLandlordBankDetails(occRow.org_id);
    if (existingBank.configured && existingBank.bankAccountNumber) {
      return NextResponse.json({
        success: true,
        already_configured: true,
        bank_details: existingBank,
        message: "Property Owner bank details are already configured and ready for Net Banking.",
      });
    }

    let invoiceSummary = "";
    if (Array.isArray(invoice_ids) && invoice_ids.length > 0) {
      const invRows = await db
        .select({ invoice_number: invoice.invoice_number, balance_due: invoice.balance_due })
        .from(invoice)
        .where(inArray(invoice.id, invoice_ids));
      if (invRows.length > 0) {
        invoiceSummary = invRows.map((r) => r.invoice_number).join(", ");
      }
    }

    const amountText =
      amount_inr && Number(amount_inr) > 0
        ? `₹${Number(amount_inr).toLocaleString("en-IN")}`
        : "pending rent";

    const tenantName = occRow.occupant_name || "Corporate Tenant";
    const setupUrl = `${getCanonicalAppUrl()}/dashboard/owner/banking`;

    // Persist notification for Property Owner dashboard & bell
    const existingUnread = await db
      .select({ id: alertNotifications.id })
      .from(alertNotifications)
      .where(
        and(
          eq(alertNotifications.orgId, occRow.org_id),
          eq(alertNotifications.entityType, "bank_setup"),
          eq(alertNotifications.entityId, occRow.id),
          eq(alertNotifications.isRead, false)
        )
      )
      .limit(1);

    if (existingUnread.length === 0) {
      await db.insert(alertNotifications).values({
        orgId: occRow.org_id,
        alertType: "bank_setup",
        title: `Bank Details Requested by ${tenantName}`,
        message: `${tenantName} wants to pay ${amountText}${
          invoiceSummary ? ` (${invoiceSummary})` : ""
        } via Net Banking. Add your Beneficiary Account & IFSC in Banking Setup.`,
        entityType: "bank_setup",
        entityId: occRow.id,
        severity: "critical",
        isRead: false,
        triggerDate: getTodayYmdIst(),
      });
    }

    // Email Property Owner(s)
    const { emails, primaryName } = await resolveOwnerRecipientEmails({
      orgId: occRow.org_id,
    });

    const emailed: string[] = [];
    if (emails.length > 0) {
      await Promise.allSettled(
        emails.map(async (email) => {
          const res = await sendBankDetailsRequestEmail({
            to: email,
            ownerName: primaryName || "Property Owner",
            tenantName,
            tenantEmail: occRow.email || auth.userEmail || undefined,
            invoiceNumbers: invoiceSummary || undefined,
            amountText,
            note: note ? String(note).trim() : undefined,
            setupUrl,
          });
          if (res.success && !res.simulated) emailed.push(email);
        })
      );
    }

    return NextResponse.json({
      success: true,
      already_configured: false,
      notification_created: true,
      owner_emails_count: emails.length,
      emailed_recipients: emailed,
      message:
        "Request sent to Property Owner. Once they add their bank account, it will appear here automatically for Net Banking.",
    });
  } catch (err: any) {
    console.error("POST /api/portal/payments/request-bank-details error:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to send bank details request" },
      { status: 500 }
    );
  }
}
