import crypto from "crypto";
import { db } from "@/db";
import { adjustmentNotes, auditLogs, billingEntities } from "@/db/schema";
import { invoice, occupant, payment, payment_allocation } from "@/db/rent-roll-schema";
import { readOrgKv, writeOrgKv } from "@/lib/org-kv-store";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";

export const ERP_KV_NS = "erp_integrations";
export const HOSTBOOKS_SYNCED_NS = "hostbooks_synced";

export interface HostBooksOrgConfig {
  enabled: boolean;
  company_id: string;
  api_base_url: string;
  preserve_key: string;
  auth_header_name: string;
  sales_ledger: string;
  bank_ledger: string;
  gst_cgst_ledger: string;
  gst_sgst_ledger: string;
  auto_sync: boolean;
  sync_status: "connected" | "ready_csv" | "disconnected";
  last_synced_at: string | null;
}

export interface HostBooksSyncedLedger {
  invoiceIds: string[];
  paymentIds: string[];
  creditNoteIds: string[];
}

const INDIAN_STATE_GST_CODES: Record<string, string> = {
  "jammu and kashmir": "01", "himachal pradesh": "02", "punjab": "03", "chandigarh": "04",
  "uttarakhand": "05", "haryana": "06", "delhi": "07", "nct of delhi": "07", "new delhi": "07",
  "rajasthan": "08", "uttar pradesh": "09", "bihar": "10", "sikkim": "11",
  "arunachal pradesh": "12", "nagaland": "13", "manipur": "14", "mizoram": "15",
  "tripura": "16", "meghalaya": "17", "assam": "18", "west bengal": "19",
  "jharkhand": "20", "odisha": "21", "orissa": "21", "chhattisgarh": "22",
  "madhya pradesh": "23", "gujarat": "24", "dadra and nagar haveli": "26", "daman and diu": "26",
  "maharashtra": "27", "karnataka": "29", "goa": "30", "lakshadweep": "31",
  "kerala": "32", "tamil nadu": "33", "puducherry": "34", "pondicherry": "34",
  "andaman and nicobar": "35", "telangana": "36", "andhra pradesh": "37", "ladakh": "38",
  // Common 2-letter postal abbreviations mapped to numeric GST codes
  jk: "01", hp: "02", pb: "03", ch: "04", uk: "05", hr: "06", dl: "07",
  rj: "08", up: "09", br: "10", sk: "11", ar: "12", nl: "13", mn: "14",
  mz: "15", tr: "16", ml: "17", as: "18", wb: "19", jh: "20", od: "21",
  cg: "22", mp: "23", gj: "24", mh: "27", ka: "29", ga: "30", ld: "31",
  kl: "32", tn: "33", py: "34", ts: "36", ap: "37", la: "38",
};

/**
 * Resolves a reliable 2-digit GST state code (e.g. "24", "27", "07") from GSTIN first,
 * falling back to numeric state code or state name/abbreviation.
 * Prevents false IGST splits caused by comparing "24" vs "Gu" or "GJ".
 */
export function resolveGstStateCode(gstin?: string | null, stateOrCode?: string | null): string {
  const g = String(gstin || "").trim();
  if (/^\d{2}[A-Za-z0-9]/.test(g)) return g.slice(0, 2);
  const s = String(stateOrCode || "").trim();
  if (/^\d{1,2}$/.test(s)) return s.padStart(2, "0");
  if (/^\d{2}\s*-/.test(s)) return s.slice(0, 2);
  const mapped = INDIAN_STATE_GST_CODES[s.toLowerCase()];
  return mapped || "";
}

export function splitGstComponents(params: {
  gstAmount: number;
  partyGstin?: string | null;
  partyState?: string | null;
  ownerGstin?: string | null;
  ownerStateCode?: string | null;
}): { cgst: number; sgst: number; igst: number; isInterstate: boolean; placeOfSupply: string } {
  const gst = Math.round((Number(params.gstAmount) || 0) * 100) / 100;
  const partyCode = resolveGstStateCode(params.partyGstin, params.partyState);
  const ownerCode = resolveGstStateCode(params.ownerGstin, params.ownerStateCode);
  const isInterstate = Boolean(partyCode && ownerCode && partyCode !== ownerCode);
  if (isInterstate) {
    return { cgst: 0, sgst: 0, igst: gst, isInterstate: true, placeOfSupply: partyCode || params.partyState || "" };
  }
  const cgst = Math.round((gst / 2) * 100) / 100;
  const sgst = Math.round((gst - cgst) * 100) / 100;
  return { cgst, sgst, igst: 0, isInterstate: false, placeOfSupply: partyCode || ownerCode || params.partyState || "" };
}

