import { db } from "@/db";
import {
  auditLogs,
  alertNotifications,
  billingRuns,
  users,
} from "@/db/schema";
import {
  billing_entity,
  building,
  concession,
  contract,
  contract_charge,
  invoice,
  occupant,
  property,
  rent_step,
  space,
} from "@/db/rent-roll-schema";
import {
  addDaysYmd,
  computeInvoiceDueDateYmd,
  daysInYearMonth,
  getTodayYmdIst,
  parseContractFinancialMeta,
} from "@/lib/rent-roll/billing/lease-financial-engine";
import {
  BillingCalculationParams,
  calculateBilling,
  ContractChargeInput,
  ConcessionInput,
  RentStepInput,
} from "@/lib/rent-roll/billing/billing-calculator";
import { generateInvoicesBatch } from "@/lib/rent-roll/jobs/invoice-generation";
import {
  getDeterministicOrgId,
  ensureTenantOrgRecord,
} from "@/lib/rent-roll/ensure-org";
import { parseJsonMeta, resolveLandlordBankDetails } from "@/lib/rent-roll/portal-occupant";
import { parsePropertyDelegationMeta } from "@/lib/rent-roll/delegation-access";
import { getCanonicalAppUrl } from "@/lib/app-url";
import {
  sendInvoiceNotificationEmail,
  sendOwnerBufferAlertEmail,
  sendOwnerPreBillingNoticeEmail,
} from "@/lib/email-service";
import { and, desc, eq, inArray, lt, sql } from "drizzle-orm";

const DEFAULT_BUFFER_MS = 2 * 60 * 60 * 1000; // 2-hour Owner review safety window

export interface BufferQueueRecord {
  invoiceId: string;
  invoiceNumber: string;
  orgId: string;
  contractId: string | null;
  occupantId: string | null;
  periodMonth: string;
  grossTotal: number;
  releaseAtIso: string;
}

export interface AutoBillingCycleResult {
  success: boolean;
  todayYmd: string;
  currentMonth: string;
  contractsPromotedToActive: number;
  contractsMarkedExpired: number;
  pre24hNoticesSent: number;
  draftsQueuedInBuffer: number;
  bufferInvoicesReleased: number;
  invoicesMarkedOverdue: number;
  details: {
    pre24hContracts: string[];
    queuedInvoices: string[];
    releasedInvoices: string[];
    overdueInvoices: string[];
  };
  errors: string[];
}

export function formatIstDateTimeLabel(dt: Date): string {
  return (
    dt.toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }) + " IST"
  );
}

function isValidDeliverableEmail(email?: string | null): email is string {
  if (!email || typeof email !== "string") return false;
  const clean = email.trim().toLowerCase();
  if (!clean.includes("@")) return false;
  if (
    clean === "operations@management.com" ||
    clean === "tenant-portal@occupant.local" ||
    clean.endsWith("@officex.pro") ||
    clean.endsWith("@example.com")
  ) {
    return false;
  }
  return true;
}

/**
 * Resolves Owner + Delegated Property Manager notification email addresses for a property / org.
 * Always resolves the Property Owner account(s) for `orgId` even when a delegated manager email is present.
 */
export async function resolveOwnerRecipientEmails(params: {
  orgId: string;
  propertySourceRowId?: string | null;
  propertySourceRowIds?: Array<string | null | undefined>;
  createdByUserIds?: Array<string | null | undefined>;
}): Promise<{ emails: string[]; primaryName: string }> {
  const {
    orgId,
    propertySourceRowId,
    propertySourceRowIds = [],
    createdByUserIds = [],
  } = params;
  const emailSet = new Set<string>();
  const delegatedEmails = new Set<string>();
  let hasOwnerEmail = false;
  let primaryName = "Property Owner";

  const sourceList = [
    ...(propertySourceRowId ? [propertySourceRowId] : []),
    ...propertySourceRowIds,
  ].filter((v): v is string => typeof v === "string" && v.trim().length > 0);

  for (const srcRow of sourceList) {
    const propMeta = parseJsonMeta(srcRow);
    if (typeof propMeta.owner_email === "string" && isValidDeliverableEmail(propMeta.owner_email)) {
      emailSet.add(propMeta.owner_email.trim().toLowerCase());
      hasOwnerEmail = true;
    }
    if (typeof propMeta.contact_email === "string" && isValidDeliverableEmail(propMeta.contact_email)) {
      emailSet.add(propMeta.contact_email.trim().toLowerCase());
      hasOwnerEmail = true;
    }
    const delegation = parsePropertyDelegationMeta(srcRow);
    if (delegation.has_delegated_manager && isValidDeliverableEmail(delegation.manager_email)) {
      const mgrEmail = delegation.manager_email.trim().toLowerCase();
      emailSet.add(mgrEmail);
      delegatedEmails.add(mgrEmail);
    }
  }

  try {
    const entities = await db
      .select({ email: billing_entity.email, entityName: billing_entity.entity_name })
      .from(billing_entity)
      .where(and(eq(billing_entity.org_id, orgId), sql`${billing_entity.deleted_at} IS NULL`));
    for (const ent of entities) {
      if (isValidDeliverableEmail(ent.email)) {
        const clean = ent.email.trim().toLowerCase();
        emailSet.add(clean);
        if (!delegatedEmails.has(clean)) hasOwnerEmail = true;
      }
      if (ent.entityName && primaryName === "Property Owner") {
        primaryName = ent.entityName;
      }
    }
  } catch {}

  const validUserIds = createdByUserIds.filter((id): id is string => Boolean(id));
  if (validUserIds.length > 0) {
    try {
      const matchedUsers = await db
        .select({ email: users.email, fullName: users.fullName })
        .from(users)
        .where(inArray(users.id, validUserIds));
      for (const u of matchedUsers) {
        if (isValidDeliverableEmail(u.email)) {
          const clean = u.email.trim().toLowerCase();
          emailSet.add(clean);
          if (!delegatedEmails.has(clean) && getDeterministicOrgId(clean) === orgId) {
            hasOwnerEmail = true;
          }
          if (u.fullName && !delegatedEmails.has(clean)) primaryName = u.fullName;
        }
      }
    } catch {}
  }

  // Always check workspace owner user accounts matching `orgId` when no owner email was resolved yet
  // (critical when `delegation.manager_email` was added above, so the Owner is never skipped).
  if (!hasOwnerEmail) {
    try {
      const allUsers = await db
        .select({ email: users.email, fullName: users.fullName })
        .from(users)
        .limit(500);
      for (const u of allUsers) {
        if (isValidDeliverableEmail(u.email) && getDeterministicOrgId(u.email) === orgId) {
          emailSet.add(u.email.trim().toLowerCase());
          hasOwnerEmail = true;
          if (u.fullName && primaryName === "Property Owner") primaryName = u.fullName;
        }
      }
    } catch {}
  }

  return { emails: Array.from(emailSet), primaryName };
}

