import { db } from "@/db";
import { auditLogs, organizationMemberships, organizations, property, users } from "@/db/schema";
import { cmCapa, cmEvidence, cmObligations, cmPermits } from "@/db/visitor-compliance-schema";
import {
  evaluateEvidenceExpiryStatus,
  evaluateObligationStatus,
  getOrgCmPropertyIds,
  recordCmAuditLog,
} from "@/lib/cm-compliance-helpers";
import { getOrgLicenseCapacity } from "@/lib/cm-compliance-helpers";
import { getOrgVcSettings } from "@/lib/vc-visitor-helpers";
import { resolveOwnerRecipientEmails } from "@/lib/rent-roll/billing/auto-billing-engine";
import { getTodayYmdIst } from "@/lib/rent-roll/billing/lease-financial-engine";
import { getCanonicalAppUrl } from "@/lib/app-url";
import {
  ComplianceDigestEmailItem,
  isSmtpConfigured,
  sendComplianceReminderEmail,
} from "@/lib/email-service";
import { and, desc, eq, inArray, like, sql } from "drizzle-orm";

export interface ComplianceReminderAlert {
  id: string;
  kind: "obligation" | "certificate" | "capa" | "permit";
  title: string;
  message: string;
  propertyName: string;
  category: string;
  dueDate: string;
  statusLabel: string;
  tag: string;
  route: string;
  severity: "critical" | "warning" | "info";
  timestamp: string;
  ownerHint?: string | null;
}

const opportunisticCooldownByOrg = new Map<string, number>();

function isValidAlertEmail(email?: string | null): email is string {
  if (!email || typeof email !== "string") return false;
  const clean = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) return false;
  if (clean.endsWith("@officex.pro") || clean.endsWith("@example.com")) return false;
  return true;
}

/**
 * Collects live statutory compliance deadlines, overdue mandates, expiring
 * certificates, expiring contractor work permits, and due/overdue CAPAs.
 */