export function deriveSacCode(row: {
  base_rent?: unknown;
  cam_charges?: unknown;
  utility_charges?: unknown;
}): string {
  const rent = Number(row.base_rent || 0);
  const cam = Number(row.cam_charges || 0);
  const util = Number(row.utility_charges || 0);
  // 997212 = Rental/leasing of commercial immovable property; 997221 = Property management / CAM
  if (rent <= 0 && (cam > 0 || util > 0)) return "997221";
  return "997212";
}

export async function getHostBooksSyncedLedger(orgId: string): Promise<HostBooksSyncedLedger> {
  if (!orgId) return { invoiceIds: [], paymentIds: [], creditNoteIds: [] };
  const raw = await readOrgKv<Partial<HostBooksSyncedLedger> | null>(HOSTBOOKS_SYNCED_NS, orgId, null);
  return {
    invoiceIds: Array.isArray(raw?.invoiceIds) ? raw.invoiceIds : [],
    paymentIds: Array.isArray(raw?.paymentIds) ? raw.paymentIds : [],
    creditNoteIds: Array.isArray(raw?.creditNoteIds) ? raw.creditNoteIds : [],
  };
}

export async function markHostBooksSynced(
  orgId: string,
  bucket: keyof HostBooksSyncedLedger,
  ids: string[]
): Promise<void> {
  if (!orgId || !ids.length) return;
  const current = await getHostBooksSyncedLedger(orgId);
  const merged = Array.from(new Set([...ids, ...current[bucket]])).slice(0, 5000);
  await writeOrgKv(HOSTBOOKS_SYNCED_NS, orgId, { ...current, [bucket]: merged });
}

export function buildDefaultHostBooksConfig(): HostBooksOrgConfig {
  return {
    enabled: false,
    company_id: "",
    api_base_url: "",
    preserve_key: "",
    auth_header_name: "X-AUTH-TOKEN",
    sales_ledger: "Commercial Base Rental Income",
    bank_ledger: "Operating Bank A/c",
    gst_cgst_ledger: "Output CGST 9%",
    gst_sgst_ledger: "Output SGST 9%",
    auto_sync: false,
    sync_status: "disconnected",
    last_synced_at: null,
  };
}

/**
 * Validates user-supplied HostBooks / webhook URL against SSRF (must be HTTPS and not loopback/private IP).
 */
export function validateHostBooksEndpointUrl(rawUrl: string): { valid: boolean; url?: string; error?: string } {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) return { valid: false, error: "Endpoint URL is empty" };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: "Invalid URL format" };
  }
  if (parsed.protocol !== "https:") {
    return { valid: false, error: "Endpoint URL must use https://" };
  }
  const rawHost = parsed.hostname.toLowerCase().trim();
  const host = rawHost.startsWith("[") && rawHost.endsWith("]") ? rawHost.slice(1, -1) : rawHost;
  if (
    !host ||
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "::" ||
    host === "0.0.0.0" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.startsWith("10.") ||
    host.startsWith("127.") ||
    host.startsWith("192.168.") ||
    host.startsWith("169.254.") ||
    host.startsWith("0.") ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^(fc|fd)[0-9a-f]{2}:/i.test(host) ||
    /^fe[89ab][0-9a-f]:/i.test(host) ||
    host.startsWith("::ffff:") ||
    /^\d+$/.test(host) ||
    /^0x[0-9a-f]+$/i.test(host) ||
    /^0\d+\./.test(host)
  ) {
    return { valid: false, error: "Private or local network URLs are not permitted" };
  }
  return { valid: true, url: parsed.toString() };
}

