import { NextRequest, NextResponse } from "next/server";
import { and, asc, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { amenityBookings, amenityRooms } from "@/db/helpdesk-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canRoleCreateTicketOrBooking,
  canRoleManageHelpdesk,
  canRoleReadHelpdesk,
  hasTimeOverlap,
  parseTimeToMinutes,
  recordHelpdeskAuditLog,
  requireHelpdeskSubscription,
  resolveHelpdeskOrgIdForCaller,
  validateHelpdeskOrgProperty,
} from "@/lib/helpdesk/helpdesk-engine";

export const dynamic = "force-dynamic";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(req: NextRequest) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleReadHelpdesk(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const { searchParams } = new URL(req.url);
    const orgId = await resolveHelpdeskOrgIdForCaller(auth, searchParams.get("orgId"));
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }
    const subErr = await requireHelpdeskSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;

    const propertyId = searchParams.get("propertyId");
    const dateFilter = searchParams.get("date");

    const [rooms, allBookings] = await Promise.all([
      db
        .select()
        .from(amenityRooms)
        .where(
          propertyId && propertyId !== "ALL"
            ? and(eq(amenityRooms.orgId, orgId), eq(amenityRooms.corePropertyId, propertyId))
            : eq(amenityRooms.orgId, orgId)
        )
        .orderBy(asc(amenityRooms.roomName)),
      db
        .select()
        .from(amenityBookings)
        .where(
          dateFilter
            ? and(eq(amenityBookings.orgId, orgId), eq(amenityBookings.bookingDate, dateFilter))
            : eq(amenityBookings.orgId, orgId)
        )
        .orderBy(desc(amenityBookings.bookingDate), asc(amenityBookings.startTime)),
    ]);

    const visibleBookings =
      propertyId && propertyId !== "ALL"
        ? allBookings.filter((b) => b.corePropertyId === propertyId)
        : allBookings;

    return NextResponse.json({
      success: true,
      rooms,
      bookings: visibleBookings,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to load rooms & bookings" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleCreateTicketOrBooking(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json();
    const orgId = await resolveHelpdeskOrgIdForCaller(auth, body.orgId);
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }
    const subErr = await requireHelpdeskSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;

    const action = String(body.action || (body.roomId ? "book" : "create_room"));

    if (action === "create_room") {
      if (!canRoleManageHelpdesk(auth.role)) {
        return NextResponse.json({ error: "Forbidden: Manager access required to add rooms" }, { status: 403 });
      }
      const corePropertyId = String(body.corePropertyId || "").trim();
      const roomName = String(body.roomName || "").trim();
      if (!corePropertyId || !roomName) {
        return NextResponse.json({ error: "Building and room name are required" }, { status: 400 });
      }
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

      const amenities = Array.isArray(body.amenities)
        ? body.amenities.map((a: any) => String(a).trim()).filter(Boolean)
        : String(body.amenities || "")
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);

      const [room] = await db
        .insert(amenityRooms)
        .values({
          orgId,
          corePropertyId,
          propertyName: validProp.propertyName,
          buildingName: body.buildingName ? String(body.buildingName).trim() : null,
          floorOrZone: body.floorOrZone ? String(body.floorOrZone).trim() : null,
          roomName,
          roomType: String(body.roomType || "boardroom").trim().toLowerCase(),
          capacity: Math.max(1, Math.min(1000, Math.floor(Number(body.capacity) || 10))),
          amenities,
          hourlyRateInr: Math.max(0, Math.floor(Number(body.hourlyRateInr) || 0)),
          isActive: true,
        })
        .returning();

      await recordHelpdeskAuditLog({
        orgId,
        actorEmail: auth.userEmail,
        action: `Added amenity room "${roomName}" in ${validProp.propertyName}`,
      });

      return NextResponse.json({ success: true, room }, { status: 201 });
    }

    // Create Room Booking with overlap guard
    const roomId = String(body.roomId || "").trim();
    const bookingTitle = String(body.bookingTitle || "").trim();
    const bookingDate = String(body.bookingDate || "").trim();
    const startTime = String(body.startTime || "").trim();
    const endTime = String(body.endTime || "").trim();

    if (!UUID_REGEX.test(roomId) || !bookingTitle || !/^\d{4}-\d{2}-\d{2}$/.test(bookingDate)) {
      return NextResponse.json(
        { error: "Valid room, booking title, and date (YYYY-MM-DD) are required." },
        { status: 400 }
      );
    }

    const sMin = parseTimeToMinutes(startTime);
    const eMin = parseTimeToMinutes(endTime);
    if (sMin === null || eMin === null || eMin <= sMin) {
      return NextResponse.json(
        { error: "Invalid start/end time (HH:MM). End time must be after start time." },
        { status: 400 }
      );
    }

    const [room] = await db
      .select()
      .from(amenityRooms)
      .where(and(eq(amenityRooms.id, roomId), eq(amenityRooms.orgId, orgId)))
      .limit(1);

    if (!room || !room.isActive) {
      return NextResponse.json({ error: "Room not found in your organization" }, { status: 404 });
    }

    const attendeeCount = Math.max(1, Math.floor(Number(body.attendeeCount) || 1));
    if (attendeeCount > room.capacity) {
      return NextResponse.json(
        { error: `Attendee count (${attendeeCount}) exceeds room capacity (${room.capacity}).` },
        { status: 400 }
      );
    }

    const existingSameDay = await db
      .select()
      .from(amenityBookings)
      .where(
        and(
          eq(amenityBookings.orgId, orgId),
          eq(amenityBookings.roomId, room.id),
          eq(amenityBookings.bookingDate, bookingDate),
          eq(amenityBookings.status, "confirmed")
        )
      );

    const conflict = existingSameDay.find((b) =>
      hasTimeOverlap(startTime, endTime, b.startTime, b.endTime)
    );
    if (conflict) {
      return NextResponse.json(
        {
          success: false,
          code: "ROOM_TIME_CONFLICT",
          error: `Room "${room.roomName}" is already reserved from ${conflict.startTime} to ${conflict.endTime} on ${bookingDate}.`,
        },
        { status: 409 }
      );
    }

    const [booking] = await db
      .insert(amenityBookings)
      .values({
        orgId,
        roomId: room.id,
        corePropertyId: room.corePropertyId,
        bookedByName:
          String(body.bookedByName || "").trim() ||
          auth.userEmail?.split("@")[0] ||
          "Member",
        bookedByEmail: auth.userEmail || "member@officex.pro",
        tenantCompany: body.tenantCompany ? String(body.tenantCompany).trim() : null,
        bookingTitle,
        bookingDate,
        startTime,
        endTime,
        attendeeCount,
        cateringNotes: body.cateringNotes ? String(body.cateringNotes).trim() : null,
        status: "confirmed",
      })
      .returning();

    await recordHelpdeskAuditLog({
      orgId,
      actorEmail: auth.userEmail,
      action: `Booked ${room.roomName} on ${bookingDate} (${startTime}-${endTime}): ${bookingTitle}`,
    });

    return NextResponse.json({ success: true, booking }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to process room request" },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleCreateTicketOrBooking(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json();
    const orgId = await resolveHelpdeskOrgIdForCaller(auth, body.orgId);
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }
    const subErr = await requireHelpdeskSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;

    const bookingId = String(body.bookingId || "").trim();
    if (!UUID_REGEX.test(bookingId)) {
      return NextResponse.json({ error: "Valid bookingId UUID required" }, { status: 400 });
    }

    const [booking] = await db
      .select()
      .from(amenityBookings)
      .where(and(eq(amenityBookings.id, bookingId), eq(amenityBookings.orgId, orgId)))
      .limit(1);

    if (!booking) {
      return NextResponse.json({ error: "Booking not found" }, { status: 404 });
    }

    if (
      (auth.role === "occupant" || auth.role === "tenant") &&
      booking.bookedByEmail.toLowerCase() !== (auth.userEmail || "").toLowerCase()
    ) {
      return NextResponse.json({ error: "Cannot modify another occupant's booking" }, { status: 403 });
    }

    const nextStatus =
      body.status === "cancelled" || body.status === "completed" ? body.status : "cancelled";
    const [updated] = await db
      .update(amenityBookings)
      .set({ status: nextStatus, updatedAt: new Date() })
      .where(and(eq(amenityBookings.id, booking.id), eq(amenityBookings.orgId, orgId)))
      .returning();

    return NextResponse.json({ success: true, booking: updated });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to update booking" },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleManageHelpdesk(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id") || "";
    if (!UUID_REGEX.test(id)) {
      return NextResponse.json({ error: "Valid room UUID is required" }, { status: 400 });
    }
    const orgId = await resolveHelpdeskOrgIdForCaller(auth, searchParams.get("orgId"));
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }
    const subErr = await requireHelpdeskSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;

    const deleted = await db
      .delete(amenityRooms)
      .where(and(eq(amenityRooms.id, id), eq(amenityRooms.orgId, orgId)))
      .returning({ id: amenityRooms.id });
    if (deleted.length === 0) {
      return NextResponse.json({ error: "Room not found" }, { status: 404 });
    }
    return NextResponse.json({ success: true, deletedId: id });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to delete room" },
      { status: 500 }
    );
  }
}
