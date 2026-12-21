import { db } from "@/db";
import {
  contract,
  contractCharge,
  rentStep,
  concession,
  space,
  auditLogs,
} from "@/db/schema";
import {
  validateContractDates,
  validateSpaceOverlap,
} from "@/db/validation";
import {
  addDaysYmd,
  addMonthsYmd,
  diffDaysInclusiveYmd,
  getCycleMonthsFromFrequency,
  parseLocalYmd,
  roundInr,
  syncContractLockIn,
} from "@/lib/rent-roll/billing/lease-financial-engine";
import { and, eq, inArray, sql } from "drizzle-orm";

export interface ContractAmendmentInput {
  start_date?: string | null;
  end_date?: string | null;
  commencement_date?: string | null;
  fitout_days?: number | null;
  cam_payable_during_fitout?: boolean | null;
  lock_in_months?: number | null;
  lock_in_commencement?: "handover" | "rcd" | null;
  notice_period_days?: number | null;
  escalation_pct?: number | null;
  escalation_frequency?: string | null;
  escalation_anchor?: "start" | "rcd" | null;
  payment_terms?: string | null;
  stamp_duty_sharing?: string | null;
  car_parking_slots?: number | null;
  two_wheeler_slots?: number | null;
  deposit_amount_inr?: number | null;
  deposit_status?: string | null;
  remarks?: string | null;
}

export interface ContractTermSnapshot {
  start_date: string;
  end_date: string;
  commencement_date: string;
  fitout_days: number;
  fitout_end_date: string | null;
  cam_payable_during_fitout: boolean;
  lock_in_months: number;
  lock_in_commencement: "handover" | "rcd";
  lock_in_end_date: string;
  notice_period_days: number;
  escalation_pct: number;
  escalation_frequency: string;
  escalation_anchor: "start" | "rcd";
  payment_terms: string;
  stamp_duty_sharing: string;
  car_parking_slots: number;
  two_wheeler_slots: number;
  contract_status: string;
  version: number;
}