export async function collectComplianceAlertsForOrg(
  orgId: string,
  reminderDays = 30,
  targetObligationId?: string
): Promise<ComplianceReminderAlert[]> {
  const leadDays = Math.max(1, Math.min(90, Number(reminderDays) || 30));
  const now = new Date();
  const todayYmd = now.toISOString().split("T")[0];
  const soonPermitCutoff = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

  const [obligations, capas, orgPropIds] = await Promise.all([
    db.select().from(cmObligations).where(eq(cmObligations.orgId, orgId)),
    db.select().from(cmCapa).where(eq(cmCapa.ownerId, orgId)),
    getOrgCmPropertyIds(orgId),
  ]);

  const scopedObligations = targetObligationId
    ? obligations.filter((o) => o.id === targetObligationId)
    : obligations;

  const obIds = scopedObligations.map((o) => o.id);
  const obById = new Map(scopedObligations.map((o) => [o.id, o]));

  const [evidences, permits] = await Promise.all([
    obIds.length > 0 ? db.select().from(cmEvidence).where(inArray(cmEvidence.obligationId, obIds)) : [],
    !targetObligationId && orgPropIds.length > 0
      ? db.select().from(cmPermits).where(inArray(cmPermits.propertyId, orgPropIds))
      : [],
  ]);

  const alerts: ComplianceReminderAlert[] = [];

  // 1. Obligations (Overdue / Critical Overdue / Due Soon within reminderDays)
  for (const ob of scopedObligations) {
    const st = evaluateObligationStatus(ob, leadDays, now);
    if (st === "critical_overdue" || st === "overdue") {
      alerts.push({
        id: `cm-ob-${ob.id}`,
        kind: "obligation",
        title: st === "critical_overdue" ? `Critical Overdue: ${ob.requirement}` : `Overdue: ${ob.requirement}`,
        message: `${ob.propertyName || "Facility"} · Due ${ob.nextDueDate || "Now"} (${ob.category.replace(/_/g, " ")})`,
        propertyName: ob.propertyName || "Facility",
        category: ob.category.replace(/_/g, " "),
        dueDate: ob.nextDueDate || todayYmd,
        statusLabel: st === "critical_overdue" ? "CRITICAL OVERDUE" : "OVERDUE",
        tag: st === "critical_overdue" ? "CRITICAL COMPLIANCE" : "COMPLIANCE OVERDUE",
        route: "/vc/compliance",
        severity: st === "critical_overdue" ? "critical" : "warning",
        timestamp: new Date(ob.updatedAt).toISOString(),
        ownerHint: ob.ownerName,
      });
    } else if (st === "due_soon" || targetObligationId) {
      alerts.push({
        id: `cm-due-${ob.id}`,
        kind: "obligation",
        title: `Renewal Due Soon: ${ob.requirement}`,
        message: `${ob.propertyName || "Facility"} · Renewal due ${ob.nextDueDate || "Soon"}`,
        propertyName: ob.propertyName || "Facility",
        category: ob.category.replace(/_/g, " "),
        dueDate: ob.nextDueDate || "Scheduled",
        statusLabel: st === "due_soon" ? "DUE SOON" : st.toUpperCase(),
        tag: "RENEWAL REMINDER",
        route: "/vc/compliance/calendar",
        severity: "info",
        timestamp: new Date(ob.updatedAt).toISOString(),
        ownerHint: ob.ownerName,
      });
    }
  }

  // 2. Expiring or Expired Certificates (Evidence Vault)
  for (const ev of evidences) {
    if (!ev.expiryDate) continue;
    const evStatus = evaluateEvidenceExpiryStatus(ev.expiryDate, ev.verificationStatus, leadDays, now);
    const parentOb = ev.obligationId ? obById.get(ev.obligationId) : undefined;
    if (evStatus === "expired" || evStatus === "expiring_soon") {
      alerts.push({
        id: `cm-ev-${ev.id}`,
        kind: "certificate",
        title:
          evStatus === "expired"
            ? `Certificate Expired: ${ev.documentName}`
            : `Certificate Expiring Soon: ${ev.documentName}`,
        message: `${parentOb?.propertyName || "Facility"} · Expiry ${ev.expiryDate}`,
        propertyName: parentOb?.propertyName || "Facility",
        category: "Evidence Vault",
        dueDate: String(ev.expiryDate),
        statusLabel: evStatus === "expired" ? "EXPIRED CERT" : "EXPIRING SOON",
        tag: evStatus === "expired" ? "CERTIFICATE EXPIRED" : "CERTIFICATE EXPIRY",
        route: "/vc/compliance/evidence",
        severity: evStatus === "expired" ? "critical" : "warning",
        timestamp: new Date(ev.createdAt).toISOString(),
      });
    }
  }

  // 3. CAPAs (Overdue or due within 7 days)
  if (!targetObligationId) {
    const capaSoonDate = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString().split("T")[0];
    for (const c of capas) {
      if (c.status === "closed") continue;
      if (c.dueDate && c.dueDate < todayYmd) {
        alerts.push({
          id: `cm-capa-${c.id}`,
          kind: "capa",
          title: `CAPA Overdue: ${c.title}`,
          message: `Owner: ${c.ownerName} · Due ${c.dueDate}`,
          propertyName: "Facility Governance",
          category: "CAPA Action",
          dueDate: String(c.dueDate),
          statusLabel: "CAPA OVERDUE",
          tag: "CAPA OVERDUE",
          route: "/vc/compliance/capa",
          severity: c.priority === "critical" ? "critical" : "warning",
          timestamp: new Date(c.createdAt).toISOString(),
          ownerHint: c.ownerName,
        });
      } else if (c.dueDate && c.dueDate <= capaSoonDate) {
        alerts.push({
          id: `cm-capa-soon-${c.id}`,
          kind: "capa",
          title: `CAPA Due Within 7 Days: ${c.title}`,
          message: `Owner: ${c.ownerName} · Due ${c.dueDate}`,
          propertyName: "Facility Governance",
          category: "CAPA Action",
          dueDate: String(c.dueDate),
          statusLabel: "CAPA DUE SOON",
          tag: "CAPA REMINDER",
          route: "/vc/compliance/capa",
          severity: "info",
          timestamp: new Date(c.createdAt).toISOString(),
          ownerHint: c.ownerName,
        });
      }
    }

    // 4. Contractor Permits expiring within 7 days
    for (const pt of permits) {
      if (!pt.validTo) continue;
      if ((pt.status === "approved" || pt.status === "active") && new Date(pt.validTo) <= soonPermitCutoff) {
        const isExpired = new Date(pt.validTo) < now;
        alerts.push({
          id: `cm-ptw-${pt.id}`,
          kind: "permit",
          title: isExpired
            ? `Work Permit Expired: ${pt.permitNumber}`
            : `Work Permit Expiring: ${pt.permitNumber}`,
          message: `${pt.propertyName || "Site"} · Contractor ${pt.contractorName}`,
          propertyName: pt.propertyName || "Site",
          category: "Permit to Work",
          dueDate: new Date(pt.validTo).toISOString().split("T")[0],
          statusLabel: isExpired ? "PERMIT EXPIRED" : "EXPIRING SOON",
          tag: "PERMIT REMINDER",
          route: "/vc/compliance/permits",
          severity: isExpired ? "warning" : "info",
          timestamp: new Date(pt.createdAt).toISOString(),
        });
      }
    }
  }

  const rank: Record<string, number> = { critical: 0, warning: 1, info: 2 };
  alerts.sort((a, b) => {
    const rDiff = (rank[a.severity] ?? 9) - (rank[b.severity] ?? 9);
    if (rDiff !== 0) return rDiff;
    return a.dueDate.localeCompare(b.dueDate);
  });

  return alerts;
}

