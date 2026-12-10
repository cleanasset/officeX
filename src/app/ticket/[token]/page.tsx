"use client";

import React, { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { AlertTriangle, CheckCircle2, Clock, MapPin, QrCode, Search, Wrench } from "lucide-react";

export default function PublicQrTicketPage() {
  const params = useParams();
  const token = String(params?.token || "");

  const [zone, setZone] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [notFoundError, setNotFoundError] = useState("");

  const [form, setForm] = useState({
    category: "HVAC",
    priority: "Medium",
    title: "",
    description: "",
    requesterName: "",
    requesterEmail: "",
    requesterPhone: "",
  });
  const [submitting, setSubmitting] = useState(false);
  const [createdTicket, setCreatedTicket] = useState<any>(null);
  const [submitError, setSubmitError] = useState("");

  const [trackCode, setTrackCode] = useState("");
  const [tracked, setTracked] = useState<any>(null);

  useEffect(() => {
    async function loadZone() {
      try {
        setLoading(true);
        const res = await fetch(`/api/public/helpdesk/${encodeURIComponent(token)}`, {
          cache: "no-store",
        });
        const json = await res.json();
        if (!res.ok || !json.success) {
          setNotFoundError(json.error || "Invalid QR dispatch sticker");
          return;
        }
        setZone(json.zone);
        if (json.zone?.defaultCategory) {
          setForm((p) => ({ ...p, category: json.zone.defaultCategory }));
        }
      } catch {
        setNotFoundError("Could not load QR Helpdesk point");
      } finally {
        setLoading(false);
      }
    }
    if (token) loadZone();
  }, [token]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setSubmitError("");
    try {
      const res = await fetch(`/api/public/helpdesk/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setSubmitError(json.error || "Failed to log ticket");
        return;
      }
      setCreatedTicket(json.ticket);
      setTrackCode(json.ticket.ticketCode);
      setTracked(json.ticket);
    } catch {
      setSubmitError("Network error while logging ticket");
    } finally {
      setSubmitting(false);
    }
  };

  const handleTrack = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trackCode.trim()) return;
    const res = await fetch(
      `/api/public/helpdesk/${encodeURIComponent(token)}?track=${encodeURIComponent(trackCode.trim())}`,
      { cache: "no-store" }
    );
    const json = await res.json();
    if (json.trackedTicket) setTracked(json.trackedTicket);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6 text-xs font-bold text-slate-500">
        Loading 10-Second QR Service Portal...
      </div>
    );
  }

  if (notFoundError || !zone) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="bg-white rounded-3xl border border-slate-200 p-8 max-w-md w-full text-center space-y-3 shadow-sm">
          <AlertTriangle size={28} className="mx-auto text-rose-600" />
          <h1 className="text-lg font-black text-slate-900">QR Dispatch Point Unavailable</h1>
          <p className="text-xs text-slate-500">{notFoundError}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 py-8 px-4 font-sans">
      <div className="max-w-lg mx-auto space-y-5">
        <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-[#0D7B6C] bg-teal-50 border border-teal-200 px-2.5 py-0.5 rounded-full">
                <QrCode size={11} /> OfficeX 10-Second Service Desk
              </span>
              <h1 className="text-xl font-black text-slate-900 mt-1.5">{zone.zoneName}</h1>
              <p className="text-xs text-slate-500 flex items-center gap-1 mt-0.5">
                <MapPin size={12} /> {zone.propertyName} · {zone.floorOrZone}
              </p>
              {zone.linkedAssetName && (
                <p className="text-[11px] font-bold text-teal-700 flex items-center gap-1 mt-1">
                  <Wrench size={12} /> Equipment: {zone.linkedAssetName}
                </p>
              )}
            </div>
          </div>

          {createdTicket ? (
            <div className="p-5 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-2 text-center">
              <CheckCircle2 size={28} className="mx-auto text-emerald-700" />
              <div className="text-xs font-bold uppercase text-emerald-700">
                Work Order Dispatched
              </div>
              <div className="text-2xl font-black font-mono text-slate-900">
                {createdTicket.ticketCode}
              </div>
              <p className="text-xs text-slate-600">
                Target Resolution: <strong>{createdTicket.slaDeadline} IST</strong> (
                {createdTicket.slaRemaining})
              </p>
              <button
                onClick={() => {
                  setCreatedTicket(null);
                  setForm((p) => ({ ...p, title: "", description: "" }));
                }}
                className="mt-2 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer"
              >
                Log Another Issue
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-3 text-xs">
              {submitError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-semibold">
                  {submitError}
                </div>
              )}

              <div>
                <label className="text-[10px] font-bold text-slate-500 uppercase block mb-1.5">
                  Issue Category
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {["HVAC", "Electrical", "Plumbing", "IT & AV", "Security", "Housekeeping"].map(
                    (cat) => (
                      <button
                        type="button"
                        key={cat}
                        onClick={() => setForm((p) => ({ ...p, category: cat }))}
                        className={`py-2 rounded-xl font-bold border cursor-pointer ${
                          form.category === cat
                            ? "bg-[#0D7B6C] text-white border-[#0D7B6C]"
                            : "bg-slate-50 text-slate-700 border-slate-200"
                        }`}
                      >
                        {cat}
                      </button>
                    )
                  )}
                </div>
              </div>

              <div>
                <label className="text-[10px] font-bold text-slate-500 uppercase block mb-1">
                  What needs attention?
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. AC blowing warm air / Projector cable faulty"
                  value={form.title}
                  onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-slate-900"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[10px] font-bold text-slate-500 uppercase block mb-1">
                    Urgency
                  </label>
                  <select
                    value={form.priority}
                    onChange={(e) => setForm((p) => ({ ...p, priority: e.target.value }))}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 font-semibold"
                  >
                    <option value="Critical">Critical (1h)</option>
                    <option value="High">High (2h)</option>
                    <option value="Medium">Medium (4h)</option>
                    <option value="Low">Low (24h)</option>
                  </select>
                </div>
                <div>
                  <label className="text-[10px] font-bold text-slate-500 uppercase block mb-1">
                    Your Name
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Full Name"
                    value={form.requesterName}
                    onChange={(e) => setForm((p) => ({ ...p, requesterName: e.target.value }))}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <input
                  type="email"
                  placeholder="Work Email (optional)"
                  value={form.requesterEmail}
                  onChange={(e) => setForm((p) => ({ ...p, requesterEmail: e.target.value }))}
                  className="px-3 py-2.5 rounded-xl border border-slate-200"
                />
                <input
                  type="tel"
                  placeholder="Phone (optional)"
                  value={form.requesterPhone}
                  onChange={(e) => setForm((p) => ({ ...p, requesterPhone: e.target.value }))}
                  className="px-3 py-2.5 rounded-xl border border-slate-200"
                />
              </div>

              <textarea
                rows={2}
                placeholder="Additional details (optional)"
                value={form.description}
                onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-200"
              />

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-3 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white font-bold cursor-pointer disabled:opacity-60"
              >
                {submitting ? "Dispatching..." : "Dispatch Facility Request"}
              </button>
            </form>
          )}
        </div>

        {/* Live Status Tracker */}
        <form
          onSubmit={handleTrack}
          className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs space-y-3 text-xs"
        >
          <div className="font-bold text-slate-800 flex items-center gap-1.5">
            <Clock size={14} className="text-[#0D7B6C]" /> Track Existing Ticket Status
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              placeholder="Enter TK code (e.g. TK-48291)"
              value={trackCode}
              onChange={(e) => setTrackCode(e.target.value)}
              className="flex-1 px-3 py-2 rounded-xl border border-slate-200 font-mono uppercase"
            />
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-slate-900 text-white font-bold flex items-center gap-1 cursor-pointer"
            >
              <Search size={13} /> Track
            </button>
          </div>
          {tracked && (
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
              <div>
                <div className="font-black text-slate-900">
                  {tracked.ticketCode} · {tracked.title}
                </div>
                <div className="text-[11px] text-slate-500">
                  SLA: {tracked.slaRemaining}
                </div>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-teal-50 text-[#0D7B6C] font-bold uppercase text-[10px]">
                {tracked.status}
              </span>
            </div>
          )}
        </form>
      </div>
    </div>
  );
}
