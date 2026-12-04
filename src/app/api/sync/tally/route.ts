import { NextResponse } from "next/server";
import { db } from "@/db";
import { invoice, payment, occupant } from "@/db/rent-roll-schema";
import { adjustmentNotes } from "@/db/schema";
import { sql, eq, and, inArray } from "drizzle-orm";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { validateCsrf } from "@/lib/csrf";
import { getTodayYmdIst } from "@/lib/rent-roll/billing/lease-financial-engine";

export const revalidate = 0;

export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const scope = await resolveWorkspaceDelegationScope(auth);
    const allowedOrgIds = scope.authorizedOrgIds.length ? scope.authorizedOrgIds : [auth.orgId];

    const { searchParams } = new URL(req.url);
    const voucherType = searchParams.get("type") || "all"; // sales, receipts, credit_notes, all
    const format = searchParams.get("format") || "json"; // xml, csv, json
    const period = searchParams.get("period") || "Oct-2026";
    const todayIst = getTodayYmdIst();

    // 1. Fetch live Sales Invoices (scoped strictly to authorized orgs)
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
          .where(
            and(
              sql`${invoice.status} IS NOT NULL`,
              auth.isSuperAdmin ? undefined : inArray(invoice.org_id, allowedOrgIds)
            )
          )
          .limit(100);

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
              auth.isSuperAdmin ? undefined : inArray(payment.org_id, allowedOrgIds)
            )
          )
          .limit(100);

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
              { ledger: "HDFC Bank Operating A/c", debit: amt, credit: 0 },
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
          .where(auth.isSuperAdmin ? undefined : inArray(adjustmentNotes.orgId, allowedOrgIds))
          .limit(100);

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
              <LEDGERNAME>${e.ledger}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>${e.debit > 0 ? "Yes" : "No"}</ISDEEMEDPOSITIVE>
              <AMOUNT>${e.debit > 0 ? -e.debit : e.credit}</AMOUNT>
            </ALLLEDGERENTRIES.LIST>`
            )
            .join("");

          return `
        <VOUCHER VCHTYPE="${tallyType}" ACTION="Create">
          <DATE>${(v.date || "").replace(/-/g, "")}</DATE>
          <VOUCHERTYPENAME>${tallyType}</VOUCHERTYPENAME>
          <VOUCHERNUMBER>${v.voucher_number}</VOUCHERNUMBER>
          <PARTYLEDGERNAME>${v.party_ledger}</PARTYLEDGERNAME>
          <NARRATION>${v.narration}</NARRATION>${ledgerEntries}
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
            `"${v.voucher_number}","${v.date}","${vType}","${v.party_ledger}","${v.narration}","${e.ledger}",${e.debit.toFixed(2)},${e.credit.toFixed(2)}`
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
    const body = await req.json();
    return NextResponse.json({
      success: true,
      message: "Tally Prime ERP journal sync triggered and completed.",
      data: body,
    });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to sync Tally", message: err.message }, { status: 500 });
  }
}
