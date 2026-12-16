import crypto from "crypto";
import { NextResponse } from "next/server";
import { and, desc, eq, ilike, isNull } from "drizzle-orm";
import { db } from "@/db";
import {
  alertNotifications,
  auditLogs,
  entitlements,
  organizationMemberships,
  property,
  users,
} from "@/db/schema";
import { vcSubscriptions } from "@/db/visitor-compliance-schema";
import type { RentRollAuthContext } from "@/lib/rent-roll/auth-context";
import { getOrgVcSettings, toIstDateKey } from "@/lib/vc-visitor-helpers";
import { getHelpdeskEntitlements } from "./helpdesk-entitlements";
import { resolveOrgSuiteSubscriptions } from "@/lib/subscription/org-plan-resolver";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type TicketPriority = "Critical" | "High" | "Medium" | "Low";
export type TicketStatus = "open" | "assigned" | "in-progress" | "resolved" | "closed";

export const SLA_POLICIES_MINUTES: Record<
  TicketPriority,
  { responseMins: number; resolutionMins: number }
> = {
  Critical: { responseMins: 15, resolutionMins: 60 },
  High: { responseMins: 30, resolutionMins: 120 },
  Medium: { responseMins: 60, resolutionMins: 240 },
  Low: { responseMins: 180, resolutionMins: 1440 },
};

export function normalizeTicketPriority(raw?: string | null): TicketPriority {
  const s = String(raw || "").toLowerCase().trim();
  if (s === "critical" || s === "p1") return "Critical";
  if (s === "high" || s === "p2") return "High";
  if (s === "low" || s === "p4") return "Low";
  return "Medium";
}

export function normalizeTicketStatus(raw?: string | null): TicketStatus {
  const s = String(raw || "").toLowerCase().trim();
  if (s === "assigned") return "assigned";
  if (s === "in-progress" || s === "in_progress" || s === "progress") return "in-progress";
  if (s === "resolved") return "resolved";
  if (s === "closed") return "closed";
  return "open";
}

export function normalizeTicketCategory(raw?: string | null): string {
  const s = String(raw || "").trim();
  const lower = s.toLowerCase();
  if (lower.includes("hvac") || lower.includes("cool") || lower.includes("ac")) return "HVAC";
  if (lower.includes("elec") || lower.includes("power") || lower.includes("light")) return "Electrical";
  if (lower.includes("plumb") || lower.includes("water") || lower.includes("washroom")) return "Plumbing";
  if (lower.includes("sec") || lower.includes("gate") || lower.includes("access")) return "Security";
  if (lower.includes("it") || lower.includes("av") || lower.includes("wifi") || lower.includes("projector")) {
    return "IT & AV";
  }
  if (lower.includes("clean") || lower.includes("house") || lower.includes("pantry")) return "Housekeeping";
  if (s.length > 0 && s.length <= 80) return s;
  return "Facility";
}

export function computeSlaDeadlines(
  priority: TicketPriority,
  createdAt: Date = new Date()
): { responseDeadline: Date; resolutionDeadline: Date } {
  const policy = SLA_POLICIES_MINUTES[priority] || SLA_POLICIES_MINUTES.Medium;
  const baseMs = createdAt.getTime();
  return {
    responseDeadline: new Date(baseMs + policy.responseMins * 60_000),
    resolutionDeadline: new Date(baseMs + policy.resolutionMins * 60_000),
  };
}

