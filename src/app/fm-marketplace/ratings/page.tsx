"use client";
import React, { useState, useEffect } from "react";
import Link from "next/link";
import { CheckCircle, Eye, Send } from "lucide-react";

export default function VendorRatingSystem() {
  const [workOrders, setWorkOrders] = useState<any[]>([]);
  const [selectedWoId, setSelectedWoId] = useState("");
  const [vendorName, setVendorName] = useState("");
  const [reviews, setReviews] = useState<any[]>([]);
  const [scores, setScores] = useState<Record<string, number>>({
    "Quality of Work": 5,
    "Timeliness": 5,
    "Professionalism": 5,
    "SLA Compliance": 5,
    "Communication": 5
  });

  const [notes, setNotes] = useState("");
  const [recommend, setRecommend] = useState(true);
  const [rehire, setRehire] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  useEffect(() => {
    fetch("/api/work-orders")
      .then((r) => (r.ok ? r.json() : { workOrders: [] }))
      .then((data) => {
        const list = Array.isArray(data.workOrders) ? data.workOrders : [];
        setWorkOrders(list);
        if (list.length > 0) {
          setSelectedWoId(list[0].id);
          setVendorName(list[0].vendor || "");
        }
      })
      .catch(() => {});

    fetch("/api/vendor/reviews")
      .then((r) => (r.ok ? r.json() : { reviews: [] }))
      .then((data) => setReviews(Array.isArray(data.reviews) ? data.reviews : []))
      .catch(() => {});
  }, []);

  const setRating = (crit: string, val: number) => {
    setScores({ ...scores, [crit]: val });
  };

  const overall = (
    (scores["Quality of Work"] +
      scores["Timeliness"] +
      scores["Professionalism"] +
      scores["SLA Compliance"] +
      scores["Communication"]) /
    5
  );

  const selectedWo = workOrders.find((w) => w.id === selectedWoId);

  const handleSubmit = async () => {
    const targetVendor = (selectedWo?.vendor || vendorName).trim();
    if (!targetVendor) {
      showToast("Please select a Work Order or enter vendor name.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/vendor/reviews", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workOrderId: selectedWo?.id || undefined,
          vendorName: targetVendor,
          vendorEmail: selectedWo?.vendorEmail || undefined,
          propertyName: selectedWo?.property || undefined,
          qualityRating: scores["Quality of Work"],
          timelinessRating: scores["Timeliness"],
          slaRating: scores["SLA Compliance"],
          responsivenessRating: scores["Communication"],
          professionalismRating: scores["Professionalism"],
          comment: notes.trim(),
          recommend,
          rehire,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setReviews((prev) => [data.review, ...prev]);
        setNotes("");
        showToast(`Verified ${overall.toFixed(1)}★ rating recorded for ${targetVendor}!`);
      } else {
        showToast(data.error || "Failed to submit rating.");
      }
    } catch {
      showToast("Network error submitting rating.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex flex-col gap-6 font-sans max-w-5xl mx-auto pb-12">
      {toast && (
        <div className="fixed bottom-6 right-6 z-50 bg-gray-900 text-white text-xs font-bold px-4 py-3 rounded-xl shadow-2xl flex items-center gap-2">
          <CheckCircle size={16} className="text-emerald-400" />
          <span>{toast}</span>
        </div>
      )}

      <div>
        <h1 className="text-2xl font-black text-gray-900">Vendor Performance Rating</h1>
        <p className="text-sm text-gray-500 mt-1">Evaluate completed Work Orders across 5 verified SLA dimensions.</p>
      </div>

      {/* Work Order & Vendor Selector */}
      <div className="bg-white rounded-2xl border border-gray-200 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
        <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div>
            <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1">SELECT WORK ORDER</label>
            <select
              value={selectedWoId}
              onChange={(e) => {
                setSelectedWoId(e.target.value);
                const found = workOrders.find((w) => w.id === e.target.value);
                if (found) setVendorName(found.vendor || "");
              }}
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-white font-semibold"
            >
              <option value="">Manual Vendor Entry...</option>
              {workOrders.map((w) => (
                <option key={w.id} value={w.id}>{w.id} — {w.vendor} ({w.property})</option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1">VENDOR NAME</label>
            <input
              value={selectedWo?.vendor || vendorName}
              onChange={(e) => setVendorName(e.target.value)}
              placeholder="Enter FM Vendor Company Name"
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200"
            />
          </div>
        </div>

        <Link
          href="/fm-marketplace/work-orders"
          className="px-4 py-2.5 rounded-xl border border-gray-200 text-xs font-bold text-gray-700 hover:bg-gray-50 flex items-center gap-1.5 shrink-0"
        >
          <Eye size={14} /> View Work Orders
        </Link>
      </div>

      {/* Rating Dimensions Grid */}
      <div className="grid grid-cols-1 md:grid-cols-[300px_1fr] gap-6">
        <div className="bg-white rounded-2xl border border-gray-200 p-6 flex flex-col items-center justify-center text-center shadow-sm">
          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-4">COMPUTED VENDOR SCORE</p>

          <div className="relative w-36 h-36 mb-3">
            <svg viewBox="0 0 36 36" className="w-full h-full transform -rotate-90">
              <path d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831" fill="none" stroke="#e5e7eb" strokeWidth="3" />
              <path d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831" fill="none" stroke="#0F8B7D" strokeWidth="3.2" strokeDasharray={`${Math.round((overall / 5) * 100)}, 100`} strokeLinecap="round" />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-3xl font-black text-gray-900">{overall.toFixed(1)}</span>
              <span className="text-xs text-gray-400 font-semibold">/ 5.0</span>
            </div>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-gray-200 p-6 shadow-sm space-y-4">
          <h2 className="text-base font-bold text-gray-900">Performance Criteria</h2>
          <div className="space-y-4 pt-2">
            {[
              { name: "Quality of Work", sub: "Adherence to technical specifications" },
              { name: "Timeliness", sub: "Punctuality and completion within SLA" },
              { name: "Professionalism", sub: "Staff conduct on premises" },
              { name: "SLA Compliance", sub: "Met contractual obligations" },
              { name: "Communication", sub: "Clarity and frequency of updates" }
            ].map((crit) => (
              <div key={crit.name} className="flex items-center justify-between border-b border-gray-100 pb-3">
                <div>
                  <p className="text-xs font-bold text-gray-800">{crit.name}</p>
                  <p className="text-[11px] text-gray-400">{crit.sub}</p>
                </div>
                <div className="flex gap-1 text-amber-400 cursor-pointer text-lg">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <button
                      key={star}
                      type="button"
                      onClick={() => setRating(crit.name, star)}
                      className="hover:scale-125 transition-transform"
                    >
                      {star <= (scores[crit.name] || 0) ? "★" : "☆"}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Qualitative Feedback */}
      <div className="bg-white rounded-2xl border border-gray-200 p-6 shadow-sm space-y-5">
        <h2 className="text-base font-bold text-gray-900">Qualitative Feedback</h2>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Provide context regarding the vendor's SLA adherence and execution..."
          className="w-full px-4 py-3 rounded-xl border border-gray-200 text-xs resize-none h-24"
        />

        <div className="grid grid-cols-2 gap-4">
          <label className="p-4 border border-gray-200 rounded-xl flex items-center justify-between cursor-pointer">
            <div>
              <p className="text-xs font-bold text-gray-900">Recommend to others?</p>
              <p className="text-[10px] text-gray-400">Visible on marketplace</p>
            </div>
            <input type="checkbox" checked={recommend} onChange={(e) => setRecommend(e.target.checked)} className="w-5 h-5 accent-[#0F8B7D]" />
          </label>
          <label className="p-4 border border-gray-200 rounded-xl flex items-center justify-between cursor-pointer">
            <div>
              <p className="text-xs font-bold text-gray-900">Rehire vendor?</p>
              <p className="text-[10px] text-gray-400">Internal metric only</p>
            </div>
            <input type="checkbox" checked={rehire} onChange={(e) => setRehire(e.target.checked)} className="w-5 h-5 accent-[#0F8B7D]" />
          </label>
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            disabled={submitting}
            onClick={handleSubmit}
            className="px-8 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white text-xs font-bold shadow-md cursor-pointer flex items-center gap-1.5 disabled:opacity-60"
          >
            <Send size={13} /> {submitting ? "Saving Rating..." : "Submit Official Rating"}
          </button>
        </div>
      </div>

      {/* Previously Submitted Reviews */}
      {reviews.length > 0 && (
        <div className="bg-white rounded-2xl border border-gray-200 p-6 space-y-3">
          <h3 className="text-sm font-bold text-gray-900">Submitted Vendor Ratings ({reviews.length})</h3>
          {reviews.map((r) => (
            <div key={r.id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between text-xs">
              <div>
                <p className="font-bold text-gray-900">{r.vendorName} {r.workOrderId ? `(${r.workOrderId})` : ""}</p>
                <p className="text-gray-500 text-[11px]">{r.comment || "No comment"}</p>
              </div>
              <span className="font-black text-[#0F8B7D]">{Number(r.overallRating).toFixed(1)} ★</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
