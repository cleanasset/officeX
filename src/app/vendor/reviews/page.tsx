"use client";
import React, { useState, useEffect } from "react";
import { Star, Download, ShieldCheck, Zap, Award, Loader2 } from "lucide-react";

export default function VendorReviewsAndRatings() {
  const [filter, setFilter] = useState("All Ratings");
  const [sort, setSort] = useState("Newest First");
  const [reviews, setReviews] = useState<any[]>([]);
  const [summary, setSummary] = useState({
    totalReviews: 0,
    overallAvg: 0,
    qualityPct: 0,
    timelinessPct: 0,
    slaPct: 0,
    responsivenessPct: 0,
    professionalismPct: 0,
    recommendPct: 0,
  });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/vendor/reviews?scope=vendor")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.success) {
          setReviews(Array.isArray(data.reviews) ? data.reviews : []);
          if (data.summary) setSummary(data.summary);
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const filteredReviews = reviews
    .filter((r) => {
      const score = Number(r.overallRating || 0);
      if (filter === "5 Stars") return score >= 4.9;
      if (filter === "4 Stars & above") return score >= 4.0;
      return true;
    })
    .sort((a, b) => {
      if (sort === "Highest Rating") return Number(b.overallRating) - Number(a.overallRating);
      if (sort === "Lowest Rating") return Number(a.overallRating) - Number(b.overallRating);
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

  const exportCsv = () => {
    const headers = ["Work Order", "Vendor", "Property", "Overall", "Quality", "Timeliness", "SLA", "Comment"];
    const rows = filteredReviews.map((r) => [
      r.workOrderId || "-",
      `"${r.vendorName || ""}"`,
      `"${r.propertyName || ""}"`,
      r.overallRating,
      r.qualityRating,
      r.timelinessRating,
      r.slaRating,
      `"${String(r.comment || "").replace(/"/g, "'")}"`,
    ]);
    const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `OfficeX_Vendor_Reviews_${new Date().toISOString().split("T")[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-col gap-6 font-sans">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-black text-gray-900">Reviews &amp; Ratings</h1>
          <p className="text-sm text-gray-500 mt-1">Verified client ratings linked to completed Work Orders.</p>
        </div>
        <button
          onClick={exportCsv}
          className="px-5 py-2.5 rounded-xl border border-gray-200 text-xs font-bold text-gray-700 hover:bg-gray-50 flex items-center gap-2 cursor-pointer"
        >
          <Download size={14} /> Export Report
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-6">
        <div className="space-y-6">
          <div className="bg-white rounded-2xl border border-gray-200 p-6 text-center">
            <p className="text-xs font-bold text-gray-400 uppercase tracking-wider">Overall Score</p>
            <div className="text-5xl font-black text-gray-900 mt-2">
              {summary.totalReviews > 0 ? summary.overallAvg.toFixed(1) : "—"}
              <span className="text-xl text-gray-400 font-normal">/5.0</span>
            </div>
            <p className="text-xs text-gray-500 mt-2">Based on {summary.totalReviews} verified review(s)</p>
          </div>

          <div className="bg-white rounded-2xl border border-gray-200 p-6 space-y-4">
            <h3 className="text-xs font-bold text-gray-400 uppercase tracking-wider">Performance Metrics</h3>
            <div className="space-y-3 text-xs">
              {[
                { label: "Work Quality", val: summary.qualityPct, color: "bg-[#0F8B7D]" },
                { label: "Timeliness", val: summary.timelinessPct, color: "bg-blue-600" },
                { label: "SLA Compliance", val: summary.slaPct, color: "bg-[#0F8B7D]" },
                { label: "Responsiveness", val: summary.responsivenessPct, color: "bg-blue-600" },
                { label: "Professionalism", val: summary.professionalismPct, color: "bg-[#0F8B7D]" },
              ].map((m) => (
                <div key={m.label}>
                  <div className="flex justify-between font-semibold mb-1">
                    <span className="text-gray-700">{m.label}</span>
                    <span className="text-gray-900 font-bold">{m.val}%</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-gray-100 overflow-hidden">
                    <div className={`h-full ${m.color} rounded-full`} style={{ width: `${m.val}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-gray-200 p-6 space-y-3">
            <h3 className="text-xs font-bold text-gray-400 uppercase tracking-wider">Vendor Standing</h3>
            <div className="flex items-center gap-3 p-3 rounded-xl bg-amber-50/70 border border-amber-200 text-xs font-bold text-amber-900">
              <Award size={18} className="text-amber-500" />
              {summary.overallAvg >= 4.5 ? "Gold Tier Performance" : "Verified Marketplace Partner"}
            </div>
            <div className="flex items-center gap-3 p-3 rounded-xl bg-teal-50/70 border border-teal-200 text-xs font-bold text-teal-900">
              <Zap size={18} className="text-[#0F8B7D]" /> SLA Standing: {summary.slaPct}%
            </div>
            <div className="flex items-center gap-3 p-3 rounded-xl bg-blue-50/70 border border-blue-200 text-xs font-bold text-blue-900">
              <ShieldCheck size={18} className="text-blue-500" /> Recommend Rate: {summary.recommendPct}%
            </div>
          </div>
        </div>

        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-gray-900">Client Feedback</h2>
            <div className="flex gap-2">
              <select
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                className="px-3 py-1.5 rounded-xl border border-gray-200 text-xs font-semibold text-gray-700 bg-white"
              >
                <option>All Ratings</option>
                <option>5 Stars</option>
                <option>4 Stars &amp; above</option>
              </select>
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value)}
                className="px-3 py-1.5 rounded-xl border border-gray-200 text-xs font-semibold text-gray-700 bg-white"
              >
                <option>Newest First</option>
                <option>Highest Rating</option>
                <option>Lowest Rating</option>
              </select>
            </div>
          </div>

          {loading ? (
            <div className="bg-white rounded-2xl border border-gray-200 p-10 flex items-center justify-center gap-2 text-xs text-gray-500">
              <Loader2 size={16} className="animate-spin text-[#0F8B7D]" /> Loading verified reviews...
            </div>
          ) : filteredReviews.length === 0 ? (
            <div className="bg-white rounded-2xl border border-dashed border-gray-300 p-10 text-center text-xs text-gray-500">
              No client ratings submitted yet. Verified reviews will appear here after Property Managers rate completed Work Orders.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredReviews.map((r) => (
                <div key={r.id} className="bg-white rounded-2xl border border-gray-200 p-5 space-y-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm font-bold text-gray-900">{r.propertyName || r.reviewerEmail}</p>
                      <p className="text-[11px] text-gray-500">
                        {r.workOrderId ? `Work Order: ${r.workOrderId} · ` : ""}
                        {new Date(r.createdAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold">
                      <Star size={12} className="fill-amber-400 text-amber-400" />
                      <span>{Number(r.overallRating).toFixed(1)}</span>
                    </div>
                  </div>
                  {r.comment && <p className="text-xs text-gray-700 leading-relaxed">{r.comment}</p>}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