export function formatDurationMinutes(totalMinutes: number): string {
  const mins = Math.max(0, Math.round(totalMinutes));
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h}h` : `${h}h ${String(m).padStart(2, "0")}m`;
}

export interface LiveSlaEvaluation {
  slaState: "Normal" | "At Risk" | "Breached";
  slaRemaining: string;
  slaDeadlineFormatted: string;
  responseMet: boolean;
  resolutionMet: boolean;
  remainingMinutes: number;
  elapsedMinutes: number;
}

export function computeLiveSlaState(
  ticket: {
    priority?: string | null;
    status?: string | null;
    createdAt?: Date | string | null;
    slaResponseDeadline?: Date | string | null;
    slaResolutionDeadline?: Date | string | null;
    respondedAt?: Date | string | null;
    resolvedAt?: Date | string | null;
  },
  nowMs: number = Date.now()
): LiveSlaEvaluation {
  const createdMs = ticket.createdAt ? new Date(ticket.createdAt).getTime() : nowMs;
  const priority = normalizeTicketPriority(ticket.priority);
  const policy = SLA_POLICIES_MINUTES[priority];
  const respMs = ticket.slaResponseDeadline
    ? new Date(ticket.slaResponseDeadline).getTime()
    : createdMs + policy.responseMins * 60_000;
  const resMs = ticket.slaResolutionDeadline
    ? new Date(ticket.slaResolutionDeadline).getTime()
    : createdMs + policy.resolutionMins * 60_000;

  const status = normalizeTicketStatus(ticket.status);
  const isDone = status === "resolved" || status === "closed";
  const resolvedMs = ticket.resolvedAt ? new Date(ticket.resolvedAt).getTime() : isDone ? nowMs : 0;
  const respondedMs = ticket.respondedAt
    ? new Date(ticket.respondedAt).getTime()
    : isDone
    ? resolvedMs
    : 0;

  const responseMet = respondedMs > 0 ? respondedMs <= respMs : nowMs <= respMs;
  const slaDeadlineFormatted = new Date(resMs).toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Kolkata",
  });

  if (isDone) {
    const resolutionMet = resolvedMs <= resMs;
    const actualMins = Math.max(1, Math.round((resolvedMs - createdMs) / 60_000));
    const lateMins = Math.max(0, Math.round((resolvedMs - resMs) / 60_000));
    return {
      slaState: resolutionMet ? "Normal" : "Breached",
      slaRemaining: resolutionMet
        ? `Met in ${formatDurationMinutes(actualMins)}`
        : `Breached (+${formatDurationMinutes(lateMins)})`,
      slaDeadlineFormatted,
      responseMet,
      resolutionMet,
      remainingMinutes: Math.round((resMs - resolvedMs) / 60_000),
      elapsedMinutes: actualMins,
    };
  }

  const remainingMs = resMs - nowMs;
  const remainingMinutes = Math.round(remainingMs / 60_000);
  const elapsedMinutes = Math.max(0, Math.round((nowMs - createdMs) / 60_000));
  const totalWindowMs = Math.max(60_000, resMs - createdMs);

  if (remainingMs <= 0) {
    const overdueMins = Math.max(1, Math.abs(remainingMinutes));
    return {
      slaState: "Breached",
      slaRemaining: `Overdue by ${formatDurationMinutes(overdueMins)}`,
      slaDeadlineFormatted,
      responseMet,
      resolutionMet: false,
      remainingMinutes,
      elapsedMinutes,
    };
  }

  const atRisk = remainingMinutes <= 30 || remainingMs <= totalWindowMs * 0.25;
  return {
    slaState: atRisk ? "At Risk" : "Normal",
    slaRemaining: `${formatDurationMinutes(remainingMinutes)} remaining`,
    slaDeadlineFormatted,
    responseMet,
    resolutionMet: true,
    remainingMinutes,
    elapsedMinutes,
  };
}

export interface SlaPortfolioMetrics {
  totalTickets: number;
  openTickets: number;
  inProgressTickets: number;
  resolvedTickets: number;
  breachedOpenCount: number;
  breachedTotalCount: number;
  slaCompliancePct: number;
  responseSlaPct: number;
  resolutionSlaPct: number;
  avgResolutionMinutes: number;
  categoryCompliance: Array<{ cat: string; total: number; met: number; pct: number }>;
}

export function computeSlaPortfolioMetrics(
  tickets: Array<{
    category?: string | null;
    priority?: string | null;
    status?: string | null;
    createdAt?: Date | string | null;
    slaResponseDeadline?: Date | string | null;
    slaResolutionDeadline?: Date | string | null;
    respondedAt?: Date | string | null;
    resolvedAt?: Date | string | null;
  }>,
  nowMs: number = Date.now()
): SlaPortfolioMetrics {
  const totalTickets = tickets.length;
  if (totalTickets === 0) {
    return {
      totalTickets: 0,
      openTickets: 0,
      inProgressTickets: 0,
      resolvedTickets: 0,
      breachedOpenCount: 0,
      breachedTotalCount: 0,
      slaCompliancePct: 100,
      responseSlaPct: 100,
      resolutionSlaPct: 100,
      avgResolutionMinutes: 0,
      categoryCompliance: [],
    };
  }

  let openTickets = 0;
  let inProgressTickets = 0;
  let resolvedTickets = 0;
  let breachedOpenCount = 0;
  let breachedTotalCount = 0;
  let responseMetCount = 0;
  let resolutionMetCount = 0;
  let resolutionTotalDuration = 0;
  const byCategory = new Map<string, { total: number; met: number }>();

  for (const t of tickets) {
    const st = normalizeTicketStatus(t.status);
    const evalSla = computeLiveSlaState(t, nowMs);
    const cat = normalizeTicketCategory(t.category);
    const catEntry = byCategory.get(cat) || { total: 0, met: 0 };
    catEntry.total++;

    if (st === "open") openTickets++;
    else if (st === "assigned" || st === "in-progress") inProgressTickets++;
    else {
      resolvedTickets++;
      resolutionTotalDuration += evalSla.elapsedMinutes;
    }

    if (evalSla.responseMet) responseMetCount++;
    if (evalSla.resolutionMet) {
      resolutionMetCount++;
      catEntry.met++;
    } else {
      breachedTotalCount++;
      if (st !== "resolved" && st !== "closed") {
        breachedOpenCount++;
      }
    }
    byCategory.set(cat, catEntry);
  }

  const slaCompliancePct = Math.round((resolutionMetCount / totalTickets) * 100);
  const responseSlaPct = Math.round((responseMetCount / totalTickets) * 100);
  const resolutionSlaPct = slaCompliancePct;
  const avgResolutionMinutes =
    resolvedTickets > 0 ? Math.round(resolutionTotalDuration / resolvedTickets) : 0;

  const categoryCompliance = Array.from(byCategory.entries())
    .map(([cat, v]) => ({
      cat,
      total: v.total,
      met: v.met,
      pct: v.total > 0 ? Math.round((v.met / v.total) * 100) : 100,
    }))
    .sort((a, b) => b.total - a.total);

  return {
    totalTickets,
    openTickets,
    inProgressTickets,
    resolvedTickets,
    breachedOpenCount,
    breachedTotalCount,
    slaCompliancePct,
    responseSlaPct,
    resolutionSlaPct,
    avgResolutionMinutes,
    categoryCompliance,
  };
}

export function parseTimeToMinutes(hhmm: string): number | null {
  const m = String(hhmm || "").trim().match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function hasTimeOverlap(
  aStart: string,
  aEnd: string,
  bStart: string,
  bEnd: string
): boolean {
  const s1 = parseTimeToMinutes(aStart);
  const e1 = parseTimeToMinutes(aEnd);
  const s2 = parseTimeToMinutes(bStart);
  const e2 = parseTimeToMinutes(bEnd);
  if (s1 === null || e1 === null || s2 === null || e2 === null) return true;
  if (e1 <= s1 || e2 <= s2) return true;
  return s1 < e2 && e1 > s2;
}

export function generateHelpdeskQrToken(): string {
  const bytes = crypto.randomBytes(12).toString("base64url");
  return `OXHD-${bytes}`;
}

export function generateTicketCode(): string {
  return `TK-${crypto.randomInt(10000, 99999)}`;
}

export function canRoleReadHelpdesk(role: string): boolean {
  return [
    "owner",
    "super_admin",
    "client_principal",
    "asset_manager",
    "property_manager",
    "facility_manager",
    "admin_ops",
    "auditor",
    "tenant",
    "occupant",
  ].includes(role);
}

export function canRoleManageHelpdesk(role: string): boolean {
  return [
    "owner",
    "super_admin",
    "client_principal",
    "asset_manager",
    "property_manager",
    "facility_manager",
    "admin_ops",
  ].includes(role);
}

export function canRoleCreateTicketOrBooking(role: string): boolean {
  return role !== "auditor" && canRoleReadHelpdesk(role);
}

function sanitizeRequestedOrgId(requestedOrgId?: string | null): string {
  const clean = String(requestedOrgId || "").trim();
  if (!clean || clean.toLowerCase() === "default_org") return "";
  return clean;
}

export async function resolveHelpdeskOrgIdForCaller(
  auth: RentRollAuthContext,
  requestedOrgId?: string | null
): Promise<string> {
  const clean = sanitizeRequestedOrgId(requestedOrgId);
  if (auth.isSuperAdmin && clean) {
    return clean;
  }
  if (clean && clean === auth.orgId) {
    return auth.orgId;
  }

  if (auth.userEmail) {
    try {
      const memberRows = await db
        .select({ organizationId: organizationMemberships.organizationId })
        .from(organizationMemberships)
        .innerJoin(users, eq(organizationMemberships.userId, users.id))
        .where(
          and(
            ilike(users.email, auth.userEmail.trim()),
            eq(organizationMemberships.status, "active")
          )
        );
      const memberOrgIds = memberRows.map((r) => r.organizationId);
      if (clean && UUID_REGEX.test(clean) && memberOrgIds.includes(clean)) {
        return clean;
      }
      if (memberOrgIds.length > 0 && !memberOrgIds.includes(auth.orgId)) {
        const ownHasSub = await hasActiveHelpdeskSubscription(auth.orgId);
        if (!ownHasSub) {
          for (const candidateOrgId of memberOrgIds) {
            if (await hasActiveHelpdeskSubscription(candidateOrgId)) {
              return candidateOrgId;
            }
          }
          return memberOrgIds[0];
        }
      }
    } catch {}
  }

  return auth.orgId;
}

export async function hasActiveHelpdeskSubscription(orgId: string, callerEmail?: string | null): Promise<boolean> {
  if (!orgId) return false;
  try {
    const now = new Date();
    const [ents, subs, suiteSubs] = await Promise.all([
      db
        .select({ productCode: entitlements.productCode, validUntil: entitlements.validUntil })
        .from(entitlements)
        .where(and(eq(entitlements.orgId, orgId), eq(entitlements.status, "active"))),
      db
        .select({ planName: vcSubscriptions.planName, endsAt: vcSubscriptions.endsAt })
        .from(vcSubscriptions)
        .where(and(eq(vcSubscriptions.orgId, orgId), eq(vcSubscriptions.status, "active"))),
      resolveOrgSuiteSubscriptions(orgId, callerEmail),
    ]);

    for (const e of ents) {
      if (e.validUntil && new Date(e.validUntil) < now) continue;
      const code = String(e.productCode || "").toUpperCase();
      if (["HELPDESK", "CAFM"].includes(code)) return true;
    }

    for (const s of subs) {
      if (s.endsAt && new Date(s.endsAt) < now) continue;
      if (getHelpdeskEntitlements(s.planName).tier !== "none") return true;
    }

    for (const s of suiteSubs) {
      if (
        s.isAllInOne ||
        getHelpdeskEntitlements(s.planId).tier !== "none" ||
        getHelpdeskEntitlements(s.planName).tier !== "none"
      ) {
        return true;
      }
    }
  } catch (err) {
    console.warn("Helpdesk subscription check error:", err);
  }
  return false;
}

export async function requireHelpdeskSubscription(
  orgId: string,
  isSuperAdmin?: boolean,
  callerEmail?: string | null
): Promise<NextResponse | null> {
  if (isSuperAdmin) return null;
  if (!orgId || !(await hasActiveHelpdeskSubscription(orgId, callerEmail))) {
    return NextResponse.json(
      {
        success: false,
        code: "HELPDESK_SUBSCRIPTION_REQUIRED",
        message: "Active Tenant Helpdesk & Rooms or CAFM Suite subscription is required.",
      },
      { status: 402 }
    );
  }
  return null;
}

export async function getHelpdeskBuildingCapacity(
  orgId: string,
  isSuperAdmin?: boolean,
  callerEmail?: string | null
): Promise<{
  licensedBuildings: number;
  unlimited: boolean;
  hasExplicitSelection: boolean;
  activatedPropertyIds: string[];
}> {
  const settings = await getOrgVcSettings(orgId);
  const rules = (settings.approvalRules || {}) as Record<string, any>;
  const hasExplicitSelection = Array.isArray(rules.helpdesk_property_ids);
  const activatedPropertyIds: string[] = hasExplicitSelection
    ? Array.from(
        new Set<string>(
          rules.helpdesk_property_ids.map((id: any) => String(id).trim()).filter(Boolean)
        )
      )
    : [];

  let licensedBuildings = Number(rules.helpdesk_licensed_building_count || 0);
  let hasCafm = Boolean(rules.helpdesk_unlimited_buildings);

  try {
    const now = new Date();
    const [subs, ents, suiteSubs] = await Promise.all([
      db
        .select({ planName: vcSubscriptions.planName, endsAt: vcSubscriptions.endsAt })
        .from(vcSubscriptions)
        .where(and(eq(vcSubscriptions.orgId, orgId), eq(vcSubscriptions.status, "active")))
        .orderBy(desc(vcSubscriptions.createdAt)),
      db
        .select({ productCode: entitlements.productCode, validUntil: entitlements.validUntil })
        .from(entitlements)
        .where(and(eq(entitlements.orgId, orgId), eq(entitlements.status, "active"))),
      resolveOrgSuiteSubscriptions(orgId, callerEmail),
    ]);

    for (const e of ents) {
      if (e.validUntil && new Date(e.validUntil) < now) continue;
      if (String(e.productCode || "").toUpperCase() === "CAFM") hasCafm = true;
    }

    for (const s of suiteSubs) {
      if (
        s.isAllInOne ||
        getHelpdeskEntitlements(s.planName).tier === "cafm" ||
        getHelpdeskEntitlements(s.planId).tier === "cafm"
      ) {
        hasCafm = true;
      }
    }

    if (!licensedBuildings || licensedBuildings <= 0) {
      for (const s of subs) {
        if (s.endsAt && new Date(s.endsAt) < now) continue;
        const ent = getHelpdeskEntitlements(s.planName);
        if (ent.tier === "none") continue;
        if (ent.tier === "cafm") hasCafm = true;
        const m = String(s.planName || "").match(/\((\d+)\s*(?:building|property|properties)/i);
        if (m) licensedBuildings = Math.max(licensedBuildings, Number(m[1]) || 1);
      }
    }
  } catch {}

  if (licensedBuildings <= 0) licensedBuildings = 1;

  return {
    licensedBuildings: isSuperAdmin || hasCafm ? 9999 : licensedBuildings,
    unlimited: Boolean(isSuperAdmin || hasCafm),
    hasExplicitSelection,
    activatedPropertyIds,
  };
}

export async function validateHelpdeskOrgProperty(
  orgId: string,
  propertyId: string,
  isSuperAdmin?: boolean
): Promise<{ id: string; propertyName: string } | null> {
  if (!propertyId || !UUID_REGEX.test(propertyId)) return null;
  const rows = await db
    .select({ id: property.id, propertyName: property.property_name })
    .from(property)
    .where(and(eq(property.id, propertyId), eq(property.org_id, orgId), isNull(property.deleted_at)))
    .limit(1);
  if (rows.length === 0) return null;

  const cap = await getHelpdeskBuildingCapacity(orgId, isSuperAdmin);
  if (!cap.unlimited && cap.hasExplicitSelection && !cap.activatedPropertyIds.includes(propertyId)) {
    return null;
  }
  return rows[0];
}

export async function recordHelpdeskAuditLog(params: {
  orgId: string;
  actorEmail?: string | null;
  action: string;
  severity?: "info" | "warning" | "critical";
}): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      traceId: crypto.randomUUID(),
      module: "HELPDESK",
      action: `[${params.orgId}] ${params.actorEmail ? `${params.actorEmail}: ` : ""}${params.action}`,
      severity: params.severity || "info",
    });
  } catch {}
}

export async function emitHelpdeskBreachAlertsIfNeeded(params: {
  orgId: string;
  breachedTickets: Array<{ ticketCode: string; title: string; propertyName?: string | null }>;
}): Promise<void> {
  if (params.breachedTickets.length === 0 || !UUID_REGEX.test(params.orgId)) return;
  try {
    const todayIst = toIstDateKey(new Date());
    const existing = await db
      .select({ id: alertNotifications.id })
      .from(alertNotifications)
      .where(
        and(
          eq(alertNotifications.orgId, params.orgId),
          eq(alertNotifications.alertType, "helpdesk_sla_breach"),
          eq(alertNotifications.triggerDate, todayIst)
        )
      )
      .limit(1);
    if (existing.length > 0) return;

    const top = params.breachedTickets[0];
    await db.insert(alertNotifications).values({
      orgId: params.orgId,
      alertType: "helpdesk_sla_breach",
      title: `${params.breachedTickets.length} Helpdesk SLA Breach(es)`,
      message: `${params.breachedTickets.length} Helpdesk SLA ticket(s) breached (e.g. ${top.ticketCode}: ${top.title}).`,
      entityType: "helpdesk_ticket",
      severity: "critical",
      isRead: false,
      triggerDate: todayIst,
    });
  } catch {}
}
