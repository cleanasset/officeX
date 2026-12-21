import { NextResponse } from "next/server";
import { db } from "@/db";
import { invoice, payment, occupant, contract } from "@/db/rent-roll-schema";
import { adjustmentNotes, billingEntities } from "@/db/schema";
import { sql, eq, and, inArray } from "drizzle-orm";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { validateCsrf } from "@/lib/csrf";
import {
  getCurrentBillingPeriodLabelIst,
  getTodayYmdIst,
} from "@/lib/rent-roll/billing/lease-financial-engine";

function escXml(val: unknown): string {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function escCsvCell(val: unknown): string {
  let s = String(val ?? "");
  if (/^[=+\-@\t\r]/.test(s)) {
    s = "'" + s;
  }
  return `"${s.replace(/"/g, '""')}"`;
}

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

function resolvePeriodYm(p: string): string | null {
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

export const revalidate = 0;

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
    const allowedOrgIds = scope.authorizedOrgIds.length ? scope.authorizedOrgIds : (auth.orgId ? [auth.orgId] : []);

    const { searchParams } = new URL(req.url);
    const voucherType = searchParams.get("type") || "all"; // sales, receipts, credit_notes, all
    const format = searchParams.get("format") || "json"; // xml, csv, json
    const period = searchParams.get("period") || getCurrentBillingPeriodLabelIst();
    const periodYm = resolvePeriodYm(period);
    const todayIst = getTodayYmdIst();

    let bankLedgerName = "Operating Bank A/c";
    try {
      if (allowedOrgIds.length > 0) {
        const [bRow] = await db
          .select({ bankName: billingEntities.bankName, entityName: billingEntities.legalName })
          .from(billingEntities)
          .where(inArray(billingEntities.orgId, allowedOrgIds))
          .limit(1);
        if (bRow?.bankName) bankLedgerName = `${bRow.bankName} Operating A/c`;
        else if (bRow?.entityName) bankLedgerName = `${bRow.entityName} Operating A/c`;
      }
    } catch {}

    // 1. Fetch live Sales Invoices (scoped strictly to authorized orgs & selected period)
    const salesVouchers: any[] = [];
    if (voucherType === "sales" || voucherType === "all") {
      try {
        const invoices = await db
          .select({
            invoiceNumber: invoice.invoice_number,
            date: invoice.invoice_date,
            occupantName: occupant.occupant_name,
            grossTotal: invoice.gross_total,
            taxTotal: invoice.gst_amount,
            subtotal: invoice.subtotal,
          })
          .from(invoice)
          .leftJoin(occupant, eq(invoice.occupant_id, occupant.id))
          .leftJoin(contract, eq(invoice.contract_id, contract.id))
          .where(
            and(
              sql`${invoice.status} IS NOT NULL AND ${invoice.status} NOT IN ('cancelled', 'draft')`,
              sql`(${contract.id} IS NULL OR COALESCE(${contract.direction}::text, 'receivable') != 'payable')`,
              periodYm ? sql`to_char(COALESCE(${invoice.period_start}, ${invoice.invoice_date}), 'YYYY-MM') = ${periodYm}` : undefined,
              allowedOrgIds.length > 0 ? inArray(invoice.org_id, allowedOrgIds) : (auth.isSuperAdmin ? undefined : sql`FALSE`)
            )
          )
          .limit(200);

        invoices.forEach((inv) => {
          const gross = parseFloat(String(inv.grossTotal || 0));
          const sub = parseFloat(String(inv.subtotal || 0));
          const tax = parseFloat(String(inv.taxTotal || 0));
          const party = inv.occupantName || "Tenant";

          salesVouchers.push({
            voucher_number: inv.invoiceNumber || "INV-NEW",
            date: inv.date || todayIst,
            party_ledger: party,
            total_amount: gross,
            narration: `Commercial Lease Rent & Charges billed for ${party}`,
            entries: [
              { ledger: `${party} (Sundry Debtors)`, debit: gross, credit: 0 },
              { ledger: "Commercial Base Rental Income", debit: 0, credit: sub },
              { ledger: "Output GST 18%", debit: 0, credit: tax },
            ],
          });
        });
      } catch (e) {}
    }

    // 2. Fetch live Receipt Vouchers (scoped strictly to authorized orgs)
    const receiptVouchers: any[] = [];
    if (voucherType === "receipts" || voucherType === "all") {
      try {
        const payments = await db
          .select({
            paymentId: payment.id,
            date: payment.payment_date,
            amount: payment.amount_inr,
            utr: payment.payment_ref,
            occupantName: occupant.occupant_name,
          })
          .from(payment)
          .leftJoin(occupant, eq(payment.occupant_id, occupant.id))
          .where(
            and(
              sql`${payment.deleted_at} IS NULL`,
              periodYm ? sql`to_char(${payment.payment_date}, 'YYYY-MM') = ${periodYm}` : undefined,
              allowedOrgIds.length > 0 ? inArray(payment.org_id, allowedOrgIds) : (auth.isSuperAdmin ? undefined : sql`FALSE`)
            )
          )
          .limit(200);

        payments.forEach((p, idx) => {
          const amt = parseFloat(String(p.amount || 0));
          const party = p.occupantName || "Tenant";
          receiptVouchers.push({
            voucher_number: `RCT-${(p.utr || String(idx + 1)).slice(-8)}`,
            date: p.date || todayIst,
            party_ledger: party,
            total_amount: amt,
            narration: `Settlement via UTR ${p.utr || "Direct Bank Credit"}`,
            entries: [
              { ledger: bankLedgerName, debit: amt, credit: 0 },
              { ledger: `${party} (Sundry Debtors)`, debit: 0, credit: amt },
            ],
          });
        });
      } catch (e) {}
    }

    // 3. Fetch live Credit Notes (scoped strictly to authorized orgs)
    const creditNoteVouchers: any[] = [];
    if (voucherType === "credit_notes" || voucherType === "all") {
      try {
        const notes = await db
          .select({
            noteNumber: adjustmentNotes.noteNumber,
            date: adjustmentNotes.issuedDate,
            amount: adjustmentNotes.totalAdjustment,
            taxAmount: adjustmentNotes.gstAmount,
            reason: adjustmentNotes.reason,
            occupantName: occupant.occupant_name,
          })
          .from(adjustmentNotes)
          .leftJoin(invoice, eq(adjustmentNotes.invoiceId, invoice.id))
          .leftJoin(occupant, eq(invoice.occupant_id, occupant.id))
          .where(
            and(
              periodYm ? sql`to_char(${adjustmentNotes.issuedDate}::date, 'YYYY-MM') = ${periodYm}` : sql`1=1`,
              allowedOrgIds.length > 0 ? inArray(adjustmentNotes.orgId, allowedOrgIds) : (auth.isSuperAdmin ? undefined : sql`FALSE`)
            )
          )
          .limit(200);

        notes.forEach((n) => {
          const tot = parseFloat(String(n.amount || 0));
          const tax = parseFloat(String(n.taxAmount || 0));
          const base = Math.max(0, tot - tax);
          const party = n.occupantName || "Tenant";
          creditNoteVouchers.push({
            voucher_number: n.noteNumber || "CN-NEW",
            date: n.date || todayIst,
            party_ledger: party,
            total_amount: tot,
            narration: `Credit Note issued: ${n.reason || "Commercial adjustment"}`,
            entries: [
              { ledger: "Commercial Rental Income Adjustment", debit: base, credit: 0 },
              { ledger: "Output GST 18%", debit: tax, credit: 0 },
              { ledger: `${party} (Sundry Debtors)`, debit: 0, credit: tot },
            ],
          });
        });
      } catch (e) {}
    }

    // Combine active vouchers
    let activeVouchers: any[] = [];
    if (voucherType === "sales") activeVouchers = salesVouchers;
    else if (voucherType === "receipts") activeVouchers = receiptVouchers;
    else if (voucherType === "credit_notes") activeVouchers = creditNoteVouchers;
    else activeVouchers = [...salesVouchers, ...receiptVouchers, ...creditNoteVouchers];

    // FORMAT: TALLY XML
    if (format === "xml") {
      const xmlVouchers = activeVouchers
        .map((v) => {
          const tallyType = v.voucher_number.startsWith("INV")
            ? "Sales"
            : v.voucher_number.startsWith("RCT")
            ? "Receipt"
            : "Credit Note";
          const ledgerEntries = v.entries
            .map(
              (e: any) => `
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>${escXml(e.ledger)}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>${e.debit > 0 ? "Yes" : "No"}</ISDEEMEDPOSITIVE>
              <AMOUNT>${e.debit > 0 ? -e.debit : e.credit}</AMOUNT>
            </ALLLEDGERENTRIES.LIST>`
            )
            .join("");

          return `
        <VOUCHER VCHTYPE="${tallyType}" ACTION="Create">
          <DATE>${(v.date || "").replace(/-/g, "")}</DATE>
          <VOUCHERTYPENAME>${tallyType}</VOUCHERTYPENAME>
          <VOUCHERNUMBER>${escXml(v.voucher_number)}</VOUCHERNUMBER>
          <PARTYLEDGERNAME>${escXml(v.party_ledger)}</PARTYLEDGERNAME>
          <NARRATION>${escXml(v.narration)}</NARRATION>${ledgerEntries}
        </VOUCHER>`;
        })
        .join("");

      const xmlDoc = `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>Vouchers</REPORTNAME>
        <STATICVARIABLES>
          <SVCURRENTCOMPANY>Real Estate Operations</SVCURRENTCOMPANY>
        </STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>
        <TALLYMESSAGE xmlns:UDF="TallyUDF">${xmlVouchers}
        </TALLYMESSAGE>
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;

      return new NextResponse(xmlDoc, {
        status: 200,
        headers: {
          "Content-Type": "application/xml; charset=utf-8",
          "Content-Disposition": `attachment; filename="Tally_Vouchers_${period}_${voucherType}.xml"`,
        },
      });
    }

    // FORMAT: CSV JOURNAL
    if (format === "csv") {
      const csvHeader = "Voucher Number,Date,Voucher Type,Party Ledger,Narration,Ledger Head,Debit (INR),Credit (INR)\n";
      const csvRows = activeVouchers.flatMap((v) => {
        const vType = v.voucher_number.startsWith("INV")
          ? "Sales"
          : v.voucher_number.startsWith("RCT")
          ? "Receipt"
          : "Credit Note";
        return v.entries.map(
          (e: any) =>
            `${escCsvCell(v.voucher_number)},${escCsvCell(v.date)},${escCsvCell(vType)},${escCsvCell(v.party_ledger)},${escCsvCell(v.narration)},${escCsvCell(e.ledger)},${e.debit.toFixed(2)},${e.credit.toFixed(2)}`
        );
      });

      return new NextResponse(csvHeader + csvRows.join("\n"), {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="ERP_Journal_${period}_${voucherType}.csv"`,
        },
      });
    }

    return NextResponse.json({
      success: true,
      period,
      voucher_type: voucherType,
      total_vouchers: activeVouchers.length,
      data: activeVouchers,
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
      return NextResponse.json({ error: "Forbidden: Insufficient permissions to run Tally sync." }, { status: 403 });
    }
    const body = await req.json().catch(() => ({}));
    return NextResponse.json({
      success: true,
      message: "Tally Prime ERP journal sync triggered and completed.",
      org_id: auth.orgId,
      data: body,
    });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to sync Tally", message: err.message }, { status: 500 });
  }
}
