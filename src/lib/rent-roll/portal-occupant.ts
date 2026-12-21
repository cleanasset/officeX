import { NextRequest } from "next/server";
import { db } from "@/db";
import { occupant, organization, billing_entity, contract, invoice } from "@/db/rent-roll-schema";
import { billingEntities } from "@/db/schema";
import { supabase } from "@/lib/supabase";
import {
  addDaysYmd,
  addMonthsYmd,
  calculateLeaseTenure,
  getTodayYmdIst,
  roundInr,
  syncContractLockIn,
} from "@/lib/rent-roll/billing/lease-financial-engine";
import { eq, and, or, ilike, desc, sql, inArray } from "drizzle-orm";
import type { RentRollAuthContext } from "./auth-context";

/**
 * Extract the accepted invite occupant UUID from request cookies.
 */
export function getPortalCookieOccupantId(req: NextRequest): string {
  const cookieHeader = req.headers.get("cookie") || "";
  const match = cookieHeader
    .split(";")
    .find(
      (c) =>
        c.trim().startsWith("officex_tenant_occupant_id=") ||
        c.trim().startsWith("officex_tenant_id=")
    );
  if (!match) return "";
  try {
    return decodeURIComponent(match.split("=").slice(1).join("=").trim());
  } catch {
    return "";
  }
}

function isPlaceholderTenantEmail(email?: string | null): boolean {
  if (!email) return true;
  const clean = email.toLowerCase().trim();
  return (
    !clean ||
    clean === "operations@management.com" ||
    clean === "tenant-portal@occupant.local"
  );
}

/**
 * Checks whether the caller may access a specific occupant record inside the portal.
 * Occupant rows carry the landlord's org_id, while invited tenants authenticate with
 * their own email/role (`tenant` / `occupant`), so tenant checks validate email, userId,
 * or the accepted-invite occupant cookie rather than `occupant.org_id === auth.orgId`.
 */
const STAFF_PORTAL_PREVIEW_ROLES = new Set([
  "owner",
  "org_admin",
  "owner_principal",
  "client_principal",
  "asset_manager",
  "property_manager",
  "finance_manager",
  "finance_checker",
  "finance_controller",
  "finance",
]);

export function isTenantAuthorizedForOccupant(
  req: NextRequest,
  auth: RentRollAuthContext,
  occ: { id: string; org_id?: string | null; email?: string | null }
): boolean {
  if (auth.isSuperAdmin) return true;

  if (!auth.isAuthenticated) {
    return false;
  }

  // Only authorized landlord/finance/PM staff roles may preview occupants in their own org
  if (
    auth.orgId &&
    occ.org_id &&
    occ.org_id === auth.orgId &&
    STAFF_PORTAL_PREVIEW_ROLES.has(auth.role)
  ) {
    return true;
  }

  if (auth.userId && occ.id === auth.userId) return true;

  // Verified non-placeholder session email must match occupant email (never trust unsigned cookie alone)
  if (
    !isPlaceholderTenantEmail(auth.userEmail) &&
    occ.email &&
    occ.email.toLowerCase().trim() === auth.userEmail!.toLowerCase().trim()
  ) {
    return true;
  }

  return false;
}

export interface ResolvedPortalOccupant {
  occupantId: string | null;
  occupant: {
    id: string;
    org_id: string;
    email: string | null;
    occupant_name: string;
    occupant_status: string | null;
    deleted_at: Date | null;
    source_row_id: string | null;
  } | null;
  forbidden: boolean;
}

/**
 * Resolves the target active occupant ID for portal APIs (`contract`, `documents`,
 * `disputes`, `profile`, `payments`) uniformly across tenant invite sessions and
 * landlord/PM preview sessions.
 */
