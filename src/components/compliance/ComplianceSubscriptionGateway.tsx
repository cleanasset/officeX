"use client";

import React, { useState, useEffect } from "react";
import {
  CreditCard,
  ShieldCheck,
  Tag,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Building2,
  Zap,
} from "lucide-react";
import { getClientAuthHeaders, getClientUserEmail } from "@/lib/auth-storage";
import { initiateRazorpayPayment } from "@/lib/razorpay-client";

interface ComplianceSubscriptionGatewayProps {
  initialPropertyCount?: number;
  onSuccess?: () => void;
  title?: string;
  subtitle?: string;
}

const UNIT_PRICE_INR = 1500;

export default function ComplianceSubscriptionGateway({
  initialPropertyCount = 1,
  onSuccess,
  title = "Activate Statutory Compliance Plan",
  subtitle = "Unlock Obligations Register, 52-Week Calendar, Evidence Vault, Audits, CAPA, Permits to Work, Risk Heatmap & MIS Exports.",
}: ComplianceSubscriptionGatewayProps) {
  const [propertyCount, setPropertyCount] = useState<number>(Math.max(1, initialPropertyCount || 1));
  const [couponCode, setCouponCode] = useState("");
  const [isVerifyingCoupon, setIsVerifyingCoupon] = useState(false);
  const [appliedCoupon, setAppliedCoupon] = useState<{
    code: string;
    discountPercent: number;
    discountAmount: number;
    finalPrice: number;
  } | null>(null);
  const [couponError, setCouponError] = useState("");
  const [couponSuccess, setCouponSuccess] = useState("");
  const [isActivating, setIsActivating] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    const nextCount = Math.max(1, initialPropertyCount || 1);
    setPropertyCount(nextCount);
  }, [initialPropertyCount]);

  useEffect(() => {
    if (appliedCoupon) {
      const base = UNIT_PRICE_INR * propertyCount;
      const discountAmount = Math.round(((base * appliedCoupon.discountPercent) / 100) * 100) / 100;
      const finalPrice = Math.max(0, Math.round((base - discountAmount) * 100) / 100);
      setAppliedCoupon({ ...appliedCoupon, discountAmount, finalPrice });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [propertyCount]);

  const basePrice = UNIT_PRICE_INR * Math.max(1, propertyCount);
  const finalPrice = appliedCoupon ? appliedCoupon.finalPrice : basePrice;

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
        body: JSON.stringify({ code: couponCode.trim(), propertyCount }),
      });
      const data = await res.json();
      if (res.ok && data.valid) {
        setAppliedCoupon({
          code: data.code,
          discountPercent: data.discountPercent,
          discountAmount: data.discountAmount,
          finalPrice: data.finalPrice,
        });
        setCouponSuccess(data.message || `Coupon ${data.code} applied (${data.discountPercent}% off)`);
      } else {
        setAppliedCoupon(null);
        setCouponError(data.message || "Invalid coupon code");
      }
    } catch {
      setAppliedCoupon(null);
      setCouponError("Failed to validate coupon");
    } finally {
      setIsVerifyingCoupon(false);
    }
  };

  const finalizeActivation = () => {
    if (typeof window !== "undefined") {
      localStorage.setItem("officex_vc_sub_active", "active");
      sessionStorage.setItem("officex_vc_sub_active", "active");
      document.cookie = "officex_vc_sub_active=active; path=/; max-age=2592000; samesite=lax";
      window.dispatchEvent(new Event("officex_auth_change"));
    }
    if (onSuccess) onSuccess();
  };

  const handleActivate = async () => {
    setIsActivating(true);
    setErrorMsg("");

    try {
      const authHeaders = getClientAuthHeaders();
      const orgName =
        typeof window !== "undefined"
          ? localStorage.getItem("officex_org_name") || "Commercial Portfolio"
          : "Commercial Portfolio";
      const orgId =
        typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";

      const orderRes = await fetch("/api/vc/razorpay/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
          planName: "Compliance Per-Property Pass",
          productCode: "COMPLIANCE",
          propertyCount,
          couponCode: appliedCoupon?.code || undefined,
          orgName,
          orgId: orgId || undefined,
        }),
      });

      const orderData = await orderRes.json();
      if (!orderRes.ok) {
        setErrorMsg(orderData.message || "Failed to initiate subscription activation");
        setIsActivating(false);
        return;
      }

      if (orderData.freeAccess || orderData.bypassed) {
        finalizeActivation();
        setIsActivating(false);
        return;
      }

      await initiateRazorpayPayment({
        orderId: orderData.orderId,
        razorpayKey: orderData.keyId,
        skipDefaultVerify: true,
        amount: orderData.amount,
        description: `OfficeX Statutory Compliance (${propertyCount} ${propertyCount === 1 ? "Property" : "Properties"})`,
        prefillName: orgName,
        prefillEmail: getClientUserEmail() || "",
        onSuccess: async (rzpRes) => {
          try {
            const verifyRes = await fetch("/api/vc/razorpay/verify", {
              method: "POST",
              headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
              body: JSON.stringify({
                razorpay_order_id: rzpRes.razorpay_order_id,
                razorpay_payment_id: rzpRes.razorpay_payment_id,
                razorpay_signature: rzpRes.razorpay_signature,
                orgId: orgId || undefined,
                orgName,
                planName: "Compliance Per-Property Pass",
                propertyCount,
                billingCycle: "monthly",
                couponCode: appliedCoupon?.code || "",
              }),
            });
            const verifyJson = await verifyRes.json();
            if (verifyRes.ok && verifyJson.success) {
              finalizeActivation();
            } else {
              setErrorMsg(verifyJson.message || "Payment verification failed");
            }
          } catch {
            setErrorMsg("Error verifying Razorpay payment");
          } finally {
            setIsActivating(false);
          }
        },
        onFailure: (err) => {
          setErrorMsg(err?.description || err?.message || "Payment cancelled by user");
          setIsActivating(false);
        },
      });
    } catch (err: any) {
      setErrorMsg(err?.message || "Subscription error");
      setIsActivating(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-3xl p-6 shadow-sm space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-teal-50 border border-teal-200 text-[#0D7B6C] text-[11px] font-extrabold uppercase tracking-wider mb-2">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Step 2 · Payment Gateway</span>
          </div>
          <h3 className="text-lg font-black text-slate-900">{title}</h3>
          <p className="text-xs text-slate-600 mt-1 leading-relaxed">{subtitle}</p>
        </div>
      </div>

      {/* Pricing Calculator */}
      <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
              <Building2 className="w-4 h-4 text-[#0D7B6C]" />
              <span>Properties to License</span>
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              ₹1,500 INR per property / month
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPropertyCount((p) => Math.max(1, p - 1))}
              className="w-8 h-8 rounded-lg bg-white border border-slate-300 text-slate-700 font-bold hover:bg-slate-100 cursor-pointer"
            >
              -
            </button>
            <input
              type="number"
              min={1}
              value={propertyCount}
              onChange={(e) => setPropertyCount(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
              className="w-14 bg-white border border-slate-300 rounded-lg py-1.5 text-center font-mono text-sm font-black text-slate-900"
            />
            <button
              type="button"
              onClick={() => setPropertyCount((p) => p + 1)}
              className="w-8 h-8 rounded-lg bg-white border border-slate-300 text-slate-700 font-bold hover:bg-slate-100 cursor-pointer"
            >
              +
            </button>
          </div>
        </div>

        <div className="pt-3 border-t border-slate-200 flex items-center justify-between">
          <div className="text-xs font-semibold text-slate-600">
            Total Monthly Fee ({propertyCount} {propertyCount === 1 ? "property" : "properties"})
          </div>
          <div className="text-right">
            {appliedCoupon && (
              <div className="text-xs text-slate-400 line-through font-mono">
                ₹{basePrice.toLocaleString("en-IN")}
              </div>
            )}
            <div className="text-2xl font-black text-slate-900 font-mono">
              ₹{finalPrice.toLocaleString("en-IN")}
              <span className="text-xs font-semibold text-slate-500"> / mo</span>
            </div>
          </div>
        </div>
      </div>

      {/* Coupon Form */}
      <form onSubmit={handleApplyCoupon} className="space-y-2">
        <label className="text-[11px] font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
          <Tag className="w-3.5 h-3.5 text-[#0D7B6C]" />
          <span>Promo / Coupon Code</span>
        </label>
        <div className="flex gap-2">
          <input
            type="text"
            value={couponCode}
            onChange={(e) => {
              setCouponCode(e.target.value.toUpperCase());
              setCouponError("");
            }}
            placeholder="Enter promo or coupon code"
            className="flex-1 bg-white border border-slate-300 rounded-xl px-3.5 py-2 text-xs text-slate-900 uppercase font-mono font-bold focus:outline-none focus:border-[#0D7B6C]"
          />
          <button
            type="submit"
            disabled={isVerifyingCoupon || !couponCode.trim()}
            className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-black text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
          >
            {isVerifyingCoupon ? "Checking..." : "Apply"}
          </button>
        </div>

        {couponError && (
          <div className="text-[11px] text-rose-600 font-semibold flex items-center gap-1">
            <AlertCircle className="w-3.5 h-3.5" />
            <span>{couponError}</span>
          </div>
        )}
        {couponSuccess && (
          <div className="text-[11px] text-emerald-700 font-semibold flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{couponSuccess}</span>
          </div>
        )}
      </form>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Checkout Action */}
      <button
        type="button"
        onClick={handleActivate}
        disabled={isActivating}
        className={`w-full py-3.5 px-5 rounded-xl font-extrabold text-xs sm:text-sm text-white transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 ${
          finalPrice === 0
            ? "bg-emerald-600 hover:bg-emerald-700 shadow-emerald-600/20"
            : "bg-[#0D7B6C] hover:bg-[#0A6357] shadow-[#0D7B6C]/25"
        }`}
      >
        {isActivating ? (
          <Loader2 className="w-4 h-4 animate-spin" />
        ) : finalPrice === 0 ? (
          <>
            <Zap className="w-4 h-4" />
            <span>Activate Free License ({appliedCoupon?.code}) &amp; Unlock Dashboard</span>
          </>
        ) : (
          <>
            <CreditCard className="w-4 h-4" />
            <span>Pay ₹{finalPrice.toLocaleString("en-IN")} via Razorpay &amp; Unlock</span>
          </>
        )}
      </button>
    </div>
  );
}
