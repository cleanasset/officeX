"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import {
  Calendar as CalendarIcon,
  RefreshCw,
  Loader2,
  Building2,
} from "lucide-react";

export default function ComplianceCalendarPage() {
  const [events, setEvents] = useState<any[]>([]);
  const [properties, setProperties] = useState<any[]>([]);
  const [selectedPropertyId, setSelectedPropertyId] = useState("ALL");
  const [selectedMonth, setSelectedMonth] = useState("");
  const [loading, setLoading] = useState(true);

  const loadCalendar = async () => {
    setLoading(true);
    try {
      const headers = getClientAuthHeaders();
      const params = new URLSearchParams();
      if (selectedPropertyId !== "ALL") params.set("propertyId", selectedPropertyId);
      if (selectedMonth) params.set("month", selectedMonth);

      const [calRes, propRes] = await Promise.all([
        fetch(`/api/cm/calendar?${params.toString()}`, { headers }),
        fetch("/api/cm/properties", { headers }),
      ]);
      const calJson = await calRes.json();
      const propJson = await propRes.json();
      if (calJson.success && Array.isArray(calJson.data)) setEvents(calJson.data);
      if (propJson.success && Array.isArray(propJson.data)) setProperties(propJson.data);
    } catch (err) {
      console.error("Failed to load compliance calendar:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCalendar();
  }, [selectedPropertyId, selectedMonth]);

  return (
    <div className="space-y-6 animate-fadeIn">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Link href="/vc/compliance" className="hover:text-[#0D7B6C]">Dashboard</Link>
            <span>/</span>
            <span className="text-[#0D7B6C] font-bold">Compliance Calendar</span>
          </div>
          <h1 className="text-2xl font-black text-slate-900 mt-1">Statutory Calendar &amp; Renewal Radar</h1>
          <p className="text-xs text-slate-500">
            Live schedule of statutory deadlines, certificate expiries, inspections, CAPAs, and Work Permits.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="flex items-center gap-1.5 bg-white border border-slate-200 px-2.5 py-1.5 rounded-xl">
            <Building2 className="w-3.5 h-3.5 text-[#0D7B6C]" />
            <select
              value={selectedPropertyId}
              onChange={(e) => setSelectedPropertyId(e.target.value)}
              className="bg-transparent text-slate-900 font-semibold focus:outline-none"
            >
              <option value="ALL">All Properties</option>
              {properties.map((p) => (
                <option key={p.id} value={p.id}>{p.propertyName}</option>
              ))}
            </select>
          </div>
          <input
            type="month"
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            className="bg-white border border-slate-200 px-3 py-1.5 rounded-xl text-slate-900 font-semibold"
          />
          {selectedMonth && (
            <button
              type="button"
              onClick={() => setSelectedMonth("")}
              className="px-2.5 py-1.5 rounded-xl bg-slate-100 text-slate-700 cursor-pointer"
            >
              All Dates
            </button>
          )}
          <button
            type="button"
            onClick={loadCalendar}
            className="p-2 rounded-xl bg-white border border-slate-200 text-slate-700 hover:text-slate-900 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {loading && events.length === 0 ? (
        <div className="p-12 text-center text-slate-500">
          <Loader2 className="w-6 h-6 animate-spin mx-auto text-[#0D7B6C] mb-2" />
          <div>Loading live statutory calendar from PostgreSQL...</div>
        </div>
      ) : events.length === 0 ? (
        <div className="p-12 text-center text-slate-500 bg-white rounded-3xl border border-slate-200 text-xs">
          <CalendarIcon className="w-8 h-8 mx-auto text-slate-600 mb-2 opacity-50" />
          <div>No scheduled obligations, certificate expiries, or inspections found for this filter.</div>
        </div>
      ) : (
        <div className="space-y-3">
          {events.map((evt) => (
            <Link
              key={evt.id}
              href={evt.route || "/vc/compliance"}
              className="p-4 rounded-2xl bg-white border border-slate-200 hover:border-slate-200 shadow-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs transition-all"
            >
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-[#0D7B6C]">
                  <CalendarIcon className="w-5 h-5" />
                </div>
                <div>
                  <div className="font-bold text-slate-900 text-sm">{evt.title}</div>
                  <div className="text-slate-500 mt-0.5">
                    {evt.propertyName} · <strong className="text-slate-800 capitalize">{String(evt.category).replace("_", " ")}</strong>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-4">
                <div className="text-right">
                  <span className="font-mono text-slate-900 font-bold">{evt.date}</span>
                  <div className="text-[10px] text-slate-500 capitalize">{evt.eventType.replace("_", " ")}</div>
                </div>

                <span
                  className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase ${
                    evt.status === "overdue" || evt.status === "critical_overdue" || evt.status === "expired" || evt.status === "failed"
                      ? "bg-rose-500/20 text-rose-600 border border-rose-500/30"
                      : evt.status === "due_soon" || evt.status === "expiring_soon" || evt.status === "extended"
                      ? "bg-amber-500/20 text-amber-800 border border-amber-500/30"
                      : "bg-emerald-500/20 text-[#0D7B6C] border border-emerald-500/30"
                  }`}
                >
                  {String(evt.status).replace("_", " ")}
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
