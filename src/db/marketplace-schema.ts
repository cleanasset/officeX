import { pgTable, uuid, varchar, text, decimal, integer, timestamp, date, boolean, jsonb, index } from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";
import { users } from "./schema";

// 1. Marketplace Owners (DISTINCT from Rent Roll Property Owners)
export const marketplaceOwners = pgTable("marketplace_owners", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").references(() => users.id),
  companyName: varchar("company_name", { length: 255 }),
  contactName: varchar("contact_name", { length: 255 }),
  email: varchar("email", { length: 255 }),
  phone: varchar("phone", { length: 50 }),
  roleType: varchar("role_type", { length: 50 }).default("MARKETPLACE_OWNER").notNull(),
  operatorType: varchar("operator_type", { length: 100 }).default("coworking_operator"),
  status: varchar("status", { length: 50 }).default("active").notNull(),
  verified: boolean("verified").default(false).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
});

// 2. Marketplace Listings (Scraped + User Created Spaces)
export const marketplaceListings = pgTable("marketplace_listings", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: varchar("slug", { length: 300 }).unique().notNull(),
  name: varchar("name", { length: 500 }).notNull(),
  brandName: varchar("brand_name", { length: 200 }),
  vertical: varchar("vertical", { length: 50 }).notNull(), // coworking | managed_office | commercial | virtual_office | meeting_room | day_pass
  status: varchar("status", { length: 30 }).default("active").notNull(), // active | draft | paused | archived
  city: varchar("city", { length: 100 }).notNull(),
  locality: varchar("locality", { length: 200 }),
  microMarket: varchar("micro_market", { length: 200 }),
  fullAddress: text("full_address"),
  pincode: varchar("pincode", { length: 20 }),
  latitude: varchar("latitude", { length: 50 }),
  longitude: varchar("longitude", { length: 50 }),
  totalAreaSqft: integer("total_area_sqft"),
  totalSeats: integer("total_seats"),
  buildingGrade: varchar("building_grade", { length: 20 }).default("Grade A"),
  buildingType: varchar("building_type", { length: 100 }),
  furnishingStatus: varchar("furnishing_status", { length: 50 }),
  images: jsonb("images").$type<string[]>().default([]),
  featuredImage: text("featured_image"),
  amenities: jsonb("amenities").$type<string[]>().default([]),
  pricingPlans: jsonb("pricing_plans").$type<{
    hotDeskMonthly?: number;
    dedicatedDeskMonthly?: number;
    privateCabinMonthly?: number;
    managedOfficeMonthly?: number;
    virtualOfficeMonthly?: number;
    dayPassPrice?: number;
    meetingRoomHourly?: number;
    rentPerSqft?: number;
    depositMonths?: number;
    lockInMonths?: number;
    [key: string]: any;
  }>().default({}),
  startingPrice: decimal("starting_price", { precision: 12, scale: 2 }),
  startingPriceUnit: varchar("starting_price_unit", { length: 50 }), // per_seat_month | per_sqft_month | per_hour | per_day | per_month
  description: text("description"),
  operatingHours: jsonb("operating_hours").$type<{
    monSat?: string;
    sun?: string;
    [key: string]: any;
  }>().default({}),
  avgRating: decimal("avg_rating", { precision: 3, scale: 2 }).default("4.50"),
  totalReviews: integer("total_reviews").default(0),
  nearestMetro: varchar("nearest_metro", { length: 200 }),
  metroDistance: varchar("metro_distance", { length: 100 }),
  consultantName: varchar("consultant_name", { length: 150 }),
  consultantPhone: varchar("consultant_phone", { length: 50 }),
  source: varchar("source", { length: 50 }).default("verified_listing"),
  sourceUrl: text("source_url"),
  marketplaceOwnerId: uuid("marketplace_owner_id").references(() => marketplaceOwners.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
}, (table) => ({
  cityIdx: index("idx_marketplace_listings_city").on(table.city),
  verticalIdx: index("idx_marketplace_listings_vertical").on(table.vertical),
  statusIdx: index("idx_marketplace_listings_status").on(table.status),
  slugIdx: index("idx_marketplace_listings_slug").on(table.slug),
  brandIdx: index("idx_marketplace_listings_brand").on(table.brandName)
}));

