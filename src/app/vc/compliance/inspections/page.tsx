"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import {
  ClipboardList,
  Plus,
  RefreshCw,
  Loader2,
  X,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";

const DEFAULT_CHECKLIST = [
  { label: "Fire extinguishers charged & gauge in green", weight: 2, isCritical: true, passed: true, remarks: "" },
  { label: "Emergency exit doors unlocked & signage illuminated", weight: 2, isCritical: true, passed: true, remarks: "" },
  { label: "Electrical LT panel room clear & insulation mat intact", weight: 1, isCritical: false, passed: true, remarks: "" },
];

export default function InspectionsPage() {
  const [inspections, setInspections] = useState<any[]>([]);
  const [properties, setProperties] = useState<any[]>([]);
  const [selectedPropertyId, setSelectedPropertyId] = useState("");
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [notice, setNotice] = useState("");

  const [title, setTitle] = useState("");
  const [type, setType] = useState("fire_safety_audit");
  const [scheduledDate, setScheduledDate] = useState(new Date().toISOString().split("T")[0]);
  const [checklist, setChecklist] = useState(DEFAULT_CHECKLIST);

  const loadInspections = async () => {
    setLoading(true);
    try {
      const headers = getClientAuthHeaders();
      const [inspRes, propRes] = await Promise.all([
        fetch("/api/cm/inspections", { headers }),
        fetch("/api/cm/properties", { headers }),
      ]);
      const inspJson = await inspRes.json();
      const propJson = await propRes.json();
      if (inspJson.success && Array.isArray(inspJson.data)) setInspections(inspJson.data);
      if (propJson.success && Array.isArray(propJson.data)) {
        setProperties(propJson.data);
        if (propJson.data.length > 0 && !selectedPropertyId) setSelectedPropertyId(propJson.data[0].id);
      }
    } catch {}
    setLoading(false);
  };

  useEffect(() => {
    loadInspections();
  }, []);

  const handleSubmitInspection = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setErrorMsg("");
    try {
      const res = await fetch("/api/cm/inspections", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          propertyId: selectedPropertyId || undefined,
          title,
          type,
          scheduledDate,
          checklist,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setErrorMsg(json.message || "Failed to save inspection");
        return;
      }
      setModalOpen(false);
      setTitle("");
      setChecklist(DEFAULT_CHECKLIST);
      setNotice(json.message || "Inspection logged.");
      await loadInspections();
      setTimeout(() => setNotice(""), 4500);
    } catch {
      setErrorMsg("Network error saving inspection");
    } finally {
      setIsSubmitting(false);
    }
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
            <span className="text-[#0D7B6C] font-bold">Inspections &amp; Audits</span>
          </div>
          <h1 className="text-2xl font-black text-slate-900 mt-1">Digital Safety Inspections</h1>
          <p className="text-xs text-slate-500">
            Weighted safety checklists with automatic critical-fail override and snag CAPA generation.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadInspections}
            className="p-2 rounded-xl bg-white border border-slate-200 text-slate-700 hover:text-slate-900 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          </button>
          <button
            type="button"
            onClick={() => { setErrorMsg(""); setModalOpen(true); }}
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center gap-1.5 shadow-md cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>New Inspection Run</span>
          </button>
        </div>
      </div>

      {loading && inspections.length === 0 ? (
        <div className="p-12 text-center text-slate-500">
          <Loader2 className="w-6 h-6 animate-spin mx-auto text-[#0D7B6C] mb-2" />
          <div>Loading inspection history...</div>
        </div>
      ) : inspections.length === 0 ? (
        <div className="p-12 text-center text-slate-500 bg-white rounded-3xl border border-slate-200 text-xs">
          <ClipboardList className="w-8 h-8 mx-auto text-slate-600 mb-2 opacity-50" />
          <div>No safety inspections recorded yet. Click &quot;New Inspection Run&quot; to conduct an audit.</div>
        </div>
      ) : (
        <div className="space-y-3">
          {inspections.map((insp) => (
            <div
              key={insp.id}
              className="p-5 rounded-2xl bg-white border border-slate-200 hover:border-slate-200 shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs"
            >
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-[#0D7B6C]">
                  <ClipboardList className="w-5 h-5" />
                </div>
                <div>
                  <div className="font-bold text-slate-900 text-sm">{insp.title}</div>
                  <div className="text-slate-500 mt-0.5">
                    {insp.propertyName || "Property"} · Inspector: <strong className="text-slate-800">{insp.inspectorName || "Auditor"}</strong> · Date: {insp.scheduledDate}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-4">
                <div className="text-right">
                  <div className={`text-lg font-black ${insp.status === "failed" ? "text-rose-600" : "text-[#0D7B6C]"}`}>
                    {insp.score !== null && insp.score !== undefined ? `${insp.score}%` : "Scheduled"}
                  </div>
                  <div className="text-[10px] text-slate-500">{insp.findingsCount || 0} findings logged</div>
                </div>

                <span
                  className={`px-3 py-1 rounded-full text-[10px] font-bold uppercase ${
                    insp.status === "failed"
                      ? "bg-rose-500/20 text-rose-600 border border-rose-500/30"
                      : insp.status === "passed"
                      ? "bg-emerald-500/20 text-[#0D7B6C] border border-emerald-500/30"
                      : "bg-amber-500/20 text-amber-800 border border-amber-500/30"
                  }`}
                >
                  {insp.status}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 max-w-lg w-full shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-2 border-b border-slate-200">
              <h3 className="text-base font-extrabold text-slate-900">Conduct Weighted Safety Inspection</h3>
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
            <form onSubmit={handleSubmitInspection} className="space-y-3 text-xs">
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
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Inspection Title *</label>
                <input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Monthly Fire & Life Safety Walkthrough"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Audit Type</label>
                  <select
                    value={type}
                    onChange={(e) => setType(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                  >
                    <option value="fire_safety_audit">Fire Safety Audit</option>
                    <option value="lift_check">Lift &amp; Escalator Check</option>
                    <option value="electrical_safety">Electrical Safety (CEIG)</option>
                    <option value="hvac_air_quality">HVAC &amp; Air Quality</option>
                    <option value="structural_audit">Structural Audit</option>
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Date *</label>
                  <input
                    type="date"
                    required
                    value={scheduledDate}
                    onChange={(e) => setScheduledDate(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                  />
                </div>
              </div>

              <div className="space-y-2 pt-2">
                <div className="font-bold text-slate-700">Checklist Verification (Failed Critical Items Auto-Fail &amp; Raise CAPA)</div>
                {checklist.map((item, idx) => (
                  <div key={idx} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                    <div className="flex-1">
                      <div className="text-slate-800 font-semibold">{item.label}</div>
                      {item.isCritical && <span className="text-[10px] text-rose-600 font-bold uppercase">Critical Gate Item</span>}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const copy = [...checklist];
                        copy[idx] = { ...copy[idx], passed: !copy[idx].passed };
                        setChecklist(copy);
                      }}
                      className={`px-3 py-1 rounded-lg font-bold cursor-pointer ${
                        item.passed ? "bg-emerald-600/20 text-emerald-700 border border-emerald-500/30" : "bg-rose-600/20 text-rose-700 border border-rose-500/30"
                      }`}
                    >
                      {item.passed ? "PASS" : "FAIL"}
                    </button>
                  </div>
                ))}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 font-bold">
                  Cancel
                </button>
                <button type="submit" disabled={isSubmitting} className="px-4 py-2 rounded-xl bg-emerald-600 text-white font-black cursor-pointer">
                  {isSubmitting ? "Submitting..." : "Submit Inspection"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
