"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import { usePropertyScope } from "@/lib/rent-roll/use-property-scope";
import { getCurrentBillingPeriodLabelIst, getBillingPeriodOptionsIst } from "@/lib/rent-roll/billing/lease-financial-engine";
import {
  FileText,
  Layers,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  RefreshCw,
  SlidersHorizontal,
  DollarSign,
  Building2,
  Calendar,
  ShieldCheck,
  Send,
  Printer,
  ChevronRight,
  TrendingUp,
  Percent,
  Check,
  Zap,
  Info,
  Clock,
  ExternalLink,
} from "lucide-react";

interface PreCheckItem {
  id: string;
  name: string;
  status: "pass" | "warn" | "fail";
  detail: string;
  code: string;
}

export default function BillingRunsPage() {
  const { propertyId, isAll, scopeReady } = usePropertyScope();
  const currentPeriod = getCurrentBillingPeriodLabelIst();
  const periodOptions = getBillingPeriodOptionsIst(3, 2);
  const [period, setPeriod] = useState(currentPeriod);
  const [splitMode, setSplitMode] = useState(true); // Split invoices mode: Rent, CAM, Utility
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<any>(null);
  const [step, setStep] = useState<1 | 2 | 3>(1); // 1: Validation, 2: Preview & Split Config, 3: Issued
  const [executing, setExecuting] = useState(false);
  const [issuedSummary, setIssuedSummary] = useState<any>(null);
  const [isSubscribed, setIsSubscribed] = useState<boolean>(true);
  const [subChecked, setSubChecked] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    fetch("/api/subscription/status", { headers: getClientAuthHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!active || !j) return;
        setIsSubscribed(Boolean(j.subscribed));
        setSubChecked(true);
      })
      .catch(() => {
        if (active) setSubChecked(true);
      });
    return () => { active = false; };
  }, []);

  const fetchPreChecks = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ period });
      if (!isAll && propertyId) params.set("property_id", propertyId);
      const res = await fetch(`/api/billing-runs?${params.toString()}`, {
        headers: getClientAuthHeaders(),
      });
      const json = await res.json().catch(() => ({}));
      if (json.success) {
        setData(json);
      }
    } catch (e) {
      console.error("Failed to fetch billing run info:", e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!scopeReady) return;
    fetchPreChecks();
  }, [period, propertyId, scopeReady]);

  const handleExecuteBillingRun = async (action: "approve" | "draft" | "issue") => {
    if (!isSubscribed) {
      alert("Active OfficeX Rent Roll subscription required. Please unlock your plan at /operate/subscription.");
      return;
    }
    setExecuting(true);
    try {
      const res = await fetch("/api/billing-runs", {
        method: "POST",
        headers: { ...getClientAuthHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({
          period,
          consolidate: !splitMode,
          action,
          ...(!isAll && propertyId ? { property_id: propertyId } : {}),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (json.success) {
        setIssuedSummary(json);
        await fetchPreChecks();
        setStep(3);
      } else {
        alert(json.error || "Failed to execute billing run");
      }
    } catch (e: any) {
      alert("Error: " + e.message);
    } finally {
      setExecuting(false);
    }
  };

  const preCheckDetails = data?.pre_checks_details || {};
  const preCheckArray: Array<{ id?: string; code?: string; name?: string; title?: string; passed?: boolean; detail?: string }> =
    Array.isArray(data?.pre_checks) ? data.pre_checks : [];
  const seatCountWarn = (preCheckDetails?.unapproved_seat_counts?.length || 0) > 0;
  const meterWarn = (preCheckDetails?.unlogged_active_meters?.length || 0) > 0;
  const gstinWarn = (preCheckDetails?.occupants_missing_gstin?.length || 0) > 0;
  const escCheck = preCheckArray.find((c) => {
    const k = String(c.code || c.id || c.name || c.title || "").toLowerCase();
    return k.includes("al-04") || k.includes("escalat");
  });

  const preChecks: PreCheckItem[] = [
    {
      id: "al-14",
      name: "Flex Monthly Seat Counts (Cutoff Lock)",
      code: "AL-14",
      status: !data ? "warn" : seatCountWarn ? "warn" : "pass",
      detail: !data
        ? `Loading pre-checks for ${period}...`
        : seatCountWarn
          ? `${preCheckDetails.unapproved_seat_counts.length} seat counts pending approval for ${period}`
          : "All active managed office occupant seat counts approved",
    },
    {
      id: "al-15",
      name: "Sub-Meter Electricity / Water Readings",
      code: "AL-15",
      status: !data ? "warn" : meterWarn ? "warn" : "pass",
      detail: !data
        ? `Loading meter readings status for ${period}...`
        : meterWarn
          ? `${preCheckDetails.unlogged_active_meters.length} active meters missing readings for ${period}`
          : "All active physical & virtual meters logged with valid kWh/kL",
    },
    {
      id: "gstin-b2b",
      name: "B2B GSTIN Statutory Registration Check",
      code: "RULE-46",
      status: !data ? "warn" : gstinWarn ? "warn" : "pass",
      detail: !data
        ? `Verifying occupant GSTIN registrations...`
        : gstinWarn
          ? `${preCheckDetails.occupants_missing_gstin.length} occupants missing valid GSTIN (B2C invoicing fallback)`
          : "All corporate occupants verified with valid GSTIN state codes",
    },
    {
      id: "escalations",
      name: "Rent Step Escalations Scheduled for Period",
      code: "D-21",
      status: !data ? "warn" : escCheck && escCheck.passed === false ? "warn" : "pass",
      detail: !data
        ? `Checking escalation schedules...`
        : escCheck?.title || escCheck?.detail || "Escalation status checked for this billing cycle",
    },
  ];

  return (
    <div className="min-h-screen bg-slate-50/50 p-6 md:p-8 space-y-6">
      {/* Header */}
      {subChecked && !isSubscribed && (
        <div className="p-4 sm:p-5 rounded-2xl bg-amber-50 border-2 border-amber-300 text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="text-xs sm:text-sm">
              <p className="font-black text-amber-900">Subscription Required to Run Billing</p>
              <p className="text-amber-800 mt-0.5">
                Activate your one-time sq.ft capacity plan to execute monthly billing runs and generate GST invoices.
              </p>
            </div>
          </div>
          <Link
            href="/operate/subscription"
            className="px-4 py-2 bg-[#0D7B6C] hover:bg-[#09574C] text-white rounded-xl text-xs font-bold shrink-0 self-start sm:self-auto"
          >
            Unlock Rent Roll →
          </Link>
        </div>
      )}

      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="px-2.5 py-0.5 text-xs font-bold bg-indigo-50 text-indigo-700 rounded-full border border-indigo-200">
              Billing Engine
            </span>
            <span className="px-2.5 py-0.5 text-xs font-bold bg-emerald-50 text-emerald-700 rounded-full border border-emerald-200">
              Automated Pro-Rata Invoicing
            </span>
          </div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">
            Enhanced Billing Centre &middot; Billing Run
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Multi-step billing engine with Split Invoices Mode, pre-run diff validation, and statutory tax invoices.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 bg-slate-100 p-1.5 rounded-xl border border-slate-200">
            <Calendar className="w-4 h-4 text-slate-500 ml-2" />
            <select
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
              className="bg-transparent text-sm font-semibold text-slate-800 focus:outline-none pr-3"
            >
              {periodOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt === currentPeriod ? `${opt} (Current Cycle)` : opt}
                </option>
              ))}
            </select>
          </div>

          <button
            onClick={fetchPreChecks}
            disabled={loading}
            className="p-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl transition border border-slate-200"
            title="Refresh Pre-checks"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          </button>

          <Link
            href="/operate/invoices"
            className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-sm font-semibold transition border border-slate-200"
          >
            View All Invoices
          </Link>
        </div>
      </div>

      {/* Stepper Navigation */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div
          onClick={() => setStep(1)}
          className={`cursor-pointer p-4 rounded-xl border transition ${
            step === 1
              ? "bg-indigo-600 text-white shadow-md border-indigo-600"
              : "bg-white text-slate-700 border-slate-200 hover:border-slate-300"
          }`}
        >
          <div className="flex items-center justify-between mb-1">
            <span className="text-xs font-bold tracking-wider uppercase opacity-80">
              Step 1
            </span>
            <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-white/20">
              4 Pre-Checks
            </span>
          </div>
          <div className="text-base font-bold">Pre-Run Diff Validation</div>
          <div className="text-xs opacity-80 mt-1">
            Seat cutoff lock, meter logs, GSTIN status
          </div>
        </div>

        <div
          onClick={() => setStep(2)}
          className={`cursor-pointer p-4 rounded-xl border transition ${
            step === 2
              ? "bg-indigo-600 text-white shadow-md border-indigo-600"
              : "bg-white text-slate-700 border-slate-200 hover:border-slate-300"
          }`}
        >
          <div className="flex items-center justify-between mb-1">
            <span className="text-xs font-bold tracking-wider uppercase opacity-80">
              Step 2
            </span>
            <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-white/20">
              Split Mode Config
            </span>
          </div>
          <div className="text-base font-bold">Split Billing & Series Preview</div>
          <div className="text-xs opacity-80 mt-1">
            INV-RENT, INV-CAM, INV-UTIL series breakdown
          </div>
        </div>

        <div
          className={`p-4 rounded-xl border transition ${
            step === 3
              ? "bg-indigo-600 text-white shadow-md border-indigo-600"
              : "bg-white text-slate-400 border-slate-200"
          }`}
        >
          <div className="flex items-center justify-between mb-1">
            <span className="text-xs font-bold tracking-wider uppercase opacity-80">
              Step 3
            </span>
            <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-white/20">
              Output
            </span>
          </div>
          <div className="text-base font-bold">Issue & Print Invoices</div>
          <div className="text-xs opacity-80 mt-1">
            Batch issuance, PDF Tax Invoices & tenant notification
          </div>
        </div>
      </div>

      {/* STEP 1: PRE-RUN DIFF VALIDATION */}
      {step === 1 && (
        <div className="space-y-6">
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  Pre-Run Exception Queue &middot; {period}
                </h2>
                <p className="text-xs text-slate-500">
                  Validates operational readiness before running invoice creation jobs.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-500 font-medium">
                  {preChecks.filter((c) => c.status === "pass").length} / {preChecks.length} Passed
                </span>
              </div>
            </div>

            <div className="divide-y divide-slate-100">
              {preChecks.map((check) => (
                <div
                  key={check.id}
                  className="py-4 flex items-center justify-between gap-4"
                >
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5">
                      {check.status === "pass" ? (
                        <div className="w-6 h-6 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center">
                          <CheckCircle2 className="w-4 h-4" />
                        </div>
                      ) : (
                        <div className="w-6 h-6 rounded-full bg-amber-100 text-amber-600 flex items-center justify-center">
                          <AlertTriangle className="w-4 h-4" />
                        </div>
                      )}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-slate-800">
                          {check.name}
                        </span>
                        <span className="px-2 py-0.5 text-[10px] font-mono font-bold bg-slate-100 text-slate-600 rounded">
                          {check.code}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">{check.detail}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    {check.status === "pass" ? (
                      <span className="px-2.5 py-1 text-xs font-semibold text-emerald-700 bg-emerald-50 rounded-lg border border-emerald-200 flex items-center gap-1">
                        <Check className="w-3.5 h-3.5" /> Ready
                      </span>
                    ) : (
                      <span className="px-2.5 py-1 text-xs font-semibold text-amber-700 bg-amber-50 rounded-lg border border-amber-200 flex items-center gap-1">
                        <AlertTriangle className="w-3.5 h-3.5" /> Warning
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-6 pt-4 border-t border-slate-100 flex justify-end">
              <button
                onClick={() => setStep(2)}
                className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-sm font-semibold transition flex items-center gap-2 shadow-sm"
              >
                Proceed to Split Billing Config <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* STEP 2: SPLIT INVOICES MODE & PREVIEW */}
      {step === 2 && (
        <div className="space-y-6">
          {/* Split Mode Toggle Banner */}
          <div className="bg-gradient-to-r from-indigo-900 to-slate-900 text-white p-6 rounded-2xl shadow-md">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
              <div>
                <div className="flex items-center gap-2 mb-2">
                  <span className="px-2.5 py-0.5 text-xs font-bold bg-indigo-500/30 text-indigo-200 rounded-full border border-indigo-400/30">
                    Indian CRE Standard
                  </span>
                  <span className="text-xs text-slate-300">Section 4.10 &middot; Split Invoicing</span>
                </div>
                <h2 className="text-xl font-black tracking-tight">
                  Split Invoices Mode (Distinct Billing Entities)
                </h2>
                <p className="text-xs text-slate-300 mt-1 max-w-2xl leading-relaxed">
                  Generates separate tax invoices per occupant for <strong>Base Rent</strong> (Owner SPV series), <strong>CAM</strong> (Facilities Management series), and <strong>Metered Utilities</strong> (Electricity / Water series) with independent GST registration numbers and SAC codes.
                </p>
              </div>

              <div className="flex items-center gap-3 bg-white/10 p-2 rounded-2xl border border-white/10">
                <button
                  onClick={() => setSplitMode(false)}
                  className={`px-4 py-2 rounded-xl text-xs font-bold transition ${
                    !splitMode
                      ? "bg-white text-slate-900 shadow-sm"
                      : "text-slate-300 hover:text-white"
                  }`}
                >
                  Consolidated (1 Invoice)
                </button>
                <button
                  onClick={() => setSplitMode(true)}
                  className={`px-4 py-2 rounded-xl text-xs font-bold transition ${
                    splitMode
                      ? "bg-indigo-500 text-white shadow-sm"
                      : "text-slate-300 hover:text-white"
                  }`}
                >
                  Split Mode (3 Separate Series)
                </button>
              </div>
            </div>
          </div>

          {/* Group Series Summary Cards */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                  Rent Invoices
                </span>
                <span className="px-2 py-0.5 text-[10px] font-mono font-bold bg-blue-50 text-blue-700 rounded">
                  INV-RENT-
                </span>
              </div>
              <div className="text-2xl font-black text-slate-900">
                ₹{Number(data?.summary?.total_taxable || 0).toLocaleString("en-IN")}
              </div>
              <div className="text-xs text-slate-500 mt-1">
                Taxable Subtotal &middot; {Number(data?.summary?.total_invoices || 0)} invoices
              </div>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                  GST Total
                </span>
                <span className="px-2 py-0.5 text-[10px] font-mono font-bold bg-amber-50 text-amber-700 rounded">
                  TAX
                </span>
              </div>
              <div className="text-2xl font-black text-slate-900">
                ₹{Number(data?.summary?.total_gst || 0).toLocaleString("en-IN")}
              </div>
              <div className="text-xs text-slate-500 mt-1">
                CGST + SGST / IGST per invoice
              </div>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                  Generated This Period
                </span>
                <span className="px-2 py-0.5 text-[10px] font-mono font-bold bg-emerald-50 text-emerald-700 rounded">
                  LIVE
                </span>
              </div>
              <div className="text-2xl font-black text-slate-900">
                {Number(data?.summary?.generated_invoices_count || 0)}
              </div>
              <div className="text-xs text-slate-500 mt-1">
                Reconciliation Diff: ₹{Number(data?.summary?.reconciliation_diff || 0).toLocaleString("en-IN")}
              </div>
            </div>

            <div className="bg-slate-900 text-white p-5 rounded-2xl shadow-sm">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">
                  Gross Run Total
                </span>
                <span className="px-2 py-0.5 text-[10px] font-bold bg-emerald-500/20 text-emerald-300 rounded">
                  GST incl.
                </span>
              </div>
              <div className="text-2xl font-black text-white">
                ₹{Number(data?.summary?.total_gross || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}
              </div>
              <div className="text-xs text-slate-400 mt-1">
                Computed directly from live ledger invoices
              </div>
            </div>
          </div>

          {/* Action Row */}
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col md:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <ShieldCheck className="w-5 h-5 text-indigo-600" />
              <div>
                <div className="text-sm font-bold text-slate-800">
                  Ready for Draft Generation
                </div>
                <div className="text-xs text-slate-500">
                  Invoices will be created as &apos;draft&apos; and routed to Approvals Inbox for maker-checker approval before issuance.
                </div>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <button
                onClick={() => setStep(1)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold transition"
              >
                Back to Pre-Checks
              </button>

              <button
                onClick={() => handleExecuteBillingRun("draft")}
                disabled={executing}
                className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-sm font-bold transition flex items-center gap-2 shadow-sm"
              >
                {executing ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
                {splitMode ? "Generate Draft Split Invoices" : "Generate Draft Consolidated Invoices"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* STEP 3: ISSUANCE COMPLETE */}
      {step === 3 && (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 shadow-sm text-center max-w-2xl mx-auto space-y-4">
          <div className="w-16 h-16 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-8 h-8" />
          </div>

          <h2 className="text-2xl font-black text-slate-900">
            Billing Run Executed Successfully!
          </h2>

          <p className="text-sm text-slate-600">
            {issuedSummary?.message ||
              `Draft invoices for ${period} generated under ${
                splitMode ? "Split Invoicing Mode" : "Consolidated Mode"
              }. Approve them in Approvals Inbox before sending to tenants.`}
          </p>

          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-left font-mono text-xs text-slate-700 space-y-1">
            <div>&bull; Billing Run Period: {period}</div>
            <div>&bull; Mode: {splitMode ? "Split (INV-RENT-, INV-CAM-, INV-UTIL-)" : "Consolidated"}</div>
            <div>&bull; Draft Invoices Created: {issuedSummary?.count ?? issuedSummary?.invoices_created ?? 0}</div>
            <div>&bull; Statutory Compliance: 100% Indian GST Rule 46</div>
          </div>

          <div className="flex items-center justify-center gap-3 pt-4">
            <Link
              href="/operate/invoices"
              className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-sm font-bold transition flex items-center gap-2 shadow-sm"
            >
              <FileText className="w-4 h-4" /> Go to Invoice Register
            </Link>

            <button
              onClick={() => {
                setStep(1);
                fetchPreChecks();
              }}
              className="px-5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-sm font-bold transition"
            >
              Start New Run
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
