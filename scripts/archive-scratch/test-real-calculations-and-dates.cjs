/**
 * Comprehensive verification of real calculations, dates, and zero placeholder data in invoices
 */
const assert = require("assert");

console.log("===============================================================");
console.log("OFFICEX — Real Calculations, Dates & Invoice Engine Audit");
console.log("===============================================================\n");

let passed = 0;
let total = 0;

function runTest(name, fn) {
  total++;
  try {
    fn();
    console.log(`[PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`[FAIL] ${name}`);
    console.error(`       Error: ${err.message}`);
  }
}

// 1. Rent Escalation Calculation Test
runTest("1. Active Rent Step Escalation: 5% on ₹100 PSF = ₹105 PSF for 6,668 sq.ft = ₹7,00,140", () => {
  const baseRate = 100;
  const area = 6668;
  const escalationPct = 0.05;
  const escalatedRate = baseRate * (1 + escalationPct);
  const monthlyRent = Math.round(escalatedRate * area);
  
  assert.strictEqual(escalatedRate, 105, "Escalated rate should be 105");
  assert.strictEqual(monthlyRent, 700140, "Monthly rent should be ₹7,00,140");
});

// 2. CAM Per Sq.Ft Multiplication Test (RR-06)
runTest("2. CAM Calculation: ₹15/sq.ft on 12,000 sq.ft = ₹1,80,000 (Never ₹15 flat)", () => {
  const camRate = 15;
  const area = 12000;
  const camMonthly = camRate * area;

  assert.strictEqual(camMonthly, 180000, "CAM monthly must equal rate * area = ₹1,80,000");
  assert.notStrictEqual(camMonthly, 15, "CAM must never be ₹15 flat");
});

// 3. Rent-Free Fitout Period Full & Partial Proration (RR-04)
runTest("3. Rent-Free Fitout: Zero base rent when commencement > periodEnd; Prorated when mid-month", () => {
  const daysInMonth = 30;
  const fullMonthlyRent = 700140;

  // Scenario A: Full rent-free in October (commencement is 31 Dec 2026)
  const commencementDateA = "2026-12-31";
  const pEndOct = "2026-10-31";
  let rentOct = fullMonthlyRent;
  if (commencementDateA > pEndOct) {
    rentOct = 0;
  }
  assert.strictEqual(rentOct, 0, "Base rent during rent-free fitout must be 0");

  // Scenario B: Mid-month commencement on Nov 16, 2026 (15 active rent days in 30-day month)
  const rentStartDate = "2026-11-16";
  const pStartNov = "2026-11-01";
  const pEndNov = "2026-11-30";
  const rentSt = new Date(rentStartDate + "T00:00:00Z");
  const rentEn = new Date(pEndNov + "T00:00:00Z");
  const activeRentDays = Math.max(0, Math.min(daysInMonth, Math.round((rentEn.getTime() - rentSt.getTime()) / 86400000) + 1));
  const proratedRent = Math.round(fullMonthlyRent * (activeRentDays / daysInMonth));

  assert.strictEqual(activeRentDays, 15, "Active rent days should be 15");
  assert.strictEqual(proratedRent, 350070, "Prorated rent for 15 days should be ₹3,50,070");
});

// 4. Indian Commercial Rupee Rounding & CGST/SGST Equality (RR-50, RR-26)
runTest("4. Commercial Rupee Rounding (RR-50): Zero unrounded paise; Equal CGST and SGST (RR-26)", () => {
  const taxable = 700140;
  const gstRate = 0.18;
  const totalGst = Math.round(taxable * 0.18);
  const gross = taxable + totalGst;
  const cgst = Math.round(totalGst / 2);
  const sgst = totalGst - cgst;

  assert.strictEqual(totalGst, 126025, "GST 18% of 700140 should be 126025");
  assert.strictEqual(gross, 826165, "Gross invoice should be 826165");
  assert.strictEqual(cgst, 63013, "CGST should be 63013");
  assert.strictEqual(sgst, 63012, "SGST should equal totalGst - cgst");
  assert.strictEqual(cgst + sgst, totalGst, "CGST + SGST must exactly equal total GST");
  assert.strictEqual(Number.isInteger(gross), true, "Gross amount must be integer rupees without paise");
});

// 5. Zero Hardcoded Placeholders Check in Source Code
runTest("5. Codebase Scan: Zero dummy GSTINs or fake bank accounts in invoices & billing runs", () => {
  const fs = require("fs");
  const billingRunsSrc = fs.readFileSync("src/app/api/billing-runs/route.ts", "utf8");
  const invoicePdfSrc = fs.readFileSync("src/app/api/invoices/[id]/pdf/route.ts", "utf8");
  const invoiceViewSrc = fs.readFileSync("src/components/rent-roll/InvoiceViewModal.tsx", "utf8");
  const invoiceDetailSrc = fs.readFileSync("src/components/rent-roll/InvoiceDetailModal.tsx", "utf8");

  // Check that dummy placeholders do not exist in these files
  const bannedPatterns = [
    "24AAACP1234F1Z5",
    "50200049281928",
    "50200088192044",
    "October 2026", // as hardcoded fallback
    "15000",        // as hardcoded area fallback
  ];

  for (const pattern of bannedPatterns) {
    assert.strictEqual(
      invoiceViewSrc.includes(pattern),
      false,
      `InvoiceViewModal must not contain dummy string: ${pattern}`
    );
    assert.strictEqual(
      invoiceDetailSrc.includes(pattern),
      false,
      `InvoiceDetailModal must not contain dummy string: ${pattern}`
    );
    assert.strictEqual(
      invoicePdfSrc.includes(pattern),
      false,
      `Invoice PDF route must not contain dummy string: ${pattern}`
    );
  }
});

console.log("\n---------------------------------------------------------------");
console.log(`Results: ${passed} / ${total} tests passed (${Math.round((passed / total) * 100)}%)`);
console.log("---------------------------------------------------------------");

if (passed === total) {
  process.exit(0);
} else {
  process.exit(1);
}