export async function resolvePortalOccupant(
  req: NextRequest,
  auth: RentRollAuthContext,
  options?: { requestedOccupantId?: string | null; requestedEmail?: string | null }
): Promise<ResolvedPortalOccupant> {
  if (!auth.isAuthenticated) {
    return { occupantId: null, occupant: null, forbidden: true };
  }

  const isTenant = auth.role === "occupant" || auth.role === "tenant";
  const cookieOccId = getPortalCookieOccupantId(req);
  const explicitOccId = (options?.requestedOccupantId || "").trim();
  const requestedEmail = (options?.requestedEmail || "").trim();
  const cleanEmail = !isPlaceholderTenantEmail(auth.userEmail)
    ? auth.userEmail!.trim()
    : "";

  if (explicitOccId) {
    const [occ] = await db
      .select({
        id: occupant.id,
        org_id: occupant.org_id,
        email: occupant.email,
        occupant_name: occupant.occupant_name,
        occupant_status: occupant.occupant_status,
        deleted_at: occupant.deleted_at,
        source_row_id: occupant.source_row_id,
      })
      .from(occupant)
      .where(and(eq(occupant.id, explicitOccId), sql`${occupant.deleted_at} IS NULL`))
      .limit(1);

    if (!occ) {
      return { occupantId: null, occupant: null, forbidden: false };
    }

    if (!isTenantAuthorizedForOccupant(req, auth, occ)) {
      return { occupantId: null, occupant: null, forbidden: true };
    }

    return { occupantId: occ.id, occupant: occ, forbidden: false };
  }

  if (cookieOccId) {
    const [cookieOcc] = await db
      .select({
        id: occupant.id,
        org_id: occupant.org_id,
        email: occupant.email,
        occupant_name: occupant.occupant_name,
        occupant_status: occupant.occupant_status,
        deleted_at: occupant.deleted_at,
        source_row_id: occupant.source_row_id,
      })
      .from(occupant)
      .where(and(eq(occupant.id, cookieOccId), sql`${occupant.deleted_at} IS NULL`))
      .limit(1);

    if (cookieOcc && isTenantAuthorizedForOccupant(req, auth, cookieOcc)) {
      return { occupantId: cookieOcc.id, occupant: cookieOcc, forbidden: false };
    }
  }

  if (cleanEmail || (isTenant && auth.userId)) {
    const [myOcc] = await db
      .select({
        id: occupant.id,
        org_id: occupant.org_id,
        email: occupant.email,
        occupant_name: occupant.occupant_name,
        occupant_status: occupant.occupant_status,
        deleted_at: occupant.deleted_at,
        source_row_id: occupant.source_row_id,
      })
      .from(occupant)
      .where(
        and(
          or(
            isTenant && auth.userId ? eq(occupant.id, auth.userId) : sql`FALSE`,
            cleanEmail ? ilike(occupant.email, cleanEmail) : sql`FALSE`
          )!,
          sql`${occupant.deleted_at} IS NULL`
        )
      )
      .orderBy(desc(occupant.updated_at))
      .limit(1);

    if (myOcc) {
      return { occupantId: myOcc.id, occupant: myOcc, forbidden: false };
    }
  }

  if (isTenant) {
    return { occupantId: null, occupant: null, forbidden: false };
  }

  if (requestedEmail && auth.orgId) {
      const [occByEmail] = await db
      .select({
        id: occupant.id,
        org_id: occupant.org_id,
        email: occupant.email,
        occupant_name: occupant.occupant_name,
        occupant_status: occupant.occupant_status,
        deleted_at: occupant.deleted_at,
        source_row_id: occupant.source_row_id,
      })
      .from(occupant)
      .where(
        and(
          eq(occupant.org_id, auth.orgId),
          ilike(occupant.email, requestedEmail),
          sql`${occupant.deleted_at} IS NULL`
        )
      )
      .limit(1);
    if (occByEmail) {
      return { occupantId: occByEmail.id, occupant: occByEmail, forbidden: false };
    }
  }

  return { occupantId: null, occupant: null, forbidden: false };
}

/**
 * Returns the occupant UUID plus any non-deleted sibling rows sharing the same company name within the same landlord org.
 */
export async function getSiblingOccupantIds(occupantId: string): Promise<string[]> {
  const [occRecord] = await db
    .select({ id: occupant.id, org_id: occupant.org_id, occupant_name: occupant.occupant_name })
    .from(occupant)
    .where(eq(occupant.id, occupantId))
    .limit(1);

  const ids = [occupantId];
  if (occRecord?.occupant_name && occRecord?.org_id) {
    const siblings = await db
      .select({ id: occupant.id })
      .from(occupant)
      .where(
        and(
          eq(occupant.org_id, occRecord.org_id),
          ilike(occupant.occupant_name, occRecord.occupant_name.trim()),
          sql`${occupant.deleted_at} IS NULL`
        )
      );
    for (const row of siblings) {
      if (!ids.includes(row.id)) ids.push(row.id);
    }
  }
  return ids;
}

