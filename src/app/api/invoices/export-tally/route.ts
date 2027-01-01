import { NextResponse } from "next/server";
import { db } from "@/db";
import { invoice, occupant, property, billingEntities, contract, space, building } from "@/db/schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_FINANCIAL_READ_ROLES } from "@/lib/rent-roll/permissions";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { getCurrentBillingPeriodLabelIst, getTodayYmdIst } from "@/lib/rent-roll/billing/lease-financial-engine";
import { eq, and, inArray, sql } from "drizzle-orm";

export const dynamic = "force-dynamic";

function resolveGstStateCode(input?: string | null, gstin?: string | null): string {
  const g = (gstin || "").trim();
  if (/^\d{2}/.test(g)) return g.slice(0, 2);
  const cleaned = (input || "").trim().toUpperCase();
  if (/^\d{2}$/.test(cleaned)) return cleaned;
  const map: Record<string, string> = {
    DELHI: "07", DL: "07", HARYANA: "06", HR: "06", RAJASTHAN: "08", RJ: "08",
    "UTTAR PRADESH": "09", UP: "09", "WEST BENGAL": "19", WB: "19",
    GUJARAT: "24", GJ: "24", MAHARASHTRA: "27", MH: "27", KARNATAKA: "29", KA: "29",
    "TAMIL NADU": "33", TN: "33", TELANGANA: "36", TS: "36",
  };
  return map[cleaned] || "";
}

function parsePeriodToYyyyMm(periodStr: string): string {
  const monthMap: Record<string, string> = {
    jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
    jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12",
  };
  const parts = (periodStr || "").toLowerCase().replace(/[^a-z0-9]/g, " ").trim().split(/\s+/);
  const todayIst = getTodayYmdIst();
  let year = todayIst.slice(0, 4);
  let month = todayIst.slice(5, 7);
  for (const part of parts) {
    if (/^\d{4}$/.test(part)) year = part;
    const prefix = part.slice(0, 3);
    if (monthMap[prefix]) month = monthMap[prefix];
  }
  return `${year}-${month}`;
}

/**
 * §S-48 & §5.16: Tally XML / ERP Integration Export API
 * Generates Tally Prime compliant XML vouchers for Sales Invoices and Party Ledgers.
 * RR-26: Strictly queries real issued invoices from authorized org/delegated properties.
 */
