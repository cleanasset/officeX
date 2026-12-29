import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import Razorpay from "razorpay";
import { db } from "@/db";
import {
  marketplaceListings,
  marketplaceEnquiries,
  marketplaceSiteVisits,
  marketplaceDeals,
  marketplaceOwners,
  marketplaceBookings,
  marketplaceRequirements,
  vendorApplications,
  brokerApplications,
} from "@/db/marketplace-schema";
import { auditLogs, documents } from "@/db/schema";
import { eq, or, ilike, sql, desc, inArray } from "drizzle-orm";
import { requireAdmin } from "@/lib/api-auth-guard";
import { validateCsrf } from "@/lib/csrf";
import { readPlatformKv, writePlatformKv } from "@/lib/org-kv-store";
import { resolveAuditActorUserId } from "@/lib/rent-roll/audit-helper";
import { sendMarketplaceEventEmail } from "@/lib/email-service";
import { getMasterListings } from "@/lib/marketplace-master";
import { getCanonicalAppUrl } from "@/lib/app-url";

const MP_SETTINGS_KV_KEY = "marketplace_settings_v1";
const BROKER_RR_KV_KEY = "broker_rr_state_v1";

function normalizeToken(val?: string | null): string {
  return String(val || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function cityMatches(brokerCities: string[], targetCity?: string | null): boolean {
  const target = normalizeToken(targetCity);
  if (!target) return false;
  const targetBase = target.replace(/\bncr\b/g, "").trim();
  return brokerCities.some((raw) => {
    const bc = normalizeToken(raw);
    if (!bc) return false;
    const bcBase = bc.replace(/\bncr\b/g, "").trim();
    return (
      bc === target ||
      (bcBase && targetBase && (bcBase === targetBase || bcBase.includes(targetBase) || targetBase.includes(bcBase))) ||
      bc.includes(target) ||
      target.includes(bc)
    );
  });
}

function areaMatches(brokerAreas: string[], targetArea?: string | null): boolean {
  const target = normalizeToken(targetArea);
  if (!target) return false;
  return brokerAreas.some((raw) => {
    const ba = normalizeToken(raw);
    return Boolean(ba && (ba === target || ba.includes(target) || target.includes(ba)));
  });
}

function verticalToBrokerService(vertical?: string | null): string | null {
  const v = normalizeToken(vertical);
  if (!v) return null;
  if (v.includes("managed")) return "MANAGED_OFFICE";
  if (v.includes("cowork") || v.includes("day pass") || v.includes("meeting") || v.includes("virtual")) return "COWORKING_ADVISORY";
  if (v.includes("retail")) return "RETAIL_SPACES";
  if (v.includes("warehouse") || v.includes("industrial")) return "WAREHOUSE_INDUSTRIAL";
  if (v.includes("commercial") || v.includes("office") || v.includes("building")) return "COMMERCIAL_LEASING";
  return null;
}

function brokerOffersService(brokerServices: any, requiredService: string | null): boolean {
  if (!requiredService) return true;
  if (!Array.isArray(brokerServices) || brokerServices.length === 0) return false;
  return brokerServices.some((s) => String(s || "").trim().toUpperCase() === requiredService);
}

function pickNextRoundRobinBroker(
  approvedBrokers: any[],
  city?: string | null,
  area?: string | null,
  vertical?: string | null,
  rrPointers: Record<string, number> = {}
): { broker: any; tier: "area_service" | "city_service"; groupKey: string; service: string | null } | null {
  if (!approvedBrokers.length) return null;

  const requiredService = verticalToBrokerService(vertical);
  const sorted = [...approvedBrokers].sort((a, b) =>
    String(a.email || "").toLowerCase().localeCompare(String(b.email || "").toLowerCase())
  );

  // Only brokers who explicitly offer the required space service are eligible (else stays Direct Owner 0%)
  const serviceEligible = sorted.filter((b) => brokerOffersService(b.services, requiredService));
  if (serviceEligible.length === 0) return null;

  // Tier 1: Nearest match (same city + overlapping business area + matching service)
  const areaGroup = serviceEligible.filter((b) => {
    const cities = Array.isArray(b.operatingCities) ? b.operatingCities : [];
    const areas = Array.isArray(b.operatingMicroMarkets) ? b.operatingMicroMarkets : [];
    return cityMatches(cities, city) && areaMatches(areas, area);
  });

  // Tier 2: Same city + matching service fallback
  const cityGroup = serviceEligible.filter((b) => {
    const cities = Array.isArray(b.operatingCities) ? b.operatingCities : [];
    return cityMatches(cities, city);
  });

  const pool = areaGroup.length > 0 ? areaGroup : cityGroup;
  if (pool.length === 0) return null;

  const tier: "area_service" | "city_service" = areaGroup.length > 0 ? "area_service" : "city_service";
  const cityKey = normalizeToken(city) || "unknown";
  const areaKey = tier === "area_service" ? normalizeToken(area) || "all" : "all";
  const svcKey = (requiredService || "any").toLowerCase();
  const groupKey = `${tier}:${cityKey}:${areaKey}:${svcKey}`;

  const lastIdx = Number.isInteger(rrPointers[groupKey]) ? rrPointers[groupKey] : -1;
  const nextIdx = (lastIdx + 1) % pool.length;
  rrPointers[groupKey] = nextIdx;

  return { broker: pool[nextIdx], tier, groupKey, service: requiredService };
}

const SEED_MARKETPLACE_SETTINGS = {
  launchCities: [
    { city: "Noida", active: true, priority: 1, propertiesCount: 0 },
    { city: "Gurgaon", active: true, priority: 2, propertiesCount: 0 },
    { city: "Faridabad", active: true, priority: 3, propertiesCount: 0 },
    { city: "Delhi", active: true, priority: 4, propertiesCount: 0 },
    { city: "Mumbai", active: false, priority: 5, propertiesCount: 0 },
    { city: "Bengaluru", active: false, priority: 6, propertiesCount: 0 },
  ],
  leadRouting: {
    autoAssign: true,
    routingStrategy: "geographic_matching",
    fallbackBroker: "Central OfficeX Commercial Team",
  },
  verificationPolicy: {
    requireReraForBrokers: true,
    requirePanGstForOperators: true,
    autoPublishApprovedOperators: false,
  },
  commissionRules: {
    standardBrokeragePct: 10.0,
    lockinThresholdMonths: 12,
    dayPassPlatformFeePct: 15.0,
  },
};

async function writeAdminMarketplaceAudit(params: {
  actorEmail?: string | null;
  action: string;
  severity?: "info" | "warning" | "critical";
  ip?: string | null;
}) {
  try {
    const actorId = await resolveAuditActorUserId(params.actorEmail);
    await db.insert(auditLogs).values({
      actorId,
      traceId: `mp_${crypto.randomBytes(6).toString("hex")}`,
      module: "office_marketplace_admin",
      action: params.action,
      ipAddress: params.ip ? String(params.ip).slice(0, 45) : null,
      severity: params.severity || "info",
    });
  } catch (err) {
    console.warn("Admin marketplace audit log write warning:", err);
  }
}

function computeLiveCityCounts(dbListings: Array<{ city: string | null }>) {
  const counts = new Map<string, number>();
  const bump = (raw: string | null | undefined) => {
    const c = String(raw || "").trim().toLowerCase();
    if (!c) return;
    counts.set(c, (counts.get(c) || 0) + 1);
  };
  for (const row of dbListings) bump(row.city);
  try {
    for (const m of getMasterListings()) bump(m.city);
  } catch {}

  return (cityName: string): number => {
    const target = cityName.trim().toLowerCase();
    if (!target) return 0;
    let sum = 0;
    for (const [k, v] of counts.entries()) {
      if (
        k === target ||
        (target === "delhi" && (k.includes("delhi") || k.includes("ghaziabad"))) ||
        (target === "gurgaon" && (k.includes("gurgaon") || k.includes("gurugram"))) ||
        (target === "noida" && k.includes("noida")) ||
        (target === "bengaluru" && (k.includes("bengaluru") || k.includes("bangalore")))
      ) {
        sum += v;
      }
    }
    return sum;
  };
}

export async function GET(request: NextRequest) {
  try {
    const guard = requireAdmin(request);
    if (guard.error) return guard.error;

    const { searchParams } = new URL(request.url);
    const view = searchParams.get("view") || "listings";
    const q = searchParams.get("q") || "";
    const city = searchParams.get("city") || "";
    const status = searchParams.get("status") || "all";
    const page = Math.max(1, Number(searchParams.get("page")) || 1);
    const limit = Math.min(100, Math.max(10, Number(searchParams.get("limit")) || 25));
    const offset = (page - 1) * limit;

    // 1. INBOUND SEEKER ENQUIRIES VIEW
    if (view === "enquiries") {
      const conditions: any[] = [];
      if (city && city.toLowerCase() !== "all") {
        conditions.push(ilike(marketplaceEnquiries.city, `%${city.trim()}%`));
      }
      if (status && status !== "all") {
        conditions.push(eq(marketplaceEnquiries.status, status));
      }
      if (q.trim()) {
        const term = `%${q.trim()}%`;
        conditions.push(
          or(
            ilike(marketplaceEnquiries.seekerName, term),
            ilike(marketplaceEnquiries.seekerEmail, term),
            ilike(marketplaceEnquiries.companyName, term),
            ilike(marketplaceEnquiries.listingName, term)
          )
        );
      }
      const whereClause = conditions.length > 0 ? sql.join(conditions, sql` AND `) : undefined;

      const [rows, countRes] = await Promise.all([
        db
          .select()
          .from(marketplaceEnquiries)
          .where(whereClause)
          .orderBy(desc(marketplaceEnquiries.createdAt))
          .limit(limit)
          .offset(offset),
        db
          .select({ count: sql<number>`count(*)` })
          .from(marketplaceEnquiries)
          .where(whereClause),
      ]);
      const total = Number(countRes[0]?.count || 0);

      // Attach listing allowBrokers & area metadata so Admin sees Direct Only flags
      const enqListingIds = Array.from(
        new Set(rows.map((r) => (r.listingId ? String(r.listingId) : "")).filter(Boolean))
      );
      const listingMetaMap = new Map<string, { allowBrokers: boolean; area: string | null }>();
      if (enqListingIds.length > 0) {
        const lRows = await db
          .select({
            id: marketplaceListings.id,
            locality: marketplaceListings.locality,
            microMarket: marketplaceListings.microMarket,
            pricingPlans: marketplaceListings.pricingPlans,
          })
          .from(marketplaceListings)
          .where(inArray(marketplaceListings.id, enqListingIds));
        for (const lr of lRows) {
          listingMetaMap.set(lr.id, {
            allowBrokers: (lr.pricingPlans as any)?.allowBrokers !== false,
            area: lr.microMarket || lr.locality || null,
          });
        }
      }

      const enrichedRows = rows.map((r) => {
        const meta = r.listingId ? listingMetaMap.get(String(r.listingId)) : null;
        return {
          ...r,
          listingAllowBrokers: meta ? meta.allowBrokers : true,
          listingArea: meta?.area || null,
        };
      });

      return NextResponse.json({
        success: true,
        view: "enquiries",
        enquiries: enrichedRows,
        pagination: { total, page, limit, totalPages: Math.ceil(total / limit) || 1 },
      });
    }

    // 2. SITE VISITS & TOURS VIEW
    if (view === "visits") {
      const conditions: any[] = [];
      if (status && status !== "all") {
        conditions.push(eq(marketplaceSiteVisits.status, status));
      }
      if (q.trim()) {
        const term = `%${q.trim()}%`;
        conditions.push(
          or(
            ilike(marketplaceSiteVisits.visitorName, term),
            ilike(marketplaceSiteVisits.visitorEmail, term),
            ilike(marketplaceSiteVisits.hostName, term)
          )
        );
      }
      const whereClause = conditions.length > 0 ? sql.join(conditions, sql` AND `) : undefined;

      const [rows, countRes] = await Promise.all([
        db
          .select()
          .from(marketplaceSiteVisits)
          .where(whereClause)
          .orderBy(desc(marketplaceSiteVisits.createdAt))
          .limit(limit)
          .offset(offset),
        db
          .select({ count: sql<number>`count(*)` })
          .from(marketplaceSiteVisits)
          .where(whereClause),
      ]);
      const total = Number(countRes[0]?.count || 0);

      return NextResponse.json({
        success: true,
        view: "visits",
        visits: rows,
        pagination: { total, page, limit, totalPages: Math.ceil(total / limit) || 1 },
      });
    }

    // 3. DEALS & BROKERAGE COMMISSIONS PIPELINE VIEW
    if (view === "deals") {
      const conditions: any[] = [];
      if (status && status !== "all") {
        conditions.push(eq(marketplaceDeals.dealStage, status));
      }
      if (q.trim()) {
        const term = `%${q.trim()}%`;
        conditions.push(
          or(
            ilike(marketplaceDeals.clientName, term),
            ilike(marketplaceDeals.brokerName, term),
            ilike(marketplaceDeals.brokerEmail, term)
          )
        );
      }
      const whereClause = conditions.length > 0 ? sql.join(conditions, sql` AND `) : undefined;

      const [rows, countRes, metricRes] = await Promise.all([
        db
          .select()
          .from(marketplaceDeals)
          .where(whereClause)
          .orderBy(desc(marketplaceDeals.createdAt))
          .limit(limit)
          .offset(offset),
        db
          .select({ count: sql<number>`count(*)` })
          .from(marketplaceDeals)
          .where(whereClause),
        db
          .select({
            totalPipelineValue: sql<number>`coalesce(sum(case when deal_stage <> 'closed_lost' then deal_value::numeric else 0 end), 0)`,
            totalCommissionEarned: sql<number>`coalesce(sum(case when deal_stage in ('contract_signed', 'closed_won') then commission_amount::numeric else 0 end), 0)`,
            activeDealsCount: sql<number>`count(*) filter (where deal_stage not in ('closed_won', 'closed_lost'))`,
          })
          .from(marketplaceDeals),
      ]);
      const total = Number(countRes[0]?.count || 0);

      return NextResponse.json({
        success: true,
        view: "deals",
        deals: rows,
        metrics: {
          totalPipelineValue: Number(metricRes[0]?.totalPipelineValue || 0),
          totalCommissionEarned: Number(metricRes[0]?.totalCommissionEarned || 0),
          activeDealsCount: Number(metricRes[0]?.activeDealsCount || 0),
        },
        pagination: { total, page, limit, totalPages: Math.ceil(total / limit) || 1 },
      });
    }

    // 4. SPACE OPERATORS & PARTNERS VIEW
    if (view === "owners") {
      const conditions: any[] = [];
      if (q.trim()) {
        const term = `%${q.trim()}%`;
        conditions.push(
          or(
            ilike(marketplaceOwners.companyName, term),
            ilike(marketplaceOwners.contactName, term),
            ilike(marketplaceOwners.email, term)
          )
        );
      }
      const whereClause = conditions.length > 0 ? sql.join(conditions, sql` AND `) : undefined;

      const [rows, countRes, listingCounts] = await Promise.all([
        db
          .select()
          .from(marketplaceOwners)
          .where(whereClause)
          .orderBy(desc(marketplaceOwners.createdAt))
          .limit(limit)
          .offset(offset),
        db
          .select({ count: sql<number>`count(*)` })
          .from(marketplaceOwners)
          .where(whereClause),
        db
          .select({
            ownerId: marketplaceListings.marketplaceOwnerId,
            count: sql<number>`count(*)`,
          })
          .from(marketplaceListings)
          .groupBy(marketplaceListings.marketplaceOwnerId),
      ]);

      const countMap = new Map<string, number>();
      for (const lc of listingCounts) {
        if (lc.ownerId) countMap.set(lc.ownerId, Number(lc.count || 0));
      }
      const total = Number(countRes[0]?.count || 0);

      return NextResponse.json({
        success: true,
        view: "owners",
        owners: rows.map((o) => ({ ...o, listingsCount: countMap.get(o.id) || 0 })),
        pagination: { total, page, limit, totalPages: Math.ceil(total / limit) || 1 },
      });
    }

    // 5. REQUEST APPROVALS VIEW
    if (view === "approvals") {
      const rawPendingSpaces = await db
        .select({
          id: marketplaceListings.id,
          title: marketplaceListings.name,
          requesterName: marketplaceListings.brandName,
          details: sql<string>`concat(coalesce(total_seats::text, '0'), ' Seats · ', coalesce(total_area_sqft::text, '0'), ' sqft · ', coalesce(city, ''))`,
          status: marketplaceListings.status,
          pricingPlans: marketplaceListings.pricingPlans,
          images: marketplaceListings.images,
          featuredImage: marketplaceListings.featuredImage,
          startingPrice: marketplaceListings.startingPrice,
          ownerType: marketplaceOwners.operatorType,
          ownerEmail: marketplaceOwners.email,
          createdAt: marketplaceListings.createdAt,
        })
        .from(marketplaceListings)
        .leftJoin(marketplaceOwners, eq(marketplaceListings.marketplaceOwnerId, marketplaceOwners.id))
        .where(inArray(marketplaceListings.status, ["pending", "pending_review", "resubmitted"]))
        .orderBy(desc(marketplaceListings.createdAt))
        .limit(100);

      const roleLabelMap: Record<string, string> = {
        commercial_landlord: "Building Owner / Landlord",
        coworking_operator: "Coworking & Flex Operator",
        managed_provider: "Managed Office Provider",
        business_center: "Business Center / Virtual Office Host",
      };

      const pendingSpaces = rawPendingSpaces.map((row) => {
        const plans = (row.pricingPlans as any) || {};
        const rawType = String(plans.ownerType || row.ownerType || "commercial_landlord");
        return {
          id: row.id,
          title: row.title,
          requesterName: row.requesterName,
          requesterRole: roleLabelMap[rawType] || rawType,
          ownerEmail: row.ownerEmail || null,
          details: row.details,
          status: row.status,
          startingPrice: row.startingPrice,
          images: row.images || [],
          featuredImage: row.featuredImage || null,
          specs: plans.specs || null,
          category: "Space Inventory Approval",
          complianceDocs: plans.complianceDocs || null,
          moderation: plans.moderation || null,
        };
      });

      return NextResponse.json({
        success: true,
        view: "approvals",
        approvals: pendingSpaces,
      });
    }

    // 5b. BOOKINGS VIEW (Day Pass / Meeting Room / Virtual Office)
    if (view === "bookings") {
      const conditions: any[] = [];
      if (status && status !== "all") {
        conditions.push(eq(marketplaceBookings.bookingStatus, status));
      }
      if (q.trim()) {
        const term = `%${q.trim()}%`;
        conditions.push(
          or(
            ilike(marketplaceBookings.bookingCode, term),
            ilike(marketplaceBookings.seekerName, term),
            ilike(marketplaceBookings.seekerEmail, term),
            ilike(marketplaceBookings.listingName, term)
          )
        );
      }
      const whereClause = conditions.length > 0 ? sql.join(conditions, sql` AND `) : undefined;

      const [bookings, countRes, metricRes] = await Promise.all([
        db
          .select()
          .from(marketplaceBookings)
          .where(whereClause)
          .orderBy(desc(marketplaceBookings.createdAt))
          .limit(limit)
          .offset(offset),
        db
          .select({ count: sql<number>`count(*)` })
          .from(marketplaceBookings)
          .where(whereClause),
        db
          .select({
            paidGmvInr: sql<number>`coalesce(sum(case when payment_status = 'paid' then total_inr::numeric else 0 end), 0)`,
            platformFeesInr: sql<number>`coalesce(sum(case when payment_status = 'paid' then platform_fee_inr::numeric else 0 end), 0)`,
            refundedInr: sql<number>`coalesce(sum(case when payment_status = 'refunded' then total_inr::numeric else 0 end), 0)`,
          })
          .from(marketplaceBookings),
      ]);
      const total = Number(countRes[0]?.count || 0);

      return NextResponse.json({
        success: true,
        view: "bookings",
        bookings,
        metrics: {
          paidGmvInr: Number(metricRes[0]?.paidGmvInr || 0),
          platformFeesInr: Number(metricRes[0]?.platformFeesInr || 0),
          refundedInr: Number(metricRes[0]?.refundedInr || 0),
        },
        pagination: { total, page, limit, totalPages: Math.ceil(total / limit) || 1 },
      });
    }

    // 5c. REQUIREMENTS VIEW
    if (view === "requirements") {
      const conditions: any[] = [];
      if (q.trim()) {
        const term = `%${q.trim()}%`;
        conditions.push(
          or(
            ilike(marketplaceRequirements.companyName, term),
            ilike(marketplaceRequirements.contactPerson, term),
            ilike(marketplaceRequirements.email, term),
            ilike(marketplaceRequirements.targetCity, term)
          )
        );
      }
      const whereClause = conditions.length > 0 ? sql.join(conditions, sql` AND `) : undefined;

      const [requirements, countRes] = await Promise.all([
        db
          .select()
          .from(marketplaceRequirements)
          .where(whereClause)
          .orderBy(desc(marketplaceRequirements.createdAt))
          .limit(limit)
          .offset(offset),
        db
          .select({ count: sql<number>`count(*)` })
          .from(marketplaceRequirements)
          .where(whereClause),
      ]);
      const total = Number(countRes[0]?.count || 0);

      return NextResponse.json({
        success: true,
        view: "requirements",
        requirements,
        pagination: { total, page, limit, totalPages: Math.ceil(total / limit) || 1 },
      });
    }

    // 5d. VENDOR KYC APPLICATIONS VIEW (Track B)
    if (view === "vendors") {
      const vendors = await db
        .select()
        .from(vendorApplications)
        .orderBy(desc(vendorApplications.createdAt))
        .limit(limit)
        .offset(offset);
      return NextResponse.json({ success: true, view: "vendors", vendors });
    }

    // 5e. BROKER RERA KYC APPLICATIONS VIEW
    if (view === "brokers") {
      const brokers = await db
        .select()
        .from(brokerApplications)
        .orderBy(desc(brokerApplications.createdAt))
        .limit(limit)
        .offset(offset);
      return NextResponse.json({ success: true, view: "brokers", brokers });
    }

    // 6. MARKETPLACE SETTINGS VIEW (Persisted in Postgres Platform KV + live city counts)
    if (view === "settings") {
      const [persisted, dbCityRows] = await Promise.all([
        readPlatformKv<any>(MP_SETTINGS_KV_KEY, SEED_MARKETPLACE_SETTINGS),
        db.select({ city: marketplaceListings.city }).from(marketplaceListings),
      ]);
      const countFor = computeLiveCityCounts(dbCityRows);
      const mergedLaunchCities = (
        Array.isArray(persisted?.launchCities) && persisted.launchCities.length > 0
          ? persisted.launchCities
          : SEED_MARKETPLACE_SETTINGS.launchCities
      ).map((item: any) => ({
        ...item,
        propertiesCount: countFor(String(item.city || "")),
      }));

      return NextResponse.json({
        success: true,
        view: "settings",
        settings: {
          ...SEED_MARKETPLACE_SETTINGS,
          ...(persisted || {}),
          launchCities: mergedLaunchCities,
        },
      });
    }

    // 7. DEFAULT: MARKETPLACE LISTINGS VIEW
    const conditions: any[] = [];

    if (status && status !== "all") {
      if (status === "pending_review") {
        conditions.push(
          or(
            eq(marketplaceListings.status, "pending_review"),
            eq(marketplaceListings.status, "pending"),
            eq(marketplaceListings.status, "resubmitted")
          )
        );
      } else {
        conditions.push(eq(marketplaceListings.status, status));
      }
    }

    if (q.trim()) {
      const term = `%${q.trim()}%`;
      conditions.push(
        or(
          ilike(marketplaceListings.name, term),
          ilike(marketplaceListings.brandName, term),
          ilike(marketplaceListings.locality, term),
          ilike(marketplaceListings.city, term)
        )
      );
    }

    if (city && city.toLowerCase() !== "all") {
      conditions.push(ilike(marketplaceListings.city, `%${city.trim()}%`));
    }

    const whereClause = conditions.length > 0 ? sql.join(conditions, sql` AND `) : undefined;

    const [listings, countResult, allCounts] = await Promise.all([
      db
        .select({
          id: marketplaceListings.id,
          slug: marketplaceListings.slug,
          name: marketplaceListings.name,
          brandName: marketplaceListings.brandName,
          vertical: marketplaceListings.vertical,
          status: marketplaceListings.status,
          city: marketplaceListings.city,
          locality: marketplaceListings.locality,
          fullAddress: marketplaceListings.fullAddress,
          totalAreaSqft: marketplaceListings.totalAreaSqft,
          totalSeats: marketplaceListings.totalSeats,
          buildingGrade: marketplaceListings.buildingGrade,
          images: marketplaceListings.images,
          featuredImage: marketplaceListings.featuredImage,
          pricingPlans: marketplaceListings.pricingPlans,
          startingPrice: marketplaceListings.startingPrice,
          startingPriceUnit: marketplaceListings.startingPriceUnit,
          consultantName: marketplaceListings.consultantName,
          consultantPhone: marketplaceListings.consultantPhone,
          marketplaceOwnerId: marketplaceListings.marketplaceOwnerId,
          createdAt: marketplaceListings.createdAt,
          updatedAt: marketplaceListings.updatedAt,
          ownerEmail: marketplaceOwners.email,
        })
        .from(marketplaceListings)
        .leftJoin(marketplaceOwners, eq(marketplaceListings.marketplaceOwnerId, marketplaceOwners.id))
        .where(whereClause)
        .orderBy(desc(marketplaceListings.createdAt))
        .limit(limit)
        .offset(offset),
      db
        .select({ count: sql<number>`count(*)` })
        .from(marketplaceListings)
        .where(whereClause),
      db
        .select({
          status: marketplaceListings.status,
          count: sql<number>`count(*)`,
        })
        .from(marketplaceListings)
        .groupBy(marketplaceListings.status),
    ]);

    const filteredTotal = Number(countResult[0]?.count || 0);
    let pendingCount = 0;
    let changesRequestedCount = 0;
    let activeCount = 0;
    let allTotal = 0;

    allCounts.forEach((c: any) => {
      const cnt = Number(c.count || 0);
      allTotal += cnt;
      if (c.status === "pending_review" || c.status === "pending" || c.status === "resubmitted") {
        pendingCount += cnt;
      } else if (c.status === "changes_requested") {
        changesRequestedCount += cnt;
      } else if (c.status === "active") {
        activeCount += cnt;
      }
    });

    return NextResponse.json({
      success: true,
      view: "listings",
      listings,
      counts: {
        pendingCount,
        changesRequestedCount,
        activeCount,
        total: allTotal,
        filteredTotal,
      },
      pagination: {
        total: filteredTotal,
        page,
        limit,
        totalPages: Math.ceil(filteredTotal / limit) || 1,
      },
    });
  } catch (err: any) {
    console.error("Admin marketplace GET error:", err);
    return NextResponse.json({ error: "Failed to fetch marketplace data" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed." }, { status: 403 });
    }
    const guard = requireAdmin(request);
    if (guard.error) return guard.error;

    const body = await request.json();
    const { view = "listing", data = {} } = body;

    if (view === "enquiry") {
      if (!String(data.seekerName || "").trim() || !String(data.seekerEmail || "").trim()) {
        return NextResponse.json({ error: "Seeker name and email are required." }, { status: 400 });
      }
      const [created] = await db
        .insert(marketplaceEnquiries)
        .values({
          seekerName: String(data.seekerName).trim(),
          seekerEmail: String(data.seekerEmail).trim().toLowerCase(),
          seekerPhone: String(data.seekerPhone || "").trim() || "—",
          companyName: data.companyName ? String(data.companyName).trim() : null,
          seatsRequired: data.seatsRequired ? Number(data.seatsRequired) : null,
          moveInDate: data.moveInDate ? String(data.moveInDate) : null,
          budget: data.budget ? String(data.budget) : null,
          vertical: data.vertical || "managed_office",
          city: data.city || "Noida",
          listingName: data.listingName || null,
          status: data.status || "new",
          notes: data.notes || "Logged by Super Admin",
        })
        .returning();

      await writeAdminMarketplaceAudit({
        actorEmail: guard.userEmail,
        action: `Created enquiry ${created.id} (${created.companyName || created.seekerName})`,
      });
      return NextResponse.json({ success: true, enquiry: created });
    }

    if (view === "visit") {
      if (!String(data.visitorName || "").trim() || !String(data.scheduledDate || "").trim()) {
        return NextResponse.json({ error: "Visitor name and scheduled date are required." }, { status: 400 });
      }
      const [created] = await db
        .insert(marketplaceSiteVisits)
        .values({
          enquiryId: data.enquiryId || null,
          listingId: data.listingId || null,
          visitorName: String(data.visitorName).trim(),
          visitorEmail: data.visitorEmail ? String(data.visitorEmail).trim().toLowerCase() : null,
          visitorPhone: data.visitorPhone ? String(data.visitorPhone).trim() : null,
          scheduledDate: String(data.scheduledDate),
          scheduledTime: String(data.scheduledTime || "02:00 PM"),
          status: data.status || "scheduled",
          hostName: data.hostName || "OfficeX Commercial Lead",
          feedback: data.feedback || null,
        })
        .returning();

      await writeAdminMarketplaceAudit({
        actorEmail: guard.userEmail,
        action: `Scheduled site visit ${created.id} for ${created.visitorName}`,
      });
      return NextResponse.json({ success: true, visit: created });
    }

    if (view === "deal") {
      if (!String(data.clientName || "").trim()) {
        return NextResponse.json({ error: "Client name is required." }, { status: 400 });
      }
      const dealVal = Number(data.dealValue || 0);
      const commRate = Number(data.commissionRate ?? 10);
      const [created] = await db
        .insert(marketplaceDeals)
        .values({
          enquiryId: data.enquiryId || null,
          listingId: data.listingId || null,
          clientName: String(data.clientName).trim(),
          intentType: data.intentType === "buy" ? "buy" : "lease",
          dealStage: data.dealStage || "inquiry",
          dealValue: dealVal > 0 ? String(dealVal) : null,
          commissionRate: commRate.toFixed(2),
          commissionAmount: dealVal > 0 ? ((dealVal * commRate) / 100).toFixed(2) : null,
          brokerEmail: data.brokerEmail ? String(data.brokerEmail).trim().toLowerCase() : null,
          brokerName: data.brokerName ? String(data.brokerName).trim() : null,
          targetMoveIn: data.targetMoveIn ? String(data.targetMoveIn) : null,
          notes: data.notes || null,
        })
        .returning();

      await writeAdminMarketplaceAudit({
        actorEmail: guard.userEmail,
        action: `Created deal ${created.id} (${created.clientName})`,
      });
      return NextResponse.json({ success: true, deal: created });
    }

    if (view === "listing") {
      const name = String(data.name || "").trim();
      if (!name) {
        return NextResponse.json({ error: "Listing name is required." }, { status: 400 });
      }
      const slug = name
        .toLowerCase()
        .replace(/myhq/gi, "officex")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .concat(`-${Math.floor(1000 + Math.random() * 9000)}`);

      const [newListing] = await db
        .insert(marketplaceListings)
        .values({
          slug,
          name,
          brandName: data.brandName || "Independent Operator",
          vertical: data.vertical || "coworking",
          city: data.city || "Noida",
          locality: data.locality || "Sector 62",
          startingPrice: String(data.startingPrice || 8500),
          startingPriceUnit: data.startingPriceUnit || "per_seat_month",
          status: data.status || "active",
          totalSeats: Number(data.totalSeats || 100),
          totalAreaSqft: Number(data.totalAreaSqft || 5000),
          buildingGrade: data.buildingGrade || "Grade A",
          fullAddress: data.fullAddress || `${data.locality || "Central District"}, ${data.city || "Noida"}`,
        })
        .returning();

      await writeAdminMarketplaceAudit({
        actorEmail: guard.userEmail,
        action: `Created marketplace listing ${newListing.slug}`,
      });
      return NextResponse.json({ success: true, listing: newListing });
    }

    return NextResponse.json({ error: "Unsupported view type" }, { status: 400 });
  } catch (err: any) {
    console.error("Admin marketplace POST error:", err);
    return NextResponse.json({ error: "Failed to create marketplace item" }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed." }, { status: 403 });
    }
    const guard = requireAdmin(request);
    if (guard.error) return guard.error;

    const body = await request.json();
    const { view = "listing", id } = body;

    if (
      !id &&
      !(view === "assign_lead" && body.enquiryId) &&
      view !== "settings" &&
      view !== "auto_assign_round_robin"
    ) {
      return NextResponse.json({ error: "ID is required" }, { status: 400 });
    }

    // Update Enquiry
    if (view === "enquiry") {
      const updates: any = { updatedAt: new Date() };
      if (body.status !== undefined) updates.status = String(body.status);
      if (body.notes !== undefined) updates.notes = String(body.notes);
      const [updated] = await db
        .update(marketplaceEnquiries)
        .set(updates)
        .where(eq(marketplaceEnquiries.id, id))
        .returning();
      if (!updated) {
        return NextResponse.json({ error: "Enquiry not found" }, { status: 404 });
      }
      await writeAdminMarketplaceAudit({
        actorEmail: guard.userEmail,
        action: `Updated enquiry ${id} → status=${updated.status}`,
      });
      return NextResponse.json({ success: true, enquiry: updated });
    }

    // Update Site Visit
    if (view === "visit") {
      const updates: any = {};
      if (body.status !== undefined) updates.status = String(body.status);
      if (body.scheduledDate !== undefined) updates.scheduledDate = String(body.scheduledDate);
      if (body.scheduledTime !== undefined) updates.scheduledTime = String(body.scheduledTime);
      if (body.feedback !== undefined) updates.feedback = String(body.feedback);
      const [updated] = await db
        .update(marketplaceSiteVisits)
        .set(updates)
        .where(eq(marketplaceSiteVisits.id, id))
        .returning();
      if (!updated) {
        return NextResponse.json({ error: "Site visit not found" }, { status: 404 });
      }
      await writeAdminMarketplaceAudit({
        actorEmail: guard.userEmail,
        action: `Updated visit ${id} → status=${updated.status}`,
      });
      return NextResponse.json({ success: true, visit: updated });
    }

    // Update Deal Stage & Financials (recalculates commission ₹ when rate or value changes)
    if (view === "deal") {
      const [existingDeal] = await db
        .select()
        .from(marketplaceDeals)
        .where(eq(marketplaceDeals.id, id))
        .limit(1);
      if (!existingDeal) {
        return NextResponse.json({ error: "Deal not found" }, { status: 404 });
      }
      const updates: any = { updatedAt: new Date() };
      if (body.dealStage !== undefined) updates.dealStage = String(body.dealStage);
      if (body.dealValue !== undefined && body.dealValue !== "") updates.dealValue = String(body.dealValue);
      if (body.commissionRate !== undefined && body.commissionRate !== "") {
        const parsedRate = Number(body.commissionRate);
        if (!Number.isFinite(parsedRate) || parsedRate < 0 || parsedRate > 50) {
          return NextResponse.json({ error: "Commission rate must be between 0% and 50%." }, { status: 400 });
        }
        updates.commissionRate = parsedRate.toFixed(2);
      }
      if (body.commissionAmount !== undefined && body.commissionAmount !== "") {
        updates.commissionAmount = String(body.commissionAmount);
      } else if (updates.commissionRate !== undefined || updates.dealValue !== undefined) {
        const effectiveValue = Number(updates.dealValue ?? existingDeal.dealValue ?? 0);
        const effectiveRate = Number(updates.commissionRate ?? existingDeal.commissionRate ?? 0);
        if (effectiveValue > 0) {
          updates.commissionAmount = ((effectiveValue * effectiveRate) / 100).toFixed(2);
        }
      }
      if (body.notes !== undefined) updates.notes = String(body.notes);
      const [updated] = await db
        .update(marketplaceDeals)
        .set(updates)
        .where(eq(marketplaceDeals.id, id))
        .returning();
      if (!updated) {
        return NextResponse.json({ error: "Deal not found" }, { status: 404 });
      }
      await writeAdminMarketplaceAudit({
        actorEmail: guard.userEmail,
        action: `Updated deal ${id} → stage=${updated.dealStage}, commRate=${updated.commissionRate}%`,
      });
      return NextResponse.json({ success: true, deal: updated });
    }

    // Update Instant Booking (cancel / trigger real Razorpay refund when configured)
    if (view === "booking") {
      const [existingBooking] = await db
        .select()
        .from(marketplaceBookings)
        .where(eq(marketplaceBookings.id, id))
        .limit(1);
      if (!existingBooking) {
        return NextResponse.json({ error: "Booking not found" }, { status: 404 });
      }

      const nextBookingStatus = body.bookingStatus ? String(body.bookingStatus) : undefined;
      const nextPaymentStatus = body.paymentStatus ? String(body.paymentStatus) : undefined;
      let refundNote = body.notes ? String(body.notes) : undefined;
      let razorpayRefundId: string | null = null;
      let refundMode: "razorpay_api" | "manual_record" | null = null;

      if (
        nextPaymentStatus === "refunded" &&
        existingBooking.paymentStatus === "paid"
      ) {
        const keyId = process.env.RAZORPAY_KEY_ID || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
        const keySecret = process.env.RAZORPAY_KEY_SECRET;
        const payId = String(existingBooking.razorpayPaymentId || "").trim();
        if (keyId && keySecret && payId.startsWith("pay_")) {
          try {
            const rzp = new Razorpay({ key_id: keyId, key_secret: keySecret });
            const refund = await rzp.payments.refund(payId, {
              amount: Math.max(100, Math.round(Number(existingBooking.totalInr || 0) * 100)),
              notes: { bookingCode: existingBooking.bookingCode, reason: "Admin cancellation refund" },
            });
            razorpayRefundId = (refund as any)?.id || null;
            refundMode = "razorpay_api";
            refundNote = `Razorpay refund initiated (${razorpayRefundId || "ok"}).`;
          } catch (rzpErr: any) {
            return NextResponse.json(
              {
                error:
                  rzpErr?.error?.description ||
                  rzpErr?.message ||
                  "Razorpay refund API call failed. Check Razorpay Dashboard before marking refunded.",
              },
              { status: 502 }
            );
          }
        } else {
          refundMode = "manual_record";
          refundNote = refundNote || "Marked refunded manually — issue transfer in Razorpay Dashboard.";
        }
      }

      const updates: any = { updatedAt: new Date() };
      if (nextBookingStatus) updates.bookingStatus = nextBookingStatus;
      if (nextPaymentStatus) updates.paymentStatus = nextPaymentStatus;
      if (refundNote !== undefined) updates.notes = refundNote;

      const [updated] = await db
        .update(marketplaceBookings)
        .set(updates)
        .where(eq(marketplaceBookings.id, id))
        .returning();

      if (updated.seekerEmail && (nextBookingStatus === "cancelled" || nextPaymentStatus === "refunded")) {
        sendMarketplaceEventEmail({
          to: updated.seekerEmail,
          subject: `Booking Update: ${updated.bookingCode}`,
          headline: nextPaymentStatus === "refunded" ? "Booking Refund Initiated" : "Booking Status Updated",
          bodyText: `Hi ${updated.seekerName || "there"},\n\nYour booking ${updated.bookingCode} for ${updated.listingName} is now marked as ${updated.bookingStatus} (payment: ${updated.paymentStatus}).${razorpayRefundId ? `\n\nRazorpay Refund ID: ${razorpayRefundId}` : ""}${refundNote ? `\n\nNote: ${refundNote}` : ""}`,
        }).catch(() => {});
      }

      await writeAdminMarketplaceAudit({
        actorEmail: guard.userEmail,
        action: `Updated booking ${updated.bookingCode} → ${updated.bookingStatus} / ${updated.paymentStatus}${razorpayRefundId ? ` (refund ${razorpayRefundId})` : ""}`,
        severity: nextPaymentStatus === "refunded" ? "warning" : "info",
      });
      return NextResponse.json({
        success: true,
        booking: updated,
        refundMode,
        razorpayRefundId,
        message:
          refundMode === "razorpay_api"
            ? `Razorpay refund initiated (${razorpayRefundId})!`
            : refundMode === "manual_record"
            ? "Marked refunded in DB (keys or payment ID absent — confirm money transfer in Razorpay Dashboard)."
            : "Booking updated.",
      });
    }

    // Update Requirement status
    if (view === "requirement") {
      const updates: any = { updatedAt: new Date() };
      if (body.status !== undefined) updates.status = String(body.status);
      const [updated] = await db
        .update(marketplaceRequirements)
        .set(updates)
        .where(eq(marketplaceRequirements.id, id))
        .returning();
      if (!updated) {
        return NextResponse.json({ error: "Requirement not found" }, { status: 404 });
      }
      await writeAdminMarketplaceAudit({
        actorEmail: guard.userEmail,
        action: `Updated requirement ${id} → status=${updated.status}`,
      });
      return NextResponse.json({ success: true, requirement: updated });
    }

    // Update Operator Verification / Status
    if (view === "owner") {
      const updates: any = { updatedAt: new Date() };
      if (body.verified !== undefined) updates.verified = Boolean(body.verified);
      if (body.status !== undefined) updates.status = String(body.status);
      const [updated] = await db
        .update(marketplaceOwners)
        .set(updates)
        .where(eq(marketplaceOwners.id, id))
        .returning();
      if (!updated) {
        return NextResponse.json({ error: "Space operator not found" }, { status: 404 });
      }
      await writeAdminMarketplaceAudit({
        actorEmail: guard.userEmail,
        action: `Updated space operator ${updated.email || id} → verified=${updated.verified}, status=${updated.status}`,
      });
      return NextResponse.json({ success: true, owner: updated });
    }

    // Admin Vendor KYC Approval / Rejection (Track B)
    if (view === "vendor_kyc") {
      const kycStatus = String(
        body.kycStatus ||
          (body.action === "approve" ? "approved" : body.action === "reject" ? "rejected" : "pending_review")
      );
      const [updated] = await db
        .update(vendorApplications)
        .set({
          kycStatus,
          adminNotes: body.adminNotes !== undefined ? String(body.adminNotes) : undefined,
          reviewedBy: guard.userEmail || "super_admin",
          reviewedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(vendorApplications.id, id))
        .returning();
      if (!updated) {
        return NextResponse.json({ error: "Vendor application not found" }, { status: 404 });
      }
      if (updated.organizationId && (kycStatus === "approved" || kycStatus === "rejected")) {
        await db
          .update(documents)
          .set({
            verificationStatus: kycStatus === "approved" ? "verified" : "rejected",
            reviewComment: body.adminNotes ? String(body.adminNotes) : undefined,
            updatedAt: new Date(),
          })
          .where(eq(documents.organizationId, updated.organizationId))
          .catch((e) => console.warn("Vendor doc sync warning:", e));
      }
      await writeAdminMarketplaceAudit({
        actorEmail: guard.userEmail,
        action: `Vendor KYC ${kycStatus} for ${updated.companyName} (${updated.email})`,
      });
      return NextResponse.json({ success: true, vendor: updated });
    }

    // Admin Broker RERA KYC Approval / Rejection
    if (view === "broker_kyc") {
      const kycStatus = String(
        body.kycStatus ||
          (body.action === "approve" ? "approved" : body.action === "reject" ? "rejected" : "pending_review")
      );
      const [updated] = await db
        .update(brokerApplications)
        .set({
          kycStatus,
          adminNotes: body.adminNotes !== undefined ? String(body.adminNotes) : undefined,
          reviewedBy: guard.userEmail || "super_admin",
          reviewedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(brokerApplications.id, id))
        .returning();
      if (!updated) {
        return NextResponse.json({ error: "Broker application not found" }, { status: 404 });
      }
      if (updated.organizationId && (kycStatus === "approved" || kycStatus === "rejected")) {
        await db
          .update(documents)
          .set({
            verificationStatus: kycStatus === "approved" ? "verified" : "rejected",
            reviewComment: body.adminNotes ? String(body.adminNotes) : undefined,
            updatedAt: new Date(),
          })
          .where(eq(documents.organizationId, updated.organizationId))
          .catch((e) => console.warn("Broker doc sync warning:", e));
      }
      if (updated.email && (kycStatus === "approved" || kycStatus === "rejected")) {
        sendMarketplaceEventEmail({
          to: updated.email,
          subject: `OfficeX Broker RERA KYC ${kycStatus === "approved" ? "Approved" : "Update Required"}`,
          headline: kycStatus === "approved" ? "Your Broker Account is Verified" : "Broker Verification Needs Attention",
          bodyText: `Hi ${updated.contactPerson || updated.companyName},\n\nYour RERA KYC status is now: ${kycStatus.toUpperCase()}.${body.adminNotes ? `\n\nReviewer notes: ${body.adminNotes}` : ""}`,
          ctaLabel: "Open Broker Portal",
          ctaUrl: `${getCanonicalAppUrl()}/broker`,
        }).catch(() => {});
      }
      await writeAdminMarketplaceAudit({
        actorEmail: guard.userEmail,
        action: `Broker KYC ${kycStatus} for ${updated.companyName} (${updated.email})`,
      });
      return NextResponse.json({ success: true, broker: updated });
    }

    // Admin Brokerage Commission Settlement
    if (view === "brokerage") {
      const payoutStatus = String(body.commissionPayoutStatus || "paid");
      const txId = body.commissionTxId
        ? String(body.commissionTxId).trim()
        : `BRK-${Date.now().toString(36).toUpperCase()}`;
      const [updated] = await db
        .update(marketplaceDeals)
        .set({
          commissionPayoutStatus: payoutStatus,
          commissionTxId: payoutStatus === "paid" ? txId : undefined,
          updatedAt: new Date(),
        })
        .where(eq(marketplaceDeals.id, id))
        .returning();
      if (!updated) {
        return NextResponse.json({ error: "Marketplace deal not found" }, { status: 404 });
      }
      await writeAdminMarketplaceAudit({
        actorEmail: guard.userEmail,
        action: `Brokerage payout ${payoutStatus} for deal ${id} (${txId})`,
      });
      return NextResponse.json({ success: true, deal: updated });
    }

    // Admin Property Listing Moderation (Approval / Reversion Workflow)
    if (view === "moderation" || body.action === "approve" || body.action === "revert") {
      const [existingRow] = await db
        .select({
          listing: marketplaceListings,
          ownerEmail: marketplaceOwners.email,
        })
        .from(marketplaceListings)
        .leftJoin(marketplaceOwners, eq(marketplaceListings.marketplaceOwnerId, marketplaceOwners.id))
        .where(eq(marketplaceListings.id, id))
        .limit(1);

      if (!existingRow) {
        return NextResponse.json({ error: "Listing not found" }, { status: 404 });
      }

      const existing = existingRow.listing;
      const hostEmail =
        existingRow.ownerEmail && existingRow.ownerEmail.includes("@")
          ? existingRow.ownerEmail.trim().toLowerCase()
          : null;
      const currentPlans = (existing.pricingPlans as any) || {};
      const currentMod = currentPlans.moderation || {};
      const currentHistory = Array.isArray(currentMod.history) ? [...currentMod.history] : [];

      let newStatus = existing.status;
      let newModeration = { ...currentMod };
      let emailResult: { sent: boolean; simulated?: boolean; targetEmail: string | null } = {
        sent: false,
        targetEmail: hostEmail,
      };

      if (body.action === "approve") {
        newStatus = "active";
        currentHistory.push({
          action: "approved",
          timestamp: new Date().toISOString(),
          note: body.adminRemarks || "Listing approved and published to public marketplace by Super Admin",
          by: guard.userEmail || "super_admin",
        });
        if (hostEmail) {
          const mail = await sendMarketplaceEventEmail({
            to: hostEmail,
            subject: `Listing Approved & Live: ${existing.name}`,
            headline: "Your Space is Now Live on OfficeX",
            bodyText: `${existing.name} (${existing.city}) has been verified and published to the public OfficeX Marketplace.${body.adminRemarks ? `\n\nNotes: ${body.adminRemarks}` : ""}`,
            ctaLabel: "Open Host Dashboard",
            ctaUrl: `${getCanonicalAppUrl()}/marketplace/dashboard`,
          });
          emailResult = { sent: mail.success && !mail.simulated, simulated: mail.simulated, targetEmail: hostEmail };
        }
        newModeration = {
          ...newModeration,
          status: "active",
          approvedAt: new Date().toISOString(),
          adminRemarks: body.adminRemarks || null,
          emailNotification: { ...emailResult, timestamp: new Date().toISOString() },
          history: currentHistory,
        };
      } else if (body.action === "revert") {
        newStatus = "changes_requested";
        const requestedDocs = Array.isArray(body.requestedDocs) ? body.requestedDocs : [];
        currentHistory.push({
          action: "changes_requested",
          timestamp: new Date().toISOString(),
          note: body.adminRemarks || "Revisions and required documents requested by Super Admin",
          requestedDocs,
          by: guard.userEmail || "super_admin",
        });
        if (hostEmail) {
          const docLine = requestedDocs.length > 0 ? `\n\nRequested items:\n- ${requestedDocs.join("\n- ")}` : "";
          const mail = await sendMarketplaceEventEmail({
            to: hostEmail,
            subject: `Action Required on Your Listing: ${existing.name}`,
            headline: "Listing Reverted for Changes",
            bodyText: `Please update ${existing.name} (${existing.city}) and resubmit for approval.\n\nReviewer notes: ${body.adminRemarks || "Please upload the requested documents."}${docLine}`,
            ctaLabel: "Update Listing",
            ctaUrl: `${getCanonicalAppUrl()}/marketplace/dashboard`,
          });
          emailResult = { sent: mail.success && !mail.simulated, simulated: mail.simulated, targetEmail: hostEmail };
        }
        newModeration = {
          ...newModeration,
          status: "changes_requested",
          revertedAt: new Date().toISOString(),
          adminRemarks: body.adminRemarks || "Please upload the requested documents to proceed with publishing.",
          requestedDocs,
          emailNotification: { ...emailResult, timestamp: new Date().toISOString(), notes: body.adminRemarks || null },
          history: currentHistory,
        };
      }

      const [updated] = await db
        .update(marketplaceListings)
        .set({
          status: newStatus,
          pricingPlans: {
            ...currentPlans,
            moderation: newModeration,
          },
          updatedAt: new Date(),
        })
        .where(eq(marketplaceListings.id, id))
        .returning();

      await writeAdminMarketplaceAudit({
        actorEmail: guard.userEmail,
        action: `Listing ${body.action} for ${existing.name} (${existing.slug})`,
        severity: body.action === "revert" ? "warning" : "info",
      });

      return NextResponse.json({
        success: true,
        action: body.action,
        listing: updated,
        emailNotification: emailResult,
        message:
          body.action === "approve"
            ? "Space listing approved and published live to public marketplace!"
            : hostEmail
            ? emailResult.sent
              ? "Listing reverted and notification email sent to host."
              : "Listing reverted on host dashboard (SMTP not configured or simulated)."
            : "Listing reverted on host dashboard (no host email on record).",
      });
    }

    // Update Request Approval
    if (view === "approval") {
      const [updated] = await db
        .update(marketplaceListings)
        .set({
          status: body.status === "approved" ? "active" : "draft",
          updatedAt: new Date(),
        })
        .where(eq(marketplaceListings.id, id))
        .returning();
      if (!updated) {
        return NextResponse.json({ error: "Listing not found" }, { status: 404 });
      }
      await writeAdminMarketplaceAudit({
        actorEmail: guard.userEmail,
        action: `Approval set ${updated.status} for listing ${id}`,
      });
      return NextResponse.json({ success: true, listing: updated });
    }

    // Admin manual lead assignment
    if (view === "assign_lead") {
      const enquiryId = String(body.enquiryId || id || "").trim();
      const targetBrokerEmail = String(body.brokerEmail || "").trim().toLowerCase();
      if (!enquiryId) {
        return NextResponse.json({ error: "enquiryId is required." }, { status: 400 });
      }
      const [enq] = await db
        .select()
        .from(marketplaceEnquiries)
        .where(eq(marketplaceEnquiries.id, enquiryId))
        .limit(1);
      if (!enq) {
        return NextResponse.json({ error: "Enquiry not found." }, { status: 404 });
      }

      let assignedBrokerId: string | null = null;
      let assignedBrokerEmail: string | null = null;
      let assignedBrokerName: string | null = null;
      let commRate = 0;

      if (targetBrokerEmail) {
        // Respect owner's "Direct Only (No Brokers)" preference
        if (enq.listingId && !body.forceOverride) {
          const [linkedListing] = await db
            .select({ pricingPlans: marketplaceListings.pricingPlans })
            .from(marketplaceListings)
            .where(eq(marketplaceListings.id, enq.listingId))
            .limit(1);
          if (linkedListing && (linkedListing.pricingPlans as any)?.allowBrokers === false) {
            return NextResponse.json(
              { error: "This property is marked Direct Only (0% brokerage) — owner has opted out of brokers." },
              { status: 400 }
            );
          }
        }

        const [broker] = await db
          .select()
          .from(brokerApplications)
          .where(eq(brokerApplications.email, targetBrokerEmail))
          .limit(1);
        if (!broker || broker.kycStatus !== "approved") {
          return NextResponse.json(
            { error: "Selected broker must exist and have approved RERA KYC." },
            { status: 400 }
          );
        }
        assignedBrokerId = broker.id;
        assignedBrokerEmail = broker.email.trim().toLowerCase();
        assignedBrokerName = broker.companyName || broker.contactPerson || assignedBrokerEmail;
        const mpSettings = await readPlatformKv<any>(MP_SETTINGS_KV_KEY, SEED_MARKETPLACE_SETTINGS);
        const stdPct = Number(mpSettings?.commissionRules?.standardBrokeragePct ?? 10);
        const requestedRate = body.commissionRate !== undefined && body.commissionRate !== "" ? Number(body.commissionRate) : stdPct;
        commRate = Number.isFinite(requestedRate) && requestedRate >= 0 && requestedRate <= 50 ? requestedRate : 10;
      }

      const [updatedEnq] = await db
        .update(marketplaceEnquiries)
        .set({
          brokerId: assignedBrokerId,
          brokerEmail: assignedBrokerEmail,
          brokerName: assignedBrokerName,
          updatedAt: new Date(),
        })
        .where(eq(marketplaceEnquiries.id, enquiryId))
        .returning();

      await db
        .update(marketplaceSiteVisits)
        .set({
          brokerId: assignedBrokerId,
          brokerEmail: assignedBrokerEmail,
        })
        .where(eq(marketplaceSiteVisits.enquiryId, enquiryId));

      const linkedDeals = await db
        .select()
        .from(marketplaceDeals)
        .where(eq(marketplaceDeals.enquiryId, enquiryId));

      for (const d of linkedDeals) {
        const dv = Number(d.dealValue || 0);
        const commAmt = assignedBrokerEmail && dv > 0 ? (dv * commRate) / 100 : 0;
        await db
          .update(marketplaceDeals)
          .set({
            brokerId: assignedBrokerId,
            brokerEmail: assignedBrokerEmail,
            brokerName: assignedBrokerName,
            commissionRate: commRate.toFixed(2),
            commissionAmount: commAmt.toFixed(2),
            updatedAt: new Date(),
          })
          .where(eq(marketplaceDeals.id, d.id));
      }

      await writeAdminMarketplaceAudit({
        actorEmail: guard.userEmail,
        action: `Assigned enquiry ${enquiryId} to ${assignedBrokerEmail || "Direct Owner (0%)"}`,
      });

      return NextResponse.json({
        success: true,
        enquiry: updatedEnq,
        assignedBroker: assignedBrokerEmail
          ? { id: assignedBrokerId, email: assignedBrokerEmail, name: assignedBrokerName, commissionRate: commRate }
          : null,
      });
    }

    // Nearest Area / City Group + Round-Robin Auto-Assign (skips Direct Only properties!)
    if (view === "auto_assign_round_robin") {
      const singleEnquiryId = String(body.enquiryId || id || "").trim();
      const approvedBrokers = await db
        .select()
        .from(brokerApplications)
        .where(eq(brokerApplications.kycStatus, "approved"));

      if (approvedBrokers.length === 0) {
        return NextResponse.json(
          { error: "No approved brokers available yet. Approve at least one broker under KYC first." },
          { status: 400 }
        );
      }

      const targets = singleEnquiryId
        ? await db.select().from(marketplaceEnquiries).where(eq(marketplaceEnquiries.id, singleEnquiryId)).limit(1)
        : await db
            .select()
            .from(marketplaceEnquiries)
            .where(sql`${marketplaceEnquiries.brokerEmail} IS NULL AND ${marketplaceEnquiries.status} NOT IN ('closed_won', 'closed_lost')`)
            .orderBy(desc(marketplaceEnquiries.createdAt))
            .limit(50);

      if (targets.length === 0) {
        return NextResponse.json({
          success: true,
          assignedCount: 0,
          skippedDirectOnly: 0,
          skippedNoMatch: 0,
          message: "No unassigned active leads found.",
        });
      }

      const targetListingIds = Array.from(
        new Set(targets.map((t) => (t.listingId ? String(t.listingId) : "")).filter(Boolean))
      );
      const listingMap = new Map<string, { allowBrokers: boolean; area: string | null; city: string | null; vertical: string | null }>();
      if (targetListingIds.length > 0) {
        const lRows = await db
          .select({
            id: marketplaceListings.id,
            city: marketplaceListings.city,
            locality: marketplaceListings.locality,
            microMarket: marketplaceListings.microMarket,
            vertical: marketplaceListings.vertical,
            pricingPlans: marketplaceListings.pricingPlans,
          })
          .from(marketplaceListings)
          .where(inArray(marketplaceListings.id, targetListingIds));
        for (const lr of lRows) {
          listingMap.set(lr.id, {
            allowBrokers: (lr.pricingPlans as any)?.allowBrokers !== false,
            area: lr.microMarket || lr.locality || null,
            city: lr.city || null,
            vertical: lr.vertical || null,
          });
        }
      }

      const mpSettings = await readPlatformKv<any>(MP_SETTINGS_KV_KEY, SEED_MARKETPLACE_SETTINGS);
      const stdPct = Number(mpSettings?.commissionRules?.standardBrokeragePct ?? 10);
      const commRate = Number.isFinite(stdPct) && stdPct >= 0 && stdPct <= 50 ? stdPct : 10;
      const rrPointers = await readPlatformKv<Record<string, number>>(BROKER_RR_KV_KEY, {});

      const assignments: any[] = [];
      let skippedDirectOnly = 0;
      let skippedNoMatch = 0;

      for (const enq of targets) {
        const lMeta = enq.listingId ? listingMap.get(String(enq.listingId)) : null;
        if (lMeta && !lMeta.allowBrokers) {
          skippedDirectOnly += 1;
          continue;
        }
        const matchCity = lMeta?.city || enq.city || null;
        const matchArea = lMeta?.area || enq.notes || null;
        const matchVertical = lMeta?.vertical || enq.vertical || null;
        const picked = pickNextRoundRobinBroker(approvedBrokers, matchCity, matchArea, matchVertical, rrPointers);
        if (!picked) {
          skippedNoMatch += 1;
          continue;
        }
        const broker = picked.broker;
        const assignedEmail = String(broker.email).trim().toLowerCase();
        const assignedName = broker.companyName || broker.contactPerson || assignedEmail;

        await db
          .update(marketplaceEnquiries)
          .set({
            brokerId: broker.id,
            brokerEmail: assignedEmail,
            brokerName: assignedName,
            updatedAt: new Date(),
          })
          .where(eq(marketplaceEnquiries.id, enq.id));

        await db
          .update(marketplaceSiteVisits)
          .set({ brokerId: broker.id, brokerEmail: assignedEmail })
          .where(eq(marketplaceSiteVisits.enquiryId, enq.id));

        const linkedDeals = await db
          .select()
          .from(marketplaceDeals)
          .where(eq(marketplaceDeals.enquiryId, enq.id));
        for (const d of linkedDeals) {
          const dv = Number(d.dealValue || 0);
          const commAmt = dv > 0 ? (dv * commRate) / 100 : 0;
          await db
            .update(marketplaceDeals)
            .set({
              brokerId: broker.id,
              brokerEmail: assignedEmail,
              brokerName: assignedName,
              commissionRate: commRate.toFixed(2),
              commissionAmount: commAmt.toFixed(2),
              updatedAt: new Date(),
            })
            .where(eq(marketplaceDeals.id, d.id));
        }

        assignments.push({
          enquiryId: enq.id,
          brokerEmail: assignedEmail,
          brokerName: assignedName,
          matchTier: picked.tier,
          groupKey: picked.groupKey,
        });
      }

      await writePlatformKv(BROKER_RR_KV_KEY, rrPointers);
      await writeAdminMarketplaceAudit({
        actorEmail: guard.userEmail,
        action: `Round-Robin auto-assign: ${assignments.length} assigned, ${skippedDirectOnly} direct-only skipped, ${skippedNoMatch} no-city-match`,
      });

      return NextResponse.json({
        success: true,
        assignedCount: assignments.length,
        skippedDirectOnly,
        skippedNoMatch,
        assignments,
        message:
          assignments.length > 0
            ? `Assigned ${assignments.length} lead${assignments.length > 1 ? "s" : ""} via Area/City Round-Robin${skippedDirectOnly ? ` (${skippedDirectOnly} Direct-Only skipped)` : ""}${skippedNoMatch ? ` (${skippedNoMatch} had no matching broker)` : ""}.`
            : skippedDirectOnly > 0 && skippedNoMatch === 0
              ? `Skipped ${skippedDirectOnly} Direct-Only lead(s) — owners opted out of brokers.`
              : `No approved broker matched the city/area & service type — ${skippedNoMatch} lead(s) stay Direct to Owner (0% fee).`,
      });
    }

    // Update Settings (Persisted in Postgres Platform KV)
    if (view === "settings") {
      const current = await readPlatformKv(MP_SETTINGS_KV_KEY, SEED_MARKETPLACE_SETTINGS);
      const nextSettings = body.settings ? { ...current, ...body.settings } : current;
      await writePlatformKv(MP_SETTINGS_KV_KEY, nextSettings);
      await writeAdminMarketplaceAudit({
        actorEmail: guard.userEmail,
        action: `Updated marketplace_settings_v1 (cities=${Array.isArray(nextSettings.launchCities) ? nextSettings.launchCities.filter((c: any) => c.active).map((c: any) => c.city).join(",") : "?"})`,
      });
      return NextResponse.json({ success: true, settings: nextSettings });
    }

    // Update Listing Details
    const {
      status,
      startingPrice,
      name,
      brandName,
      vertical,
      locality,
      city,
      totalSeats,
      totalAreaSqft,
      buildingGrade,
    } = body;
    const updateFields: any = { updatedAt: new Date() };
    if (status !== undefined) updateFields.status = status;
    if (startingPrice !== undefined) updateFields.startingPrice = String(startingPrice);
    if (name !== undefined) updateFields.name = name;
    if (brandName !== undefined) updateFields.brandName = brandName;
    if (vertical !== undefined) updateFields.vertical = vertical;
    if (locality !== undefined) updateFields.locality = locality;
    if (city !== undefined) updateFields.city = city;
    if (totalSeats !== undefined) updateFields.totalSeats = Number(totalSeats) || null;
    if (totalAreaSqft !== undefined) updateFields.totalAreaSqft = Number(totalAreaSqft) || null;
    if (buildingGrade !== undefined) updateFields.buildingGrade = buildingGrade;

    const [updated] = await db
      .update(marketplaceListings)
      .set(updateFields)
      .where(eq(marketplaceListings.id, id))
      .returning();

    if (!updated) {
      return NextResponse.json({ error: "Listing not found" }, { status: 404 });
    }

    await writeAdminMarketplaceAudit({
      actorEmail: guard.userEmail,
      action: `Updated listing ${updated.slug} (status=${updated.status})`,
    });
    return NextResponse.json({ success: true, listing: updated });
  } catch (err: any) {
    console.error("Admin marketplace PUT error:", err);
    return NextResponse.json({ error: "Failed to update item" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed." }, { status: 403 });
    }
    const guard = requireAdmin(request);
    if (guard.error) return guard.error;

    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    const view = searchParams.get("view") || "listing";

    if (!id) {
      return NextResponse.json({ error: "ID is required" }, { status: 400 });
    }

    if (view === "listing") {
      try {
        const [deleted] = await db
          .delete(marketplaceListings)
          .where(eq(marketplaceListings.id, id))
          .returning({ id: marketplaceListings.id, slug: marketplaceListings.slug });
        if (!deleted) {
          return NextResponse.json({ error: "Listing not found" }, { status: 404 });
        }
        await writeAdminMarketplaceAudit({
          actorEmail: guard.userEmail,
          action: `Deleted listing ${deleted.slug}`,
          severity: "warning",
        });
        return NextResponse.json({ success: true, deletedId: deleted.id });
      } catch (err: any) {
        const msg = String(err?.code || err?.message || "");
        if (msg.includes("23503") || msg.toLowerCase().includes("foreign key")) {
          return NextResponse.json(
            { error: "Cannot delete listing because enquiries, visits, deals, or bookings reference it. Archive/deactivate it instead." },
            { status: 409 }
          );
        }
        throw err;
      }
    }

    return NextResponse.json({ error: `Delete not supported for view '${view}'` }, { status: 400 });
  } catch (err: any) {
    console.error("Admin marketplace DELETE error:", err);
    return NextResponse.json({ error: "Failed to delete item" }, { status: 500 });
  }
}
