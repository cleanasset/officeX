"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import {
  Activity,
  Plus,
  RefreshCw,
  Loader2,
  X,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";

export default function RiskHeatmapPage() {
  const [risks, setRisks] = useState<any[]>([]);
  const [properties, setProperties] = useState<any[]>([]);
  const [selectedPropertyId, setSelectedPropertyId] = useState("");
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [notice, setNotice] = useState("");

  const [category, setCategory] = useState("fire_life_safety");
  const [statement, setStatement] = useState("");
  const [likelihood, setLikelihood] = useState(3);
  const [impact, setImpact] = useState(4);
  const [mitigation, setMitigation] = useState("");

  const loadRisks = async () => {
    setLoading(true);
    try {
      const headers = getClientAuthHeaders();
      const [riskRes, propRes] = await Promise.all([
        fetch("/api/cm/risks", { headers }),
        fetch("/api/cm/properties", { headers }),
      ]);
      const riskJson = await riskRes.json();
      const propJson = await propRes.json();
      if (riskJson.success && Array.isArray(riskJson.data)) setRisks(riskJson.data);
      if (propJson.success && Array.isArray(propJson.data)) {
        setProperties(propJson.data);
        if (propJson.data.length > 0 && !selectedPropertyId) setSelectedPropertyId(propJson.data[0].id);
      }
    } catch {}
    setLoading(false);
  };

  useEffect(() => {
    loadRisks();
  }, []);

  const handleCreateRisk = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setErrorMsg("");
    try {
      const res = await fetch("/api/cm/risks", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          propertyId: selectedPropertyId || undefined,
          category,
          statement,
          likelihood,
          impact,
          mitigation,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setErrorMsg(json.message || "Failed to save risk assessment");
        return;
      }
      setModalOpen(false);
      setStatement("");
      setMitigation("");
      setNotice(json.message);
      await loadRisks();
      setTimeout(() => setNotice(""), 4500);
    } catch {
      setErrorMsg("Network error saving risk");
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
            <span className="text-[#0D7B6C] font-bold">Risk Matrix</span>
          </div>
          <h1 className="text-2xl font-black text-slate-900 mt-1">Operational &amp; Compliance Risk Radar</h1>
          <p className="text-xs text-slate-500">
            Likelihood × Impact matrix evaluating statutory liabilities and facility disruption risks.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadRisks}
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
            <span>New Risk Assessment</span>
          </button>
        </div>
      </div>

      {loading && risks.length === 0 ? (
        <div className="p-12 text-center text-slate-500">
          <Loader2 className="w-6 h-6 animate-spin mx-auto text-[#0D7B6C] mb-2" />
          <div>Loading risk register...</div>
        </div>
      ) : risks.length === 0 ? (
        <div className="p-12 text-center text-slate-500 bg-white rounded-3xl border border-slate-200 text-xs">
          <Activity className="w-8 h-8 mx-auto text-slate-600 mb-2 opacity-50" />
          <div>No risks assessed yet. Click &quot;New Risk Assessment&quot; to score property risks.</div>
        </div>
      ) : (
        <div className="space-y-4">
          {risks.map((r) => (
            <div
              key={r.id}
              className="p-5 rounded-2xl bg-white border border-slate-200 hover:border-slate-200 shadow-xl space-y-3"
            >
              <div className="flex items-start justify-between">
                <div>
                  <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-blue-500/20 text-[#0D7B6C] border border-blue-500/30">
                    {String(r.category).replace(/_/g, " ")} · {r.propertyName || "Property"}
                  </span>
                  <div className="text-base font-extrabold text-slate-900 mt-1.5">{r.statement}</div>
                </div>

                <div className="text-right shrink-0">
                  <span className="text-xs text-slate-500">Inherent Score: </span>
                  <span className="font-black text-rose-600 text-base">{r.inherentScore}/25</span>
                  <div className="text-[10px] text-[#0D7B6C] font-semibold">Residual: {r.residualScore ?? r.inherentScore}/25</div>
                </div>
              </div>

              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-xs">
                <span className="text-slate-500 block mb-0.5">Control Mitigation:</span>
                <div className="text-emerald-700">{r.mitigation}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 max-w-md w-full shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-200">
              <h3 className="text-base font-extrabold text-slate-900">Add Risk Assessment</h3>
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
            <form onSubmit={handleCreateRisk} className="space-y-3 text-xs">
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
                <label className="font-semibold text-slate-700 block mb-1">Category</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                >
                  <option value="fire_life_safety">Fire &amp; Life Safety</option>
                  <option value="statutory">Statutory / Regulatory</option>
                  <option value="environmental">Environmental</option>
                  <option value="operational">Operational</option>
                  <option value="vendor">Vendor Dependency</option>
                </select>
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Risk Statement *</label>
                <textarea
                  required
                  rows={2}
                  value={statement}
                  onChange={(e) => setStatement(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Likelihood (1–5)</label>
                  <input
                    type="number"
                    min={1}
                    max={5}
                    value={likelihood}
                    onChange={(e) => setLikelihood(Math.min(5, Math.max(1, Number(e.target.value) || 1)))}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-mono"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Impact (1–5)</label>
                  <input
                    type="number"
                    min={1}
                    max={5}
                    value={impact}
                    onChange={(e) => setImpact(Math.min(5, Math.max(1, Number(e.target.value) || 1)))}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Control Mitigation Plan *</label>
                <textarea
                  required
                  rows={2}
                  value={mitigation}
                  onChange={(e) => setMitigation(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                />
              </div>
              <div className="text-[11px] text-slate-500">
                Calculated Inherent Score: <strong className="text-rose-600">{likelihood * impact} / 25</strong>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 font-bold">
                  Cancel
                </button>
                <button type="submit" disabled={isSubmitting} className="px-4 py-2 rounded-xl bg-emerald-600 text-white font-black cursor-pointer">
                  {isSubmitting ? "Saving..." : "Save Risk"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
