import { NextResponse } from "next/server";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { timingSafeEqualStr } from "@/lib/password-utils";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { runAutonomousRentRollBillingCycle } from "@/lib/rent-roll/billing/auto-billing-engine";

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

async function handleCronBilling(req: Request) {
  try {
    const cronAuthorized = isAuthorizedCronRequest(req);
    let scopedOrgId: string | undefined = undefined;

    if (!cronAuthorized) {
      if (!isAuthenticated(req)) {
        return NextResponse.json(
          { error: "Unauthorized: Valid CRON_SECRET or authenticated Admin/Owner session required." },
          { status: 401 }
        );
      }

      const auth = getAuthContext(req);
      const role = (auth.role || "").toLowerCase();
      const canTriggerManually =
        auth.isSuperAdmin || role === "owner" || role === "org_admin" || role === "finance" || role === "finance_manager" || role === "finance_controller";
      if (!canTriggerManually) {
        return NextResponse.json(
          { error: "Forbidden: Only Super Admin or Property Owner may trigger auto-billing cycle." },
          { status: 403 }
        );
      }

      if (!auth.isSuperAdmin) {
        scopedOrgId = auth.orgId;
      }
    }

    const summary = await runAutonomousRentRollBillingCycle({ orgId: scopedOrgId });
    return NextResponse.json(summary, { status: 200 });
  } catch (err: unknown) {
    console.error("[CRON /api/cron/rent-roll-billing] Error:", err);
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : "Failed to execute auto-billing cycle" },
      { status: 500 }
    );
  }
}

export async function GET(req: Request) {
  return handleCronBilling(req);
}

export async function POST(req: Request) {
  if (!isAuthorizedCronRequest(req)) {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;
  }
  return handleCronBilling(req);
}
