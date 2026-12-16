import { NextResponse } from "next/server";
import { db } from "@/db";
import { invoice, expenses, property, camPools, camPoolCosts, contract, space, building } from "@/db/schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { addMonthsYmd, getTodayYmdIst } from "@/lib/rent-roll/billing/lease-financial-engine";
import { sql, eq, and, or } from "drizzle-orm";

export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (["occupant", "tenant", "property_manager", "facility_manager", "leasing_manager"].includes(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Owner/Finance role required for Portfolio P&L" }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const propertyId = searchParams.get("property_id");
    const todayIst = getTodayYmdIst();
    const rawPeriod = searchParams.get("period") || todayIst.slice(0, 7); // e.g. "2026-10" or "Dec-2026"
    const normalizePeriodYm = (p: string): string => {
      if (/^\d{4}-\d{2}/.test(p.trim())) return p.trim().slice(0, 7);
      const mNames = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
      const tokens = p.toLowerCase().replace(/[^a-z0-9]/g, " ").trim().split(/\s+/);
      let y = todayIst.slice(0, 4);
      let m = todayIst.slice(5, 7);
      for (const t of tokens) {
        if (/^\d{4}$/.test(t)) y = t;
        const idx = mNames.indexOf(t.slice(0, 3));
        if (idx >= 0) m = String(idx + 1).padStart(2, "0");
      }
      return `${y}-${m}`;
    };
    const period = normalizePeriodYm(rawPeriod);

    // 1. Resolve real property details strictly scoped to auth.orgId
    let propertyName = "All Portfolio Properties";
    if (propertyId && propertyId !== "all") {
      try {
        const propRec = await db
          .select({ name: property.property_name })
          .from(property)
          .where(and(eq(property.id, propertyId), eq(property.org_id, auth.orgId)))
          .limit(1);
        if (propRec.length > 0 && propRec[0].name) {
          propertyName = propRec[0].name;
        }
      } catch (e) {}
    } else {
      try {
        const firstProp = await db
          .select({ name: property.property_name })
          .from(property)
          .where(eq(property.org_id, auth.orgId))
          .limit(1);
        if (firstProp.length > 0 && firstProp[0].name) {
          propertyName = firstProp[0].name;
        }
      } catch (e) {}
    }

    // 2. Query real issued invoices (exclude draft/cancelled/void and payable head-leases)
    const invoiceConditions = [
      sql`${invoice.status} IN ('issued', 'partially_paid', 'paid', 'overdue')`,
      sql`(${contract.id} IS NULL OR COALESCE(${contract.direction}::text, 'receivable') != 'payable')`,
    ];
    if (auth.orgId) {
      invoiceConditions.push(eq(invoice.org_id, auth.orgId));
    }
    if (propertyId && propertyId !== "all") {
      invoiceConditions.push(
        or(eq(invoice.property_id, propertyId), eq(building.property_id, propertyId))!
      );
    }

    const invoices = await db
      .select({
        id: invoice.id,
        invoiceDate: invoice.invoice_date,
        periodStart: invoice.period_start,
        baseRent: invoice.base_rent,
        camCharges: invoice.cam_charges,
        utilityCharges: invoice.utility_charges,
        subtotal: invoice.subtotal,
        grossTotal: invoice.gross_total,
      })
      .from(invoice)
      .leftJoin(contract, eq(invoice.contract_id, contract.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .where(and(...invoiceConditions));

    let rentRevenue = 0;
    let camRevenue = 0;
    let utilityRevenue = 0;
    let subtotalSum = 0;

    invoices.forEach((inv) => {
      const invYm = String(inv.periodStart || inv.invoiceDate || "").slice(0, 7);
      if (invYm && invYm !== period) return;
      const base = parseFloat(String(inv.baseRent || "0"));
      const cam = parseFloat(String(inv.camCharges || "0"));
      const util = parseFloat(String(inv.utilityCharges || "0"));
      const sub = parseFloat(String(inv.subtotal || "0"));

      rentRevenue += base;
      camRevenue += cam;
      utilityRevenue += util;
      subtotalSum += sub;
    });

    const otherRevenue = Math.max(0, subtotalSum - (rentRevenue + camRevenue + utilityRevenue));
    const totalRevenue = rentRevenue + camRevenue + utilityRevenue + otherRevenue;

    // 3. Query real operating expenses from expenses table and cam_pool_costs
    const expenseConditions: any[] = [];
    if (auth.orgId) {
      expenseConditions.push(eq(expenses.orgId, auth.orgId));
    }
    if (propertyId && propertyId !== "all") {
      expenseConditions.push(eq(expenses.propertyId, propertyId));
    }

    let realExpenses: any[] = [];
    try {
      realExpenses = await db
        .select()
        .from(expenses)
        .where(expenseConditions.length > 0 ? and(...expenseConditions) : sql`1=1`);
    } catch (e) {}

    let realCamCosts: any[] = [];
    try {
      realCamCosts = await db
        .select({
          category: camPoolCosts.category,
          actual_cost: camPoolCosts.actual_cost,
          budget_amount: camPoolCosts.budget_amount,
        })
        .from(camPoolCosts)
        .innerJoin(camPools, eq(camPoolCosts.pool_id, camPools.id))
        .where(
          and(
            eq(camPools.org_id, auth.orgId),
            propertyId && propertyId !== "all" ? eq(camPools.property_id, propertyId) : undefined
          )
        );
    } catch (e) {}

    // Group real expenses for the selected period by category
    const categoryMap = new Map<string, number>();
    realExpenses.forEach((exp) => {
      const expYm = exp.expenseDate ? String(exp.expenseDate).slice(0, 7) : "";
      if (expYm && expYm !== period) return;
      const cat = exp.expenseCategory || exp.description || "General Operations";
      const amt = parseFloat(String(exp.totalAmount || exp.amount || "0"));
      categoryMap.set(cat, (categoryMap.get(cat) || 0) + amt);
    });

    realCamCosts.forEach((cost) => {
      const cat = cost.category || "CAM Facility Maintenance";
      const amt = parseFloat(String(cost.actual_cost || cost.budget_amount || "0"));
      categoryMap.set(cat, (categoryMap.get(cat) || 0) + amt);
    });

    const opexCategories: Array<{ category: string; amount: number; code: string }> = [];
    categoryMap.forEach((amount, category) => {
      const code = `OPEX-${category.slice(0, 3).toUpperCase()}`;
      opexCategories.push({ category, amount: Math.round(amount), code });
    });

    const totalOpex = opexCategories.reduce((sum, c) => sum + c.amount, 0);

    // 4. Formula F-19: Net Operating Income (NOI) and Net Margin %
    const noi = totalRevenue - totalOpex;
    const noiMarginPct = totalRevenue > 0 ? Math.round((noi / totalRevenue) * 1000) / 10 : 0;
    const marginStatus = noiMarginPct >= 65 ? "green" : noiMarginPct >= 60 ? "amber" : "red";

    // 5. Real 12-Month Historical Trend from actual invoices (IST calendar-safe)
    const monthlyMap = new Map<string, { revenue: number; opex: number }>();
    const currentMonthFirst = `${todayIst.slice(0, 7)}-01`;
    for (let i = 11; i >= 0; i--) {
      const mStart = addMonthsYmd(currentMonthFirst, -i);
      monthlyMap.set(mStart.slice(0, 7), { revenue: 0, opex: 0 });
    }

    invoices.forEach((inv) => {
      const dateStr = inv.periodStart || inv.invoiceDate;
      if (dateStr) {
        const key = dateStr.slice(0, 7);
        if (monthlyMap.has(key)) {
          const cur = monthlyMap.get(key)!;
          cur.revenue += parseFloat(String(inv.subtotal || inv.grossTotal || "0"));
        }
      }
    });

    realExpenses.forEach((exp) => {
      if (exp.expenseDate) {
        const key = String(exp.expenseDate).slice(0, 7);
        if (monthlyMap.has(key)) {
          const cur = monthlyMap.get(key)!;
          cur.opex += parseFloat(String(exp.totalAmount || exp.amount || "0"));
        }
      }
    });

    const monthlyTrends = Array.from(monthlyMap.entries()).map(([monthKey, val]) => {
      const [y, m] = monthKey.split("-");
      const d = new Date(parseInt(y), parseInt(m) - 1, 1);
      const label = d.toLocaleString("en-US", { month: "short" }) + "-" + y.slice(2);
      const rev = Math.round(val.revenue);
      const exp = Math.round(val.opex);
      return {
        month: label,
        revenue: rev,
        opex: exp,
        noi: rev - exp,
      };
    });

    return NextResponse.json({
      success: true,
      period,
      property: propertyName,
      revenue: {
        contracted_base_rent: Math.round(rentRevenue),
        cam_recoveries: Math.round(camRevenue),
        metered_utility_recoveries: Math.round(utilityRevenue),
        car_parking_and_other: Math.round(otherRevenue),
        total_revenue: Math.round(totalRevenue),
      },
      operating_expenses: {
        categories: opexCategories,
        total_operating_expenses: Math.round(totalOpex),
      },
      formula_f19: {
        name: "F-19: Net Operating Income & Margin",
        equation: "NOI = Property Revenue − Operating Expenses; Margin = NOI ÷ Revenue",
        net_operating_income_inr: Math.round(noi),
        noi_margin_pct: noiMarginPct,
        benchmark_status: marginStatus,
        target_benchmark: "Office Prime: ≥ 60.0% (Green)",
      },
      monthly_trend_12m: monthlyTrends,
    });
  } catch (err: any) {
    console.error("GET /api/pnl error:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to load Property P&L Statement" },
      { status: 500 }
    );
  }
}
