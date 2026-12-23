import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { alertNotifications, auditLogs } from "@/db/schema";
import { eq, and, isNull, inArray } from "drizzle-orm";
import { getAuthContext } from "@/lib/rent-roll/auth-context";
import {
  authorizePortalMutation,
  resolveLandlordBankDetails,
  resolvePortalOccupant,
} from "@/lib/rent-roll/portal-occupant";
import { resolveOwnerRecipientEmails } from "@/lib/rent-roll/billing/auto-billing-engine";
import { sendUtrSubmittedAlertEmail } from "@/lib/email-service";
import { getCanonicalAppUrl } from "@/lib/app-url";
import { payment, occupant, invoice as rrInvoice, contract, space, building, property, clientAccount } from "@/db/rent-roll-schema";
import { validateCsrf } from "@/lib/csrf";

function getTodayYmdIst(): string {
  return new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0];
}

/**
 * Net Banking / Direct-to-Owner Payment Proof Submission
 * Tenants transfer via their corporate banking portal outside OfficeX and submit the UTR reference here.
 * Security / Financial Rule: Submission creates a PENDING (unmatched) payment record and NEVER marks invoices
 * as "paid" or reduces balance_due until verified & approved by the Property Owner, Finance Principal,
 * or authorized third-party Property Manager.
 */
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

    const {
      occupant_id,
      invoice_ids = [],
      amount,
      payment_method = "neft",
      reference_id,
      payment_date = getTodayYmdIst(),
      bank_name = "",
      notes = "",
    } = body;

    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      return NextResponse.json(
        { error: "Valid payment amount is required" },
        { status: 400 }
      );
    }

    const cleanRef = String(reference_id || "").trim();
    if (cleanRef.length < 4) {
      return NextResponse.json(
        { error: "Valid Bank Transaction / UTR reference number is required for Net Banking transfers" },
        { status: 400 }
      );
    }

    const authz = await authorizePortalMutation(req, auth, {
      occupantId: occupant_id,
      invoiceIds: Array.isArray(invoice_ids) ? invoice_ids : undefined,
    });
    if (!authz.allowed) {
      return NextResponse.json({ error: authz.error || "Access denied" }, { status: authz.status });
    }

    let resolvedOrgId = auth.orgId;
    let resolvedOccupantId = occupant_id || authz.occupantId || auth.userId;
    let resolvedClientAccountId: string | null = null;
    let resolvedContractId: string | null = null;
    const validInvoiceIds: string[] = [];

    if (resolvedOccupantId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(resolvedOccupantId)) {
      const [occRow] = await db
        .select({
          id: occupant.id,
          org_id: occupant.org_id,
          client_account_id: occupant.client_account_id,
        })
        .from(occupant)
        .where(eq(occupant.id, resolvedOccupantId))
        .limit(1);
      if (occRow) {
        resolvedOccupantId = occRow.id;
        resolvedOrgId = occRow.org_id;
        resolvedClientAccountId = occRow.client_account_id || resolvedClientAccountId;
      }
    }

    if (Array.isArray(invoice_ids) && invoice_ids.length > 0) {
      const validUuidInvIds = invoice_ids.filter((v) =>
        typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
      );
      if (validUuidInvIds.length > 0) {
        const invRows = await db
          .select({
            id: rrInvoice.id,
            org_id: rrInvoice.org_id,
            occupant_id: rrInvoice.occupant_id,
            client_account_id: rrInvoice.client_account_id,
            contract_id: rrInvoice.contract_id,
          })
          .from(rrInvoice)
          .where(inArray(rrInvoice.id, validUuidInvIds));

        for (const r of invRows) {
          validInvoiceIds.push(r.id);
          if (!resolvedOrgId && r.org_id) resolvedOrgId = r.org_id;
          if (!resolvedOccupantId && r.occupant_id) resolvedOccupantId = r.occupant_id;
          if (!resolvedClientAccountId && r.client_account_id) resolvedClientAccountId = r.client_account_id;
          if (!resolvedContractId && r.contract_id) resolvedContractId = r.contract_id;
        }
      }
    }

    // Ensure client_account_id actually exists in client_account before inserting (FK safety)
    let verifiedClientAccountId: string | null = null;
    if (resolvedClientAccountId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(resolvedClientAccountId)) {
      const [caCheck] = await db
        .select({ id: clientAccount.id })
        .from(clientAccount)
        .where(eq(clientAccount.id, resolvedClientAccountId))
        .limit(1);
      if (caCheck) verifiedClientAccountId = caCheck.id;
    }
    if (!verifiedClientAccountId && resolvedOrgId) {
      const [fallbackCa] = await db
        .select({ id: clientAccount.id })
        .from(clientAccount)
        .where(eq(clientAccount.org_id, resolvedOrgId))
        .limit(1);
      if (fallbackCa) verifiedClientAccountId = fallbackCa.id;
    }

    if (!resolvedOrgId || !resolvedOccupantId) {
      return NextResponse.json({ error: "Valid occupant and organization context required" }, { status: 400 });
    }

    // Duplicate UTR guard within same org
    const [existingRef] = await db
      .select({ id: payment.id, payment_code: payment.payment_code })
      .from(payment)
      .where(
        and(
          eq(payment.org_id, resolvedOrgId),
          eq(payment.payment_ref, cleanRef),
          isNull(payment.deleted_at)
        )
      )
      .limit(1);
    if (existingRef) {
      return NextResponse.json(
        { error: `UTR reference '${cleanRef}' has already been submitted (${existingRef.payment_code}).` },
        { status: 409 }
      );
    }

    const paymentId = crypto.randomUUID();
    const todayCompact = getTodayYmdIst().replace(/-/g, "");
    const paymentCode = `PAY-${todayCompact}-${crypto.randomInt(1000, 9999)}`;
    const methodLabel = String(payment_method || "neft").toUpperCase();
    const pendingTag = `[PENDING_UTR_APPROVAL method=${methodLabel} invoices=${JSON.stringify(validInvoiceIds)}]`;
    const combinedNotes = [
      pendingTag,
      notes ? String(notes).trim() : "",
      bank_name ? `(Remitting Bank: ${String(bank_name).trim()})` : "(Direct Corporate Bank Wire)",
    ]
      .filter(Boolean)
      .join(" ");

    await db.insert(payment).values({
      id: paymentId,
      org_id: resolvedOrgId,
      client_account_id: verifiedClientAccountId,
      occupant_id: resolvedOccupantId,
      contract_id: resolvedContractId,
      payment_code: paymentCode,
      payment_date: String(payment_date || getTodayYmdIst()),
      amount_inr: parsedAmount.toFixed(2),
      payment_mode: "bank_transfer",
      payment_ref: cleanRef,
      payment_status: "received",
      is_matched: false,
      notes: combinedNotes,
    });

    // Log Audit Record
    try {
      await db.insert(auditLogs).values({
        id: crypto.randomUUID(),
        traceId: cleanRef,
        module: "collections",
        severity: "info",
        action: "SUBMIT_UTR_PROOF_PENDING",
        humanOverrideAction: `Tenant submitted direct transfer UTR ${cleanRef} for Owner verification (₹${parsedAmount.toFixed(2)})`,
      });
    } catch {}

    // Persist notification & email Owner + Delegated Property Manager to verify credit
    try {
      let tenantName = "Corporate Tenant";
      const [occInfo] = await db
        .select({ occupant_name: occupant.occupant_name })
        .from(occupant)
        .where(eq(occupant.id, resolvedOccupantId))
        .limit(1);
      if (occInfo?.occupant_name) tenantName = occInfo.occupant_name;

      let invoiceNumbers = "";
      if (validInvoiceIds.length > 0) {
        const invMeta = await db
          .select({ invoice_number: rrInvoice.invoice_number })
          .from(rrInvoice)
          .where(inArray(rrInvoice.id, validInvoiceIds));
        invoiceNumbers = invMeta.map((i) => i.invoice_number).join(", ");
      }

      const sourceRowIds: Array<string | null> = [];
      if (resolvedContractId) {
        const [cRow] = await db
          .select({ space_id: contract.space_id })
          .from(contract)
          .where(eq(contract.id, resolvedContractId))
          .limit(1);
        if (cRow?.space_id) {
          const [spRow] = await db
            .select({ building_id: space.building_id })
            .from(space)
            .where(eq(space.id, cRow.space_id))
            .limit(1);
          if (spRow?.building_id) {
            const [bRow] = await db
              .select({ property_id: building.property_id })
              .from(building)
              .where(eq(building.id, spRow.building_id))
              .limit(1);
            if (bRow?.property_id) {
              const [pRow] = await db
                .select({ source_row_id: property.source_row_id })
                .from(property)
                .where(eq(property.id, bRow.property_id))
                .limit(1);
              if (pRow?.source_row_id) sourceRowIds.push(pRow.source_row_id);
            }
          }
        }
      }

      await db.insert(alertNotifications).values({
        orgId: resolvedOrgId,
        alertType: "utr_verification",
        title: `Bank Wire UTR Submitted: ${cleanRef}`,
        message: `${tenantName} transferred ₹${parsedAmount.toLocaleString("en-IN")} via ${methodLabel}${
          invoiceNumbers ? ` for ${invoiceNumbers}` : ""
        }. Confirm bank credit to mark invoice Paid.`,
        entityType: "payment",
        entityId: paymentId,
        severity: "warning",
        isRead: false,
        triggerDate: getTodayYmdIst(),
      });

      const { emails, primaryName } = await resolveOwnerRecipientEmails({
        orgId: resolvedOrgId,
        propertySourceRowIds: sourceRowIds,
      });

      const verifyUrl = `${getCanonicalAppUrl()}/operate/payments`;
      if (emails.length > 0) {
        await Promise.allSettled(
          emails.map((email) =>
            sendUtrSubmittedAlertEmail({
              to: email,
              recipientName: primaryName || "Property Owner",
              tenantName,
              utrReference: cleanRef,
              paymentMethod: methodLabel,
              amountInr: parsedAmount,
              invoiceNumbers: invoiceNumbers || undefined,
              verifyUrl,
            })
          )
        );
      }
    } catch (notifyErr) {
      console.warn("[NetBanking] Notification/Email dispatch notice:", notifyErr);
    }

    return NextResponse.json({
      success: true,
      payment_id: paymentId,
      payment_code: paymentCode,
      status: "pending",
      approval_status: "pending_owner_verification",
      message:
        "Bank transfer UTR recorded with status PENDING. Invoices remain open until the Property Owner or authorized manager confirms bank credit.",
    });
  } catch (err: any) {
    console.error("Net banking payment submission failed:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

/**
 * GET Landlord's Bank Account Details for Net Banking transfer (scoped to occupant's org)
 */
export async function GET(req: NextRequest) {
  try {
    const auth = getAuthContext(req);
    if (!auth.isAuthenticated) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const requestedOccupantId = req.nextUrl.searchParams.get("occupant_id");
    const resolved = await resolvePortalOccupant(req, auth, { requestedOccupantId });
    if (resolved.forbidden) {
      return NextResponse.json({ error: "Access denied to landlord bank coordinates" }, { status: 403 });
    }
    const targetOrgId = resolved.occupant?.org_id || auth.orgId || null;
    const bankDetails = await resolveLandlordBankDetails(targetOrgId);
    return NextResponse.json({
      success: true,
      bank_details: bankDetails,
    });
  } catch (err: any) {
    console.error("Fetch landlord bank details failed:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
