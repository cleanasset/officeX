import {
  pgTable,
  uuid,
  varchar,
  text,
  integer,
  timestamp,
  date,
  jsonb,
  index,
} from "drizzle-orm/pg-core";

// ============================================================================
// OFFICEX 52-Week PPM & Digital Asset Passport Database Schema
// ============================================================================

export const ppmAssets = pgTable(
  "ppm_assets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: varchar("org_id", { length: 100 }).notNull(),
    propertyId: varchar("property_id", { length: 100 }).notNull(),
    propertyName: varchar("property_name", { length: 255 }).notNull(),
    buildingName: varchar("building_name", { length: 255 }),
    floorOrZone: varchar("floor_or_zone", { length: 120 }),
    assetCode: varchar("asset_code", { length: 100 }).notNull(),
    name: varchar("name", { length: 255 }).notNull(),
    category: varchar("category", { length: 100 }).notNull(), // HVAC, Electrical, DG Set, Vertical Transport, Fire Safety, Plumbing/STP, Turnstile/Security
    oemMake: varchar("oem_make", { length: 120 }),
    serialNumber: varchar("serial_number", { length: 120 }),
    criticality: varchar("criticality", { length: 20 }).default("standard").notNull(), // critical, high, standard
    frequency: varchar("frequency", { length: 40 }).default("monthly").notNull(), // weekly, biweekly, monthly, quarterly, half_yearly, annual
    startWeek: integer("start_week").default(1).notNull(),
    vendorName: varchar("vendor_name", { length: 255 }),
    technicianName: varchar("technician_name", { length: 255 }),
    amcContractRef: varchar("amc_contract_ref", { length: 120 }),
    amcExpiry: date("amc_expiry"),
    warrantyExpiry: date("warranty_expiry"),
    installDate: date("install_date"),
    checklistTemplate: jsonb("checklist_template").$type<string[]>().default([]),
    qrToken: varchar("qr_token", { length: 120 }).unique().notNull(),
    status: varchar("status", { length: 40 }).default("active").notNull(), // active, maintenance, retired
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_ppm_assets_org").on(table.orgId),
    index("idx_ppm_assets_prop").on(table.propertyId),
    index("idx_ppm_assets_cat").on(table.category),
  ]
);

export const ppmSchedules = pgTable(
  "ppm_schedules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: varchar("org_id", { length: 100 }).notNull(),
    propertyId: varchar("property_id", { length: 100 }).notNull(),
    assetId: uuid("asset_id")
      .references(() => ppmAssets.id, { onDelete: "cascade" })
      .notNull(),
    fiscalYear: integer("fiscal_year").notNull(),
    weekNumber: integer("week_number").notNull(), // 1..52
    weekLabel: varchar("week_label", { length: 8 }).notNull(), // W01..W52
    scheduledDate: date("scheduled_date").notNull(),
    status: varchar("status", { length: 30 }).default("sched").notNull(), // sched, progress, done, overdue, skipped
    assignedTo: varchar("assigned_to", { length: 255 }),
    checklistResponses: jsonb("checklist_responses")
      .$type<Array<{ item: string; checked: boolean; note?: string }>>()
      .default([]),
    readings: jsonb("readings").$type<Record<string, string>>().default({}),
    evidenceUrls: jsonb("evidence_urls").$type<string[]>().default([]),
    remarks: text("remarks"),
    workOrderRef: varchar("work_order_ref", { length: 120 }),
    completedBy: varchar("completed_by", { length: 255 }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_ppm_sched_org").on(table.orgId),
    index("idx_ppm_sched_asset_year").on(table.assetId, table.fiscalYear),
    index("idx_ppm_sched_week").on(table.weekNumber),
  ]
);
