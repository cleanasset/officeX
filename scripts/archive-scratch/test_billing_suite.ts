import { calculateBilling, getDaysInMonth, getOverlapDays, round2 } from "../src/lib/rent-roll/billing/billing-calculator";

export function runFullBillingVerification() {
  console.log("=====================================================================");
  console.log("   OFFICEX RENT ROLL: FINANCIAL CALCULATION & DATE ENGINE AUDIT     ");
  console.log("=====================================================================\n");

  let totalTests = 0;
  let passedTests = 0;

  function assert(name: string, actual: number, expected: number, tolerance = 0.01) {
    totalTests++;
    const diff = Math.abs(actual - expected);
    if (diff <= tolerance) {
      console.log(`  [PASS] ${name} -> Result: ${actual}`);
      passedTests++;
    } else {
      console.error(`  [FAIL] ${name} -> Expected ${expected}, got ${actual} (Diff: ${diff})`);
    }
  }

  // -------------------------------------------------------------------------
  // SCENARIO 1: Standard Grade-A Commercial Lease (Full Month, No Escalation)
  // Tenant occupies 12,500 sq.ft @ ₹95/sq.ft base rent + ₹18/sq.ft CAM
  // -------------------------------------------------------------------------
  console.log("Scenario 1: Grade-A Commercial Lease (Full 30-Day Month: Nov-2026)");
  const s1 = calculateBilling({
    billing_month: "2026-11",
    billing_model: "area",
    leased_area_sqft: 12500,
    charges: [
      { component: "base_rent", calc_basis: "per_sqft", rate: 95, invoice_group: "rent" },
      { component: "cam", calc_basis: "per_sqft", rate: 18, invoice_group: "cam" },
    ],
  });
  // 12,500 * 95 = 1,187,500
  // 12,500 * 18 = 225,000
  // Subtotal = 1,412,500
  // GST (18%) = 254,250
  // Gross Total = 1,666,750
  assert("S1.1 Base Rent", s1.base_rent, 1187500);
  assert("S1.2 CAM Charges", s1.cam_charges, 225000);
  assert("S1.3 Net Subtotal", s1.subtotal, 1412500);
  assert("S1.4 GST 18%", s1.gst_amount, 254250);
  assert("S1.5 Gross Total", s1.gross_total, 1666750);
  assert("S1.6 Proration Factor (Full Month)", s1.proration_factor, 1.0);

  // -------------------------------------------------------------------------
  // SCENARIO 2: Leap-Year & Month Day Count Calculations (Feb-2024 vs Feb-2025)
  // -------------------------------------------------------------------------
  console.log("\nScenario 2: Calendar Month Day Precision & Leap Year Handling");
  const feb2024Days = getDaysInMonth(2024, 1); // 2024 is leap year -> 29
  const feb2025Days = getDaysInMonth(2025, 1); // 2025 is normal year -> 28
  const nov2026Days = getDaysInMonth(2026, 10); // Nov -> 30
  const dec2026Days = getDaysInMonth(2026, 11); // Dec -> 31
  assert("S2.1 Feb 2024 (Leap Year) Days", feb2024Days, 29);
  assert("S2.2 Feb 2025 (Standard Year) Days", feb2025Days, 28);
  assert("S2.3 Nov 2026 Days", nov2026Days, 30);
  assert("S2.4 Dec 2026 Days", dec2026Days, 31);

  // -------------------------------------------------------------------------
  // SCENARIO 3: Mid-Month Commencement Proration (Active from 11th Nov to 30th Nov)
  // 30 - 11 + 1 = 20 active days out of 30 days = 20/30 = 0.666667
  // Base rent = ₹600,000/month; Prorated = 600,000 * (20/30) = 400,000
  // -------------------------------------------------------------------------
  console.log("\nScenario 3: Mid-Month Commencement (20 Active Days / 30 Days)");
  const s3 = calculateBilling({
    billing_month: "2026-11",
    period_start: "2026-11-11",
    period_end: "2026-11-30",
    billing_model: "area",
    leased_area_sqft: 6000,
    charges: [
      { component: "base_rent", calc_basis: "per_sqft", rate: 100, invoice_group: "rent" },
      { component: "cam", calc_basis: "per_sqft", rate: 20, invoice_group: "cam" },
    ],
  });
  // Base Rent: 6000 * 100 = 600,000 * (20/30) = 400,000
  // CAM: 6000 * 20 = 120,000 * (20/30) = 80,000
  // Subtotal = 480,000
  // GST 18% = 86,400
  // Gross Total = 566,400
  assert("S3.1 Days in Period", s3.days_in_period, 20);
  assert("S3.2 Proration Factor", s3.proration_factor, 0.67);
  assert("S3.3 Prorated Base Rent", s3.base_rent, 400000);
  assert("S3.4 Prorated CAM", s3.cam_charges, 80000);
  assert("S3.5 Subtotal", s3.subtotal, 480000);
  assert("S3.6 GST 18%", s3.gst_amount, 86400);
  assert("S3.7 Gross Total", s3.gross_total, 566400);

  // -------------------------------------------------------------------------
  // SCENARIO 4: Contractual Escalation (Year 2: 15% increase from ₹80 to ₹92)
  // -------------------------------------------------------------------------
  console.log("\nScenario 4: 15% Annual Step Escalation (Formula F-02)");
  const s4 = calculateBilling({
    billing_month: "2026-11",
    billing_model: "area",
    leased_area_sqft: 10000,
    charges: [
      { id: "chg_rent_step", component: "base_rent", calc_basis: "per_sqft", rate: 80, invoice_group: "rent" },
    ],
    rent_steps: [
      {
        contract_charge_id: "chg_rent_step",
        step_no: 2,
        effective_date: "2026-10-01",
        escalation_type: "fixed_percentage",
        rate: 92, // ₹80 + 15% = ₹92
      },
    ],
  });
  // 10,000 * 92 = 920,000 (Base was 800,000; Escalation = 120,000)
  // GST 18% = 165,600
  // Gross = 1,085,600
  assert("S4.1 Escalated Base Rent", s4.base_rent, 920000);
  assert("S4.2 Escalation Adjustment Delta", s4.escalation_adjustment, 120000);
  assert("S4.3 GST on Escalated Rent", s4.gst_amount, 165600);
  assert("S4.4 Gross Total", s4.gross_total, 1085600);

  // -------------------------------------------------------------------------
  // SCENARIO 5: 3-Month Fitout Concession (Rent-Free Period, CAM Still Charged)
  // Formula F-23: Fitout / Rent-Free Period
  // -------------------------------------------------------------------------
  console.log("\nScenario 5: Rent-Free Fitout Period (CAM Active, Rent ₹0)");
  const s5 = calculateBilling({
    billing_month: "2026-11",
    billing_model: "area",
    leased_area_sqft: 5000,
    charges: [
      { component: "base_rent", calc_basis: "per_sqft", rate: 100, invoice_group: "rent" }, // 500,000
      { component: "cam", calc_basis: "per_sqft", rate: 15, invoice_group: "cam" },          // 75,000
    ],
    concessions: [
      {
        concession_type: "rent_free",
        start_date: "2026-11-01",
        end_date: "2026-11-30",
        concession_value: 100,
      },
    ],
  });
  // Rent Concession Deducted = 500,000 -> Base Rent effectively ₹0
  // CAM = 75,000
  // Subtotal = 75,000
  // GST 18% on CAM = 13,500
  // Gross Total = 88,500
  assert("S5.1 Concession Amount Deducted", s5.concession_amount, 500000);
  assert("S5.2 CAM Payable", s5.cam_charges, 75000);
  assert("S5.3 Net Subtotal", s5.subtotal, 75000);
  assert("S5.4 GST on Billable CAM", s5.gst_amount, 13500);
  assert("S5.5 Net Gross Total", s5.gross_total, 88500);

  // -------------------------------------------------------------------------
  // SCENARIO 6: Indian Tax & Settlement Protocol (Sec 194-I TDS 10% + Deposit Offset)
  // Formula F-24 & F-25: Net Receivable = Gross - TDS - Deposit Adjustment
  // -------------------------------------------------------------------------
  console.log("\nScenario 6: TDS Deduction (10% Sec 194-I) & Deposit Offset (F-24 & F-25)");
  const s6 = calculateBilling({
    billing_month: "2026-11",
    billing_model: "area",
    leased_area_sqft: 2000,
    charges: [
      { component: "base_rent", calc_basis: "per_sqft", rate: 100, invoice_group: "rent" }, // 200,000
    ],
    tds_rate_percent: 10.0,
    deposit_adjustment_inr: 50000,
  });
  // Rent: 200,000
  // Subtotal: 200,000
  // GST 18%: 36,000
  // Gross Total: 236,000
  // TDS 10% on Subtotal: 20,000
  // Deposit Adjustment: 50,000
  // Net Receivable: 236,000 - 20,000 - 50,000 = 166,000
  assert("S6.1 Gross Invoice Total", s6.gross_total, 236000);
  assert("S6.2 TDS Deducted (10%)", s6.tds_deducted, 20000);
  assert("S6.3 Deposit Adjustment Applied", s6.deposit_adjustment, 50000);
  assert("S6.4 Net Cash Receivable", s6.net_receivable, 166000);

  // -------------------------------------------------------------------------
  // SCENARIO 7: Flex / Coworking Desks (Seat-Based Billing: F-16)
  // 50 Dedicated Desks @ ₹12,000/desk/month
  // -------------------------------------------------------------------------
  console.log("\nScenario 7: Flex / Coworking Seat-Based Billing (Formula F-16)");
  const s7 = calculateBilling({
    billing_month: "2026-11",
    billing_model: "seats",
    number_of_seats: 50,
    charges: [
      { component: "dedicated_desk", calc_basis: "per_seat", rate: 12000, invoice_group: "rent" },
    ],
  });
  // 50 * 12,000 = 600,000
  // GST 18% = 108,000
  // Gross Total = 708,000
  assert("S7.1 Seat Base Rent", s7.base_rent, 600000);
  assert("S7.2 GST 18%", s7.gst_amount, 108000);
  assert("S7.3 Gross Total", s7.gross_total, 708000);

  console.log("\n=====================================================================");
  console.log(`   AUDIT SUMMARY: ${passedTests} / ${totalTests} CHECKS PASSED EMPIRICALLY`);
  console.log("=====================================================================\n");

  return { passed: passedTests === totalTests, passedTests, totalTests };
}

runFullBillingVerification();
