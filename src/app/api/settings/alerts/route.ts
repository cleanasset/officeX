import { NextResponse } from "next/server";
import { db } from "@/db";
import { rentRollConfigurations, alertNotifications } from "@/db/schema";
import { writeRentRollAuditLog } from "@/lib/rent-roll/audit-helper";
import { eq } from "drizzle-orm";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { isRestrictedDelegatedRole } from "@/lib/rent-roll/permissions";
import { validateCsrf } from "@/lib/csrf";

export const revalidate = 0;

const DEFAULT_ALERT_RULES = [
  {
    code: "AL-01",
    name: "Contract Expiry Cadence",
    category: "contract",
    trigger_offsets: [365, 180, 90, 60, 30],
    severity: "critical",
    recipients: ["property_manager", "leasing_manager", "asset_manager"],
    channels: { in_app: true, email: true, whatsapp: false },
    auto_resolves: "Renewal deal won or exit recorded",
    status: "active",
  },
  {
    code: "AL-02",
    name: "Lock-in End & Notice Window",
    category: "contract",
    trigger_offsets: [90, 60, 30],
    severity: "action",
    recipients: ["property_manager", "asset_manager"],
    channels: { in_app: true, email: true, whatsapp: false },
    auto_resolves: "Date passed",
    status: "active",
  },
  {
    code: "AL-03",
    name: "Rent Step Escalation Due",
    category: "contract",
    trigger_offsets: [90, 60, 30],
    severity: "action",
    recipients: ["finance_maker", "finance_checker", "asset_manager"],
    channels: { in_app: true, email: true, whatsapp: true },
    auto_resolves: "Step applied and approved",
    status: "active",
  },
  {
    code: "AL-04",
    name: "Escalation Due & Not Applied (Billing Error)",
    category: "billing",
    trigger_offsets: [0, 1, 7],
    severity: "critical",
    recipients: ["finance_checker", "org_admin"],
    channels: { in_app: true, email: true, whatsapp: true },
    auto_resolves: "Escalation applied in billing run",
    status: "active",
  },
  {
    code: "AL-05",
    name: "Holding Over Without Valid Lease",
    category: "contract",
    trigger_offsets: [1, 7, 30],
    severity: "critical",
    recipients: ["property_manager", "asset_manager", "org_admin"],
    channels: { in_app: true, email: true, whatsapp: false },
    auto_resolves: "Renewal signed or space vacating confirmed",
    status: "active",
  },
  {
    code: "AL-08",
    name: "Overdue Receivables Cadence",
    category: "collection",
    trigger_offsets: [1, 7, 30, 60, 90],
    severity: "action",
    recipients: ["tenant_admin", "finance_maker", "asset_manager"],
    channels: { in_app: true, email: true, whatsapp: true },
    auto_resolves: "Invoice settled or disputed",
    status: "active",
  },
  {
    code: "AL-11",
    name: "Insurance & Bank Guarantee Expiry",
    category: "compliance",
    trigger_offsets: [60, 30, 15],
    severity: "critical",
    recipients: ["finance_checker", "legal_counsel", "org_admin"],
    channels: { in_app: true, email: true, whatsapp: false },
    auto_resolves: "Renewed policy / BG certificate verified",
    status: "active",
  },
  {
    code: "AL-12",
    name: "Security Deposit Escalation Top-Up Shortfall",
    category: "compliance",
    trigger_offsets: [30, 0],
    severity: "action",
    recipients: ["finance_maker", "asset_manager"],
    channels: { in_app: true, email: true, whatsapp: false },
    auto_resolves: "Top-up deposit received / BG amended",
    status: "active",
  },
  {
    code: "AL-14",
    name: "Vacancy Ageing Threshold",
    category: "occupancy",
    trigger_offsets: [30, 60, 90],
    severity: "action",
    recipients: ["leasing_manager", "asset_manager"],
    channels: { in_app: true, email: true, whatsapp: false },
    auto_resolves: "New lease executed on unit",
    status: "active",
  },
  {
    code: "AL-15",
    name: "CAM Pool Reconciliation Due",
    category: "billing",
    trigger_offsets: [30, 15, 0],
    severity: "action",
    recipients: ["finance_maker", "property_manager"],
    channels: { in_app: true, email: true, whatsapp: false },
    auto_resolves: "Annual CAM true-up settled",
    status: "active",
  },
  {
    code: "AL-16",
    name: "Mandatory Compliance Documents Pending",
    category: "compliance",
    trigger_offsets: [7, 15, 30],
    severity: "critical",
    recipients: ["property_manager", "legal_counsel"],
    channels: { in_app: true, email: true, whatsapp: false },
    auto_resolves: "Executed lease / KYC uploaded & verified",
    status: "active",
  },
  {
    code: "AL-17",
    name: "Operator Mandate & Master/Sublease Mismatch",
    category: "compliance",
    trigger_offsets: [60, 30, 0],
    severity: "critical",
    recipients: ["owner_principal", "org_admin"],
    channels: { in_app: true, email: true, whatsapp: false },
    auto_resolves: "Mandate / head-lease tenure aligned",
    status: "active",
  },
  {
    code: "AL-18",
    name: "Unit Occupancy Status Change Alert",
    category: "occupancy",
    trigger_offsets: [0],
    severity: "action",
    recipients: ["property_manager", "asset_manager"],
    channels: { in_app: true, email: false, whatsapp: false },
    auto_resolves: "Acknowledged by manager",
    status: "active",
  },
];

