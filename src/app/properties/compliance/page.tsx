"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import {
  ShieldCheck,
  FileCheck,
  AlertTriangle,
  Upload,
  Calendar,
  Building2,
  CheckCircle2,
  ArrowRight,
  Clock,
  RefreshCw
} from "lucide-react";
import Sidebar from "@/components/Sidebar";
import Topbar from "@/components/Topbar";
import MobileBottomNav from "@/components/MobileBottomNav";
import { getClientAuthHeaders } from "@/lib/auth-storage";

export default function StatutoryCompliancePage() {
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<any[]>([]);
  const [health, setHealth] = useState<any>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [selectedCert, setSelectedCert] = useState<any | null>(null);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: "",
    category: "fire",
    authority: "",
    regNumber: "",
    expiryDate: "",
    property: "",
  });

  const handleCreateCert = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    try {
      setSaving(true);
      setStatusMsg(null);
      const res = await fetch("/api/compliance/certificates", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify(form),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Failed to register certificate");
      setUploadOpen(false);
      setForm({ name: "", category: "fire", authority: "", regNumber: "", expiryDate: "", property: "" });
      setStatusMsg("Certificate saved to Statutory Vault.");
      await fetchCerts();
    } catch (err: any) {
      setStatusMsg(err?.message || "Failed to save certificate");
    } finally {
      setSaving(false);
    }
  };

  const handleRenewCert = async (id: string) => {
    try {
      setSaving(true);
      const res = await fetch("/api/compliance/certificates", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({ id, action: "renew" }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success) {
        setSelectedCert(null);
        setStatusMsg("Certificate marked In Renewal.");
        await fetchCerts();
      } else {
        setStatusMsg(json.error || "Failed to renew certificate.");
      }
    } finally {
      setSaving(false);
    }
  };

  const fetchCerts = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/compliance/certificates", {
        headers: getClientAuthHeaders(),
      });
      const data = await res.json();
      if (Array.isArray(data.certificates)) {
        setItems(data.certificates);
        setHealth(data.health);
      }
    } catch (e) {
      console.error("Failed to load statutory certificates:", e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchCerts();
  }, []);

  const totalCerts = items.length;
  const expiringCount = items.filter((c) => {
    const st = String(c.status || "").toLowerCase();
    return st === "expired" || st === "expiring soon" || st === "in renewal" || st === "at_risk";
  }).length;
  const complianceScore = health?.score !== undefined ? `${health.score}%` : (totalCerts > 0 ? "100%" : "Clean");

  return (
    <div className="flex min-h-screen bg-slate-50 w-full max-w-full overflow-x-hidden font-sans text-slate-900">
      <Sidebar />

      <div className="flex-1 min-w-0 pl-0 md:pl-[260px] flex flex-col max-w-full overflow-x-hidden">
        <Topbar />

        <main className="flex-1 mt-[60px] p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto space-y-6">
          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 uppercase tracking-wider">
                <Link href="/properties" className="hover:text-slate-800">Portfolio</Link>
                <span>/</span>
                <span className="text-[#0F8B7D] font-bold">Statutory Compliance</span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight mt-1">
                Statutory Compliance &amp; NOC Master
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                Centralized registry for Fire Safety NOCs, Occupancy Certificates, Lift Inspection Licenses, and PCB Filings.
              </p>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={fetchCerts}
                className="p-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 transition cursor-pointer"
                title="Refresh Records"
              >
                <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
              </button>
              <button
                type="button"
                onClick={() => setUploadOpen(true)}
                className="px-4 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7064] text-white text-xs font-bold shadow-md shadow-teal-700/20 flex items-center gap-2 transition cursor-pointer"
              >
                <Upload size={15} />
                <span>Upload New Certificate</span>
              </button>
            </div>
          </div>

          {statusMsg && (
            <div className="p-3 rounded-xl bg-teal-50 border border-teal-200 text-xs font-bold text-teal-900">
              {statusMsg}
            </div>
          )}

          {/* Compliance Status Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-2xs">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                Statutory Health
              </span>
              <div className="text-2xl font-black text-emerald-600 mt-1 flex items-center gap-2">
                <CheckCircle2 size={24} />
                <span>{complianceScore}</span>
              </div>
              <span className="text-[10px] text-slate-500 font-bold mt-1 inline-block">
                {totalCerts} Total Mandatory NOCs Tracked
              </span>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-2xs">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                Expiring in 90 Days
              </span>
              <div className="text-2xl font-black text-amber-600 mt-1 flex items-center gap-2">
                <Clock size={24} />
                <span>{expiringCount} Renewal{expiringCount === 1 ? "" : "s"}</span>
              </div>
              <span className="text-[10px] text-amber-700 font-bold mt-1 inline-block">
                Action required before tenure lapse
              </span>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-2xs">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                Audit Trail Integrity
              </span>
              <div className="text-2xl font-black text-slate-900 mt-1 flex items-center gap-2">
                <ShieldCheck size={24} className="text-[#0F8B7D]" />
                <span>Tamper-Proof</span>
              </div>
              <span className="text-[10px] text-[#0F8B7D] font-bold mt-1 inline-block">Verified Digital Vault</span>
            </div>
          </div>

          {/* Certificates Table */}
          <div className="bg-white rounded-3xl border border-slate-200/90 overflow-hidden shadow-2xs">
            <div className="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-black text-slate-900">Registered Statutory Certificates</h3>
                <p className="text-xs text-slate-500 mt-0.5">Verified certificates required for legal leasing operations</p>
              </div>
              <span className="text-xs font-semibold text-slate-500">
                {items.length} records
              </span>
            </div>

            {items.length === 0 ? (
              <div className="py-16 text-center text-xs text-slate-500">
                <FileCheck className="mx-auto text-slate-300 mb-2" size={32} />
                <p className="font-bold text-slate-800">No statutory certificates recorded</p>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Upload municipal Occupancy Certificates, Fire NOCs, and Lift Inspector licenses above.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50/80 border-b border-slate-100 text-[10px] font-black text-slate-400 uppercase tracking-wider">
                      <th className="py-3 px-4">Certificate Name</th>
                      <th className="py-3 px-4">Issuing Authority</th>
                      <th className="py-3 px-4">Reference #</th>
                      <th className="py-3 px-4">Valid Till</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Certificate Doc</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {items.map((item) => (
                      <tr key={item.id} className="hover:bg-teal-50/30 transition">
                        <td className="py-3.5 px-4 font-black text-slate-900">
                          {item.name}
                        </td>
                        <td className="py-3.5 px-4 text-slate-700 font-medium">
                          {item.authority}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-[11px] text-slate-500">
                          {item.regNumber || item.code}
                        </td>
                        <td className="py-3.5 px-4 text-slate-800 font-semibold">
                          {item.expiry || item.expiryDate || item.validTill || "Permanent"}
                        </td>
                        <td className="py-3.5 px-4">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                              ["valid"].includes(String(item.status || "").toLowerCase())
                                ? "bg-emerald-100 text-emerald-800"
                                : ["expiring soon", "in renewal", "at_risk"].includes(String(item.status || "").toLowerCase())
                                ? "bg-amber-100 text-amber-800"
                                : "bg-rose-100 text-rose-800"
                            }`}
                          >
                            {item.status}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => setSelectedCert(item)}
                            className="text-[#0F8B7D] font-bold hover:underline inline-flex items-center gap-1 cursor-pointer"
                          >
                            <span>View Vault</span>
                            <ArrowRight size={12} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </main>
      </div>

      {uploadOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black text-slate-900">Register Statutory Certificate</h3>
              <button type="button" onClick={() => setUploadOpen(false)} className="text-slate-400 hover:text-slate-700 text-xs font-bold cursor-pointer">Close</button>
            </div>
            <form onSubmit={handleCreateCert} className="space-y-3 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">Certificate Name *</label>
                <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Fire Safety NOC (Form B)" className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Category</label>
                  <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50">
                    <option value="fire">Fire &amp; Life Safety</option>
                    <option value="structural">Occupancy / Structural</option>
                    <option value="lift">Lift &amp; Electrical</option>
                    <option value="environment">PCB / Environment</option>
                  </select>
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Expiry Date</label>
                  <input type="date" value={form.expiryDate} onChange={(e) => setForm({ ...form, expiryDate: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50" />
                </div>
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Issuing Authority</label>
                <input value={form.authority} onChange={(e) => setForm({ ...form, authority: e.target.value })} placeholder="e.g. State Fire &amp; Emergency Services" className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50" />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Registration / Reference Number</label>
                <input value={form.regNumber} onChange={(e) => setForm({ ...form, regNumber: e.target.value })} placeholder="e.g. FNOC-2026-8812" className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-mono" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setUploadOpen(false)} className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 font-bold cursor-pointer">Cancel</button>
                <button type="submit" disabled={saving} className="px-4 py-2 rounded-xl bg-[#0F8B7D] text-white font-bold cursor-pointer">{saving ? "Saving..." : "Save Certificate"}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {selectedCert && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-6 space-y-4 shadow-2xl text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black text-slate-900">{selectedCert.name}</h3>
              <button type="button" onClick={() => setSelectedCert(null)} className="text-slate-400 hover:text-slate-700 font-bold cursor-pointer">Close</button>
            </div>
            <div className="space-y-2 bg-slate-50 p-4 rounded-xl border border-slate-200">
              <div><strong className="text-slate-500">Authority:</strong> {selectedCert.authority || "—"}</div>
              <div><strong className="text-slate-500">Reference #:</strong> <span className="font-mono">{selectedCert.regNumber || selectedCert.code || "—"}</span></div>
              <div><strong className="text-slate-500">Valid Till:</strong> {selectedCert.expiryDate || selectedCert.validTill || "Permanent"}</div>
              <div><strong className="text-slate-500">Status:</strong> {selectedCert.status}</div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setSelectedCert(null)} className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 font-bold cursor-pointer">Close</button>
              <button type="button" disabled={saving} onClick={() => handleRenewCert(selectedCert.id)} className="px-4 py-2 rounded-xl bg-[#0F8B7D] text-white font-bold cursor-pointer">Initiate Renewal</button>
            </div>
          </div>
        </div>
      )}

      <MobileBottomNav />
    </div>
  );
}
