import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { auditLogs } from "@/db/schema";
import { and, desc, eq } from "drizzle-orm";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { readOrgKv, writeOrgKv } from "@/lib/org-kv-store";
import {
  buildHostBooksReceiptsExport,
  buildHostBooksSalesExport,
  ERP_KV_NS,
  getOrgHostBooksConfig,
  pushHostBooksEvent,
  sanitizeHostBooksForClient,
  validateHostBooksEndpointUrl,
} from "@/lib/rent-roll/hostbooks-sync";

export const revalidate = 0;

/**
 * GET /api/sync/hostbooks
 * Self-serve HostBooks integration status + downloadable Sales Invoices & Net Banking Receipts CSVs.
 */
export async function GET(req: NextRequest) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const ALLOWED_HOSTBOOKS_READ_ROLES = new Set([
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
      "auditor",
      "super_admin",
    ]);
    if (!auth.isSuperAdmin && !ALLOWED_HOSTBOOKS_READ_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const scope = await resolveWorkspaceDelegationScope(auth);
    const allowedOrgIds = scope.authorizedOrgIds.length
      ? scope.authorizedOrgIds
      : auth.orgId
        ? [auth.orgId]
        : [];
    const primaryOrgId = auth.orgId || allowedOrgIds[0] || "";

    const type = req.nextUrl.searchParams.get("type") || "sales"; // sales | receipts
    const format = req.nextUrl.searchParams.get("format") || "json"; // csv | json
    const period = req.nextUrl.searchParams.get("period") || null;

    if (format === "csv") {
      if (type === "receipts") {
        const { csv } = await buildHostBooksReceiptsExport(allowedOrgIds, period);
        return new NextResponse(csv, {
          status: 200,
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="hostbooks-receipts-${period || "all"}.csv"`,
            "Cache-Control": "no-store",
          },
        });
      }

      const { csv } = await buildHostBooksSalesExport(allowedOrgIds, period);
      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="hostbooks-sales-invoices-${period || "all"}.csv"`,
          "Cache-Control": "no-store",
        },
      });
    }

    const cfg = await getOrgHostBooksConfig(primaryOrgId);
    const [salesData, receiptsData, recentLogs] = await Promise.all([
      buildHostBooksSalesExport(allowedOrgIds, period),
      buildHostBooksReceiptsExport(allowedOrgIds, period),
      db
        .select({
          id: auditLogs.id,
          action: auditLogs.action,
          severity: auditLogs.severity,
          detail: auditLogs.humanOverrideAction,
          created_at: auditLogs.createdAt,
        })
        .from(auditLogs)
        .where(and(eq(auditLogs.module, "erp_sync"), eq(auditLogs.traceId, primaryOrgId)))
        .orderBy(desc(auditLogs.createdAt))
        .limit(15),
    ]);

    return NextResponse.json({
      success: true,
      config: sanitizeHostBooksForClient(cfg),
      summary: {
        sales_invoices_count: salesData.rows.length,
        receipts_count: receiptsData.rows.length,
        verified_receipts_count: receiptsData.rows.filter((r) => r.is_matched).length,
      },
      recent_logs: recentLogs,
    });
  } catch (err: any) {
    console.error("GET /api/sync/hostbooks error:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to load HostBooks sync status" },
      { status: 500 }
    );
  }
}

/**
 * POST /api/sync/hostbooks
 * Pushes real issued invoices & verified Net Banking receipts to the organization's self-configured HostBooks API/webhook URL.
 */
