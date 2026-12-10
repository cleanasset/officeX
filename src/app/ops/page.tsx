"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle,
  HeartPulse,
  ChevronRight,
  ArrowUpRight,
  Wrench,
  Building,
  Calendar,
} from "lucide-react";
import { getClientAuthHeaders } from "@/lib/auth-storage";

export default function OperationsDashboard() {
  const [loading, setLoading] = useState(true);
  const [overview, setOverview] = useState<any>(null);

  useEffect(() => {
    async function loadOverview() {
      setLoading(true);
      try {
        const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
        const res = await fetch(
          `/api/ops/overview${org && org !== "default_org" ? `?orgId=${encodeURIComponent(org)}` : ""}`,
          { headers: getClientAuthHeaders(), cache: "no-store" }
        );
        if (res.ok) {
          const json = await res.json();
          if (json.success && json.data) {
            setOverview(json.data);
          }
        }
      } catch (err) {
        console.error("Failed loading ops overview:", err);
      } finally {
        setLoading(false);
      }
    }
    loadOverview();
  }, []);

  const ppmStats = overview?.ppmStats || {
    totalTasks: 0,
    doneTasks: 0,
    overdueTasks: 0,
    inProgressTasks: 0,
    dueToDateTasks: 0,
    onSchedulePct: 100,
  };
  const openTicketsCount = Number(overview?.openTicketsCount || 0);
  const breachedTicketsCount = Number(overview?.breachedTicketsCount || 0);
  const totalAssetsCount = Number(overview?.totalAssetsCount || 0);
  const complianceScore = Number(overview?.complianceScore ?? 100);
  const complianceOverdue = Number(overview?.complianceOverdue || 0);

  const hasLiveOpsData = totalAssetsCount > 0 || openTicketsCount > 0 || (overview?.propertyHealth || []).length > 0;
  const compositeScore = hasLiveOpsData
    ? Math.round((ppmStats.onSchedulePct + complianceScore) / 2)
    : 0;

  const healthDimensions = [
    {
      label: "52-Week PPM Adherence",
      score: ppmStats.onSchedulePct,
      href: "/ops/ppm",
    },
    {
      label: "Statutory Compliance Score",
      score: complianceScore,
      href: "/properties/compliance",
    },
    {
      label: "Helpdesk SLA Standing",
      score: openTicketsCount > 0 ? Math.max(0, Math.round(((openTicketsCount - breachedTicketsCount) / openTicketsCount) * 100)) : 100,
      href: "/ops/helpdesk",
    },
    {
      label: "Registered Equipment Base",
      score: totalAssetsCount > 0 ? 100 : 0,
      href: "/ops/assets",
    },
  ];

  const kpis = [
    {
      label: "Open Helpdesk Tickets",
      value: String(openTicketsCount),
      sub: breachedTicketsCount > 0 ? `${breachedTicketsCount} SLA Breached` : "No SLA Breaches",
      subColor: breachedTicketsCount > 0 ? "text-rose-600" : "text-emerald-600",
      href: "/ops/helpdesk",
    },
    {
      label: "PPM Tasks Completed",
      value: `${ppmStats.doneTasks} / ${ppmStats.dueToDateTasks}`,
      sub: `${ppmStats.onSchedulePct}% adherence (${ppmStats.totalTasks} annual)`,
      subColor: ppmStats.overdueTasks > 0 ? "text-amber-700" : "text-emerald-600",
      href: "/ops/ppm",
    },
    {
      label: "Statutory Compliance",
      value: `${complianceScore}%`,
      sub: complianceOverdue > 0 ? `${complianceOverdue} Overdue` : "0 Overdue",
      subColor: complianceOverdue > 0 ? "text-rose-600" : "text-emerald-600",
      href: "/properties/compliance",
    },
    {
      label: "Registered Equipment",
      value: String(totalAssetsCount),
      sub: totalAssetsCount > 0 ? "QR Passports Active" : "Add assets in Registry",
      subColor: totalAssetsCount > 0 ? "text-[#0F8B7D]" : "text-gray-400",
      href: "/ops/assets",
    },
    {
      label: "Overdue PPM Incidents",
      value: String(ppmStats.overdueTasks),
      sub: ppmStats.overdueTasks > 0 ? "Action Required" : "All Clear",
      subColor: ppmStats.overdueTasks > 0 ? "text-rose-600" : "text-emerald-600",
      href: "/ops/ppm",
    },
  ];

  const propertyHealth = Array.isArray(overview?.propertyHealth) ? overview.propertyHealth : [];
  const urgentTasks = Array.isArray(overview?.urgentTasks) ? overview.urgentTasks : [];

  return (
    <div className="flex flex-col gap-6 font-sans max-w-7xl mx-auto pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 w-full">
        <div>
          <h1 className="text-xl md:text-2xl font-black text-gray-900">FM Command Centre</h1>
          <p className="text-xs text-gray-500 mt-0.5">
            Live facility operations, equipment 52-week PPM adherence, SLA status, and compliance monitoring.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Link
            href="/ops/assets"
            className="px-3.5 py-2 rounded-xl bg-white border border-gray-200 hover:bg-gray-50 text-xs font-bold text-gray-700 shadow-2xs flex items-center gap-1.5"
          >
            <Wrench size={13} className="text-[#0F8B7D]" /> Assets
          </Link>
          <Link
            href="/ops/ppm"
            className="px-3.5 py-2 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white text-xs font-bold shadow-xs flex items-center gap-1.5"
          >
            <Calendar size={13} /> 52-Week PPM
          </Link>
        </div>
      </div>

      {/* Live Composite Health Score */}
      <div className="bg-white rounded-3xl border border-gray-200 p-6 shadow-2xs">
        <div className="grid grid-cols-1 lg:grid-cols-[300px_1fr] gap-8 items-center">
          <div className="lg:border-r border-gray-100 lg:pr-8 flex flex-col sm:flex-row items-center gap-5">
            <div className="relative w-32 h-32 flex items-center justify-center shrink-0">
              <svg className="w-full h-full -rotate-90 transform" viewBox="0 0 100 100">
                <circle cx="50" cy="50" r="40" className="text-slate-100" strokeWidth="8" stroke="currentColor" fill="transparent" />
                <circle
                  cx="50"
                  cy="50"
                  r="40"
                  className="text-[#0F8B7D] transition-all duration-700 ease-out"
                  strokeWidth="8"
                  strokeDasharray={251.2}
                  strokeDashoffset={251.2 * (1 - compositeScore / 100)}
                  strokeLinecap="round"
                  stroke="currentColor"
                  fill="transparent"
                />
              </svg>
              <div className="absolute flex flex-col items-center justify-center text-center">
                <span className="text-2xl font-black text-slate-900 tracking-tight leading-none">
                  {loading ? "…" : compositeScore}
                </span>
                <span className="text-[9px] font-bold text-slate-400 uppercase mt-0.5">SCORE</span>
              </div>
            </div>

            <div className="flex flex-col text-center sm:text-left">
              <span className="text-[10px] font-black text-[#0F8B7D] uppercase tracking-wider flex items-center justify-center sm:justify-start gap-1">
                <HeartPulse size={13} /> LIVE OPS INDEX
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-teal-50 text-[#0F8B7D] font-bold text-[11px] border border-teal-200 w-fit mx-auto sm:mx-0 mt-1">
                {hasLiveOpsData ? (compositeScore >= 85 ? "Optimal" : "Attention Needed") : "Ready for Setup"}
              </span>
              <p className="text-[11px] text-gray-400 mt-1 leading-relaxed max-w-[200px]">
                Calculated directly from live 52-week PPM adherence and statutory compliance.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4 text-xs">
            {healthDimensions.map((dim) => (
              <Link
                key={dim.label}
                href={dim.href}
                className="space-y-1.5 group block hover:bg-gray-50/70 p-2 rounded-xl transition-colors"
              >
                <div className="flex justify-between font-semibold">
                  <span className="text-gray-700 group-hover:text-[#0F8B7D] flex items-center gap-1">
                    {dim.label} <ArrowUpRight size={10} className="opacity-0 group-hover:opacity-100" />
                  </span>
                  <span className="font-bold text-gray-900">{dim.score}%</span>
                </div>
                <div className="w-full h-2 bg-gray-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full ${dim.score >= 85 ? "bg-[#0F8B7D]" : "bg-amber-500"}`}
                    style={{ width: `${dim.score}%` }}
                  />
                </div>
              </Link>
            ))}
          </div>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        {kpis.map((k) => (
          <Link
            key={k.label}
            href={k.href}
            className="bg-white rounded-2xl border border-gray-200 p-4 shadow-2xs hover:shadow-md hover:border-[#0F8B7D]/40 transition-all flex flex-col justify-between group"
          >
            <div>
              <span className="text-[9px] font-bold text-gray-400 uppercase tracking-wider">{k.label}</span>
              <p className="text-2xl font-black text-gray-900 mt-1">{k.value}</p>
            </div>
            <p className={`text-[10px] font-bold mt-2 flex items-center justify-between ${k.subColor}`}>
              <span>{k.sub}</span>
              <ChevronRight size={11} className="opacity-0 group-hover:opacity-100" />
            </p>
          </Link>
        ))}
      </div>

      {/* Due / Overdue PPM Tasks */}
      <div className="bg-white rounded-2xl border border-gray-200 p-6 shadow-2xs space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-black text-gray-900 flex items-center gap-2">
              <AlertTriangle size={16} className="text-amber-500" /> Due &amp; Overdue PPM Tasks
            </h2>
            <p className="text-xs text-gray-400 mt-0.5">Live tasks due up to today in your 52-week PPM schedule</p>
          </div>
          <Link href="/ops/ppm" className="text-xs font-bold text-[#0F8B7D] hover:underline flex items-center gap-1">
            Open 52-Week Grid <ChevronRight size={13} />
          </Link>
        </div>

        {urgentTasks.length === 0 ? (
          <div className="p-8 text-center bg-gray-50/50 rounded-2xl border border-dashed border-gray-200">
            <CheckCircle size={24} className="text-emerald-500 mx-auto mb-2" />
            <p className="text-xs font-bold text-gray-900">No Due or Overdue PPM Tasks</p>
            <p className="text-[11px] text-gray-400 mt-0.5">
              Scheduled tasks from your Asset Registry will surface here when due.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {urgentTasks.map((t: any) => (
              <Link
                key={t.id}
                href="/ops/ppm"
                className="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between hover:border-[#0F8B7D]"
              >
                <div>
                  <span className="text-[10px] font-mono font-bold text-rose-600 uppercase">
                    {t.weekLabel} · Due {t.scheduledDate}
                  </span>
                  <div className="font-bold text-slate-900 text-xs mt-0.5">
                    Assigned: {t.assignedTo || "Unassigned"}
                  </div>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-bold uppercase">
                  {t.status}
                </span>
              </Link>
            ))}
          </div>
        )}
      </div>

      {/* Building Telemetry Table */}
      <div className="bg-white rounded-2xl border border-gray-200 p-6 shadow-2xs space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-black text-gray-900">Campus Asset &amp; PPM Coverage</h2>
            <p className="text-xs text-gray-400 mt-0.5">Live metrics per registered building in your organization</p>
          </div>
          <Link href="/ops/assets" className="text-xs font-bold text-[#0F8B7D] hover:underline flex items-center gap-1">
            Asset Registry <ChevronRight size={13} />
          </Link>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs min-w-[700px]">
            <thead>
              <tr className="border-b border-gray-200 bg-gray-50/70 text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                <th className="py-3 px-4">BUILDING</th>
                <th className="py-3 px-4">REGISTERED ASSETS</th>
                <th className="py-3 px-4">PPM ADHERENCE</th>
                <th className="py-3 px-4">OVERDUE TASKS</th>
                <th className="py-3 px-4">COMPLIANCE</th>
                <th className="py-3 px-4 text-right">ACTION</th>
              </tr>
            </thead>
            <tbody>
              {propertyHealth.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-gray-400 text-xs">
                    No properties registered yet. Add a building in Property Registry or PPM Console.
                  </td>
                </tr>
              ) : (
                propertyHealth.map((h: any) => (
                  <tr key={h.id} className="border-b border-gray-100 hover:bg-teal-50/20">
                    <td className="py-3.5 px-4 font-bold text-gray-900 flex items-center gap-1.5">
                      <Building size={13} className="text-[#0F8B7D]" /> {h.name}
                    </td>
                    <td className="py-3.5 px-4 font-mono font-bold text-gray-800">{h.assetCount}</td>
                    <td className="py-3.5 px-4 font-bold text-[#0F8B7D]">{h.ppmAdherencePct}%</td>
                    <td className="py-3.5 px-4 font-bold text-rose-600">{h.overduePpm}</td>
                    <td className="py-3.5 px-4 font-bold text-emerald-700">{h.complianceScore}%</td>
                    <td className="py-3.5 px-4 text-right">
                      <Link
                        href="/ops/assets"
                        className="px-3 py-1 rounded-lg border border-gray-200 text-[10px] font-bold text-gray-700 hover:bg-[#0F8B7D] hover:text-white inline-block"
                      >
                        Inspect Assets
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
