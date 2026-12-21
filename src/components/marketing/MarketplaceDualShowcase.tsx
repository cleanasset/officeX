"use client";

import React, { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Building2,
  Zap,
  ShieldCheck,
  BadgeCheck,
  ChevronRight,
  ArrowRight,
  MapPin
} from "lucide-react";

interface MarketplaceDualShowcaseProps {
  onOpenEnquiry?: (prefill?: { audience?: string; modules?: string[] }) => void;
}

export default function MarketplaceDualShowcase({
  onOpenEnquiry
}: MarketplaceDualShowcaseProps) {
  const router = useRouter();

  // 4 PRIMARY FM SERVICES (Single 4-card row) - 4 Completely distinct services
  const vendors = [
    {
      id: "security-services",
      category: "Soft FM",
      image: "/images/showcase_security_guards.jpg",
      title: "24/7 Manned Security",
      facilities: "PSARA Uniformed Guards, Biometric Speed Gates & Perimeter Patrol",
      vendorsCount: "310+ Agencies",
      sla: "PSARA & ESI",
      linkUrl: "/marketplace?category=security"
    },
    {
      id: "mep-services",
      category: "Hard FM",
      image: "/images/showcase_mep_hd.jpg",
      title: "MEP & Electrical",
      facilities: "11KV Substations, DG Sets, HT/LT Panels & Thermography",
      vendorsCount: "240+ Vendors",
      sla: "15-Min SLA",
      linkUrl: "/marketplace?category=mep"
    },
    {
      id: "hvac-services",
      category: "Hard FM",
      image: "/images/showcase_hvac_hd.jpg",
      title: "HVAC & Chillers",
      facilities: "Central Chillers, AHU Scrubbing, VRV/VRF & BMS Auto",
      vendorsCount: "180+ Engineers",
      sla: "2-Hr Breakdown SLA",
      linkUrl: "/marketplace?category=hvac"
    },
    {
      id: "cleaning-services",
      category: "Soft FM",
      image: "/images/showcase_cleaning_hd.jpg",
      title: "Deep Cleaning & FM",
      facilities: "Corporate Scrubbing, Facade Wash & Restroom Care",
      vendorsCount: "450+ Vendors",
      sla: "EHS Certified",
      linkUrl: "/marketplace?category=cleaning"
    }
  ];

  // 4 PRIMARY COMMERCIAL OFFICES (Single 4-card row) - Strictly 4 Active Launch Cities (Delhi NCR, Noida, Gurgaon, Faridabad)
  const offices = [
    {
      id: "cp-delhi-ncr",
      badge: "GRADE-A TOWER",
      image: "/images/showcase_single_tower.jpg",
      title: "Connaught Place Executive Tower",
      location: "Connaught Place, Delhi NCR",
      facilities: "120 Seats · 8,500 sq.ft. · Rajiv Chowk Metro · 100% DG Backup",
      specPill: "Dedicated Floor",
      linkUrl: "/marketplace/search?city=Delhi+NCR&q=Connaught+Place"
    },
    {
      id: "noida-sector-62",
      badge: "MANAGED IT SUITE",
      image: "/images/showcase_managed_coworking.jpg",
      title: "Noida Express Managed Suites",
      location: "Sector 62, Noida",
      facilities: "45 Desks · Ergonomic Chairs · Acoustic Phone Booths · Leased Line",
      specPill: "Plug & Play",
      linkUrl: "/marketplace/search?city=Noida&q=Sector+62"
    },
    {
      id: "tech-horizon",
      badge: "ENTERPRISE CAMPUS",
      image: "/images/showcase_office_techhorizon_hd.jpg",
      title: "Tech Horizon Campus",
      location: "Cyber City, Gurugram",
      facilities: "180 Seats · 14,000 sq.ft. · Private Cafeteria · Server Room · EV Hub",
      specPill: "Enterprise Wing",
      linkUrl: "/marketplace/search?city=Gurgaon&q=Cyber+City"
    },
    {
      id: "faridabad-mathura-rd",
      badge: "WARM SHELL FLOOR",
      image: "/images/showcase_commercial_warmshell.jpg",
      title: "Mathura Road Commercial Hub",
      location: "Sector 28, Faridabad",
      facilities: "6,500 sq.ft. Open Floor · Central AC Ducts · Violet Line Metro · Lifts",
      specPill: "Fit-out Ready",
      linkUrl: "/marketplace/search?city=Faridabad&q=Mathura+Road"
    }
  ];

  return (
    <section
      id="marketplace-showcase"
      className="py-10 sm:py-16 md:py-20 bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 w-full max-w-full overflow-hidden"
    >
      <div className="max-w-7xl mx-auto w-full space-y-10 sm:space-y-16 md:space-y-20">

        {/* ========================================================================= */}
        {/* SUBSECTION 1: FACILITY MANAGEMENT MARKETPLACE                            */}
        {/* ========================================================================= */}
        <div>
          {/* Header - Centered on Mobile with Full Exact Line */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 mb-5 sm:mb-6 text-center sm:text-left">
            <div className="w-full sm:w-auto">
              <h2 className="text-lg sm:text-2xl md:text-3xl font-extrabold text-black tracking-tight leading-snug">
                Find. Compare. Engage. — Connect with Trusted Professionals
              </h2>
            </div>

            <Link
              href="/fm-marketplace"
              className="inline-flex items-center justify-center gap-1.5 text-xs font-bold text-slate-800 hover:text-[#0F8B7D] transition-colors whitespace-nowrap shrink-0 group mx-auto sm:mx-0"
            >
              <span>Explore all services</span>
              <ChevronRight size={14} className="group-hover:translate-x-0.5 transition-transform text-[#0F8B7D]" />
            </Link>
          </div>

          {/* 4 CARDS DISPLAY (HORIZONTAL SCROLL ON MOBILE, GRID ON TABLET/DESKTOP) */}
          <div className="flex overflow-x-auto gap-3.5 snap-x snap-mandatory no-scrollbar -mx-4 px-4 pb-2 sm:mx-0 sm:px-0 sm:pb-0 sm:grid sm:grid-cols-2 lg:grid-cols-4 sm:overflow-visible">
            {vendors.map((vendor) => (
              <div
                key={vendor.id}
                className="w-[270px] min-w-[270px] sm:w-auto sm:min-w-0 shrink-0 snap-start bg-white rounded-xl border border-slate-200/90 overflow-hidden shadow-xs hover:shadow-lg hover:border-teal-400 transition-all duration-300 flex flex-col justify-between group"
              >
                {/* Photo with Overlay Chips — Compact & Image-forward */}
                <div className="relative h-38 sm:h-42 w-full overflow-hidden bg-slate-100 shrink-0">
                  <Image
                    src={vendor.image}
                    alt={vendor.title}
                    fill
                    className="object-cover group-hover:scale-105 transition-transform duration-500"
                    sizes="(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 25vw"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent pointer-events-none" />

                  <div className="absolute top-2 left-2 flex items-center gap-1.5">
                    <span className="text-[8.5px] font-black px-1.5 py-0.5 rounded bg-slate-900/85 backdrop-blur-xs text-white uppercase tracking-wider">
                      {vendor.category}
                    </span>
                    <span className="text-[8.5px] font-bold px-1.5 py-0.5 rounded bg-emerald-600/90 text-white">
                      {vendor.vendorsCount}
                    </span>
                  </div>

                  <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between text-white">
                    <span className="text-[9px] font-bold text-white/95 flex items-center gap-1 backdrop-blur-xs bg-black/50 px-1.5 py-0.5 rounded">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
                      Verified Vendor
                    </span>
                    <span className="text-[8.5px] font-bold px-1.5 py-0.5 rounded bg-white/95 text-slate-900 shadow-2xs">
                      {vendor.sla}
                    </span>
                  </div>
                </div>

                {/* Content — Compact & Sleek */}
                <div className="p-3 sm:p-3.5 flex flex-col justify-between flex-1">
                  <div>
                    <h3 className="text-xs sm:text-[13px] font-extrabold text-slate-900 group-hover:text-[#0F8B7D] transition-colors leading-tight truncate">
                      {vendor.title}
                    </h3>
                    <p className="text-[10px] text-slate-500 font-normal mt-1 leading-snug line-clamp-1">
                      {vendor.facilities}
                    </p>
                  </div>

                  <div className="pt-2 mt-2 border-t border-slate-100 flex items-center justify-between">
                    <span className="text-[10px] font-semibold text-emerald-700 flex items-center gap-1">
                      <ShieldCheck size={11} className="text-emerald-600" />
                      <span>100% Escrow</span>
                    </span>

                    <button
                      type="button"
                      onClick={() => {
                        if (onOpenEnquiry) {
                          onOpenEnquiry({
                            audience: "fm",
                            modules: [`FM Marketplace: ${vendor.title}`]
                          });
                        } else {
                          router.push(vendor.linkUrl);
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-900 hover:bg-[#0F8B7D] text-white text-[10px] font-bold transition-all shadow-2xs cursor-pointer"
                    >
                      <span>Get Bids</span>
                      <ArrowRight size={10} />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* ========================================================================= */}
        {/* SUBSECTION 2: OFFICE / CRE DISCOVERY MARKETPLACE                         */}
        {/* ========================================================================= */}
        <div>
          {/* Header - Centered on Mobile */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 mb-5 sm:mb-6 text-center sm:text-left">
            <div className="w-full sm:w-auto">
              <h2 className="text-lg sm:text-2xl md:text-3xl font-extrabold text-black tracking-tight leading-snug">
                Discover. Compare. Lease.
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 font-semibold mt-1">
                Verified Commercial Spaces, Managed Offices &amp; Tech Parks
              </p>
            </div>

            <Link
              href="/marketplace"
              className="inline-flex items-center justify-center gap-1.5 text-xs font-bold text-slate-800 hover:text-[#0F8B7D] transition-colors whitespace-nowrap shrink-0 group mx-auto sm:mx-0"
            >
              <span>Explore all spaces</span>
              <ChevronRight size={14} className="group-hover:translate-x-0.5 transition-transform text-[#0F8B7D]" />
            </Link>
          </div>

          {/* 4 CARDS DISPLAY (HORIZONTAL SCROLL ON MOBILE, GRID ON TABLET/DESKTOP) */}
          <div className="flex overflow-x-auto gap-3.5 snap-x snap-mandatory no-scrollbar -mx-4 px-4 pb-2 sm:mx-0 sm:px-0 sm:pb-0 sm:grid sm:grid-cols-2 lg:grid-cols-4 sm:overflow-visible">
            {offices.map((office) => (
              <div
                key={office.id}
                className="w-[270px] min-w-[270px] sm:w-auto sm:min-w-0 shrink-0 snap-start bg-white rounded-xl border border-slate-200/90 overflow-hidden shadow-xs hover:shadow-lg hover:border-teal-400 transition-all duration-300 flex flex-col justify-between group"
              >
                {/* Photo with Overlay Chips — Compact & Image-forward */}
                <div className="relative h-38 sm:h-42 w-full overflow-hidden bg-slate-100 shrink-0">
                  <Image
                    src={office.image}
                    alt={office.title}
                    fill
                    className="object-cover group-hover:scale-105 transition-transform duration-500"
                    sizes="(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 25vw"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent pointer-events-none" />

                  <div className="absolute top-2 left-2">
                    <span className="text-[8.5px] font-black px-1.5 py-0.5 rounded bg-teal-600 text-white uppercase tracking-wider shadow-xs">
                      {office.badge}
                    </span>
                  </div>

                  <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between text-white">
                    <span className="text-[9px] font-bold text-white/95 flex items-center gap-1 backdrop-blur-xs bg-black/50 px-1.5 py-0.5 rounded">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
                      Verified Grade-A
                    </span>
                    <span className="text-[8.5px] font-bold px-1.5 py-0.5 rounded bg-white/95 text-slate-900 shadow-2xs">
                      {office.specPill}
                    </span>
                  </div>
                </div>

                {/* Content — Compact & Sleek */}
                <div className="p-3 sm:p-3.5 flex flex-col justify-between flex-1">
                  <div>
                    <h3 className="text-xs sm:text-[13px] font-extrabold text-slate-900 group-hover:text-[#0F8B7D] transition-colors leading-tight truncate">
                      {office.title}
                    </h3>
                    <p className="text-[10px] text-slate-400 font-medium flex items-center gap-1 mt-0.5 truncate">
                      <MapPin size={10} className="text-[#0F8B7D] shrink-0" />
                      <span>{office.location}</span>
                    </p>

                    <p className="text-[10px] text-slate-500 font-normal mt-1 leading-snug line-clamp-1">
                      {office.facilities}
                    </p>
                  </div>

                  <div className="pt-2 mt-2 border-t border-slate-100 flex items-center justify-between">
                    <span className="text-[10px] text-slate-500 font-semibold flex items-center gap-1">
                      <BadgeCheck size={11} className="text-[#0F8B7D]" />
                      <span>0% Broker Fee</span>
                    </span>

                    <button
                      type="button"
                      onClick={() => {
                        if (onOpenEnquiry) {
                          onOpenEnquiry({
                            audience: "occupier",
                            modules: [`Marketplace: ${office.title}`]
                          });
                        } else {
                          router.push(office.linkUrl);
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white text-[10px] font-bold transition-all shadow-2xs cursor-pointer"
                    >
                      <span>Explore</span>
                      <ArrowRight size={10} />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

      </div>
    </section>
  );
}
