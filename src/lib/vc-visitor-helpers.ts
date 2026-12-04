import { db } from "@/db";
import { auditLogs, property } from "@/db/schema";
import {
  vcSettings,
  vcVehicles,
  vcVisitors,
  vcVisits,
  vcWatchlist,
  cmPermits,
} from "@/db/visitor-compliance-schema";
import type { RentRollAuthContext } from "@/lib/rent-roll/auth-context";
import { and, desc, eq, ilike, inArray, isNull, ne, or, sql } from "drizzle-orm";
import crypto from "crypto";

export interface VcApprovalRulesConfig {
  require_host_approval: boolean;
  require_host_approval_walkin: boolean;
  require_host_approval_prereg: boolean;
  auto_approve_vip: boolean;
  max_visit_hours: number;
  early_arrival_minutes: number;
  late_arrival_minutes: number;
  overstay_grace_minutes: number;
  block_duplicate_visits: boolean;
}

export const DEFAULT_VC_APPROVAL_RULES: VcApprovalRulesConfig = {
  require_host_approval: false,
  require_host_approval_walkin: true,
  require_host_approval_prereg: false,
  auto_approve_vip: true,
  max_visit_hours: 8,
  early_arrival_minutes: 30,
  late_arrival_minutes: 60,
  overstay_grace_minutes: 15,
  block_duplicate_visits: false,
};

export interface VcSettingsResolved {
  orgId: string;
  visitorTypes: string[];
  accessZones: string[];
  approvalRules: VcApprovalRulesConfig;
  badgeTemplate: {
    theme: string;
    show_qr: boolean;
    show_photo: boolean;
    show_zone: boolean;
    company_label?: string;
    emergency_active?: boolean;
    emergency_declared_at?: string | null;
  };
  notificationChannels: {
    email: boolean;
    sms: boolean;
    whatsapp: boolean;
  };
}

export function resolveVisitorOrgId(
  auth: RentRollAuthContext,
  requestedOrgId?: string | null
): string {
  if (auth.isSuperAdmin && requestedOrgId && requestedOrgId.trim()) {
    return requestedOrgId.trim();
  }
  return auth.orgId;
}

export function isVisitorHostScopedRole(role: string): boolean {
  return role === "tenant" || role === "occupant";
}

export function canRoleWriteVisitors(role: string): boolean {
  return role !== "auditor";
}

export function canRoleManageWatchlistOrSettings(role: string): boolean {
  return !["occupant", "tenant", "auditor", "leasing_manager"].includes(role);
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
    badgeTemplate: {
      theme: "dark",
      show_qr: true,
      show_photo: true,
      show_zone: true,
      company_label: "OFFICEX FACILITY",
      emergency_active: false,
      emergency_declared_at: null,
    },
    notificationChannels: {
      email: true,
      sms: false,
      whatsapp: true,
    },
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
      badgeTemplate: {
        ...defaults.badgeTemplate,
        ...((row.badgeTemplate as Record<string, any>) || {}),
      },
      notificationChannels: {
        ...defaults.notificationChannels,
        ...((row.notificationChannels as Record<string, any>) || {}),
      },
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
    badgeTemplate: {
      ...current.badgeTemplate,
      ...(partial.badgeTemplate || {}),
    },
    notificationChannels: {
      ...current.notificationChannels,
      ...(partial.notificationChannels || {}),
    },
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
        badgeTemplate: merged.badgeTemplate,
        notificationChannels: merged.notificationChannels,
        updatedAt: new Date(),
      })
      .where(eq(vcSettings.orgId, orgId));
  } else {
    await db.insert(vcSettings).values({
      orgId,
      visitorTypes: merged.visitorTypes,
      accessZones: merged.accessZones,
      approvalRules: merged.approvalRules,
      badgeTemplate: merged.badgeTemplate,
      notificationChannels: merged.notificationChannels,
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
  company?: string | null
): Promise<{
  allowed: boolean;
  permitNumber: string | null;
  reason?: string;
}> {
  const orgPropIds = await getOrgPropertyIds(orgId);
  if (orgPropIds.length === 0) {
    return {
      allowed: false,
      permitNumber: null,
      reason:
        "GATE REFUSAL: Contractor entry denied. No active approved Work Permit (PTW) on file for your organization (Rule BR-C11).",
    };
  }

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

  if (permits.length === 0) {
    return {
      allowed: false,
      permitNumber: null,
      reason:
        "GATE REFUSAL: Contractor entry denied. No active approved Work Permit (PTW) on file for this technician (Rule BR-C11).",
    };
  }

  const now = new Date();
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
  lateArrivalMinutes?: number;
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

  return {
    canCheckIn: true,
    clearance: "CLEARED",
    isEarly: false,
    isLate,
    isExpired: false,
  };
}

export async function recordVcAuditLog(params: {
  orgId: string;
  actorEmail?: string | null;
  action: string;
  severity?: "info" | "warning" | "critical";
  ipAddress?: string | null;
  humanOverrideAction?: string | null;
}): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      actorId: null,
      traceId: `VC-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
      module: "visitor_management",
      action: `[Org: ${params.orgId}] [Actor: ${params.actorEmail || "system"}] ${params.action}`,
      ipAddress: params.ipAddress || null,
      severity: params.severity || "info",
      isAiPrediction: false,
      humanOverrideAction: params.humanOverrideAction || null,
    });
  } catch (err) {
    console.warn("Visitor audit log write failed (non-fatal):", err);
  }
}