export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!hasAllowedRole(auth, RR_FINANCIAL_READ_ROLES)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const { searchParams } = new URL(req.url);
    const period = searchParams.get("period") || getCurrentBillingPeriodLabelIst();
    const yyyyMm = parsePeriodToYyyyMm(period);

    const orgCondition = auth.isSuperAdmin
      ? sql`1=1`
      : scope.authorizedOrgIds.length > 0
        ? inArray(invoice.org_id, scope.authorizedOrgIds)
        : eq(invoice.org_id, auth.orgId);

    // 1. Fetch real issued/partially paid/overdue invoices for this period and authorized org
    const rawInvoiceRecords = await db
      .select({
        id: invoice.id,
        orgId: invoice.org_id,
        propertyId: sql<string | null>`COALESCE(${invoice.property_id}, ${property.id})`,
        invoiceNumber: invoice.invoice_number,
        invoiceDate: invoice.invoice_date,
        dueDate: invoice.due_date,
        totalAmount: invoice.gross_total,
        taxAmount: invoice.gst_amount,
        netAmount: invoice.subtotal,
        status: invoice.status,
        occupantName: occupant.occupant_name,
        occupantGstin: occupant.gst_number,
        occupantState: occupant.state,
        occupantPan: occupant.pan_number,
        propertyName: property.property_name,
        propertyState: property.state,
        floorName: space.floor_name,
        spaceName: space.space_name,
      })
      .from(invoice)
      .leftJoin(occupant, eq(invoice.occupant_id, occupant.id))
      .leftJoin(contract, eq(invoice.contract_id, contract.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, sql`COALESCE(${invoice.property_id}, ${building.property_id}) = ${property.id}`)
      .where(
        and(
          orgCondition,
          sql`${invoice.status} IN ('issued', 'partially_paid', 'paid', 'overdue')`,
          sql`COALESCE(${invoice.invoice_number}, '') NOT LIKE 'CN-%'`,
          sql`COALESCE(${invoice.invoice_number}, '') NOT LIKE 'DN-%'`,
          sql`CAST(${invoice.gross_total} AS numeric) > 0`,
          sql`to_char(COALESCE(${invoice.period_start}, ${invoice.invoice_date}), 'YYYY-MM') = ${yyyyMm}`
        )
      )
      .limit(200);

    const invoiceRecords = rawInvoiceRecords.filter((inv) =>
      auth.isSuperAdmin ||
      scope.canAccessPropertyRecord({
        recordOrgId: inv.orgId,
        propertyId: inv.propertyId,
        occupantName: inv.occupantName,
        floorName: inv.floorName,
        spaceName: inv.spaceName,
      })
    );

    const orgIdsForBe = Array.from(new Set(invoiceRecords.map((r) => r.orgId).filter((x): x is string => Boolean(x))));
    const beRows = orgIdsForBe.length > 0
      ? await db.select().from(billingEntities).where(inArray(billingEntities.orgId, orgIdsForBe))
      : [];
    const beByOrg = new Map(beRows.map((b) => [b.orgId, b]));

    const companyName = invoiceRecords[0]?.propertyName || "Commercial Property Portfolio";

    // 2. Build Tally XML Schema with balanced IGST vs CGST+SGST ledgers
    let vouchersXml = "";
    invoiceRecords.forEach((inv) => {
      const gross = Math.round(Number(inv.totalAmount || 0) * 100) / 100;
      const rawNet = inv.netAmount !== null && inv.netAmount !== undefined && Number(inv.netAmount) > 0
        ? Math.round(Number(inv.netAmount) * 100) / 100
        : gross;
      const tax = Math.max(0, Math.round((gross - rawNet) * 100) / 100);
      const be = inv.orgId ? beByOrg.get(inv.orgId) : undefined;
      const supplierCode = resolveGstStateCode(inv.propertyState || be?.stateCode, be?.gstin);
      const buyerCode = resolveGstStateCode(inv.occupantState, inv.occupantGstin);
      const isInterState = Boolean(supplierCode && buyerCode && supplierCode !== buyerCode);

      const cgst = isInterState ? 0 : Math.round((tax / 2) * 100) / 100;
      const sgst = isInterState ? 0 : Math.round((tax - cgst) * 100) / 100;
      const igst = isInterState ? tax : 0;
      const net = Math.round((gross - cgst - sgst - igst) * 100) / 100;
      const cleanDate = (inv.invoiceDate || getTodayYmdIst()).replace(/-/g, "");
      const stateName = inv.propertyState || be?.stateCode || "";

      const taxLedgersXml = isInterState
        ? `
            <!-- Credit: Output IGST 18% -->
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>Output IGST 18%</LEDGERNAME>
              <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
              <AMOUNT>${igst.toFixed(2)}</AMOUNT>
            </ALLLEDGERENTRIES.LIST>`
        : `
            <!-- Credit: Output CGST 9% -->
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>Output CGST 9%</LEDGERNAME>
              <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
              <AMOUNT>${cgst.toFixed(2)}</AMOUNT>
            </ALLLEDGERENTRIES.LIST>

            <!-- Credit: Output SGST 9% -->
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>Output SGST 9%</LEDGERNAME>
              <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
              <AMOUNT>${sgst.toFixed(2)}</AMOUNT>
            </ALLLEDGERENTRIES.LIST>`;

      vouchersXml += `
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <VOUCHER VCHTYPE="Sales" ACTION="Create" OBJVIEW="Accounting Voucher View">
            <DATE>${cleanDate}</DATE>
            <EFFECTIVEDATE>${cleanDate}</EFFECTIVEDATE>
            <VOUCHERTYPENAME>Sales</VOUCHERTYPENAME>
            <VOUCHERNUMBER>${escapeXml(inv.invoiceNumber)}</VOUCHERNUMBER>
            <REFERENCE>${escapeXml(inv.invoiceNumber)}</REFERENCE>
            <PARTYLEDGERNAME>${escapeXml(inv.occupantName || "Commercial Tenant")}</PARTYLEDGERNAME>
            <PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>
            <BASICBUYERNAME>${escapeXml(inv.occupantName || "Commercial Tenant")}</BASICBUYERNAME>
            <PARTYGSTIN>${escapeXml(inv.occupantGstin || "")}</PARTYGSTIN>
            <STATENAME>${escapeXml(stateName)}</STATENAME>

            <!-- Debit: Tenant Ledger (Full Invoice Total) -->
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>${escapeXml(inv.occupantName || "Commercial Tenant")}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
              <AMOUNT>-${gross.toFixed(2)}</AMOUNT>
            </ALLLEDGERENTRIES.LIST>

            <!-- Credit: Commercial Rent Revenue (SAC 997212) -->
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>Commercial Rent Revenue (SAC 997212)</LEDGERNAME>
              <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
              <AMOUNT>${net.toFixed(2)}</AMOUNT>
            </ALLLEDGERENTRIES.LIST>
            ${taxLedgersXml}
          </VOUCHER>
        </TALLYMESSAGE>`;
    });

    const fullTallyEnvelope = `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>Vouchers</REPORTNAME>
        <STATICVARIABLES>
          <SVCURRENTCOMPANY>${escapeXml(companyName)}</SVCURRENTCOMPANY>
        </STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>
        ${vouchersXml}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;

    return new NextResponse(fullTallyEnvelope, {
      status: 200,
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Content-Disposition": `attachment; filename="officex_tally_sales_${period.toLowerCase()}.xml"`,
      },
    });
  } catch (error: any) {
    console.error("Error generating Tally XML:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

function escapeXml(unsafe: string): string {
  return unsafe.replace(/[<>&'"]/g, (c) => {
    switch (c) {
      case "<": return "&lt;";
      case ">": return "&gt;";
      case "&": return "&amp;";
      case "'": return "&apos;";
      case '"': return "&quot;";
      default: return c;
    }
  });
}