export function parseJsonMeta(raw?: string | null): Record<string, any> {
  if (!raw || typeof raw !== "string") return {};
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{")) return {};
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export interface LandlordBankDetails {
  configured: boolean;
  spv_name: string;
  beneficiary_name: string;
  name: string;
  bank_name: string | null;
  bankName: string | null;
  account_number: string | null;
  bank_account_number: string | null;
  bankAccountNumber: string | null;
  ifsc_code: string | null;
  bank_ifsc: string | null;
  bankIfscCode: string | null;
  branch: string | null;
  bankBranch: string | null;
  upi_id: string | null;
  upiId: string | null;
}

/**
 * Resolves the landlord SPV bank details strictly scoped to `orgId`.
 * Never falls back to another tenant/org's bank account or hardcoded dummy credentials.
 */
export async function resolveLandlordBankDetails(
  orgId?: string | null,
  preferredSpvName?: string | null
): Promise<LandlordBankDetails> {
  let fallbackName = (preferredSpvName || "").trim();

  if (orgId) {
    try {
      const { getAdminPool } = await import("@/lib/admin-db");
      const kvRes = await getAdminPool().query(
        `SELECT data FROM system_kv_store WHERE key = $1 LIMIT 1`,
        [`officex_landlord_bank_details_${orgId}`]
      );
      const d = (kvRes.rows?.[0]?.data as any) || null;
      if (d?.bankAccount) {
        const acct = String(d.bankAccount).trim();
        const ifsc = String(d.bankIfsc || "").trim().toUpperCase();
        const spv = d.spvName || fallbackName || "Commercial Landlord SPV";
        const bName = d.bankName || "Commercial Bank";
        const branch = d.bankBranch || "Corporate Banking Branch";
        const upi = d.upiId || "";
        return {
          configured: true,
          spv_name: spv,
          beneficiary_name: spv,
          name: spv,
          bank_name: bName,
          bankName: bName,
          account_number: acct,
          bank_account_number: acct,
          bankAccountNumber: acct,
          ifsc_code: ifsc,
          bank_ifsc: ifsc,
          bankIfscCode: ifsc,
          branch,
          bankBranch: branch,
          upi_id: upi || null,
          upiId: upi || null,
        };
      }
    } catch {}

    try {
      const beList = await db
        .select()
        .from(billingEntities)
        .where(
          and(
            eq(billingEntities.orgId, orgId),
            sql`${billingEntities.bankAccountNumber} IS NOT NULL AND ${billingEntities.bankAccountNumber} != ''`
          )
        )
        .orderBy(desc(billingEntities.isDefault), desc(billingEntities.createdAt));

      const preferred =
        (preferredSpvName
          ? beList.find((b) => {
              const target = preferredSpvName.toLowerCase().trim();
              return (
                b.legalName?.toLowerCase().trim() === target ||
                b.tradeName?.toLowerCase().trim() === target
              );
            })
          : null) || beList[0];

      if (preferred?.bankAccountNumber) {
        const acct = String(preferred.bankAccountNumber).trim();
        const ifsc = String(preferred.bankIfsc || "").trim().toUpperCase();
        const spv =
          preferred.legalName ||
          preferred.tradeName ||
          fallbackName ||
          "Commercial Landlord SPV";
        const bName = preferred.bankName || "Commercial Bank";
        const branch = preferred.bankBranch || "Corporate Banking Branch";
        return {
          configured: true,
          spv_name: spv,
          beneficiary_name: spv,
          name: spv,
          bank_name: bName,
          bankName: bName,
          account_number: acct,
          bank_account_number: acct,
          bankAccountNumber: acct,
          ifsc_code: ifsc,
          bank_ifsc: ifsc,
          bankIfscCode: ifsc,
          branch,
          bankBranch: branch,
          upi_id: null,
          upiId: null,
        };
      }
    } catch {}

    if (!fallbackName) {
      try {
        const [beRow] = await db
          .select({ entity_name: billing_entity.entity_name })
          .from(billing_entity)
          .where(and(eq(billing_entity.org_id, orgId), sql`${billing_entity.deleted_at} IS NULL`))
          .limit(1);
        if (beRow?.entity_name) fallbackName = beRow.entity_name;
      } catch {}
    }

    if (!fallbackName) {
      try {
        const [orgRow] = await db
          .select({ name: organization.name })
          .from(organization)
          .where(eq(organization.id, orgId))
          .limit(1);
        if (orgRow?.name) fallbackName = orgRow.name;
      } catch {}
    }
  }

  const spvLabel = fallbackName || "Commercial Landlord SPV";
  return {
    configured: false,
    spv_name: spvLabel,
    beneficiary_name: spvLabel,
    name: spvLabel,
    bank_name: null,
    bankName: null,
    account_number: null,
    bank_account_number: null,
    bankAccountNumber: null,
    ifsc_code: null,
    bank_ifsc: null,
    bankIfscCode: null,
    branch: null,
    bankBranch: null,
    upi_id: null,
    upiId: null,
  };
}

export interface NormalizedContractCharge {
  charge_type_code: string;
  calc_basis: string;
  rate: string;
  rate_period: string;
  quantity_basis: string;
  monthly_amount_inr: number;
  is_included: boolean;
}

export interface ContractFinancialSnapshot {
  tenure_months: number;
  tenure_label: string;
  lock_in_months: number;
  lock_in_end_date: string | null;
  notice_period_days: number;
  notice_period_months: number;
  fitout_days: number;
  fitout_start_date: string | null;
  fitout_end_date: string | null;
  rcd_date: string | null;
  cam_payable_during_fitout: boolean;
  is_fitout_active: boolean;
  monthly_base_rent_inr: number;
  monthly_cam_inr: number;
  monthly_parking_inr: number;
  monthly_utility_inr: number;
  base_rate_psf: number;
  cam_rate_psf: number;
  escalation_pct: number;
  escalation_frequency: string | null;
  next_escalation: { effective_date: string; escalation_value: string } | null;
  normalized_charges: NormalizedContractCharge[];
  billing_entity_name: string | null;
}

/**
 * Computes canonical financial, tenure, lock-in, fit-out, and escalation values
 * directly from DB `contract`, `contract_charge`, `rent_step`, and `concession` rows.
 */
export function extractContractFinancialSnapshot(params: {
  contractRow: {
    start_date?: string | null;
    end_date?: string | null;
    commencement_date?: string | null;
    lock_in_period_days?: number | null;
    notice_period_days?: number | null;
    source_row_id?: string | null;
    base_rent_rate?: string | number | null;
    escalation_value?: string | number | null;
  };
  spaceAreaSqft?: number;
  charges?: Array<{
    id?: string;
    component: string;
    calc_basis: string;
    rate: string | null;
    rate_period?: string | null;
    quantity_basis?: string | null;
    is_included?: boolean;
    invoice_group?: string | null;
  }>;
  rentSteps?: Array<{
    contract_charge_id?: string | null;
    step_no?: number | null;
    effective_date?: string | null;
    escalation_value?: string | null;
    cycle_months?: number | null;
    status?: string | null;
  }>;
  concessions?: Array<{
    concession_type?: string | null;
    start_date?: string | null;
    end_date?: string | null;
  }>;
}): ContractFinancialSnapshot {
  const { contractRow, charges = [], rentSteps = [], concessions = [] } = params;
  const meta = parseJsonMeta(contractRow.source_row_id);
  const area = Number(params.spaceAreaSqft || 0);

  const tenure = calculateLeaseTenure(
    contractRow.start_date || undefined,
    contractRow.end_date || undefined
  );
  const tenureMonths = tenure.valid ? tenure.approxTotalMonths : 0;
  const tenureLabel = tenure.valid ? tenure.label : "";

  const noticeDays = Number(contractRow.notice_period_days || 0);
  const noticeMonths =
    noticeDays > 0
      ? Math.max(1, Math.round(noticeDays / 30))
      : Number(meta.notice_period_months || 0);

  const fitoutConc = concessions.find(
    (c) => c.concession_type === "rent_free" || c.concession_type === "fitout_period" || c.concession_type === "fitout"
  );
  const fitoutDays = Math.max(0, Number(meta.fitout_days || 0));
  const rcdDate: string | null =
    meta.rcd_date ||
    contractRow.commencement_date ||
    (fitoutDays > 0 && contractRow.start_date
      ? addDaysYmd(contractRow.start_date, fitoutDays)
      : contractRow.start_date || null);

  const lockInMonths =
    meta.lock_in_months !== undefined && meta.lock_in_months !== null
      ? Math.max(0, Number(meta.lock_in_months) || 0)
      : contractRow.lock_in_period_days
      ? Math.max(1, Math.round(Number(contractRow.lock_in_period_days) / 30))
      : 0;

  let lockInEndDate: string | null = meta.lock_in_end_date || null;
  if (!lockInEndDate && lockInMonths > 0 && contractRow.start_date) {
    const syncedLock = syncContractLockIn({
      startDate: contractRow.start_date,
      endDate: contractRow.end_date || undefined,
      fitoutDays,
      lockInCommencement: meta.lock_in_commencement === "rcd" ? "rcd" : "handover",
      currentLockInMonths: lockInMonths,
      explicitZero: lockInMonths === 0,
    });
    lockInEndDate = syncedLock.lockInEndDate || null;
  }
  const fitoutStartDate: string | null =
    fitoutConc?.start_date || (fitoutDays > 0 ? contractRow.start_date || null : null);
  const fitoutEndDate: string | null =
    fitoutConc?.end_date ||
    (fitoutDays > 0 && contractRow.start_date
      ? addDaysYmd(contractRow.start_date, fitoutDays - 1)
      : null);
  const camPayableDuringFitout = meta.cam_payable_during_fitout === true;

  const todayYmd = getTodayYmdIst();
  const isFitoutActive = Boolean(
    fitoutDays > 0 &&
      fitoutStartDate &&
      fitoutEndDate &&
      todayYmd >= fitoutStartDate &&
      todayYmd <= fitoutEndDate
  );

  let monthlyBaseRentInr = 0;
  let monthlyCamInr = 0;
  let monthlyParkingInr = 0;
  let monthlyUtilityInr = 0;
  let baseRatePsf = 0;
  let camRatePsf = 0;

  const normalizedCharges: NormalizedContractCharge[] = charges.map((ch) => {
    const rawRate = parseFloat(ch.rate || "0") || 0;
    const ratePeriod = ch.rate_period || "month";
    const monthlyUnitRate = ratePeriod === "year" ? rawRate / 12 : rawRate;
    const basis = (ch.calc_basis || "fixed").toLowerCase();
    const qty =
      basis === "per_area" || basis === "per_sqft" || basis === "per_seat" || basis === "per_slot"
        ? parseFloat(ch.quantity_basis || "0") || area || 1
        : parseFloat(ch.quantity_basis || "1") || 1;

    const monthlyAmount = ch.is_included ? 0 : roundInr(monthlyUnitRate * qty);
    const comp = (ch.component || "").toLowerCase();
    const grp = (ch.invoice_group || "").toLowerCase();

    if (!ch.is_included) {
      if (comp === "base_rent" || comp === "rent" || grp === "rent") {
        monthlyBaseRentInr = roundInr(monthlyBaseRentInr + monthlyAmount);
        if ((basis === "per_area" || basis === "per_sqft") && monthlyUnitRate > 0) {
          baseRatePsf = monthlyUnitRate;
        }
      } else if (comp === "cam" || grp === "cam") {
        monthlyCamInr = roundInr(monthlyCamInr + monthlyAmount);
        if ((basis === "per_area" || basis === "per_sqft") && monthlyUnitRate > 0) {
          camRatePsf = monthlyUnitRate;
        }
      } else if (comp === "parking" || comp === "parking_slot" || grp === "parking") {
        monthlyParkingInr = roundInr(monthlyParkingInr + monthlyAmount);
      } else {
        monthlyUtilityInr = roundInr(monthlyUtilityInr + monthlyAmount);
      }
    }

    return {
      charge_type_code: ch.component,
      calc_basis: ch.calc_basis,
      rate: ch.rate || "0",
      rate_period: ratePeriod,
      quantity_basis: ch.quantity_basis || String(qty),
      monthly_amount_inr: monthlyAmount,
      is_included: Boolean(ch.is_included),
    };
  });

  if (monthlyBaseRentInr === 0 && Number(contractRow.base_rent_rate || 0) > 0) {
    monthlyBaseRentInr = roundInr(Number(contractRow.base_rent_rate));
  }

  const positiveFutureSteps = rentSteps
    .filter(
      (s) =>
        Number(s.escalation_value || 0) > 0 &&
        s.effective_date &&
        (s.status === "scheduled" || s.effective_date > todayYmd)
    )
    .sort((a, b) =>
      String(a.effective_date || "").localeCompare(String(b.effective_date || ""))
    );

  const anyPositiveStep = rentSteps.find((s) => Number(s.escalation_value || 0) > 0);
  const metaEscPct =
    meta.escalation_pct !== undefined && meta.escalation_pct !== null
      ? Number(meta.escalation_pct)
      : Number(anyPositiveStep?.escalation_value || contractRow.escalation_value || 0);
  const escalationPct = Number.isFinite(metaEscPct) && metaEscPct > 0 ? metaEscPct : 0;

  let escalationFrequency: string | null = meta.escalation_frequency || null;
  if (!escalationFrequency && escalationPct > 0) {
    const cycle = Number(anyPositiveStep?.cycle_months || 12);
    escalationFrequency =
      cycle === 3 ? "Quarterly" : cycle === 24 ? "Biannual" : cycle === 36 ? "Triennial" : "Annual";
  }

  let nextEscalation: { effective_date: string; escalation_value: string } | null = null;
  if (positiveFutureSteps.length > 0) {
    const nextStep = positiveFutureSteps[0];
    nextEscalation = {
      effective_date: nextStep.effective_date!,
      escalation_value: String(Number(nextStep.escalation_value)),
    };
  } else if (escalationPct > 0 && contractRow.start_date) {
    const cycleMonths =
      escalationFrequency === "Quarterly"
        ? 3
        : escalationFrequency === "Biannual"
        ? 24
        : escalationFrequency === "Triennial"
        ? 36
        : 12;
    const anchor = meta.escalation_anchor === "rcd" && rcdDate ? rcdDate : contractRow.start_date;
    let candidate = addMonthsYmd(anchor, cycleMonths);
    while (candidate && candidate <= todayYmd && (!contractRow.end_date || candidate <= contractRow.end_date)) {
      candidate = addMonthsYmd(candidate, cycleMonths);
    }
    if (candidate && (!contractRow.end_date || candidate <= contractRow.end_date)) {
      nextEscalation = {
        effective_date: candidate,
        escalation_value: String(escalationPct),
      };
    }
  }

  return {
    tenure_months: tenureMonths,
    tenure_label: tenureLabel,
    lock_in_months: lockInMonths,
    lock_in_end_date: lockInEndDate,
    notice_period_days: noticeDays,
    notice_period_months: noticeMonths,
    fitout_days: fitoutDays,
    fitout_start_date: fitoutStartDate,
    fitout_end_date: fitoutEndDate,
    rcd_date: rcdDate,
    cam_payable_during_fitout: camPayableDuringFitout,
    is_fitout_active: isFitoutActive,
    monthly_base_rent_inr: monthlyBaseRentInr,
    monthly_cam_inr: monthlyCamInr,
    monthly_parking_inr: monthlyParkingInr,
    monthly_utility_inr: monthlyUtilityInr,
    base_rate_psf: baseRatePsf,
    cam_rate_psf: camRatePsf,
    escalation_pct: escalationPct,
    escalation_frequency: escalationFrequency,
    next_escalation: nextEscalation,
    normalized_charges: normalizedCharges,
    billing_entity_name: meta.billing_entity || null,
  };
}

/**
 * Verifies caller authorization before executing Tenant Portal mutations (payments,
 * disputes, document uploads) against `occupantId`, `invoiceIds`, or `contractId`.
 */
export async function authorizePortalMutation(
  req: NextRequest,
  auth: RentRollAuthContext,
  opts: {
    occupantId?: string | null;
    invoiceIds?: string[];
    contractId?: string | null;
  }
): Promise<{
  allowed: boolean;
  status: number;
  error?: string;
  occupantId?: string | null;
}> {
  if (!auth.isAuthenticated) {
    return { allowed: false, status: 401, error: "Authentication required" };
  }
  if (auth.isSuperAdmin) {
    return { allowed: true, status: 200, occupantId: opts.occupantId || null };
  }

  const isTenant = auth.role === "tenant" || auth.role === "occupant";
  if (!isTenant && !STAFF_PORTAL_PREVIEW_ROLES.has(auth.role)) {
    return { allowed: false, status: 403, error: "Forbidden: Role cannot execute portal mutations" };
  }
  let resolvedOccupantId: string | null = opts.occupantId || null;

  if (opts.occupantId) {
    const [occ] = await db
      .select({ id: occupant.id, org_id: occupant.org_id, email: occupant.email })
      .from(occupant)
      .where(and(eq(occupant.id, opts.occupantId), sql`${occupant.deleted_at} IS NULL`))
      .limit(1);
    if (!occ) {
      return { allowed: false, status: 404, error: "Target occupant not found" };
    }
    if (isTenant && !isTenantAuthorizedForOccupant(req, auth, occ)) {
      return { allowed: false, status: 403, error: "Access denied to requested occupant account" };
    }
    if (!isTenant && occ.org_id !== auth.orgId) {
      return { allowed: false, status: 403, error: "Cross-organization occupant access denied" };
    }
  }

  if (opts.contractId) {
    const [c] = await db
      .select({ id: contract.id, org_id: contract.org_id, occupant_id: contract.occupant_id })
      .from(contract)
      .where(and(eq(contract.id, opts.contractId), sql`${contract.deleted_at} IS NULL`))
      .limit(1);
    if (!c) {
      return { allowed: false, status: 404, error: "Target lease contract not found" };
    }
    if (isTenant) {
      if (!c.occupant_id) {
        return { allowed: false, status: 403, error: "Access denied to this lease contract" };
      }
      const [occ] = await db
        .select({ id: occupant.id, org_id: occupant.org_id, email: occupant.email })
        .from(occupant)
        .where(eq(occupant.id, c.occupant_id))
        .limit(1);
      if (!occ || !isTenantAuthorizedForOccupant(req, auth, occ)) {
        return { allowed: false, status: 403, error: "Access denied to this lease contract" };
      }
      resolvedOccupantId = resolvedOccupantId || c.occupant_id;
    }
    if (!isTenant && (!c.org_id || c.org_id !== auth.orgId)) {
      return { allowed: false, status: 403, error: "Cross-organization contract access denied" };
    }
    if (opts.occupantId && c.occupant_id && c.occupant_id !== opts.occupantId) {
      const siblings = await getSiblingOccupantIds(opts.occupantId);
      if (!siblings.includes(c.occupant_id)) {
        return { allowed: false, status: 403, error: "Contract does not belong to target occupant" };
      }
    }
    if (!isTenant) {
      resolvedOccupantId = resolvedOccupantId || c.occupant_id;
    }
  }

  if (opts.invoiceIds && opts.invoiceIds.length > 0) {
    const invRows = await db
      .select({ id: invoice.id, org_id: invoice.org_id, occupant_id: invoice.occupant_id })
      .from(invoice)
      .where(inArray(invoice.id, opts.invoiceIds));

    if (invRows.length === 0) {
      return { allowed: false, status: 404, error: "Target invoices not found" };
    }

    const occIds = Array.from(new Set(invRows.map((i) => i.occupant_id).filter(Boolean) as string[]));
    const occRows = occIds.length
      ? await db
          .select({ id: occupant.id, org_id: occupant.org_id, email: occupant.email })
          .from(occupant)
          .where(inArray(occupant.id, occIds))
      : [];
    const occMap = new Map(occRows.map((o) => [o.id, o]));

    for (const inv of invRows) {
      if (isTenant) {
        const occ = inv.occupant_id ? occMap.get(inv.occupant_id) : undefined;
        if (!occ || !isTenantAuthorizedForOccupant(req, auth, occ)) {
          return { allowed: false, status: 403, error: "Access denied to one or more selected invoices" };
        }
      } else if (!inv.org_id || inv.org_id !== auth.orgId) {
        return { allowed: false, status: 403, error: "Cross-organization invoice access denied" };
      }
      if (opts.occupantId && inv.occupant_id && inv.occupant_id !== opts.occupantId) {
        const siblings = await getSiblingOccupantIds(opts.occupantId);
        if (!siblings.includes(inv.occupant_id)) {
          return { allowed: false, status: 403, error: "Invoice does not belong to target occupant" };
        }
      }
      if (!resolvedOccupantId && inv.occupant_id) {
        resolvedOccupantId = inv.occupant_id;
      }
    }
  }

  if (!resolvedOccupantId) {
    const fallbackResolved = await resolvePortalOccupant(req, auth);
    resolvedOccupantId = fallbackResolved.occupantId;
  }

  return { allowed: true, status: 200, occupantId: resolvedOccupantId };
}

