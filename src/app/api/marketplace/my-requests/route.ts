import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  marketplaceBookings,
  marketplaceDeals,
  marketplaceEnquiries,
  marketplaceListings,
  marketplaceRequirements,
  marketplaceSiteVisits,
} from "@/db/marketplace-schema";
import { desc, eq, inArray, or } from "drizzle-orm";
import { validateCsrf } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolveMarketplaceDbUserId } from "@/lib/marketplace-auth";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest) {
  try {
    if (!isAuthenticated(request)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(request);
    const cleanEmail = (auth.userEmail || "").trim().toLowerCase();
    const dbUserId = await resolveMarketplaceDbUserId(auth);

    if (!cleanEmail && !dbUserId) {
      return NextResponse.json({
        success: true,
        enquiries: [],
        visits: [],
        requirements: [],
        bookings: [],
      });
    }

    const reqConds: any[] = [];
    if (dbUserId) reqConds.push(eq(marketplaceRequirements.userId, dbUserId));
    if (cleanEmail) reqConds.push(eq(marketplaceRequirements.email, cleanEmail));

    const bookConds: any[] = [];
    if (dbUserId) bookConds.push(eq(marketplaceBookings.userId, dbUserId));
    if (cleanEmail) bookConds.push(eq(marketplaceBookings.seekerEmail, cleanEmail));

    const [enquiries, visits, requirements, bookings] = await Promise.all([
      cleanEmail
        ? db
            .select()
            .from(marketplaceEnquiries)
            .where(eq(marketplaceEnquiries.seekerEmail, cleanEmail))
            .orderBy(desc(marketplaceEnquiries.createdAt))
            .limit(100)
        : Promise.resolve([]),
      cleanEmail
        ? db
            .select()
            .from(marketplaceSiteVisits)
            .where(eq(marketplaceSiteVisits.visitorEmail, cleanEmail))
            .orderBy(desc(marketplaceSiteVisits.createdAt))
            .limit(100)
        : Promise.resolve([]),
      reqConds.length > 0
        ? db
            .select()
            .from(marketplaceRequirements)
            .where(reqConds.length === 1 ? reqConds[0] : or(...reqConds))
            .orderBy(desc(marketplaceRequirements.createdAt))
            .limit(50)
        : Promise.resolve([]),
      bookConds.length > 0
        ? db
            .select()
            .from(marketplaceBookings)
            .where(bookConds.length === 1 ? bookConds[0] : or(...bookConds))
            .orderBy(desc(marketplaceBookings.createdAt))
            .limit(50)
        : Promise.resolve([]),
    ]);

    const enquiryIds = enquiries.map((e) => e.id);
    const rawDeals = enquiryIds.length > 0
      ? await db
          .select()
          .from(marketplaceDeals)
          .where(inArray(marketplaceDeals.enquiryId, enquiryIds))
          .orderBy(desc(marketplaceDeals.updatedAt))
          .limit(100)
      : [];

    const listingIds = Array.from(
      new Set(rawDeals.map((d) => d.listingId).filter((id): id is string => Boolean(id)))
    );
    const listingRows = listingIds.length > 0
      ? await db
          .select({
            id: marketplaceListings.id,
            name: marketplaceListings.name,
            city: marketplaceListings.city,
            locality: marketplaceListings.locality,
          })
          .from(marketplaceListings)
          .where(inArray(marketplaceListings.id, listingIds))
      : [];
    const listingMap = new Map(listingRows.map((l) => [l.id, l]));
    const enquiryMap = new Map(enquiries.map((e) => [e.id, e]));

    const deals = rawDeals.map((d) => {
      const l = d.listingId ? listingMap.get(d.listingId) : null;
      const e = d.enquiryId ? enquiryMap.get(d.enquiryId) : null;
      return {
        ...d,
        listingName: l?.name || e?.listingName || d.notes || "Commercial Property",
        listingCity: l?.city || e?.city || null,
        listingLocality: l?.locality || null,
      };
    });

    return NextResponse.json({
      success: true,
      enquiries,
      visits,
      requirements,
      bookings,
      deals,
    });
  } catch (error) {
    console.error("My marketplace requests GET error:", error);
    return NextResponse.json({ error: "Failed to load your marketplace requests." }, { status: 500 });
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
    const cleanEmail = (auth.userEmail || "").trim().toLowerCase();

    const body = await request.json().catch(() => ({}));
    const visitId = String(body.visitId || "").trim();
    if (!visitId || !UUID_RE.test(visitId)) {
      return NextResponse.json({ error: "Valid visitId is required." }, { status: 400 });
    }

    const [existing] = await db
      .select()
      .from(marketplaceSiteVisits)
      .where(eq(marketplaceSiteVisits.id, visitId))
      .limit(1);

    if (!existing) {
      return NextResponse.json({ error: "Site visit not found." }, { status: 404 });
    }
    if (!auth.isSuperAdmin && (!existing.visitorEmail || existing.visitorEmail.toLowerCase() !== cleanEmail)) {
      return NextResponse.json(
        { error: "Forbidden: You can only modify your own scheduled visits." },
        { status: 403 }
      );
    }

    const nextStatus = body.status === "cancelled" ? "cancelled" : existing.status;
    const [updated] = await db
      .update(marketplaceSiteVisits)
      .set({
        status: nextStatus,
        scheduledDate: body.scheduledDate ? String(body.scheduledDate).trim() : existing.scheduledDate,
        scheduledTime: body.scheduledTime ? String(body.scheduledTime).trim() : existing.scheduledTime,
      })
      .where(eq(marketplaceSiteVisits.id, visitId))
      .returning();

    return NextResponse.json({ success: true, visit: updated });
  } catch (error) {
    console.error("My marketplace requests PATCH error:", error);
    return NextResponse.json({ error: "Failed to update site visit." }, { status: 500 });
  }
}
