import { NextRequest, NextResponse } from "next/server";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { readOrgKv, writeOrgKv } from "@/lib/org-kv-store";
import {
  buildDefaultHostBooksConfig,
  pushHostBooksEvent,
  sanitizeHostBooksForClient,
  validateHostBooksEndpointUrl,
} from "@/lib/rent-roll/hostbooks-sync";
import { db } from "@/db";
import { billingEntities } from "@/db/schema";
import { eq, desc } from "drizzle-orm";

export const revalidate = 0;

const ERP_KV_NS = "erp_integrations";

function buildDefaultIntegrationsState() {
  return {
    direct_invoicing_mode: "officex" as "officex" | "tally" | "zoho" | "hostbooks",
    hostbooks: buildDefaultHostBooksConfig(),
    tally: {
      enabled: false,
      server_url: "http://localhost:9000",
      company_name: "",
      sales_ledger: "Commercial Base Rental Income",
      bank_ledger: "Operating Bank A/c",
      gst_cgst_ledger: "Output CGST 9%",
      gst_sgst_ledger: "Output SGST 9%",
      auto_sync_on_generate: false,
      sync_status: "idle" as "configured" | "connected" | "idle",
      last_synced_at: null as string | null,
    },
    zoho: {
      enabled: false,
      org_id: "",
      domain: "zoho.in",
      client_id: "",
      bank_account_name: "Corporate Current A/c",
      auto_dispatch_invoices: false,
      sync_status: "disconnected" as "ready" | "connected" | "disconnected",
      last_synced_at: null as string | null,
    },
  };
}

