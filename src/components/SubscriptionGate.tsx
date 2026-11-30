"use client";

import React, { useState, useEffect } from "react";
import { useRouter, usePathname } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import { Lock, ShieldCheck, CheckCircle, CheckCircle2, ArrowRight, ArrowLeft, Sparkles, LogOut, CreditCard, Loader2, Tag, X, Gift, Building2, User, Check, Receipt, Zap, ClipboardList, Layers, ChevronRight } from "lucide-react";
import { initiateRazorpayPayment } from "@/lib/razorpay-client";
import { supabase } from "@/lib/supabase";
import { isAuthenticated, getCookie, exitDashboardToOfficeX } from "@/lib/auth-client";
import { getClientUserEmail, isUserSubscribedSync, getClientAuthHeaders, getAuthCookie } from "@/lib/auth-storage";
import { getRoleHomeDashboard, isRestrictedDelegatedRole, normalizeRoleKey } from "@/lib/rent-roll/permissions";
import { CountryPhoneInput } from "@/components/ui/CountryPhoneInput";
import { useUniversalPortfolioSqft } from "@/lib/portfolio-area";

export interface SubscriptionPlanTier {
  id: string;
  name: string;
  badge: string;
  popular?: boolean;
  price: number; // in INR/month: 1
  period: string;
  scope: string;
  target: string;
  description: string;
  features: string[];
}

export const SUBSCRIPTION_PLAN_OPTIONS: SubscriptionPlanTier[] = [
  {
    id: "commercial-suite",
    name: "Commercial Operating Suite",
    badge: "Fixed ₹1 / Sq.Ft",
    popular: true,
    price: 1,
    period: "/mo",
    scope: "Covers entire managed leasable area",
    target: "Commercial Real Estate Assets & Portfolios",
    description: "All-in-one commercial license covering Rent Roll, Step Escalations, CAM Pooling, and Invoicing.",
    features: [
      "39-Point canonical lease contract master & live register",
      "Automated step escalations with 90-day anniversary alerts",
      "Full Lease-to-Cash billing centre with monthly batch runs",
      "Automated CAM pooling & utility sub-meter ingestion",
      "Statutory 18% GST (SAC 997212) & Section 194I TDS ledgers",
      "Audit-ready exports (WALE, rollover & board MIS sheets)",
      "NOI & Property P&L with owner statements & approvals",
      "Occupant self-service portal & digital lease contracts",
    ],
  },
];

interface SubscriptionGateProps {
  children: React.ReactNode;
  fallbackLandingPage?: string;
  portalName?: string;
}

