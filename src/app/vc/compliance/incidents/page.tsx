"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import {
  AlertTriangle,
  Plus,
  RefreshCw,
  Loader2,
  X,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";

export default function IncidentsRegisterPage() {
  const [incidents, setIncidents] = useState<any[]>([]);
  const [properties, setProperties] = useState<any[]>([]);
  const [selectedPropertyId, setSelectedPropertyId] = useState("");
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [notice, setNotice] = useState("");

  const [incidentType, setIncidentType] = useState("safety");
  const [severity, setSeverity] = useState("medium");
  const [location, setLocation] = useState("");
  const [description, setDescription] = useState("");
  const [immediateAction, setImmediateAction] = useState("");

  const loadIncidents = async () => {
    setLoading(true);
    try {
      const headers = getClientAuthHeaders();
      const [incRes, propRes] = await Promise.all([
        fetch("/api/cm/incidents", { headers }),
        fetch("/api/cm/properties", { headers }),
      ]);
      const incJson = await incRes.json();
      const propJson = await propRes.json();
      if (incJson.success && Array.isArray(incJson.data)) setIncidents(incJson.data);
      if (propJson.success && Array.isArray(propJson.data)) {
        setProperties(propJson.data);
        if (propJson.data.length > 0 && !selectedPropertyId) setSelectedPropertyId(propJson.data[0].id);
      }
    } catch {}
    setLoading(false);
  };

  useEffect(() => {
    loadIncidents();
  }, []);

  const handleReportIncident = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setErrorMsg("");
    try {
      const res = await fetch("/api/cm/incidents", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          propertyId: selectedPropertyId || undefined,
          incidentType,
          severity,
          location,
          description,
          immediateAction,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setErrorMsg(json.message || "Failed to log incident");
        return;
      }
      setModalOpen(false);
      setLocation("");
      setDescription("");
      setImmediateAction("");
      setNotice(json.message || "Incident recorded.");
      await loadIncidents();
      setTimeout(() => setNotice(""), 4500);
    } catch {
      setErrorMsg("Network error reporting incident");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUpdateStatus = async (id: string, status: string) => {
    try {
      const res = await fetch("/api/cm/incidents", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({ id, status }),
      });
      if (res.ok) await loadIncidents();
    } catch {}
  };

  return (
    <div className="space-y-6 animate-fadeIn">
      {notice && (
        <div className="fixed top-20 right-6 z-50 p-4 rounded-2xl bg-emerald-50 border border-emerald-500/40 text-emerald-800 text-xs font-semibold shadow-2xl flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-[#0D7B6C]" />
          <span>{notice}</span>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Link href="/vc/compliance" className="hover:text-[#0D7B6C]">Dashboard</Link>
            <span>/</span>
            <span className="text-rose-600 font-bold">Incident Register</span>
          </div>
          <h1 className="text-2xl font-black text-slate-900 mt-1">Safety &amp; Operational Incidents</h1>
          <p className="text-xs text-slate-500">
            Log EHS incidents, immediate containment, and auto-linked Corrective Actions (CAPA).
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadIncidents}
            className="p-2 rounded-xl bg-white border border-slate-200 text-slate-700 hover:text-slate-900 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          </button>
          <button
            type="button"
            onClick={() => { setErrorMsg(""); setModalOpen(true); }}
            className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs flex items-center gap-1.5 shadow-md cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Report Incident</span>
          </button>
        </div>
      </div>

      {loading && incidents.length === 0 ? (
        <div className="p-12 text-center text-slate-500">
          <Loader2 className="w-6 h-6 animate-spin mx-auto text-rose-600 mb-2" />
          <div>Loading incidents register...</div>
        </div>
      ) : incidents.length === 0 ? (
        <div className="p-12 text-center text-slate-500 bg-white rounded-3xl border border-slate-200 text-xs">
          <AlertTriangle className="w-8 h-8 mx-auto text-slate-600 mb-2 opacity-50" />
          <div>No safety or operational incidents logged.</div>
        </div>
      ) : (
        <div className="space-y-4">
          {incidents.map((inc) => (
            <div
              key={inc.id}
              className="p-5 rounded-2xl bg-white border border-slate-200 hover:border-slate-200 shadow-xl space-y-3"
            >
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-3">
                  <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-600">
                    <AlertTriangle className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-base font-extrabold text-slate-900 flex items-center gap-2 capitalize">
                      <span>{String(inc.incidentType).replace("_", " ")}</span>
                      <span className="text-[10px] uppercase px-2 py-0.5 rounded bg-rose-500/20 text-rose-700 border border-rose-500/30">
                        {inc.severity}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {inc.propertyName || "Property"} · Location: <strong className="text-slate-800">{inc.location}</strong> · Reported by {inc.reportedBy}
                    </div>
                  </div>
                </div>

                <span
                  className={`text-[10px] font-bold px-2.5 py-0.5 rounded uppercase ${
                    inc.status === "closed" || inc.status === "resolved"
                      ? "bg-emerald-500/20 text-[#0D7B6C] border border-emerald-500/30"
                      : "bg-amber-500/20 text-amber-800 border border-amber-500/30"
                  }`}
                >
                  {inc.status}
                </span>
              </div>

              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-xs space-y-1">
                <div className="text-slate-700">{inc.description}</div>
                {inc.immediateAction && (
                  <div className="text-[#0D7B6C] text-[11px] font-medium pt-1">
                    Immediate Action: {inc.immediateAction}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between text-xs pt-1">
                <div className="text-slate-500">
                  {inc.capaId ? (
                    <Link href="/vc/compliance/capa" className="text-[#0D7B6C] hover:underline font-semibold">
                      View Linked CAPA Action →
                    </Link>
                  ) : (
                    <span>Occurred: {new Date(inc.occurredAt).toLocaleString()}</span>
                  )}
                </div>
                {inc.status !== "closed" && (
                  <div className="flex gap-2">
                    {inc.status === "reported" && (
                      <button
                        type="button"
                        onClick={() => handleUpdateStatus(inc.id, "investigating")}
                        className="px-2.5 py-1 rounded-lg bg-slate-100 text-amber-800 font-bold cursor-pointer"
                      >
                        Investigate
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleUpdateStatus(inc.id, "closed")}
                      className="px-2.5 py-1 rounded-lg bg-emerald-600/20 text-emerald-700 border border-emerald-500/30 font-bold cursor-pointer"
                    >
                      Close Incident
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 max-w-md w-full shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-200">
              <h3 className="text-base font-extrabold text-slate-900">Report Safety / Facility Incident</h3>
              <button type="button" onClick={() => setModalOpen(false)} className="text-slate-500 hover:text-slate-900">
                <X className="w-5 h-5" />
              </button>
            </div>
            {errorMsg && (
              <div className="p-3 bg-rose-50 border border-rose-500/40 rounded-xl text-rose-800 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}
            <form onSubmit={handleReportIncident} className="space-y-3 text-xs">
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Property *</label>
                <select
                  required
                  value={selectedPropertyId}
                  onChange={(e) => setSelectedPropertyId(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                >
                  {properties.length === 0 ? (
                    <option value="">No property yet — add one in Compliance Master first</option>
                  ) : (
                    properties.map((p) => (
                      <option key={p.id} value={p.id}>{p.propertyName}</option>
                    ))
                  )}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Incident Type</label>
                  <select
                    value={incidentType}
                    onChange={(e) => setIncidentType(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                  >
                    <option value="safety">Safety Hazard / Near Miss</option>
                    <option value="fire_alarm">Fire / Smoke Alarm</option>
                    <option value="security_breach">Security Breach</option>
                    <option value="water_leak">Water Leak / Flooding</option>
                    <option value="power_outage">Power Outage / Arc</option>
                    <option value="medical">Medical Emergency</option>
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Severity</label>
                  <select
                    value={severity}
                    onChange={(e) => setSeverity(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High (Auto CAPA)</option>
                    <option value="critical">Critical (Escalate + CAPA)</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Exact Location / Floor *</label>
                <input
                  required
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="e.g. Basement 1 DG Panel Room"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Description *</label>
                <textarea
                  required
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Immediate Containment Action</label>
                <input
                  value={immediateAction}
                  onChange={(e) => setImmediateAction(e.target.value)}
                  placeholder="Optional action taken at site"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 font-bold">
                  Cancel
                </button>
                <button type="submit" disabled={isSubmitting} className="px-4 py-2 rounded-xl bg-rose-600 text-white font-black cursor-pointer">
                  {isSubmitting ? "Submitting..." : "Log Incident"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
