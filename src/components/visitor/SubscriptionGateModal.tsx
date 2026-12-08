"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  Lock,
  Sparkles,
  ShieldCheck,
  CheckCircle2,
  X,
  ArrowRight,
  Tag,
  Check,
  AlertTriangle,
  Zap,
} from "lucide-react";
import { getClientAuthHeaders, getClientUserEmail } from "@/lib/auth-storage";
import { initiateRazorpayPayment } from "@/lib/razorpay-client";

interface SubscriptionGateModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  moduleName?: string;
  productCode?: "VISITOR" | "COMPLIANCE" | "VC";
}

export default function SubscriptionGateModal({
  isOpen,
  onClose,
  onSuccess,
  moduleName = "Visitor Management Suite",
  productCode,
}: SubscriptionGateModalProps) {
  const [couponCode, setCouponCode] = useState("");
  const [isVerifyingCoupon, setIsVerifyingCoupon] = useState(false);
  const [appliedCoupon, setAppliedCoupon] = useState<{
    code: string;
    discountPercent: number;
    discountAmount: number;
    finalPrice: number;
    badge: string;
  } | null>(null);
  const [couponError, setCouponError] = useState("");
  const [couponSuccess, setCouponSuccess] = useState("");
  const [propertyCount, setPropertyCount] = useState<number>(1);
  const [isActivating, setIsActivating] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  if (!isOpen) return null;

  const targetProduct =
    productCode || (moduleName.toLowerCase().includes("visitor") ? "VISITOR" : "COMPLIANCE");
  const isVisitorProduct = targetProduct === "VISITOR";
  const unitPrice = isVisitorProduct ? 1499 : 1500;
  const basePrice = unitPrice * Math.max(1, propertyCount);
  const currentPrice = appliedCoupon ? appliedCoupon.finalPrice : basePrice;

  const handleApplyCoupon = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!couponCode.trim()) {
      setCouponError("Please enter a coupon code");
      return;
    }

    setIsVerifyingCoupon(true);
    setCouponError("");
    setCouponSuccess("");

    try {
      const res = await fetch("/api/vc/coupon/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({ code: couponCode.trim(), propertyCount, productCode: targetProduct }),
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
      setCouponError("Failed to apply coupon");
    } finally {
      setIsVerifyingCoupon(false);
    }
  };

  const handleActivate = async () => {
    setIsActivating(true);
    setErrorMsg("");

    try {
      const authHeaders = getClientAuthHeaders();
      const orgName = typeof window !== "undefined" ? localStorage.getItem("officex_org_name") || "Commercial Portfolio" : "Commercial Portfolio";
      const orgId = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
      const userEmail = getClientUserEmail() || (typeof window !== "undefined" ? localStorage.getItem("officex_user_email") || "" : "");

      const targetPlanName =
        targetProduct === "VISITOR"
          ? "Visitor Flow & Speed-Gates"
          : targetProduct === "VC"
            ? "Commercial Pass"
            : "Compliance Per-Property Pass";

      const res = await fetch("/api/vc/razorpay/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
          planName: targetPlanName,
          productCode: targetProduct,
          propertyCount,
          billingCycle: "monthly",
          couponCode: appliedCoupon?.code || couponCode.trim() || "",
          orgName,
          orgId,
          userEmail,
        }),
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        throw new Error(data.message || "Failed to initialize checkout");
      }

      if (data.freeAccess) {
        if (typeof window !== "undefined") {
          localStorage.setItem("officex_vc_sub_active", "active");
          sessionStorage.setItem("officex_vc_sub_active", "active");
          document.cookie = "officex_vc_sub_active=active; path=/; max-age=2592000; SameSite=Lax";
        }
        onSuccess();
        return;
      }

      await initiateRazorpayPayment({
        orderId: data.orderId,
        razorpayKey: data.keyId,
        skipDefaultVerify: true,
        amount: data.amount,
        description:
          targetProduct === "VISITOR"
            ? "OfficeX Visitor Management Pass"
            : "OfficeX Statutory Compliance Pass",
        prefillEmail: userEmail,
        onSuccess: async (rzpRes) => {
          const verifyRes = await fetch("/api/vc/razorpay/verify", {
            method: "POST",
            headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
            body: JSON.stringify({
              razorpay_order_id: rzpRes.razorpay_order_id,
              razorpay_payment_id: rzpRes.razorpay_payment_id,
              razorpay_signature: rzpRes.razorpay_signature,
              orgId,
              orgName,
              productCode: targetProduct,
              planName: targetPlanName,
              propertyCount,
              billingCycle: "monthly",
              couponCode: appliedCoupon?.code || "",
            }),
          });
          const verifyJson = await verifyRes.json();
          if (!verifyRes.ok || !verifyJson.success) {
            throw new Error(verifyJson.message || "Payment verification failed");
          }
          if (typeof window !== "undefined") {
            localStorage.setItem("officex_vc_sub_active", "active");
            sessionStorage.setItem("officex_vc_sub_active", "active");
            document.cookie = "officex_vc_sub_active=active; path=/; max-age=2592000; SameSite=Lax";
          }
          onSuccess();
        },
        onFailure: (err) => {
          setErrorMsg(err?.description || err?.message || "Razorpay checkout cancelled or failed.");
        },
      });
    } catch (err: any) {
      setErrorMsg(err.message || "Failed to activate subscription. Please try again.");
    } finally {
      setIsActivating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-slate-900/45 backdrop-blur-xs animate-fadeIn">
      <div className="relative w-full max-w-lg rounded-3xl bg-white border border-slate-200 shadow-2xl p-6 sm:p-8 text-slate-900 overflow-hidden">
        {/* Close Button */}
        <button
          type="button"
          onClick={onClose}
          className="absolute top-5 right-5 p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-900 transition-colors cursor-pointer"
          title="Close dialog"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Lock Icon & Badge */}
        <div className="flex items-center gap-2 mb-3">
          <div className="w-10 h-10 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600 shadow-2xs">
            <Lock className="w-5 h-5" />
          </div>
          <span className="text-[11px] font-bold uppercase tracking-wider bg-amber-50 text-amber-800 border border-amber-200 px-2.5 py-1 rounded-full">
            Subscription Required
          </span>
        </div>

        {/* Title */}
        <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
          Commercial License Activation
        </h2>
        <p className="text-xs sm:text-sm text-slate-600 mt-1 leading-relaxed">
          Access to the live <strong className="text-slate-900">{moduleName}</strong> requires an active subscription.
        </p>

        {/* Plan Box */}
        <div className="mt-5 p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200">
            <span className="text-xs font-bold text-slate-700">
              {isVisitorProduct
                ? `Buildings / Sites (₹${unitPrice.toLocaleString("en-IN")} / building):`
                : `Properties / Sites (₹${unitPrice.toLocaleString("en-IN")} / property):`}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPropertyCount((p) => Math.max(1, p - 1))}
                className="w-6 h-6 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 font-bold text-xs cursor-pointer"
              >
                -
              </button>
              <input
                type="number"
                min={1}
                value={propertyCount}
                onChange={(e) => setPropertyCount(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
                className="w-12 bg-white border border-slate-300 rounded-lg py-0.5 text-center text-xs font-mono font-bold text-slate-900"
              />
              <button
                type="button"
                onClick={() => setPropertyCount((p) => p + 1)}
                className="w-6 h-6 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 font-bold text-xs cursor-pointer"
              >
                +
              </button>
            </div>
          </div>
          <div className="flex items-baseline justify-between">
            <div>
              <div className="text-xs text-slate-500 font-semibold uppercase tracking-wider">
                {isVisitorProduct
                  ? `Visitor Flow Plan (${propertyCount} ${propertyCount === 1 ? "Building" : "Buildings"})`
                  : `Per-Property Plan (${propertyCount} ${propertyCount === 1 ? "Property" : "Properties"})`}
              </div>
              <div className="flex items-baseline gap-2 mt-1">
                {appliedCoupon && appliedCoupon.finalPrice === 0 ? (
                  <>
                    <span className="text-3xl font-black text-[#0D7B6C]">₹0.00</span>
                    <span className="text-sm text-slate-400 line-through">₹{basePrice.toLocaleString("en-IN")}</span>
                    <span className="text-xs text-slate-500">/ month</span>
                  </>
                ) : (
                  <>
                    <span className="text-3xl font-black text-slate-900">₹{currentPrice.toLocaleString("en-IN")}</span>
                    <span className="text-xs text-slate-500">
                      / month (₹{unitPrice.toLocaleString("en-IN")} × {propertyCount})
                    </span>
                  </>
                )}
              </div>
            </div>

            {appliedCoupon && (
              <span className="text-[10px] font-bold bg-emerald-50 text-[#0D7B6C] border border-emerald-200 px-2 py-0.5 rounded-full flex items-center gap-1">
                <Zap className="w-3 h-3 text-[#0D7B6C]" />
                {appliedCoupon.badge}
              </span>
            )}
          </div>

          <div className="text-[11px] text-slate-600 space-y-1 pt-1 border-t border-slate-200">
            <div className="flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#0D7B6C] shrink-0" />
              <span>Reception &amp; Gate QR Check-In / Check-Out</span>
            </div>
            <div className="flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#0D7B6C] shrink-0" />
              <span>Digital Visitor Badges &amp; Emergency Roll Call</span>
            </div>
            <div className="flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#0D7B6C] shrink-0" />
              <span>Host Approvals, Watchlist Screening &amp; Overstay Alerts</span>
            </div>
          </div>
        </div>

        {/* Promo Code Section */}
        <div className="mt-4 space-y-2">
          <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
            <Tag className="w-3.5 h-3.5 text-[#0D7B6C]" />
            Promo / Partner Coupon Code
          </label>

          <div className="flex gap-2">
            <input
              type="text"
              value={couponCode}
              onChange={(e) => {
                setCouponCode(e.target.value);
                setCouponError("");
              }}
              placeholder="Enter promo code"
              className="flex-1 bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2 text-xs font-mono text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#0D7B6C] uppercase tracking-wider"
            />
            <button
              type="button"
              onClick={handleApplyCoupon}
              disabled={isVerifyingCoupon || !couponCode.trim()}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-800 rounded-xl text-xs font-bold transition-all border border-slate-300 cursor-pointer"
            >
              {isVerifyingCoupon ? "Checking..." : "Apply"}
            </button>
          </div>

          {couponSuccess && (
            <p className="text-[11px] text-[#0D7B6C] flex items-center gap-1 font-semibold">
              <Check className="w-3.5 h-3.5" />
              <span>{couponSuccess}</span>
            </p>
          )}
          {couponError && (
            <p className="text-[11px] text-rose-600 flex items-center gap-1 font-semibold">
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>{couponError}</span>
            </p>
          )}
        </div>

        {errorMsg && (
          <div className="mt-3 p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Actions */}
        <div className="mt-6 space-y-2.5">
          <button
            type="button"
            onClick={handleActivate}
            disabled={isActivating}
            className="w-full py-3 px-4 rounded-xl font-bold text-xs sm:text-sm transition-all duration-200 flex items-center justify-center gap-2 shadow-sm bg-[#0D7B6C] hover:bg-[#0A6357] text-white cursor-pointer"
          >
            {isActivating ? (
              <div className="flex items-center gap-2">
                <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
                <span>Activating Commercial License...</span>
              </div>
            ) : appliedCoupon && appliedCoupon.finalPrice === 0 ? (
              <>
                <span>Activate License</span>
                <ArrowRight className="w-4 h-4" />
              </>
            ) : (
              <>
                <span>Subscribe for ₹{currentPrice}/mo</span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>

          <div className="flex items-center justify-between text-xs text-slate-500 pt-1">
            <Link
              href={
                isVisitorProduct
                  ? "/operate/pricing?mode=standalone&module=visitor"
                  : "/operate/pricing?mode=standalone&module=compliance"
              }
              className="text-[#0D7B6C] font-semibold hover:underline flex items-center gap-1 text-[11px]"
            >
              <span>View pricing details &rarr;</span>
            </Link>
            <button
              type="button"
              onClick={onClose}
              className="text-slate-500 hover:text-slate-800 font-medium text-[11px] cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