function resolveContractRcdYmd(params: {
  startDate: string;
  commencementDate?: string | null;
  sourceRowId?: string | null;
  concessions?: Array<{ concession_type?: string | null; end_date?: string | null }>;
}): string {
  const meta = parseContractFinancialMeta(params.sourceRowId);
  const fitoutDays = Math.max(0, Number(meta.fitout_days || 0));
  let rcd = params.startDate;
  if (params.commencementDate && params.commencementDate > rcd) rcd = params.commencementDate;
  if (meta.rcd_date && meta.rcd_date > rcd) rcd = meta.rcd_date;
  if (fitoutDays > 0) {
    const derived = addDaysYmd(params.startDate, fitoutDays);
    if (derived > rcd) rcd = derived;
  }
  for (const cn of params.concessions || []) {
    const t = String(cn.concession_type || "");
    if ((t === "rent_free" || t === "fitout_period" || t === "fitout") && cn.end_date) {
      const afterConc = addDaysYmd(cn.end_date, 1);
      if (afterConc > rcd) rcd = afterConc;
    }
  }
  return rcd;
}

async function resolveValidUserId(candidateId?: string | null): Promise<string | null> {
  if (!candidateId) return null;
  try {
    const [u] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, candidateId))
      .limit(1);
    return u?.id || null;
  } catch {
    return null;
  }
}

/**
 * Places a draft invoice batch into the 2-hour Owner Review Buffer and notifies Owner/PM.
 * Used identically by both the autonomous cron engine and manual BillingRunModal ("2-Hour Buffer").
 */
