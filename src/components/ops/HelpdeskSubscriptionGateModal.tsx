"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Headphones,
  Lock,
  ShieldCheck,
  Tag,
  X,
} from "lucide-react";
import { getClientAuthHeaders, getClientUserEmail } from "@/lib/auth-storage";
import { initiateRazorpayPayment } from "@/lib/razorpay-client";

interface HelpdeskSubscriptionGateModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  unitPriceInr?: number;
}

export default function HelpdeskSubscriptionGateModal({
  isOpen,
  onClose,
  onSuccess,
  unitPriceInr = 3499,
}: HelpdeskSubscriptionGateModalProps) {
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
  const [billingCycle, setBillingCycle] = useState<"monthly" | "annual">("monthly");
  const [isActivating, setIsActivating] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    setAppliedCoupon(null);
    setCouponSuccess("");
  }, [propertyCount, billingCycle]);

  if (!isOpen) return null;

  const annualMult = billingCycle === "annual" ? 0.85 : 1.0;
  const monthlyPerBuilding = Math.round(unitPriceInr * annualMult);
  const periodFactor = billingCycle === "annual" ? 12 : 1;
  const basePrice = monthlyPerBuilding * Math.max(1, propertyCount) * periodFactor;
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
      const res = await fetch("/api/ops/helpdesk/coupon/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          code: couponCode.trim(),
          propertyCount,
          billingCycle,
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
      setCouponError("Failed to validate coupon");
    } finally {
      setIsVerifyingCoupon(false);
    }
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
      const userEmail =
        getClientUserEmail() ||
        (typeof window !== "undefined" ? localStorage.getItem("officex_user_email") || "" : "");

      const res = await fetch("/api/ops/helpdesk/razorpay/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
          propertyCount,
          billingCycle,
          couponCode: appliedCoupon?.code || couponCode.trim() || "",
          orgName,
          orgId: orgId || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || "Failed to initialize checkout");
      }

      if (data.freeAccess) {
        onSuccess();
        onClose();
        return;
      }

      await initiateRazorpayPayment({
        amount: data.amount ?? data.amountPaise,
        orderId: data.orderId,
        razorpayKey: data.key ?? data.keyId,
        skipDefaultVerify: true,
        receipt: `hd_rcpt_${Date.now()}`,
        description: `Tenant Helpdesk & Rooms (${propertyCount} ${
          propertyCount === 1 ? "Building" : "Buildings"
        } · ${billingCycle})`,
        prefillEmail: userEmail,
        notes: {
          orgId,
          productCode: "HELPDESK",
          propertyCount: String(propertyCount),
          billingCycle,
          couponCode: appliedCoupon?.code || "",
        },
        onSuccess: async (paymentRes) => {
          try {
            const verifyRes = await fetch("/api/ops/helpdesk/razorpay/verify", {
              method: "POST",
              headers: { "Content-Type": "application/json", ...authHeaders },
              body: JSON.stringify({
                razorpay_order_id: paymentRes.razorpay_order_id,
                razorpay_payment_id: paymentRes.razorpay_payment_id,
                razorpay_signature: paymentRes.razorpay_signature,
                orgName,
                orgId: orgId || undefined,
                propertyCount,
                billingCycle,
                couponCode: appliedCoupon?.code || "",
              }),
            });
            const verifyJson = await verifyRes.json();
            if (!verifyRes.ok || !verifyJson.success) {
              setErrorMsg(verifyJson.message || "Payment verification failed");
              setIsActivating(false);
              return;
            }
            onSuccess();
            onClose();
          } catch (err: any) {
            setErrorMsg(err?.message || "Payment verification failed");
          } finally {
            setIsActivating(false);
          }
        },
        onFailure: (err) => {
          setErrorMsg(err?.description || err?.message || "Payment was cancelled");
          setIsActivating(false);
        },
      });
    } catch (err: any) {
      setErrorMsg(err?.message || "Could not launch payment gateway");
      setIsActivating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 backdrop-blur-xs p-4 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-3xl max-w-lg w-full p-6 sm:p-7 shadow-2xl space-y-5 relative animate-in fade-in duration-200">
        <button
          type="button"
          onClick={onClose}
          className="absolute top-5 right-5 p-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-500 cursor-pointer"
          aria-label="Close"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="flex items-start gap-3.5 pr-6">
          <div className="w-11 h-11 rounded-2xl bg-cyan-50 border border-cyan-200 flex items-center justify-center text-[#0D7B6C] shrink-0">
            <Headphones className="w-5 h-5" />
          </div>
          <div>
            <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-[#0D7B6C] bg-teal-50 border border-teal-200 px-2 py-0.5 rounded-full">
              <Lock className="w-3 h-3" /> Helpdesk &amp; Rooms Subscription Required
            </span>
            <h2 className="text-xl font-black text-slate-900 mt-1">
              Activate Tenant Helpdesk &amp; Rooms
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Unlock PostgreSQL-backed ticketing, live SLA countdown &amp; breach tracking, 10-second QR dispatch zones, boardroom booking, and tenant broadcasts.
            </p>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-slate-700">Billing Cycle</span>
            <div className="inline-flex rounded-xl bg-white border border-slate-200 p-0.5">
              <button
                type="button"
                onClick={() => setBillingCycle("monthly")}
                className={`px-3 py-1 rounded-lg font-bold text-[11px] cursor-pointer ${
                  billingCycle === "monthly" ? "bg-[#0D7B6C] text-white" : "text-slate-600"
                }`}
              >
                Monthly
              </button>
              <button
                type="button"
                onClick={() => setBillingCycle("annual")}
                className={`px-3 py-1 rounded-lg font-bold text-[11px] cursor-pointer ${
                  billingCycle === "annual" ? "bg-[#0D7B6C] text-white" : "text-slate-600"
                }`}
              >
                Annual (Save 15%)
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-slate-700">
              Licensed Buildings (₹{monthlyPerBuilding.toLocaleString("en-IN")}/bldg/mo)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPropertyCount((c) => Math.max(1, c - 1))}
                className="w-7 h-7 rounded-lg bg-white border border-slate-300 text-slate-800 font-black cursor-pointer"
              >
                -
              </button>
              <span className="font-mono font-black text-sm w-6 text-center">{propertyCount}</span>
              <button
                type="button"
                onClick={() => setPropertyCount((c) => Math.min(50, c + 1))}
                className="w-7 h-7 rounded-lg bg-white border border-slate-300 text-slate-800 font-black cursor-pointer"
              >
                +
              </button>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-200 flex items-baseline justify-between">
            <span className="text-xs font-bold text-slate-500">
              Total ({billingCycle === "annual" ? "12 months" : "1 month"})
            </span>
            <div className="text-right">
              {appliedCoupon && (
                <span className="text-xs text-slate-400 line-through mr-2 font-mono">
                  ₹{basePrice.toLocaleString("en-IN")}
                </span>
              )}
              <span className="text-2xl font-black text-slate-900 font-mono">
                ₹{currentPrice.toLocaleString("en-IN")}
              </span>
            </div>
          </div>
        </div>

        <form onSubmit={handleApplyCoupon} className="space-y-1.5">
          <label className="text-[11px] font-bold text-slate-600 uppercase tracking-wider flex items-center gap-1">
            <Tag className="w-3 h-3 text-[#0D7B6C]" /> Promo / Enterprise Voucher
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={couponCode}
              onChange={(e) => setCouponCode(e.target.value)}
              placeholder="Enter voucher code"
              className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-mono uppercase tracking-wider text-slate-900 focus:outline-none focus:border-[#0D7B6C]"
            />
            <button
              type="submit"
              disabled={isVerifyingCoupon}
              className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-black text-white text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              {isVerifyingCoupon ? "Checking..." : "Apply"}
            </button>
          </div>
          {couponError && (
            <p className="text-[11px] text-rose-600 font-semibold">{couponError}</p>
          )}
          {couponSuccess && (
            <p className="text-[11px] text-emerald-700 font-semibold flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5" /> {couponSuccess}
            </p>
          )}
        </form>

        <div className="space-y-1.5 text-xs text-slate-600">
          {[
            "10-Second QR Ticket Stickers linked to buildings & PPM equipment",
            "Live IST response & resolution SLA timers + automatic breach alerts",
            "Conflict-free Boardroom & Amenity Booking + Tenant Broadcasts",
          ].map((item) => (
            <div key={item} className="flex items-center gap-2">
              <Check className="w-3.5 h-3.5 text-[#0D7B6C] shrink-0" />
              <span>{item}</span>
            </div>
          ))}
        </div>

        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
          <button
            type="button"
            disabled={isActivating}
            onClick={handleActivate}
            className="flex-1 py-3 px-4 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white font-bold text-xs flex items-center justify-center gap-2 shadow-sm cursor-pointer disabled:opacity-60"
          >
            <ShieldCheck className="w-4 h-4" />
            <span>
              {isActivating
                ? "Processing..."
                : currentPrice === 0
                ? "Activate Free Voucher"
                : `Pay ₹${currentPrice.toLocaleString("en-IN")} via Razorpay`}
            </span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
          <Link
            href="/operate/pricing?mode=standalone&module=helpdesk"
            className="py-3 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs text-center"
          >
            View Plans
          </Link>
        </div>
      </div>
    </div>
  );
}
