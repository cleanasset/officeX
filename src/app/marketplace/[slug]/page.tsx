"use client";
import React, { useState, useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { Building2, ArrowLeft, Loader2, ChevronRight } from "lucide-react";
import PropertyDetailsClient from "@/app/public/property/[id]/PropertyDetailsClient";

export default function MarketplaceSlugPage() {
  const params = useParams();
  const rawSlug = params?.slug;
  const slug = Array.isArray(rawSlug) ? rawSlug[0] : (rawSlug || "");

  const [loading, setLoading] = useState(true);
  const [property, setProperty] = useState<any | null>(null);
  const [similarProperties, setSimilarProperties] = useState<any[]>([]);

  useEffect(() => {
    async function fetchProperty() {
      if (!slug) {
        setLoading(false);
        return;
      }
      try {
        const mpRes = await fetch(`/api/marketplace/listings/${encodeURIComponent(slug)}`);
        if (mpRes.ok) {
          const mpData = await mpRes.json();
          if (mpData.listing) {
            const l = mpData.listing;
            const plans = (l.pricingPlans && typeof l.pricingPlans === "object") ? l.pricingPlans : {};
            const specs = (plans.specs && typeof plans.specs === "object") ? plans.specs : {};
            const rawRating = Number(l.avgRating || 0);
            const rawReviews = Number(l.totalReviews || 0);
            setProperty({
              id: l.id,
              slug: l.slug,
              name: l.name,
              title: l.name,
              brandName: l.brandName,
              vertical: l.vertical,
              address: l.fullAddress || [l.locality || l.microMarket, l.city, l.pincode].filter(Boolean).join(", "),
              location: [l.locality || l.microMarket, l.city].filter(Boolean).join(", "),
              locality: l.locality || l.microMarket || "",
              pincode: l.pincode || "",
              city: l.city,
              grade: l.buildingGrade || "",
              buildingType: l.buildingType || "",
              totalArea: l.totalAreaSqft || null,
              total_area: l.totalAreaSqft || null,
              totalSeats: l.totalSeats || null,
              capacity: l.totalSeats ? `${Number(l.totalSeats).toLocaleString("en-IN")} Seats` : null,
              furnishing: l.furnishingStatus || "",
              verticalLabel: (l.vertical || "Commercial").replace(/_/g, " ").replace(/\b\w/g, (c: string) => c.toUpperCase()),
              baseRentPsf: plans.rentPerSqft ? Number(plans.rentPerSqft) : null,
              price: (() => {
                const num = Number(l.startingPrice || 0);
                if (!num) return "On Request";
                const fmt = "₹" + Math.round(num).toLocaleString("en-IN");
                if (l.startingPriceUnit === "per_sqft_month" || l.vertical === "commercial") return `${fmt} / sq.ft.`;
                if (l.startingPriceUnit === "per_day" || l.vertical === "day_pass") return `${fmt} / day`;
                if (l.startingPriceUnit === "per_hour" || l.vertical === "meeting_room") return `${fmt} / hr`;
                if (l.startingPriceUnit === "per_month" && l.vertical === "virtual_office") return `${fmt} / mo`;
                return `${fmt} / seat`;
              })(),
              pricePerSeat: plans.dedicatedDeskMonthly
                ? `₹${Math.round(Number(plans.dedicatedDeskMonthly)).toLocaleString("en-IN")} / seat / mo`
                : null,
              pricePerSqft: plans.rentPerSqft ? `₹${plans.rentPerSqft} / sq.ft.` : null,
              imageUrl: l.featuredImage || (Array.isArray(l.images) && l.images[0]) || "/images/workspace_managed_suite.jpg",
              images: Array.isArray(l.images) && l.images.length > 0 ? l.images : [l.featuredImage || "/images/workspace_managed_suite.jpg"],
              pricingPlans: plans,
              specs,
              allowBrokers: plans.allowBrokers !== false,
              ownerType: plans.ownerType || "",
              amenities: Array.isArray(l.amenities) ? l.amenities : [],
              description: l.description || "",
              operatingHours: l.operatingHours || {},
              avgRating: rawRating > 0 && rawReviews > 0 ? rawRating.toFixed(1) : null,
              totalReviews: rawReviews,
              nearestMetro: l.nearestMetro || "",
              metroDistance: l.metroDistance || "",
              latitude: l.latitude,
              longitude: l.longitude,
              propertyScore: null,
              createdAt: l.createdAt || null,
            });

            if (Array.isArray(mpData.similar) && mpData.similar.length > 0) {
              setSimilarProperties(mpData.similar.map((s: any) => ({
                id: s.slug || s.id,
                name: s.name,
                title: s.name,
                grade: (s.buildingGrade || "").toUpperCase(),
                location: `${s.locality || s.microMarket || ""}, ${s.city}`.replace(/^,\s*/, ""),
                area: s.totalAreaSqft ? `${Number(s.totalAreaSqft).toLocaleString("en-IN")} sq.ft.` : (s.totalSeats ? `${s.totalSeats} Seats` : "—"),
                capacity: s.totalSeats ? `${s.totalSeats} Seats` : undefined,
                price: s.startingPrice ? `₹${Math.round(Number(s.startingPrice)).toLocaleString("en-IN")}` : "On Request",
                imageUrl: s.featuredImage || (s.images && s.images[0]) || "/images/workspace_dedicated_desks.jpg"
              })));
            }
          }
        }
      } catch (err) {
        console.error("Failed to load marketplace property details:", err);
      } finally {
        setLoading(false);
      }
    }
    fetchProperty();
  }, [slug]);

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-6">
        <div className="text-center space-y-3">
          <Loader2 className="w-8 h-8 animate-spin text-[#0F8B7D] mx-auto" />
          <p className="text-xs font-bold text-gray-500 uppercase tracking-wider">Loading Workspace Details...</p>
        </div>
      </div>
    );
  }

  if (!property) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-6">
        <div className="bg-white p-8 rounded-3xl border border-gray-200 text-center max-w-md space-y-4 shadow-sm">
          <div className="w-12 h-12 rounded-2xl bg-teal-50 text-[#0F8B7D] flex items-center justify-center mx-auto">
            <Building2 size={24} />
          </div>
          <h2 className="text-lg font-bold text-gray-900">Workspace Listing Not Found</h2>
          <p className="text-xs text-gray-500">
            The workspace listing you are looking for may have been leased or moved to another market corridor.
          </p>
          <Link
            href="/marketplace/search?city=Delhi%20NCR"
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0F8B7D] text-white text-xs font-bold shadow-sm hover:bg-[#0D7A6E]"
          >
            <ArrowLeft size={14} /> Browse All Workspaces
          </Link>
        </div>
      </div>
    );
  }

  return (
    <PropertyDetailsClient
      property={property}
      units={[]}
      compliances={[]}
      similarProperties={similarProperties}
      isSimilarFallback={false}
      detailBasePath="/marketplace"
    />
  );
}
