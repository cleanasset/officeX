"use client";
import React, { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle, Send, Clock, Loader2 } from "lucide-react";

export default function QuoteSubmissionForm() {
  const router = useRouter();
  const [rfqs, setRfqs] = useState<any[]>([]);
  const [selectedRfqId, setSelectedRfqId] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const [vendorName, setVendorName] = useState("");
  const [timeline, setTimeline] = useState("15 Days Mobilization");
  const [warranty, setWarranty] = useState("12 Months Comprehensive");
  const [emergencySla, setEmergencySla] = useState("2 Hours");
  const [notes, setNotes] = useState("");
  const [items, setItems] = useState([
    { name: "Manpower Costs (Technicians)", qty: 2, rate: 25000 },
    { name: "Materials & Consumables", qty: 1, rate: 45000 },
    { name: "Equipment Charges (Spares)", qty: 1, rate: 35000 },
    { name: "Overheads & Admin Fee", qty: 1, rate: 15000 }
  ]);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  };

  useEffect(() => {
    const params = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
    const requestedRfqId = params?.get("rfqId") || "";
    fetch("/api/rfqs?scope=vendor")
      .then((r) => (r.ok ? r.json() : { rfqs: [] }))
      .then((data) => {
        const list = Array.isArray(data.rfqs) ? data.rfqs : [];
        setRfqs(list);
        if (requestedRfqId && list.some((r: any) => r.id === requestedRfqId)) {
          setSelectedRfqId(requestedRfqId);
        } else if (list.length > 0) {
          setSelectedRfqId(list[0].id);
        }
      })
      .catch(() => setRfqs([]))
      .finally(() => setLoading(false));
  }, []);

  const updateRate = (idx: number, rate: number) => {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, rate: Math.max(0, rate) } : it)));
  };

  const updateQty = (idx: number, qty: number) => {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, qty: Math.max(0, qty) } : it)));
  };

  const subtotal = items.reduce((sum, item) => sum + item.qty * item.rate, 0);
  const activeRfq = rfqs.find((r) => r.id === selectedRfqId) || rfqs[0];

  const submitQuote = async (status: "submitted" | "draft") => {
    if (!activeRfq) {
      showToast("Please select an open RFQ to quote.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/rfqs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "submit_quote",
          rfqId: activeRfq.id,
          vendorName: vendorName.trim() || undefined,
          monthlyAmount: subtotal,
          bidAmount: `₹${(subtotal * 12).toLocaleString("en-IN")}`,
          boqItems: items,
          timeline,
          warranty,
          emergencySla,
          notes,
          status,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        showToast(
          status === "draft"
            ? `Draft quotation saved for ${activeRfq.id}.`
            : `Official quotation (₹${subtotal.toLocaleString("en-IN")}/mo) submitted for ${activeRfq.id}!`
        );
        if (status === "submitted") {
          setTimeout(() => router.push("/vendor/rfqs"), 1500);
        }
      } else {
        showToast(data.error || "Failed to submit quotation.");
      }
    } catch {
      showToast("Network error submitting quotation.");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-[300px] flex items-center justify-center gap-2 text-xs font-bold text-gray-500">
        <Loader2 size={20} className="animate-spin text-[#0F8B7D]" /> Loading open commercial RFQs...
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6 font-sans max-w-5xl mx-auto pb-10">
      {toast && (
        <div className="fixed bottom-6 right-6 z-50 bg-gray-900 text-white text-xs font-bold px-4 py-3 rounded-xl shadow-2xl flex items-center gap-2">
          <CheckCircle size={16} className="text-emerald-400" />
          <span>{toast}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-black text-gray-900">Submit Service Quotation</h1>
          <p className="text-sm text-gray-500 mt-1">Select an active RFQ and enter itemized monthly BOQ rates.</p>
        </div>
        <select
          value={selectedRfqId}
          onChange={(e) => setSelectedRfqId(e.target.value)}
          className="px-4 py-2 rounded-xl border border-gray-200 bg-white text-xs font-bold text-gray-800 max-w-xs"
        >
          {rfqs.length === 0 ? (
            <option value="">No Open RFQs Available</option>
          ) : (
            rfqs.map((r) => (
              <option key={r.id} value={r.id}>
                {r.id} — {r.title}
              </option>
            ))
          )}
        </select>
      </div>

      {/* Main Quote Card */}
      {!activeRfq ? (
        <div className="bg-white rounded-2xl border border-dashed border-gray-300 p-10 text-center text-xs text-gray-500">
          No open RFQs currently match your bidding queue. Publish an RFQ from Property Marketplace first.
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-gray-200 p-8 shadow-sm space-y-6">
          {/* RFQ Context Header */}
          <div className="grid grid-cols-1 md:grid-cols-[1fr_340px] gap-6 pb-6 border-b border-gray-100">
            <div>
              <h2 className="text-lg font-bold text-gray-900">{activeRfq.title}</h2>
              <div className="flex flex-wrap items-center gap-4 text-xs text-gray-500 mt-2">
                <span>🏢 {activeRfq.property}</span>
                <span>⚡ {activeRfq.category}</span>
                <span className="text-red-500 font-semibold flex items-center gap-1">
                  <Clock size={13} /> Deadline: {activeRfq.deadline}
                </span>
              </div>
            </div>

            <div className="bg-gray-50/80 rounded-xl p-4 border border-gray-100">
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">SCOPE OF WORK</p>
              <p className="text-xs text-gray-600 mt-1 leading-relaxed">{activeRfq.scopeOfWork || activeRfq.desc}</p>
            </div>
          </div>

          {/* Vendor Metadata */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 text-xs">
            <div>
              <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1">BIDDING VENDOR NAME</label>
              <input
                value={vendorName}
                onChange={(e) => setVendorName(e.target.value)}
                placeholder="Your Registered Company"
                className="w-full px-3 py-2 rounded-xl border border-gray-200"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1">MOBILIZATION</label>
              <input
                value={timeline}
                onChange={(e) => setTimeline(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-gray-200"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1">EMERGENCY SLA</label>
              <input
                value={emergencySla}
                onChange={(e) => setEmergencySla(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-gray-200"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1">WARRANTY</label>
              <input
                value={warranty}
                onChange={(e) => setWarranty(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-gray-200"
              />
            </div>
          </div>

          {/* Cost Breakdown Table */}
          <div className="space-y-4">
            <h3 className="text-sm font-bold text-gray-900">Cost Breakdown</h3>

            <div className="border border-gray-200 rounded-xl overflow-hidden">
              <div className="grid grid-cols-[1fr_120px_160px_140px] bg-gray-50/60 p-3 text-[10px] font-bold text-gray-400 uppercase tracking-wider border-b border-gray-200">
                <div>ITEM DESCRIPTION</div>
                <div className="text-center">QTY / MONTH</div>
                <div className="text-center">UNIT RATE</div>
                <div className="text-right pr-4">TOTAL AMOUNT</div>
              </div>

              <div className="divide-y divide-gray-100">
                {items.map((item, idx) => (
                  <div key={item.name} className="grid grid-cols-[1fr_120px_160px_140px] p-4 items-center text-xs">
                    <span className="font-semibold text-gray-800">{item.name}</span>
                    <div className="flex justify-center">
                      <input
                        type="number"
                        value={item.qty}
                        onChange={(e) => updateQty(idx, Number(e.target.value))}
                        className="w-16 px-2.5 py-1.5 text-center border border-gray-200 rounded-lg text-xs font-semibold"
                      />
                    </div>
                    <div className="flex justify-center">
                      <div className="relative w-28">
                        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400">₹</span>
                        <input
                          type="number"
                          value={item.rate}
                          onChange={(e) => updateRate(idx, Number(e.target.value))}
                          className="w-full pl-6 pr-2.5 py-1.5 border border-gray-200 rounded-lg text-xs font-semibold"
                        />
                      </div>
                    </div>
                    <span className="text-right font-bold text-gray-900 pr-4">
                      ₹{(item.qty * item.rate).toLocaleString("en-IN")}
                    </span>
                  </div>
                ))}
              </div>

              <div className="p-4 bg-gray-50/60 border-t border-gray-200 flex justify-between items-center pr-4">
                <span className="text-xs font-bold text-gray-500 pl-2">Monthly Subtotal (+ 18% GST auto-calculated):</span>
                <span className="text-lg font-black text-gray-900">
                  ₹{subtotal.toLocaleString("en-IN")} <span className="text-xs font-normal text-gray-400">/mo</span>
                </span>
              </div>
            </div>
          </div>

          <div>
            <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1">PROPOSAL NOTES</label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Compliance coverage (PF/ESIC), escalation matrix, exclusions..."
              className="w-full px-3.5 py-2 rounded-xl border border-gray-200 text-xs h-20 resize-none"
            />
          </div>
        </div>
      )}

      {/* Bottom Actions Bar */}
      <div className="bg-white rounded-2xl border border-gray-200 p-4 px-8 shadow-sm flex items-center justify-end gap-4">
        <button
          type="button"
          onClick={() => router.push("/vendor/rfqs")}
          className="px-6 py-2.5 rounded-xl border border-gray-200 text-xs font-bold text-gray-600 hover:bg-gray-50"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={submitting || !activeRfq}
          onClick={() => submitQuote("draft")}
          className="px-6 py-2.5 rounded-xl border border-gray-200 text-xs font-bold text-gray-700 hover:bg-gray-50 cursor-pointer disabled:opacity-50"
        >
          Save Draft
        </button>
        <button
          type="button"
          disabled={submitting || !activeRfq}
          onClick={() => submitQuote("submitted")}
          className="px-8 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white text-xs font-bold shadow-md cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
        >
          <Send size={13} /> {submitting ? "Submitting..." : "Submit Quotation"}
        </button>
      </div>
    </div>
  );
}
