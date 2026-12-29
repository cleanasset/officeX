import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { marketplaceListings, marketplaceOwners } from "@/db/marketplace-schema";
import { eq, and, ne } from "drizzle-orm";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { validateCsrf } from "@/lib/csrf";
import {
  cleanImageUrl,
  sanitizeText,
  sanitizeListing,
  getMasterListingBySlug,
  getSimilarMasterListings,
} from "@/lib/marketplace-master";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    if (!slug) {
      return NextResponse.json({ error: "Slug is required" }, { status: 400 });
    }

    // 1. Check PostgreSQL database first (for host/partner submitted spaces)
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(slug);
    
    let dbListing: any = null;
    try {
      if (isUuid) {
        const results = await db
          .select()
          .from(marketplaceListings)
          .where(eq(marketplaceListings.id, slug))
          .limit(1);
        dbListing = results[0];
      } else {
        const results = await db
          .select()
          .from(marketplaceListings)
          .where(eq(marketplaceListings.slug, slug))
          .limit(1);
        dbListing = results[0];
      }
    } catch (dbErr) {
      // Continue to master dataset fallback if DB is empty or unreachable
      console.warn("DB query for listing failed, falling back to master dataset:", dbErr);
    }

    // 2. If found in DB, return DB listing and similar
    if (dbListing) {
      let similar: any[] = [];
      try {
        similar = await db
          .select()
          .from(marketplaceListings)
          .where(
            and(
              eq(marketplaceListings.city, dbListing.city),
              eq(marketplaceListings.vertical, dbListing.vertical),
              ne(marketplaceListings.id, dbListing.id),
              eq(marketplaceListings.status, "active")
            )
          )
          .limit(4);
      } catch {
        // Ignore DB error for similar
      }

      // If DB has fewer than 4 similar listings, backfill from authentic master dataset
      if (similar.length < 4) {
        const extraSimilar = getSimilarMasterListings(
          dbListing.city,
          dbListing.vertical,
          dbListing.id,
          4 - similar.length
        );
        similar = [...similar, ...extraSimilar];
      }

      const stripPrivatePlans = (item: any) => {
        if (!item?.pricingPlans || typeof item.pricingPlans !== "object") return item;
        const { complianceDocs: _hiddenDocs, moderation: _hiddenMod, ...publicPlans } = item.pricingPlans;
        return { ...item, pricingPlans: publicPlans };
      };

      return NextResponse.json({
        listing: stripPrivatePlans(sanitizeListing(dbListing)),
        similar: similar.map((s) => stripPrivatePlans(sanitizeListing(s))),
      });
    }

    // 3. Fallback: Lookup in 6,767 verified OfficeX master workspaces
    const masterListing = getMasterListingBySlug(slug);
    if (!masterListing) {
      return NextResponse.json({ error: "Listing not found" }, { status: 404 });
    }

    // Fetch up to 4 similar listings from the master dataset
    const similarMaster = getSimilarMasterListings(
      masterListing.city,
      masterListing.vertical,
      masterListing.id,
      4
    );

    return NextResponse.json({
      listing: sanitizeListing(masterListing),
      similar: similarMaster.map(sanitizeListing),
    });
  } catch (error: any) {
    console.error("Error fetching listing details:", error);
    return NextResponse.json(
      { error: "Failed to fetch listing", details: error.message },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed." }, { status: 403 });
    }
    if (!isAuthenticated(request)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const auth = getAuthContext(request);
    const { slug } = await params;
    if (!slug) {
      return NextResponse.json({ error: "Slug is required" }, { status: 400 });
    }

    const body = await request.json();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(slug);

    let existing: any = null;
    if (isUuid) {
      const rows = await db.select().from(marketplaceListings).where(eq(marketplaceListings.id, slug)).limit(1);
      existing = rows[0];
    } else {
      const rows = await db.select().from(marketplaceListings).where(eq(marketplaceListings.slug, slug)).limit(1);
      existing = rows[0];
    }

    if (!existing) {
      return NextResponse.json({ error: "Listing not found" }, { status: 404 });
    }

    if (!auth.isSuperAdmin) {
      if (!existing.marketplaceOwnerId) {
        return NextResponse.json({ error: "Forbidden: Only Super Admin can edit catalog listings." }, { status: 403 });
      }
      const [ownerRow] = await db
        .select({ userId: marketplaceOwners.userId, email: marketplaceOwners.email })
        .from(marketplaceOwners)
        .where(eq(marketplaceOwners.id, existing.marketplaceOwnerId))
        .limit(1);
      const emailMatch = Boolean(
        ownerRow?.email && auth.userEmail && ownerRow.email.trim().toLowerCase() === auth.userEmail.trim().toLowerCase()
      );
      const userIdMatch = Boolean(ownerRow?.userId && auth.userId && ownerRow.userId === auth.userId);
      if (!ownerRow || (!emailMatch && !userIdMatch)) {
        return NextResponse.json({ error: "Forbidden: You do not own this marketplace listing." }, { status: 403 });
      }
    }

    const updateFields: any = {
      updatedAt: new Date()
    };

    if (body.status !== undefined) {
      const reqStatus = String(body.status);
      if (!auth.isSuperAdmin && reqStatus === "active") {
        updateFields.status = "resubmitted";
      } else {
        updateFields.status = reqStatus;
      }
    }
    if (body.name !== undefined) updateFields.name = String(body.name);
    if (body.description !== undefined) updateFields.description = String(body.description);
    if (body.startingPrice !== undefined) updateFields.startingPrice = String(body.startingPrice);
    if (body.startingPriceUnit !== undefined) updateFields.startingPriceUnit = String(body.startingPriceUnit);
    if (body.totalSeats !== undefined) updateFields.totalSeats = Number(body.totalSeats);
    if (body.totalAreaSqft !== undefined) updateFields.totalAreaSqft = Number(body.totalAreaSqft);
    if (body.furnishingStatus !== undefined) updateFields.furnishingStatus = String(body.furnishingStatus).trim();
    if (body.buildingGrade !== undefined) updateFields.buildingGrade = String(body.buildingGrade).trim();
    if (body.locality !== undefined) updateFields.locality = String(body.locality).trim();
    if (body.fullAddress !== undefined) updateFields.fullAddress = String(body.fullAddress).trim();
    if (body.pincode !== undefined) updateFields.pincode = String(body.pincode).trim();
    if (body.pricingPlans !== undefined) {
      updateFields.pricingPlans = {
        ...((existing.pricingPlans as any) || {}),
        ...(body.pricingPlans || {}),
      };
    }
    if (body.allowBrokers !== undefined) {
      updateFields.pricingPlans = {
        ...((updateFields.pricingPlans || existing.pricingPlans || {}) as any),
        allowBrokers: Boolean(body.allowBrokers),
      };
    }
    if (body.amenities !== undefined && Array.isArray(body.amenities)) updateFields.amenities = body.amenities;
    if (body.images !== undefined && Array.isArray(body.images)) {
      updateFields.images = body.images;
      if (body.images.length > 0) updateFields.featuredImage = body.images[0];
    }

    // Handle Host Resubmission of updated files/documents
    if (body.action === "resubmit" || body.status === "resubmitted") {
      updateFields.status = "resubmitted";
      const currentPlans = (existing.pricingPlans as any) || {};
      const currentMod = currentPlans.moderation || {};
      const nextBatch = (Number(currentMod.batchVersion) || 1) + 1;
      const history = Array.isArray(currentMod.history) ? [...currentMod.history] : [];

      history.push({
        action: "resubmitted",
        batchVersion: nextBatch,
        timestamp: new Date().toISOString(),
        note: body.hostRemarks || body.hostNotes || `Host resubmitted Batch v${nextBatch} with updated files and requested documents`,
        submittedDocs: body.submittedDocs || [],
        by: "host"
      });

      updateFields.pricingPlans = {
        ...(updateFields.pricingPlans || currentPlans),
        moderation: {
          ...currentMod,
          status: "resubmitted",
          batchVersion: nextBatch,
          lastResubmittedAt: new Date().toISOString(),
          hostRemarks: body.hostRemarks || body.hostNotes || null,
          submittedDocs: body.submittedDocs || currentMod.submittedDocs || [],
          history
        }
      };
    }

    let updated;
    if (isUuid) {
      [updated] = await db
        .update(marketplaceListings)
        .set(updateFields)
        .where(eq(marketplaceListings.id, slug))
        .returning();
    } else {
      [updated] = await db
        .update(marketplaceListings)
        .set(updateFields)
        .where(eq(marketplaceListings.slug, slug))
        .returning();
    }

    if (!updated) {
      return NextResponse.json({ error: "Listing not found or could not be updated" }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      message: "Listing updated successfully",
      listing: updated
    });
  } catch (error: any) {
    console.error("Error updating listing:", error);
    return NextResponse.json(
      { error: "Failed to update listing", details: error.message },
      { status: 500 }
    );
  }
}
