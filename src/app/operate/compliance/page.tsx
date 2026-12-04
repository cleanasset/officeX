"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  FileCheck2,
  ShieldCheck,
  Calendar,
  AlertTriangle,
  CheckCircle2,
  ArrowRight,
  Building,
  Lock,
  ChevronDown,
  Sparkles,
  Clock,
  Download,
  Flame,
  Cpu,
  Zap,
} from "lucide-react";
import MarketingHeader from "@/components/marketing/MarketingHeader";
import Footer from "@/components/Footer";
import EnquirySlideIn from "@/components/marketing/EnquirySlideIn";
import ComplianceOperationsCenter from "@/components/compliance/ComplianceOperationsCenter";
import SubscriptionGateModal from "@/components/visitor/SubscriptionGateModal";
import { getClientUserEmail, getClientAuthHeaders } from "@/lib/auth-storage";
import { supabase } from "@/lib/supabase";

export default function ComplianceCalendarProductPage() {
  const router = useRouter();
  const [viewMode, setViewMode] = useState<"workspace" | "overview">("overview");
  const [enquiryOpen, setEnquiryOpen] = useState(false);
  const [activeFaq, setActiveFaq] = useState<number | null>(null);
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [subGateOpen, setSubGateOpen] = useState(false);

  // Live obligations summary
  const [scorecard, setScorecard] = useState<any>(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      sessionStorage.setItem("officex_active_operate_module", "compliance");
    }

    // Verify real Compliance module entitlement from server
    async function checkServerSub() {
      try {
        let email = getClientUserEmail();
        if (!email) {
          try {
            const { data: { session } } = await supabase.auth.getSession();
            if (session?.user?.email) email = session.user.email.toLowerCase().trim();
          } catch {}
        }
        if (!email) {
          setIsSubscribed(false);
          return;
        }

        const vcRes = await fetch("/api/vc/subscription/status", {
          headers: { ...getClientAuthHeaders(), "x-user-email": email },
          cache: "no-store",
        });
        if (vcRes.ok) {
          const vcData = await vcRes.json();
          const allowed = Boolean(
            vcData?.subscribed &&
            vcData?.complianceEntitlements?.tier !== "none"
          );
          setIsSubscribed(allowed);
          if (typeof window !== "undefined") {
            if (allowed) {
              localStorage.setItem("officex_vc_sub_active", "active");
            } else {
              localStorage.removeItem("officex_vc_sub_active");
              sessionStorage.removeItem("officex_vc_sub_active");
              document.cookie = "officex_vc_sub_active=; path=/; max-age=0";
            }
          }
          return;
        }
      } catch {}
    }
    checkServerSub();

    async function loadScorecard() {
      try {
        const headers = getClientAuthHeaders();
        if (!Object.keys(headers).length) return;
        const res = await fetch("/api/cm/obligations", { headers });
        if (res.ok) {
          const data = await res.json();
          setScorecard(data.summary || data);
        }
      } catch (e) {
        console.error("Scorecard fetch error:", e);
      }
    }
    loadScorecard();
  }, []);

  const handleOpenWorkspace = () => {
    if (isSubscribed) {
      router.push("/vc/compliance");
    } else {
      setSubGateOpen(true);
    }
  };

  const toggleFaq = (index: number) => {
    setActiveFaq(activeFaq === index ? null : index);
  };

  const statutoryLicenses = [
    {
      title: "Fire Safety NOC (Form B)",
      authority: "State Fire & Emergency Services",
      frequency: "Half-Yearly Renewal",
      status: "Valid Compliant",
      statusColor: "text-emerald-700 bg-emerald-50 border-emerald-200",
      icon: Flame,
      coverage: "Sprinkler pressure testing, hose reels, smoke evacuation dampers, riser pumps & certified fire drill log."
    },
    {
      title: "Lift License (Form A)",
      authority: "Electrical Inspectorate & Lift Act",
      frequency: "Annual License",
      status: "Renewal In Progress (18d)",
      statusColor: "text-amber-800 bg-amber-50 border-amber-200",
      icon: Cpu,
      coverage: "Passenger elevator governor tests, ARD battery health, wire rope tension certificates, pit safety switches."
    },
    {
      title: "Consent to Operate (CTO - Air & Water)",
      authority: "State Pollution Control Board (SPCB)",
      frequency: "5-Year Periodical",
      status: "Valid (Till Dec 2027)",
      statusColor: "text-emerald-700 bg-emerald-50 border-emerald-200",
      icon: Building,
      coverage: "STP treated water parameters (BOD/COD), DG chimney stack emissions, acoustic enclosure decibel test."
    },
    {
      title: "Electrical Substation NOC (CEIG)",
      authority: "Central Electrical Inspectorate to Govt",
      frequency: "Annual Clearance",
      status: "Verified Compliant",
      statusColor: "text-emerald-700 bg-emerald-50 border-emerald-200",
      icon: Zap,
      coverage: "33kV / 11kV transformer oil breakdown voltage, earthing pit resistance records, relay calibration."
    }
  ];

  const features = [
    {
      icon: Calendar,
      title: "48 Pre-Configured Commercial Licenses",
      desc: "Instant coverage for NBC 2016 fire standards, CEA electrical safety, municipal trade licenses, and state lift acts."
    },
    {
      icon: Clock,
      title: "90-Day Automated Escalation Ladder",
      desc: "Progressive alerts (90, 60, 30, 7 days) sent to facility managers, technical heads, and asset directors before expiry."
    },
    {
      icon: ShieldCheck,
      title: "Tamper-Proof Audit Document Vault",
      desc: "Centralized repository for all government challans, inspection reports, and certificates with version history."
    },
    {
      icon: Download,
      title: "1-Click REIT & Due Diligence Pack",
      desc: "Export comprehensive institutional audit binders in PDF/Excel for lenders, REIT compliance, and insurers in seconds."
    }
  ];

  const faqs = [
    {
      q: "Which commercial building licenses are tracked out-of-the-box?",
      a: "OfficeX tracks all mandatory statutory filings including Fire Safety NOC (NBC Part 4), State Lift Acts (Form A & B), SPCB Consent to Operate (Water & Air Acts), Factory Inspectorate, DG Set CPCB approvals, CEIG Substation certification, and Municipal Occupancy & Trade Licenses."
    },
    {
      q: "How does the evidence verification workflow operate?",
      a: "When a facility manager uploads a renewed certificate or government challan, the system logs verification timestamps, validates validity dates, and auto-advances the recurrence cycle to the next annual or periodic due date."
    },
    {
      q: "Can a CAPA be closed without inspection evidence?",
      a: "No. Corrective and Preventive Actions (CAPA) are strictly locked from closure until verified root-cause remediation evidence is uploaded and approved by the designated Compliance Officer."
    },
    {
      q: "Does the system block high-risk work permits if contractor certifications are expired?",
      a: "Yes. Permits to Work (PTW) for hot work, height work, or electrical activities are automatically flagged and blocked if the contractor's safety training or statutory insurance certifications have lapsed."
    }
  ];

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] font-sans flex flex-col antialiased selection:bg-[#0D7B6C] selection:text-white">
      <MarketingHeader activePath="/operate/compliance" />

      {/* ═══════════════════════════════════════════════════════════════
          MODE A: LIVE OPERATIONAL SAAS WORKSPACE
          ═══════════════════════════════════════════════════════════════ */}
      {viewMode === "workspace" && (
        <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-8 animate-in fade-in duration-200">
          {!isSubscribed ? (
            /* SUBSCRIPTION GATE WALL */
            <div className="p-8 sm:p-14 rounded-3xl bg-white border border-slate-200/90 shadow-xl text-center max-w-2xl mx-auto my-10 space-y-6">
              <div className="w-16 h-16 rounded-3xl bg-amber-500/10 border border-amber-500/20 text-amber-600 flex items-center justify-center mx-auto shadow-md">
                <Lock size={32} />
              </div>
              <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold uppercase tracking-wider">
                Commercial License Required
              </div>
              <h2 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
                Statutory Compliance Radar Gated
              </h2>
              <p className="text-sm text-slate-600 max-w-lg mx-auto leading-relaxed">
                Access to 48 statutory building NOC filings, Fire Form 15, Elevator Form A, and contractor safety work permits requires an active commercial subscription.
              </p>
              <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setSubGateOpen(true)}
                  className="px-6 py-3.5 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white font-extrabold text-xs sm:text-sm shadow-md shadow-[#0D7B6C]/25 transition-all flex items-center gap-2 cursor-pointer"
                >
                  <Sparkles size={16} />
                  <span>Activate Compliance Plan</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("overview")}
                  className="px-5 py-3.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs sm:text-sm transition-all cursor-pointer"
                >
                  Back to Overview
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setViewMode("overview")}
                  className="text-xs font-bold text-slate-600 hover:text-slate-900 transition-colors cursor-pointer"
                >
                  ← Back to Compliance Overview
                </button>
                <Link
                  href="/vc/compliance"
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0D7B6C] hover:text-[#0A6357]"
                >
                  <span>Open Full Compliance Console</span>
                  <ArrowRight size={13} />
                </Link>
              </div>
              <ComplianceOperationsCenter
                portalRole="owner"
                defaultProperty="Organization Facility"
              />
            </div>
          )}
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════
          MODE B: MARKETING & ARCHITECTURAL SPECIFICATIONS
          ═══════════════════════════════════════════════════════════════ */}
      {viewMode === "overview" && (
        <>
          {/* 1. HERO SECTION — Centered Atmospheric Governance Hero */}
          <section className="relative min-h-[560px] sm:min-h-[620px] flex items-center justify-center py-20 sm:py-24 px-4 sm:px-6 lg:px-8 bg-[#07111A] border-b border-slate-800/80 overflow-hidden">
            {/* Architectural Compliance Studio & Commercial Skyline Background */}
            <img
              src="/images/hero_compliance_studio.jpg"
              alt="Executive building compliance studio with architectural blueprints and audit binders overlooking commercial towers"
              className="absolute inset-0 w-full h-full object-cover object-center opacity-75"
            />
            {/* Layered contrast & teal atmospheric glow */}
            <div className="absolute inset-0 bg-gradient-to-b from-[#060E17]/75 via-[#07141F]/58 to-[#06181A]/85" />
            <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(13,123,108,0.18)_0%,transparent_65%)]" />

            <div className="max-w-4xl mx-auto relative z-10 text-center flex flex-col items-center">
              <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-teal-500/15 border border-teal-400/30 text-teal-200 text-xs font-extrabold tracking-widest uppercase mb-6 backdrop-blur-md">
                <ShieldCheck size={14} className="text-emerald-300" />
                <span>OfficeX · Statutory Compliance SaaS</span>
              </div>

              <h1 className="text-3xl sm:text-5xl lg:text-[56px] font-extrabold tracking-tight text-white leading-[1.12] mb-5">
                Statutory Compliance{" "}
                <span className="text-transparent bg-clip-text bg-gradient-to-r from-emerald-300 via-teal-200 to-cyan-200">
                  Calendar &amp; Audit Vault
                </span>
              </h1>

              <p className="text-base sm:text-lg text-slate-200/90 leading-relaxed mb-9 max-w-2xl">
                Eliminate municipal penalties, building seal threats, and insurance invalidation. Track Fire NOC, Lift Form A, Pollution Control CTO, CEIG, and EHS audits across all your commercial properties in one automated 52-week governance vault.
              </p>

              <div className="flex flex-wrap items-center justify-center gap-4 mb-12 w-full sm:w-auto">
                {isSubscribed ? (
                  <Link
                    href="/vc/compliance"
                    className="px-7 py-3.5 rounded-xl bg-gradient-to-r from-[#0D7B6C] to-emerald-600 hover:from-[#0A6357] hover:to-emerald-500 text-white font-extrabold text-xs sm:text-sm transition-all shadow-lg shadow-emerald-950/50 hover:scale-102 flex items-center justify-center gap-2 w-full sm:w-auto"
                  >
                    <Sparkles size={16} />
                    <span>Open Compliance Console</span>
                    <ArrowRight size={15} />
                  </Link>
                ) : (
                  <Link
                    href="/vc/compliance"
                    className="px-7 py-3.5 rounded-xl bg-gradient-to-r from-[#0D7B6C] to-emerald-600 hover:from-[#0A6357] hover:to-emerald-500 text-white font-extrabold text-xs sm:text-sm transition-all shadow-lg shadow-emerald-950/50 hover:scale-102 flex items-center justify-center gap-2 w-full sm:w-auto"
                  >
                    <Building size={16} />
                    <span>Get Started &amp; Add Property</span>
                    <ArrowRight size={15} />
                  </Link>
                )}

                <Link
                  href="/operate/pricing?mode=standalone&module=compliance"
                  className="px-6 py-3.5 rounded-xl bg-white/10 hover:bg-white/18 text-white font-bold text-xs sm:text-sm border border-white/20 backdrop-blur-md transition-all flex items-center justify-center gap-2 w-full sm:w-auto"
                >
                  <span>View Compliance Pricing</span>
                  <ArrowRight size={14} className="text-emerald-300" />
                </Link>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 sm:gap-5 w-full max-w-3xl pt-7 border-t border-white/15">
                <div className="px-4 py-3 rounded-2xl bg-white/5 border border-white/10 backdrop-blur-sm text-center">
                  <div className="text-xs font-extrabold text-emerald-300 flex items-center justify-center gap-1.5 mb-1">
                    <ShieldCheck size={14} />
                    <span>48+ Statutory Licenses</span>
                  </div>
                  <p className="text-[11px] text-slate-300">
                    Fire NOC, Lift Form A, SPCB &amp; CEIG packs
                  </p>
                </div>
                <div className="px-4 py-3 rounded-2xl bg-white/5 border border-white/10 backdrop-blur-sm text-center">
                  <div className="text-xs font-extrabold text-emerald-300 flex items-center justify-center gap-1.5 mb-1">
                    <Calendar size={14} />
                    <span>52-Week Escalation Radar</span>
                  </div>
                  <p className="text-[11px] text-slate-300">
                    Live due-date countdown &amp; owner alerts
                  </p>
                </div>
                <div className="px-4 py-3 rounded-2xl bg-white/5 border border-white/10 backdrop-blur-sm text-center">
                  <div className="text-xs font-extrabold text-emerald-300 flex items-center justify-center gap-1.5 mb-1">
                    <CheckCircle2 size={14} />
                    <span>Auditor Evidence Vault</span>
                  </div>
                  <p className="text-[11px] text-slate-300">
                    Versioned certificates, CAPA &amp; MIS exports
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* 1B. CORE STATUTORY FRAMEWORKS */}
          <section className="py-14 px-4 sm:px-6 lg:px-8 bg-[#F8FAFC] border-b border-slate-200/80">
            <div className="max-w-7xl mx-auto">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
                <div>
                  <span className="text-xs font-black uppercase tracking-widest text-[#0D7B6C]">
                    STATUTORY COVERAGE
                  </span>
                  <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight mt-1">
                    Core Commercial Building Filings Tracked
                  </h2>
                </div>
                {scorecard?.scorecard?.score !== undefined && (
                  <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-teal-50 text-[#0D7B6C] text-xs font-bold border border-teal-200 self-start">
                    Portfolio Compliance Score: {scorecard.scorecard.score}%
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                {statutoryLicenses.map((lic, idx) => {
                  const Icon = lic.icon;
                  return (
                    <div
                      key={idx}
                      className="bg-white hover:border-teal-300 transition-all p-5 rounded-2xl border border-slate-200 flex flex-col justify-between gap-3 shadow-2xs"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-3">
                          <div className="w-9 h-9 rounded-xl bg-teal-50 text-[#0D7B6C] border border-teal-200/80 flex items-center justify-center shrink-0">
                            <Icon size={17} />
                          </div>
                          <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600">
                            {lic.frequency}
                          </span>
                        </div>
                        <h3 className="font-extrabold text-slate-900 text-sm mb-0.5">{lic.title}</h3>
                        <p className="text-[11px] font-medium text-[#0D7B6C] mb-2">{lic.authority}</p>
                        <p className="text-xs text-slate-600 leading-relaxed">{lic.coverage}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          {/* 2. FEATURE DEEP DIVE */}
          <section id="features" className="py-16 px-4 sm:px-6 lg:px-8 bg-white border-b border-slate-200/80">
            <div className="max-w-7xl mx-auto">
              <div className="text-center max-w-3xl mx-auto mb-12">
                <span className="text-xs font-black uppercase tracking-widest text-[#0D7B6C]">
                  REGULATORY SHIELD
                </span>
                <h2 className="text-2xl sm:text-3xl md:text-4xl font-extrabold text-slate-900 tracking-tight mt-2">
                  Institutional Real Estate Statutory Governance
                </h2>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
                {features.map((feat, idx) => {
                  const Icon = feat.icon;
                  return (
                    <div key={idx} className="p-6 rounded-2xl border border-slate-200 bg-white hover:border-teal-300 hover:shadow-lg transition-all">
                      <div className="w-10 h-10 rounded-xl bg-teal-50 text-[#0D7B6C] border border-teal-200/80 flex items-center justify-center mb-4">
                        <Icon size={20} />
                      </div>
                      <h3 className="text-base font-extrabold text-slate-900 mb-2">{feat.title}</h3>
                      <p className="text-xs sm:text-sm text-slate-600 leading-relaxed font-medium">{feat.desc}</p>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          {/* 3. FAQS */}
          <section className="py-16 px-4 sm:px-6 lg:px-8 bg-[#F8FAFC] border-b border-slate-200/80">
            <div className="max-w-3xl mx-auto">
              <div className="text-center mb-10">
                <span className="text-xs font-black uppercase tracking-widest text-[#0D7B6C]">
                  STATUTORY QUESTIONS
                </span>
                <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight mt-2">
                  Frequently Asked Compliance Questions
                </h2>
              </div>

              <div className="space-y-3">
                {faqs.map((faq, idx) => {
                  const isOpen = activeFaq === idx;
                  return (
                    <div key={idx} className="border border-slate-200 rounded-xl overflow-hidden bg-white">
                      <button
                        type="button"
                        onClick={() => toggleFaq(idx)}
                        className="w-full text-left p-4.5 bg-slate-50/70 hover:bg-slate-50 flex items-center justify-between text-xs sm:text-sm font-bold text-slate-900 cursor-pointer transition-colors"
                      >
                        <span>{faq.q}</span>
                        <ChevronDown size={16} className={`text-slate-500 transition-transform ${isOpen ? "rotate-180 text-[#0D7B6C]" : ""}`} />
                      </button>
                      {isOpen && (
                        <div className="p-4.5 text-xs sm:text-sm text-slate-600 leading-relaxed bg-white border-t border-slate-100 font-medium">
                          {faq.a}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        </>
      )}

      <Footer />

      <EnquirySlideIn
        isOpen={enquiryOpen}
        onClose={() => setEnquiryOpen(false)}
        prefill={{ modules: ["Statutory Compliance Calendar & Vault"] }}
      />

      {/* Institutional Commercial Subscription Gate Modal */}
      <SubscriptionGateModal
        isOpen={subGateOpen}
        onClose={() => setSubGateOpen(false)}
        onSuccess={() => {
          setIsSubscribed(true);
          setSubGateOpen(false);
          router.push("/vc/compliance");
        }}
        moduleName="Statutory Compliance Management"
      />
    </div>
  );
}
