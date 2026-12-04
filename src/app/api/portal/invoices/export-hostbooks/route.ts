import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { billingEntities } from "@/db/schema";
import { invoice, payment, payment_allocation } from "@/db/rent-roll-schema";
import { getAuthContext } from "@/lib/rent-roll/auth-context";
import { resolvePortalOccupant } from "@/lib/rent-roll/portal-occupant";
import { csvEscape } from "@/lib/rent-roll/hostbooks-sync";
import { and, desc, eq, inArray, sql } from "drizzle-orm";

export const revalidate = 0;

/**
 * GET /api/portal/invoices/export-hostbooks
 * Allows corporate tenants to download their Purchase Bills & Paid UTR history formatted for HostBooks / accounting import.
 */
export async function GET(req: NextRequest) {
  try {
    const auth = getAuthContext(req);
    if (!auth.isAuthenticated) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const requestedOccupantId = req.nextUrl.searchParams.get("occupant_id");
    const resolved = await resolvePortalOccupant(req, auth, { requestedOccupantId });
    if (resolved.forbidden) {
      return NextResponse.json({ error: "Access denied" }, { status: 403 });
    }
    if (!resolved.occupantId) {
      return NextResponse.json({ error: "No occupant profile linked" }, { status: 404 });
    }

    const invRows = await db
      .select({
        id: invoice.id,
        org_id: invoice.org_id,
        invoice_number: invoice.invoice_number,
        invoice_date: invoice.invoice_date,
        due_date: invoice.due_date,
        base_rent: invoice.base_rent,
        cam_charges: invoice.cam_charges,
        subtotal: invoice.subtotal,
        gst_rate: invoice.gst_rate,
        gst_amount: invoice.gst_amount,
        gross_total: invoice.gross_total,
        tds_deducted: invoice.tds_deducted,
        amount_paid: invoice.amount_paid,
        balance_due: invoice.balance_due,
        status: invoice.status,
      })
      .from(invoice)
      .where(
        and(
          eq(invoice.occupant_id, resolved.occupantId),
          sql`${invoice.status} != 'draft'`
        )
      )
      .orderBy(desc(invoice.invoice_date))
      .limit(500);

    const orgIds = Array.from(new Set(invRows.map((r) => r.org_id).filter((x): x is string => Boolean(x))));
    const vendorMap = new Map<string, { name: string; gstin: string }>();
    if (orgIds.length > 0) {
      const beRows = await db
        .select({
          orgId: billingEntities.orgId,
          legalName: billingEntities.legalName,
          tradeName: billingEntities.tradeName,
          gstin: billingEntities.gstin,
        })
        .from(billingEntities)
        .where(inArray(billingEntities.orgId, orgIds))
        .orderBy(desc(billingEntities.isDefault));
      for (const b of beRows) {
        if (!vendorMap.has(b.orgId)) {
          vendorMap.set(b.orgId, {
            name: b.legalName || b.tradeName || "Property Owner",
            gstin: b.gstin || "",
          });
        }
      }
    }

    const invIds = invRows.map((i) => i.id);
    const utrByInvoice = new Map<string, string[]>();
    if (invIds.length > 0) {
      const allocs = await db
        .select({
          invoice_id: payment_allocation.invoice_id,
          payment_ref: payment.payment_ref,
          payment_code: payment.payment_code,
          is_matched: payment.is_matched,
        })
        .from(payment_allocation)
        .innerJoin(payment, eq(payment_allocation.payment_id, payment.id))
        .where(inArray(payment_allocation.invoice_id, invIds));
      for (const a of allocs) {
        const ref = a.payment_ref || a.payment_code;
        if (!ref) continue;
        const list = utrByInvoice.get(a.invoice_id) || [];
        list.push(`${ref}${a.is_matched ? " (Verified)" : " (Pending)"}`);
        utrByInvoice.set(a.invoice_id, list);
      }
    }

    const header = [
      "Bill / Invoice Number",
      "Bill Date",
      "Due Date",
      "Vendor (Landlord) Name",
      "Vendor GSTIN",
      "Expense Ledger",
      "SAC Code",
      "Base Rent + CAM Taxable (INR)",
      "Input GST (INR)",
      "Gross Bill Total (INR)",
      "Reference 10% TDS u/s 194-I on Rent (INR)",
      "Amount Paid (INR)",
      "Balance Due (INR)",
      "Status",
      "Paid UTR / Bank Ref",
    ];

    const csvLines = [header.map(csvEscape).join(",")];
    for (const r of invRows) {
      const vendor = (r.org_id && vendorMap.get(r.org_id)) || {
        name: "Property Owner",
        gstin: "",
      };
      const baseRentNum = Number(r.base_rent || 0);
      const estTds194I = Math.round(baseRentNum * 0.1 * 100) / 100;
      csvLines.push(
        [
          r.invoice_number,
          r.invoice_date,
          r.due_date,
          vendor.name,
          vendor.gstin,
          "Commercial Office Rent & CAM Expense",
          "997212",
          Number(r.subtotal || 0).toFixed(2),
          Number(r.gst_amount || 0).toFixed(2),
          Number(r.gross_total || 0).toFixed(2),
          Number(r.tds_deducted || 0) > 0 ? Number(r.tds_deducted).toFixed(2) : estTds194I.toFixed(2),
          Number(r.amount_paid || 0).toFixed(2),
          Number(r.balance_due || 0).toFixed(2),
          r.status,
          (utrByInvoice.get(r.id) || []).join("; "),
        ]
          .map(csvEscape)
          .join(",")
      );
    }

    return new NextResponse(csvLines.join("\r\n"), {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="hostbooks-tenant-purchase-bills.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err: any) {
    console.error("GET /api/portal/invoices/export-hostbooks error:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to export HostBooks CSV" },
      { status: 500 }
    );
  }
}
