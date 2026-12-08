"use client";

import { getClientAuthHeaders } from "@/lib/auth-storage";
import { VisitorPropertyPicker, useVisitorCoreContext } from "@/components/visitor/VisitorCoreContext";
import React, { useState, useEffect } from "react";
import Link from "next/link";
import {
  Users,
  Search,
  Clock,
  LogOut,
  Flame,
  CheckCircle2,
  RefreshCw,
  Printer,
  Loader2,
  AlertTriangle,
} from "lucide-react";

export default function LiveVisitorsInsidePage() {
  const { context: coreCtx, reload: reloadCore } = useVisitorCoreContext();
  const [selectedPropertyId, setSelectedPropertyId] = useState("ALL");
  const [loading, setLoading] = useState(true);
  const [visitors, setVisitors] = useState<any[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedFloor, setSelectedFloor] = useState("all");
  const [selectedType, setSelectedType] = useState("all");
  const [actionMsg, setActionMsg] = useState("");
  const [checkingOutId, setCheckingOutId] = useState<string | null>(null);
  const [extendingId, setExtendingId] = useState<string | null>(null);

  const loadData = async (propFilter = selectedPropertyId) => {
    try {
      setLoading(true);
      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
      const params = new URLSearchParams({ status: "inside" });
      if (org) params.set("orgId", org);
      if (propFilter && propFilter !== "ALL") params.set("propertyId", propFilter);
      const res = await fetch(
        `/api/vc/visitors?${params.toString()}`,
        { headers: getClientAuthHeaders() }
      );
      const json = await res.json();
      if (json.success && Array.isArray(json.data)) {
        setVisitors(json.data);
      }
    } catch (err) {
      console.error("Error loading live occupants:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData(selectedPropertyId);
    const interval = setInterval(() => loadData(selectedPropertyId), 10000);
    return () => clearInterval(interval);
  }, [selectedPropertyId]);

  const handleCheckout = async (visitId: string, visitorName: string, isOverstay?: boolean) => {
    const reason = isOverstay
      ? prompt(`Visitor ${visitorName} is in OVERSTAY. Enter checkout reason:`) || "Security overstay checkout"
      : "Checked out via Live Occupancy Radar";

    setCheckingOutId(visitId);
    try {
      const res = await fetch("/api/vc/visitors/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          visitId,
          checkoutNotes: reason,
          isManualOverride: Boolean(isOverstay),
        }),
      });

      const json = await res.json();
      if (json.success) {
        setActionMsg(`Visitor ${visitorName} checked out successfully. Pass marked returned.`);
        setVisitors((prev) => prev.filter((v) => v.visitId !== visitId));
        setTimeout(() => setActionMsg(""), 4000);
      } else {
        alert(json.message || "Failed to check out visitor");
      }
    } catch (err) {
      console.error("Checkout error:", err);
      alert("Network error processing checkout");
    } finally {
      setCheckingOutId(null);
    }
  };

  const handleExtend = async (visitId: string, visitorName: string) => {
    const reason = prompt(`Enter reason to extend visit for ${visitorName} by 1 hour:`);
    if (!reason || !reason.trim()) return;

    setExtendingId(visitId);
    try {
      const res = await fetch("/api/vc/visitors/extend", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          visitId,
          extraMinutes: 60,
          reason: reason.trim(),
        }),
      });
      const json = await res.json();
      if (json.success) {
        setActionMsg(json.message || `Visit extended for ${visitorName}.`);
        await loadData();
        setTimeout(() => setActionMsg(""), 4000);
      } else {
        alert(json.message || "Failed to extend visit");
      }
    } catch (err) {
      console.error("Extend error:", err);
    } finally {
      setExtendingId(null);
    }
  };

  const floors = Array.from(new Set(visitors.map((v) => v.floor).filter(Boolean)));
  const filtered = visitors.filter((v) => {
    const q = searchQuery.toLowerCase();
    const matchesSearch =
      !searchQuery ||
      (v.name || "").toLowerCase().includes(q) ||
      (v.company || "").toLowerCase().includes(q) ||
      (v.hostName || "").toLowerCase().includes(q) ||
      (v.floor || "").toLowerCase().includes(q) ||
      (v.passNumber || "").toLowerCase().includes(q);

    const matchesFloor = selectedFloor === "all" || (v.floor || "").includes(selectedFloor);
    const matchesType = selectedType === "all" || v.visitorType === selectedType;
    return matchesSearch && matchesFloor && matchesType;
  });

  return (
    <div className="space-y-6 animate-fadeIn">
      {actionMsg && (
        <div className="fixed top-20 right-6 z-50 p-4 rounded-2xl bg-emerald-50 border border-emerald-500/40 text-emerald-800 text-xs font-semibold shadow-2xl flex items-center gap-2 backdrop-blur-md">
          <CheckCircle2 className="w-4 h-4 text-[#0D7B6C]" />
          <span>{actionMsg}</span>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
            <span className="text-xs font-bold uppercase tracking-wider text-[#0D7B6C]">
              Live Real-Time Radar
            </span>
          </div>
          <h1 className="text-2xl font-black text-slate-900 mt-1">Live Visitors Inside Campus</h1>
          <p className="text-xs text-slate-500">
            Real-time directory of guests, contractors, and clients currently past the turnstiles.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <VisitorPropertyPicker
            properties={coreCtx.properties}
            value={selectedPropertyId}
            onChange={(id) => setSelectedPropertyId(id)}
            onPropertyAdded={() => reloadCore()}
            allowAll
            compact
          />
          <Link
            href="/vc/visitors/emergency"
            className="px-4 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-500/40 text-rose-700 text-xs font-bold transition-all flex items-center gap-2 shadow-sm"
          >
            <Flame className="w-4 h-4 text-rose-600 animate-bounce" />
            <span>Emergency Roll Call</span>
          </Link>
          <button
            type="button"
            onClick={() => loadData()}
            disabled={loading}
            className="p-2 rounded-xl bg-white border border-slate-200 text-slate-700 hover:text-slate-900 disabled:opacity-50"
            title="Refresh"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      <div className="p-4 rounded-2xl bg-white border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search visitor, company, pass #..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="bg-slate-50 border border-slate-200 rounded-xl pl-9 pr-3 py-2 text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:border-[#0D7B6C] w-60"
            />
          </div>

          <select
            value={selectedFloor}
            onChange={(e) => setSelectedFloor(e.target.value)}
            className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-700 focus:outline-none focus:border-[#0D7B6C]"
          >
            <option value="all">All Floors / Zones</option>
            {floors.map((f) => (
              <option key={f} value={f}>{f}</option>
            ))}
          </select>

          <select
            value={selectedType}
            onChange={(e) => setSelectedType(e.target.value)}
            className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-700 focus:outline-none focus:border-[#0D7B6C]"
          >
            <option value="all">All Visitor Types</option>
            <option value="client">Client</option>
            <option value="guest">Guest</option>
            <option value="contractor">Contractor</option>
            <option value="vip">VIP</option>
            <option value="delivery">Delivery</option>
          </select>
        </div>

        <div className="text-slate-500 font-semibold">
          Active Inside: <span className="text-slate-900 font-mono font-bold">{filtered.length}</span>
        </div>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-xl">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 text-slate-500 font-bold border-b border-slate-200 uppercase tracking-wider">
            <tr>
              <th className="py-3 px-4">Visitor &amp; Entity</th>
              <th className="py-3 px-4">Host &amp; Dept</th>
              <th className="py-3 px-4">Zone / Floor</th>
              <th className="py-3 px-4">Check-In / Valid Till</th>
              <th className="py-3 px-4">Pass Status</th>
              <th className="py-3 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-slate-700">
            {loading && visitors.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-12 text-center text-slate-500">
                  <Loader2 className="w-6 h-6 animate-spin mx-auto text-[#0D7B6C] mb-2" />
                  <div>Loading live occupants from database...</div>
                </td>
              </tr>
            ) : filtered.length > 0 ? (
              filtered.map((v) => (
                <tr key={v.visitId} className="hover:bg-slate-100 transition-colors">
                  <td className="py-3.5 px-4">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-teal-100 border border-blue-500/40 flex items-center justify-center font-bold text-[#0D7B6C]">
                        {(v.name || "V").slice(0, 2).toUpperCase()}
                      </div>
                      <div>
                        <div className="font-bold text-slate-900 text-sm flex items-center gap-2">
                          <span>{v.name}</span>
                          {v.visitorType === "vip" && (
                            <span className="text-[9px] bg-purple-500/20 text-purple-800 font-bold px-1.5 py-0.5 rounded border border-purple-500/30">
                              VIP
                            </span>
                          )}
                          {v.visitorType === "contractor" && (
                            <span className="text-[9px] bg-amber-500/20 text-amber-800 font-bold px-1.5 py-0.5 rounded border border-amber-500/30">
                              PTW LINKED
                            </span>
                          )}
                        </div>
                        <div className="text-slate-500 text-[11px]">{v.company || "Individual"} • {v.mobile}</div>
                      </div>
                    </div>
                  </td>

                  <td className="py-3.5 px-4">
                    <div className="font-semibold text-slate-900">{v.hostName || "Reception Desk"}</div>
                    <div className="text-slate-500 text-[11px]">{v.tenantName || "General Office"}</div>
                  </td>

                  <td className="py-3.5 px-4">
                    <div className="text-slate-800 font-medium">{v.floor || "Lobby"}</div>
                    <div className="text-slate-500 text-[11px]">{v.zoneId || "General Access"}</div>
                  </td>

                  <td className="py-3.5 px-4 font-mono text-slate-700">
                    <div>
                      In: {v.checkinAt ? new Date(v.checkinAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "Active"}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      End: {v.visitEnd ? new Date(v.visitEnd).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "--"}
                    </div>
                  </td>

                  <td className="py-3.5 px-4">
                    {v.isOverstay ? (
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-500/40 text-amber-800 text-[11px] font-bold">
                        <AlertTriangle className="w-3 h-3" />
                        Overstay Alert
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-[#0D7B6C] text-[11px] font-bold">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
                        Active Inside
                      </span>
                    )}
                  </td>

                  <td className="py-3.5 px-4 text-right space-x-1.5 whitespace-nowrap">
                    <button
                      type="button"
                      disabled={extendingId === v.visitId}
                      onClick={() => handleExtend(v.visitId, v.name)}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-[#0D7B6C] text-xs font-semibold border border-slate-300 inline-flex items-center gap-1"
                    >
                      <Clock className="w-3.5 h-3.5" />
                      <span>+1h</span>
                    </button>
                    <Link
                      href={`/vc/badges?name=${encodeURIComponent(v.name)}&pass=${encodeURIComponent(v.passNumber || "")}`}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold border border-slate-300 inline-flex items-center gap-1"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>Badge</span>
                    </Link>
                    <button
                      type="button"
                      disabled={checkingOutId === v.visitId}
                      onClick={() => handleCheckout(v.visitId, v.name, v.isOverstay)}
                      className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold transition-all inline-flex items-center gap-1 shadow-sm disabled:opacity-50"
                    >
                      {checkingOutId === v.visitId ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <LogOut className="w-3.5 h-3.5" />}
                      <span>Check Out</span>
                    </button>
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={6} className="py-12 text-center text-slate-500">
                  <Users className="w-8 h-8 mx-auto text-slate-600 mb-2 opacity-50" />
                  <div>No visitors currently inside matching filter criteria.</div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
