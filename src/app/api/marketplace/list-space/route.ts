import { NextResponse } from "next/server";
import { db } from "@/db";
import { marketplaceListings, marketplaceOwners } from "@/db/marketplace-schema";
import { eq } from "drizzle-orm";
import { validateCsrf } from "@/lib/csrf";
import { checkRateLimit, getClientIp } from "@/lib/rate-limiter";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolveMarketplaceDbUserId } from "@/lib/marketplace-auth";
import { validateLaunchCityPincode } from "@/lib/marketplace-pincode";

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
    if (!isAuthenticated(req)) {
      return NextResponse.json(
        { error: "Authentication required. Please sign in to list your property." },
        { status: 401 }
      );
    }
    const auth = getAuthContext(req);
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
      furnishingStatus,
      latitude,
      longitude,
      nearestMetro,
      metroDistance,
      floorNumber,
      totalFloors,
      carpetAreaSqft,
      powerBackupKva,
      parkingSlots,
      camPerSqft,
      escalationPct,
      availableFrom,
      ocAvailable,
      fireNocAvailable,
      allowBrokers = true,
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
      photos = [],
      ownershipDoc = null
    } = body;

    const verifiedEmail = auth.userEmail ? auth.userEmail.trim().toLowerCase() : "";
    const rawEmail = email ? String(email).trim().toLowerCase() : "";
    const cleanEmail = auth.isSuperAdmin ? (rawEmail || verifiedEmail) : (verifiedEmail || rawEmail);
    if (!spaceName || !city || !contactName || !cleanEmail || !phone) {
      return NextResponse.json(
        { error: "Missing required fields: spaceName, city, contactName, email, and phone are mandatory." },
        { status: 400 }
      );
    }

    const pinCheck = validateLaunchCityPincode(String(city), String(pincode || ""));
    if (!pinCheck.valid) {
      return NextResponse.json(
        { error: pinCheck.error || "Invalid city/pincode combination for active NCR launch markets." },
        { status: 400 }
      );
    }

    const docDataUrl = typeof ownershipDoc?.dataUrl === "string" ? ownershipDoc.dataUrl.trim() : "";
    const docFileName = typeof ownershipDoc?.fileName === "string" ? ownershipDoc.fileName.trim().slice(0, 180) : "";
    const docMimeType = typeof ownershipDoc?.mimeType === "string" ? ownershipDoc.mimeType.trim() : "";
    const docType = typeof ownershipDoc?.docType === "string" ? ownershipDoc.docType.trim() : "ownership_deed";
    if (!docDataUrl || !docDataUrl.startsWith("data:") || !docFileName) {
      return NextResponse.json(
        {
          error:
            operatorType === "commercial_landlord"
              ? "Ownership Proof document is required before submitting a listing."
              : "Landlord Sub-Lease Authorization / NOC document is required before submitting a listing.",
        },
        { status: 400 }
      );
    }
    const allowedDocMimes = ["application/pdf", "image/png", "image/jpeg", "image/webp"];
    if (!allowedDocMimes.includes(docMimeType)) {
      return NextResponse.json(
        { error: "Unsupported verification document format. Upload PDF, PNG, JPG, or WebP." },
        { status: 400 }
      );
    }
    if (docDataUrl.length > 3 * 1024 * 1024) {
      return NextResponse.json(
        { error: "Verification document is too large (max 2 MB)." },
        { status: 400 }
      );
    }

    // 1. Find or create MARKETPLACE OWNER bound to the signed-in user's verified account
    const cleanPhone = String(phone).trim();
    const validUserId = await resolveMarketplaceDbUserId(auth);

    let owner = await db
      .select()
      .from(marketplaceOwners)
      .where(eq(marketplaceOwners.email, cleanEmail))
      .limit(1)
      .then((rows) => rows[0]);

    if (!owner) {
      const [newOwner] = await db
        .insert(marketplaceOwners)
        .values({
          userId: validUserId,
          companyName: companyName ? String(companyName).trim() : brandName ? String(brandName).trim() : String(contactName).trim(),
          contactName: String(contactName).trim(),
          email: cleanEmail,
          phone: cleanPhone,
          roleType: "MARKETPLACE_OWNER",
          operatorType: String(operatorType),
          status: "active",
          verified: false
        })
        .returning();
      owner = newOwner;
    } else if (validUserId && !owner.userId) {
      const [linked] = await db
        .update(marketplaceOwners)
        .set({ userId: validUserId, updatedAt: new Date() })
        .where(eq(marketplaceOwners.id, owner.id))
        .returning();
      if (linked) owner = linked;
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

    // Pricing plans mapping (strictly keep only prices relevant to chosen vertical — no fake defaults)
    const pricingPlans: any = {};
    const isCommercialVert = ["commercial", "full_building", "retail", "warehouse"].includes(vertical);
    if (isCommercialVert) {
      if (rentPerSqft && Number(rentPerSqft) > 0) pricingPlans.rentPerSqft = Number(rentPerSqft);
    } else if (vertical === "managed_office") {
      if (managedOfficeMonthly && Number(managedOfficeMonthly) > 0) pricingPlans.managedOfficeMonthly = Number(managedOfficeMonthly);
    } else {
      if (hotDeskMonthly && Number(hotDeskMonthly) > 0) pricingPlans.hotDeskMonthly = Number(hotDeskMonthly);
      if (dedicatedDeskMonthly && Number(dedicatedDeskMonthly) > 0) pricingPlans.dedicatedDeskMonthly = Number(dedicatedDeskMonthly);
      if (privateCabinMonthly && Number(privateCabinMonthly) > 0) pricingPlans.privateCabinMonthly = Number(privateCabinMonthly);
      if (managedOfficeMonthly && Number(managedOfficeMonthly) > 0) pricingPlans.managedOfficeMonthly = Number(managedOfficeMonthly);
      if (virtualOfficeMonthly && Number(virtualOfficeMonthly) > 0) pricingPlans.virtualOfficeMonthly = Number(virtualOfficeMonthly);
      if (dayPassPrice && Number(dayPassPrice) > 0) pricingPlans.dayPassPrice = Number(dayPassPrice);
      if (meetingRoomHourly && Number(meetingRoomHourly) > 0) pricingPlans.meetingRoomHourly = Number(meetingRoomHourly);
      if (rentPerSqft && Number(rentPerSqft) > 0) pricingPlans.rentPerSqft = Number(rentPerSqft);
    }
    if (depositMonths && Number(depositMonths) > 0) pricingPlans.depositMonths = Number(depositMonths);
    if (lockInMonths && Number(lockInMonths) > 0) pricingPlans.lockInMonths = Number(lockInMonths);

    // Starting price determination — require a real owner-entered price (zero fabricated fallbacks)
    let startingPrice = 0;
    let startingPriceUnit = "per_seat_month";

    if (vertical === "coworking") {
      startingPrice = pricingPlans.dedicatedDeskMonthly || pricingPlans.hotDeskMonthly || pricingPlans.privateCabinMonthly || 0;
      startingPriceUnit = "per_seat_month";
    } else if (vertical === "virtual_office") {
      startingPrice = pricingPlans.virtualOfficeMonthly || 0;
      startingPriceUnit = "per_month";
    } else if (vertical === "managed_office") {
      startingPrice = pricingPlans.managedOfficeMonthly || 0;
      startingPriceUnit = "per_seat_month";
    } else if (isCommercialVert) {
      startingPrice = pricingPlans.rentPerSqft || 0;
      startingPriceUnit = "per_sqft_month";
    } else if (vertical === "meeting_room") {
      startingPrice = pricingPlans.meetingRoomHourly || 0;
      startingPriceUnit = "per_hour";
    } else if (vertical === "day_pass") {
      startingPrice = pricingPlans.dayPassPrice || 0;
      startingPriceUnit = "per_day";
    }

    if (!startingPrice || startingPrice <= 0) {
      return NextResponse.json(
        { error: "Please enter a valid price greater than 0 for your selected space type before submitting." },
        { status: 400 }
      );
    }

    // Filter valid photos (exclude mock unsplash URLs if user passed empty)
    const validPhotos = Array.isArray(photos) ? photos.filter((p: string) => typeof p === "string" && p.trim().length > 0) : [];
    const featuredImage = validPhotos[0] || null;

    // Attach documented property & commercial terms (S02-02 / S01-03)
    pricingPlans.specs = {
      floorNumber: floorNumber ? String(floorNumber).trim() : null,
      totalFloors: totalFloors ? Number(totalFloors) : null,
      carpetAreaSqft: carpetAreaSqft ? Number(carpetAreaSqft) : null,
      powerBackupKva: powerBackupKva ? Number(powerBackupKva) : null,
      parkingSlots: parkingSlots ? Number(parkingSlots) : null,
      camPerSqft: camPerSqft ? Number(camPerSqft) : null,
      escalationPct: escalationPct !== undefined && escalationPct !== "" ? Number(escalationPct) : null,
      availableFrom: availableFrom ? String(availableFrom).trim() : null,
      ocAvailable: Boolean(ocAvailable),
      fireNocAvailable: Boolean(fireNocAvailable),
    };

    // Attach host role & private compliance proof metadata
    pricingPlans.allowBrokers = allowBrokers !== false;
    pricingPlans.ownerType = String(operatorType);
    pricingPlans.complianceDocs = {
      ownershipDoc: {
        docType,
        fileName: docFileName,
        mimeType: docMimeType,
        dataUrl: docDataUrl,
        uploadedAt: new Date().toISOString(),
        verifiedByAdmin: false,
      },
    };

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
        latitude: latitude !== undefined && latitude !== null && String(latitude).trim() !== "" ? String(latitude).trim() : null,
        longitude: longitude !== undefined && longitude !== null && String(longitude).trim() !== "" ? String(longitude).trim() : null,
        nearestMetro: nearestMetro ? String(nearestMetro).trim() : null,
        metroDistance: metroDistance ? String(metroDistance).trim() : null,
        totalAreaSqft: totalAreaSqft ? Number(totalAreaSqft) : null,
        totalSeats: totalSeats ? Number(totalSeats) : null,
        buildingGrade: String(buildingGrade),
        buildingType: String(buildingType),
        furnishingStatus: furnishingStatus
          ? String(furnishingStatus).trim()
          : ["commercial", "full_building", "retail", "warehouse"].includes(String(vertical))
          ? "Warm Shell"
          : "Fully Furnished",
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
        avgRating: "0.00",
        totalReviews: 0,
        consultantName: contactName ? String(contactName) : "Property Host",
        consultantPhone: cleanPhone,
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
