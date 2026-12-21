import crypto from "crypto";
import { db } from "@/db";
import { auditLogs, billingEntities } from "@/db/schema";
import { invoice, occupant, payment, payment_allocation } from "@/db/rent-roll-schema";
import { readOrgKv } from "@/lib/org-kv-store";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";

export const ERP_KV_NS = "erp_integrations";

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
  // Strip IPv6 brackets (`[::1]` -> `::1`) so loopback/private IPv6 checks cannot be bypassed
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
    /^\d+$/.test(host) || // Reject decimal IPv4 encodings (e.g. 2130706433)
    /^0x[0-9a-f]+$/i.test(host) || // Reject hex IPv4 encodings
    /^0\d+\./.test(host) // Reject octal IPv4 encodings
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
    preserve_key_preview: rawKey.trim()
      ? `••••${rawKey.trim().slice(-4)}`
      : "",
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
 * Never fabricates success: returns skipped/error state cleanly when URL is absent or remote server fails.
 */
export async function pushHostBooksEvent(params: {
  orgId: string;
  eventType: "invoice.issued" | "payment.verified" | "hostbooks.test";
  payload: Record<string, unknown>;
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

    return {
      sent: true,
      httpStatus: res.status,
      responsePreview: text,
    };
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
    return {
      sent: false,
      error: err?.message || "Failed to reach HostBooks endpoint",
    };
  }
}

export function csvEscape(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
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
        periodYyyyMm
          ? sql`to_char(COALESCE(${invoice.period_start}, ${invoice.invoice_date}), 'YYYY-MM') = ${periodYyyyMm}`
          : sql`1=1`
      )
    )
    .orderBy(desc(invoice.invoice_date))
    .limit(500);

  const [primaryBe] = await db
    .select({ stateCode: billingEntities.stateCode })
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
    "Amount Paid (INR)",
    "Balance Due (INR)",
    "Status",
  ];

  const csvRows = [header.map(csvEscape).join(",")];
  for (const r of rawRows) {
    const gst = Number(r.gst_amount || 0);
    const partyState = (r.occupant_gstin || "").trim().slice(0, 2);
    const ownerState = (primaryBe?.stateCode || "").trim().slice(0, 2);
    const isInterstate = Boolean(partyState && ownerState && partyState !== ownerState);
    const cgst = isInterstate ? 0 : Math.round((gst / 2) * 100) / 100;
    const sgst = isInterstate ? 0 : Math.round((gst - cgst) * 100) / 100;
    const igst = isInterstate ? gst : 0;

    csvRows.push(
      [
        cfg.company_id || "",
        r.invoice_number,
        r.invoice_date,
        r.due_date,
        r.occupant_name || "Corporate Tenant",
        r.occupant_gstin || "",
        r.occupant_state || ownerState || "",
        cfg.sales_ledger,
        "997212",
        Number(r.subtotal || 0).toFixed(2),
        cgst.toFixed(2),
        sgst.toFixed(2),
        igst.toFixed(2),
        gst.toFixed(2),
        Number(r.gross_total || 0).toFixed(2),
        Number(r.amount_paid || 0).toFixed(2),
        Number(r.balance_due || 0).toFixed(2),
        r.status,
      ]
        .map(csvEscape)
        .join(",")
    );
  }

  return { rows: rawRows, csv: csvRows.join("\r\n") };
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
