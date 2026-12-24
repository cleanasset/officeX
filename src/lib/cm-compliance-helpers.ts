import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  auditLogs,
  entitlements,
  property,
  properties,
} from "@/db/schema";
import {
  cmObligations,
  cmEvidence,
  vcSubscriptions,
} from "@/db/visitor-compliance-schema";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { RentRollAuthContext } from "@/lib/rent-roll/auth-context";
import { getOrgVcSettings } from "@/lib/vc-visitor-helpers";
import { getComplianceEntitlements } from "@/lib/vc-entitlements";
import { resolveOrgSuiteSubscriptions } from "@/lib/subscription/org-plan-resolver";

export const COMPLIANCE_WEIGHT_MAP: Record<string, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

export function resolveComplianceOrgId(
  auth: RentRollAuthContext,
  requestedOrgId?: string | null
): string {
  if (auth.isSuperAdmin && requestedOrgId && requestedOrgId.trim()) {
    return requestedOrgId.trim();
  }
  return auth.orgId || "";
}

export function canRoleReadCompliance(role: string): boolean {
  return [
    "super_admin",
    "org_admin",
    "owner",
    "client_principal",
    "asset_manager",
    "property_manager",
    "facility_manager",
    "auditor",
    "admin_ops",
    "vendor",
    "tenant",
    "occupant",
    "approver",
  ].includes(role);
}

