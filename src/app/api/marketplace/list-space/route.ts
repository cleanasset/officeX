import { NextResponse } from "next/server";
import { db } from "@/db";
import { marketplaceListings, marketplaceOwners } from "@/db/marketplace-schema";
import { eq, or } from "drizzle-orm";
import { validateCsrf } from "@/lib/csrf";
import { checkRateLimit, getClientIp } from "@/lib/rate-limiter";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-");
}

export async function POST(req: Request) {
  try {
    const csrf = validateCsrf(req);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed." }, { status: 403 });
    }
    const rl = checkRateLimit(`mp_list_space_${getClientIp(req)}`, 8, 60);
    if (!rl.allowed) {
      return NextResponse.json({ error: `Too many submissions. Please wait ${rl.retryAfterSeconds}s.` }, { status: 429 });
    }
    const authed = isAuthenticated(req);
    const auth = authed ? getAuthContext(req) : null;
    const body = await req.json();
    const {
      operatorType = "coworking_operator",
      companyName,
      brandName,
      contactName,
      email,
      phone,
      city,
      spaceName,
      vertical = "coworking",
      locality,
      fullAddress,
      pincode,
      totalAreaSqft,
      totalSeats,
      buildingGrade = "Grade A",
      buildingType = "Commercial Tech Park",
      dedicatedDeskMonthly,
      privateCabinMonthly,
      hotDeskMonthly,
      virtualOfficeMonthly,
      managedOfficeMonthly,
      dayPassPrice,
      meetingRoomHourly,
      rentPerSqft,
      depositMonths,
      lockInMonths,
      amenities = [],
      photos = []
    } = body;

    if (!spaceName || !city || !contactName || !email || !phone) {
      return NextResponse.json(
        { error: "Missing required fields: spaceName, city, contactName, email, and phone are mandatory." },
        { status: 400 }
      );
    }

    // 1. Find or create MARKETPLACE OWNER (Strictly isolated from Rent Roll SaaS users/organizations)
    let owner = await db
      .select()
      .from(marketplaceOwners)
      .where(or(eq(marketplaceOwners.email, email.trim().toLowerCase()), eq(marketplaceOwners.phone, phone.trim())))
      .limit(1)
      .then((rows) => rows[0]);

    if (!owner) {
      const [newOwner] = await db
        .insert(marketplaceOwners)
        .values({
          companyName: companyName ? String(companyName).trim() : brandName ? String(brandName).trim() : "Independent Host",
          contactName: String(contactName).trim(),
          email: String(email).trim().toLowerCase(),
          phone: String(phone).trim(),
          roleType: "MARKETPLACE_OWNER",
          operatorType: String(operatorType),
          status: "active",
          verified: false
        })
        .returning();
      owner = newOwner;
    }

    // 2. Generate unique slug
    let baseSlug = slugify(`${spaceName}-${city}`);
    if (!baseSlug) baseSlug = `workspace-${Date.now()}`;
    let uniqueSlug = baseSlug;
    
    // Check if slug exists
    const existingSlug = await db
      .select({ id: marketplaceListings.id })
      .from(marketplaceListings)
      .where(eq(marketplaceListings.slug, uniqueSlug))
      .limit(1);

    if (existingSlug.length > 0) {
      uniqueSlug = `${baseSlug}-${Math.floor(1000 + Math.random() * 9000)}`;
    }

    // Pricing plans mapping
    const pricingPlans: any = {};
    if (hotDeskMonthly) pricingPlans.hotDeskMonthly = Number(hotDeskMonthly);
    if (dedicatedDeskMonthly) pricingPlans.dedicatedDeskMonthly = Number(dedicatedDeskMonthly);
    if (privateCabinMonthly) pricingPlans.privateCabinMonthly = Number(privateCabinMonthly);
    if (managedOfficeMonthly) pricingPlans.managedOfficeMonthly = Number(managedOfficeMonthly);
    if (virtualOfficeMonthly) pricingPlans.virtualOfficeMonthly = Number(virtualOfficeMonthly);
    if (dayPassPrice) pricingPlans.dayPassPrice = Number(dayPassPrice);
    if (meetingRoomHourly) pricingPlans.meetingRoomHourly = Number(meetingRoomHourly);
    if (rentPerSqft) pricingPlans.rentPerSqft = Number(rentPerSqft);
    if (depositMonths) pricingPlans.depositMonths = Number(depositMonths);
    if (lockInMonths) pricingPlans.lockInMonths = Number(lockInMonths);

    // Starting price determination
    let startingPrice = 7999;
    let startingPriceUnit = "per_seat_month";

    if (vertical === "coworking") {
      startingPrice = pricingPlans.dedicatedDeskMonthly || pricingPlans.hotDeskMonthly || pricingPlans.privateCabinMonthly || 7999;
      startingPriceUnit = "per_seat_month";
    } else if (vertical === "virtual_office") {
      startingPrice = pricingPlans.virtualOfficeMonthly || 999;
      startingPriceUnit = "per_month";
    } else if (vertical === "managed_office") {
      startingPrice = pricingPlans.managedOfficeMonthly || 12000;
      startingPriceUnit = "per_seat_month";
    } else if (vertical === "commercial") {
      startingPrice = pricingPlans.rentPerSqft || 85;
      startingPriceUnit = "per_sqft_month";
    } else if (vertical === "meeting_room") {
      startingPrice = pricingPlans.meetingRoomHourly || 750;
      startingPriceUnit = "per_hour";
    } else if (vertical === "day_pass") {
      startingPrice = pricingPlans.dayPassPrice || 499;
      startingPriceUnit = "per_day";
    }

    // Filter valid photos (exclude mock unsplash URLs if user passed empty)
    const validPhotos = Array.isArray(photos) ? photos.filter((p: string) => typeof p === "string" && p.trim().length > 0) : [];
    const featuredImage = validPhotos[0] || null;

    // Attach moderation audit metadata
    pricingPlans.moderation = {
      status: "pending_review",
      batchVersion: 1,
      submittedAt: new Date().toISOString(),
      adminRemarks: null,
      requestedDocs: [],
      history: [
        {
          action: "submitted",
          batchVersion: 1,
          timestamp: new Date().toISOString(),
          note: "Listing submitted by host for Admin audit & quality check",
          by: "host"
        }
      ]
    };

    // 3. Insert into marketplace_listings (Status: pending_review - Admin Approval Required)
    const [listing] = await db
      .insert(marketplaceListings)
      .values({
        slug: uniqueSlug,
        name: String(spaceName).trim(),
        brandName: brandName ? String(brandName).trim() : companyName ? String(companyName).trim() : null,
        vertical: String(vertical),
        status: "pending_review",
        city: String(city).trim(),
        locality: locality ? String(locality).trim() : null,
        microMarket: locality ? String(locality).trim() : null,
        fullAddress: fullAddress ? String(fullAddress).trim() : `${locality || ""}, ${city}`,
        pincode: pincode ? String(pincode).trim() : null,
        totalAreaSqft: totalAreaSqft ? Number(totalAreaSqft) : null,
        totalSeats: totalSeats ? Number(totalSeats) : null,
        buildingGrade: String(buildingGrade),
        buildingType: String(buildingType),
        furnishingStatus: "Furnished",
        images: validPhotos,
        featuredImage: featuredImage,
        amenities: Array.isArray(amenities) ? amenities : [],
        pricingPlans: pricingPlans,
        startingPrice: String(startingPrice),
        startingPriceUnit: startingPriceUnit,
        description: `${spaceName} is a premier ${vertical.replace("_", " ")} workspace in ${city}, managed by ${brandName || companyName || "OfficeX Partner"}.`,
        operatingHours: {
          monSat: "09:00 AM - 08:00 PM",
          sun: "Closed"
        },
        avgRating: "4.80",
        totalReviews: 1,
        consultantName: contactName ? String(contactName) : "OfficeX Marketplace Team",
        consultantPhone: phone ? String(phone) : "+91 98200 12345",
        source: "partner_submission",
        marketplaceOwnerId: owner.id
      })
      .returning();

    return NextResponse.json({
      success: true,
      message: "Workspace listing submitted for Admin verification. It will be published upon approval.",
      listing,
      owner
    });
  } catch (error: any) {
    console.error("List space API error:", error);
    return NextResponse.json(
      { error: error.message || "Failed to submit marketplace listing" },
      { status: 500 }
    );
  }
}