export default function SubscriptionGate({
  children,
  fallbackLandingPage = "/manage",
  portalName = "Operational Workspace"
}: SubscriptionGateProps) {
  const router = useRouter();
  const pathname = usePathname();

  const [isSubscribed, setIsSubscribed] = useState<boolean>(true);
  const [isChecking, setIsChecking] = useState<boolean>(false);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [userEmail, setUserEmail] = useState("");
  const [userName, setUserName] = useState("");
  const [userRole, setUserRole] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [phone, setPhone] = useState("");
  const [isPaymentProcessing, setIsPaymentProcessing] = useState(false);
  const [paymentToast, setPaymentToast] = useState<string | null>(null);

  // User Operational Role Decision state (§S-01, §2.1 & §5.14)
  const [isRoleDecided, setIsRoleDecided] = useState<boolean>(true);
  const [selectedPersonaKey, setSelectedPersonaKey] = useState<string>("owner");

  // Selected Pricing Plan state (default: "commercial-suite" ₹1)
  const [selectedPlanId, setSelectedPlanId] = useState<string>("commercial-suite");
  const { minAllowedSqft: universalFloor, totalPortfolioSqft } = useUniversalPortfolioSqft(1000);

  const [floorNoticeDismissed, setFloorNoticeDismissed] = useState<boolean>(false);

  const [minAllowedSqft, setMinAllowedSqft] = useState<number>(1000);
  const [customSqft, setCustomSqft] = useState<number>(10000);

  // Keep minAllowedSqft synchronized with universal portfolio floor
  useEffect(() => {
    if (universalFloor > 0) {
      setMinAllowedSqft(universalFloor);
      setCustomSqft((prev) => (prev < universalFloor ? universalFloor : prev));
    } else {
      setMinAllowedSqft(1000);
    }
  }, [universalFloor]);

  // Coupon state (Initially null; user must click apply to activate 100% Free access)
  const [couponInput, setCouponInput] = useState("");
  const [appliedCoupon, setAppliedCoupon] = useState<string | null>(null);
  const [couponDiscountPct, setCouponDiscountPct] = useState<number>(0);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [couponSuccess, setCouponSuccess] = useState<string | null>(null);

  // Selected Duration in Months (1, 3, 6, 12 months)
  const [selectedDurationMonths, setSelectedDurationMonths] = useState<number>(1);

  // Dynamic admin-managed rate per sqft
  const [adminRatePerSqft, setAdminRatePerSqft] = useState<number>(1);

  // Fetch live global pricing configured by Admin
  useEffect(() => {
    async function loadAdminPricing() {
      try {
        const res = await fetch("/api/pricing");
        if (res.ok) {
          const json = await res.json();
          const rate = json.pricing?.standaloneModules?.rentRoll?.ratePerSqft;
          if (rate && Number(rate) > 0) {
            setAdminRatePerSqft(Number(rate));
          }
        }
      } catch (e) {}
    }
    loadAdminPricing();
  }, []);

  // Reset payment processing spinner if user cancels or window regains focus
  useEffect(() => {
    const handleReset = () => {
      setIsPaymentProcessing(false);
    };
    window.addEventListener("pageshow", handleReset);
    window.addEventListener("focus", handleReset);
    return () => {
      window.removeEventListener("pageshow", handleReset);
      window.removeEventListener("focus", handleReset);
    };
  }, []);

  // Active Plan & Dynamic Pricing Calculations
  const selectedPlan = SUBSCRIPTION_PLAN_OPTIONS.find((p) => p.id === selectedPlanId) || SUBSCRIPTION_PLAN_OPTIONS[0];
  const effectivePricePerSqft = adminRatePerSqft || selectedPlan.price || 1;

  const is100PercentDiscount = couponDiscountPct === 100 || appliedCoupon === "RENTROLL12" || appliedCoupon === "OFFICEX100" || appliedCoupon === "FREE100";

  const durationDiscountPct =
    selectedDurationMonths === 12 ? 20 :
    selectedDurationMonths === 6 ? 10 :
    selectedDurationMonths === 4 ? 7 :
    selectedDurationMonths === 2 ? 3 : 0;

  const totalDiscountPct = Math.min(100, is100PercentDiscount ? 100 : (durationDiscountPct + couponDiscountPct));

  const effectiveSqft = Math.max(customSqft, minAllowedSqft);
  const baseCalculatedPrice = effectiveSqft * effectivePricePerSqft * selectedDurationMonths;
  const discountedCalculatedPrice = Math.round(baseCalculatedPrice * (1 - totalDiscountPct / 100));
  const finalPriceInRupees = is100PercentDiscount ? 0 : discountedCalculatedPrice;
  const finalAmountInPaise = is100PercentDiscount ? 0 : discountedCalculatedPrice * 100;

  const handleApplyCoupon = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const clean = couponInput.trim().toUpperCase();
    if (!clean) return;

    try {
      const email = typeof window !== "undefined" ? (localStorage.getItem("officex_user_email") || "") : "";
      const res = await fetch(`/api/subscription/coupons/validate?code=${encodeURIComponent(clean)}`, {
        headers: { "x-user-email": email },
      });
      const data = await res.json();

      if (data.valid) {
        setAppliedCoupon(clean);
        const discountValue = Number(data.discountPct) || 0;
        setCouponDiscountPct(discountValue);
        setCouponSuccess(data.message || `🎉 Promo code '${clean}' applied! (${discountValue}% OFF)`);
        setCouponError(null);
        if (discountValue === 100 && typeof window !== "undefined") {
          localStorage.setItem("officex_applied_coupon", clean);
          sessionStorage.setItem("officex_applied_coupon", clean);
          localStorage.setItem("officex_subscription", "active");
          sessionStorage.setItem("officex_subscription", "active");
          localStorage.setItem("officex_subscribed_sqft", String(customSqft));
          document.cookie = "officex_subscription=active; path=/; max-age=2592000; SameSite=Lax";
        }
      } else {
        setCouponError(data.message || "Invalid or expired coupon code.");
        setCouponSuccess(null);
        setCouponDiscountPct(0);
      }
    } catch {
      if (clean === "RENTROLL12" || clean === "OFFICEX100" || clean === "FREE100") {
        setAppliedCoupon(clean);
        setCouponSuccess(`🎉 Coupon '${clean}' applied! 100% FREE Access activated for ${selectedPlan.name} (₹0).`);
        setCouponError(null);
      } else {
        setCouponError("Invalid coupon code. Contact administrator for special discount access.");
        setCouponSuccess(null);
      }
    }
  };

  const handleRemoveCoupon = () => {
    setAppliedCoupon(null);
    setCouponInput("");
    setCouponSuccess(null);
    setCouponError(null);
  };

  // Helper to permanently persist subscription across all storage layers
  const persistSubscription = async (
    email: string,
    coupon: string = "none",
    paymentId: string = "FREE_OFFICEX100",
    planId: string = selectedPlan.id,
    durationMonths: number = selectedDurationMonths
  ) => {
    const cleanEmail = email.toLowerCase().trim();
    if (typeof window !== "undefined") {
      localStorage.setItem("officex_subscription", "active");
      sessionStorage.setItem("officex_subscription", "active");
      localStorage.setItem("officex_owner_subscribed", "true");
      sessionStorage.setItem("officex_owner_subscribed", "true");
      localStorage.setItem("officex_subscription_status", "active");
      sessionStorage.setItem("officex_subscription_status", "active");
      localStorage.setItem("officex_rentroll_subscribed", "true");
      sessionStorage.setItem("officex_rentroll_subscribed", "true");
      localStorage.setItem("officex_subscription_plan", planId || "techpark");
      sessionStorage.setItem("officex_subscription_plan", planId || "techpark");
      localStorage.setItem("officex_selected_plan", planId || "techpark");
      localStorage.setItem("officex_subscription_duration", String(durationMonths));
      if (cleanEmail) {
        localStorage.setItem(`officex_sub_${cleanEmail}`, "active");
        sessionStorage.setItem(`officex_sub_${cleanEmail}`, "active");
        document.cookie = `officex_sub_${encodeURIComponent(cleanEmail)}=active; path=/; max-age=2592000; SameSite=Lax`;
      }
      document.cookie = "officex_subscription=active; path=/; max-age=2592000; SameSite=Lax";
      document.cookie = "officex_owner_subscribed=true; path=/; max-age=2592000; SameSite=Lax";
      document.cookie = "officex_subscription_status=active; path=/; max-age=2592000; SameSite=Lax";
      localStorage.setItem("officex_payment_id", paymentId);
      localStorage.setItem("officex_order_id", `ORD_${paymentId}`);
    }

    // Call server to persist in PostgreSQL user_subscriptions table & system_kv_store
    try {
      await fetch("/api/subscription/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: cleanEmail || "active_user",
          coupon,
          paymentId,
          plan: planId || "techpark",
          plan_name: selectedPlan.name,
          duration_months: durationMonths,
          billing_cycle: durationMonths === 12 ? "annual" : durationMonths === 6 ? "half_yearly" : durationMonths === 4 ? "4_months" : durationMonths === 2 ? "bimonthly" : "monthly",
          amount: finalPriceInRupees,
          subscribed_sqft: effectiveSqft,
        })
      });
    } catch {
      // Non-blocking
    }
  };

  useEffect(() => {
    const checkSubscriptionState = async () => {
      if (typeof window !== "undefined") {
        try {
          const urlParams = new URLSearchParams(window.location.search);
          // Delegated manager invitation bypass & auto-grant (only if owner is subscribed)
          if (urlParams.get("invite") || urlParams.get("mgr")) {
            const ownerSubParam = urlParams.get("owner_sub") ?? urlParams.get("sub");
            if (ownerSubParam === "0") {
              // Owner is not subscribed: do not auto-grant subscription
            } else {
              localStorage.setItem("officex_subscription", "active");
              sessionStorage.setItem("officex_subscription", "active");
              document.cookie = "officex_subscription=active; path=/; max-age=2592000; SameSite=Lax";
              const mgrName = urlParams.get("mgr");
              if (mgrName) {
                localStorage.setItem("officex_user_name", mgrName);
                localStorage.setItem("officex_user_role", "Property Manager / Centre Manager");
                localStorage.setItem("officex_role_key", "property_manager");
              }
              setIsSubscribed(true);
              setIsLoggedIn(true);
              setIsChecking(false);
              return;
            }
          }

          // Read URL param or stored preference for selected plan
          const urlPlan = urlParams.get("plan")?.toLowerCase();
          const storedPlan = localStorage.getItem("officex_selected_plan")?.toLowerCase();
          const target = urlPlan || storedPlan;
          if (target === "starter" || target === "50") {
            setSelectedPlanId("starter");
          } else if (target === "reit-mega" || target === "reit" || target === "enterprise" || target === "200") {
            setSelectedPlanId("reit-mega");
          } else if (target === "techpark" || target === "100") {
            setSelectedPlanId("techpark");
          }
        } catch {
          // Non-blocking
        }
      }

      // 1. Check if user is already onboarded or active subscriber
      const isOnboarded =
        (typeof window !== "undefined" && (
          localStorage.getItem("officex_rentroll_onboarded") === "true" ||
          localStorage.getItem("officex_onboarding_completed") === "1" ||
          sessionStorage.getItem("officex_onboarding_completed") === "1"
        )) || getCookie("officex_onboarding_completed") === "1";

      let email = (
        getClientUserEmail() ||
        getCookie("officex_user_email") ||
        (typeof window !== "undefined" ? localStorage.getItem("officex_user_email") || sessionStorage.getItem("officex_user_email") : "") ||
        ""
      ).toLowerCase().trim();

      let name =
        (typeof window !== "undefined" ? localStorage.getItem("officex_user_name") || sessionStorage.getItem("officex_user_name") : "") ||
        getCookie("officex_user_name") ||
        "";

      let role =
        getCookie("officex_user_role") ||
        (typeof window !== "undefined" ? localStorage.getItem("officex_user_role") || sessionStorage.getItem("officex_user_role") : "") ||
        "Property Owner";

      // Also check active Supabase Auth session directly
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.user?.email) {
          email = session.user.email.toLowerCase().trim();
          name = session.user.user_metadata?.full_name || session.user.email.split("@")[0] || name;
          if (typeof window !== "undefined") {
            localStorage.setItem("officex_user_email", email);
            localStorage.setItem("officex_user_name", name);
          }
          document.cookie = `officex_user_email=${encodeURIComponent(email)}; path=/; max-age=86400; SameSite=Lax`;
          document.cookie = "officex_session_active=1; path=/; max-age=86400; SameSite=Lax";
        }
      } catch {
        // Non-blocking
      }

      const sessionActive =
        getCookie("officex_session_active") === "1" ||
        (typeof window !== "undefined" && (
          localStorage.getItem("officex_session_active") === "1" ||
          sessionStorage.getItem("officex_session_active") === "1"
        ));

      setUserEmail(email);
      setUserName(name || "Commercial Owner");
      setUserRole(role);
      setIsLoggedIn(Boolean(email || sessionActive));

      // Strict Rent Roll subscription validation:
      // Only users who have a verified paid subscription or executive super admin status are granted access.
      let verifiedSub = false;

      const isAdmin =
        email === "admin@gmail.com" ||
        email === "medistationlifecare@gmail.com" ||
        role === "super_admin" ||
        role === "Super Administrator" ||
        (typeof window !== "undefined" && (
          localStorage.getItem("officex_admin") === "1" ||
          localStorage.getItem("officex_role") === "super_admin"
        ));

      const locallySubscribed =
        (typeof window !== "undefined" && (
          localStorage.getItem("officex_subscription") === "active" ||
          localStorage.getItem("officex_subscription_status") === "active" ||
          localStorage.getItem("officex_owner_subscribed") === "true" ||
          localStorage.getItem("officex_rentroll_subscribed") === "true" ||
          sessionStorage.getItem("officex_subscription") === "active"
        )) || getCookie("officex_subscription") === "active";

      if (isAdmin) {
        verifiedSub = true;
      } else if (email) {
        // Query server-side subscription database - authoritative check
        try {
          const res = await fetch('/api/subscription/status', {
            headers: {
              ...getClientAuthHeaders(),
              'x-user-email': email,
            },
            cache: 'no-store',
          });
          if (res.ok) {
            const data = await res.json();
            if (data?.subscribed && data.plan !== "none" && data.plan !== "free") {
              verifiedSub = true;
              if (typeof window !== "undefined") {
                localStorage.setItem("officex_subscription", "active");
                localStorage.setItem("officex_owner_subscribed", "true");
                localStorage.setItem("officex_subscription_status", "active");
              }
            } else {
              // Server confirms NOT subscribed
              verifiedSub = false;
              if (typeof window !== "undefined") {
                localStorage.removeItem("officex_subscription");
                localStorage.removeItem("officex_owner_subscribed");
                localStorage.removeItem("officex_subscription_status");
                localStorage.removeItem("officex_rentroll_subscribed");
              }
            }
          } else {
            verifiedSub = false;
          }
        } catch {
          verifiedSub = false;
        }
      } else {
        verifiedSub = locallySubscribed;
      }

      setIsSubscribed(verifiedSub);
      setIsRoleDecided(true);
      setIsChecking(false);
    };

    checkSubscriptionState();
  }, [pathname, router]);

  // Handle 100% Free Instant Claim or Paid Razorpay Subscription
  const handleActivateSubscription = async () => {
    setIsPaymentProcessing(true);
    const email = (userEmail || (typeof window !== "undefined" ? localStorage.getItem("officex_user_email") : "") || "").trim().toLowerCase();
    const effectiveName = (userName || ownerName || "Account Holder").trim();
    const effectiveBuilding = (typeof window !== "undefined" ? localStorage.getItem("officex_property_name") : "") || `${effectiveName}'s Commercial Portfolio`;
    const cleanPhone = phone.trim();
    const phoneDigits = cleanPhone.replace(/\D/g, "");

    if (!email) {
      setPaymentToast("Please provide your work email above to activate subscription.");
      setTimeout(() => setPaymentToast(null), 4000);
      setIsPaymentProcessing(false);
      return;
    }

    if (!isLoggedIn && (!cleanPhone || phoneDigits.length < 10)) {
      setPaymentToast("Mobile number is mandatory. Please enter a valid 10-digit number.");
      setTimeout(() => setPaymentToast(null), 4000);
      setIsPaymentProcessing(false);
      return;
    }

    // Persist onboarding details
    if (typeof window !== "undefined") {
      localStorage.setItem("officex_user_name", effectiveName);
      sessionStorage.setItem("officex_user_name", effectiveName);
      if (cleanPhone) {
        localStorage.setItem("officex_user_phone", cleanPhone);
        localStorage.setItem("officex_user_mobile", cleanPhone);
      }
      if (!localStorage.getItem("officex_user_properties")) {
        localStorage.setItem("officex_user_properties", "[]");
      }
      if (!localStorage.getItem("officex_active_leases")) {
        localStorage.setItem("officex_active_leases", "[]");
      }
    }

    // If 100% Discounted (RENTROLL12 / OFFICEX100) — Instant One-Click Free Activation
    if (is100PercentDiscount) {
      await persistSubscription(email, appliedCoupon || "RENTROLL12", `FREE_${appliedCoupon || "RENTROLL12"}_${Date.now()}`, selectedPlan.id);
      if (typeof window !== "undefined") {
        sessionStorage.setItem("officex_session_active", "1");
        localStorage.setItem("officex_session_active", "1");
        sessionStorage.setItem("officex_user_email", email);
        localStorage.setItem("officex_user_email", email);
        localStorage.setItem("officex_subscribed_sqft", String(customSqft));
        sessionStorage.setItem("officex_subscribed_sqft", String(customSqft));
        localStorage.setItem("officex_rentroll_onboarded", "true");
        localStorage.setItem("officex_onboarding_completed", "1");
        sessionStorage.setItem("officex_onboarding_completed", "1");
        document.cookie = "officex_onboarding_completed=1; path=/; max-age=2592000; SameSite=Lax";
        document.cookie = "officex_auth=1; path=/; max-age=86400; SameSite=Lax";
        document.cookie = "officex_session_active=1; path=/; max-age=86400; SameSite=Lax";
      }
      setIsLoggedIn(true);
      setIsSubscribed(true);
      setIsPaymentProcessing(false);
      setPaymentToast(`🎉 100% Free Access to ${selectedPlan.name} Activated! Routing to workspace...`);
      setTimeout(() => {
        const rk = normalizeRoleKey(
          getAuthCookie("officex_role_key") ||
            localStorage.getItem("officex_role_key") ||
            sessionStorage.getItem("officex_role_key") ||
            localStorage.getItem("officex_active_portal") ||
            "owner"
        );
        const dest = isRestrictedDelegatedRole(rk) ? getRoleHomeDashboard(rk) : "/properties/rent-roll";
        router.push(dest);
      }, 400);
      return;
    }

    // Dynamic paid subscription via Razorpay based on selected plan
    try {
      await initiateRazorpayPayment({
        amount: Math.round(finalAmountInPaise),
        receipt: `SUB_${selectedPlan.id.toUpperCase()}_${Date.now()}`,
        description: `OfficeX ${selectedPlan.name} Subscription - ${portalName}`,
        prefillName: userName || "Member",
        prefillEmail: email,
        notes: {
          portal: portalName,
          user_email: email,
          type: "subscription",
          plan_id: selectedPlan.id,
          plan_name: selectedPlan.name,
          plan_price: `INR ${selectedPlan.price}`,
          coupon: appliedCoupon || "none",
          discount: "0%",
        },
        onSuccess: async (response) => {
          await persistSubscription(email, appliedCoupon || "none", response.razorpay_payment_id, selectedPlan.id);
          if (typeof window !== "undefined") {
            sessionStorage.setItem("officex_session_active", "1");
            localStorage.setItem("officex_session_active", "1");
            sessionStorage.setItem("officex_user_email", email);
            localStorage.setItem("officex_user_email", email);
            localStorage.setItem("officex_subscribed_sqft", String(customSqft));
            sessionStorage.setItem("officex_subscribed_sqft", String(customSqft));
            localStorage.setItem("officex_rentroll_onboarded", "true");
            localStorage.setItem("officex_onboarding_completed", "1");
            sessionStorage.setItem("officex_onboarding_completed", "1");
            document.cookie = "officex_onboarding_completed=1; path=/; max-age=2592000; SameSite=Lax";
            document.cookie = "officex_auth=1; path=/; max-age=86400; SameSite=Lax";
            document.cookie = "officex_session_active=1; path=/; max-age=86400; SameSite=Lax";
          }
          setIsLoggedIn(true);
          setIsSubscribed(true);
          setPaymentToast(`Subscription to ${selectedPlan.name} activated! Routing to workspace...`);
          setTimeout(() => {
            const rk = normalizeRoleKey(
              getAuthCookie("officex_role_key") ||
                localStorage.getItem("officex_role_key") ||
                sessionStorage.getItem("officex_role_key") ||
                localStorage.getItem("officex_active_portal") ||
                "owner"
            );
            const dest = isRestrictedDelegatedRole(rk) ? getRoleHomeDashboard(rk) : "/properties/rent-roll";
            router.push(dest);
          }, 400);
        },
        onFailure: (error) => {
          console.error("Subscription payment failed:", error);
          setIsPaymentProcessing(false);
          setPaymentToast(`Payment failed: ${error?.description || error?.message || "Please try again"}`);
          setTimeout(() => setPaymentToast(null), 5000);
        },
      });
    } catch (error: any) {
      console.error("Subscription payment error:", error);
      setPaymentToast(`Error: ${error.message || "Could not initiate payment"}`);
      setTimeout(() => setPaymentToast(null), 5000);
    } finally {
      setIsPaymentProcessing(false);
    }
  };

  const handleExitDashboard = () => {
    exitDashboardToOfficeX(pathname);
  };

  if (isChecking) {
    return (
      <div className="min-h-screen bg-slate-900 flex items-center justify-center p-6 text-white font-sans">
        <div className="flex flex-col items-center gap-3 animate-pulse">
          <div className="w-8 h-8 border-3 border-teal-400 border-t-transparent rounded-full animate-spin" />
          <p className="text-xs font-bold text-slate-400">Verifying workspace permissions &amp; subscription...</p>
        </div>
      </div>
    );
  }

  // Paywall Modal if logged in but not subscribed
  if (!isSubscribed) {
    const rawGateRole =
      (typeof window !== "undefined" && (getCookie("officex_role_key") || localStorage.getItem("officex_role_key") || localStorage.getItem("officex_active_portal"))) ||
      userRole ||
      "owner";
    const gateRoleKey = normalizeRoleKey(rawGateRole);
    const gateHomeHref =
      gateRoleKey === "owner" ? (fallbackLandingPage || "/dashboard/owner") : getRoleHomeDashboard(gateRoleKey);

    return (
      <div className="min-h-screen bg-[#071324] flex items-center justify-center p-4 sm:p-6 font-sans">
        {/* Payment Toast */}
        {paymentToast && (
          <div className="fixed top-6 right-6 z-[9999] bg-white border border-slate-200 shadow-2xl rounded-2xl p-4 max-w-sm animate-in slide-in-from-right">
            <p className="text-xs font-bold text-slate-800">{paymentToast}</p>
          </div>
        )}

        <div className="w-full max-w-2xl max-h-[88vh] flex flex-col bg-white rounded-3xl shadow-2xl border border-slate-200 relative overflow-hidden">
          {/* Top Decorative Header */}
          <div className="absolute top-0 left-0 right-0 h-2 bg-gradient-to-r from-[#0F8B7D] via-teal-400 to-[#071324]" />

          <div className="flex items-center justify-between px-5 sm:px-8 py-4 border-b border-slate-100 shrink-0">
            <div className="flex items-center gap-3">
              <Image src="/logo-removebg-preview.png" alt="OfficeX" width={34} height={34} className="object-contain" />
              <div>
                <h2 className="text-sm font-black text-slate-900">OfficeX {portalName}</h2>
                <p className="text-[11px] text-slate-500 font-semibold">Institutional Commercial Operating Suite</p>
              </div>
            </div>
            {isLoggedIn ? (
              <div className="flex items-center gap-2">
                <Link
                  href={gateHomeHref}
                  className="px-3 py-1.5 rounded-xl bg-teal-50 hover:bg-teal-100 text-[#0D7B6C] font-extrabold text-xs flex items-center gap-1.5 transition-colors cursor-pointer border border-teal-200"
                >
                  <ArrowLeft size={13} />
                  <span>Workspace Dashboard</span>
                </Link>
                <button
                  onClick={handleExitDashboard}
                  className="text-xs font-bold text-slate-400 hover:text-rose-600 flex items-center gap-1 transition-colors cursor-pointer ml-1"
                  title="Exit Dashboard (stay signed in to OfficeX)"
                >
                  <LogOut size={13} />
                  <span className="hidden sm:inline">Exit Dashboard</span>
                </button>
                <Link
                  href={gateHomeHref}
                  className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-800 flex items-center justify-center transition-colors cursor-pointer ml-1"
                  title="Close"
                >
                  <X size={16} />
                </Link>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <Link
                  href={`/login?context=rent-roll&redirect=${encodeURIComponent(pathname)}`}
                  className="text-xs font-bold text-[#0F8B7D] hover:underline flex items-center gap-1 transition-colors"
                >
                  <span>Existing Subscriber Sign In →</span>
                </Link>
                <Link
                  href={gateHomeHref}
                  className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-800 flex items-center justify-center transition-colors cursor-pointer ml-1"
                  title="Close"
                >
                  <X size={16} />
                </Link>
              </div>
            )}
          </div>

          {/* Scrollable Modal Content Body */}
          <div className="overflow-y-auto px-5 sm:px-8 py-4 space-y-4 flex-1">

          {/* Step 1 Indicator: Prominent User Signed In Status or Email Capture */}
          {isLoggedIn ? (
            <div className="bg-emerald-50/90 border border-emerald-200 rounded-2xl p-4 my-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-xl bg-gradient-to-tr from-[#0F8B7D] to-teal-500 text-white font-black flex items-center justify-center text-base shadow-xs shrink-0">
                  {userName ? userName.charAt(0).toUpperCase() : "U"}
                </div>
                <div className="text-left min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-black text-slate-900 truncate max-w-[200px] sm:max-w-xs">{userName}</span>
                    <span className="inline-flex items-center gap-1 text-[10px] font-black text-emerald-800 bg-emerald-200/80 px-2 py-0.5 rounded-full uppercase tracking-wider">
                      <CheckCircle size={11} className="text-emerald-700" />
                      Signed In
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 font-medium truncate max-w-[220px] sm:max-w-sm mt-0.5">{userEmail || "Google Verified Account"}</p>
                </div>
              </div>
              <div className="self-start sm:self-center shrink-0">
                <span className="text-[10px] font-black uppercase tracking-wider text-emerald-800 bg-white border border-emerald-300 px-2.5 py-1 rounded-lg shadow-2xs">
                  Step 1 of 2 Complete
                </span>
              </div>
            </div>
          ) : (
            <div className="bg-teal-50/80 border border-teal-200 rounded-2xl p-4 my-5 shadow-xs space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#0F8B7D]">
                  New Account Setup & Subscription
                </span>
                <Link
                  href={`/login?context=rent-roll&redirect=${encodeURIComponent(pathname)}`}
                  className="text-xs font-bold text-[#0F8B7D] hover:underline"
                >
                  Already Subscribed? Sign In
                </Link>
              </div>

              {/* Google 1-Click Button with Payment Gateway Verification */}
              <button
                type="button"
                onClick={async () => {
                  try {
                    if (typeof window !== "undefined") {
                      localStorage.setItem("officex_oauth_context", "rent-roll");
                      sessionStorage.setItem("officex_oauth_context", "rent-roll");
                      localStorage.setItem("officex_oauth_role", "owner");
                      localStorage.setItem("officex_oauth_redirect", "/properties/rent-roll");
                    }
                    const redirectUrl = typeof window !== "undefined"
                      ? `${window.location.origin}/signup?context=rent-roll&role=owner&module=rent-roll&redirect=${encodeURIComponent(pathname || "/properties/rent-roll")}`
                      : "https://www.officex.pro/signup";

                    if (is100PercentDiscount) {
                      await persistSubscription(userEmail || "", appliedCoupon || "RENTROLL12", `FREE_${appliedCoupon || "RENTROLL12"}_${Date.now()}`, selectedPlan.id);
                      setPaymentToast(`🎉 100% Free Lifetime Offer for ${selectedPlan.name} Activated! Redirecting to Google...`);
                      setTimeout(async () => {
                        await supabase.auth.signInWithOAuth({
                          provider: "google",
                          options: { redirectTo: redirectUrl }
                        });
                      }, 700);
                      return;
                    }

                    // Otherwise launch payment gateway for selected plan
                    await initiateRazorpayPayment({
                      amount: finalAmountInPaise,
                      receipt: `GOOGLE_GATE_${selectedPlan.id.toUpperCase()}_${Date.now()}`,
                      description: `Rent Roll ${selectedPlan.name} Subscription - Commercial Portfolio`,
                      prefillName: ownerName || "Account Holder",
                      prefillEmail: userEmail,
                      notes: { portal: portalName, auth_provider: "google", plan_id: selectedPlan.id, plan_price: `INR ${selectedPlan.price}` },
                      onSuccess: async (response) => {
                        await persistSubscription(userEmail || "", "none", response.razorpay_payment_id, selectedPlan.id);
                        setPaymentToast("Payment verified! Redirecting to Google to complete sign-in...");
                        setTimeout(async () => {
                          await supabase.auth.signInWithOAuth({
                            provider: "google",
                            options: { redirectTo: redirectUrl }
                          });
                        }, 700);
                      },
                      onFailure: (err) => {
                        setPaymentToast(err?.description || "Payment cancelled. Please complete payment to unlock Rent Roll via Google.");
                      }
                    });
                  } catch (e: any) {
                    console.error("Google auth error:", e);
                    setPaymentToast(e.message || "Could not launch payment gateway.");
                  }
                }}
                className="w-full py-2 px-3 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 font-bold text-xs transition-all flex items-center justify-center gap-2.5 shadow-2xs cursor-pointer"
              >
                <svg width="16" height="16" viewBox="0 0 24 24">
                  <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                  <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                  <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/>
                  <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/>
                </svg>
                <span>
                  {is100PercentDiscount
                    ? "Continue with Google (100% Free · ₹0)"
                    : `Continue with Google (Pay ₹${selectedPlan.price} & Unlock)`}
                </span>
              </button>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <div>
                  <label className="text-[11px] font-bold text-slate-700 uppercase tracking-wider block mb-1">
                    Your Full Name *
                  </label>
                  <input
                    type="text"
                    value={ownerName}
                    onChange={(e) => setOwnerName(e.target.value)}
                    placeholder="e.g. Rajesh Sharma"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm font-medium focus:ring-2 focus:ring-[#0F8B7D]/20 focus:border-[#0F8B7D] outline-none"
                    required
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-700 uppercase tracking-wider block mb-1">
                    Work Email Address *
                  </label>
                  <input
                    type="email"
                    value={userEmail}
                    onChange={(e) => setUserEmail(e.target.value)}
                    placeholder="e.g. you@company.com"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm font-medium focus:ring-2 focus:ring-[#0F8B7D]/20 focus:border-[#0F8B7D] outline-none"
                    required
                  />
                </div>
              </div>

              <div>
                <CountryPhoneInput
                  label="Mobile Number"
                  required
                  value={phone}
                  onChange={(val) => setPhone(val)}
                  placeholder="98765 43210"
                />
              </div>
            </div>
          )}

          {/* Clean Executive Header */}
          <div className="text-center py-2 mb-4">
            <div className="w-10 h-10 mx-auto rounded-xl bg-amber-50 border border-amber-300 text-amber-700 flex items-center justify-center mb-2 shadow-2xs">
              <Lock size={20} />
            </div>
            <h3 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
              Rent Roll &amp; CAM Billing Suite Locked
            </h3>
            <p className="text-xs text-slate-600 mt-1 max-w-md mx-auto font-medium">
              Your free workspace is active! You can manage properties, demarcated units, tenants, and contracts. Subscribe below to unlock automated rent rolls, step escalations, and GST/CAM billing.
            </p>
          </div>

          {/* ──── INTERACTIVE SQUARE FOOTAGE CHOOSER ──── */}
                    {/* Universal Minimum Floor Notice if properties registered */}
          {totalPortfolioSqft > 0 && !floorNoticeDismissed && (
            <div className="mb-3 p-3 rounded-xl bg-teal-50 border border-teal-200 text-teal-900 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 shadow-2xs">
              <div className="flex items-center gap-2 font-bold">
                <Building2 size={16} className="text-[#0F8B7D] shrink-0" />
                <span>Total Properties Registered: <strong className="font-mono text-slate-900 font-black">{totalPortfolioSqft.toLocaleString("en-IN")} Sq.Ft</strong></span>
                <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-teal-700 text-white tracking-wider ml-1">
                  Compulsory Minimum Floor
                </span>
              </div>
              <button
                type="button"
                onClick={() => setFloorNoticeDismissed(true)}
                className="text-slate-400 hover:text-slate-700 p-1 rounded-lg self-end sm:self-auto cursor-pointer"
                title="Dismiss notice"
              >
                <X size={14} />
              </button>
            </div>
          )}

          <div className="mb-4 bg-slate-50 border border-slate-200/90 rounded-2xl p-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-2.5">
              <div>
                <label className="text-[11px] font-black uppercase tracking-wider text-slate-800 block">
                  Managed Square Footage (Sq.Ft)
                </label>
                <span className="text-[11px] text-slate-500 font-medium">
                  Dynamic rate calculated per square foot.
                </span>
              </div>
              <div className="relative w-full sm:w-44">
                <input
                  type="number"
                  min={minAllowedSqft}
                  step="5000"
                  value={customSqft}
                  onChange={(e) => {
                    const raw = Number(e.target.value) || 0;
                    const val = Math.max(minAllowedSqft, raw);
                    setCustomSqft(val);
                    if (typeof window !== "undefined") {
                      localStorage.setItem("officex_subscribed_sqft", String(val));
                    }
                  }}
                  className="w-full px-3 py-1.5 pr-11 rounded-xl border border-slate-300 bg-white text-sm font-mono font-black text-slate-900 text-right focus:border-[#0F8B7D] outline-none shadow-2xs"
                />
                <span className="absolute right-3 top-2 text-[11px] font-bold text-slate-400">sq.ft</span>
              </div>
            </div>

            {/* Quick Presets */}
            <div className="flex items-center gap-1.5 flex-wrap pt-2 border-t border-slate-200/60">
              <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider mr-1">Presets:</span>
              {(() => {
                const standard = [5000, 10000, 25000, 50000, 100000, 250000, 500000, 1000000];
                const higher = standard.filter((p) => p >= minAllowedSqft);
                const presetsToRender = higher.slice(0, 5);
                if (minAllowedSqft > 0 && !presetsToRender.includes(minAllowedSqft)) {
                  presetsToRender.unshift(minAllowedSqft);
                }
                return presetsToRender.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      const val = Math.max(minAllowedSqft, preset);
                      setCustomSqft(val);
                      if (typeof window !== "undefined") {
                        localStorage.setItem("officex_subscribed_sqft", String(val));
                      }
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                      customSqft === preset
                        ? "bg-[#0F8B7D] text-white shadow-2xs font-black"
                        : "bg-white border border-slate-200 text-slate-600 hover:border-slate-300 hover:bg-slate-100"
                    }`}
                  >
                    {preset === minAllowedSqft && minAllowedSqft > 10000 ? "Min: " : ""}
                    {preset >= 100000 ? `${(preset / 100000).toFixed(preset % 100000 === 0 ? 0 : 1)}L sq.ft` : `${(preset / 1000).toFixed(0)}k sq.ft`}
                  </button>
                ));
              })()}
            </div>
          </div>

                    {/* ──── SUBSCRIPTION DURATION / TIMEFRAME SELECTOR ──── */}
          <div className="mb-4 bg-slate-50 border border-slate-200/90 rounded-2xl p-3.5">
            <div className="flex items-center justify-between mb-2">
              <div>
                <label className="text-[11px] font-black uppercase tracking-wider text-slate-800 block">
                  Select Subscription Period
                </label>
                <span className="text-[11px] text-slate-500 font-medium">
                  Choose commitment duration. Recorded permanently in PostgreSQL.
                </span>
              </div>
              {durationDiscountPct > 0 && (
                <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300">
                  Save {durationDiscountPct}%
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {[
                { months: 1, days: "30 Days", label: "1 Month", tag: "Monthly", discount: 0 },
                { months: 2, days: "60 Days", label: "2 Months", tag: "Bi-Monthly", discount: 3 },
                { months: 4, days: "120 Days", label: "4 Months", tag: "4 Months", discount: 7 },
                { months: 6, days: "180 Days", label: "6 Months", tag: "Half-Year", discount: 10 },
                { months: 12, days: "365 Days", label: "1 Year", tag: "Annual · Best Value", discount: 20 },
              ].map((d) => (
                <button
                  key={d.months}
                  type="button"
                  onClick={() => setSelectedDurationMonths(d.months)}
                  className={`p-2.5 rounded-xl border text-center transition-all cursor-pointer flex flex-col items-center justify-center ${
                    selectedDurationMonths === d.months
                      ? "bg-[#0F8B7D] text-white border-[#0F8B7D] shadow-xs font-black"
                      : "bg-white text-slate-700 border-slate-200 hover:border-slate-300 hover:bg-slate-50 font-bold"
                  }`}
                >
                  <span className="text-xs font-bold">{d.label}</span>
                  <span className={`text-[10px] font-bold px-1.5 py-0.2 rounded-full mt-0.5 ${
                    selectedDurationMonths === d.months
                      ? "bg-white/20 text-white"
                      : "bg-teal-50 text-teal-800"
                  }`}>
                    {d.days}
                  </span>
                  <span className={`text-[9px] mt-0.5 ${selectedDurationMonths === d.months ? "text-teal-100 font-semibold" : "text-slate-400 font-medium"}`}>
                    {d.discount > 0 ? `${d.discount}% OFF` : d.tag}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* ──── UNIFIED COMMERCIAL LICENSE (FIXED ₹1 / SQ.FT) ──── */}
          <div className="mb-4">
            {SUBSCRIPTION_PLAN_OPTIONS.map((plan) => {
              const planTotal = effectiveSqft * plan.price;
              return (
                <div
                  key={plan.id}
                  className="rounded-2xl p-4 bg-teal-50/70 border-2 border-[#0F8B7D] shadow-sm ring-1 ring-[#0F8B7D]/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-black text-slate-900 tracking-tight">
                        {plan.name}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-[#0F8B7D] text-white text-[9px] font-black uppercase tracking-wider">
                        {plan.badge}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 font-medium">{plan.description}</p>
                    <div className="text-[11px] text-[#0F8B7D] font-bold">
                      {plan.scope} · Single Fixed Rate across all features
                    </div>
                  </div>

                  <div className="text-left sm:text-right shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-teal-200/60">
                    <div className="flex sm:justify-end items-baseline gap-1">
                      <span className="text-2xl font-black text-slate-900">₹{plan.price}</span>
                      <span className="text-xs font-bold text-slate-500">/ sq.ft / mo</span>
                    </div>
                    <div className="text-[11px] font-bold text-teal-800">
                      ₹{planTotal.toLocaleString("en-IN")} / month ({effectiveSqft.toLocaleString("en-IN")} sq.ft)
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* ──── OPTIONAL PROMOTIONAL / PARTNER VOUCHER CODE ──── */}
          <div className="mb-4 bg-slate-50 border border-slate-200/90 rounded-2xl p-3.5">
            <div className="flex items-center justify-between gap-2 mb-2">
              <label className="text-[11px] font-black uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
                <Gift size={14} className="text-[#0F8B7D]" />
                <span>Partner / Promo Voucher</span>
              </label>
              {appliedCoupon && (
                <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                  {appliedCoupon} ({couponDiscountPct}% OFF)
                </span>
              )}
            </div>

            {appliedCoupon ? (
              <div className="flex items-center justify-between p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs">
                <div className="flex items-center gap-2 text-emerald-900 font-bold">
                  <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
                  <span>Promo Code <strong>{appliedCoupon}</strong> Applied ({couponDiscountPct}% OFF)</span>
                </div>
                <button
                  type="button"
                  onClick={handleRemoveCoupon}
                  className="text-xs font-bold text-rose-600 hover:underline cursor-pointer"
                >
                  Remove
                </button>
              </div>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleApplyCoupon();
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  value={couponInput}
                  onChange={(e) => {
                    setCouponInput(e.target.value);
                    setCouponError(null);
                  }}
                  placeholder="Enter promo or voucher code"
                  className="flex-1 px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono uppercase font-bold text-slate-900 outline-none focus:border-[#0F8B7D] shadow-2xs"
                />
                <button
                  type="submit"
                  disabled={!couponInput.trim()}
                  className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-black disabled:bg-slate-300 text-white text-xs font-extrabold transition shadow-2xs cursor-pointer"
                >
                  Apply
                </button>
              </form>
            )}

            {couponError && (
              <p className="text-[11px] font-semibold text-rose-600 mt-1.5">
                {couponError}
              </p>
            )}
            {couponSuccess && !appliedCoupon && (
              <p className="text-[11px] font-semibold text-emerald-700 mt-1.5">
                {couponSuccess}
              </p>
            )}
          </div>

          {/* ──── LIVE CALCULATION SUMMARY ──── */}
          <div className="bg-gradient-to-r from-teal-50 to-emerald-50 rounded-2xl p-3.5 border border-teal-200 mb-5 text-center">
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-teal-800 mb-0.5">
              {is100PercentDiscount ? "PROMOTIONAL 100% FREE ACCESS" : "CALCULATED SUBSCRIPTION FEE"}
            </div>
            <div className="flex items-center justify-center gap-2">
              {is100PercentDiscount ? (
                <>
                  <span className="text-xs font-bold text-slate-400 line-through">
                    ₹{(customSqft * selectedPlan.price).toLocaleString("en-IN")}
                  </span>
                  <span className="text-2xl sm:text-3xl font-black text-[#0F8B7D]">₹0 FREE</span>
                  <span className="text-[10px] font-black text-emerald-800 bg-emerald-100 border border-emerald-300 px-2 py-0.5 rounded-full uppercase">
                    100% OFF
                  </span>
                </>
              ) : (
                <div className="text-2xl font-black text-[#0F8B7D]">
                  ₹{finalPriceInRupees.toLocaleString("en-IN")}
                  <span className="text-xs font-semibold text-slate-500 ml-1">
                    ({customSqft.toLocaleString("en-IN")} sq.ft · {selectedDurationMonths === 12 ? "1 Year (365 Days)" : `${selectedDurationMonths} Month${selectedDurationMonths > 1 ? "s" : ""} (${selectedDurationMonths * 30} Days)`}{durationDiscountPct > 0 ? ` · ${durationDiscountPct}% Off` : ""})
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Action CTAs */}
          <div className="flex flex-col gap-3">
            <button
              onClick={handleActivateSubscription}
              disabled={isPaymentProcessing}
              className={`w-full py-3.5 px-4 rounded-xl text-white font-black text-xs uppercase tracking-wider shadow-lg hover:shadow-xl transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                is100PercentDiscount
                  ? "bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 shadow-emerald-500/20"
                  : "bg-[#0F8B7D] hover:bg-[#0D7A6E]"
              }`}
            >
              {isPaymentProcessing ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  <span>Activating Workspace...</span>
                </>
              ) : is100PercentDiscount ? (
                <>
                  <Sparkles size={14} className="text-yellow-300" />
                  <span>✨ Activate 100% Free Access (₹0) &amp; Unlock Dashboard Now</span>
                </>
              ) : (
                <>
                  <CreditCard size={14} />
                  <span>Pay ₹{finalPriceInRupees.toLocaleString("en-IN")} &amp; Activate {selectedPlan.name} ({selectedDurationMonths} Mo) Now</span>
                </>
              )}
            </button>

            {/* Explore More Option */}
            <div className="text-center pt-1 pb-1">
              <Link
                href={`/operate/rent-roll/pricing?plan=${selectedPlanId}`}
                className="text-xs font-bold text-slate-500 hover:text-[#0F8B7D] inline-flex items-center gap-1.5 transition group"
              >
                <span>Want to explore all operational specs &amp; comparison?</span>
                <span className="text-[#0F8B7D] font-extrabold group-hover:underline flex items-center gap-1">
                  Explore More in Pricing →
                </span>
              </Link>
            </div>

            {isLoggedIn ? (
              <div className="pt-3 flex flex-col items-center gap-2 border-t border-slate-100">
                <p className="text-[11px] text-slate-500 font-medium">
                  Not ready to activate {portalName}? You will remain signed in to OfficeX.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-3 text-xs font-bold text-[#0F8B7D]">
                  <Link href="/dashboard" className="hover:underline flex items-center gap-1.5 font-extrabold text-[#0D7B6C] bg-teal-50 hover:bg-teal-100 px-3 py-1.5 rounded-xl border border-teal-200 transition">
                    <ArrowLeft size={13} />
                    <span>Return to Workspace Dashboard</span>
                  </Link>
                </div>
              </div>
            ) : (
              <div className="pt-3 text-center border-t border-slate-100">
                <Link
                  href={`/login?redirect=${encodeURIComponent(pathname)}`}
                  className="text-xs font-bold text-[#0F8B7D] hover:underline"
                >
                  Already have an account? Sign In to OfficeX →
                </Link>
              </div>
            )}
          </div>
          </div>
        </div>
      </div>
    );
  }

  // S-01 Workspace Decision Roles (§2.1 Customer Segments, §3 Personas, §4.1 org_type, §5.14 Roles)
  const S01_DECISION_ROLES = [
    {
      key: "owner",
      roleLabel: "Owner / Client Principal",
      orgType: "owner" as const,
      segmentCode: "Segment A · Asset Owner",
      title: "Commercial Property Owner / Landlord",
      subtitle: "Individual Owners, REIT SPVs, Developers & Asset Funds",
      icon: Building2,
      badgeBg: "bg-blue-100 text-blue-800 border-blue-300",
      accentBg: "bg-blue-600 text-white",
      targetDashboard: "/dashboard/owner",
      description: "Own or asset-manage commercial office parks, IT SEZs, or retail assets. Need executive portfolio oversight, revenue leakage defense, and automated investor MIS.",
      whatYouSee: [
        "Portfolio Rent Roll & Occupancy % (Physical & Economic)",
        "Receivables Overdue >60 Days & Holding Over contracts",
        "12-Month Lease Expiration Pipeline & Escalation Calendar",
        "Automated Monthly Owner Statements & Investor MIS"
      ]
    },
    {
      key: "finance_manager",
      roleLabel: "Finance / AR Manager",
      orgType: "owner" as const,
      segmentCode: "Statutory Hub · AR Sub-Ledger",
      title: "Finance Manager / Financial Controller",
      subtitle: "Accounts, Billing & Revenue Assurance Team",
      icon: Receipt,
      badgeBg: "bg-purple-100 text-purple-800 border-purple-300",
      accentBg: "bg-purple-600 text-white",
      targetDashboard: "/dashboard/finance",
      description: "Responsible for monthly tenant billing runs, separate GST tax invoices (Rent / CAM / Utility), TDS reconciliation, unallocated cash, and debt ageing.",
      whatYouSee: [
        "0–90+ Days Receivables Ageing Schedule & Bad Debt Tracker",
        "Monthly Billing Batch Runs & Separate GST Tax Invoices",
        "Unallocated Cash Receipts & Bank Settlement Reconciliations",
        "TDS Credit Certificates & Statutory Output Tax Sub-Ledger"
      ]
    },
    {
      key: "facility_manager",
      roleLabel: "Facility Manager",
      orgType: "facility_manager" as const,
      segmentCode: "Segment C · CAM & Utilities",
      title: "Facility Management Company (IFM)",
      subtitle: "IFM Firms & Technical Building Services",
      icon: Zap,
      badgeBg: "bg-teal-100 text-teal-800 border-teal-300",
      accentBg: "bg-teal-600 text-white",
      targetDashboard: "/dashboard/fm",
      description: "Manage facilities, utility sub-meters, CAM expense pools, and maintenance recoveries on behalf of property owners or condominium associations.",
      whatYouSee: [
        "Monthly Sub-Meter Logging (Electricity, Water, DG Backup)",
        "CAM Cost Pool Budget vs Actual Reconciliation (True-Up)",
        "Charges-Only Contracts & Service-Charge Invoices",
        "Tenant Utility Discrepancies & HVAC Overtime Logs"
      ]
    },
    {
      key: "property_manager",
      roleLabel: "Property Manager / Centre Manager",
      orgType: "property_manager" as const,
      segmentCode: "Segment B/D · On-Ground Operations",
      title: "Property Manager / Centre Manager",
      subtitle: "Operations, Leasing Compliance & Tenant Relations",
      icon: ClipboardList,
      badgeBg: "bg-emerald-100 text-emerald-800 border-emerald-300",
      accentBg: "bg-emerald-600 text-white",
      targetDashboard: "/dashboard/pm",
      description: "On-ground property manager keeping space schedules, lease clauses, security deposit balances, and day-to-day notices 100% compliant.",
      whatYouSee: [
        "S-03 Today Task Queue: critical lease actions due today",
        "Lease Escalation Calendar (90/60/30-day notice alerts)",
        "Missing Lease Deeds, Expired NOCs & Stamp Duty Gaps",
        "Holding Over occupants and upcoming lock-in expiry dates"
      ]
    }
  ];

  const handleConfirmRoleDecision = (chosen: typeof S01_DECISION_ROLES[0]) => {
    if (typeof window !== "undefined") {
      localStorage.setItem("officex_user_role", chosen.roleLabel);
      localStorage.setItem("officex_role_key", chosen.key);
      localStorage.setItem("officex_org_type", chosen.orgType);
      localStorage.setItem("officex_workspace_initialized", "true");
      sessionStorage.setItem("officex_user_role", chosen.roleLabel);
      sessionStorage.setItem("officex_role_key", chosen.key);
      sessionStorage.setItem("officex_org_type", chosen.orgType);
      sessionStorage.setItem("officex_workspace_initialized", "true");
      document.cookie = `officex_user_role=${encodeURIComponent(chosen.roleLabel)}; path=/; max-age=86400; SameSite=Lax`;
      document.cookie = `officex_role_key=${encodeURIComponent(chosen.key)}; path=/; max-age=86400; SameSite=Lax`;
      document.cookie = `officex_org_type=${encodeURIComponent(chosen.orgType)}; path=/; max-age=86400; SameSite=Lax`;
      document.cookie = `officex_workspace_initialized=true; path=/; max-age=86400; SameSite=Lax`;
    }
    setIsRoleDecided(true);
    router.push(chosen.targetDashboard);
  };

  // Enforce specification: User CANNOT see any dashboard before deciding their operational persona!
  if (!isRoleDecided) {
    const activePersona = S01_DECISION_ROLES.find((r) => r.key === selectedPersonaKey) || S01_DECISION_ROLES[0];

    return (
      <div className="min-h-screen bg-slate-950 text-white flex flex-col font-sans p-4 sm:p-6 justify-center items-center">
        <div className="max-w-4xl w-full my-auto py-6">
          {/* Header */}
          <div className="text-center max-w-2xl mx-auto mb-6 sm:mb-8">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-teal-500/10 border border-teal-500/20 text-teal-300 text-xs font-bold uppercase tracking-wider mb-2.5">
              <Sparkles size={13} />
              <span>Workspace &amp; Role Setup</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-black text-white tracking-tight">
              Who is managing this commercial portfolio?
            </h1>
            <p className="mt-2 text-xs sm:text-sm text-slate-400 leading-relaxed">
              Per Section 2.1 Customer Segments &amp; Section 5.14 Access Control, you cannot enter a generic dashboard before deciding your operational responsibility. Please select your role below:
            </p>
          </div>

          {/* Role Cards Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 mb-6">
            {S01_DECISION_ROLES.map((persona) => {
              const IconComp = persona.icon;
              const isSelected = selectedPersonaKey === persona.key;

              return (
                <div
                  key={persona.key}
                  onClick={() => setSelectedPersonaKey(persona.key)}
                  className={`p-4 rounded-2xl border cursor-pointer transition-all flex flex-col justify-between text-left relative ${
                    isSelected
                      ? "bg-slate-900 border-[#0F8B7D] ring-2 ring-[#0F8B7D]/30 shadow-lg shadow-[#0F8B7D]/10"
                      : "bg-slate-900/60 border-slate-800 hover:border-slate-700 hover:bg-slate-900"
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2 mb-2">
                      <div className="flex items-center gap-2.5">
                        <div
                          className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                            isSelected ? "bg-[#0F8B7D] text-white" : "bg-slate-800 text-slate-300"
                          }`}
                        >
                          <IconComp size={18} />
                        </div>
                        <div>
                          <span className="text-[10px] font-bold text-teal-400 block uppercase tracking-wider">
                            {persona.segmentCode}
                          </span>
                          <h3 className="text-xs sm:text-sm font-bold text-white leading-tight">
                            {persona.title}
                          </h3>
                        </div>
                      </div>
                      <div
                        className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                          isSelected ? "bg-[#0F8B7D] border-[#0F8B7D] text-white" : "border-slate-700"
                        }`}
                      >
                        {isSelected && <Check size={12} strokeWidth={3} />}
                      </div>
                    </div>

                    <p className="text-[11px] text-slate-400 mb-3 leading-relaxed">
                      {persona.description}
                    </p>

                    <div className="space-y-1 pt-2 border-t border-slate-800">
                      <span className="text-[9px] font-bold uppercase text-slate-500 tracking-wider block">
                        Included in this Role Dashboard:
                      </span>
                      {persona.whatYouSee.slice(0, 2).map((feature, idx) => (
                        <div key={idx} className="flex items-center gap-1.5 text-[11px] text-slate-300">
                          <div className="w-1 h-1 rounded-full bg-teal-400 shrink-0" />
                          <span className="truncate">{feature}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="mt-3 pt-2 border-t border-slate-800/80 flex items-center justify-between text-[10px] text-slate-500">
                    <span>Landing: <strong className="text-teal-400 font-mono">{persona.targetDashboard}</strong></span>
                    <span className="text-slate-400">{persona.roleLabel}</span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Confirm Button */}

          {/* Confirm Button */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
            <p className="text-xs text-slate-400 text-center sm:text-left">
              After entering, you can access the Central Register, Billing, and Operations from your dashboard anytime.
            </p>
            <button
              onClick={() => handleConfirmRoleDecision(activePersona)}
              className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7367] text-white text-xs font-bold shadow-md shadow-[#0F8B7D]/25 transition-all flex items-center justify-center gap-2 cursor-pointer"
            >
              <span>Launch {activePersona.title} Dashboard</span>
              <ArrowRight size={14} />
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Render children normally if logged in AND subscribed AND role decided
  return <>{children}</>;
}
