import { NextResponse } from "next/server";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { getVisitorComplianceDb, createRisk } from "@/lib/visitor-compliance-store";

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
    let risks = db.risks || [];

    if (propertyId && propertyId !== "ALL" && propertyId !== "Commercial Asset") {
      const p = propertyId.toLowerCase().trim();
      risks = risks.filter(r => !r.propertyId || r.propertyId.toLowerCase() === p);
    }

    return NextResponse.json({
      totalRisks: risks.length,
      criticalRisks: risks.filter(r => r.inherentScore >= 16).length,
      risks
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
      category,
      statement,
      likelihood = 3,
      impact = 3,
      mitigation,
      residualLikelihood = 1,
      residualImpact = 2,
      owner = "Compliance Officer"
    } = body;

    if (!statement || !category) {
      return NextResponse.json(
        { error: "Category and Risk Statement are required." },
        { status: 400 }
      );
    }

    const orgId = auth.orgId || (auth.isSuperAdmin ? (body?.orgId || "platform") : "");
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }

    const risk = await createRisk(orgId, {
      category,
      statement,
      likelihood: Number(likelihood),
      impact: Number(impact),
      mitigation: mitigation || "Standard operational SOP controls.",
      residualLikelihood: Number(residualLikelihood),
      residualImpact: Number(residualImpact),
      owner,
      propertyId: body?.propertyId
    });

    return NextResponse.json({
      success: true,
      message: "Enterprise risk registered with inherent and residual risk matrix scores.",
      risk
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
