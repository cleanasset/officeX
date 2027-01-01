"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Building2,
  FileSpreadsheet,
  CheckCircle2,
  TrendingUp,
  ArrowRight,
  Receipt,
  FileText,
  AlertTriangle,
  ArrowUpRight,
  Landmark,
  Calculator,
  RefreshCw,
  Clock,
  Sparkles,
  ChevronRight,
  ChevronDown,
  Calendar,
  ArrowDown
} from "lucide-react";
import MarketingHeader from "@/components/marketing/MarketingHeader";
import RentRollHero from "@/components/marketing/RentRollHero";
import LandingSection from "@/components/marketing/LandingSection";
import Footer from "@/components/Footer";
import { getClientUserEmail, getClientAuthHeaders, setAuthCookie, isUserSubscribedSync } from "@/lib/auth-storage";
import { supabase } from "@/lib/supabase";
import EnquirySlideIn from "@/components/marketing/EnquirySlideIn";

export default function RentRollProductPage() {
  const router = useRouter();
  const [enquiryOpen, setEnquiryOpen] = useState(false);
  const [activeFaq, setActiveFaq] = useState<number | null>(null);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [isSubscribed, setIsSubscribed] = useState<boolean>(() => isUserSubscribedSync());

  useEffect(() => {
    if (typeof window !== "undefined") {
      setAuthCookie("officex_oauth_context", "rent-roll", 7200);
      setAuthCookie("officex_oauth_redirect", "/operate/rent-roll", 7200);
      setAuthCookie("officex_last_rent_roll", "1", 7200);
      localStorage.setItem("officex_oauth_context", "rent-roll");
      localStorage.setItem("officex_oauth_redirect", "/operate/rent-roll");
      sessionStorage.setItem("officex_oauth_context", "rent-roll");
      sessionStorage.setItem("officex_oauth_redirect", "/operate/rent-roll");
      sessionStorage.setItem("officex_active_operate_module", "rentroll");

      const email = getClientUserEmail() || (localStorage.getItem("officex_user_email") || sessionStorage.getItem("officex_user_email") || "").toLowerCase().trim();
      setIsLoggedIn(!!email);
      if (email) {
        fetch(`/api/subscription/status?email=${encodeURIComponent(email)}`, {
          headers: { ...getClientAuthHeaders(), "x-user-email": email },
        })
          .then((r) => (r.ok ? r.json().catch(() => ({})) : {}) as Promise<any>)
          .then((d) => {
            const active = Boolean(d?.subscribed && d.plan !== "none" && d.plan !== "free");
            setIsSubscribed(active);
            if (active && d.subscribed_sqft) {
              localStorage.setItem("officex_subscribed_sqft", String(d.subscribed_sqft));
            }
          })
          .catch(() => setIsSubscribed(false));
      } else {
        supabase.auth.getSession().then((resp: any) => {
          const session = resp?.data?.session;
          if (session?.user?.email) {
            const sessEmail = session.user.email.toLowerCase().trim();
            setIsLoggedIn(true);
            fetch(`/api/subscription/status?email=${encodeURIComponent(sessEmail)}`, {
              headers: { ...getClientAuthHeaders(), "x-user-email": sessEmail },
            })
              .then((r) => (r.ok ? r.json().catch(() => ({})) : {}) as Promise<any>)
              .then((d) => {
                const active = Boolean(d?.subscribed && d.plan !== "none" && d.plan !== "free");
                setIsSubscribed(active);
              })
              .catch(() => setIsSubscribed(false));
          } else {
            setIsSubscribed(false);
          }
        });
      }
    }
  }, []);

  const subscribeHref = isLoggedIn
    ? (isSubscribed ? "/properties/rent-roll" : "/operate/rent-roll/pricing")
    : "/login?context=rent-roll&redirect=/operate/rent-roll/pricing";

  const toggleFaq = (index: number) => {
    setActiveFaq(activeFaq === index ? null : index);
  };

  const features = [
    {
      icon: Calculator,
      title: "Automated Lease Escalation Engine",
      desc: "Set step-up rules (5% every 3 years, annual CPI indexation). System fires 90-day pre-anniversary warnings and auto-updates billing ledgers."
    },
    {
      icon: Receipt,
      title: "Common Area Maintenance (CAM) Pooling",
      desc: "Pool monthly utility, HVAC, housekeeping, and security expenses. Auto-allocate by exact chargeable area with zero calculation disputes."
    },
    {
      icon: AlertTriangle,
      title: "Arrears Tracking & Legal Notice Serving",
      desc: "Real-time aging reports (0-30, 31-60, 90+ days). Generate and serve standardized Section 106 statutory default notices with verified audit trails."
    },
    {
      icon: Landmark,
      title: "Nodal Escrow Settlement Integration",
      desc: "Direct integration with bank nodal escrow accounts ensures institutional collection splits, automatic TDS deduction, and tamper-proof disbursements."
    },
    {
      icon: FileSpreadsheet,
      title: "Board-Ready Rent Roll & Stacking Export",
      desc: "Download verified monthly rent roll statements, WALE concentration sheets, and tenant demising stacking charts in formatted Excel and PDF."
    },
    {
      icon: RefreshCw,
      title: "ERP & Accounting Integration",
      desc: "Two-way API and file synchronization with Tally Prime, Zoho Books, SAP S/4HANA, and Oracle NetSuite for seamless reconciliation."
    }
  ];

  const faqs = [
    {
      q: "Can OfficeX manage complex stepped escalations across different lease agreements?",
      a: "Yes. OfficeX supports customizable escalation rules including fixed percentage step-ups (e.g., 5% every 3 years), annual indexation linked to CPI, tiered rates per square foot, and custom lock-in period penalty schedules."
    },
    {
      q: "How does the automated CAM reconciliation work?",
      a: "Property managers upload or sync actual operational expenses (electricity, diesel generator backup, HVAC maintenance, security). The platform divides expenses based on each tenant's proportionate chargeable area (BOMA/RERA standards) and appends itemized audit receipts to monthly invoices."
    },
    {
      q: "What happens when a tenant is overdue on rent payments?",
      a: "The system triggers automated gentle reminders via email and WhatsApp. Once an invoice reaches the 30-day default threshold, managers can generate and serve legally drafted Section 106 default notices with registered post tracking numbers directly from the dashboard."
    },
    {
      q: "Is data compliant with REIT auditing and financial disclosure norms?",
      a: "Yes. OfficeX generates institutional audit packs adhering to SEBI REIT regulations and institutional audit standards. Every transaction, lease change, and invoice modification is logged on an immutable audit trail."
    }
  ];

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] font-sans flex flex-col antialiased selection:bg-[#0D7B6C] selection:text-white">
      <MarketingHeader
        activePath="/operate/rent-roll"
      />

      {/* ── Breadcrumb Bar ── */}
      <div className="border-b border-slate-200/80 bg-white/70 backdrop-blur-md px-4 sm:px-6 lg:px-8 py-2.5">
        <div className="max-w-7xl mx-auto flex items-center gap-2 text-xs text-slate-500 font-medium">
          <Link href="/" className="hover:text-slate-900 transition-colors">
            Home
          </Link>
          <span>/</span>
          <Link href="/operate" className="hover:text-slate-900 transition-colors">
            Operations
          </Link>
          <span>/</span>
          <span className="text-[#0D7B6C] font-bold">Rent Roll &amp; CAM Billing</span>
        </div>
      </div>

      {/* ── 1. Hero: animated building that is its own rent roll ── */}
      <RentRollHero isLoggedIn={isLoggedIn} isSubscribed={isSubscribed} />

      {/* ═══════════════════════════════════════════════════════════════
          2. PROBLEM VS SOLUTION STRIP
          ═══════════════════════════════════════════════════════════════ */}
      <LandingSection tone="night" plan="right" planAt="top">
          <div className="max-w-3xl mb-14 lg:mb-16">
            <span className="block text-[13px] font-bold tracking-wide text-[#7fe3cf] mb-4">
              SOLVING CRE BILLING CHAOS
            </span>
            <h2 className="text-3xl sm:text-4xl lg:text-[44px] font-semibold text-white tracking-tight leading-[1.15] text-balance">
              Why Institutional Landlords Replace Spreadsheets with OfficeX
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5 lg:gap-7">
            <div className="bg-[#0c222a] p-7 lg:p-9 rounded-3xl">
              <div className="w-11 h-11 rounded-full bg-[#3a1f22] text-[#ffa79b] flex items-center justify-center font-black mb-7">
                ✕
              </div>
              <h3 className="text-xl font-bold text-white mb-3">The Spreadsheet Trap</h3>
              <p className="text-[15px] sm:text-base leading-relaxed text-[#c9dbde]">
                Multiple offline Excel versions, manual CAM formula errors, missed escalation dates causing revenue slippage, and uncoordinated billing reconciliations.
              </p>
            </div>

            <div className="bg-[#0d4443] p-7 lg:p-9 rounded-3xl relative">
              <div className="w-11 h-11 rounded-full bg-[#7fe3cf] text-[#06262b] flex items-center justify-center font-black mb-7">
                ✓
              </div>
              <h3 className="text-xl font-bold text-white mb-3">OfficeX Intelligent Rent Roll</h3>
              <p className="text-[15px] sm:text-base leading-relaxed text-[#c9dbde]">
                Single source of truth. Automatic 90-day step-up escalation alerts, verified CAM square-foot cost pooling, and automated statutory GST invoices delivered on time.
              </p>
            </div>

            <div className="bg-[#0c222a] p-7 lg:p-9 rounded-3xl">
              <div className="w-11 h-11 rounded-full bg-[#3a3120] text-[#ffc672] flex items-center justify-center font-black mb-7">
                ★
              </div>
              <h3 className="text-xl font-bold text-white mb-3">Direct Nodal Settlement</h3>
              <p className="text-[15px] sm:text-base leading-relaxed text-[#c9dbde]">
                Tenant deposits are captured in RBI-compliant nodal escrow accounts with automated split settlements, zero payment reconciliation lags, and instant ledger updates.
              </p>
            </div>
          </div>
      </LandingSection>

      {/* ═══════════════════════════════════════════════════════════════
          3. FEATURE DEEP DIVE GRID
          ═══════════════════════════════════════════════════════════════ */}
      <LandingSection id="features" tone="mint" plan="right" planAt="top">
          <div className="max-w-3xl mb-14 lg:mb-20">
            <span className="block text-[13px] font-bold tracking-wide text-[#0a6357] mb-4">
              BUILT FOR ENTERPRISE ASSET MANAGERS
            </span>
            <h2 className="text-3xl sm:text-4xl lg:text-[44px] font-semibold text-[#0b262d] tracking-tight leading-[1.15] text-balance">
              Everything You Need for Flawless Lease Revenue Governance
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-12 lg:gap-x-16 gap-y-12 lg:gap-y-16">
            {features.map((feat, idx) => {
              const Icon = feat.icon;
              return (
                <div key={idx}>
                  <div className="w-12 h-12 rounded-2xl bg-[#0b262d] text-[#7fe3cf] flex items-center justify-center mb-6">
                    <Icon size={20} />
                  </div>
                  <h3 className="text-xl font-bold text-[#0b262d] leading-snug mb-3">{feat.title}</h3>
                  <p className="text-[15px] sm:text-base leading-relaxed text-[#33484d]">{feat.desc}</p>
                </div>
              );
            })}
          </div>
      </LandingSection>

      {/* ═══════════════════════════════════════════════════════════════
          4. FAST ONBOARDING WORKFLOW
          ═══════════════════════════════════════════════════════════════ */}
      <LandingSection tone="dusk" plan="right" planAt="top">
          <div className="max-w-2xl mb-14 lg:mb-20">
            <span className="block text-[13px] font-bold tracking-wide text-[#7fe3cf] mb-4">
              FAST ONBOARDING
            </span>
            <h2 className="text-3xl sm:text-4xl lg:text-[44px] font-semibold text-white tracking-tight leading-[1.15] text-balance">
              Deploy in Under 7 Days Across Your Portfolio
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-10 gap-y-12">
            {[
              { step: "01", title: "Upload Lease Deeds", desc: "Bulk import executed lease contracts, square footage measurements, and tenant GSTINs." },
              { step: "02", title: "Configure Escalations", desc: "Set anniversary step-ups, lock-in clauses, CAM recovery formulas, and security deposit terms." },
              { step: "03", title: "Automate Monthly Cycles", desc: "Invoices auto-generate on the 1st of each month with automated reminders and escrow collection." },
              { step: "04", title: "Export Board Packs", desc: "Generate audited rent roll summaries, tenant concentration indices, and WALE reports in seconds." }
            ].map((step, idx) => (
              <div key={idx} className="relative pt-9 before:absolute before:left-0 before:top-0 before:h-3 before:w-3 before:rounded-full before:bg-[#ffc672] before:shadow-[0_0_18px_4px_rgba(255,198,114,0.45)] after:absolute after:left-6 after:right-0 lg:after:-right-6 after:top-[5px] after:h-0.5 after:bg-[#7fe3cf]/25 lg:last:after:right-0">
                <span className="text-4xl font-extrabold text-[#ffc672] tracking-tight tabular-nums block mb-4">{step.step}</span>
                <h4 className="text-xl font-bold text-white mb-3">{step.title}</h4>
                <p className="text-[15px] sm:text-base leading-relaxed text-[#c9dbde]">{step.desc}</p>
              </div>
            ))}
          </div>
      </LandingSection>

      {/* ═══════════════════════════════════════════════════════════════
          5. FAQ ACCORDION
          ═══════════════════════════════════════════════════════════════ */}
      <LandingSection tone="warm" plan="left" planAt="bottom">
        <div className="grid gap-12 lg:grid-cols-[0.8fr_1.2fr] lg:gap-20">
          <div className="max-w-xl">
            <span className="block text-[13px] font-bold tracking-wide text-[#0a6357] mb-4">
              FREQUENTLY ASKED QUESTIONS
            </span>
            <h2 className="text-3xl sm:text-4xl lg:text-[44px] font-semibold text-[#0b262d] tracking-tight leading-[1.15] text-balance">
              Common Questions About OfficeX Rent Roll
            </h2>
          </div>

          <div className="divide-y divide-[#0b262d]/15 lg:-mt-6">
            {faqs.map((faq, idx) => {
              const isOpen = activeFaq === idx;
              return (
                <div key={idx}>
                  <button
                    type="button"
                    onClick={() => toggleFaq(idx)}
                    className="w-full text-left py-6 flex items-center justify-between gap-6 text-base sm:text-lg font-bold text-[#0b262d] hover:text-[#0a6357] rounded-lg focus-visible:outline-3 focus-visible:outline-offset-4 focus-visible:outline-[#0a6357] cursor-pointer transition-colors"
                  >
                    <span>{faq.q}</span>
                    <ChevronDown size={20} className={`shrink-0 text-[#0a6357] transition-transform ${isOpen ? "rotate-180" : ""}`} />
                  </button>
                  {isOpen && (
                    <div className="pb-7 pr-10 text-[15px] sm:text-base leading-relaxed text-[#40464a]">
                      {faq.a}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </LandingSection>

      {/* ═══════════════════════════════════════════════════════════════
          6. DEDICATED DEMO & GET STARTED CALLOUT SECTION
          ═══════════════════════════════════════════════════════════════ */}
      <LandingSection tone="mint" plan="right">
        <div className="max-w-3xl">
          <div className="flex items-center gap-2 text-[13px] font-bold tracking-wide text-[#0a6357] mb-4">
            <Sparkles size={16} className="shrink-0" />
            <span>{isLoggedIn && isSubscribed ? "ACTIVE RENT ROLL WORKSPACE" : "ENTERPRISE WALKTHROUGH & ONBOARDING"}</span>
          </div>
          <h2 className="text-3xl sm:text-4xl lg:text-[44px] font-semibold text-[#0b262d] tracking-tight leading-[1.15] text-balance">
            Experience Institutional Rent Roll &amp; CAM Automation
          </h2>
          <p className="text-base sm:text-lg text-[#33484d] max-w-2xl mt-5 mb-9 leading-relaxed">
            From single commercial towers to pan-India REIT portfolios. Manage your properties, units, tenants, and contracts with complete audit confidence.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              href={
                isLoggedIn
                  ? (isSubscribed ? "/properties/rent-roll" : "/operate/rent-roll/pricing")
                  : "/login?context=rent-roll&redirect=/operate/rent-roll/pricing"
              }
              className="min-h-[52px] px-7 rounded-xl font-bold text-[15px] transition-colors flex items-center gap-2 cursor-pointer bg-[#0b262d] hover:bg-[#123a43] text-white focus-visible:outline-3 focus-visible:outline-offset-3 focus-visible:outline-[#0b262d]"
            >
              <Building2 size={16} className="text-[#7fe3cf]" />
              <span>
                {isLoggedIn
                  ? (isSubscribed ? "Go to Dashboard" : "Subscribe to Rent Roll")
                  : "Get Started"}
              </span>
              <ArrowRight size={15} />
            </Link>
            {isLoggedIn && isSubscribed ? (
              <Link
                href="/operate/subscription"
                className="min-h-[52px] px-7 rounded-xl font-bold text-[15px] transition-colors flex items-center gap-2 cursor-pointer bg-white hover:bg-[#f3faf7] text-[#0b262d] focus-visible:outline-3 focus-visible:outline-offset-3 focus-visible:outline-[#0b262d]"
              >
                <CheckCircle2 size={15} className="text-[#0a6357]" />
                <span>Manage Plan &amp; Quota</span>
              </Link>
            ) : (
              <a
                href="https://calendly.com/admin-cleanasset/30min"
                target="_blank"
                rel="noopener noreferrer"
                data-calendly="true"
                data-calendly-url="https://calendly.com/admin-cleanasset/30min"
                className="min-h-[52px] px-7 rounded-xl font-bold text-[15px] transition-colors flex items-center gap-2 cursor-pointer bg-white hover:bg-[#f3faf7] text-[#0b262d] focus-visible:outline-3 focus-visible:outline-offset-3 focus-visible:outline-[#0b262d]"
              >
                <Calendar size={15} className="text-[#0a6357]" />
                <span>Book a Demo with Us</span>
              </a>
            )}
          </div>
        </div>
      </LandingSection>

      {/* ═══════════════════════════════════════════════════════════════
          7. BOTTOM CALL TO ACTION
          ═══════════════════════════════════════════════════════════════ */}
      <LandingSection tone="night" plan="left" lamp>
        <div className="max-w-3xl mx-auto text-center">
          <h2 className="text-3xl sm:text-4xl lg:text-5xl font-semibold text-white mb-6 tracking-tight leading-[1.12]">
            Ready to Streamline Your Commercial Portfolio?
          </h2>
          <p className="text-base sm:text-lg text-[#c9dbde] mb-10 max-w-xl mx-auto leading-relaxed">
            Eliminate revenue leakage, manage tenants and contracts, and assign third-party property managers effortlessly.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3.5">
            <Link
              href={
                isLoggedIn
                  ? (isSubscribed ? "/properties/rent-roll" : "/operate/rent-roll/pricing")
                  : "/login?context=rent-roll&redirect=/operate/rent-roll/pricing"
              }
              className="min-h-[52px] px-7 rounded-xl font-bold text-[15px] transition-colors flex items-center gap-2 cursor-pointer bg-[#ffc672] hover:bg-[#ffd797] text-[#14262b] focus-visible:outline-3 focus-visible:outline-offset-3 focus-visible:outline-[#7fe3cf]"
            >
              <Building2 size={16} className="text-[#14262b]" />
              <span>
                {isLoggedIn
                  ? (isSubscribed ? "Go to Dashboard" : "Subscribe to Rent Roll")
                  : "Get Started"}
              </span>
              <ArrowRight size={14} />
            </Link>
            {isLoggedIn && isSubscribed ? (
              <Link
                href="/operate/subscription"
                className="min-h-[52px] px-7 rounded-xl font-bold text-[15px] transition-colors flex items-center gap-2 cursor-pointer bg-[#12323a] hover:bg-[#1a434d] text-white focus-visible:outline-3 focus-visible:outline-offset-3 focus-visible:outline-[#7fe3cf]"
              >
                <CheckCircle2 size={15} className="text-[#7fe3cf]" />
                <span>Manage Subscription &amp; Quota</span>
              </Link>
            ) : (
              <a
                href="https://calendly.com/admin-cleanasset/30min"
                target="_blank"
                rel="noopener noreferrer"
                data-calendly="true"
                data-calendly-url="https://calendly.com/admin-cleanasset/30min"
                className="min-h-[52px] px-7 rounded-xl font-bold text-[15px] transition-colors flex items-center gap-2 cursor-pointer bg-[#12323a] hover:bg-[#1a434d] text-white focus-visible:outline-3 focus-visible:outline-offset-3 focus-visible:outline-[#7fe3cf]"
              >
                <Calendar size={15} className="text-[#7fe3cf]" />
                <span>Book a Demo with Us</span>
              </a>
            )}
          </div>
        </div>
      </LandingSection>

      <Footer />

      <EnquirySlideIn
        isOpen={enquiryOpen}
        onClose={() => setEnquiryOpen(false)}
        prefill={{ modules: ["Rent Roll & CAM Billing"] }}
      />
    </div>
  );
}
