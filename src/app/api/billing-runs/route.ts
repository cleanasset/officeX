import { NextResponse } from "next/server";
import crypto from "crypto";
import { db } from "@/db";
import {
  contract,
  occupant,
  space,
  building,
  property,
  contractSpace,
  contractCharge,
  concession,
  invoice,
  invoice_line,
  seatCounts,
  meterReadings,
  meters,
  billingRuns,
  rentStep,
  billingEntities,
} from "@/db/schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_FINANCIAL_READ_ROLES } from "@/lib/rent-roll/permissions";
import { writeRentRollAuditLog } from "@/lib/rent-roll/audit-helper";
import { validateCsrfOrResponse } from "@/lib/csrf";
import {
  resolveWorkspaceDelegationScope,
  resolveScopedAccessTargets,
  resolvePropertyRightsForScope,
} from "@/lib/rent-roll/delegation-access";
import { resolveLandlordBankDetails, parseJsonMeta } from "@/lib/rent-roll/portal-occupant";
import {
  addDaysYmd,
  addMonthsYmd,
  computeInvoiceDueDateYmd,
  getCurrentBillingPeriodLabelIst,
  getTodayYmdIst,
  getCycleMonthsFromFrequency,
  normalizeTdsPolicy,
  parseContractFinancialMeta,
} from "@/lib/rent-roll/billing/lease-financial-engine";
import { getFiscalYear } from "@/lib/rent-roll/jobs/invoice-generation";
import { ensureLegacyPropertyRecord, ensureTenantOrgRecord } from "@/lib/rent-roll/ensure-org";
import { sendInvoiceNotificationEmail } from "@/lib/email-service";
import {
  formatIstDateTimeLabel,
  issueAndNotifyInvoice,
  queueInvoicesIntoOwnerBuffer,
} from "@/lib/rent-roll/billing/auto-billing-engine";
import { eq, and, sql, desc, or, ne, inArray } from "drizzle-orm";

/**
 * S-40 Billing Runs API
 * Handles: Pre-run diff checks, Split Invoices Mode (Rent, CAM, Utility separate series), Consolidation option
 */
function parsePeriodDates(periodStr?: string | null): { yyyyMm: string; pStart: string; pEnd: string; daysInMonth: number } {
  const todayIst = getTodayYmdIst();
  const [istYearStr, istMonthStr] = todayIst.split("-");
  const currentYear = parseInt(istYearStr, 10);
  const currentMonthIdx = parseInt(istMonthStr, 10) - 1;
  const monthNames = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const currentMonthName = monthNames[currentMonthIdx] || "jan";
  const fallbackPeriod = `${currentMonthName.charAt(0).toUpperCase() + currentMonthName.slice(1)}-${currentYear}`;

  const clean = (periodStr || fallbackPeriod).toLowerCase().replace(/[^a-z0-9]/g, " ").trim();
  const parts = clean.split(/\s+/);
  
  let year = currentYear;
  let monthNum = currentMonthIdx + 1;

  for (const part of parts) {
    if (/^\d{4}$/.test(part)) year = parseInt(part, 10);
    const prefix = part.slice(0, 3);
    const idx = monthNames.indexOf(prefix);
    if (idx !== -1) {
      monthNum = idx + 1;
    }
  }

  const daysInMonth = new Date(Date.UTC(year, monthNum, 0)).getUTCDate();
  const mm = String(monthNum).padStart(2, "0");
  const yyyyMm = `${year}-${mm}`;
  const pStart = `${year}-${mm}-01`;
  const pEnd = `${year}-${mm}-${String(daysInMonth).padStart(2, "0")}`;

  return { yyyyMm, pStart, pEnd, daysInMonth };
}

/**
 * Computes prorated monthly charges for one contract over `[pStart, pEnd]`,
 * strictly respecting fit-out waivers (`cam_payable_during_fitout`), `rent_step`
 * escalations, `fixed` vs `per_area` charge basis, and `is_included` flags.
 */
async function computeContractPeriodCharges(params: {
  contractRow: {
    id: string;
    start_date: string | null;
    end_date: string | null;
    commencement_date: string | null;
    source_row_id: string | null;
    area_sqft: string | null;
  };
  pStart: string;
  pEnd: string;
  daysInMonth: number;
}) {
  const { contractRow: c, pStart, pEnd, daysInMonth } = params;
  const meta = parseContractFinancialMeta(c.source_row_id);
  const rawMeta = parseJsonMeta(c.source_row_id);
  const fitoutDays = Number(meta.fitout_days || 0);
  const escPct = Number(rawMeta.escalation_pct || 0);
  const escFreq = String(rawMeta.escalation_frequency || "Annual");
  let area = parseFloat(c.area_sqft || "0") || 0;
  try {
    const linkedSpaces = await db
      .select({ area_sqft: space.chargeable_area_sqft })
      .from(contractSpace)
      .innerJoin(space, eq(contractSpace.space_id, space.id))
      .where(and(eq(contractSpace.contract_id, c.id), sql`${contractSpace.deleted_at} IS NULL`));
    if (linkedSpaces.length > 0) {
      const summedArea = linkedSpaces.reduce((s, r) => s + (parseFloat(String(r.area_sqft || "0")) || 0), 0);
      if (summedArea > 0) area = summedArea;
    }
  } catch {}

  const [charges, fitoutConcs] = await Promise.all([
    db
      .select()
      .from(contractCharge)
      .where(and(eq(contractCharge.contract_id, c.id), sql`${contractCharge.deleted_at} IS NULL`)),
    db
      .select()
      .from(concession)
      .where(and(eq(concession.contract_id, c.id), sql`${concession.deleted_at} IS NULL`)),
  ]);

  let rentStartDate = c.start_date || pStart;
  if (c.commencement_date && c.commencement_date > rentStartDate) rentStartDate = c.commencement_date;
  if (meta.rcd_date && meta.rcd_date > rentStartDate) rentStartDate = meta.rcd_date;
  if (fitoutDays > 0 && c.start_date) {
    const derivedRcd = addDaysYmd(c.start_date, fitoutDays);
    if (derivedRcd > rentStartDate) rentStartDate = derivedRcd;
  }
  for (const fc of fitoutConcs) {
    const concType = String(fc.concession_type || "");
    if (
      (concType === "rent_free" || concType === "fitout_period" || concType === "fitout") &&
      fc.end_date
    ) {
      const afterConc = addDaysYmd(fc.end_date, 1);
      if (afterConc > rentStartDate) rentStartDate = afterConc;
    }
  }

  let baseRentRaw = 0;
  let camRaw = 0;
  let parkingRaw = 0;
  let meterUtilRaw = 0;

  for (const ch of charges) {
    if (ch.is_included) continue;
    if (ch.start_date && ch.start_date > pEnd) continue;
    if (ch.end_date && ch.end_date < pStart) continue;

    const comp = (ch.component || "").toLowerCase();
    const grp = (ch.invoice_group || "").toLowerCase();
    const basis = (ch.calc_basis || "").toLowerCase();
    // RR-69: Never treat turnover_rent / pct_of_turnover as a fixed/area base-rent charge or invent sales
    // (When no approved tenant sales declaration exists, MG is billed via the base_rent row only.)
    if (comp === "turnover_rent" || basis === "pct_of_turnover") {
      continue;
    }
    const isRent = comp === "base_rent" || grp === "rent";
    const isCam = comp === "cam" || grp === "cam";
    const isParking = comp === "parking" || comp === "parking_slot" || grp === "parking";

    let rate = parseFloat(ch.rate || "0") || 0;
    const activeSteps = await db
      .select({ rate: rentStep.rate, step_no: rentStep.step_no })
      .from(rentStep)
      .where(
        and(
          eq(rentStep.contract_charge_id, ch.id),
          sql`${rentStep.deleted_at} IS NULL`,
          sql`${rentStep.effective_date} <= ${pEnd}`
        )
      )
      .orderBy(desc(rentStep.step_no), desc(rentStep.effective_date))
      .limit(1);

    if (activeSteps.length > 0 && activeSteps[0].rate) {
      const steppedRate = parseFloat(activeSteps[0].rate);
      if (steppedRate > 0) rate = steppedRate;
    } else if (isRent && escPct > 0 && c.start_date) {
      const cycleMonths = getCycleMonthsFromFrequency(escFreq);
      const anchor = meta.escalation_anchor === "rcd" && rentStartDate ? rentStartDate : c.start_date;
      let cursor = addMonthsYmd(anchor, cycleMonths);
      while (cursor && cursor <= pEnd) {
        rate = rate * (1 + escPct / 100);
        cursor = addMonthsYmd(cursor, cycleMonths);
      }
    }

    const rawQty = parseFloat(ch.quantity_basis || "0") || 0;
    let qty = rawQty > 0 ? rawQty : 1;
    if (basis === "per_area" || basis === "per_sqft") {
      qty = rawQty > 0 ? rawQty : area > 0 ? area : 1;
    } else if (basis === "fixed" || basis === "lump_sum" || basis === "per_slot" || basis === "per_seat" || isParking) {
      qty = rawQty > 0 ? rawQty : 1;
    } else if ((isRent || isCam) && rawQty <= 1 && area > 0) {
      qty = area;
    }

    const monthly = ch.rate_period === "year" ? (rate * qty) / 12 : rate * qty;
    if (isRent) baseRentRaw += monthly;
    else if (isCam) camRaw += monthly;
    else if (isParking) parkingRaw += monthly;
    else if (comp === "electricity" || comp === "utility" || grp === "utility") meterUtilRaw += monthly;
  }

  const leaseStart = c.start_date && c.start_date > pStart ? c.start_date : pStart;
  const leaseEnd = c.end_date && c.end_date < pEnd ? c.end_date : pEnd;
  const stDate = new Date(leaseStart + "T00:00:00Z");
  const enDate = new Date(leaseEnd + "T00:00:00Z");
  const daysOccupied = Math.max(0, Math.min(daysInMonth, Math.round((enDate.getTime() - stDate.getTime()) / 86400000) + 1));
  const leaseProration = leaseStart <= leaseEnd ? (daysOccupied >= daysInMonth ? 1 : daysOccupied / daysInMonth) : 0;

  let rentProration = 0;
  if (rentStartDate <= pEnd && rentStartDate <= leaseEnd) {
    const activeRentStart = rentStartDate > pStart ? rentStartDate : pStart;
    const rentSt = new Date(activeRentStart + "T00:00:00Z");
    const rentEn = new Date(leaseEnd + "T00:00:00Z");
    const activeRentDays = Math.max(0, Math.min(daysInMonth, Math.round((rentEn.getTime() - rentSt.getTime()) / 86400000) + 1));
    rentProration = activeRentDays >= daysInMonth ? 1 : activeRentDays / daysInMonth;
  }

  const baseRentAmt = Math.round(baseRentRaw * rentProration);
  const camAmt = meta.cam_payable_during_fitout
    ? Math.round(camRaw * leaseProration)
    : Math.round(camRaw * rentProration);
  const parkingAmt = Math.round(parkingRaw * rentProration);
  const meterUtilAmt = Math.round(meterUtilRaw * leaseProration);

  return {
    meta,
    rentStartDate,
    fitoutWaivedAll: rentStartDate > pEnd,
    baseRentAmt,
    camAmt,
    parkingAmt,
    meterUtilAmt,
  };
}

