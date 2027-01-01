import { NextResponse } from "next/server";
import { computeAssetClassBreakdown, deriveAssetClass } from "@/lib/rent-roll/billing/advanced-calculations";
import { db } from "@/db";
import {
  contract,
  contractSpace,
  contractCharge,
  occupant,
  space,
  building,
  property,
  deal,
  depositTransactions,
} from "@/db/schema";
import { invoice, rent_step } from "@/db/rent-roll-schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_REGISTER_READ_ROLES } from "@/lib/rent-roll/permissions";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import {
  addDaysYmd,
  addMonthsYmd,
  getTodayYmdIst,
  parseContractFinancialMeta,
  signedDiffDaysYmd,
  syncContractLockIn,
} from "@/lib/rent-roll/billing/lease-financial-engine";
import { eq, and, sql, desc, or, inArray } from "drizzle-orm";

function parseFloorInfo(s: any): { floor: number; floor_name: string } {
  const raw = String(s?.floor_name || s?.space_name || "").trim();
  if (/ground|bay|shed|\bg\b/i.test(raw) || raw === "0" || raw === "floor 0") {
    return { floor: 0, floor_name: "Ground Floor" };
  }
  const ordinalMatch = raw.match(/(\d+)(?:st|nd|rd|th)?\s*floor/i) || raw.match(/^(\d+)(?:st|nd|rd|th)$/i);
  if (ordinalMatch && ordinalMatch[1]) {
    const num = parseInt(ordinalMatch[1], 10);
    const suffix = num === 1 ? "st" : num === 2 ? "nd" : num === 3 ? "rd" : "th";
    return { floor: num, floor_name: s?.floor_name || `${num}${suffix} Floor` };
  }
  const prefixMatch = raw.match(/(?:floor|level|fl)\s*(\d+)/i);
  if (prefixMatch && prefixMatch[1]) {
    const num = parseInt(prefixMatch[1], 10);
    return { floor: num, floor_name: s?.floor_name || `Floor ${num}` };
  }
  const codeMatch = raw.match(/\b[fl]-?(\d+)\b/i);
  if (codeMatch && codeMatch[1]) {
    const num = parseInt(codeMatch[1], 10);
    return { floor: num, floor_name: s?.floor_name || `Floor ${num}` };
  }
  const numMatch = raw.match(/^\d+$/);
  if (numMatch) {
    const num = parseInt(numMatch[0], 10);
    return { floor: num, floor_name: s?.floor_name || `Floor ${num}` };
  }
  return { floor: (s as any)?.floor ?? 1, floor_name: s?.floor_name || "Floor 1" };
}

/**
 * RR-CONT-04, §S-10: Rent Roll Register View
 * - Supports as-of-date recalculation (default: today)
 * - Views:
 *   - "current": active, notice_served, holding_over
 *   - "contracted": current + future contracts
 *   - "forecast": contracted + deals weighted by probability % (deals shown in amber italics, separate pipeline total)
 * - Strict Role-Based Masking (§3.3, §7.3):
 *   - Leasing Manager: hides financial numbers, deposits, and GSTIN; masks arrears to boolean "Arrears Y/N"
 * - Full S-10 Register Column Dictionary:
 *   - Space, Property, Building, Floor, Type, Area, Carpet, Rate, Monthly Base, CAM, Gross,
 *     Lock-in, Notice, Earliest Exit, Expiry, Days to Expiry, Escalation, Deposits, Arrears, Quality
 */
