import { NextResponse } from "next/server";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { getVisitorComplianceDb, createOrApprovePermit } from "@/lib/visitor-compliance-store";

export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (auth.role === "occupant" || auth.role === "tenant") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const { searchParams } = new URL(req.url);
    const orgId = auth.orgId || (auth.isSuperAdmin ? (searchParams.get("orgId") || "platform") : "");
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }
    const propertyId = searchParams.get("propertyId") || "";

    const db = await getVisitorComplianceDb(orgId);
    let permits = db.permits || [];

    if (propertyId && propertyId !== "ALL" && propertyId !== "Commercial Asset") {
      const p = propertyId.toLowerCase().trim();
      permits = permits.filter(x => !x.propertyId || x.propertyId.toLowerCase() === p);
    }

    return NextResponse.json({
      totalPermits: permits.length,
      activeCount: permits.filter(p => p.status === "active").length,
      pendingCount: permits.filter(p => p.status === "pending_approval").length,
      blockedCount: permits.filter(p => p.status === "approval_blocked").length,
      permits
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (["occupant", "tenant", "auditor", "leasing_manager"].includes(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const body = await req.json();
    const {
      permitType = "HOT_WORK",
      title,
      contractor,
      location,
      validFrom,
      validTo,
      riskControls,
      // For approval requests (BR-C11, C-029)
      isApprovalAction = false,
      permitId,
      vendorPrerequisiteValid = true,
      approver
    } = body;

    const orgId = auth.orgId || (auth.isSuperAdmin ? (body?.orgId || "platform") : "");
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }

    const result = await createOrApprovePermit(orgId, {
      permitType,
      title,
      contractor,
      location,
      validFrom,
      validTo,
      riskControls,
      isApprovalAction,
      permitId,
      vendorPrerequisiteValid,
      approver,
      propertyId: body?.propertyId
    });

    return NextResponse.json({
      success: true,
      message: result.message,
      permit: result.permit
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Permit operation failed" },
      { status: 400 }
    );
  }
}
