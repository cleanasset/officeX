"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import { VisitorPropertyPicker, useVisitorCoreContext } from "@/components/visitor/VisitorCoreContext";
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
  const { context: coreCtx, reload: reloadCore } = useVisitorCoreContext();
  const [selectedPropertyId, setSelectedPropertyId] = useState("ALL");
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
    supervisorName: "",
    vendorName: "",
    contractRef: "",
    workOrderRef: "",
    permitRef: "",
    permitValidTo: "",
    floor: "Service Core",
    purpose: "",
    propertyId: "",
  });

  const loadData = async (propFilter = selectedPropertyId) => {
    setLoading(true);
    try {
      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
      const params = new URLSearchParams({ visitorType: "contractor" });
      if (org) params.set("orgId", org);
      if (propFilter && propFilter !== "ALL") params.set("propertyId", propFilter);

      const [visRes, permRes] = await Promise.all([
        fetch(`/api/vc/visitors?${params.toString()}`, { headers: getClientAuthHeaders() }),
        fetch(`/api/cm/permits`, { headers: getClientAuthHeaders() }).catch(() => null),
      ]);
      const visJson = await visRes.json();
      if (visJson.success && Array.isArray(visJson.data)) {
        setContractors(visJson.data);
      }
      if (permRes && permRes.ok) {
        const permJson = await permRes.json().catch(() => ({}));
        if (permJson.success && Array.isArray(permJson.data)) {
          setPermits(permJson.data);
        }
      } else {
        setPermits([]);
      }
    } catch (err) {
      console.error("Failed to load contractors:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData(selectedPropertyId);
  }, [selectedPropertyId]);

  useEffect(() => {
    if (!form.propertyId && coreCtx.properties.length > 0) {
      setForm((f) => ({ ...f, propertyId: coreCtx.properties[0].id }));
    }
  }, [coreCtx.properties, form.propertyId]);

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
      const targetProp = coreCtx.properties.find((p) => p.id === (form.propertyId || selectedPropertyId));
      const res = await fetch("/api/vc/visitors", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          orgId: org || undefined,
          name: form.name,
          company: form.company,
          mobile: form.mobile,
          visitorType: "contractor",
          propertyId: targetProp?.id || "",
          propertyName: targetProp?.propertyName || "OfficeX Facility",
          hostName: form.hostName || form.supervisorName || "Facility Supervisor",
          supervisorName: form.supervisorName || form.hostName || undefined,
          vendorName: form.vendorName || form.company || undefined,
          contractRef: form.contractRef || undefined,
          workOrderRef: form.workOrderRef || undefined,
          permitRef: form.permitRef || undefined,
          permitValidTo: form.permitValidTo ? new Date(form.permitValidTo).toISOString() : undefined,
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
      setForm({
        name: "",
        company: "",
        mobile: "",
        hostName: "",
        supervisorName: "",
        vendorName: "",
        contractRef: "",
        workOrderRef: "",
        permitRef: "",
        permitValidTo: "",
        floor: "Service Core",
        purpose: "",
        propertyId: targetProp?.id || "",
      });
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
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Link href="/vc/dashboard" className="hover:text-[#0D7B6C]">Dashboard</Link>
            <span>/</span>
            <span className="text-amber-600 font-bold">Contractor &amp; Vendor Register</span>
          </div>
          <h1 className="text-2xl font-black text-slate-900 mt-1">Contractor Work Log &amp; PTW Linkage</h1>
          <p className="text-xs text-slate-500">
            Track external technicians and enforce active Permit-to-Work before turnstile admission.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <VisitorPropertyPicker
            properties={coreCtx.properties}
            value={selectedPropertyId}
            onChange={(id) => setSelectedPropertyId(id)}
            onPropertyAdded={() => reloadCore()}
            allowAll
            compact
          />
          <button
            type="button"
            onClick={() => loadData()}
            className="p-2 rounded-xl bg-white border border-slate-200 text-slate-700 hover:text-slate-900"
            title="Refresh"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          </button>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs flex items-center gap-1.5 shadow-sm"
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
              ? "bg-rose-50 border-rose-500/40 text-rose-800"
              : "bg-emerald-50 border-emerald-500/40 text-emerald-800"
          }`}
        >
          {notice.type === "error" ? <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" /> : <CheckCircle2 className="w-4 h-4 text-[#0D7B6C] shrink-0" />}
          <span>{notice.text}</span>
        </div>
      )}

      {loading && contractors.length === 0 ? (
        <div className="p-12 text-center text-slate-500">
          <Loader2 className="w-6 h-6 animate-spin mx-auto text-amber-600 mb-2" />
          <div>Loading contractor visits from database...</div>
        </div>
      ) : contractors.length === 0 ? (
        <div className="p-12 text-center rounded-2xl bg-white border border-slate-200 text-slate-500 text-xs space-y-2">
          <HardHat className="w-8 h-8 mx-auto text-amber-600/60" />
          <div className="font-bold text-slate-900 text-sm">No Contractor Visits Registered</div>
          <div>Click &ldquo;Register Contractor&rdquo; to issue a contractor pass linked to your Work Permits.</div>
        </div>
      ) : (
        <div className="space-y-4">
          {contractors.map((c) => {
            const linkedPermit = findLinkedPermit(c);
            const cmPermitValid =
              linkedPermit &&
              (linkedPermit.status === "approved" || linkedPermit.status === "active") &&
              new Date(linkedPermit.validTo) > new Date();
            const directPermitValid =
              Boolean(c.permitRef || c.workOrderRef) &&
              (!c.permitValidTo || new Date(c.permitValidTo) > new Date());
            const permitValid = Boolean(cmPermitValid || directPermitValid);

            return (
              <div
                key={c.visitId}
                className="p-5 rounded-2xl bg-white border border-slate-200 hover:border-slate-300 shadow-xl space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-600">
                      <HardHat className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="text-base font-extrabold text-slate-900 flex items-center gap-2 flex-wrap">
                        <span>{c.name}</span>
                        <span className="text-[10px] bg-amber-500/20 text-amber-800 font-mono font-bold px-2 py-0.5 rounded">
                          {c.company || "Independent Contractor"}
                        </span>
                        <span className="text-[10px] font-mono text-[#0D7B6C]">{c.passNumber}</span>
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        Zone: <strong className="text-slate-800">{c.floor || "Service Core"}</strong> • Purpose: {c.purpose}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-[10px] bg-slate-100 text-slate-800 border border-slate-300 font-bold px-2.5 py-1 rounded uppercase">
                      {c.status?.replace("_", " ")}
                    </span>
                    {c.status === "scheduled" && (
                      <button
                        type="button"
                        onClick={() => handleGateAction(c.visitId, "check-in")}
                        className="px-3 py-1.5 rounded-lg bg-[#0D7B6C] hover:bg-[#0A6357] text-white font-bold text-xs flex items-center gap-1"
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

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                  <div>
                    <span className="text-slate-500">Vendor / Work Order / Permit:</span>
                    <div className={permitValid ? "text-[#0D7B6C] font-semibold" : "text-rose-600 font-semibold"}>
                      {linkedPermit
                        ? `${linkedPermit.permitNumber} (${linkedPermit.permitType?.replace("_", " ")})`
                        : c.permitRef || c.workOrderRef
                        ? `${c.permitRef || c.workOrderRef}${c.contractRef ? ` · ${c.contractRef}` : ""}`
                        : "No Permit / Work Order Clearance"}
                    </div>
                  </div>
                  <div>
                    <span className="text-slate-500">Building &amp; Supervisor:</span>
                    <div className="text-slate-800 font-medium">
                      {c.propertyName || "Facility"} · {c.supervisorName || c.hostName || "Facility Lead"}
                    </div>
                  </div>
                  <div>
                    <span className="text-slate-500">Gate Clearance:</span>
                    <div className={`font-bold flex items-center gap-1 ${permitValid ? "text-[#0D7B6C]" : "text-amber-600"}`}>
                      {permitValid ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
                      <span>{permitValid ? "Clearance Verified" : "Expired or Missing Clearance"}</span>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-md flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-3xl p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between pb-2 border-b border-slate-200">
              <h3 className="text-base font-black text-slate-900">Register Contractor / Vendor Visit</h3>
              <button type="button" onClick={() => setModalOpen(false)} className="text-slate-500 hover:text-slate-900">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleRegisterContractor} className="space-y-3 text-xs">
              <div>
                <label className="text-slate-700 font-semibold block mb-1">Technician Name *</label>
                <input
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="e.g. Ramesh Kumar"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                />
              </div>
              <div>
                <label className="text-slate-700 font-semibold block mb-1">Vendor / Contractor Company (Shared Core) *</label>
                <input
                  required
                  list="officex-core-vendors"
                  value={form.company}
                  onChange={(e) => setForm({ ...form, company: e.target.value, vendorName: e.target.value })}
                  placeholder="Pick Core Vendor or enter Contractor Company"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                />
                <datalist id="officex-core-vendors">
                  {coreCtx.vendors.map((v) => (
                    <option key={v.id} value={v.name} />
                  ))}
                </datalist>
              </div>
              <div>
                <label className="text-slate-700 font-semibold block mb-1">Mobile *</label>
                <input
                  required
                  value={form.mobile}
                  onChange={(e) => setForm({ ...form, mobile: e.target.value })}
                  placeholder="+91 98111 22334"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                />
              </div>
              <div>
                <label className="text-slate-700 font-semibold block mb-1">Building / Property</label>
                <select
                  value={form.propertyId}
                  onChange={(e) => setForm({ ...form, propertyId: e.target.value })}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                >
                  <option value="">Default Facility</option>
                  {coreCtx.properties.map((p) => (
                    <option key={p.id} value={p.id}>{p.propertyName}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-slate-700 font-semibold block mb-1">Work Order Ref (V-025)</label>
                  <input
                    list="officex-core-wos"
                    value={form.workOrderRef}
                    onChange={(e) => setForm({ ...form, workOrderRef: e.target.value })}
                    placeholder="e.g. WO-2026-14"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                  />
                  <datalist id="officex-core-wos">
                    {coreCtx.workOrders.map((w) => (
                      <option key={w.id} value={w.label} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="text-slate-700 font-semibold block mb-1">Contract Ref</label>
                  <input
                    list="officex-core-contracts"
                    value={form.contractRef}
                    onChange={(e) => setForm({ ...form, contractRef: e.target.value })}
                    placeholder="e.g. AMC-ELEV-02"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                  />
                  <datalist id="officex-core-contracts">
                    {coreCtx.contracts.map((ct) => (
                      <option key={ct.id} value={ct.contractCode} />
                    ))}
                  </datalist>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-slate-700 font-semibold block mb-1">Permit / Clearance Ref</label>
                  <input
                    value={form.permitRef}
                    onChange={(e) => setForm({ ...form, permitRef: e.target.value })}
                    placeholder="e.g. PTW-904"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                  />
                </div>
                <div>
                  <label className="text-slate-700 font-semibold block mb-1">Clearance Valid Until</label>
                  <input
                    type="datetime-local"
                    value={form.permitValidTo}
                    onChange={(e) => setForm({ ...form, permitValidTo: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-slate-700 font-semibold block mb-1">Responsible Supervisor</label>
                  <input
                    value={form.supervisorName}
                    onChange={(e) => setForm({ ...form, supervisorName: e.target.value, hostName: e.target.value })}
                    placeholder="FM / Site Supervisor"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                  />
                </div>
                <div>
                  <label className="text-slate-700 font-semibold block mb-1">Work Zone</label>
                  <input
                    value={form.floor}
                    onChange={(e) => setForm({ ...form, floor: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                  />
                </div>
              </div>
              <div>
                <label className="text-slate-700 font-semibold block mb-1">Scope / Task Description</label>
                <input
                  value={form.purpose}
                  onChange={(e) => setForm({ ...form, purpose: e.target.value })}
                  placeholder="e.g. Chiller servicing"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                />
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-black"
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
