import crypto from "crypto";
import { db } from "@/db";
import { adjustmentNotes, billingEntities } from "@/db/schema";
import { contract, invoice, occupant, payment } from "@/db/rent-roll-schema";
import { readOrgKv, writeOrgKv } from "@/lib/org-kv-store";
import { deriveSacCode, ERP_KV_NS, splitGstComponents } from "@/lib/rent-roll/hostbooks-sync";
import { getTodayYmdIst } from "@/lib/rent-roll/billing/lease-financial-engine";
import { and, eq, inArray, sql } from "drizzle-orm";

export const TALLY_SYNCED_NS = "tally_synced";
export const TALLY_BRIDGE_NS = "tally_bridge_tokens";

export interface TallyOrgConfig {
  enabled: boolean;
  server_url: string;
  company_name: string;
  sales_ledger: string;
  bank_ledger: string;
  gst_cgst_ledger: string;
  gst_sgst_ledger: string;
  gst_igst_ledger: string;
  adjustment_ledger: string;
  auto_sync_on_generate: boolean;
  last_synced_at: string | null;
}

export interface TallySyncedLedger {
  invoiceIds: string[];
  paymentIds: string[];
  creditNoteIds: string[];
}

export interface TallyVoucherEntry {
  ledger: string;
  debit: number;
  credit: number;
}

export interface TallyVoucher {
  source_id: string;
  source_type: "invoice" | "payment" | "credit_note";
  tally_type: "Sales" | "Receipt" | "Credit Note";
  voucher_number: string;
  date: string; // YYYY-MM-DD
  party_ledger: string;
  party_gstin: string;
  party_state: string;
  party_pan: string;
  party_address: string;
  sac_code?: string;
  total_amount: number;
  narration: string;
  entries: TallyVoucherEntry[];
}

