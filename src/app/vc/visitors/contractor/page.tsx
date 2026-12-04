"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import {
  HardHat,
  Wrench,
  CheckCircle2,
  AlertTriangle,
  Plus,
  RefreshCw,
  Loader2,
  X,
  UserCheck,
  LogOut,
} from "lucide-react";

export default function ContractorRegisterPage() {
  const [contractors, setContractors] = useState<any[]>([]);
  const [permits, setPermits] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<{ text: string; type: "success" | "error" } | null>(null);

  const [form, setForm] = useState({
    name: "",
    company: "",
    mobile: "",
    hostName: "",
    floor: "Service Core",
    purpose: "",
  });

  const loadData = async () => {
    setLoading(true);
    try {
      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
      const [visRes, permRes] = await Promise.all([
        fetch(`/api/vc/visitors?visitorType=contractor${org ? `&orgId=${encodeURIComponent(org)}` : ""}`, {
          headers: getClientAuthHeaders(),
        }),
        fetch(`/api/cm/permits`, { headers: getClientAuthHeaders() }),
      ]);
      const visJson = await visRes.json();
      const permJson = await permRes.json().catch(() => ({}));
      if (visJson.success && Array.isArray(visJson.data)) {
        setContractors(visJson.data);
      }
      if (permJson.success && Array.isArray(permJson.data)) {
        setPermits(permJson.data);
      }
    } catch (err) {
      console.error("Failed to load contractors:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const findLinkedPermit = (c: any) => {
    const company = (c.company || "").toLowerCase();
    const name = (c.name || "").toLowerCase();
    return permits.find((p) => {
      const pn = (p.contractorName || "").toLowerCase();
      return (company && pn.includes(company)) || (name && pn.includes(name));
    });
  };

  const handleRegisterContractor = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setNotice(null);
    try {
      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
      const res = await fetch("/api/vc/visitors", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          orgId: org || undefined,
          name: form.name,
          company: form.company,
          mobile: form.mobile,
          visitorType: "contractor",
          hostName: form.hostName || "Facility Supervisor",
          floor: form.floor,
          zoneId: "Service Core",
          purpose: form.purpose || "Technical Maintenance",
          riskLevel: "medium",
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setNotice({ text: json.message || "Failed to register contractor", type: "error" });
        return;
      }
      setNotice({ text: `Contractor pass ${json.data.passNumber} created.`, type: "success" });
      setModalOpen(false);
      setForm({ name: "", company: "", mobile: "", hostName: "", floor: "Service Core", purpose: "" });
      await loadData();
    } catch {
      setNotice({ text: "Network error registering contractor", type: "error" });
    } finally {
      setSubmitting(false);
    }
  };

  const handleGateAction = async (visitId: string, action: "check-in" | "checkout") => {
    setNotice(null);
    try {
      const res = await fetch(`/api/vc/visitors/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({ visitId, accessPoint: "Service Gate #1" }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setNotice({ text: json.message || `Failed to ${action}`, type: "error" });
        return;
      }
      setNotice({ text: json.message, type: "success" });
      await loadData();
    } catch {
      setNotice({ text: `Network error during ${action}`, type: "error" });
    }
  };

  return (
    <div className="space-y-6 animate-fadeIn">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-800">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Link href="/vc/dashboard" className="hover:text-blue-400">Dashboard</Link>
            <span>/</span>
            <span className="text-amber-400 font-bold">Contractor &amp; Vendor Register</span>
          </div>
          <h1 className="text-2xl font-black text-white mt-1">Contractor Work Log &amp; PTW Linkage</h1>
          <p className="text-xs text-slate-400">
            Track external technicians and enforce active Permit-to-Work before turnstile admission.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadData}
            className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:text-white"
            title="Refresh"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          </button>
          <Link
            href="/vc/compliance/permits"
            className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-bold text-xs flex items-center gap-1.5"
          >
            <Wrench className="w-4 h-4 text-amber-400" />
            <span>Manage Permits ({permits.length})</span>
          </Link>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-slate-950 font-bold text-xs flex items-center gap-1.5 shadow-md shadow-amber-600/30"
          >
            <Plus className="w-4 h-4" />
            <span>Register Contractor</span>
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`p-3.5 rounded-2xl text-xs font-semibold border flex items-center gap-2 ${
            notice.type === "error"
              ? "bg-rose-950/70 border-rose-500/40 text-rose-200"
              : "bg-emerald-950/70 border-emerald-500/40 text-emerald-200"
          }`}
        >
          {notice.type === "error" ? <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" /> : <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />}
          <span>{notice.text}</span>
        </div>
      )}

      {loading && contractors.length === 0 ? (
        <div className="p-12 text-center text-slate-500">
          <Loader2 className="w-6 h-6 animate-spin mx-auto text-amber-400 mb-2" />
          <div>Loading contractor visits from database...</div>
        </div>
      ) : contractors.length === 0 ? (
        <div className="p-12 text-center rounded-2xl bg-slate-900/60 border border-slate-800 text-slate-400 text-xs space-y-2">
          <HardHat className="w-8 h-8 mx-auto text-amber-400/60" />
          <div className="font-bold text-white text-sm">No Contractor Visits Registered</div>
          <div>Click &ldquo;Register Contractor&rdquo; to issue a contractor pass linked to your Work Permits.</div>
        </div>
      ) : (
        <div className="space-y-4">
          {contractors.map((c) => {
            const linkedPermit = findLinkedPermit(c);
            const permitValid =
              linkedPermit &&
              (linkedPermit.status === "approved" || linkedPermit.status === "active") &&
              new Date(linkedPermit.validTo) > new Date();

            return (
              <div
                key={c.visitId}
                className="p-5 rounded-2xl bg-slate-900/80 border border-slate-800 hover:border-slate-700 shadow-xl space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-400">
                      <HardHat className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="text-base font-extrabold text-white flex items-center gap-2 flex-wrap">
                        <span>{c.name}</span>
                        <span className="text-[10px] bg-amber-500/20 text-amber-300 font-mono font-bold px-2 py-0.5 rounded">
                          {c.company || "Independent Contractor"}
                        </span>
                        <span className="text-[10px] font-mono text-blue-400">{c.passNumber}</span>
                      </div>
                      <div className="text-xs text-slate-400 mt-0.5">
                        Zone: <strong className="text-slate-200">{c.floor || "Service Core"}</strong> • Purpose: {c.purpose}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-[10px] bg-slate-800 text-slate-200 border border-slate-700 font-bold px-2.5 py-1 rounded uppercase">
                      {c.status?.replace("_", " ")}
                    </span>
                    {c.status === "scheduled" && (
                      <button
                        type="button"
                        onClick={() => handleGateAction(c.visitId, "check-in")}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-slate-950 font-bold text-xs flex items-center gap-1"
                      >
                        <UserCheck className="w-3.5 h-3.5" />
                        <span>Gate Check-In</span>
                      </button>
                    )}
                    {(c.status === "checked_in" || c.status === "overstay") && (
                      <button
                        type="button"
                        onClick={() => handleGateAction(c.visitId, "checkout")}
                        className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs flex items-center gap-1"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        <span>Check Out</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs bg-slate-950 p-3.5 rounded-xl border border-slate-800/80">
                  <div>
                    <span className="text-slate-500">Linked Work Permit:</span>
                    <div className={permitValid ? "text-emerald-400 font-semibold" : "text-rose-400 font-semibold"}>
                      {linkedPermit
                        ? `${linkedPermit.permitNumber} (${linkedPermit.permitType?.replace("_", " ")})`
                        : "No Active PTW Found (Gate Blocked)"}
                    </div>
                  </div>
                  <div>
                    <span className="text-slate-500">Site Supervisor / Host:</span>
                    <div className="text-slate-200 font-medium">{c.hostName || "Facility Lead"}</div>
                  </div>
                  <div>
                    <span className="text-slate-500">Gate Clearance:</span>
                    <div className={`font-bold flex items-center gap-1 ${permitValid ? "text-emerald-400" : "text-amber-400"}`}>
                      {permitValid ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
                      <span>{permitValid ? "PTW Verified" : "Requires Approved PTW"}</span>
                    </div>
                  </div>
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
              <h3 className="text-base font-black text-white">Register Contractor / Vendor Visit</h3>
              <button type="button" onClick={() => setModalOpen(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleRegisterContractor} className="space-y-3 text-xs">
              <div>
                <label className="text-slate-300 font-semibold block mb-1">Technician Name *</label>
                <input
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="e.g. Ramesh Kumar"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white"
                />
              </div>
              <div>
                <label className="text-slate-300 font-semibold block mb-1">Vendor / Contractor Company *</label>
                <input
                  required
                  value={form.company}
                  onChange={(e) => setForm({ ...form, company: e.target.value })}
                  placeholder="Must match PTW contractor name e.g. Otis Elevator"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white"
                />
              </div>
              <div>
                <label className="text-slate-300 font-semibold block mb-1">Mobile *</label>
                <input
                  required
                  value={form.mobile}
                  onChange={(e) => setForm({ ...form, mobile: e.target.value })}
                  placeholder="+91 98111 22334"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-slate-300 font-semibold block mb-1">Supervisor / Host</label>
                  <input
                    value={form.hostName}
                    onChange={(e) => setForm({ ...form, hostName: e.target.value })}
                    placeholder="FM Lead"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="text-slate-300 font-semibold block mb-1">Work Zone</label>
                  <input
                    value={form.floor}
                    onChange={(e) => setForm({ ...form, floor: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white"
                  />
                </div>
              </div>
              <div>
                <label className="text-slate-300 font-semibold block mb-1">Task / Work Order Ref</label>
                <input
                  value={form.purpose}
                  onChange={(e) => setForm({ ...form, purpose: e.target.value })}
                  placeholder="e.g. Chiller servicing / WO-2026-14"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white"
                />
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-slate-950 font-black"
              >
                {submitting ? "Saving..." : "Register Contractor Pass"}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