export function sanitizeHostBooksForClient(cfg?: Partial<HostBooksOrgConfig> | null) {
  const base = buildDefaultHostBooksConfig();
  const merged = { ...base, ...(cfg || {}) };
  const rawKey = String(merged.preserve_key || "");
  return {
    ...merged,
    preserve_key: "",
    has_preserve_key: Boolean(rawKey.trim()),
    preserve_key_preview: rawKey.trim() ? `••••${rawKey.trim().slice(-4)}` : "",
  };
}

export async function getOrgHostBooksConfig(orgId: string): Promise<HostBooksOrgConfig> {
  const base = buildDefaultHostBooksConfig();
  if (!orgId) return base;
  const saved = await readOrgKv<any | null>(ERP_KV_NS, orgId, null);
  return { ...base, ...(saved?.hostbooks || {}) };
}

/**
 * Dispatches an accounting event payload to the organization's self-configured HostBooks / webhook endpoint.
 * Sends Idempotency-Key so receivers can safely deduplicate retries.
 * Never fabricates success: returns skipped/error state cleanly when URL is absent or remote server fails.
 */
export async function pushHostBooksEvent(params: {
  orgId: string;
  eventType: "invoice.issued" | "payment.verified" | "credit_note.issued" | "hostbooks.test";
  payload: Record<string, unknown>;
  idempotencyKey?: string;
  forceCfg?: HostBooksOrgConfig;
}): Promise<{
  sent: boolean;
  skipped?: boolean;
  httpStatus?: number;
  responsePreview?: string;
  error?: string;
}> {
  const cfg = params.forceCfg || (await getOrgHostBooksConfig(params.orgId));
  if (!cfg.enabled && params.eventType !== "hostbooks.test") {
    return { sent: false, skipped: true, error: "HostBooks integration is disabled for this organization." };
  }
  const urlCheck = validateHostBooksEndpointUrl(cfg.api_base_url);
  if (!urlCheck.valid || !urlCheck.url) {
    return { sent: false, skipped: true, error: urlCheck.error || "No live HostBooks endpoint URL configured." };
  }

  const headerName = (cfg.auth_header_name || "X-AUTH-TOKEN").trim();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "User-Agent": "OfficeX-ERP-Sync/1.0",
  };
  if (params.idempotencyKey) {
    headers["Idempotency-Key"] = params.idempotencyKey;
  }
  if (cfg.preserve_key) {
    headers[headerName] =
      headerName.toLowerCase() === "authorization" && !cfg.preserve_key.toLowerCase().startsWith("bearer ")
        ? `Bearer ${cfg.preserve_key}`
        : cfg.preserve_key;
  }
  if (cfg.company_id) {
    headers["X-HostBooks-Company-Id"] = cfg.company_id;
  }

  try {
    const res = await fetch(urlCheck.url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        source: "OfficeX",
        event: params.eventType,
        idempotency_key: params.idempotencyKey || null,
        timestamp: new Date().toISOString(),
        company_id: cfg.company_id,
        ledgers: {
          sales_ledger: cfg.sales_ledger,
          bank_ledger: cfg.bank_ledger,
          gst_cgst_ledger: cfg.gst_cgst_ledger,
          gst_sgst_ledger: cfg.gst_sgst_ledger,
        },
        data: params.payload,
      }),
      signal: AbortSignal.timeout(8000),
      redirect: "error",
    });

    const text = (await res.text().catch(() => "")).slice(0, 300);

    try {
      await db.insert(auditLogs).values({
        id: crypto.randomUUID(),
        traceId: params.orgId,
        module: "erp_sync",
        severity: res.ok ? "info" : "warning",
        action: res.ok ? `HOSTBOOKS_${params.eventType.toUpperCase()}` : `HOSTBOOKS_FAILED_${res.status}`,
        humanOverrideAction: `HostBooks ${params.eventType} dispatch -> HTTP ${res.status}`,
      });
    } catch {}

    if (!res.ok) {
      return {
        sent: false,
        httpStatus: res.status,
        responsePreview: text,
        error: `Endpoint returned HTTP ${res.status}${text ? `: ${text}` : ""}`,
      };
    }

    return { sent: true, httpStatus: res.status, responsePreview: text };
  } catch (err: any) {
    try {
      await db.insert(auditLogs).values({
        id: crypto.randomUUID(),
        traceId: params.orgId,
        module: "erp_sync",
        severity: "warning",
        action: "HOSTBOOKS_NETWORK_ERROR",
        humanOverrideAction: `HostBooks ${params.eventType} failed: ${err?.message || "Network timeout"}`,
      });
    } catch {}
    return { sent: false, error: err?.message || "Failed to reach HostBooks endpoint" };
  }
}

