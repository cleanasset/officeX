import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  marketplaceBookings,
  marketplaceDeals,
  marketplaceEnquiries,
  marketplaceListings,
  marketplaceOwners,
  marketplaceSiteVisits,
} from "@/db/marketplace-schema";
import { and, desc, eq, inArray, or } from "drizzle-orm";
import { validateCsrf } from "@/lib/csrf";
import { checkRateLimit, getClientIp } from "@/lib/rate-limiter";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { readPlatformKv } from "@/lib/org-kv-store";
import { sendMarketplaceEventEmail } from "@/lib/email-service";
import { getCanonicalAppUrl } from "@/lib/app-url";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseSeatsCount(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) return Math.round(raw);
  const str = String(raw || "").trim();
  const match = str.match(/\d+/);
  if (!match) return null;
  const parsed = parseInt(match[0], 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function parseMonthlyDealValue(rawBudget: unknown, seats: number | null): string | null {
  const num = Number(String(rawBudget ?? "").replace(/[^0-9.]/g, ""));
  if (Number.isFinite(num) && num > 0) {
    const annual = num < 100000 && seats ? num * seats * 12 : num * 12;
    return annual.toFixed(2);
  }
  return null;
}

async function resolveOwnerListingIds(auth: ReturnType<typeof getAuthContext>): Promise<{
  ownerIds: string[];
  listingIds: string[];
}> {
  const ownerFilters = [];
  if (auth.userId && UUID_RE.test(auth.userId)) {
    ownerFilters.push(eq(marketplaceOwners.userId, auth.userId));
  }
  if (auth.userEmail) {
    ownerFilters.push(eq(marketplaceOwners.email, auth.userEmail.trim().toLowerCase()));
  }
  if (ownerFilters.length === 0) return { ownerIds: [], listingIds: [] };

  const owners = await db
    .select({ id: marketplaceOwners.id })
    .from(marketplaceOwners)
    .where(ownerFilters.length === 1 ? ownerFilters[0] : or(...ownerFilters));
  const ownerIds = owners.map((o) => o.id);
  if (ownerIds.length === 0) return { ownerIds: [], listingIds: [] };

  const listings = await db
    .select({ id: marketplaceListings.id })
    .from(marketplaceListings)
    .where(inArray(marketplaceListings.marketplaceOwnerId, ownerIds));
  return { ownerIds, listingIds: listings.map((l) => l.id) };
}

export async function POST(request: NextRequest) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed." }, { status: 403 });
    }
    const rl = checkRateLimit(`mp_enquiry_${getClientIp(request)}`, 12, 60);
    if (!rl.allowed) {
      return NextResponse.json({ error: `Too many requests. Please wait ${rl.retryAfterSeconds}s.` }, { status: 429 });
    }

    const body = await request.json().catch(() => ({}));
    const rawListingId = body.listingId ? String(body.listingId).trim() : "";
    let resolvedListingId: string | null = null;
    let resolvedOwnerId: string | null = null;
    let resolvedListingName: string | null =
      body.listingName || body.propertyName ? String(body.listingName || body.propertyName).trim() : null;
    let resolvedListingPrice: string | null = null;

    if (rawListingId && UUID_RE.test(rawListingId)) {
      const [found] = await db
        .select({
          id: marketplaceListings.id,
          name: marketplaceListings.name,
          startingPrice: marketplaceListings.startingPrice,
          marketplaceOwnerId: marketplaceListings.marketplaceOwnerId,
        })
        .from(marketplaceListings)
        .where(eq(marketplaceListings.id, rawListingId))
        .limit(1);
      if (found) {
        resolvedListingId = found.id;
        if (!resolvedListingName) resolvedListingName = found.name;
        resolvedListingPrice = found.startingPrice;
        resolvedOwnerId = found.marketplaceOwnerId;
      }
    }

    const seekerName = String(body.seekerName || body.name || body.fullName || "").trim();
    const seekerEmail = String(body.seekerEmail || body.email || "").trim().toLowerCase();
    const seekerPhone = String(body.seekerPhone || body.phone || "").trim();
    const companyName = body.companyName ? String(body.companyName).trim() : null;
    const seatsRequired = parseSeatsCount(body.seatsRequired ?? body.teamSize ?? body.seats);
    const moveInDate = body.moveInDate || body.moveInTimeline ? String(body.moveInDate || body.moveInTimeline).trim() : null;
    const budget =
      body.budget || body.budgetMonthly
        ? String(body.budget || body.budgetMonthly).trim()
        : resolvedListingPrice
          ? `₹${Number(resolvedListingPrice).toLocaleString("en-IN")}/mo`
          : null;
    const vertical = body.vertical ? String(body.vertical).trim() : null;
    const city = body.city ? String(body.city).trim() : null;
    const isSiteVisit = Boolean(body.isSiteVisit);
    const visitDate = body.visitDate ? String(body.visitDate).trim() : "";
    const visitTime = body.visitTime ? String(body.visitTime).trim() : "11:00 AM";
    const notes = body.notes || body.message ? String(body.notes || body.message).trim() : null;

    if (!seekerName || (!seekerPhone && !seekerEmail)) {
      return NextResponse.json(
        { error: "Name and at least a phone number or email address are required." },
        { status: 400 }
      );
    }

    const callerAuth = isAuthenticated(request) ? getAuthContext(request) : null;
    const isBrokerCaller = callerAuth?.role === "broker";
    const brokerEmail = isBrokerCaller && callerAuth?.userEmail ? callerAuth.userEmail.trim().toLowerCase() : null;
    const brokerName = isBrokerCaller ? String(body.brokerName || callerAuth?.userEmail || "Registered Broker").trim() : null;

    // Prevent double-booking the same property + date + time slot
    if (isSiteVisit && resolvedListingId && visitDate) {
      const existingSlot = await db
        .select({ id: marketplaceSiteVisits.id })
        .from(marketplaceSiteVisits)
        .where(
          and(
            eq(marketplaceSiteVisits.listingId, resolvedListingId),
            eq(marketplaceSiteVisits.scheduledDate, visitDate),
            eq(marketplaceSiteVisits.scheduledTime, visitTime),
            inArray(marketplaceSiteVisits.status, ["requested", "scheduled", "confirmed"])
          )
        )
        .limit(1);
      if (existingSlot.length > 0) {
        return NextResponse.json(
          {
            error: `The ${visitTime} slot on ${visitDate} is already reserved for this property. Please pick a different date or time slot.`,
          },
          { status: 409 }
        );
      }
    }

    const [enquiry] = await db
      .insert(marketplaceEnquiries)
      .values({
        listingId: resolvedListingId,
        listingName: resolvedListingName || (rawListingId ? `${rawListingId}` : null),
        seekerName,
        seekerEmail: seekerEmail || "pending@enquiry.local",
        seekerPhone: seekerPhone || "Not provided",
        companyName,
        seatsRequired,
        moveInDate,
        budget,
        vertical,
        city,
        notes,
        brokerEmail,
        brokerName,
        status: isSiteVisit ? "visit_scheduled" : "new",
      })
      .returning();

    let siteVisit = null;
    if (isSiteVisit && visitDate) {
      const [visit] = await db
        .insert(marketplaceSiteVisits)
        .values({
          enquiryId: enquiry.id,
          listingId: resolvedListingId,
          visitorName: seekerName,
          visitorEmail: seekerEmail || null,
          visitorPhone: seekerPhone || null,
          scheduledDate: visitDate,
          scheduledTime: visitTime,
          hostName: resolvedListingName || null,
          brokerEmail,
          status: "requested",
        })
        .returning();
      siteVisit = visit;
    }

    const computedDealValue = parseMonthlyDealValue(body.budgetMonthly ?? budget ?? resolvedListingPrice, seatsRequired);
    let appliedCommissionRate = "0.00";
    let computedCommission = "0.00";
    if (brokerEmail) {
      const mpSettings = await readPlatformKv<any>("marketplace_settings_v1", {});
      const stdPct = Number(mpSettings?.commissionRules?.standardBrokeragePct ?? 10);
      const rateNum = Number.isFinite(stdPct) && stdPct >= 0 && stdPct <= 50 ? stdPct : 10;
      appliedCommissionRate = rateNum.toFixed(2);
      computedCommission =
        computedDealValue !== null ? ((Number(computedDealValue) * rateNum) / 100).toFixed(2) : "0.00";
    }

    const [deal] = await db
      .insert(marketplaceDeals)
      .values({
        enquiryId: enquiry.id,
        listingId: resolvedListingId,
        clientName: companyName || seekerName,
        intentType: String(body.intentType || "").toLowerCase() === "buy" ? "buy" : "lease",
        dealStage: isSiteVisit ? "visit_scheduled" : "inquiry",
        dealValue: computedDealValue,
        commissionRate: appliedCommissionRate,
        commissionAmount: computedCommission,
        brokerEmail,
        brokerName,
        notes: resolvedListingName ? `Listing: ${resolvedListingName}` : notes,
      })
      .returning();

    if (resolvedOwnerId) {
      db.select({ email: marketplaceOwners.email })
        .from(marketplaceOwners)
        .where(eq(marketplaceOwners.id, resolvedOwnerId))
        .limit(1)
        .then(([owner]) => {
          if (owner?.email) {
            sendMarketplaceEventEmail({
              to: owner.email,
              subject: isSiteVisit
                ? `Action Required — Site Visit Request: ${resolvedListingName || "Your Space"}`
                : `New Workspace Enquiry: ${resolvedListingName || "Your Space"}`,
              headline: isSiteVisit ? "New Site Visit Request (Pending Your Confirmation)" : "New Enquiry Received",
              bodyText: `From: ${companyName ? `${companyName} (${seekerName})` : seekerName}\nEmail: ${seekerEmail || "—"}\nPhone: ${seekerPhone || "—"}\nSeats: ${seatsRequired || "—"}\nMove-in: ${moveInDate || "—"}${isSiteVisit && visitDate ? `\nRequested Slot: ${visitDate} · ${visitTime}` : ""}${notes ? `\n\nNotes: ${notes}` : ""}`,
              ctaLabel: isSiteVisit ? "Confirm / Manage Visit" : "Open Host Dashboard",
              ctaUrl: `${getCanonicalAppUrl()}/marketplace/dashboard`,
            }).catch(() => {});
          }
        })
        .catch(() => {});
    }

    // Send acknowledgement email to the visitor / requester as well
    if (seekerEmail && seekerEmail.includes("@") && !seekerEmail.endsWith(".local")) {
      sendMarketplaceEventEmail({
        to: seekerEmail,
        subject: isSiteVisit
          ? `Visit Request Received: ${resolvedListingName || "Workspace Tour"}`
          : `Enquiry Received: ${resolvedListingName || "OfficeX Workspace"}`,
        headline: isSiteVisit
          ? "Your Site Visit Request Has Been Sent"
          : "Your Workspace Enquiry Has Been Received",
        bodyText: isSiteVisit
          ? `Hi ${seekerName},\n\nWe received your request to tour ${resolvedListingName || "the workspace"} on ${visitDate} at ${visitTime}.\n\nStatus: Pending confirmation from the property owner / advisor.\nWe will notify you by email once the slot is confirmed.`
          : `Hi ${seekerName},\n\nThank you for enquiring about ${resolvedListingName || "the workspace"}. Our team or the property owner will share your proposal shortly.`,
        ctaLabel: "Track My Requests",
        ctaUrl: `${getCanonicalAppUrl()}/marketplace/my-requests`,
      }).catch(() => {});
    }

    return NextResponse.json({
      success: true,
      message: isSiteVisit
        ? `Visit request sent for ${visitDate} (${visitTime}). Pending owner/advisor confirmation — check My Requests for live status.`
        : "Requirement submitted successfully! Our workspace advisory team will contact you shortly.",
      enquiryId: enquiry.id,
      siteVisitId: siteVisit?.id || null,
      dealId: deal?.id || null,
      enquiry,
      siteVisit,
      deal,
    });
  } catch (error: any) {
    console.error("Error creating marketplace enquiry:", error);
    return NextResponse.json(
      { error: "Failed to submit enquiry", details: error.message },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  try {
    if (!isAuthenticated(request)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(request);

    const enrichDeals = async (rawDeals: any[], rawEnquiries: any[]) => {
      const enqMap = new Map(rawEnquiries.map((e: any) => [e.id, e]));
      const ids = Array.from(
        new Set(rawDeals.map((d: any) => d.listingId).filter((x: any): x is string => Boolean(x)))
      );
      const lRows = ids.length > 0
        ? await db
            .select({
              id: marketplaceListings.id,
              name: marketplaceListings.name,
              city: marketplaceListings.city,
            })
            .from(marketplaceListings)
            .where(inArray(marketplaceListings.id, ids))
        : [];
      const lMap = new Map(lRows.map((l) => [l.id, l]));
      return rawDeals.map((d: any) => {
        const l = d.listingId ? lMap.get(d.listingId) : null;
        const e = d.enquiryId ? enqMap.get(d.enquiryId) : null;
        return {
          ...d,
          listingName: l?.name || e?.listingName || null,
          listingCity: l?.city || e?.city || null,
          seekerEmail: e?.seekerEmail || null,
        };
      });
    };

    if (auth.isSuperAdmin) {
      const [enquiries, visits, rawDeals, bookings] = await Promise.all([
        db.select().from(marketplaceEnquiries).orderBy(desc(marketplaceEnquiries.createdAt)).limit(100),
        db.select().from(marketplaceSiteVisits).orderBy(desc(marketplaceSiteVisits.createdAt)).limit(100),
        db.select().from(marketplaceDeals).orderBy(desc(marketplaceDeals.createdAt)).limit(100),
        db.select().from(marketplaceBookings).orderBy(desc(marketplaceBookings.createdAt)).limit(100),
      ]);
      const deals = await enrichDeals(rawDeals, enquiries);
      return NextResponse.json({ success: true, enquiries, visits, deals, bookings });
    }

    const { ownerIds, listingIds } = await resolveOwnerListingIds(auth);
    if (listingIds.length === 0 && ownerIds.length === 0) {
      return NextResponse.json({ success: true, enquiries: [], visits: [], deals: [], bookings: [] });
    }

    const [enquiries, visits, rawDeals, bookings] = await Promise.all([
      listingIds.length > 0
        ? db
            .select()
            .from(marketplaceEnquiries)
            .where(inArray(marketplaceEnquiries.listingId, listingIds))
            .orderBy(desc(marketplaceEnquiries.createdAt))
            .limit(100)
        : Promise.resolve([]),
      listingIds.length > 0
        ? db
            .select()
            .from(marketplaceSiteVisits)
            .where(inArray(marketplaceSiteVisits.listingId, listingIds))
            .orderBy(desc(marketplaceSiteVisits.createdAt))
            .limit(100)
        : Promise.resolve([]),
      listingIds.length > 0
        ? db
            .select()
            .from(marketplaceDeals)
            .where(inArray(marketplaceDeals.listingId, listingIds))
            .orderBy(desc(marketplaceDeals.createdAt))
            .limit(100)
        : Promise.resolve([]),
      ownerIds.length > 0
        ? db
            .select()
            .from(marketplaceBookings)
            .where(inArray(marketplaceBookings.marketplaceOwnerId, ownerIds))
            .orderBy(desc(marketplaceBookings.createdAt))
            .limit(100)
        : Promise.resolve([]),
    ]);

    const deals = await enrichDeals(rawDeals, enquiries);
    return NextResponse.json({ success: true, enquiries, visits, deals, bookings });
  } catch (error: any) {
    console.error("Error fetching marketplace leads:", error);
    return NextResponse.json(
      { error: "Failed to fetch enquiries", details: error.message },
      { status: 500 }
    );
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
    const { id, status, dealStage, notes } = body;
    const entity = String(body.entity || body.type || "enquiry").toLowerCase();

    if (!id || !UUID_RE.test(String(id))) {
      return NextResponse.json({ error: "Valid UUID id is required." }, { status: 400 });
    }

    const { listingIds } = auth.isSuperAdmin
      ? { listingIds: null as string[] | null }
      : await resolveOwnerListingIds(auth);

    if (entity === "visit") {
      const [existing] = await db
        .select()
        .from(marketplaceSiteVisits)
        .where(eq(marketplaceSiteVisits.id, id))
        .limit(1);
      if (!existing) return NextResponse.json({ error: "Visit not found" }, { status: 404 });
      if (!auth.isSuperAdmin && (!existing.listingId || !listingIds?.includes(existing.listingId))) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      const nextStatus = status || existing.status;
      const rawFeedback = body.feedback !== undefined ? body.feedback : notes;
      const rawRating = body.rating !== undefined && body.rating !== null && body.rating !== ""
        ? Math.max(1, Math.min(5, Math.round(Number(body.rating))))
        : existing.rating;

      const [updated] = await db
        .update(marketplaceSiteVisits)
        .set({
          status: nextStatus,
          feedback: rawFeedback !== undefined ? String(rawFeedback).trim() : existing.feedback,
          rating: Number.isFinite(rawRating as number) ? rawRating : existing.rating,
        })
        .where(eq(marketplaceSiteVisits.id, id))
        .returning();

      // S02-05: Completing a site visit advances linked deal & enquiry to visit_completed
      if (nextStatus === "completed" && existing.enquiryId) {
        await db
          .update(marketplaceDeals)
          .set({ dealStage: "visit_completed", updatedAt: new Date() })
          .where(
            and(
              eq(marketplaceDeals.enquiryId, existing.enquiryId),
              inArray(marketplaceDeals.dealStage, ["inquiry", "visit_scheduled"])
            )
          );
        await db
          .update(marketplaceEnquiries)
          .set({ status: "visit_completed", updatedAt: new Date() })
          .where(
            and(
              eq(marketplaceEnquiries.id, existing.enquiryId),
              inArray(marketplaceEnquiries.status, ["new", "contacted", "visit_scheduled"])
            )
          );
      }

      // Email visitor on Confirm / Cancel / Visited (Thank You) / Did Not Visit (No-Show)
      if (
        (nextStatus === "confirmed" || nextStatus === "cancelled" || nextStatus === "completed" || nextStatus === "no_show") &&
        existing.visitorEmail &&
        existing.visitorEmail.includes("@") &&
        !existing.visitorEmail.endsWith(".local")
      ) {
        const propName = existing.hostName || "the property";
        const emailMeta =
          nextStatus === "confirmed"
            ? {
                subject: `Site Visit Confirmed: ${propName} (${existing.scheduledDate})`,
                headline: "Your Site Visit Is Confirmed!",
                bodyText: `Hi ${existing.visitorName},\n\nYour guided tour of ${propName} is confirmed for ${existing.scheduledDate} (${existing.scheduledTime}).\nPlease arrive 5–10 minutes early at reception.`,
              }
            : nextStatus === "cancelled"
            ? {
                subject: `Site Visit Cancelled: ${propName} (${existing.scheduledDate})`,
                headline: "Your Site Visit Request Was Cancelled",
                bodyText: `Hi ${existing.visitorName},\n\nYour requested tour of ${propName} on ${existing.scheduledDate} (${existing.scheduledTime}) was cancelled by the property host. Feel free to request another date.`,
              }
            : nextStatus === "completed"
            ? {
                subject: `Thank You for Visiting ${propName}!`,
                headline: "Thank You for Touring With Us",
                bodyText: `Hi ${existing.visitorName},\n\nThank you for visiting ${propName} on ${existing.scheduledDate} (${existing.scheduledTime}).\nIf you'd like to proceed, our property team will be glad to share commercial terms or an LOI. Track your updates anytime in My Requests.`,
              }
            : {
                subject: `We Missed You — ${propName} Site Visit`,
                headline: "Would You Like to Reschedule Your Tour?",
                bodyText: `Hi ${existing.visitorName},\n\nWe noticed you weren't able to make it to your scheduled tour of ${propName} on ${existing.scheduledDate} (${existing.scheduledTime}).\nNo worries at all — you can easily pick a new date and time slot anytime on OfficeX.`,
              };

        sendMarketplaceEventEmail({
          to: existing.visitorEmail,
          subject: emailMeta.subject,
          headline: emailMeta.headline,
          bodyText: emailMeta.bodyText,
          ctaLabel: "View My Requests",
          ctaUrl: `${getCanonicalAppUrl()}/marketplace/my-requests`,
        }).catch(() => {});
      }

      return NextResponse.json({ success: true, visit: updated });
    }

    if (entity === "deal") {
      const [existing] = await db
        .select()
        .from(marketplaceDeals)
        .where(eq(marketplaceDeals.id, id))
        .limit(1);
      if (!existing) return NextResponse.json({ error: "Deal not found" }, { status: 404 });
      if (!auth.isSuperAdmin && (!existing.listingId || !listingIds?.includes(existing.listingId))) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      const [updated] = await db
        .update(marketplaceDeals)
        .set({
          dealStage: dealStage || status || existing.dealStage,
          notes: notes !== undefined ? String(notes) : existing.notes,
          updatedAt: new Date(),
        })
        .where(eq(marketplaceDeals.id, id))
        .returning();
      return NextResponse.json({ success: true, deal: updated });
    }

    const [existing] = await db
      .select()
      .from(marketplaceEnquiries)
      .where(eq(marketplaceEnquiries.id, id))
      .limit(1);
    if (!existing) return NextResponse.json({ error: "Enquiry not found" }, { status: 404 });
    if (!auth.isSuperAdmin && (!existing.listingId || !listingIds?.includes(existing.listingId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const [updated] = await db
      .update(marketplaceEnquiries)
      .set({
        status: status || existing.status,
        notes: notes !== undefined ? String(notes) : existing.notes,
        updatedAt: new Date(),
      })
      .where(eq(marketplaceEnquiries.id, id))
      .returning();

    return NextResponse.json({ success: true, enquiry: updated });
  } catch (error: any) {
    console.error("Error updating marketplace entity:", error);
    return NextResponse.json({ error: error?.message || "Update failed" }, { status: 500 });
  }
}
