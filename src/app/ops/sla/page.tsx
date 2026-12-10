"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Download, Lock, ShieldCheck } from "lucide-react";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import HelpdeskSubscriptionGateModal from "@/components/ops/HelpdeskSubscriptionGateModal";

function csvCell(v: unknown): string {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

export default function SLAMonitoring() {
  const [tickets, setTickets] = useState<any[]>([]);
  const [metrics, setMetrics] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [subscribed, setSubscribed] = useState(true);
  const [gateOpen, setGateOpen] = useState(false);

  const loadSla = async () => {
    try {
      setLoading(true);
      const res = await fetch("/api/tickets", {
        headers: getClientAuthHeaders(),
        cache: "no-store",
      });
      if (res.status === 402) {
        setSubscribed(false);
        return;
      }
      const json = await res.json();
      if (json.success) {
        setSubscribed(true);
        setTickets(json.tickets || []);
        setMetrics(json.metrics || null);
      }
    } catch (e) {
      console.error("Failed loading SLA telemetry:", e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSla();
  }, []);

  if (!loading && !subscribed) {
    return (
      <div className="max-w-2xl mx-auto py-12 text-center space-y-4">
        <div className="bg-white rounded-3xl border border-gray-200 p-8 shadow-sm space-y-4">
          <Lock size={28} className="mx-auto text-[#0F8B7D]" />
          <h1 className="text-xl font-black text-gray-900">
            Helpdesk &amp; SLA Analytics Subscription Required
          </h1>
          <p className="text-xs text-gray-500">
            Activate Tenant Helpdesk &amp; Rooms to track live response/resolution SLAs and category breach logs.
          </p>
          <button
            onClick={() => setGateOpen(true)}
            className="px-6 py-2.5 rounded-xl bg-[#0F8B7D] text-white text-xs font-bold cursor-pointer"
          >
            Activate Plan
          </button>
        </div>
        <HelpdeskSubscriptionGateModal
          isOpen={gateOpen}
          onClose={() => setGateOpen(false)}
          onSuccess={() => loadSla()}
        />
      </div>
    );
  }

  const breaches = tickets.filter(
    (t) => t.slaState === "Breached" || t.resolutionMet === false
  );
  const complianceBars: Array<{ cat: string; total: number; met: number; pct: number }> =
    metrics?.categoryCompliance || [];

  const handleExportCsv = () => {
    const header = [
      "Ticket Code",
      "Property",
      "Category",
      "Priority",
      "Status",
      "SLA Deadline",
      "SLA State",
      "Remaining/Result",
    ];
    const rows = breaches.map((t) => [
      csvCell(t.ticketCode),
      csvCell(t.location),
      csvCell(t.category),
      csvCell(t.priority),
      csvCell(t.status),
      csvCell(t.slaDeadline),
      csvCell(t.slaState),
      csvCell(t.slaRemaining),
    ]);
    const csv = [header.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `officex-helpdesk-sla-breaches.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-col gap-6 font-sans max-w-7xl mx-auto pb-12">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-black text-gray-900">Live Helpdesk SLA Analytics</h1>
          <p className="text-xs text-gray-500 mt-0.5">
            Real-time response &amp; resolution SLA standing calculated from PostgreSQL work orders.
          </p>
        </div>
        <Link
          href="/ops/helpdesk"
          className="px-4 py-2 rounded-xl bg-white border border-gray-200 text-xs font-bold text-gray-700"
        >
          ← Back to Helpdesk
        </Link>
      </div>

      {/* Live KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-gray-200 p-5">
          <p className="text-[10px] font-bold text-gray-400 uppercase">Overall SLA Compliance</p>
          <p className="text-2xl font-black text-gray-900">
            {loading ? "…" : `${metrics?.slaCompliancePct ?? 100}%`}
          </p>
          <p className="text-[10px] font-bold text-emerald-600 mt-0.5">
            {metrics?.totalTickets ?? 0} Total Logged Tickets
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-gray-200 p-5">
          <p className="text-[10px] font-bold text-gray-400 uppercase">Response SLA Met</p>
          <p className="text-2xl font-black text-gray-900">
            {loading ? "…" : `${metrics?.responseSlaPct ?? 100}%`}
          </p>
          <p className="text-[10px] font-bold text-emerald-600 mt-0.5">
            15m–180m Policy Target
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-gray-200 p-5">
          <p className="text-[10px] font-bold text-gray-400 uppercase">Resolution SLA Met</p>
          <p className="text-2xl font-black text-gray-900">
            {loading ? "…" : `${metrics?.resolutionSlaPct ?? 100}%`}
          </p>
          <p className="text-[10px] font-bold text-gray-500 mt-0.5">
            Avg Resolution: {metrics?.avgResolutionMinutes ?? 0} mins
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-gray-200 p-5">
          <p className="text-[10px] font-bold text-gray-400 uppercase">Breached Tickets</p>
          <p className="text-2xl font-black text-rose-600">
            {loading ? "…" : breaches.length}
          </p>
          <p className="text-[10px] text-gray-500 mt-0.5">
            {metrics?.breachedOpenCount ?? 0} Currently Open
          </p>
        </div>
      </div>

      {/* Category Adherence Bars */}
      <div className="bg-white rounded-2xl border border-gray-200 p-6 space-y-4">
        <h2 className="text-base font-bold text-gray-900">Category SLA Adherence</h2>
        {complianceBars.length === 0 ? (
          <p className="text-xs text-gray-400">No tickets logged yet for category breakdown.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {complianceBars.map((c) => (
              <div key={c.cat} className="space-y-1.5">
                <div className="flex justify-between text-xs font-bold">
                  <span className="text-gray-800">
                    {c.cat} ({c.met}/{c.total} on time)
                  </span>
                  <span className="text-[#0F8B7D]">{c.pct}%</span>
                </div>
                <div className="w-full h-2.5 rounded-full bg-gray-100 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[#0F8B7D]"
                    style={{ width: `${c.pct}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Breach Ledger */}
      <div className="bg-white rounded-2xl border border-gray-200 p-6 overflow-x-auto">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-base font-bold text-gray-900">Live SLA Breach Ledger</h2>
          <button
            onClick={handleExportCsv}
            disabled={breaches.length === 0}
            className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-bold text-gray-700 flex items-center gap-1 cursor-pointer disabled:opacity-50"
          >
            <Download size={13} /> Export CSV
          </button>
        </div>

        <table className="w-full text-left border-collapse text-xs min-w-[680px]">
          <thead>
            <tr className="border-b border-gray-200 text-[10px] font-bold text-gray-400 uppercase tracking-wider">
              <th className="py-3 pr-3">Ticket Code</th>
              <th className="py-3 pr-3">Issue</th>
              <th className="py-3 pr-3">Building / Unit</th>
              <th className="py-3 pr-3">Category</th>
              <th className="py-3 pr-3">Priority</th>
              <th className="py-3 pr-3">Target Deadline</th>
              <th className="py-3 pr-3">SLA Status</th>
              <th className="py-3">Stage</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={8} className="py-8 text-center text-gray-400">
                  Loading live SLA data...
                </td>
              </tr>
            ) : breaches.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-8 text-center text-emerald-700 font-bold">
                  <ShieldCheck className="inline w-4 h-4 mr-1" /> Zero SLA breaches detected across your portfolio.
                </td>
              </tr>
            ) : (
              breaches.map((b) => (
                <tr key={b.id} className="border-b border-gray-100">
                  <td className="py-3 pr-3 font-black text-[#0F8B7D]">{b.ticketCode}</td>
                  <td className="py-3 pr-3 font-bold text-gray-900">{b.title}</td>
                  <td className="py-3 pr-3 text-gray-600">{b.location}</td>
                  <td className="py-3 pr-3 font-semibold">{b.category}</td>
                  <td className="py-3 pr-3">{b.priority}</td>
                  <td className="py-3 pr-3 font-mono">{b.slaDeadline}</td>
                  <td className="py-3 pr-3 text-rose-600 font-bold">{b.slaRemaining}</td>
                  <td className="py-3 uppercase font-bold text-gray-700">{b.status}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
