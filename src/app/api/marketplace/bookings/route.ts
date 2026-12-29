import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import Razorpay from "razorpay";
import { db } from "@/db";
import {
  marketplaceBookings,
  marketplaceListings,
  marketplaceOwners,
} from "@/db/marketplace-schema";
import { and, desc, eq, ilike, inArray, or } from "drizzle-orm";
import { validateCsrf } from "@/lib/csrf";
import { checkRateLimit, getClientIp } from "@/lib/rate-limiter";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolveMarketplaceDbUserId } from "@/lib/marketplace-auth";
import { getMasterListingBySlug } from "@/lib/marketplace-master";
import { readPlatformKv } from "@/lib/org-kv-store";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_BOOKING_TYPES = new Set(["day_pass", "meeting_room", "virtual_office"]);

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function resolveAuthoritativeUnitPrice(
  bookingType: string,
  listing: {
    vertical?: unknown;
    startingPrice?: unknown;
    pricingPlans?: Record<string, unknown> | null;
  },
  isDbPartnerListing: boolean
): number | null {
  const plans = (listing.pricingPlans || {}) as Record<string, unknown>;
  const vertical = String(listing.vertical || "").toLowerCase();
  const isCommercial = ["commercial", "commercial_office", "full_building", "retail", "warehouse"].includes(vertical);

  if (bookingType === "day_pass") {
    const explicit = Number(plans.dayPassPrice || plans.dayPassInr || 0);
    if (Number.isFinite(explicit) && explicit > 0) return round2(explicit);
    if (isDbPartnerListing || isCommercial) return null;
    const baseMonthly = Number(plans.hotDeskMonthly || listing.startingPrice || plans.dedicatedDeskMonthly || 0);
    return Number.isFinite(baseMonthly) && baseMonthly > 0 ? Math.max(399, Math.round(baseMonthly / 20)) : 599;
  }

  if (bookingType === "meeting_room") {
    const explicit = Number(plans.meetingRoomHourly || plans.meetingRoomPrice || 0);
    if (Number.isFinite(explicit) && explicit > 0) return round2(explicit);
    if (isDbPartnerListing || isCommercial) return null;
    const hotDesk = Number(plans.hotDeskMonthly || listing.startingPrice || 0);
    return Number.isFinite(hotDesk) && hotDesk > 0 ? Math.max(750, Math.round(hotDesk / 10)) : 1200;
  }

  // virtual_office
  const explicit = Number(plans.virtualOfficeMonthly || plans.virtualOfficePrice || 0);
  if (Number.isFinite(explicit) && explicit > 0) return round2(explicit);
  if (isDbPartnerListing || isCommercial) return null;
  const hotDesk = Number(plans.hotDeskMonthly || listing.startingPrice || 0);
  return Number.isFinite(hotDesk) && hotDesk > 0 ? Math.max(1499, Math.round(hotDesk * 0.25)) : 1999;
}

