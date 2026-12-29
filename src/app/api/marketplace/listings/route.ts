import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { marketplaceListings, marketplaceOwners } from "@/db/marketplace-schema";
import { and, eq, ilike, or, gte, lte, desc, asc, sql, inArray } from "drizzle-orm";
import { getMasterListings, cleanImageUrl, sanitizeText } from "@/lib/marketplace-master";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { readPlatformKv } from "@/lib/org-kv-store";
import {
  getActiveLaunchCities,
  isLaunchCityActive,
  getActiveCityMatchTerms,
} from "@/lib/marketplace-cities-server";

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const city = searchParams.get("city");
    const vertical = searchParams.get("vertical");
    const q = searchParams.get("q") || searchParams.get("query");
    const locality = searchParams.get("locality");
    const minPrice = searchParams.get("minPrice") ? Number(searchParams.get("minPrice")) : null;
    const maxPrice = searchParams.get("maxPrice") ? Number(searchParams.get("maxPrice")) : null;
    const minArea = searchParams.get("minArea") ? Number(searchParams.get("minArea")) : null;
    const maxArea = searchParams.get("maxArea") ? Number(searchParams.get("maxArea")) : null;
    const brand = searchParams.get("brand");
    const grade = searchParams.get("grade");
    const sort = searchParams.get("sort") || "popular"; // popular | price_asc | price_desc | rating
    const page = Math.max(1, Number(searchParams.get("page")) || 1);
    const limit = Math.min(250, Math.max(1, Number(searchParams.get("limit")) || 20));
    const offset = (page - 1) * limit;

    const statusParam = searchParams.get("status");
    const scopeParam = searchParams.get("scope");
    const ownerId = searchParams.get("ownerId") || searchParams.get("marketplaceOwnerId");

    // Host dashboard mode: return ONLY listings owned by the signed-in host (or all for Super Admin)
    if (scopeParam === "mine") {
      if (!isAuthenticated(request)) {
        return NextResponse.json({ error: "Authentication required" }, { status: 401 });
      }
      const auth = getAuthContext(request);
      if (auth.isSuperAdmin) {
        const rows = await db
          .select()
          .from(marketplaceListings)
          .orderBy(desc(marketplaceListings.createdAt))
          .limit(limit)
          .offset(offset);
        return NextResponse.json({
          listings: rows,
          pagination: { total: rows.length, page, limit, totalPages: 1 },
        });
      }

      const ownerConds = [];
      if (auth.userId && /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(auth.userId)) {
        ownerConds.push(eq(marketplaceOwners.userId, auth.userId));
      }
      if (auth.userEmail) {
        ownerConds.push(eq(marketplaceOwners.email, auth.userEmail.trim().toLowerCase()));
      }
      const owners = ownerConds.length
        ? await db.select({ id: marketplaceOwners.id }).from(marketplaceOwners).where(ownerConds.length === 1 ? ownerConds[0] : or(...ownerConds))
        : [];
      const myOwnerIds = owners.map((o) => o.id);
      if (myOwnerIds.length === 0) {
        return NextResponse.json({
          listings: [],
          pagination: { total: 0, page, limit, totalPages: 1 },
        });
      }
      const myRows = await db
        .select()
        .from(marketplaceListings)
        .where(inArray(marketplaceListings.marketplaceOwnerId, myOwnerIds))
        .orderBy(desc(marketplaceListings.createdAt))
        .limit(limit)
        .offset(offset);
      return NextResponse.json({
        listings: myRows,
        pagination: { total: myRows.length, page, limit, totalPages: 1 },
      });
    }

    const isPublicCatalogQuery =
      scopeParam !== "mine" &&
      !ownerId &&
      (!statusParam || statusParam.toLowerCase() === "active");

    const activeLaunchCities = isPublicCatalogQuery ? await getActiveLaunchCities() : [];
    const activeMatchTerms = isPublicCatalogQuery ? getActiveCityMatchTerms(activeLaunchCities) : [];

    // Public search strictly locks out inactive / non-launched cities
    if (isPublicCatalogQuery && city && city.toLowerCase() !== "all") {
      if (!isLaunchCityActive(city, activeLaunchCities)) {
        return NextResponse.json({
          listings: [],
          cityActive: false,
          activeCities: activeLaunchCities,
          pagination: { total: 0, page, limit, totalPages: 1 },
        });
      }
    }

    let dbListings: any[] = [];
    let dbTotal = 0;

    // 1. Try querying PostgreSQL database
    try {
      const conditions: any[] = [];

      // Status Filter:
      if (statusParam && statusParam.toLowerCase() !== "all") {
        conditions.push(eq(marketplaceListings.status, statusParam));
      } else if (!statusParam) {
        // Public search strictly only shows approved 'active' spaces
        conditions.push(eq(marketplaceListings.status, "active"));
      }
      // If statusParam === "all", do not filter by status (allows Admin and Host Console to fetch all)

      if (ownerId) {
        conditions.push(eq(marketplaceListings.marketplaceOwnerId, ownerId));
      }

      if (city && city.toLowerCase() !== "all") {
        const c = city.trim().toLowerCase();
        if (c === "delhi ncr" || c === "ncr") {
          conditions.push(
            or(
              ilike(marketplaceListings.city, "%Delhi%"),
              ilike(marketplaceListings.city, "%Gurgaon%"),
              ilike(marketplaceListings.city, "%Gurugram%"),
              ilike(marketplaceListings.city, "%Noida%"),
              ilike(marketplaceListings.city, "%Faridabad%"),
              ilike(marketplaceListings.city, "%Ghaziabad%")
            )
          );
        } else if (c === "gurgaon" || c === "gurugram") {
          conditions.push(
            or(
              ilike(marketplaceListings.city, "%Gurgaon%"),
              ilike(marketplaceListings.city, "%Gurugram%")
            )
          );
        } else if (c === "noida" || c === "greater noida") {
          conditions.push(ilike(marketplaceListings.city, "%Noida%"));
        } else if (c === "faridabad") {
          conditions.push(ilike(marketplaceListings.city, "%Faridabad%"));
        } else {
          // Only reached for Admin/Host queries or Admin-activated launch cities
          conditions.push(
            or(
              ilike(marketplaceListings.city, `%${city.trim()}%`),
              ilike(marketplaceListings.locality, `%${city.trim()}%`),
              ilike(marketplaceListings.microMarket, `%${city.trim()}%`),
              ilike(marketplaceListings.fullAddress, `%${city.trim()}%`)
            )
          );
        }
      } else if (isPublicCatalogQuery && activeMatchTerms.length > 0) {
        // When public search omits city or queries "all", restrict DB rows strictly to active launch cities
        conditions.push(
          or(...activeMatchTerms.map((term) => ilike(marketplaceListings.city, `%${term}%`)))
        );
      }

      if (vertical && vertical.toLowerCase() !== "all") {
        const v = vertical.trim().toLowerCase();
        if (v === "daypass" || v === "day_pass") {
          conditions.push(eq(marketplaceListings.vertical, "day_pass"));
        } else if (v === "meeting" || v === "meeting_room" || v === "training" || v === "event") {
          conditions.push(eq(marketplaceListings.vertical, "meeting_room"));
        } else if (v === "virtual" || v === "virtual_office") {
          conditions.push(eq(marketplaceListings.vertical, "virtual_office"));
        } else if (v === "managed" || v === "managed_office") {
          conditions.push(eq(marketplaceListings.vertical, "managed_office"));
        } else if (v === "commercial" || v === "industry" || v === "campus") {
          conditions.push(eq(marketplaceListings.vertical, "commercial"));
        } else if (v === "coworking" || v === "cabins" || v === "office" || v === "private_cabin" || v === "dedicated_desk") {
          conditions.push(eq(marketplaceListings.vertical, "coworking"));
        } else {
          conditions.push(eq(marketplaceListings.vertical, v));
        }
      }

      if (brand && brand.toLowerCase() !== "all" && brand.toLowerCase() !== "all operators") {
        conditions.push(
          or(
            ilike(marketplaceListings.brandName, `%${brand.trim()}%`),
            ilike(marketplaceListings.name, `%${brand.trim()}%`)
          )
        );
      }

      if (locality) {
        conditions.push(
          or(
            ilike(marketplaceListings.locality, `%${locality.trim()}%`),
            ilike(marketplaceListings.microMarket, `%${locality.trim()}%`)
          )
        );
      }

      if (grade && grade.toLowerCase() !== "all") {
        conditions.push(ilike(marketplaceListings.buildingGrade, `%${grade.trim()}%`));
      }

      if (minPrice != null && !isNaN(minPrice)) {
        conditions.push(gte(marketplaceListings.startingPrice, String(minPrice)));
      }

      if (maxPrice != null && !isNaN(maxPrice)) {
        conditions.push(lte(marketplaceListings.startingPrice, String(maxPrice)));
      }

      if (minArea != null && !isNaN(minArea)) {
        conditions.push(gte(marketplaceListings.totalAreaSqft, minArea));
      }

      if (maxArea != null && !isNaN(maxArea)) {
        conditions.push(lte(marketplaceListings.totalAreaSqft, maxArea));
      }

      if (q && q.trim()) {
        const term = `%${q.trim()}%`;
        conditions.push(
          or(
            ilike(marketplaceListings.name, term),
            ilike(marketplaceListings.brandName, term),
            ilike(marketplaceListings.locality, term),
            ilike(marketplaceListings.microMarket, term),
            ilike(marketplaceListings.city, term),
            ilike(marketplaceListings.fullAddress, term)
          )
        );
      }

      const whereClause = and(...conditions);

      const listingPriority = sql`CASE 
        WHEN ${marketplaceListings.featuredImage} IS NOT NULL AND ${marketplaceListings.featuredImage} != '' THEN 1
        WHEN ${marketplaceListings.images} IS NOT NULL AND jsonb_array_length(${marketplaceListings.images}) >= 2 THEN 2
        ELSE 3
      END`;

      let orderByClause: any[] = [
        asc(listingPriority),
        desc(marketplaceListings.totalReviews),
        desc(marketplaceListings.avgRating)
      ];

      if (sort === "price_asc") {
        orderByClause = [asc(marketplaceListings.startingPrice)];
      } else if (sort === "price_desc") {
        orderByClause = [desc(marketplaceListings.startingPrice)];
      } else if (sort === "rating") {
        orderByClause = [desc(marketplaceListings.avgRating), desc(marketplaceListings.totalReviews)];
      }

      const [listings, countResult] = await Promise.all([
        db
          .select()
          .from(marketplaceListings)
          .where(whereClause)
          .orderBy(...orderByClause)
          .limit(limit)
          .offset(offset),
        db
          .select({ count: sql<number>`count(*)` })
          .from(marketplaceListings)
          .where(whereClause)
      ]);

      dbListings = listings.map((l: any) => ({
        ...l,
        name: sanitizeText(l.name),
        brandName: sanitizeText(l.brandName),
        description: sanitizeText(l.description),
        featuredImage: cleanImageUrl(l.featuredImage),
        images: Array.isArray(l.images) && l.images.length > 0
          ? l.images.map(cleanImageUrl)
          : [cleanImageUrl(l.featuredImage)],
      }));
      dbTotal = Number(countResult[0]?.count || 0);
    } catch {
      // Database unavailable or empty, continue to master dataset fallback
    }

    // If specific non-active status is queried (e.g. pending_review, changes_requested), or ownerId is specified,
    // this is strictly for Admin Moderation or Host Operator Console. Return only database records.
    if ((statusParam && statusParam !== "active") || ownerId) {
      return NextResponse.json({
        listings: dbListings,
        pagination: {
          total: dbTotal,
          page,
          limit,
          totalPages: Math.ceil(dbTotal / limit) || 1
        }
      });
    }

    // 2. Query authentic commercial properties from master catalogue (6,767 listings)
    const all = getMasterListings();
    let hiddenSet = new Set<string>();
    try {
      const mpSettings = await readPlatformKv<{ hiddenMasterIds?: string[] }>("marketplace_settings_v1", {});
      if (Array.isArray(mpSettings?.hiddenMasterIds)) {
        hiddenSet = new Set(mpSettings.hiddenMasterIds.map((x: string) => String(x).trim().toLowerCase()).filter(Boolean));
      }
    } catch {}
    let filtered = hiddenSet.size > 0
      ? all.filter((p) => !hiddenSet.has(String(p.slug || p.id || "").toLowerCase()))
      : all;

    // City Filter: Properties ONLY for currently active launch cities
    if (city && city.toLowerCase() !== "all") {
      const c = city.trim().toLowerCase();
      if (!isLaunchCityActive(city, activeLaunchCities)) {
        filtered = [];
      } else if (c === "delhi ncr" || c === "ncr" || c === "delhi") {
        filtered = filtered.filter((p) => {
          const pc = (p.city || "").toLowerCase();
          return pc.includes("delhi") || pc.includes("gurgaon") || pc.includes("gurugram") || pc.includes("noida") || pc.includes("faridabad") || pc.includes("ghaziabad");
        });
      } else if (c === "gurgaon" || c === "gurugram") {
        filtered = filtered.filter((p) => {
          const pc = (p.city || "").toLowerCase();
          return pc.includes("gurgaon") || pc.includes("gurugram");
        });
      } else if (c === "noida" || c === "greater noida") {
        filtered = filtered.filter((p) => {
          const pc = (p.city || "").toLowerCase();
          return pc.includes("noida");
        });
      } else if (c === "faridabad") {
        filtered = filtered.filter((p) => {
          const pc = (p.city || "").toLowerCase();
          return pc.includes("faridabad");
        });
      } else {
        filtered = filtered.filter((p) => (p.city || "").toLowerCase().includes(c));
      }
    } else {
      // If unspecified or 'all', strictly return only properties from active launch cities
      filtered = filtered.filter((p) => {
        const pc = (p.city || "").toLowerCase();
        return activeMatchTerms.some((term) => pc.includes(term));
      });
    }

    // Vertical Filter
    if (vertical && vertical.toLowerCase() !== "all") {
      const v = vertical.trim().toLowerCase();
      let targetV = v;
      if (v === "daypass" || v === "day_pass") targetV = "day_pass";
      else if (v === "meeting" || v === "meeting_room" || v === "training" || v === "event") targetV = "meeting_room";
      else if (v === "virtual" || v === "virtual_office") targetV = "virtual_office";
      else if (v === "managed" || v === "managed_office") targetV = "managed_office";
      else if (v === "commercial" || v === "industry" || v === "campus") targetV = "commercial";
      else if (v === "coworking" || v === "cabins" || v === "office" || v === "private_cabin" || v === "dedicated_desk") targetV = "coworking";

      filtered = filtered.filter((p) => p.vertical === targetV);
    }

    // Brand Filter
    if (brand && brand.toLowerCase() !== "all" && brand.toLowerCase() !== "all operators") {
      const b = brand.trim().toLowerCase();
      filtered = filtered.filter((p) =>
        (p.brandName || "").toLowerCase().includes(b) ||
        (p.name || "").toLowerCase().includes(b)
      );
    }

    // Keyword Search Filter
    if (q && q.trim()) {
      const query = q.trim().toLowerCase();
      filtered = filtered.filter((p) =>
        (p.name || "").toLowerCase().includes(query) ||
        (p.brandName || "").toLowerCase().includes(query) ||
        (p.locality || "").toLowerCase().includes(query) ||
        (p.city || "").toLowerCase().includes(query) ||
        (p.fullAddress || "").toLowerCase().includes(query)
      );
    }

    // Locality Filter
    if (locality) {
      const loc = locality.trim().toLowerCase();
      filtered = filtered.filter((p) =>
        (p.locality || "").toLowerCase().includes(loc) ||
        (p.microMarket || "").toLowerCase().includes(loc)
      );
    }

    // Price Filter
    if (minPrice != null && !isNaN(minPrice)) {
      filtered = filtered.filter((p) => p.startingPrice >= minPrice);
    }
    if (maxPrice != null && !isNaN(maxPrice)) {
      filtered = filtered.filter((p) => p.startingPrice <= maxPrice);
    }

    // Floor Area Filter
    if (minArea != null && !isNaN(minArea)) {
      filtered = filtered.filter((p) => Number(p.totalAreaSqft || 0) >= minArea);
    }
    if (maxArea != null && !isNaN(maxArea)) {
      filtered = filtered.filter((p) => Number(p.totalAreaSqft || 0) <= maxArea);
    }

    // 3. COMBINE active DB listings + filtered master listings
    // Deduplicate by slug, id, or normalized name
    const seenKeys = new Set<string>();
    const combinedListings: any[] = [];

    // Active approved partner DB listings come first (promoted / featured)
    for (const d of dbListings) {
      const key = String(d.slug || d.id || d.name).trim().toLowerCase();
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        combinedListings.push(d);
      }
    }

    // Followed by the master authentic properties catalogue
    for (const p of filtered) {
      const key = String(p.slug || p.id || p.name).trim().toLowerCase();
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        combinedListings.push(p);
      }
    }

    // Sorting
    if (sort === "price_asc") {
      combinedListings.sort((a, b) => Number(a.startingPrice || 0) - Number(b.startingPrice || 0));
    } else if (sort === "price_desc") {
      combinedListings.sort((a, b) => Number(b.startingPrice || 0) - Number(a.startingPrice || 0));
    } else if (sort === "rating") {
      combinedListings.sort((a, b) => Number(b.avgRating || 0) - Number(a.avgRating || 0));
    } else {
      // Default: listings with multiple authentic photos first, prioritizing active verified
      combinedListings.sort((a, b) => {
        const aCount = Array.isArray(a.images) ? a.images.length : (a.featuredImage ? 1 : 0);
        const bCount = Array.isArray(b.images) ? b.images.length : (b.featuredImage ? 1 : 0);
        return bCount - aCount;
      });
    }

    const total = combinedListings.length;
    const stripPrivate = (item: any) => {
      if (!isPublicCatalogQuery || !item?.pricingPlans || typeof item.pricingPlans !== "object") return item;
      const { complianceDocs: _hiddenDocs, moderation: _hiddenMod, ...publicPlans } = item.pricingPlans;
      return { ...item, pricingPlans: publicPlans };
    };
    const paginated = combinedListings.slice(offset, offset + limit).map(stripPrivate);

    // Smart relevance / fuzzy fallback when exact search returns 0 results
    let suggestions: any[] = [];
    if (isPublicCatalogQuery && total === 0 && (q?.trim() || (city && city.toLowerCase() !== "all") || minPrice != null || maxPrice != null || minArea != null || maxArea != null)) {
      const qClean = String(q || "").toLowerCase().replace(/[^a-z0-9\s]+/g, " ").trim();
      const bigrams = (str: string): Set<string> => {
        const s = str.replace(/\s+/g, "");
        const out = new Set<string>();
        for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2));
        return out;
      };
      const scoreItem = (item: any): number => {
        const hay = `${item.name || ""} ${item.brandName || ""} ${item.locality || ""} ${item.microMarket || ""} ${item.city || ""} ${item.vertical || ""}`.toLowerCase();
        if (!qClean) {
          let s = 1;
          if (city && hay.includes(city.toLowerCase().replace(/\bncr\b/g, "").trim())) s += 2;
          return s;
        }
        let score = 0;
        if (hay.includes(qClean)) score += 100;
        const words = qClean.split(/\s+/).filter((w) => w.length >= 2);
        const hayWords = hay.replace(/[^a-z0-9\s]+/g, " ").split(/\s+/).filter(Boolean);
        for (const w of words) {
          if (hay.includes(w)) {
            score += 40;
          } else {
            // Partial / typo similarity via character bigram overlap (e.g. "myholid" -> "holdings")
            const wb = bigrams(w);
            if (wb.size > 0) {
              let best = 0;
              for (const hw of hayWords) {
                if (hw.length < 2) continue;
                const hb = bigrams(hw);
                let overlap = 0;
                wb.forEach((g) => { if (hb.has(g)) overlap++; });
                const ratio = (2 * overlap) / (wb.size + hb.size);
                if (ratio > best) best = ratio;
              }
              if (best >= 0.25) score += Math.round(best * 60);
            }
          }
        }
        // Prefer substring matches anywhere inside word chunks (e.g. 4-char prefix/suffix like "holid" -> "holdings")
        if (qClean.length >= 4) {
          for (let i = 0; i <= qClean.length - 4; i++) {
            if (hay.includes(qClean.slice(i, i + 4))) {
              score += 18;
              break;
            }
          }
        }
        return score;
      };

      let fallbackPool: any[] = [];
      try {
        const fbDb = await db
          .select()
          .from(marketplaceListings)
          .where(eq(marketplaceListings.status, "active"))
          .orderBy(desc(marketplaceListings.createdAt))
          .limit(60);
        fallbackPool.push(...fbDb);
      } catch {}

      const fbMaster = getMasterListings()
        .filter((m) => isLaunchCityActive(m.city, activeLaunchCities) && !hiddenSet.has(String(m.slug || m.id).toLowerCase()))
        .slice(0, 250);
      fallbackPool.push(...fbMaster);

      const seenFb = new Set<string>();
      const scored: Array<{ item: any; score: number }> = [];
      for (const item of fallbackPool) {
        const key = String(item.slug || item.id || item.name).trim().toLowerCase();
        if (seenFb.has(key)) continue;
        seenFb.add(key);
        const sc = scoreItem(item);
        if (sc > 0 || !qClean) {
          scored.push({ item, score: sc });
        }
      }
      scored.sort((a, b) => b.score - a.score);
      suggestions = scored.slice(0, 6).map((s) => stripPrivate(s.item));
    }

    return NextResponse.json({
      listings: paginated,
      suggestions,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit)
      }
    });
  } catch (error: any) {
    console.error("Marketplace listings search error:", error);
    return NextResponse.json(
      { error: "Failed to fetch marketplace listings", details: error.message },
      { status: 500 }
    );
  }
}
