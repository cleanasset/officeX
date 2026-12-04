import { NextResponse } from "next/server";
import { runNightlyAlertEvaluation } from "@/lib/rent-roll/jobs/alert-evaluator";
import { requireAdmin } from "@/lib/api-auth-guard";
import { validateCsrf } from "@/lib/csrf";
import { timingSafeEqualStr } from "@/lib/password-utils";

export const revalidate = 0;

function hasValidCronBearer(req: Request): boolean {
  const configured = (process.env.CRON_SECRET || "").trim();
  if (!configured) return false;
  const authHeader = req.headers.get("authorization") || "";
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  return timingSafeEqualStr(bearer, configured);
}

export async function GET(req: Request) {
  try {
    if (!hasValidCronBearer(req)) {
      const guard = requireAdmin(req);
      if (guard.error) return guard.error;
    }
    const result = await runNightlyAlertEvaluation();
    return NextResponse.json({
      success: true,
      data: result,
      message: "Nightly alert evaluation executed successfully at 00:30 IST cadence.",
    });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to evaluate alert engine", message: err.message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    if (!hasValidCronBearer(req)) {
      const csrf = validateCsrf(req);
      if (!csrf.valid) {
        return NextResponse.json({ error: csrf.error || "CSRF validation failed." }, { status: 403 });
      }
      const guard = requireAdmin(req);
      if (guard.error) return guard.error;
    }
    const result = await runNightlyAlertEvaluation();
    return NextResponse.json({
      success: true,
      data: result,
      message: `Triggered alert engine: ${result.total_evaluated} alert instances updated in Exception Centre.`,
    });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to run alert job", message: err.message }, { status: 500 });
  }
}