export async function queueInvoicesIntoOwnerBuffer(params: {
  orgId: string;
  periodMonth: string;
  invoices: Array<{
    id: string;
    invoice_number: string;
    contract_id?: string | null;
    occupant_id?: string | null;
    gross_total: number | string;
    subtotal?: number | string;
    gst_amount?: number | string;
  }>;
  now?: Date;
  bufferMs?: number;
  propertySourceRowId?: string | null;
  actorUserId?: string | null;
}): Promise<{ releaseAtIso: string; queuedCount: number; ownerEmails: string[] }> {
  const {
    orgId,
    periodMonth,
    invoices: invList,
    now = new Date(),
    bufferMs = DEFAULT_BUFFER_MS,
    propertySourceRowId,
    actorUserId,
  } = params;

  const releaseAt = new Date(now.getTime() + Math.max(0, bufferMs));
  const releaseAtIso = releaseAt.toISOString();
  const releaseAtIst = formatIstDateTimeLabel(releaseAt);
  const appBase = getCanonicalAppUrl();

  if (invList.length === 0) {
    return { releaseAtIso, queuedCount: 0, ownerEmails: [] };
  }

  await ensureTenantOrgRecord(orgId);
  const verifiedActorId = await resolveValidUserId(actorUserId);

  let totalGross = 0;
  let totalGst = 0;
  const invNumbers: string[] = [];

  for (const inv of invList) {
    const traceId = `AUTO-BUFFER-${inv.id}`;
    const payload: BufferQueueRecord = {
      invoiceId: inv.id,
      invoiceNumber: inv.invoice_number,
      orgId,
      contractId: inv.contract_id || null,
      occupantId: inv.occupant_id || null,
      periodMonth,
      grossTotal: Number(inv.gross_total || 0),
      releaseAtIso,
    };
    totalGross += Number(inv.gross_total || 0);
    totalGst += Number(inv.gst_amount || 0);
    invNumbers.push(inv.invoice_number);

    await db.insert(auditLogs).values({
      actorId: verifiedActorId,
      traceId,
      module: "Rent Roll Auto-Billing",
      action: JSON.stringify(payload),
      severity: "buffer_queued",
    });

    await db.insert(alertNotifications).values({
      orgId,
      alertType: "billing_buffer",
      title: `2h Review Buffer: ${inv.invoice_number} (₹${Number(inv.gross_total || 0).toLocaleString("en-IN")})`,
      message: `Draft invoice for ${periodMonth} will automatically issue to Tenant Portal at ${releaseAtIst} unless paused or edited.`,
      entityType: "invoice",
      entityId: inv.id,
      severity: "warning",
      isRead: false,
      triggerDate: getTodayYmdIst(),
    });
  }

  try {
    await db.insert(billingRuns).values({
      id: crypto.randomUUID(),
      orgId,
      periodMonth,
      totalContracts: invList.length,
      totalInvoicesGenerated: invList.length,
      grossBilledAmount: totalGross.toFixed(2),
      totalGstAmount: totalGst.toFixed(2),
      status: "buffer_queued",
      runBy: verifiedActorId,
    });
  } catch (e) {
    console.warn("[AutoBilling] billingRuns buffer record notice:", e);
  }

  const resolvedSourceRowIds: string[] = [];
  if (!propertySourceRowId) {
    const contractIds = Array.from(
      new Set(invList.map((i) => i.contract_id).filter((id): id is string => Boolean(id)))
    );
    if (contractIds.length > 0) {
      try {
        const propRows = await db
          .select({ sourceRowId: property.source_row_id })
          .from(contract)
          .leftJoin(space, eq(contract.space_id, space.id))
          .leftJoin(building, eq(space.building_id, building.id))
          .leftJoin(property, eq(building.property_id, property.id))
          .where(inArray(contract.id, contractIds));
        for (const r of propRows) {
          if (r.sourceRowId) resolvedSourceRowIds.push(r.sourceRowId);
        }
      } catch {}
    }
  }

  const { emails, primaryName } = await resolveOwnerRecipientEmails({
    orgId,
    propertySourceRowId,
    propertySourceRowIds: resolvedSourceRowIds,
    createdByUserIds: [actorUserId],
  });

  for (const ownerEmail of emails) {
    await sendOwnerBufferAlertEmail({
      to: ownerEmail,
      ownerName: primaryName,
      billingPeriod: periodMonth,
      invoiceCount: invList.length,
      totalGross,
      releaseAtIst,
      invoiceNumbers: invNumbers,
      reviewUrl: `${appBase}/operate/invoices`,
    }).catch((err) => console.warn("[AutoBilling] Owner buffer email notice:", err));
  }

  return { releaseAtIso, queuedCount: invList.length, ownerEmails: emails };
}

/**
 * Marks a queued draft invoice as paused or resumed for automatic 2-hour dispatch.
 */
export async function setDraftAutoDispatchPaused(params: {
  invoiceId: string;
  paused: boolean;
  actorUserId?: string | null;
  reason?: string;
}): Promise<void> {
  const { invoiceId, paused, actorUserId, reason } = params;
  const verifiedActorId = await resolveValidUserId(actorUserId);
  await db.insert(auditLogs).values({
    actorId: verifiedActorId,
    traceId: paused ? `AUTO-PAUSE-${invoiceId}` : `AUTO-RESUME-${invoiceId}`,
    module: "Rent Roll Auto-Billing",
    action: JSON.stringify({
      invoiceId,
      paused,
      reason: reason || (paused ? "Paused by Property Owner during review buffer" : "Resumed auto-dispatch"),
      at: new Date().toISOString(),
    }),
    severity: paused ? "warning" : "info",
  });
}

/**
 * Returns auto-dispatch buffer state keyed by invoiceId for a set of draft invoices.
 */
export async function getDraftBufferStates(invoiceIds: string[]): Promise<
  Record<
    string,
    {
      queued: boolean;
      paused: boolean;
      releaseAtIso: string | null;
    }
  >
> {
  const result: Record<string, { queued: boolean; paused: boolean; releaseAtIso: string | null }> = {};
  if (invoiceIds.length === 0) return result;

  const traceIds = invoiceIds.flatMap((id) => [
    `AUTO-BUFFER-${id}`,
    `AUTO-PAUSE-${id}`,
    `AUTO-RESUME-${id}`,
    `AUTO-RELEASED-${id}`,
  ]);

  const logs = await db
    .select({
      traceId: auditLogs.traceId,
      action: auditLogs.action,
      createdAt: auditLogs.createdAt,
    })
    .from(auditLogs)
    .where(inArray(auditLogs.traceId, traceIds))
    .orderBy(desc(auditLogs.createdAt));

  for (const id of invoiceIds) {
    const released = logs.find((l) => l.traceId === `AUTO-RELEASED-${id}`);
    const buffer = logs.find((l) => l.traceId === `AUTO-BUFFER-${id}`);
    if (!buffer || released) continue;

    const latestPause = logs.find((l) => l.traceId === `AUTO-PAUSE-${id}`);
    const latestResume = logs.find((l) => l.traceId === `AUTO-RESUME-${id}`);
    const isPaused = Boolean(
      latestPause &&
        (!latestResume ||
          (latestPause.createdAt &&
            latestResume.createdAt &&
            latestPause.createdAt > latestResume.createdAt))
    );

    let releaseAtIso: string | null = null;
    try {
      const parsed = JSON.parse(buffer.action);
      releaseAtIso = typeof parsed.releaseAtIso === "string" ? parsed.releaseAtIso : null;
    } catch {}

    result[id] = {
      queued: true,
      paused: isPaused,
      releaseAtIso,
    };
  }

  return result;
}