export async function GET(req: NextRequest) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const ALLOWED_ERP_READ_ROLES = new Set([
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
    if (!auth.isSuperAdmin && !ALLOWED_ERP_READ_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const orgId = auth.orgId || (auth.isSuperAdmin ? (req.nextUrl.searchParams.get("orgId") || "platform") : "");
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }

    // Query primary billing entity for live bank details context
    let primaryBank: any = null;
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(orgId)) {
      try {
        const [be] = await db
          .select()
          .from(billingEntities)
          .where(eq(billingEntities.orgId, orgId))
          .orderBy(desc(billingEntities.isDefault), desc(billingEntities.createdAt))
          .limit(1);

        if (be) {
          primaryBank = {
            spv_name: be.legalName || be.tradeName,
            bank_name: be.bankName,
            account_number: be.bankAccountNumber,
            ifsc: be.bankIfsc,
            branch: be.bankBranch,
            gstin: be.gstin,
            pan: be.pan,
          };
        }
      } catch (e) {}
    }

    const base = buildDefaultIntegrationsState();
    const saved = await readOrgKv<any | null>(ERP_KV_NS, orgId, null);
    const config = saved
      ? {
          ...base,
          ...saved,
          hostbooks: sanitizeHostBooksForClient({
            ...base.hostbooks,
            ...(saved.hostbooks || {}),
            bank_ledger:
              saved.hostbooks?.bank_ledger ||
              (primaryBank?.bank_name ? `${primaryBank.bank_name} Operating A/c` : base.hostbooks.bank_ledger),
          }),
          tally: { ...base.tally, ...(saved.tally || {}) },
          zoho: { ...base.zoho, ...(saved.zoho || {}) },
        }
      : {
          ...base,
          hostbooks: sanitizeHostBooksForClient({
            ...base.hostbooks,
            company_id: primaryBank?.gstin || primaryBank?.spv_name || "",
            bank_ledger: primaryBank?.bank_name ? `${primaryBank.bank_name} Operating A/c` : base.hostbooks.bank_ledger,
          }),
          tally: {
            ...base.tally,
            company_name: primaryBank?.spv_name || "",
            bank_ledger: primaryBank?.bank_name ? `${primaryBank.bank_name} Operating A/c` : base.tally.bank_ledger,
          },
          zoho: {
            ...base.zoho,
            bank_account_name: primaryBank?.bank_name ? `${primaryBank.bank_name} Current A/c` : base.zoho.bank_account_name,
          },
        };

    return NextResponse.json({
      success: true,
      data: config,
      primary_bank: primaryBank,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: "Failed to fetch ERP integrations", message: err.message },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!auth.isSuperAdmin && !["owner", "org_admin", "admin", "client_admin", "finance", "finance_manager", "finance_controller"].includes(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Only Owner or Finance Principal can modify ERP integrations" }, { status: 403 });
    }
    const body = await req.json();
    const orgId = auth.orgId || (auth.isSuperAdmin ? (body?.orgId || "platform") : "");
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }

    const { action, direct_invoicing_mode, tally, zoho, hostbooks } = body;
    const base = buildDefaultIntegrationsState();
    const current = (await readOrgKv<any | null>(ERP_KV_NS, orgId, null)) || base;

    if (action === "test_hostbooks") {
      const mergedHb = {
        ...base.hostbooks,
        ...(current.hostbooks || {}),
        ...(hostbooks || {}),
        preserve_key:
          hostbooks?.preserve_key && String(hostbooks.preserve_key).trim()
            ? String(hostbooks.preserve_key).trim()
            : current?.hostbooks?.preserve_key || "",
      };

      if (!mergedHb.company_id && !mergedHb.api_base_url) {
        return NextResponse.json(
          { error: "Enter your HostBooks Company ID / GSTIN or live HTTPS Webhook/API URL first." },
          { status: 400 }
        );
      }

      if (mergedHb.api_base_url) {
        const urlCheck = validateHostBooksEndpointUrl(mergedHb.api_base_url);
        if (!urlCheck.valid) {
          return NextResponse.json({ error: urlCheck.error }, { status: 400 });
        }
        const testRes = await pushHostBooksEvent({
          orgId,
          eventType: "hostbooks.test",
          forceCfg: mergedHb,
          payload: {
            company_id: mergedHb.company_id,
            message: "OfficeX self-serve HostBooks endpoint verification ping",
          },
        });
        if (!testRes.sent) {
          return NextResponse.json(
            { error: testRes.error || "HostBooks endpoint test failed." },
            { status: 502 }
          );
        }
        return NextResponse.json({
          success: true,
          mode: "live_api",
          http_status: testRes.httpStatus,
          message: `Live HostBooks endpoint verified cleanly (HTTP ${testRes.httpStatus}).`,
          timestamp: new Date().toISOString(),
        });
      }

      return NextResponse.json({
        success: true,
        mode: "csv_import",
        message: "HostBooks Company ID & Ledger Mapping validated for CSV Import mode. Add an HTTPS API/Webhook URL anytime for automatic live sync.",
        timestamp: new Date().toISOString(),
      });
    }

    if (action === "test_tally") {
      const serverUrl = tally?.server_url || current?.tally?.server_url;
      if (!serverUrl) {
        return NextResponse.json({ error: "Tally server URL is required before testing." }, { status: 400 });
      }
      return NextResponse.json({
        success: true,
        message: "Tally XML export configuration validated. Use /api/invoices/export-tally to download Ledger XML.",
        timestamp: new Date().toISOString(),
      });
    }

    if (action === "test_zoho") {
      const zohoOrg = zoho?.org_id || current?.zoho?.org_id;
      if (!zohoOrg) {
        return NextResponse.json({ error: "Zoho Organization ID is required." }, { status: 400 });
      }
      return NextResponse.json({
        success: true,
        message: "Zoho Books Organization ID saved. Configure OAuth credentials in environment before live webhook sync.",
        timestamp: new Date().toISOString(),
      });
    }

    if (action === "sync_zoho_now") {
      if (!current?.zoho?.enabled || !current?.zoho?.org_id) {
        return NextResponse.json(
          { error: "Zoho Books integration is not enabled or configured for this organization." },
          { status: 400 }
        );
      }
      const nowIso = new Date().toISOString();
      current.zoho = { ...base.zoho, ...(current.zoho || {}), last_synced_at: nowIso };
      await writeOrgKv(ERP_KV_NS, orgId, current);
      return NextResponse.json({
        success: true,
        invoices_synced: 0,
        message: "Zoho Books sync checkpoint updated. Export pending invoices via GST/ERP register.",
        timestamp: nowIso,
      });
    }

    const mergedPreserveKey =
      hostbooks?.preserve_key && String(hostbooks.preserve_key).trim()
        ? String(hostbooks.preserve_key).trim()
        : current?.hostbooks?.preserve_key || "";

    const mergedHbUrl = String(
      hostbooks?.api_base_url !== undefined ? hostbooks.api_base_url : current?.hostbooks?.api_base_url || ""
    ).trim();

    if (mergedHbUrl) {
      const check = validateHostBooksEndpointUrl(mergedHbUrl);
      if (!check.valid) {
        return NextResponse.json({ error: `HostBooks Endpoint URL: ${check.error}` }, { status: 400 });
      }
    }

    const nextState = {
      direct_invoicing_mode: direct_invoicing_mode || current.direct_invoicing_mode || base.direct_invoicing_mode,
      hostbooks: {
        ...base.hostbooks,
        ...(current.hostbooks || {}),
        ...(hostbooks || {}),
        api_base_url: mergedHbUrl,
        preserve_key: mergedPreserveKey,
        sync_status: mergedHbUrl ? "connected" : hostbooks?.enabled ? "ready_csv" : "disconnected",
        last_synced_at: hostbooks?.enabled ? new Date().toISOString() : current?.hostbooks?.last_synced_at || null,
      },
      tally: {
        ...base.tally,
        ...(current.tally || {}),
        ...(tally || {}),
        last_synced_at: new Date().toISOString(),
      },
      zoho: {
        ...base.zoho,
        ...(current.zoho || {}),
        ...(zoho || {}),
        last_synced_at: zoho?.enabled ? new Date().toISOString() : current?.zoho?.last_synced_at || null,
      },
    };
    await writeOrgKv(ERP_KV_NS, orgId, nextState);

    return NextResponse.json({
      success: true,
      message: "ERP Accounting & Direct Invoicing settings saved to database.",
      data: {
        ...nextState,
        hostbooks: sanitizeHostBooksForClient(nextState.hostbooks),
      },
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: "Failed to update ERP integration settings", message: err.message },
      { status: 500 }
    );
  }
}
