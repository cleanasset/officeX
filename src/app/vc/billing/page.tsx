"use client";

import React, { useState, useEffect, Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import {
  ShieldCheck,
  CheckCircle2,
  Printer,
  RefreshCw,
} from "lucide-react";
import ComplianceSubscriptionGateway from "@/components/compliance/ComplianceSubscriptionGateway";
import SubscriptionGateModal from "@/components/visitor/SubscriptionGateModal";

function BillingPageContent() {
  const searchParams = useSearchParams();
  const moduleParam = (searchParams.get("module") || "").toLowerCase();
  const isVisitorBilling = moduleParam === "visitor" || moduleParam === "visitors";

  const [loading, setLoading] = useState(true);
  const [subStatus, setSubStatus] = useState<any>(null);
  const [propertiesCount, setPropertiesCount] = useState(0);
  const [visitorGateOpen, setVisitorGateOpen] = useState(false);

  const loadBilling = async () => {
    setLoading(true);
    try {
      const headers = getClientAuthHeaders();
      const [subRes, propRes] = await Promise.all([
        fetch("/api/vc/subscription/status", { headers, cache: "no-store" }),
        isVisitorBilling
          ? Promise.resolve(null)
          : fetch("/api/cm/properties", { headers, cache: "no-store" }),
      ]);
      if (subRes.ok) {
        setSubStatus(await subRes.json());
      }
      if (propRes && propRes.ok) {
        const pJson = await propRes.json();
        setPropertiesCount(Array.isArray(pJson.data) ? pJson.data.length : 0);
      }
    } catch {}
    setLoading(false);
  };

  useEffect(() => {
    loadBilling();
  }, [isVisitorBilling]);

  const isVisitorActive = Boolean(
    subStatus?.visitorSubscribed ??
      (subStatus?.subscribed && subStatus?.visitorEntitlements?.tier && subStatus.visitorEntitlements.tier !== "none")
  );
  const isComplianceActive = Boolean(
    subStatus?.complianceSubscribed ??
      (subStatus?.subscribed && subStatus?.complianceEntitlements?.tier && subStatus.complianceEntitlements.tier !== "none")
  );
  const isActive = isVisitorBilling ? isVisitorActive : isComplianceActive;

  return (
    <div className="max-w-4xl mx-auto space-y-6 animate-fadeIn">
      <div className="flex items-center justify-between pb-3 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500 font-medium">
            <Link href={isVisitorBilling ? "/vc/dashboard" : "/vc/compliance"} className="hover:text-[#0D7B6C]">
              {isVisitorBilling ? "Visitor Management" : "Compliance"}
            </Link>
            <span>/</span>
            <span className="text-[#0D7B6C] font-bold">Billing &amp; Subscription</span>
          </div>
          <h1 className="text-2xl font-black text-slate-900 mt-1">
            {isVisitorBilling ? "Visitor Flow Plan & Billing" : "Compliance Plan & Payment Gateway"}
          </h1>
          <p className="text-xs text-slate-600 mt-0.5">
            {isVisitorBilling
              ? "₹1,499 INR / building / month · Includes touchless QR passes, host approvals, speed-gate relays & evacuation roll-call."
              : "Fixed ₹1,500 INR / property / month · Add as many real properties as your organization operates."}
          </p>
        </div>
        <button
          type="button"
          onClick={loadBilling}
          className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer shadow-2xs"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Active Subscription Summary Card */}
      <div className="p-6 sm:p-8 rounded-3xl bg-white border border-slate-200 shadow-sm space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-[#0D7B6C] uppercase tracking-wider bg-teal-50 px-2.5 py-1 rounded-md border border-teal-200">
                {isVisitorBilling ? "Current Visitor License" : "Current Compliance License"}
              </span>
              {isActive ? (
                <span className="text-xs font-bold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-md border border-emerald-200 flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Active
                </span>
              ) : (
                <span className="text-xs font-bold text-amber-800 bg-amber-50 px-2.5 py-1 rounded-md border border-amber-200">
                  Not Activated
                </span>
              )}
            </div>
            <h2 className="text-xl sm:text-2xl font-black text-slate-900 mt-2">
              {isVisitorBilling
                ? isVisitorActive
                  ? "Visitor Flow & Speed-Gates"
                  : "Visitor Flow & Speed-Gates (₹1,499 / Building)"
                : isComplianceActive
                  ? subStatus?.planName || "Compliance Per-Property Pass"
                  : "Compliance Per-Property Plan (₹1,500 / Property)"}
            </h2>
            {!isVisitorBilling && (
              <p className="text-xs text-slate-600 mt-1">
                Active Registered Properties: <strong className="text-slate-900">{propertiesCount}</strong>
                {subStatus?.unlimitedProperties ? " · Unlimited Test/Enterprise Properties Enabled" : ""}
              </p>
            )}
          </div>

          <div className="text-left sm:text-right">
            <div className="text-2xl sm:text-3xl font-black text-slate-900 font-mono">
              {isVisitorBilling
                ? "₹1,499"
                : isActive
                  ? `₹${Number(subStatus?.amount || 0).toLocaleString("en-IN")}`
                  : `₹${(1500 * Math.max(1, propertiesCount)).toLocaleString("en-IN")}`}
              <span className="text-xs text-slate-500 font-normal">
                {isVisitorBilling ? " / building / mo" : " / mo"}
              </span>
            </div>
            {isActive && subStatus?.couponCode && (
              <span className="inline-block mt-1 text-xs font-bold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded border border-emerald-200">
                Coupon: {subStatus.couponCode}
              </span>
            )}
          </div>
        </div>

        <div className="pt-4 border-t border-slate-100 flex items-center justify-between text-xs">
          <div className="text-slate-500 flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-[#0D7B6C]" />
            <span>
              Valid Until:{" "}
              {isActive && subStatus?.endsAt
                ? new Date(subStatus.endsAt).toLocaleDateString("en-IN")
                : "Activate plan below"}
            </span>
          </div>
          <button
            type="button"
            onClick={() => window.print()}
            className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print Summary</span>
          </button>
        </div>
      </div>

      {isVisitorBilling ? (
        <div className="p-6 sm:p-8 rounded-3xl bg-white border border-slate-200 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h3 className="text-base font-extrabold text-slate-900">
              {isVisitorActive ? "Extend or Add Visitor Building Passes" : "Activate Visitor Flow & Speed-Gates"}
            </h3>
            <p className="text-xs text-slate-600">
              Complete checkout via Razorpay or apply a partner promo code to unlock Reception QR Check-In, Approvals, Watchlist &amp; Emergency Roll-Call.
            </p>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setVisitorGateOpen(true)}
              className="px-5 py-2.5 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white font-bold text-xs shadow-xs cursor-pointer"
            >
              {isVisitorActive ? "Manage / Add Building" : "Activate Visitor Plan"}
            </button>
            <Link
              href="/operate/pricing?mode=standalone&module=visitor"
              className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs border border-slate-200"
            >
              View Pricing
            </Link>
          </div>
          <SubscriptionGateModal
            isOpen={visitorGateOpen}
            onClose={() => setVisitorGateOpen(false)}
            onSuccess={() => {
              setVisitorGateOpen(false);
              loadBilling();
            }}
            productCode="VISITOR"
            moduleName="Visitor Management Suite"
          />
        </div>
      ) : (
        <ComplianceSubscriptionGateway
          initialPropertyCount={Math.max(1, propertiesCount)}
          onSuccess={loadBilling}
          title={isComplianceActive ? "Expand Property Licenses or Renew" : "Activate Compliance Plan"}
          subtitle="Complete your Razorpay payment or apply a valid promo code to unlock all Statutory Compliance modules."
        />
      )}
    </div>
  );
}

export default function VisitorComplianceBillingPage() {
  return (
    <Suspense
      fallback={
        <div className="max-w-4xl mx-auto p-8 text-center text-slate-500 text-xs">
          Loading Billing &amp; Subscription...
        </div>
      }
    >
      <BillingPageContent />
    </Suspense>
  );
}
