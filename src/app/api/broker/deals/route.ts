import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  brokerApplications,
  marketplaceDeals,
  marketplaceEnquiries,
  marketplaceListings,
  marketplaceOwners,
  marketplaceSiteVisits,
} from "@/db/marketplace-schema";
import { and, desc, eq, gte, inArray, ne, or } from "drizzle-orm";
import { validateCsrf } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { readPlatformKv } from "@/lib/org-kv-store";
import { getMasterListings } from "@/lib/marketplace-master";
import { getActiveLaunchCities, isLaunchCityActive } from "@/lib/marketplace-cities-server";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest) {
  try {
    if (!isAuthenticated(request)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(request);
    const cleanEmail = (auth.userEmail || "").trim().toLowerCase();
    const [application] = cleanEmail
      ? await db
          .select()
          .from(brokerApplications)
          .where(eq(brokerApplications.email, cleanEmail))
          .orderBy(desc(brokerApplications.createdAt))
          .limit(1)
      : [null];

    if (!auth.isSuperAdmin && auth.role !== "broker" && auth.role !== "leasing_manager" && !application) {
      return NextResponse.json(
        { error: "Forbidden: Complete Broker RERA KYC registration to access the Broker Portal." },
        { status: 403 }
      );
    }

    const dbListingsRaw = await db
      .select({
        id: marketplaceListings.id,
        slug: marketplaceListings.slug,
        name: marketplaceListings.name,
        brandName: marketplaceListings.brandName,
        vertical: marketplaceListings.vertical,
        city: marketplaceListings.city,
        locality: marketplaceListings.locality,
        microMarket: marketplaceListings.microMarket,
        startingPrice: marketplaceListings.startingPrice,
        startingPriceUnit: marketplaceListings.startingPriceUnit,
        totalSeats: marketplaceListings.totalSeats,
        totalAreaSqft: marketplaceListings.totalAreaSqft,
        pricingPlans: marketplaceListings.pricingPlans,
      })
      .from(marketplaceListings)
      .where(eq(marketplaceListings.status, "active"))
      .orderBy(desc(marketplaceListings.createdAt))
      .limit(100);

    const dbListings = dbListingsRaw
      .filter((l) => auth.isSuperAdmin || (l.pricingPlans as any)?.allowBrokers !== false)
      .map(({ pricingPlans, ...rest }) => ({
        ...rest,
        allowBrokers: (pricingPlans as any)?.allowBrokers !== false,
      }));

    const activeCities = await getActiveLaunchCities();
    const mpSettings = await readPlatformKv<{ hiddenMasterIds?: string[] }>("marketplace_settings_v1", {});
    const hiddenSet = new Set(
      (Array.isArray(mpSettings?.hiddenMasterIds) ? mpSettings.hiddenMasterIds : [])
        .map((x) => String(x).trim().toLowerCase())
    );
    const dbSlugs = new Set(dbListingsRaw.map((d) => String(d.slug).toLowerCase()));
    const masterSample = getMasterListings()
      .filter((m) => isLaunchCityActive(m.city, activeCities) && !hiddenSet.has(String(m.slug || m.id).toLowerCase()) && !dbSlugs.has(String(m.slug || m.id).toLowerCase()))
      .slice(0, 60)
      .map((m) => ({
        id: m.id,
        slug: m.slug,
        name: m.name,
        brandName: m.brandName,
        vertical: m.vertical,
        city: m.city,
        locality: m.locality,
        microMarket: m.locality || null,
        startingPrice: m.startingPrice,
        startingPriceUnit: (m as any).startingPriceUnit || null,
        totalSeats: m.totalSeats,
        totalAreaSqft: m.totalAreaSqft,
        allowBrokers: true,
      }));
    const listings = [...dbListings, ...masterSample];

    let enquiries: any[] = [];
    let visits: any[] = [];
    let deals: any[] = [];

    if (auth.isSuperAdmin) {
      [enquiries, visits, deals] = await Promise.all([
        db.select().from(marketplaceEnquiries).orderBy(desc(marketplaceEnquiries.createdAt)).limit(100),
        db.select().from(marketplaceSiteVisits).orderBy(desc(marketplaceSiteVisits.createdAt)).limit(100),
        db.select().from(marketplaceDeals).orderBy(desc(marketplaceDeals.createdAt)).limit(100),
      ]);
    } else if (cleanEmail) {
      const condEnq = application
        ? or(eq(marketplaceEnquiries.brokerEmail, cleanEmail), eq(marketplaceEnquiries.brokerId, application.id))
        : eq(marketplaceEnquiries.brokerEmail, cleanEmail);
      const condVis = application
        ? or(eq(marketplaceSiteVisits.brokerEmail, cleanEmail), eq(marketplaceSiteVisits.brokerId, application.id))
        : eq(marketplaceSiteVisits.brokerEmail, cleanEmail);
      const condDeal = application
        ? or(eq(marketplaceDeals.brokerEmail, cleanEmail), eq(marketplaceDeals.brokerId, application.id))
        : eq(marketplaceDeals.brokerEmail, cleanEmail);

      [enquiries, visits, deals] = await Promise.all([
        db.select().from(marketplaceEnquiries).where(condEnq).orderBy(desc(marketplaceEnquiries.createdAt)).limit(100),
        db.select().from(marketplaceSiteVisits).where(condVis).orderBy(desc(marketplaceSiteVisits.createdAt)).limit(100),
        db.select().from(marketplaceDeals).where(condDeal).orderBy(desc(marketplaceDeals.createdAt)).limit(100),
      ]);
    }

    // Resolve Owner / Property Coordinator contacts ONLY for listings linked to THIS broker's assigned leads/deals
    const relatedListingIds = Array.from(
      new Set(
        [...enquiries, ...deals]
          .map((row) => (row?.listingId ? String(row.listingId) : ""))
          .filter((lid) => UUID_RE.test(lid))
      )
    );

    const ownerContactMap = new Map<
      string,
      {
        listingName: string;
        locality: string | null;
        city: string;
        allowBrokers: boolean;
        companyName: string | null;
        contactName: string | null;
        email: string | null;
        phone: string | null;
        source: "owner" | "coordinator" | "officex_desk";
      }
    >();

    if (relatedListingIds.length > 0) {
      const listingRows = await db
        .select({
          id: marketplaceListings.id,
          name: marketplaceListings.name,
          city: marketplaceListings.city,
          locality: marketplaceListings.locality,
          consultantName: marketplaceListings.consultantName,
          consultantPhone: marketplaceListings.consultantPhone,
          marketplaceOwnerId: marketplaceListings.marketplaceOwnerId,
          pricingPlans: marketplaceListings.pricingPlans,
        })
        .from(marketplaceListings)
        .where(inArray(marketplaceListings.id, relatedListingIds));

      const ownerIds = Array.from(
        new Set(
          listingRows
            .map((l) => (l.marketplaceOwnerId ? String(l.marketplaceOwnerId) : ""))
            .filter((oid) => UUID_RE.test(oid))
        )
      );

      const ownersById = new Map<string, any>();
      if (ownerIds.length > 0) {
        const ownerRows = await db
          .select({
            id: marketplaceOwners.id,
            companyName: marketplaceOwners.companyName,
            contactName: marketplaceOwners.contactName,
            email: marketplaceOwners.email,
            phone: marketplaceOwners.phone,
          })
          .from(marketplaceOwners)
          .where(inArray(marketplaceOwners.id, ownerIds));
        for (const ow of ownerRows) ownersById.set(ow.id, ow);
      }

      for (const l of listingRows) {
        const ow = l.marketplaceOwnerId ? ownersById.get(l.marketplaceOwnerId) : null;
        const allowBrokers = (l.pricingPlans as any)?.allowBrokers !== false;
        if (ow && (ow.contactName || ow.phone || ow.email)) {
          ownerContactMap.set(l.id, {
            listingName: l.name,
            locality: l.locality,
            city: l.city,
            allowBrokers,
            companyName: ow.companyName || null,
            contactName: ow.contactName || null,
            email: ow.email || null,
            phone: ow.phone || null,
            source: "owner",
          });
        } else if (l.consultantName || l.consultantPhone) {
          ownerContactMap.set(l.id, {
            listingName: l.name,
            locality: l.locality,
            city: l.city,
            allowBrokers,
            companyName: null,
            contactName: l.consultantName || "Property Coordinator",
            email: null,
            phone: l.consultantPhone || null,
            source: "coordinator",
          });
        } else {
          ownerContactMap.set(l.id, {
            listingName: l.name,
            locality: l.locality,
            city: l.city,
            allowBrokers,
            companyName: "OfficeX Leasing Desk",
            contactName: "Admin Property Coordinator",
            email: null,
            phone: null,
            source: "officex_desk",
          });
        }
      }
    }

    const enrichedEnquiries = enquiries.map((e) => {
      const oc = e.listingId ? ownerContactMap.get(String(e.listingId)) || null : null;
      return { ...e, ownerContact: oc };
    });
    const enrichedDeals = deals.map((d) => {
      const oc = d.listingId ? ownerContactMap.get(String(d.listingId)) || null : null;
      return { ...d, ownerContact: oc };
    });

    const commissionSummary = deals.reduce(
      (acc, d) => {
        const val = Number(d.dealValue || 0);
        const comm = Number(d.commissionAmount || 0);
        acc.totalTcv += val;
        if (d.dealStage === "closed_won") {
          acc.wonTcv += val;
          acc.earnedCommission += comm;
          if (d.commissionPayoutStatus === "paid") acc.paidCommission += comm;
          else acc.pendingCommission += comm;
        }
        return acc;
      },
      { totalTcv: 0, wonTcv: 0, earnedCommission: 0, paidCommission: 0, pendingCommission: 0 }
    );

    const stdBrokeragePct = Number((mpSettings as any)?.commissionRules?.standardBrokeragePct ?? 10);

    return NextResponse.json({
      success: true,
      user: {
        email: cleanEmail,
        name: application?.contactPerson || application?.companyName || cleanEmail || "Partner",
        isSuperAdmin: Boolean(auth.isSuperAdmin),
      },
      defaultCommissionPct: Number.isFinite(stdBrokeragePct) && stdBrokeragePct >= 0 ? stdBrokeragePct : 10,
      application: application || null,
      listings,
      enquiries: enrichedEnquiries,
      visits,
      deals: enrichedDeals,
      commissionSummary,
    });
  } catch (error) {
    console.error("Broker deals GET error:", error);
    return NextResponse.json({ error: "Failed to load broker workspace." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed." }, { status: 403 });
    }
    if (!isAuthenticated(request)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(request);
    const body = await request.json().catch(() => ({}));
    const clientName = String(body.clientName || body.companyName || "").trim();
    const contactName = String(body.contactName || body.seekerName || clientName).trim();
    const contactEmail = String(body.contactEmail || body.seekerEmail || "").trim().toLowerCase();
    const contactPhone = String(body.contactPhone || body.seekerPhone || "").trim();
    const rawListingId = body.listingId ? String(body.listingId).trim() : "";

    if (!clientName || (!contactEmail && !contactPhone)) {
      return NextResponse.json(
        { error: "clientName and at least contactEmail or contactPhone are required." },
        { status: 400 }
      );
    }

    const cleanBrokerEmail = (auth.userEmail || "").trim().toLowerCase();
    const [brokerApp] = cleanBrokerEmail
      ? await db
          .select()
          .from(brokerApplications)
          .where(eq(brokerApplications.email, cleanBrokerEmail))
          .limit(1)
      : [null];

    // Enforce Admin RERA KYC approval before a broker can register client leads
    if (!auth.isSuperAdmin && (!brokerApp || brokerApp.kycStatus !== "approved")) {
      const kycState = brokerApp?.kycStatus || "not_submitted";
      return NextResponse.json(
        {
          error: `Broker KYC approval required before registering client leads. Current KYC status: ${kycState}.`,
          kycStatus: kycState,
        },
        { status: 403 }
      );
    }

    let resolvedListing: any = null;
    if (rawListingId && UUID_RE.test(rawListingId)) {
      [resolvedListing] = await db
        .select()
        .from(marketplaceListings)
        .where(eq(marketplaceListings.id, rawListingId))
        .limit(1);
    }

    if (resolvedListing && (resolvedListing.pricingPlans as any)?.allowBrokers === false && !auth.isSuperAdmin) {
      return NextResponse.json(
        { error: "This property is marked Direct Only — the owner does not accept broker submissions." },
        { status: 403 }
      );
    }

    // First-touch duplicate-client lock (14-day active window matching S02-04 SLA)
    if (resolvedListing?.id && (contactEmail || contactPhone)) {
      const lockSince = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
      const clientMatch = [];
      if (contactEmail) clientMatch.push(eq(marketplaceEnquiries.seekerEmail, contactEmail));
      if (contactPhone) clientMatch.push(eq(marketplaceEnquiries.seekerPhone, contactPhone));

      const existingSameClient = await db
        .select({
          enquiryId: marketplaceEnquiries.id,
          brokerEmail: marketplaceEnquiries.brokerEmail,
          brokerName: marketplaceEnquiries.brokerName,
          updatedAt: marketplaceEnquiries.updatedAt,
          status: marketplaceEnquiries.status,
        })
        .from(marketplaceEnquiries)
        .where(
          and(
            eq(marketplaceEnquiries.listingId, resolvedListing.id),
            gte(marketplaceEnquiries.updatedAt, lockSince),
            ne(marketplaceEnquiries.status, "closed_lost"),
            ne(marketplaceEnquiries.status, "archived"),
            clientMatch.length === 1 ? clientMatch[0] : or(...clientMatch)
          )
        )
        .limit(5);

      const conflicting = existingSameClient.find(
        (row) => row.brokerEmail && row.brokerEmail.trim().toLowerCase() !== cleanBrokerEmail
      );
      if (conflicting) {
        return NextResponse.json(
          {
            error: `Client is already locked for this property by another verified broker (${conflicting.brokerName || conflicting.brokerEmail}) under the 14-day active attribution rule.`,
          },
          { status: 409 }
        );
      }
    }

    const seatsRequired = Math.max(1, Math.round(Number(body.seatsRequired) || 10));
    const monthlyBudget = Number(body.monthlyBudget) || (resolvedListing?.startingPrice ? Number(resolvedListing.startingPrice) * seatsRequired : 0);
    const dealValue = Number(body.dealValue) > 0 ? Number(body.dealValue) : monthlyBudget * 12;

    const mpSettings = await readPlatformKv<any>("marketplace_settings_v1", {});
    const stdCommPct = Number(mpSettings?.commissionRules?.standardBrokeragePct ?? 10);
    const commissionRate = Number.isFinite(stdCommPct) && stdCommPct > 0 ? stdCommPct : 10;
    const commissionAmount = dealValue > 0 ? Math.round((dealValue * commissionRate) / 100) : 0;

    const brokerName = brokerApp?.companyName || brokerApp?.contactPerson || cleanBrokerEmail || "Registered Broker";
    const brokerId = brokerApp?.id || null;

    const [enquiry] = await db
      .insert(marketplaceEnquiries)
      .values({
        listingId: resolvedListing?.id || null,
        listingName: resolvedListing?.name || String(body.listingName || "Marketplace Space"),
        seekerName: contactName,
        seekerEmail: contactEmail || "client@broker-lead.local",
        seekerPhone: contactPhone || "Not provided",
        companyName: clientName,
        seatsRequired,
        moveInDate: body.moveInDate ? String(body.moveInDate).trim() : "Immediate",
        budget: monthlyBudget > 0 ? `₹${monthlyBudget.toLocaleString("en-IN")}/mo` : null,
        city: resolvedListing?.city || (body.city ? String(body.city).trim() : null),
        status: body.scheduleVisit ? "visit_scheduled" : "new",
        brokerId,
        brokerEmail: cleanBrokerEmail || null,
        brokerName,
        notes: body.notes ? String(body.notes).trim() : null,
      })
      .returning();

    let visit: any = null;
    if (body.scheduleVisit && body.visitDate) {
      [visit] = await db
        .insert(marketplaceSiteVisits)
        .values({
          enquiryId: enquiry.id,
          listingId: resolvedListing?.id || null,
          visitorName: contactName,
          visitorEmail: contactEmail || null,
          visitorPhone: contactPhone || null,
          scheduledDate: String(body.visitDate).trim(),
          scheduledTime: String(body.visitTime || "11:00 AM - 12:00 PM").trim(),
          status: "scheduled",
          hostName: brokerName,
          brokerId,
          brokerEmail: cleanBrokerEmail || null,
        })
        .returning();
    }

    const [deal] = await db
      .insert(marketplaceDeals)
      .values({
        enquiryId: enquiry.id,
        listingId: resolvedListing?.id || null,
        clientName,
        dealStage: visit ? "visit_scheduled" : "inquiry",
        dealValue: dealValue > 0 ? dealValue.toFixed(2) : null,
        commissionRate: commissionRate.toFixed(2),
        commissionAmount: commissionAmount > 0 ? commissionAmount.toFixed(2) : null,
        brokerId,
        brokerEmail: cleanBrokerEmail || null,
        brokerName,
        commissionPayoutStatus: "pending",
        notes: resolvedListing?.name ? `Brokered for ${resolvedListing.name}` : body.notes || null,
      })
      .returning();

    return NextResponse.json({ success: true, enquiry, visit, deal }, { status: 201 });
  } catch (error) {
    console.error("Broker deals POST error:", error);
    return NextResponse.json({ error: "Failed to register broker deal." }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed." }, { status: 403 });
    }
    if (!isAuthenticated(request)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(request);
    const body = await request.json().catch(() => ({}));
    const dealId = String(body.id || "").trim();
    if (!dealId || !UUID_RE.test(dealId)) {
      return NextResponse.json({ error: "Valid deal UUID id is required." }, { status: 400 });
    }

    const [existing] = await db
      .select()
      .from(marketplaceDeals)
      .where(eq(marketplaceDeals.id, dealId))
      .limit(1);
    if (!existing) {
      return NextResponse.json({ error: "Deal not found." }, { status: 404 });
    }

    const cleanEmail = (auth.userEmail || "").trim().toLowerCase();
    if (!auth.isSuperAdmin && (!existing.brokerEmail || existing.brokerEmail.toLowerCase() !== cleanEmail)) {
      return NextResponse.json(
        { error: "Forbidden: You can only advance deals attributed to your broker account." },
        { status: 403 }
      );
    }

    const allowedStages = new Set(["inquiry", "visit_scheduled", "visit_completed", "negotiation", "loi_issued", "closed_lost"]);
    const nextStage = body.dealStage && allowedStages.has(body.dealStage) ? body.dealStage : existing.dealStage;

    const [updated] = await db
      .update(marketplaceDeals)
      .set({
        dealStage: nextStage,
        notes: body.notes !== undefined ? String(body.notes) : existing.notes,
        updatedAt: new Date(),
      })
      .where(eq(marketplaceDeals.id, dealId))
      .returning();

    return NextResponse.json({ success: true, deal: updated });
  } catch (error) {
    console.error("Broker deals PATCH error:", error);
    return NextResponse.json({ error: "Failed to update deal." }, { status: 500 });
  }
}