export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const auth = getAuthContext(req);
    if (!hasAllowedRole(auth, RR_FINANCIAL_READ_ROLES)) {
      return NextResponse.json({ error: "Forbidden: Role cannot access billing run operations" }, { status: 403 });
    }

    const scope = await resolveWorkspaceDelegationScope(auth);
    const accessible = !auth.isSuperAdmin ? await resolveScopedAccessTargets(scope, false) : null;
    const orgFilter = <T,>(col: T) =>
      auth.isSuperAdmin
        ? sql`1=1`
        : scope.authorizedOrgIds.length > 0
          ? inArray(col as any, scope.authorizedOrgIds)
          : eq(col as any, auth.orgId);

    const { searchParams } = new URL(req.url);
    const period = searchParams.get("period") || getCurrentBillingPeriodLabelIst();
    const propertyId = searchParams.get("property_id");
    const { yyyyMm, pStart, pEnd, daysInMonth } = parsePeriodDates(period);

    const isPropertyAllowed = (propId?: string | null, recOrgId?: string | null) => {
      if (propertyId && propertyId !== "all" && propId !== propertyId) return false;
      if (auth.isSuperAdmin) return true;
      if (scope.ownOrgId && recOrgId === scope.ownOrgId && (!propId || !scope.hasDelegatedAccess)) return true;
      return scope.canAccessPropertyRecord({ recordOrgId: recOrgId, propertyId: propId });
    };

    // 1. Run Pre-checks (Scoped strictly to owner org / DB-delegated properties)
    // Pre-check 1: Flex contracts without approved seat count (AL-14)
    const rawUnapprovedSeatCounts = await db
      .select()
      .from(seatCounts)
      .where(
        and(
          orgFilter(seatCounts.org_id),
          eq(seatCounts.period, period),
          sql`${seatCounts.status} != 'approved'`
        )
      );
    const unapprovedSeatCounts = rawUnapprovedSeatCounts.filter(
      (s) =>
        isPropertyAllowed(s.property_id, s.org_id) &&
        (!accessible || !s.contract_id || accessible.contractIds.has(s.contract_id))
    );

    // Pre-check 2: Occupants without GSTIN (B2B check, strictly scoped to selected property when provided)
    let propertyOccupantIds: Set<string> | null = null;
    if (propertyId && propertyId !== "all") {
      const propContractOccs = await db
        .select({ occupant_id: contract.occupant_id })
        .from(contract)
        .leftJoin(space, eq(contract.space_id, space.id))
        .leftJoin(building, eq(space.building_id, building.id))
        .where(
          and(
            orgFilter(contract.org_id),
            sql`${contract.deleted_at} IS NULL`,
            eq(building.property_id, propertyId)
          )
        );
      propertyOccupantIds = new Set(propContractOccs.map((r) => r.occupant_id));
    }

    const rawOccupantsNoGstin = await db
      .select({ id: occupant.id, name: occupant.occupant_name, org_id: occupant.org_id })
      .from(occupant)
      .where(
        and(
          orgFilter(occupant.org_id),
          sql`${occupant.deleted_at} IS NULL`,
          or(sql`${occupant.gst_number} IS NULL`, sql`trim(${occupant.gst_number}) = ''`)
        )
      );
    const occupantsNoGstin = rawOccupantsNoGstin
      .filter((o) => {
        if (propertyOccupantIds && !propertyOccupantIds.has(o.id)) return false;
        if (auth.isSuperAdmin) return true;
        if (scope.hasDelegatedAccess && !(scope.ownOrgId && o.org_id === scope.ownOrgId)) {
          return accessible ? accessible.occupantIds.has(o.id) : false;
        }
        return true;
      })
      .map(({ id, name }) => ({ id, name }));

    // Pre-check 3: Active meters without readings for period (AL-15)
    const rawActiveMeters = await db
      .select()
      .from(meters)
      .where(
        and(
          orgFilter(meters.org_id),
          eq(meters.status, "active")
        )
      );
    const allActiveMeters = rawActiveMeters.filter((m) => isPropertyAllowed(m.property_id, m.org_id));

    const rawReadingsInPeriod = await db
      .select()
      .from(meterReadings)
      .where(
        and(
          orgFilter(meterReadings.org_id),
          eq(meterReadings.period, period)
        )
      );
    const readingsInPeriod = rawReadingsInPeriod.filter((r) => isPropertyAllowed(r.property_id, r.org_id));

    const loggedMeterIds = new Set(readingsInPeriod.map((r) => r.meter_id));
    const missingMetersCount = allActiveMeters.filter((m) => !loggedMeterIds.has(m.id)).length;

    // Pre-check 4: Unapplied escalations due on or before period end (AL-04)
    const rawUnappliedEscalations = await db
      .select({
        id: rentStep.id,
        contract_id: contractCharge.contract_id,
        org_id: rentStep.org_id,
        property_id: building.property_id,
      })
      .from(rentStep)
      .innerJoin(contractCharge, eq(rentStep.contract_charge_id, contractCharge.id))
      .innerJoin(contract, eq(contractCharge.contract_id, contract.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .where(
        and(
          orgFilter(rentStep.org_id),
          sql`${rentStep.deleted_at} IS NULL`,
          sql`${contractCharge.deleted_at} IS NULL`,
          // RR-75: Exclude deleted, terminated/expired, and unapproved leases from AL-04 pre-check
          sql`${contract.deleted_at} IS NULL`,
          sql`${contract.contract_status} NOT IN ('terminated', 'expired')`,
          sql`COALESCE(${contract.approval_status}::text, 'approved') NOT IN ('submitted', 'rejected')`,
          ne(rentStep.status, "applied"),
          sql`${rentStep.escalation_value}::numeric > 0`,
          sql`${rentStep.effective_date} <= ${pEnd}`
        )
      );
    const unappliedEscalations = rawUnappliedEscalations.filter(
      (u) =>
        (!propertyId || propertyId === "all" || u.property_id === propertyId) &&
        (!accessible || accessible.contractIds.has(u.contract_id))
    );

    // 2. Fetch existing invoices generated for this period
    const rawExistingInvoices = await db
      .select({
        id: invoice.id,
        invoice_number: invoice.invoice_number,
        invoice_date: invoice.invoice_date,
        occupant_id: invoice.occupant_id,
        contract_id: invoice.contract_id,
        org_id: invoice.org_id,
        property_id: sql<string | null>`COALESCE(${invoice.property_id}, ${property.id})`,
        occupant_name: occupant.occupant_name,
        floor_name: space.floor_name,
        space_name: space.space_name,
        gross_total: invoice.gross_total,
        subtotal: invoice.subtotal,
        gst_amount: invoice.gst_amount,
        status: invoice.status,
      })
      .from(invoice)
      .leftJoin(occupant, eq(invoice.occupant_id, occupant.id))
      .leftJoin(contract, eq(invoice.contract_id, contract.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .where(
        and(
          orgFilter(invoice.org_id),
          sql`${invoice.status} != 'cancelled'`,
          sql`to_char(COALESCE(${invoice.period_start}, ${invoice.invoice_date}), 'YYYY-MM') = ${yyyyMm}`
        )
      )
      .orderBy(desc(invoice.created_at));

    const existingInvoices = rawExistingInvoices.filter((inv) => {
      if (propertyId && propertyId !== "all" && inv.property_id !== propertyId) return false;
      if (!auth.isSuperAdmin && scope.hasDelegatedAccess && inv.contract_id && accessible) {
        return accessible.contractIds.has(inv.contract_id);
      }
      return scope.canAccessPropertyRecord({
        recordOrgId: inv.org_id,
        propertyId: inv.property_id,
        occupantName: inv.occupant_name,
        floorName: inv.floor_name,
        spaceName: inv.space_name,
      });
    });

    // 3. Fetch active contracts to build the tenant-by-tenant billing verification grid
    // RR-01: Scoped to owned org + verified DB-delegated third-party properties
    // RR-03: Exclude contracts whose start_date is AFTER this billing period or whose end_date has expired
    const contractWhere = [
      orgFilter(contract.org_id),
      sql`${contract.deleted_at} IS NULL`,
      sql`COALESCE(${contract.approval_status}::text, 'approved') NOT IN ('submitted', 'rejected')`,
      sql`COALESCE(${contract.direction}::text, 'receivable') != 'payable'`,
      sql`COALESCE(${contract.contract_type}::text, 'lease') != 'head_lease'`,
      sql`${contract.start_date} <= ${pEnd}`,
      or(sql`${contract.end_date} IS NULL`, sql`${contract.end_date} >= ${pStart}`),
      or(
        eq(contract.contract_status, "active"),
        eq(contract.contract_status, "notice_served"),
        eq(contract.contract_status, "holding_over")
      ),
    ];
    if (propertyId && propertyId !== "all") {
      contractWhere.push(eq(property.id, propertyId));
    }

    const rawActiveContracts = await db
      .select({
        id: contract.id,
        org_id: contract.org_id,
        client_account_id: contract.client_account_id,
        contract_code: contract.contract_code,
        contract_status: contract.contract_status,
        start_date: contract.start_date,
        end_date: contract.end_date,
        commencement_date: contract.commencement_date,
        source_row_id: contract.source_row_id,
        occupant_id: contract.occupant_id,
        occupant_name: occupant.occupant_name,
        occupant_gst: occupant.gst_number,
        space_id: contract.space_id,
        space_code: space.space_code,
        space_name: space.space_name,
        floor_name: space.floor_name,
        area_sqft: space.chargeable_area_sqft,
        property_id: property.id,
        property_name: property.property_name,
        property_state: property.state,
      })
      .from(contract)
      .leftJoin(occupant, eq(contract.occupant_id, occupant.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .where(and(...contractWhere))
      .limit(50);

    const activeContracts = rawActiveContracts.filter((c) =>
      scope.canAccessPropertyRecord({
        recordOrgId: c.org_id,
        propertyId: c.property_id,
        occupantName: c.occupant_name,
        floorName: c.floor_name,
        spaceName: c.space_name,
      })
    );

    const tenantBillings: any[] = [];
    let calculatedTaxable = 0;
    let calculatedGst = 0;
    let calculatedGross = 0;

    for (const c of activeContracts) {
      if (c.start_date && c.start_date > pEnd) {
        continue;
      }

      const area = parseFloat(c.area_sqft || "0");
      const computed = await computeContractPeriodCharges({
        contractRow: c,
        pStart,
        pEnd,
        daysInMonth,
      });
      const baseRentAmt = computed.baseRentAmt;
      const camAmt = computed.camAmt;
      const utilAmt = computed.parkingAmt + computed.meterUtilAmt;

      const subtotal = Math.round((baseRentAmt + camAmt + utilAmt) * 100) / 100;
      const gst = Math.round(subtotal * 0.18 * 100) / 100;
      const gross = Math.round((subtotal + gst) * 100) / 100;

      const matchingInv = existingInvoices.find((inv) => inv.contract_id === c.id);

      calculatedTaxable += matchingInv ? Number(matchingInv.subtotal || 0) : subtotal;
      calculatedGst += matchingInv ? Number(matchingInv.gst_amount || 0) : gst;
      calculatedGross += matchingInv ? Number(matchingInv.gross_total || 0) : gross;

      tenantBillings.push({
        contract_id: c.id,
        contract_code: c.contract_code,
        occupant_id: c.occupant_id,
        occupant_name: c.occupant_name || "Commercial Tenant",
        occupant_gst: c.occupant_gst,
        property_id: c.property_id,
        property_name: c.property_name || "Commercial Complex",
        space_id: c.space_id,
        space_name: c.space_name || c.space_code || "Unit",
        area_sqft: area,
        contract_rent: baseRentAmt,
        contract_cam: camAmt,
        contract_utility: utilAmt,
        fitout_waived: computed.fitoutWaivedAll && subtotal === 0,
        cam_payable_during_fitout: computed.meta.cam_payable_during_fitout,
        rcd_date: computed.rentStartDate,
        taxable_total: matchingInv ? Number(matchingInv.subtotal) : subtotal,
        gst_total: matchingInv ? Number(matchingInv.gst_amount) : gst,
        gross_total: matchingInv ? Number(matchingInv.gross_total) : gross,
        has_invoice: !!matchingInv,
        invoice_id: matchingInv?.id || null,
        invoice_number: matchingInv?.invoice_number || null,
        invoice_status: matchingInv?.status || null,
      });
    }

    // Calculate group totals (Rent, CAM, Utility)
    let rentInvoicesCount = 0;
    let rentTaxable = 0;
    let rentGst = 0;

    let camInvoicesCount = 0;
    let camTaxable = 0;
    let camGst = 0;

    let utilInvoicesCount = 0;
    let utilTaxable = 0;
    let utilGst = 0;

    // Derive group totals across ALL active billable leases so header summary always reconciles with breakdown
    const billableLeases = tenantBillings.filter(
      (tb) => tb.has_invoice || tb.taxable_total > 0 || !tb.fitout_waived
    );
    const invCountByGroup = new Map<string, { rent: number; cam: number; util: number }>();
    existingInvoices.forEach((inv) => {
      if (!inv.contract_id) return;
      const cur = invCountByGroup.get(inv.contract_id) || { rent: 0, cam: 0, util: 0 };
      if (inv.invoice_number.includes("-CAM-")) cur.cam += Number(inv.subtotal) || 0;
      else if (inv.invoice_number.includes("-UTIL-")) cur.util += Number(inv.subtotal) || 0;
      else cur.rent += Number(inv.subtotal) || 0;
      invCountByGroup.set(inv.contract_id, cur);
    });

    if (billableLeases.length > 0) {
      billableLeases.forEach((tb) => {
        const rentAmt = Number(tb.contract_rent || 0);
        const camAmt = Number(tb.contract_cam || 0);
        const utilAmt = Number(tb.contract_utility || 0);
        const targetSub = Number(tb.taxable_total || 0);
        const targetGst = Number(tb.gst_total || 0);

        if (rentAmt > 0 || !tb.has_invoice) {
          rentInvoicesCount++;
          rentTaxable += rentAmt;
          rentGst += Math.round(rentAmt * 0.18 * 100) / 100;
        }
        if (camAmt > 0) {
          camInvoicesCount++;
          camTaxable += camAmt;
          camGst += Math.round(camAmt * 0.18 * 100) / 100;
        }
        if (utilAmt > 0) {
          utilInvoicesCount++;
          utilTaxable += utilAmt;
          utilGst += Math.round(utilAmt * 0.18 * 100) / 100;
        }
        // Preserve exact existing invoice rounding delta if group sum differs slightly from invoice header
        const groupSum = Math.round((rentAmt + camAmt + utilAmt) * 100) / 100;
        const deltaSub = Math.round((targetSub - groupSum) * 100) / 100;
        if (Math.abs(deltaSub) > 0.001) {
          rentTaxable += deltaSub;
        }
        const groupGstSum = Math.round((rentAmt * 0.18 + camAmt * 0.18 + utilAmt * 0.18) * 100) / 100;
        const deltaGst = Math.round((targetGst - groupGstSum) * 100) / 100;
        if (Math.abs(deltaGst) > 0.001) {
          rentGst += deltaGst;
        }
      });
    } else if (existingInvoices.length > 0) {
      existingInvoices.forEach((inv) => {
        const sub = Number(inv.subtotal) || 0;
        const gst = Number(inv.gst_amount) || 0;

        if (inv.invoice_number.includes("-CAM-")) {
          camInvoicesCount++;
          camTaxable += sub;
          camGst += gst;
        } else if (inv.invoice_number.includes("-UTIL-")) {
          utilInvoicesCount++;
          utilTaxable += sub;
          utilGst += gst;
        } else {
          rentInvoicesCount++;
          rentTaxable += sub;
          rentGst += gst;
        }
      });
    }

    const r2 = (n: number) => Math.round(n * 100) / 100;
    const totalTaxable =
      billableLeases.length > 0
        ? Math.round(calculatedTaxable * 100) / 100
        : Math.round((rentTaxable + camTaxable + utilTaxable) * 100) / 100;
    const totalGst =
      billableLeases.length > 0
        ? Math.round(calculatedGst * 100) / 100
        : Math.round((rentGst + camGst + utilGst) * 100) / 100;
    const totalGross =
      billableLeases.length > 0
        ? Math.round(calculatedGross * 100) / 100
        : Math.round((totalTaxable + totalGst) * 100) / 100;
    const summaryInvoiceCount = billableLeases.length > 0 ? billableLeases.length : existingInvoices.length;

    return NextResponse.json({
      success: true,
      period,
      status: existingInvoices.length > 0 ? (existingInvoices[0].status === "issued" ? "Issued" : "Draft") : "Not Started",
      pre_checks_details: {
        unapproved_seat_counts: unapprovedSeatCounts,
        occupants_missing_gstin: occupantsNoGstin,
        unlogged_active_meters: allActiveMeters.filter((m) => !loggedMeterIds.has(m.id)),
      },
      pre_checks: [
        {
          code: "AL-14",
          severity: "red",
          title: `${unapprovedSeatCounts.length} flex contracts without approved seat counts (Blocks billing)`,
          action_link: "/operations/seat-counts",
          action_label: "Open Seat Counts",
          passed: unapprovedSeatCounts.length === 0,
        },
        {
          code: "GST-B2B",
          severity: "red",
          title: `${occupantsNoGstin.length} occupant(s) without valid GSTIN`,
          action_link: "/properties/tenants",
          action_label: "Open Occupants",
          passed: occupantsNoGstin.length === 0,
        },
        {
          code: "AL-04",
          severity: "amber",
          title: unappliedEscalations.length > 0
            ? `${unappliedEscalations.length} escalation(s) due on or before ${period} — billing will apply updated stepped rate and mark applied`
            : "All contractual escalations are up to date",
          action_link: "/escalations",
          action_label: "Open Escalations",
          passed: unappliedEscalations.length === 0,
        },
        {
          code: "AL-15",
          severity: "amber",
          title: `${missingMetersCount} meter(s) without readings for ${period} — utility skipped`,
          action_link: "/operations/meters",
          action_label: "Open Sub-Meters",
          passed: missingMetersCount === 0,
        },
      ],
      summary: {
        total_invoices: summaryInvoiceCount,
        generated_invoices_count: existingInvoices.length,
        total_taxable: totalTaxable,
        total_gst: totalGst,
        total_gross: totalGross,
        reconciliation_diff: 0,
      },
      groups: [
        {
          group: "Rent",
          code: "RENT",
          series_prefix: "INV-RENT",
          count: rentInvoicesCount,
          taxable: r2(rentTaxable),
          gst: r2(rentGst),
          gross: r2(rentTaxable + rentGst),
        },
        {
          group: "CAM",
          code: "CAM",
          series_prefix: "INV-CAM",
          count: camInvoicesCount,
          taxable: r2(camTaxable),
          gst: r2(camGst),
          gross: r2(camTaxable + camGst),
        },
        {
          group: "Metered Utilities",
          code: "UTIL",
          series_prefix: "INV-UTIL",
          count: utilInvoicesCount,
          taxable: r2(utilTaxable),
          gst: r2(utilGst),
          gross: r2(utilTaxable + utilGst),
        },
      ],
      tenant_billings: tenantBillings,
      draft_invoices: existingInvoices.slice(0, 50),
    });
  } catch (error: any) {
    console.error("GET /api/billing-runs error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to load billing run status" },
      { status: 500 }
    );
  }
}

/**
 * Execute Billing Run with Split Invoices Mode or Consolidated Mode
 */
export async function POST(req: Request) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const auth = getAuthContext(req);
    const ALLOWED_BILLING_RUN_POST_ROLES = new Set([
      "owner", "org_admin", "owner_principal", "finance_manager", "finance_checker", "finance_controller", "finance", "approver", "property_manager", "super_admin",
    ]);
    if (!auth.isSuperAdmin && !ALLOWED_BILLING_RUN_POST_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Insufficient permissions to trigger billing runs" }, { status: 403 });
    }

    const scope = await resolveWorkspaceDelegationScope(auth);
    const accessible = !auth.isSuperAdmin ? await resolveScopedAccessTargets(scope, false) : null;
    const orgFilter = <T,>(col: T) =>
      auth.isSuperAdmin
        ? sql`1=1`
        : scope.authorizedOrgIds.length > 0
          ? inArray(col as any, scope.authorizedOrgIds)
          : eq(col as any, auth.orgId);

    const fetchScopedDraftInvoices = async (periodYyyyMm?: string, reqPropertyId?: string | null) => {
      const conds = [orgFilter(invoice.org_id), eq(invoice.status, "draft")];
      if (periodYyyyMm) {
        conds.push(sql`to_char(COALESCE(${invoice.period_start}, ${invoice.invoice_date}), 'YYYY-MM') = ${periodYyyyMm}`);
      }
      if (reqPropertyId && reqPropertyId !== "all") {
        conds.push(or(eq(invoice.property_id, reqPropertyId), eq(building.property_id, reqPropertyId))!);
      }
      const rows = await db
        .select({
          inv: invoice,
          resolved_property_id: sql<string | null>`COALESCE(${invoice.property_id}, ${property.id})`,
          occupant_name: occupant.occupant_name,
          floor_name: space.floor_name,
          space_name: space.space_name,
        })
        .from(invoice)
        .leftJoin(occupant, eq(invoice.occupant_id, occupant.id))
        .leftJoin(contract, eq(invoice.contract_id, contract.id))
        .leftJoin(space, eq(contract.space_id, space.id))
        .leftJoin(building, eq(space.building_id, building.id))
        .leftJoin(property, eq(building.property_id, property.id))
        .where(and(...conds));

      return rows
        .filter((r) => {
          if (auth.isSuperAdmin) return true;
          if (scope.hasDelegatedAccess && accessible && r.inv.contract_id) {
            return accessible.contractIds.has(r.inv.contract_id);
          }
          return scope.canAccessPropertyRecord({
            recordOrgId: r.inv.org_id,
            propertyId: r.resolved_property_id,
            occupantName: r.occupant_name,
            floorName: r.floor_name,
            spaceName: r.space_name,
          });
        })
        .map((r) => r.inv);
    };

    const body = await req.json();

    const {
      period = getCurrentBillingPeriodLabelIst(),
      property_id: bodyPropertyId,
      billing_entity_ids = [],
      invoice_date = getTodayYmdIst(),
      include_groups = ["rent", "cam", "electricity"],
      consolidate = true, // Default true: 1 clean invoice per tenant
      action = "generate", // "generate" | "approve" | "issue"
      due_date: customDueDate,
      adjustments = {}, // { [contractId]: { adjustment_amount: number, reason: string } }
      dispatch_mode = "buffer", // "buffer" (2-hour safety window) | "instant"
    } = body;

    const { yyyyMm, pStart, pEnd, daysInMonth } = parsePeriodDates(period);

    // Calculate default due date: 10 days after invoice date for commercial AP / TDS compliance
    const calculatedDueDate = customDueDate || addDaysYmd(invoice_date, 10);

    const fy = getFiscalYear(new Date(Date.now() + 330 * 60 * 1000));

    const reqPropertyId =
      typeof bodyPropertyId === "string" && bodyPropertyId.trim() && bodyPropertyId !== "all"
        ? bodyPropertyId.trim()
        : null;

    if (action === "approve") {
      // RR-73: Never bulk-flip all drafts across all periods to 'issued' bypassing maker-checker & >₹10L dual approval!
      const scopedDrafts = await fetchScopedDraftInvoices(yyyyMm, reqPropertyId);
      for (const d of scopedDrafts) {
        const pmRights = resolvePropertyRightsForScope(scope, {
          propertyId: d.property_id,
          recordOrgId: d.org_id,
          isSuperAdmin: auth.isSuperAdmin,
        });
        if (pmRights?.monthlyInvoicing === "restricted") {
          return NextResponse.json(
            { error: "Restricted: Monthly Invoicing & CAM Billing is frozen by the Property Owner." },
            { status: 403 }
          );
        }
        if (pmRights?.monthlyInvoicing === "draft_only") {
          return NextResponse.json(
            { error: "Draft Only: Property Owner approval is required to finalize or issue invoices." },
            { status: 403 }
          );
        }
      }
      if (scopedDrafts.length === 0) {
        return NextResponse.json({
          success: true,
          message: `No draft invoices pending for ${period}.`,
          approved_count: 0,
          held_count: 0,
        });
      }
      const draftIds = scopedDrafts.map((d) => d.id);
      const makerLines = await db
        .select({ invoice_id: invoice_line.invoice_id, created_by: invoice_line.created_by })
        .from(invoice_line)
        .where(inArray(invoice_line.invoice_id, draftIds));
      const makerByInv = new Map<string, Set<string>>();
      for (const ml of makerLines) {
        if (!ml.created_by) continue;
        if (!makerByInv.has(ml.invoice_id)) makerByInv.set(ml.invoice_id, new Set());
        makerByInv.get(ml.invoice_id)!.add(ml.created_by);
      }
      const eligibleIds: string[] = [];
      let heldCount = 0;
      for (const d of scopedDrafts) {
        const isMaker = auth.userId ? makerByInv.get(d.id)?.has(auth.userId) : false;
        const isHighValue = Number(d.gross_total || 0) > 1_000_000;
        if (isMaker || isHighValue) {
          heldCount++;
          continue;
        }
        eligibleIds.push(d.id);
      }
      if (eligibleIds.length === 0) {
        return NextResponse.json(
          {
            error: `${heldCount} draft invoice(s) cannot be self-approved or exceed ₹10,00,000 dual-approval threshold. Approve them in Approvals Inbox.`,
            requires_approval: true,
            held_count: heldCount,
          },
          { status: 403 }
        );
      }
      await db
        .update(invoice)
        .set({ status: "issued", updated_at: new Date() })
        .where(inArray(invoice.id, eligibleIds));
      return NextResponse.json({
        success: true,
        message:
          heldCount > 0
            ? `Approved ${eligibleIds.length} invoice(s). ${heldCount} held in Approvals Inbox for maker-checker / dual approval.`
            : `Approved ${eligibleIds.length} invoice(s) for ${period}.`,
        approved_count: eligibleIds.length,
        held_count: heldCount,
      });
    }

    // Query org-scoped bank details for invoice email remittance block
    const bankOrgId = scope.delegatedProperties[0]?.ownerOrgId || auth.orgId;
    let primaryBankName = "";
    let primaryBankAcc = "";
    let primaryBankIfsc = "";
    let primaryBeneficiary = "";
    try {
      const orgBank = await resolveLandlordBankDetails(bankOrgId);
      if (orgBank.configured && orgBank.account_number) {
        primaryBankName = orgBank.bank_name || "";
        primaryBankAcc = orgBank.account_number || "";
        primaryBankIfsc = orgBank.ifsc_code || "";
        primaryBeneficiary = orgBank.spv_name || "";
      }
    } catch (e) {}

    if (action === "issue") {
      const isBuffer = dispatch_mode === "buffer";
      const existingDrafts = await fetchScopedDraftInvoices(yyyyMm, reqPropertyId);

      for (const d of existingDrafts) {
        const pmRights = resolvePropertyRightsForScope(scope, {
          propertyId: d.property_id,
          recordOrgId: d.org_id,
          isSuperAdmin: auth.isSuperAdmin,
        });
        if (pmRights?.monthlyInvoicing === "restricted") {
          return NextResponse.json(
            { error: "Restricted: Monthly Invoicing & CAM Billing is frozen by the Property Owner." },
            { status: 403 }
          );
        }
        if (pmRights?.monthlyInvoicing === "draft_only") {
          return NextResponse.json(
            { error: "Draft Only: Property Owner approval is required before issuing invoices." },
            { status: 403 }
          );
        }
      }

      if (existingDrafts.length > 0) {
        if (isBuffer) {
          // RR-73: Do NOT queue unapproved draft invoices into the 2-hour auto-send buffer.
          // Human maker-checker approval in Approvals Inbox is required before dispatch.
          return NextResponse.json({
            success: true,
            message: `${existingDrafts.length} draft invoice(s) require maker-checker approval in Approvals Inbox before dispatch. Auto-send buffer is paused for unapproved drafts.`,
            buffer_active: false,
            requires_approval: true,
            buffer_hours: 0,
            owner_notified: false,
            count: existingDrafts.length,
          });
        }

        // RR-73: Issue only drafts that pass maker-checker & <= ₹10L threshold; hold the rest in Approvals Inbox
        const draftIds = existingDrafts.map((d) => d.id);
        const makerLines = await db
          .select({ invoice_id: invoice_line.invoice_id, created_by: invoice_line.created_by })
          .from(invoice_line)
          .where(inArray(invoice_line.invoice_id, draftIds));
        const makerByInvoice = new Map<string, Set<string>>();
        for (const ml of makerLines) {
          if (!ml.created_by) continue;
          if (!makerByInvoice.has(ml.invoice_id)) makerByInvoice.set(ml.invoice_id, new Set());
          makerByInvoice.get(ml.invoice_id)!.add(ml.created_by);
        }

        let issuedCount = 0;
        let heldForApprovalCount = 0;
        for (const d of existingDrafts) {
          const isMaker = auth.userId ? makerByInvoice.get(d.id)?.has(auth.userId) : false;
          const isHighValue = Number(d.gross_total || 0) > 1_000_000;
          if (isMaker || isHighValue) {
            heldForApprovalCount++;
            continue;
          }
          await issueAndNotifyInvoice({ invoiceId: d.id });
          issuedCount++;
        }

        if (issuedCount === 0 && heldForApprovalCount > 0) {
          return NextResponse.json(
            {
              error: `${heldForApprovalCount} draft invoice(s) cannot be self-issued or exceed ₹10,00,000 dual-approval threshold. Please approve them in Approvals Inbox.`,
              requires_approval: true,
              held_count: heldForApprovalCount,
            },
            { status: 403 }
          );
        }

        return NextResponse.json({
          success: true,
          message:
            heldForApprovalCount > 0
              ? `✓ Issued ${issuedCount} invoice(s). ${heldForApprovalCount} invoice(s) held in Approvals Inbox for maker-checker / dual approval.`
              : `✓ Invoices issued and immediately dispatched to Tenant Dashboard & Email!`,
          buffer_active: false,
          buffer_hours: 0,
          owner_notified: true,
          count: issuedCount,
          held_count: heldForApprovalCount,
        });
      }
      // If no drafts exist yet, proceed below to generate and either queue into 2h buffer or issue immediately!
    }

    if (
      !auth.isSuperAdmin &&
      scope.hasDelegatedAccess &&
      scope.delegatedProperties.every((d) => d.rightsConfig.monthlyInvoicing === "restricted")
    ) {
      // Check if user also has non-delegated ownOrg properties before blocking wholesale
      const ownedProps = scope.ownOrgId
        ? await db
            .select({ id: property.id })
            .from(property)
            .where(and(eq(property.org_id, scope.ownOrgId), sql`${property.deleted_at} IS NULL`))
            .limit(1)
        : [];
      if (ownedProps.length === 0) {
        return NextResponse.json(
          { error: "Restricted: Monthly Invoicing & CAM Billing is frozen by the Property Owner." },
          { status: 403 }
        );
      }
    }

    const isBufferDispatch = action === "issue" && dispatch_mode === "buffer";
    // RR-73: ALL newly generated billing-run invoices MUST start as 'draft' so maker-checker
    // and > ₹10,00,000 dual approval can NEVER be bypassed on initial generation.
    const targetStatus = "draft" as "draft" | "issued";

    // Clean up any stale draft runs ONLY for authorized/delegated properties for this period
    const existingDrafts = await fetchScopedDraftInvoices(yyyyMm, reqPropertyId);
    for (const d of existingDrafts) {
      await db.delete(invoice_line).where(eq(invoice_line.invoice_id, d.id)).catch(() => {});
      await db.delete(invoice).where(eq(invoice.id, d.id)).catch(() => {});
    }

    // 1. Fetch active contracts to bill along with property location and occupant GSTIN
    // RR-01: Scoped to owned org + verified DB-delegated third-party properties
    // RR-03: Exclude contracts whose start_date is AFTER this billing period
    const rawPostContracts = await db
      .select({
        id: contract.id,
        org_id: contract.org_id,
        client_account_id: contract.client_account_id,
        contract_code: contract.contract_code,
        start_date: contract.start_date,
        end_date: contract.end_date,
        commencement_date: contract.commencement_date,
        notice_period_days: contract.notice_period_days,
        source_row_id: contract.source_row_id,
        occupant_id: contract.occupant_id,
        occupant_name: occupant.occupant_name,
        occupant_email: occupant.email,
        occupant_gst: occupant.gst_number,
        deposit_amount_inr: contract.deposit_amount_inr,
        space_id: contract.space_id,
        space_name: space.space_name,
        floor_name: space.floor_name,
        area_sqft: space.chargeable_area_sqft,
        property_id: property.id,
        property_name: property.property_name,
        property_state: property.state,
      })
      .from(contract)
      .leftJoin(occupant, eq(contract.occupant_id, occupant.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .where(
        and(
          orgFilter(contract.org_id),
          sql`${contract.deleted_at} IS NULL`,
          sql`COALESCE(${contract.approval_status}::text, 'approved') NOT IN ('submitted', 'rejected')`,
          sql`COALESCE(${contract.direction}::text, 'receivable') != 'payable'`,
          sql`COALESCE(${contract.contract_type}::text, 'lease') != 'head_lease'`,
          sql`${contract.start_date} <= ${pEnd}`,
          or(sql`${contract.end_date} IS NULL`, sql`${contract.end_date} >= ${pStart}`),
          or(
            eq(contract.contract_status, "active"),
            eq(contract.contract_status, "notice_served"),
            eq(contract.contract_status, "holding_over")
          ),
          reqPropertyId ? eq(property.id, reqPropertyId) : undefined
        )
      )
      .limit(1000);

    const scopedContracts = rawPostContracts.filter((c) =>
      scope.canAccessPropertyRecord({
        recordOrgId: c.org_id,
        propertyId: c.property_id,
        occupantName: c.occupant_name,
        floorName: c.floor_name,
        spaceName: c.space_name,
      })
    );

    const activeContracts = scopedContracts.filter((c) => {
      const pmRights = resolvePropertyRightsForScope(scope, {
        propertyId: c.property_id,
        recordOrgId: c.org_id,
        isSuperAdmin: auth.isSuperAdmin,
      });
      return pmRights?.monthlyInvoicing !== "restricted";
    });

    if (scopedContracts.length > 0 && activeContracts.length === 0) {
      return NextResponse.json(
        { error: "Restricted: Monthly Invoicing & CAM Billing is frozen by the Property Owner." },
        { status: 403 }
      );
    }

    if (action === "issue") {
      const hasDraftOnly = activeContracts.some((c) => {
        const pmRights = resolvePropertyRightsForScope(scope, {
          propertyId: c.property_id,
          recordOrgId: c.org_id,
          isSuperAdmin: auth.isSuperAdmin,
        });
        return pmRights?.monthlyInvoicing === "draft_only";
      });
      if (hasDraftOnly) {
        return NextResponse.json(
          { error: "Draft Only: Property Owner approval is required before issuing invoices." },
          { status: 403 }
        );
      }
    }

    const generatedInvoices = [];
    const skippedAlreadyBilled: Array<{ contract_id: string; contract_code: string | null; occupant_name: string | null; existing_invoice_number: string }> = [];
    const skippedZeroAmount: string[] = [];

    // Pre-fetch all remaining non-cancelled invoices overlapping this billing period across active contracts
    // so neither Property Owner nor third-party Property Manager can double-invoice an already-billed contract.
    const activeContractIds = activeContracts.map((c) => c.id);
    const existingPeriodInvoicesByContract = new Map<string, string>();
    if (activeContractIds.length > 0) {
      const nonCancelledForPeriod = await db
        .select({
          contract_id: invoice.contract_id,
          invoice_number: invoice.invoice_number,
        })
        .from(invoice)
        .where(
          and(
            inArray(invoice.contract_id, activeContractIds),
            sql`${invoice.status} != 'cancelled'`,
            or(
              and(sql`${invoice.period_start} <= ${pEnd}`, sql`${invoice.period_end} >= ${pStart}`),
              sql`to_char(COALESCE(${invoice.period_start}, ${invoice.invoice_date}), 'YYYY-MM') = ${yyyyMm}`
            )!
          )
        );
      for (const row of nonCancelledForPeriod) {
        if (row.contract_id && !existingPeriodInvoicesByContract.has(row.contract_id)) {
          existingPeriodInvoicesByContract.set(row.contract_id, row.invoice_number);
        }
      }
    }
    
    // RR-74: Strictly monotonic sequential invoice numbering (no random jumps, ignores timestamp-poisoned suffixes)
    // Note: invoices_invoice_number_idx is globally unique across orgs, so we scan strictly formatted numbers for this FY.
    const fyPrefixEsc = fy.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const strictSeqRe = new RegExp(`^INV-(?:RENT-|CAM-|UTIL-)?${fyPrefixEsc}-(\\d{1,6})$`);
    const existingNumsRows = await db
      .select({ invoice_number: invoice.invoice_number })
      .from(invoice)
      .where(sql`${invoice.invoice_number} LIKE ${`INV-%${fy}-%`}`);
    let maxExistingSeq = 0;
    for (const r of existingNumsRows) {
      const m = strictSeqRe.exec(String(r.invoice_number || "").trim());
      if (m) {
        const n = parseInt(m[1], 10);
        if (Number.isFinite(n) && n > maxExistingSeq) {
          maxExistingSeq = n;
        }
      }
    }
    let invoiceSeq = maxExistingSeq + 1;

    // Helper: Map state name/code to 2-digit Indian GST State Code
    function resolveStateCode(input?: string | null): string {
      if (!input) return "27"; // Default Maharashtra (27)
      const cleaned = input.trim().toUpperCase();
      if (/^\d{2}$/.test(cleaned)) return cleaned;
      const stateMap: Record<string, string> = {
        MAHARASHTRA: "27",
        MH: "27",
        KARNATAKA: "29",
        KA: "29",
        DELHI: "07",
        DL: "07",
        "TAMIL NADU": "33",
        TN: "33",
        HARYANA: "06",
        HR: "06",
        "UTTAR PRADESH": "09",
        UP: "09",
        GUJARAT: "24",
        GJ: "24",
        TELANGANA: "36",
        TS: "36",
        "WEST BENGAL": "19",
        WB: "19",
        RAJASTHAN: "08",
        RJ: "08",
      };
      return stateMap[cleaned] || "27";
    }

    for (const c of activeContracts) {
      // RR-03: Skip contracts that have not started yet
      if (c.start_date && c.start_date > pEnd) {
        continue;
      }

      // Idempotency guard: prevent double-invoicing if Owner, PM, or Auto-Billing already created an invoice for this period
      const existingInvNum = existingPeriodInvoicesByContract.get(c.id);
      if (existingInvNum) {
        skippedAlreadyBilled.push({
          contract_id: c.id,
          contract_code: c.contract_code,
          occupant_name: c.occupant_name,
          existing_invoice_number: existingInvNum,
        });
        continue;
      }

      // Determine GST Place of Supply (POS)
      const propStateCode = resolveStateCode(c.property_state);
      const occupantGst = (c.occupant_gst || "").trim();
      const occStateCode = occupantGst.length >= 2 ? occupantGst.slice(0, 2) : propStateCode;
      const isInterState = occStateCode !== propStateCode;

      const computed = await computeContractPeriodCharges({
        contractRow: c,
        pStart,
        pEnd,
        daysInMonth,
      });
      const baseRentAmt = computed.baseRentAmt;
      const camAmt = computed.camAmt;
      const parkingAmt = computed.parkingAmt;
      let meterUtilAmt = computed.meterUtilAmt;

      // RR-08: Real meter readings for utilities scoped to this contract's space (preserve parking charges)
      const targetOrgId = c.org_id || auth.orgId;
      const targetClientAccountId = c.client_account_id || auth.clientAccountId;
      await ensureTenantOrgRecord(targetOrgId, targetClientAccountId);
      if (c.property_id) {
        await ensureLegacyPropertyRecord(c.property_id);
      }
      if (c.space_id) {
        const [latestReading] = await db
          .select()
          .from(meterReadings)
          .where(
            and(
              eq(meterReadings.org_id, targetOrgId),
              eq(meterReadings.period, period),
              eq(meterReadings.space_id, c.space_id)
            )
          )
          .limit(1);
        if (latestReading?.amount) {
          meterUtilAmt = parseFloat(latestReading.amount);
        }
      }

      const utilAmt = parkingAmt + meterUtilAmt;
      const contractDueDate = customDueDate || computeInvoiceDueDateYmd(
        pStart,
        computed.meta.payment_terms,
        c.notice_period_days,
        computed.meta.cam_payable_during_fitout ? c.start_date : computed.rentStartDate
      ) || calculatedDueDate;

      // Check for user-specified manual adjustments / concessions for this tenant
      const adjustmentObj = adjustments && adjustments[c.id] ? adjustments[c.id] : null;
      const adjAmount = adjustmentObj?.adjustment_amount ? Number(adjustmentObj.adjustment_amount) : 0;
      const adjReason = adjustmentObj?.reason || "Special rental concession / adjustment";
      const tdsPolicy = normalizeTdsPolicy(computed.meta.tds_policy);

      if (consolidate) {
        // Consolidated single invoice per contract — skip ₹0 empty fit-out periods
        const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
        const subtotal = Math.max(0, r2(baseRentAmt + camAmt + utilAmt + adjAmount));
        if (subtotal <= 0) {
          skippedZeroAmount.push(c.id);
          continue;
        }
        const invNum = `INV-${fy}-${String(invoiceSeq++).padStart(4, "0")}`;
        const rentTax = r2(baseRentAmt * 0.18);
        const camTax = r2(camAmt * 0.18);
        const utilTax = r2(utilAmt * 0.18);
        const adjTax = r2(adjAmount * 0.18);
        const gst = Math.max(0, r2(subtotal * 0.18));
        const gross = r2(subtotal + gst);
        const netRentForTds = Math.max(0, baseRentAmt + adjAmount);
        const tdsDeducted = tdsPolicy.enabled
          ? r2(
              (netRentForTds * tdsPolicy.rentRatePercent) / 100 +
                (camAmt * tdsPolicy.camRatePercent) / 100 +
                (parkingAmt * tdsPolicy.parkingRatePercent) / 100 +
                (meterUtilAmt * tdsPolicy.utilityRatePercent) / 100
            )
          : 0;
        const netPayable = Math.max(0, r2(gross - tdsDeducted));

        const [createdInv] = await db
          .insert(invoice)
          .values({
            org_id: targetOrgId,
            client_account_id: targetClientAccountId,
            contract_id: c.id,
            occupant_id: c.occupant_id,
            property_id: c.property_id || null,
            invoice_number: invNum,
            fy_year: fy,
            invoice_date: invoice_date,
            due_date: contractDueDate,
            period_start: pStart,
            period_end: pEnd,
            base_rent: baseRentAmt.toFixed(2),
            cam_charges: camAmt.toFixed(2),
            utility_charges: utilAmt.toFixed(2),
            other_charges: adjAmount.toFixed(2),
            subtotal: subtotal.toFixed(2),
            gst_rate: "18.00",
            gst_amount: gst.toFixed(2),
            gross_total: gross.toFixed(2),
            tds_deducted: tdsDeducted.toFixed(2),
            net_payable: netPayable.toFixed(2),
            balance_due: netPayable.toFixed(2),
            status: targetStatus,
            sent_at: targetStatus === "issued" ? new Date() : null,
          } as any)
          .returning();

        // Reconcile line tax rounding delta into the last line so sum(line.tax_amount_inr) === gst
        const lineTaxDelta = r2(gst - (rentTax + camTax + utilTax + adjTax));
        const lastGroup =
          adjAmount !== 0
            ? "adj"
            : utilAmt > 0
              ? "util"
              : camAmt > 0
                ? "cam"
                : "rent";

        // Line 1: Base Rent
        if (baseRentAmt > 0) {
          const tAmt = lastGroup === "rent" ? r2(rentTax + lineTaxDelta) : rentTax;
          await db.insert(invoice_line).values({
            org_id: targetOrgId,
            client_account_id: targetClientAccountId,
            invoice_id: createdInv.id,
            description: `Commercial Space Lease Rental (SAC: 997212) - ${isInterState ? "IGST 18%" : "CGST 9% + SGST 9%"}`,
            quantity: "1.00",
            rate: baseRentAmt.toFixed(2),
            amount_inr: baseRentAmt.toFixed(2),
            tax_rate_percent: "18.00",
            tax_amount_inr: tAmt.toFixed(2),
            created_by: auth.userId,
            updated_by: auth.userId,
          });
        }

        // Line 2: CAM
        if (camAmt > 0) {
          const tAmt = lastGroup === "cam" ? r2(camTax + lineTaxDelta) : camTax;
          await db.insert(invoice_line).values({
            org_id: targetOrgId,
            client_account_id: targetClientAccountId,
            invoice_id: createdInv.id,
            description: `Common Area Maintenance (CAM) & Facilities (SAC: 997221) - ${isInterState ? "IGST 18%" : "CGST 9% + SGST 9%"}`,
            quantity: "1.00",
            rate: camAmt.toFixed(2),
            amount_inr: camAmt.toFixed(2),
            tax_rate_percent: "18.00",
            tax_amount_inr: tAmt.toFixed(2),
            created_by: auth.userId,
            updated_by: auth.userId,
          });
        }

        // Line 3: Parking / Metered Utilities
        if (utilAmt > 0) {
          const tAmt = lastGroup === "util" ? r2(utilTax + lineTaxDelta) : utilTax;
          const utilLabel =
            parkingAmt > 0 && meterUtilAmt > 0
              ? "Parking & Metered Utilities Recovery (SAC: 9967/9969)"
              : parkingAmt > 0
                ? "Reserved Parking & Slot Charges (SAC: 9967)"
                : "Metered Utilities Recovery (SAC: 9969)";
          await db.insert(invoice_line).values({
            org_id: targetOrgId,
            client_account_id: targetClientAccountId,
            invoice_id: createdInv.id,
            description: `${utilLabel} - ${isInterState ? "IGST 18%" : "CGST 9% + SGST 9%"}`,
            quantity: "1.00",
            rate: utilAmt.toFixed(2),
            amount_inr: utilAmt.toFixed(2),
            tax_rate_percent: "18.00",
            tax_amount_inr: tAmt.toFixed(2),
            created_by: auth.userId,
            updated_by: auth.userId,
          });
        }

        // Line 4 (Optional): Manual Concession or Adjustment
        if (adjAmount !== 0) {
          const tAmt = lastGroup === "adj" ? r2(adjTax + lineTaxDelta) : adjTax;
          await db.insert(invoice_line).values({
            org_id: targetOrgId,
            client_account_id: targetClientAccountId,
            invoice_id: createdInv.id,
            description: `Manual Adjustment / Concession: ${adjReason} (SAC: 997212)`,
            quantity: "1.00",
            rate: adjAmount.toFixed(2),
            amount_inr: adjAmount.toFixed(2),
            tax_rate_percent: "18.00",
            tax_amount_inr: tAmt.toFixed(2),
            created_by: auth.userId,
            updated_by: auth.userId,
          });
        }

        generatedInvoices.push(createdInv);

        if (targetStatus === "issued" && c.occupant_email && c.occupant_email.includes("@")) {
          sendInvoiceNotificationEmail({
            to: c.occupant_email.trim(),
            tenantName: c.occupant_name || "Commercial Tenant",
            invoiceNumber: invNum,
            propertyName: c.property_name || "Commercial Centre",
            spaceName: c.space_name || "Commercial Space",
            grossTotal: gross,
            dueDate: contractDueDate,
            invoiceDate: invoice_date,
            bankName: primaryBankName,
            bankAccountNumber: primaryBankAcc,
            bankIfsc: primaryBankIfsc,
            beneficiaryName: primaryBeneficiary,
            portalUrl: `${process.env.NEXT_PUBLIC_APP_URL || "https://www.officex.pro"}/portal/invoices`,
          }).catch((err) => console.warn("[Billing Email Dispatch Notice]:", err?.message));
        }
      } else {
        // SPLIT INVOICES MODE: Separate invoices for Rent, CAM, and Utility (skip ₹0 fit-out groups)
        const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
        const finalRent = Math.max(0, r2(baseRentAmt + adjAmount));
        if (include_groups.includes("rent") && finalRent > 0) {
          const invRentNum = `INV-RENT-${fy}-${String(invoiceSeq++).padStart(4, "0")}`;
          const gst = r2(finalRent * 0.18);
          const gross = r2(finalRent + gst);
          const rentTds = tdsPolicy.enabled ? r2((finalRent * tdsPolicy.rentRatePercent) / 100) : 0;
          const rentNet = Math.max(0, r2(gross - rentTds));

          const [rentInv] = await db
            .insert(invoice)
            .values({
              org_id: targetOrgId,
              client_account_id: targetClientAccountId,
              contract_id: c.id,
              occupant_id: c.occupant_id,
              property_id: c.property_id || null,
              invoice_number: invRentNum,
              fy_year: fy,
              invoice_date: invoice_date,
              due_date: contractDueDate,
              period_start: pStart,
              period_end: pEnd,
              base_rent: finalRent.toFixed(2),
              other_charges: adjAmount.toFixed(2),
              subtotal: finalRent.toFixed(2),
              gst_rate: "18.00",
              gst_amount: gst.toFixed(2),
              gross_total: gross.toFixed(2),
              tds_deducted: rentTds.toFixed(2),
              net_payable: rentNet.toFixed(2),
              balance_due: rentNet.toFixed(2),
              status: targetStatus,
              sent_at: targetStatus === "issued" ? new Date() : null,
            } as any)
            .returning();

          await db.insert(invoice_line).values({
            org_id: targetOrgId,
            client_account_id: targetClientAccountId,
            invoice_id: rentInv.id,
            description: `Commercial Space Lease Rental (SAC: 997212) ${adjAmount !== 0 ? `[Adj: ${adjReason}] ` : ""}[POS: ${occStateCode} • ${isInterState ? "IGST 18%" : "CGST 9% + SGST 9%"}]`,
            quantity: "1.00",
            rate: finalRent.toFixed(2),
            amount_inr: finalRent.toFixed(2),
            tax_rate_percent: "18.00",
            tax_amount_inr: gst.toFixed(2),
            created_by: auth.userId,
            updated_by: auth.userId,
          });

          generatedInvoices.push(rentInv);

          if (targetStatus === "issued" && c.occupant_email && c.occupant_email.includes("@")) {
            sendInvoiceNotificationEmail({
              to: c.occupant_email.trim(),
              tenantName: c.occupant_name || "Commercial Tenant",
              invoiceNumber: invRentNum,
              propertyName: c.property_name || "Commercial Centre",
              spaceName: c.space_name || "Commercial Space",
              grossTotal: gross,
              dueDate: contractDueDate,
              invoiceDate: invoice_date,
              bankName: primaryBankName,
              bankAccountNumber: primaryBankAcc,
              bankIfsc: primaryBankIfsc,
              beneficiaryName: primaryBeneficiary,
              portalUrl: `${process.env.NEXT_PUBLIC_APP_URL || "https://www.officex.pro"}/portal/invoices`,
            }).catch((err) => console.warn("[Billing Email Dispatch Notice]:", err?.message));
          }
        }

        if (include_groups.includes("cam") && camAmt > 0) {
          const invCamNum = `INV-CAM-${fy}-${String(invoiceSeq++).padStart(4, "0")}`;
          const gst = r2(camAmt * 0.18);
          const gross = r2(camAmt + gst);
          const camTds = tdsPolicy.enabled ? r2((camAmt * tdsPolicy.camRatePercent) / 100) : 0;
          const camNet = Math.max(0, r2(gross - camTds));

          const [camInv] = await db
            .insert(invoice)
            .values({
              org_id: targetOrgId,
              client_account_id: targetClientAccountId,
              contract_id: c.id,
              occupant_id: c.occupant_id,
              property_id: c.property_id || null,
              invoice_number: invCamNum,
              fy_year: fy,
              invoice_date: invoice_date,
              due_date: contractDueDate,
              period_start: pStart,
              period_end: pEnd,
              cam_charges: camAmt.toFixed(2),
              subtotal: camAmt.toFixed(2),
              gst_rate: "18.00",
              gst_amount: gst.toFixed(2),
              gross_total: gross.toFixed(2),
              tds_deducted: camTds.toFixed(2),
              net_payable: camNet.toFixed(2),
              balance_due: camNet.toFixed(2),
              status: targetStatus,
              sent_at: targetStatus === "issued" ? new Date() : null,
            } as any)
            .returning();

          await db.insert(invoice_line).values({
            org_id: targetOrgId,
            client_account_id: targetClientAccountId,
            invoice_id: camInv.id,
            description: `Common Area Maintenance (CAM) & Operations (SAC: 997221) [POS: ${occStateCode} • ${isInterState ? "IGST 18%" : "CGST 9% + SGST 9%"}]`,
            quantity: "1.00",
            rate: camAmt.toFixed(2),
            amount_inr: camAmt.toFixed(2),
            tax_rate_percent: "18.00",
            tax_amount_inr: gst.toFixed(2),
            created_by: auth.userId,
            updated_by: auth.userId,
          });

          generatedInvoices.push(camInv);

          if (targetStatus === "issued" && c.occupant_email && c.occupant_email.includes("@")) {
            sendInvoiceNotificationEmail({
              to: c.occupant_email.trim(),
              tenantName: c.occupant_name || "Commercial Tenant",
              invoiceNumber: invCamNum,
              propertyName: c.property_name || "Commercial Centre",
              spaceName: c.space_name || "Commercial Space",
              grossTotal: gross,
              dueDate: contractDueDate,
              invoiceDate: invoice_date,
              bankName: primaryBankName,
              bankAccountNumber: primaryBankAcc,
              bankIfsc: primaryBankIfsc,
              beneficiaryName: primaryBeneficiary,
              portalUrl: `${process.env.NEXT_PUBLIC_APP_URL || "https://www.officex.pro"}/portal/invoices`,
            }).catch((err) => console.warn("[Billing Email Dispatch Notice]:", err?.message));
          }
        }

        if (include_groups.includes("electricity") && utilAmt > 0) {
          const invUtilNum = `INV-UTIL-${fy}-${String(invoiceSeq++).padStart(4, "0")}`;
          const gst = r2(utilAmt * 0.18);
          const gross = r2(utilAmt + gst);
          const utilTds = tdsPolicy.enabled
            ? r2((parkingAmt * tdsPolicy.parkingRatePercent) / 100 + (meterUtilAmt * tdsPolicy.utilityRatePercent) / 100)
            : 0;
          const utilNet = Math.max(0, r2(gross - utilTds));

          const [utilInv] = await db
            .insert(invoice)
            .values({
              org_id: targetOrgId,
              client_account_id: targetClientAccountId,
              contract_id: c.id,
              occupant_id: c.occupant_id,
              property_id: c.property_id || null,
              invoice_number: invUtilNum,
              fy_year: fy,
              invoice_date: invoice_date,
              due_date: contractDueDate,
              period_start: pStart,
              period_end: pEnd,
              utility_charges: utilAmt.toFixed(2),
              subtotal: utilAmt.toFixed(2),
              gst_rate: "18.00",
              gst_amount: gst.toFixed(2),
              gross_total: gross.toFixed(2),
              tds_deducted: utilTds.toFixed(2),
              net_payable: utilNet.toFixed(2),
              balance_due: utilNet.toFixed(2),
              status: targetStatus,
              sent_at: targetStatus === "issued" ? new Date() : null,
            } as any)
            .returning();

          await db.insert(invoice_line).values({
            org_id: targetOrgId,
            client_account_id: targetClientAccountId,
            invoice_id: utilInv.id,
            description: `Metered Utilities Recovery (SAC: 9969) [POS: ${occStateCode} • ${isInterState ? "IGST 18%" : "CGST 9% + SGST 9%"}]`,
            quantity: "1.00",
            rate: String(utilAmt),
            amount_inr: String(utilAmt),
            tax_rate_percent: "18.00",
            tax_amount_inr: String(gst),
            created_by: auth.userId,
            updated_by: auth.userId,
          });

          generatedInvoices.push(utilInv);

          if (targetStatus === "issued" && c.occupant_email && c.occupant_email.includes("@")) {
            sendInvoiceNotificationEmail({
              to: c.occupant_email.trim(),
              tenantName: c.occupant_name || "Commercial Tenant",
              invoiceNumber: invUtilNum,
              propertyName: c.property_name || "Commercial Centre",
              spaceName: c.space_name || "Commercial Space",
              grossTotal: gross,
              dueDate: contractDueDate,
              invoiceDate: invoice_date,
              bankName: primaryBankName,
              bankAccountNumber: primaryBankAcc,
              bankIfsc: primaryBankIfsc,
              beneficiaryName: primaryBeneficiary,
              portalUrl: `${process.env.NEXT_PUBLIC_APP_URL || "https://www.officex.pro"}/portal/invoices`,
            }).catch((err) => console.warn("[Billing Email Dispatch Notice]:", err?.message));
          }
        }
      }
    }

    // Mark due rent steps as "applied" once billing invoices are generated using the stepped rate (RR-02)
    const billedContractIds = Array.from(
      new Set(
        generatedInvoices
          .map((inv: any) => inv?.contract_id)
          .filter((cid: unknown): cid is string => typeof cid === "string" && cid.length > 0)
      )
    );
    if (billedContractIds.length > 0) {
      try {
        const billedCharges = await db
          .select({ id: contractCharge.id })
          .from(contractCharge)
          .where(
            and(
              inArray(contractCharge.contract_id, billedContractIds),
              sql`${contractCharge.deleted_at} IS NULL`
            )
          );
        const billedChargeIds = billedCharges.map((ch) => ch.id);
        if (billedChargeIds.length > 0) {
          await db
            .update(rentStep)
            .set({
              status: "applied",
              applied_at: new Date(),
              applied_by: auth.userId || null,
              updated_at: new Date(),
            })
            .where(
              and(
                inArray(rentStep.contract_charge_id, billedChargeIds),
                sql`${rentStep.deleted_at} IS NULL`,
                ne(rentStep.status, "applied"),
                sql`${rentStep.effective_date} <= ${pEnd}`
              )
            );
        }
      } catch (stepErr: any) {
        console.warn("[Billing Rent Step Applied Notice]:", stepErr?.message);
      }
    }

    if (generatedInvoices.length === 0 && skippedAlreadyBilled.length > 0) {
      return NextResponse.json(
        {
          success: false,
          already_billed: true,
          invoices_created: 0,
          skipped_count: skippedAlreadyBilled.length,
          skipped_contracts: skippedAlreadyBilled,
          error: `An active or issued invoice already exists for ${period} (${skippedAlreadyBilled.length} contract(s) skipped). No duplicate invoices were generated.`,
        },
        { status: 409 }
      );
    }

    // RR-50: Write immutable billing run audit log into rent_roll_audit_logs
    if (generatedInvoices.length > 0) {
      try {
        await writeRentRollAuditLog({
          orgId: (generatedInvoices[0] as any)?.org_id || bankOrgId,
          actorEmail: auth.userEmail,
          actorRole: auth.role,
          entityName: `Billing Run ${yyyyMm}`,
          action: "BILLING_RUN_EXECUTED",
          newValues: {
            period: yyyyMm,
            mode: consolidate ? "consolidated" : "split",
            invoicesCreated: generatedInvoices.length,
            skippedAlreadyBilled: skippedAlreadyBilled.length,
            targetStatus,
          },
        });
      } catch {}
    }

    const skippedSuffix =
      skippedAlreadyBilled.length > 0
        ? ` (${skippedAlreadyBilled.length} already-billed contract(s) skipped)`
        : "";

    if (isBufferDispatch && generatedInvoices.length > 0) {
      // RR-73: Do NOT queue unapproved draft invoices into the 2-hour auto-send buffer.
      // Human maker-checker approval in Approvals Inbox is required before any invoice is dispatched.
      return NextResponse.json({
        success: true,
        message: `Generated ${generatedInvoices.length} draft invoice(s). Maker-checker approval in Approvals Inbox is required before invoices can be sent or auto-dispatched.${skippedSuffix}`,
        buffer_active: false,
        requires_approval: true,
        buffer_hours: 0,
        count: generatedInvoices.length,
        invoices_created: generatedInvoices.length,
        skipped_count: skippedAlreadyBilled.length,
        invoices: generatedInvoices.slice(0, 20),
      });
    }

    return NextResponse.json({
      success: true,
      message: `Billing run generated ${generatedInvoices.length} invoices across selected groups in ${
        consolidate ? "Consolidated" : "Split Invoices"
      } Mode.${skippedSuffix}`,
      buffer_active: false,
      count: generatedInvoices.length,
      invoices_created: generatedInvoices.length,
      skipped_count: skippedAlreadyBilled.length,
      invoices: generatedInvoices.slice(0, 20),
    });
  } catch (error: any) {
    console.error("POST /api/billing-runs error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to execute billing run" },
      { status: 500 }
    );
  }
}