/**
 * Neutralizes CSV formula injection (=, +, -, @, \t, \r) and safely RFC-4180 quotes cells.
 */
export function csvEscape(v: unknown): string {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) {
    s = "'" + s;
  }
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export async function buildHostBooksSalesExport(orgIds: string[], periodYyyyMm?: string | null) {
  if (!orgIds.length) return { rows: [], csv: "" };

  const cfg = await getOrgHostBooksConfig(orgIds[0]);
  const rawRows = await db
    .select({
      id: invoice.id,
      org_id: invoice.org_id,
      invoice_number: invoice.invoice_number,
      invoice_date: invoice.invoice_date,
      due_date: invoice.due_date,
      base_rent: invoice.base_rent,
      cam_charges: invoice.cam_charges,
      utility_charges: invoice.utility_charges,
      subtotal: invoice.subtotal,
      gst_rate: invoice.gst_rate,
      gst_amount: invoice.gst_amount,
      gross_total: invoice.gross_total,
      tds_deducted: invoice.tds_deducted,
      net_payable: invoice.net_payable,
      amount_paid: invoice.amount_paid,
      balance_due: invoice.balance_due,
      status: invoice.status,
      occupant_name: occupant.occupant_name,
      occupant_gstin: occupant.gst_number,
      occupant_state: occupant.state,
    })
    .from(invoice)
    .leftJoin(occupant, eq(invoice.occupant_id, occupant.id))
    .where(
      and(
        inArray(invoice.org_id, orgIds),
        sql`${invoice.status} IN ('issued', 'partially_paid', 'paid', 'overdue')`,
        sql`COALESCE(${invoice.invoice_number}, '') NOT LIKE 'CN-%'`,
        sql`COALESCE(${invoice.invoice_number}, '') NOT LIKE 'DN-%'`,
        sql`CAST(${invoice.gross_total} AS numeric) > 0`,
        periodYyyyMm
          ? sql`to_char(COALESCE(${invoice.period_start}, ${invoice.invoice_date}), 'YYYY-MM') = ${periodYyyyMm}`
          : sql`1=1`
      )
    )
    .orderBy(desc(invoice.invoice_date))
    .limit(500);

  const [primaryBe] = await db
    .select({ stateCode: billingEntities.stateCode, gstin: billingEntities.gstin })
    .from(billingEntities)
    .where(inArray(billingEntities.orgId, orgIds))
    .orderBy(desc(billingEntities.isDefault))
    .limit(1);

  const header = [
    "HostBooks Company ID",
    "Invoice Number",
    "Invoice Date",
    "Due Date",
    "Party Name",
    "Party GSTIN",
    "Place of Supply",
    "Sales Ledger",
    "SAC Code",
    "Taxable Value (INR)",
    "CGST Amount (INR)",
    "SGST Amount (INR)",
    "IGST Amount (INR)",
    "Total GST (INR)",
    "Gross Total (INR)",
    "TDS Deducted (INR)",
    "Net Payable (INR)",
    "Amount Paid (INR)",
    "Balance Due (INR)",
    "Status",
  ];

  const csvRows = [header.map(csvEscape).join(",")];
  const enrichedRows = rawRows.map((r) => {
    const split = splitGstComponents({
      gstAmount: Number(r.gst_amount || 0),
      partyGstin: r.occupant_gstin,
      partyState: r.occupant_state,
      ownerGstin: primaryBe?.gstin,
      ownerStateCode: primaryBe?.stateCode,
    });
    const sacCode = deriveSacCode(r);
    const tds = Number(r.tds_deducted || 0);
    const netPayable = Number(r.net_payable ?? Number(r.gross_total || 0) - tds);
    return {
      ...r,
      cgst_amount: split.cgst,
      sgst_amount: split.sgst,
      igst_amount: split.igst,
      place_of_supply: split.placeOfSupply,
      sac_code: sacCode,
      tds_deducted_num: tds,
      net_payable_num: netPayable,
    };
  });

  for (const r of enrichedRows) {
    csvRows.push(
      [
        cfg.company_id || "",
        r.invoice_number,
        r.invoice_date,
        r.due_date,
        r.occupant_name || "Corporate Tenant",
        r.occupant_gstin || "",
        r.place_of_supply,
        cfg.sales_ledger,
        r.sac_code,
        Number(r.subtotal || 0).toFixed(2),
        r.cgst_amount.toFixed(2),
        r.sgst_amount.toFixed(2),
        r.igst_amount.toFixed(2),
        Number(r.gst_amount || 0).toFixed(2),
        Number(r.gross_total || 0).toFixed(2),
        r.tds_deducted_num.toFixed(2),
        r.net_payable_num.toFixed(2),
        Number(r.amount_paid || 0).toFixed(2),
        Number(r.balance_due || 0).toFixed(2),
        r.status,
      ]
        .map(csvEscape)
        .join(",")
    );
  }

  return { rows: enrichedRows, csv: csvRows.join("\r\n") };
}