/**
 * Releases a single draft invoice to `issued`, makes it visible on Tenant Portal, and emails Tenant.
 */
export async function issueAndNotifyInvoice(params: {
  invoiceId: string;
  now?: Date;
  markReleasedAudit?: boolean;
}): Promise<{ released: boolean; invoiceNumber?: string; emailSent?: boolean }> {
  const { invoiceId, now = new Date(), markReleasedAudit = false } = params;

  const [existing] = await db
    .select()
    .from(invoice)
    .where(eq(invoice.id, invoiceId))
    .limit(1);

  if (!existing || existing.status !== "draft") {
    return { released: false };
  }

  const [updated] = await db
    .update(invoice)
    .set({
      status: "issued",
      sent_at: now,
      updated_at: now,
    })
    .where(and(eq(invoice.id, invoiceId), eq(invoice.status, "draft")))
    .returning();

  if (!updated) {
    return { released: false };
  }

  let emailSent = false;
  if (updated.occupant_id) {
    try {
      const [occ] = await db
        .select({
          email: occupant.email,
          name: occupant.occupant_name,
        })
        .from(occupant)
        .where(eq(occupant.id, updated.occupant_id))
        .limit(1);

      let propName = "Commercial Centre";
      let spaceName = "Commercial Unit";
      if (updated.contract_id) {
        const [ctx] = await db
          .select({
            propName: property.property_name,
            spaceName: space.space_name,
          })
          .from(contract)
          .leftJoin(space, eq(contract.space_id, space.id))
          .leftJoin(building, eq(space.building_id, building.id))
          .leftJoin(property, eq(building.property_id, property.id))
          .where(eq(contract.id, updated.contract_id))
          .limit(1);
        if (ctx?.propName) propName = ctx.propName;
        if (ctx?.spaceName) spaceName = ctx.spaceName;
      }

      if (occ?.email && isValidDeliverableEmail(occ.email)) {
        const bank = updated.org_id
          ? await resolveLandlordBankDetails(updated.org_id).catch(() => null)
          : null;
        const appBase = getCanonicalAppUrl();
        const emailRes = await sendInvoiceNotificationEmail({
          to: occ.email.trim(),
          tenantName: occ.name || "Commercial Tenant",
          invoiceNumber: updated.invoice_number,
          propertyName: propName,
          spaceName,
          grossTotal: updated.gross_total,
          dueDate: String(updated.due_date),
          invoiceDate: String(updated.invoice_date),
          bankName: bank?.bank_name || undefined,
          bankAccountNumber: bank?.account_number || undefined,
          bankIfsc: bank?.ifsc_code || undefined,
          beneficiaryName: bank?.spv_name || undefined,
          portalUrl: `${appBase}/portal/invoices`,
        });
        emailSent = emailRes.success;
      }
    } catch (e) {
      console.warn("[AutoBilling] Tenant email notification warning:", e);
    }
  }

  if (markReleasedAudit) {
    await db.insert(auditLogs).values({
      traceId: `AUTO-RELEASED-${updated.id}`,
      module: "Rent Roll Auto-Billing",
      action: `Auto-released invoice ${updated.invoice_number} to Tenant Portal & Email after 2-hour Owner buffer.`,
      severity: "info",
    });
    // RR-50: Mirror invoice issue/release into immutable rent_roll_audit_logs
    if (updated.org_id) {
      try {
        const { writeRentRollAuditLog } = await import("@/lib/rent-roll/audit-helper");
        await writeRentRollAuditLog({
          orgId: updated.org_id,
          actorEmail: "system@officex.pro",
          actorRole: "system",
          leaseId: updated.contract_id || null,
          entityName: `invoice:${updated.id}`,
          action: "INVOICE_ISSUED",
          oldValues: { status: "draft" },
          newValues: {
            invoiceId: updated.id,
            invoiceNumber: updated.invoice_number,
            status: "issued",
            grossTotal: Number(updated.gross_total || 0),
          },
        });
      } catch {}
    }
    if (updated.org_id) {
      await ensureTenantOrgRecord(updated.org_id);
      await db.insert(alertNotifications).values({
        orgId: updated.org_id,
        alertType: "billing_dispatched",
        title: `Auto-Dispatched: ${updated.invoice_number}`,
        message: `2-hour safety window completed. Invoice (₹${Number(updated.gross_total || 0).toLocaleString("en-IN")}) is now live on Tenant Portal.`,
        entityType: "invoice",
        entityId: updated.id,
        severity: "info",
        isRead: false,
        triggerDate: getTodayYmdIst(),
      });
    }
  }

  return {
    released: true,
    invoiceNumber: updated.invoice_number,
    emailSent,
  };
}

