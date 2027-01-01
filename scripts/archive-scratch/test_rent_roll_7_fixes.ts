import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  addDaysYmd,
  addMonthsYmd,
  buildEscalationSchedule,
  calculateLeaseTenure,
  computeContractFinancialSummary,
  computeInvoiceDueDateYmd,
  parseContractFinancialMeta,
} from "../src/lib/rent-roll/billing/lease-financial-engine";
import { calculateBilling } from "../src/lib/rent-roll/billing/billing-calculator";
import { checkOwnerTenantIdentityOverlap } from "../src/lib/rent-roll/counterparty-guard";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS [${passed}]: ${name}`);
}

const ROOT = process.cwd();
const readSrc = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const subPageSrc = readSrc("src/app/operate/subscription/page.tsx");
const modalSrc = readSrc("src/components/rent-roll/PropertyHierarchyModal.tsx");
const rentRollPageSrc = readSrc("src/app/properties/rent-roll/page.tsx");
const tenantsApiSrc = readSrc("src/app/api/rent-roll/tenants/route.ts");
const contractsApiSrc = readSrc("src/app/api/contracts/route.ts");
const invoiceGenSrc = readSrc("src/lib/rent-roll/jobs/invoice-generation.ts");

// ──── 1. ISSUE #1: Subscription Quota Bottom Table Reads Real areaSqft ────
check("Issue #1: Subscription quota bottom table prefers areaSqft from portfolio-area API", () => {
  assert.ok(subPageSrc.includes("prop.areaSqft ?? prop.area ?? prop.sqft ?? 0"));
});

// ──── 2. ISSUE #2: Full Step 1 Hydration & Draft Scoping ────
check("Issue #2: Opening Add Lease passes propertyId and hydrates full propForm + towers + floors", () => {
  assert.ok(rentRollPageSrc.includes("setPreloadPropertyId(selectedVacantSpace.property_id || undefined)"));
  assert.ok(/initialPropertyId\s*\|\|\s*[\s\S]{0,40}matchedSpaceBldg\?\.propertyId/.test(modalSrc));
  assert.ok(modalSrc.includes("panNumber: matchedRawProp.pan || prev.panNumber"));
  assert.ok(modalSrc.includes("spvName: spvVal || prev.spvName"));
  assert.ok(modalSrc.includes("contactPhone: matchedRawProp.primary_contact_phone || matchedRawProp.contact_phone || prev.contactPhone"));
  assert.ok(modalSrc.includes("draftMatchesTarget"));
});

// ──── 3. ISSUE #3: Strict Owner vs Tenant Email/Phone/PAN/GSTIN Blocking ────
check("Issue #3: Owner and Tenant cannot share email, phone, PAN, or GSTIN", () => {
  const owner = {
    emails: ["Owner.Account@Scalezix.com"],
    phones: ["+91 98253-58617"],
    pans: ["AABCS1234D"],
    gstins: ["27AABCS1234D1Z5"],
  };

  const cEmail = checkOwnerTenantIdentityOverlap(owner, { email: "owner.account@scalezix.com", phone: "9811122233" });
  assert.equal(cEmail.hasConflict, true);
  assert.equal(cEmail.field, "email");

  const cPhone = checkOwnerTenantIdentityOverlap(owner, { email: "lessee@acme.com", phone: "9825358617" });
  assert.equal(cPhone.hasConflict, true);
  assert.equal(cPhone.field, "phone");

  const cAltPhone = checkOwnerTenantIdentityOverlap(owner, { email: "lessee@acme.com", phone: "9900011122", altPhone: "09825358617" });
  assert.equal(cAltPhone.hasConflict, true);
  assert.equal(cAltPhone.field, "phone");

  const cPan = checkOwnerTenantIdentityOverlap(owner, { email: "lessee@acme.com", phone: "9900011122", pan: "aabcs1234d" });
  assert.equal(cPan.hasConflict, true);
  assert.equal(cPan.field, "pan");

  const cGstin = checkOwnerTenantIdentityOverlap(owner, { email: "lessee@acme.com", phone: "9900011122", gstin: "27AABCS1234D1Z5" });
  assert.equal(cGstin.hasConflict, true);
  assert.equal(cGstin.field, "gstin");

  const ok = checkOwnerTenantIdentityOverlap(owner, {
    email: "finance@lesseecorp.in",
    phone: "9811122233",
    pan: "AAACZ9999K",
    gstin: "24AAACZ9999K1Z2",
  });
  assert.equal(ok.hasConflict, false);

  assert.equal(modalSrc.includes("Same as Property Owner / SPV"), false, "Removed owner copy shortcut");
  assert.ok(tenantsApiSrc.includes("checkOwnerTenantIdentityOverlap"), "API enforces phone+email+PAN+GSTIN isolation");
});

// ──── 4. ISSUE #4: Entire Building vs Ground Floor Regex Fix ────
check("Issue #4: Entire Building does not false-match Ground Floor regex or empty Number('')", () => {
  assert.equal(/\/ground\|g\/i/.test(modalSrc), false, "Fragile /ground|g/i regex removed");
  assert.equal(modalSrc.includes('Number(propForm.floorsCount) === 0'), false, "Empty floorsCount === 0 bug removed");
  assert.ok(modalSrc.includes('isEntireBuilding') && modalSrc.includes('setSelectedTenantFloor("all")'));
});

// ──── 5. ISSUE #5: Decluttered Step 3 & Single Merged Summary ────
check("Issue #5: Step 3 collapses Location & Tenant boxes and removes duplicate payout card", () => {
  assert.ok(modalSrc.includes("Change Premises / Tenant"));
  assert.equal(modalSrc.includes("LIVE INVOICING BREAKDOWN"), false, "Duplicate summary card removed");
  assert.ok(modalSrc.includes("Unified Real-Time Commercial Financial Summary"));
  assert.ok(modalSrc.includes("billingEntity: propForm.spvName || billingEntities[0]"));
});

// ──── 6. ISSUE #6: Exact Inclusive Tenure, Local Dates, Lock-in, Escalation Schedule ────
check("Issue #6: Calendar-exact tenure, IST-safe date arithmetic, leap-year clamping, escalation projection", () => {
  const shortTenure = calculateLeaseTenure("2026-11-01", "2029-10-26");
  assert.equal(shortTenure.valid, true);
  assert.equal(shortTenure.years, 2);
  assert.equal(shortTenure.months, 11);
  assert.equal(shortTenure.days, 26);
  assert.equal(shortTenure.totalDays, 1091);
  assert.equal(shortTenure.suggestedFullPeriodEndDate, "2029-10-31");
  assert.equal(shortTenure.daysShortOfFullPeriod, 5);

  const exactTenure = calculateLeaseTenure("2026-11-01", "2029-10-31");
  assert.equal(exactTenure.valid, true);
  assert.equal(exactTenure.exactMonths, 36);
  assert.equal(exactTenure.days, 0);
  assert.equal(exactTenure.shortNote, null);

  assert.equal(addDaysYmd("2026-11-01", 60), "2026-12-31");
  assert.equal(addMonthsYmd("2026-11-01", 12), "2027-11-01");
  assert.equal(addMonthsYmd("2026-01-31", 1), "2026-02-28");
  assert.equal(addMonthsYmd("2028-01-31", 1), "2028-02-29");

  const esc = buildEscalationSchedule({
    startDate: "2026-11-01",
    endDate: "2029-10-31",
    baseMonthlyRent: 2000000,
    escalationPct: 5,
    escalationFrequency: "Annual",
  });
  assert.equal(esc.length, 2);
  assert.equal(esc[0].effectiveDate, "2027-11-01");
  assert.equal(esc[0].monthlyRent, 2100000);
  assert.equal(esc[1].effectiveDate, "2028-11-01");
  assert.equal(esc[1].monthlyRent, 2205000);
});

// ──── 7. ISSUE #7: Unified Preview === Billing Engine Across All TDS & Fit-out Scenarios ────
const baseCharges = [
  { id: "c1", component: "base_rent", calc_basis: "per_area", rate: 50, quantity_basis: 40000, rate_period: "month", invoice_group: "rent", start_date: "2026-11-01", end_date: "2029-10-31" },
  { id: "c2", component: "cam", calc_basis: "per_area", rate: 15, quantity_basis: 40000, rate_period: "month", invoice_group: "cam", start_date: "2026-11-01", end_date: "2029-10-31" },
  { id: "c3", component: "parking", calc_basis: "fixed", rate: 100, quantity_basis: 1, rate_period: "month", invoice_group: "utility", start_date: "2026-11-01", end_date: "2029-10-31" },
];

const commonPreview = {
  startDate: "2026-11-01",
  endDate: "2029-10-31",
  fitoutDays: 0,
  camPayableDuringFitout: false,
  monthlyRent: 2000000,
  camMonthly: 600000,
  carParkingMonthly: 50,
  twoWheelerMonthly: 50,
  fixedUtilityMonthly: 0,
  securityDeposit: 2000000,
  gstRatePercent: 18,
  escalationPct: 5,
  escalationFrequency: "Annual",
};

check("Issue #7A: No TDS / Exempt matches Preview and calculateBilling (Rs 0 TDS, Rs 30,68,118 Net)", () => {
  const tdsPolicy = { enabled: false, rentRatePercent: 0, camRatePercent: 0, parkingRatePercent: 0, utilityRatePercent: 0 };
  const preview = computeContractFinancialSummary({ ...commonPreview, tdsPolicy });
  const bill = calculateBilling({
    billing_month: "2027-01",
    billing_model: "area",
    leased_area_sqft: 40000,
    charges: baseCharges,
    tds_policy: tdsPolicy,
    default_tax_rate_percent: 18,
  });

  assert.equal(preview.steadyState.subtotalExclGst, 2600100);
  assert.equal(preview.steadyState.gstAmount, 468018);
  assert.equal(preview.steadyState.grossInclGst, 3068118);
  assert.equal(preview.steadyState.tdsTotal, 0);
  assert.equal(preview.steadyState.netReceivable, 3068118);

  assert.equal(bill.subtotal, preview.steadyState.subtotalExclGst);
  assert.equal(bill.gst_amount, preview.steadyState.gstAmount);
  assert.equal(bill.gross_total, preview.steadyState.grossInclGst);
  assert.equal(bill.tds_deducted, preview.steadyState.tdsTotal);
  assert.equal(bill.net_receivable, preview.steadyState.netReceivable);
});

check("Issue #7B: Rent-only 194-I (10%) matches Preview and calculateBilling (Rs 2,00,000 TDS, Rs 28,68,118 Net)", () => {
  const tdsPolicy = { enabled: true, rentRatePercent: 10, camRatePercent: 0, parkingRatePercent: 0, utilityRatePercent: 0 };
  const preview = computeContractFinancialSummary({ ...commonPreview, tdsPolicy });
  const bill = calculateBilling({
    billing_month: "2027-01",
    billing_model: "area",
    leased_area_sqft: 40000,
    charges: baseCharges,
    tds_policy: tdsPolicy,
    default_tax_rate_percent: 18,
  });

  assert.equal(preview.steadyState.tdsTotal, 200000);
  assert.equal(preview.steadyState.netReceivable, 2868118);
  assert.equal(bill.tds_deducted, 200000);
  assert.equal(bill.tds_breakdown?.rent_tds, 200000);
  assert.equal(bill.tds_breakdown?.cam_tds, 0);
  assert.equal(bill.net_receivable, 2868118);
});

check("Issue #7C: Rent 10% (194-I) + CAM 2% (194-C) + Parking 2% matches Preview and calculateBilling", () => {
  const tdsPolicy = { enabled: true, rentRatePercent: 10, camRatePercent: 2, parkingRatePercent: 2, utilityRatePercent: 0 };
  const preview = computeContractFinancialSummary({ ...commonPreview, tdsPolicy });
  const bill = calculateBilling({
    billing_month: "2027-01",
    billing_model: "area",
    leased_area_sqft: 40000,
    charges: baseCharges,
    tds_policy: tdsPolicy,
    default_tax_rate_percent: 18,
  });

  assert.equal(preview.steadyState.tdsRent, 200000);
  assert.equal(preview.steadyState.tdsCam, 12000);
  assert.equal(preview.steadyState.tdsParking, 2);
  assert.equal(preview.steadyState.tdsTotal, 212002);
  assert.equal(preview.steadyState.netReceivable, 2856116);

  assert.equal(bill.tds_deducted, preview.steadyState.tdsTotal);
  assert.equal(bill.net_receivable, preview.steadyState.netReceivable);
});

check("Issue #7D: Custom Sec 197 LDC (2% Rent, 1% CAM) matches Preview and calculateBilling", () => {
  const tdsPolicy = { enabled: true, rentRatePercent: 2, camRatePercent: 1, parkingRatePercent: 0, utilityRatePercent: 0 };
  const preview = computeContractFinancialSummary({ ...commonPreview, tdsPolicy });
  const bill = calculateBilling({
    billing_month: "2027-01",
    billing_model: "area",
    leased_area_sqft: 40000,
    charges: baseCharges,
    tds_policy: tdsPolicy,
    default_tax_rate_percent: 18,
  });

  assert.equal(preview.steadyState.tdsTotal, 46000);
  assert.equal(preview.steadyState.netReceivable, 3022118);
  assert.equal(bill.tds_deducted, 46000);
  assert.equal(bill.net_receivable, 3022118);
});

check("Issue #7E: 60-Day Fit-out Phase (CAM Billed vs Waived) matches Preview and calculateBilling", () => {
  const tdsPolicy = { enabled: true, rentRatePercent: 10, camRatePercent: 2, parkingRatePercent: 0, utilityRatePercent: 0 };
  const previewCamBilled = computeContractFinancialSummary({
    ...commonPreview,
    fitoutDays: 60,
    camPayableDuringFitout: true,
    tdsPolicy,
  });
  assert.equal(previewCamBilled.fitoutPhase.fitoutEndDate, "2026-12-30");
  assert.equal(previewCamBilled.fitoutPhase.rcdDate, "2026-12-31");
  assert.equal(previewCamBilled.fitoutPhase.monthlyCam, 600000);
  assert.equal(previewCamBilled.fitoutPhase.monthlyGstAmount, 108000);
  assert.equal(previewCamBilled.fitoutPhase.monthlyTdsTotal, 12000);
  assert.equal(previewCamBilled.fitoutPhase.monthlyNetReceivable, 696000);

  const novBill = calculateBilling({
    billing_month: "2026-11",
    billing_model: "area",
    leased_area_sqft: 40000,
    charges: baseCharges.slice(0, 2), // Rent + CAM during fitout (parking starts at RCD)
    concessions: [{ concession_type: "fitout_period", start_date: "2026-11-01", end_date: "2026-12-30", concession_value: 100 }],
    tds_policy: tdsPolicy,
    default_tax_rate_percent: 18,
  });
  assert.equal(novBill.concession_amount, 2000000);
  assert.equal(novBill.subtotal, 600000);
  assert.equal(novBill.gst_amount, 108000);
  assert.equal(novBill.tds_deducted, 12000);
  assert.equal(novBill.net_receivable, 696000);

  assert.equal(computeInvoiceDueDateYmd("2026-11-01", "Due on 5th of month", 90), "2026-11-05");
  assert.equal(computeInvoiceDueDateYmd("2026-11-01", "Net 15", 90), "2026-11-16");
  const parsedMeta = parseContractFinancialMeta(JSON.stringify({ tds_policy: tdsPolicy, payment_terms: "Due on 5th of month" }));
  assert.equal(parsedMeta.tds_policy?.camRatePercent, 2);

  assert.ok(contractsApiSrc.includes("financialMeta") && contractsApiSrc.includes("Rent-free Fit-out Period"));
  assert.ok(invoiceGenSrc.includes("tds_policy: contractMeta.tds_policy"));
});

console.log(`\nALL ${passed} TESTS PASSED!`);
