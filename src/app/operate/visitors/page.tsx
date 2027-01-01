"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Lock,
  ChevronDown,
  Smartphone,
  DoorOpen,
  BellRing,
  Activity,
  Sparkles,
  RefreshCw,
} from "lucide-react";
import MarketingHeader from "@/components/marketing/MarketingHeader";
import Footer from "@/components/Footer";
import EnquirySlideIn from "@/components/marketing/EnquirySlideIn";
import VisitorHero from "@/components/marketing/VisitorHero";
import VisitorManagementConsole from "@/components/visitor/VisitorManagementConsole";
import SubscriptionGateModal from "@/components/visitor/SubscriptionGateModal";
import { getClientUserEmail, getClientAuthHeaders } from "@/lib/auth-storage";
import { supabase } from "@/lib/supabase";

export default function VisitorsProductPage() {
  const router = useRouter();
  const [viewMode, setViewMode] = useState<"workspace" | "overview">("overview");
  const [enquiryOpen, setEnquiryOpen] = useState(false);
  const [activeFaq, setActiveFaq] = useState<number | null>(null);
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [subGateOpen, setSubGateOpen] = useState(false);

  useEffect(() => {
    // 1. Check local storage / cookies for active subscription
    if (typeof window !== "undefined") {
      const localSub =
        localStorage.getItem("officex_vc_sub_active") === "active" ||
        sessionStorage.getItem("officex_vc_sub_active") === "active" ||
        document.cookie.includes("officex_vc_sub_active=active");
      setIsSubscribed(localSub);
      sessionStorage.setItem("officex_active_operate_module", "visitor");
    }

    // 2. Sync with server database status
    async function checkServerSub() {
      try {
        let email = getClientUserEmail();
        if (!email) {
          try {
            const { data: { session } } = await supabase.auth.getSession();
            if (session?.user?.email) email = session.user.email.toLowerCase().trim();
          } catch {}
        }
        if (email) {
          const genRes = await fetch(`/api/subscription/status?email=${encodeURIComponent(email)}`, {
            headers: { ...getClientAuthHeaders(), "x-user-email": email },
            cache: "no-store",
          });
          if (genRes.ok) {
            const genData = await genRes.json();
            const allowed = Boolean(
              genData?.subscribed &&
              genData.plan !== "none" &&
              genData.plan !== "free" &&
              (genData.modules?.visitors || genData.modules?.allInOne || genData.isAdmin)
            );
            setIsSubscribed(allowed);
            if (typeof window !== "undefined") {
              if (allowed) {
                localStorage.setItem("officex_vc_sub_active", "active");
              } else {
                localStorage.removeItem("officex_vc_sub_active");
                sessionStorage.removeItem("officex_vc_sub_active");
              }
            }
            return;
          }
        }
      } catch {}
    }
    checkServerSub();
  }, []);

  const handleOpenWorkspace = () => {
    if (isSubscribed) {
      router.push("/vc/visitors");
    } else {
      setSubGateOpen(true);
    }
  };

  const toggleFaq = (index: number) => {
    setActiveFaq(activeFaq === index ? null : index);
  };

  const features = [
    {
      icon: Smartphone,
      title: "Instant WhatsApp QR Passes",
      desc: "Hosts invite guests with a single click. Visitors receive digital barcode passes via WhatsApp with live Google Maps campus navigation and zero app download."
    },
    {
      icon: DoorOpen,
      title: "Optical Speed-Gate Integration",
      desc: "Hardware-agnostic relay integration with Boon Edam, Gunnebo, Dormakaba, and Magnetic turnstiles for 18-second contactless barcode transit."
    },
    {
      icon: BellRing,
      title: "Instant Host Arrival Alerts",
      desc: "When a visitor taps through turnstiles, hosts receive instant notifications via Slack, MS Teams, SMS, and WhatsApp so meetings start on schedule."
    },
    {
      icon: Activity,
      title: "Overstay & Campus Security Tracking",
      desc: "Real-time occupancy heatmaps, evacuation headcounts during fire emergencies, and automated security alerts for guests exceeding expected duration."
    }
  ];

  const faqs = [
    {
      q: "Does this integrate with our existing building turnstiles and speed-gates?",
      a: "Yes. OfficeX Visitor Flow connects via standard Wiegand, RS-485, and IP network protocols to all leading optical turnstile controllers including Boon Edam, Gunnebo, Dormakaba, Hikvision, and ZKTeco."
    },
    {
      q: "Do visitors need to install any mobile application?",
      a: "No. Visitors receive their dynamic QR access pass directly on WhatsApp and via email. They scan directly at the optical glass turnstile barcode scanner for immediate entry."
    },
    {
      q: "How does the system manage contractor work permits?",
      a: "Contractors submit safety documents and ID proofs digitally. Facility managers approve work permits with restricted access to specific service elevators and plant rooms, expiring automatically at shift end."
    },
    {
      q: "Is visitor personal data protected under DPDP Act 2023?",
      a: "Yes. OfficeX complies fully with the Digital Personal Data Protection (DPDP) Act 2023. Visitor contact information is encrypted at rest and auto-anonymized after the retention period defined by your compliance policy."
    }
  ];

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] font-sans flex flex-col antialiased selection:bg-[#0D7B6C] selection:text-white">
      <MarketingHeader activePath="/operate/visitors" />

      {/* ═══════════════════════════════════════════════════════════════
          MODE A: LIVE OPERATIONAL SAAS WORKSPACE
          ═══════════════════════════════════════════════════════════════ */}
      {viewMode === "workspace" && (
        <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-8 animate-in fade-in duration-200">
          {!isSubscribed ? (
            /* SUBSCRIPTION GATE WALL (WHEN UNSUBSCRIBED USER TRIES TO ENTER CONSOLE) */
            <div className="p-8 sm:p-14 rounded-3xl bg-white border border-slate-200/90 shadow-xl text-center max-w-2xl mx-auto my-10 space-y-6">
              <div className="w-16 h-16 rounded-3xl bg-amber-500/10 border border-amber-500/20 text-amber-600 flex items-center justify-center mx-auto shadow-md">
                <Lock size={32} />
              </div>
              <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold uppercase tracking-wider">
                Commercial License Required
              </div>
              <h2 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
                Live Visitor &amp; Turnstile Console Gated
              </h2>
              <p className="text-sm text-slate-600 max-w-lg mx-auto leading-relaxed">
                Access to live optical speed-gates, WhatsApp QR pass issuance, and host arrival alerts requires an active commercial subscription.
              </p>
              <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setSubGateOpen(true)}
                  className="px-6 py-3.5 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white font-extrabold text-xs sm:text-sm shadow-md shadow-[#0D7B6C]/25 transition-all flex items-center gap-2 cursor-pointer"
                >
                  <Sparkles size={16} />
                  <span>Activate Enterprise License</span>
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
                  ← Back to Visitor Overview
                </button>
                <Link
                  href="/vc/visitors"
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0D7B6C] hover:text-[#0A6357]"
                >
                  <span>Open Full Visitor Console</span>
                  <ArrowRight size={13} />
                </Link>
              </div>
              <VisitorManagementConsole
                portalRole="security"
                defaultProperty="Organization Facility"
              />
            </div>
          )}
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════
          MODE B: PRODUCT SPECIFICATIONS & MARKETING OVERVIEW
          ═══════════════════════════════════════════════════════════════ */}
      {viewMode === "overview" && (
        <>
          {/* 1. HERO SECTION */}
          <VisitorHero isSubscribed={isSubscribed} onOpenWorkspace={() => handleOpenWorkspace()} />

          {/* 2. FEATURE DEEP DIVE */}
          <section id="features" className="py-16 px-4 sm:px-6 lg:px-8 bg-white border-b border-slate-200/80">
            <div className="max-w-7xl mx-auto">
              <div className="text-center max-w-3xl mx-auto mb-12">
                <span className="text-xs font-black uppercase tracking-widest text-[#0D7B6C]">
                  FRICTIONLESS ACCESS CONTROL
                </span>
                <h2 className="text-2xl sm:text-3xl md:text-4xl font-extrabold text-slate-900 tracking-tight mt-2">
                  Modernize Your Commercial Tower Arrival Experience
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
                  FREQUENTLY ASKED QUESTIONS
                </span>
                <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight mt-2">
                  Common Questions About Visitor Flow &amp; Turnstiles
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

          {/* 4. BOTTOM CTA BAND */}
          <section className="py-16 bg-gradient-to-r from-[#0D7B6C] to-[#0A6357] text-white px-4 sm:px-6 text-center">
            <div className="max-w-3xl mx-auto">
              <h2 className="text-2xl sm:text-4xl font-extrabold mb-3 tracking-tight">
                Transform Your Lobby with 18-Second Touchless Transit
              </h2>
              <p className="text-sm sm:text-base text-teal-50 mb-8 font-medium max-w-xl mx-auto leading-relaxed">
                Eliminate reception logbooks and queues today. Experience the live institutional visitor access platform now.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3.5">
                <button
                  type="button"
                  onClick={() => handleOpenWorkspace()}
                  className="px-7 py-3.5 bg-white text-[#0D7B6C] hover:bg-slate-100 font-extrabold rounded-xl text-xs sm:text-sm shadow-md transition-all cursor-pointer flex items-center gap-2"
                >
                  {isSubscribed ? <Sparkles size={16} /> : <Lock size={16} />}
                  <span>{isSubscribed ? "Open Live Interactive Workspace" : "Start 14-Day Free Trial"}</span>
                </button>
                {isSubscribed ? (
                  <Link
                    href="/operate/pricing?mode=standalone&module=visitor"
                    className="px-7 py-3.5 bg-teal-800/80 hover:bg-teal-900 text-white font-bold rounded-xl text-xs sm:text-sm border border-teal-300/40 transition-all"
                  >
                    Manage Subscription
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={() => setEnquiryOpen(true)}
                    className="px-7 py-3.5 bg-teal-800/80 hover:bg-teal-900 text-white font-bold rounded-xl text-xs sm:text-sm border border-teal-300/40 transition-all cursor-pointer"
                  >
                    Request Turnstile Integration Demo
                  </button>
                )}
              </div>
            </div>
          </section>
        </>
      )}

      <Footer />

      <EnquirySlideIn
        isOpen={enquiryOpen}
        onClose={() => setEnquiryOpen(false)}
        prefill={{ modules: ["Visitor Flow & Speed-Gate Access"] }}
      />

      {/* Institutional Commercial Subscription Gate Modal */}
      <SubscriptionGateModal
        isOpen={subGateOpen}
        onClose={() => setSubGateOpen(false)}
        onSuccess={() => {
          setIsSubscribed(true);
          setSubGateOpen(false);
          router.push("/vc/visitors");
        }}
        moduleName="Touchless Visitor Flow Console"
      />
    </div>
  );
}
