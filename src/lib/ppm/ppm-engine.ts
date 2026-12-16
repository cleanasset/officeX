import crypto from "crypto";
import { NextResponse } from "next/server";
import { and, desc, eq, ilike, ne } from "drizzle-orm";
import { db } from "@/db";
import {
  alertNotifications,
  auditLogs,
  entitlements,
  organizationMemberships,
  property,
  users,
} from "@/db/schema";
import { ppmAssets } from "@/db/ppm-schema";
import { vcSubscriptions } from "@/db/visitor-compliance-schema";
import type { RentRollAuthContext } from "@/lib/rent-roll/auth-context";
import { getOrgVcSettings, toIstDateKey } from "@/lib/vc-visitor-helpers";
import { getPpmEntitlements } from "./ppm-entitlements";
import { resolveOrgSuiteSubscriptions } from "@/lib/subscription/org-plan-resolver";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type PpmFrequency =
  | "weekly"
  | "biweekly"
  | "monthly"
  | "quarterly"
  | "half_yearly"
  | "annual";

export type PpmTaskStatus = "sched" | "progress" | "done" | "overdue" | "skipped";

export const DEFAULT_CHECKLIST_BY_CATEGORY: Record<string, string[]> = {
  HVAC: [
    "Inspect condenser & evaporator coil cleanliness",
    "Check refrigerant pressure & compressor amp draw",
    "Clean/replace AHU air filters & inspect belts",
    "Verify thermostat calibration & condensate drain",
  ],
  "DG Set": [
    "Check lube oil level, coolant & battery electrolyte",
    "Inspect fuel filters & water separator",
    "Run 15-min no-load / load bank test & log voltage/Hz",
    "Check exhaust leak & AMF panel auto-changeover",
  ],
  Electrical: [
    "Thermographic scan of HT/LT switchgear & busbars",
    "Check earthing pit resistance & tighten lugs",
    "Inspect ACB/MCCB trip relays & capacitor bank",
    "Verify transformer oil BDV & silica gel breather",
  ],
  "Vertical Transport": [
    "Test ARD (Automatic Rescue Device) & emergency alarm",
    "Inspect door interlocks, guide rails & wire ropes",
    "Check leveling accuracy & pit safety switch",
    "Clean machine room & verify ventilation",
  ],
  "Fire Safety": [
    "Check jockey/main/diesel fire pump pressure & auto-start",
    "Inspect hydrant valves, hose reels & sprinkler pressure",
    "Test smoke/heat detectors & FACP zone fault status",
    "Verify extinguisher pressure gauges & tamper seals",
  ],
  "Plumbing/STP": [
    "Check hydro-pneumatic pump pressure cut-in/cut-out",
    "Inspect STP blowers, MLSS & treated water dosing",
    "Clean suction strainers & check NRV valves",
  ],
};

export function getDefaultChecklistForCategory(category: string): string[] {
  const key = Object.keys(DEFAULT_CHECKLIST_BY_CATEGORY).find(
    (k) => k.toLowerCase() === String(category || "").trim().toLowerCase()
  );
  return key
    ? [...DEFAULT_CHECKLIST_BY_CATEGORY[key]]
    : [
        "Visual safety & structural integrity inspection",
        "Clean assembly, lubricate moving parts & check fasteners",
        "Test functional operation & record gauge readings",
      ];
}

/**
 * Generates deterministic 52-week schedule numbers (1..52) for a maintenance frequency.
 */
export function generateWeeklySlots(frequency: string, startWeek = 1): number[] {
  const freq = String(frequency || "monthly").toLowerCase().trim();
  const safeStart = Math.max(1, Math.min(52, Math.floor(Number(startWeek) || 1)));
  const weeks = new Set<number>();

  if (freq === "weekly") {
    for (let w = 1; w <= 52; w++) weeks.add(w);
  } else if (freq === "biweekly" || freq === "bi-weekly" || freq === "fortnightly") {
    for (let w = safeStart; w <= 52; w += 2) weeks.add(w);
    for (let w = safeStart - 2; w >= 1; w -= 2) weeks.add(w);
  } else if (freq === "quarterly") {
    const offsets = [0, 13, 26, 39];
    for (const off of offsets) {
      const w = ((safeStart - 1 + off) % 52) + 1;
      weeks.add(w);
    }
  } else if (freq === "half_yearly" || freq === "semi_annual" || freq === "biannual") {
    const offsets = [0, 26];
    for (const off of offsets) {
      const w = ((safeStart - 1 + off) % 52) + 1;
      weeks.add(w);
    }
  } else if (freq === "annual" || freq === "yearly") {
    weeks.add(safeStart);
  } else {
    // Monthly (12 planned visits spaced evenly across 52 weeks)
    for (let k = 0; k < 12; k++) {
      const off = Math.round((k * 52) / 12);
      const w = ((safeStart - 1 + off) % 52) + 1;
      weeks.add(w);
    }
  }

  return Array.from(weeks).sort((a, b) => a - b);
}

