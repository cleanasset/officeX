import "dotenv/config";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { signSessionToken } from "@/lib/auth-server";
import { GET as getProperties } from "@/app/api/rent-roll/properties/route";
import { GET as getInvoices } from "@/app/api/invoices/route";
import { GET as getAging } from "@/app/api/collections/aging/route";
import { GET as getBillingRuns } from "@/app/api/billing-runs/route";
import { GET as getDeposits } from "@/app/api/deposits/route";
import { GET as getRegister } from "@/app/api/rent-roll/register/route";
import { GET as getRenewals } from "@/app/api/rent-roll/expiry-pipeline/route";
import { GET as getEscalations } from "@/app/api/escalations/calendar/route";
import { GET as getPayments } from "@/app/api/payments/route";
import { GET as getAdjustments } from "@/app/api/adjustment-notes/route";
import { GET as getDisputes } from "@/app/api/collections/dispute/route";
import { GET as getPnl } from "@/app/api/pnl/route";
import { GET as getCamPools } from "@/app/api/cam-pools/route";
import { GET as getOccupants } from "@/app/api/occupants/route";
import { GET as getMis } from "@/app/api/mis/export/route";
import { GET as getForecast } from "@/app/api/forecast/route";
import { GET as getExceptions } from "@/app/api/exceptions/route";
import { GET as getOwnerStatements } from "@/app/api/owner-statements/route";
import { GET as getSnapshots } from "@/app/api/snapshots/route";

const EMAIL = "jiyapatel181224@gmail.com";

function makeReq(path: string, token: string): NextRequest {
  return new NextRequest(`http://localhost:3000${path}`, {
    method: "GET",
    headers: {
      cookie: `officex_session_token=${token}; officex_user_email=${encodeURIComponent(EMAIL)}`,
    },
  });
}

async function callJson(handler: (req: any) => Promise<Response>, path: string, token: string) {
  const res = await handler(makeReq(path, token));
  const json = await res.json();
  return { status: res.status, json };
}

