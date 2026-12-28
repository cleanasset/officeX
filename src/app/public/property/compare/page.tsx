import React from "react";
import Image from "next/image";
import Link from "next/link";
import { db } from "@/db";
import { marketplaceListings } from "@/db/marketplace-schema";
import { desc, eq, inArray, or } from "drizzle-orm";
import { ArrowLeft } from "lucide-react";
import PropertyCompareClient from "./compare-client";
import { getMasterListingBySlug, getMasterListings, sanitizeListing } from "@/lib/marketplace-master";

export const revalidate = 0;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeListingForCompare(raw: any) {
  const l = sanitizeListing(raw);
  const plans = (l.pricingPlans && typeof l.pricingPlans === "object" ? l.pricingPlans : {}) as Record<string, any>;
  const specs = (plans.specs && typeof plans.specs === "object" ? plans.specs : {}) as Record<string, any>;
  const amenities: string[] = Array.isArray(l.amenities) ? l.amenities : [];
  const price = Number(l.startingPrice || 0);
  const area = Number(l.totalAreaSqft || 0);
  const seats = Number(l.totalSeats || 0);
  const unitLabel =
    l.startingPriceUnit === "per_sqft_month"
      ? "/sq.ft/mo"
      : l.startingPriceUnit === "per_seat_month"
      ? "/seat/mo"
      : l.startingPriceUnit === "per_day"
      ? "/day"
      : l.startingPriceUnit === "per_hour"
      ? "/hr"
      : "/mo";

  const hasAmenity = (kw: string) => amenities.some((a) => String(a).toLowerCase().includes(kw));
  const depositMonths = plans.securityDepositMonths ?? plans.depositMonths;
  const lockInMonths = plans.lockInPeriodMonths ?? plans.lockInMonths;

  return {
    id: String(l.slug || l.id),
    slug: String(l.slug || l.id),
    name: String(l.name || "Commercial Workspace"),
    brandName: String(l.brandName || "Verified Operator"),
    city: [l.locality, l.city].filter(Boolean).join(", ") || "Delhi NCR",
    type: String(l.vertical || "coworking").replace(/_/g, " "),
    grade: String(l.buildingGrade || "Grade A"),
    furnishing: String(l.furnishingStatus || "—"),
    area: area > 0 ? `${area.toLocaleString("en-IN")} sq.ft` : "—",
    seats: seats > 0 ? `${seats.toLocaleString("en-IN")} seats` : "—",
    rent: price > 0 ? `₹${Math.round(price).toLocaleString("en-IN")}${unitLabel}` : "On Request",
    deposit: depositMonths ? `${depositMonths} months` : "—",
    lockIn: lockInMonths ? `${lockInMonths} months` : "—",
    metro: l.nearestMetro ? `${l.nearestMetro}${l.metroDistance ? ` (${l.metroDistance})` : ""}` : "—",
    rating: l.avgRating ? `${Number(l.avgRating).toFixed(1)} / 5` : "—",
    powerBackup: hasAmenity("power") || hasAmenity("backup") ? "Yes" : "—",
    hvac: hasAmenity("ac") || hasAmenity("hvac") ? "Yes" : "—",
    parking: hasAmenity("parking") ? "Yes" : "—",
    wifi: hasAmenity("wifi") ? "Yes" : "—",
    meetingRooms: hasAmenity("meeting") ? "Yes" : "—",
    fireSafety: specs.fireNocAvailable === true || hasAmenity("fire") ? true : false,
    ocVerified: specs.ocAvailable === true ? true : false,
    imageUrl: l.featuredImage || (Array.isArray(l.images) && l.images[0]) || "/images/showcase_commercial_warmshell.jpg",
  };
}

export default async function PropertyComparePage({
  searchParams,
}: {
  searchParams: Promise<{ ids?: string }>;
}) {
  const sp = await searchParams;
  const requestedIds = String(sp?.ids || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 4);

  const selected: any[] = [];
  const seen = new Set<string>();

  if (requestedIds.length > 0) {
    const uuidIds = requestedIds.filter((x) => UUID_RE.test(x));
    let dbRows: any[] = [];
    try {
      dbRows = await db
        .select()
        .from(marketplaceListings)
        .where(
          uuidIds.length > 0
            ? or(inArray(marketplaceListings.slug, requestedIds), inArray(marketplaceListings.id, uuidIds))
            : inArray(marketplaceListings.slug, requestedIds)
        );
    } catch (err) {
      console.warn("Compare DB fetch warning:", err);
    }

    for (const reqId of requestedIds) {
      const dbMatch = dbRows.find(
        (r) => String(r.slug).toLowerCase() === reqId.toLowerCase() || String(r.id).toLowerCase() === reqId.toLowerCase()
      );
      if (dbMatch && !seen.has(String(dbMatch.id))) {
        seen.add(String(dbMatch.id));
        selected.push(dbMatch);
        continue;
      }
      const masterMatch = getMasterListingBySlug(reqId);
      if (masterMatch && !seen.has(String(masterMatch.id))) {
        seen.add(String(masterMatch.id));
        selected.push(masterMatch);
      }
    }
  } else {
    // Show up to 3 real active marketplace listings if opened directly without ?ids=
    try {
      const dbRows = await db
        .select()
        .from(marketplaceListings)
        .where(eq(marketplaceListings.status, "active"))
        .orderBy(desc(marketplaceListings.createdAt))
        .limit(3);
      selected.push(...dbRows);
    } catch {}
    if (selected.length < 3) {
      const masterFallback = getMasterListings()
        .filter((m) => ["delhi", "gurgaon", "noida", "faridabad"].some((c) => String(m.city || "").toLowerCase().includes(c)))
        .slice(0, 3 - selected.length);
      selected.push(...masterFallback);
    }
  }

  const compareItems = selected.map(normalizeListingForCompare);

  return (
    <div className="min-h-screen bg-gray-50 font-sans text-slate-900">
      <header className="h-[60px] bg-white border-b border-gray-200 px-4 sm:px-8 flex items-center justify-between shadow-xs sticky top-0 z-30">
        <Link href="/" className="flex items-center gap-2 sm:gap-2.5">
          <Image src="/logo-removebg-preview.png" alt="OfficeX Logo" width={32} height={32} className="object-contain" style={{ width: "auto", height: "28px" }} />
          <Image src="/name-removebg-preview.png" alt="OfficeX" width={110} height={25} className="object-contain" style={{ width: "auto", height: "24px" }} />
        </Link>
        <Link href="/marketplace/search" className="text-xs font-semibold text-gray-500 hover:text-[#0F8B7D] transition-colors flex items-center gap-1">
          <ArrowLeft size={14} /> Back to Listings
        </Link>
      </header>

      <div className="max-w-7xl mx-auto py-6 sm:py-10 px-4 sm:px-8 space-y-6">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-gray-900 tracking-tight">Workspace Comparison Matrix</h1>
          <p className="text-xs text-gray-500 font-bold mt-1">
            Compare up to 4 Office Marketplace spaces side-by-side using real listing pricing, capacity, amenities &amp; verification fields.
          </p>
        </div>

        <PropertyCompareClient initialProperties={compareItems} />
      </div>
    </div>
  );
}