// 3. Marketplace Enquiries
export const marketplaceEnquiries = pgTable("marketplace_enquiries", {
  id: uuid("id").primaryKey().defaultRandom(),
  listingId: uuid("listing_id").references(() => marketplaceListings.id),
  listingName: varchar("listing_name", { length: 500 }),
  seekerName: varchar("seeker_name", { length: 255 }).notNull(),
  seekerEmail: varchar("seeker_email", { length: 255 }).notNull(),
  seekerPhone: varchar("seeker_phone", { length: 50 }).notNull(),
  companyName: varchar("company_name", { length: 255 }),
  seatsRequired: integer("seats_required"),
  moveInDate: varchar("move_in_date", { length: 50 }),
  budget: varchar("budget", { length: 100 }),
  vertical: varchar("vertical", { length: 50 }),
  city: varchar("city", { length: 100 }),
  status: varchar("status", { length: 50 }).default("new").notNull(), // new | contacted | visit_scheduled | negotiating | closed_won | closed_lost
  brokerId: uuid("broker_id"),
  brokerEmail: varchar("broker_email", { length: 255 }),
  brokerName: varchar("broker_name", { length: 255 }),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
});

// 4. Marketplace Site Visits
export const marketplaceSiteVisits = pgTable("marketplace_site_visits", {
  id: uuid("id").primaryKey().defaultRandom(),
  enquiryId: uuid("enquiry_id").references(() => marketplaceEnquiries.id),
  listingId: uuid("listing_id").references(() => marketplaceListings.id),
  visitorName: varchar("visitor_name", { length: 255 }).notNull(),
  visitorEmail: varchar("visitor_email", { length: 255 }),
  visitorPhone: varchar("visitor_phone", { length: 50 }),
  scheduledDate: varchar("scheduled_date", { length: 50 }).notNull(),
  scheduledTime: varchar("scheduled_time", { length: 50 }).notNull(),
  status: varchar("status", { length: 50 }).default("scheduled").notNull(), // scheduled | completed | cancelled | no_show
  hostName: varchar("host_name", { length: 200 }),
  brokerId: uuid("broker_id"),
  brokerEmail: varchar("broker_email", { length: 255 }),
  feedback: text("feedback"),
  rating: integer("rating"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull()
});

// 5. Marketplace Deals Pipeline (Pillar 1 standalone: Deal -> LOI -> Lease; optional bridge to OfficeX.PRO)
export const marketplaceDeals = pgTable("marketplace_deals", {
  id: uuid("id").primaryKey().defaultRandom(),
  enquiryId: uuid("enquiry_id").references(() => marketplaceEnquiries.id),
  listingId: uuid("listing_id").references(() => marketplaceListings.id),
  clientName: varchar("client_name", { length: 255 }).notNull(),
  intentType: varchar("intent_type", { length: 20 }).default("lease").notNull(), // lease | buy
  dealStage: varchar("deal_stage", { length: 50 }).default("inquiry").notNull(), // inquiry | visit_scheduled | visit_completed | negotiation | loi_issued | contract_signed | closed_won | closed_lost
  dealValue: decimal("deal_value", { precision: 14, scale: 2 }),
  commissionRate: decimal("commission_rate", { precision: 5, scale: 2 }).default("10.00"),
  commissionAmount: decimal("commission_amount", { precision: 12, scale: 2 }),
  brokerId: uuid("broker_id"),
  brokerEmail: varchar("broker_email", { length: 255 }),
  brokerName: varchar("broker_name", { length: 255 }),
  commissionPayoutStatus: varchar("commission_payout_status", { length: 40 }).default("pending"), // pending | approved | paid
  commissionTxId: varchar("commission_tx_id", { length: 120 }),
  targetMoveIn: date("target_move_in"),
  loiData: jsonb("loi_data").$type<{
    loiRef: string;
    status: "draft" | "issued" | "accepted" | "revision_requested";
    monthlyRent: number;
    areaSqft?: number | null;
    seats?: number | null;
    depositMonths: number;
    lockInMonths: number;
    leaseTermMonths: number;
    escalationPct: number;
    possessionDate?: string | null;
    specialTerms?: string | null;
    issuedAt?: string | null;
    issuedByEmail?: string | null;
    acceptedAt?: string | null;
    acceptedByEmail?: string | null;
    revisionNote?: string | null;
    revisionRequestedAt?: string | null;
  } | null>(),
  leaseData: jsonb("lease_data").$type<{
    leaseRef: string;
    status: "signed" | "active";
    signedAt: string;
    signedByEmail?: string | null;
    commencementDate: string;
    endDate: string;
    monthlyRent: number;
    securityDeposit: number;
    termMonths: number;
    lockInMonths: number;
    escalationPct: number;
    ocVerified?: boolean;
    insuranceVerified?: boolean;
    complianceNotes?: string | null;
    sentToRentRollAt?: string | null;
    rentRollContractCode?: string | null;
  } | null>(),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
});

// Relations
export const marketplaceOwnersRelations = relations(marketplaceOwners, ({ many }) => ({
  listings: many(marketplaceListings)
}));

export const marketplaceListingsRelations = relations(marketplaceListings, ({ one, many }) => ({
  owner: one(marketplaceOwners, {
    fields: [marketplaceListings.marketplaceOwnerId],
    references: [marketplaceOwners.id]
  }),
  enquiries: many(marketplaceEnquiries),
  siteVisits: many(marketplaceSiteVisits),
  deals: many(marketplaceDeals)
}));

export const marketplaceEnquiriesRelations = relations(marketplaceEnquiries, ({ one, many }) => ({
  listing: one(marketplaceListings, {
    fields: [marketplaceEnquiries.listingId],
    references: [marketplaceListings.id]
  }),
  siteVisits: many(marketplaceSiteVisits),
  deals: many(marketplaceDeals)
}));

// 6. Marketplace Instant Bookings (Day Pass, Meeting Room, Virtual Office + Razorpay)
export const marketplaceBookings = pgTable("marketplace_bookings", {
  id: uuid("id").primaryKey().defaultRandom(),
  bookingCode: varchar("booking_code", { length: 64 }).unique().notNull(),
  listingId: uuid("listing_id").references(() => marketplaceListings.id, { onDelete: "set null" }),
  listingSlug: varchar("listing_slug", { length: 300 }),
  listingName: varchar("listing_name", { length: 500 }).notNull(),
  city: varchar("city", { length: 100 }),
  marketplaceOwnerId: uuid("marketplace_owner_id").references(() => marketplaceOwners.id, { onDelete: "set null" }),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  bookingType: varchar("booking_type", { length: 50 }).notNull(), // day_pass | meeting_room | virtual_office
  seekerName: varchar("seeker_name", { length: 255 }).notNull(),
  seekerEmail: varchar("seeker_email", { length: 255 }).notNull(),
  seekerPhone: varchar("seeker_phone", { length: 50 }).notNull(),
  companyName: varchar("company_name", { length: 255 }),
  bookingDate: varchar("booking_date", { length: 30 }).notNull(),
  startTime: varchar("start_time", { length: 30 }),
  endTime: varchar("end_time", { length: 30 }),
  quantity: integer("quantity").default(1).notNull(),
  unitPriceInr: decimal("unit_price_inr", { precision: 12, scale: 2 }).notNull(),
  subtotalInr: decimal("subtotal_inr", { precision: 12, scale: 2 }).notNull(),
  gstInr: decimal("gst_inr", { precision: 12, scale: 2 }).notNull(),
  totalInr: decimal("total_inr", { precision: 12, scale: 2 }).notNull(),
  platformFeeInr: decimal("platform_fee_inr", { precision: 12, scale: 2 }).default("0.00").notNull(),
  hostPayoutInr: decimal("host_payout_inr", { precision: 12, scale: 2 }).default("0.00").notNull(),
  paymentStatus: varchar("payment_status", { length: 40 }).default("pending").notNull(), // pending | paid | failed | refunded
  bookingStatus: varchar("booking_status", { length: 40 }).default("pending_payment").notNull(), // pending_payment | confirmed | checked_in | completed | cancelled
  razorpayOrderId: varchar("razorpay_order_id", { length: 120 }),
  razorpayPaymentId: varchar("razorpay_payment_id", { length: 120 }),
  razorpaySignature: varchar("razorpay_signature", { length: 255 }),
  passCode: varchar("pass_code", { length: 80 }),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
}, (table) => ({
  ownerIdx: index("idx_marketplace_bookings_owner").on(table.marketplaceOwnerId),
  emailIdx: index("idx_marketplace_bookings_email").on(table.seekerEmail),
  statusIdx: index("idx_marketplace_bookings_status").on(table.bookingStatus)
}));

// 7. Marketplace Enterprise Requirement Briefs (/public/wizard & /marketplace/requirement)
export const marketplaceRequirements = pgTable("marketplace_requirements", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  companyName: varchar("company_name", { length: 255 }).notNull(),
  legalEntity: varchar("legal_entity", { length: 100 }),
  industry: varchar("industry", { length: 150 }),
  gstin: varchar("gstin", { length: 30 }),
  contactPerson: varchar("contact_person", { length: 255 }),
  email: varchar("email", { length: 255 }),
  phone: varchar("phone", { length: 50 }),
  targetCity: varchar("target_city", { length: 100 }).notNull(),
  microMarket: varchar("micro_market", { length: 200 }),
  workspaceType: varchar("workspace_type", { length: 150 }),
  seatsRequired: integer("seats_required").default(10).notNull(),
  areaSqft: integer("area_sqft"),
  cabins: integer("cabins"),
  meetingRooms: integer("meeting_rooms"),
  monthlyBudget: varchar("monthly_budget", { length: 150 }),
  targetMoveIn: varchar("target_move_in", { length: 100 }),
  leaseTermYears: varchar("lease_term_years", { length: 100 }),
  fmRequirements: jsonb("fm_requirements").$type<string[]>().default([]),
  matchedCount: integer("matched_count").default(0).notNull(),
  status: varchar("status", { length: 50 }).default("submitted").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
});

