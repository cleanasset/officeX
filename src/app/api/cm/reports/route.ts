import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  cmObligations,
  cmEvidence,
  cmInspections,
  cmIncidents,
  cmCapa,
  cmPermits,
  cmRisks,
} from "@/db/visitor-compliance-schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canRoleReadCompliance,
  computeWeightedComplianceSummary,
  evaluateEvidenceExpiryStatus,
  getOrgCmProperties,
  getOrgCmPropertyIds,
  recordCmAuditLog,
  resolveComplianceOrgId,
} from "@/lib/cm-compliance-helpers";
import { eq, inArray } from "drizzle-orm";

export const dynamic = "force-dynamic";

function escapeCsv(val: unknown): string {
  let s = String(val ?? "");
  // Prevent CSV/Excel formula injection
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (s.includes(",") || s.includes('"') || s.includes("\n")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

// GET /api/cm/reports — Real-time Compliance Executive MIS & CSV export (CM-15)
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
    const propertyId = searchParams.get("propertyId");
    const format = searchParams.get("format");

    const [props, orgPropIds, obligations, capas] = await Promise.all([
      getOrgCmProperties(orgId),
      getOrgCmPropertyIds(orgId),
      db.select().from(cmObligations).where(eq(cmObligations.orgId, orgId)),
      db.select().from(cmCapa).where(eq(cmCapa.ownerId, orgId)),
    ]);

    const scopedObs =
      propertyId && propertyId !== "ALL"
        ? obligations.filter((o) => o.propertyId === propertyId)
        : obligations;

    const obIds = scopedObs.map((o) => o.id);
    const [evidence, inspections, incidents, permits, risks] = await Promise.all([
      obIds.length > 0 ? db.select().from(cmEvidence).where(inArray(cmEvidence.obligationId, obIds)) : [],
      orgPropIds.length > 0 ? db.select().from(cmInspections).where(inArray(cmInspections.propertyId, orgPropIds)) : [],
      orgPropIds.length > 0 ? db.select().from(cmIncidents).where(inArray(cmIncidents.propertyId, orgPropIds)) : [],
      orgPropIds.length > 0 ? db.select().from(cmPermits).where(inArray(cmPermits.propertyId, orgPropIds)) : [],
      orgPropIds.length > 0 ? db.select().from(cmRisks).where(inArray(cmRisks.propertyId, orgPropIds)) : [],
    ]);

    const { evaluated, summary } = computeWeightedComplianceSummary(scopedObs, 30);

    const now = new Date();
    const expiringEvidence = evidence.filter((ev) => {
      const state = evaluateEvidenceExpiryStatus(ev.expiryDate, ev.verificationStatus, 30, now);
      return state === "expiring_soon" || state === "expired";
    });

    const openCapas = capas.filter((c) => c.status !== "closed");
    const openIncidents = incidents.filter((i) => i.status !== "closed");
    const activePermits = permits.filter((p) => p.status === "approved" || p.status === "active");
    const highRisks = risks.filter((r) => r.inherentScore >= 15 && r.status !== "closed");

    if (format === "csv") {
      await recordCmAuditLog({
        orgId,
        actorEmail: auth.userEmail,
        action: `Exported Compliance Executive MIS CSV (${evaluated.length} obligations)`,
      });

      const header = [
        "Property",
        "Category",
        "Requirement",
        "Authority",
        "Criticality",
        "Frequency",
        "Owner",
        "Next Due Date",
        "Status",
      ].join(",");
      const rows = evaluated.map((r: any) =>
        [
          escapeCsv(r.propertyName || "Facility"),
          escapeCsv(r.category),
          escapeCsv(r.requirement),
          escapeCsv(r.authority || ""),
          escapeCsv(r.criticality),
          escapeCsv(r.frequency),
          escapeCsv(r.ownerName || ""),
          escapeCsv(r.nextDueDate || ""),
          escapeCsv(r.computedStatus),
        ].join(",")
      );
      const csvContent = [header, ...rows].join("\n");

      return new NextResponse(csvContent, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="officex-compliance-mis-${new Date().toISOString().split("T")[0]}.csv"`,
        },
      });
    }

    return NextResponse.json({
      success: true,
      data: {
        summary: {
          ...summary,
          propertiesCount: props.length,
          openCapaCount: openCapas.length,
          openIncidentsCount: openIncidents.length,
          activePermitsCount: activePermits.length,
          expiringEvidenceCount: expiringEvidence.length,
          inspectionsCount: inspections.length,
          highRisksCount: highRisks.length,
        },
        obligations: evaluated,
        expiringEvidence,
        openCapas,
        openIncidents,
      },
    });
  } catch (err: any) {
    console.error("GET /api/cm/reports error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to generate compliance MIS report" },
      { status: 500 }
    );
  }
}