export function escXml(val: unknown): string {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function escCsvCell(val: unknown): string {
  let s = String(val ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
}

export function resolvePeriodYm(p?: string | null): string | null {
  if (!p || p.toLowerCase() === "all") return null;
  if (/^\d{4}-\d{2}/.test(p.trim())) return p.trim().slice(0, 7);
  const mNames = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const tokens = p.toLowerCase().replace(/[^a-z0-9]/g, " ").trim().split(/\s+/);
  let y = "";
  let m = "";
  for (const t of tokens) {
    if (/^\d{4}$/.test(t)) y = t;
    const idx = mNames.indexOf(t.slice(0, 3));
    if (idx >= 0) m = String(idx + 1).padStart(2, "0");
  }
  return y && m ? `${y}-${m}` : null;
}

export function buildDefaultTallyConfig(): TallyOrgConfig {
  return {
    enabled: true,
    server_url: "http://localhost:9000",
    company_name: "",
    sales_ledger: "Commercial Base Rental Income",
    bank_ledger: "Operating Bank A/c",
    gst_cgst_ledger: "Output CGST 9%",
    gst_sgst_ledger: "Output SGST 9%",
    gst_igst_ledger: "Output IGST 18%",
    adjustment_ledger: "Commercial Rental Income Adjustment",
    auto_sync_on_generate: false,
    last_synced_at: null,
  };
}

export async function getOrgTallyConfig(orgId: string): Promise<TallyOrgConfig> {
  const base = buildDefaultTallyConfig();
  if (!orgId) return base;
  const saved = await readOrgKv<any | null>(ERP_KV_NS, orgId, null);
  const t = saved?.tally || {};
  let fallbackCompany = "";
  let fallbackBank = base.bank_ledger;
  try {
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(orgId)) {
      const [be] = await db
        .select({ legalName: billingEntities.legalName, bankName: billingEntities.bankName })
        .from(billingEntities)
        .where(eq(billingEntities.orgId, orgId))
        .limit(1);
      if (be?.legalName) fallbackCompany = be.legalName;
      if (be?.bankName) fallbackBank = `${be.bankName} Operating A/c`;
    }
  } catch {}
  return {
    ...base,
    ...t,
    company_name: String(t.company_name || fallbackCompany || "OfficeX Company").trim(),
    bank_ledger: String(t.bank_ledger || fallbackBank).trim(),
    sales_ledger: String(t.sales_ledger || base.sales_ledger).trim(),
    gst_cgst_ledger: String(t.gst_cgst_ledger || base.gst_cgst_ledger).trim(),
    gst_sgst_ledger: String(t.gst_sgst_ledger || base.gst_sgst_ledger).trim(),
    gst_igst_ledger: String(t.gst_igst_ledger || base.gst_igst_ledger).trim(),
    adjustment_ledger: String(t.adjustment_ledger || base.adjustment_ledger).trim(),
  };
}

export async function getTallySyncedLedger(orgId: string): Promise<TallySyncedLedger> {
  if (!orgId) return { invoiceIds: [], paymentIds: [], creditNoteIds: [] };
  const raw = await readOrgKv<Partial<TallySyncedLedger> | null>(TALLY_SYNCED_NS, orgId, null);
  return {
    invoiceIds: Array.isArray(raw?.invoiceIds) ? raw.invoiceIds : [],
    paymentIds: Array.isArray(raw?.paymentIds) ? raw.paymentIds : [],
    creditNoteIds: Array.isArray(raw?.creditNoteIds) ? raw.creditNoteIds : [],
  };
}

export async function markTallySynced(
  orgId: string,
  ids: { invoiceIds?: string[]; paymentIds?: string[]; creditNoteIds?: string[] }
): Promise<void> {
  if (!orgId) return;
  const cur = await getTallySyncedLedger(orgId);
  const next: TallySyncedLedger = {
    invoiceIds: Array.from(new Set([...(ids.invoiceIds || []), ...cur.invoiceIds])).slice(0, 5000),
    paymentIds: Array.from(new Set([...(ids.paymentIds || []), ...cur.paymentIds])).slice(0, 5000),
    creditNoteIds: Array.from(new Set([...(ids.creditNoteIds || []), ...cur.creditNoteIds])).slice(0, 5000),
  };
  await writeOrgKv(TALLY_SYNCED_NS, orgId, next);
}

/**
 * Generates or verifies a per-org Tally Bridge token (stored as SHA-256 hash — never plaintext).
 * Uses a global index map in platform KV (`tally_bridge_index`) so the Windows connector only needs one token.
 */
const BRIDGE_INDEX_KEY = "tally_bridge_index";
export function hashBridgeToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export async function issueTallyBridgeToken(orgId: string): Promise<{ token: string; tokenPreview: string; createdAt: string }> {
  const token = `oxt_${crypto.randomBytes(24).toString("hex")}`;
  const hash = hashBridgeToken(token);
  const createdAt = new Date().toISOString();
  const prev = await readOrgKv<{ tokenHash?: string } | null>(TALLY_BRIDGE_NS, orgId, null);

  await writeOrgKv(TALLY_BRIDGE_NS, orgId, {
    tokenHash: hash,
    tokenPreview: `${token.slice(0, 8)}...${token.slice(-4)}`,
    createdAt,
  });

  // Update reverse hash -> orgId map (removing previous hash if rotated)
  const { readPlatformKv, writePlatformKv } = await import("@/lib/org-kv-store");
  const idx = await readPlatformKv<Record<string, string>>(BRIDGE_INDEX_KEY, {});
  if (prev?.tokenHash && idx[prev.tokenHash]) {
    delete idx[prev.tokenHash];
  }
  idx[hash] = orgId;
  await writePlatformKv(BRIDGE_INDEX_KEY, idx);

  return { token, tokenPreview: `${token.slice(0, 8)}...${token.slice(-4)}`, createdAt };
}

export async function resolveOrgByBridgeToken(rawToken?: string | null): Promise<string | null> {
  const token = String(rawToken || "").trim();
  if (!token.startsWith("oxt_") || token.length < 20) return null;
  const hash = hashBridgeToken(token);
  const { readPlatformKv } = await import("@/lib/org-kv-store");
  const idx = await readPlatformKv<Record<string, string>>(BRIDGE_INDEX_KEY, {});
  const orgId = idx[hash];
  if (!orgId) return null;
  const rec = await readOrgKv<{ tokenHash?: string } | null>(TALLY_BRIDGE_NS, orgId, null);
  if (!rec?.tokenHash || rec.tokenHash.length !== hash.length) return null;
  const ok = crypto.timingSafeEqual(Buffer.from(rec.tokenHash), Buffer.from(hash));
  return ok ? orgId : null;
}

/**
 * Fetches live Sales Invoices, Receipts, and Credit Notes mapped to balanced TallyPrime vouchers.
 */
export async function buildTallyVouchers(params: {
  orgIds: string[];
  primaryOrgId: string;
  voucherType?: string; // sales | receipts | credit_notes | all
  periodYm?: string | null;
  onlyUnsynced?: boolean;
}): Promise<{ config: TallyOrgConfig; vouchers: TallyVoucher[]; skippedAlreadySynced: number }> {
  const config = await getOrgTallyConfig(params.primaryOrgId);
  const vType = params.voucherType || "all";
  const todayIst = getTodayYmdIst();

  if (!params.orgIds.length) {
    return { config, vouchers: [], skippedAlreadySynced: 0 };
  }

  const synced = params.onlyUnsynced ? await getTallySyncedLedger(params.primaryOrgId) : null;
  const syncedInvSet = new Set(synced?.invoiceIds || []);
  const syncedPmtSet = new Set(synced?.paymentIds || []);
  const syncedCnSet = new Set(synced?.creditNoteIds || []);
  let skippedAlreadySynced = 0;

  const [primaryBe] = await db
    .select({ gstin: billingEntities.gstin, stateCode: billingEntities.stateCode })
    .from(billingEntities)
    .where(inArray(billingEntities.orgId, params.orgIds))
    .limit(1)
    .catch(() => [undefined as any]);

  const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
  const vouchers: TallyVoucher[] = [];

  // 1. Sales Invoices (CGST+SGST vs IGST exact double-entry)
  if (vType === "sales" || vType === "all") {
    try {
      const invRows = await db
        .select({
          id: invoice.id,
          invoiceNumber: invoice.invoice_number,
          date: invoice.invoice_date,
          baseRent: invoice.base_rent,
          camCharges: invoice.cam_charges,
          utilityCharges: invoice.utility_charges,
          grossTotal: invoice.gross_total,
          taxTotal: invoice.gst_amount,
          subtotal: invoice.subtotal,
          occupantName: occupant.occupant_name,
          occupantGstin: occupant.gst_number,
          occupantState: occupant.state,
          occupantPan: occupant.pan_number,
          occupantAddress: occupant.address,
        })
        .from(invoice)
        .leftJoin(occupant, eq(invoice.occupant_id, occupant.id))
        .leftJoin(contract, eq(invoice.contract_id, contract.id))
        .where(
          and(
            sql`${invoice.status} IN ('issued', 'partially_paid', 'paid', 'overdue')`,
            sql`COALESCE(${invoice.invoice_number}, '') NOT LIKE 'CN-%'`,
            sql`COALESCE(${invoice.invoice_number}, '') NOT LIKE 'DN-%'`,
            sql`CAST(${invoice.gross_total} AS numeric) > 0`,
            sql`(${contract.id} IS NULL OR COALESCE(${contract.direction}::text, 'receivable') != 'payable')`,
            params.periodYm
              ? sql`to_char(COALESCE(${invoice.period_start}, ${invoice.invoice_date}), 'YYYY-MM') = ${params.periodYm}`
              : sql`1=1`,
            inArray(invoice.org_id, params.orgIds)
          )
        )
        .limit(200);

      for (const inv of invRows) {
        if (synced && syncedInvSet.has(inv.id)) {
          skippedAlreadySynced++;
          continue;
        }
        const gross = round2(Number(inv.grossTotal || 0));
        const tax = round2(Number(inv.taxTotal || 0));
        const sub = round2(Number(inv.subtotal || gross - tax));
        const split = splitGstComponents({
          gstAmount: tax,
          partyGstin: inv.occupantGstin,
          partyState: inv.occupantState,
          ownerGstin: primaryBe?.gstin,
          ownerStateCode: primaryBe?.stateCode,
        });
        const party = inv.occupantName || "Commercial Tenant";
        const entries: TallyVoucherEntry[] = [
          { ledger: party, debit: gross, credit: 0 },
          { ledger: config.sales_ledger, debit: 0, credit: sub },
        ];
        if (split.isInterstate && split.igst > 0) {
          entries.push({ ledger: config.gst_igst_ledger, debit: 0, credit: split.igst });
        } else {
          if (split.cgst > 0) entries.push({ ledger: config.gst_cgst_ledger, debit: 0, credit: split.cgst });
          if (split.sgst > 0) entries.push({ ledger: config.gst_sgst_ledger, debit: 0, credit: split.sgst });
        }
        // Absorb any 0.01 rounding residual into sales ledger so Dr === Cr strictly
        const sumDr = round2(entries.reduce((s, e) => s + e.debit, 0));
        const sumCr = round2(entries.reduce((s, e) => s + e.credit, 0));
        if (sumDr !== sumCr) entries[1].credit = round2(entries[1].credit + (sumDr - sumCr));

        vouchers.push({
          source_id: inv.id,
          source_type: "invoice",
          tally_type: "Sales",
          voucher_number: inv.invoiceNumber || `INV-${inv.id.slice(0, 8)}`,
          date: inv.date || todayIst,
          party_ledger: party,
          party_gstin: inv.occupantGstin || "",
          party_state: inv.occupantState || "",
          party_pan: inv.occupantPan || "",
          party_address: inv.occupantAddress || "",
          sac_code: deriveSacCode({ base_rent: inv.baseRent, cam_charges: inv.camCharges, utility_charges: inv.utilityCharges }),
          total_amount: gross,
          narration: `Commercial Lease Rent & Charges billed for ${party} (${inv.invoiceNumber || ""})`,
          entries,
        });
      }
    } catch {}
  }

  // 2. Receipt Vouchers
  if (vType === "receipts" || vType === "all") {
    try {
      const pmtRows = await db
        .select({
          paymentId: payment.id,
          paymentCode: payment.payment_code,
          date: payment.payment_date,
          amount: payment.amount_inr,
          utr: payment.payment_ref,
          occupantName: occupant.occupant_name,
          occupantGstin: occupant.gst_number,
          occupantState: occupant.state,
          occupantPan: occupant.pan_number,
          occupantAddress: occupant.address,
        })
        .from(payment)
        .leftJoin(occupant, eq(payment.occupant_id, occupant.id))
        .where(
          and(
            sql`${payment.deleted_at} IS NULL`,
            sql`(${payment.is_matched} = true OR ${payment.payment_status} = 'reconciled')`,
            sql`COALESCE(${payment.payment_status}::text, '') NOT IN ('reversed', 'bounced', 'failed', 'rejected')`,
            params.periodYm ? sql`to_char(${payment.payment_date}, 'YYYY-MM') = ${params.periodYm}` : sql`1=1`,
            inArray(payment.org_id, params.orgIds)
          )
        )
        .limit(200);

      for (const p of pmtRows) {
        if (synced && syncedPmtSet.has(p.paymentId)) {
          skippedAlreadySynced++;
          continue;
        }
        const amt = round2(Number(p.amount || 0));
        if (amt <= 0) continue;
        const party = p.occupantName || "Commercial Tenant";
        vouchers.push({
          source_id: p.paymentId,
          source_type: "payment",
          tally_type: "Receipt",
          voucher_number: p.paymentCode || `RCT-${(p.utr || p.paymentId).slice(-8)}`,
          date: p.date || todayIst,
          party_ledger: party,
          party_gstin: p.occupantGstin || "",
          party_state: p.occupantState || "",
          party_pan: p.occupantPan || "",
          party_address: p.occupantAddress || "",
          total_amount: amt,
          narration: `Receipt settled via UTR ${p.utr || "Direct Bank Credit"}`,
          entries: [
            { ledger: config.bank_ledger, debit: amt, credit: 0 },
            { ledger: party, debit: 0, credit: amt },
          ],
        });
      }
    } catch {}
  }

  // 3. Credit Notes
  if (vType === "credit_notes" || vType === "all") {
    try {
      const notes = await db
        .select({
          id: adjustmentNotes.id,
          noteNumber: adjustmentNotes.noteNumber,
          date: adjustmentNotes.issuedDate,
          amount: adjustmentNotes.totalAdjustment,
          taxAmount: adjustmentNotes.gstAmount,
          reason: adjustmentNotes.reason,
          occupantName: occupant.occupant_name,
          occupantGstin: occupant.gst_number,
          occupantState: occupant.state,
          occupantPan: occupant.pan_number,
          occupantAddress: occupant.address,
        })
        .from(adjustmentNotes)
        .leftJoin(invoice, eq(adjustmentNotes.invoiceId, invoice.id))
        .leftJoin(occupant, eq(invoice.occupant_id, occupant.id))
        .where(
          and(
            sql`${adjustmentNotes.noteType} = 'credit_note'`,
            sql`COALESCE(${adjustmentNotes.status}::text, 'issued') NOT IN ('cancelled', 'void', 'rejected')`,
            params.periodYm ? sql`to_char(${adjustmentNotes.issuedDate}::date, 'YYYY-MM') = ${params.periodYm}` : sql`1=1`,
            inArray(adjustmentNotes.orgId, params.orgIds)
          )
        )
        .limit(200);

      for (const n of notes) {
        if (synced && syncedCnSet.has(n.id)) {
          skippedAlreadySynced++;
          continue;
        }
        const tot = round2(Number(n.amount || 0));
        const tax = round2(Number(n.taxAmount || 0));
        const base = round2(Math.max(0, tot - tax));
        const split = splitGstComponents({
          gstAmount: tax,
          partyGstin: n.occupantGstin,
          partyState: n.occupantState,
          ownerGstin: primaryBe?.gstin,
          ownerStateCode: primaryBe?.stateCode,
        });
        const party = n.occupantName || "Commercial Tenant";
        const entries: TallyVoucherEntry[] = [
          { ledger: config.adjustment_ledger, debit: base, credit: 0 },
        ];
        if (split.isInterstate && split.igst > 0) {
          entries.push({ ledger: config.gst_igst_ledger, debit: split.igst, credit: 0 });
        } else {
          if (split.cgst > 0) entries.push({ ledger: config.gst_cgst_ledger, debit: split.cgst, credit: 0 });
          if (split.sgst > 0) entries.push({ ledger: config.gst_sgst_ledger, debit: split.sgst, credit: 0 });
        }
        entries.push({ ledger: party, debit: 0, credit: tot });
        const sumDr = round2(entries.reduce((s, e) => s + e.debit, 0));
        const sumCr = round2(entries.reduce((s, e) => s + e.credit, 0));
        if (sumDr !== sumCr) entries[0].debit = round2(entries[0].debit + (sumCr - sumDr));

        vouchers.push({
          source_id: n.id,
          source_type: "credit_note",
          tally_type: "Credit Note",
          voucher_number: n.noteNumber || `CN-${n.id.slice(0, 8)}`,
          date: n.date || todayIst,
          party_ledger: party,
          party_gstin: n.occupantGstin || "",
          party_state: n.occupantState || "",
          party_pan: n.occupantPan || "",
          party_address: n.occupantAddress || "",
          total_amount: tot,
          narration: `Credit Note issued: ${n.reason || "Commercial adjustment"}`,
          entries,
        });
      }
    } catch {}
  }

  return { config, vouchers, skippedAlreadySynced };
}

/**
 * Generates TallyPrime XML envelope including ledger master auto-creation + balanced vouchers.
 */
export function buildTallyXmlEnvelope(config: TallyOrgConfig, vouchers: TallyVoucher[], includeMasters = true): string {
  const ledgersXmlParts: string[] = [];

  if (includeMasters && vouchers.length > 0) {
    const addedLedgers = new Set<string>();
    const pushLedger = (name: string, parent: string, extra = "") => {
      const key = name.trim().toLowerCase();
      if (!key || addedLedgers.has(key)) return;
      addedLedgers.add(key);
      ledgersXmlParts.push(`
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <LEDGER NAME="${escXml(name)}" ACTION="Create">
            <NAME>${escXml(name)}</NAME>
            <PARENT>${escXml(parent)}</PARENT>${extra}
          </LEDGER>
        </TALLYMESSAGE>`);
    };

    const usesSales = vouchers.some((v) => v.entries.some((e) => e.ledger === config.sales_ledger));
    const usesAdj = vouchers.some((v) => v.entries.some((e) => e.ledger === config.adjustment_ledger));
    const usesBank = vouchers.some((v) => v.entries.some((e) => e.ledger === config.bank_ledger));
    const usesCgst = vouchers.some((v) => v.entries.some((e) => e.ledger === config.gst_cgst_ledger));
    const usesSgst = vouchers.some((v) => v.entries.some((e) => e.ledger === config.gst_sgst_ledger));
    const usesIgst = vouchers.some((v) => v.entries.some((e) => e.ledger === config.gst_igst_ledger));

    if (usesSales) pushLedger(config.sales_ledger, "Sales Accounts", "\n            <ISBILLWISEON>No</ISBILLWISEON>");
    if (usesAdj) pushLedger(config.adjustment_ledger, "Sales Accounts", "\n            <ISBILLWISEON>No</ISBILLWISEON>");
    if (usesBank) pushLedger(config.bank_ledger, "Bank Accounts");
    if (usesCgst) {
      pushLedger(config.gst_cgst_ledger, "Duties & Taxes", "\n            <TAXTYPE>GST</TAXTYPE>\n            <GSTDUTYHEAD>Central Tax</GSTDUTYHEAD>");
    }
    if (usesSgst) {
      pushLedger(config.gst_sgst_ledger, "Duties & Taxes", "\n            <TAXTYPE>GST</TAXTYPE>\n            <GSTDUTYHEAD>State Tax</GSTDUTYHEAD>");
    }
    if (usesIgst) {
      pushLedger(config.gst_igst_ledger, "Duties & Taxes", "\n            <TAXTYPE>GST</TAXTYPE>\n            <GSTDUTYHEAD>Integrated Tax</GSTDUTYHEAD>");
    }

    for (const v of vouchers) {
      const gstTag = v.party_gstin ? `\n            <PARTYGSTIN>${escXml(v.party_gstin)}</PARTYGSTIN>` : "";
      const stateTag = v.party_state ? `\n            <LEDSTATENAME>${escXml(v.party_state)}</LEDSTATENAME>` : "";
      const panTag = v.party_pan ? `\n            <INCOMETAXNUMBER>${escXml(v.party_pan)}</INCOMETAXNUMBER>` : "";
      pushLedger(
        v.party_ledger,
        "Sundry Debtors",
        `\n            <ISBILLWISEON>Yes</ISBILLWISEON>${gstTag}${stateTag}${panTag}`
      );
    }
  }

  const voucherXmlParts = vouchers.map((v) => {
    const cleanDate = (v.date || "").replace(/-/g, "");
    const remoteId = `officex-${v.source_type}-${v.source_id}`;
    const ledgerEntries = v.entries
      .map(
        (e) => `
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>${escXml(e.ledger)}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>${e.debit > 0 ? "Yes" : "No"}</ISDEEMEDPOSITIVE>
              <AMOUNT>${e.debit > 0 ? (-e.debit).toFixed(2) : e.credit.toFixed(2)}</AMOUNT>
            </ALLLEDGERENTRIES.LIST>`
      )
      .join("");

    return `
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <VOUCHER REMOTEID="${escXml(remoteId)}" VCHTYPE="${v.tally_type}" ACTION="Create" OBJVIEW="Accounting Voucher View">
            <DATE>${cleanDate}</DATE>
            <EFFECTIVEDATE>${cleanDate}</EFFECTIVEDATE>
            <VOUCHERTYPENAME>${v.tally_type}</VOUCHERTYPENAME>
            <VOUCHERNUMBER>${escXml(v.voucher_number)}</VOUCHERNUMBER>
            <REFERENCE>${escXml(v.voucher_number)}</REFERENCE>
            <PARTYLEDGERNAME>${escXml(v.party_ledger)}</PARTYLEDGERNAME>
            <PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>${
              v.party_gstin ? `\n            <PARTYGSTIN>${escXml(v.party_gstin)}</PARTYGSTIN>` : ""
            }
            <NARRATION>${escXml(v.narration)}</NARRATION>${ledgerEntries}
          </VOUCHER>
        </TALLYMESSAGE>`;
  });

  return `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>All Masters</REPORTNAME>
        <STATICVARIABLES>
          <SVCURRENTCOMPANY>${escXml(config.company_name)}</SVCURRENTCOMPANY>
        </STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>${ledgersXmlParts.join("")}${voucherXmlParts.join("")}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;
}

/**
 * Generates clean separate XML envelopes: one for Masters (ledgers) and one for Vouchers.
 * TallyPrime handles separate Masters → Vouchers requests over HTTP Port 9000 most reliably!
 */
export function buildTallySplitEnvelopes(config: TallyOrgConfig, vouchers: TallyVoucher[]): {
  mastersXml: string;
  vouchersXml: string;
} {
  const fullWithMasters = buildTallyXmlEnvelope(config, [], true);
  // Build masters-only using the same helper logic
  const addedLedgers = new Set<string>();
  const masterParts: string[] = [];
  const pushLedger = (name: string, parent: string, extra = "") => {
    const key = name.trim().toLowerCase();
    if (!key || addedLedgers.has(key)) return;
    addedLedgers.add(key);
    masterParts.push(`
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <LEDGER NAME="${escXml(name)}" ACTION="Create">
            <NAME>${escXml(name)}</NAME>
            <PARENT>${escXml(parent)}</PARENT>${extra}
          </LEDGER>
        </TALLYMESSAGE>`);
  };
  if (vouchers.length > 0) {
    pushLedger(config.sales_ledger, "Sales Accounts", "\n            <ISBILLWISEON>No</ISBILLWISEON>");
    pushLedger(config.adjustment_ledger, "Sales Accounts", "\n            <ISBILLWISEON>No</ISBILLWISEON>");
    pushLedger(config.bank_ledger, "Bank Accounts");
    pushLedger(config.gst_cgst_ledger, "Duties & Taxes", "\n            <TAXTYPE>GST</TAXTYPE>\n            <GSTDUTYHEAD>Central Tax</GSTDUTYHEAD>");
    pushLedger(config.gst_sgst_ledger, "Duties & Taxes", "\n            <TAXTYPE>GST</TAXTYPE>\n            <GSTDUTYHEAD>State Tax</GSTDUTYHEAD>");
    pushLedger(config.gst_igst_ledger, "Duties & Taxes", "\n            <TAXTYPE>GST</TAXTYPE>\n            <GSTDUTYHEAD>Integrated Tax</GSTDUTYHEAD>");
    for (const v of vouchers) {
      const gstTag = v.party_gstin ? `\n            <PARTYGSTIN>${escXml(v.party_gstin)}</PARTYGSTIN>` : "";
      const stateTag = v.party_state ? `\n            <LEDSTATENAME>${escXml(v.party_state)}</LEDSTATENAME>` : "";
      const panTag = v.party_pan ? `\n            <INCOMETAXNUMBER>${escXml(v.party_pan)}</INCOMETAXNUMBER>` : "";
      pushLedger(v.party_ledger, "Sundry Debtors", `\n            <ISBILLWISEON>Yes</ISBILLWISEON>${gstTag}${stateTag}${panTag}`);
    }
  }
  const mastersXml = masterParts.length
    ? `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>All Masters</REPORTNAME>
        <STATICVARIABLES><SVCURRENTCOMPANY>${escXml(config.company_name)}</SVCURRENTCOMPANY></STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>${masterParts.join("")}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`
    : fullWithMasters;

  const vouchersXml = buildTallyXmlEnvelope(config, vouchers, false).replace(
    "<REPORTNAME>All Masters</REPORTNAME>",
    "<REPORTNAME>Vouchers</REPORTNAME>"
  );
  return { mastersXml, vouchersXml };
}