export async function POST(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (
      !auth.isSuperAdmin &&
      !["owner", "org_admin", "owner_principal", "client_principal", "asset_manager", "finance_manager", "finance_controller", "finance"].includes(auth.role)
    ) {
      return NextResponse.json(
        { error: "Forbidden: Only Owner or Finance Principal can run HostBooks sync" },
        { status: 403 }
      );
    }

    const scope = await resolveWorkspaceDelegationScope(auth);
    // Restrict webhook push strictly to caller's own org so delegated users cannot exfiltrate another org's ledger
    const primaryOrgId = auth.orgId || "";
    if (!primaryOrgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }
    const allowedOrgIds = [primaryOrgId];
    const cfg = await getOrgHostBooksConfig(primaryOrgId);

    if (!cfg.enabled) {
      return NextResponse.json(
        { error: "Enable HostBooks integration in Banking & ERP Setup before syncing." },
        { status: 400 }
      );
    }

    const urlCheck = validateHostBooksEndpointUrl(cfg.api_base_url);
    if (!urlCheck.valid) {
      return NextResponse.json(
        {
          error:
            "No live HostBooks HTTPS API/Webhook URL configured. Enter your HostBooks endpoint URL to push live, or use 1-click HostBooks CSV Download for manual upload.",
        },
        { status: 400 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const syncType = body.type || "all"; // sales | receipts | all
    const period = body.period || null;

    let pushedInvoices = 0;
    let pushedReceipts = 0;
    let failed = 0;
    const errors: string[] = [];

    if (syncType === "sales" || syncType === "all") {
      const { rows } = await buildHostBooksSalesExport(allowedOrgIds, period);
      for (const inv of rows.slice(0, 50)) {
        const res = await pushHostBooksEvent({
          orgId: primaryOrgId,
          eventType: "invoice.issued",
          forceCfg: cfg,
          payload: {
            invoice_id: inv.id,
            invoice_number: inv.invoice_number,
            invoice_date: inv.invoice_date,
            due_date: inv.due_date,
            party_name: inv.occupant_name,
            party_gstin: inv.occupant_gstin,
            sac_code: "997212",
            subtotal: Number(inv.subtotal || 0),
            gst_amount: Number(inv.gst_amount || 0),
            gross_total: Number(inv.gross_total || 0),
            balance_due: Number(inv.balance_due || 0),
            status: inv.status,
          },
        });
        if (res.sent) pushedInvoices += 1;
        else {
          failed += 1;
          if (res.error && errors.length < 5) errors.push(`${inv.invoice_number}: ${res.error}`);
        }
      }
    }

    if (syncType === "receipts" || syncType === "all") {
      const { rows } = await buildHostBooksReceiptsExport(allowedOrgIds, period);
      for (const p of rows.filter((r) => r.is_matched).slice(0, 50)) {
        const res = await pushHostBooksEvent({
          orgId: primaryOrgId,
          eventType: "payment.verified",
          forceCfg: cfg,
          payload: {
            payment_id: p.id,
            payment_code: p.payment_code,
            payment_date: p.payment_date,
            party_name: p.occupant_name,
            party_gstin: p.occupant_gstin,
            payment_mode: p.payment_mode,
            utr_reference: p.payment_ref,
            amount_inr: Number(p.amount_inr || 0),
          },
        });
        if (res.sent) pushedReceipts += 1;
        else {
          failed += 1;
          if (res.error && errors.length < 5) errors.push(`${p.payment_code}: ${res.error}`);
        }
      }
    }

    const nowIso = new Date().toISOString();
    const saved = (await readOrgKv<any | null>(ERP_KV_NS, primaryOrgId, null)) || {};
    await writeOrgKv(ERP_KV_NS, primaryOrgId, {
      ...saved,
      hostbooks: { ...cfg, last_synced_at: nowIso },
    });

    return NextResponse.json({
      success: failed === 0 || pushedInvoices + pushedReceipts > 0,
      pushed_invoices: pushedInvoices,
      pushed_receipts: pushedReceipts,
      failed,
      errors,
      timestamp: nowIso,
      message:
        pushedInvoices + pushedReceipts > 0
          ? `Pushed ${pushedInvoices} invoice(s) and ${pushedReceipts} verified UTR receipt(s) to HostBooks.${
              failed > 0 ? ` (${failed} failed)` : ""
            }`
          : failed > 0
            ? `Sync failed: ${errors[0] || "Remote endpoint rejected payload."}`
            : "No issued invoices or verified receipts found to sync.",
    });
  } catch (err: any) {
    console.error("POST /api/sync/hostbooks error:", err);
    return NextResponse.json(
      { error: err?.message || "HostBooks sync failed" },
      { status: 500 }
    );
  }
}
