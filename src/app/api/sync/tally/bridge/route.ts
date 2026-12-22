import crypto from "crypto";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { auditLogs } from "@/db/schema";
import {
  buildTallySplitEnvelopes,
  buildTallyVouchers,
  markTallySynced,
  resolveOrgByBridgeToken,
  resolvePeriodYm,
} from "@/lib/rent-roll/tally-xml";

export const revalidate = 0;

function readBridgeToken(req: Request): string | null {
  const headerToken = req.headers.get("x-officex-tally-token");
  if (headerToken) return headerToken.trim();
  const auth = req.headers.get("authorization") || "";
  if (auth.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
  return null;
}

/**
 * GET /api/sync/tally/bridge?period=all|YYYY-MM&type=all
 * Authenticated via per-org X-OfficeX-Tally-Token (SHA-256 verified).
 * Returns separate Masters XML & Vouchers XML plus unsynced IDs so the user's Windows connector
 * can push cleanly into their local TallyPrime (localhost:9000).
 */
export async function GET(req: Request) {
  try {
    const orgId = await resolveOrgByBridgeToken(readBridgeToken(req));
    if (!orgId) {
      return NextResponse.json({ error: "Invalid or revoked Tally Bridge token." }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const period = searchParams.get("period") || "all";
    const voucherType = searchParams.get("type") || "all";

    const { config, vouchers, skippedAlreadySynced } = await buildTallyVouchers({
      orgIds: [orgId],
      primaryOrgId: orgId,
      voucherType,
      periodYm: resolvePeriodYm(period),
      onlyUnsynced: searchParams.get("force") !== "1",
    });

    const { mastersXml, vouchersXml } = buildTallySplitEnvelopes(config, vouchers);

    return NextResponse.json({
      success: true,
      company_name: config.company_name,
      tally_port_url: config.server_url || "http://localhost:9000",
      pending_count: vouchers.length,
      skipped_already_synced: skippedAlreadySynced,
      ids: {
        invoiceIds: vouchers.filter((v) => v.source_type === "invoice").map((v) => v.source_id),
        paymentIds: vouchers.filter((v) => v.source_type === "payment").map((v) => v.source_id),
        creditNoteIds: vouchers.filter((v) => v.source_type === "credit_note").map((v) => v.source_id),
      },
      masters_xml: mastersXml,
      vouchers_xml: vouchersXml,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed to fetch pending Tally vouchers." }, { status: 500 });
  }
}

/**
 * POST /api/sync/tally/bridge
 * Called by the user's Windows connector after TallyPrime returns <RESPONSE> counts.
 * Only marks IDs as synced when TallyPrime reported zero errors (or records failure truthfully in auditLogs).
 */
export async function POST(req: Request) {
  try {
    const orgId = await resolveOrgByBridgeToken(readBridgeToken(req));
    if (!orgId) {
      return NextResponse.json({ error: "Invalid or revoked Tally Bridge token." }, { status: 401 });
    }
    const body = await req.json().catch(() => ({}));
    const created = Number(body.created || 0);
    const altered = Number(body.altered || 0);
    const errors = Number(body.errors || 0);
    const summary = String(body.summary || "").slice(0, 300);

    await db.insert(auditLogs).values({
      id: crypto.randomUUID(),
      traceId: orgId,
      module: "tally_sync",
      severity: errors > 0 ? "warning" : "info",
      action: errors > 0 ? `TALLY_BRIDGE_PARTIAL_${errors}ERR` : "TALLY_BRIDGE_SYNCED",
      humanOverrideAction: summary || `TallyPrime response: CREATED=${created}, ALTERED=${altered}, ERRORS=${errors}`,
    }).catch(() => {});

    if (errors === 0 && body.ids && typeof body.ids === "object") {
      await markTallySynced(orgId, {
        invoiceIds: Array.isArray(body.ids.invoiceIds) ? body.ids.invoiceIds : [],
        paymentIds: Array.isArray(body.ids.paymentIds) ? body.ids.paymentIds : [],
        creditNoteIds: Array.isArray(body.ids.creditNoteIds) ? body.ids.creditNoteIds : [],
      });
    }

    return NextResponse.json({
      success: errors === 0,
      recorded: true,
      created,
      altered,
      errors,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed to acknowledge Tally sync." }, { status: 500 });
  }
}
