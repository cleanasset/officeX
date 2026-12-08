"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import { VisitorPropertyPicker, useVisitorCoreContext } from "@/components/visitor/VisitorCoreContext";
import { Activity, CheckCircle2, Loader2, RefreshCw, ShieldAlert } from "lucide-react";

export default function AccessEventsPage() {
  const { context: coreCtx, reload: reloadCore } = useVisitorCoreContext();
  const [selectedPropertyId, setSelectedPropertyId] = useState("ALL");
  const [resultFilter, setResultFilter] = useState("all");
  const [events, setEvents] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const loadEvents = async () => {
    setLoading(true);
    try {
      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
      const params = new URLSearchParams();
      if (org) params.set("orgId", org);
      if (selectedPropertyId && selectedPropertyId !== "ALL") params.set("propertyId", selectedPropertyId);
      if (resultFilter !== "all") params.set("result", resultFilter);
      const res = await fetch(`/api/vc/access-events?${params.toString()}`, {
        headers: getClientAuthHeaders(),
        cache: "no-store",
      });
      const json = await res.json();
      if (json.success && Array.isArray(json.data)) {
        setEvents(json.data);
      }
    } catch (err) {
      console.error("Failed to fetch access events:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadEvents();
  }, [selectedPropertyId, resultFilter]);

  return (
    <div className="space-y-6 animate-fadeIn">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Link href="/vc/dashboard" className="hover:text-[#0D7B6C]">Dashboard</Link>
            <span>/</span>
            <span className="text-[#0D7B6C] font-bold">Gate &amp; Turnstile Events</span>
          </div>
          <h1 className="text-2xl font-black text-slate-900 mt-1">Turnstile &amp; Access Reader Stream</h1>
          <p className="text-xs text-slate-500">
            Real-time log of optical speed-gate grants, denials, roll-call tallies, and exit swipes (V-035).
          </p>
        </div>

        <button
          type="button"
          onClick={loadEvents}
          disabled={loading}
          className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-slate-700 hover:text-slate-900 text-xs font-bold flex items-center gap-1.5 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>Refresh Log</span>
        </button>
      </div>

      <div className="p-4 rounded-2xl bg-white border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <VisitorPropertyPicker
            properties={coreCtx.properties}
            value={selectedPropertyId}
            onChange={(id) => setSelectedPropertyId(id)}
            onPropertyAdded={() => reloadCore()}
            allowAll
            compact
          />
          <select
            value={resultFilter}
            onChange={(e) => setResultFilter(e.target.value)}
            className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 text-slate-800 font-semibold"
          >
            <option value="all">All Gate Results</option>
            <option value="granted">Granted</option>
            <option value="denied_watchlist">Denied — Watchlist</option>
            <option value="denied_expired">Denied — Expired</option>
            <option value="denied_policy">Denied — Policy</option>
          </select>
        </div>
        <div className="text-slate-500">
          Events: <strong className="text-slate-900 font-mono">{events.length}</strong>
        </div>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 text-slate-500 font-bold border-b border-slate-200 uppercase tracking-wider">
            <tr>
              <th className="py-3 px-4">Timestamp</th>
              <th className="py-3 px-4">Visitor &amp; Pass #</th>
              <th className="py-3 px-4">Building &amp; Access Point</th>
              <th className="py-3 px-4">Direction &amp; Source</th>
              <th className="py-3 px-4 text-right">Gate Result</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-slate-700">
            {loading && events.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-12 text-center text-slate-500">
                  <Loader2 className="w-6 h-6 animate-spin mx-auto text-[#0D7B6C] mb-2" />
                  Loading turnstile access events...
                </td>
              </tr>
            ) : events.length > 0 ? (
              events.map((ev) => {
                const isDenied = String(ev.result || "").startsWith("denied");
                return (
                  <tr key={ev.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4 font-mono text-[11px] text-slate-500">
                      {ev.timestamp ? new Date(ev.timestamp).toLocaleString("en-IN") : "—"}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-bold text-slate-900">{ev.visitorName || "Visitor"}</div>
                      <div className="text-[11px] font-mono text-[#0D7B6C]">{ev.passNumber || "—"}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">{ev.propertyName || "OfficeX Facility"}</div>
                      <div className="text-[11px] text-slate-500">{ev.accessPoint}</div>
                    </td>
                    <td className="py-3 px-4">
                      <span className="uppercase font-bold text-[10px] px-2 py-0.5 rounded bg-slate-100 text-slate-700 mr-1.5">
                        {ev.direction}
                      </span>
                      <span className="text-slate-500">{ev.sourceSystem}</span>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          isDenied
                            ? "bg-rose-50 text-rose-700 border border-rose-200"
                            : "bg-emerald-50 text-[#0D7B6C] border border-emerald-200"
                        }`}
                      >
                        {isDenied ? <ShieldAlert className="w-3 h-3" /> : <CheckCircle2 className="w-3 h-3" />}
                        <span>{ev.result}</span>
                      </span>
                    </td>
                  </tr>
                );
              })
            ) : (
              <tr>
                <td colSpan={5} className="py-12 text-center text-slate-500">
                  <Activity className="w-8 h-8 mx-auto text-slate-300 mb-2" />
                  No access events recorded yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
