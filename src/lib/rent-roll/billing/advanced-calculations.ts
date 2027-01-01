/**
 * Pure, DB-free calculation helpers for Rent Roll Advanced Features (Phases 2–6).
 * Strictly aligned with OfficeX Rent Roll V2.1 spec (F-01..F-25, §13.5, §13.7, §13.8).
 * Zero hardcoded sample/demo values — all numbers come from caller inputs.
 */

export function round2(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export function round1(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round((val + Number.EPSILON) * 10) / 10;
}

export type AssetClass = "office" | "retail" | "industrial" | "flex" | "parking" | "common";

export function deriveAssetClass(spaceType?: string | null, explicit?: string | null): AssetClass {
  const e = String(explicit || "").trim().toLowerCase();
  if (e === "office" || e === "retail" || e === "industrial" || e === "flex" || e === "parking" || e === "common") {
    return e;
  }
  const s = String(spaceType || "").trim().toLowerCase();
  if (["shop", "kiosk", "atm", "ad_space", "anchor", "food_court"].includes(s)) return "retail";
  if (["shed", "warehouse", "open_land"].includes(s)) return "industrial";
  if (["cabin", "desk", "meeting_room"].includes(s)) return "flex";
  if (s === "parking") return "parking";
  return "office";
}

export interface AssetClassSummaryRow {
  asset_class: AssetClass;
  units_count: number;
  occupied_units: number;
  vacant_units: number;
  total_area_sqft: number;
  occupied_area_sqft: number;
  vacant_area_sqft: number;
  occupancy_pct: number;
  monthly_base_rent_inr: number;
}

export function computeAssetClassBreakdown(
  items: Array<{
    asset_class?: string | null;
    space_type?: string | null;
    area_sqft: number;
    is_occupied: boolean;
    monthly_base_rent: number;
  }>
): AssetClassSummaryRow[] {
  const map = new Map<AssetClass, AssetClassSummaryRow>();
  for (const item of items) {
    const cls = deriveAssetClass(item.space_type, item.asset_class);
    let row = map.get(cls);
    if (!row) {
      row = {
        asset_class: cls,
        units_count: 0,
        occupied_units: 0,
        vacant_units: 0,
        total_area_sqft: 0,
        occupied_area_sqft: 0,
        vacant_area_sqft: 0,
        occupancy_pct: 0,
        monthly_base_rent_inr: 0,
      };
      map.set(cls, row);
    }
    const area = Math.max(0, Number(item.area_sqft) || 0);
    row.units_count++;
    row.total_area_sqft = round2(row.total_area_sqft + area);
    if (item.is_occupied) {
      row.occupied_units++;
      row.occupied_area_sqft = round2(row.occupied_area_sqft + area);
      row.monthly_base_rent_inr = round2(row.monthly_base_rent_inr + Math.max(0, Number(item.monthly_base_rent) || 0));
    } else {
      row.vacant_units++;
      row.vacant_area_sqft = round2(row.vacant_area_sqft + area);
    }
  }
  return Array.from(map.values())
    .map((r) => ({
      ...r,
      occupancy_pct: r.total_area_sqft > 0 ? round1((r.occupied_area_sqft / r.total_area_sqft) * 100) : 0,
    }))
    .sort((a, b) => b.total_area_sqft - a.total_area_sqft);
}

/**
 * Phase 4: Joint ownership / SPV split for Owner Statements (F-20 / F-21)
 * Guarantees Σ owner shares === exact total (assigns any 0.01 paise rounding residual to the last owner).
 */
export interface CoOwnerShareInput {
  id: string;
  owner_name: string;
  owner_email?: string | null;
  owner_pan?: string | null;
  ownership_pct: number;
  is_primary?: boolean;
}

export interface CoOwnerStatementSplit {
  id: string;
  owner_name: string;
  owner_email?: string | null;
  owner_pan?: string | null;
  ownership_pct: number;
  gross_billed: number;
  total_collected: number;
  operator_management_fee: number;
  gst_on_management_fee: number;
  reimbursable_expenses: number;
  net_remittance: number;
}

export function computeCoOwnerSplit(
  financials: {
    gross_billed: number;
    total_collected: number;
    operator_management_fee: number;
    gst_on_management_fee: number;
    reimbursable_expenses: number;
    net_remittance: number;
  },
  owners: CoOwnerShareInput[]
): CoOwnerStatementSplit[] {
  if (!owners.length) return [];
  const fields: Array<keyof typeof financials> = [
    "gross_billed",
    "total_collected",
    "operator_management_fee",
    "gst_on_management_fee",
    "reimbursable_expenses",
    "net_remittance",
  ];
  const running: Record<string, number> = {};
  for (const f of fields) running[f] = 0;

  return owners.map((o, idx) => {
    const isLast = idx === owners.length - 1;
    const ratio = (Number(o.ownership_pct) || 0) / 100;
    const allocated: Record<string, number> = {};
    for (const f of fields) {
      const targetTotal = round2(Number(financials[f]) || 0);
      if (isLast && Math.abs(owners.reduce((s, x) => s + (Number(x.ownership_pct) || 0), 0) - 100) < 0.01) {
        allocated[f] = round2(targetTotal - running[f]);
      } else {
        allocated[f] = round2(targetTotal * ratio);
      }
      running[f] = round2(running[f] + allocated[f]);
    }
    return {
      id: o.id,
      owner_name: o.owner_name,
      owner_email: o.owner_email,
      owner_pan: o.owner_pan,
      ownership_pct: Number(o.ownership_pct) || 0,
      gross_billed: allocated.gross_billed,
      total_collected: allocated.total_collected,
      operator_management_fee: allocated.operator_management_fee,
      gst_on_management_fee: allocated.gst_on_management_fee,
      reimbursable_expenses: allocated.reimbursable_expenses,
      net_remittance: allocated.net_remittance,
    };
  });
}

/**
 * Phase 4: Deposit Top-Up Shortfall on Escalation (§13.5)
 */
export function computeDepositShortfall(params: {
  deposit_months: number;
  current_monthly_rent: number;
  deposit_held: number;
}): { required_deposit: number; deposit_held: number; shortfall: number; has_shortfall: boolean } {
  const months = Math.max(0, Number(params.deposit_months) || 0);
  const rent = Math.max(0, Number(params.current_monthly_rent) || 0);
  const held = Math.max(0, Number(params.deposit_held) || 0);
  const required = round2(months * rent);
  const shortfall = round2(Math.max(0, required - held));
  return {
    required_deposit: required,
    deposit_held: round2(held),
    shortfall,
    has_shortfall: shortfall > 0.01,
  };
}

/**
 * Phase 4: Security Deposit Interest (simple annual or annual compounding)
 */
export function computeDepositInterest(params: {
  principal: number;
  annual_rate_pct: number;
  days: number;
  compounding?: "none" | "simple_annual" | "compound_annual" | string;
}): number {
  const p = Math.max(0, Number(params.principal) || 0);
  const r = Math.max(0, Number(params.annual_rate_pct) || 0) / 100;
  const d = Math.max(0, Number(params.days) || 0);
  const mode = params.compounding || "none";
  if (mode === "none" || p === 0 || r === 0 || d === 0) return 0;
  if (mode === "compound_annual") {
    const years = d / 365;
    return round2(p * (Math.pow(1 + r, years) - 1));
  }
  return round2(p * r * (d / 365));
}

/**
 * Phase 5: Retail Turnover / Minimum Guarantee Rent
 */
export type TurnoverMode = "pure_pct" | "higher_of_mg_or_pct" | "mg_plus_over_breakpoint";

export function computeTurnoverRent(params: {
  turnover_mode: TurnoverMode | string;
  net_sales: number;
  mg_amount?: number;
  turnover_pct: number;
  sales_breakpoint?: number;
  sales_approved?: boolean;
}): {
  billable_rent: number;
  turnover_component: number;
  mg_component: number;
  is_provisional_mg: boolean;
} {
  const mode = (params.turnover_mode || "higher_of_mg_or_pct") as TurnoverMode;
  const mg = round2(Math.max(0, Number(params.mg_amount) || 0));
  const pct = Math.max(0, Number(params.turnover_pct) || 0) / 100;
  const breakpoint = round2(Math.max(0, Number(params.sales_breakpoint) || 0));
  const sales = round2(Math.max(0, Number(params.net_sales) || 0));

  // If sales declaration is not yet submitted/approved, bill MG provisionally (no stall!)
  if (params.sales_approved === false) {
    return {
      billable_rent: mg,
      turnover_component: 0,
      mg_component: mg,
      is_provisional_mg: true,
    };
  }

  if (mode === "pure_pct") {
    const rev = round2(sales * pct);
    return { billable_rent: rev, turnover_component: rev, mg_component: 0, is_provisional_mg: false };
  }
  if (mode === "mg_plus_over_breakpoint") {
    const excess = Math.max(0, sales - breakpoint);
    const overage = round2(excess * pct);
    return {
      billable_rent: round2(mg + overage),
      turnover_component: overage,
      mg_component: mg,
      is_provisional_mg: false,
    };
  }
  // higher_of_mg_or_pct (standard Indian mall lease)
  const pctAmt = round2(sales * pct);
  if (pctAmt >= mg) {
    return { billable_rent: pctAmt, turnover_component: pctAmt, mg_component: mg, is_provisional_mg: false };
  }
  return { billable_rent: mg, turnover_component: pctAmt, mg_component: mg, is_provisional_mg: false };
}

/**
 * Phase 6: Flex / Co-Working Seat Billing (F-03..F-07, F-10 proration, meeting room overage)
 */
export function computeFlexSeatBilling(params: {
  billing_basis: "contracted" | "occupied" | "minimum" | "hybrid" | string;
  contracted_seats?: number;
  minimum_seats?: number;
  occupied_seats?: number;
  seat_rate: number;
  base_package_amount?: number;
  booked_meeting_hours?: number;
  included_meeting_hours?: number;
  meeting_room_hourly_rate?: number;
  days_occupied?: number;
  days_in_period?: number;
}): {
  billable_seats: number;
  seat_amount: number;
  proration_factor: number;
  prorated_seat_amount: number;
  meeting_room_overage_hours: number;
  meeting_room_overage_amount: number;
  total_amount: number;
} {
  const basis = (params.billing_basis || "contracted").toLowerCase();
  const contracted = Math.max(0, Number(params.contracted_seats) || 0);
  const minimum = Math.max(0, Number(params.minimum_seats) || 0);
  const occupied = Math.max(0, Number(params.occupied_seats) || 0);
  const rate = Math.max(0, Number(params.seat_rate) || 0);
  const basePkg = Math.max(0, Number(params.base_package_amount) || 0);

  let billableSeats = 0;
  let seatAmount = 0;
  if (basis === "occupied") {
    billableSeats = occupied;
    seatAmount = round2(billableSeats * rate);
  } else if (basis === "minimum") {
    billableSeats = Math.max(occupied, minimum);
    seatAmount = round2(billableSeats * rate);
  } else if (basis === "hybrid") {
    const extraSeats = Math.max(0, (occupied || contracted) - minimum);
    billableSeats = minimum + extraSeats;
    seatAmount = round2(basePkg + extraSeats * rate);
  } else {
    billableSeats = contracted;
    seatAmount = round2(billableSeats * rate);
  }

  const totalDays = Number(params.days_in_period) || 0;
  const occDays = Number(params.days_occupied) || 0;
  const prorationFactor =
    totalDays > 0 && occDays > 0 && occDays < totalDays ? occDays / totalDays : totalDays > 0 && occDays === 0 && params.days_occupied !== undefined ? 0 : 1;
  const proratedSeatAmount = round2(seatAmount * prorationFactor);

  const bookedHrs = Math.max(0, Number(params.booked_meeting_hours) || 0);
  const includedHrs = Math.max(0, Number(params.included_meeting_hours) || 0);
  const hrRate = Math.max(0, Number(params.meeting_room_hourly_rate) || 0);
  const overageHrs = round2(Math.max(0, bookedHrs - includedHrs));
  const overageAmt = round2(overageHrs * hrRate);

  return {
    billable_seats: billableSeats,
    seat_amount: seatAmount,
    proration_factor: Math.round(prorationFactor * 10000) / 10000,
    prorated_seat_amount: proratedSeatAmount,
    meeting_room_overage_hours: overageHrs,
    meeting_room_overage_amount: overageAmt,
    total_amount: round2(proratedSeatAmount + overageAmt),
  };
}

/**
 * Phase 2 & 6: Centre P&L Contribution (F-23) & Break-Even Occupancy (F-24)
 */
export function computeCentreContributionAndBreakEven(params: {
  total_member_revenue: number;
  head_lease_rent_payable: number;
  cam_payable: number;
  centre_opex: number;
  occupied_seats: number;
  seat_capacity: number;
}): {
  total_costs: number;
  centre_contribution: number;
  contribution_margin_pct: number;
  seat_occupancy_pct: number;
  rev_per_occupied_seat_inr: number;
  break_even_occupancy_pct: number;
} {
  const rev = round2(Math.max(0, Number(params.total_member_revenue) || 0));
  const costs = round2(
    Math.max(0, Number(params.head_lease_rent_payable) || 0) +
      Math.max(0, Number(params.cam_payable) || 0) +
      Math.max(0, Number(params.centre_opex) || 0)
  );
  const contribution = round2(rev - costs);
  const marginPct = rev > 0 ? round1((contribution / rev) * 100) : 0;
  const occ = Math.max(0, Number(params.occupied_seats) || 0);
  const cap = Math.max(0, Number(params.seat_capacity) || 0);
  const occPct = cap > 0 ? round1((occ / cap) * 100) : 0;
  const revPerOccExact = occ > 0 ? rev / occ : 0;
  const breakEvenPct = revPerOccExact * cap > 0 ? round1((costs / (revPerOccExact * cap)) * 100) : 0;

  return {
    total_costs: costs,
    centre_contribution: contribution,
    contribution_margin_pct: marginPct,
    seat_occupancy_pct: occPct,
    rev_per_occupied_seat_inr: Math.round(revPerOccExact),
    break_even_occupancy_pct: breakEvenPct,
  };
}
