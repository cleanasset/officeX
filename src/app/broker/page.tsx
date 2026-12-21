"use client";
import React, { useState, useEffect } from "react";
import Link from "next/link";
import {
  Building2, Users, Calendar, TrendingUp, DollarSign, ShieldCheck,
  AlertCircle, Plus, X, MapPin, CheckCircle2, ArrowRight, Loader2
} from "lucide-react";
import EcosystemPillarBar from "@/components/EcosystemPillarBar";

export default function BrokerPartnerDashboard() {
  const [activeTab, setActiveTab] = useState<"inventory" | "pipeline" | "visits" | "commissions">("inventory");
  const [application, setApplication] = useState<any | null>(null);
  const [listings, setListings] = useState<any[]>([]);
  const [deals, setDeals] = useState<any[]>([]);
  const [visits, setVisits] = useState<any[]>([]);
  const [commissionSummary, setCommissionSummary] = useState({
    totalTcv: 0, wonTcv: 0, earnedCommission: 0, paidCommission: 0, pendingCommission: 0
  });
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState(false);

  // Pitch / Register Lead modal
  const [modalListing, setModalListing] = useState<any | null>(null);
  const [leadForm, setLeadForm] = useState({
    clientName: "",
    contactName: "",
    contactEmail: "",
    contactPhone: "",
    seatsRequired: 25,
    monthlyBudget: "",
    scheduleVisit: true,
    visitDate: new Date(Date.now() + 330 * 60 * 1000 + 86400000).toISOString().split("T")[0],
    visitTime: "11:00 AM - 12:00 PM",
    notes: "",
  });
  const [submittingLead, setSubmittingLead] = useState(false);
  const [toast, setToast] = useState<{ text: string; type: "success" | "error" } | null>(null);

  function showToast(text: string, type: "success" | "error" = "success") {
    setToast({ text, type });
    setTimeout(() => setToast(null), 3500);
  }

  async function loadWorkspace() {
    setLoading(true);
    setAuthError(false);
    try {
      const res = await fetch("/api/broker/deals");
      if (res.status === 401 || res.status === 403) {
        setAuthError(true);
        return;
      }
      const data = await res.json();
      if (data.success) {
        setApplication(data.application || null);
        setListings(Array.isArray(data.listings) ? data.listings : []);
        setDeals(Array.isArray(data.deals) ? data.deals : []);
        setVisits(Array.isArray(data.visits) ? data.visits : []);
        if (data.commissionSummary) setCommissionSummary(data.commissionSummary);
      }
    } catch {
      showToast("Failed to load Broker workspace.", "error");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadWorkspace();
  }, []);

  async function handleSubmitLead(e: React.FormEvent) {
    e.preventDefault();
    if (!leadForm.clientName.trim() || (!leadForm.contactEmail.trim() && !leadForm.contactPhone.trim())) {
      showToast("Client name and contact email/phone are required.", "error");
      return;
    }
    setSubmittingLead(true);
    try {
      const res = await fetch("/api/broker/deals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          listingId: modalListing?.id || null,
          listingName: modalListing?.name || "Commercial Requirement",
          ...leadForm,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        showToast("Client lead & attribution registered in Host and Broker pipelines!");
        setModalListing(null);
        setLeadForm({ ...leadForm, clientName: "", contactName: "", contactEmail: "", contactPhone: "", notes: "" });
        await loadWorkspace();
      } else {
        showToast(data.error || "Failed to register client lead.", "error");
      }
    } catch {
      showToast("Network error registering lead.", "error");
    } finally {
      setSubmittingLead(false);
    }
  }

  async function advanceDeal(dealId: string, dealStage: string) {
    try {
      const res = await fetch("/api/broker/deals", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: dealId, dealStage }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        showToast(`Deal moved to ${dealStage.replace(/_/g, " ")}.`);
        await loadWorkspace();
      } else {
        showToast(data.error || "Update failed.", "error");
      }
    } catch {
      showToast("Network error updating deal.", "error");
    }
  }

  const isApprovedBroker = application?.kycStatus === "approved";

  function daysSince(dateStr?: string | null): number {
    if (!dateStr) return 0;
    const ms = Date.now() - new Date(dateStr).getTime();
    return Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 86400000) : 0;
  }

  return (
    <div className="min-h-screen bg-slate-50 font-sans flex flex-col">
      <EcosystemPillarBar
        active="property"
        subtitle="Broker / Channel Partner flow: Pitch Space → Register Client → Site Visit → Deal → LOI → Lease"
      />
      {toast && (
        <div className={`fixed bottom-6 right-6 z-50 px-4 py-3 rounded-xl text-xs font-bold shadow-2xl text-white flex items-center gap-2 ${toast.type === "error" ? "bg-rose-600" : "bg-slate-900"}`}>
          <CheckCircle2 size={15} />
          <span>{toast.text}</span>
        </div>
      )}

      <header className="bg-slate-900 text-white border-b border-slate-800 px-4 sm:px-8 py-3.5 flex items-center justify-between sticky top-0 z-30">
        <div className="flex items-center gap-3">
          <Link href="/marketplace" className="font-black text-base text-white tracking-tight flex items-center gap-2">
            <span>OfficeX</span>
            <span className="px-2 py-0.5 rounded bg-[#0F8B7D] text-white text-[10px] font-bold">BROKER HUB</span>
          </Link>
        </div>
        <div className="flex items-center gap-3 text-xs font-bold">
          <Link href="/marketplace/search" className="text-slate-300 hover:text-white">Public Search</Link>
          <Link href="/broker/register" className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white">RERA KYC Profile</Link>
        </div>
      </header>

      <main className="max-w-7xl w-full mx-auto px-4 sm:px-8 py-6 space-y-6">
        {authError ? (
          <div className="bg-amber-50 border border-amber-200 rounded-2xl p-6 text-center space-y-2">
            <h3 className="text-sm font-bold text-amber-900">Sign in with a Broker / Channel Partner account</h3>
            <p className="text-xs text-amber-800">Or complete your 4-step RERA KYC registration first.</p>
            <div className="flex justify-center gap-3 pt-2">
              <Link href="/auth/login?next=/broker" className="px-4 py-2 rounded-xl bg-amber-900 text-white text-xs font-bold">Sign In</Link>
              <Link href="/broker/register" className="px-4 py-2 rounded-xl border border-amber-300 bg-white text-amber-900 text-xs font-bold">Register as Broker</Link>
            </div>
          </div>
        ) : loading ? (
          <div className="py-20 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 size={18} className="animate-spin text-[#0F8B7D]" /> Loading Broker Portal...
          </div>
        ) : (
          <>
            {/* KYC Banner */}
            <div className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
              isApprovedBroker ? "bg-white border-gray-200" : "bg-amber-50 border-amber-300"
            }`}>
              <div className="flex items-center gap-3">
                {isApprovedBroker ? (
                  <ShieldCheck size={22} className="text-emerald-600" />
                ) : (
                  <AlertCircle size={22} className="text-amber-600" />
                )}
                <div>
                  <p className="text-sm font-bold text-slate-900">
                    {application?.companyName || "Broker Partner Workspace"}
                    <span className={`ml-2 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                      isApprovedBroker
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : "bg-amber-100 text-amber-900 border-amber-300"
                    }`}>
                      KYC: {application?.kycStatus || "NOT SUBMITTED"}
                    </span>
                  </p>
                  <p className="text-xs text-slate-600">
                    {isApprovedBroker
                      ? `${application?.reraRegistrationNo ? `RERA: ${application.reraRegistrationNo} · ` : ""}Register leads directly to lock 14-day active client attribution & brokerage.`
                      : "Admin RERA KYC approval is required before you can register client leads. Complete or track your profile in RERA KYC Profile."}
                  </p>
                </div>
              </div>
              <button
                disabled={!isApprovedBroker}
                onClick={() => setModalListing({ id: null, name: "Multi-Property Commercial Requirement" })}
                className="px-4 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer self-start sm:self-auto disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Plus size={14} /> {isApprovedBroker ? "Register Client Lead" : "KYC Approval Required"}
              </button>
            </div>

            {/* KPIs */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div className="bg-white rounded-2xl border border-gray-200 p-4">
                <span className="text-[11px] font-bold text-slate-400 uppercase">Active Pipeline Deals</span>
                <p className="text-2xl font-black text-slate-900 mt-1">{deals.length}</p>
              </div>
              <div className="bg-white rounded-2xl border border-gray-200 p-4">
                <span className="text-[11px] font-bold text-slate-400 uppercase">Scheduled Tours</span>
                <p className="text-2xl font-black text-slate-900 mt-1">{visits.length}</p>
              </div>
              <div className="bg-white rounded-2xl border border-gray-200 p-4">
                <span className="text-[11px] font-bold text-slate-400 uppercase">Pipeline TCV</span>
                <p className="text-2xl font-black text-slate-900 mt-1">₹{Math.round(commissionSummary.totalTcv).toLocaleString("en-IN")}</p>
              </div>
              <div className="bg-white rounded-2xl border border-gray-200 p-4">
                <span className="text-[11px] font-bold text-slate-400 uppercase">Earned Brokerage</span>
                <p className="text-2xl font-black text-[#0F8B7D] mt-1">₹{Math.round(commissionSummary.earnedCommission).toLocaleString("en-IN")}</p>
                <span className="text-[10px] text-slate-500">Paid: ₹{Math.round(commissionSummary.paidCommission).toLocaleString("en-IN")}</span>
              </div>
            </div>

            {/* Tabs */}
            <div className="flex flex-wrap gap-2 border-b border-gray-200 pb-2 text-xs font-bold">
              {[
                { id: "inventory", label: `Verified Spaces to Pitch (${listings.length})`, icon: Building2 },
                { id: "pipeline", label: `Attributed Deals (${deals.length})`, icon: TrendingUp },
                { id: "visits", label: `Site Visits (${visits.length})`, icon: Calendar },
                { id: "commissions", label: "Brokerage Ledger", icon: DollarSign },
              ].map((t) => {
                const Icon = t.icon;
                const isApprovedBroker = application?.kycStatus === "approved";

  function daysSince(dateStr?: string | null): number {
    if (!dateStr) return 0;
    const ms = Date.now() - new Date(dateStr).getTime();
    return Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 86400000) : 0;
  }

  return (
                  <button
                    key={t.id}
                    onClick={() => setActiveTab(t.id as any)}
                    className={`px-4 py-2 rounded-xl flex items-center gap-2 cursor-pointer ${
                      activeTab === t.id ? "bg-[#0F8B7D] text-white" : "text-slate-600 hover:bg-white"
                    }`}
                  >
                    <Icon size={14} /> {t.label}
                  </button>
                );
              })}
            </div>

            {activeTab === "inventory" && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {listings.length === 0 ? (
                  <div className="col-span-full bg-white rounded-2xl border border-dashed border-gray-300 p-8 text-center text-xs text-slate-500">
                    No active verified spaces in DB yet.
                  </div>
                ) : listings.map((l) => (
                  <div key={l.id} className="bg-white rounded-2xl border border-gray-200 p-4 flex flex-col justify-between space-y-3 text-xs">
                    <div>
                      <span className="px-2 py-0.5 rounded bg-teal-50 text-[#0F8B7D] font-bold text-[10px] uppercase">{l.vertical.replace(/_/g, " ")}</span>
                      <h4 className="font-bold text-slate-900 text-sm mt-2">{l.name}</h4>
                      <p className="text-slate-500 flex items-center gap-1 mt-0.5"><MapPin size={11} /> {l.locality ? `${l.locality}, ` : ""}{l.city}</p>
                      <p className="font-black text-slate-900 mt-2">
                        {l.startingPrice ? `₹${Number(l.startingPrice).toLocaleString("en-IN")}/mo` : "On Request"}
                        {l.totalSeats ? ` · ${l.totalSeats} seats` : ""}
                      </p>
                    </div>
                    <button
                      disabled={!isApprovedBroker}
                      onClick={() => setModalListing(l)}
                      className="w-full py-2 rounded-xl bg-[#192A56] hover:bg-[#122044] text-white font-bold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {isApprovedBroker ? "Register Client Lead for This Space" : "Awaiting RERA KYC Approval"}
                    </button>
                  </div>
                ))}
              </div>
            )}

            {activeTab === "pipeline" && (
              <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden text-xs">
                <table className="w-full text-left">
                  <thead className="bg-slate-50 text-[10px] uppercase font-bold text-slate-400 border-b border-gray-200">
                    <tr>
                      <th className="p-3.5 pl-5">Client</th>
                      <th className="p-3.5">Space / Notes</th>
                      <th className="p-3.5">TCV (Annual)</th>
                      <th className="p-3.5">Est. Brokerage</th>
                      <th className="p-3.5">LOI / Lease</th>
                      <th className="p-3.5 pr-5">Pipeline Stage</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {deals.length === 0 ? (
                      <tr><td colSpan={6} className="p-8 text-center text-slate-500">No attributed deals registered yet.</td></tr>
                    ) : deals.map((d) => (
                      <tr key={d.id}>
                        <td className="p-3.5 pl-5 font-bold text-slate-900">
                          <div>{d.clientName}</div>
                          {(() => {
                            const age = daysSince(d.updatedAt || d.createdAt);
                            if (["negotiation", "loi_issued"].includes(d.dealStage) && age >= 14) {
                              return <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[9px] font-black uppercase">SLA &gt;14d ({age}d)</span>;
                            }
                            if (["inquiry", "visit_scheduled"].includes(d.dealStage) && age >= 7) {
                              return <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[9px] font-black uppercase">Stale ({age}d)</span>;
                            }
                            return null;
                          })()}
                        </td>
                        <td className="p-3.5 text-slate-600">{d.notes || "Marketplace Deal"}</td>
                        <td className="p-3.5 font-semibold">₹{Number(d.dealValue || 0).toLocaleString("en-IN")}</td>
                        <td className="p-3.5 font-bold text-[#0F8B7D]">₹{Number(d.commissionAmount || 0).toLocaleString("en-IN")} ({d.commissionRate}%)</td>
                        <td className="p-3.5 text-[11px]">
                          {d.leaseData?.leaseRef ? (
                            <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-mono font-bold">
                              {d.leaseData.leaseRef}
                            </span>
                          ) : d.loiData?.loiRef ? (
                            <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 font-bold">
                              {d.loiData.loiRef} ({d.loiData.status})
                            </span>
                          ) : (
                            <span className="text-slate-400">Pending</span>
                          )}
                        </td>
                        <td className="p-3.5 pr-5">
                          <select
                            value={d.dealStage}
                            disabled={d.dealStage === "closed_won"}
                            onChange={(e) => advanceDeal(d.id, e.target.value)}
                            className="px-2.5 py-1 rounded-lg border border-gray-200 bg-slate-50 font-bold text-[11px]"
                          >
                            <option value="inquiry">Inquiry</option>
                            <option value="visit_scheduled">Site Visit Scheduled</option>
                            <option value="visit_completed">Visit Completed</option>
                            <option value="negotiation">Negotiation / LOI</option>
                            <option value="loi_issued">LOI Issued</option>
                            {d.dealStage === "closed_won" && <option value="closed_won">Closed Won</option>}
                            <option value="closed_lost">Closed Lost</option>
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {activeTab === "visits" && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                {visits.length === 0 ? (
                  <div className="col-span-full bg-white rounded-2xl border border-dashed border-gray-300 p-8 text-center text-slate-500">
                    No client site visits scheduled yet.
                  </div>
                ) : visits.map((v) => (
                  <div key={v.id} className="bg-white rounded-2xl border border-gray-200 p-4 space-y-1.5">
                    <div className="flex justify-between">
                      <span className="px-2 py-0.5 rounded bg-teal-600 text-white font-bold text-[10px]">{v.scheduledDate} · {v.scheduledTime}</span>
                      <span className="font-bold uppercase text-teal-800 text-[10px]">{v.status}</span>
                    </div>
                    <p className="font-bold text-slate-900 text-sm">{v.visitorName}</p>
                    <p className="text-slate-500">{v.visitorEmail} · {v.visitorPhone}</p>
                    {(v.rating || v.feedback) && (
                      <div className="mt-1.5 p-2 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-700">
                        {v.rating ? <span className="font-bold text-amber-600 mr-1.5">{"★".repeat(v.rating)} ({v.rating}/5)</span> : null}
                        {v.feedback ? <span>{v.feedback}</span> : null}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {activeTab === "commissions" && (
              <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden text-xs">
                <table className="w-full text-left">
                  <thead className="bg-slate-50 text-[10px] uppercase font-bold text-slate-400 border-b border-gray-200">
                    <tr>
                      <th className="p-3.5 pl-5">Client</th>
                      <th className="p-3.5">Stage</th>
                      <th className="p-3.5">TCV</th>
                      <th className="p-3.5">Brokerage Fee</th>
                      <th className="p-3.5">Payout Status</th>
                      <th className="p-3.5 pr-5">TX Ref</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {deals.length === 0 ? (
                      <tr><td colSpan={6} className="p-8 text-center text-slate-500">No commission entries yet.</td></tr>
                    ) : deals.map((d) => (
                      <tr key={d.id}>
                        <td className="p-3.5 pl-5 font-bold text-slate-900">
                          <div>{d.clientName}</div>
                          {(() => {
                            const age = daysSince(d.updatedAt || d.createdAt);
                            if (["negotiation", "loi_issued"].includes(d.dealStage) && age >= 14) {
                              return <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[9px] font-black uppercase">SLA &gt;14d ({age}d)</span>;
                            }
                            if (["inquiry", "visit_scheduled"].includes(d.dealStage) && age >= 7) {
                              return <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[9px] font-black uppercase">Stale ({age}d)</span>;
                            }
                            return null;
                          })()}
                        </td>
                        <td className="p-3.5 uppercase font-bold text-[11px]">{d.dealStage}</td>
                        <td className="p-3.5">₹{Number(d.dealValue || 0).toLocaleString("en-IN")}</td>
                        <td className="p-3.5 font-bold text-[#0F8B7D]">₹{Number(d.commissionAmount || 0).toLocaleString("en-IN")}</td>
                        <td className="p-3.5 uppercase font-bold text-[11px]">{d.commissionPayoutStatus || "pending"}</td>
                        <td className="p-3.5 pr-5 font-mono text-slate-500">{d.commissionTxId || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </main>

      {/* Register Client Lead Modal */}
      {modalListing && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border border-gray-200 max-w-lg w-full p-7 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <div>
                <h3 className="text-base font-black text-gray-900">Register Client Lead &amp; Visit</h3>
                <p className="text-xs text-gray-500">{modalListing.name}</p>
              </div>
              <button onClick={() => setModalListing(null)} className="text-gray-400 hover:text-gray-700"><X size={18} /></button>
            </div>

            <form onSubmit={handleSubmitLead} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1">CLIENT COMPANY *</label>
                  <input required value={leadForm.clientName} onChange={(e) => setLeadForm({ ...leadForm, clientName: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-gray-200" />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1">CONTACT PERSON</label>
                  <input value={leadForm.contactName} onChange={(e) => setLeadForm({ ...leadForm, contactName: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-gray-200" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1">CLIENT EMAIL</label>
                  <input type="email" value={leadForm.contactEmail} onChange={(e) => setLeadForm({ ...leadForm, contactEmail: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-gray-200" />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1">CLIENT PHONE</label>
                  <input value={leadForm.contactPhone} onChange={(e) => setLeadForm({ ...leadForm, contactPhone: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-gray-200" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1">SEATS</label>
                  <input type="number" min={1} value={leadForm.seatsRequired} onChange={(e) => setLeadForm({ ...leadForm, seatsRequired: Math.max(1, Number(e.target.value) || 1) })} className="w-full px-3 py-2 rounded-xl border border-gray-200" />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1">MONTHLY BUDGET (INR)</label>
                  <input type="number" value={leadForm.monthlyBudget} onChange={(e) => setLeadForm({ ...leadForm, monthlyBudget: e.target.value })} placeholder="Auto from listing" className="w-full px-3 py-2 rounded-xl border border-gray-200" />
                </div>
              </div>
              <label className="flex items-center gap-2 pt-1 cursor-pointer">
                <input type="checkbox" checked={leadForm.scheduleVisit} onChange={(e) => setLeadForm({ ...leadForm, scheduleVisit: e.target.checked })} className="w-4 h-4 accent-[#0F8B7D]" />
                <span className="font-bold text-gray-800">Also schedule a guided site visit</span>
              </label>
              {leadForm.scheduleVisit && (
                <div className="grid grid-cols-2 gap-3">
                  <input type="date" value={leadForm.visitDate} onChange={(e) => setLeadForm({ ...leadForm, visitDate: e.target.value })} className="px-3 py-2 rounded-xl border border-gray-200" />
                  <select value={leadForm.visitTime} onChange={(e) => setLeadForm({ ...leadForm, visitTime: e.target.value })} className="px-3 py-2 rounded-xl border border-gray-200 bg-white">
                    <option>10:00 AM - 11:00 AM</option>
                    <option>11:00 AM - 12:00 PM</option>
                    <option>02:00 PM - 03:00 PM</option>
                    <option>04:00 PM - 05:00 PM</option>
                  </select>
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalListing(null)} className="px-4 py-2 rounded-xl border border-gray-200 font-bold text-gray-600">Cancel</button>
                <button type="submit" disabled={submittingLead} className="px-5 py-2 rounded-xl bg-[#0F8B7D] text-white font-bold cursor-pointer">
                  {submittingLead ? "Saving..." : "Register Attributed Lead"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
