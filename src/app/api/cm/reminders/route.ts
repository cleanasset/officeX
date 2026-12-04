import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { auditLogs } from "@/db/schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canRoleReadCompliance,
  canRoleWriteCompliance,
  requireComplianceSubscription,
  resolveComplianceOrgId,
} from "@/lib/cm-compliance-helpers";
import {
  collectComplianceAlertsForOrg,
  resolveComplianceAlertRecipients,
  runComplianceReminderCycle,
} from "@/lib/cm-reminder-engine";
import { getOrgVcSettings } from "@/lib/vc-visitor-helpers";
import { isSmtpConfigured } from "@/lib/email-service";
import { and, desc, like } from "drizzle-orm";

export const dynamic = "force-dynamic";

// GET /api/cm/reminders — Preview pending alerts, recipient emails & dispatch history
export async function GET(req: NextRequest) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleReadCompliance(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const orgId = resolveComplianceOrgId(auth, searchParams.get("orgId"));
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }

    const vcCfg = await getOrgVcSettings(orgId);
    const rules = (vcCfg?.approvalRules || {}) as Record<string, any>;
    const reminderDays = Number(rules.compliance_reminder_days ?? 30) || 30;
    const alerts = await collectComplianceAlertsForOrg(orgId, reminderDays);
    const { emails, orgName } = await resolveComplianceAlertRecipients(
      orgId,
      alerts,
      auth.userEmail ? [auth.userEmail] : []
    );

    const recentDispatches = await db
      .select({
        id: auditLogs.id,
        action: auditLogs.action,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .where(
        and(
          like(auditLogs.action, `%[Org: ${orgId}]%`),
          like(auditLogs.action, "%CM-REMINDER-DIGEST:%")
        )
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(5);

    return NextResponse.json({
      success: true,
      data: {
        orgName,
        reminderDays,
        emailEnabled: vcCfg.notificationChannels?.email !== false,
        smtpConfigured: isSmtpConfigured(),
        configuredEmails: Array.isArray(rules.compliance_alert_emails)
          ? rules.compliance_alert_emails
          : [],
        resolvedRecipients: emails,
        alertCount: alerts.length,
        criticalCount: alerts.filter((a) => a.severity === "critical").length,
        warningCount: alerts.filter((a) => a.severity === "warning").length,
        infoCount: alerts.filter((a) => a.severity === "info").length,
        alerts: alerts.slice(0, 20),
        lastDispatches: recentDispatches,
      },
    });
  } catch (err: any) {
    console.error("GET /api/cm/reminders error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to load compliance reminders" },
      { status: 500 }
    );
  }
}

// POST /api/cm/reminders — Trigger immediate compliance reminder emails (digest, single obligation, or verification test)
export async function POST(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleWriteCompliance(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json().catch(() => ({}));
    const orgId = resolveComplianceOrgId(auth, body.orgId);
    const subGate = await requireComplianceSubscription(orgId, auth.isSuperAdmin);
    if (subGate) return subGate;

    const targetEmails = Array.isArray(body.emails)
      ? body.emails.map((v: any) => String(v).trim()).filter(Boolean)
      : typeof body.testEmail === "string" && body.testEmail.trim()
        ? [body.testEmail.trim()]
        : [];

    const result = await runComplianceReminderCycle({
      orgId,
      forceDispatch: true,
      sendTestIfClear: Boolean(body.sendTestIfClear ?? true),
      targetEmails,
      obligationId: body.obligationId ? String(body.obligationId) : undefined,
      actorEmail: auth.userEmail ?? undefined,
    });

    if (result.recipients.length === 0) {
      return NextResponse.json(
        {
          success: false,
          message:
            result.skipped ||
            "No valid recipient email address found. Add alert recipient emails in Alerts & Settings first.",
        },
        { status: 400 }
      );
    }

    const deliveryMode =
      result.sentCount > 0
        ? `Sent email to ${result.recipients.join(", ")}`
        : result.simulatedCount > 0
          ? `Reminder queued/simulated (SMTP inactive) for ${result.recipients.join(", ")}`
          : result.skipped || "Reminder processed";

    return NextResponse.json({
      success: true,
      message: `${deliveryMode} (${result.alertCount} compliance item${result.alertCount === 1 ? "" : "s"}).`,
      data: result,
    });
  } catch (err: any) {
    console.error("POST /api/cm/reminders error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to dispatch compliance reminders" },
      { status: 500 }
    );
  }
}
