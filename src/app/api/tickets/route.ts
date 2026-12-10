import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, or } from "drizzle-orm";
import { db } from "@/db";
import { helpdeskTickets } from "@/db/schema";
import { helpdeskTicketEvents } from "@/db/helpdesk-schema";
import { ppmAssets } from "@/db/ppm-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canRoleCreateTicketOrBooking,
  canRoleManageHelpdesk,
  canRoleReadHelpdesk,
  computeLiveSlaState,
  computeSlaDeadlines,
  computeSlaPortfolioMetrics,
  emitHelpdeskBreachAlertsIfNeeded,
  generateTicketCode,
  normalizeTicketCategory,
  normalizeTicketPriority,
  normalizeTicketStatus,
  recordHelpdeskAuditLog,
  requireHelpdeskSubscription,
  resolveHelpdeskOrgIdForCaller,
  validateHelpdeskOrgProperty,
} from "@/lib/helpdesk/helpdesk-engine";

export const dynamic = "force-dynamic";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function serializeTicket(row: typeof helpdeskTickets.$inferSelect, events: any[] = []) {
  const sla = computeLiveSlaState(row);
  const locParts = [row.propertyName, row.buildingName, row.unitOrZone].filter(Boolean);
  return {
    id: row.id,
    ticketCode: row.ticketCode || `TK-${row.id.slice(0, 6).toUpperCase()}`,
    orgId: row.orgId,
    corePropertyId: row.corePropertyId,
    propertyName: row.propertyName || "",
    buildingName: row.buildingName || "",
    unit: row.unitOrZone || "",
    location: locParts.length > 0 ? locParts.join(" · ") : "General Facility",
    assetId: row.assetId || null,
    asset: row.assetName || "General Facility Area",
    title: row.title,
    description: row.description,
    category: row.category,
    priority: normalizeTicketPriority(row.priority),
    status: normalizeTicketStatus(row.status),
    requester: row.requesterName || row.requesterEmail || "Tenant User",
    requesterEmail: row.requesterEmail || "",
    requesterPhone: row.requesterPhone || "",
    assignee: row.assigneeName || "Unassigned",
    assigneeEmail: row.assigneeEmail || "",
    slaDeadline: sla.slaDeadlineFormatted,
    slaRemaining: sla.slaRemaining,
    slaState: sla.slaState,
    responseMet: sla.responseMet,
    resolutionMet: sla.resolutionMet,
    slaResponseDeadline: row.slaResponseDeadline,
    slaResolutionDeadline: row.slaResolutionDeadline,
    respondedAt: row.respondedAt,
    resolvedAt: row.resolvedAt,
    resolutionNotes: row.resolutionNotes || "",
    rating: row.rating,
    created: row.createdAt ? new Date(row.createdAt).toISOString() : new Date().toISOString(),
    createdAtTimestamp: row.createdAt ? new Date(row.createdAt).getTime() : Date.now(),
    events,
  };
}

