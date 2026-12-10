import { NextResponse } from "next/server";
import { db } from "@/db";
import { alertNotifications, auditLogs, entitlements, organizationMemberships, property, users } from "@/db/schema";
import {
  vcSettings,
  vcSubscriptions,
  vcVehicles,
  vcVisitors,
  vcVisits,
  vcWatchlist,
  cmPermits,
} from "@/db/visitor-compliance-schema";
import { getVisitorEntitlements } from "@/lib/vc-entitlements";
import type { RentRollAuthContext } from "@/lib/rent-roll/auth-context";
import { and, desc, eq, ilike, inArray, isNull, ne, or, sql } from "drizzle-orm";
import crypto from "crypto";

export interface VcApprovalRulesConfig {
  require_host_approval: boolean;
  require_host_approval_walkin: boolean;
  require_host_approval_prereg: boolean;
  auto_approve_vip: boolean;
  enforce_late_arrival: boolean;
  early_arrival_mode: "block" | "route_approval";
  watchlist_policy: "enhanced_approval" | "block";
  approval_sla_minutes: number;
  quiet_hours_enabled: boolean;
  quiet_hours_start: string;
  quiet_hours_end: string;
  snooze_minutes: number;
  webhook_url: string;
  webhook_secret: string;
  max_visit_hours: number;
  early_arrival_minutes: number;
  late_arrival_minutes: number;
  overstay_grace_minutes: number;
  block_duplicate_visits: boolean;
  visitor_property_ids?: string[];
  visitor_licensed_building_count?: number;
  visitor_unlimited_buildings?: boolean;
}

export const DEFAULT_VC_APPROVAL_RULES: VcApprovalRulesConfig = {
  require_host_approval: false,
  require_host_approval_walkin: true,
  require_host_approval_prereg: false,
  auto_approve_vip: true,
  enforce_late_arrival: false,
  early_arrival_mode: "block",
  watchlist_policy: "enhanced_approval",
  approval_sla_minutes: 30,
  quiet_hours_enabled: false,
  quiet_hours_start: "22:00",
  quiet_hours_end: "07:00",
  snooze_minutes: 30,
  webhook_url: "",
  webhook_secret: "",
  max_visit_hours: 8,
  early_arrival_minutes: 30,
  late_arrival_minutes: 60,
  overstay_grace_minutes: 15,
  block_duplicate_visits: false,
};

export interface VcRequiredFieldsConfig {
  photo_required: boolean;
  id_required: boolean;
  consent_required: boolean;
}

export interface VcNotificationTemplatesConfig {
  visitor_invite: string;
  visitor_arrived: string;
  visitor_overstay: string;
}