/**
 * RR-73 Safety Guard: Unapproved 2-hour auto-release is DISABLED.
 * Draft invoices (especially > ₹10,00,000) MUST NOT be issued or emailed automatically
 * without explicit approval (or solo-owner approval) in Approvals Inbox.
 */
export async function releaseExpiredBufferInvoices(params?: {
  orgId?: string;
  orgIds?: string[];
  now?: Date;
}): Promise<{ releasedCount: number; releasedInvoices: string[] }> {
  void params;
  return { releasedCount: 0, releasedInvoices: [] };
}

/**
 * Legacy helper retained strictly for backwards compatibility during cleanup.
 */
async function _legacyReleaseExpiredBufferInvoicesDisabled(params?: {
  orgId?: string;
  orgIds?: string[];
  now?: Date;
}): Promise<{ releasedCount: number; releasedInvoices: string[] }> {
  const now = params?.now || new Date();
  const currentMonth = getTodayYmdIst().slice(0, 7);
  const orgFilterCond = params?.orgId
    ? eq(invoice.org_id, params.orgId)
    : params?.orgIds && params.orgIds.length > 0
      ? inArray(invoice.org_id, params.orgIds)
      : sql`TRUE`;

  const draftRows = await db
    .select({
      id: invoice.id,
      org_id: invoice.org_id,
      invoice_number: invoice.invoice_number,
      period_start: invoice.period_start,
    })
    .from(invoice)
    .where(and(orgFilterCond, eq(invoice.status, "draft")));

  const releasedInvoices: string[] = [];
  if (draftRows.length === 0) {
    return { releasedCount: 0, releasedInvoices };
  }

  const draftIds = draftRows.map((d) => d.id);
  const bufferStates = await getDraftBufferStates(draftIds);
  const touchedRuns = new Set<string>();

  for (const draft of draftRows) {
    const st = bufferStates[draft.id];
    if (!st || !st.queued || st.paused || !st.releaseAtIso) continue;
    if (now.getTime() < new Date(st.releaseAtIso).getTime()) continue;

    const rel = await issueAndNotifyInvoice({
      invoiceId: draft.id,
      now,
      markReleasedAudit: true,
    });
    if (rel.released) {
      releasedInvoices.push(draft.invoice_number);
      if (draft.org_id) {
        const pMonth = draft.period_start ? String(draft.period_start).slice(0, 7) : currentMonth;
        touchedRuns.add(`${draft.org_id}|${pMonth}`);
      }
    }
  }

  for (const key of touchedRuns) {
    const [oId, pMonth] = key.split("|");
    try {
      await db
        .update(billingRuns)
        .set({ status: "issued" })
        .where(
          and(
            eq(billingRuns.orgId, oId),
            eq(billingRuns.periodMonth, pMonth),
            eq(billingRuns.status, "buffer_queued")
          )
        );
    } catch {}
  }

  return { releasedCount: releasedInvoices.length, releasedInvoices };
}

/**
 * Full autonomous Rent Roll monthly billing lifecycle:
 * 0. Sync future -> active and active -> expired lease statuses for today's IST date
 * 1. T-24h Advance Notification to Property Owner / PM (1 day before billing trigger)
 * 2. Monthly Draft Invoice Generation -> 2-Hour Owner Review Buffer (with Owner email + bell alert)
 * 3. Release expired 2-hour buffer drafts (unless paused) -> Tenant Portal (`issued`) + Tenant Email
 * 4. Transition past-due unpaid invoices (`due_date < today`) -> `overdue`
 */