export function canRoleWriteCompliance(role: string): boolean {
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

export function canRoleApproveCompliance(role: string): boolean {
  return [
    "super_admin",
    "org_admin",
    "owner",
    "client_principal",
    "property_manager",
    "facility_manager",
    "approver",
  ].includes(role);
}

export function canRoleLogIncident(role: string): boolean {
  return [
    "super_admin",
    "org_admin",
    "owner",
    "client_principal",
    "property_manager",
    "facility_manager",
    "admin_ops",
    "vendor",
  ].includes(role);
}

export function isScopedExternalComplianceRole(role: string): boolean {
  return role === "vendor" || role === "tenant" || role === "occupant";
}

export function getCriticalityWeight(criticality?: string | null): number {
  const key = String(criticality || "medium").toLowerCase();
  return COMPLIANCE_WEIGHT_MAP[key] ?? 2;
}

export function evaluateObligationStatus(
  rec: {
    status?: string | null;
    nextDueDate?: string | Date | null;
    criticality?: string | null;
  },
  reminderWindowDays = 30,
  now = new Date()
): string {
  const baseStatus = String(rec.status || "compliant").toLowerCase();
  if (baseStatus === "waived") return "waived";
  if (baseStatus === "pending" || baseStatus === "pending_upload") return "pending";

  if (rec.nextDueDate) {
    const due = new Date(rec.nextDueDate);
    if (!Number.isNaN(due.getTime())) {
      const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
      const dueUtc = Date.UTC(due.getUTCFullYear(), due.getUTCMonth(), due.getUTCDate());
      const daysDiff = Math.ceil((dueUtc - todayUtc) / (1000 * 60 * 60 * 24));

      if (daysDiff < 0) {
        return String(rec.criticality || "").toLowerCase() === "critical"
          ? "critical_overdue"
          : "overdue";
      }
      if (daysDiff === 0 && baseStatus !== "compliant") {
        return "due";
      }
      if (daysDiff <= reminderWindowDays && baseStatus !== "waived") {
        return baseStatus === "compliant" ? "due_soon" : baseStatus;
      }
    }
  }

  return baseStatus;
}

export function evaluateEvidenceExpiryStatus(
  expiryDate?: string | Date | null,
  verificationStatus?: string | null,
  expiringWindowDays = 30,
  now = new Date()
): "verified_valid" | "expiring_soon" | "expired" | "pending" | "rejected" | "permanent" {
  const vStatus = String(verificationStatus || "verified").toLowerCase();
  if (vStatus === "rejected") return "rejected";
  if (vStatus === "pending") return "pending";

  if (!expiryDate) return "permanent";
  const exp = new Date(expiryDate);
  if (Number.isNaN(exp.getTime())) return "permanent";

  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const expUtc = Date.UTC(exp.getUTCFullYear(), exp.getUTCMonth(), exp.getUTCDate());
  const daysLeft = Math.ceil((expUtc - todayUtc) / (1000 * 60 * 60 * 24));

  if (daysLeft < 0) return "expired";
  if (daysLeft <= expiringWindowDays) return "expiring_soon";
  return "verified_valid";
}

export function computeNextDueDate(currentDueDate: string | Date, frequency: string): string | null {
  const freq = String(frequency || "annual").toLowerCase();
  if (freq === "one_time" || freq === "permanent") return null;

  const base = new Date(currentDueDate);
  if (Number.isNaN(base.getTime())) return null;

  const next = new Date(base.getTime());
  if (freq === "monthly") next.setUTCMonth(next.getUTCMonth() + 1);
  else if (freq === "quarterly") next.setUTCMonth(next.getUTCMonth() + 3);
  else if (freq === "half_yearly" || freq === "biannual") next.setUTCMonth(next.getUTCMonth() + 6);
  else if (freq === "biennial") next.setUTCFullYear(next.getUTCFullYear() + 2);
  else if (freq === "triennial") next.setUTCFullYear(next.getUTCFullYear() + 3);
  else next.setUTCFullYear(next.getUTCFullYear() + 1); // annual / default

  return next.toISOString().split("T")[0];
}

export function computeWeightedComplianceSummary<
  T extends {
    status?: string | null;
    nextDueDate?: string | Date | null;
    criticality?: string | null;
  }
>(
  records: T[],
  reminderWindowDays = 30
) {
  const now = new Date();
  let totalWeight = 0;
  let compliantWeight = 0;
  let overdueCount = 0;
  let criticalOverdueCount = 0;
  let dueSoonCount = 0;
  let compliantCount = 0;
  let waivedCount = 0;
  let pendingCount = 0;

  const evaluated = records.map((rec) => {
    const weight = getCriticalityWeight(rec.criticality);
    totalWeight += weight;

    const computedStatus = evaluateObligationStatus(rec, reminderWindowDays, now);
    if (computedStatus === "compliant" || computedStatus === "waived") {
      compliantWeight += weight;
      if (computedStatus === "waived") waivedCount++;
      else compliantCount++;
    } else if (computedStatus === "pending") {
      pendingCount++;
    } else if (computedStatus === "critical_overdue") {
      criticalOverdueCount++;
      overdueCount++;
    } else if (computedStatus === "overdue" || computedStatus === "due") {
      overdueCount++;
    } else if (computedStatus === "due_soon") {
      dueSoonCount++;
      // Due soon is still valid until due date passes
      compliantWeight += weight;
    }

    return {
      ...rec,
      weight,
      computedStatus,
    };
  });

  const complianceScore =
    totalWeight > 0 ? Math.round((compliantWeight / totalWeight) * 100) : 0;

  return {
    evaluated,
    summary: {
      totalObligations: records.length,
      complianceScore,
      overdueCount,
      criticalOverdueCount,
      dueSoonCount,
      compliantCount,
      waivedCount,
      pendingCount,
    },
  };
}

export interface ChecklistItemInput {
  id?: string;
  label: string;
  passed: boolean;
  weight?: number;
  isCritical?: boolean;
  remarks?: string;
  severity?: "low" | "medium" | "high" | "critical";
}

export function evaluateChecklistResult(checklist: ChecklistItemInput[]): {
  score: number;
  criticalFailed: boolean;
  status: "passed" | "failed";
  failedItems: ChecklistItemInput[];
} {
  if (!Array.isArray(checklist) || checklist.length === 0) {
    return { score: 100, criticalFailed: false, status: "passed", failedItems: [] };
  }

  let totalWeight = 0;
  let passedWeight = 0;
  let criticalFailed = false;
  const failedItems: ChecklistItemInput[] = [];

  for (const item of checklist) {
    const w = Math.max(1, Number(item.weight) || 1);
    totalWeight += w;
    if (item.passed) {
      passedWeight += w;
    } else {
      failedItems.push(item);
      if (item.isCritical || item.severity === "critical") {
        criticalFailed = true;
      }
    }
  }

  const rawScore = totalWeight > 0 ? Math.round((passedWeight / totalWeight) * 1000) / 10 : 100;
  // Rule BR-C09: critical failure overrides overall outcome even if numeric score >= 70
  const status: "passed" | "failed" = criticalFailed || rawScore < 70 ? "failed" : "passed";

  return {
    score: rawScore,
    criticalFailed,
    status,
    failedItems,
  };
}

export async function getOrgCmProperties(orgId: string) {
  if (!orgId) return [];
  const rows = await db
    .select({
      id: property.id,
      orgId: property.org_id,
      propertyCode: property.property_code,
      propertyName: property.property_name,
      propertyType: property.property_type,
      address: property.address,
      city: property.city,
      state: property.state,
      postalCode: property.postal_code,
      totalAreaSqft: property.total_leasable_area_sqft,
      createdAt: property.created_at,
    })
    .from(property)
    .where(and(eq(property.org_id, orgId), sql`${property.deleted_at} IS NULL`))
    .orderBy(desc(property.created_at));
  return rows;
}

export async function getOrgCmPropertyIds(orgId: string): Promise<string[]> {
  const rows = await getOrgCmProperties(orgId);
  return rows.map((r) => r.id);
}

export async function resolveOrValidateOrgProperty(
  orgId: string,
  requestedPropertyId?: string | null,
  requestedPropertyName?: string | null
): Promise<{
  propertyId: string | null;
  propertyName: string;
  error?: string;
}> {
  const props = await getOrgCmProperties(orgId);

  if (requestedPropertyId && requestedPropertyId !== "ALL") {
    const match = props.find((p) => p.id === requestedPropertyId);
    if (!match) {
      // Fallback: check legacy `properties` table for this org in case property was created via marketplace
      const [legacyMatch] = await db
        .select({ id: properties.id, name: properties.name })
        .from(properties)
        .where(and(eq(properties.id, requestedPropertyId), eq(properties.orgId, orgId)))
        .limit(1);

      if (!legacyMatch) {
        return {
          propertyId: null,
          propertyName: "",
          error: "Property not found or belongs to another organization",
        };
      }
      return {
        propertyId: legacyMatch.id,
        propertyName: requestedPropertyName || legacyMatch.name,
      };
    }
    return {
      propertyId: match.id,
      propertyName: requestedPropertyName || match.propertyName,
    };
  }

  if (props.length > 0) {
    return {
      propertyId: props[0].id,
      propertyName: requestedPropertyName || props[0].propertyName,
    };
  }

  return {
    propertyId: null,
    propertyName: requestedPropertyName || "Organization Facility",
  };
}

export async function getOrgLicenseCapacity(orgId: string): Promise<{
  isSubscribed: boolean;
  licensedPropertyCount: number;
  unlimitedProperties: boolean;
  couponCode: string | null;
}> {
  const subs = await db
    .select()
    .from(vcSubscriptions)
    .where(and(eq(vcSubscriptions.orgId, orgId), eq(vcSubscriptions.status, "active")))
    .orderBy(desc(vcSubscriptions.createdAt));

  const now = new Date();
  const activeComplianceSub = subs.find((s) => {
    const isExpired = s.endsAt ? new Date(s.endsAt) < now : false;
    return !isExpired && getComplianceEntitlements(s.planName).tier !== "none";
  });

  if (activeComplianceSub) {
    const settings = await getOrgVcSettings(orgId).catch(() => null);
    const rules = (settings?.approvalRules as any) || {};
    const unlimited =
      Boolean(rules.unlimited_test_coupon) ||
      activeComplianceSub.couponCode === "OFFICEX001" ||
      String(activeComplianceSub.planName || "").toLowerCase().includes("cafm");

    return {
      isSubscribed: true,
      licensedPropertyCount: Number(rules.licensed_property_count || 1),
      unlimitedProperties: unlimited,
      couponCode: activeComplianceSub.couponCode,
    };
  }

  // Fallback check on general platform entitlements table (CAFM or COMPLIANCE)
  const entRows = await db
    .select()
    .from(entitlements)
    .where(and(eq(entitlements.orgId, orgId), eq(entitlements.status, "active")))
    .orderBy(desc(entitlements.updatedAt))
    .limit(5);

  const activeCmEnt = entRows.find((e) => {
    const code = String(e.productCode || "").toUpperCase();
    const validDate = !e.validUntil || new Date(e.validUntil) >= now;
    return validDate && (code === "CAFM" || code === "COMPLIANCE");
  });

  if (activeCmEnt) {
    const code = String(activeCmEnt.productCode || "").toUpperCase();
    return {
      isSubscribed: true,
      licensedPropertyCount: 1,
      unlimitedProperties: code === "CAFM",
      couponCode: null,
    };
  }

  // Also honor All-in-One / Suite subscriptions matching /api/vc/subscription/status
  const suiteSubs = await resolveOrgSuiteSubscriptions(orgId).catch(() => []);
  const matchingSuite = suiteSubs.find((s) => {
    const planStr = s.isAllInOne ? "cafm" : s.planName || s.planId;
    return getComplianceEntitlements(planStr).tier !== "none";
  });
  if (matchingSuite) {
    return {
      isSubscribed: true,
      licensedPropertyCount: 99,
      unlimitedProperties: true,
      couponCode: matchingSuite.couponCode || null,
    };
  }

  return {
    isSubscribed: false,
    licensedPropertyCount: 0,
    unlimitedProperties: false,
    couponCode: subs[0]?.couponCode || null,
  };
}

export async function requireComplianceSubscription(
  orgId: string,
  isSuperAdmin?: boolean
): Promise<NextResponse | null> {
  if (isSuperAdmin) return null;
  if (!orgId) {
    return NextResponse.json(
      { success: false, code: "SUBSCRIPTION_REQUIRED", message: "Compliance subscription required." },
      { status: 402 }
    );
  }
  const license = await getOrgLicenseCapacity(orgId);
  if (!license.isSubscribed) {
    return NextResponse.json(
      {
        success: false,
        code: "SUBSCRIPTION_REQUIRED",
        message:
          "Active Statutory Compliance subscription required (₹1,500/property/mo). You may add properties first and activate your plan in the dashboard.",
      },
      { status: 402 }
    );
  }
  return null;
}

export async function checkVendorPrerequisiteStatus(
  orgId: string,
  contractorName: string,
  vendorId?: string | null
): Promise<{
  hasExpiredPrerequisite: boolean;
  reason?: string;
}> {
  if (!orgId || (!contractorName && !vendorId)) {
    return { hasExpiredPrerequisite: false };
  }

  const normalized = contractorName.trim().toLowerCase();
  const orgObs = await db
    .select({
      id: cmObligations.id,
      requirement: cmObligations.requirement,
      ownerName: cmObligations.ownerName,
      category: cmObligations.category,
      nextDueDate: cmObligations.nextDueDate,
      status: cmObligations.status,
    })
    .from(cmObligations)
    .where(eq(cmObligations.orgId, orgId));

  const matchedObligations = orgObs.filter((o) => {
    const owner = String(o.ownerName || "").toLowerCase();
    const req = String(o.requirement || "").toLowerCase();
    const isVendorCat =
      String(o.category || "").toLowerCase().includes("vendor") ||
      String(o.category || "").toLowerCase().includes("labor");
    return (
      (normalized && (owner.includes(normalized) || req.includes(normalized))) ||
      (vendorId && (o.ownerName === vendorId || req.includes(String(vendorId).toLowerCase()))) ||
      (isVendorCat && normalized && owner.includes(normalized))
    );
  });

  if (matchedObligations.length === 0) {
    return { hasExpiredPrerequisite: false };
  }

  const obIds = matchedObligations.map((o) => o.id);
  const evRows = await db
    .select()
    .from(cmEvidence)
    .where(inArray(cmEvidence.obligationId, obIds));

  const now = new Date();
  for (const ob of matchedObligations) {
    const obStatus = evaluateObligationStatus(ob, 30, now);
    if (obStatus === "overdue" || obStatus === "critical_overdue") {
      return {
        hasExpiredPrerequisite: true,
        reason: `Prerequisite compliance obligation "${ob.requirement}" is overdue (${ob.nextDueDate}).`,
      };
    }
    const evForOb = evRows.filter((e) => e.obligationId === ob.id);
    for (const ev of evForOb) {
      const evState = evaluateEvidenceExpiryStatus(ev.expiryDate, ev.verificationStatus, 30, now);
      if (evState === "expired") {
        return {
          hasExpiredPrerequisite: true,
          reason: `Prerequisite certificate "${ev.documentName}" expired on ${ev.expiryDate}.`,
        };
      }
    }
  }

  return { hasExpiredPrerequisite: false };
}

export async function recordCmAuditLog(params: {
  orgId: string;
  actorEmail?: string | null;
  action: string;
  severity?: "info" | "warning" | "critical";
  module?: string;
}): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      traceId: `CM-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      module: params.module || "compliance",
      action: `[Org: ${params.orgId}] ${params.action} (Actor: ${params.actorEmail || "system"})`,
      severity: params.severity || "info",
      ipAddress: "internal",
      isAiPrediction: false,
    });
  } catch (err) {
    console.warn("Compliance audit log insert warning:", err);
  }
}
