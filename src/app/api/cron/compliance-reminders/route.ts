import { NextResponse } from "next/server";
import { db } from "@/db";
import { cmObligations } from "@/db/visitor-compliance-schema";
import { timingSafeEqualStr } from "@/lib/password-utils";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { runComplianceReminderCycle } from "@/lib/cm-reminder-engine";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function isAuthorizedCronRequest(req: Request): boolean {
  const configuredSecret = (process.env.CRON_SECRET || "").trim();
  if (!configuredSecret) return false;

  const authHeader = req.headers.get("authorization") || "";
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (bearer && timingSafeEqualStr(bearer, configuredSecret)) {
    return true;
  }

  const headerSecret = (req.headers.get("x-cron-secret") || "").trim();
  if (headerSecret && timingSafeEqualStr(headerSecret, configuredSecret)) {
    return true;
  }

  return false;
}

async function handleCronComplianceReminders(req: Request) {
  try {
    const cronAuthorized = isAuthorizedCronRequest(req);
    let orgIds: string[] = [];

    if (!cronAuthorized) {
      if (!isAuthenticated(req)) {
        return NextResponse.json(
          { error: "Unauthorized: Valid CRON_SECRET or authenticated Owner/Admin session required." },
          { status: 401 }
        );
      }
      const auth = getAuthContext(req);
      const role = (auth.role || "").toLowerCase();
      if (!auth.isSuperAdmin && !["owner", "org_admin", "compliance_manager", "property_manager"].includes(role)) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      if (!auth.isSuperAdmin) {
        orgIds = [auth.orgId];
      }
    }

    if (orgIds.length === 0) {
      const orgRows = await db
        .selectDistinct({ orgId: cmObligations.orgId })
        .from(cmObligations);
      orgIds = orgRows.map((r) => r.orgId).filter(Boolean);
    }

    const results = [];
    for (const orgId of orgIds) {
      const res = await runComplianceReminderCycle({ orgId, forceDispatch: false });
      results.push(res);
    }

    const sentOrgs = results.filter((r) => r.sentCount > 0 || r.simulatedCount > 0).length;
    return NextResponse.json({
      success: true,
      scannedOrgs: orgIds.length,
      dispatchedOrgs: sentOrgs,
      results,
    });
  } catch (err: any) {
    console.error("[CRON /api/cron/compliance-reminders] Error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to run compliance reminder cron" },
      { status: 500 }
    );
  }
}

export async function GET(req: Request) {
  return handleCronComplianceReminders(req);
}

export async function POST(req: Request) {
  return handleCronComplianceReminders(req);
}
