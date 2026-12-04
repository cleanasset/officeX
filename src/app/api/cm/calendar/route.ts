import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  cmObligations,
  cmSchedules,
  cmEvidence,
  cmInspections,
  cmPermits,
  cmCapa,
} from "@/db/visitor-compliance-schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canRoleReadCompliance,
  evaluateEvidenceExpiryStatus,
  evaluateObligationStatus,
  getOrgCmPropertyIds,
  resolveComplianceOrgId,
} from "@/lib/cm-compliance-helpers";
import { eq, inArray } from "drizzle-orm";

export const dynamic = "force-dynamic";

// GET /api/cm/calendar — Live calendar events across obligations, evidence expiries, inspections, CAPAs & permits (CM-04)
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
    const monthParam = searchParams.get("month"); // Optional YYYY-MM filter

    const orgPropIds = await getOrgCmPropertyIds(orgId);

    const [obligations, capas] = await Promise.all([
      db.select().from(cmObligations).where(eq(cmObligations.orgId, orgId)),
      db.select().from(cmCapa).where(eq(cmCapa.ownerId, orgId)),
    ]);

    const scopedObligations =
      propertyId && propertyId !== "ALL"
        ? obligations.filter((o) => o.propertyId === propertyId)
        : obligations;

    const obIds = scopedObligations.map((o) => o.id);
    const [schedules, evidence, inspections, permits] = await Promise.all([
      obIds.length > 0 ? db.select().from(cmSchedules).where(inArray(cmSchedules.obligationId, obIds)) : [],
      obIds.length > 0 ? db.select().from(cmEvidence).where(inArray(cmEvidence.obligationId, obIds)) : [],
      orgPropIds.length > 0 ? db.select().from(cmInspections).where(inArray(cmInspections.propertyId, orgPropIds)) : [],
      orgPropIds.length > 0 ? db.select().from(cmPermits).where(inArray(cmPermits.propertyId, orgPropIds)) : [],
    ]);

    const events: Array<{
      id: string;
      eventType: "obligation_due" | "schedule_extended" | "certificate_expiry" | "inspection" | "capa_due" | "permit_expiry";
      date: string;
      title: string;
      category: string;
      propertyName: string;
      severity: string;
      status: string;
      route: string;
    }> = [];

    const now = new Date();
    const obById = new Map(scopedObligations.map((o) => [o.id, o]));

    for (const ob of scopedObligations) {
      if (!ob.nextDueDate) continue;
      events.push({
        id: `ob-${ob.id}`,
        eventType: "obligation_due",
        date: String(ob.nextDueDate).slice(0, 10),
        title: ob.requirement,
        category: ob.category,
        propertyName: ob.propertyName || "Facility",
        severity: ob.criticality,
        status: evaluateObligationStatus(ob, 30, now),
        route: "/vc/compliance",
      });
    }

    for (const sch of schedules) {
      if (sch.status === "extended" && sch.extendedTo) {
        const ob = sch.obligationId ? obById.get(sch.obligationId) : undefined;
        events.push({
          id: `sch-ext-${sch.id}`,
          eventType: "schedule_extended",
          date: String(sch.extendedTo).slice(0, 10),
          title: `Extended: ${ob?.requirement || "Compliance Item"} (Orig: ${sch.dueDate})`,
          category: ob?.category || "Extension",
          propertyName: ob?.propertyName || "Facility",
          severity: ob?.criticality || "high",
          status: "extended",
          route: "/vc/compliance",
        });
      }
    }

    for (const ev of evidence) {
      if (!ev.expiryDate) continue;
      const ob = ev.obligationId ? obById.get(ev.obligationId) : undefined;
      events.push({
        id: `ev-${ev.id}`,
        eventType: "certificate_expiry",
        date: String(ev.expiryDate).slice(0, 10),
        title: `Cert Expiry: ${ev.documentName}`,
        category: ob?.category || "Certificate",
        propertyName: ob?.propertyName || "Facility",
        severity: "high",
        status: evaluateEvidenceExpiryStatus(ev.expiryDate, ev.verificationStatus, 30, now),
        route: "/vc/compliance/evidence",
      });
    }

    for (const insp of inspections) {
      if (propertyId && propertyId !== "ALL" && insp.propertyId !== propertyId) continue;
      events.push({
        id: `insp-${insp.id}`,
        eventType: "inspection",
        date: String(insp.scheduledDate).slice(0, 10),
        title: `Inspection: ${insp.title}`,
        category: insp.type,
        propertyName: insp.propertyName || "Facility",
        severity: insp.status === "failed" ? "critical" : "medium",
        status: insp.status,
        route: "/vc/compliance/inspections",
      });
    }

    for (const c of capas) {
      if (c.status === "closed") continue;
      events.push({
        id: `capa-${c.id}`,
        eventType: "capa_due",
        date: String(c.dueDate).slice(0, 10),
        title: `CAPA Due: ${c.title}`,
        category: c.actionType,
        propertyName: "Organization CAPA",
        severity: c.priority,
        status: c.status,
        route: "/vc/compliance/capa",
      });
    }

    for (const p of permits) {
      if (propertyId && propertyId !== "ALL" && p.propertyId !== propertyId) continue;
      events.push({
        id: `ptw-${p.id}`,
        eventType: "permit_expiry",
        date: new Date(p.validTo).toISOString().split("T")[0],
        title: `PTW Valid Until: ${p.permitNumber} (${p.contractorName})`,
        category: p.permitType,
        propertyName: p.propertyName || "Facility",
        severity: "medium",
        status: p.status,
        route: "/vc/compliance/permits",
      });
    }

    const filtered = monthParam
      ? events.filter((e) => e.date.startsWith(monthParam))
      : events;

    filtered.sort((a, b) => a.date.localeCompare(b.date));

    return NextResponse.json({
      success: true,
      data: filtered,
      count: filtered.length,
    });
  } catch (err: any) {
    console.error("GET /api/cm/calendar error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to load compliance calendar" },
      { status: 500 }
    );
  }
}
