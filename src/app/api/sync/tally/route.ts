import { NextResponse } from "next/server";
import { db } from "@/db";
import { auditLogs } from "@/db/schema";
import { and, desc, eq } from "drizzle-orm";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { validateCsrf } from "@/lib/csrf";
import { readOrgKv } from "@/lib/org-kv-store";
import { getCurrentBillingPeriodLabelIst } from "@/lib/rent-roll/billing/lease-financial-engine";
import {
  buildTallyVouchers,
  buildTallyXmlEnvelope,
  escCsvCell,
  getTallySyncedLedger,
  issueTallyBridgeToken,
  resolvePeriodYm,
  TALLY_BRIDGE_NS,
} from "@/lib/rent-roll/tally-xml";

export const revalidate = 0;

const ALLOWED_TALLY_GET_ROLES = new Set([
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

const ALLOWED_TALLY_POST_ROLES = new Set([
  "owner",
  "org_admin",
  "owner_principal",
  "client_principal",
  "asset_manager",
  "finance_manager",
  "finance_checker",
  "finance_controller",
  "finance",
  "super_admin",
]);

export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!auth.isSuperAdmin && !ALLOWED_TALLY_GET_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const allowedOrgIds = scope.authorizedOrgIds.length
      ? scope.authorizedOrgIds
      : auth.orgId
        ? [auth.orgId]
        : [];
    const primaryOrgId = auth.orgId || allowedOrgIds[0] || "";

    const { searchParams } = new URL(req.url);
    const voucherType = searchParams.get("type") || "all";
    const format = searchParams.get("format") || "json"; // xml | csv | json
    const period = searchParams.get("period") || getCurrentBillingPeriodLabelIst();
    const periodYm = resolvePeriodYm(period);
    const includeMasters = searchParams.get("masters") !== "0";

    const { config, vouchers, skippedAlreadySynced } = await buildTallyVouchers({
      orgIds: allowedOrgIds,
      primaryOrgId,
      voucherType,
      periodYm,
      onlyUnsynced: searchParams.get("only_unsynced") === "1",
    });

    if (format === "xml") {
      const xmlDoc = buildTallyXmlEnvelope(config, vouchers, includeMasters);
      return new NextResponse(xmlDoc, {
        status: 200,
        headers: {
          "Content-Type": "application/xml; charset=utf-8",
          "Content-Disposition": `attachment; filename="Tally_Vouchers_${period.replace(/[^a-zA-Z0-9_-]/g, "_")}_${voucherType}.xml"`,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    if (format === "csv") {
      const csvHeader = "Voucher Number,Date,Voucher Type,Party Ledger,Party GSTIN,SAC Code,Narration,Ledger Head,Debit (INR),Credit (INR)\n";
      const csvRows = vouchers.flatMap((v) =>
        v.entries.map(
          (e) =>
            `${escCsvCell(v.voucher_number)},${escCsvCell(v.date)},${escCsvCell(v.tally_type)},${escCsvCell(v.party_ledger)},${escCsvCell(v.party_gstin)},${escCsvCell(v.sac_code || "")},${escCsvCell(v.narration)},${escCsvCell(e.ledger)},${e.debit.toFixed(2)},${e.credit.toFixed(2)}`
        )
      );
      return new NextResponse(csvHeader + csvRows.join("\n"), {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="ERP_Journal_${period.replace(/[^a-zA-Z0-9_-]/g, "_")}_${voucherType}.csv"`,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    const [syncedLedger, bridgeMeta, recentLogs] = await Promise.all([
      getTallySyncedLedger(primaryOrgId),
      readOrgKv<{ tokenPreview?: string; createdAt?: string } | null>(TALLY_BRIDGE_NS, primaryOrgId, null),
      db
        .select({
          id: auditLogs.id,
          action: auditLogs.action,
          severity: auditLogs.severity,
          detail: auditLogs.humanOverrideAction,
          created_at: auditLogs.createdAt,
        })
        .from(auditLogs)
        .where(and(eq(auditLogs.module, "tally_sync"), eq(auditLogs.traceId, primaryOrgId)))
        .orderBy(desc(auditLogs.createdAt))
        .limit(10)
        .catch(() => []),
    ]);

    return NextResponse.json({
      success: true,
      period,
      voucher_type: voucherType,
      total_vouchers: vouchers.length,
      skipped_already_synced: skippedAlreadySynced,
      config,
      synced_counts: {
        invoices: syncedLedger.invoiceIds.length,
        payments: syncedLedger.paymentIds.length,
        credit_notes: syncedLedger.creditNoteIds.length,
      },
      bridge: {
        has_token: Boolean(bridgeMeta?.tokenPreview),
        token_preview: bridgeMeta?.tokenPreview || null,
        token_created_at: bridgeMeta?.createdAt || null,
      },
      recent_logs: recentLogs,
      data: vouchers,
    });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to generate Tally sync", message: err.message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const csrf = validateCsrf(req);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed." }, { status: 403 });
    }
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!auth.isSuperAdmin && !ALLOWED_TALLY_POST_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Insufficient permissions to manage Tally sync." }, { status: 403 });
    }
    const primaryOrgId = auth.orgId || "";
    if (!primaryOrgId) {
      return NextResponse.json({ error: "Organization context required." }, { status: 403 });
    }

    const body = await req.json().catch(() => ({}));
    if (body.action === "generate_bridge_token") {
      const issued = await issueTallyBridgeToken(primaryOrgId);
      return NextResponse.json({
        success: true,
        token: issued.token,
        token_preview: issued.tokenPreview,
        created_at: issued.createdAt,
        message: "New Tally Bridge token generated. Copy it now — it will not be shown again.",
      });
    }

    // Honest response (no fake "sync completed"): cloud servers cannot reach a customer's localhost:9000 directly.
    const { vouchers, skippedAlreadySynced } = await buildTallyVouchers({
      orgIds: [primaryOrgId],
      primaryOrgId,
      voucherType: body.voucher_type || "all",
      periodYm: resolvePeriodYm(body.period || null),
      onlyUnsynced: true,
    });
    return NextResponse.json({
      success: true,
      mode: "bridge_or_xml_required",
      pending_vouchers: vouchers.length,
      skipped_already_synced: skippedAlreadySynced,
      message:
        vouchers.length > 0
          ? `${vouchers.length} voucher(s) are ready. Download the Tally XML (Import via Alt+O) or run the OfficeX Tally Bridge on your TallyPrime PC to push directly into Port 9000.`
          : "All vouchers for this period are already synced.",
    });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to prepare Tally sync", message: err.message }, { status: 500 });
  }
}
