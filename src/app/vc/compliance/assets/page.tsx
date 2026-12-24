"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import { Wrench, Plus, RefreshCw, Loader2, X, CheckCircle2, AlertCircle } from "lucide-react";

export default function AssetCompliancePage() {
  const [assets, setAssets] = useState<any[]>([]);
  const [properties, setProperties] = useState<any[]>([]);
  const [selectedPropertyId, setSelectedPropertyId] = useState("");
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [notice, setNotice] = useState("");

  const [name, setName] = useState("");
  const [category, setCategory] = useState("Vertical Transport (Lift)");
  const [authority, setAuthority] = useState("");
  const [nextDueDate, setNextDueDate] = useState(
    new Date(Date.now() + 180 * 24 * 60 * 60 * 1000).toISOString().split("T")[0]
  );

  const loadAssets = async () => {
    setLoading(true);
    try {
      const headers = getClientAuthHeaders();
      const [pRes, propRes] = await Promise.all([
        fetch("/api/cm/portfolio", { headers }),
        fetch("/api/cm/properties", { headers }),
      ]);
      const pJson = await pRes.json();
      const propJson = await propRes.json();
      if (pJson.success && pJson.data?.assets) setAssets(pJson.data.assets);
      if (propJson.success && Array.isArray(propJson.data)) {
        setProperties(propJson.data);
        if (propJson.data.length > 0 && !selectedPropertyId) setSelectedPropertyId(propJson.data[0].id);
      }
    } catch {}
    setLoading(false);
  };

  useEffect(() => {
    loadAssets();
  }, []);

  const handleAddAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setErrorMsg("");
    try {
      const res = await fetch("/api/cm/portfolio", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          entityType: "asset",
          propertyId: selectedPropertyId || undefined,
          name,
          category,
          authority,
          nextDueDate,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setErrorMsg(json.message || "Failed to register asset");
        return;
      }
      setModalOpen(false);
      setName("");
      setAuthority("");
      setNotice(json.message);
      await loadAssets();
      setTimeout(() => setNotice(""), 4500);
    } catch {
      setErrorMsg("Network error saving asset");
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
            <span className="text-[#0D7B6C] font-bold">Asset Compliance</span>
          </div>
          <h1 className="text-2xl font-black text-slate-900 mt-1">Critical Engineering Asset Certifications</h1>
          <p className="text-xs text-slate-500">
            Lifecycle certification tracking for elevators, DG sets, chillers, pressure vessels, and fire systems.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button type="button" onClick={loadAssets} className="p-2 rounded-xl bg-white border border-slate-200 text-slate-700 hover:text-slate-900 cursor-pointer">
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          </button>
          <button type="button" onClick={() => { setErrorMsg(""); setModalOpen(true); }} className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer">
            <Plus className="w-4 h-4" />
            <span>Register Asset</span>
          </button>
        </div>
      </div>

      {loading && assets.length === 0 ? (
        <div className="p-12 text-center text-slate-500">
          <Loader2 className="w-6 h-6 animate-spin mx-auto text-[#0D7B6C] mb-2" />
          <div>Loading asset certifications...</div>
        </div>
      ) : assets.length === 0 ? (
        <div className="p-12 text-center text-slate-500 bg-white rounded-3xl border border-slate-200 text-xs">
          <Wrench className="w-8 h-8 mx-auto text-slate-600 mb-2 opacity-50" />
          <div>No engineering assets registered yet. Click &quot;Register Asset&quot; to add lifts, DG sets, or fire pumps.</div>
        </div>
      ) : (
        <div className="space-y-3">
          {assets.map((a) => (
            <div key={a.id} className="p-5 rounded-2xl bg-white border border-slate-200 hover:border-slate-200 shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
              <div className="space-y-1">
                <div className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                  <span>{a.name}</span>
                  <span className="font-mono text-xs text-[#0D7B6C] font-normal">({a.code})</span>
                </div>
                <div className="text-slate-500">
                  {a.propertyName} · <strong className="text-slate-800">{a.statutoryCertificate}</strong> {a.authority ? `· ${a.authority}` : ""}
                </div>
              </div>

              <div className="flex items-center gap-4">
                <div className="text-right">
                  <span className="text-slate-700 font-mono font-medium">{a.nextInspectionDue || "Ongoing"}</span>
                  <div className="text-[10px] text-slate-500">Next Inspection / Expiry</div>
                </div>
                <span className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase ${
                  a.status === "overdue" || a.status === "critical_overdue"
                    ? "bg-rose-500/20 text-rose-600 border border-rose-500/30"
                    : a.status === "due_soon"
                    ? "bg-amber-500/20 text-amber-800 border border-amber-500/30"
                    : "bg-emerald-500/20 text-[#0D7B6C] border border-emerald-500/30"
                }`}>
                  {String(a.status).replace("_", " ")}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 max-w-md w-full shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-200">
              <h3 className="text-base font-extrabold text-slate-900">Register Compliance Asset</h3>
              <button type="button" onClick={() => setModalOpen(false)} className="text-slate-500 hover:text-slate-900"><X className="w-5 h-5" /></button>
            </div>
            {errorMsg && (
              <div className="p-3 bg-rose-50 border border-rose-500/40 rounded-xl text-rose-800 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" /><span>{errorMsg}</span>
              </div>
            )}
            <form onSubmit={handleAddAsset} className="space-y-3 text-xs">
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Property *</label>
                <select required value={selectedPropertyId} onChange={(e) => setSelectedPropertyId(e.target.value)} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900">
                  {properties.length === 0 ? <option value="">Add a property in Compliance Master first</option> : properties.map((p) => <option key={p.id} value={p.id}>{p.propertyName}</option>)}
                </select>
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Asset Name *</label>
                <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Passenger Elevator Bank A" className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Asset Category</label>
                  <input value={category} onChange={(e) => setCategory(e.target.value)} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900" />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Next Inspection / Cert Due</label>
                  <input type="date" value={nextDueDate} onChange={(e) => setNextDueDate(e.target.value)} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900" />
                </div>
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Issuing Authority / Certificate Ref</label>
                <input value={authority} onChange={(e) => setAuthority(e.target.value)} placeholder="e.g. Chief Electrical Inspectorate (Form A)" className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 font-bold">Cancel</button>
                <button type="submit" disabled={isSubmitting} className="px-4 py-2 rounded-xl bg-emerald-600 text-white font-black cursor-pointer">{isSubmitting ? "Saving..." : "Register Asset"}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