/**
 * Resolves verified email addresses for Compliance alerts:
 * org alert list + org members/owners + property contacts + obligation owner emails.
 */
export async function resolveComplianceAlertRecipients(
  orgId: string,
  alerts: ComplianceReminderAlert[],
  extraEmails: string[] = []
): Promise<{ emails: string[]; orgName: string; primaryName: string }> {
  const vcCfg = await getOrgVcSettings(orgId);
  const rules = (vcCfg?.approvalRules || {}) as Record<string, any>;

  const emailSet = new Set<string>();
  const configuredList: string[] = Array.isArray(rules.compliance_alert_emails)
    ? rules.compliance_alert_emails
    : [];
  for (const em of [...configuredList, ...extraEmails]) {
    if (isValidAlertEmail(em)) emailSet.add(em.trim().toLowerCase());
  }

  for (const al of alerts) {
    if (al.ownerHint && isValidAlertEmail(al.ownerHint)) {
      emailSet.add(al.ownerHint.trim().toLowerCase());
    }
  }

  let orgName = "OfficeX Portfolio";
  let primaryName = "Compliance Lead";

  try {
    const [orgRow] = await db
      .select({ name: organizations.name })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    if (orgRow?.name) orgName = orgRow.name;
  } catch {}

  try {
    const memberRows = await db
      .select({ email: users.email, fullName: users.fullName })
      .from(organizationMemberships)
      .innerJoin(users, eq(organizationMemberships.userId, users.id))
      .where(eq(organizationMemberships.organizationId, orgId));
    for (const m of memberRows) {
      if (isValidAlertEmail(m.email)) {
        emailSet.add(m.email.trim().toLowerCase());
        if (m.fullName && primaryName === "Compliance Lead") primaryName = m.fullName;
      }
    }
  } catch {}

  try {
    const props = await db
      .select({ sourceRowId: property.source_row_id })
      .from(property)
      .where(and(eq(property.org_id, orgId), sql`${property.deleted_at} IS NULL`));
    const ownerResolved = await resolveOwnerRecipientEmails({
      orgId,
      propertySourceRowIds: props.map((p) => p.sourceRowId),
    });
    for (const em of ownerResolved.emails) {
      if (isValidAlertEmail(em)) emailSet.add(em.trim().toLowerCase());
    }
    if (ownerResolved.primaryName && primaryName === "Compliance Lead") {
      primaryName = ownerResolved.primaryName;
    }
  } catch {}

  return { emails: Array.from(emailSet), orgName, primaryName };
}

export interface ComplianceReminderRunResult {
  success: boolean;
  skipped?: string;
  orgId: string;
  alertCount: number;
  recipients: string[];
  sentCount: number;
  simulatedCount: number;
  smtpConfigured: boolean;
  alerts: ComplianceReminderAlert[];
}

