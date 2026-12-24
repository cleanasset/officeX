"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import {
  ShieldCheck,
  Plus,
  RefreshCw,
  Loader2,
  X,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";

export default function AuditFindingsPage() {
  const [findings, setFindings] = useState<any[]>([]);
  const [properties, setProperties] = useState<any[]>([]);
  const [selectedPropertyId, setSelectedPropertyId] = useState("");
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [notice, setNotice] = useState("");

  const [auditId, setAuditId] = useState("ISO-45001-2026");
  const [severity, setSeverity] = useState("high");
  const [finding, setFinding] = useState("");
  const [clauseReference, setClauseReference] = useState("");
  const [dueDate, setDueDate] = useState(
    new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString().split("T")[0]
  );

  const loadFindings = async () => {
    setLoading(true);
    try {
      const headers = getClientAuthHeaders();
      const [audRes, propRes] = await Promise.all([
        fetch("/api/cm/audit", { headers }),
        fetch("/api/cm/properties", { headers }),
      ]);
      const audJson = await audRes.json();
      const propJson = await propRes.json();
      if (audJson.success && Array.isArray(audJson.data)) setFindings(audJson.data);
      if (propJson.success && Array.isArray(propJson.data)) {
        setProperties(propJson.data);
        if (propJson.data.length > 0 && !selectedPropertyId) setSelectedPropertyId(propJson.data[0].id);
      }
    } catch {}
    setLoading(false);
  };

  useEffect(() => {
    loadFindings();
  }, []);

  const handleCreateFinding = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setErrorMsg("");
    try {
      const res = await fetch("/api/cm/audit", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          propertyId: selectedPropertyId || undefined,
          auditId,
          severity,
          finding,
          clauseReference,
          dueDate,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setErrorMsg(json.message || "Failed to log finding");
        return;
      }
      setModalOpen(false);
      setFinding("");
      setClauseReference("");
      setNotice(json.message);
      await loadFindings();
      setTimeout(() => setNotice(""), 4500);
    } catch {
      setErrorMsg("Network error logging finding");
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
            <span className="text-[#0D7B6C] font-bold">Audit Findings</span>
          </div>
          <h1 className="text-2xl font-black text-slate-900 mt-1">Audit Findings &amp; Non-Conformances</h1>
          <p className="text-xs text-slate-500">
            Track non-conformances from statutory, client &amp; ISO audits with linked CAPA remediation.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadFindings}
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
            <span>Log Audit Finding</span>
          </button>
        </div>
      </div>

      {loading && findings.length === 0 ? (
        <div className="p-12 text-center text-slate-500">
          <Loader2 className="w-6 h-6 animate-spin mx-auto text-[#0D7B6C] mb-2" />
          <div>Loading audit findings...</div>
        </div>
      ) : findings.length === 0 ? (
        <div className="p-12 text-center text-slate-500 bg-white rounded-3xl border border-slate-200 text-xs">
          <ShieldCheck className="w-8 h-8 mx-auto text-slate-600 mb-2 opacity-50" />
          <div>No audit findings logged. Click &quot;Log Audit Finding&quot; when non-conformances occur.</div>
        </div>
      ) : (
        <div className="space-y-4">
          {findings.map((f) => (
            <div
              key={f.id}
              className="p-5 rounded-2xl bg-white border border-slate-200 hover:border-slate-200 shadow-xl space-y-3"
            >
              <div className="flex items-start justify-between">
                <div>
                  <span
                    className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded ${
                      f.severity === "critical"
                        ? "bg-rose-500/20 text-rose-600 border border-rose-500/30"
                        : "bg-amber-500/20 text-amber-800 border border-amber-500/30"
                    }`}
                  >
                    {f.severity} Non-Conformance
                  </span>
                  <div className="text-base font-extrabold text-slate-900 mt-1.5">{f.finding}</div>
                  <div className="text-xs text-slate-500">
                    Audit: {f.auditId} · {f.propertyName || "Facility"} {f.clauseReference ? `· Clause ${f.clauseReference}` : ""}
                  </div>
                </div>

                <span
                  className={`text-[10px] font-bold px-2.5 py-0.5 rounded uppercase ${
                    f.closureStatus === "closed" || f.capaStatus === "closed"
                      ? "bg-emerald-500/20 text-[#0D7B6C]"
                      : "bg-amber-500/20 text-amber-800 border border-amber-500/30"
                  }`}
                >
                  {f.capaStatus === "closed" ? "closed" : f.closureStatus}
                </span>
              </div>

              <div className="flex items-center justify-between text-xs text-slate-500 pt-2 border-t border-slate-200">
                <span>Owner: <strong className="text-slate-800">{f.ownerName}</strong> · Due: {f.dueDate || "—"}</span>
                <Link href="/vc/compliance/capa" className="text-[#0D7B6C] font-semibold hover:underline">
                  Manage Linked CAPA →
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 max-w-md w-full shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-200">
              <h3 className="text-base font-extrabold text-slate-900">Log Audit Non-Conformance</h3>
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
            <form onSubmit={handleCreateFinding} className="space-y-3 text-xs">
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Property</label>
                <select
                  value={selectedPropertyId}
                  onChange={(e) => setSelectedPropertyId(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                >
                  {properties.length === 0 ? (
                    <option value="">Organization Facility</option>
                  ) : (
                    properties.map((p) => (
                      <option key={p.id} value={p.id}>{p.propertyName}</option>
                    ))
                  )}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Audit Reference *</label>
                  <input
                    required
                    value={auditId}
                    onChange={(e) => setAuditId(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                  />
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
                    <option value="high">High</option>
                    <option value="critical">Critical</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Finding Description *</label>
                <textarea
                  required
                  rows={3}
                  value={finding}
                  onChange={(e) => setFinding(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Clause / Standard Ref</label>
                  <input
                    value={clauseReference}
                    onChange={(e) => setClauseReference(e.target.value)}
                    placeholder="e.g. NBC Part IV Cl. 4.2"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Target Closure Date</label>
                  <input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 font-bold">
                  Cancel
                </button>
                <button type="submit" disabled={isSubmitting} className="px-4 py-2 rounded-xl bg-emerald-600 text-white font-black cursor-pointer">
                  {isSubmitting ? "Saving..." : "Save Finding & CAPA"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
