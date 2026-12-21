"use client";
import React, { useState, useEffect } from "react";
import { Search, Check, CheckCircle, Sparkles, Star, Loader2 } from "lucide-react";

export default function WorkOrderTracker() {
  const [workOrders, setWorkOrders] = useState<any[]>([]);
  const [selectedWoId, setSelectedWoId] = useState("");
  const [workLogs, setWorkLogs] = useState<any[]>([]);
  const [searchTerm, setSearchTerm] = useState("");
  const [loading, setLoading] = useState(true);
  const [verifying, setVerifying] = useState(false);

  const [csatRating, setCsatRating] = useState(5);
  const [assetRestored, setAssetRestored] = useState(true);
  const [reviewComment, setReviewComment] = useState("");
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  };

  async function loadWorkOrders() {
    setLoading(true);
    try {
      const res = await fetch("/api/work-orders");
      if (res.ok) {
        const data = await res.json();
        const list = Array.isArray(data.workOrders) ? data.workOrders : [];
        setWorkOrders(list);
        if (list.length > 0 && !selectedWoId) {
          setSelectedWoId(list[0].id);
        }
      }
    } catch {
      setWorkOrders([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadWorkOrders();
  }, []);

  useEffect(() => {
    if (!selectedWoId) {
      setWorkLogs([]);
      return;
    }
    fetch(`/api/vendor/work-logs?workOrderId=${encodeURIComponent(selectedWoId)}`)
      .then((r) => (r.ok ? r.json() : { logs: [] }))
      .then((data) => setWorkLogs(Array.isArray(data.logs) ? data.logs : []))
      .catch(() => setWorkLogs([]));
  }, [selectedWoId]);

  const filteredWos = workOrders.filter((w) => {
    if (!searchTerm.trim()) return true;
    const t = searchTerm.toLowerCase();
    return (
      String(w.id).toLowerCase().includes(t) ||
      String(w.vendor).toLowerCase().includes(t) ||
      String(w.property).toLowerCase().includes(t) ||
      String(w.title || "").toLowerCase().includes(t)
    );
  });

  const activeWo = workOrders.find((w) => w.id === selectedWoId) || filteredWos[0];

  const handleVerifyLog = async (logId: string) => {
    try {
      const res = await fetch("/api/vendor/work-logs", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: logId, clientVerified: true }),
      });
      if (res.ok) {
        setWorkLogs((prev) => prev.map((l) => (l.id === logId ? { ...l, clientVerified: true } : l)));
        showToast("Daily site log verified.");
      }
    } catch {
      showToast("Failed to verify site log.");
    }
  };

  const handleVerifyOutcome = async () => {
    if (!activeWo) return;
    if (!assetRestored) {
      showToast("Confirm outcome verification checkbox before releasing payout.");
      return;
    }
    setVerifying(true);
    try {
      // 1. Mark WO Completed
      await fetch("/api/work-orders", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: activeWo.id, status: "Completed", pct: 100 }),
      });

      // 2. Release Escrow Payout if held
      const payoutRes = await fetch("/api/payouts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "release_escrow", workOrderId: activeWo.id }),
      });

      // 3. Submit CSAT Review to vendor_reviews
      await fetch("/api/vendor/reviews", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workOrderId: activeWo.id,
          vendorName: activeWo.vendor,
          vendorEmail: activeWo.vendorEmail,
          propertyName: activeWo.property,
          qualityRating: csatRating,
          timelinessRating: csatRating,
          slaRating: csatRating,
          responsivenessRating: csatRating,
          professionalismRating: csatRating,
          comment: reviewComment.trim() || "Outcome verified upon Work Order completion.",
        }),
      });

      if (payoutRes.ok) {
        showToast(`Outcome verified, ${csatRating}-star CSAT recorded & Escrow payout released for ${activeWo.id}!`);
      } else {
        showToast(`Work Order ${activeWo.id} marked completed & CSAT recorded.`);
      }
      await loadWorkOrders();
    } catch {
      showToast("Network error verifying outcome.");
    } finally {
      setVerifying(false);
    }
  };

  const milestones = ["Issued", "Accepted", "Mobilization", "Work Executed", "Outcome Verified & Released"];
  const currentMilestone = activeWo?.status === "Completed" || activeWo?.status === "Closed" ? 4 : 3;

  return (
    <div className="flex flex-col gap-6 font-sans max-w-7xl mx-auto pb-12">
      {toast && (
        <div className="fixed bottom-6 right-6 z-50 bg-gray-900 text-white text-xs font-bold px-4 py-3 rounded-xl shadow-2xl flex items-center gap-2">
          <CheckCircle size={16} className="text-emerald-400" />
          <span>{toast}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-black text-gray-900">Work Orders &amp; Outcome-Based FM</h1>
          <p className="text-xs text-gray-500 mt-1">Track live maintenance execution, audit vendor site logs, and release escrow milestones.</p>
        </div>

        <span className="px-3 py-1.5 rounded-xl bg-teal-50 text-[#0F8B7D] font-bold text-xs border border-teal-100 flex items-center gap-1.5">
          <Sparkles size={13} /> Active Contracts: {workOrders.length}
        </span>
      </div>

      {/* Active Work Orders Table */}
      <div className="bg-white rounded-3xl border border-gray-200 p-6 shadow-sm">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-sm font-bold text-gray-900">Active Service Orders</h2>
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search orders, vendors..."
              className="pl-9 pr-4 py-2 rounded-xl border border-gray-200 text-xs focus:outline-none focus:border-[#0F8B7D] w-64"
            />
          </div>
        </div>

        {loading ? (
          <div className="py-10 flex items-center justify-center gap-2 text-xs text-gray-500">
            <Loader2 size={18} className="animate-spin text-[#0F8B7D]" /> Loading live Work Orders...
          </div>
        ) : filteredWos.length === 0 ? (
          <div className="py-12 text-center text-xs text-gray-500 border border-dashed border-gray-200 rounded-2xl">
            No Work Orders yet. Award an RFQ quotation in Quotations Compare to generate an escrow-backed Work Order.
          </div>
        ) : (
          <div className="border border-gray-200 rounded-2xl overflow-hidden text-xs">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-gray-200 bg-gray-50 text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                  <th className="py-3 px-4">WO ID &amp; TITLE</th>
                  <th className="py-3 px-4">VENDOR</th>
                  <th className="py-3 px-4">LOCATION</th>
                  <th className="py-3 px-4">VALUE</th>
                  <th className="py-3 px-4">ESCROW</th>
                  <th className="py-3 px-4">PROGRESS</th>
                  <th className="py-3 px-4 text-right">STATUS</th>
                </tr>
              </thead>
              <tbody>
                {filteredWos.map((wo) => (
                  <tr
                    key={wo.id}
                    onClick={() => setSelectedWoId(wo.id)}
                    className={`border-b border-gray-100 cursor-pointer hover:bg-gray-50/50 transition-colors ${activeWo?.id === wo.id ? "bg-teal-50/40" : ""}`}
                  >
                    <td className="py-3.5 px-4">
                      <span className="font-bold text-gray-900 block">{wo.id}</span>
                      <span className="text-[10px] text-teal-700 font-semibold">{wo.title || "FM Contract"}</span>
                    </td>
                    <td className="py-3.5 px-4 font-semibold text-gray-900">{wo.vendor}</td>
                    <td className="py-3.5 px-4 text-gray-600">{wo.property}</td>
                    <td className="py-3.5 px-4 font-semibold text-gray-900">{wo.contractValue}</td>
                    <td className="py-3.5 px-4">
                      <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-bold text-[10px]">
                        {wo.escrowStatus}
                      </span>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="flex items-center gap-2">
                        <div className="w-20 h-2 rounded-full bg-gray-200 overflow-hidden">
                          <div className="h-full rounded-full bg-[#0F8B7D]" style={{ width: `${wo.pct || 0}%` }} />
                        </div>
                        <span className="text-[10px] text-gray-500 font-semibold">{wo.pct || 0}%</span>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-teal-50 text-teal-700 border border-teal-200">
                        {wo.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Selected Work Order Deep-Dive */}
      {activeWo && (
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_380px] gap-6 items-start">
          <div className="bg-white rounded-3xl border border-gray-200 p-6 shadow-sm space-y-6 text-xs">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-gray-900">Work Order Lifecycle &amp; Outcome Sign-off — {activeWo.id}</h3>
                <p className="text-gray-400 text-[11px] mt-0.5">Vendor: {activeWo.vendor} • Property: {activeWo.property}</p>
              </div>
              <span className="px-3 py-1 rounded-full bg-blue-50 text-blue-700 font-bold text-xs border border-blue-200">
                {activeWo.status}
              </span>
            </div>

            <div className="flex items-center justify-between px-2">
              {milestones.map((m, idx) => (
                <div key={m} className="flex flex-col items-center">
                  <div className={`w-7 h-7 rounded-full flex items-center justify-center font-bold text-xs ${
                    idx <= currentMilestone ? "bg-[#0F8B7D] text-white" : "bg-gray-200 text-gray-500"
                  }`}>
                    {idx < currentMilestone ? "✓" : idx + 1}
                  </div>
                  <span className="text-[10px] font-semibold text-gray-600 mt-1 text-center">{m}</span>
                </div>
              ))}
            </div>

            {/* Outcome Evidence & CSAT */}
            <div className="p-4 bg-gray-50 rounded-2xl border border-gray-200 space-y-3">
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">OUTCOME VERIFICATION &amp; ESCROW RELEASE</p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    id="assetRestored"
                    checked={assetRestored}
                    onChange={(e) => setAssetRestored(e.target.checked)}
                    className="w-4 h-4 accent-[#0F8B7D]"
                  />
                  <label htmlFor="assetRestored" className="font-bold text-gray-800">
                    Work Completed &amp; SLA Verified
                  </label>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-gray-600 font-semibold">Vendor CSAT:</span>
                  <div className="flex gap-1 text-amber-400 cursor-pointer">
                    {[1, 2, 3, 4, 5].map((s) => (
                      <Star
                        key={s}
                        size={15}
                        onClick={() => setCsatRating(s)}
                        className={s <= csatRating ? "fill-amber-400" : "text-gray-300"}
                      />
                    ))}
                  </div>
                  <span className="font-bold text-gray-900">{csatRating}.0 / 5.0</span>
                </div>
              </div>

              <input
                value={reviewComment}
                onChange={(e) => setReviewComment(e.target.value)}
                placeholder="Optional inspection note before releasing payout..."
                className="w-full px-3.5 py-2 rounded-xl border border-gray-200 bg-white text-xs"
              />

              <div className="flex justify-end pt-2">
                <button
                  onClick={handleVerifyOutcome}
                  disabled={verifying}
                  className="px-6 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white font-bold shadow-md cursor-pointer flex items-center gap-1.5 disabled:opacity-60"
                >
                  <CheckCircle size={14} /> {verifying ? "Releasing..." : "Verify Outcome & Release Payout"}
                </button>
              </div>
            </div>
          </div>

          {/* Right: Submitted Daily Site Logs */}
          <div className="bg-white rounded-3xl border border-gray-200 p-6 shadow-sm space-y-4 text-xs">
            <div className="border-b border-gray-100 pb-3">
              <h3 className="text-sm font-bold text-gray-900">Vendor Daily Site Logs</h3>
              <p className="text-gray-400 text-[10px]">Submitted checklists &amp; technician attendance</p>
            </div>

            {workLogs.length === 0 ? (
              <p className="text-xs text-gray-400 py-6 text-center">
                No site logs submitted by vendor for {activeWo.id} yet.
              </p>
            ) : (
              <div className="space-y-3">
                {workLogs.map((log: any) => (
                  <div key={log.id} className="p-3 rounded-xl border border-gray-200 bg-gray-50 space-y-1.5">
                    <div className="flex justify-between items-center">
                      <span className="font-bold text-gray-900">{log.logDate} · {log.shift}</span>
                      {log.clientVerified ? (
                        <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-bold text-[10px]">
                          Verified ✓
                        </span>
                      ) : (
                        <button
                          onClick={() => handleVerifyLog(log.id)}
                          className="px-2.5 py-0.5 rounded bg-[#0F8B7D] text-white font-bold text-[10px] cursor-pointer"
                        >
                          Verify Log
                        </button>
                      )}
                    </div>
                    <p className="text-[11px] text-gray-600">
                      Attendance: {log.attendancePresent}/{log.attendanceTotal} · Tasks Done: {Array.isArray(log.checklistItems) ? log.checklistItems.filter((c: any) => c.checked).length : 0}/{Array.isArray(log.checklistItems) ? log.checklistItems.length : 0}
                    </p>
                    {log.notes && <p className="text-[11px] text-gray-500">{log.notes}</p>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
