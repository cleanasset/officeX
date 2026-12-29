"use client";
import React, { useState, useEffect } from "react";
import Link from "next/link";
import { Calendar, FileText, Ticket, Send, CheckCircle2, Loader2, ArrowRight, FileCheck2 } from "lucide-react";
import EcosystemPillarBar from "@/components/EcosystemPillarBar";

export default function SeekerMyRequestsPage() {
  const [tab, setTab] = useState<"enquiries" | "visits" | "lois" | "requirements" | "bookings">("enquiries");
  const [enquiries, setEnquiries] = useState<any[]>([]);
  const [visits, setVisits] = useState<any[]>([]);
  const [deals, setDeals] = useState<any[]>([]);
  const [requirements, setRequirements] = useState<any[]>([]);
  const [bookings, setBookings] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [authRequired, setAuthRequired] = useState(false);
  const [actingDealId, setActingDealId] = useState<string | null>(null);
  const [revisionDealId, setRevisionDealId] = useState<string | null>(null);
  const [revisionNote, setRevisionNote] = useState("");
  const [toast, setToast] = useState<string | null>(null);

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  }

  async function loadRequests() {
    setLoading(true);
    setAuthRequired(false);
    try {
      const res = await fetch("/api/marketplace/my-requests");
      if (res.status === 401) {
        setAuthRequired(true);
        return;
      }
      const data = await res.json();
      if (data.success) {
        setEnquiries(data.enquiries || []);
        setVisits(data.visits || []);
        setDeals(data.deals || []);
        setRequirements(data.requirements || []);
        setBookings(data.bookings || []);
      }
    } catch {
      showToast("Failed to load marketplace requests.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadRequests();
  }, []);

  async function cancelVisit(visitId: string) {
    const res = await fetch("/api/marketplace/my-requests", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ visitId, status: "cancelled" }),
    });
    if (res.ok) {
      showToast("Site visit cancelled.");
      await loadRequests();
    } else {
      showToast("Unable to cancel visit.");
    }
  }

  async function respondToLoi(dealId: string, action: "accept_loi" | "request_revision") {
    if (action === "request_revision" && !revisionNote.trim()) {
      showToast("Please enter what you would like revised in the LOI.");
      return;
    }
    setActingDealId(dealId);
    try {
      const res = await fetch(`/api/marketplace/deals/${encodeURIComponent(dealId)}/loi`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          revisionNote: action === "request_revision" ? revisionNote.trim() : undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        showToast(action === "accept_loi" ? "LOI accepted! The Property Owner can now finalize your lease." : "Revision request sent to the Property Owner.");
        setRevisionDealId(null);
        setRevisionNote("");
        await loadRequests();
      } else {
        showToast(data.error || "Unable to respond to LOI.");
      }
    } finally {
      setActingDealId(null);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 font-sans flex flex-col">
      {toast && (
        <div className="fixed bottom-6 right-6 z-50 bg-slate-900 text-white text-xs font-bold px-4 py-3 rounded-xl shadow-2xl flex items-center gap-2">
          <CheckCircle2 size={15} className="text-emerald-400" />
          <span>{toast}</span>
        </div>
      )}

      <header className="bg-white border-b border-gray-200 px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Link href="/" className="flex items-center gap-2">
            <img src="/logo-removebg-preview.png" alt="OfficeX Logo" className="h-7 w-auto object-contain shrink-0" />
            <span className="font-black text-base text-slate-900">OfficeX Marketplace</span>
          </Link>
          <span className="px-2.5 py-0.5 rounded-full bg-teal-50 text-[#0F8B7D] text-[10px] font-bold">MY REQUESTS &amp; PASSES</span>
        </div>
        <div className="flex items-center gap-4 text-xs font-bold">
          <Link href="/marketplace/search" className="text-slate-600 hover:text-slate-900">Browse Spaces</Link>
          <Link href="/marketplace/requirement" className="px-4 py-2 rounded-xl bg-[#0F8B7D] text-white">Submit Requirement</Link>
        </div>
      </header>

      <main className="max-w-6xl w-full mx-auto px-4 sm:px-6 py-8 space-y-6">
        {authRequired ? (
          <div className="bg-white rounded-2xl border border-gray-200 p-8 text-center space-y-3">
            <h2 className="text-base font-black text-slate-900">Sign in to view your enquiries, site visits, and Day Passes</h2>
            <p className="text-xs text-slate-500">All requests are strictly scoped to your signed-in account email.</p>
            <Link href="/login?redirect=/marketplace/my-requests" className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#0F8B7D] text-white text-xs font-bold">
              Sign In <ArrowRight size={13} />
            </Link>
          </div>
        ) : loading ? (
          <div className="py-16 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 size={18} className="animate-spin text-[#0F8B7D]" /> Loading your Marketplace activity...
          </div>
        ) : (
          <>
            <div className="bg-white rounded-2xl border border-gray-200 p-4 text-xs">
              <p className="text-[10px] font-black uppercase tracking-wider text-slate-400 mb-2">
                How Your Request Moves Forward
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {[
                  { n: "1", t: "Visit / Quote Sent", d: "Pending owner or advisor review" },
                  { n: "2", t: "Slot Confirmed", d: "Confirmed by email & listed here" },
                  { n: "3", t: "Review & Accept LOI", d: "Open LOIs & Leases tab to accept" },
                  { n: "4", t: "Lease Signed", d: "Owner finalizes — ready to move in" },
                ].map((step) => (
                  <div key={step.n} className="p-2.5 rounded-xl bg-slate-50 border border-slate-100">
                    <span className="inline-flex w-4 h-4 rounded-full bg-[#0F8B7D] text-white text-[9px] font-black items-center justify-center mr-1.5">
                      {step.n}
                    </span>
                    <span className="font-bold text-slate-900">{step.t}</span>
                    <span className="block text-[10px] text-slate-500 mt-0.5">{step.d}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap gap-2 border-b border-gray-200 pb-2 text-xs font-bold">
              {[
                { id: "enquiries", label: `My Enquiries (${enquiries.length})`, icon: Send },
                { id: "visits", label: `Site Visits (${visits.length})`, icon: Calendar },
                { id: "lois", label: `LOIs & Leases (${deals.filter((d) => d.loiData || d.leaseData).length})`, icon: FileCheck2 },
                { id: "requirements", label: `Enterprise Briefs (${requirements.length})`, icon: FileText },
                { id: "bookings", label: `Instant Passes (${bookings.length})`, icon: Ticket },
              ].map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    onClick={() => setTab(t.id as any)}
                    className={`px-4 py-2 rounded-xl flex items-center gap-2 cursor-pointer ${
                      tab === t.id ? "bg-[#0F8B7D] text-white" : "text-slate-600 hover:bg-white"
                    }`}
                  >
                    <Icon size={14} /> {t.label}
                  </button>
                );
              })}
            </div>

            {tab === "enquiries" && (
              <div className="space-y-3">
                {enquiries.length === 0 ? (
                  <div className="bg-white rounded-2xl border border-dashed border-gray-300 p-8 text-center text-xs text-slate-500">
                    You have not submitted any workspace enquiries yet.
                  </div>
                ) : enquiries.map((e) => (
                  <div key={e.id} className="bg-white rounded-2xl border border-gray-200 p-4 flex items-center justify-between text-xs">
                    <div>
                      <p className="font-bold text-slate-900 text-sm">{e.listingName || "Workspace Requirement"}</p>
                      <p className="text-slate-500 mt-0.5">{e.city || "India"} · {e.seatsRequired ? `${e.seatsRequired} seats` : "Custom"} · Move-in: {e.moveInDate || "Immediate"}</p>
                    </div>
                    <span className="px-3 py-1 rounded-full bg-teal-50 text-[#0F8B7D] font-bold uppercase text-[10px]">{e.status}</span>
                  </div>
                ))}
              </div>
            )}

            {tab === "visits" && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                {visits.length === 0 ? (
                  <div className="col-span-full bg-white rounded-2xl border border-dashed border-gray-300 p-8 text-center text-slate-500">
                    No guided site visits scheduled yet.
                  </div>
                ) : visits.map((v) => (
                  <div key={v.id} className="bg-white rounded-2xl border border-gray-200 p-4 space-y-2">
                    <div className="flex justify-between items-center">
                      <span className="px-2.5 py-0.5 rounded-full bg-teal-600 text-white font-bold text-[10px]">{v.scheduledDate} · {v.scheduledTime}</span>
                      <span className="font-bold uppercase text-[10px] text-teal-800">{v.status}</span>
                    </div>
                    <p className="font-bold text-slate-900 text-sm">{v.hostName || "Workspace Tour"}</p>
                    {v.status === "scheduled" && (
                      <button onClick={() => cancelVisit(v.id)} className="px-3 py-1 rounded-lg border border-gray-200 text-rose-600 font-bold hover:bg-rose-50 cursor-pointer">
                        Cancel Visit
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {tab === "lois" && (
              <div className="space-y-4 text-xs">
                {deals.filter((d) => d.loiData || d.leaseData).length === 0 ? (
                  <div className="bg-white rounded-2xl border border-dashed border-gray-300 p-8 text-center text-slate-500">
                    No LOIs or finalized leases issued yet. Once a Property Owner issues an LOI on your enquiry, you can review and accept it here.
                  </div>
                ) : deals
                    .filter((d) => d.loiData || d.leaseData)
                    .map((d) => {
                      const loi = d.loiData;
                      const lease = d.leaseData;
                      return (
                        <div key={d.id} className="bg-white rounded-2xl border border-gray-200 p-5 space-y-3 shadow-2xs">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <p className="text-[10px] font-black uppercase tracking-wider text-[#0F8B7D]">
                                {lease ? `Finalized Lease · ${lease.leaseRef}` : `LOI · ${loi?.loiRef || ""}`}
                              </p>
                              <h3 className="text-sm font-black text-slate-900 mt-0.5">
                                {d.listingName || "Commercial Property"}
                                {d.listingCity ? ` — ${d.listingCity}` : ""}
                              </h3>
                            </div>
                            <span className={`px-3 py-1 rounded-full font-bold uppercase text-[10px] ${
                              lease
                                ? "bg-emerald-100 text-emerald-800"
                                : loi?.status === "accepted"
                                  ? "bg-teal-100 text-teal-800"
                                  : loi?.status === "revision_requested"
                                    ? "bg-rose-100 text-rose-800"
                                    : "bg-amber-100 text-amber-800"
                            }`}>
                              {lease ? "Lease Signed" : loi?.status?.replace(/_/g, " ") || d.dealStage}
                            </span>
                          </div>

                          {loi && (
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 border border-slate-200/80 rounded-xl p-3">
                              <div>
                                <span className="text-[10px] text-slate-500 block">Monthly Rent</span>
                                <b className="text-slate-900">₹{Number(loi.monthlyRent || 0).toLocaleString("en-IN")}</b>
                              </div>
                              <div>
                                <span className="text-[10px] text-slate-500 block">Security Deposit</span>
                                <b className="text-slate-900">{loi.depositMonths} months</b>
                              </div>
                              <div>
                                <span className="text-[10px] text-slate-500 block">Term / Lock-in</span>
                                <b className="text-slate-900">{loi.leaseTermMonths}m / {loi.lockInMonths}m</b>
                              </div>
                              <div>
                                <span className="text-[10px] text-slate-500 block">Escalation / Possession</span>
                                <b className="text-slate-900">{loi.escalationPct}% · {loi.possessionDate || "TBD"}</b>
                              </div>
                              {loi.specialTerms && (
                                <div className="col-span-full text-[11px] text-slate-600 border-t border-slate-200 pt-2">
                                  <b>Special Terms:</b> {loi.specialTerms}
                                </div>
                              )}
                            </div>
                          )}

                          {lease && (
                            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <span className="font-black font-mono">{lease.leaseRef}</span>
                                <span className="ml-2 text-emerald-700">
                                  Active term: {lease.commencementDate} → {lease.endDate} · Deposit: ₹{Number(lease.securityDeposit || 0).toLocaleString("en-IN")}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => window.print()}
                                className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white font-bold text-[11px] cursor-pointer"
                              >
                                Print Summary
                              </button>
                            </div>
                          )}

                          {!lease && loi?.status === "issued" && (
                            <div className="space-y-2 pt-1">
                              <div className="flex flex-wrap gap-2">
                                <button
                                  type="button"
                                  disabled={actingDealId === d.id}
                                  onClick={() => respondToLoi(d.id, "accept_loi")}
                                  className="px-4 py-2 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white font-bold cursor-pointer disabled:opacity-60"
                                >
                                  {actingDealId === d.id ? "Saving..." : "Accept LOI"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setRevisionDealId(revisionDealId === d.id ? null : d.id)}
                                  className="px-4 py-2 rounded-xl border border-gray-300 bg-white hover:bg-slate-50 text-slate-700 font-bold cursor-pointer"
                                >
                                  Request Revision
                                </button>
                              </div>
                              {revisionDealId === d.id && (
                                <div className="flex flex-col sm:flex-row gap-2">
                                  <input
                                    type="text"
                                    value={revisionNote}
                                    onChange={(e) => setRevisionNote(e.target.value)}
                                    placeholder="Describe requested change (e.g. reduce lock-in to 6 months)"
                                    className="flex-1 px-3 py-2 rounded-xl border border-gray-300 bg-white"
                                  />
                                  <button
                                    type="button"
                                    disabled={actingDealId === d.id}
                                    onClick={() => respondToLoi(d.id, "request_revision")}
                                    className="px-4 py-2 rounded-xl bg-rose-600 text-white font-bold cursor-pointer"
                                  >
                                    Send Revision
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
              </div>
            )}

            {tab === "requirements" && (
              <div className="space-y-3 text-xs">
                {requirements.length === 0 ? (
                  <div className="bg-white rounded-2xl border border-dashed border-gray-300 p-8 text-center text-slate-500">
                    No enterprise requirement briefs submitted yet.
                  </div>
                ) : requirements.map((r) => (
                  <div key={r.id} className="bg-white rounded-2xl border border-gray-200 p-4 flex items-center justify-between">
                    <div>
                      <p className="font-bold text-slate-900 text-sm">{r.companyName} — {r.targetCity}</p>
                      <p className="text-slate-500 mt-0.5">{r.seatsRequired} Seats · {r.workspaceType || "Commercial Office"} · Matched {r.matchedCount} spaces</p>
                    </div>
                    <Link href={`/marketplace/search?city=${encodeURIComponent(r.targetCity)}`} className="px-4 py-2 rounded-xl bg-[#192A56] text-white font-bold">
                      View Matches
                    </Link>
                  </div>
                ))}
              </div>
            )}

            {tab === "bookings" && (
              <div className="space-y-3 text-xs">
                {bookings.length === 0 ? (
                  <div className="bg-white rounded-2xl border border-dashed border-gray-300 p-8 text-center text-slate-500">
                    No instant Day Passes or Meeting Rooms booked yet.
                  </div>
                ) : bookings.map((b) => (
                  <div key={b.id} className="bg-white rounded-2xl border border-gray-200 p-4 flex items-center justify-between">
                    <div>
                      <p className="font-bold text-slate-900 text-sm">{b.listingName} ({String(b.bookingType).replace(/_/g, " ")})</p>
                      <p className="text-slate-500 mt-0.5">
                        Ref: <strong>{b.bookingCode}</strong> · Date: {b.bookingDate} · ₹{Number(b.totalInr || 0).toLocaleString("en-IN")} · Pass: <span className="font-mono text-[#0F8B7D] font-bold">{b.passCode || "PENDING"}</span>
                      </p>
                    </div>
                    <a
                      href={`/api/marketplace/bookings/${b.id}/pass${b.passCode ? `?code=${encodeURIComponent(b.passCode)}` : ""}`}
                      target="_blank"
                      rel="noreferrer"
                      className="px-4 py-2 rounded-xl bg-[#0F8B7D] text-white font-bold"
                    >
                      Open Pass / Receipt
                    </a>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