// 8. Vendor Onboarding & KYC Applications (Track B)
export const vendorApplications = pgTable("vendor_applications", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  organizationId: uuid("organization_id"),
  vendorProfileId: uuid("vendor_profile_id"),
  companyName: varchar("company_name", { length: 255 }).notNull(),
  businessType: varchar("business_type", { length: 100 }).notNull(),
  contactPerson: varchar("contact_person", { length: 255 }).notNull(),
  email: varchar("email", { length: 255 }).notNull(),
  phone: varchar("phone", { length: 50 }),
  description: text("description"),
  gstin: varchar("gstin", { length: 20 }),
  pan: varchar("pan", { length: 15 }),
  categories: jsonb("categories").$type<string[]>().default([]),
  citiesServed: jsonb("cities_served").$type<string[]>().default([]),
  yearsInBusiness: integer("years_in_business").default(0).notNull(),
  employeeCount: integer("employee_count").default(0).notNull(),
  bankAccountLast4: varchar("bank_account_last4", { length: 10 }),
  bankIfsc: varchar("bank_ifsc", { length: 20 }),
  docUrls: jsonb("doc_urls").$type<Array<{ type: string; number?: string; url: string }>>().default([]),
  kycStatus: varchar("kyc_status", { length: 40 }).default("pending_review").notNull(), // pending_review | approved | rejected | resubmitted
  adminNotes: text("admin_notes"),
  reviewedBy: varchar("reviewed_by", { length: 255 }),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
}, (table) => ({
  emailIdx: index("idx_vendor_applications_email").on(table.email),
  statusIdx: index("idx_vendor_applications_status").on(table.kycStatus)
}));

