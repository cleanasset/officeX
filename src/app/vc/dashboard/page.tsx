"use client";

import React, { useState, useEffect, Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Users,
  UserCheck,
  UserPlus,
  Clock,
  ShieldCheck,
  AlertTriangle,
  QrCode,
  Flame,
  CheckCircle2,
  TrendingUp,
  HardHat,
  ArrowRight,
  ChevronRight,
  Activity,
  FileCheck2,
  Calendar,
  Sparkles,
  Zap,
  Building,
  RefreshCw,
  Search,
  Filter,
  Check,
  X,
  Phone,
  Mail,
  ExternalLink,
} from "lucide-react";
import SubscriptionGateModal from "@/components/visitor/SubscriptionGateModal";
import { VisitorPropertyPicker, useVisitorCoreContext } from "@/components/visitor/VisitorCoreContext";
import { getClientAuthHeaders } from "@/lib/auth-storage";

function VisitorComplianceDashboardContent() {
  const searchParams = useSearchParams();
  const activatedParam = searchParams.get("activated");
  const couponParam = searchParams.get("coupon");

  const { context: coreCtx, reload: reloadCore } = useVisitorCoreContext();
  const [selectedPropertyId, setSelectedPropertyId] = useState("ALL");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>(null);
  const [activeTab, setActiveTab] = useState<
    "all" | "inside" | "expected" | "overstay" | "denied" | "contractors" | "vip"
  >("inside");
  const [extendingVisitId, setExtendingVisitId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [quickCheckinOpen, setQuickCheckinOpen] = useState(false);
  const [quickVisitorName, setQuickVisitorName] = useState("");
  const [quickVisitorMobile, setQuickVisitorMobile] = useState("");
  const [quickVisitorCompany, setQuickVisitorCompany] = useState("");
  const [isSubmittingQuick, setIsSubmittingQuick] = useState(false);
  const [actionSuccessMsg, setActionSuccessMsg] = useState("");
  const [showCelebration, setShowCelebration] = useState(Boolean(activatedParam));
  const [subGateOpen, setSubGateOpen] = useState(false);
  const [hasVisitorSub, setHasVisitorSub] = useState<boolean | null>(null);

  const fetchDashboardData = async () => {
    try {
      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
      const params = new URLSearchParams();
      if (org) params.set("orgId", org);
      if (selectedPropertyId && selectedPropertyId !== "ALL") params.set("propertyId", selectedPropertyId);
      if (dateFrom) params.set("dateFrom", dateFrom);
      if (dateTo) params.set("dateTo", dateTo);
      const url = `/api/vc/dashboard${params.toString() ? `?${params.toString()}` : ""}`;
      const [res, subRes] = await Promise.all([
        fetch(url, { headers: getClientAuthHeaders() }),
        fetch("/api/vc/subscription/status", { headers: getClientAuthHeaders(), cache: "no-store" }),
      ]);
      const json = await res.json();
      if (json.success) {
        setData(json.data);
      }
      if (subRes.ok) {
        const subJson = await subRes.json();
        setHasVisitorSub(
          Boolean(subJson?.subscribed && subJson?.visitorEntitlements?.tier && subJson.visitorEntitlements.tier !== "none")
        );
      } else {
        setHasVisitorSub(false);
      }
    } catch (err) {
      console.error("Failed to load dashboard data:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDashboardData();
    const interval = setInterval(fetchDashboardData, 15000); // 15s live polling
    return () => clearInterval(interval);
  }, [selectedPropertyId, dateFrom, dateTo]);

  const stats = data?.visitorStats || {
    expectedToday: 0,
    checkedIn: 0,
    insideNow: 0,
    checkedOut: 0,
    overstays: 0,
    vipCount: 0,
    deniedCount: 0,
  };

  const visits = data?.recentVisits || [];

  const filteredVisits = visits.filter((v: any) => {
    const matchesSearch =
      (v.visitorName || "").toLowerCase().includes(searchQuery.toLowerCase()) ||
      (v.company || "").toLowerCase().includes(searchQuery.toLowerCase()) ||
      (v.hostName || "").toLowerCase().includes(searchQuery.toLowerCase()) ||
      (v.tenantName || "").toLowerCase().includes(searchQuery.toLowerCase());

    if (activeTab === "inside") return matchesSearch && (v.status === "checked_in" || v.status === "overstay");
    if (activeTab === "expected") return matchesSearch && v.status === "scheduled";
    if (activeTab === "overstay") return matchesSearch && (v.status === "overstay" || v.isOverstay);
    if (activeTab === "denied") return matchesSearch && (v.status === "denied" || v.approvalStatus === "rejected");
    if (activeTab === "contractors") return matchesSearch && v.visitorType === "contractor";
    if (activeTab === "vip") return matchesSearch && v.visitorType === "vip";
    return matchesSearch;
  });

  const drillToTab = (
    tab: "all" | "inside" | "expected" | "overstay" | "denied" | "contractors" | "vip"
  ) => {
    setActiveTab(tab);
    if (typeof document !== "undefined") {
      document.getElementById("visitor-stream")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const handleQuickExtend = async (visitId: string, visitorName: string) => {
    setExtendingVisitId(visitId);
    try {
      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
      const res = await fetch("/api/vc/visitors/extend", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          orgId: org || undefined,
          visitId,
          extendMinutes: 60,
          reason: "Quick +1h overstay extension from Operations Dashboard (V-023)",
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        alert(json.message || "Unable to extend visit");
        return;
      }
      setActionSuccessMsg(`Extended ${visitorName}'s visit by +1 hour.`);
      await fetchDashboardData();
      setTimeout(() => setActionSuccessMsg(""), 4000);
    } catch {
      alert("Network error extending visit");
    } finally {
      setExtendingVisitId(null);
    }
  };

  const handleQuickCheckin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickVisitorName.trim() || !quickVisitorMobile.trim()) return;
    setIsSubmittingQuick(true);
    try {
      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
      const activeProp =
        selectedPropertyId !== "ALL"
          ? coreCtx.properties.find((p) => p.id === selectedPropertyId)
          : coreCtx.properties.length === 1
          ? coreCtx.properties[0]
          : undefined;
      const regRes = await fetch("/api/vc/visitors", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          orgId: org || undefined,
          name: quickVisitorName.trim(),
          mobile: quickVisitorMobile.trim(),
          company: quickVisitorCompany.trim() || "Walk-In Guest",
          visitorType: "guest",
          propertyId: activeProp?.id || "",
          propertyName: activeProp?.propertyName || "OfficeX Facility",
          isWalkIn: false,
          purpose: "Express Front-Desk Check-In",
        }),
      });
      const regJson = await regRes.json();
      if (!regRes.ok || !regJson.success) {
        alert(regJson.message || "Failed to register visitor");
        return;
      }
      if (regJson.data.approvalStatus === "pending") {
        setQuickCheckinOpen(false);
        setActionSuccessMsg(
          regJson.data.isWatchlisted
            ? `SECURITY ALERT: ${quickVisitorName} matched watchlist and was routed to Approval Queue.`
            : `${quickVisitorName} registered (${regJson.data.passNumber}) and routed to Approval Queue.`
        );
      } else {
        const ciRes = await fetch("/api/vc/visitors/check-in", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
          body: JSON.stringify({
            visitId: regJson.data.visitId,
            checkinMethod: "express_desk",
            accessPoint: "Main Lobby Speed-Gate #1",
          }),
        });
        const ciJson = await ciRes.json();
        if (!ciRes.ok || !ciJson.success) {
          alert(ciJson.message || "Registered pass, but check-in was blocked.");
        } else {
          setActionSuccessMsg(`Pass ${regJson.data.passNumber} issued & ${quickVisitorName} checked in!`);
        }
        setQuickCheckinOpen(false);
      }
      setQuickVisitorName("");
      setQuickVisitorMobile("");
      setQuickVisitorCompany("");
      await fetchDashboardData();
      setTimeout(() => setActionSuccessMsg(""), 5000);
    } catch (err: any) {
      alert(err?.message || "Network error during express check-in");
    } finally {
      setIsSubmittingQuick(false);
    }
  };

  return (
    <div className="space-y-6 animate-fadeIn">
      {/* Toast Notification */}
      {actionSuccessMsg && (
        <div className="fixed top-20 right-6 z-50 p-4 rounded-2xl bg-emerald-50 border border-emerald-300 text-emerald-900 text-xs font-semibold shadow-xl flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-[#0D7B6C]" />
          <span>{actionSuccessMsg}</span>
        </div>
      )}

      {/* Operations Toolbar with Shared Core Property & Date Filters (VC-01) */}
      <div className="flex items-center justify-between flex-wrap gap-3 px-4 py-3 rounded-2xl bg-white border border-slate-200 text-xs text-slate-700 shadow-2xs">
        <div className="flex items-center gap-2.5 flex-wrap">
          <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
          <span className="font-bold text-slate-900 text-xs">OFFICEX Visitor Operations</span>
          <span className="text-slate-300">|</span>
          <VisitorPropertyPicker
            properties={coreCtx.properties}
            value={selectedPropertyId}
            onChange={(id) => setSelectedPropertyId(id)}
            onPropertyAdded={() => reloadCore()}
            allowAll
            allowManage
            compact
          />
          <div className="flex items-center gap-1.5 text-[11px]">
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              aria-label="Filter From Date"
              className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-slate-800"
            />
            <span className="text-slate-400">–</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              aria-label="Filter To Date"
              className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-slate-800"
            />
            {(dateFrom || dateTo) && (
              <button
                type="button"
                onClick={() => {
                  setDateFrom("");
                  setDateTo("");
                }}
                className="text-[#0D7B6C] font-semibold px-1.5"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Link
            href="/vc/visitors/live"
            className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-semibold border border-slate-200 transition-colors flex items-center gap-1.5"
          >
            <span>Live Inside</span>
          </Link>
          <Link
            href="/vc/visitors"
            className="px-3 py-1.5 rounded-lg bg-teal-50 hover:bg-teal-100 text-[#0D7B6C] text-[11px] font-semibold border border-teal-200 transition-colors flex items-center gap-1.5"
          >
            <span>Visitor Master Log</span>
          </Link>
        </div>
      </div>

      {/* Activation Celebration Card */}
      {showCelebration && (
        <div className="p-6 rounded-3xl bg-emerald-50 border border-emerald-200 shadow-sm relative overflow-hidden animate-fadeIn">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 rounded-2xl bg-emerald-100 border border-emerald-200 flex items-center justify-center text-[#0D7B6C] shrink-0">
                <Sparkles className="w-6 h-6" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-base sm:text-lg font-black text-slate-900">
                    Commercial SaaS License Activated!
                  </h3>
                  <span className="text-xs font-bold uppercase tracking-wider bg-white text-[#0D7B6C] px-2.5 py-0.5 rounded-full border border-emerald-200">
                    {couponParam ? `Activated via ${couponParam}` : "Active Subscription"}
                  </span>
                </div>
                <p className="text-xs text-slate-600 mt-1 max-w-3xl leading-relaxed">
                  All visitor desk workflows, QR pass verification, host approvals, and contractor check-ins are ready for your workspace.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowCelebration(false)}
              className="px-4 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold border border-slate-200 shrink-0 self-end sm:self-center transition-colors cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Honest Visitor Subscription Banner when Visitor Tier is not active */}
      {!showCelebration && hasVisitorSub === false && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs shadow-2xs">
          <div className="flex items-center gap-2.5 text-amber-950">
            <Zap className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              <strong>Visitor Flow Not Subscribed:</strong>{" "}
              Activate a Visitor Management plan to unlock live visitor check-ins, passes, and host notifications.
            </span>
          </div>
          <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
            <button
              type="button"
              onClick={() => setSubGateOpen(true)}
              className="px-3.5 py-1.5 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white font-bold text-xs shadow-2xs transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <span>Activate Visitor Plan</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <Link
              href="/operate/pricing?mode=standalone&module=visitor"
              className="px-3 py-1.5 rounded-xl bg-white hover:bg-amber-100/60 text-amber-900 font-semibold text-xs border border-amber-300 transition-colors"
            >
              Pricing Details
            </Link>
          </div>
        </div>
      )}

      {/* Top Banner / Welcome Row */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-6 rounded-3xl bg-white border border-slate-200 shadow-xs relative overflow-hidden">
        <div className="relative z-10 space-y-1">
          <div className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-full bg-teal-50 border border-teal-200 text-[#0D7B6C] text-[11px] font-bold uppercase tracking-wider">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping" />
            Live Facility Operations
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
            {data?.orgName ? `${data.orgName} — Visitor Management Hub` : "Visitor Management Dashboard"}
          </h1>
          <p className="text-xs sm:text-sm text-slate-500">
            Real-time front-desk visitor registration, QR gate passes, host approvals, and evacuation roll-call.
          </p>
        </div>

        {/* Quick Action Buttons */}
        <div className="relative z-10 flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setQuickCheckinOpen(true)}
            className="px-4 py-2.5 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white text-xs font-bold transition-all flex items-center gap-2 shadow-xs cursor-pointer"
          >
            <QrCode className="w-4 h-4" />
            <span>Fast Check-In</span>
          </button>

          <Link
            href="/vc/visitors/pre-register"
            className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 text-xs font-bold transition-all flex items-center gap-2"
          >
            <UserPlus className="w-4 h-4 text-[#0D7B6C]" />
            <span>Pre-Register</span>
          </Link>

          <Link
            href="/vc/visitors/emergency"
            className="px-4 py-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-bold transition-all flex items-center gap-2"
          >
            <Flame className="w-4 h-4 text-rose-600" />
            <span>Evacuation MIS</span>
          </Link>
        </div>
      </div>

      {/* SECTION 1: VISITOR MANAGEMENT KPIS (VC-01) */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5 text-[#0D7B6C]" />
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900">
              Visitor Operational Radar (Today)
            </h2>
          </div>
          <span className="text-xs text-slate-500">Updated just now</span>
        </div>

        {/* 8 Key Visitor Cards matching VC-01 (Clickable KPI Drill-Down) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
          {/* Inside Now */}
          <button
            type="button"
            onClick={() => drillToTab("inside")}
            className={`text-left p-4 rounded-2xl bg-white border shadow-2xs relative overflow-hidden group hover:border-[#0D7B6C] transition-all cursor-pointer ${
              activeTab === "inside" ? "border-[#0D7B6C] ring-2 ring-[#0D7B6C]/20" : "border-teal-200"
            }`}
          >
            <div className="absolute top-0 right-0 w-1.5 h-full bg-[#0D7B6C]" />
            <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
              Inside Now
            </div>
            <div className="text-2xl font-black text-[#0D7B6C] mt-1 flex items-baseline gap-1.5">
              <span>{stats.insideNow}</span>
              <span className="text-[10px] text-emerald-600 font-bold">● Live</span>
            </div>
            <div className="text-[10px] text-slate-500 mt-1">Emergency count: {stats.insideNow}</div>
          </button>

          {/* Expected Today */}
          <button
            type="button"
            onClick={() => drillToTab("expected")}
            className={`text-left p-4 rounded-2xl bg-white border shadow-2xs hover:border-slate-300 transition-all cursor-pointer ${
              activeTab === "expected" ? "border-[#0D7B6C] ring-2 ring-[#0D7B6C]/20" : "border-slate-200"
            }`}
          >
            <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
              Expected
            </div>
            <div className="text-2xl font-black text-slate-900 mt-1">
              {stats.expectedToday}
            </div>
            <div className="text-[10px] text-slate-500 mt-1">Invites &amp; visits</div>
          </button>

          {/* Checked In */}
          <button
            type="button"
            onClick={() => drillToTab("inside")}
            className="text-left p-4 rounded-2xl bg-white border border-slate-200 shadow-2xs hover:border-slate-300 transition-all cursor-pointer"
          >
            <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
              Checked In
            </div>
            <div className="text-2xl font-black text-emerald-600 mt-1">
              {stats.checkedIn}
            </div>
            <div className="text-[10px] text-slate-500 mt-1">Verified entries</div>
          </button>

          {/* Checked Out */}
          <button
            type="button"
            onClick={() => drillToTab("all")}
            className="text-left p-4 rounded-2xl bg-white border border-slate-200 shadow-2xs hover:border-slate-300 transition-all cursor-pointer"
          >
            <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
              Checked Out
            </div>
            <div className="text-2xl font-black text-slate-700 mt-1">
              {stats.checkedOut}
            </div>
            <div className="text-[10px] text-slate-500 mt-1">Passes closed</div>
          </button>

          {/* Overstays */}
          <button
            type="button"
            onClick={() => drillToTab("overstay")}
            className={`text-left p-4 rounded-2xl border shadow-2xs transition-all cursor-pointer ${
              activeTab === "overstay"
                ? "border-amber-500 ring-2 ring-amber-400/25 bg-amber-50/70"
                : stats.overstays > 0
                ? "border-amber-300 bg-amber-50/70 hover:border-amber-400"
                : "bg-white border-slate-200 hover:border-slate-300"
            }`}
          >
            <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
              Overstays
            </div>
            <div className="text-2xl font-black text-amber-600 mt-1">
              {stats.overstays}
            </div>
            <div className="text-[10px] text-slate-500 mt-1">Past grace limit</div>
          </button>

          {/* Denied */}
          <button
            type="button"
            onClick={() => drillToTab("denied")}
            className={`text-left p-4 rounded-2xl border shadow-2xs transition-all cursor-pointer ${
              activeTab === "denied"
                ? "border-rose-500 ring-2 ring-rose-400/25 bg-rose-50/70"
                : stats.deniedCount > 0
                ? "border-rose-300 bg-rose-50/70 hover:border-rose-400"
                : "bg-white border-slate-200 hover:border-slate-300"
            }`}
          >
            <div className="text-[11px] font-semibold text-rose-700 uppercase tracking-wider">
              Denied
            </div>
            <div className="text-2xl font-black text-rose-600 mt-1">
              {stats.deniedCount || 0}
            </div>
            <div className="text-[10px] text-slate-500 mt-1">Rejected / blocked</div>
          </button>

          {/* Contractors */}
          <button
            type="button"
            onClick={() => drillToTab("contractors")}
            className={`text-left p-4 rounded-2xl bg-white border shadow-2xs hover:border-amber-300 transition-all cursor-pointer ${
              activeTab === "contractors" ? "border-amber-500 ring-2 ring-amber-400/25" : "border-amber-200"
            }`}
          >
            <div className="text-[11px] font-semibold text-amber-700 uppercase tracking-wider">
              Contractors
            </div>
            <div className="text-2xl font-black text-amber-700 mt-1">
              {data?.visitorAnalytics?.contractorCount || 0}
            </div>
            <div className="text-[10px] text-slate-500 mt-1">Vendors &amp; tech</div>
          </button>

          {/* VIP Guests */}
          <button
            type="button"
            onClick={() => drillToTab("vip")}
            className={`text-left p-4 rounded-2xl bg-white border shadow-2xs hover:border-purple-300 transition-all cursor-pointer ${
              activeTab === "vip" ? "border-purple-500 ring-2 ring-purple-400/25" : "border-purple-200"
            }`}
          >
            <div className="text-[11px] font-semibold text-purple-700 uppercase tracking-wider">
              VIPs
            </div>
            <div className="text-2xl font-black text-purple-700 mt-1">
              {stats.vipCount}
            </div>
            <div className="text-[10px] text-slate-500 mt-1">Priority guests</div>
          </button>
        </div>

        {/* Visitor Analytics Snapshot (PDF Section 11: Peak Hours, Duration, Property/Tenant Split, Denial & No-Show Rates + 7-Day Trend) */}
        {data?.visitorAnalytics && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
              <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-2xs space-y-1.5">
                <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Avg Visit Duration</div>
                <div className="text-xl font-black text-slate-900">
                  {data.visitorAnalytics.avgDurationMinutes || 0} <span className="text-xs font-semibold text-slate-500">min</span>
                </div>
                <div className="text-[11px] text-slate-500">
                  Denial Rate: <strong className="text-rose-600">{data.visitorAnalytics.denialRatePct}%</strong> · No-Show: <strong className="text-amber-700">{data.visitorAnalytics.noShowRatePct}%</strong>
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-2xs space-y-1.5">
                <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Peak Entry Hours</div>
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {data.visitorAnalytics.peakHours?.length > 0 ? (
                    data.visitorAnalytics.peakHours.slice(0, 4).map((h: any) => (
                      <span key={h.hour} className="px-2 py-0.5 rounded-lg bg-teal-50 border border-teal-200 text-[#0D7B6C] font-mono font-bold text-[11px]">
                        {h.hour} ({h.count})
                      </span>
                    ))
                  ) : (
                    <span className="text-slate-400">No check-in volume yet</span>
                  )}
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-2xs space-y-1.5">
                <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Building / Property Split</div>
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {data.visitorAnalytics.propertyBreakdown?.length > 0 ? (
                    data.visitorAnalytics.propertyBreakdown.slice(0, 3).map((p: any) => (
                      <span key={`${p.propertyId}-${p.label}`} className="px-2 py-0.5 rounded-lg bg-slate-100 border border-slate-200 text-slate-800 font-semibold text-[11px] truncate max-w-[180px]">
                        {p.label}: {p.count}
                      </span>
                    ))
                  ) : (
                    <span className="text-slate-400">No property visits yet</span>
                  )}
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-2xs space-y-1.5">
                <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Top Tenants / Hosts</div>
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {data.visitorAnalytics.tenantBreakdown?.length > 0 ? (
                    data.visitorAnalytics.tenantBreakdown.slice(0, 3).map((t: any) => (
                      <span key={t.label} className="px-2 py-0.5 rounded-lg bg-slate-100 border border-slate-200 text-slate-800 font-semibold text-[11px] truncate max-w-[160px]">
                        {t.label}: {t.count}
                      </span>
                    ))
                  ) : (
                    <span className="text-slate-400">No tenant data yet</span>
                  )}
                </div>
              </div>
            </div>

            {Array.isArray(data.visitorAnalytics.dailyVolume) && data.visitorAnalytics.dailyVolume.length > 0 && (
              <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-2xs">
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                    <TrendingUp className="w-3.5 h-3.5 text-[#0D7B6C]" />
                    <span>7-Day Visitor Volume Trend</span>
                  </div>
                  <span className="text-[11px] text-slate-500">Scheduled &amp; Check-In Activity</span>
                </div>
                <div className="grid grid-cols-7 gap-2 items-end h-20">
                  {(() => {
                    const maxCount = Math.max(
                      1,
                      ...data.visitorAnalytics.dailyVolume.map((d: any) => Number(d.count || 0))
                    );
                    return data.visitorAnalytics.dailyVolume.map((d: any) => {
                      const heightPct = Math.max(10, Math.round((Number(d.count || 0) / maxCount) * 100));
                      return (
                        <div key={d.date} className="flex flex-col items-center gap-1 h-full justify-end">
                          <span className="text-[10px] font-bold text-slate-700">{d.count}</span>
                          <div
                            className="w-full max-w-[36px] rounded-t-md bg-[#0D7B6C]/85 transition-all"
                            style={{ height: `${heightPct}%` }}
                            title={`${d.label}: ${d.count} visits`}
                          />
                          <span className="text-[10px] text-slate-500 font-mono">{d.label}</span>
                        </div>
                      );
                    });
                  })()}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* SECTION 2: LIVE VISITOR ACTIVITY STREAM */}
      <div id="visitor-stream" className="bg-white border border-slate-200 rounded-3xl p-6 shadow-xs space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-[#0D7B6C] animate-ping" />
              Live Visitor Stream &amp; Front-Desk Log
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Filtered in real-time across turnstiles, reception desks, and service entrances.
            </p>
          </div>

          {/* Filter & Search Bar */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex flex-wrap p-1 bg-slate-100 rounded-xl border border-slate-200 text-xs gap-0.5">
              {(
                [
                  { id: "inside", label: `Inside (${stats.insideNow})` },
                  { id: "expected", label: "Expected" },
                  { id: "overstay", label: `Overstays (${stats.overstays})` },
                  { id: "denied", label: `Denied (${stats.deniedCount || 0})` },
                  { id: "contractors", label: "Contractors" },
                  { id: "vip", label: "VIP" },
                  { id: "all", label: "All Records" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-2.5 py-1.5 rounded-lg font-semibold transition-all cursor-pointer ${
                    activeTab === tab.id
                      ? "bg-[#0D7B6C] text-white shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search visitor, host, company..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="bg-slate-50 border border-slate-200 rounded-xl pl-9 pr-3 py-1.5 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#0D7B6C] w-44 sm:w-60"
              />
            </div>
          </div>
        </div>

        {/* Live Visitor Cards Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredVisits.length > 0 ? (
            filteredVisits.map((v: any) => {
              const isOverstay = v.isOverstay || v.status === "overstay";
              const isInside = v.status === "checked_in" || isOverstay;
              const isContractor = v.visitorType === "contractor";
              const isVip = v.visitorType === "vip";

              return (
                <div
                  key={v.id}
                  className={`p-4 rounded-2xl bg-slate-50/70 border transition-all hover:border-teal-300 space-y-3 relative overflow-hidden ${
                    isInside ? "border-teal-200" : "border-slate-200"
                  }`}
                >
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-3">
                      <div className={`w-10 h-10 rounded-xl flex items-center justify-center font-bold text-sm ${
                        isVip
                          ? "bg-purple-100 text-purple-800 border border-purple-200"
                          : isContractor
                          ? "bg-amber-100 text-amber-800 border border-amber-200"
                          : "bg-teal-100 text-[#0D7B6C] border border-teal-200"
                      }`}>
                        {(v.visitorName || "V").slice(0, 2).toUpperCase()}
                      </div>
                      <div>
                        <div className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                          <span>{v.visitorName}</span>
                          {isVip && (
                            <span className="text-[9px] bg-purple-100 text-purple-800 font-bold px-1.5 py-0.5 rounded border border-purple-200">
                              VIP
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500">{v.company || "Guest"}</div>
                      </div>
                    </div>

                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase tracking-wider ${
                      isInside
                        ? "bg-emerald-100 text-emerald-800 border border-emerald-200"
                        : "bg-slate-200 text-slate-700"
                    }`}>
                      {isInside ? "Inside" : v.status}
                    </span>
                  </div>

                  <div className="p-2.5 rounded-xl bg-white border border-slate-200 text-xs space-y-1.5">
                    <div className="flex justify-between items-center text-slate-700">
                      <span className="text-slate-500 text-[11px]">Visiting Host:</span>
                      <span className="font-semibold text-slate-900">{v.hostName || "Building Mgmt"}</span>
                    </div>
                    <div className="flex justify-between items-center text-slate-700">
                      <span className="text-slate-500 text-[11px]">Tenant / Zone:</span>
                      <span>{v.tenantName || v.zoneId || "Main Lobby"}</span>
                    </div>
                    <div className="flex justify-between items-center text-slate-700">
                      <span className="text-slate-500 text-[11px]">Purpose:</span>
                      <span className="text-[#0D7B6C] font-medium truncate max-w-[170px]">
                        {v.purpose || "Meeting"}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-1 text-[11px] text-slate-500">
                    <span className="flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-slate-400" />
                      In: {v.checkinAt ? new Date(v.checkinAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : "Scheduled"}
                    </span>

                    {isInside ? (
                      <div className="flex items-center gap-2">
                        {isOverstay && (
                          <button
                            type="button"
                            disabled={extendingVisitId === v.id}
                            onClick={() => handleQuickExtend(v.id, v.visitorName || "Visitor")}
                            className="px-2 py-0.5 rounded-md bg-amber-100 hover:bg-amber-200 text-amber-800 border border-amber-300 font-semibold cursor-pointer disabled:opacity-50"
                          >
                            {extendingVisitId === v.id ? "Extending..." : "Extend +1h"}
                          </button>
                        )}
                        <Link
                          href={`/vc/visitors/checkout?visitId=${v.id}`}
                          className="text-rose-600 hover:text-rose-700 font-semibold"
                        >
                          Check Out →
                        </Link>
                      </div>
                    ) : (
                      <Link
                        href={`/vc/visitors/check-in?visitId=${v.id}`}
                        className="text-[#0D7B6C] hover:text-[#0A6357] font-semibold"
                      >
                        Check In →
                      </Link>
                    )}
                  </div>
                </div>
              );
            })
          ) : (
            <div className="col-span-full py-12 text-center text-slate-500 space-y-2">
              <Users className="w-8 h-8 mx-auto text-slate-400 opacity-70" />
              <div className="text-xs">No visitor records matching current filter.</div>
            </div>
          )}
        </div>
      </div>

      {/* QUICK CHECK-IN MODAL */}
      {quickCheckinOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-3xl p-6 shadow-2xl space-y-5 animate-scaleUp">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <QrCode className="w-5 h-5 text-[#0D7B6C]" />
                <h3 className="text-base font-extrabold text-slate-900">Express Reception Check-In</h3>
              </div>
              <button
                type="button"
                onClick={() => setQuickCheckinOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleQuickCheckin} className="space-y-4">
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Visitor Full Name *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Rahul Sen"
                  value={quickVisitorName}
                  onChange={(e) => setQuickVisitorName(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#0D7B6C]"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Mobile Number *
                </label>
                <input
                  type="tel"
                  required
                  placeholder="+91 98765 43210"
                  value={quickVisitorMobile}
                  onChange={(e) => setQuickVisitorMobile(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#0D7B6C]"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Organization / Company
                </label>
                <input
                  type="text"
                  placeholder="e.g. Deloitte India"
                  value={quickVisitorCompany}
                  onChange={(e) => setQuickVisitorCompany(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#0D7B6C]"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setQuickCheckinOpen(false)}
                  className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingQuick}
                  className="px-5 py-2.5 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white text-xs font-bold transition-all flex items-center gap-2 shadow-sm cursor-pointer"
                >
                  {isSubmittingQuick ? "Issuing Badge..." : "Issue Pass & Check In"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Subscription Gate Modal */}
      <SubscriptionGateModal
        isOpen={subGateOpen}
        onClose={() => setSubGateOpen(false)}
        onSuccess={() => {
          setHasVisitorSub(true);
          setSubGateOpen(false);
          setActionSuccessMsg("Visitor Subscription Activated Successfully!");
          fetchDashboardData();
          setTimeout(() => setActionSuccessMsg(""), 4000);
        }}
        moduleName="Visitor Management Suite"
      />
    </div>
  );
}

export default function VisitorComplianceDashboard() {
  return (
    <Suspense
      fallback={
        <div className="p-8 text-center text-slate-500 font-mono text-sm">
          Loading Command Center...
        </div>
      }
    >
      <VisitorComplianceDashboardContent />
    </Suspense>
  );
}
