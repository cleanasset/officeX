import { NextResponse } from "next/server";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { getVisitorComplianceDb, closeCapa, saveVisitorComplianceDb, CapaEntity } from "@/lib/visitor-compliance-store";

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
    let capas = db.capas || [];

    if (propertyId && propertyId !== "ALL" && propertyId !== "Commercial Asset") {
      const p = propertyId.toLowerCase().trim();
      capas = capas.filter(c => !c.propertyId || c.propertyId.toLowerCase() === p);
    }

    return NextResponse.json({
      totalCapas: capas.length,
      openCount: capas.filter(c => c.status !== "closed").length,
      closedCount: capas.filter(c => c.status === "closed").length,
      capas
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
      action,
      actionType = "CORRECTIVE",
      owner = "Facility Supervisor",
      dueDate,
      priority = "high",
      sourceType = "inspection",
      sourceId,
      rootCause,
      // For closure requests (BR-C08, C-022, C-023)
      isCloseRequest = false,
      capaId,
      evidenceFileName,
      verifiedBy = "Compliance Director"
    } = body;

    const orgId = auth.orgId || (auth.isSuperAdmin ? (body?.orgId || "platform") : "");
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }

    // BR-C08 / C-022: Block closure if evidence or verification is missing
    if (isCloseRequest && capaId) {
      if (!evidenceFileName) {
        return NextResponse.json(
          {
            error: "CAPA cannot be closed until verification evidence is uploaded and approved by Compliance Manager.",
            code: "MISSING_EVIDENCE_OR_VERIFICATION"
          },
          { status: 400 }
        );
      }

      const closed = await closeCapa(orgId, {
        capaId,
        evidenceFileName,
        verifiedBy
      });

      return NextResponse.json({
        success: true,
        capa: closed,
        message: "CAPA closure validated and approved with audit evidence."
      });
    }

    if (!action || !dueDate) {
      return NextResponse.json(
        { error: "Action description and Due Date are mandatory." },
        { status: 400 }
      );
    }

    const db = await getVisitorComplianceDb(orgId);
    const newCapa: CapaEntity = {
      id: `CAPA-${Date.now()}`,
      propertyId: body?.propertyId || "",
      action: action.trim(),
      actionType,
      rootCause: rootCause?.trim(),
      owner: owner.trim(),
      dueDate,
      priority,
      sourceType,
      sourceId,
      status: "open",
      evidenceAttached: false,
      verificationApproved: false,
      createdAt: new Date().toISOString()
    };

    db.capas.unshift(newCapa);
    await saveVisitorComplianceDb(orgId, db);

    return NextResponse.json({
      success: true,
      message: "CAPA created successfully and assigned to owner.",
      capa: newCapa
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