// 9. Vendor Work Order Daily Logs & Checklists (Track B)
export const vendorWorkLogs = pgTable("vendor_work_logs", {
  id: uuid("id").primaryKey().defaultRandom(),
  workOrderId: varchar("work_order_id", { length: 80 }).notNull(),
  orgId: varchar("org_id", { length: 100 }).notNull(),
  vendorEmail: varchar("vendor_email", { length: 255 }),
  logDate: varchar("log_date", { length: 20 }).notNull(),
  shift: varchar("shift", { length: 40 }).default("Morning").notNull(),
  attendancePresent: integer("attendance_present").default(0).notNull(),
  attendanceTotal: integer("attendance_total").default(0).notNull(),
  checklistItems: jsonb("checklist_items").$type<Array<{ label: string; checked: boolean }>>().default([]),
  gpsCoords: varchar("gps_coords", { length: 120 }),
  notes: text("notes"),
  clientVerified: boolean("client_verified").default(false).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull()
}, (table) => ({
  woIdx: index("idx_vendor_work_logs_wo").on(table.workOrderId),
  orgIdx: index("idx_vendor_work_logs_org").on(table.orgId)
}));

// 10. Verified 5-Dimension Vendor Ratings & Reviews (Track B)
export const vendorReviews = pgTable("vendor_reviews", {
  id: uuid("id").primaryKey().defaultRandom(),
  workOrderId: varchar("work_order_id", { length: 80 }),
  rfqId: varchar("rfq_id", { length: 80 }),
  vendorName: varchar("vendor_name", { length: 255 }).notNull(),
  vendorEmail: varchar("vendor_email", { length: 255 }),
  reviewerEmail: varchar("reviewer_email", { length: 255 }).notNull(),
  reviewerOrgId: varchar("reviewer_org_id", { length: 100 }).notNull(),
  propertyName: varchar("property_name", { length: 255 }),
  overallRating: decimal("overall_rating", { precision: 3, scale: 2 }).notNull(),
  qualityRating: integer("quality_rating").notNull(),
  timelinessRating: integer("timeliness_rating").notNull(),
  slaRating: integer("sla_rating").notNull(),
  responsivenessRating: integer("responsiveness_rating").notNull(),
  professionalismRating: integer("professionalism_rating").notNull(),
  comment: text("comment"),
  recommend: boolean("recommend").default(true).notNull(),
  rehire: boolean("rehire").default(true).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull()
}, (table) => ({
  vendorIdx: index("idx_vendor_reviews_vendor").on(table.vendorName),
  orgIdx: index("idx_vendor_reviews_org").on(table.reviewerOrgId)
}));

