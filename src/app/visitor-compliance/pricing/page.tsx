"use client";

import React, { useState, useEffect, Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ShieldCheck,
  CheckCircle2,
  Sparkles,
  Lock,
  ArrowRight,
  QrCode,
  Users,
  AlertTriangle,
  FileText,
  Clock,
  Layers,
  HelpCircle,
  Building2,
  Check,
  X,
  Tag,
  Zap,
} from "lucide-react";
import MarketingHeader from "@/components/marketing/MarketingHeader";
import Footer from "@/components/Footer";
import { getClientUserEmail, getClientAuthHeaders } from "@/lib/auth-storage";
import { supabase } from "@/lib/supabase";

declare global {
  interface Window {
    Razorpay: any;
  }
}

function VisitorCompliancePricingContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  // State
  const [billingCycle, setBillingCycle] = useState<"monthly" | "annual">("monthly");
  const [couponCode, setCouponCode] = useState("");
  const [appliedCoupon, setAppliedCoupon] = useState<{
    code: string;
    discountPercent: number;
    discountAmount: number;
    finalPrice: number;
    badge: string;
  } | null>(null);
  const [couponError, setCouponError] = useState("");
  const [couponSuccess, setCouponSuccess] = useState("");
  const [isVerifyingCoupon, setIsVerifyingCoupon] = useState(false);
  const [isLoadingCheckout, setIsLoadingCheckout] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [subStatus, setSubStatus] = useState<any>(null);
  const [propertyCount, setPropertyCount] = useState<number>(1);

  useEffect(() => {
    let cancelled = false;
    async function checkExistingSubscription() {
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
            const vcAllowed = Boolean(
              genData?.subscribed &&
              genData.plan !== "none" &&
              genData.plan !== "free" &&
              (genData.modules?.visitors || genData.modules?.compliance || genData.modules?.allInOne || genData.isAdmin)
            );
            if (!cancelled && vcAllowed) {
              setIsSubscribed(true);
              setSubStatus(genData);
            }
            return;
          }
        }
        const vcRes = await fetch("/api/vc/subscription/status", {
          headers: { ...getClientAuthHeaders() },
          cache: "no-store",
        });
        if (vcRes.ok) {
          const vcData = await vcRes.json();
          if (!cancelled && vcData?.subscribed) {
            setIsSubscribed(true);
            setSubStatus(vcData);
          }
        }
      } catch {}
    }
    checkExistingSubscription();
    return () => {
      cancelled = true;
    };
  }, []);

  const unitPrice = 1500;
  const basePrice = unitPrice * Math.max(1, propertyCount);
  const currentPrice = appliedCoupon
    ? Math.max(0, Math.round((basePrice - (basePrice * appliedCoupon.discountPercent) / 100) * 100) / 100)
    : basePrice;

  const applyCouponWithCode = async (codeToVerify: string) => {
    if (!codeToVerify.trim()) return;

    setIsVerifyingCoupon(true);
    setCouponError("");
    setCouponSuccess("");

    try {
      const res = await fetch("/api/vc/coupon/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({ code: codeToVerify.trim(), billingCycle, propertyCount }),
      });
      const data = await res.json();

      if (res.ok && data.valid) {
        setAppliedCoupon({
          code: data.code,
          discountPercent: data.discountPercent,
          discountAmount: data.discountAmount,
          finalPrice: data.finalPrice,
          badge: data.badge,
        });
        setCouponSuccess(data.message);
      } else {
        setCouponError(data.message || "Invalid coupon code");
        setAppliedCoupon(null);
      }
    } catch (err: any) {
      setCouponError("Failed to apply coupon. Please try again.");
    } finally {
      setIsVerifyingCoupon(false);
    }
  };

  useEffect(() => {
    const paramCoupon = searchParams.get("coupon");
    if (paramCoupon) {
      setCouponCode(paramCoupon);
      applyCouponWithCode(paramCoupon);
    }
  }, [searchParams]);

  // Validate coupon handler
  const handleApplyCoupon = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!couponCode.trim()) {
      setCouponError("Please enter a coupon code");
      return;
    }
    await applyCouponWithCode(couponCode);
  };

  const handleRemoveCoupon = () => {
    setAppliedCoupon(null);
    setCouponCode("");
    setCouponSuccess("");
    setCouponError("");
  };

  // Checkout flow
  const handleCheckout = async () => {
    setIsLoadingCheckout(true);
    setErrorMessage("");

    try {
      const authHeaders = getClientAuthHeaders();
      const res = await fetch("/api/vc/razorpay/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
          planName: "Compliance Per-Property Pass",
          productCode: "COMPLIANCE",
          propertyCount,
          billingCycle,
          couponCode: appliedCoupon?.code || couponCode.trim() || "",
          orgName: typeof window !== "undefined" ? localStorage.getItem("officex_org_name") || "Commercial Portfolio" : "Commercial Portfolio",
          orgId: typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "",
          userEmail: getClientUserEmail() || (typeof window !== "undefined" ? localStorage.getItem("officex_user_email") || "" : ""),
        }),
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        throw new Error(data.message || "Failed to initialize subscription checkout");
      }

      if (data.freeAccess) {
        router.push(`/vc/dashboard?activated=free&coupon=${encodeURIComponent(appliedCoupon?.code || "")}&plan=Commercial%20Pass`);
        return;
      }

      // Standard Razorpay Modal
      if (!window.Razorpay) {
        throw new Error("Razorpay SDK is not loaded. Please refresh the page.");
      }

      const options = {
        key: data.keyId,
        amount: data.amount,
        currency: data.currency,
        name: "OFFICEX Visitor & Compliance",
        description: `Commercial Pass (${billingCycle} subscription)`,
        order_id: data.orderId,
        image: "/favicon.ico",
        handler: async function (response: any) {
          try {
            const userEmail = getClientUserEmail() || (typeof window !== "undefined" ? localStorage.getItem("officex_user_email") || "" : "");
            const orgId = (typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "");
            const orgName = (typeof window !== "undefined" ? localStorage.getItem("officex_org_name") || "Commercial Portfolio" : "Commercial Portfolio");
            const verifyRes = await fetch("/api/vc/razorpay/verify", {
              method: "POST",
              headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
              body: JSON.stringify({
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
                orgId,
                orgName,
                userEmail,
                planName: "Commercial Pass",
                billingCycle,
                amount: `${basePrice}.00`,
                couponCode: appliedCoupon?.code || "",
              }),
            });
            const verifyData = await verifyRes.json();
            if (verifyRes.ok && verifyData.success) {
              router.push("/vc/dashboard?activated=paid");
            } else {
              setErrorMessage(verifyData.message || "Payment verification failed.");
            }
          } catch (vErr: any) {
            setErrorMessage("Error confirming payment. Please contact support.");
          }
        },
        prefill: {
          name: typeof window !== "undefined" ? localStorage.getItem("officex_user_name") || "Commercial Account" : "Commercial Account",
          email: getClientUserEmail() || (typeof window !== "undefined" ? localStorage.getItem("officex_user_email") || "" : ""),
          contact: "",
        },
        theme: {
          color: "#0F172A",
        },
      };

      const rzp = new window.Razorpay(options);
      rzp.on("payment.failed", function (resp: any) {
        setErrorMessage(resp.error.description || "Payment was not completed.");
      });
      rzp.open();
    } catch (err: any) {
      setErrorMessage(err.message || "Failed to proceed to payment");
    } finally {
      setIsLoadingCheckout(false);
    }
  };

  const featureList = [
    { name: "Full Visitor Management Suite", included: true },
    { name: "Compliance Register & EHS Radar", included: true },
    { name: "Instant QR Check-In & Digital Fast-Pass", included: true },
    { name: "Host Approval Workflows & Mobile Alerts", included: true },
    { name: "Live Visitors Inside & Overstay Monitor", included: true },
    { name: "1-Click Emergency Roll Call & Evacuation MIS", included: true },
    { name: "Contractor, Vendor & Delivery Registers", included: true },
    { name: "Security Watchlist & Blacklist Enforcement", included: true },
    { name: "Statutory, Lift, Fire & HVAC License Tracking", included: true },
    { name: "Digital Inspection Checklists & CAPA Tracker", included: true },
    { name: "Custom Access Zones & Speed-Gate Integration", included: true },
    { name: "Multi-Property & Multi-Tenant Isolation", included: true },
    { name: "Exportable Audit Trails & Compliance Reports", included: true },
    { name: "Role-Based Permissions & Receptionist Kiosk Mode", included: true },
  ];

  return (
    <div className="min-h-screen bg-[#0A0D14] text-slate-100 font-sans selection:bg-blue-600 selection:text-white">
      {/* Sticky Top Header */}
      <MarketingHeader activePath="/visitor-compliance/pricing" />

      {/* Hero Section */}
      <section className="relative pt-16 pb-12 md:pt-24 md:pb-16 px-4 sm:px-6 overflow-hidden">
        {/* Glow Gradients */}
        <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[700px] h-[350px] bg-gradient-to-tr from-blue-600/20 via-emerald-500/10 to-transparent blur-3xl pointer-events-none rounded-full" />
        
        <div className="max-w-5xl mx-auto text-center relative z-10">
          {isSubscribed && (
            <div className="mb-8 max-w-3xl mx-auto p-4 sm:p-5 rounded-2xl bg-emerald-950/80 border border-emerald-500/40 text-left flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xl">
              <div className="space-y-1">
                <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/30 text-emerald-300 text-[11px] font-black uppercase tracking-wider">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                  Active Subscription
                </div>
                <div className="text-base sm:text-lg font-extrabold text-white">
                  {subStatus?.plan_name || subStatus?.planName || "Commercial Pass"} is active on your account
                </div>
                <p className="text-xs text-emerald-200/90">
                  Both Visitor Management speed-gates and Statutory Compliance alerts are unlocked.
                </p>
              </div>
              <Link
                href="/vc/dashboard"
                className="px-5 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs sm:text-sm transition flex items-center justify-center gap-2 shrink-0"
              >
                <span>Open Visitor &amp; Compliance Console</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          )}

          {/* SaaS Customer Journey: 3-Step Flow Indicator */}
          <div className="inline-flex items-center gap-2 sm:gap-4 py-2 px-4 rounded-full bg-slate-900/90 border border-slate-800 text-xs text-slate-400 font-semibold max-w-xl mx-auto shadow-xl mb-6">
            <Link
              href="/visitor-compliance"
              className="flex items-center gap-1.5 text-emerald-400 hover:text-white transition-colors"
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
              <span>1. Product Showcase</span>
            </Link>
            <span className="text-slate-600 font-mono">──►</span>
            <span className="flex items-center gap-1.5 text-blue-400 font-bold">
              <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center text-[10px] font-bold shadow-md shadow-blue-600/50">2</span>
              <span>2. Subscription &amp; Activation</span>
            </span>
            <span className="text-slate-600 font-mono">──►</span>
            <Link
              href="/vc/dashboard"
              className="flex items-center gap-1.5 text-slate-500 hover:text-slate-300 transition-colors"
            >
              <span className="w-5 h-5 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center text-[10px] font-bold text-slate-400">3</span>
              <span>3. SaaS Dashboard</span>
            </Link>
          </div>

          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-blue-500/10 border border-blue-500/20 text-blue-400 text-xs font-semibold uppercase tracking-wider mb-6 animate-pulse">
            <Sparkles className="w-3.5 h-3.5" />
            Commercial SaaS Launch Edition
          </div>

          <h1 className="text-3xl sm:text-5xl md:text-6xl font-black text-white tracking-tight leading-tight">
            Commercial Security &amp; Compliance.
            <br />
            <span className="bg-gradient-to-r from-blue-400 via-teal-300 to-emerald-400 bg-clip-text text-transparent">
              Fixed ₹1,500 / Property / Month.
            </span>
          </h1>

          <p className="mt-4 text-slate-400 text-sm sm:text-base md:text-lg max-w-2xl mx-auto leading-relaxed">
            Replace manual guard logbooks, clipboard sign-ins, and scattered statutory compliance spreadsheets. The enterprise alternative to residential apps, tailored specifically for Grade-A commercial office buildings.
          </p>

          {/* Toggle Monthly / Annual */}
          <div className="mt-8 inline-flex items-center bg-slate-900/80 p-1 rounded-xl border border-slate-800">
            <button
              type="button"
              onClick={() => setBillingCycle("monthly")}
              className={`px-5 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-all ${
                billingCycle === "monthly"
                  ? "bg-blue-600 text-white shadow-lg shadow-blue-600/30"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Monthly Billing
            </button>
            <button
              type="button"
              onClick={() => setBillingCycle("annual")}
              className={`px-5 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-all flex items-center gap-1.5 ${
                billingCycle === "annual"
                  ? "bg-blue-600 text-white shadow-lg shadow-blue-600/30"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Annual Billing
              <span className="text-[10px] bg-emerald-500/20 text-emerald-300 px-1.5 py-0.5 rounded font-bold">
                Save 15%
              </span>
            </button>
          </div>
        </div>
      </section>

      {/* Main Pricing & Checkout Card */}
      <section className="pb-24 px-4 sm:px-6 relative z-10">
        <div className="max-w-4xl mx-auto">
          <div className="relative rounded-3xl bg-slate-900/90 border border-slate-800/80 p-6 sm:p-10 shadow-2xl backdrop-blur-xl overflow-hidden">
            {/* Ambient Corner Accents */}
            <div className="absolute -top-24 -right-24 w-64 h-64 bg-blue-500/10 rounded-full blur-2xl pointer-events-none" />
            <div className="absolute -bottom-24 -left-24 w-64 h-64 bg-emerald-500/10 rounded-full blur-2xl pointer-events-none" />

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              {/* Left Column: Plan Details & Price */}
              <div className="lg:col-span-7 space-y-6">
                <div>
                  <div className="flex items-center gap-2 mb-2">
                    <span className="text-xs font-bold text-blue-400 uppercase tracking-wider bg-blue-500/10 px-2.5 py-1 rounded-md border border-blue-500/20">
                      All-Inclusive Package
                    </span>
                    <span className="text-xs font-semibold text-emerald-400 bg-emerald-500/10 px-2.5 py-1 rounded-md border border-emerald-500/20">
                      31 SaaS Modules
                    </span>
                  </div>
                  <h2 className="text-2xl sm:text-3xl font-extrabold text-white">
                    Commercial Facility Pass
                  </h2>
                  <p className="text-slate-400 text-xs sm:text-sm mt-1">
                    Complete suite for Commercial Towers, Tech Parks, and Managed Office Floors.
                  </p>
                </div>

                {/* Property Quantity Selector */}
                <div className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800/80 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-xs font-bold text-white">Select Properties / Sites</div>
                    <div className="text-[11px] text-slate-400">₹1,500 / property / month · Add more properties anytime</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setPropertyCount((p) => Math.max(1, p - 1))}
                      className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-bold cursor-pointer"
                    >
                      -
                    </button>
                    <input
                      type="number"
                      min={1}
                      value={propertyCount}
                      onChange={(e) => setPropertyCount(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
                      className="w-16 bg-slate-900 border border-slate-700 rounded-lg py-1.5 text-center text-sm font-mono font-bold text-white"
                    />
                    <button
                      type="button"
                      onClick={() => setPropertyCount((p) => p + 1)}
                      className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-bold cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>

                {/* Price Display */}
                <div className="p-5 rounded-2xl bg-slate-950/70 border border-slate-800/80 flex items-baseline justify-between flex-wrap gap-4">
                  <div>
                    <div className="text-xs text-slate-400 uppercase tracking-wider font-semibold">
                      Subscription Investment ({propertyCount} {propertyCount === 1 ? "Property" : "Properties"})
                    </div>
                    <div className="flex items-baseline gap-2 mt-1">
                      {appliedCoupon && currentPrice === 0 ? (
                        <>
                          <span className="text-4xl sm:text-5xl font-black text-emerald-400">
                            ₹0
                          </span>
                          <span className="text-lg text-slate-500 line-through">
                            ₹{basePrice.toLocaleString("en-IN")}
                          </span>
                          <span className="text-xs text-slate-400 font-medium">/ month</span>
                        </>
                      ) : (
                        <>
                          <span className="text-4xl sm:text-5xl font-black text-white">
                            ₹{currentPrice.toLocaleString("en-IN")}
                          </span>
                          <span className="text-xs text-slate-400 font-medium">
                            / month (₹1,500 × {propertyCount})
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {appliedCoupon && (
                    <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs font-bold">
                      <Zap className="w-3.5 h-3.5" />
                      {appliedCoupon.badge}
                    </div>
                  )}
                </div>

                {/* Feature Checklist */}
                <div className="space-y-3 pt-2">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    Included in this plan:
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {featureList.slice(0, 8).map((f, i) => (
                      <div key={i} className="flex items-center gap-2 text-xs text-slate-300">
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                        <span>{f.name}</span>
                      </div>
                    ))}
                  </div>
                  <div className="pt-1">
                    <span className="text-[11px] text-blue-400 font-medium hover:underline cursor-pointer">
                      + 23 more screens & features included without extra fee
                    </span>
                  </div>
                </div>
              </div>

              {/* Right Column: Checkout Action & Coupon Engine */}
              <div className="lg:col-span-5 bg-slate-950/80 rounded-2xl p-6 border border-slate-800 space-y-6">
                <div>
                  <h3 className="text-base font-bold text-white flex items-center gap-2">
                    <Lock className="w-4 h-4 text-emerald-400" />
                    Activate Subscription
                  </h3>
                  <p className="text-xs text-slate-400 mt-1">
                    Instant deployment. Zero hardware dependency.
                  </p>
                </div>

                {/* Coupon Code Section */}
                <div className="space-y-2">
                  <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                    <Tag className="w-3.5 h-3.5 text-blue-400" />
                    Have a promo or partner code?
                  </label>

                  {!appliedCoupon ? (
                    <form onSubmit={handleApplyCoupon} className="flex gap-2">
                      <input
                        type="text"
                        value={couponCode}
                        onChange={(e) => {
                          setCouponCode(e.target.value);
                          setCouponError("");
                        }}
                        placeholder="Enter promo code"
                        className="flex-1 bg-slate-900 border border-slate-700/80 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 uppercase font-mono tracking-wider"
                      />
                      <button
                        type="submit"
                        disabled={isVerifyingCoupon || !couponCode.trim()}
                        className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition-all border border-slate-700"
                      >
                        {isVerifyingCoupon ? "Checking..." : "Apply"}
                      </button>
                    </form>
                  ) : (
                    <div className="p-3 bg-emerald-950/40 border border-emerald-500/30 rounded-xl flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Check className="w-4 h-4 text-emerald-400" />
                        <div>
                          <div className="text-xs font-mono font-bold text-emerald-300 uppercase">
                            {appliedCoupon.code}
                          </div>
                          <div className="text-[11px] text-emerald-400/90">
                            100% OFF Launch Partner Discount Applied
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={handleRemoveCoupon}
                        className="text-slate-400 hover:text-white p-1 rounded-md"
                        title="Remove coupon"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  )}

                  {couponSuccess && !appliedCoupon && (
                    <p className="text-xs text-emerald-400">{couponSuccess}</p>
                  )}
                  {couponError && (
                    <p className="text-xs text-rose-400">{couponError}</p>
                  )}
                </div>

                {/* Summary Table */}
                <div className="pt-2 border-t border-slate-800/80 space-y-2 text-xs">
                  <div className="flex justify-between text-slate-400">
                    <span>Base Subscription</span>
                    <span>₹{basePrice}/mo</span>
                  </div>
                  {appliedCoupon && (
                    <div className="flex justify-between text-emerald-400 font-medium">
                      <span>Discount ({appliedCoupon.code})</span>
                      <span>-₹{appliedCoupon.discountAmount}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-white font-bold text-sm pt-2 border-t border-slate-800">
                    <span>Total Due Today</span>
                    <span className={appliedCoupon?.finalPrice === 0 ? "text-emerald-400 text-lg" : "text-white text-lg"}>
                      ₹{currentPrice}
                    </span>
                  </div>
                </div>

                {errorMessage && (
                  <div className="p-3 rounded-xl bg-rose-950/40 border border-rose-500/30 text-rose-300 text-xs flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                    <span>{errorMessage}</span>
                  </div>
                )}

                {/* Primary CTA */}
                {isSubscribed ? (
                  <Link
                    href="/vc/dashboard"
                    className="w-full py-3.5 px-4 rounded-xl font-bold text-sm transition-all duration-200 flex items-center justify-center gap-2 shadow-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 shadow-emerald-500/25"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>✓ Active Subscription · Open Visitor &amp; Compliance Console</span>
                    <ArrowRight className="w-4 h-4" />
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={handleCheckout}
                    disabled={isLoadingCheckout}
                    className={`w-full py-3.5 px-4 rounded-xl font-bold text-sm transition-all duration-200 flex items-center justify-center gap-2 shadow-xl ${
                      appliedCoupon && appliedCoupon.finalPrice === 0
                        ? "bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 shadow-emerald-500/25"
                        : "bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white shadow-blue-600/30"
                    }`}
                  >
                    {isLoadingCheckout ? (
                      <div className="flex items-center gap-2">
                        <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
                        <span>Configuring Workspace...</span>
                      </div>
                    ) : appliedCoupon && appliedCoupon.finalPrice === 0 ? (
                      <>
                        <span>Activate Approved Pass ({appliedCoupon.code})</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    ) : (
                      <>
                        <span>Proceed with Razorpay (₹{currentPrice})</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                )}

                <div className="flex items-center justify-center gap-4 text-[11px] text-slate-500 pt-1">
                  <span className="flex items-center gap-1">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                    SSL Encrypted
                  </span>
                  <span>•</span>
                  <span>Razorpay Verified</span>
                  <span>•</span>
                  <span>Cancel Anytime</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Comparison: Residential Apps (MyGate) vs OFFICEX Commercial */}
      <section className="py-16 bg-slate-950/60 border-t border-slate-900 px-4 sm:px-6">
        <div className="max-w-5xl mx-auto">
          <div className="text-center max-w-2xl mx-auto mb-12">
            <span className="text-xs font-bold text-blue-400 uppercase tracking-wider bg-blue-500/10 px-3 py-1 rounded-full border border-blue-500/20">
              Why OFFICEX?
            </span>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-white mt-3">
              Built for Commercial Towers, Not Gated Housing Societies
            </h2>
            <p className="text-slate-400 text-xs sm:text-sm mt-2">
              Residential security apps don’t understand multi-tenant floor leases, contractor permit-to-work requirements, or fire & lift statutory mandates.
            </p>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-800">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="bg-slate-900/90 text-slate-300 font-bold border-b border-slate-800">
                <tr>
                  <th className="py-3.5 px-4 sm:px-6">Capability</th>
                  <th className="py-3.5 px-4 sm:px-6 text-slate-400">Residential Apps (MyGate / NoBroker)</th>
                  <th className="py-3.5 px-4 sm:px-6 text-emerald-400 bg-emerald-950/20 font-extrabold">
                    OFFICEX Commercial SaaS
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 text-slate-300">
                <tr>
                  <td className="py-3 px-4 sm:px-6 font-medium">Domain Target</td>
                  <td className="py-3 px-4 sm:px-6 text-slate-400">Apartments & Housing societies</td>
                  <td className="py-3 px-4 sm:px-6 text-emerald-300 bg-emerald-950/10 font-bold">
                    Grade-A Commercial Offices & Tech Parks
                  </td>
                </tr>
                <tr>
                  <td className="py-3 px-4 sm:px-6 font-medium">Tenant & Lease Isolation</td>
                  <td className="py-3 px-4 sm:px-6 text-slate-500">❌ Single flat numbers only</td>
                  <td className="py-3 px-4 sm:px-6 text-emerald-300 bg-emerald-950/10 font-bold">
                    ✅ Enterprise multi-tenant isolation with company hosts
                  </td>
                </tr>
                <tr>
                  <td className="py-3 px-4 sm:px-6 font-medium">Statutory Compliance (Fire, Lift, PCB)</td>
                  <td className="py-3 px-4 sm:px-6 text-slate-500">❌ Not supported</td>
                  <td className="py-3 px-4 sm:px-6 text-emerald-300 bg-emerald-950/10 font-bold">
                    ✅ Full 16-screen statutory compliance engine with scoring
                  </td>
                </tr>
                <tr>
                  <td className="py-3 px-4 sm:px-6 font-medium">Hot Work & Height Contractor Permits</td>
                  <td className="py-3 px-4 sm:px-6 text-slate-500">❌ No work permit lifecycles</td>
                  <td className="py-3 px-4 sm:px-6 text-emerald-300 bg-emerald-950/10 font-bold">
                    ✅ Digital PTW permit approval & vendor safety checks
                  </td>
                </tr>
                <tr>
                  <td className="py-3 px-4 sm:px-6 font-medium">1-Click Emergency Roll Call</td>
                  <td className="py-3 px-4 sm:px-6 text-slate-500">❌ Inaccurate occupant logs</td>
                  <td className="py-3 px-4 sm:px-6 text-emerald-300 bg-emerald-950/10 font-bold">
                    ✅ Real-time evacuation roll call by tower, floor & zone
                  </td>
                </tr>
                <tr>
                  <td className="py-3 px-4 sm:px-6 font-medium">Pricing Model</td>
                  <td className="py-3 px-4 sm:px-6 text-slate-400">Per flat high recurring maintenance fees</td>
                  <td className="py-3 px-4 sm:px-6 text-emerald-300 bg-emerald-950/10 font-bold">
                    Flat ₹999/month per facility
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* FAQ Section */}
      <section className="py-16 px-4 sm:px-6 max-w-4xl mx-auto">
        <h2 className="text-2xl font-extrabold text-white text-center mb-8">
          Frequently Asked Questions
        </h2>
        <div className="space-y-4">
          <div className="p-5 rounded-2xl bg-slate-900/60 border border-slate-800">
            <h4 className="text-sm font-bold text-white">
              Can we start with a free trial?
            </h4>
            <p className="text-xs text-slate-400 mt-2 leading-relaxed">
              Yes. You can explore the platform with a 14-day free trial on any plan. Full optical speed-gate relays and statutory compliance radars are unlocked immediately during the evaluation period.
            </p>
          </div>
          <div className="p-5 rounded-2xl bg-slate-900/60 border border-slate-800">
            <h4 className="text-sm font-bold text-white">
              Do we need specialized hardware turnstiles or biometric kiosks?
            </h4>
            <p className="text-xs text-slate-400 mt-2 leading-relaxed">
              No. OFFICEX Visitor Management works seamlessly using standard tablets, web browsers at reception, and smartphones. If you have turnstiles or speed-gates, our webhook APIs can integrate with your existing access controllers.
            </p>
          </div>
          <div className="p-5 rounded-2xl bg-slate-900/60 border border-slate-800">
            <h4 className="text-sm font-bold text-white">
              Is this SaaS module separate from the Rent Roll module?
            </h4>
            <p className="text-xs text-slate-400 mt-2 leading-relaxed">
              Yes! The Visitor & Compliance SaaS operates with its own standalone dashboard, its own navigation, its own reports, and dedicated billing. It is not connected to Rent Roll, though it shares the same secure OFFICEX enterprise foundation.
            </p>
          </div>
        </div>
      </section>

      {/* Universal Footer */}
      <Footer />
    </div>
  );
}

export default function VisitorCompliancePricingPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#0A0D14] flex items-center justify-center text-slate-400 font-mono text-sm">
          Loading OFFICEX Subscription Portal...
        </div>
      }
    >
      <VisitorCompliancePricingContent />
    </Suspense>
  );
}
