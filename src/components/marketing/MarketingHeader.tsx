"use client";

import React, { useState, useEffect } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter, usePathname } from "next/navigation";
import { ChevronDown, Menu, X, ArrowRight } from "lucide-react";
import HeaderAuthButton from "./HeaderAuthButton";
import EnquirySlideIn from "./EnquirySlideIn";
import { getClientUserEmail, getClientAuthHeaders } from "@/lib/auth-storage";
import { supabase } from "@/lib/supabase";

interface MarketingHeaderProps {
  transparentAtTop?: boolean;
  activePath?: string;
  onSignInClick?: () => void;
}

export default function MarketingHeader({
  transparentAtTop = false,
  activePath = "",
  onSignInClick
}: MarketingHeaderProps) {
  const router = useRouter();
  const pathname = usePathname();
  const isFmMarketplace = pathname === "/fm-marketplace" || activePath === "/fm-marketplace";
  const isOfficeMarketplace = pathname === "/marketplace" || activePath === "/marketplace" || pathname === "/" || activePath === "/";

  const isOperate = pathname?.startsWith("/operate") || activePath?.startsWith("/operate");
  const isVisitorCompliance = pathname?.startsWith("/visitor-compliance") || activePath?.startsWith("/visitor-compliance");
  const currentPath = pathname || activePath || "";
  const productScopePath =
    (pathname === "/operate/pricing" && activePath && activePath !== "/operate/pricing")
      ? activePath
      : currentPath;

  const STANDALONE_PRODUCT_MENUS: Array<{
    prefix: string;
    label: string;
    overviewHref: string;
    featuresHref: string;
    pricingHref: string;
    consoleLabel: string;
    consoleHref: string;
  }> = [
    {
      prefix: "/operate/rent-roll",
      label: "Rent Roll & Billing",
      overviewHref: "/operate/rent-roll",
      featuresHref: "/operate/rent-roll#features",
      pricingHref: "/operate/rent-roll/pricing",
      consoleLabel: "Rent Roll Workspace",
      consoleHref: "/properties/rent-roll",
    },
    {
      prefix: "/operate/visitors",
      label: "Visitor Flow",
      overviewHref: "/operate/visitors",
      featuresHref: "/operate/visitors#features",
      pricingHref: "/operate/pricing?mode=standalone&module=visitor",
      consoleLabel: "Speed-Gate Console",
      consoleHref: "/vc/dashboard",
    },
    {
      prefix: "/operate/compliance",
      label: "Statutory Compliance",
      overviewHref: "/operate/compliance",
      featuresHref: "/operate/compliance#features",
      pricingHref: "/operate/pricing?mode=standalone&module=compliance",
      consoleLabel: "Compliance Vault",
      consoleHref: "/vc/dashboard",
    },
    {
      prefix: "/operate/ppm",
      label: "52-Week PPM",
      overviewHref: "/operate/ppm",
      featuresHref: "/operate/ppm#features",
      pricingHref: "/operate/pricing?mode=standalone&module=ppm",
      consoleLabel: "PPM Console",
      consoleHref: "/ops/ppm",
    },
    {
      prefix: "/operate/helpdesk",
      label: "Tenant Helpdesk",
      overviewHref: "/operate/helpdesk",
      featuresHref: "/operate/helpdesk#features",
      pricingHref: "/operate/pricing?mode=standalone&module=helpdesk",
      consoleLabel: "Helpdesk Console",
      consoleHref: "/ops/helpdesk",
    },
    {
      prefix: "/operate/lease-crm",
      label: "Lease CRM",
      overviewHref: "/operate/lease-crm",
      featuresHref: "/operate/lease-crm",
      pricingHref: "/operate/pricing?mode=standalone&module=leasecrm",
      consoleLabel: "Lease CRM",
      consoleHref: "/operate/lease-crm",
    },
    {
      prefix: "/visitor-compliance",
      label: "Visitor & Compliance",
      overviewHref: "/visitor-compliance",
      featuresHref: "/visitor-compliance",
      pricingHref: "/visitor-compliance/pricing",
      consoleLabel: "Operations Console",
      consoleHref: "/vc/dashboard",
    },
  ];

  const standaloneProduct = STANDALONE_PRODUCT_MENUS.find((item) =>
    productScopePath.startsWith(item.prefix)
  );

  const isPricingActive =
    pathname === "/operate/pricing" ||
    pathname === "/operate/rent-roll/pricing" ||
    pathname === "/visitor-compliance/pricing";

  const getPricingHref = () => {
    if (standaloneProduct) return standaloneProduct.pricingHref;
    return "/operate/pricing";
  };

  // Derive login context for contextual portal filtering
  const loginContext: "marketplace" | "fm" | "operate" | "properties" | "rent-roll" =
    isFmMarketplace ? "fm" :
    productScopePath.startsWith("/operate/rent-roll") ? "rent-roll" :
    (isOperate || isVisitorCompliance) ? "operate" :
    pathname?.startsWith("/properties") ? "properties" : "marketplace";

  const [isScrolled, setIsScrolled] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [enquiryOpen, setEnquiryOpen] = useState(false);
  const [hasActiveSub, setHasActiveSub] = useState(false);

  useEffect(() => {
    const syncHeaderSubStatus = async () => {
      if (typeof window === "undefined") return;
      let email =
        getClientUserEmail() ||
        (localStorage.getItem("officex_user_email") || sessionStorage.getItem("officex_user_email") || "")
          .toLowerCase()
          .trim();

      if (!email) {
        try {
          const { data: { session } } = await supabase.auth.getSession();
          if (session?.user?.email) email = session.user.email.toLowerCase().trim();
        } catch {}
      }

      if (!email) {
        setHasActiveSub(false);
        return;
      }

      const localSub =
        localStorage.getItem("officex_subscription") === "active" ||
        sessionStorage.getItem("officex_subscription") === "active" ||
        localStorage.getItem("officex_subscription_status") === "active" ||
        localStorage.getItem(`officex_sub_${email}`) === "active";
      if (localSub) setHasActiveSub(true);

      try {
        const res = await fetch(`/api/subscription/status?email=${encodeURIComponent(email)}`, {
          headers: { ...getClientAuthHeaders(), "x-user-email": email },
          cache: "no-store",
        });
        if (res.ok) {
          const d = await res.json();
          setHasActiveSub(Boolean(d?.subscribed && d.plan !== "none" && d.plan !== "free"));
        }
      } catch {}
    };

    syncHeaderSubStatus();
    window.addEventListener("storage", syncHeaderSubStatus);
    window.addEventListener("officex_auth_change", syncHeaderSubStatus);
    return () => {
      window.removeEventListener("storage", syncHeaderSubStatus);
      window.removeEventListener("officex_auth_change", syncHeaderSubStatus);
    };
  }, []);

  useEffect(() => {
    if (!transparentAtTop) return;
    const handleScroll = () => {
      setIsScrolled(window.scrollY > 20);
    };
    window.addEventListener("scroll", handleScroll, { passive: true });
    handleScroll();
    return () => window.removeEventListener("scroll", handleScroll);
  }, [transparentAtTop]);

  return (
    <>
      <header
        className={`sticky top-0 z-50 w-full transition-all duration-300 px-4 sm:px-8 lg:px-12 py-2.5 sm:py-3 flex items-center justify-between border-b ${
          transparentAtTop && !isScrolled
            ? "bg-white/95 backdrop-blur-md text-slate-900 border-slate-200/80"
            : "bg-white/95 backdrop-blur-md text-slate-900 border-slate-200/80 shadow-xs"
        }`}
      >
        {/* Left: Brand Logo & Wordmark */}
        <div className="flex items-center shrink-0">
          <Link href="/" className="flex items-center gap-2 group">
            <Image
              src="/logo-removebg-preview.png"
              alt="OfficeX Logo"
              width={38}
              height={38}
              priority
              className="object-contain transition-all"
              style={{ width: "auto", height: "29px" }}
            />
            <Image
              src="/name-removebg-preview.png"
              alt="OfficeX"
              width={130}
              height={28}
              priority
              className="object-contain transition-all"
              style={{ width: "auto", height: "25px" }}
            />
          </Link>
        </div>

        {/* Center: Context-Aware Main Navigation */}
        <nav className="hidden lg:flex items-center justify-center gap-6 xl:gap-8 text-xs xl:text-[13px] font-semibold text-slate-600 mx-auto">
          {standaloneProduct ? (
            /* ========================================================================= */
            /* 1A. SCOPED SINGLE-SAAS PRODUCT NAVIGATION (NO UNRELATED MODULES)         */
            /* ========================================================================= */
            <>
              <span className="px-2.5 py-1 rounded-full bg-teal-50 border border-teal-200 text-[11px] font-extrabold text-[#0D7B6C] whitespace-nowrap">
                {standaloneProduct.label}
              </span>

              <Link
                href={standaloneProduct.overviewHref}
                className={`hover:text-[#0D7B6C] transition-colors py-2 whitespace-nowrap ${
                  pathname === standaloneProduct.overviewHref ? "text-[#0D7B6C] font-extrabold" : "text-slate-700"
                }`}
              >
                Overview
              </Link>

              <Link
                href={standaloneProduct.featuresHref}
                className="hover:text-[#0D7B6C] transition-colors py-2 whitespace-nowrap text-slate-700"
              >
                Features
              </Link>

              <Link
                href={
                  hasActiveSub && standaloneProduct.prefix === "/operate/rent-roll"
                    ? "/operate/subscription"
                    : standaloneProduct.pricingHref
                }
                className={`hover:text-[#0D7B6C] transition-colors py-2 whitespace-nowrap font-semibold ${
                  isPricingActive || pathname === "/operate/subscription"
                    ? "text-[#0D7B6C] font-extrabold"
                    : "text-slate-700"
                }`}
              >
                {hasActiveSub ? "Active Plan" : "Pricing & Plans"}
              </Link>

              <Link
                href={standaloneProduct.consoleHref}
                className="hover:text-[#0D7B6C] transition-colors py-2 whitespace-nowrap flex items-center gap-1.5 font-bold text-[#0D7B6C]"
              >
                <span>{standaloneProduct.consoleLabel}</span>
                <ArrowRight size={13} />
              </Link>
            </>
          ) : isOperate ? (
            /* ========================================================================= */
            /* 1B. OPERATE HUB MULTI-SAAS SUITE NAVIGATION                              */
            /* ========================================================================= */
            <>
              {/* Operating Modules Dropdown */}
              <div className="relative group py-2">
                <Link
                  href="/operate"
                  className="text-[#0D7B6C] font-extrabold flex items-center gap-1 cursor-pointer"
                >
                  <span>Operating Modules</span>
                  <ChevronDown size={13} className="text-[#0D7B6C] group-hover:rotate-180 transition-transform" />
                </Link>
                <div className="absolute top-full left-0 w-[340px] bg-white border border-slate-200 rounded-2xl shadow-xl p-3 opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 z-50 text-slate-900">
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 px-2 py-1 flex items-center justify-between">
                    <span>Institutional CRE &amp; CAFM Suite</span>
                    <Link href="/operate" className="text-[#0D7B6C] hover:underline font-bold text-[10px]">
                      View Hub &rarr;
                    </Link>
                  </div>
                  <div className="space-y-1">
                    <Link href="/operate/rent-roll" className="block p-2 rounded-xl hover:bg-teal-50/60 transition-colors">
                      <div className="text-xs font-bold text-slate-900">Rent Roll &amp; Billing</div>
                      <div className="text-[11px] text-slate-500">Auto escalations, CAM pooling, bank escrow</div>
                    </Link>
                    <Link href="/operate/visitors" className="block p-2 rounded-xl hover:bg-teal-50/60 transition-colors">
                      <div className="text-xs font-bold text-slate-900">Visitor Flow &amp; Speed-Gates</div>
                      <div className="text-[11px] text-slate-500">WhatsApp QR passes &amp; turnstile integration</div>
                    </Link>
                    <Link href="/operate/compliance" className="block p-2 rounded-xl hover:bg-teal-50/60 transition-colors">
                      <div className="text-xs font-bold text-slate-900">Statutory Compliance Calendar</div>
                      <div className="text-[11px] text-slate-500">48 Pre-configured commercial tower licenses</div>
                    </Link>
                    <Link href="/vc/dashboard" className="block p-2 rounded-xl bg-teal-50/70 border border-teal-200/80 hover:bg-teal-100/70 transition-colors">
                      <div className="text-xs font-black text-[#0D7B6C] flex items-center justify-between">
                        <span>Visitor &amp; Compliance Center</span>
                        <span className="text-[9px] bg-[#0D7B6C] text-white px-1.5 py-0.5 rounded font-extrabold">Live Hub</span>
                      </div>
                      <div className="text-[11px] text-slate-600">Dual-mode console · Live speed-gates &amp; tower governance</div>
                    </Link>
                    <Link href="/operate/ppm" className="block p-2 rounded-xl hover:bg-teal-50/60 transition-colors">
                      <div className="text-xs font-bold text-slate-900">52-Week PPM &amp; CAFM</div>
                      <div className="text-[11px] text-slate-500">Equipment servicing matrices &amp; QR passports</div>
                    </Link>
                    <Link href="/operate/lease-crm" className="block p-2 rounded-xl hover:bg-teal-50/60 transition-colors">
                      <div className="text-xs font-bold text-slate-900">Commercial Lease CRM</div>
                      <div className="text-[11px] text-slate-500">Stacking plans, LOI generator, deal velocity</div>
                    </Link>
                    <Link href="/operate/helpdesk" className="block p-2 rounded-xl hover:bg-teal-50/60 transition-colors">
                      <div className="text-xs font-bold text-slate-900">Tenant Helpdesk &amp; Rooms</div>
                      <div className="text-[11px] text-slate-500">10-Sec QR dispatch &amp; boardroom booking</div>
                    </Link>
                  </div>
                </div>
              </div>

              {/* All Modules Hub */}
              <Link
                href="/operate"
                className={`hover:text-[#0D7B6C] transition-colors py-2 whitespace-nowrap ${
                  pathname === "/operate" ? "text-[#0D7B6C] font-extrabold" : ""
                }`}
              >
                Platform Overview
              </Link>

              {/* Pricing in Main Menu */}
              <Link
                href={getPricingHref()}
                className={`hover:text-[#0D7B6C] transition-colors py-2 whitespace-nowrap font-semibold ${
                  isPricingActive ? "text-[#0D7B6C] font-extrabold" : "text-slate-700"
                }`}
              >
                Pricing
              </Link>

              {/* Live Portal */}
              <Link
                href="/operate#saas-modules"
                className="hover:text-[#0D7B6C] transition-colors py-2 whitespace-nowrap flex items-center gap-1 font-bold text-[#0D7B6C]"
              >
                <span>Live Consoles</span>
                <ArrowRight size={13} />
              </Link>
            </>
          ) : isFmMarketplace ? (
            /* ========================================================================= */
            /* 2. FACILITY MANAGEMENT MARKETPLACE NAVIGATION                              */
            /* ========================================================================= */
            <>
              {/* FM Services Dropdown */}
              <div className="relative group py-2">
                <Link
                  href="/fm-marketplace"
                  className="text-[#0F8B7D] font-extrabold flex items-center gap-1 cursor-pointer"
                >
                  <span>FM Services</span>
                  <ChevronDown size={13} className="text-[#0F8B7D] group-hover:rotate-180 transition-transform" />
                </Link>
                <div className="absolute top-full left-0 w-[320px] bg-white border border-slate-200 rounded-2xl shadow-xl p-3 opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 z-50 text-slate-900">
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 px-2 py-1">
                    Facility Trades &amp; AMCs
                  </div>
                  <div className="space-y-1">
                    <Link href="/fm-marketplace" className="block p-2 rounded-xl hover:bg-teal-50/60 transition-colors">
                      <div className="text-xs font-bold text-slate-900">All FM Services &amp; AMCs</div>
                      <div className="text-[11px] text-slate-500">Pre-vetted vendors across 8 trades</div>
                    </Link>
                    <Link href="/fm-marketplace?category=hvac" className="block p-2 rounded-xl hover:bg-teal-50/60 transition-colors">
                      <div className="text-xs font-bold text-slate-900">HVAC &amp; Chiller</div>
                      <div className="text-[11px] text-slate-500">Repair · Maintenance · Annual AMC · Overhauls</div>
                    </Link>
                    <Link href="/fm-marketplace?category=housekeeping" className="block p-2 rounded-xl hover:bg-teal-50/60 transition-colors">
                      <div className="text-xs font-bold text-slate-900">Housekeeping &amp; Deep Cleaning</div>
                      <div className="text-[11px] text-slate-500">Façade cleaning &amp; mechanized hygiene</div>
                    </Link>
                    <Link href="/fm-marketplace?category=mep" className="block p-2 rounded-xl hover:bg-teal-50/60 transition-colors">
                      <div className="text-xs font-bold text-slate-900">MEP, Electrical &amp; DG Sets</div>
                      <div className="text-[11px] text-slate-500">Power backup &amp; electrical safety audits</div>
                    </Link>
                    <Link href="/fm-marketplace?category=security" className="block p-2 rounded-xl hover:bg-teal-50/60 transition-colors">
                      <div className="text-xs font-bold text-slate-900">PSARA Guarding &amp; Security</div>
                      <div className="text-[11px] text-slate-500">Manned guarding &amp; surveillance</div>
                    </Link>
                  </div>
                </div>
              </div>

              <Link
                href="/fm-marketplace#vendors-directory"
                className="hover:text-[#0F8B7D] transition-colors py-2 whitespace-nowrap"
              >
                Find Vendors
              </Link>

              <Link
                href="/fm-marketplace#rfq-section"
                className="hover:text-[#0F8B7D] transition-colors py-2 whitespace-nowrap"
              >
                Post an RFQ
              </Link>

              <Link
                href="/vendor/register"
                className="hover:text-[#0F8B7D] transition-colors py-2 whitespace-nowrap font-bold text-[#0F8B7D]"
              >
                Join as Vendor
              </Link>

              <Link
                href="/fm-marketplace#how-it-works"
                className="hover:text-[#0F8B7D] transition-colors py-2 whitespace-nowrap"
              >
                How It Works
              </Link>
            </>
          ) : (
            /* ========================================================================= */
            /* 3. STANDARD OFFICE / CRE PROPERTY MARKETPLACE & GLOBAL NAVIGATION          */
            /* ========================================================================= */
            <>
              {/* Property Marketplace Dropdown */}
              <div className="relative group py-2">
                <Link
                  href="/marketplace"
                  className={`hover:text-[#0F8B7D] transition-colors flex items-center gap-1 cursor-pointer ${
                    activePath === "/marketplace" ? "text-[#0F8B7D] font-extrabold" : ""
                  }`}
                >
                  <span>Property Marketplace</span>
                  <ChevronDown size={13} className="text-slate-400 group-hover:text-[#0F8B7D] group-hover:rotate-180 transition-transform" />
                </Link>
                <div className="absolute top-full left-0 w-[300px] bg-white border border-slate-200 rounded-2xl shadow-xl p-3 opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 z-50">
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 px-2 py-1">
                    Commercial Spaces
                  </div>
                  <div className="space-y-1">
                    <Link href="/marketplace" className="block p-2 rounded-xl hover:bg-teal-50/60 transition-colors">
                      <div className="text-xs font-bold text-slate-900">All Commercial Spaces</div>
                      <div className="text-[11px] text-slate-500">Search verified Grade-A offices</div>
                    </Link>
                    <Link href="/marketplace?type=managed" className="block p-2 rounded-xl hover:bg-teal-50/60 transition-colors">
                      <div className="text-xs font-bold text-slate-900">Managed Offices</div>
                      <div className="text-[11px] text-slate-500">Fully furnished, turnkey enterprise suites</div>
                    </Link>
                    <Link href="/marketplace?type=coworking" className="block p-2 rounded-xl hover:bg-teal-50/60 transition-colors">
                      <div className="text-xs font-bold text-slate-900">Coworking &amp; Shared Desks</div>
                      <div className="text-[11px] text-slate-500">Flexible desks &amp; private team cabins</div>
                    </Link>
                    <Link href="/marketplace?type=campus" className="block p-2 rounded-xl hover:bg-teal-50/60 transition-colors">
                      <div className="text-xs font-bold text-slate-900">Enterprise Tech Campuses</div>
                      <div className="text-[11px] text-slate-500">Large floor plates (25,000+ sq.ft.)</div>
                    </Link>
                    <hr className="border-slate-100 my-1.5" />
                    <Link href="/marketplace/list-space" className="block p-2 rounded-xl hover:bg-slate-50 transition-colors text-xs font-bold text-[#0F8B7D]">
                      + List Your Commercial Space
                    </Link>
                    <Link href="/dashboard/leasing" className="block p-2 rounded-xl hover:bg-slate-50 transition-colors text-xs font-bold text-amber-800">
                      Join as Broker (45d Commission)
                    </Link>
                  </div>
                </div>
              </div>

              {/* FM Services Marketplace */}
              <div className="relative group py-2">
                <Link
                  href="/fm-marketplace"
                  className={`hover:text-[#0F8B7D] transition-colors flex items-center gap-1 cursor-pointer ${
                    activePath === "/fm-marketplace" ? "text-[#0F8B7D] font-extrabold" : ""
                  }`}
                >
                  <span>FM Marketplace</span>
                  <ChevronDown size={13} className="text-slate-400 group-hover:text-[#0F8B7D] group-hover:rotate-180 transition-transform" />
                </Link>
                <div className="absolute top-full left-0 w-[280px] bg-white border border-slate-200 rounded-2xl shadow-xl p-3 opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 z-50">
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 px-2 py-1">
                    Facility Management
                  </div>
                  <div className="space-y-1">
                    <Link href="/fm-marketplace" className="block p-2 rounded-xl hover:bg-teal-50/60 transition-colors">
                      <div className="text-xs font-bold text-slate-900">Explore FM Vendors</div>
                      <div className="text-[11px] text-slate-500">HVAC, MEP, Security, Cleaning AMCs</div>
                    </Link>
                    <hr className="border-slate-100 my-1.5" />
                    <Link href="/vendor/register" className="block p-2 rounded-xl hover:bg-teal-50 transition-colors text-xs font-bold text-[#0F8B7D] flex items-center justify-between">
                      <span>Register as Vendor</span>
                      <span className="text-[9.5px] bg-teal-100 text-[#0F8B7D] px-1.5 py-0.5 rounded font-black">Escrow</span>
                    </Link>
                  </div>
                </div>
              </div>

              {/* Property Management */}
              <Link
                href="/manage"
                className={`hover:text-[#0F8B7D] transition-colors py-2 whitespace-nowrap ${
                  pathname === "/manage" ? "text-[#0F8B7D] font-extrabold" : ""
                }`}
              >
                Property Management
              </Link>

              {/* Operations Suite Dropdown */}
              <div className="relative group py-2">
                <Link
                  href="/operate"
                  className="hover:text-[#0F8B7D] transition-colors flex items-center gap-1 cursor-pointer"
                >
                  <span>Operations Suite</span>
                  <ChevronDown size={13} className="text-slate-400 group-hover:text-[#0F8B7D] group-hover:rotate-180 transition-transform" />
                </Link>
                <div className="absolute top-full left-0 w-[320px] bg-white border border-slate-200 rounded-2xl shadow-xl p-3 opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 z-50">
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 px-2 py-1 flex items-center justify-between">
                    <span>CRE &amp; FM SaaS Modules</span>
                    <Link href="/operate" className="text-[#0F8B7D] hover:underline font-bold text-[10px]">
                      View Hub &rarr;
                    </Link>
                  </div>
                  <div className="space-y-1">
                    <Link href="/operate/rent-roll" className="block p-2 rounded-xl hover:bg-teal-50/60 transition-colors">
                      <div className="text-xs font-bold text-slate-900">Rent Roll &amp; Billing</div>
                      <div className="text-[11px] text-slate-500">Auto escalations, CAM pooling, bank escrow</div>
                    </Link>
                    <Link href="/operate/compliance" className="block p-2 rounded-xl hover:bg-teal-50/60 transition-colors">
                      <div className="text-xs font-bold text-slate-900">Statutory Compliance Calendar</div>
                      <div className="text-[11px] text-slate-500">48 Pre-configured commercial tower licenses</div>
                    </Link>
                    <Link href="/operate/ppm" className="block p-2 rounded-xl hover:bg-teal-50/60 transition-colors">
                      <div className="text-xs font-bold text-slate-900">52-Week PPM &amp; CAFM</div>
                      <div className="text-[11px] text-slate-500">Equipment servicing matrices &amp; QR passports</div>
                    </Link>
                    <Link href="/operate/visitors" className="block p-2 rounded-xl hover:bg-teal-50/60 transition-colors">
                      <div className="text-xs font-bold text-slate-900">Visitor Flow &amp; Speed-Gates</div>
                      <div className="text-[11px] text-slate-500">WhatsApp QR passes &amp; turnstile integration</div>
                    </Link>
                    <Link href="/operate/lease-crm" className="block p-2 rounded-xl hover:bg-teal-50/60 transition-colors">
                      <div className="text-xs font-bold text-slate-900">Commercial Lease CRM</div>
                      <div className="text-[11px] text-slate-500">Stacking plans, LOI generator, deal velocity</div>
                    </Link>
                    <Link href="/operate/helpdesk" className="block p-2 rounded-xl hover:bg-teal-50/60 transition-colors">
                      <div className="text-xs font-bold text-slate-900">Tenant Helpdesk &amp; Rooms</div>
                      <div className="text-[11px] text-slate-500">10-Sec QR dispatch &amp; boardroom booking</div>
                    </Link>
                  </div>
                </div>
              </div>

              {/* Company Dropdown */}
              <div className="relative group py-2">
                <button className="hover:text-[#0F8B7D] transition-colors flex items-center gap-1 cursor-pointer">
                  <span>Company</span>
                  <ChevronDown size={13} className="text-slate-400 group-hover:text-[#0F8B7D] group-hover:rotate-180 transition-transform" />
                </button>
                <div className="absolute top-full right-0 w-52 bg-white border border-slate-200 rounded-2xl shadow-xl p-2 opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 z-50">
                  <Link href="/about" className="block p-2 rounded-xl hover:bg-slate-50 text-xs font-bold text-slate-900">
                    About OfficeX
                  </Link>
                  <Link href="/careers" className="block p-2 rounded-xl hover:bg-slate-50 text-xs font-bold text-slate-900">
                    Careers
                  </Link>
                  <Link href="/resources" className="block p-2 rounded-xl hover:bg-slate-50 text-xs font-bold text-slate-900">
                    Resources &amp; Insights
                  </Link>
                  <Link href="/faq" className="block p-2 rounded-xl hover:bg-slate-50 text-xs font-bold text-slate-900">
                    FAQs
                  </Link>
                  <Link href="/contact" className="block p-2 rounded-xl hover:bg-slate-50 text-xs font-bold text-[#0F8B7D]">
                    Contact Us
                  </Link>
                </div>
              </div>
            </>
          )}
        </nav>

        {/* Right: Actions — Context-aware for active SaaS subscribers vs visitors */}
        <div className="hidden md:flex items-center justify-end gap-2 xl:gap-2.5 shrink-0">
          <HeaderAuthButton loginContext={loginContext} redirectUrl={pathname || activePath || "/"} onSignInClick={onSignInClick} />
          {hasActiveSub && (standaloneProduct || isOperate || isVisitorCompliance) ? (
            <Link
              href={standaloneProduct ? standaloneProduct.consoleHref : "/operate#saas-modules"}
              className="px-4 py-2 rounded-lg bg-[#0F8B7D] hover:bg-[#0c7368] text-white text-xs font-bold shadow-xs transition-all cursor-pointer whitespace-nowrap flex items-center gap-1.5"
            >
              <span>{standaloneProduct ? standaloneProduct.consoleLabel : "Open Workspace"}</span>
              <ArrowRight size={13} />
            </Link>
          ) : (
            <button
              type="button"
              onClick={() => setEnquiryOpen(true)}
              className="px-4 py-2 rounded-lg bg-[#0F8B7D] hover:bg-[#0c7368] text-white text-xs font-bold shadow-xs transition-all cursor-pointer whitespace-nowrap"
            >
              Enquire
            </button>
          )}
        </div>

        {/* Mobile Menu Button */}
        <button
          className="md:hidden p-1 text-slate-700 hover:text-slate-900"
          onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          aria-label="Toggle navigation menu"
        >
          {mobileMenuOpen ? <X size={22} /> : <Menu size={22} />}
        </button>
      </header>

      {/* Mobile Nav Overlay */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 bg-white pt-20 px-6 flex flex-col gap-4 md:hidden text-slate-900 shadow-2xl animate-fadeIn overflow-y-auto pb-10">
          <div className="flex items-center gap-2 mb-2">
            <Image
              src="/logo-removebg-preview.png"
              alt="OfficeX Logo"
              width={38}
              height={38}
              className="object-contain"
              style={{ width: "auto", height: "29px" }}
            />
            <Image
              src="/name-removebg-preview.png"
              alt="OfficeX"
              width={130}
              height={28}
              className="object-contain"
              style={{ width: "auto", height: "25px" }}
            />
          </div>

          {standaloneProduct ? (
            <>
              <div className="text-[11px] font-black uppercase tracking-wider text-[#0D7B6C] bg-teal-50 px-3 py-1.5 rounded-lg self-start">
                {standaloneProduct.label}
              </div>
              <Link href={standaloneProduct.overviewHref} onClick={() => setMobileMenuOpen(false)} className="text-left text-base font-bold text-slate-900 hover:text-[#0D7B6C]">
                Overview
              </Link>
              <Link href={standaloneProduct.featuresHref} onClick={() => setMobileMenuOpen(false)} className="text-left text-base font-bold text-slate-700 hover:text-[#0D7B6C]">
                Features
              </Link>
              <Link
                href={
                  hasActiveSub && standaloneProduct.prefix === "/operate/rent-roll"
                    ? "/operate/subscription"
                    : standaloneProduct.pricingHref
                }
                onClick={() => setMobileMenuOpen(false)}
                className="text-left text-base font-bold text-[#0D7B6C]"
              >
                {hasActiveSub ? "Active Plan" : "Pricing & Plans"}
              </Link>
              <Link href={standaloneProduct.consoleHref} onClick={() => setMobileMenuOpen(false)} className="text-left text-base font-bold text-slate-800 hover:text-[#0D7B6C]">
                {standaloneProduct.consoleLabel} &rarr;
              </Link>
            </>
          ) : isOperate ? (
            <>
              <Link href="/operate" onClick={() => setMobileMenuOpen(false)} className="text-left text-base font-bold text-[#0D7B6C]">
                Platform Overview
              </Link>
              {hasActiveSub ? (
                <Link
                  href="/operate#saas-modules"
                  onClick={() => setMobileMenuOpen(false)}
                  className="text-left text-base font-bold text-[#0D7B6C]"
                >
                  Open Live Consoles
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    if (onSignInClick) onSignInClick();
                    else router.push("/login?context=operate&redirect=/operate");
                  }}
                  className="text-left text-base font-bold text-[#0D7B6C] cursor-pointer"
                >
                  Live Portal Demo
                </button>
              )}
              <div className="py-2 border-y border-slate-100 flex flex-col gap-2">
                <div className="text-[10px] font-black uppercase tracking-wider text-slate-400">Operating Modules</div>
                <Link href="/operate/rent-roll" onClick={() => setMobileMenuOpen(false)} className="text-left text-xs font-semibold text-slate-700 hover:text-[#0D7B6C]">
                  · Rent Roll &amp; Billing
                </Link>
                <Link href={getPricingHref()} onClick={() => setMobileMenuOpen(false)} className="text-left text-xs font-semibold text-slate-700 hover:text-[#0D7B6C]">
                  · Pricing &amp; Plans
                </Link>
                <Link href="/operate/compliance" onClick={() => setMobileMenuOpen(false)} className="text-left text-xs font-semibold text-slate-700 hover:text-[#0D7B6C]">
                  · Statutory Compliance Calendar
                </Link>
                <Link href="/operate/ppm" onClick={() => setMobileMenuOpen(false)} className="text-left text-xs font-semibold text-slate-700 hover:text-[#0D7B6C]">
                  · 52-Week PPM &amp; CAFM
                </Link>
                <Link href="/operate/visitors" onClick={() => setMobileMenuOpen(false)} className="text-left text-xs font-semibold text-slate-700 hover:text-[#0D7B6C]">
                  · Visitor Flow &amp; Speed-Gates
                </Link>
                <Link href="/operate/lease-crm" onClick={() => setMobileMenuOpen(false)} className="text-left text-xs font-semibold text-slate-700 hover:text-[#0D7B6C]">
                  · Commercial Lease CRM
                </Link>
                <Link href="/operate/helpdesk" onClick={() => setMobileMenuOpen(false)} className="text-left text-xs font-semibold text-slate-700 hover:text-[#0D7B6C]">
                  · Tenant Helpdesk &amp; Rooms
                </Link>
              </div>
            </>
          ) : isFmMarketplace ? (
            <>
              <Link href="/marketplace" onClick={() => setMobileMenuOpen(false)} className="text-left text-base font-bold hover:text-[#0F8B7D]">Find Commercial Space</Link>
              <Link href="/fm-marketplace" onClick={() => setMobileMenuOpen(false)} className="text-left text-base font-bold hover:text-[#0F8B7D]">FM Vendor Marketplace</Link>
              <Link href="/marketplace/list-space" onClick={() => setMobileMenuOpen(false)} className="text-left text-base font-bold text-[#0F8B7D]">List Your Space</Link>
              <Link href="/vendor/register" onClick={() => setMobileMenuOpen(false)} className="text-left text-base font-bold text-[#0F8B7D] flex items-center justify-between">
                <span>Register as Vendor</span>
                <span className="text-xs bg-teal-100 px-2 py-0.5 rounded text-[#0F8B7D] font-bold">Escrow Hub</span>
              </Link>
              <Link href="/operate" onClick={() => setMobileMenuOpen(false)} className="text-left text-base font-bold text-[#0D7B6C]">Operations Suite</Link>
              <Link href="/fm-marketplace#how-it-works" onClick={() => setMobileMenuOpen(false)} className="text-left text-base font-bold hover:text-[#0F8B7D]">
                How It Works
              </Link>
            </>
          ) : (
            <>
              <Link href="/marketplace" onClick={() => setMobileMenuOpen(false)} className="text-left text-base font-bold hover:text-[#0F8B7D]">
                Find Office Spaces
              </Link>
              {!isOfficeMarketplace && (
                <Link href="/fm-marketplace" onClick={() => setMobileMenuOpen(false)} className="text-left text-base font-bold hover:text-[#0F8B7D]">
                  FM Services Marketplace
                </Link>
              )}
              <div className="py-2 border-y border-slate-100 flex flex-col gap-2">
                <div className="text-[10px] font-black uppercase tracking-wider text-slate-400">SaaS Products</div>
                <Link href="/operate" onClick={() => setMobileMenuOpen(false)} className="text-left text-sm font-bold text-[#0F8B7D]">
                  All SaaS Modules (Hub)
                </Link>
                <Link href="/operate/rent-roll" onClick={() => setMobileMenuOpen(false)} className="text-left text-xs font-semibold text-slate-700 hover:text-[#0F8B7D]">
                  · Rent Roll &amp; Billing
                </Link>
                <Link href="/operate/compliance" onClick={() => setMobileMenuOpen(false)} className="text-left text-xs font-semibold text-slate-700 hover:text-[#0F8B7D]">
                  · Statutory Compliance Calendar
                </Link>
                <Link href="/operate/ppm" onClick={() => setMobileMenuOpen(false)} className="text-left text-xs font-semibold text-slate-700 hover:text-[#0F8B7D]">
                  · 52-Week PPM &amp; CAFM
                </Link>
                <Link href="/operate/visitors" onClick={() => setMobileMenuOpen(false)} className="text-left text-xs font-semibold text-slate-700 hover:text-[#0F8B7D]">
                  · Visitor Flow &amp; Speed-Gates
                </Link>
                <Link href="/operate/lease-crm" onClick={() => setMobileMenuOpen(false)} className="text-left text-xs font-semibold text-slate-700 hover:text-[#0F8B7D]">
                  · Commercial Lease CRM
                </Link>
                <Link href="/operate/helpdesk" onClick={() => setMobileMenuOpen(false)} className="text-left text-xs font-semibold text-slate-700 hover:text-[#0F8B7D]">
                  · Tenant Helpdesk &amp; Rooms
                </Link>
              </div>
              <Link href="/marketplace/list-space" onClick={() => setMobileMenuOpen(false)} className="text-left text-base font-bold text-[#0F8B7D]">
                List Your Space
              </Link>
              <Link href="/dashboard/leasing" onClick={() => setMobileMenuOpen(false)} className="text-left text-base font-bold text-amber-700 flex items-center justify-between">
                <span>Join as Broker</span>
                <span className="text-[10px] bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full">45d Payout</span>
              </Link>
              <Link href="/about" onClick={() => setMobileMenuOpen(false)} className="text-left text-base font-bold hover:text-[#0F8B7D]">
                About OfficeX
              </Link>
            </>
          )}

          <hr className="border-slate-200 my-2" />
          <div className="py-1">
            <HeaderAuthButton
              loginContext={loginContext}
              redirectUrl={pathname || activePath || "/"}
              onSignInClick={() => {
                setMobileMenuOpen(false);
                if (onSignInClick) onSignInClick();
              }}
            />
          </div>
          {hasActiveSub && (standaloneProduct || isOperate || isVisitorCompliance) ? (
            <Link
              href={standaloneProduct ? standaloneProduct.consoleHref : "/operate#saas-modules"}
              onClick={() => setMobileMenuOpen(false)}
              className="w-full py-3 rounded-xl bg-[#0F8B7D] text-white font-bold text-center shadow-md cursor-pointer text-sm block"
            >
              {standaloneProduct ? `${standaloneProduct.consoleLabel} →` : "Open Workspace →"}
            </Link>
          ) : (
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                setEnquiryOpen(true);
              }}
              className="w-full py-3 rounded-xl bg-[#0F8B7D] text-white font-bold text-center shadow-md cursor-pointer text-sm"
            >
              Enquire
            </button>
          )}
        </div>
      )}

      {/* Slide-in enquiry form triggered by Talk to Sales */}
      <EnquirySlideIn
        isOpen={enquiryOpen}
        onClose={() => setEnquiryOpen(false)}
      />
    </>
  );
}
