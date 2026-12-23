"use client";

import React, { useState, useEffect, Suspense } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter, useSearchParams } from "next/navigation";
import {
  CheckCircle2,
  ArrowRight,
  Sparkles,
  ShieldCheck,
  Lock,
  Building2,
  Clock,
  Wrench,
  Layers,
  HelpCircle,
  FileCheck2
} from "lucide-react";
import HeroSection from "@/components/marketing/HeroSection";
import FAQAccordion from "@/components/marketing/FAQAccordion";
import EnquirySlideIn from "@/components/marketing/EnquirySlideIn";
import EnquiryForm from "@/components/marketing/EnquiryForm";
import MarketingHeader from "@/components/marketing/MarketingHeader";
import Footer from "@/components/Footer";
import { fetchUniversalPortfolioSqft } from "@/lib/portfolio-area";
import { getClientUserEmail, getClientAuthHeaders } from "@/lib/auth-storage";
import { supabase } from "@/lib/supabase";

function PricingPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [slideInOpen, setSlideInOpen] = useState(false);
  const [selectedAudience, setSelectedAudience] = useState<string>("Commercial Property Portfolio");
  const [minPortfolioSqft, setMinPortfolioSqft] = useState<number>(0);
  const [adminRate, setAdminRate] = useState<number>(1);
  const [subStatus, setSubStatus] = useState<any>(null);
  const [isSubscribed, setIsSubscribed] = useState(false);

  useEffect(() => {
    async function checkActiveSubscription() {
      try {
        let email = getClientUserEmail();
        if (!email) {
          const { data: { session } } = await supabase.auth.getSession();
          if (session?.user?.email) email = session.user.email.toLowerCase().trim();
        }
        if (email) {
          const res = await fetch(`/api/subscription/status?email=${encodeURIComponent(email)}`, {
            headers: { ...getClientAuthHeaders(), "x-user-email": email },
            cache: "no-store",
          });
          if (res.ok) {
            const data = await res.json();
            setSubStatus(data);
            if (data?.subscribed && data.plan !== "none" && data.plan !== "free") {
              setIsSubscribed(true);
            }
          }
        }
      } catch {}
    }
    checkActiveSubscription();
  }, []);

  useEffect(() => {
    fetch("/api/pricing")
      .then((r) => r.json())
      .then((data) => {
        const r = data?.pricing?.standaloneModules?.rentRoll?.ratePerSqft;
        if (r && Number(r) > 0) setAdminRate(Number(r));
      })
      .catch(() => {});

    if (typeof window !== "undefined") {
      const paramSqft = Number(searchParams?.get("min_sqft") || 0);
      const storedSqft = Number(localStorage.getItem("officex_total_portfolio_sqft") || 0);
      const eff = Math.max(paramSqft, storedSqft);
      if (eff > 0) {
        setMinPortfolioSqft(eff);
      } else {
        fetchUniversalPortfolioSqft().then((val) => {
          if (val > 0) setMinPortfolioSqft(val);
        });
      }
    }
  }, [searchParams]);

  const openAudienceEnquiry = (audienceName: string) => {
    setSelectedAudience(audienceName);
    setSlideInOpen(true);
  };

  const pricingFaqs = [
    {
      q: "When will public pricing be officially revealed?",
      a: "Public subscription tiers are scheduled to launch following our closed enterprise beta rollout. In the meantime, custom commercial terms tailored to your square footage and operational scope are actively available upon request."
    },
    {
      q: "Can I get a custom commercial proposal today?",
      a: "Yes. Our enterprise advisory team provides comprehensive, confidential commercial proposals within 24 business hours based on your leasable area, number of assets, and required software modules."
    },
    {
      q: "What advantages do early charter partners receive?",
      a: "Early partners receive grandfathered launch-tier pricing for up to 3 years, prioritized feature onboarding, dedicated account directors, and waived initial asset ingestion fees."
    },
    {
      q: "How does escrow pricing work in the Marketplace?",
      a: "For all procurement and contractor work orders executed through OfficeX Marketplace, milestone-based funds are held in a secure, audited escrow account and released only upon explicit digital completion sign-off."
    },
    {
      q: "Are pilot trials available for commercial office towers?",
      a: "Yes. We offer qualified Grade-A commercial properties a 30-day guided pilot encompassing visitor speed-gate management, automated rent roll generation, and compliance radar tracking."
    }
  ];

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 font-sans">
      {/* Universal Sticky Marketing Header */}
      <MarketingHeader activePath="/pricing" />

      {/* Hero */}
      <HeroSection
        badge="OFFICEX PLATFORM PRICING"
        headline="Pricing Across OfficeX Platforms"
        subheadline="Explore live module-wise and package-wise pricing for OfficeX Operate (Rent Roll & CAFM). Office Marketplace and FM Marketplace are currently free during launch while long-term plans are finalized."
        primaryCta={{ label: "View Operate Pricing", href: "/operate/pricing" }}
        secondaryCta={{ label: "Request Custom Proposal", href: "#custom-quote" }}
        bgImage="/images/work_pricing_agreement.jpg"
        visualMetrics={[
          { label: "OfficeX Operate", value: "Live Plans" },
          { label: "Office Marketplace", value: "Free · TBD" },
          { label: "FM Marketplace", value: "Free · TBD" }
        ]}
      />

      {/* Coming Soon Announcement & Early Partner Cards */}
      <section className="py-16 md:py-24 bg-[#F8FAFC] border-t border-b border-slate-200 px-4 md:px-6 w-full max-w-full overflow-hidden">
        <div className="max-w-7xl mx-auto w-full">
          
          {/* Header Banner */}
          <div className="text-center max-w-3xl mx-auto mb-10 md:mb-14">
            <span className="text-[11px] md:text-xs font-black uppercase tracking-widest text-[#0F8B7D] bg-teal-50 px-3.5 py-1 rounded-full border border-teal-200">
              TRANSPARENT COMMERCIAL PRICING
            </span>
            <h2 className="text-2xl sm:text-3xl md:text-4xl font-black text-slate-900 tracking-tight mt-3">
              Tailored Commercials Built Around Your Scale
            </h2>
            <p className="text-slate-600 font-medium text-xs sm:text-sm md:text-base mt-3 leading-relaxed">
              Choose a standalone SaaS module, the full All-In-One CAFM package, or request an enterprise proposal below.
            </p>
            <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-3">
              <Link
                href="/operate/pricing"
                className="w-full sm:w-auto px-5 py-3 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7367] text-white text-xs sm:text-sm font-extrabold shadow-sm transition inline-flex items-center justify-center gap-2"
              >
                <Layers size={15} />
                <span>View Module &amp; Package Pricing</span>
                <ArrowRight size={14} />
              </Link>
              <Link
                href="/operate/rent-roll/pricing"
                className="w-full sm:w-auto px-5 py-3 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-900 text-xs sm:text-sm font-extrabold transition inline-flex items-center justify-center gap-2"
              >
                <Building2 size={15} className="text-[#0F8B7D]" />
                <span>Rent Roll Pricing (₹1/sq.ft/mo)</span>
                <ArrowRight size={14} />
              </Link>
            </div>
          </div>

          {/* Portfolio Scale Banner (When user has registered properties) */}
          {isSubscribed ? (
            <div className="mb-10 max-w-4xl mx-auto p-5 rounded-3xl bg-emerald-50 border-2 border-emerald-300 text-emerald-950 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-sm">
              <div className="flex items-start sm:items-center gap-3.5">
                <div className="w-12 h-12 rounded-2xl bg-white text-emerald-700 flex items-center justify-center font-bold shrink-0 border border-emerald-200 shadow-2xs">
                  <CheckCircle2 size={24} />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-black text-base text-slate-900">
                      Active OfficeX Subscription
                    </span>
                    <span className="text-[10px] font-black uppercase tracking-wider bg-emerald-200 text-emerald-900 px-2.5 py-0.5 rounded-full">
                      Plan: {subStatus?.plan || "Commercial Active"}
                    </span>
                  </div>
                  <p className="text-xs text-emerald-900 mt-1 font-semibold">
                    Your institutional workspace is fully licensed and active.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => router.push("/properties/rent-roll")}
                className="px-6 py-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-black uppercase tracking-wider transition shadow-sm flex items-center gap-2 shrink-0 cursor-pointer"
              >
                <span>Enter Rent Roll Dashboard →</span>
              </button>
            </div>
          ) : minPortfolioSqft > 0 && (() => {
            const minMonthly = Math.round(minPortfolioSqft * adminRate);
            const minAnnualTotal = minMonthly * 12;

            return (
              <div className="mb-10 max-w-4xl mx-auto p-4 sm:p-5 rounded-3xl bg-teal-50 border-2 border-teal-300 text-teal-950 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-sm animate-in fade-in">
                <div className="flex items-start sm:items-center gap-3.5">
                  <div className="w-12 h-12 rounded-2xl bg-white text-[#0F8B7D] flex items-center justify-center font-bold shrink-0 border border-teal-200 shadow-2xs">
                    <Building2 size={24} />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-black text-sm sm:text-base text-slate-900">
                        Registered Property Area: {minPortfolioSqft.toLocaleString()} Sq.Ft
                      </span>
                      <span className="text-[10px] font-black uppercase tracking-wider bg-teal-200 text-teal-900 px-2 py-0.5 rounded-full">
                        Portfolio Scale Floor Active
                      </span>
                    </div>
                    <p className="text-xs text-teal-900 mt-1 font-semibold">
                      Rate: <strong className="text-slate-950 font-black">₹{adminRate.toFixed(2)} / Sq.Ft / Month</strong> (₹{minMonthly.toLocaleString("en-IN")} / mo).
                    </p>
                    <p className="text-[11px] text-teal-700 mt-0.5">
                      Formula: {minPortfolioSqft.toLocaleString()} Sq.Ft × ₹{adminRate.toFixed(2)} / sq.ft / month
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    router.push(`/operate/subscription?sqft=${minPortfolioSqft}`);
                  }}
                  className="px-5 py-3 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7367] text-white text-xs font-black uppercase tracking-wider transition shadow-sm flex items-center gap-2 shrink-0 cursor-pointer self-start sm:self-auto"
                >
                  <Sparkles size={14} />
                  <span>Subscribe ₹{minMonthly.toLocaleString("en-IN")}/mo ({minPortfolioSqft.toLocaleString()} Sq.Ft) →</span>
                </button>
              </div>
            );
          })()}

          {/* 3 Official OfficeX Pillar Pricing Cards */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 md:gap-8 items-stretch max-w-6xl mx-auto">

            {/* Card 1: OfficeX Operate (SaaS Suite — Live Module & Package Pricing) */}
            <div className="rounded-3xl p-6 sm:p-8 border-2 border-[#0F8B7D] bg-white flex flex-col justify-between relative shadow-xl scale-100 lg:scale-[1.03] hover:shadow-2xl transition-all">
              <span className="absolute -top-3 left-1/2 transform -translate-x-1/2 px-4 py-1 rounded-full bg-[#0F8B7D] text-white text-[10px] font-black uppercase tracking-widest shadow-md whitespace-nowrap">
                LIVE PRICING · SAAS SUITE
              </span>
              <div>
                <div className="w-10 h-10 rounded-2xl bg-teal-50 border border-teal-200 flex items-center justify-center text-[#0F8B7D] mb-4">
                  <Layers size={20} />
                </div>
                <div className="inline-block text-[10px] font-extrabold uppercase tracking-wider text-[#0F8B7D] bg-teal-50 px-2.5 py-0.5 rounded-full mb-2">
                  Rent Roll &amp; CAFM Software
                </div>
                <h3 className="font-extrabold text-slate-900 text-lg sm:text-xl">
                  OfficeX Operate
                </h3>
                <p className="text-xs text-slate-500 mt-2 leading-relaxed">
                  Choose individual standalone SaaS modules or an all-in-one CAFM package scaled to your portfolio area.
                </p>

                <div className="my-6 p-4 rounded-2xl bg-teal-50/60 border border-teal-100">
                  <div className="text-xs font-bold text-teal-700 uppercase tracking-wider">Pricing Model</div>
                  <div className="text-base font-black text-slate-900 mt-0.5">
                    Packages &amp; Modules
                  </div>
                  <div className="text-[11px] text-teal-800 font-semibold mt-0.5">
                    Rent Roll from ₹{adminRate.toFixed(2)} / sq.ft / mo · Bundles available
                  </div>
                </div>

                <ul className="space-y-3 text-xs text-slate-600 font-semibold">
                  <li className="flex items-start gap-2">
                    <CheckCircle2 size={15} className="text-[#0F8B7D] shrink-0 mt-0.5" />
                    <span>Rent Roll, Billing Runs, GST/TDS &amp; Tenant Portal</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 size={15} className="text-[#0F8B7D] shrink-0 mt-0.5" />
                    <span>52-Week PPM, Asset QR &amp; Preventive Maintenance</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 size={15} className="text-[#0F8B7D] shrink-0 mt-0.5" />
                    <span>Visitor Flow, Speed-Gates &amp; Statutory Compliance</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 size={15} className="text-[#0F8B7D] shrink-0 mt-0.5" />
                    <span>Tenant Helpdesk, Meeting Rooms &amp; CAM True-Up</span>
                  </li>
                </ul>
              </div>

              <div className="flex flex-col gap-2 mt-8">
                {isSubscribed ? (
                  <>
                    <button
                      type="button"
                      onClick={() => router.push("/properties/rent-roll")}
                      className="w-full py-3.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-black text-xs transition-colors cursor-pointer flex items-center justify-center gap-2 shadow-sm"
                    >
                      <CheckCircle2 size={15} />
                      <span>✓ Active Subscription · Open Dashboard</span>
                    </button>
                    <Link
                      href="/operate/pricing"
                      className="w-full py-2.5 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 font-bold text-xs transition-colors text-center"
                    >
                      View All Modules &amp; Packages
                    </Link>
                  </>
                ) : (
                  <>
                    <Link
                      href="/operate/pricing"
                      className="w-full py-3.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white font-bold text-xs transition-colors shadow-md flex items-center justify-center gap-2"
                    >
                      <span>View Module &amp; Package Pricing</span>
                      <ArrowRight size={14} />
                    </Link>
                    <Link
                      href="/operate/rent-roll/pricing"
                      className="w-full py-2.5 rounded-xl border border-teal-200 bg-teal-50/50 hover:bg-teal-50 text-[#0F8B7D] font-bold text-xs transition-colors text-center"
                    >
                      Rent Roll Only (₹{adminRate.toFixed(2)} / sq.ft / mo) →
                    </Link>
                  </>
                )}
              </div>
            </div>

            {/* Card 2: Office Marketplace (Free / Pricing Not Finalized Yet) */}
            <div className="rounded-3xl p-6 sm:p-8 border border-slate-200 bg-white flex flex-col justify-between shadow-xs hover:shadow-xl hover:-translate-y-1 transition-all">
              <div>
                <div className="w-10 h-10 rounded-2xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-700 mb-4">
                  <Building2 size={20} />
                </div>
                <div className="inline-block text-[10px] font-extrabold uppercase tracking-wider text-slate-600 bg-slate-100 px-2.5 py-0.5 rounded-full mb-2">
                  Commercial Space Discovery
                </div>
                <h3 className="font-extrabold text-slate-900 text-lg sm:text-xl">
                  Office Marketplace
                </h3>
                <p className="text-xs text-slate-500 mt-2 leading-relaxed">
                  Discover, compare, and list commercial offices, coworking suites, and managed workspaces.
                </p>

                <div className="my-6 p-4 rounded-2xl bg-slate-50 border border-slate-200/80">
                  <div className="text-xs font-bold text-slate-400 uppercase tracking-wider">Pricing Model</div>
                  <div className="text-base font-black text-slate-900 mt-0.5">
                    Free Access · Plans TBD
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Currently free to browse &amp; list — paid plans not finalized yet
                  </div>
                </div>

                <ul className="space-y-3 text-xs text-slate-600 font-semibold">
                  <li className="flex items-start gap-2">
                    <CheckCircle2 size={15} className="text-[#0F8B7D] shrink-0 mt-0.5" />
                    <span>Free office space search &amp; requirement posting</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 size={15} className="text-[#0F8B7D] shrink-0 mt-0.5" />
                    <span>Zero listing fee for property owners &amp; operators</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 size={15} className="text-[#0F8B7D] shrink-0 mt-0.5" />
                    <span>Direct tenant inquiries &amp; site visit coordination</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Clock size={15} className="text-slate-400 shrink-0 mt-0.5" />
                    <span className="text-slate-500">Commercial listing / featured tiers to be announced</span>
                  </li>
                </ul>
              </div>

              <div className="flex flex-col gap-2 mt-8">
                <Link
                  href="/marketplace"
                  className="w-full py-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs transition-colors flex items-center justify-center gap-2 shadow-sm"
                >
                  <span>Explore Office Marketplace</span>
                  <ArrowRight size={14} />
                </Link>
                <button
                  type="button"
                  onClick={() => openAudienceEnquiry("Office Marketplace")}
                  className="w-full py-2.5 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 font-bold text-xs transition-colors cursor-pointer"
                >
                  Request Future Plan Updates
                </button>
              </div>
            </div>

            {/* Card 3: FM Marketplace (Free / Pricing Not Finalized Yet) */}
            <div className="rounded-3xl p-6 sm:p-8 border border-slate-200 bg-white flex flex-col justify-between shadow-xs hover:shadow-xl hover:-translate-y-1 transition-all">
              <div>
                <div className="w-10 h-10 rounded-2xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-700 mb-4">
                  <Wrench size={20} />
                </div>
                <div className="inline-block text-[10px] font-extrabold uppercase tracking-wider text-slate-600 bg-slate-100 px-2.5 py-0.5 rounded-full mb-2">
                  Vendors &amp; Facility RFQs
                </div>
                <h3 className="font-extrabold text-slate-900 text-lg sm:text-xl">
                  FM Marketplace
                </h3>
                <p className="text-xs text-slate-500 mt-2 leading-relaxed">
                  Connect with pre-vetted facility contractors across HVAC, MEP, housekeeping, security, and AMCs.
                </p>

                <div className="my-6 p-4 rounded-2xl bg-slate-50 border border-slate-200/80">
                  <div className="text-xs font-bold text-slate-400 uppercase tracking-wider">Pricing Model</div>
                  <div className="text-base font-black text-slate-900 mt-0.5">
                    Free Access · Plans TBD
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Currently free for vendors &amp; RFQs — paid plans not finalized yet
                  </div>
                </div>

                <ul className="space-y-3 text-xs text-slate-600 font-semibold">
                  <li className="flex items-start gap-2">
                    <CheckCircle2 size={15} className="text-[#0F8B7D] shrink-0 mt-0.5" />
                    <span>Zero listing fee for verified FM contractors</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 size={15} className="text-[#0F8B7D] shrink-0 mt-0.5" />
                    <span>Post RFQs &amp; compare quotes across 8 facility trades</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 size={15} className="text-[#0F8B7D] shrink-0 mt-0.5" />
                    <span>Work-order tracking &amp; milestone escrow readiness</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Clock size={15} className="text-slate-400 shrink-0 mt-0.5" />
                    <span className="text-slate-500">Vendor commission / partner tiers to be announced</span>
                  </li>
                </ul>
              </div>

              <div className="flex flex-col gap-2 mt-8">
                <Link
                  href="/fm-marketplace"
                  className="w-full py-3.5 rounded-xl bg-teal-50 hover:bg-teal-100 text-[#0F8B7D] border border-teal-200 font-bold text-xs transition-colors shadow-2xs flex items-center justify-center gap-2"
                >
                  <span>Explore FM Marketplace</span>
                  <ArrowRight size={14} />
                </Link>
                <button
                  type="button"
                  onClick={() => openAudienceEnquiry("FM Marketplace")}
                  className="w-full py-2.5 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 font-bold text-xs transition-colors cursor-pointer"
                >
                  Request Partner Updates
                </button>
              </div>
            </div>
          </div>

          {/* Charter Partner Privileges Strip */}
          <div className="mt-14 max-w-5xl mx-auto bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 shadow-xs">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-6 text-center md:text-left">
              <div className="flex flex-col gap-1">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#0F8B7D]">Privilege 01</span>
                <h4 className="text-sm font-bold text-slate-900">Grandfathered Rates</h4>
                <p className="text-xs text-slate-500">Locked-in launch terms for multi-year stability.</p>
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#0F8B7D]">Privilege 02</span>
                <h4 className="text-sm font-bold text-slate-900">Zero Ingestion Fee</h4>
                <p className="text-xs text-slate-500">Free digital migration of existing rent rolls &amp; CAD files.</p>
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#0F8B7D]">Privilege 03</span>
                <h4 className="text-sm font-bold text-slate-900">Dedicated Account Team</h4>
                <p className="text-xs text-slate-500">Direct Slack/WhatsApp hotline with solutions engineers.</p>
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#0F8B7D]">Privilege 04</span>
                <h4 className="text-sm font-bold text-slate-900">100% Escrow Security</h4>
                <p className="text-xs text-slate-500">Audited milestone protection for vendor work orders.</p>
              </div>
            </div>
          </div>

        </div>
      </section>

      {/* Pricing FAQs */}
      <FAQAccordion
        title="Frequently Asked Commercial Questions"
        subtitle="Common questions regarding proposal turnarounds, charter partner benefits, and escrow operations."
        faqs={pricingFaqs}
      />

      {/* Inline Enquiry Section */}
      <section id="custom-quote" className="py-16 md:py-24 bg-gradient-to-b from-teal-50/50 via-white to-slate-50 text-slate-900 border-t border-slate-200 px-4 md:px-6">
        <div className="max-w-4xl mx-auto">
          <div className="text-center mb-10">
            <span className="text-xs font-bold uppercase tracking-widest text-[#0F8B7D] bg-teal-50 px-3 py-1 rounded-full border border-teal-200">
              CUSTOM PROPOSALS &amp; ENQUIRIES
            </span>
            <h2 className="text-2xl sm:text-3xl md:text-4xl font-black tracking-tight mt-3 text-slate-900">
              Request Your Custom Commercial Proposal
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 mt-2">
              Our enterprise solutions team responds within 24 business hours with detailed scoping and commercials.
            </p>
          </div>
          <div className="bg-white text-slate-900 rounded-3xl p-6 sm:p-10 shadow-xl border border-slate-200">
            <EnquiryForm />
          </div>
        </div>
      </section>

      <Footer />

      <EnquirySlideIn
        isOpen={slideInOpen}
        onClose={() => setSlideInOpen(false)}
      />
    </div>
  );
}

export default function PricingPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F8FAFC]" />}>
      <PricingPageContent />
    </Suspense>
  );
}
