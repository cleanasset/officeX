import { NextResponse } from "next/server";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  getComplianceScorecardAndObligations,
  createObligation
} from "@/lib/visitor-compliance-store";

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
    const category = searchParams.get("category") || "";
    const propertyId = searchParams.get("propertyId") || "";

    const data = await getComplianceScorecardAndObligations(orgId, {
      propertyId: propertyId || undefined,
      category: category || undefined
    });

    return NextResponse.json(data);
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
      name,
      category,
      authority,
      frequency = "ANNUAL",
      criticality = "HIGH",
      dueDate,
      ownerName,
      description,
      propertyId,
      propertyName
    } = body;

    if (!name || !category || !authority || !dueDate) {
      return NextResponse.json(
        { error: "Obligation Name, Category, Authority, and Due Date are mandatory." },
        { status: 400 }
      );
    }

    const orgId = auth.orgId || (auth.isSuperAdmin ? (body?.orgId || "platform") : "");
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }

    const obligation = await createObligation(orgId, {
      name,
      category,
      authority,
      frequency,
      criticality,
      dueDate,
      ownerName,
      description,
      propertyId,
      propertyName
    });

    return NextResponse.json({
      success: true,
      message: "Statutory obligation registered successfully. Scheduled in compliance calendar.",
      obligation
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
