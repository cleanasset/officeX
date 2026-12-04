"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import {
  Truck,
  Plus,
  RefreshCw,
  Loader2,
  CheckCircle2,
  X,
  AlertCircle,
} from "lucide-react";

export default function DeliveryRegisterPage() {
  const [deliveries, setDeliveries] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string>("");
  const [errorMsg, setErrorMsg] = useState<string>("");

  const [form, setForm] = useState({
    agentName: "",
    service: "",
    mobile: "",
    trackingRef: "",
    recipient: "",
    floor: "Lobby Mailroom",
    vehicleReg: "",
  });

  const loadDeliveries = async () => {
    setLoading(true);
    try {
      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
      const res = await fetch(
        `/api/vc/visitors?visitorType=delivery${org ? `&orgId=${encodeURIComponent(org)}` : ""}`,
        { headers: getClientAuthHeaders() }
      );
      const json = await res.json();
      if (json.success && Array.isArray(json.data)) {
        setDeliveries(json.data);
      }
    } catch (err) {
      console.error("Failed to fetch deliveries:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDeliveries();
  }, []);

  const handleLogDelivery = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg("");
    try {
      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
      const res = await fetch("/api/vc/visitors", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          orgId: org || undefined,
          name: form.agentName,
          company: form.service || "Courier Service",
          mobile: form.mobile,
          visitorType: "delivery",
          hostName: form.recipient || "Reception / Mailroom",
          floor: form.floor,
          zoneId: "Delivery Bay",
          purpose: form.trackingRef ? `Parcel Ref: ${form.trackingRef}` : "Courier Delivery",
          vehicleReg: form.vehicleReg || undefined,
          specialInstructions: form.trackingRef || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setErrorMsg(json.message || "Failed to log delivery");
        return;
      }
      setNotice(`Delivery logged (${json.data.passNumber}). Recipient notified.`);
      setModalOpen(false);
      setForm({ agentName: "", service: "", mobile: "", trackingRef: "", recipient: "", floor: "Lobby Mailroom", vehicleReg: "" });
      await loadDeliveries();
      setTimeout(() => setNotice(""), 4000);
    } catch {
      setErrorMsg("Network error logging delivery");
    } finally {
      setSubmitting(false);
    }
  };

  const handleMarkDelivered = async (visitId: string) => {
    try {
      await fetch("/api/vc/visitors", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({ visitId, deliveryStatus: "delivered", reason: "Handed over to recipient" }),
      });
      await fetch("/api/vc/visitors/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({ visitId, checkoutNotes: "Package delivered & courier exited" }),
      });
      setNotice("Delivery marked as Delivered & Signed.");
      await loadDeliveries();
      setTimeout(() => setNotice(""), 4000);
    } catch (err) {
      console.error("Failed to mark delivered:", err);
    }
  };

  return (
    <div className="space-y-6 animate-fadeIn">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-800">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Link href="/vc/dashboard" className="hover:text-blue-400">Dashboard</Link>
            <span>/</span>
            <span className="text-blue-400 font-bold">Delivery Register</span>
          </div>
          <h1 className="text-2xl font-black text-white mt-1">Parcel &amp; Courier Movement Log</h1>
          <p className="text-xs text-slate-400">
            Track courier delivery personnel, package references, vehicles, and recipient handoffs.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadDeliveries}
            className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:text-white"
            title="Refresh"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          </button>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs flex items-center gap-1.5 shadow-md shadow-blue-600/30"
          >
            <Plus className="w-4 h-4" />
            <span>Log Incoming Courier</span>
          </button>
        </div>
      </div>

      {notice && (
        <div className="p-3.5 rounded-2xl bg-emerald-950/70 border border-emerald-500/40 text-emerald-200 text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {loading && deliveries.length === 0 ? (
        <div className="p-12 text-center text-slate-500">
          <Loader2 className="w-6 h-6 animate-spin mx-auto text-blue-400 mb-2" />
          <div>Loading delivery register...</div>
        </div>
      ) : deliveries.length === 0 ? (
        <div className="p-12 text-center rounded-2xl bg-slate-900/60 border border-slate-800 text-slate-400 text-xs space-y-2">
          <Truck className="w-8 h-8 mx-auto text-blue-400/60" />
          <div className="font-bold text-white text-sm">No Deliveries Logged</div>
          <div>Log incoming packages, couriers, and supply vehicles here.</div>
        </div>
      ) : (
        <div className="space-y-3">
          {deliveries.map((d) => {
            const isDelivered = d.deliveryStatus === "delivered" || d.status === "checked_out";
            return (
              <div
                key={d.visitId}
                className="p-4 rounded-2xl bg-slate-900/80 border border-slate-800 hover:border-slate-700 shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs"
              >
                <div className="flex items-center gap-3">
                  <div className="p-2.5 rounded-xl bg-blue-500/10 border border-blue-500/30 text-blue-400">
                    <Truck className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="font-bold text-white text-sm flex items-center gap-2 flex-wrap">
                      <span>{d.company || "Courier"}</span>
                      <span className="font-mono text-slate-400 text-xs font-normal">
                        • {d.specialInstructions || d.passNumber}
                      </span>
                    </div>
                    <div className="text-slate-400 mt-0.5">
                      Courier Agent: <strong className="text-slate-200">{d.name}</strong> ({d.mobile})
                      {d.vehicleReg ? ` · Vehicle: ${d.vehicleReg}` : ""}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-3 flex-wrap">
                  <div>
                    <span className="text-slate-500">Recipient:</span>
                    <div className="text-slate-200 font-semibold">
                      {d.hostName} ({d.floor || "Lobby"})
                    </div>
                  </div>

                  <span
                    className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase ${
                      isDelivered
                        ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
                        : "bg-amber-500/20 text-amber-300 border border-amber-500/30"
                    }`}
                  >
                    {isDelivered ? "Delivered & Signed" : "Waiting at Lobby"}
                  </span>

                  {!isDelivered && (
                    <button
                      type="button"
                      onClick={() => handleMarkDelivered(d.visitId)}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-slate-950 font-bold text-xs"
                    >
                      Mark Delivered
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between pb-2 border-b border-slate-800">
              <h3 className="text-base font-black text-white">Log Incoming Courier / Parcel</h3>
              <button type="button" onClick={() => setModalOpen(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            {errorMsg && (
              <div className="p-2.5 rounded-xl bg-rose-950/70 border border-rose-500/40 text-rose-200 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}
            <form onSubmit={handleLogDelivery} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-slate-300 font-semibold block mb-1">Agent Name *</label>
                  <input
                    required
                    value={form.agentName}
                    onChange={(e) => setForm({ ...form, agentName: e.target.value })}
                    placeholder="e.g. Sanjay Yadav"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="text-slate-300 font-semibold block mb-1">Courier Company *</label>
                  <input
                    required
                    value={form.service}
                    onChange={(e) => setForm({ ...form, service: e.target.value })}
                    placeholder="e.g. BlueDart / Amazon"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-slate-300 font-semibold block mb-1">Mobile *</label>
                  <input
                    required
                    value={form.mobile}
                    onChange={(e) => setForm({ ...form, mobile: e.target.value })}
                    placeholder="+91 98..."
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="text-slate-300 font-semibold block mb-1">AWB / Package Ref</label>
                  <input
                    value={form.trackingRef}
                    onChange={(e) => setForm({ ...form, trackingRef: e.target.value })}
                    placeholder="e.g. BD-8849201"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-slate-300 font-semibold block mb-1">Recipient / Host *</label>
                  <input
                    required
                    value={form.recipient}
                    onChange={(e) => setForm({ ...form, recipient: e.target.value })}
                    placeholder="e.g. Priya Sharma"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="text-slate-300 font-semibold block mb-1">Vehicle Reg (Optional)</label>
                  <input
                    value={form.vehicleReg}
                    onChange={(e) => setForm({ ...form, vehicleReg: e.target.value })}
                    placeholder="e.g. MH 02 AB 1122"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white uppercase"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-black"
              >
                {submitting ? "Logging..." : "Log Delivery & Notify Recipient"}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
