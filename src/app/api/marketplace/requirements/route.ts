import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  marketplaceListings,
  marketplaceRequirements,
} from "@/db/marketplace-schema";
import { and, desc, eq, ilike, or } from "drizzle-orm";
import { validateCsrf } from "@/lib/csrf";
import { checkRateLimit, getClientIp } from "@/lib/rate-limiter";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolveMarketplaceDbUserId } from "@/lib/marketplace-auth";
import { getMasterListings } from "@/lib/marketplace-master";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest) {
  try {
    if (!isAuthenticated(request)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(request);
    const { searchParams } = new URL(request.url);
    const city = searchParams.get("city");
    const limit = Math.min(100, Math.max(1, Number(searchParams.get("limit")) || 50));

    const isAdmin = auth.role === "super_admin" || auth.isSuperAdmin;
    const filters: any[] = [];

    if (!isAdmin) {
      const accessConds: any[] = [];
      if (auth.userId && UUID_RE.test(auth.userId)) {
        accessConds.push(eq(marketplaceRequirements.userId, auth.userId));
      }
      if (auth.userEmail) {
        accessConds.push(eq(marketplaceRequirements.email, auth.userEmail.trim().toLowerCase()));
      }
      if (accessConds.length === 0) {
        return NextResponse.json({ success: true, requirements: [] });
      }
      filters.push(accessConds.length === 1 ? accessConds[0] : or(...accessConds));
    }

    if (city && city !== "all") {
      filters.push(ilike(marketplaceRequirements.targetCity, `%${city.trim()}%`));
    }

    const requirements = await db
      .select()
      .from(marketplaceRequirements)
      .where(filters.length > 0 ? and(...filters) : undefined)
      .orderBy(desc(marketplaceRequirements.createdAt))
      .limit(limit);

    return NextResponse.json({ success: true, requirements });
  } catch (error) {
    console.error("Marketplace requirements GET error:", error);
    return NextResponse.json({ error: "Failed to fetch requirements" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed." }, { status: 403 });
    }
    const rl = checkRateLimit(`mp_req_${getClientIp(request)}`, 12, 60);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: `Too many submissions. Wait ${rl.retryAfterSeconds}s.` },
        { status: 429 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const companyName = String(body.companyName || "").trim();
    const targetCity = String(body.targetCity || "").trim();
    const contactPerson = String(body.contactPerson || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const phone = String(body.phone || "").trim();

    if (!companyName || !targetCity) {
      return NextResponse.json(
        { error: "companyName and targetCity are required." },
        { status: 400 }
      );
    }

    const seatsRequired = Math.max(1, Math.round(Number(body.seatsRequired) || 10));
    const areaSqft = body.areaSqft ? Math.max(0, Math.round(Number(body.areaSqft) || 0)) || null : null;
    const cabins = body.cabins ? Math.max(0, Math.round(Number(body.cabins) || 0)) : null;
    const meetingRooms = body.meetingRooms ? Math.max(0, Math.round(Number(body.meetingRooms) || 0)) : null;
    const workspaceType = body.workspaceType ? String(body.workspaceType).trim() : null;
    const microMarket = body.microMarket ? String(body.microMarket).trim() : null;
    const fmRequirements = Array.isArray(body.fmRequirements)
      ? body.fmRequirements.map((x: unknown) => String(x).trim()).filter(Boolean)
      : [];

    // Compute real matched listings from DB + Master Catalog
    const dbMatches = await db
      .select({
        id: marketplaceListings.id,
        slug: marketplaceListings.slug,
        name: marketplaceListings.name,
        brandName: marketplaceListings.brandName,
        vertical: marketplaceListings.vertical,
        city: marketplaceListings.city,
        locality: marketplaceListings.locality,
        startingPrice: marketplaceListings.startingPrice,
        totalSeats: marketplaceListings.totalSeats,
        totalAreaSqft: marketplaceListings.totalAreaSqft,
        featuredImage: marketplaceListings.featuredImage,
      })
      .from(marketplaceListings)
      .where(
        and(
          eq(marketplaceListings.status, "active"),
          ilike(marketplaceListings.city, `%${targetCity}%`)
        )
      )
      .orderBy(desc(marketplaceListings.createdAt))
      .limit(20);

    const cityLower = targetCity.toLowerCase();
    const mmLower = (microMarket || "").toLowerCase();
    const wtLower = (workspaceType || "").toLowerCase();

    const masterMatches = getMasterListings()
      .filter((m: any) => {
        const c = String(m.city || "").toLowerCase();
        if (!c.includes(cityLower) && !cityLower.includes(c)) return false;
        if (mmLower) {
          const loc = `${m.locality || ""} ${m.microMarket || ""} ${m.fullAddress || ""}`.toLowerCase();
          if (!loc.includes(mmLower)) return false;
        }
        if (wtLower && wtLower.includes("co-working") && m.vertical !== "coworking") return false;
        if (wtLower && wtLower.includes("managed") && m.vertical !== "managed_office") return false;
        if (wtLower && wtLower.includes("bare") && m.vertical !== "commercial") return false;
        return true;
      })
      .slice(0, 12)
      .map((m: any) => ({
        id: m.id,
        slug: m.slug,
        name: m.name,
        brandName: m.brandName,
        vertical: m.vertical,
        city: m.city,
        locality: m.locality || m.microMarket || "",
        startingPrice: m.startingPrice,
        totalSeats: m.totalSeats,
        totalAreaSqft: m.totalAreaSqft,
        featuredImage: m.featuredImage,
      }));

    const seenSlugs = new Set<string>();
    const combinedMatches: any[] = [];
    for (const item of [...dbMatches, ...masterMatches]) {
      const key = String(item.slug || item.id);
      if (!seenSlugs.has(key)) {
        seenSlugs.add(key);
        combinedMatches.push(item);
      }
    }

    const auth = isAuthenticated(request) ? getAuthContext(request) : null;
    const callerUserId = await resolveMarketplaceDbUserId(auth);

    const [created] = await db
      .insert(marketplaceRequirements)
      .values({
        userId: callerUserId,
        companyName,
        legalEntity: body.legalEntity ? String(body.legalEntity).trim() : null,
        industry: body.industry ? String(body.industry).trim() : null,
        gstin: body.gstin ? String(body.gstin).trim().toUpperCase() : null,
        contactPerson: contactPerson || null,
        email: email || (auth?.userEmail ? auth.userEmail.toLowerCase() : null),
        phone: phone || null,
        targetCity,
        microMarket,
        workspaceType,
        seatsRequired,
        areaSqft,
        cabins,
        meetingRooms,
        monthlyBudget: body.monthlyBudget ? String(body.monthlyBudget).trim() : null,
        targetMoveIn: body.targetMoveIn ? String(body.targetMoveIn).trim() : null,
        leaseTermYears: body.leaseTermYears ? String(body.leaseTermYears).trim() : null,
        fmRequirements,
        matchedCount: combinedMatches.length,
        status: "submitted",
      })
      .returning();

    return NextResponse.json(
      {
        success: true,
        requirement: created,
        matchedCount: combinedMatches.length,
        matches: combinedMatches.slice(0, 8),
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("Marketplace requirements POST error:", error);
    return NextResponse.json({ error: "Failed to save enterprise requirement." }, { status: 500 });
  }
}