/**
 * Computes IST calendar scheduled date (YYYY-MM-DD) for Week N (1..52) of a calendar year.
 * Anchored so Q1 = W01-W13 (Jan-Mar), Q2 = W14-W26 (Apr-Jun), Q3 = W27-W39 (Jul-Sep), Q4 = W40-W52 (Oct-Dec).
 */
export function getScheduledDateForWeek(year: number, weekNumber: number): string {
  const safeYear = Math.max(2020, Math.min(2100, Math.floor(year)));
  const safeWeek = Math.max(1, Math.min(52, Math.floor(weekNumber)));
  const jan1UtcMs = Date.UTC(safeYear, 0, 1, 0, 0, 0);
  // End of each 7-day maintenance week window (giving technicians the week window before marking overdue)
  const targetMs = jan1UtcMs + (safeWeek * 7 - 1) * 24 * 60 * 60 * 1000;
  const maxYearEndMs = Date.UTC(safeYear, 11, 31, 0, 0, 0);
  const clampedMs = Math.min(targetMs, maxYearEndMs);
  return new Date(clampedMs).toISOString().slice(0, 10);
}

export function formatWeekLabel(weekNumber: number): string {
  return `W${String(Math.max(1, Math.min(52, Math.floor(weekNumber)))).padStart(2, "0")}`;
}

export function getQuarterWeeks(quarter?: string | null): number[] | null {
  const q = String(quarter || "").toUpperCase().trim();
  if (q === "Q1") return Array.from({ length: 13 }, (_, i) => i + 1);
  if (q === "Q2") return Array.from({ length: 13 }, (_, i) => i + 14);
  if (q === "Q3") return Array.from({ length: 13 }, (_, i) => i + 27);
  if (q === "Q4") return Array.from({ length: 13 }, (_, i) => i + 40);
  return null;
}

/**
 * Evaluates live task status dynamically in IST: scheduled/in-progress tasks whose week window
 * ended before today (IST) surface as "overdue".
 */
export function evaluateEffectiveTaskStatus(
  rawStatus: string,
  scheduledDate: string,
  todayIstKey = toIstDateKey(new Date())
): PpmTaskStatus {
  const s = String(rawStatus || "sched").toLowerCase() as PpmTaskStatus;
  if (s === "done" || s === "skipped" || s === "overdue") return s;
  if (scheduledDate && scheduledDate < todayIstKey) {
    return "overdue";
  }
  return s === "progress" ? "progress" : "sched";
}

export interface PpmStatsSummary {
  totalTasks: number;
  doneTasks: number;
  overdueTasks: number;
  inProgressTasks: number;
  scheduledTasks: number;
  skippedTasks: number;
  dueToDateTasks: number;
  onSchedulePct: number;
}

export function computePpmStats(
  tasks: Array<{ status: string; scheduledDate: string }>,
  todayIstKey = toIstDateKey(new Date())
): PpmStatsSummary {
  let totalTasks = 0;
  let doneTasks = 0;
  let overdueTasks = 0;
  let inProgressTasks = 0;
  let scheduledTasks = 0;
  let skippedTasks = 0;
  let dueToDateTasks = 0;

  for (const t of tasks) {
    totalTasks++;
    const effective = evaluateEffectiveTaskStatus(t.status, t.scheduledDate, todayIstKey);
    if (effective === "done") {
      doneTasks++;
      dueToDateTasks++;
    } else if (effective === "overdue") {
      overdueTasks++;
      dueToDateTasks++;
    } else if (effective === "progress") {
      inProgressTasks++;
      if (t.scheduledDate <= todayIstKey) dueToDateTasks++;
    } else if (effective === "skipped") {
      skippedTasks++;
    } else {
      scheduledTasks++;
      if (t.scheduledDate <= todayIstKey) dueToDateTasks++;
    }
  }

  const onSchedulePct =
    dueToDateTasks > 0
      ? Math.max(0, Math.min(100, Math.round((doneTasks / dueToDateTasks) * 100)))
      : 100;

  return {
    totalTasks,
    doneTasks,
    overdueTasks,
    inProgressTasks,
    scheduledTasks,
    skippedTasks,
    dueToDateTasks,
    onSchedulePct,
  };
}

