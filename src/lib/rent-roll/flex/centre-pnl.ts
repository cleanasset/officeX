import { db } from "@/db";
import {
  contract,
  space,
  building,
  property,
  contract_space,
  contract_charge,
  occupant,
} from "@/db/rent-roll-schema";
import { expenses } from "@/db/schema";
import { eq, and, sql, desc, inArray } from "drizzle-orm";

export interface CentrePnLResult {
  property_id: string;
  property_name: string;
  property_code: string;
  total_seats: number;
  occupied_seats: number;
  vacant_seats: number;
  seat_occupancy_pct: number;
  revenue: {
    seat_billing_revenue_inr: number;
    ancillary_revenue_inr: number;
    total_flex_revenue_inr: number;
  };
  costs: {
    head_lease_cost_inr: number;
    operating_expenses_inr: number;
    total_cost_inr: number;
  };
  net_operating_income_inr: number;
  profit_margin_pct: number;
  rev_per_occupied_seat_inr: number;
  break_even_occupancy_pct: number;
  contracts: {
    receivable_count: number;
    head_lease_payable_count: number;
  };
}

export async function calculateCentrePnL(
  orgId: string,
  propertyId?: string,
  period?: string
): Promise<CentrePnLResult[]> {
  const effectivePeriod = period || new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 7);
  const propConditions = [eq(property.org_id, orgId), sql`${property.deleted_at} IS NULL`];
  if (propertyId && propertyId !== "all") {
    propConditions.push(eq(property.id, propertyId));
  }

  const propertiesList = await db.select().from(property).where(and(...propConditions));
  const results: CentrePnLResult[] = [];

  for (const prop of propertiesList) {
    // Resolve spaces & desk capacities belonging strictly to this property
    const propSpaces = await db
      .select({ id: space.id, source_row_id: space.source_row_id })
      .from(space)
      .innerJoin(building, eq(space.building_id, building.id))
      .where(
        and(
          eq(building.property_id, prop.id),
          sql`${building.deleted_at} IS NULL`,
          sql`${space.deleted_at} IS NULL`
        )
      );
    const propSpaceIds = new Set(propSpaces.map((s) => s.id));
    const spaceSeatsTotal = propSpaces.reduce((s, sp) => {
      let ws = 0;
      if (sp.source_row_id && sp.source_row_id.startsWith("{")) {
        try {
          const parsed = JSON.parse(sp.source_row_id);
          ws = Number(parsed.workstations_count || parsed.seats_count || 0) || 0;
        } catch {}
      }
      return s + ws;
    }, 0);
    const totalSeats = Number(prop.total_leasable_seats || 0) || spaceSeatsTotal;

    const orgContracts = await db
      .select()
      .from(contract)
      .where(
        and(
          eq(contract.org_id, orgId),
          sql`${contract.deleted_at} IS NULL`,
          sql`${contract.contract_status} IN ('active', 'notice_served', 'holding_over')`
        )
      );

    // Scope contracts to THIS property via space_id or metadata property_id
    const propContracts = orgContracts.filter((c) => {
      if (c.space_id && propSpaceIds.has(c.space_id)) return true;
      if (c.source_row_id && c.source_row_id.startsWith("{")) {
        try {
          const meta = JSON.parse(c.source_row_id);
          if (meta.property_id === prop.id) return true;
        } catch {}
      }
      return false;
    });

    const receivableContracts = propContracts.filter(
      (c) => c.direction !== "payable" && c.contract_type !== "head_lease"
    );
    const payableContracts = propContracts.filter(
      (c) => c.direction === "payable" || c.contract_type === "head_lease"
    );

    let occupiedSeats = 0;
    let seatRevenue = 0;

    for (const c of receivableContracts) {
      const charges = await db
        .select()
        .from(contract_charge)
        .where(and(eq(contract_charge.contract_id, c.id), sql`${contract_charge.deleted_at} IS NULL`));

      let contractSeats = 0;
      let rent = 0;
      for (const ch of charges) {
        if (ch.is_included) continue;
        const rawRate = parseFloat(ch.rate || "0") || 0;
        const rate = ch.rate_period === "year" ? rawRate / 12 : rawRate;
        const basis = (ch.calc_basis || "").toLowerCase();
        const qty = parseFloat(ch.quantity_basis || "1") || 1;
        if (basis === "per_seat" || c.billing_model === "seats") {
          const isRentCharge = (ch.invoice_group || "rent").toLowerCase() === "rent" || (ch.component || "").toLowerCase() === "base_rent";
          if (isRentCharge && basis === "per_seat") {
            contractSeats += qty;
          }
          rent += rate * qty;
        } else if (basis === "fixed" || basis === "lump_sum") {
          rent += rate;
        } else {
          rent += rate * qty;
        }
      }

      occupiedSeats += contractSeats;
      seatRevenue += rent;
    }

    const vacantSeats = Math.max(0, totalSeats - occupiedSeats);
    const occupancyPct = totalSeats > 0 ? Math.round((occupiedSeats / totalSeats) * 1000) / 10 : 0;

    const ancillaryRevenue = 0;
    const totalRevenue = seatRevenue + ancillaryRevenue;

    let headLeaseCost = 0;
    for (const hc of payableContracts) {
      const charges = await db
        .select()
        .from(contract_charge)
        .where(and(eq(contract_charge.contract_id, hc.id), sql`${contract_charge.deleted_at} IS NULL`));
      const payableRent = charges.reduce((sum, ch) => {
        if (ch.is_included) return sum;
        const rawRate = parseFloat(ch.rate || "0") || 0;
        const rate = ch.rate_period === "year" ? rawRate / 12 : rawRate;
        const basis = (ch.calc_basis || "").toLowerCase();
        const qty = basis === "fixed" || basis === "lump_sum" ? 1 : (parseFloat(ch.quantity_basis || "1") || 1);
        return sum + rate * qty;
      }, 0);
      headLeaseCost += payableRent;
    }

    let opex = 0;
    try {
      const expRows = await db
        .select({ amount: expenses.amount, totalAmount: expenses.totalAmount })
        .from(expenses)
        .where(
          and(
            eq(expenses.orgId, orgId),
            eq(expenses.propertyId, prop.id),
            sql`to_char(${expenses.expenseDate}, 'YYYY-MM') = ${effectivePeriod}`
          )
        );
      opex = Math.round(
        expRows.reduce((s, e) => s + (parseFloat(String(e.amount || e.totalAmount || 0)) || 0), 0) * 100
      ) / 100;
    } catch {}
    const totalCost = headLeaseCost + opex;

    const noi = totalRevenue - totalCost;
    const marginPct = totalRevenue > 0 ? Math.round((noi / totalRevenue) * 1000) / 10 : 0;
    const revPerOccupiedExact = occupiedSeats > 0 ? totalRevenue / occupiedSeats : 0;
    const revPerOccupiedSeat = Math.round(revPerOccupiedExact);
    const breakEvenPct =
      revPerOccupiedExact * totalSeats > 0
        ? Math.round((totalCost / (revPerOccupiedExact * totalSeats)) * 1000) / 10
        : 0;

    results.push({
      property_id: prop.id,
      property_name: prop.property_name,
      property_code: prop.property_code,
      total_seats: totalSeats,
      occupied_seats: occupiedSeats,
      vacant_seats: vacantSeats,
      seat_occupancy_pct: occupancyPct,
      revenue: {
        seat_billing_revenue_inr: Math.round(seatRevenue * 100) / 100,
        ancillary_revenue_inr: ancillaryRevenue,
        total_flex_revenue_inr: Math.round(totalRevenue * 100) / 100,
      },
      costs: {
        head_lease_cost_inr: Math.round(headLeaseCost * 100) / 100,
        operating_expenses_inr: opex,
        total_cost_inr: Math.round(totalCost * 100) / 100,
      },
      net_operating_income_inr: Math.round(noi * 100) / 100,
      profit_margin_pct: marginPct,
      rev_per_occupied_seat_inr: revPerOccupiedSeat,
      break_even_occupancy_pct: breakEvenPct,
      contracts: {
        receivable_count: receivableContracts.length,
        head_lease_payable_count: payableContracts.length,
      },
    });
  }

  return results;
}
