import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { cmCapa } from "@/db/visitor-compliance-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canRoleReadCompliance,
  canRoleWriteCompliance,
  recordCmAuditLog,
  requireComplianceSubscription,
  resolveComplianceOrgId,
} from "@/lib/cm-compliance-helpers";
import { eq, and, desc } from "drizzle-orm";

export const dynamic = "force-dynamic";

// GET /api/cm/capa — List all CAPA records scoped by org
export async function GET(req: NextRequest) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleReadCompliance(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const orgId = resolveComplianceOrgId(auth, searchParams.get("orgId"));
    const status = searchParams.get("status");

    const capas = await db
      .select()
      .from(cmCapa)
      .where(eq(cmCapa.ownerId, orgId))
      .orderBy(desc(cmCapa.createdAt));

    const filtered = status && status !== "all"
      ? capas.filter((c) => c.status === status)
      : capas;

    return NextResponse.json({
      success: true,
      data: filtered,
      count: filtered.length,
    });
  } catch (err: any) {
    console.error("CAPA fetch error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to fetch CAPAs" },
      { status: 500 }
    );
  }
}

// POST /api/cm/capa — Create or update CAPA status (Enforces BR-C08 closure proof + audit trail C-034)
export async function POST(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleWriteCompliance(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json();
    const orgId = resolveComplianceOrgId(auth, body.orgId);
    const subGate = await requireComplianceSubscription(orgId, auth.isSuperAdmin);
    if (subGate) return subGate;

    const {
      id,
      sourceType = "manual",
      sourceId = null,
      title,
      actionType = "corrective",
      action,
      ownerName = auth.userEmail || "FM Lead",
      dueDate,
      priority = "high",
      status = "open",
      evidenceUrl,
    } = body;

    if (id) {
      const [existing] = await db
        .select()
        .from(cmCapa)
        .where(and(eq(cmCapa.id, id), eq(cmCapa.ownerId, orgId)))
        .limit(1);

      if (!existing) {
        return NextResponse.json({ error: "CAPA not found" }, { status: 404 });
      }

      const finalEvidenceUrl = evidenceUrl || existing.evidenceUrl;
      if (status === "closed" && !finalEvidenceUrl) {
        return NextResponse.json(
          {
            success: false,
            message: "CAPA cannot be marked closed without resolution proof or evidence URL.",
          },
          { status: 400 }
        );
      }

      await db
        .update(cmCapa)
        .set({
          status,
          evidenceUrl: finalEvidenceUrl || null,
          verificationStatus: status === "closed" ? "verified" : existing.verificationStatus,
          closedAt: status === "closed" ? new Date() : null,
        })
        .where(eq(cmCapa.id, existing.id));

      await recordCmAuditLog({
        orgId,
        actorEmail: auth.userEmail,
        action: `Updated CAPA "${existing.title}": status ${existing.status} -> ${status}`,
      });

      return NextResponse.json({
        success: true,
        message: `CAPA status updated to ${status}`,
      });
    }

    if (!title || !action) {
      return NextResponse.json(
        { success: false, message: "Title and Action are required" },
        { status: 400 }
      );
    }

    const [inserted] = await db
      .insert(cmCapa)
      .values({
        sourceType,
        sourceId,
        title: String(title).trim(),
        actionType,
        action: String(action).trim(),
        ownerId: orgId,
        ownerName: String(ownerName || "FM Lead").trim(),
        dueDate: dueDate || new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString().split("T")[0],
        priority,
        status: "open",
      })
      .returning();

    await recordCmAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Created CAPA "${inserted.title}" [${inserted.priority}] due ${inserted.dueDate}`,
    });

    return NextResponse.json({
      success: true,
      message: "CAPA registered successfully",
      data: inserted,
    });
  } catch (err: any) {
    console.error("CAPA error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to process CAPA" },
      { status: 500 }
    );
  }
}
