import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { auditLogs } from "@/db/schema";
import { and, desc, eq } from "drizzle-orm";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { readOrgKv, writeOrgKv } from "@/lib/org-kv-store";
import {
  buildHostBooksCreditNotesExport,
  buildHostBooksReceiptsExport,
  buildHostBooksSalesExport,
  ERP_KV_NS,
  getHostBooksSyncedLedger,
  getOrgHostBooksConfig,
  markHostBooksSynced,
  pushHostBooksEvent,
  sanitizeHostBooksForClient,
  validateHostBooksEndpointUrl,
} from "@/lib/rent-roll/hostbooks-sync";

export const revalidate = 0;

/**
 * GET /api/sync/hostbooks
 * Self-serve HostBooks integration status + downloadable Sales Invoices, Credit Notes, & Receipts CSVs.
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

    const type = req.nextUrl.searchParams.get("type") || "sales"; // sales | receipts | credit_notes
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
            "X-Content-Type-Options": "nosniff",
          },
        });
      }
      if (type === "credit_notes") {
        const { csv } = await buildHostBooksCreditNotesExport(allowedOrgIds, period);
        return new NextResponse(csv, {
          status: 200,
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="hostbooks-credit-notes-${period || "all"}.csv"`,
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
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
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    const cfg = await getOrgHostBooksConfig(primaryOrgId);
    const [salesData, receiptsData, creditNotesData, syncedLedger, recentLogs] = await Promise.all([
      buildHostBooksSalesExport(allowedOrgIds, period),
      buildHostBooksReceiptsExport(allowedOrgIds, period),
      buildHostBooksCreditNotesExport(allowedOrgIds, period),
      getHostBooksSyncedLedger(primaryOrgId),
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
        credit_notes_count: creditNotesData.rows.length,
        synced_invoices_count: syncedLedger.invoiceIds.length,
        synced_receipts_count: syncedLedger.paymentIds.length,
        synced_credit_notes_count: syncedLedger.creditNoteIds.length,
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
 * Pushes unsynced issued invoices, verified receipts, and credit notes to the org's HTTPS webhook URL.
 * Tracks synced IDs in orgKvStore so re-clicking Sync Now never sends duplicates (pass { force: true } to re-push).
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
    const syncType = body.type || "all"; // sales | receipts | credit_notes | all
    const period = body.period || null;
    const force = body.force === true;

    const syncedLedger = await getHostBooksSyncedLedger(primaryOrgId);
    const syncedInvSet = new Set(syncedLedger.invoiceIds);
    const syncedPmtSet = new Set(syncedLedger.paymentIds);
    const syncedCnSet = new Set(syncedLedger.creditNoteIds);

    let pushedInvoices = 0;
    let pushedReceipts = 0;
    let pushedCreditNotes = 0;
    let skippedAlreadySynced = 0;
    let failed = 0;
    const errors: string[] = [];
    const newlySyncedInvIds: string[] = [];
    const newlySyncedPmtIds: string[] = [];
    const newlySyncedCnIds: string[] = [];

    if (syncType === "sales" || syncType === "all") {
      const { rows } = await buildHostBooksSalesExport(allowedOrgIds, period);
      const pending = force ? rows : rows.filter((inv) => !syncedInvSet.has(inv.id));
      skippedAlreadySynced += rows.length - pending.length;

      for (const inv of pending.slice(0, 50)) {
        const res = await pushHostBooksEvent({
          orgId: primaryOrgId,
          eventType: "invoice.issued",
          idempotencyKey: `officex:${primaryOrgId}:invoice.issued:${inv.id}`,
          forceCfg: cfg,
          payload: {
            invoice_id: inv.id,
            invoice_number: inv.invoice_number,
            invoice_date: inv.invoice_date,
            due_date: inv.due_date,
            party_name: inv.occupant_name,
            party_gstin: inv.occupant_gstin,
            place_of_supply: inv.place_of_supply,
            sac_code: inv.sac_code,
            subtotal: Number(inv.subtotal || 0),
            cgst_amount: inv.cgst_amount,
            sgst_amount: inv.sgst_amount,
            igst_amount: inv.igst_amount,
            gst_amount: Number(inv.gst_amount || 0),
            gross_total: Number(inv.gross_total || 0),
            tds_deducted: inv.tds_deducted_num,
            net_payable: inv.net_payable_num,
            balance_due: Number(inv.balance_due || 0),
            status: inv.status,
          },
        });
        if (res.sent) {
          pushedInvoices += 1;
          newlySyncedInvIds.push(inv.id);
        } else {
          failed += 1;
          if (res.error && errors.length < 5) errors.push(`${inv.invoice_number}: ${res.error}`);
        }
      }
    }

    if (syncType === "receipts" || syncType === "all") {
      const { rows } = await buildHostBooksReceiptsExport(allowedOrgIds, period);
      const matched = rows.filter((r) => r.is_matched);
      const pending = force ? matched : matched.filter((p) => !syncedPmtSet.has(p.id));
      skippedAlreadySynced += matched.length - pending.length;

      for (const p of pending.slice(0, 50)) {
        const res = await pushHostBooksEvent({
          orgId: primaryOrgId,
          eventType: "payment.verified",
          idempotencyKey: `officex:${primaryOrgId}:payment.verified:${p.id}`,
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
        if (res.sent) {
          pushedReceipts += 1;
          newlySyncedPmtIds.push(p.id);
        } else {
          failed += 1;
          if (res.error && errors.length < 5) errors.push(`${p.payment_code}: ${res.error}`);
        }
      }
    }

    if (syncType === "credit_notes" || syncType === "all") {
      const { rows } = await buildHostBooksCreditNotesExport(allowedOrgIds, period);
      const pending = force ? rows : rows.filter((n) => !syncedCnSet.has(n.id));
      skippedAlreadySynced += rows.length - pending.length;

      for (const n of pending.slice(0, 50)) {
        const res = await pushHostBooksEvent({
          orgId: primaryOrgId,
          eventType: "credit_note.issued",
          idempotencyKey: `officex:${primaryOrgId}:credit_note.issued:${n.id}`,
          forceCfg: cfg,
          payload: {
            credit_note_id: n.id,
            note_number: n.note_number,
            note_type: n.note_type,
            issued_date: n.issued_date,
            original_invoice_number: n.invoice_number,
            party_name: n.occupant_name,
            party_gstin: n.occupant_gstin,
            place_of_supply: n.place_of_supply,
            reason: n.reason,
            amount: Number(n.amount || 0),
            cgst_amount: n.cgst_amount,
            sgst_amount: n.sgst_amount,
            igst_amount: n.igst_amount,
            gst_amount: Number(n.gst_amount || 0),
            total_adjustment: Number(n.total_adjustment || 0),
            status: n.status,
          },
        });
        if (res.sent) {
          pushedCreditNotes += 1;
          newlySyncedCnIds.push(n.id);
        } else {
          failed += 1;
          if (res.error && errors.length < 5) errors.push(`${n.note_number}: ${res.error}`);
        }
      }
    }

    if (newlySyncedInvIds.length) await markHostBooksSynced(primaryOrgId, "invoiceIds", newlySyncedInvIds);
    if (newlySyncedPmtIds.length) await markHostBooksSynced(primaryOrgId, "paymentIds", newlySyncedPmtIds);
    if (newlySyncedCnIds.length) await markHostBooksSynced(primaryOrgId, "creditNoteIds", newlySyncedCnIds);

    const nowIso = new Date().toISOString();
    const saved = (await readOrgKv<any | null>(ERP_KV_NS, primaryOrgId, null)) || {};
    await writeOrgKv(ERP_KV_NS, primaryOrgId, {
      ...saved,
      hostbooks: { ...cfg, last_synced_at: nowIso },
    });

    const totalPushed = pushedInvoices + pushedReceipts + pushedCreditNotes;
    return NextResponse.json({
      success: failed === 0,
      partial: failed > 0 && totalPushed > 0,
      pushed_invoices: pushedInvoices,
      pushed_receipts: pushedReceipts,
      pushed_credit_notes: pushedCreditNotes,
      skipped_already_synced: skippedAlreadySynced,
      failed,
      errors,
      timestamp: nowIso,
      message:
        totalPushed > 0
          ? `Pushed ${pushedInvoices} invoice(s), ${pushedReceipts} receipt(s), and ${pushedCreditNotes} credit note(s) to HostBooks.${
              skippedAlreadySynced > 0 ? ` (${skippedAlreadySynced} already synced skipped)` : ""
            }${failed > 0 ? ` (${failed} failed)` : ""}`
          : failed > 0
            ? `Sync failed: ${errors[0] || "Remote endpoint rejected payload."}`
            : skippedAlreadySynced > 0
              ? `Everything is up to date (${skippedAlreadySynced} already synced).`
              : "No issued invoices, verified receipts, or credit notes found to sync.",
    });
  } catch (err: any) {
    console.error("POST /api/sync/hostbooks error:", err);
    return NextResponse.json(
      { error: err?.message || "HostBooks sync failed" },
      { status: 500 }
    );
  }
}