export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required to view Rent Roll register" }, { status: 401 });
    }

    const auth = getAuthContext(req);
    if (!hasAllowedRole(auth, RR_REGISTER_READ_ROLES)) {
      return NextResponse.json({ error: "Forbidden: Role cannot access the master Rent Roll register" }, { status: 403 });
    }

    const scope = await resolveWorkspaceDelegationScope(auth);
    const { searchParams } = new URL(req.url);

    const rawAsOfDate = searchParams.get("as_of_date");
    if (rawAsOfDate !== null && rawAsOfDate.trim() !== "") {
      const trimmedDate = rawAsOfDate.trim();
      const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(trimmedDate)
        ? new Date(`${trimmedDate}T00:00:00Z`)
        : null;
      if (
        !parsedDate ||
        Number.isNaN(parsedDate.getTime()) ||
        parsedDate.toISOString().slice(0, 10) !== trimmedDate
      ) {
        return NextResponse.json(
          { error: "Invalid as_of_date parameter. Expected a valid YYYY-MM-DD calendar date." },
          { status: 400 }
        );
      }
    }
    const asOfDateStr = rawAsOfDate?.trim() || getTodayYmdIst();
    const viewType = searchParams.get("view") || "current"; // current | contracted | forecast
    const propertyId = searchParams.get("property_id");
    const buildingId = searchParams.get("building_id");
    const spaceType = searchParams.get("space_type");
    const occupantId = searchParams.get("occupant_id");
    const expiryWindowMonths = searchParams.get("expiry_window"); // 1 | 3 | 6 | 12
    const clientAccountId =
      searchParams.get("client_account_id") ||
      (!scope.hasDelegatedAccess && !auth.isPortfolioRole ? auth.clientAccountId : null);

    // Role-based financial masking (§3.3 & §7.3)
    const isLeasing = auth.role === "leasing_manager" || (auth.role as string) === "leasing";
    const includeAllOrgs = searchParams.get("all_orgs") === "1" && auth.isSuperAdmin;
    const orgFilter = includeAllOrgs
      ? sql`1=1`
      : scope.authorizedOrgIds.length > 0
        ? inArray(space.org_id, scope.authorizedOrgIds)
        : eq(space.org_id, auth.orgId);

    // 1. Fetch all spaces for owned + delegated properties (and property/building/client filters)
    const spaceConditions = [
      orgFilter,
      sql`${space.deleted_at} IS NULL`,
    ];
    if (clientAccountId) spaceConditions.push(eq(space.client_account_id, clientAccountId));
    if (buildingId) spaceConditions.push(eq(space.building_id, buildingId));
    if (spaceType) spaceConditions.push(eq(space.space_type, spaceType as any));

    const rawSpacesList = await db
      .select({
        space: space,
        building: building,
        property: property,
      })
      .from(space)
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .where(
        and(
          ...spaceConditions,
          sql`(${building.id} IS NULL OR ${building.deleted_at} IS NULL)`,
          sql`(${property.id} IS NULL OR ${property.deleted_at} IS NULL)`
        )
      );

    const spacesList = rawSpacesList.filter((s) =>
      scope.canAccessPropertyRecord({
        recordOrgId: s.space.org_id,
        propertyId: s.property?.id,
        floorName: s.space.floor_name,
        spaceName: s.space.space_name,
      })
    );

    const propertyFilteredSpaces = (propertyId && propertyId !== "all"
      ? spacesList.filter((s) => s.property?.id === propertyId || (s.property?.property_name && s.property.property_name.toLowerCase() === propertyId.toLowerCase()))
      : spacesList).filter((s) => {
        if (s.property?.deleted_at) return false;
        if (s.building?.deleted_at) return false;
        if (s.space?.deleted_at) return false;
        return true;
      });

    // 2. Fetch contracts covering owned org + DB-delegated third-party properties
    const contractOrgFilter = includeAllOrgs
      ? sql`1=1`
      : scope.authorizedOrgIds.length > 0
        ? inArray(contract.org_id, scope.authorizedOrgIds)
        : eq(contract.org_id, auth.orgId);
    const contractConditions = [
      contractOrgFilter,
      sql`${contract.deleted_at} IS NULL`,
      sql`${contract.contract_status} != 'terminated'`,
      // RR-70: Keep approved head_lease/payable rows visible in register (excluded from receivable totals below via type='head_lease')
      // RR-72: Exclude unapproved ('submitted'/'rejected') leases from live rent roll, occupancy & MIS totals
      sql`COALESCE(${contract.approval_status}::text, 'approved') NOT IN ('submitted', 'rejected')`,
    ];
    if (clientAccountId) contractConditions.push(eq(contract.client_account_id, clientAccountId));
    if (occupantId) contractConditions.push(eq(contract.occupant_id, occupantId));

    const rawContracts = await db
      .select({
        contract: contract,
        occupant: occupant,
        space: space,
        building: building,
        property: property,
      })
      .from(contract)
      .leftJoin(occupant, eq(contract.occupant_id, occupant.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .where(
        and(
          ...contractConditions,
          sql`(${building.id} IS NULL OR ${building.deleted_at} IS NULL)`,
          sql`(${property.id} IS NULL OR ${property.deleted_at} IS NULL)`,
          sql`(${space.id} IS NULL OR ${space.deleted_at} IS NULL)`
        )
      );

    const allContracts = rawContracts.filter((c) =>
      scope.canAccessPropertyRecord({
        recordOrgId: c.contract.org_id,
        propertyId: c.property?.id,
        occupantName: c.occupant?.occupant_name,
        floorName: c.space?.floor_name,
        spaceName: c.space?.space_name,
      })
    );

    // Multi-space contract linking from contract_space
    const multiSpaces = await db
      .select({
        contractId: contractSpace.contract_id,
        spaceId: contractSpace.space_id,
      })
      .from(contractSpace)
      .where(
        includeAllOrgs
          ? sql`1=1`
          : scope.authorizedOrgIds.length > 0
            ? inArray(contractSpace.org_id, scope.authorizedOrgIds)
            : eq(contractSpace.org_id, auth.orgId)
      );

    const contractMultiSpaceIdsMap: Record<string, string[]> = {};
    for (const ms of multiSpaces) {
      if (!contractMultiSpaceIdsMap[ms.contractId]) {
        contractMultiSpaceIdsMap[ms.contractId] = [];
      }
      contractMultiSpaceIdsMap[ms.contractId].push(ms.spaceId);
    }

    const spaceMap = new Map(spacesList.map((s) => [s.space.id, s]));

    // Map primary + multi-space chargeable area per contract for accurate per_area charge fallbacks
    const contractAreaLookup: Record<string, number> = {};
    for (const c of allContracts) {
      const linked = Array.from(
        new Set([c.contract.space_id, ...(contractMultiSpaceIdsMap[c.contract.id] || [])].filter(Boolean) as string[])
      );
      const areaSum = linked.reduce((acc, spId) => {
        const spObj = spaceMap.get(spId);
        return acc + (spObj?.space.chargeable_area_sqft ? parseFloat(spObj.space.chargeable_area_sqft) : 0);
      }, 0);
      contractAreaLookup[c.contract.id] =
        areaSum > 0 ? areaSum : c.space?.chargeable_area_sqft ? parseFloat(c.space.chargeable_area_sqft) : 0;
    }

    // 3 & 4. RR-81: Fetch steps & charges in parallel, strictly scoped to active contract IDs (faster register API)
    const scopedContractIds = allContracts.map((c) => c.contract.id).filter(Boolean);
    const stepOrgFilter = includeAllOrgs
      ? sql`1=1`
      : scope.authorizedOrgIds.length > 0
        ? inArray(rent_step.org_id, scope.authorizedOrgIds)
        : eq(rent_step.org_id, auth.orgId);
    const chargeOrgFilter = includeAllOrgs
      ? sql`1=1`
      : scope.authorizedOrgIds.length > 0
        ? inArray(contractCharge.org_id, scope.authorizedOrgIds)
        : eq(contractCharge.org_id, auth.orgId);

    const [allCharges, stepsList] =
      scopedContractIds.length === 0
        ? [[], []]
        : await Promise.all([
            db
              .select()
              .from(contractCharge)
              .where(
                and(
                  chargeOrgFilter,
                  inArray(contractCharge.contract_id, scopedContractIds),
                  sql`${contractCharge.deleted_at} IS NULL`
                )
              ),
            db
              .select()
              .from(rent_step)
              .where(and(stepOrgFilter, sql`${rent_step.deleted_at} IS NULL`))
              .orderBy(desc(rent_step.step_no), desc(rent_step.effective_date)),
          ]);

    // Map active stepped rates effective on or before asOfDateStr
    const activeStepRateMap: Record<string, number> = {};
    for (const step of stepsList) {
      if (step.effective_date && step.effective_date <= asOfDateStr && step.contract_charge_id) {
        if (activeStepRateMap[step.contract_charge_id] === undefined) {
          const stepRate = parseFloat(step.rate || "0");
          if (stepRate > 0) {
            activeStepRateMap[step.contract_charge_id] = stepRate;
          }
        }
      }
    }

    const contractBaseRentMap: Record<string, number> = {};
    const contractCamMap: Record<string, number> = {};
    const contractCamRateMap: Record<string, number> = {};
    const contractRateMap: Record<string, number> = {};
    const contractSeatsMap: Record<string, number> = {};
    const contractSeatRateMap: Record<string, number> = {};
    const contractCalcBasisMap: Record<string, string> = {};
    const chargeMonthlyMetaMap: Record<string, { contractId: string; monthly: number; curRate: number; qty: number; ratePeriod: string }> = {};

    for (const ch of allCharges) {
      if (ch.is_included) continue;
      const basis = (ch.calc_basis || "").toLowerCase();
      // RR-69: Skip turnover_rent / pct_of_turnover from base-rent summing (no invented sales multiplier!)
      if (ch.component === "turnover_rent" || basis === "pct_of_turnover") continue;
      const rate = activeStepRateMap[ch.id] !== undefined ? activeStepRateMap[ch.id] : parseFloat(ch.rate || "0");
      const rawQty = parseFloat(ch.quantity_basis || "0") || 0;
      const cArea = contractAreaLookup[ch.contract_id] || 0;
      const isRentComp = ch.component === "base_rent" || ch.invoice_group === "rent";
      const isCamComp = ch.component === "cam" || ch.invoice_group === "cam";

      let qty = rawQty > 0 ? rawQty : 1;
      if (basis === "per_area" || basis === "per_sqft") {
        qty = rawQty > 0 ? rawQty : cArea > 0 ? cArea : 1;
      } else if (basis === "fixed" || basis === "lump_sum" || basis === "per_slot" || basis === "per_seat") {
        qty = rawQty > 0 ? rawQty : 1;
      } else if ((isRentComp || isCamComp) && rawQty <= 1 && cArea > 0 && rate > 0 && rate < 500) {
        qty = cArea;
      }

      const monthly = ch.rate_period === "year" ? (rate * qty) / 12 : rate * qty;
      chargeMonthlyMetaMap[ch.id] = {
        contractId: ch.contract_id,
        monthly,
        curRate: rate,
        qty,
        ratePeriod: ch.rate_period || "month",
      };

      if (isRentComp) {
        contractBaseRentMap[ch.contract_id] = (contractBaseRentMap[ch.contract_id] || 0) + monthly;
        if (basis && !contractCalcBasisMap[ch.contract_id]) {
          contractCalcBasisMap[ch.contract_id] = basis;
        }
        if (basis === "per_seat") {
          contractSeatsMap[ch.contract_id] = (contractSeatsMap[ch.contract_id] || 0) + qty;
          contractSeatRateMap[ch.contract_id] = rate;
        } else if (basis === "per_area" || basis === "per_sqft" || (!ch.calc_basis && rate < 1000)) {
          contractRateMap[ch.contract_id] = rate;
        }
      } else if (isCamComp) {
        contractCamMap[ch.contract_id] = (contractCamMap[ch.contract_id] || 0) + monthly;
        if (basis === "per_area" || basis === "per_sqft" || (!ch.calc_basis && rate > 0 && rate < 500 && qty <= 1)) {
          contractCamRateMap[ch.contract_id] = rate;
        }
      }
    }

    // 4. Fetch Outstanding Invoices & Arrears (Exclude cancelled, terminated, and deleted property invoices)
    const invOrgFilter = includeAllOrgs
      ? sql`1=1`
      : scope.authorizedOrgIds.length > 0
        ? inArray(invoice.org_id, scope.authorizedOrgIds)
        : eq(invoice.org_id, auth.orgId);
    const unpaidInvoices = await db
      .select({
        contract_id: invoice.contract_id,
        balance_due: invoice.balance_due,
        net_payable: invoice.net_payable,
        gross_total: invoice.gross_total,
        due_date: invoice.due_date,
        status: invoice.status,
      })
      .from(invoice)
      .leftJoin(contract, eq(invoice.contract_id, contract.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, or(eq(invoice.property_id, property.id), eq(building.property_id, property.id)))
      .where(
        and(
          invOrgFilter,
          sql`${invoice.status} IN ('issued', 'partially_paid', 'overdue')`,
          sql`CAST(COALESCE(${invoice.balance_due}, ${invoice.net_payable}, ${invoice.gross_total}) AS numeric) > 0`,
          sql`(${property.id} IS NULL OR ${property.deleted_at} IS NULL)`,
          sql`(${contract.id} IS NULL OR (${contract.deleted_at} IS NULL AND ${contract.contract_status} != 'terminated'))`
        )
      );

    const contractArrearsMap: Record<string, { total: number; oldestDueDate: string | null }> = {};
    for (const inv of unpaidInvoices) {
      if (!inv.contract_id) continue;
      const amount = Math.max(0, parseFloat(inv.balance_due ?? inv.net_payable ?? inv.gross_total ?? "0") || 0);
      if (amount <= 0) continue;
      if (!contractArrearsMap[inv.contract_id]) {
        contractArrearsMap[inv.contract_id] = { total: 0, oldestDueDate: null };
      }
      contractArrearsMap[inv.contract_id].total += amount;
      if (!contractArrearsMap[inv.contract_id].oldestDueDate || (inv.due_date && inv.due_date < contractArrearsMap[inv.contract_id].oldestDueDate!)) {
        contractArrearsMap[inv.contract_id].oldestDueDate = inv.due_date;
      }
    }

    // 5. Upcoming positive escalations mapping (skip Step 1 0% baseline rows)
    const chargeContractMap: Record<string, string> = {};
    for (const ch of allCharges) {
      chargeContractMap[ch.id] = ch.contract_id;
    }

    // RR-79: Fallback escalation cycle from contract.source_row_id when legacy rent_step.cycle_months is NULL
    const contractEscCycleMap = new Map<string, number>();
    for (const c of allContracts) {
      if (c.contract.source_row_id && typeof c.contract.source_row_id === "string" && c.contract.source_row_id.trim().startsWith("{")) {
        try {
          const meta = JSON.parse(c.contract.source_row_id);
          const freq = Number(meta.escalation_frequency_months || meta.esc_freq_months || 0);
          if (Number.isFinite(freq) && freq > 0) {
            contractEscCycleMap.set(c.contract.id, Math.round(freq));
          }
        } catch {}
      }
    }

    const contractNextEscalationMap: Record<string, { date: string; summary: string; uplift: number }> = {};
    for (const step of stepsList) {
      const escValue = parseFloat(step.escalation_value || "0") || 0;
      const chMeta = chargeMonthlyMetaMap[step.contract_charge_id];
      const contractId = chargeContractMap[step.contract_charge_id];
      if (!contractId) continue;

      const stepRate = parseFloat(step.rate || "0") || 0;
      const curRate = chMeta?.curRate || 0;
      const curMonthly = chMeta?.monthly || 0;
      const stepEscType = String(step.escalation_type || "");
      const isPctType =
        stepEscType === "percentage" || stepEscType === "fixed_percentage";

      let upliftInr = 0;
      if (stepRate > curRate && curRate > 0 && curMonthly > 0) {
        upliftInr = curMonthly * ((stepRate - curRate) / curRate);
      } else if (isPctType && escValue > 0 && curMonthly > 0) {
        upliftInr = (curMonthly * escValue) / 100;
      } else if (escValue > 0) {
        const qty = chMeta?.qty || 1;
        upliftInr = chMeta?.ratePeriod === "year" ? (escValue * qty) / 12 : escValue * qty;
      }
      if (escValue <= 0 && upliftInr <= 0) continue; // Ignore Step 1 initial-rate baseline rows

      const stepDate = step.effective_date;
      if (stepDate && stepDate >= asOfDateStr) {
        if (!contractNextEscalationMap[contractId] || stepDate < contractNextEscalationMap[contractId].date) {
          const typeLabel = isPctType ? `${escValue}%` : `₹${escValue}`;
          const resolvedCycle = step.cycle_months || contractEscCycleMap.get(contractId) || 12;
          const cycle = `${resolvedCycle}m`;
          contractNextEscalationMap[contractId] = {
            date: stepDate,
            summary: `${typeLabel} / ${cycle}`,
            uplift: Math.round(upliftInr * 100) / 100,
          };
        }
      }
    }

    // Query real approved deposit receipt transactions per contract (Oct-RR-19)
    const depositHeldByContract = new Map<string, number>();
    const contractIdsAll = allContracts.map((c) => c.contract.id).filter(Boolean);
    if (contractIdsAll.length > 0) {
      try {
        const depTxRows = await db
          .select({
            contractId: depositTransactions.contractId,
            transactionType: depositTransactions.transactionType,
            amount: depositTransactions.amount,
            status: depositTransactions.status,
          })
          .from(depositTransactions)
          .where(inArray(depositTransactions.contractId, contractIdsAll));
        for (const tx of depTxRows) {
          if (!tx.contractId || ["rejected", "pending", "pending_approval", "cancelled"].includes(String(tx.status || "").toLowerCase())) {
            continue;
          }
          const amt = Number(tx.amount || 0);
          const prev = depositHeldByContract.get(tx.contractId) || 0;
          const tType = String(tx.transactionType || "").toLowerCase();
          if (["receipt", "received", "top_up", "topped_up", "bg_received", "bg_submitted"].includes(tType)) {
            depositHeldByContract.set(tx.contractId, prev + amt);
          } else if (["refund", "refunded", "forfeiture", "forfeited", "adjustment_against_dues"].includes(tType)) {
            depositHeldByContract.set(tx.contractId, prev - amt);
          }
        }
      } catch {}
    }

    // 6. Classify contracts as-of date using timezone-safe YYYY-MM-DD calendar arithmetic
    const rows: any[] = [];
    const occupiedSpaceIds = new Set<string>();

    for (const c of allContracts) {
      const start = c.contract.start_date;
      const end = c.contract.end_date;
      const status = c.contract.contract_status;

      let effectiveStatus = status;
      const isFuture = Boolean(start && start > asOfDateStr);
      const isExpired = Boolean(end && end < asOfDateStr);

      if (isFuture && status !== "notice_served" && status !== "holding_over") {
        effectiveStatus = "future";
      } else if (isExpired && status !== "holding_over") {
        effectiveStatus = "expired";
      }

      // Check Expiry Window Filter if specified
      if (expiryWindowMonths) {
        const months = parseInt(expiryWindowMonths, 10);
        const maxExpYmd = addMonthsYmd(asOfDateStr, months);
        if (!end || end < asOfDateStr || (maxExpYmd && end > maxExpYmd)) continue;
      }

      // Determine inclusion based on View Type (RR-18: Future leases excluded from "current" view)
      let include = false;
      if (viewType === "current") {
        include = (!isFuture && status === "active") || (["notice_served", "holding_over"].includes(effectiveStatus) && !isFuture);
      } else if (viewType === "contracted") {
        include = ["active", "notice_served", "holding_over", "future"].includes(effectiveStatus) || status === "active";
      } else if (viewType === "forecast") {
        include = ["active", "notice_served", "holding_over", "future"].includes(effectiveStatus) || status === "active";
      }

      if (include) {
        const rawLinked = [c.contract.space_id, ...(contractMultiSpaceIdsMap[c.contract.id] || [])].filter(Boolean) as string[];
        const linkedSpaceIds = Array.from(new Set(rawLinked));

        for (const spId of linkedSpaceIds) {
          occupiedSpaceIds.add(spId);
        }

        const primaryArea = c.space?.chargeable_area_sqft ? parseFloat(c.space.chargeable_area_sqft) : 0;
        const totalContractArea = linkedSpaceIds.reduce((sum, spId) => {
          const spObj = spaceMap.get(spId);
          return sum + (spObj?.space.chargeable_area_sqft ? parseFloat(spObj.space.chargeable_area_sqft) : 0);
        }, 0) || primaryArea;

        const billingModelStr = String((c.contract as any)?.billing_model || "").toLowerCase();
        const rentBasisStr = (contractCalcBasisMap[c.contract.id] || "").toLowerCase();
        const isFixedOrSeatRent =
          billingModelStr === "fixed" ||
          billingModelStr === "seats" ||
          rentBasisStr === "fixed" ||
          rentBasisStr === "lump_sum" ||
          rentBasisStr === "per_seat";
        const monthlyBase = contractBaseRentMap[c.contract.id] || parseFloat((c.contract as any)?.base_rent_rate || "0") || 0;
        const currentRate =
          contractRateMap[c.contract.id] !== undefined
            ? contractRateMap[c.contract.id]
            : !isFixedOrSeatRent && totalContractArea > 0
              ? monthlyBase / totalContractArea
              : 0;

        // Exact calendar days to expiry (timezone-safe IST/YYYY-MM-DD)
        const daysToExpiry = end ? (signedDiffDaysYmd(asOfDateStr, end) ?? 0) : 0;

        // Lock-in, Fit-out, RCD, & Notice (synced cleanly with Lease Financial Engine + Tenant Portal)
        const finMeta = parseContractFinancialMeta(c.contract.source_row_id);
        const fitoutDays = Math.max(0, Number(finMeta.fitout_days || 0));
        const rcdDate =
          finMeta.rcd_date ||
          c.contract.commencement_date ||
          (fitoutDays > 0 && c.contract.start_date ? addDaysYmd(c.contract.start_date, fitoutDays) : c.contract.start_date);
        const rawLockMonths =
          finMeta.lock_in_months !== undefined && finMeta.lock_in_months !== null
            ? Number(finMeta.lock_in_months) || 0
            : c.contract.lock_in_period_days
              ? Math.round(Number(c.contract.lock_in_period_days) / 30)
              : 0;
        const syncedLock = syncContractLockIn({
          startDate: c.contract.start_date,
          endDate: c.contract.end_date,
          fitoutDays,
          lockInCommencement: (finMeta as { lock_in_commencement?: "handover" | "rcd" }).lock_in_commencement || "handover",
          currentLockInMonths: rawLockMonths,
          explicitZero: rawLockMonths === 0,
        });
        const lockInEnd = finMeta.lock_in_end_date || syncedLock.lockInEndDate || null;

        const noticeMonths = c.contract.notice_period_days
          ? Math.round(c.contract.notice_period_days / 30)
          : ((c.contract as any)?.notice_period_months ? Number((c.contract as any).notice_period_months) : 0);

        // Arrears
        const arrearsData = contractArrearsMap[c.contract.id];
        const rawArrears = arrearsData?.total || 0;
        const hasArrears = rawArrears > 0;

        // Aging bucket using signed YYYY-MM-DD day diff
        let agingBucket = "Current";
        if (arrearsData?.oldestDueDate) {
          const daysOverdue = signedDiffDaysYmd(arrearsData.oldestDueDate.slice(0, 10), asOfDateStr) ?? 0;
          if (daysOverdue > 90) agingBucket = "90+ Days";
          else if (daysOverdue > 60) agingBucket = "61-90 Days";
          else if (daysOverdue > 30) agingBucket = "31-60 Days";
          else if (daysOverdue > 0) agingBucket = "0-30 Days";
        }

        // Escalation
        const escData = contractNextEscalationMap[c.contract.id];

        // Deposits (RR-71: use explicit deposit_amount_inr, else deposit_months × monthlyBase — never hardcode * 3!)
        const explicitDep = parseFloat(c.contract.deposit_amount_inr || "0") || 0;
        const depMonthsVal = parseFloat(String((c.contract as any).deposit_months || "0")) || 0;
        const depRequired = explicitDep > 0 ? explicitDep : depMonthsVal > 0 ? Math.round(depMonthsVal * monthlyBase * 100) / 100 : 0;
        const ledgerHeld = Math.max(0, Math.round((depositHeldByContract.get(c.contract.id) || 0) * 100) / 100);
        const flagIsHeld = (c.contract.deposit_status as string) === "held" || (c.contract.deposit_status as string) === "received";
        const depHeld = depositHeldByContract.has(c.contract.id)
          ? ledgerHeld
          : flagIsHeld
            ? parseFloat(c.contract.deposit_amount_inr || "0")
            : 0;
        const depShortfall = Math.max(0, depRequired - depHeld);
        const resolvedDepositStatus =
          depHeld > 0 && depHeld >= depRequired - 0.01
            ? "held"
            : depHeld > 0
              ? "partially_held"
              : c.contract.deposit_status === "pending" || !c.contract.deposit_status
                ? "pending"
                : c.contract.deposit_status;

        const spacesToEmit = linkedSpaceIds.length > 0 ? linkedSpaceIds : [c.contract.space_id].filter(Boolean) as string[];

        for (const spId of spacesToEmit) {
          const spObj = spaceMap.get(spId);
          const spData = spObj?.space || c.space;
          const bldgData = spObj?.building || c.building;
          const propData = spObj?.property || c.property;

          // Scope contract rows strictly by Property ID or Name if filter is active
          if (propertyId && propertyId !== "all") {
            const rowPropId = propData?.id || c.property?.id || bldgData?.property_id;
            const rowPropName = propData?.property_name || c.property?.property_name || "";
            const matchesId = rowPropId === propertyId;
            const matchesName = rowPropName.toLowerCase() === propertyId.toLowerCase();
            if (!matchesId && !matchesName) {
              continue;
            }
          }
          if (buildingId && spData?.building_id !== buildingId) {
            continue;
          }
          if (spaceType && String((spData as any)?.space_type || "").toLowerCase() !== spaceType.toLowerCase()) {
            continue;
          }

          let occMeta: any = {};
          const rawOccMeta = (c.occupant as any)?.source_row_id;
          if (rawOccMeta && typeof rawOccMeta === "string" && rawOccMeta.startsWith("{")) {
            try {
              occMeta = JSON.parse(rawOccMeta);
            } catch {}
          }

          const areaSqft = spData?.chargeable_area_sqft ? parseFloat(spData.chargeable_area_sqft) : primaryArea;
          // RR-32: Only show real carpet area if saved, never invent 75%
          const carpetAreaSqft = spData?.carpet_area_sqft ? parseFloat(spData.carpet_area_sqft) : 0;
          const allocatedMonthlyBase = spacesToEmit.length > 1
            ? (currentRate > 0 ? Math.round(areaSqft * currentRate) : Math.round(monthlyBase / spacesToEmit.length))
            : monthlyBase;
          
          // RR-06: Use actual CAM charge, rate * area if per_sqft, or direct monthly amount
          let camMonthly = 0;
          if (contractCamRateMap[c.contract.id] && areaSqft > 0) {
            camMonthly = Math.round(contractCamRateMap[c.contract.id] * areaSqft);
          } else {
            const rawContractCam = contractCamMap[c.contract.id] || 0;
            camMonthly = spacesToEmit.length > 1
              ? (rawContractCam > 0 ? Math.round(rawContractCam / spacesToEmit.length) : 0)
              : rawContractCam;
          }
          const grossMonthly = allocatedMonthlyBase + camMonthly;
          let spMeta: any = {};
          if (spData?.source_row_id && typeof spData.source_row_id === "string" && spData.source_row_id.startsWith("{")) {
            try {
              spMeta = JSON.parse(spData.source_row_id);
            } catch {}
          }
          const leasedSeats = contractSeatsMap[c.contract.id] || 0;
          const seatRateInr = contractSeatRateMap[c.contract.id] || 0;
          const totalSpaceDesks = Number(spMeta.workstations_count || 0) || bldgData?.total_seats || 0;

          const approvalStr = String(c.contract.approval_status || "");
          const rowStatusQuality =
            approvalStr === "submitted" || approvalStr === "pending"
              ? "pending_approval"
              : approvalStr === "rejected"
              ? "rejected"
              : (allocatedMonthlyBase <= 0 && fitoutDays <= 0 && effectiveStatus === "active") || !c.contract.start_date || !c.contract.end_date || areaSqft <= 0
              ? "review_required"
              : "verified";

          const isHeadLeaseRow =
            String((c.contract as any)?.contract_type || "").toLowerCase() === "head_lease" ||
            String((c.contract as any)?.direction || "").toLowerCase() === "payable";

          rows.push({
            type: isHeadLeaseRow ? "head_lease" : "contract",
            direction: isHeadLeaseRow ? "payable" : "receivable",
            row_class: isHeadLeaseRow
              ? "row_head_lease_payable"
              : effectiveStatus === "holding_over"
                ? "row_holding_over_red"
                : effectiveStatus === "notice_served"
                ? "row_notice_amber"
                : effectiveStatus === "future"
                ? "row_future_blue"
                : "row_normal",
            id: spacesToEmit.length > 1 ? `${c.contract.id}-${spId}` : c.contract.id,
            contract_code: c.contract.contract_code,
            space_id: spId,
            space_code: spData?.space_code || "—",
            space_name: spData?.space_name || "—",
            floor: parseFloorInfo(spData).floor,
            floor_name: parseFloorInfo(spData).floor_name,
            space_type: (spData as any)?.space_type || "Commercial Office",
            asset_class: deriveAssetClass((spData as any)?.space_type, (spData as any)?.asset_class),
            property_id: propData?.id || c.property?.id || bldgData?.property_id || "",
            property_name: propData?.property_name || c.property?.property_name || "—",
            building_name: bldgData?.building_name || c.building?.building_name || "—",
            occupant_id: c.contract.occupant_id,
            occupant_name: c.occupant?.occupant_name || "—",
            occupant_code: c.occupant?.occupant_code || "—",
            occupant_trade_name: occMeta.trade_name || (c.occupant as any)?.trade_name || c.occupant?.occupant_name || "—",
            industry: occMeta.industry || (c.occupant as any)?.industry || "—",
            is_critical: (c.occupant as any)?.is_critical ?? false,
            area_sqft: areaSqft,
            carpet_area_sqft: carpetAreaSqft,
            seats: leasedSeats || totalSpaceDesks || 0,
            leased_seats: leasedSeats,
            workstations_capacity: Number(spMeta.workstations_count || 0),
            billing_model: (c.contract as any)?.billing_model || "area",
            contract_type: (c.contract as any)?.contract_type || "lease_deed",
            start_date: c.contract.start_date,
            end_date: c.contract.end_date,
            expiry_date: c.contract.end_date,
            commencement_date: rcdDate,
            rcd_date: rcdDate,
            fitout_days: fitoutDays,
            cam_payable_during_fitout: finMeta.cam_payable_during_fitout === true,
            days_to_expiry: daysToExpiry,
            lock_in_end_date: lockInEnd,
            notice_period_months: noticeMonths,
            status: effectiveStatus,
            approval_status: c.contract.approval_status || "approved",
            escalation_summary: escData?.summary || "—",
            next_escalation_date: escData?.date || null,
            next_escalation_uplift_inr: isLeasing ? null : (escData?.uplift || 0),
            data_quality_status: rowStatusQuality,
            renewal_stage: (c.contract as any)?.renewal_stage || (daysToExpiry < 90 ? "Discussion" : "—"),

            // FINANCIAL FIELDS — ROLE MASKING APPLIED HERE (§3.3 & §7.3)
            is_financial_masked: isLeasing,
            gstin: isLeasing ? null : (c.occupant as any)?.gst_number || null,
            current_rate_per_sqft: isLeasing ? null : currentRate > 0 ? Math.round(currentRate * 100) / 100 : null,
            rate_per_seat: isLeasing ? null : seatRateInr || null,
            monthly_base_rent: isLeasing ? null : Math.round(allocatedMonthlyBase * 100) / 100,
            cam_monthly_inr: isLeasing ? null : Math.round(camMonthly * 100) / 100,
            gross_monthly_recurring_inr: isLeasing ? null : Math.round(grossMonthly * 100) / 100,
            deposit_required_amount: isLeasing ? null : Math.round(depRequired * 100) / 100,
            deposit_held_amount: isLeasing ? null : Math.round(depHeld * 100) / 100,
            deposit_shortfall: isLeasing ? null : Math.round(depShortfall * 100) / 100,
            deposit_status: resolvedDepositStatus,
            outstanding_amount_inr: isLeasing ? null : Math.round(rawArrears * 100) / 100,
            has_arrears: hasArrears,
            arrears_status: hasArrears ? "Yes" : "No", // Leasing sees ONLY this boolean indicator
            aging_bucket: isLeasing ? null : agingBucket,
          });
        }
      }
    }

    // 7. Include Vacant & Uncontracted Spaces (RR-03)
    for (const sp of propertyFilteredSpaces) {
      if (!occupiedSpaceIds.has(sp.space.id)) {
        const area = sp.space.chargeable_area_sqft ? parseFloat(sp.space.chargeable_area_sqft) : 0;
        // RR-33: Only use actual asking rate if saved, never invent ₹85/sqft
        const askingRate = (sp.space as any)?.asking_rate_sqft ? parseFloat((sp.space as any).asking_rate_sqft) : null;
        const askingRent = askingRate ? area * askingRate : null;
        // RR-79: Use per-unit workstations_count from space.source_row_id, never copy whole building.total_seats
        let vacantSeats = 0;
        if (sp.space.source_row_id && typeof sp.space.source_row_id === "string" && sp.space.source_row_id.trim().startsWith("{")) {
          try {
            const spMeta = JSON.parse(sp.space.source_row_id);
            const ws = Number(spMeta.workstations_count ?? spMeta.seats ?? spMeta.seats_count ?? 0);
            if (Number.isFinite(ws) && ws > 0) vacantSeats = Math.round(ws);
          } catch {}
        }

        rows.push({
          type: "vacant_space",
          row_class: "row_vacant_grey",
          id: `space-${sp.space.id}`,
          contract_code: "—",
          space_id: sp.space.id,
          space_code: sp.space.space_code,
          space_name: sp.space.space_name,
          floor: parseFloorInfo(sp.space).floor,
          floor_name: parseFloorInfo(sp.space).floor_name,
          space_type: (sp.space as any)?.space_type || "Commercial Office",
          asset_class: deriveAssetClass((sp.space as any)?.space_type, (sp.space as any)?.asset_class),
          occupant_id: null,
          occupant_name: "(Vacant Space)",
          occupant_code: "—",
          occupant_trade_name: "—",
          industry: "—",
          is_critical: false,
          area_sqft: area,
          carpet_area_sqft: (sp.space as any)?.carpet_area_sqft ? parseFloat((sp.space as any).carpet_area_sqft) : 0,
          seats: vacantSeats,
          billing_model: "area",
          contract_type: "—",
          monthly_base_rent: 0,
          cam_monthly_inr: 0,
          gross_monthly_recurring_inr: 0,
          current_rate_per_sqft: null,
          asking_rent: isLeasing ? null : askingRent,
          asking_rate_per_sqft: askingRate,
          start_date: "—",
          end_date: "—",
          expiry_date: "—",
          days_to_expiry: null,
          lock_in_end_date: null,
          notice_period_months: null,
          status: "vacant",
          approval_status: "—",
          property_name: sp.property?.property_name || "—",
          building_name: sp.building?.building_name || "—",
          has_arrears: false,
          arrears_status: "No",
          outstanding_amount_inr: 0,
          aging_bucket: "—",
          data_quality_status: "verified",
          renewal_stage: "Available",
        });
      }
    }

    // 8. In Forecast View: Include Deals weighted by probability (amber italic rows)
    let totalWeightedPipelineRent = 0;

    if (viewType === "forecast" && !scope.hasDelegatedAccess) {
      const scopedSpaceIds = propertyFilteredSpaces.map((s) => s.space.id);
      const isPropertyFiltered = Boolean(propertyId && propertyId !== "all");
      if (!isPropertyFiltered || scopedSpaceIds.length > 0) {
        const dealConditions = [
          eq(deal.org_id, auth.orgId),
          sql`${deal.deleted_at} IS NULL`,
          sql`${deal.deal_stage} NOT IN ('lost', 'won')`,
        ];
        if (clientAccountId) dealConditions.push(eq(deal.client_account_id, clientAccountId));
        if (isPropertyFiltered) dealConditions.push(inArray(deal.space_id, scopedSpaceIds));

        const dealsList = await db
          .select()
          .from(deal)
          .where(and(...dealConditions));

        for (const d of dealsList) {
        const prob = d.probability_percent || 0;
        const estRent = d.estimated_rent_inr ? parseFloat(d.estimated_rent_inr) : 0;
        const weightedRent = (estRent * prob) / 100;
        totalWeightedPipelineRent += weightedRent;

        rows.push({
          type: "forecast_deal",
          row_class: "row_forecast_amber_italic",
          id: `deal-${d.id}`,
          contract_code: `DEAL-${d.deal_code}`,
          space_id: d.space_id,
          space_code: "Pipeline",
          space_name: d.deal_name,
          floor: 1,
          space_type: "Commercial Office",
          occupant_id: d.occupant_id,
          occupant_name: `Deal: ${d.deal_name} (${prob}%)`,
          occupant_code: "—",
          occupant_trade_name: d.deal_name,
          industry: "Prospective",
          is_critical: false,
          area_sqft: d.estimated_area_sqft ? parseFloat(d.estimated_area_sqft) : 0,
          carpet_area_sqft: 0,
          seats: 0,
          billing_model: "area",
          contract_type: "lease_deed",
          monthly_base_rent: isLeasing ? null : weightedRent,
          unweighted_rent: isLeasing ? null : estRent,
          cam_monthly_inr: 0,
          gross_monthly_recurring_inr: isLeasing ? null : weightedRent,
          current_rate_per_sqft: null,
          probability_percent: prob,
          start_date: d.estimated_start_date || asOfDateStr,
          end_date: "—",
          expiry_date: "—",
          days_to_expiry: null,
          lock_in_end_date: null,
          notice_period_months: null,
          status: `deal_${d.deal_stage}`,
          approval_status: "pipeline",
          property_name: "Pipeline",
          building_name: "Pipeline",
          has_arrears: false,
          arrears_status: "No",
          outstanding_amount_inr: 0,
          aging_bucket: "—",
          data_quality_status: "draft",
          renewal_stage: `Pipeline (${d.deal_stage})`,
        });
        }
      }
    }

    // RR-49: Sort rows ascending by floor (Ground Floor 0 -> 1st -> 2nd -> ... -> 9th)
    rows.sort((a, b) => {
      const floorA = typeof a.floor === "number" ? a.floor : parseInt(String(a.floor), 10) || 0;
      const floorB = typeof b.floor === "number" ? b.floor : parseInt(String(b.floor), 10) || 0;
      if (floorA !== floorB) return floorA - floorB;
      return (a.space_name || "").localeCompare(b.space_name || "");
    });

    // 9. Calculate Totals (S-10 Strict Rule: Deals NEVER add to "Monthly base" total!)
    const contractRows = rows.filter((r) => r.type === "contract" || r.type === "occupied_space");
    const vacantRows = rows.filter((r) => r.type === "vacant_space");
    const dealRows = rows.filter((r) => r.type === "forecast_deal");

    // Deduplicate occupied area across shared/duplicate leases on the same unit so occupied area never exceeds building area
    const seenOccupiedSpaceIds = new Set<string>();
    let rawOccupiedArea = 0;
    for (const r of contractRows) {
      if (r.space_id) {
        if (seenOccupiedSpaceIds.has(r.space_id)) continue;
        seenOccupiedSpaceIds.add(r.space_id);
      }
      rawOccupiedArea += r.area_sqft || 0;
    }

    // Strictly contracts & occupied spaces for base rent (§S-10), rounded cleanly against float noise (RR-68)
    // RR-70: Include head-lease-only spaces (no sublease yet) in totalLeasableArea so area never vanishes
    const headLeaseRows = rows.filter((r) => r.type === "head_lease");
    let headLeaseOnlyArea = 0;
    for (const hl of headLeaseRows) {
      if (hl.space_id && !seenOccupiedSpaceIds.has(hl.space_id)) {
        seenOccupiedSpaceIds.add(hl.space_id);
        headLeaseOnlyArea += hl.area_sqft || 0;
      }
    }
    const totalMonthlyBaseRent = Math.round(contractRows.reduce((sum, r) => sum + (r.monthly_base_rent || 0), 0) * 100) / 100;
    const totalOccupiedArea = Math.round(rawOccupiedArea * 100) / 100;
    const totalVacantArea = Math.round(vacantRows.reduce((sum, r) => sum + (r.area_sqft || 0), 0) * 100) / 100;
    const totalLeasableArea = Math.round((totalOccupiedArea + totalVacantArea + headLeaseOnlyArea) * 100) / 100;
    const vacancyRatePercent = totalLeasableArea > 0 ? (totalVacantArea / totalLeasableArea) * 100 : 0;
    const totalArrears = Math.round(contractRows.reduce((sum, r) => sum + (r.outstanding_amount_inr || 0), 0) * 100) / 100;

    // Formula F-24: WALE (Weighted Average Lease Expiry in years, RR-09)
    let waleNumerator = 0;
    let waleDenominator = 0;
    let exceptionsCount = 0;

    const realContracts = contractRows.filter((r) => r.type === "contract" && r.days_to_expiry && r.days_to_expiry > 0);
    realContracts.forEach((r) => {
      const remainingYears = (r.days_to_expiry as number) / 365.25;
      const weight = (r.monthly_base_rent || 0) > 0 ? r.monthly_base_rent : (r.area_sqft || 0);
      waleNumerator += remainingYears * weight;
      waleDenominator += weight;
    });

    // RR-75: Count exceptions across ALL active/holding-over contracts (including expired/days_to_expiry <= 0)
    contractRows
      .filter((r) => r.type === "contract")
      .forEach((r) => {
        if ((r.days_to_expiry !== null && r.days_to_expiry <= 90) || r.has_arrears || r.status === "holding_over") {
          exceptionsCount++;
        }
      });

    const waleYears = waleDenominator > 0 ? Math.round((waleNumerator / waleDenominator) * 100) / 100 : 0;

    // Phase 3: Mixed-use asset-class breakdown (reconciles 100% with portfolio totals)
    const assetClassBreakdown = computeAssetClassBreakdown([
      ...contractRows.map((r) => ({
        asset_class: r.asset_class,
        space_type: r.space_type,
        area_sqft: r.area_sqft || 0,
        is_occupied: true,
        monthly_base_rent: r.monthly_base_rent || 0,
      })),
      ...vacantRows.map((r) => ({
        asset_class: r.asset_class,
        space_type: r.space_type,
        area_sqft: r.area_sqft || 0,
        is_occupied: false,
        monthly_base_rent: 0,
      })),
    ]);

    return NextResponse.json({
      success: true,
      as_of_date: asOfDateStr,
      view: viewType,
      is_leasing_role: isLeasing,
      summary: {
        total_spaces_count: propertyFilteredSpaces.length,
        total_monthly_base_rent: isLeasing ? null : totalMonthlyBaseRent,
        weighted_pipeline_rent: isLeasing ? null : totalWeightedPipelineRent, // Separate pipeline total per S-10!
        total_occupied_area_sqft: totalOccupiedArea,
        total_vacant_area_sqft: totalVacantArea,
        total_leasable_area_sqft: totalLeasableArea,
        occupancy_rate_percent: totalLeasableArea > 0 ? Math.round(((totalLeasableArea - totalVacantArea) / totalLeasableArea) * 1000) / 10 : 0,
        vacancy_rate_percent: Math.round(vacancyRatePercent * 10) / 10,
        active_contracts_count: contractRows.length,
        vacant_spaces_count: vacantRows.length,
        forecast_deals_count: dealRows.length,
        total_outstanding_arrears: isLeasing ? null : totalArrears,
        wale_years: waleYears,
        exceptions_count: exceptionsCount,
        asset_class_breakdown: assetClassBreakdown,
      },
      rows,
    });
  } catch (err: any) {
    console.error("Error generating rent roll register:", err);
    return NextResponse.json(
      { error: "Failed to generate rent roll register", message: err.message },
      { status: 500 }
    );
  }
}