export async function runComplianceReminderCycle(params: {
  orgId: string;
  forceDispatch?: boolean;
  sendTestIfClear?: boolean;
  targetEmails?: string[];
  obligationId?: string;
  actorEmail?: string;
}): Promise<ComplianceReminderRunResult> {
  const {
    orgId,
    forceDispatch = false,
    sendTestIfClear = false,
    targetEmails = [],
    obligationId,
    actorEmail,
  } = params;

  const license = await getOrgLicenseCapacity(orgId);
  if (!license.isSubscribed && !forceDispatch) {
    return {
      success: true,
      skipped: "No active Compliance subscription",
      orgId,
      alertCount: 0,
      recipients: [],
      sentCount: 0,
      simulatedCount: 0,
      smtpConfigured: isSmtpConfigured(),
      alerts: [],
    };
  }

  const vcCfg = await getOrgVcSettings(orgId);
  const rules = (vcCfg?.approvalRules || {}) as Record<string, any>;
  if (!forceDispatch && vcCfg.notificationChannels?.email === false) {
    return {
      success: true,
      skipped: "Email alerts disabled in settings",
      orgId,
      alertCount: 0,
      recipients: [],
      sentCount: 0,
      simulatedCount: 0,
      smtpConfigured: isSmtpConfigured(),
      alerts: [],
    };
  }

  const reminderDays = Number(rules.compliance_reminder_days ?? 30) || 30;
  const todayYmd = getTodayYmdIst();
  const digestMarker = `CM-REMINDER-DIGEST:${todayYmd}`;

  if (!forceDispatch) {
    try {
      const existingDigest = await db
        .select({ id: auditLogs.id })
        .from(auditLogs)
        .where(
          and(
            like(auditLogs.action, `%[Org: ${orgId}]%`),
            like(auditLogs.action, `%${digestMarker}%`)
          )
        )
        .limit(1);
      if (existingDigest.length > 0) {
        return {
          success: true,
          skipped: `Daily digest already sent for ${todayYmd}`,
          orgId,
          alertCount: 0,
          recipients: [],
          sentCount: 0,
          simulatedCount: 0,
          smtpConfigured: isSmtpConfigured(),
          alerts: [],
        };
      }
    } catch {}
  }

  const alerts = await collectComplianceAlertsForOrg(orgId, reminderDays, obligationId);
  if (alerts.length === 0 && !sendTestIfClear) {
    return {
      success: true,
      skipped: "No overdue, expiring, or upcoming compliance items",
      orgId,
      alertCount: 0,
      recipients: [],
      sentCount: 0,
      simulatedCount: 0,
      smtpConfigured: isSmtpConfigured(),
      alerts: [],
    };
  }

  const extra = actorEmail ? [...targetEmails, actorEmail] : targetEmails;
  const { emails, orgName, primaryName } = await resolveComplianceAlertRecipients(orgId, alerts, extra);
  const recipients = targetEmails.length > 0 ? emails.filter((e) => targetEmails.map((t) => t.toLowerCase().trim()).includes(e) || extra.includes(e)) : emails;
  const finalRecipients = recipients.length > 0 ? recipients : emails;

  if (finalRecipients.length === 0) {
    return {
      success: true,
      skipped: "No valid recipient email address configured",
      orgId,
      alertCount: alerts.length,
      recipients: [],
      sentCount: 0,
      simulatedCount: 0,
      smtpConfigured: isSmtpConfigured(),
      alerts,
    };
  }

  const overdueTotal = alerts.filter((a) => a.severity === "critical" || a.severity === "warning").length;
  const portalUrl = `${getCanonicalAppUrl()}/vc/compliance`;
  const emailItems: ComplianceDigestEmailItem[] = alerts.map((a) => ({
    title: a.title,
    propertyName: a.propertyName,
    category: a.category,
    dueDate: a.dueDate,
    statusLabel: a.statusLabel,
    severity: a.severity,
  }));

  const subject =
    alerts.length === 0
      ? `[OfficeX Compliance] Test Alert — All Statutory Records Up to Date`
      : overdueTotal > 0
        ? `[Action Required] ${overdueTotal} Statutory Compliance Alert${overdueTotal === 1 ? "" : "s"} (${orgName})`
        : `[Compliance Reminder] ${alerts.length} Upcoming Renewal${alerts.length === 1 ? "" : "s"} (${orgName})`;

  const headline =
    alerts.length === 0
      ? "Compliance Alert System Verified"
      : `${alerts.length} Statutory Compliance Reminder${alerts.length === 1 ? "" : "s"}`;

  const summaryText =
    alerts.length === 0
      ? `This test confirmation confirms that Dashboard & Email notifications are configured cleanly for ${orgName}. Upcoming renewals within ${reminderDays} days and overdue obligations will appear here automatically.`
      : `Your organization has ${overdueTotal} urgent/overdue items and ${alerts.length - overdueTotal} upcoming renewals within your ${reminderDays}-day reminder window. Review and upload certificates below.`;

  let sentCount = 0;
  let simulatedCount = 0;

  for (const to of finalRecipients) {
    const res = await sendComplianceReminderEmail({
      to,
      recipientName: primaryName,
      orgName,
      subject,
      headline,
      summaryText,
      items: emailItems,
      portalUrl,
    });
    if (res.success) {
      if (res.simulated) simulatedCount++;
      else sentCount++;
    }
  }

  await recordCmAuditLog({
    orgId,
    actorEmail: actorEmail || "system-reminder-engine",
    action: `[${digestMarker}] Dispatched Compliance reminder email (${alerts.length} alerts) to ${finalRecipients.join(", ")}`,
  });

  return {
    success: true,
    orgId,
    alertCount: alerts.length,
    recipients: finalRecipients,
    sentCount,
    simulatedCount,
    smtpConfigured: isSmtpConfigured(),
    alerts,
  };
}

/**
 * Throttled background hook invoked when Compliance Dashboard / Notifications load.
 * Runs at most once every 15 minutes in-memory and enforces daily DB deduplication.
 */
export function triggerOpportunisticComplianceReminders(orgId: string, actorEmail?: string): void {
  if (!orgId) return;
  const now = Date.now();
  const prev = opportunisticCooldownByOrg.get(orgId) || 0;
  if (now - prev < 15 * 60 * 1000) return;
  opportunisticCooldownByOrg.set(orgId, now);

  void runComplianceReminderCycle({ orgId, forceDispatch: false, actorEmail }).catch((err) => {
    console.warn("Opportunistic compliance reminder notice:", err);
  });
}