export async function GET(request: NextRequest) {
  try {
    if (!isAuthenticated(request)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(request);
    if (!canRoleReadHelpdesk(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const orgId = await resolveHelpdeskOrgIdForCaller(auth, searchParams.get("orgId"));
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }

    const subErr = await requireHelpdeskSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;

    const status = searchParams.get("status");
    const priority = searchParams.get("priority");
    const category = searchParams.get("category");
    const propertyId = searchParams.get("propertyId");
    const ticketId = searchParams.get("ticketId");
    const q = (searchParams.get("q") || "").trim().toLowerCase();
    const includeEvents = searchParams.get("includeEvents") === "1" || Boolean(ticketId);

    const rows = await db
      .select()
      .from(helpdeskTickets)
      .where(eq(helpdeskTickets.orgId, orgId))
      .orderBy(desc(helpdeskTickets.createdAt));

    let filtered = rows;

    // Strict tenant / occupant isolation
    if (auth.role === "occupant" || auth.role === "tenant") {
      const emailLower = (auth.userEmail || "").toLowerCase();
      filtered = filtered.filter(
        (t) =>
          (emailLower && t.requesterEmail?.toLowerCase() === emailLower) ||
          (Boolean(auth.userId) && t.tenantId === auth.userId)
      );
    }

    if (ticketId) {
      filtered = filtered.filter((t) => t.id === ticketId || t.ticketCode === ticketId);
    }
    if (propertyId && propertyId !== "ALL") {
      filtered = filtered.filter((t) => t.corePropertyId === propertyId);
    }
    if (status && status !== "all") {
      filtered = filtered.filter(
        (t) => normalizeTicketStatus(t.status) === normalizeTicketStatus(status)
      );
    }
    if (priority && priority !== "all") {
      filtered = filtered.filter(
        (t) => normalizeTicketPriority(t.priority) === normalizeTicketPriority(priority)
      );
    }
    if (category && category !== "all") {
      filtered = filtered.filter(
        (t) => t.category.toLowerCase() === category.toLowerCase()
      );
    }
    if (q) {
      filtered = filtered.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          (t.ticketCode || "").toLowerCase().includes(q) ||
          (t.propertyName || "").toLowerCase().includes(q) ||
          (t.unitOrZone || "").toLowerCase().includes(q)
      );
    }

    let eventsByTicket = new Map<string, any[]>();
    if (includeEvents && filtered.length > 0) {
      const eventRows = await db
        .select()
        .from(helpdeskTicketEvents)
        .where(eq(helpdeskTicketEvents.orgId, orgId))
        .orderBy(desc(helpdeskTicketEvents.createdAt))
        .limit(400);
      for (const ev of eventRows) {
        const list = eventsByTicket.get(ev.ticketId) || [];
        list.push(ev);
        eventsByTicket.set(ev.ticketId, list);
      }
    }

    const serialized = filtered.map((r) => serializeTicket(r, eventsByTicket.get(r.id) || []));
    const metrics = computeSlaPortfolioMetrics(filtered);

    const openBreached = serialized
      .filter((t) => t.status !== "resolved" && t.status !== "closed" && t.slaState === "Breached")
      .map((t) => ({ ticketCode: t.ticketCode, title: t.title, propertyName: t.propertyName }));
    if (openBreached.length > 0) {
      await emitHelpdeskBreachAlertsIfNeeded({ orgId, breachedTickets: openBreached });
    }

    return NextResponse.json({
      success: true,
      count: serialized.length,
      tickets: serialized,
      metrics,
    });
  } catch (err: any) {
    console.error("GET /api/tickets error:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to fetch helpdesk tickets" },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(request);
    if (csrfError) return csrfError;

    if (!isAuthenticated(request)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(request);
    if (!canRoleCreateTicketOrBooking(auth.role)) {
      return NextResponse.json(
        { error: "Forbidden: Auditors have read-only access" },
        { status: 403 }
      );
    }

    const body = await request.json();
    const orgId = await resolveHelpdeskOrgIdForCaller(auth, body.orgId);
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }

    const subErr = await requireHelpdeskSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;

    const title = String(body.title || "").trim();
    const rawCategory = String(body.category || "").trim();
    if (!title || !rawCategory) {
      return NextResponse.json(
        { error: "Missing required fields: title and category." },
        { status: 400 }
      );
    }

    const corePropertyId = body.corePropertyId ? String(body.corePropertyId).trim() : "";
    let resolvedPropName = body.propertyName ? String(body.propertyName).trim() : "";
    if (corePropertyId) {
      const validProp = await validateHelpdeskOrgProperty(
        orgId,
        corePropertyId,
        auth.isSuperAdmin
      );
      if (!validProp) {
        return NextResponse.json(
          { error: "Building not found or not activated for your organization" },
          { status: 404 }
        );
      }
      resolvedPropName = validProp.propertyName;
    }

    let resolvedAssetId: string | null = null;
    let resolvedAssetName: string | null = body.asset ? String(body.asset).trim() : null;
    if (body.assetId && UUID_REGEX.test(String(body.assetId))) {
      const [assetRow] = await db
        .select({ id: ppmAssets.id, name: ppmAssets.name, assetCode: ppmAssets.assetCode })
        .from(ppmAssets)
        .where(and(eq(ppmAssets.id, String(body.assetId)), eq(ppmAssets.orgId, orgId)))
        .limit(1);
      if (!assetRow) {
        return NextResponse.json(
          { error: "Linked equipment asset does not belong to your organization" },
          { status: 404 }
        );
      }
      resolvedAssetId = assetRow.id;
      resolvedAssetName = `${assetRow.name} (${assetRow.assetCode})`;
    }

    const category = normalizeTicketCategory(rawCategory);
    const priority = normalizeTicketPriority(body.priority);
    const now = new Date();
    const { responseDeadline, resolutionDeadline } = computeSlaDeadlines(priority, now);
    const ticketCode = generateTicketCode();
    const unitOrZone = [body.unit, body.area].filter(Boolean).join(" · ") || null;

    const [created] = await db
      .insert(helpdeskTickets)
      .values({
        orgId,
        ticketCode,
        tenantId: auth.userId && UUID_REGEX.test(auth.userId) ? auth.userId : null,
        corePropertyId: corePropertyId || null,
        propertyName: resolvedPropName || null,
        buildingName: body.buildingName ? String(body.buildingName).trim() : null,
        unitOrZone,
        assetId: resolvedAssetId,
        assetName: resolvedAssetName,
        category,
        priority,
        title,
        description: String(body.description || "").trim() || "Reported via Helpdesk Console.",
        requesterName:
          String(body.requester || "").trim() ||
          auth.userEmail?.split("@")[0] ||
          "Facility User",
        requesterEmail: auth.userEmail || null,
        requesterPhone: body.requesterPhone ? String(body.requesterPhone).trim() : null,
        assigneeName:
          canRoleManageHelpdesk(auth.role) && body.assignee
            ? String(body.assignee).trim()
            : "Unassigned",
        assigneeEmail:
          canRoleManageHelpdesk(auth.role) && body.assigneeEmail
            ? String(body.assigneeEmail).trim()
            : null,
        slaResponseDeadline: responseDeadline,
        slaResolutionDeadline: resolutionDeadline,
        status: "open",
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await db.insert(helpdeskTicketEvents).values({
      orgId,
      ticketId: created.id,
      actorEmail: auth.userEmail || null,
      actorName: String(body.requester || auth.userEmail || "User"),
      eventType: "created",
      message: `Ticket ${ticketCode} created (${priority} · ${category})`,
    });

    await recordHelpdeskAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Created Helpdesk ticket ${ticketCode}: ${title}`,
    });

    return NextResponse.json(
      {
        success: true,
        message: "Ticket created in PostgreSQL and synced to FM Helpdesk queue.",
        ticket: serializeTicket(created),
      },
      { status: 201 }
    );
  } catch (err: any) {
    console.error("POST /api/tickets error:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to process ticket creation." },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(request);
    if (csrfError) return csrfError;

    if (!isAuthenticated(request)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(request);
    if (!canRoleCreateTicketOrBooking(auth.role)) {
      return NextResponse.json(
        { error: "Forbidden: Auditors have read-only access" },
        { status: 403 }
      );
    }

    const body = await request.json();
    const orgId = await resolveHelpdeskOrgIdForCaller(auth, body.orgId);
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }

    const subErr = await requireHelpdeskSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;

    const lookupId = String(body.id || "").trim();
    if (!lookupId) {
      return NextResponse.json({ error: "Ticket id is required" }, { status: 400 });
    }

    const idFilter = UUID_REGEX.test(lookupId)
      ? or(eq(helpdeskTickets.id, lookupId), eq(helpdeskTickets.ticketCode, lookupId))
      : eq(helpdeskTickets.ticketCode, lookupId);

    const [ticket] = await db
      .select()
      .from(helpdeskTickets)
      .where(and(eq(helpdeskTickets.orgId, orgId), idFilter))
      .limit(1);

    if (!ticket) {
      return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    }

    if (auth.role === "occupant" || auth.role === "tenant") {
      const isOwner =
        Boolean(auth.userEmail && ticket.requesterEmail?.toLowerCase() === auth.userEmail.toLowerCase()) ||
        (Boolean(auth.userId) && ticket.tenantId === auth.userId);
      if (!isOwner) {
        return NextResponse.json({ error: "Access denied to modify this ticket" }, { status: 403 });
      }
      if (body.assignee !== undefined && body.assignee !== ticket.assigneeName) {
        return NextResponse.json({ error: "Tenants cannot reassign tickets" }, { status: 403 });
      }
    }

    const now = new Date();
    const updates: Record<string, any> = { updatedAt: now };
    const eventLogs: Array<{ type: string; msg: string }> = [];

    if (body.status !== undefined) {
      const nextStatus = normalizeTicketStatus(body.status);
      updates.status = nextStatus;
      if ((nextStatus === "assigned" || nextStatus === "in-progress") && !ticket.respondedAt) {
        updates.respondedAt = now;
      }
      if (nextStatus === "resolved" && !ticket.resolvedAt) {
        updates.resolvedAt = now;
        if (!ticket.respondedAt) updates.respondedAt = now;
      }
      if (nextStatus === "closed") {
        updates.closedAt = now;
        if (!ticket.resolvedAt) updates.resolvedAt = now;
      }
      eventLogs.push({
        type: "status_change",
        msg: `Status updated from ${ticket.status} to ${nextStatus}`,
      });
    }

    if (canRoleManageHelpdesk(auth.role) && body.assignee !== undefined) {
      const assigneeName = String(body.assignee || "Unassigned").trim();
      updates.assigneeName = assigneeName;
      if (body.assigneeEmail !== undefined) {
        updates.assigneeEmail = body.assigneeEmail ? String(body.assigneeEmail).trim() : null;
      }
      if (!ticket.respondedAt && assigneeName !== "Unassigned") {
        updates.respondedAt = now;
      }
      if (ticket.status === "open" && body.status === undefined && assigneeName !== "Unassigned") {
        updates.status = "assigned";
      }
      eventLogs.push({
        type: "assigned",
        msg: `Assigned to ${assigneeName}`,
      });
    }

    if (canRoleManageHelpdesk(auth.role) && body.resolutionNotes !== undefined) {
      updates.resolutionNotes = String(body.resolutionNotes || "").trim();
    }

    if (body.rating !== undefined) {
      const ratingNum = Number(body.rating);
      if (Number.isInteger(ratingNum) && ratingNum >= 1 && ratingNum <= 5) {
        updates.rating = ratingNum;
        eventLogs.push({
          type: "rated",
          msg: `Occupant rated service ${ratingNum}/5`,
        });
      }
    }

    if (body.comment && String(body.comment).trim()) {
      eventLogs.push({
        type: "comment",
        msg: String(body.comment).trim(),
      });
    }

    const [updated] = await db
      .update(helpdeskTickets)
      .set(updates)
      .where(and(eq(helpdeskTickets.id, ticket.id), eq(helpdeskTickets.orgId, orgId)))
      .returning();

    for (const ev of eventLogs) {
      await db.insert(helpdeskTicketEvents).values({
        orgId,
        ticketId: ticket.id,
        actorEmail: auth.userEmail || null,
        actorName: auth.userEmail?.split("@")[0] || "Staff",
        eventType: ev.type,
        message: ev.msg,
      });
    }

    const events = await db
      .select()
      .from(helpdeskTicketEvents)
      .where(and(eq(helpdeskTicketEvents.ticketId, ticket.id), eq(helpdeskTicketEvents.orgId, orgId)))
      .orderBy(desc(helpdeskTicketEvents.createdAt));

    return NextResponse.json({
      success: true,
      ticket: serializeTicket(updated, events),
    });
  } catch (err: any) {
    console.error("PATCH /api/tickets error:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to update ticket" },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(request);
    if (csrfError) return csrfError;

    if (!isAuthenticated(request)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(request);
    if (!canRoleManageHelpdesk(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id") || "";
    if (!UUID_REGEX.test(id)) {
      return NextResponse.json({ error: "Valid ticket UUID is required" }, { status: 400 });
    }

    const orgId = await resolveHelpdeskOrgIdForCaller(auth, searchParams.get("orgId"));
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }

    const subErr = await requireHelpdeskSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;

    const deleted = await db
      .delete(helpdeskTickets)
      .where(and(eq(helpdeskTickets.id, id), eq(helpdeskTickets.orgId, orgId)))
      .returning({ id: helpdeskTickets.id, ticketCode: helpdeskTickets.ticketCode });

    if (deleted.length === 0) {
      return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    }

    await recordHelpdeskAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Deleted ticket ${deleted[0].ticketCode || id}`,
      severity: "warning",
    });

    return NextResponse.json({ success: true, deletedId: id });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to delete ticket" },
      { status: 500 }
    );
  }
}
