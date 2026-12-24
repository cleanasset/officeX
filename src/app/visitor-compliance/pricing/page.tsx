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
  Users,
  AlertTriangle,
  Check,
  X,
  Tag,
  Zap,
  Building2,
  FileCheck2,
} from "lucide-react";
import MarketingHeader from "@/components/marketing/MarketingHeader";
import Footer from "@/components/Footer";
import { getClientUserEmail, getClientAuthHeaders } from "@/lib/auth-storage";

declare global {
  interface Window {
    Razorpay: any;
  }
}

function VisitorCompliancePricingContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialProductParam = (searchParams.get("product") || searchParams.get("module") || "").toUpperCase();

  const [selectedProduct, setSelectedProduct] = useState<"VISITOR" | "COMPLIANCE">(
    initialProductParam === "COMPLIANCE" ? "COMPLIANCE" : "VISITOR"
  );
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
  const [visitorSubscribed, setVisitorSubscribed] = useState(false);
  const [complianceSubscribed, setComplianceSubscribed] = useState(false);
  const [subStatus, setSubStatus] = useState<any>(null);
  const [propertyCount, setPropertyCount] = useState<number>(1);

  useEffect(() => {
    let cancelled = false;
    async function checkExistingSubscription() {
      try {
        const vcRes = await fetch("/api/vc/subscription/status", {
          headers: { ...getClientAuthHeaders() },
          cache: "no-store",
        });
        if (vcRes.ok) {
          const vcData = await vcRes.json();
          if (!cancelled) {
            setSubStatus(vcData);
            setVisitorSubscribed(
              Boolean(
                vcData?.visitorSubscribed ??
                  (vcData?.subscribed && vcData?.visitorEntitlements?.tier !== "none")
              )
            );
            setComplianceSubscribed(
              Boolean(
                vcData?.complianceSubscribed ??
                  (vcData?.subscribed && vcData?.complianceEntitlements?.tier !== "none")
              )
            );
          }
        }
      } catch {}
    }
    checkExistingSubscription();
    return () => {
      cancelled = true;
    };
  }, []);

  const isVisitorSelected = selectedProduct === "VISITOR";
  const unitPrice = isVisitorSelected ? 1499 : 1500;
  const basePrice =
    billingCycle === "annual"
      ? Math.round(unitPrice * Math.max(1, propertyCount) * 12 * 0.85)
      : unitPrice * Math.max(1, propertyCount);
  const currentPrice = appliedCoupon
    ? Math.max(0, Math.round((basePrice - (basePrice * appliedCoupon.discountPercent) / 100) * 100) / 100)
    : basePrice;

  const isSelectedActive = isVisitorSelected ? visitorSubscribed : complianceSubscribed;

  const applyCouponWithCode = async (codeToVerify: string) => {
    if (!codeToVerify.trim()) return;
    setIsVerifyingCoupon(true);
    setCouponError("");
    setCouponSuccess("");

    try {
      const res = await fetch("/api/vc/coupon/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          code: codeToVerify.trim(),
          billingCycle,
          propertyCount,
          productCode: selectedProduct,
        }),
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
    } catch {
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

  useEffect(() => {
    if (appliedCoupon?.code) {
      applyCouponWithCode(appliedCoupon.code);
    }
  }, [selectedProduct, propertyCount]);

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

  const handleCheckout = async () => {
    setIsLoadingCheckout(true);
    setErrorMessage("");

    const planName = isVisitorSelected ? "Visitor Flow & Speed-Gates" : "Compliance Per-Property Pass";
    const targetDashboard = isVisitorSelected ? "/vc/dashboard" : "/vc/compliance";

    try {
      const authHeaders = getClientAuthHeaders();
      const res = await fetch("/api/vc/razorpay/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
          planName,
          productCode: selectedProduct,
          propertyCount,
          billingCycle,
          couponCode: appliedCoupon?.code || couponCode.trim() || "",
          orgName:
            typeof window !== "undefined"
              ? localStorage.getItem("officex_org_name") || "Commercial Portfolio"
              : "Commercial Portfolio",
          orgId: typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "",
          userEmail:
            getClientUserEmail() ||
            (typeof window !== "undefined" ? localStorage.getItem("officex_user_email") || "" : ""),
        }),
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        throw new Error(data.message || "Failed to initialize subscription checkout");
      }

      if (data.freeAccess) {
        router.push(`${targetDashboard}?activated=free&coupon=${encodeURIComponent(appliedCoupon?.code || "")}`);
        return;
      }

      if (!window.Razorpay) {
        throw new Error("Razorpay SDK is not loaded. Please refresh the page.");
      }

      const options = {
        key: data.keyId,
        amount: data.amount,
        currency: data.currency,
        name: isVisitorSelected ? "OfficeX Visitor Management" : "OfficeX Statutory Compliance",
        description: `${planName} (${billingCycle})`,
        order_id: data.orderId,
        image: "/favicon.ico",
        handler: async function (response: any) {
          try {
            const userEmail =
              getClientUserEmail() ||
              (typeof window !== "undefined" ? localStorage.getItem("officex_user_email") || "" : "");
            const orgId = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
            const orgName =
              typeof window !== "undefined"
                ? localStorage.getItem("officex_org_name") || "Commercial Portfolio"
                : "Commercial Portfolio";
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
                productCode: selectedProduct,
                planName,
                propertyCount,
                billingCycle,
                amount: `${currentPrice}.00`,
                couponCode: appliedCoupon?.code || "",
              }),
            });
            const verifyData = await verifyRes.json();
            if (verifyRes.ok && verifyData.success) {
              router.push(verifyData.redirectUrl || `${targetDashboard}?activated=paid`);
            } else {
              setErrorMessage(verifyData.message || "Payment verification failed.");
            }
          } catch {
            setErrorMessage("Error confirming payment. Please contact support.");
          }
        },
        prefill: {
          name:
            typeof window !== "undefined"
              ? localStorage.getItem("officex_user_name") || "Commercial Account"
              : "Commercial Account",
          email:
            getClientUserEmail() ||
            (typeof window !== "undefined" ? localStorage.getItem("officex_user_email") || "" : ""),
          contact: "",
        },
        theme: { color: "#0D7B6C" },
      };

      const rzp = new window.Razorpay(options);
      rzp.on("payment.failed", function (resp: any) {
        setErrorMessage(resp.error?.description || "Payment was not completed.");
      });
      rzp.open();
    } catch (err: any) {
      setErrorMessage(err.message || "Failed to proceed to payment");
    } finally {
      setIsLoadingCheckout(false);
    }
  };

  const visitorFeatures = [
    "Instant QR Check-In & Digital Fast-Pass",
    "Host Approval Workflows & Arrival Alerts",
    "Live Visitors Inside & Overstay Monitor",
    "1-Click Emergency Roll Call & Evacuation MIS",
    "Contractor, Vendor & Delivery Registers",
    "Security Watchlist & Blacklist Enforcement",
    "Custom Access Zones & Speed-Gate Integration",
    "Role-Based Permissions & Reception Kiosk Mode",
  ];

  const complianceFeatures = [
    "48 Pre-Configured Statutory Obligation Templates",
    "Weighted Compliance Score & 90-Day Expiry Radar",
    "Digital Certificate & Evidence Vault",
    "Scheduled Recurrence & 90/60/30-Day Email Alerts",
    "Digital Inspection Checklists & CAPA Tracker",
    "Contractor Permits-to-Work (PTW) Lifecycles",
    "5x5 Risk Matrix & Hazard Heatmap",
    "Exportable Audit Trails & MIS CSV Reports",
  ];

  const activeFeatures = isVisitorSelected ? visitorFeatures : complianceFeatures;

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 font-sans selection:bg-[#0D7B6C] selection:text-white">
      <MarketingHeader
        activePath={isVisitorSelected ? "/operate/visitors" : "/operate/compliance"}
      />

      {/* Hero Section */}
      <section className="relative pt-14 pb-10 md:pt-20 md:pb-12 px-4 sm:px-6 overflow-hidden">
        <div className="max-w-5xl mx-auto text-center relative z-10">
          {isSelectedActive && (
            <div className="mb-8 max-w-3xl mx-auto p-4 sm:p-5 rounded-2xl bg-emerald-50 border border-emerald-200 text-left flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs">
              <div className="space-y-1">
                <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white border border-emerald-200 text-[#0D7B6C] text-[11px] font-black uppercase tracking-wider">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                  Active Subscription
                </div>
                <div className="text-base sm:text-lg font-extrabold text-slate-900">
                  {isVisitorSelected
                    ? "Visitor Management is active on your account"
                    : `${subStatus?.planName || "Statutory Compliance Pass"} is active on your account`}
                </div>
                <p className="text-xs text-slate-600">
                  {isVisitorSelected
                    ? "Live reception QR gates, visitor passes, approvals, and evacuation roll-call are unlocked."
                    : "Your Compliance Register, Evidence Vault, Audits, CAPA, and Reminders are unlocked."}
                </p>
              </div>
              <Link
                href={isVisitorSelected ? "/vc/dashboard" : "/vc/compliance"}
                className="px-5 py-3 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white font-bold text-xs sm:text-sm transition flex items-center justify-center gap-2 shrink-0 shadow-xs"
              >
                <span>
                  {isVisitorSelected ? "Open Visitor Dashboard" : "Open Compliance Dashboard"}
                </span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          )}

          {/* Product Switcher */}
          <div className="inline-flex items-center p-1.5 rounded-2xl bg-white border border-slate-200 shadow-xs mb-6">
            <button
              type="button"
              onClick={() => setSelectedProduct("VISITOR")}
              className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition-all cursor-pointer ${
                isVisitorSelected
                  ? "bg-[#0D7B6C] text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Users className="w-4 h-4" />
              <span>Visitor Management (₹1,499/building)</span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedProduct("COMPLIANCE")}
              className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition-all cursor-pointer ${
                !isVisitorSelected
                  ? "bg-[#0D7B6C] text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <FileCheck2 className="w-4 h-4" />
              <span>Statutory Compliance (₹1,500/property)</span>
            </button>
          </div>

          <div className="block">
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-teal-50 border border-teal-200 text-[#0D7B6C] text-xs font-bold uppercase tracking-wider mb-5">
              <Sparkles className="w-3.5 h-3.5" />
              Standalone Commercial SaaS Plan
            </div>
          </div>

          <h1 className="text-3xl sm:text-5xl font-black text-slate-900 tracking-tight leading-tight">
            {isVisitorSelected ? "Visitor Flow & Speed-Gates." : "Statutory Compliance & EHS."}
            <br />
            <span className="text-[#0D7B6C]">
              {isVisitorSelected
                ? "₹1,499 / Building / Month."
                : "Fixed ₹1,500 / Property / Month."}
            </span>
          </h1>

          <p className="mt-4 text-slate-600 text-sm sm:text-base max-w-2xl mx-auto leading-relaxed">
            {isVisitorSelected
              ? "Separate standalone SaaS for reception QR check-ins, host approvals, speed-gate relays, watchlist security, and emergency roll-call."
              : "Separate standalone SaaS for commercial fire NOCs, lift certificates, pollution consents, audits, CAPA, and compliance scoring."}
          </p>

          {/* Toggle Monthly / Annual */}
          <div className="mt-8 inline-flex items-center bg-white p-1 rounded-xl border border-slate-200 shadow-2xs">
            <button
              type="button"
              onClick={() => setBillingCycle("monthly")}
              className={`px-5 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-all cursor-pointer ${
                billingCycle === "monthly"
                  ? "bg-[#0D7B6C] text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Monthly Billing
            </button>
            <button
              type="button"
              onClick={() => setBillingCycle("annual")}
              className={`px-5 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
                billingCycle === "annual"
                  ? "bg-[#0D7B6C] text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <span>Annual Billing</span>
              <span className="text-[10px] bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded font-bold">
                Save 15%
              </span>
            </button>
          </div>
        </div>
      </section>

      {/* Main Pricing & Checkout Card */}
      <section className="pb-20 px-4 sm:px-6 relative z-10">
        <div className="max-w-4xl mx-auto">
          <div className="relative rounded-3xl bg-white border border-slate-200 p-6 sm:p-10 shadow-sm overflow-hidden">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              {/* Left Column */}
              <div className="lg:col-span-7 space-y-6">
                <div>
                  <div className="flex items-center gap-2 mb-2">
                    <span className="text-xs font-bold text-[#0D7B6C] uppercase tracking-wider bg-teal-50 px-2.5 py-1 rounded-md border border-teal-200">
                      {isVisitorSelected ? "Visitor Flow SaaS" : "Compliance SaaS"}
                    </span>
                    <span className="text-xs font-semibold text-slate-600 bg-slate-100 px-2.5 py-1 rounded-md border border-slate-200">
                      Independent Subscription
                    </span>
                  </div>
                  <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900">
                    {isVisitorSelected ? "Visitor Flow & Speed-Gates" : "Compliance Per-Property Pass"}
                  </h2>
                  <p className="text-slate-600 text-xs sm:text-sm mt-1">
                    {isVisitorSelected
                      ? "Built for commercial lobbies, multi-tenant reception desks, and optical turnstiles."
                      : "Built for facility directors, EHS leads, and Grade-A portfolio compliance teams."}
                  </p>
                </div>

                {/* Quantity Selector */}
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                      <Building2 className="w-3.5 h-3.5 text-[#0D7B6C]" />
                      <span>{isVisitorSelected ? "Select Buildings" : "Select Properties / Sites"}</span>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      ₹{unitPrice.toLocaleString("en-IN")} / {isVisitorSelected ? "building" : "property"} / month
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setPropertyCount((p) => Math.max(1, p - 1))}
                      className="w-8 h-8 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-900 font-bold cursor-pointer"
                    >
                      -
                    </button>
                    <input
                      type="number"
                      min={1}
                      value={propertyCount}
                      onChange={(e) => setPropertyCount(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
                      className="w-16 bg-white border border-slate-300 rounded-lg py-1.5 text-center text-sm font-mono font-bold text-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => setPropertyCount((p) => p + 1)}
                      className="w-8 h-8 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-900 font-bold cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>

                {/* Price Display */}
                <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200 flex items-baseline justify-between flex-wrap gap-4">
                  <div>
                    <div className="text-xs text-slate-500 uppercase tracking-wider font-semibold">
                      Subscription Total ({propertyCount}{" "}
                      {isVisitorSelected
                        ? propertyCount === 1
                          ? "Building"
                          : "Buildings"
                        : propertyCount === 1
                          ? "Property"
                          : "Properties"}
                      )
                    </div>
                    <div className="flex items-baseline gap-2 mt-1">
                      {appliedCoupon && currentPrice === 0 ? (
                        <>
                          <span className="text-4xl sm:text-5xl font-black text-[#0D7B6C]">₹0</span>
                          <span className="text-lg text-slate-400 line-through">
                            ₹{basePrice.toLocaleString("en-IN")}
                          </span>
                          <span className="text-xs text-slate-500 font-medium">/ month</span>
                        </>
                      ) : (
                        <>
                          <span className="text-4xl sm:text-5xl font-black text-slate-900">
                            ₹{currentPrice.toLocaleString("en-IN")}
                          </span>
                          <span className="text-xs text-slate-500 font-medium">
                            / month (₹{unitPrice.toLocaleString("en-IN")} × {propertyCount})
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {appliedCoupon && (
                    <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-[#0D7B6C] text-xs font-bold">
                      <Zap className="w-3.5 h-3.5" />
                      {appliedCoupon.badge}
                    </div>
                  )}
                </div>

                {/* Feature Checklist */}
                <div className="space-y-3 pt-2">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Included in {isVisitorSelected ? "Visitor Management" : "Statutory Compliance"}:
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {activeFeatures.map((feat, i) => (
                      <div key={i} className="flex items-center gap-2 text-xs text-slate-700">
                        <CheckCircle2 className="w-4 h-4 text-[#0D7B6C] shrink-0" />
                        <span>{feat}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Right Column */}
              <div className="lg:col-span-5 bg-slate-50 rounded-2xl p-6 border border-slate-200 space-y-6">
                <div>
                  <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <Lock className="w-4 h-4 text-[#0D7B6C]" />
                    <span>Activate {isVisitorSelected ? "Visitor Flow" : "Compliance"}</span>
                  </h3>
                  <p className="text-xs text-slate-500 mt-1">
                    Instant workspace activation via Razorpay or approved promo code.
                  </p>
                </div>

                {/* Coupon Code */}
                <div className="space-y-2">
                  <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                    <Tag className="w-3.5 h-3.5 text-[#0D7B6C]" />
                    <span>Have a promo or partner code?</span>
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
                        className="flex-1 bg-white border border-slate-300 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#0D7B6C] uppercase font-mono tracking-wider"
                      />
                      <button
                        type="submit"
                        disabled={isVerifyingCoupon || !couponCode.trim()}
                        className="px-4 py-2.5 bg-white hover:bg-slate-100 disabled:opacity-50 text-slate-800 rounded-xl text-xs font-bold transition-all border border-slate-300 cursor-pointer"
                      >
                        {isVerifyingCoupon ? "Checking..." : "Apply"}
                      </button>
                    </form>
                  ) : (
                    <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Check className="w-4 h-4 text-[#0D7B6C]" />
                        <div>
                          <div className="text-xs font-mono font-bold text-[#0D7B6C] uppercase">
                            {appliedCoupon.code}
                          </div>
                          <div className="text-[11px] text-emerald-700">
                            {appliedCoupon.discountPercent}% Discount Applied
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={handleRemoveCoupon}
                        className="text-slate-400 hover:text-slate-700 p-1 rounded-md cursor-pointer"
                        title="Remove coupon"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  )}

                  {couponSuccess && !appliedCoupon && (
                    <p className="text-xs text-[#0D7B6C] font-semibold">{couponSuccess}</p>
                  )}
                  {couponError && <p className="text-xs text-rose-600 font-semibold">{couponError}</p>}
                </div>

                {/* Summary Table */}
                <div className="pt-2 border-t border-slate-200 space-y-2 text-xs">
                  <div className="flex justify-between text-slate-600">
                    <span>Base Subscription</span>
                    <span>₹{basePrice.toLocaleString("en-IN")}/mo</span>
                  </div>
                  {appliedCoupon && (
                    <div className="flex justify-between text-[#0D7B6C] font-semibold">
                      <span>Discount ({appliedCoupon.code})</span>
                      <span>-₹{appliedCoupon.discountAmount.toLocaleString("en-IN")}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-slate-900 font-bold text-sm pt-2 border-t border-slate-200">
                    <span>Total Due Today</span>
                    <span className={appliedCoupon?.finalPrice === 0 ? "text-[#0D7B6C] text-lg" : "text-slate-900 text-lg"}>
                      ₹{currentPrice.toLocaleString("en-IN")}
                    </span>
                  </div>
                </div>

                {errorMessage && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <span>{errorMessage}</span>
                  </div>
                )}

                {isSelectedActive ? (
                  <Link
                    href={isVisitorSelected ? "/vc/dashboard" : "/vc/compliance"}
                    className="w-full py-3.5 px-4 rounded-xl font-bold text-sm transition-all flex items-center justify-center gap-2 shadow-sm bg-[#0D7B6C] hover:bg-[#0A6357] text-white"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>
                      {isVisitorSelected ? "Active · Open Visitor Dashboard" : "Active · Open Compliance Dashboard"}
                    </span>
                    <ArrowRight className="w-4 h-4" />
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={handleCheckout}
                    disabled={isLoadingCheckout}
                    className="w-full py-3.5 px-4 rounded-xl font-bold text-sm transition-all flex items-center justify-center gap-2 shadow-sm bg-[#0D7B6C] hover:bg-[#0A6357] text-white cursor-pointer disabled:opacity-60"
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
                        <span>Proceed with Razorpay (₹{currentPrice.toLocaleString("en-IN")})</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                )}

                <div className="flex items-center justify-center gap-4 text-[11px] text-slate-500 pt-1">
                  <span className="flex items-center gap-1">
                    <ShieldCheck className="w-3.5 h-3.5 text-[#0D7B6C]" />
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

      <Footer />
    </div>
  );
}

export default function VisitorCompliancePricingPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center text-slate-600 text-sm">
          Loading OfficeX Subscription Portal...
        </div>
      }
    >
      <VisitorCompliancePricingContent />
    </Suspense>
  );
}
