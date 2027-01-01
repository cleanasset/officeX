import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  invoice,
  invoice_line,
  occupant,
  contract,
  space,
  building,
  property,
  billingEntities,
  organization,
} from "@/db/schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import {
  isTenantAuthorizedForOccupant,
  resolveLandlordBankDetails,
} from "@/lib/rent-roll/portal-occupant";
import { parseContractFinancialMeta } from "@/lib/rent-roll/billing/lease-financial-engine";
import { eq, sql } from "drizzle-orm";

function escHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function inferSacCode(desc?: string | null): string {
  const d = (desc || "").toUpperCase();
  const explicitMatch = d.match(/SAC[:\s]*(\d{4,6})/);
  if (explicitMatch) return explicitMatch[1];
  if (d.includes("CAM") || d.includes("MAINTENANCE")) return "998599";
  if (d.includes("UTILIT") || d.includes("ELECTRIC") || d.includes("METER") || d.includes("WATER")) return "996912";
  if (d.includes("PARKING")) return "996743";
  return "997212";
}

function formatLineDescription(desc?: string | null): string {
  const raw = String(desc || "").trim();
  if (!raw) return "Commercial Lease Charge";
  const key = raw.toLowerCase();
  if (key === "base_rent" || key === "rent") return "Commercial Space Lease — Base Rent";
  if (key === "cam" || key === "cam_charges") return "Common Area Maintenance (CAM)";
  if (key === "parking" || key === "parking_slot" || key === "parking_charges") return "Parking Allocation Charges";
  if (key === "utility" || key === "electricity" || key === "power") return "Utility & Sub-Metered Charges";
  if (/^[a-z0-9_]+$/.test(raw)) {
    return raw
      .split("_")
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(" ");
  }
  return raw;
}

function formatAddressParts(
  address?: string | null,
  city?: string | null,
  state?: string | null,
  postalCode?: string | null
): string {
  const parts: string[] = [];
  const pushUnique = (val?: string | null) => {
    const clean = String(val || "").trim();
    if (!clean) return;
    if (parts.some((p) => p.toLowerCase() === clean.toLowerCase())) return;
    parts.push(clean);
  };
  pushUnique(address);
  if (city && (!address || !address.toLowerCase().includes(city.trim().toLowerCase()))) {
    pushUnique(city);
  }
  const stateClean = String(state || "").trim();
  const pinClean = String(postalCode || "").trim();
  if (stateClean && pinClean) {
    pushUnique(`${stateClean} - ${pinClean}`);
  } else {
    pushUnique(stateClean);
    pushUnique(pinClean);
  }
  return parts.join(", ");
}

function formatPremisesLabel(propName?: string | null, bldName?: string | null, spaceName?: string | null): string {
  const propClean = String(propName || "").trim();
  const parts: string[] = [];
  if (propClean) parts.push(propClean);

  const stripPropPrefix = (val?: string | null) => {
    let s = String(val || "").trim();
    if (!s) return "";
    if (propClean && s.toLowerCase().startsWith(propClean.toLowerCase())) {
      s = s.slice(propClean.length).replace(/^[\s\-–·,:]+/, "").trim();
    }
    return s;
  };

  const bldClean = stripPropPrefix(bldName);
  const spClean = stripPropPrefix(spaceName);
  if (bldClean && !parts.some((p) => p.toLowerCase() === bldClean.toLowerCase())) parts.push(bldClean);
  if (spClean && !parts.some((p) => p.toLowerCase() === spClean.toLowerCase())) parts.push(spClean);
  return parts.join(" · ") || "Demised Premises";
}

const STATE_CODE_MAP: Record<string, string> = {
  "01": "Jammu and Kashmir",
  "02": "Himachal Pradesh",
  "03": "Punjab",
  "04": "Chandigarh",
  "05": "Uttarakhand",
  "06": "Haryana",
  "07": "Delhi",
  "08": "Rajasthan",
  "09": "Uttar Pradesh",
  "10": "Bihar",
  "19": "West Bengal",
  "24": "Gujarat",
  "27": "Maharashtra",
  "29": "Karnataka",
  "32": "Kerala",
  "33": "Tamil Nadu",
  "36": "Telangana",
  "37": "Andhra Pradesh",
};

function getStateName(codeOrGstin: string | null | undefined): string {
  if (!codeOrGstin) return "Maharashtra";
  const code = codeOrGstin.slice(0, 2);
  return STATE_CODE_MAP[code] || "Maharashtra";
}

