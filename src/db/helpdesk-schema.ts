import {
  pgTable,
  uuid,
  varchar,
  text,
  integer,
  boolean,
  timestamp,
  date,
  jsonb,
  index,
} from "drizzle-orm/pg-core";
import { helpdeskTickets } from "./schema";

// ============================================================================
// OFFICEX Tenant Helpdesk, 10-Second QR Zones, Room Booking & Broadcasts Schema
// ============================================================================

export const helpdeskTicketEvents = pgTable(
  "helpdesk_ticket_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: varchar("org_id", { length: 100 }).notNull(),
    ticketId: uuid("ticket_id")
      .references(() => helpdeskTickets.id, { onDelete: "cascade" })
      .notNull(),
    actorEmail: varchar("actor_email", { length: 255 }),
    actorName: varchar("actor_name", { length: 255 }),
    eventType: varchar("event_type", { length: 50 }).notNull(), // created, assigned, status_change, comment, escalated, rated
    message: text("message").notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_hd_events_ticket").on(table.ticketId),
    index("idx_hd_events_org").on(table.orgId),
  ]
);

export const helpdeskQrZones = pgTable(
  "helpdesk_qr_zones",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: varchar("org_id", { length: 100 }).notNull(),
    corePropertyId: varchar("core_property_id", { length: 100 }).notNull(),
    propertyName: varchar("property_name", { length: 255 }).notNull(),
    buildingName: varchar("building_name", { length: 255 }),
    floorOrZone: varchar("floor_or_zone", { length: 120 }).notNull(),
    zoneName: varchar("zone_name", { length: 255 }).notNull(),
    defaultCategory: varchar("default_category", { length: 80 }).default("Facility").notNull(),
    linkedAssetId: uuid("linked_asset_id"),
    linkedAssetName: varchar("linked_asset_name", { length: 255 }),
    qrToken: varchar("qr_token", { length: 120 }).unique().notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_hd_qr_org").on(table.orgId),
    index("idx_hd_qr_prop").on(table.corePropertyId),
  ]
);

export const amenityRooms = pgTable(
  "amenity_rooms",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: varchar("org_id", { length: 100 }).notNull(),
    corePropertyId: varchar("core_property_id", { length: 100 }).notNull(),
    propertyName: varchar("property_name", { length: 255 }).notNull(),
    buildingName: varchar("building_name", { length: 255 }),
    floorOrZone: varchar("floor_or_zone", { length: 120 }),
    roomName: varchar("room_name", { length: 255 }).notNull(),
    roomType: varchar("room_type", { length: 50 }).default("boardroom").notNull(), // boardroom, conference, auditorium, pantry, pod
    capacity: integer("capacity").default(10).notNull(),
    amenities: jsonb("amenities").$type<string[]>().default([]),
    hourlyRateInr: integer("hourly_rate_inr").default(0).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_amenity_rooms_org").on(table.orgId),
    index("idx_amenity_rooms_prop").on(table.corePropertyId),
  ]
);

export const amenityBookings = pgTable(
  "amenity_bookings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: varchar("org_id", { length: 100 }).notNull(),
    roomId: uuid("room_id")
      .references(() => amenityRooms.id, { onDelete: "cascade" })
      .notNull(),
    corePropertyId: varchar("core_property_id", { length: 100 }).notNull(),
    bookedByName: varchar("booked_by_name", { length: 255 }).notNull(),
    bookedByEmail: varchar("booked_by_email", { length: 255 }).notNull(),
    tenantCompany: varchar("tenant_company", { length: 255 }),
    bookingTitle: varchar("booking_title", { length: 255 }).notNull(),
    bookingDate: date("booking_date").notNull(), // YYYY-MM-DD
    startTime: varchar("start_time", { length: 10 }).notNull(), // HH:MM
    endTime: varchar("end_time", { length: 10 }).notNull(), // HH:MM
    attendeeCount: integer("attendee_count").default(1).notNull(),
    cateringNotes: text("catering_notes"),
    status: varchar("status", { length: 30 }).default("confirmed").notNull(), // confirmed, cancelled, completed
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_amenity_bookings_org").on(table.orgId),
    index("idx_amenity_bookings_room_date").on(table.roomId, table.bookingDate),
  ]
);

export const tenantBroadcasts = pgTable(
  "tenant_broadcasts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: varchar("org_id", { length: 100 }).notNull(),
    corePropertyId: varchar("core_property_id", { length: 100 }),
    propertyName: varchar("property_name", { length: 255 }),
    title: varchar("title", { length: 255 }).notNull(),
    message: text("message").notNull(),
    severity: varchar("severity", { length: 30 }).default("info").notNull(), // info, maintenance, urgent
    audience: varchar("audience", { length: 80 }).default("All Occupants").notNull(),
    authorEmail: varchar("author_email", { length: 255 }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_tenant_broadcasts_org").on(table.orgId),
  ]
);
