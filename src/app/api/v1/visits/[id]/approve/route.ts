import { NextResponse } from "next/server";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { approveVisit } from "@/lib/visitor-compliance-store";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (["occupant", "tenant", "auditor"].includes(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const { id } = await context.params;
    const body = await req.json().catch(() => ({}));
    const { decision = "approved", approver = "Host Manager", remarks } = body;

    if (decision !== "approved" && decision !== "rejected") {
      return NextResponse.json({ error: "Decision must be 'approved' or 'rejected'." }, { status: 400 });
    }

    const orgId = auth.orgId || (auth.isSuperAdmin ? (body?.orgId || "platform") : "");
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }

    const updated = await approveVisit(orgId, id, decision, approver, remarks);
    return NextResponse.json({
      success: true,
      message: decision === "approved" ? "Visit approved. Digital pass activated." : "Visit request rejected.",
      visit: updated
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Failed to process visit approval" },
      { status: 400 }
    );
  }
}