export async function buildHostBooksReceiptsExport(orgIds: string[], periodYyyyMm?: string | null) {
  if (!orgIds.length) return { rows: [], csv: "" };

  const cfg = await getOrgHostBooksConfig(orgIds[0]);
  const rawPayments = await db
    .select({
      id: payment.id,
      payment_code: payment.payment_code,
      payment_date: payment.payment_date,
      amount_inr: payment.amount_inr,
      payment_mode: payment.payment_mode,
      payment_ref: payment.payment_ref,
      is_matched: payment.is_matched,
      payment_status: payment.payment_status,
      notes: payment.notes,
      occupant_name: occupant.occupant_name,
      occupant_gstin: occupant.gst_number,
    })
    .from(payment)
    .leftJoin(occupant, eq(payment.occupant_id, occupant.id))
    .where(
      and(
        inArray(payment.org_id, orgIds),
        isNull(payment.deleted_at),
        sql`(${payment.is_matched} = true OR ${payment.payment_status} = 'reconciled')`,
        sql`COALESCE(${payment.payment_status}::text, '') NOT IN ('reversed', 'bounced', 'failed', 'rejected')`,
        periodYyyyMm
          ? sql`to_char(${payment.payment_date}, 'YYYY-MM') = ${periodYyyyMm}`
          : sql`1=1`
      )
    )
    .orderBy(desc(payment.payment_date))
    .limit(500);

  const pmtIds = rawPayments.map((p) => p.id);
  const allocMap = new Map<string, string[]>();
  if (pmtIds.length > 0) {
    const allocs = await db
      .select({
        payment_id: payment_allocation.payment_id,
        invoice_number: invoice.invoice_number,
      })
      .from(payment_allocation)
      .leftJoin(invoice, eq(payment_allocation.invoice_id, invoice.id))
      .where(inArray(payment_allocation.payment_id, pmtIds));

    for (const a of allocs) {
      if (!a.invoice_number) continue;
      const list = allocMap.get(a.payment_id) || [];
      list.push(a.invoice_number);
      allocMap.set(a.payment_id, list);
    }
  }

  const header = [
    "HostBooks Company ID",
    "Receipt Number",
    "Payment Date",
    "Party Name",
    "Party GSTIN",
    "Bank Account Ledger",
    "Payment Mode",
    "UTR / Reference Number",
    "Amount Received (INR)",
    "Mapped Invoice Numbers",
    "Verification Status",
  ];

  const csvRows = [header.map(csvEscape).join(",")];
  for (const p of rawPayments) {
    csvRows.push(
      [
        cfg.company_id || "",
        p.payment_code,
        p.payment_date,
        p.occupant_name || "Corporate Tenant",
        p.occupant_gstin || "",
        cfg.bank_ledger,
        p.payment_mode,
        p.payment_ref || "",
        Number(p.amount_inr || 0).toFixed(2),
        (allocMap.get(p.id) || []).join("; "),
        p.is_matched ? "Verified & Reconciled" : p.payment_status === "reversed" ? "Rejected" : "Pending Verification",
      ]
        .map(csvEscape)
        .join(",")
    );
  }

  return { rows: rawPayments, csv: csvRows.join("\r\n") };
}