export async function runAutonomousRentRollBillingCycle(options?: {
  now?: Date;
  todayYmdOverride?: string;
  orgId?: string;
}): Promise<AutoBillingCycleResult> {
  const now = options?.now || new Date();
  const todayYmd = options?.todayYmdOverride || getTodayYmdIst();
  const tomorrowYmd = addDaysYmd(todayYmd, 1);
  const currentMonth = todayYmd.slice(0, 7);
  const tomorrowMonth = tomorrowYmd.slice(0, 7);

  const [curYear, curMonthNum] = currentMonth.split("-").map(Number);
  const curMonthStart = `${currentMonth}-01`;
  const curMonthEnd = `${currentMonth}-${String(daysInYearMonth(curYear, curMonthNum)).padStart(2, "0")}`;

  const [tomYear, tomMonthNum] = tomorrowMonth.split("-").map(Number);
  const tomMonthStart = `${tomorrowMonth}-01`;
  const tomMonthEnd = `${tomorrowMonth}-${String(daysInYearMonth(tomYear, tomMonthNum)).padStart(2, "0")}`;

  const result: AutoBillingCycleResult = {
    success: true,
    todayYmd,
    currentMonth,
    contractsPromotedToActive: 0,
    contractsMarkedExpired: 0,
    pre24hNoticesSent: 0,
    draftsQueuedInBuffer: 0,
    bufferInvoicesReleased: 0,
    invoicesMarkedOverdue: 0,
    details: {
      pre24hContracts: [],
      queuedInvoices: [],
      releasedInvoices: [],
      overdueInvoices: [],
    },
    errors: [],
  };

  // 0. Keep contract statuses synchronized with today's IST date
  try {
    const promoted = await db
      .update(contract)
      .set({ contract_status: "active", updated_at: now })
      .where(
        and(
          options?.orgId ? eq(contract.org_id, options.orgId) : sql`TRUE`,
          eq(contract.contract_status, "future"),
          eq(contract.approval_status, "approved"),
          sql`${contract.deleted_at} IS NULL`,
          sql`${contract.start_date} <= ${todayYmd}`,
          sql`${contract.end_date} >= ${todayYmd}`
        )
      )
      .returning({ id: contract.id });
    result.contractsPromotedToActive = promoted.length;

    const expired = await db
      .update(contract)
      .set({ contract_status: "expired", updated_at: now })
      .where(
        and(
          options?.orgId ? eq(contract.org_id, options.orgId) : sql`TRUE`,
          eq(contract.contract_status, "active"),
          sql`${contract.deleted_at} IS NULL`,
          sql`${contract.end_date} < ${todayYmd}`
        )
      )
      .returning({ id: contract.id });
    result.contractsMarkedExpired = expired.length;
  } catch (e: unknown) {
    result.errors.push(`Status sync warning: ${e instanceof Error ? e.message : String(e)}`);
  }

  // Load all active/approved contracts across portfolio (or single org if scoped)
  const activeContracts = await db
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
        options?.orgId ? eq(contract.org_id, options.orgId) : sql`TRUE`,
        sql`${contract.deleted_at} IS NULL`,
        sql`COALESCE(${contract.direction}::text, 'receivable') != 'payable'`,
        sql`COALESCE(${contract.contract_type}::text, 'lease') != 'head_lease'`,
        sql`${contract.contract_status} IN ('active', 'notice_served', 'holding_over')`,
        eq(contract.approval_status, "approved")
      )
    );

  // 1. T-24 Hour Advance Notification before tomorrow's billing trigger
  for (const row of activeContracts) {
    const c = row.contract;
    if (c.start_date > tomMonthEnd || c.end_date < tomMonthStart) continue;

    try {
      const concs = await db
        .select()
        .from(concession)
        .where(and(eq(concession.contract_id, c.id), sql`${concession.deleted_at} IS NULL`));

      const meta = parseContractFinancialMeta(c.source_row_id);
      const rcdDate = resolveContractRcdYmd({
        startDate: c.start_date,
        commencementDate: c.commencement_date,
        sourceRowId: c.source_row_id,
        concessions: concs,
      });

      const isFirstOfTomorrowMonth = tomorrowYmd.endsWith("-01");
      const triggersTomorrow =
        (isFirstOfTomorrowMonth && (rcdDate <= tomorrowYmd || meta.cam_payable_during_fitout === true)) ||
        rcdDate === tomorrowYmd;

      if (!triggersTomorrow) continue;

      const existingInv = await db
        .select({ id: invoice.id })
        .from(invoice)
        .where(
          and(
            eq(invoice.contract_id, c.id),
            sql`${invoice.status} != 'cancelled'`,
            sql`${invoice.period_start} <= ${tomMonthEnd}`,
            sql`${invoice.period_end} >= ${tomMonthStart}`
          )
        )
        .limit(1);
      if (existingInv.length > 0) continue;

      const preTraceId = `AUTO-PRE24-${c.id.slice(0, 18)}-${tomorrowMonth}`;
      const existingPreLog = await db
        .select({ id: auditLogs.id })
        .from(auditLogs)
        .where(eq(auditLogs.traceId, preTraceId))
        .limit(1);
      if (existingPreLog.length > 0) continue;

      const charges = await db
        .select()
        .from(contract_charge)
        .where(and(eq(contract_charge.contract_id, c.id), sql`${contract_charge.deleted_at} IS NULL`));
      if (charges.length === 0) continue;

      const chargeIds = charges.map((ch) => ch.id);
      const steps = await db
        .select()
        .from(rent_step)
        .where(and(inArray(rent_step.contract_charge_id, chargeIds), sql`${rent_step.deleted_at} IS NULL`));

      const chargeInputs: ContractChargeInput[] = charges.map((ch) => ({
        id: ch.id,
        component: ch.component,
        calc_basis: ch.calc_basis,
        rate: parseFloat(ch.rate || "0"),
        rate_period: ch.rate_period || "month",
        quantity_basis: ch.quantity_basis ? parseFloat(ch.quantity_basis) : undefined,
        is_included: ch.is_included || false,
        is_recoverable: ch.is_recoverable || false,
        invoice_group: ch.invoice_group || "rent",
        billing_mode: ch.billing_mode || "advance",
        start_date: ch.start_date || undefined,
        end_date: ch.end_date || undefined,
      }));
      const stepInputs: RentStepInput[] = steps.map((s) => ({
        id: s.id,
        contract_charge_id: s.contract_charge_id,
        step_no: s.step_no,
        effective_date: s.effective_date,
        escalation_type: s.escalation_type as RentStepInput["escalation_type"],
        rate: parseFloat(s.rate || "0"),
        escalation_value: s.escalation_value ? parseFloat(s.escalation_value) : undefined,
        compounding: s.compounding ?? true,
      }));
      const concInputs: ConcessionInput[] = concs.map((cn) => ({
        id: cn.id,
        concession_type: cn.concession_type,
        start_date: cn.start_date,
        end_date: cn.end_date,
        concession_value: parseFloat(cn.concession_value || "0"),
      }));
      if (concInputs.length === 0 && rcdDate > c.start_date) {
        concInputs.push({
          concession_type: "fitout_period",
          start_date: c.start_date,
          end_date: addDaysYmd(rcdDate, -1),
          concession_value: 100,
        });
      }

      const areaSqft = row.space?.chargeable_area_sqft ? parseFloat(row.space.chargeable_area_sqft) : undefined;
      const preview = calculateBilling({
        billing_month: tomorrowMonth,
        period_start: tomMonthStart,
        period_end: tomMonthEnd,
        billing_model: (c.billing_model as BillingCalculationParams["billing_model"]) || "area",
        leased_area_sqft: areaSqft,
        cam_payable_during_fitout: meta.cam_payable_during_fitout,
        charges: chargeInputs,
        rent_steps: stepInputs,
        concessions: concInputs,
        tds_policy: meta.tds_policy,
        default_tax_rate_percent: 18,
      });

      if (preview.subtotal <= 0 && preview.gross_total <= 0) continue;

      const effectivePreviewBillStart =
        !meta.cam_payable_during_fitout && rcdDate > tomMonthStart
          ? rcdDate
          : c.start_date > tomMonthStart
            ? c.start_date
            : tomMonthStart;
      const dueDate = computeInvoiceDueDateYmd(
        tomMonthStart,
        meta.payment_terms,
        c.notice_period_days,
        effectivePreviewBillStart
      );
      await ensureTenantOrgRecord(c.org_id, c.client_account_id);
      const { emails, primaryName } = await resolveOwnerRecipientEmails({
        orgId: c.org_id,
        propertySourceRowId: row.property?.source_row_id,
        createdByUserIds: [c.created_by, row.property?.created_by],
      });

      const appBase = getCanonicalAppUrl();
      const propName = row.property?.property_name || "Commercial Property";
      const tenantName = row.occupant?.occupant_name || "Commercial Tenant";

      await db.insert(alertNotifications).values({
        orgId: c.org_id,
        alertType: "billing_pre24",
        title: `24h Notice: Auto-Invoice Tomorrow for ${tenantName} (${c.contract_code})`,
        message: `Estimated ₹${preview.gross_total.toLocaleString("en-IN")} (incl. GST) for ${tomorrowMonth} will generate on ${tomorrowYmd} (Due ${dueDate}). Review contract or charges if edits are needed.`,
        entityType: "lease",
        entityId: c.id,
        severity: "info",
        isRead: false,
        triggerDate: todayYmd,
      });

      for (const ownerEmail of emails) {
        await sendOwnerPreBillingNoticeEmail({
          to: ownerEmail,
          ownerName: primaryName,
          tenantName,
          propertyName: propName,
          spaceName: row.space?.space_name || undefined,
          contractCode: c.contract_code,
          billingPeriod: tomorrowMonth,
          triggerDate: tomorrowYmd,
          dueDate,
          estimatedTaxable: preview.subtotal,
          estimatedGst: preview.gst_amount,
          estimatedGross: preview.gross_total,
          reviewUrl: `${appBase}/properties/rent-roll`,
        }).catch(() => {});
      }

      await db.insert(auditLogs).values({
        traceId: preTraceId,
        module: "Rent Roll Auto-Billing",
        action: `Sent 24h pre-billing notice for ${c.contract_code} (${tomorrowMonth}, est. ₹${preview.gross_total})`,
        severity: "info",
      });

      result.pre24hNoticesSent++;
      result.details.pre24hContracts.push(c.contract_code);
    } catch (err: unknown) {
      result.errors.push(`Pre-24h error (${c.contract_code}): ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 2. Generate current month draft invoices into the 2-Hour Owner Review Buffer
  for (const row of activeContracts) {
    const c = row.contract;
    if (c.start_date > curMonthEnd || c.end_date < curMonthStart) continue;

    try {
      const concs = await db
        .select({ concession_type: concession.concession_type, end_date: concession.end_date })
        .from(concession)
        .where(and(eq(concession.contract_id, c.id), sql`${concession.deleted_at} IS NULL`));
      const meta = parseContractFinancialMeta(c.source_row_id);
      const rcdDate = resolveContractRcdYmd({
        startDate: c.start_date,
        commencementDate: c.commencement_date,
        sourceRowId: c.source_row_id,
        concessions: concs,
      });

      const billingReached = rcdDate <= todayYmd || meta.cam_payable_during_fitout === true;
      if (!billingReached) continue;

      const batch = await generateInvoicesBatch({
        orgId: c.org_id,
        clientAccountId: c.client_account_id,
        contractId: c.id,
        billingMonth: currentMonth,
        periodStart: curMonthStart,
        periodEnd: curMonthEnd,
        autoApprove: false, // Hold in 2-hour Owner Review Buffer first
      });

      if (batch.created_invoices.length > 0) {
        await queueInvoicesIntoOwnerBuffer({
          orgId: c.org_id,
          periodMonth: currentMonth,
          invoices: batch.created_invoices,
          now,
          propertySourceRowId: row.property?.source_row_id,
          actorUserId: c.created_by,
        });
        result.draftsQueuedInBuffer += batch.created_invoices.length;
        for (const inv of batch.created_invoices) {
          result.details.queuedInvoices.push(inv.invoice_number);
        }
      }
      if (batch.errors.length > 0) {
        for (const e of batch.errors) {
          result.errors.push(`Generate error (${c.contract_code}): ${e.error}`);
        }
      }
    } catch (err: unknown) {
      result.errors.push(`Queue error (${c.contract_code}): ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 3. Auto-Release expired 2-hour buffer drafts (unless paused) -> Tenant Portal & Email
  try {
    const relRes = await releaseExpiredBufferInvoices({ orgId: options?.orgId, now });
    result.bufferInvoicesReleased = relRes.releasedCount;
    result.details.releasedInvoices = relRes.releasedInvoices;
  } catch (err: unknown) {
    result.errors.push(`Buffer release error: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 4. Daily Overdue Check: mark past-due unpaid invoices as 'overdue'
  try {
    const overdueUpdated = await db
      .update(invoice)
      .set({ status: "overdue", updated_at: now })
      .where(
        and(
          options?.orgId ? eq(invoice.org_id, options.orgId) : sql`TRUE`,
          inArray(invoice.status, ["issued", "partially_paid"]),
          lt(invoice.due_date, todayYmd),
          sql`${invoice.balance_due} > 0`,
          sql`(${invoice.sent_at} IS NULL OR (${invoice.sent_at} AT TIME ZONE 'Asia/Kolkata')::date < ${todayYmd}::date)`
        )
      )
      .returning({ invoice_number: invoice.invoice_number });

    result.invoicesMarkedOverdue = overdueUpdated.length;
    result.details.overdueInvoices = overdueUpdated.map((r) => r.invoice_number);
  } catch (err: unknown) {
    result.errors.push(`Overdue transition error: ${err instanceof Error ? err.message : String(err)}`);
  }

  return result;
}

const DEFAULT_OPPORTUNISTIC_INTERVAL_MS = 15 * 60 * 1000; // 15 minutes
const inFlightAutoCycleOrgs = new Set<string>();
const lastAutoCycleMemory = new Map<string, number>();

/**
 * Pure in-code throttled scheduler for serverless environments (no Vercel Cron or GitHub Actions required).
 * Runs `runAutonomousRentRollBillingCycle` at most once per `intervalMs` per org (coordinated via DB auditLogs),
 * and always checks `releaseExpiredBufferInvoices` on cooldown skips so expired 2h buffer drafts dispatch immediately.
 */
export async function triggerOpportunisticAutoBilling(params: {
  orgId?: string;
  orgIds?: string[];
  intervalMs?: number;
  now?: Date;
}): Promise<{ cyclesRun: number; bufferReleased: number }> {
  const now = params.now || new Date();
  const nowMs = now.getTime();
  const intervalMs = Math.max(60_000, params.intervalMs ?? DEFAULT_OPPORTUNISTIC_INTERVAL_MS);

  const targetOrgIds = Array.from(
    new Set(
      [...(params.orgId ? [params.orgId] : []), ...(params.orgIds || [])].filter(
        (id): id is string => typeof id === "string" && id.trim().length > 0
      )
    )
  );

  let cyclesRun = 0;
  let bufferReleased = 0;

  for (const orgId of targetOrgIds) {
    if (inFlightAutoCycleOrgs.has(orgId)) continue;

    const memLast = lastAutoCycleMemory.get(orgId);
    if (memLast && nowMs - memLast < intervalMs) {
      const rel = await releaseExpiredBufferInvoices({ orgId, now }).catch(() => ({ releasedCount: 0 }));
      bufferReleased += rel.releasedCount;
      continue;
    }

    const cycleTraceId = `AUTO-CYCLE-${orgId.slice(0, 18)}`;
    try {
      const [recentRun] = await db
        .select({ createdAt: auditLogs.createdAt })
        .from(auditLogs)
        .where(eq(auditLogs.traceId, cycleTraceId))
        .orderBy(desc(auditLogs.createdAt))
        .limit(1);

      if (recentRun?.createdAt && nowMs - new Date(recentRun.createdAt).getTime() < intervalMs) {
        lastAutoCycleMemory.set(orgId, new Date(recentRun.createdAt).getTime());
        const rel = await releaseExpiredBufferInvoices({ orgId, now }).catch(() => ({ releasedCount: 0 }));
        bufferReleased += rel.releasedCount;
        continue;
      }

      inFlightAutoCycleOrgs.add(orgId);
      lastAutoCycleMemory.set(orgId, nowMs);

      await db.insert(auditLogs).values({
        traceId: cycleTraceId,
        module: "Rent Roll Auto-Billing",
        action: `Opportunistic auto-billing cycle started for org ${orgId}`,
        severity: "info",
      });

      const summary = await runAutonomousRentRollBillingCycle({ orgId, now });
      cyclesRun++;
      bufferReleased += summary.bufferInvoicesReleased;
    } catch (err) {
      console.warn("[AutoBilling] Opportunistic cycle notice:", err);
    } finally {
      inFlightAutoCycleOrgs.delete(orgId);
    }
  }

  return { cyclesRun, bufferReleased };
}