// 11. Vendor Work Order Escrow Invoices & Payouts Ledger (Track B)
export const vendorEscrowInvoices = pgTable("vendor_escrow_invoices", {
  id: uuid("id").primaryKey().defaultRandom(),
  invoiceNo: varchar("invoice_no", { length: 64 }).unique().notNull(),
  workOrderId: varchar("work_order_id", { length: 80 }).notNull(),
  orgId: varchar("org_id", { length: 100 }).notNull(),
  vendorName: varchar("vendor_name", { length: 255 }).notNull(),
  vendorEmail: varchar("vendor_email", { length: 255 }),
  billingPeriod: varchar("billing_period", { length: 40 }).notNull(),
  grossAmountInr: decimal("gross_amount_inr", { precision: 14, scale: 2 }).notNull(),
  platformFeePct: decimal("platform_fee_pct", { precision: 5, scale: 2 }).default("10.00").notNull(),
  platformFeeInr: decimal("platform_fee_inr", { precision: 14, scale: 2 }).notNull(),
  netPayoutInr: decimal("net_payout_inr", { precision: 14, scale: 2 }).notNull(),
  paymentMode: varchar("payment_mode", { length: 80 }).default("Razorpay Escrow Route").notNull(),
  escrowStatus: varchar("escrow_status", { length: 40 }).default("escrow_held").notNull(), // pending | escrow_held | released | disputed
  transactionId: varchar("transaction_id", { length: 120 }),
  paidDate: varchar("paid_date", { length: 30 }),
  releasedBy: varchar("released_by", { length: 255 }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
}, (table) => ({
  woIdx: index("idx_vendor_escrow_wo").on(table.workOrderId),
  orgIdx: index("idx_vendor_escrow_org").on(table.orgId),
  vendorIdx: index("idx_vendor_escrow_vendor").on(table.vendorEmail)
}));

// 12. Broker & Channel Partner Onboarding & RERA KYC Applications
export const brokerApplications = pgTable("broker_applications", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  organizationId: uuid("organization_id"),
  brokerProfileId: uuid("broker_profile_id"),
  brokerType: varchar("broker_type", { length: 50 }).default("INDIVIDUAL").notNull(), // INDIVIDUAL | FIRM | CHANNEL_PARTNER
  companyName: varchar("company_name", { length: 255 }).notNull(),
  contactPerson: varchar("contact_person", { length: 255 }).notNull(),
  email: varchar("email", { length: 255 }).notNull(),
  phone: varchar("phone", { length: 50 }),
  reraApplicable: boolean("rera_applicable").default(true).notNull(),
  reraRegistrationNo: varchar("rera_registration_no", { length: 80 }),
  pan: varchar("pan", { length: 15 }),
  gstin: varchar("gstin", { length: 20 }),
  services: jsonb("services").$type<string[]>().default([]),
  operatingCities: jsonb("operating_cities").$type<string[]>().default([]),
  operatingMicroMarkets: jsonb("operating_micro_markets").$type<string[]>().default([]),
  yearsInBusiness: integer("years_in_business").default(0).notNull(),
  teamSizeBand: varchar("team_size_band", { length: 50 }),
  typicalDealSizeBand: varchar("typical_deal_size_band", { length: 50 }),
  bankAccountLast4: varchar("bank_account_last4", { length: 10 }),
  bankIfsc: varchar("bank_ifsc", { length: 20 }),
  docUrls: jsonb("doc_urls").$type<Array<{ type: string; number?: string; url: string }>>().default([]),
  kycStatus: varchar("kyc_status", { length: 40 }).default("pending_review").notNull(), // pending_review | approved | rejected | resubmitted
  adminNotes: text("admin_notes"),
  reviewedBy: varchar("reviewed_by", { length: 255 }),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
}, (table) => ({
  emailIdx: index("idx_broker_applications_email").on(table.email),
  statusIdx: index("idx_broker_applications_status").on(table.kycStatus)
}));