export async function buildHostBooksCreditNotesExport(orgIds: string[], periodYyyyMm?: string | null) {
  if (!orgIds.length) return { rows: [], csv: "" };

  const cfg = await getOrgHostBooksConfig(orgIds[0]);
  const rawNotes = await db
    .select({
      id: adjustmentNotes.id,
      note_number: adjustmentNotes.noteNumber,
      note_type: adjustmentNotes.noteType,
      issued_date: adjustmentNotes.issuedDate,
      reason: adjustmentNotes.reason,
      amount: adjustmentNotes.amount,
      gst_amount: adjustmentNotes.gstAmount,
      total_adjustment: adjustmentNotes.totalAdjustment,
      status: adjustmentNotes.status,
      invoice_number: invoice.invoice_number,
      occupant_name: occupant.occupant_name,
      occupant_gstin: occupant.gst_number,
      occupant_state: occupant.state,
    })
    .from(adjustmentNotes)
    .leftJoin(invoice, eq(adjustmentNotes.invoiceId, invoice.id))
    .leftJoin(occupant, eq(invoice.occupant_id, occupant.id))
    .where(
      and(
        inArray(adjustmentNotes.orgId, orgIds),
        periodYyyyMm ? sql`to_char(${adjustmentNotes.issuedDate}::date, 'YYYY-MM') = ${periodYyyyMm}` : sql`1=1`
      )
    )
    .orderBy(desc(adjustmentNotes.issuedDate))
    .limit(500);

  const [primaryBe] = await db
    .select({ stateCode: billingEntities.stateCode, gstin: billingEntities.gstin })
    .from(billingEntities)
    .where(inArray(billingEntities.orgId, orgIds))
    .orderBy(desc(billingEntities.isDefault))
    .limit(1);

  const header = [
    "HostBooks Company ID",
    "Note Number",
    "Note Type",
    "Issued Date",
    "Original Invoice Number",
    "Party Name",
    "Party GSTIN",
    "Place of Supply",
    "Reason",
    "Taxable Adjustment (INR)",
    "CGST Amount (INR)",
    "SGST Amount (INR)",
    "IGST Amount (INR)",
    "Total GST (INR)",
    "Total Adjustment (INR)",
    "Status",
  ];

  const enrichedNotes = rawNotes.map((n) => {
    const split = splitGstComponents({
      gstAmount: Number(n.gst_amount || 0),
      partyGstin: n.occupant_gstin,
      partyState: n.occupant_state,
      ownerGstin: primaryBe?.gstin,
      ownerStateCode: primaryBe?.stateCode,
    });
    return {
      ...n,
      cgst_amount: split.cgst,
      sgst_amount: split.sgst,
      igst_amount: split.igst,
      place_of_supply: split.placeOfSupply,
    };
  });

  const csvRows = [header.map(csvEscape).join(",")];
  for (const n of enrichedNotes) {
    csvRows.push(
      [
        cfg.company_id || "",
        n.note_number,
        n.note_type,
        n.issued_date,
        n.invoice_number || "",
        n.occupant_name || "Corporate Tenant",
        n.occupant_gstin || "",
        n.place_of_supply,
        n.reason,
        Number(n.amount || 0).toFixed(2),
        n.cgst_amount.toFixed(2),
        n.sgst_amount.toFixed(2),
        n.igst_amount.toFixed(2),
        Number(n.gst_amount || 0).toFixed(2),
        Number(n.total_adjustment || 0).toFixed(2),
        n.status,
      ]
        .map(csvEscape)
        .join(",")
    );
  }

  return { rows: enrichedNotes, csv: csvRows.join("\r\n") };
}
