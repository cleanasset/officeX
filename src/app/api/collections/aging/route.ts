import { NextRequest, NextResponse } from "next/server";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_FINANCIAL_READ_ROLES } from "@/lib/rent-roll/permissions";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { calculateAgingReport } from "@/lib/rent-roll/payments/aging-service";

export async function GET(req: NextRequest) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const auth = getAuthContext(req);
    if (!hasAllowedRole(auth, RR_FINANCIAL_READ_ROLES)) {
      return NextResponse.json({ error: "Forbidden: Role lacks collections aging access" }, { status: 403 });
    }

    const scope = await resolveWorkspaceDelegationScope(auth);
    const { searchParams } = new URL(req.url);
    const asOfDate = searchParams.get("as_of_date") || undefined;
    const propertyId = searchParams.get("property_id") || undefined;

    const report = await calculateAgingReport(
      auth.orgId,
      auth.clientAccountId,
      asOfDate,
      scope,
      auth.isSuperAdmin,
      propertyId
    );

    return NextResponse.json({
      success: true,
      ...report,
      data: report,
    });
  } catch (err: any) {
    console.error("Aging report failed:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
