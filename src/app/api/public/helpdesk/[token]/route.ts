import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { helpdeskTickets } from "@/db/schema";
import { helpdeskQrZones, helpdeskTicketEvents } from "@/db/helpdesk-schema";
import {
  computeLiveSlaState,
  computeSlaDeadlines,
  generateTicketCode,
  hasActiveHelpdeskSubscription,
  normalizeTicketCategory,
  normalizeTicketPriority,
  normalizeTicketStatus,
  recordHelpdeskAuditLog,
} from "@/lib/helpdesk/helpdesk-engine";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await context.params;
    const cleanToken = decodeURIComponent(String(token || "")).trim();
    if (!cleanToken) {
      return NextResponse.json({ error: "Invalid QR token" }, { status: 400 });
    }

    const [zone] = await db
      .select()
      .from(helpdeskQrZones)
      .where(and(eq(helpdeskQrZones.qrToken, cleanToken), eq(helpdeskQrZones.isActive, true)))
      .limit(1);

    if (!zone) {
      return NextResponse.json({ error: "QR dispatch point not found or inactive" }, { status: 404 });
    }

    const { searchParams } = new URL(req.url);
    const trackCode = (searchParams.get("track") || "").trim().toUpperCase();

    let trackedTicket: any = null;
    if (trackCode) {
      const [row] = await db
        .select()
        .from(helpdeskTickets)
        .where(
          and(
            eq(helpdeskTickets.orgId, zone.orgId),
            eq(helpdeskTickets.ticketCode, trackCode)
          )
        )
        .limit(1);
      if (row) {
        const sla = computeLiveSlaState(row);
        trackedTicket = {
          ticketCode: row.ticketCode,
          title: row.title,
          category: row.category,
          priority: normalizeTicketPriority(row.priority),
          status: normalizeTicketStatus(row.status),
          slaState: sla.slaState,
          slaRemaining: sla.slaRemaining,
          slaDeadline: sla.slaDeadlineFormatted,
          createdAt: row.createdAt,
          resolvedAt: row.resolvedAt,
        };
      }
    }

    return NextResponse.json({
      success: true,
      zone: {
        propertyName: zone.propertyName,
        buildingName: zone.buildingName || "",
        floorOrZone: zone.floorOrZone,
        zoneName: zone.zoneName,
        defaultCategory: zone.defaultCategory,
        linkedAssetName: zone.linkedAssetName || null,
      },
      trackedTicket,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to load QR Helpdesk point" },
      { status: 500 }
    );
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await context.params;
    const cleanToken = decodeURIComponent(String(token || "")).trim();
    if (!cleanToken) {
      return NextResponse.json({ error: "Invalid QR token" }, { status: 400 });
    }

    const [zone] = await db
      .select()
      .from(helpdeskQrZones)
      .where(and(eq(helpdeskQrZones.qrToken, cleanToken), eq(helpdeskQrZones.isActive, true)))
      .limit(1);

    if (!zone) {
      return NextResponse.json({ error: "QR dispatch point not found or inactive" }, { status: 404 });
    }

    const subActive = await hasActiveHelpdeskSubscription(zone.orgId);
    if (!subActive) {
      return NextResponse.json(
        { error: "This building's Helpdesk subscription is currently inactive." },
        { status: 402 }
      );
    }

    const body = await req.json();
    const title = String(body.title || "").trim();
    const requesterName = String(body.requesterName || "").trim();
    if (!title || title.length < 3) {
      return NextResponse.json(
        { error: "Please briefly describe the issue (min 3 characters)." },
        { status: 400 }
      );
    }

    const category = normalizeTicketCategory(body.category || zone.defaultCategory);
    const priority = normalizeTicketPriority(body.priority || "Medium");
    const now = new Date();
    const { responseDeadline, resolutionDeadline } = computeSlaDeadlines(priority, now);
    const ticketCode = generateTicketCode();

    const [created] = await db
      .insert(helpdeskTickets)
      .values({
        orgId: zone.orgId,
        ticketCode,
        corePropertyId: zone.corePropertyId,
        propertyName: zone.propertyName,
        buildingName: zone.buildingName,
        unitOrZone: `${zone.floorOrZone} · ${zone.zoneName}`,
        assetId: zone.linkedAssetId || null,
        assetName: zone.linkedAssetName || null,
        qrZoneId: zone.id,
        category,
        priority,
        title: title.slice(0, 240),
        description:
          String(body.description || "").trim() ||
          `Submitted via 10-second QR scan at ${zone.propertyName} (${zone.zoneName}).`,
        requesterName: requesterName || "QR Occupant",
        requesterEmail: body.requesterEmail ? String(body.requesterEmail).trim().toLowerCase() : null,
        requesterPhone: body.requesterPhone ? String(body.requesterPhone).trim() : null,
        assigneeName: "Unassigned",
        slaResponseDeadline: responseDeadline,
        slaResolutionDeadline: resolutionDeadline,
        status: "open",
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await db.insert(helpdeskTicketEvents).values({
      orgId: zone.orgId,
      ticketId: created.id,
      actorEmail: created.requesterEmail || null,
      actorName: created.requesterName || "QR Occupant",
      eventType: "created",
      message: `Ticket ${ticketCode} logged via 10-second QR zone "${zone.zoneName}"`,
    });

    await recordHelpdeskAuditLog({
      orgId: zone.orgId,
      actorEmail: created.requesterEmail,
      action: `10-Second QR Ticket ${ticketCode} logged at ${zone.zoneName} (${priority})`,
    });

    const sla = computeLiveSlaState(created);
    return NextResponse.json(
      {
        success: true,
        ticket: {
          ticketCode: created.ticketCode,
          title: created.title,
          category: created.category,
          priority: created.priority,
          status: created.status,
          slaState: sla.slaState,
          slaRemaining: sla.slaRemaining,
          slaDeadline: sla.slaDeadlineFormatted,
        },
      },
      { status: 201 }
    );
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to log QR ticket" },
      { status: 500 }
    );
  }
}
