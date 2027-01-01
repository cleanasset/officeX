import { NextRequest, NextResponse } from "next/server";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_FINANCIAL_READ_ROLES } from "@/lib/rent-roll/permissions";
import { calculateCentrePnL } from "@/lib/rent-roll/flex/centre-pnl";

export async function GET(req: NextRequest) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!hasAllowedRole(auth, RR_FINANCIAL_READ_ROLES)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const { searchParams } = new URL(req.url);
    const propertyId = searchParams.get("property_id") || undefined;

    const pnlList = await calculateCentrePnL(auth.orgId, propertyId);

    return NextResponse.json({
      success: true,
      count: pnlList.length,
      centres: pnlList,
      data: pnlList,
    });
  } catch (err: any) {
    console.error("Centre P&L error:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