function numberToIndianWords(num: number): string {
  if (isNaN(num) || num === 0) return "Rupees Zero Only";
  const a = [
    "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
    "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen",
  ];
  const b = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

  const inWords = (n: number): string => {
    let str = "";
    if (n >= 10000000) {
      str += inWords(Math.floor(n / 10000000)) + " Crore ";
      n %= 10000000;
    }
    if (n >= 100000) {
      str += inWords(Math.floor(n / 100000)) + " Lakh ";
      n %= 100000;
    }
    if (n >= 1000) {
      str += inWords(Math.floor(n / 1000)) + " Thousand ";
      n %= 1000;
    }
    if (n >= 100) {
      str += inWords(Math.floor(n / 100)) + " Hundred ";
      n %= 100;
    }
    if (n > 0) {
      if (str !== "") str += "and ";
      if (n < 20) {
        str += a[n] + " ";
      } else {
        str += b[Math.floor(n / 10)] + " " + (a[n % 10] ? a[n % 10] + " " : "");
      }
    }
    return str.trim();
  };

  const rupees = Math.floor(Math.abs(num));
  const paise = Math.round((Math.abs(num) - rupees) * 100);

  let result = "Rupees " + inWords(rupees);
  if (paise > 0) {
    result += " and " + inWords(paise) + " Paise";
  }
  result += " Only";
  return result;
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (["facility_manager", "leasing_manager"].includes(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Role cannot view tax invoice PDFs" }, { status: 403 });
    }
    const { id } = await params;
    const url = new URL(req.url);
    const format = url.searchParams.get("format");
    const autoPrint = url.searchParams.get("print") === "true";
    const backParam = url.searchParams.get("back") || "";
    const isTenantViewer = auth.role === "occupant" || auth.role === "tenant";
    const backHref =
      backParam.startsWith("/") && !backParam.startsWith("//")
        ? backParam
        : isTenantViewer
        ? "/portal/invoices"
        : "/operate/invoices";

    // 1. Fetch Invoice (avoid UUID cast 500 when caller passes invoice_number like INV-... or CN-...)
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
    const [inv] = await db
      .select()
      .from(invoice)
      .where(isUuid ? sql`${invoice.id} = ${id} OR ${invoice.invoice_number} = ${id}` : eq(invoice.invoice_number, id))
      .limit(1);

    if (!inv) {
      return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
    }

    // 2. Fetch Line Items
    const lines = await db
      .select()
      .from(invoice_line)
      .where(eq(invoice_line.invoice_id, inv.id));

    // 3. Fetch Occupant
    let occ: any = null;
    if (inv.occupant_id) {
      const [o] = await db
        .select()
        .from(occupant)
        .where(eq(occupant.id, inv.occupant_id));
      occ = o;
    }

    // 4. Fetch Contract, Space, Building, Property
    let prop: any = null;
    let bld: any = null;
    let sp: any = null;
    let c: any = null;

    if (inv.contract_id) {
      const [contractRow] = await db
        .select()
        .from(contract)
        .where(eq(contract.id, inv.contract_id));
      c = contractRow;

      if (c?.space_id) {
        const [spaceRow] = await db
          .select()
          .from(space)
          .where(eq(space.id, c.space_id));
        sp = spaceRow;

        if (sp?.building_id) {
          const [bldRow] = await db
            .select()
            .from(building)
            .where(eq(building.id, sp.building_id));
          bld = bldRow;

          if (bld?.property_id) {
            const [propRow] = await db
              .select()
              .from(property)
              .where(eq(property.id, bld.property_id));
            prop = propRow;
          }
        }
      }
    }

    if (!prop && inv.property_id) {
      try {
        const [pRow] = await db.select().from(property).where(eq(property.id, inv.property_id)).limit(1);
        prop = pRow;
      } catch {}
    }

    // Security check: enforce strict Owner / delegated PM / Tenant boundary on invoice PDF access
    if (isTenantViewer) {
      if (inv.status === "draft" || inv.status === "cancelled" || !occ || !isTenantAuthorizedForOccupant(req, auth, occ)) {
        return NextResponse.json({ error: "Access denied to this tax invoice" }, { status: 403 });
      }
    } else if (!auth.isSuperAdmin) {
      const scope = await resolveWorkspaceDelegationScope(auth);
      const hasOrgAccess = scope.canAccessPropertyRecord({
        recordOrgId: inv.org_id,
        propertyId: prop?.id || inv.property_id,
        occupantName: occ?.occupant_name,
        floorName: sp?.floor_name,
        spaceName: sp?.space_name,
      });
      const hasDualTenantAccess = Boolean(
        occ && inv.status !== "draft" && inv.status !== "cancelled" && isTenantAuthorizedForOccupant(req, auth, occ)
      );
      if (!hasOrgAccess && !hasDualTenantAccess) {
        return NextResponse.json({ error: "Access denied to this tax invoice" }, { status: 403 });
      }
    }

    // 5. Fetch Supplier / Billing Entity & Org details (match contract billing_entity or property state for multi-state UC2)
    const resolveGstStateCode = (stateName?: string | null): string | null => {
      if (!stateName) return null;
      const cleaned = stateName.trim().toUpperCase();
      if (/^\d{2}$/.test(cleaned)) return cleaned;
      const map: Record<string, string> = {
        MAHARASHTRA: "27", MH: "27",
        KARNATAKA: "29", KA: "29",
        DELHI: "07", "NEW DELHI": "07", DL: "07",
        "TAMIL NADU": "33", TN: "33",
        HARYANA: "06", HR: "06",
        "UTTAR PRADESH": "09", UP: "09",
        GUJARAT: "24", GJ: "24",
        TELANGANA: "36", TS: "36",
        "WEST BENGAL": "19", WB: "19",
        RAJASTHAN: "08", RJ: "08",
        "ANDHRA PRADESH": "37", AP: "37",
        KERALA: "32", KL: "32",
        PUNJAB: "03", PB: "03",
        CHANDIGARH: "04", CH: "04",
        "MADHYA PRADESH": "23", MP: "23",
        GOA: "30", GA: "30",
      };
      return map[cleaned] || null;
    };

    let supplier: any = null;
    let orgRecord: any = null;
    const contractMeta = parseContractFinancialMeta(c?.source_row_id);
    if (inv.org_id) {
      const entityList = await db
        .select()
        .from(billingEntities)
        .where(eq(billingEntities.orgId, inv.org_id));
      const targetEntityName = String(contractMeta.billing_entity || "").trim().toLowerCase();
      const targetPropState = String(prop?.state || "").trim().toLowerCase();
      const targetPropStateCode = resolveGstStateCode(prop?.state);
      supplier =
        entityList.find((e) => targetEntityName && (e.legalName || "").trim().toLowerCase() === targetEntityName) ||
        entityList.find((e) => {
          const eSc = String(e.stateCode || "").trim().toLowerCase();
          return (
            (targetPropState && eSc === targetPropState) ||
            (targetPropStateCode && (eSc === targetPropStateCode || resolveGstStateCode(e.stateCode) === targetPropStateCode))
          );
        }) ||
        entityList[0] ||
        null;

      const [o] = await db
        .select()
        .from(organization)
        .where(eq(organization.id, inv.org_id))
        .limit(1);
      orgRecord = o;
    }

    let propMeta: any = {};
    if (prop?.source_row_id && typeof prop.source_row_id === "string" && prop.source_row_id.startsWith("{")) {
      try { propMeta = JSON.parse(prop.source_row_id); } catch {}
    }

    let occMeta: any = {};
    if (occ?.source_row_id && typeof occ.source_row_id === "string" && occ.source_row_id.startsWith("{")) {
      try { occMeta = JSON.parse(occ.source_row_id); } catch {}
    }

    const resolvedBank = await resolveLandlordBankDetails(
      inv.org_id,
      contractMeta.billing_entity || propMeta.spv_name || supplier?.legalName || null
    ).catch(() => null);

    const supplierLegalName =
      contractMeta.billing_entity ||
      propMeta.spv_name ||
      supplier?.legalName ||
      resolvedBank?.spv_name ||
      orgRecord?.name ||
      (prop?.property_name ? `${prop.property_name} Operations SPV` : "Commercial Property Asset SPV");
    const supplierAddress =
      supplier?.registeredAddress ||
      propMeta.registered_address ||
      formatAddressParts(prop?.address, prop?.city, prop?.state, prop?.postal_code) ||
      "Commercial Registered Address";
    const supplierGstin = propMeta.gstin || prop?.gstin || supplier?.gstin || "Unregistered / Pending";
    const supplierStateCode =
      (supplierGstin && /^[0-9]{2}/.test(supplierGstin) ? supplierGstin.slice(0, 2) : null) ||
      resolveGstStateCode(prop?.state || supplier?.state) ||
      prop?.state_code ||
      "27";
    const supplierState = prop?.state || supplier?.state || getStateName(supplierStateCode);
    const supplierPan = propMeta.pan || prop?.pan || supplier?.pan || (supplierGstin && supplierGstin.length >= 12 && /^[0-9]{2}/.test(supplierGstin) ? supplierGstin.slice(2, 12) : "—");
    const supplierCin = propMeta.cin || prop?.cin || "—";
    const supplierEmail = propMeta.contact_email || propMeta.owner_email || supplier?.email || "";
    const supplierPhone = propMeta.contact_phone || propMeta.primary_contact_phone || "";
    const supplierContactText = [supplierEmail, supplierPhone].map((s) => String(s || "").trim()).filter(Boolean).join(" · ");

    const bankName = resolvedBank?.bank_name || supplier?.bankName || propMeta.bank_name || "";
    const bankAccount = resolvedBank?.account_number || supplier?.bankAccountNumber || propMeta.bank_account || "";
    const bankIfsc = resolvedBank?.ifsc_code || supplier?.bankIfsc || propMeta.bank_ifsc || "";
    const bankBranch = resolvedBank?.branch || supplier?.bankBranch || prop?.city || "";
    const hasBankConfigured = Boolean(bankAccount && bankIfsc);

    const buyerLegalName = occ?.occupant_name || occ?.trade_name || "Commercial Occupant";
    const buyerGstin = occ?.gst_number || occMeta.gst_number || occMeta.gstin || "Unregistered";
    const buyerStateCode =
      (buyerGstin && buyerGstin.length >= 2 && /^[0-9]{2}/.test(buyerGstin) ? buyerGstin.slice(0, 2) : null) ||
      resolveGstStateCode(occ?.state || occMeta.state) ||
      supplierStateCode;
    const buyerState = occ?.state || getStateName(buyerStateCode) || prop?.state || "Maharashtra";
    const buyerPan = occ?.pan_number || occMeta.pan_number || occMeta.pan || (buyerGstin && buyerGstin.length >= 12 && /^[0-9]{2}/.test(buyerGstin) ? buyerGstin.slice(2, 12) : "—");
    const buyerEmail = occ?.email || occMeta.email || "";
    const buyerPhone = occ?.phone || occMeta.phone || "";
    const buyerContactText = [buyerEmail, buyerPhone].map((s) => String(s || "").trim()).filter(Boolean).join(" · ");
    const buyerAddress =
      formatAddressParts(occ?.address || occMeta.address, occ?.city, occ?.state, occ?.postal_code) ||
      (sp?.space_name ? `${sp.space_name}, ${prop?.property_name || "Commercial Center"}` : "Demised Premises");

    const isIntraState = supplierStateCode === buyerStateCode;
    const grossTotal = parseFloat(inv.gross_total || "0");
    const effectiveGstRateNum = inv.gst_rate !== null && inv.gst_rate !== undefined ? parseFloat(inv.gst_rate) : 18;
    const subtotal = inv.subtotal !== null && inv.subtotal !== undefined
      ? parseFloat(inv.subtotal)
      : effectiveGstRateNum > 0
        ? grossTotal / (1 + effectiveGstRateNum / 100)
        : grossTotal;
    const totalGst = inv.gst_amount !== null && inv.gst_amount !== undefined
      ? parseFloat(inv.gst_amount)
      : Math.max(0, grossTotal - subtotal);
    const cgst = isIntraState ? Math.round((totalGst / 2) * 100) / 100 : 0;
    const sgst = isIntraState ? Math.round((totalGst - cgst) * 100) / 100 : 0;
    const igst = isIntraState ? 0 : Math.round(totalGst * 100) / 100;

    const tdsPolicy = contractMeta.tds_policy;
    const persistedTds = parseFloat(inv.tds_deducted || "0") || 0;
    const baseRentComp = parseFloat(inv.base_rent || "0") || 0;
    const camComp = parseFloat(inv.cam_charges || "0") || 0;
    const utilComp = parseFloat(inv.utility_charges || "0") || 0;
    const otherComp = parseFloat(inv.other_charges || "0") || 0;
    const computedComponentTds =
      tdsPolicy?.enabled && (baseRentComp > 0 || camComp > 0 || utilComp > 0)
        ? Math.round(
            (baseRentComp * Number(tdsPolicy.rentRatePercent || 0) +
              camComp * Number(tdsPolicy.camRatePercent || 0) +
              utilComp * Number(tdsPolicy.utilityRatePercent || 0) +
              Math.max(0, otherComp) * Number(tdsPolicy.rentRatePercent || 0))
          ) / 100
        : tdsPolicy?.enabled && tdsPolicy.rentRatePercent > 0
          ? Math.round((subtotal * Number(tdsPolicy.rentRatePercent)) / 100 * 100) / 100
          : 0;
    const expectedTds = persistedTds > 0 ? persistedTds : computedComponentTds;
    const effectiveTdsPct = subtotal > 0 && expectedTds > 0
      ? Math.round((expectedTds / subtotal) * 10000) / 100
      : (tdsPolicy?.enabled ? Number(tdsPolicy.rentRatePercent || 0) : 0);
    const netPayable = inv.net_payable != null && parseFloat(inv.net_payable) > 0 && persistedTds > 0
      ? parseFloat(inv.net_payable)
      : Math.max(0, Math.round((grossTotal - expectedTds) * 100) / 100);
    const tdsRateParts: string[] = [];
    if (tdsPolicy?.enabled) {
      if (Number(tdsPolicy.rentRatePercent || 0) > 0) tdsRateParts.push(`Rent ${Number(tdsPolicy.rentRatePercent)}%`);
      if (Number(tdsPolicy.camRatePercent || 0) > 0) tdsRateParts.push(`CAM ${Number(tdsPolicy.camRatePercent)}%`);
      if (Number(tdsPolicy.parkingRatePercent || 0) > 0) tdsRateParts.push(`Parking ${Number(tdsPolicy.parkingRatePercent)}%`);
      if (Number(tdsPolicy.utilityRatePercent || 0) > 0) tdsRateParts.push(`Utility ${Number(tdsPolicy.utilityRatePercent)}%`);
    }
    const tdsLabelDetail =
      tdsPolicy?.sectionNote?.trim() ||
      (tdsRateParts.length > 0 ? tdsRateParts.join(" · ") : `${effectiveTdsPct}%`);
    const tdsNoteText = expectedTds > 0
      ? `Applicable TDS (${escHtml(tdsLabelDetail)}): <span style="font-weight: 700; color: #b45309;">₹${expectedTds.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</span><br>Expected Net Remittance: <span style="font-weight: 700; color: #0f172a;">₹${netPayable.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</span>`
      : `${escHtml(tdsPolicy?.sectionNote || "No TDS Deduction (0%)")}<br>Net Remittance Payable: <span style="font-weight: 700; color: #0f172a;">₹${grossTotal.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</span>`;

    const amountInWords = numberToIndianWords(grossTotal);

    // Format JSON if requested
    if (format === "json") {
      return NextResponse.json({
        invoice_number: inv.invoice_number,
        invoice_date: inv.invoice_date,
        due_date: inv.due_date,
        period_start: inv.period_start,
        period_end: inv.period_end,
        status: inv.status,
        supplier: {
          legal_name: supplierLegalName,
          gstin: supplierGstin,
          pan: supplierPan,
          state: supplierState,
          state_code: supplierStateCode,
          address: supplierAddress,
          bank: {
            name: bankName,
            account_number: bankAccount,
            ifsc: bankIfsc,
            branch: bankBranch,
          },
        },
        buyer: {
          legal_name: buyerLegalName,
          gstin: buyerGstin,
          pan: buyerPan,
          state: buyerState,
          state_code: buyerStateCode,
          address: buyerAddress,
        },
        space_details: {
          property_name: prop?.property_name || "Commercial Complex",
          building_name: bld?.building_name || "",
          unit: sp?.space_name || sp?.space_number || "",
          chargeable_area_sqft: Number(sp?.chargeable_area || sp?.chargeable_area_sqft || 0),
        },
        taxation: {
          sac_code: "997212",
          is_intra_state: isIntraState,
          subtotal: subtotal.toFixed(2),
          cgst_rate: isIntraState ? `${(effectiveGstRateNum / 2).toFixed(2)}%` : "0.00%",
          cgst_amount: cgst.toFixed(2),
          sgst_rate: isIntraState ? `${(effectiveGstRateNum / 2).toFixed(2)}%` : "0.00%",
          sgst_amount: sgst.toFixed(2),
          igst_rate: !isIntraState ? `${effectiveGstRateNum.toFixed(2)}%` : "0.00%",
          igst_amount: igst.toFixed(2),
          total_gst: totalGst.toFixed(2),
          gross_total: grossTotal.toFixed(2),
          tds_rate_section_194_i: `${effectiveTdsPct.toFixed(2)}%`,
          expected_tds_deduction: expectedTds.toFixed(2),
          net_payable_post_tds: netPayable.toFixed(2),
          amount_in_words: amountInWords,
        },
        lines: lines.map((l, idx) => {
          const lineAmt = parseFloat(l.amount_inr || "0");
          const lineGstRate = l.tax_rate_percent !== null && l.tax_rate_percent !== undefined ? parseFloat(l.tax_rate_percent) : effectiveGstRateNum;
          const lineGstAmt = l.tax_amount_inr !== null && l.tax_amount_inr !== undefined ? parseFloat(l.tax_amount_inr) : (lineAmt * lineGstRate) / 100;
          return {
            sl_no: idx + 1,
            description: formatLineDescription(l.description),
            sac_code: inferSacCode(l.description),
            quantity: l.quantity,
            rate: l.rate,
            taxable_amount: l.amount_inr,
            gst_rate: `${lineGstRate.toFixed(0)}%`,
            total_amount: (lineAmt + lineGstAmt).toFixed(2),
          };
        }),
      });
    }

    // Default: Printable Indian Tax Invoice HTML document
    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Tax Invoice - ${String(inv.invoice_number || "").replace(/[<>&"']/g, "")}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      color: #1e293b;
      background: #f1f5f9;
      font-size: 12px;
      line-height: 1.4;
    }
    .toolbar {
      background: #0f172a;
      color: #ffffff;
      padding: 12px 24px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      position: sticky;
      top: 0;
      z-index: 50;
      box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1);
    }
    .toolbar h1 { font-size: 14px; font-weight: 600; letter-spacing: 0.5px; }
    .toolbar .badge {
      background: #10b981;
      color: #ffffff;
      font-size: 10px;
      font-weight: 700;
      padding: 3px 8px;
      border-radius: 9999px;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }
    .toolbar-actions { display: flex; gap: 10px; }
    .btn {
      padding: 6px 14px;
      border-radius: 6px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      border: none;
      transition: all 0.2s;
      text-decoration: none;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .btn-primary { background: #3b82f6; color: #ffffff; }
    .btn-primary:hover { background: #2563eb; }
    .btn-secondary { background: #334155; color: #e2e8f0; }
    .btn-secondary:hover { background: #475569; }
    .page-container {
      max-width: 820px;
      margin: 24px auto;
      background: #ffffff;
      padding: 36px 40px;
      border-radius: 8px;
      box-shadow: 0 10px 15px -3px rgba(0, 0, 0, 0.1);
    }
    .invoice-header {
      border-bottom: 2px solid #0f172a;
      padding-bottom: 16px;
      margin-bottom: 16px;
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
    }
    .brand-title {
      font-size: 22px;
      font-weight: 800;
      color: #0f172a;
      letter-spacing: -0.5px;
    }
    .tax-invoice-tag {
      font-size: 18px;
      font-weight: 800;
      color: #0f172a;
      text-align: right;
      letter-spacing: 1px;
    }
    .sub-rule { font-size: 10px; color: #64748b; font-weight: normal; margin-top: 2px; }
    .meta-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 20px;
      margin-bottom: 16px;
      border-bottom: 1px solid #e2e8f0;
      padding-bottom: 16px;
    }
    .meta-box h3 {
      font-size: 11px;
      text-transform: uppercase;
      font-weight: 700;
      color: #64748b;
      margin-bottom: 6px;
      letter-spacing: 0.5px;
    }
    .meta-box p { font-size: 12px; margin-bottom: 3px; }
    .meta-box .bold { font-weight: 700; color: #0f172a; }
    .invoice-details-card {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 10px 14px;
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 12px;
      margin-bottom: 16px;
    }
    .detail-item .lbl { font-size: 10px; color: #64748b; text-transform: uppercase; font-weight: 600; }
    .detail-item .val { font-size: 12px; font-weight: 700; color: #0f172a; margin-top: 2px; }
    table.line-items {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 16px;
    }
    table.line-items th {
      background: #0f172a;
      color: #ffffff;
      font-size: 11px;
      font-weight: 600;
      padding: 8px 10px;
      text-align: left;
    }
    table.line-items td {
      padding: 9px 10px;
      border-bottom: 1px solid #e2e8f0;
      font-size: 11.5px;
    }
    table.line-items tr:last-child td { border-bottom: 2px solid #0f172a; }
    .text-right { text-align: right; }
    .text-center { text-align: center; }
    .tax-summary-grid {
      display: grid;
      grid-template-columns: 1.4fr 1fr;
      gap: 20px;
      margin-bottom: 16px;
    }
    .words-box {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      padding: 12px;
      border-radius: 6px;
      font-size: 11.5px;
    }
    .words-box .lbl { font-weight: 700; color: #475569; margin-bottom: 4px; text-transform: uppercase; font-size: 10px; }
    .words-box .amt-words { font-weight: 700; color: #0f172a; }
    .totals-table {
      width: 100%;
      border-collapse: collapse;
    }
    .totals-table td {
      padding: 5px 8px;
      font-size: 11.5px;
    }
    .totals-table .grand-row td {
      font-size: 13px;
      font-weight: 800;
      color: #0f172a;
      border-top: 2px solid #0f172a;
      border-bottom: 2px solid #0f172a;
      padding-top: 8px;
      padding-bottom: 8px;
    }
    .bank-and-signatory {
      display: grid;
      grid-template-columns: 1.3fr 1fr;
      gap: 20px;
      margin-top: 20px;
      border-top: 1px solid #e2e8f0;
      padding-top: 16px;
    }
    .bank-box {
      font-size: 11px;
      background: #fafafa;
      padding: 10px;
      border: 1px dashed #cbd5e1;
      border-radius: 6px;
    }
    .bank-box h4 { font-size: 11px; font-weight: 700; color: #0f172a; margin-bottom: 6px; }
    .signatory-box {
      text-align: right;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      min-height: 110px;
    }
    .signatory-box .title { font-weight: 700; color: #0f172a; font-size: 11px; }
    .signatory-box .sign-line {
      margin-top: 40px;
      font-weight: 600;
      font-size: 11px;
      color: #0f172a;
      border-top: 1px solid #cbd5e1;
      padding-top: 4px;
      display: inline-block;
    }
    .footer-notes {
      margin-top: 20px;
      padding-top: 12px;
      border-top: 1px solid #e2e8f0;
      font-size: 9.5px;
      color: #64748b;
      line-height: 1.4;
    }
    @media print {
      @page { size: A4; margin: 12mm; }
      body { background: #ffffff !important; }
      .toolbar { display: none !important; }
      .page-container {
        box-shadow: none !important;
        margin: 0 !important;
        padding: 0 !important;
        width: 100% !important;
        max-width: 100% !important;
      }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <div style="display: flex; align-items: center; gap: 12px;">
      <h1>COMMERCIAL REAL ESTATE &middot; TAX INVOICE</h1>
      <span class="badge">Rule 46 Compliant</span>
    </div>
    <div class="toolbar-actions">
      <button onclick="window.print()" class="btn btn-primary">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 6 2 18 2 18 9"></polyline><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path><rect x="6" y="14" width="12" height="8"></rect></svg>
        Print / Save as PDF
      </button>
      <a href="${escHtml(backHref)}" class="btn btn-secondary">
        Back to Invoices
      </a>
    </div>
  </div>

  <div class="page-container">
    <!-- Header -->
    <div class="invoice-header">
      <div>
        <div class="brand-title">${escHtml(supplierLegalName)}</div>
        <p style="font-size: 11px; color: #64748b; font-weight: 600; margin-top: 2px;">
          ${prop?.property_name ? `Commercial Asset: ${escHtml(prop.property_name)}` : "Commercial Real Estate Asset"}
        </p>
        <p style="font-size: 10px; color: #94a3b8; margin-top: 1px;">CIN: ${escHtml(supplierCin)} &middot; Lease Ref: ${escHtml(c?.contract_code || "—")}</p>
      </div>
      <div>
        <div class="tax-invoice-tag">TAX INVOICE</div>
        <div class="sub-rule">Original for Recipient &middot; Section 31 of CGST Act, 2017</div>
      </div>
    </div>

    <!-- Metadata Details Card -->
    <div class="invoice-details-card">
      <div class="detail-item">
        <div class="lbl">Invoice Number</div>
        <div class="val">${escHtml(inv.invoice_number)}</div>
      </div>
      <div class="detail-item">
        <div class="lbl">Invoice Date</div>
        <div class="val">${escHtml(inv.invoice_date)}</div>
      </div>
      <div class="detail-item">
        <div class="lbl">Due Date</div>
        <div class="val">${escHtml(inv.due_date)}</div>
      </div>
      <div class="detail-item">
        <div class="lbl">Place of Supply</div>
        <div class="val">${escHtml(buyerState)} (${escHtml(buyerStateCode)})</div>
      </div>
    </div>

    <!-- Supplier & Buyer Grid -->
    <div class="meta-grid">
      <!-- Supplier -->
      <div class="meta-box">
        <h3>Supplier / Lessor (Billing Entity)</h3>
        <p class="bold">${escHtml(supplierLegalName)}</p>
        <p>${escHtml(supplierAddress)}</p>
        <p><span class="bold">GSTIN:</span> ${escHtml(supplierGstin)}</p>
        <p><span class="bold">PAN:</span> ${escHtml(supplierPan)} &middot; <span class="bold">State:</span> ${escHtml(supplierState)} (${escHtml(supplierStateCode)})</p>
        ${supplierContactText ? `<p style="margin-top: 4px; font-size: 11px; color: #475569;"><span class="bold">Contact:</span> ${escHtml(supplierContactText)}</p>` : ""}
      </div>

      <!-- Buyer -->
      <div class="meta-box">
        <h3>Recipient / Lessee (Billed To)</h3>
        <p class="bold">${escHtml(buyerLegalName)}</p>
        <p>${escHtml(buyerAddress)}</p>
        <p><span class="bold">GSTIN:</span> ${escHtml(buyerGstin || "Unregistered / B2C")}</p>
        <p><span class="bold">PAN:</span> ${escHtml(buyerPan)} &middot; <span class="bold">State:</span> ${escHtml(buyerState)} (${escHtml(buyerStateCode)})</p>
        <p style="margin-top: 4px; font-size: 11px; color: #475569;">
          <span class="bold">Premises:</span> ${escHtml(formatPremisesLabel(prop?.property_name, bld?.building_name, sp?.space_name))}${buyerContactText ? ` &middot; <span class="bold">Contact:</span> ${escHtml(buyerContactText)}` : ""}
        </p>
      </div>
    </div>

    <!-- Line Items Table -->
    <table class="line-items">
      <thead>
        <tr>
          <th style="width: 32px;" class="text-center">#</th>
          <th>Description of Service</th>
          <th style="width: 80px;" class="text-center">SAC Code</th>
          <th style="width: 80px;" class="text-right">Qty / Area</th>
          <th style="width: 90px;" class="text-right">Rate (₹)</th>
          <th style="width: 100px;" class="text-right">Taxable Amt (₹)</th>
          <th style="width: 60px;" class="text-center">GST %</th>
          <th style="width: 105px;" class="text-right">Total (₹)</th>
        </tr>
      </thead>
      <tbody>
        ${
          lines.length > 0
            ? lines
                .map((l, idx) => {
                  const amt = parseFloat(l.amount_inr || "0");
                  const taxRate = parseFloat(l.tax_rate_percent || "18");
                  const taxAmt = l.tax_amount_inr !== null && l.tax_amount_inr !== undefined ? parseFloat(l.tax_amount_inr) : amt * (taxRate / 100);
                  const lineTotal = amt + taxAmt;
                  return `
          <tr>
            <td class="text-center">${idx + 1}</td>
            <td>
              <div style="font-weight: 600; color: #0f172a;">${escHtml(formatLineDescription(l.description))}</div>
              <div style="font-size: 10px; color: #64748b;">Period: ${escHtml(inv.period_start || inv.invoice_date)} to ${escHtml(inv.period_end || inv.due_date)}</div>
            </td>
            <td class="text-center font-mono">${escHtml(inferSacCode(l.description))}</td>
            <td class="text-right">${parseFloat(l.quantity || "1").toLocaleString("en-IN")}</td>
            <td class="text-right">${parseFloat(l.rate || "0").toLocaleString("en-IN", { minimumFractionDigits: 2 })}</td>
            <td class="text-right" style="font-weight: 600;">${amt.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</td>
            <td class="text-center">${taxRate.toFixed(0)}%</td>
            <td class="text-right" style="font-weight: 700;">${lineTotal.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</td>
          </tr>`;
                })
                .join("")
            : `
          <tr>
            <td class="text-center">1</td>
            <td>
              <div style="font-weight: 600; color: #0f172a;">Commercial Lease Rent & Amenities</div>
              <div style="font-size: 10px; color: #64748b;">Billing Period: ${escHtml(inv.period_start || inv.invoice_date)} to ${escHtml(inv.period_end || inv.due_date)}</div>
            </td>
            <td class="text-center">997212</td>
            <td class="text-right">1</td>
            <td class="text-right">${subtotal.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</td>
            <td class="text-right" style="font-weight: 600;">${subtotal.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</td>
            <td class="text-center">${effectiveGstRateNum.toFixed(0)}%</td>
            <td class="text-right" style="font-weight: 700;">${grossTotal.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</td>
          </tr>`
        }
      </tbody>
    </table>

    <!-- Totals & Amount in Words -->
    <div class="tax-summary-grid">
      <div class="words-box">
        <div class="lbl">Total Amount (in words)</div>
        <div class="amt-words">${escHtml(amountInWords)}</div>
        
        <div style="margin-top: 14px; padding-top: 10px; border-top: 1px dashed #cbd5e1;">
          <div class="lbl">TDS Statutory Deduction (Section 194-I)</div>
          <div style="font-size: 11px; color: #475569;">
            ${tdsNoteText}
          </div>
        </div>
      </div>

      <div>
        <table class="totals-table">
          <tr>
            <td style="color: #64748b;">Taxable Subtotal:</td>
            <td class="text-right" style="font-weight: 600;">₹${subtotal.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</td>
          </tr>
          ${
            isIntraState
              ? `
          <tr>
            <td style="color: #64748b;">CGST @ ${(effectiveGstRateNum / 2).toFixed(2)}%:</td>
            <td class="text-right">₹${cgst.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</td>
          </tr>
          <tr>
            <td style="color: #64748b;">SGST @ ${(effectiveGstRateNum / 2).toFixed(2)}%:</td>
            <td class="text-right">₹${sgst.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</td>
          </tr>`
              : `
          <tr>
            <td style="color: #64748b;">IGST @ ${effectiveGstRateNum.toFixed(2)}%:</td>
            <td class="text-right">₹${igst.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</td>
          </tr>`
          }
          <tr class="grand-row">
            <td>Total Invoice Value:</td>
            <td class="text-right">₹${grossTotal.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</td>
          </tr>
        </table>
      </div>
    </div>

    <!-- Banking & Signatory -->
    <div class="bank-and-signatory">
      <div class="bank-box">
        <h4>Electronic Bank Transfer Details (NEFT / RTGS)</h4>
        <p><span class="bold">Beneficiary:</span> ${escHtml(supplierLegalName)}</p>
        ${
          hasBankConfigured
            ? `
        ${bankName ? `<p><span class="bold">Bank Name:</span> ${escHtml(bankName)}</p>` : ""}
        <p><span class="bold">Account Number:</span> ${escHtml(bankAccount)}</p>
        <p><span class="bold">IFSC Code:</span> ${escHtml(bankIfsc)}${bankBranch ? ` &middot; <span class="bold">Branch:</span> ${escHtml(bankBranch)}` : ""}</p>
        <p style="margin-top: 4px; color: #0284c7; font-weight: 600;">Remittance Mode: RTGS / NEFT / Direct Escrow</p>
        `
            : `<p style="margin-top: 4px; color: #64748b;">Bank account details not yet configured for this billing entity. Please add bank details in Property / Billing Entity settings or pay online via Tenant Portal.</p>`
        }
      </div>

      <div class="signatory-box">
        <div class="title">For ${escHtml(supplierLegalName)}</div>
        <div>
          <div class="sign-line">Authorized Signatory</div>
          <div style="font-size: 9px; color: #64748b; margin-top: 2px;">Digitally signed &middot; Computer Generated Tax Invoice</div>
        </div>
      </div>
    </div>

    <!-- Footer Notes -->
    <div class="footer-notes">
      <p>1. Payments received after the due date will attract late payment interest @ 18% per annum as per lease terms.</p>
      <p>2. Please quote Invoice Number ${escHtml(inv.invoice_number)} in all NEFT/RTGS transaction remarks for automated settlement reconciliation.</p>
      <p>3. This is a legally binding Rule 46 CGST Act computer-generated tax invoice.</p>
    </div>
  </div>

  ${autoPrint ? `<script>window.onload = function() { window.print(); };</script>` : ""}
</body>
</html>`;

    return new Response(html, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
      },
    });
  } catch (err: any) {
    console.error("GET /api/invoices/[id]/pdf error:", err);
    return NextResponse.json({ error: err?.message || "Failed to generate PDF" }, { status: 500 });
  }
}