function parseJsonMeta(raw?: string | null): Record<string, unknown> {
  if (!raw || typeof raw !== "string") return {};
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{")) return {};
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function getTodayYmdIst(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

function cleanYmdOrEmpty(val?: string | null): string {
  if (!val || typeof val !== "string") return "";
  const s = val.trim().slice(0, 10);
  return parseLocalYmd(s) ? s : "";
}

/**
 * Resolves consistent lease dates, fit-out duration, RCD, lock-in, escalation, and status
 * given an existing contract + metadata + charges/concessions and a proposed amendment.
 */
export function resolveAmendedContractTerms(params: {
  existingContract: {
    start_date: string;
    end_date: string;
    commencement_date: string | null;
    lock_in_period_days: number | null;
    notice_period_days: number | null;
    contract_status: string;
    version: number;
    source_row_id: string | null;
  };
  existingPositiveStep?: {
    escalation_value?: string | null;
    cycle_months?: number | null;
  } | null;
  amendment?: ContractAmendmentInput;
}): {
  ok: true;
  previous: ContractTermSnapshot;
  next: ContractTermSnapshot;
  rawMeta: Record<string, unknown>;
} | {
  ok: false;
  status: number;
  error: string;
  details?: Array<{ field: string; message: string }>;
} {
  const { existingContract: c, existingPositiveStep, amendment = {} } = params;
  const rawMeta = parseJsonMeta(c.source_row_id);

  const curFitoutDays =
    rawMeta.fitout_days !== undefined && rawMeta.fitout_days !== null
      ? Math.max(0, Math.trunc(Number(rawMeta.fitout_days) || 0))
      : c.commencement_date && c.commencement_date > c.start_date
        ? Math.max(0, diffDaysInclusiveYmd(c.start_date, c.commencement_date) - 1)
        : 0;

  const curRcd =
    cleanYmdOrEmpty(typeof rawMeta.rcd_date === "string" ? rawMeta.rcd_date : null) ||
    cleanYmdOrEmpty(c.commencement_date) ||
    (curFitoutDays > 0 ? addDaysYmd(c.start_date, curFitoutDays) : c.start_date);

  const curLockInMonths =
    rawMeta.lock_in_months !== undefined && rawMeta.lock_in_months !== null
      ? Math.max(0, Math.trunc(Number(rawMeta.lock_in_months) || 0))
      : c.lock_in_period_days
        ? Math.max(0, Math.round(Number(c.lock_in_period_days) / 30))
        : 0;

  const curLockAnchor: "handover" | "rcd" =
    rawMeta.lock_in_commencement === "rcd" ? "rcd" : "handover";

  const curLockSync = syncContractLockIn({
    startDate: c.start_date,
    endDate: c.end_date,
    fitoutDays: curFitoutDays,
    lockInCommencement: curLockAnchor,
    currentLockInMonths: curLockInMonths,
    explicitZero: curLockInMonths === 0,
  });

  const curCycle = Number(existingPositiveStep?.cycle_months || 12);
  const escFreqRaw = rawMeta.escalation_frequency;
  const curEscFreq =
    typeof escFreqRaw === "string" && escFreqRaw
      ? escFreqRaw
      : curCycle === 3
        ? "Quarterly"
        : curCycle === 6
          ? "Biannual"
          : curCycle === 24
            ? "Biennial"
            : curCycle === 36
              ? "Triennial"
              : "Annual";
  const curEscPct =
    rawMeta.escalation_pct !== undefined && rawMeta.escalation_pct !== null
      ? Number(rawMeta.escalation_pct) || 0
      : Number(existingPositiveStep?.escalation_value || 0) || 0;
  const curEscAnchor: "start" | "rcd" = rawMeta.escalation_anchor === "rcd" ? "rcd" : "start";

  const previous: ContractTermSnapshot = {
    start_date: c.start_date,
    end_date: c.end_date,
    commencement_date: curRcd,
    fitout_days: curFitoutDays,
    fitout_end_date: curFitoutDays > 0 ? addDaysYmd(c.start_date, curFitoutDays - 1) : null,
    cam_payable_during_fitout: rawMeta.cam_payable_during_fitout === true,
    lock_in_months: curLockInMonths,
    lock_in_commencement: curLockAnchor,
    lock_in_end_date:
      cleanYmdOrEmpty(typeof rawMeta.lock_in_end_date === "string" ? rawMeta.lock_in_end_date : null) ||
      curLockSync.lockInEndDate,
    notice_period_days: c.notice_period_days ?? 0,
    escalation_pct: curEscPct,
    escalation_frequency: curEscFreq,
    escalation_anchor: curEscAnchor,
    payment_terms:
      typeof rawMeta.payment_terms === "string" && rawMeta.payment_terms
        ? rawMeta.payment_terms
        : "5th day of each English calendar month",
    stamp_duty_sharing:
      typeof rawMeta.stamp_duty_sharing === "string" && rawMeta.stamp_duty_sharing
        ? rawMeta.stamp_duty_sharing
        : "Shared equally (50:50) between Lessor and Lessee",
    car_parking_slots: Number(rawMeta.car_parking_slots || 0) || 0,
    two_wheeler_slots: Number(rawMeta.two_wheeler_slots || 0) || 0,
    contract_status: c.contract_status,
    version: c.version || 1,
  };

  // Resolve next start_date & end_date
  const nextStartDate =
    amendment.start_date !== undefined && amendment.start_date !== null && amendment.start_date !== ""
      ? String(amendment.start_date).trim().slice(0, 10)
      : previous.start_date;
  const nextEndDate =
    amendment.end_date !== undefined && amendment.end_date !== null && amendment.end_date !== ""
      ? String(amendment.end_date).trim().slice(0, 10)
      : previous.end_date;

  if (!parseLocalYmd(nextStartDate) || !parseLocalYmd(nextEndDate)) {
    return {
      ok: false,
      status: 422,
      error: "Invalid Lease Start Date or Expiry Date (YYYY-MM-DD required).",
    };
  }

  // Resolve fitout_days & commencement_date (RCD) consistently
  const hasExplicitFitout = amendment.fitout_days !== undefined && amendment.fitout_days !== null;
  const cleanExplicitRcd = cleanYmdOrEmpty(amendment.commencement_date);
  const hasExplicitRcd = amendment.commencement_date !== undefined && amendment.commencement_date !== null && amendment.commencement_date !== "";

  if (hasExplicitRcd && !cleanExplicitRcd) {
    return {
      ok: false,
      status: 422,
      error: "Invalid Rent Commencement Date (YYYY-MM-DD required).",
    };
  }

  let nextFitoutDays = hasExplicitFitout
    ? Math.max(0, Math.trunc(Number(amendment.fitout_days) || 0))
    : previous.fitout_days;

  let nextRcdDate: string;
  if (cleanExplicitRcd && !hasExplicitFitout) {
    nextRcdDate = cleanExplicitRcd;
    nextFitoutDays =
      nextRcdDate > nextStartDate
        ? Math.max(0, diffDaysInclusiveYmd(nextStartDate, nextRcdDate) - 1)
        : 0;
  } else if (cleanExplicitRcd && hasExplicitFitout) {
    const derivedFromFitout = nextFitoutDays > 0 ? addDaysYmd(nextStartDate, nextFitoutDays) : nextStartDate;
    if (cleanExplicitRcd !== derivedFromFitout) {
      nextRcdDate = cleanExplicitRcd;
      nextFitoutDays =
        nextRcdDate > nextStartDate
          ? Math.max(0, diffDaysInclusiveYmd(nextStartDate, nextRcdDate) - 1)
          : 0;
    } else {
      nextRcdDate = derivedFromFitout;
    }
  } else {
    nextRcdDate = nextFitoutDays > 0 ? addDaysYmd(nextStartDate, nextFitoutDays) : nextStartDate;
  }

  const dateVal = validateContractDates({
    start_date: nextStartDate,
    end_date: nextEndDate,
    commencement_date: nextRcdDate,
  });
  if (!dateVal.isValid) {
    return {
      ok: false,
      status: 422,
      error: dateVal.errors.map((e) => e.message).join("; "),
      details: dateVal.errors,
    };
  }

  if (nextRcdDate > nextEndDate) {
    return {
      ok: false,
      status: 422,
      error: `Rent Commencement Date (${nextRcdDate}) cannot be after Lease Expiry Date (${nextEndDate}).`,
      details: [{ field: "commencement_date", message: "RCD exceeds lease end date." }],
    };
  }

  const nextCamPayable =
    amendment.cam_payable_during_fitout !== undefined && amendment.cam_payable_during_fitout !== null
      ? Boolean(amendment.cam_payable_during_fitout)
      : previous.cam_payable_during_fitout;

  const requestedLockInMonths =
    amendment.lock_in_months !== undefined && amendment.lock_in_months !== null
      ? Math.max(0, Math.trunc(Number(amendment.lock_in_months) || 0))
      : previous.lock_in_months;

  const nextLockAnchor: "handover" | "rcd" =
    amendment.lock_in_commencement === "rcd"
      ? "rcd"
      : amendment.lock_in_commencement === "handover"
        ? "handover"
        : previous.lock_in_commencement;

  const nextLockSync = syncContractLockIn({
    startDate: nextStartDate,
    endDate: nextEndDate,
    fitoutDays: nextFitoutDays,
    lockInCommencement: nextLockAnchor,
    currentLockInMonths: requestedLockInMonths,
    explicitZero: requestedLockInMonths === 0,
  });

  const nextNoticeDays =
    amendment.notice_period_days !== undefined && amendment.notice_period_days !== null
      ? Math.max(0, Math.trunc(Number(amendment.notice_period_days) || 0))
      : previous.notice_period_days;

  const nextEscPct =
    amendment.escalation_pct !== undefined && amendment.escalation_pct !== null
      ? Math.max(0, Number(amendment.escalation_pct) || 0)
      : previous.escalation_pct;

  const nextEscFreq = amendment.escalation_frequency || previous.escalation_frequency;
  const nextEscAnchor: "start" | "rcd" =
    amendment.escalation_anchor === "rcd"
      ? "rcd"
      : amendment.escalation_anchor === "start"
        ? "start"
        : previous.escalation_anchor;

  const todayYmd = getTodayYmdIst();
  let nextStatus = c.contract_status;
  if (!["notice_served", "holding_over", "terminated"].includes(c.contract_status)) {
    if (nextStartDate > todayYmd) {
      nextStatus = "future";
    } else if (nextEndDate < todayYmd) {
      nextStatus = "expired";
    } else {
      nextStatus = "active";
    }
  }

  const nextFitoutEndDate =
    nextFitoutDays > 0
      ? (() => {
          const rawFitEnd = addDaysYmd(nextStartDate, nextFitoutDays - 1);
          return rawFitEnd > nextEndDate ? nextEndDate : rawFitEnd;
        })()
      : null;

  const next: ContractTermSnapshot = {
    start_date: nextStartDate,
    end_date: nextEndDate,
    commencement_date: nextRcdDate,
    fitout_days: nextFitoutDays,
    fitout_end_date: nextFitoutEndDate,
    cam_payable_during_fitout: nextCamPayable,
    lock_in_months: nextLockSync.lockInMonths,
    lock_in_commencement: nextLockAnchor,
    lock_in_end_date: nextLockSync.lockInEndDate,
    notice_period_days: nextNoticeDays,
    escalation_pct: nextEscPct,
    escalation_frequency: nextEscFreq,
    escalation_anchor: nextEscAnchor,
    payment_terms: amendment.payment_terms || previous.payment_terms,
    stamp_duty_sharing: amendment.stamp_duty_sharing || previous.stamp_duty_sharing,
    car_parking_slots:
      amendment.car_parking_slots !== undefined && amendment.car_parking_slots !== null
        ? Math.max(0, Math.trunc(Number(amendment.car_parking_slots) || 0))
        : previous.car_parking_slots,
    two_wheeler_slots:
      amendment.two_wheeler_slots !== undefined && amendment.two_wheeler_slots !== null
        ? Math.max(0, Math.trunc(Number(amendment.two_wheeler_slots) || 0))
        : previous.two_wheeler_slots,
    contract_status: nextStatus,
    version: (c.version || 1) + 1,
  };

  return { ok: true, previous, next, rawMeta };
}

/**
 * Applies an approved contract amendment and cascades recalculated dates, concessions,
 * charge date ranges, and escalation rent steps across all dependent tables.
 */
export async function applyContractAmendmentWithRecalculation(params: {
  contractId: string;
  amendment: ContractAmendmentInput;
  actorUserId?: string | null;
  approvedByLabel?: string;
  ipAddress?: string | null;
}) {
  const { contractId, amendment, actorUserId, approvedByLabel = "OfficeX Admin", ipAddress } = params;

  const [existing] = await db
    .select()
    .from(contract)
    .where(and(eq(contract.id, contractId), sql`${contract.deleted_at} IS NULL`))
    .limit(1);

  if (!existing) {
    return { ok: false as const, status: 404, error: "Contract not found" };
  }

  const charges = await db
    .select()
    .from(contractCharge)
    .where(and(eq(contractCharge.contract_id, contractId), sql`${contractCharge.deleted_at} IS NULL`));

  const chargeIds = charges.map((ch) => ch.id);
  const existingSteps =
    chargeIds.length > 0
      ? await db
          .select()
          .from(rentStep)
          .where(and(inArray(rentStep.contract_charge_id, chargeIds), sql`${rentStep.deleted_at} IS NULL`))
      : [];

  const positiveStep = existingSteps.find((s) => Number(s.escalation_value || 0) > 0) || null;

  const resolved = resolveAmendedContractTerms({
    existingContract: {
      start_date: existing.start_date,
      end_date: existing.end_date,
      commencement_date: existing.commencement_date,
      lock_in_period_days: existing.lock_in_period_days,
      notice_period_days: existing.notice_period_days,
      contract_status: existing.contract_status,
      version: existing.version,
      source_row_id: existing.source_row_id,
    },
    existingPositiveStep: positiveStep,
    amendment,
  });

  if (!resolved.ok) {
    return resolved;
  }

  const { previous, next, rawMeta } = resolved;

  // Validate space date overlap against other active/future leases on the same space
  if (existing.space_id) {
    const otherContracts = await db
      .select({
        id: contract.id,
        contract_code: contract.contract_code,
        start_date: contract.start_date,
        end_date: contract.end_date,
        contract_status: contract.contract_status,
      })
      .from(contract)
      .where(
        and(
          eq(contract.org_id, existing.org_id),
          eq(contract.space_id, existing.space_id),
          sql`${contract.deleted_at} IS NULL`
        )
      );

    const overlapCheck = validateSpaceOverlap(otherContracts, {
      id: existing.id,
      start_date: next.start_date,
      end_date: next.end_date,
    });
    if (!overlapCheck.isValid) {
      return {
        ok: false as const,
        status: 409,
        error: overlapCheck.errors.map((e) => e.message).join("; "),
        details: overlapCheck.errors,
      };
    }
  }

  const now = new Date();
  const updatedMeta = {
    ...rawMeta,
    fitout_days: next.fitout_days,
    cam_payable_during_fitout: next.cam_payable_during_fitout,
    rcd_date: next.commencement_date,
    lock_in_months: next.lock_in_months,
    lock_in_commencement: next.lock_in_commencement,
    lock_in_end_date: next.lock_in_end_date || null,
    escalation_pct: next.escalation_pct,
    escalation_frequency: next.escalation_frequency,
    escalation_anchor: next.escalation_anchor,
    payment_terms: next.payment_terms,
    stamp_duty_sharing: next.stamp_duty_sharing,
    car_parking_slots: next.car_parking_slots,
    two_wheeler_slots: next.two_wheeler_slots,
  };

  const updateFields: Partial<typeof contract.$inferInsert> = {
    start_date: next.start_date,
    end_date: next.end_date,
    commencement_date: next.commencement_date,
    lock_in_period_days: next.lock_in_months > 0 ? next.lock_in_months * 30 : 0,
    notice_period_days: next.notice_period_days,
    contract_status: next.contract_status as typeof contract.$inferInsert.contract_status,
    // Preserve existing approval_status so amending a draft/submitted contract cannot bypass Maker-Checker
    approval_status: existing.approval_status,
    source_row_id: JSON.stringify(updatedMeta),
    version: next.version,
    updated_at: now,
  };

  if (actorUserId) updateFields.updated_by = actorUserId;
  if (amendment.deposit_amount_inr !== undefined && amendment.deposit_amount_inr !== null) {
    updateFields.deposit_amount_inr = String(amendment.deposit_amount_inr);
  }
  if (amendment.deposit_status) {
    updateFields.deposit_status = amendment.deposit_status as typeof contract.$inferInsert.deposit_status;
  }
  if (amendment.remarks !== undefined) {
    updateFields.remarks = amendment.remarks;
  }

  // 1. Update core contract row
  const [updatedContract] = await db
    .update(contract)
    .set(updateFields)
    .where(eq(contract.id, contractId))
    .returning();

  // 2. Sync space occupancy if lease is active
  if (existing.space_id && next.contract_status === "active") {
    await db
      .update(space)
      .set({
        occupancy_status: "occupied",
        updated_at: now,
        ...(actorUserId ? { updated_by: actorUserId } : {}),
      })
      .where(eq(space.id, existing.space_id))
      .catch(() => {});
  }

  // 3. Soft-delete prior rent-free / fit-out concessions & provision accurate concession if fitout_days > 0
  const existingConcs = await db
    .select()
    .from(concession)
    .where(and(eq(concession.contract_id, contractId), sql`${concession.deleted_at} IS NULL`));

  const fitoutConcIds = existingConcs
    .filter((cn) => {
      const t = String(cn.concession_type || "");
      return t === "rent_free" || t === "fitout_period" || t === "fitout";
    })
    .map((cn) => cn.id);

  if (fitoutConcIds.length > 0) {
    await db
      .update(concession)
      .set({
        deleted_at: now,
        updated_at: now,
        ...(actorUserId ? { updated_by: actorUserId } : {}),
      })
      .where(inArray(concession.id, fitoutConcIds));
  }

  let createdConcession = false;
  if (next.fitout_days > 0 && next.fitout_end_date) {
    await db.insert(concession).values({
      org_id: existing.org_id,
      client_account_id: existing.client_account_id,
      contract_id: existing.id,
      concession_type: "rent_free",
      start_date: next.start_date,
      end_date: next.fitout_end_date,
      concession_value: "100",
      description: `Rent-free Fit-out Period (${next.fitout_days} days)`,
      created_by: actorUserId || existing.created_by || null,
      updated_by: actorUserId || existing.updated_by || null,
    });
    createdConcession = true;
  }

  // 4. Sync contract_charge effective dates to match updated lease window
  let chargesUpdated = 0;
  if (charges.length > 0) {
    await db
      .update(contractCharge)
      .set({
        start_date: next.start_date,
        end_date: next.end_date,
        updated_at: now,
        ...(actorUserId ? { updated_by: actorUserId } : {}),
      })
      .where(and(eq(contractCharge.contract_id, contractId), sql`${contractCharge.deleted_at} IS NULL`));
    chargesUpdated = charges.length;
  }

  // 5. Rebuild rent_step escalation schedule for rent charges
  const rentCharges = charges.filter((ch) => {
    const comp = String(ch.component || "").toLowerCase();
    const grp = String(ch.invoice_group || "").toLowerCase();
    return comp === "base_rent" || grp === "rent";
  });

  const rentChargeIds = rentCharges.map((ch) => ch.id);
  if (rentChargeIds.length > 0) {
    await db
      .update(rentStep)
      .set({
        deleted_at: now,
        updated_at: now,
        ...(actorUserId ? { updated_by: actorUserId } : {}),
      })
      .where(and(inArray(rentStep.contract_charge_id, rentChargeIds), sql`${rentStep.deleted_at} IS NULL`));
  }

  const todayYmd = getTodayYmdIst();
  const cycleMonths = getCycleMonthsFromFrequency(next.escalation_frequency);
  let rentStepsRebuilt = 0;

  for (const ch of rentCharges) {
    const initialRate = parseFloat(ch.rate || "0") || 0;
    if (initialRate <= 0 || next.escalation_pct <= 0) continue;

    let stepNo = 1;
    await db.insert(rentStep).values({
      org_id: existing.org_id,
      client_account_id: existing.client_account_id,
      contract_charge_id: ch.id,
      step_no: stepNo++,
      effective_date: next.start_date,
      escalation_type: "percentage",
      rate: String(initialRate),
      escalation_value: "0",
      cycle_months: cycleMonths,
      status: next.start_date <= todayYmd ? "applied" : "scheduled",
      created_by: actorUserId || existing.created_by || null,
      updated_by: actorUserId || existing.updated_by || null,
    });
    rentStepsRebuilt++;

    const escAnchorBase = next.escalation_anchor === "rcd" ? next.commencement_date : next.start_date;
    let nextDateStr = addMonthsYmd(escAnchorBase, cycleMonths);
    let currentRate = initialRate;

    while (nextDateStr && nextDateStr <= next.end_date && stepNo <= 60) {
      currentRate = roundInr(currentRate * (1 + next.escalation_pct / 100));
      await db.insert(rentStep).values({
        org_id: existing.org_id,
        client_account_id: existing.client_account_id,
        contract_charge_id: ch.id,
        step_no: stepNo++,
        effective_date: nextDateStr,
        escalation_type: "percentage",
        rate: String(currentRate),
        escalation_value: String(next.escalation_pct),
        cycle_months: cycleMonths,
        status: nextDateStr <= todayYmd ? "due" : "scheduled",
        created_by: actorUserId || existing.created_by || null,
        updated_by: actorUserId || existing.updated_by || null,
      });
      rentStepsRebuilt++;
      nextDateStr = addMonthsYmd(nextDateStr, cycleMonths);
    }
  }

  // 6. Write Audit Log entry
  try {
    await db.insert(auditLogs).values({
      traceId: `AMEND-${contractId.slice(0, 8)}-${Date.now()}`,
      module: "Rent Roll Contracts",
      action: `Contract ${existing.contract_code} amended & recalculated by ${approvedByLabel} (v${next.version}): Start ${previous.start_date}->${next.start_date}, RCD ${previous.commencement_date}->${next.commencement_date}, End ${previous.end_date}->${next.end_date}, Fit-out ${previous.fitout_days}d->${next.fitout_days}d.`,
      ipAddress: ipAddress || "127.0.0.1",
      severity: "info",
    });
  } catch {}

  return {
    ok: true as const,
    previous,
    next,
    contract: updatedContract,
    cascaded: {
      concessionsCleared: fitoutConcIds.length,
      concessionCreated: createdConcession,
      chargesUpdated,
      rentStepsRebuilt,
    },
  };
}