export async function GET(request: NextRequest) {
  try {
    if (!isAuthenticated(request)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(request);
    const { searchParams } = new URL(request.url);
    const status = searchParams.get("status");
    const city = searchParams.get("city");
    const limit = Math.min(100, Math.max(1, Number(searchParams.get("limit")) || 50));

    const isAdmin = auth.role === "super_admin" || auth.isSuperAdmin;
    const filters: any[] = [];

    if (!isAdmin) {
      const ownerConds = [];
      if (auth.userId && UUID_RE.test(auth.userId)) {
        ownerConds.push(eq(marketplaceOwners.userId, auth.userId));
      }
      if (auth.userEmail) {
        ownerConds.push(eq(marketplaceOwners.email, auth.userEmail.trim().toLowerCase()));
      }
      let ownerIds: string[] = [];
      if (ownerConds.length > 0) {
        const owners = await db
          .select({ id: marketplaceOwners.id })
          .from(marketplaceOwners)
          .where(ownerConds.length === 1 ? ownerConds[0] : or(...ownerConds));
        ownerIds = owners.map((o) => o.id);
      }

      const accessConds: any[] = [];
      if (auth.userId && UUID_RE.test(auth.userId)) {
        accessConds.push(eq(marketplaceBookings.userId, auth.userId));
      }
      if (auth.userEmail) {
        accessConds.push(eq(marketplaceBookings.seekerEmail, auth.userEmail.trim().toLowerCase()));
      }
      if (ownerIds.length > 0) {
        accessConds.push(inArray(marketplaceBookings.marketplaceOwnerId, ownerIds));
      }
      if (accessConds.length === 0) {
        return NextResponse.json({ success: true, bookings: [] });
      }
      filters.push(accessConds.length === 1 ? accessConds[0] : or(...accessConds));
    }

    if (status && status !== "all") {
      filters.push(eq(marketplaceBookings.bookingStatus, status));
    }
    if (city && city !== "all") {
      filters.push(ilike(marketplaceBookings.city, `%${city.trim()}%`));
    }

    const bookings = await db
      .select()
      .from(marketplaceBookings)
      .where(filters.length > 0 ? and(...filters) : undefined)
      .orderBy(desc(marketplaceBookings.createdAt))
      .limit(limit);

    return NextResponse.json({ success: true, bookings });
  } catch (error) {
    console.error("Marketplace bookings GET error:", error);
    return NextResponse.json({ error: "Failed to fetch marketplace bookings" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed." }, { status: 403 });
    }
    const rl = checkRateLimit(`mp_booking_${getClientIp(request)}`, 15, 60);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: `Too many booking attempts. Retry in ${rl.retryAfterSeconds}s.` },
        { status: 429 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const bookingType = String(body.bookingType || "day_pass").trim().toLowerCase();
    if (!VALID_BOOKING_TYPES.has(bookingType)) {
      return NextResponse.json(
        { error: "bookingType must be day_pass, meeting_room, or virtual_office." },
        { status: 400 }
      );
    }

    const seekerName = String(body.seekerName || body.name || "").trim();
    const seekerEmail = String(body.seekerEmail || body.email || "").trim().toLowerCase();
    const seekerPhone = String(body.seekerPhone || body.phone || "").trim();
    const bookingDate = String(body.bookingDate || "").trim();

    if (!seekerName || !seekerEmail || !seekerEmail.includes("@") || !seekerPhone || !bookingDate) {
      return NextResponse.json(
        { error: "seekerName, valid seekerEmail, seekerPhone, and bookingDate are required." },
        { status: 400 }
      );
    }

    const quantity = Math.min(100, Math.max(1, Math.floor(Number(body.quantity) || 1)));
    const rawListingId = body.listingId ? String(body.listingId).trim() : "";
    const rawListingSlug = body.listingSlug ? String(body.listingSlug).trim() : "";

    // Resolve listing authoritatively from DB or Master Catalog
    let dbListing: any = null;
    if (rawListingId && UUID_RE.test(rawListingId)) {
      const [row] = await db
        .select()
        .from(marketplaceListings)
        .where(eq(marketplaceListings.id, rawListingId))
        .limit(1);
      if (row) dbListing = row;
    }
    if (!dbListing && rawListingSlug) {
      const [row] = await db
        .select()
        .from(marketplaceListings)
        .where(eq(marketplaceListings.slug, rawListingSlug))
        .limit(1);
      if (row) dbListing = row;
    }

    const masterListing =
      !dbListing && (rawListingSlug || rawListingId)
        ? getMasterListingBySlug(rawListingSlug || rawListingId)
        : null;

    const resolvedSource = dbListing || masterListing;
    if (!resolvedSource) {
      return NextResponse.json(
        { error: "Workspace listing not found for booking." },
        { status: 404 }
      );
    }

    // Slot & capacity conflict check (prevents double-booking / overbooking)
    if (bookingType === "day_pass" || bookingType === "meeting_room") {
      const targetSlug = String(resolvedSource.slug || rawListingSlug || "");
      const matchCond = dbListing
        ? eq(marketplaceBookings.listingId, dbListing.id)
        : targetSlug
        ? eq(marketplaceBookings.listingSlug, targetSlug)
        : null;

      if (matchCond) {
        const sameDayRows = await db
          .select({
            id: marketplaceBookings.id,
            bookingType: marketplaceBookings.bookingType,
            quantity: marketplaceBookings.quantity,
            startTime: marketplaceBookings.startTime,
            endTime: marketplaceBookings.endTime,
            bookingStatus: marketplaceBookings.bookingStatus,
            paymentStatus: marketplaceBookings.paymentStatus,
          })
          .from(marketplaceBookings)
          .where(
            and(
              matchCond,
              eq(marketplaceBookings.bookingDate, bookingDate),
              eq(marketplaceBookings.bookingType, bookingType),
              inArray(marketplaceBookings.bookingStatus, ["pending_payment", "confirmed", "checked_in"])
            )
          );

        if (bookingType === "day_pass") {
          const capacity = Math.max(10, Number(resolvedSource.totalSeats || 50));
          const alreadyBooked = sameDayRows.reduce((sum, r) => sum + Number(r.quantity || 1), 0);
          if (alreadyBooked + quantity > capacity) {
            return NextResponse.json(
              { error: `Only ${Math.max(0, capacity - alreadyBooked)} day pass(es) remain available on ${bookingDate}.` },
              { status: 409 }
            );
          }
        } else if (bookingType === "meeting_room" && body.startTime && body.endTime) {
          const reqStart = String(body.startTime).trim();
          const reqEnd = String(body.endTime).trim();
          const conflict = sameDayRows.some((r) => {
            if (!r.startTime || !r.endTime) return false;
            return reqStart < r.endTime && reqEnd > r.startTime;
          });
          if (conflict) {
            return NextResponse.json(
              { error: `This meeting room slot (${reqStart}–${reqEnd}) on ${bookingDate} is already reserved.` },
              { status: 409 }
            );
          }
        }
      }
    }

    const unitPriceInr = resolveAuthoritativeUnitPrice(bookingType, resolvedSource, Boolean(dbListing));
    if (unitPriceInr === null || unitPriceInr <= 0) {
      return NextResponse.json(
        {
          error: `This property does not offer instant ${bookingType.replace(/_/g, " ")} booking. Please request a commercial proposal or schedule a guided site visit instead.`,
        },
        { status: 400 }
      );
    }
    const subtotalInr = round2(unitPriceInr * quantity);
    const gstInr = round2(subtotalInr * 0.18);
    const totalInr = round2(subtotalInr + gstInr);

    const mpSettings = await readPlatformKv<any>("marketplace_settings_v1", {});
    const feePctRaw = Number(mpSettings?.commissionRules?.dayPassPlatformFeePct ?? 15);
    const feePct = Number.isFinite(feePctRaw) && feePctRaw >= 0 && feePctRaw <= 50 ? feePctRaw : 15;
    const platformFeeInr = round2(subtotalInr * (feePct / 100));
    const hostPayoutInr = round2(totalInr - platformFeeInr);

    const keyId = process.env.RAZORPAY_KEY_ID || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    if (!keyId || !keySecret) {
      return NextResponse.json(
        { error: "Razorpay gateway credentials are not configured on the server." },
        { status: 503 }
      );
    }

    const bookingCode = `OXB-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
    const razorpay = new Razorpay({ key_id: keyId, key_secret: keySecret });
    const rzpOrder = await razorpay.orders.create({
      amount: Math.max(100, Math.round(totalInr * 100)),
      currency: "INR",
      receipt: bookingCode,
      notes: {
        bookingCode,
        bookingType,
        listingName: String(resolvedSource.name || "OfficeX Workspace").slice(0, 120),
        seekerEmail,
      },
    });

    const auth = isAuthenticated(request) ? getAuthContext(request) : null;
    const callerUserId = await resolveMarketplaceDbUserId(auth);

    const [created] = await db
      .insert(marketplaceBookings)
      .values({
        bookingCode,
        listingId: dbListing ? dbListing.id : null,
        listingSlug: resolvedSource.slug || rawListingSlug || null,
        listingName: String(resolvedSource.name || body.listingName || "Commercial Workspace"),
        city: resolvedSource.city ? String(resolvedSource.city) : null,
        marketplaceOwnerId: dbListing ? dbListing.marketplaceOwnerId : null,
        userId: callerUserId,
        bookingType,
        seekerName,
        seekerEmail,
        seekerPhone,
        companyName: body.companyName ? String(body.companyName).trim() : null,
        bookingDate,
        startTime: body.startTime ? String(body.startTime).trim() : null,
        endTime: body.endTime ? String(body.endTime).trim() : null,
        quantity,
        unitPriceInr: unitPriceInr.toFixed(2),
        subtotalInr: subtotalInr.toFixed(2),
        gstInr: gstInr.toFixed(2),
        totalInr: totalInr.toFixed(2),
        platformFeeInr: platformFeeInr.toFixed(2),
        hostPayoutInr: hostPayoutInr.toFixed(2),
        paymentStatus: "pending",
        bookingStatus: "pending_payment",
        razorpayOrderId: rzpOrder.id,
        notes: body.notes ? String(body.notes).trim() : null,
      })
      .returning();

    return NextResponse.json(
      {
        success: true,
        booking: created,
        pricing: {
          unitPriceInr,
          quantity,
          subtotalInr,
          gstInr,
          totalInr,
          platformFeePct: feePct,
          platformFeeInr,
          hostPayoutInr,
        },
        razorpayOrder: {
          id: rzpOrder.id,
          amount: rzpOrder.amount,
          currency: rzpOrder.currency,
          keyId,
        },
      },
      { status: 201 }
    );
  } catch (error: any) {
    console.error("Marketplace bookings POST error:", error);
    return NextResponse.json(
      { error: error?.error?.description || error?.message || "Failed to initiate workspace booking." },
      { status: 500 }
    );
  }
}