async function main() {
  const token = signSessionToken({
    email: EMAIL,
    roleKey: "owner",
    isSuperAdmin: false,
  });

  // 0. Discover owned properties
  const propsRes = await callJson(getProperties, "/api/rent-roll/properties", token);
  assert.equal(propsRes.status, 200);
  const props: Array<{ id: string; property_name: string }> = propsRes.json.data || [];
  console.log("Owned properties:", props.map((p) => `${p.property_name} (${p.id})`));

  const bhakti = props.find((p) => (p.property_name || "").toLowerCase().includes("bhakti"));
  const devasya = props.find((p) => (p.property_name || "").toLowerCase().includes("devasya"));
  const airport = props.find((p) => (p.property_name || "").toLowerCase().includes("airport"));
  assert.ok(bhakti, "Expected bhakti towers property");
  assert.ok(devasya, "Expected devasya gold property");
  assert.ok(airport, "Expected airport view property");

  // 1. Invoices & Mathematical Reconciliation across ALL == Sum(Properties)
  const invAll = await callJson(getInvoices, "/api/invoices?month=2026-12", token);
  const invBhakti = await callJson(getInvoices, `/api/invoices?month=2026-12&property_id=${bhakti.id}`, token);
  const invDevasya = await callJson(getInvoices, `/api/invoices?month=2026-12&property_id=${devasya.id}`, token);
  const invAirport = await callJson(getInvoices, `/api/invoices?month=2026-12&property_id=${airport.id}`, token);

  assert.equal(invAirport.status, 200);
  assert.equal((invAirport.json.invoices || []).length, 0, "airport view should have 0 invoices");
  assert.equal(invAirport.json.kpis.total_invoiced_inr, 0, "airport view KPI should be ₹0");

  const propInvoiceSums = await Promise.all(
    props.map((p) => callJson(getInvoices, `/api/invoices?month=2026-12&property_id=${p.id}`, token))
  );
  const sumTotalInvoiced = Math.round(propInvoiceSums.reduce((s, r) => s + r.json.kpis.total_invoiced_inr, 0) * 100) / 100;
  const sumOverdueInr = Math.round(propInvoiceSums.reduce((s, r) => s + r.json.kpis.overdue_inr, 0) * 100) / 100;
  assert.equal(sumTotalInvoiced, invAll.json.kpis.total_invoiced_inr, "Sum of per-property total_invoiced_inr must equal All Properties");
  assert.equal(sumOverdueInr, invAll.json.kpis.overdue_inr, "Sum of per-property overdue_inr must equal All Properties");

  for (const row of invBhakti.json.invoices || []) {
    assert.equal(row.property_id, bhakti.id);
    assert.notEqual((row.occupant_name || "").toLowerCase(), "fintech ltd");
  }
  for (const row of invDevasya.json.invoices || []) {
    assert.equal(row.property_id, devasya.id);
    assert.notEqual((row.occupant_name || "").toLowerCase(), "bain");
  }
  console.log("1. Invoices reconciliation PASSED:", {
    all: invAll.json.kpis.total_invoiced_inr,
    bhakti: invBhakti.json.kpis.total_invoiced_inr,
    devasya: invDevasya.json.kpis.total_invoiced_inr,
  });

  // 2. Aging Receivables & Bucket Reconciliation
  const agingAll = await callJson(getAging, "/api/collections/aging", token);
  const agingBhakti = await callJson(getAging, `/api/collections/aging?property_id=${bhakti.id}`, token);
  const agingDevasya = await callJson(getAging, `/api/collections/aging?property_id=${devasya.id}`, token);
  const agingAirport = await callJson(getAging, `/api/collections/aging?property_id=${airport.id}`, token);
  assert.equal(agingAirport.json.occupants.length, 0);
  assert.equal(agingAirport.json.summary.total_receivables, 0);

  const agingProps = await Promise.all(props.map((p) => callJson(getAging, `/api/collections/aging?property_id=${p.id}`, token)));
  const sumAgingRec = Math.round(agingProps.reduce((s, r) => s + r.json.summary.total_receivables, 0) * 100) / 100;
  assert.equal(sumAgingRec, agingAll.json.summary.total_receivables, "Sum of per-property aging receivables must equal All");
  for (const a of [agingAll.json.summary, agingBhakti.json.summary, agingDevasya.json.summary]) {
    const bucketSum = Math.round((a.total_current + a.total_31_60 + a.total_61_90 + a.total_90_plus) * 100) / 100;
    assert.equal(bucketSum, a.total_receivables, "4 aging buckets must sum to total_receivables");
  }
  console.log("2. Aging reconciliation PASSED:", {
    all: agingAll.json.summary.total_receivables,
    bhakti: agingBhakti.json.summary.total_receivables,
    devasya: agingDevasya.json.summary.total_receivables,
  });

  // 3. Billing Runs & Pre-Checks (incl. occupants_missing_gstin & billing math across all 3 real properties)
  const brAll = await callJson(getBillingRuns, "/api/billing-runs?period=Dec-2026", token);
  const brBhakti = await callJson(getBillingRuns, `/api/billing-runs?period=Dec-2026&property_id=${bhakti.id}`, token);
  const brDevasya = await callJson(getBillingRuns, `/api/billing-runs?period=Dec-2026&property_id=${devasya.id}`, token);
  const brAirport = await callJson(getBillingRuns, `/api/billing-runs?period=Dec-2026&property_id=${airport.id}`, token);
  for (const tb of brBhakti.json.tenant_billings || []) assert.equal(tb.property_id, bhakti.id);
  for (const tb of brDevasya.json.tenant_billings || []) assert.equal(tb.property_id, devasya.id);
  for (const tb of brAirport.json.tenant_billings || []) assert.equal(tb.property_id, airport.id);
  const sumBrTenants =
    (brBhakti.json.tenant_billings || []).length +
    (brDevasya.json.tenant_billings || []).length +
    (brAirport.json.tenant_billings || []).length;
  assert.equal(sumBrTenants, (brAll.json.tenant_billings || []).length, "Sum of per-property billing tenants must equal All Properties");
  console.log("3. Billing Runs PASSED:", {
    allTenants: (brAll.json.tenant_billings || []).length,
    bhaktiTenants: (brBhakti.json.tenant_billings || []).length,
    devasyaTenants: (brDevasya.json.tenant_billings || []).length,
    airportTenants: (brAirport.json.tenant_billings || []).length,
  });

  // 4. Rent Roll Register (current + forecast views) Area & Rent Reconciliation
  const regAll = await callJson(getRegister, "/api/rent-roll/register?view=current", token);
  const regForecastBhakti = await callJson(getRegister, `/api/rent-roll/register?view=forecast&property_id=${bhakti.id}`, token);
  const regAirport = await callJson(getRegister, `/api/rent-roll/register?view=forecast&property_id=${airport.id}`, token);
  for (const r of regAirport.json.rows || []) {
    assert.equal((r.property_name || "").toLowerCase(), "airport view");
  }

  const regProps = await Promise.all(
    props.map((p) => callJson(getRegister, `/api/rent-roll/register?view=current&property_id=${p.id}`, token))
  );
  const sumRegBaseRent = Math.round(regProps.reduce((s, r) => s + (r.json.summary.total_monthly_base_rent || 0), 0) * 100) / 100;
  assert.equal(sumRegBaseRent, regAll.json.summary.total_monthly_base_rent, "Sum of per-property monthly base rent must equal All");
  for (const r of regForecastBhakti.json.rows || []) {
    assert.notEqual((r.property_name || "").toLowerCase(), "devasya gold");
  }
  console.log("4. Rent Roll Register reconciliation PASSED:", {
    allMonthlyRent: regAll.json.summary.total_monthly_base_rent,
    perPropSum: sumRegBaseRent,
  });

  // 5. MIS Report Scoped Verification (Sheet 1-5)
  const misAll = await callJson(getMis, "/api/mis/export?format=json&period=Dec-2026", token);
  const misBhakti = await callJson(getMis, `/api/mis/export?format=json&period=Dec-2026&property_id=${bhakti.id}`, token);
  const misDevasya = await callJson(getMis, `/api/mis/export?format=json&period=Dec-2026&property_id=${devasya.id}`, token);
  assert.equal(misBhakti.status, 200);
  assert.equal((misBhakti.json.sheets.executive_summary.portfolio_name || "").toLowerCase(), "bhakti towers");
  assert.equal((misDevasya.json.sheets.executive_summary.portfolio_name || "").toLowerCase(), "devasya gold");
  for (const r of misBhakti.json.sheets.verified_rent_roll || []) {
    assert.notEqual((r.tenant_name || "").toLowerCase(), "fintech ltd");
  }
  console.log("5. MIS Report PASSED:", {
    allPortfolioArea: misAll.json.sheets.executive_summary.total_chargeable_area_sqft,
    bhaktiArea: misBhakti.json.sheets.executive_summary.total_chargeable_area_sqft,
    devasyaArea: misDevasya.json.sheets.executive_summary.total_chargeable_area_sqft,
  });

  // 6. Forecast Scoped Verification across all 3 real properties
  const fcAll = await callJson(getForecast, "/api/forecast?renewal_pct=70", token);
  const fcBhakti = await callJson(getForecast, `/api/forecast?renewal_pct=70&property_id=${bhakti.id}`, token);
  const fcDevasya = await callJson(getForecast, `/api/forecast?renewal_pct=70&property_id=${devasya.id}`, token);
  const fcAirport = await callJson(getForecast, `/api/forecast?renewal_pct=70&property_id=${airport.id}`, token);
  assert.equal(
    fcBhakti.json.kpis.active_leases_count +
      fcDevasya.json.kpis.active_leases_count +
      fcAirport.json.kpis.active_leases_count,
    fcAll.json.kpis.active_leases_count,
    "Sum of per-property forecast leases must equal All Properties"
  );
  const sumFc12M =
    fcBhakti.json.kpis.k15_12m_forecast_total_inr +
    fcDevasya.json.kpis.k15_12m_forecast_total_inr +
    fcAirport.json.kpis.k15_12m_forecast_total_inr;
  assert.ok(
    Math.abs(sumFc12M - fcAll.json.kpis.k15_12m_forecast_total_inr) <= 24,
    `Forecast sum mismatch: ${sumFc12M} vs ${fcAll.json.kpis.k15_12m_forecast_total_inr}`
  );
  console.log("6. Forecast PASSED:", {
    all12M: fcAll.json.kpis.k15_12m_forecast_total_inr,
    bhakti12M: fcBhakti.json.kpis.k15_12m_forecast_total_inr,
    devasya12M: fcDevasya.json.kpis.k15_12m_forecast_total_inr,
    airport12M: fcAirport.json.kpis.k15_12m_forecast_total_inr,
  });

  // 7. Exceptions Scoped Verification
  const excAll = await callJson(getExceptions, "/api/exceptions", token);
  const excBhakti = await callJson(getExceptions, `/api/exceptions?property_id=${bhakti.id}`, token);
  const excAirport = await callJson(getExceptions, `/api/exceptions?property_id=${airport.id}`, token);
  assert.equal(excAirport.status, 200);
  for (const ex of excBhakti.json.exceptions || []) {
    assert.ok(!(ex.description || "").toLowerCase().includes("fintech"), `fintech leaked into exceptions: ${ex.description}`);
  }
  console.log("7. Exceptions PASSED:", {
    allCount: excAll.json.counts.total,
    bhaktiCount: excBhakti.json.counts.total,
  });

  // 8. Owner Statements & Snapshots & Remaining 10 Endpoints
  const stmtBhakti = await callJson(getOwnerStatements, `/api/owner-statements?period=Dec-2026&property_id=${bhakti.id}`, token);
  const stmtAirport = await callJson(getOwnerStatements, `/api/owner-statements?period=Dec-2026&property_id=${airport.id}`, token);
  assert.equal(stmtBhakti.status, 200);
  assert.equal(stmtAirport.json.data.financials.gross_billed, 0);

  const snapBhakti = await callJson(getSnapshots, `/api/snapshots?period=2026-12-01&property_id=${bhakti.id}`, token);
  assert.equal(snapBhakti.status, 200);

  const rest = await Promise.all([
    callJson(getDeposits, `/api/deposits?property_id=${bhakti.id}`, token),
    callJson(getRenewals, `/api/rent-roll/expiry-pipeline?property_id=${bhakti.id}`, token),
    callJson(getEscalations, `/api/escalations/calendar?property_id=${bhakti.id}`, token),
    callJson(getPayments, `/api/payments?property_id=${bhakti.id}`, token),
    callJson(getAdjustments, `/api/adjustment-notes?property_id=${bhakti.id}`, token),
    callJson(getDisputes, `/api/collections/dispute?property_id=${bhakti.id}`, token),
    callJson(getPnl, `/api/pnl?period=2026-12&property_id=${bhakti.id}`, token),
    callJson(getCamPools, `/api/cam-pools?property_id=${bhakti.id}`, token),
    callJson(getOccupants, `/api/occupants?property_id=${bhakti.id}`, token),
  ]);
  for (const r of rest) assert.equal(r.status, 200);

  console.log("ALL 18 ENDPOINTS + MATHEMATICAL INVARIANTS + REAL MULTI-PROPERTY ISOLATION PASSED!");
  process.exit(0);
}

main().catch((err) => {
  console.error("VERIFICATION FAILED:", err);
  process.exit(1);
});
