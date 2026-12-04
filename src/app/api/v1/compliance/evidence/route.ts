import { NextResponse } from "next/server";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  getVisitorComplianceDb,
  uploadAndVerifyEvidence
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
    const obligationId = searchParams.get("obligationId");

    const db = await getVisitorComplianceDb(orgId);
    let evidence = db.evidence || [];

    if (obligationId) {
      evidence = evidence.filter(e => e.obligationId === obligationId);
    }

    return NextResponse.json({ evidence });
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
      obligationId,
      certificateNumber,
      issuedDate: directIssuedDate,
      issueDate,
      validUntilDate: directValidUntilDate,
      expiryDate,
      fileName,
      fileUrl,
      uploadedBy,
      autoVerify = true
    } = body;

    const issuedDate = directIssuedDate || issueDate;
    const validUntilDate = directValidUntilDate || expiryDate;

    if (!obligationId || !certificateNumber || !issuedDate || !fileName) {
      return NextResponse.json(
        { error: "Obligation ID, Certificate Number, Issue Date, and File Name are mandatory." },
        { status: 400 }
      );
    }

    const orgId = auth.orgId || (auth.isSuperAdmin ? (body?.orgId || "platform") : "");
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }

    const result = await uploadAndVerifyEvidence(orgId, {
      obligationId,
      certificateNumber,
      issuedDate,
      validUntilDate,
      fileName,
      fileUrl,
      uploadedBy,
      autoVerify
    });

    return NextResponse.json({
      success: true,
      message: "Compliance evidence uploaded and verified against statutory requirements.",
      evidence: result.evidence,
      obligation: result.obligation
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