export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const configKey = `alert_rules:${auth.orgId}`;

    let alertRules = DEFAULT_ALERT_RULES;
    try {
      const [row] = await db
        .select()
        .from(rentRollConfigurations)
        .where(eq(rentRollConfigurations.key, configKey))
        .limit(1);
      if (row && Array.isArray(row.value) && row.value.length > 0) {
        const savedMap = new Map((row.value as any[]).map((r) => [r.code, r]));
        alertRules = DEFAULT_ALERT_RULES.map((def) => {
          const saved = savedMap.get(def.code);
          return saved ? { ...def, ...saved } : def;
        });
      }
    } catch {}

    return NextResponse.json({ success: true, data: alertRules });
  } catch (err: any) {
    console.error("GET /api/settings/alerts error:", err);
    return NextResponse.json({ error: "Failed to fetch alert rules" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const csrf = validateCsrf(req);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed." }, { status: 403 });
    }
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const ALLOWED_ALERTS_WRITE = new Set(["owner", "org_admin", "owner_principal", "super_admin"]);
    if (!auth.isSuperAdmin && !ALLOWED_ALERTS_WRITE.has(auth.role)) {
      return NextResponse.json(
        { error: "Forbidden: Only owners or administrators can update alert rules." },
        { status: 403 }
      );
    }

    const body = await req.json();

    // Test-send channel check (RR-63)
    if (body.action === "test_send") {
      const ruleCode = String(body.ruleCode || "AL-01").trim();
      const ruleName = String(body.ruleName || "Test Alert Rule").trim();
      await db.insert(alertNotifications).values({
        orgId: auth.orgId,
        alertType: "rule_test",
        title: `[Test Alert] ${ruleCode}: ${ruleName}`,
        message: `Test notification dispatched for ${ruleCode} (${ruleName}) by ${auth.userEmail || auth.userId}.`,
        entityType: "alert_rule",
        entityId: null,
        severity: "info",
        isRead: false,
        triggerDate: new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0],
      });

      await writeRentRollAuditLog({
        orgId: auth.orgId,
        actorEmail: auth.userEmail,
        actorRole: auth.role,
        entityName: `Alert Rule ${ruleCode}`,
        action: "ALERT_TEST_SENT",
        newValues: {
          ruleCode,
          ruleName,
          source: "Settings > Alert Rules",
        },
      }).catch(() => {});

      return NextResponse.json({
        success: true,
        message: `Test notification for ${ruleCode} dispatched to your Alerts Bell & logged in Audit Trail.`,
      });
    }

    const incomingRules = Array.isArray(body.rules) ? body.rules : Array.isArray(body) ? body : null;
    if (!incomingRules) {
      return NextResponse.json({ error: "Expected 'rules' array." }, { status: 400 });
    }

    const normalizedRules = incomingRules.map((r: any) => ({
      code: String(r.code || "").trim(),
      name: String(r.name || "").trim(),
      category: String(r.category || "contract"),
      trigger_offsets: Array.isArray(r.trigger_offsets)
        ? r.trigger_offsets.map((n: any) => Number(n)).filter((n: number) => Number.isFinite(n) && n >= 0)
        : [30],
      severity: r.severity === "critical" ? "critical" : "action",
      recipients: Array.isArray(r.recipients) ? r.recipients.map(String) : ["org_admin"],
      channels: {
        in_app: Boolean(r.channels?.in_app),
        email: Boolean(r.channels?.email),
        whatsapp: Boolean(r.channels?.whatsapp),
      },
      auto_resolves: String(r.auto_resolves || "Resolved manually"),
      status: r.status === "paused" ? "paused" : "active",
    }));

    const configKey = `alert_rules:${auth.orgId}`;
    await db
      .insert(rentRollConfigurations)
      .values({
        orgId: null,
        key: configKey,
        value: normalizedRules,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: rentRollConfigurations.key,
        set: { value: normalizedRules, updatedAt: new Date() },
      });

    await writeRentRollAuditLog({
      orgId: auth.orgId,
      actorEmail: auth.userEmail,
      actorRole: auth.role,
      entityName: "Portfolio Alert Rules",
      action: "ALERT_RULES_UPDATED",
      newValues: {
        rulesCount: normalizedRules.length,
        source: "Settings > Alert Rules",
      },
    }).catch(() => {});

    return NextResponse.json({
      success: true,
      message: "Alert rules configuration saved to database.",
      data: normalizedRules,
    });
  } catch (err: any) {
    console.error("POST /api/settings/alerts error:", err);
    return NextResponse.json({ error: "Failed to update alert rules" }, { status: 500 });
  }
}