export interface VcSettingsResolved {
  orgId: string;
  visitorTypes: string[];
  accessZones: string[];
  approvalRules: VcApprovalRulesConfig;
  requiredFields: VcRequiredFieldsConfig;
  badgeTemplate: {
    theme: string;
    show_qr: boolean;
    show_photo: boolean;
    show_zone: boolean;
    show_building?: boolean;
    company_label?: string;
    emergency_active?: boolean;
    emergency_declared_at?: string | null;
  };
  notificationChannels: {
    email: boolean;
    sms: boolean;
    whatsapp: boolean;
  };
  notificationTemplates: VcNotificationTemplatesConfig;
  retentionDays: number;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const IST_OFFSET_MS = 330 * 60 * 1000;

export function toIstDateKey(d: Date): string {
  return new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function getIstHourMinute(d: Date): { hour: number; minute: number } {
  const ist = new Date(d.getTime() + IST_OFFSET_MS);
  return { hour: ist.getUTCHours(), minute: ist.getUTCMinutes() };
}

/**
 * Extracts raw cryptographic OXP-... / passNumber from either a raw token or a full /pass/<token> URL.
 */
export function normalizeVisitorQrToken(raw?: string | null): string {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  const passMarker = /\/pass\/([^/?#]+)/i;
  const match = trimmed.match(passMarker);
  if (match && match[1]) {
    try {
      return decodeURIComponent(match[1]).trim();
    } catch {
      return match[1].trim();
    }
  }
  return trimmed;
}

/**
 * Rejects localhost, private RFC1918, loopback, and cloud metadata endpoints to prevent SSRF.
 */
export function isSafeWebhookUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (!["http:", "https:"].includes(parsed.protocol)) return false;
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (!host || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
      return false;
    }
    if (
      host === "0.0.0.0" ||
      host === "::1" ||
      host.startsWith("fe80:") ||
      host.startsWith("fc") ||
      host.startsWith("fd") ||
      host.startsWith("::ffff:127.") ||
      host.startsWith("::ffff:10.") ||
      host.startsWith("::ffff:169.254.") ||
      host.startsWith("::ffff:192.168.")
    ) {
      return false;
    }
    const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipv4Match) {
      const a = Number(ipv4Match[1]);
      const b = Number(ipv4Match[2]);
      if (a === 127 || a === 10 || a === 0) return false;
      if (a === 169 && b === 254) return false;
      if (a === 172 && b >= 16 && b <= 31) return false;
      if (a === 192 && b === 168) return false;
      if (a === 100 && b >= 64 && b <= 127) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function sanitizeRequestedOrgId(requestedOrgId?: string | null): string {
  const clean = String(requestedOrgId || "").trim();
  if (!clean || clean.toLowerCase() === "default_org") return "";
  return clean;
}

export function resolveVisitorOrgId(
  auth: RentRollAuthContext,
  requestedOrgId?: string | null
): string {
  const clean = sanitizeRequestedOrgId(requestedOrgId);
  if (auth.isSuperAdmin && clean) {
    return clean;
  }
  return auth.orgId;
}

/**
 * Resolves the caller's authorized Visitor orgId, verifying organization_memberships
 * for invited non-owner team members (receptionist, security_manager, tenant, etc.).
 */
export async function resolveVisitorOrgIdForCaller(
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
        const ownHasSub = await hasActiveVisitorSubscription(auth.orgId);
        if (!ownHasSub) {
          for (const candidateOrgId of memberOrgIds) {
            if (await hasActiveVisitorSubscription(candidateOrgId)) {
              return candidateOrgId;
            }
          }
          return memberOrgIds[0];
        }
      }
    } catch {
      // Fallback safely to deterministic auth.orgId
    }
  }

  return auth.orgId;
}

export function isVisitorHostScopedRole(role: string): boolean {
  return role === "tenant" || role === "occupant";
}

export function canRoleWriteVisitors(role: string): boolean {
  return ![
    "auditor",
    "finance",
    "finance_manager",
    "client_principal",
    "leasing_manager",
  ].includes(role);
}

export function canRoleApproveVisitors(role: string): boolean {
  return [
    "super_admin",
    "org_admin",
    "owner",
    "client_principal",
    "property_manager",
    "facility_manager",
    "security_manager",
    "approver",
    "admin_ops",
    "tenant",
    "occupant",
  ].includes(role);
}

export function canRoleManageWatchlist(role: string): boolean {
  return [
    "super_admin",
    "org_admin",
    "owner",
    "client_principal",
    "property_manager",
    "facility_manager",
    "security_manager",
    "admin_ops",
  ].includes(role);
}

export function canRoleManageVisitorSettings(role: string): boolean {
  return [
    "super_admin",
    "org_admin",
    "owner",
    "client_principal",
    "property_manager",
    "security_manager",
    "admin_ops",
  ].includes(role);
}

export function canRoleExportVisitorData(role: string): boolean {
  return [
    "super_admin",
    "org_admin",
    "owner",
    "client_principal",
    "property_manager",
    "facility_manager",
    "security_manager",
    "auditor",
    "admin_ops",
  ].includes(role);
}

// Legacy alias kept for route compatibility; maps strictly to watchlist/emergency manager allowlist
export function canRoleManageWatchlistOrSettings(role: string): boolean {
  return canRoleManageWatchlist(role);
}

export function canAccessVisitForRole(
  auth: RentRollAuthContext,
  visit: { hostUserId?: string | null; hostEmail?: string | null; tenantId?: string | null }
): boolean {
  if (!isVisitorHostScopedRole(auth.role)) return true;
  if (visit.hostUserId && auth.userId && visit.hostUserId === auth.userId) return true;
  if (
    visit.hostEmail &&
    auth.userEmail &&
    visit.hostEmail.toLowerCase().trim() === auth.userEmail.toLowerCase().trim()
  ) {
    return true;
  }
  if (visit.tenantId && auth.userId && visit.tenantId === auth.userId) return true;
  return false;
}

export async function getOrgVcSettings(orgId: string): Promise<VcSettingsResolved> {
  const defaults: VcSettingsResolved = {
    orgId,
    visitorTypes: [
      "Guest",
      "Client",
      "Interview Candidate",
      "Contractor",
      "Vendor",
      "Service Provider",
      "Recurring Visitor",
      "Delivery Partner",
      "VIP",
      "Emergency",
    ],
    accessZones: [
      "Main Lobby",
      "Executive Floors",
      "Meeting Suites",
      "Service Core",
      "Basement Parking",
      "All Commercial Floors",
    ],
    approvalRules: { ...DEFAULT_VC_APPROVAL_RULES },
    requiredFields: {
      photo_required: false,
      id_required: false,
      consent_required: true,
    },
    badgeTemplate: {
      theme: "light",
      show_qr: true,
      show_photo: true,
      show_zone: true,
      show_building: true,
      company_label: "OFFICEX FACILITY",
      emergency_active: false,
      emergency_declared_at: null,
    },
    notificationChannels: {
      email: true,
      sms: false,
      whatsapp: true,
    },
    notificationTemplates: {
      visitor_invite: "You are invited to {{building}} to meet {{host}}. Pass #: {{passNumber}}",
      visitor_arrived: "{{visitor}} ({{company}}) has checked in at {{accessPoint}} to meet you.",
      visitor_overstay: "ALERT: {{visitor}} ({{passNumber}}) exceeded pass validity at {{building}}.",
    },
    retentionDays: 365,
  };

  try {
    const rows = await db
      .select()
      .from(vcSettings)
      .where(eq(vcSettings.orgId, orgId))
      .limit(1);

    if (rows.length === 0) return defaults;

    const row = rows[0];
    return {
      orgId,
      visitorTypes: Array.isArray(row.visitorTypes)
        ? (row.visitorTypes as string[])
        : defaults.visitorTypes,
      accessZones: Array.isArray(row.accessZones)
        ? (row.accessZones as string[])
        : defaults.accessZones,
      approvalRules: {
        ...DEFAULT_VC_APPROVAL_RULES,
        ...((row.approvalRules as Record<string, any>) || {}),
      },
      requiredFields: {
        ...defaults.requiredFields,
        ...((row.requiredFields as Record<string, any>) || {}),
      },
      badgeTemplate: {
        ...defaults.badgeTemplate,
        ...((row.badgeTemplate as Record<string, any>) || {}),
        // Always normalize legacy dark default to clean OfficeX light badge unless explicitly customized otherwise
        theme:
          (row.badgeTemplate as Record<string, any>)?.theme === "dark"
            ? "light"
            : (row.badgeTemplate as Record<string, any>)?.theme || "light",
      },
      notificationChannels: {
        ...defaults.notificationChannels,
        ...((row.notificationChannels as Record<string, any>) || {}),
      },
      notificationTemplates: {
        ...defaults.notificationTemplates,
        ...((row.notificationTemplates as Record<string, any>) || {}),
      },
      retentionDays: Number(row.retentionDays ?? defaults.retentionDays),
    };
  } catch {
    return defaults;
  }
}

export async function upsertOrgVcSettings(
  orgId: string,
  partial: Partial<Omit<VcSettingsResolved, "orgId">>
): Promise<VcSettingsResolved> {
  const current = await getOrgVcSettings(orgId);
  const merged: VcSettingsResolved = {
    orgId,
    visitorTypes: partial.visitorTypes ?? current.visitorTypes,
    accessZones: partial.accessZones ?? current.accessZones,
    approvalRules: {
      ...current.approvalRules,
      ...(partial.approvalRules || {}),
    },
    requiredFields: {
      ...current.requiredFields,
      ...(partial.requiredFields || {}),
    },
    badgeTemplate: {
      ...current.badgeTemplate,
      ...(partial.badgeTemplate || {}),
    },
    notificationChannels: {
      ...current.notificationChannels,
      ...(partial.notificationChannels || {}),
    },
    notificationTemplates: {
      ...current.notificationTemplates,
      ...(partial.notificationTemplates || {}),
    },
    retentionDays: Number(partial.retentionDays ?? current.retentionDays),
  };

  const existing = await db
    .select({ id: vcSettings.id })
    .from(vcSettings)
    .where(eq(vcSettings.orgId, orgId))
    .limit(1);

  if (existing.length > 0) {
    await db
      .update(vcSettings)
      .set({
        visitorTypes: merged.visitorTypes,
        accessZones: merged.accessZones,
        approvalRules: merged.approvalRules,
        requiredFields: merged.requiredFields,
        badgeTemplate: merged.badgeTemplate,
        notificationChannels: merged.notificationChannels,
        notificationTemplates: merged.notificationTemplates,
        retentionDays: merged.retentionDays,
        updatedAt: new Date(),
      })
      .where(eq(vcSettings.orgId, orgId));
  } else {
    await db.insert(vcSettings).values({
      orgId,
      visitorTypes: merged.visitorTypes,
      accessZones: merged.accessZones,
      approvalRules: merged.approvalRules,
      requiredFields: merged.requiredFields,
      badgeTemplate: merged.badgeTemplate,
      notificationChannels: merged.notificationChannels,
      notificationTemplates: merged.notificationTemplates,
      retentionDays: merged.retentionDays,
    });
  }

  return merged;
}

export async function getOrgPropertyIds(orgId: string): Promise<string[]> {
  try {
    const props = await db
      .select({ id: property.id })
      .from(property)
      .where(and(eq(property.org_id, orgId), sql`${property.deleted_at} IS NULL`));
    return props.map((p) => p.id);
  } catch {
    return [];
  }
}

export async function findActiveWatchlistMatch(
  orgId: string,
  params: {
    mobile?: string | null;
    name?: string | null;
    email?: string | null;
    identityReference?: string | null;
  }
) {
  const conditions: any[] = [];
  const mobile = params.mobile?.trim();
  const name = params.name?.trim();
  const email = params.email?.trim();
  const idRef = params.identityReference?.trim();

  if (mobile) conditions.push(eq(vcWatchlist.mobile, mobile));
  if (name) conditions.push(ilike(vcWatchlist.name, name));
  if (email) conditions.push(ilike(vcWatchlist.email, email));
  if (idRef) conditions.push(eq(vcWatchlist.identityReference, idRef));

  if (conditions.length === 0) return null;

  const matches = await db
    .select()
    .from(vcWatchlist)
    .where(
      and(
        eq(vcWatchlist.orgId, orgId),
        eq(vcWatchlist.approvalStatus, "active"),
        or(...conditions)
      )
    )
    .orderBy(desc(vcWatchlist.createdAt));

  const now = new Date();
  for (const m of matches) {
    if (m.activeFrom && new Date(m.activeFrom) > now) continue;
    if (m.activeTo && new Date(m.activeTo) < now) continue;
    return m;
  }
  return null;
}

export async function checkContractorPermitScoped(
  orgId: string,
  visitorName: string,
  company?: string | null,
  visitPermitMeta?: {
    permitRef?: string | null;
    permitValidTo?: Date | string | null;
    workOrderRef?: string | null;
  }
): Promise<{
  allowed: boolean;
  permitNumber: string | null;
  reason?: string;
}> {
  const now = new Date();
  const orgPropIds = await getOrgPropertyIds(orgId);

  if (orgPropIds.length > 0) {
    const companyOrName = (company || visitorName).trim();
    const permits = await db
      .select()
      .from(cmPermits)
      .where(
        and(
          inArray(cmPermits.propertyId, orgPropIds),
          or(
            ilike(cmPermits.contractorName, `%${companyOrName}%`),
            ilike(cmPermits.contractorName, `%${visitorName.trim()}%`)
          ),
          or(eq(cmPermits.status, "approved"), eq(cmPermits.status, "active"))
        )
      )
      .orderBy(desc(cmPermits.validTo))
      .limit(1);

    if (permits.length > 0) {
      const permit = permits[0];
      if (new Date(permit.validTo) < now) {
        return {
          allowed: false,
          permitNumber: permit.permitNumber,
          reason: `GATE REFUSAL: Contractor Work Permit ${permit.permitNumber} expired on ${new Date(
            permit.validTo
          ).toLocaleString("en-IN")}. Renewal required before entry (Rule BR-C11).`,
        };
      }

      if (new Date(permit.validFrom) > now) {
        return {
          allowed: false,
          permitNumber: permit.permitNumber,
          reason: `GATE REFUSAL: Contractor Work Permit ${permit.permitNumber} is not active until ${new Date(
            permit.validFrom
          ).toLocaleString("en-IN")} (Rule BR-C11).`,
        };
      }

      return {
        allowed: true,
        permitNumber: permit.permitNumber,
      };
    }
  }

  // Fallback for standalone Visitor-only orgs or contractor visits carrying a direct Work Order / Permit Ref
  if (visitPermitMeta?.permitRef || visitPermitMeta?.workOrderRef) {
    if (visitPermitMeta.permitValidTo) {
      const exp = new Date(visitPermitMeta.permitValidTo);
      if (!Number.isNaN(exp.getTime()) && exp < now) {
        return {
          allowed: false,
          permitNumber: visitPermitMeta.permitRef || visitPermitMeta.workOrderRef || null,
          reason: `GATE REFUSAL: Contractor prerequisite (${visitPermitMeta.permitRef || visitPermitMeta.workOrderRef}) expired on ${exp.toLocaleString("en-IN")} (Rule BR-C11).`,
        };
      }
    }
    return {
      allowed: true,
      permitNumber: visitPermitMeta.permitRef || visitPermitMeta.workOrderRef || null,
    };
  }

  return {
    allowed: false,
    permitNumber: null,
    reason:
      orgPropIds.length === 0
        ? "GATE REFUSAL: Contractor entry denied. No active approved Work Permit (PTW) or Work Order clearance on file (Rule BR-C11)."
        : "GATE REFUSAL: Contractor entry denied. No active approved Work Permit (PTW) on file for this technician (Rule BR-C11).",
  };
}

export async function checkVehicleConflict(
  orgId: string,
  registrationNo: string,
  excludeVisitId?: string
): Promise<{ conflict: boolean; existingPass?: string }> {
  const reg = registrationNo.trim().toUpperCase();
  if (!reg) return { conflict: false };

  const rows = await db
    .select({
      visitId: vcVisits.id,
      status: vcVisits.status,
      vehicleStatus: vcVehicles.status,
    })
    .from(vcVehicles)
    .innerJoin(vcVisits, eq(vcVehicles.visitId, vcVisits.id))
    .where(
      and(
        eq(vcVisits.orgId, orgId),
        eq(vcVehicles.registrationNo, reg),
        isNull(vcVisits.checkoutAt),
        inArray(vcVisits.status, ["scheduled", "checked_in", "overstay"]),
        excludeVisitId ? ne(vcVisits.id, excludeVisitId) : sql`1=1`
      )
    )
    .limit(1);

  if (rows.length > 0) {
    return { conflict: true, existingPass: rows[0].visitId };
  }
  return { conflict: false };
}

export async function checkDuplicateVisit(
  orgId: string,
  mobile: string,
  visitStart: Date,
  visitEnd: Date
): Promise<{ duplicate: boolean; existingVisitId?: string }> {
  const rows = await db
    .select({
      id: vcVisits.id,
      visitStart: vcVisits.visitStart,
      visitEnd: vcVisits.visitEnd,
      status: vcVisits.status,
    })
    .from(vcVisits)
    .innerJoin(vcVisitors, eq(vcVisits.visitorId, vcVisitors.id))
    .where(
      and(
        eq(vcVisits.orgId, orgId),
        eq(vcVisitors.mobile, mobile.trim()),
        inArray(vcVisits.status, ["scheduled", "checked_in"]),
        isNull(vcVisits.checkoutAt)
      )
    );

  for (const r of rows) {
    const rStart = new Date(r.visitStart).getTime();
    const rEnd = new Date(r.visitEnd).getTime();
    if (visitStart.getTime() < rEnd && visitEnd.getTime() > rStart) {
      return { duplicate: true, existingVisitId: r.id };
    }
  }
  return { duplicate: false };
}

export type VisitorClearanceCode =
  | "CLEARED"
  | "WATCHLIST_MATCH"
  | "VISIT_REJECTED"
  | "VISIT_CANCELLED"
  | "PASS_ALREADY_USED"
  | "ALREADY_INSIDE"
  | "APPROVAL_PENDING"
  | "CONTRACTOR_COMPLIANCE_BLOCKED"
  | "EARLY_ARRIVAL"
  | "LATE_ARRIVAL"
  | "PASS_EXPIRED";

export function evaluateVisitorClearance(params: {
  visitStatus: string;
  approvalStatus: string;
  checkoutAt: Date | string | null;
  validFrom: Date | string | null;
  validTo: Date | string | null;
  passStatus?: string | null;
  isWatchlisted: boolean;
  watchlistReason?: string | null;
  contractorPermit?: { allowed: boolean; reason?: string | null } | null;
  earlyArrivalMinutes?: number;
  earlyArrivalMode?: "block" | "route_approval";
  lateArrivalMinutes?: number;
  enforceLateArrival?: boolean;
  now?: Date;
}): {
  canCheckIn: boolean;
  clearance: VisitorClearanceCode;
  reason?: string;
  isEarly: boolean;
  isLate: boolean;
  isExpired: boolean;
} {
  const nowMs = (params.now || new Date()).getTime();
  const earlyGraceMs = (params.earlyArrivalMinutes ?? 30) * 60 * 1000;
  const lateGraceMs = (params.lateArrivalMinutes ?? 60) * 60 * 1000;

  if (params.isWatchlisted) {
    return {
      canCheckIn: false,
      clearance: "WATCHLIST_MATCH",
      reason: params.watchlistReason
        ? `Watchlist match (${params.watchlistReason}). Entry blocked (Rule BR-V10).`
        : "Visitor identity matches restricted watchlist (Rule BR-V10).",
      isEarly: false,
      isLate: false,
      isExpired: false,
    };
  }

  if (params.visitStatus === "denied" || params.approvalStatus === "rejected") {
    return {
      canCheckIn: false,
      clearance: "VISIT_REJECTED",
      reason: "Visit request was rejected/denied by host or security.",
      isEarly: false,
      isLate: false,
      isExpired: false,
    };
  }

  if (params.visitStatus === "cancelled" || params.passStatus === "revoked") {
    return {
      canCheckIn: false,
      clearance: "VISIT_CANCELLED",
      reason: "Visit pass has been cancelled or revoked.",
      isEarly: false,
      isLate: false,
      isExpired: false,
    };
  }

  if (
    params.visitStatus === "checked_out" ||
    Boolean(params.checkoutAt) ||
    params.passStatus === "returned" ||
    params.passStatus === "used"
  ) {
    return {
      canCheckIn: false,
      clearance: "PASS_ALREADY_USED",
      reason: "Visitor has already checked out and pass has been closed.",
      isEarly: false,
      isLate: false,
      isExpired: true,
    };
  }

  if (params.visitStatus === "checked_in" && !params.checkoutAt) {
    return {
      canCheckIn: false,
      clearance: "ALREADY_INSIDE",
      reason: "Visitor is already checked in and inside premises.",
      isEarly: false,
      isLate: false,
      isExpired: false,
    };
  }

  if (params.approvalStatus !== "approved" && params.approvalStatus !== "auto_approved") {
    return {
      canCheckIn: false,
      clearance: "APPROVAL_PENDING",
      reason: `Host/Security approval is still pending (status: ${params.approvalStatus}).`,
      isEarly: false,
      isLate: false,
      isExpired: false,
    };
  }

  if (params.contractorPermit && !params.contractorPermit.allowed) {
    return {
      canCheckIn: false,
      clearance: "CONTRACTOR_COMPLIANCE_BLOCKED",
      reason:
        params.contractorPermit.reason ||
        "Contractor Work Permit prerequisite missing or expired (Rule BR-C11).",
      isEarly: false,
      isLate: false,
      isExpired: false,
    };
  }

  const fromMs = params.validFrom ? new Date(params.validFrom).getTime() : null;
  const toMs = params.validTo ? new Date(params.validTo).getTime() : null;

  if (fromMs !== null && nowMs < fromMs - earlyGraceMs) {
    if (params.earlyArrivalMode === "route_approval") {
      return {
        canCheckIn: true,
        clearance: "CLEARED",
        reason: `Early arrival routed for reception/host verification (${params.earlyArrivalMinutes ?? 30}m rule, Rule V-009).`,
        isEarly: true,
        isLate: false,
        isExpired: false,
      };
    }
    return {
      canCheckIn: false,
      clearance: "EARLY_ARRIVAL",
      reason: `Early arrival: Pass is not valid until ${new Date(
        fromMs - earlyGraceMs
      ).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })} (Rule BR-V01).`,
      isEarly: true,
      isLate: false,
      isExpired: false,
    };
  }

  if (toMs !== null && nowMs > toMs) {
    return {
      canCheckIn: false,
      clearance: "PASS_EXPIRED",
      reason: "Expired pass: Scheduled visit validity window has ended (Rule BR-V01).",
      isEarly: false,
      isLate: false,
      isExpired: true,
    };
  }

  const isLate = fromMs !== null && nowMs > fromMs + lateGraceMs;

  if (params.enforceLateArrival && isLate) {
    return {
      canCheckIn: false,
      clearance: "LATE_ARRIVAL",
      reason: `Late arrival grace period (${params.lateArrivalMinutes ?? 60} min) exceeded. Re-approval or updated visit window required (Rule V-010).`,
      isEarly: false,
      isLate: true,
      isExpired: false,
    };
  }

  return {
    canCheckIn: true,
    clearance: "CLEARED",
    isEarly: false,
    isLate,
    isExpired: false,
  };
}

export async function hasActiveVisitorSubscription(orgId: string): Promise<boolean> {
  if (!orgId) return false;
  try {
    const now = new Date();
    const subs = await db
      .select({
        planName: vcSubscriptions.planName,
        endsAt: vcSubscriptions.endsAt,
      })
      .from(vcSubscriptions)
      .where(and(eq(vcSubscriptions.orgId, orgId), eq(vcSubscriptions.status, "active")));

    for (const s of subs) {
      if (s.endsAt && new Date(s.endsAt) < now) continue;
      if (getVisitorEntitlements(s.planName).tier !== "none") return true;
    }

    const ents = await db
      .select({
        productCode: entitlements.productCode,
        validUntil: entitlements.validUntil,
      })
      .from(entitlements)
      .where(and(eq(entitlements.orgId, orgId), eq(entitlements.status, "active")));

    for (const e of ents) {
      if (e.validUntil && new Date(e.validUntil) < now) continue;
      const code = String(e.productCode || "").toUpperCase();
      if (["VISITOR", "VC", "CAFM"].includes(code)) return true;
    }
  } catch (err) {
    console.warn("Visitor subscription check error:", err);
  }
  return false;
}

export async function requireVisitorSubscription(
  orgId: string,
  isSuperAdmin?: boolean
): Promise<NextResponse | null> {
  if (isSuperAdmin) return null;
  if (!orgId) {
    return NextResponse.json(
      { success: false, code: "SUBSCRIPTION_REQUIRED", message: "Visitor Management subscription required." },
      { status: 402 }
    );
  }
  const active = await hasActiveVisitorSubscription(orgId);
  if (!active) {
    return NextResponse.json(
      {
        success: false,
        code: "SUBSCRIPTION_REQUIRED",
        message: "Active Visitor Management subscription required. Compliance-only plans do not include Visitor Flow.",
      },
      { status: 402 }
    );
  }
  return null;
}

export async function getVisitorBuildingCapacity(
  orgId: string,
  isSuperAdmin?: boolean,
  resolvedSettings?: VcSettingsResolved
): Promise<{
  licensedBuildings: number;
  unlimited: boolean;
  hasExplicitSelection: boolean;
  activatedPropertyIds: string[];
}> {
  const settings = resolvedSettings || (await getOrgVcSettings(orgId));
  const rules = (settings.approvalRules || {}) as Record<string, any>;
  const hasExplicitSelection = Array.isArray(rules.visitor_property_ids);
  const activatedPropertyIds: string[] = hasExplicitSelection
    ? Array.from(
        new Set<string>(
          rules.visitor_property_ids
            .map((id: any): string => String(id).trim())
            .filter((v: string) => Boolean(v))
        )
      )
    : [];

  let licensedBuildings = Number(rules.visitor_licensed_building_count || 0);
  if (!licensedBuildings || Number.isNaN(licensedBuildings)) {
    licensedBuildings = Number(rules.licensed_property_count || 0);
  }
  let hasCafm = Boolean(rules.visitor_unlimited_buildings);

  try {
    const now = new Date();
    const [subs, ents] = await Promise.all([
      db
        .select({ planName: vcSubscriptions.planName, endsAt: vcSubscriptions.endsAt })
        .from(vcSubscriptions)
        .where(and(eq(vcSubscriptions.orgId, orgId), eq(vcSubscriptions.status, "active")))
        .orderBy(desc(vcSubscriptions.createdAt)),
      db
        .select({ productCode: entitlements.productCode, validUntil: entitlements.validUntil })
        .from(entitlements)
        .where(and(eq(entitlements.orgId, orgId), eq(entitlements.status, "active"))),
    ]);

    for (const e of ents) {
      if (e.validUntil && new Date(e.validUntil) < now) continue;
      if (String(e.productCode || "").toUpperCase() === "CAFM") {
        hasCafm = true;
      }
    }

    if (!licensedBuildings || licensedBuildings <= 0) {
      for (const s of subs) {
        if (s.endsAt && new Date(s.endsAt) < now) continue;
        if (getVisitorEntitlements(s.planName).tier === "cafm") hasCafm = true;
        const m = String(s.planName || "").match(/\((\d+)\s*(?:building|property|properties)/i);
        if (m) {
          licensedBuildings = Math.max(licensedBuildings, Number(m[1]) || 1);
        }
      }
    }
  } catch {}

  return {
    licensedBuildings: Math.max(1, licensedBuildings || 1),
    unlimited: Boolean(isSuperAdmin || hasCafm),
    hasExplicitSelection,
    activatedPropertyIds,
  };
}

export async function recordVcAuditLog(params: {
  orgId: string;
  actorEmail?: string | null;
  action: string;
  severity?: "info" | "warning" | "critical";
  ipAddress?: string | null;
  humanOverrideAction?: string | null;
  entityType?: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
}): Promise<void> {
  try {
    const diffSummary =
      params.before !== undefined || params.after !== undefined
        ? JSON.stringify({
            entityType: params.entityType || "visit",
            entityId: params.entityId || null,
            before: params.before ?? null,
            after: params.after ?? null,
            reason: params.reason ?? null,
          })
        : params.humanOverrideAction || null;

    await db.insert(auditLogs).values({
      actorId: null,
      traceId: `VC-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
      module: "visitor_management",
      action: `[Org: ${params.orgId}] [Actor: ${params.actorEmail || "system"}] ${params.action}`,
      ipAddress: params.ipAddress || null,
      severity: params.severity || "info",
      isAiPrediction: false,
      humanOverrideAction: diffSummary,
    });
  } catch (err) {
    console.warn("Visitor audit log write failed (non-fatal):", err);
  }
}

export async function recordVcNotification(params: {
  orgId: string;
  alertType: string;
  title: string;
  message: string;
  entityType?: string;
  entityId?: string | null;
  severity?: "info" | "warning" | "critical";
}): Promise<void> {
  try {
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    const safeOrgId = uuidRegex.test(params.orgId) ? params.orgId : null;
    const safeEntityId = params.entityId && uuidRegex.test(params.entityId) ? params.entityId : null;
    const today = new Date().toISOString().split("T")[0];

    await db.insert(alertNotifications).values({
      orgId: safeOrgId,
      alertType: params.alertType,
      title: params.title,
      message: params.message,
      entityType: params.entityType || "visit",
      entityId: safeEntityId,
      severity: params.severity || "info",
      isRead: false,
      triggerDate: today,
    });
  } catch (err) {
    console.warn("Visitor alert notification write failed (non-fatal):", err);
  }
}

export async function emitOverstayAlertsIfNeeded(
  orgId: string,
  overstayVisits: Array<{ visitId: string; name: string; passNumber?: string | null; propertyName?: string | null; hostName?: string | null }>
): Promise<void> {
  if (overstayVisits.length === 0) return;
  try {
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    const safeOrgId = uuidRegex.test(orgId) ? orgId : null;
    const today = new Date().toISOString().split("T")[0];

    const existingAlerts = safeOrgId
      ? await db
          .select({ entityId: alertNotifications.entityId })
          .from(alertNotifications)
          .where(
            and(
              eq(alertNotifications.orgId, safeOrgId),
              eq(alertNotifications.alertType, "visitor_overstay"),
              eq(alertNotifications.triggerDate, today)
            )
          )
      : [];
    const notifiedIds = new Set(existingAlerts.map((a) => String(a.entityId || "")));

    for (const v of overstayVisits) {
      if (notifiedIds.has(v.visitId)) continue;
      await recordVcNotification({
        orgId,
        alertType: "visitor_overstay",
        title: `Visitor Overstay Alert: ${v.name}`,
        message: `${v.name} (${v.passNumber || v.visitId}) exceeded visit validity at ${v.propertyName || "Facility"}. Host: ${v.hostName || "Reception"}.`,
        entityType: "visit",
        entityId: v.visitId,
        severity: "warning",
      });
    }
  } catch (err) {
    console.warn("Overstay alert dispatch warning:", err);
  }
}

export interface VisitorAnalyticsSummary {
  peakHours: Array<{ hour: string; count: number }>;
  dailyVolume: Array<{ date: string; label: string; count: number }>;
  avgDurationMinutes: number;
  typeBreakdown: Array<{ label: string; count: number }>;
  tenantBreakdown: Array<{ label: string; count: number }>;
  hostBreakdown: Array<{ label: string; count: number }>;
  propertyBreakdown: Array<{ propertyId: string; label: string; count: number }>;
  denialRatePct: number;
  noShowRatePct: number;
  contractorCount: number;
}

export function renderVcTemplate(
  template: string | undefined | null,
  vars: Record<string, string | number | undefined | null>,
  fallback: string
): string {
  const base = String(template || "").trim() || fallback;
  return base.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key) => {
    const val = vars[key];
    return val !== undefined && val !== null && String(val).trim() !== "" ? String(val) : "";
  });
}

export function isWithinQuietHours(rules: Partial<VcApprovalRulesConfig>, now = new Date()): boolean {
  if (!rules.quiet_hours_enabled) return false;
  const parseHHMM = (s?: string) => {
    const [hh, mm] = String(s || "00:00").split(":").map((n) => parseInt(n, 10));
    return (Number.isFinite(hh) ? hh : 0) * 60 + (Number.isFinite(mm) ? mm : 0);
  };
  const startMin = parseHHMM(rules.quiet_hours_start || "22:00");
  const endMin = parseHHMM(rules.quiet_hours_end || "07:00");
  const ist = getIstHourMinute(now);
  const curMin = ist.hour * 60 + ist.minute;
  if (startMin <= endMin) {
    return curMin >= startMin && curMin <= endMin;
  }
  return curMin >= startMin || curMin <= endMin;
}

export async function dispatchSignedVcWebhook(params: {
  orgId: string;
  eventType: "visitor.checked_in" | "visitor.checked_out" | "visitor.overstay" | "visitor.watchlist_hit";
  payload: Record<string, any>;
}): Promise<void> {
  try {
    const settings = await getOrgVcSettings(params.orgId);
    const webhookUrl = String(settings.approvalRules.webhook_url || "").trim();
    if (!webhookUrl || !isSafeWebhookUrl(webhookUrl)) return;

    const correlationId = `OX-WH-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
    const bodyStr = JSON.stringify({
      event: params.eventType,
      correlationId,
      orgId: params.orgId,
      timestamp: new Date().toISOString(),
      data: params.payload,
    });
    const secret = String(settings.approvalRules.webhook_secret || "");
    const signature = secret
      ? crypto.createHmac("sha256", secret).update(bodyStr).digest("hex")
      : "";

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3500);
    try {
      const res = await fetch(webhookUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-OfficeX-Event": params.eventType,
          "X-Correlation-Id": correlationId,
          ...(signature ? { "X-OfficeX-Signature": `sha256=${signature}` } : {}),
        },
        body: bodyStr,
        signal: ctrl.signal,
      });
      await recordVcAuditLog({
        orgId: params.orgId,
        action: `Webhook "${params.eventType}" dispatched (${res.status}) | Correlation: ${correlationId}`,
        severity: res.ok ? "info" : "warning",
      });
    } catch (netErr: any) {
      await recordVcAuditLog({
        orgId: params.orgId,
        action: `Webhook "${params.eventType}" delivery failed: ${netErr?.message || "timeout"} | Correlation: ${correlationId}`,
        severity: "warning",
      });
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    console.warn("Signed webhook dispatch notice:", err);
  }
}

export async function syncApprovalSlaEscalations(
  orgId: string,
  pendingVisits: Array<{
    visitId: string;
    name: string;
    hostName?: string | null;
    propertyName?: string | null;
    createdAt?: Date | string | null;
  }>,
  slaMinutes = 30
): Promise<void> {
  if (pendingVisits.length === 0 || slaMinutes <= 0) return;
  try {
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    const safeOrgId = uuidRegex.test(orgId) ? orgId : null;
    const today = new Date().toISOString().split("T")[0];
    const cutoffMs = Date.now() - slaMinutes * 60 * 1000;

    const overduePending = pendingVisits.filter((p) => {
      if (!p.createdAt) return false;
      const t = new Date(p.createdAt).getTime();
      return !Number.isNaN(t) && t < cutoffMs;
    });
    if (overduePending.length === 0) return;

    const existingAlerts = safeOrgId
      ? await db
          .select({ entityId: alertNotifications.entityId })
          .from(alertNotifications)
          .where(
            and(
              eq(alertNotifications.orgId, safeOrgId),
              eq(alertNotifications.alertType, "visitor_approval_sla"),
              eq(alertNotifications.triggerDate, today)
            )
          )
      : [];
    const alertedIds = new Set(existingAlerts.map((a) => String(a.entityId || "")));

    for (const v of overduePending) {
      if (alertedIds.has(v.visitId)) continue;
      await recordVcNotification({
        orgId,
        alertType: "visitor_approval_sla",
        title: `SLA Escalation: Approval Pending > ${slaMinutes}m (${v.name})`,
        message: `Visitor ${v.name} waiting for approval at ${v.propertyName || "Facility"} (Host: ${v.hostName || "Host"}) past ${slaMinutes}m SLA.`,
        entityType: "visit",
        entityId: v.visitId,
        severity: "warning",
      });
    }
  } catch (err) {
    console.warn("Approval SLA escalation check warning:", err);
  }
}

export function computeVisitorAnalytics(
  visits: Array<{
    visitorType?: string | null;
    propertyId?: string | null;
    propertyName?: string | null;
    tenantName?: string | null;
    hostName?: string | null;
    status?: string | null;
    approvalStatus?: string | null;
    visitStart?: Date | string | null;
    visitEnd?: Date | string | null;
    checkinAt?: Date | string | null;
    checkoutAt?: Date | string | null;
  }>,
  nowMs = Date.now()
): VisitorAnalyticsSummary {
  const total = visits.length;
  const hourMap = new Map<number, number>();
  const dayMap = new Map<string, number>();
  const typeMap = new Map<string, number>();
  const tenantMap = new Map<string, number>();
  const hostMap = new Map<string, number>();
  const propMap = new Map<string, { propertyId: string; label: string; count: number }>();

  let durationSumMin = 0;
  let durationCount = 0;
  let deniedCount = 0;
  let noShowCount = 0;
  let contractorCount = 0;

  for (const v of visits) {
    const vType = String(v.visitorType || "guest");
    typeMap.set(vType, (typeMap.get(vType) || 0) + 1);
    if (["contractor", "vendor", "service_provider"].includes(vType.toLowerCase())) {
      contractorCount++;
    }

    const tName = (v.tenantName || "General Office").trim();
    tenantMap.set(tName, (tenantMap.get(tName) || 0) + 1);

    const hName = (v.hostName || "Reception Desk").trim();
    hostMap.set(hName, (hostMap.get(hName) || 0) + 1);

    const pId = v.propertyId || "";
    const pName = (v.propertyName || "OfficeX Facility").trim();
    const pKey = `${pId}::${pName}`;
    const existingProp = propMap.get(pKey);
    if (existingProp) existingProp.count += 1;
    else propMap.set(pKey, { propertyId: pId, label: pName, count: 1 });

    const ts = v.checkinAt || v.visitStart;
    if (ts) {
      const d = new Date(ts);
      if (!Number.isNaN(d.getTime())) {
        const { hour: hr } = getIstHourMinute(d);
        hourMap.set(hr, (hourMap.get(hr) || 0) + 1);
        const dayKey = toIstDateKey(d);
        dayMap.set(dayKey, (dayMap.get(dayKey) || 0) + 1);
      }
    }

    if (v.checkinAt && v.checkoutAt) {
      const ci = new Date(v.checkinAt).getTime();
      const co = new Date(v.checkoutAt).getTime();
      if (!Number.isNaN(ci) && !Number.isNaN(co) && co >= ci) {
        durationSumMin += Math.round((co - ci) / 60000);
        durationCount++;
      }
    }

    if (v.status === "denied" || v.approvalStatus === "rejected") {
      deniedCount++;
    }
    if (
      v.status === "scheduled" &&
      !v.checkinAt &&
      v.visitEnd &&
      nowMs > new Date(v.visitEnd).getTime()
    ) {
      noShowCount++;
    }
  }

  const sortTop = (m: Map<string, number>, limit = 6) =>
    Array.from(m.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, limit);

  const peakHours = Array.from(hourMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([hr, count]) => ({
      hour: `${String(hr).padStart(2, "0")}:00`,
      count,
    }));

  const dailyVolume: Array<{ date: string; label: string; count: number }> = [];
  for (let offset = 6; offset >= 0; offset--) {
    const dt = new Date(nowMs - offset * 24 * 60 * 60 * 1000);
    const dateKey = toIstDateKey(dt);
    const label = dt.toLocaleDateString("en-IN", {
      month: "short",
      day: "numeric",
      timeZone: "Asia/Kolkata",
    });
    dailyVolume.push({
      date: dateKey,
      label,
      count: dayMap.get(dateKey) || 0,
    });
  }

  return {
    peakHours,
    dailyVolume,
    avgDurationMinutes: durationCount > 0 ? Math.round(durationSumMin / durationCount) : 0,
    typeBreakdown: sortTop(typeMap, 10),
    tenantBreakdown: sortTop(tenantMap, 6),
    hostBreakdown: sortTop(hostMap, 6),
    propertyBreakdown: Array.from(propMap.values()).sort((a, b) => b.count - a.count),
    denialRatePct: total > 0 ? Math.round((deniedCount / total) * 100) : 0,
    noShowRatePct: total > 0 ? Math.round((noShowCount / total) * 100) : 0,
    contractorCount,
  };
}
