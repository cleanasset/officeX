import { NextResponse } from "next/server";
import { db } from "@/db";
import { alertNotifications, billingEntities } from "@/db/schema";
import { occupant } from "@/db/rent-roll-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { eq, sql, desc, and, inArray } from "drizzle-orm";
import { getAdminPool } from "@/lib/admin-db";
import { sendBankDetailsReadyEmail } from "@/lib/email-service";
import { getCanonicalAppUrl } from "@/lib/app-url";

export const revalidate = 0;

export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const ALLOWED_BE_READ_ROLES = new Set([
      "owner",
      "org_admin",
      "owner_principal",
      "client_principal",
      "asset_manager",
      "property_manager",
      "finance_manager",
      "finance_checker",
      "finance_controller",
      "finance",
      "super_admin",
    ]);
    if (!auth.isSuperAdmin && !ALLOWED_BE_READ_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    let entities: any[] = [];
    try {
      entities = await db
        .select()
        .from(billingEntities)
        .where(eq(billingEntities.orgId, auth.orgId))
        .orderBy(desc(billingEntities.isDefault), desc(billingEntities.createdAt));
    } catch (e) {}

    if (entities.length === 0) {
      entities = [];
    }

    const formatted = entities.map((e) => ({
      id: e.id,
      legal_name: e.legalName || e.legal_name,
      trade_name: e.tradeName || e.trade_name,
      pan: e.pan,
      gstin: e.gstin,
      state_code: e.stateCode || e.state_code,
      registered_address: e.registeredAddress || e.registered_address,
      bank_name: e.bankName || e.bank_name,
      bank_account_number: e.bankAccountNumber || e.bank_account_number,
      bank_ifsc: e.bankIfsc || e.bank_ifsc,
      bank_branch: e.bankBranch || e.bank_branch,
      invoice_prefix: e.invoicePrefix || e.invoice_prefix,
      is_default: e.isDefault || e.is_default || false,
      authorized_signatory: e.legalName ? `${e.legalName} Authorized Signatory` : "Authorized Key Signatory",
    }));

    return NextResponse.json({ success: true, data: formatted });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to fetch billing entities", message: err.message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!auth.isSuperAdmin && !["owner", "org_admin", "admin", "client_admin", "finance", "finance_manager"].includes(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Only Owner or Finance Principal can create billing entities" }, { status: 403 });
    }
    const body = await req.json();

    const {
      legal_name,
      trade_name,
      pan,
      gstin,
      state_code,
      registered_address,
      bank_name,
      bank_account_number,
      bank_ifsc,
      bank_branch,
      invoice_prefix,
      is_default,
    } = body;

    let newId = `be-${Date.now()}`;
    try {
      const existingDefault = await db
        .select({ id: billingEntities.id })
        .from(billingEntities)
        .where(eq(billingEntities.orgId, auth.orgId))
        .orderBy(desc(billingEntities.isDefault), desc(billingEntities.createdAt))
        .limit(1);

      if (existingDefault.length > 0 && bank_account_number && !pan && !gstin) {
        const [updatedBe] = await db
          .update(billingEntities)
          .set({
            legalName: legal_name || undefined,
            tradeName: trade_name || legal_name || undefined,
            bankName: bank_name || null,
            bankAccountNumber: bank_account_number,
            bankIfsc: bank_ifsc?.toUpperCase() || null,
            bankBranch: bank_branch || null,
            isDefault: is_default ?? true,
            updatedAt: new Date(),
          })
          .where(eq(billingEntities.id, existingDefault[0].id))
          .returning();
        if (updatedBe) newId = updatedBe.id;
      } else {
        const [inserted] = await db
          .insert(billingEntities)
          .values({
            orgId: auth.orgId,
            legalName: legal_name || trade_name || "Commercial Landlord SPV",
            tradeName: trade_name || legal_name || "Commercial Landlord SPV",
            pan: pan ? String(pan).toUpperCase().slice(0, 10) : "PENDINGPAN",
            gstin: gstin ? String(gstin).toUpperCase().slice(0, 15) : "URP",
            stateCode: state_code ? String(state_code).slice(0, 5) : "27",
            registeredAddress: registered_address || "Registered Commercial Office",
            bankName: bank_name || null,
            bankAccountNumber: bank_account_number || null,
            bankIfsc: bank_ifsc?.toUpperCase() || null,
            bankBranch: bank_branch || null,
            invoicePrefix: invoice_prefix || "INV-26-27",
            isDefault: is_default || false,
          })
          .returning();
        if (inserted) newId = inserted.id;
      }
    } catch (beErr: any) {
      console.error("billing_entities persistence failed:", beErr);
      return NextResponse.json(
        { error: "Failed to save billing entity to database.", details: beErr?.message },
        { status: 500 }
      );
    }

    // Sync verified landlord bank coordinates strictly scoped to auth.orgId
    if (bank_account_number && bank_account_number.trim().length > 0) {
      try {
        const pool = getAdminPool();
        const scopedKey = `officex_landlord_bank_details_${auth.orgId}`;
        await pool.query(
          `INSERT INTO system_kv_store (key, data, updated_at) 
           VALUES ($1, $2, NOW())
           ON CONFLICT (key) DO UPDATE SET data = $2, updated_at = NOW()`,
          [
            scopedKey,
            JSON.stringify({
              orgId: auth.orgId,
              spvName: legal_name || trade_name || "Commercial Landlord SPV",
              bankName: bank_name || "",
              bankAccount: bank_account_number.trim(),
              bankIfsc: (bank_ifsc || "").trim().toUpperCase(),
              bankBranch: bank_branch || "",
              updatedAt: new Date().toISOString(),
            }),
          ]
        );
      } catch (syncErr) {
        console.warn("Failed to sync landlord bank to system_kv_store:", syncErr);
      }

      // Resolve any open bank_setup requests for this org and notify requesting tenants
      try {
        const pendingSetupAlerts = await db
          .select({ id: alertNotifications.id, entityId: alertNotifications.entityId })
          .from(alertNotifications)
          .where(
            and(
              eq(alertNotifications.orgId, auth.orgId),
              eq(alertNotifications.entityType, "bank_setup"),
              eq(alertNotifications.isRead, false)
            )
          );

        if (pendingSetupAlerts.length > 0) {
          await db
            .update(alertNotifications)
            .set({ isRead: true })
            .where(
              and(
                eq(alertNotifications.orgId, auth.orgId),
                eq(alertNotifications.entityType, "bank_setup")
              )
            );

          const reqOccIds = Array.from(
            new Set(pendingSetupAlerts.map((a) => a.entityId).filter((v): v is string => Boolean(v)))
          );
          if (reqOccIds.length > 0) {
            const reqOccs = await db
              .select({ occupant_name: occupant.occupant_name, email: occupant.email })
              .from(occupant)
              .where(inArray(occupant.id, reqOccIds));
            const portalUrl = `${getCanonicalAppUrl()}/portal/invoices`;
            await Promise.allSettled(
              reqOccs
                .filter((o) => Boolean(o.email && o.email.includes("@")))
                .map((o) =>
                  sendBankDetailsReadyEmail({
                    to: o.email!,
                    tenantName: o.occupant_name || "Corporate Tenant",
                    spvName: legal_name || trade_name || "Property Owner",
                    bankName: bank_name || "Commercial Bank",
                    portalUrl,
                  })
                )
            );
          }
        }
      } catch (notifyErr) {
        console.warn("Bank setup notification resolution notice:", notifyErr);
      }
    }

    return NextResponse.json({
      success: true,
      id: newId,
      message: "Billing entity master registered successfully.",
    });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to create billing entity", message: err.message }, { status: 500 });
  }
}
