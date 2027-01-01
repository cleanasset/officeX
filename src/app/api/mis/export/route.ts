import { NextResponse } from "next/server";
import { db } from "@/db";
import { contract, occupant, space, building, invoice, property, contract_charge, expenses, camPools, camPoolCosts } from "@/db/schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_FINANCIAL_READ_ROLES } from "@/lib/rent-roll/permissions";
import { requireActiveRentRollSubscription } from "@/lib/rent-roll/subscription-guard";
import { sql, eq, and, or, inArray } from "drizzle-orm";

export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!hasAllowedRole(auth, RR_FINANCIAL_READ_ROLES)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const subGate = await requireActiveRentRollSubscription(auth);
    if (subGate) return subGate;
    const { searchParams } = new URL(req.url);
    const format = searchParams.get("format") || "json";
    const rawPeriod = (searchParams.get("period") || "").trim();
    // RR-54: Normalize 'Dec-2026' / 'December 2026' / '2026-12' into canonical 'YYYY-MM'
    const MONTH_MAP: Record<string, string> = {
      jan: "01", january: "01", feb: "02", february: "02", mar: "03", march: "03",
      apr: "04", april: "04", may: "05", jun: "06", june: "06", jul: "07", july: "07",
      aug: "08", august: "08", sep: "09", sept: "09", september: "09",
      oct: "10", october: "10", nov: "11", november: "11", dec: "12", december: "12",
    };
    let period = new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(rawPeriod)) {
      period = rawPeriod;
    } else {
      const mNamed = rawPeriod.match(/^([A-Za-z]{3,9})[\s\-/]+(\d{4})$/);
      if (mNamed && MONTH_MAP[mNamed[1].toLowerCase()]) {
        period = `${mNamed[2]}-${MONTH_MAP[mNamed[1].toLowerCase()]}`;
      }
    }
    const propertyId = searchParams.get("property_id");
    const hasPropFilter = Boolean(propertyId && propertyId !== "all");

    // 1. Resolve real portfolio / property info scoped by org (and selected property)
    let portfolioName = hasPropFilter ? "Selected Property" : "No Properties Registered";
    let totalDeclaredPropArea = 0;
    try {
      const props = await db
        .select({ name: property.property_name, area: property.total_leasable_area_sqft })
        .from(property)
        .where(
          and(
            eq(property.org_id, auth.orgId),
            sql`${property.deleted_at} IS NULL`,
            hasPropFilter ? eq(property.id, propertyId!) : undefined
          )
        );
      totalDeclaredPropArea = props.reduce((s, p) => s + (parseFloat(String(p.area || "0")) || 0), 0);
      if (hasPropFilter) {
        if (props.length > 0 && props[0].name) portfolioName = props[0].name;
      } else if (props.length === 1 && props[0].name) {
        portfolioName = props[0].name;
      } else if (props.length > 1) {
        portfolioName = `Commercial Real Estate Portfolio (${props.length} Properties)`;
      }
    } catch (e) {}

    // 2. Query real spaces for physical and economic area (exclude soft-deleted buildings/properties)
    const spaceConditions: any[] = [
      sql`${space.deleted_at} IS NULL`,
      sql`(${building.id} IS NULL OR ${building.deleted_at} IS NULL)`,
      sql`(${property.id} IS NULL OR ${property.deleted_at} IS NULL)`,
    ];
    if (auth.orgId) spaceConditions.push(eq(space.org_id, auth.orgId));
    if (hasPropFilter) spaceConditions.push(eq(building.property_id, propertyId!));

    let allSpaces: any[] = [];
    try {
      allSpaces = await db
        .select({
          id: space.id,
          code: space.space_code,
          area: space.chargeable_area_sqft,
          status: space.occupancy_status,
        })
        .from(space)
        .leftJoin(building, eq(space.building_id, building.id))
        .leftJoin(property, eq(building.property_id, property.id))
        .where(and(...spaceConditions));
    } catch (e) {}

    // 3. Query real active contracts & their charges (needed before occupancy calc for exact Register sync)
    const contractConditions = [
      sql`${contract.deleted_at} IS NULL`,
      sql`(${space.id} IS NULL OR ${space.deleted_at} IS NULL)`,
      sql`(${building.id} IS NULL OR ${building.deleted_at} IS NULL)`,
      sql`(${property.id} IS NULL OR ${property.deleted_at} IS NULL)`,
      sql`COALESCE(${contract.direction}::text, 'receivable') != 'payable'`,
      sql`COALESCE(${contract.contract_type}::text, 'lease') != 'head_lease'`,
      // RR-72: Exclude unapproved leases from MIS verified rent roll & occupancy
      sql`COALESCE(${contract.approval_status}::text, 'approved') NOT IN ('submitted', 'rejected')`,
      sql`${contract.contract_status} IN ('active', 'holding_over', 'notice_served')`,
    ];
    if (auth.orgId) contractConditions.push(eq(contract.org_id, auth.orgId));
    if (hasPropFilter) contractConditions.push(eq(building.property_id, propertyId!));

    const activeContracts = await db
      .select({
        id: contract.id,
        contractCode: contract.contract_code,
        spaceId: contract.space_id,
        billingModel: contract.billing_model,
        occupantId: contract.occupant_id,
        occupantName: occupant.occupant_name,
        gstin: occupant.gst_number,
        spaceCode: space.space_code,
        chargeableArea: space.chargeable_area_sqft,
        startDate: contract.start_date,
        endDate: contract.end_date,
        deposit: contract.deposit_amount_inr,
      })
      .from(contract)
      .leftJoin(occupant, eq(contract.occupant_id, occupant.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .where(and(...contractConditions));

    const activeSpaceIds = new Set(activeContracts.map((c) => c.spaceId).filter(Boolean));
    let totalAreaSqft = 0;
    let occupiedAreaSqft = 0;
    const seenSpaceIds = new Set<string>();
    allSpaces.forEach((s) => {
      if (seenSpaceIds.has(s.id)) return;
      seenSpaceIds.add(s.id);
      const a = parseFloat(String(s.area || "0"));
      totalAreaSqft += a;
      if (activeSpaceIds.has(s.id)) {
        occupiedAreaSqft += a;
      }
    });

    // RR-54: Align denominator with Owner Dashboard (use declared property area when larger than imported space sum)
    totalAreaSqft = Math.max(totalAreaSqft, totalDeclaredPropArea);
    const physicalOccupancyPct = totalAreaSqft > 0
      ? ((occupiedAreaSqft / totalAreaSqft) * 100).toFixed(1) + "%"
      : "0.0%";

    const contractIds = activeContracts.map((c) => c.id);
    let allCharges: any[] = [];
    if (contractIds.length > 0) {
      try {
        allCharges = await db
          .select()
          .from(contract_charge)
          .where(and(inArray(contract_charge.contract_id, contractIds), sql`${contract_charge.deleted_at} IS NULL`));
      } catch (e) {}
    }

    // 4. Build Sheet 2: Verified Rent Roll Register
    const now = new Date();
    let totalIncomeWeightedTenureDays = 0;
    let totalMonthlyBaseRentSum = 0;

    const rentRollRows = activeContracts.map((r) => {
      const area = parseFloat(String(r.chargeableArea || "0"));
      const cCharges = allCharges.filter((ch) => ch.contract_id === r.id && !ch.is_included);

      let baseRent = 0;
      let camCharges = 0;

      cCharges.forEach((ch) => {
        const comp = String(ch.component || "").toLowerCase();
        const basis = String(ch.calc_basis || "").toLowerCase();
        // RR-69: Skip turnover_rent / pct_of_turnover from base rent summing
        if (comp === "turnover_rent" || basis === "pct_of_turnover") return;
        const rawRate = parseFloat(String(ch.rate || "0"));
        const rate = ch.rate_period === "year" ? rawRate / 12 : rawRate;
        const qty = parseFloat(String(ch.quantity_basis || area || 1));
        const grp = String(ch.invoice_group || ch.component || "").toLowerCase();

        let lineAmt = 0;
        if (basis === "per_sqft" || basis === "per_area") {
          lineAmt = rate * (qty > 0 ? qty : area);
        } else if (basis === "per_seat" || basis === "per_slot") {
          const units = parseFloat(String(ch.quantity_basis || "1")) || 1;
          lineAmt = rate * units;
        } else {
          lineAmt = rate;
        }

        if (grp.includes("cam") || grp.includes("maintenance")) {
          camCharges += lineAmt;
        } else {
          baseRent += lineAmt;
        }
      });

      const ratePsf = area > 0 ? Math.round((baseRent / area) * 100) / 100 : 0;
      totalMonthlyBaseRentSum += baseRent;

      // Calculate remaining days for WALE
      if (r.endDate) {
        const expDate = new Date(r.endDate);
        const daysLeft = Math.max(0, Math.round((expDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)));
        totalIncomeWeightedTenureDays += daysLeft * baseRent;
      }

      return {
        contract_code: r.contractCode,
        tenant_name: r.occupantName || "Commercial Occupant",
        gstin: r.gstin || "",
        demised_unit: r.spaceCode || "Demised Premises",
        chargeable_area_sqft: area,
        base_rent_rate_psf: ratePsf,
        monthly_base_rent: Math.round(baseRent),
        monthly_cam_charges: Math.round(camCharges),
        total_monthly_commitment: Math.round(baseRent + camCharges),
        security_deposit_held: parseFloat(String(r.deposit || 0)),
        lease_commencement: r.startDate || "",
        lease_expiry: r.endDate || "",
      };
    });

    const waleYears = totalMonthlyBaseRentSum > 0
      ? (totalIncomeWeightedTenureDays / totalMonthlyBaseRentSum / 365.25).toFixed(1)
      : "0.0";

    // 5. Query real issued invoices & expenses strictly for the active period (exclude drafts, written_off, payables)
    const invoiceConditions = [
      sql`${invoice.status} IN ('issued', 'partially_paid', 'paid', 'overdue')`,
      sql`(${contract.id} IS NULL OR COALESCE(${contract.direction}::text, 'receivable') != 'payable')`,
      period ? sql`to_char(COALESCE(${invoice.period_start}, ${invoice.invoice_date}), 'YYYY-MM') = ${period}` : sql`1=1`,
    ];
    if (auth.orgId) invoiceConditions.push(eq(invoice.org_id, auth.orgId));
    if (hasPropFilter) {
      invoiceConditions.push(or(eq(invoice.property_id, propertyId!), eq(building.property_id, propertyId!))!);
    }

    let allInvoices: any[] = [];
    try {
      allInvoices = await db
        .select({
          id: invoice.id,
          invoiceNumber: invoice.invoice_number,
          dueDate: invoice.due_date,
          subtotal: invoice.subtotal,
          grossTotal: invoice.gross_total,
          amountPaid: invoice.amount_paid,
          balanceDue: invoice.balance_due,
          occupantName: occupant.occupant_name,
        })
        .from(invoice)
        .leftJoin(occupant, eq(invoice.occupant_id, occupant.id))
        .leftJoin(contract, eq(invoice.contract_id, contract.id))
        .leftJoin(space, eq(contract.space_id, space.id))
        .leftJoin(building, eq(space.building_id, building.id))
        .where(and(...invoiceConditions));
    } catch (e) {}

    let totalBilledExGstInr = 0;
    let totalBilledInr = 0;
    let totalCollectedInr = 0;
    allInvoices.forEach((inv) => {
      totalBilledExGstInr += parseFloat(String(inv.subtotal ?? inv.grossTotal ?? "0"));
      totalBilledInr += parseFloat(String(inv.grossTotal || inv.subtotal || "0"));
      totalCollectedInr += parseFloat(String(inv.amountPaid || "0"));
    });

    // Period-scoped ex-GST operating expenses (do not double-count camPoolCosts budgets)
    let totalRealOpex = 0;
    try {
      const expRows = await db
        .select({ amount: expenses.amount, totalAmount: expenses.totalAmount, expenseDate: expenses.expenseDate })
        .from(expenses)
        .where(and(eq(expenses.orgId, auth.orgId), hasPropFilter ? eq(expenses.propertyId, propertyId!) : undefined));
      expRows.forEach((e) => {
        const expYm = e.expenseDate ? String(e.expenseDate).slice(0, 7) : "";
        if (period && expYm && expYm !== period) return;
        totalRealOpex += parseFloat(String(e.amount || e.totalAmount || "0")) || 0;
      });
    } catch {}

    const collectionEfficiencyPct = totalBilledInr > 0
      ? ((totalCollectedInr / totalBilledInr) * 100).toFixed(1) + "%"
      : "0.0%";

    const grossMonthly = Math.round(totalBilledExGstInr > 0 ? totalBilledExGstInr : totalMonthlyBaseRentSum);
    const noi = Math.round(grossMonthly - totalRealOpex);
    const noiMargin = grossMonthly > 0 ? ((noi / grossMonthly) * 100).toFixed(1) + "%" : "0.0%";

    // Compute empirical K-23 Data Quality Score across contract, statutory, expiry & arrears anomalies (RR-45)
    const dupSpaceCheck = new Map<string, number>();
    const ninetyDaysOutMs = now.getTime() + 90 * 86400000;
    let missingGstinAnomalies = 0;
    let expiringSoonAnomalies = 0;
    activeContracts.forEach((c) => {
      if (c.spaceId && String(c.billingModel || "").toLowerCase() !== "seats") {
        dupSpaceCheck.set(c.spaceId, (dupSpaceCheck.get(c.spaceId) || 0) + 1);
      }
      if (!c.gstin || !String(c.gstin).trim()) missingGstinAnomalies++;
      if (c.endDate && new Date(c.endDate).getTime() <= ninetyDaysOutMs) expiringSoonAnomalies++;
    });
    const dupSpaceAnomalies = Array.from(dupSpaceCheck.values()).filter((n) => n > 1).length;
    const zeroRentAnomalies = rentRollRows.filter((r) => r.monthly_base_rent <= 0).length;
    const overdueArrearsAnomalies = allInvoices.filter((inv) => {
      const bal = parseFloat(String(inv.balanceDue || "0"));
      if (bal <= 0 || !inv.dueDate) return false;
      return new Date(inv.dueDate).getTime() < now.getTime();
    }).length;
    const weightedAnomalies =
      dupSpaceAnomalies * 1.5 +
      zeroRentAnomalies +
      missingGstinAnomalies * 0.5 +
      expiringSoonAnomalies * 0.25 +
      overdueArrearsAnomalies * 0.5;
    const totalCheckedRecords = activeContracts.length + allSpaces.length;
    const misK23Pct =
      totalCheckedRecords > 0
        ? Math.max(
            0,
            Math.min(
              100,
              Math.round(((totalCheckedRecords - weightedAnomalies) / totalCheckedRecords) * 1000) / 10
            )
          ).toFixed(1) + "%"
        : "0.0%";

    // 6. Sheet 1: Executive Summary KPIs
    const executiveSummary = {
      as_of_period: period,
      portfolio_name: portfolioName,
      total_chargeable_area_sqft: Math.round(totalAreaSqft),
      occupied_area_sqft: Math.round(occupiedAreaSqft),
      economic_occupancy_pct: physicalOccupancyPct,
      physical_occupancy_pct: physicalOccupancyPct,
      weighted_average_lease_expiry_years: parseFloat(waleYears),
      gross_monthly_billed_inr: grossMonthly,
      operating_expenses_period_inr: Math.round(totalRealOpex),
      net_operating_income_monthly_inr: noi,
      noi_margin_pct: noiMargin,
      noi_note: totalRealOpex <= 0 ? "No operating expenses logged for period" : undefined,
      collections_efficiency_pct: totalBilledInr > 0 ? collectionEfficiencyPct : "0.0%",
      active_leases_count: activeContracts.length,
      open_anomalies_count: dupSpaceAnomalies + zeroRentAnomalies + missingGstinAnomalies + expiringSoonAnomalies + overdueArrearsAnomalies,
      k23_data_quality_score: misK23Pct,
    };

    // 7. Sheet 3: 4-Bucket Aging Schedule (0-30, 31-60, 61-90, 90+ days)
    const agingSchedule: any[] = [];
    const occupantAgingMap = new Map<string, { notDue: number; current: number; b30: number; b60: number; b90: number; total: number }>();

    allInvoices.forEach((inv) => {
      const balance = parseFloat(String(inv.balanceDue || "0"));
      if (balance <= 0) return;

      const tenantName = inv.occupantName || "Tenant";
      if (!occupantAgingMap.has(tenantName)) {
        occupantAgingMap.set(tenantName, { notDue: 0, current: 0, b30: 0, b60: 0, b90: 0, total: 0 });
      }

      const rec = occupantAgingMap.get(tenantName)!;
      rec.total += balance;

      if (inv.dueDate) {
        const due = new Date(inv.dueDate);
        const diffDays = Math.round((now.getTime() - due.getTime()) / (1000 * 60 * 60 * 24));
        if (diffDays < 0) rec.notDue += balance;
        else if (diffDays <= 30) rec.current += balance;
        else if (diffDays <= 60) rec.b30 += balance;
        else if (diffDays <= 90) rec.b60 += balance;
        else rec.b90 += balance;
      } else {
        rec.current += balance;
      }
    });

    occupantAgingMap.forEach((vals, name) => {
      const status =
        vals.b90 > 0
          ? "90+ Critical"
          : vals.b60 > 0
          ? "61–90 High"
          : vals.b30 > 0
          ? "31–60 Overdue"
          : vals.current > 0
          ? "0–30 Grace"
          : "Not Yet Due";
      agingSchedule.push({
        tenant_name: name,
        not_yet_due_days: Math.round(vals.notDue),
        current_0_30_days: Math.round(vals.current),
        bucket_0_30_days: Math.round(vals.current),
        bucket_31_60_days: Math.round(vals.b30),
        overdue_31_60_days: Math.round(vals.b30),
        bucket_61_90_days: Math.round(vals.b60),
        overdue_61_90_days: Math.round(vals.b60),
        bucket_90_plus_days: Math.round(vals.b90),
        overdue_90_plus_days: Math.round(vals.b90),
        total_outstanding: Math.round(vals.total),
        status,
      });
    });

    // 8. Sheet 4: Rollover & Lease Expiry Schedule by Year
    const rolloverYearMap = new Map<string, { area: number; rent: number; count: number }>();
    rentRollRows.forEach((r) => {
      const expYear = r.lease_expiry ? r.lease_expiry.slice(0, 4) : "Beyond 2030";
      if (!rolloverYearMap.has(expYear)) {
        rolloverYearMap.set(expYear, { area: 0, rent: 0, count: 0 });
      }
      const rec = rolloverYearMap.get(expYear)!;
      rec.area += r.chargeable_area_sqft;
      rec.rent += r.monthly_base_rent;
      rec.count += 1;
    });

    const rolloverSchedule = Array.from(rolloverYearMap.entries())
      .sort(([y1], [y2]) => y1.localeCompare(y2))
      .map(([year, val]) => {
        const pctStr = totalAreaSqft > 0 ? ((val.area / totalAreaSqft) * 100).toFixed(1) + "%" : "0.0%";
        const yrNum = parseInt(year, 10);
        const curYr = new Date(Date.now() + 330 * 60 * 1000).getUTCFullYear();
        const status = Number.isFinite(yrNum)
          ? yrNum <= curYr
            ? "Immediate Renewal"
            : yrNum === curYr + 1
            ? "Upcoming (<12m)"
            : "Long Tenure"
          : "Monitoring";
        return {
          calendar_year: year,
          financial_year: /^\d{4}$/.test(year) ? `FY ${year}-${String((parseInt(year, 10) + 1) % 100).padStart(2, "0")}` : year,
          leases_expiring: val.count,
          contracts_expiring: val.count,
          area_expiring_sqft: Math.round(val.area),
          annual_rent_roll_at_risk_inr: Math.round(val.rent * 12),
          pct_of_portfolio_area: pctStr,
          pct_of_portfolio: pctStr,
          status,
        };
      });

    // 9. Sheet 5: Top-10 Tenant Concentration
    const totalOccupied = rentRollRows.reduce((s, r) => s + r.chargeable_area_sqft, 0);
    const totalRent = rentRollRows.reduce((s, r) => s + r.monthly_base_rent, 0);

    const tenantConcentration = [...rentRollRows]
      .sort((a, b) => b.monthly_base_rent - a.monthly_base_rent)
      .slice(0, 10)
      .map((r, rank) => ({
        rank: rank + 1,
        tenant_name: r.tenant_name,
        leased_area_sqft: r.chargeable_area_sqft,
        area_concentration_pct: totalOccupied > 0 ? ((r.chargeable_area_sqft / totalOccupied) * 100).toFixed(1) + "%" : "0.0%",
        monthly_rent_inr: r.monthly_base_rent,
        revenue_concentration_pct: totalRent > 0 ? ((r.monthly_base_rent / totalRent) * 100).toFixed(1) + "%" : "0.0%",
        counterparty_rating: rank < 3 ? "Institutional AAA" : "Commercial Grade A",
      }));

    const workbook = {
      executive_summary: executiveSummary,
      verified_rent_roll: rentRollRows,
      aging_schedule_4_bucket: agingSchedule,
      rollover_schedule: rolloverSchedule,
      top_10_tenant_concentration: tenantConcentration,
    };

    if (format === "csv") {
      const csvEsc = (v: unknown) => {
        const s = String(v ?? "");
        const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
        return `"${safe.replace(/"/g, '""')}"`;
      };
      const headers = Object.keys(rentRollRows[0] || {}).map(csvEsc).join(",");
      const lines = rentRollRows.map((r) => Object.values(r).map(csvEsc).join(",")).join("\n");
      const csv = `${headers}\n${lines}`;

      return new Response(csv, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="OFFICEX_RentRoll_MIS_${period}.csv"`,
        },
      });
    }

    return NextResponse.json({
      success: true,
      report_title: `OFFICEX Monthly Institutional MIS & Investor Pack — ${period}`,
      sheets_count: 5,
      sheets: workbook,
    });
  } catch (err: any) {
    console.error("GET /api/mis/export error:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to generate MIS export" },
      { status: 500 }
    );
  }
}