export function generatePpmQrToken(): string {
  return `OXPPM-${crypto.randomBytes(12).toString("base64url")}`;
}

export function canRoleReadPpm(role: string): boolean {
  return [
    "super_admin",
    "org_admin",
    "owner",
    "client_principal",
    "asset_manager",
    "property_manager",
    "facility_manager",
    "admin_ops",
    "auditor",
    "vendor",
    "security_manager",
  ].includes(role);
}

export function canRoleWritePpm(role: string): boolean {
  return [
    "super_admin",
    "org_admin",
    "owner",
    "client_principal",
    "asset_manager",
    "property_manager",
    "facility_manager",
    "admin_ops",
  ].includes(role);
}

function sanitizeRequestedOrgId(requestedOrgId?: string | null): string {
  const clean = String(requestedOrgId || "").trim();
  if (!clean || clean.toLowerCase() === "default_org") return "";
  return clean;
}

export async function resolvePpmOrgIdForCaller(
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
        const ownHasSub = await hasActivePpmSubscription(auth.orgId);
        if (!ownHasSub) {
          for (const candidateOrgId of memberOrgIds) {
            if (await hasActivePpmSubscription(candidateOrgId)) {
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

export async function hasActivePpmSubscription(orgId: string, callerEmail?: string | null): Promise<boolean> {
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
      if (["PPM", "CAFM"].includes(code)) return true;
    }

    for (const s of subs) {
      if (s.endsAt && new Date(s.endsAt) < now) continue;
      if (getPpmEntitlements(s.planName).tier !== "none") return true;
    }

    for (const s of suiteSubs) {
      if (s.isAllInOne || getPpmEntitlements(s.planId).tier !== "none" || getPpmEntitlements(s.planName).tier !== "none") {
        return true;
      }
    }
  } catch (err) {
    console.warn("PPM subscription check error:", err);
  }
  return false;
}

export async function requirePpmSubscription(
  orgId: string,
  isSuperAdmin?: boolean,
  callerEmail?: string | null
): Promise<NextResponse | null> {
  if (isSuperAdmin) return null;
  if (!orgId) {
    return NextResponse.json(
      {
        success: false,
        code: "PPM_SUBSCRIPTION_REQUIRED",
        message: "Active 52-Week PPM or CAFM Suite subscription is required.",
      },
      { status: 402 }
    );
  }
  const active = await hasActivePpmSubscription(orgId, callerEmail);
  if (!active) {
    return NextResponse.json(
      {
        success: false,
        code: "PPM_SUBSCRIPTION_REQUIRED",
        message: "Active 52-Week PPM & Asset QR subscription required.",
      },
      { status: 402 }
    );
  }
  return null;
}

export async function getPpmBuildingCapacity(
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
  const hasExplicitSelection = Array.isArray(rules.ppm_property_ids);
  const activatedPropertyIds: string[] = hasExplicitSelection
    ? Array.from(
        new Set<string>(
          rules.ppm_property_ids.map((id: any) => String(id).trim()).filter(Boolean)
        )
      )
    : [];

  let licensedBuildings = Number(rules.ppm_licensed_building_count || 0);
  let hasCafm = Boolean(rules.ppm_unlimited_buildings);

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
      if (String(e.productCode || "").toUpperCase() === "CAFM") {
        hasCafm = true;
      }
    }

    for (const s of suiteSubs) {
      if (s.isAllInOne || getPpmEntitlements(s.planName).tier === "cafm" || getPpmEntitlements(s.planId).tier === "cafm") {
        hasCafm = true;
      }
    }

    if (!licensedBuildings || licensedBuildings <= 0) {
      for (const s of subs) {
        if (s.endsAt && new Date(s.endsAt) < now) continue;
        if (getPpmEntitlements(s.planName).tier === "cafm") hasCafm = true;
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

/**
 * Enforces standalone per-building PPM slot limits both when explicit buildings
 * are pinned AND as a hard fallback counting distinct properties with active assets.
 */
export async function assertPpmPropertySlotAllowed(
  orgId: string,
  propertyId: string,
  isSuperAdmin?: boolean,
  callerEmail?: string | null
): Promise<NextResponse | null> {
  const capacity = await getPpmBuildingCapacity(orgId, isSuperAdmin, callerEmail);
  if (capacity.unlimited) return null;

  if (capacity.hasExplicitSelection && !capacity.activatedPropertyIds.includes(propertyId)) {
    return NextResponse.json(
      {
        success: false,
        code: "PPM_BUILDING_NOT_ACTIVATED",
        message: "Selected building is not activated under your PPM plan slot. Manage Licensed Buildings or upgrade.",
      },
      { status: 403 }
    );
  }

  const activeAssetProps = await db
    .select({ propertyId: ppmAssets.propertyId })
    .from(ppmAssets)
    .where(and(eq(ppmAssets.orgId, orgId), ne(ppmAssets.status, "retired")));

  const usedPropIds = new Set(activeAssetProps.map((r) => r.propertyId).filter(Boolean));
  if (!usedPropIds.has(propertyId) && usedPropIds.size >= capacity.licensedBuildings) {
    return NextResponse.json(
      {
        success: false,
        code: "PPM_BUILDING_LIMIT_REACHED",
        message: `Your PPM plan covers ${capacity.licensedBuildings} building slot(s) (${usedPropIds.size}/${capacity.licensedBuildings} used). Upgrade slots to add equipment to more properties.`,
      },
      { status: 403 }
    );
  }

  return null;
}

export async function recordPpmAuditLog(params: {
  orgId: string;
  actorEmail?: string | null;
  action: string;
  severity?: "info" | "warning" | "critical";
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
}): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      actorId: null,
      traceId: `PPM-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
      module: "ppm_maintenance",
      action: `[Org: ${params.orgId}] [Actor: ${params.actorEmail || "system"}] ${params.action}`,
      severity: params.severity || "info",
      isAiPrediction: false,
      humanOverrideAction:
        params.before !== undefined || params.after !== undefined
          ? JSON.stringify({ entityId: params.entityId ?? null, before: params.before, after: params.after })
          : null,
    });
  } catch (err) {
    console.warn("PPM audit log write failed (non-fatal):", err);
  }
}

export async function emitPpmOverdueAlertsIfNeeded(
  orgId: string,
  overdueTasks: Array<{ taskId: string; assetName: string; weekLabel: string; propertyName: string }>
): Promise<void> {
  if (overdueTasks.length === 0 || !UUID_REGEX.test(orgId)) return;
  try {
    const today = toIstDateKey(new Date());
    const existing = await db
      .select({ entityId: alertNotifications.entityId })
      .from(alertNotifications)
      .where(
        and(
          eq(alertNotifications.orgId, orgId),
          eq(alertNotifications.alertType, "ppm_overdue"),
          eq(alertNotifications.triggerDate, today)
        )
      );
    const seen = new Set(existing.map((e) => String(e.entityId || "")));

    for (const item of overdueTasks.slice(0, 10)) {
      if (seen.has(item.taskId)) continue;
      await db.insert(alertNotifications).values({
        orgId,
        alertType: "ppm_overdue",
        title: `Overdue PPM (${item.weekLabel}): ${item.assetName}`,
        message: `Preventive maintenance for ${item.assetName} at ${item.propertyName} (${item.weekLabel}) is overdue.`,
        entityType: "ppm_task",
        entityId: UUID_REGEX.test(item.taskId) ? item.taskId : null,
        severity: "warning",
        isRead: false,
        triggerDate: today,
      });
    }
  } catch (err) {
    console.warn("PPM overdue alert warning:", err);
  }
}

export async function validateOrgOwnedProperty(orgId: string, propertyId: string) {
  if (!UUID_REGEX.test(propertyId)) return null;
  const rows = await db
    .select({
      id: property.id,
      propertyName: property.property_name,
      city: property.city,
    })
    .from(property)
    .where(and(eq(property.id, propertyId), eq(property.org_id, orgId)))
    .limit(1);
  return rows[0] || null;
}
