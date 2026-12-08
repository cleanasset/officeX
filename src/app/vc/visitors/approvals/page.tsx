"use client";

import { getClientAuthHeaders } from "@/lib/auth-storage";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import {
  CheckCircle,
  XCircle,
  Clock,
  User,
  Building,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Sparkles,
  RefreshCw,
  Loader2,
  AlertCircle,
} from "lucide-react";

export default function VisitorApprovalQueuePage() {
  const [approvals, setApprovals] = useState<any[]>([]);
  const [activeTab, setActiveTab] = useState<"pending" | "arriving">("pending");
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [actionModal, setActionModal] = useState<{
    mode: "rejected" | "delegated" | "modified";
    item: any;
  } | null>(null);
  const [actionReason, setActionReason] = useState("");
  const [delegateEmail, setDelegateEmail] = useState("");
  const [delegateName, setDelegateName] = useState("");
  const [modFloor, setModFloor] = useState("");
  const [modEndTime, setModEndTime] = useState("");

  const fetchApprovals = async () => {
    setLoading(true);
    try {
      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "default_org" : "default_org";
      const res = await fetch(
        `/api/vc/visitors/approvals?orgId=${encodeURIComponent(org)}&scope=all_recent`,
        { headers: getClientAuthHeaders() }
      );
      const json = await res.json();
      if (json.success && Array.isArray(json.data)) {
        setApprovals(json.data);
      }
    } catch (err) {
      console.error("Error fetching approvals:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchApprovals();
  }, []);

  const handleDecision = async (
    visitId: string,
    decision: "approved" | "rejected" | "waiting" | "security_assist" | "delegated" | "modified",
    extra?: Record<string, any>
  ) => {
    setProcessingId(visitId);
    try {
      const res = await fetch("/api/vc/visitors/approvals", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          visitId,
          decision,
          requireRejectReason: decision === "rejected",
          reason: extra?.reason || `Decision executed via web console: ${decision.toUpperCase()}`,
          ...extra,
        }),
      });

      const json = await res.json();
      if (json.success) {
        await fetchApprovals();
        setActionModal(null);
        setActionReason("");
        setNotice(`Visit action "${decision.replace("_", " ").toUpperCase()}" recorded and logged.`);
        setTimeout(() => setNotice(""), 4000);
      } else {
        alert(json.message || "Failed to process decision");
      }
    } catch (err) {
      console.error("Decision error:", err);
      alert("Network error processing decision");
    } finally {
      setProcessingId(null);
    }
  };

  const pendingItems = approvals.filter((a) => a.approvalStatus === "pending");
  const arrivingItems = approvals.filter((a) => a.status === "checked_in" || a.status === "overstay");
  const visibleItems = activeTab === "pending" ? pendingItems : arrivingItems;

  return (
    <div className="space-y-6 animate-fadeIn">
      {notice && (
        <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-500/40 text-emerald-800 text-xs font-semibold flex items-center gap-2 shadow-2xl animate-bounce">
          <CheckCircle2 className="w-4 h-4 text-[#0D7B6C]" />
          <span>{notice}</span>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Link href="/vc/dashboard" className="hover:text-[#0D7B6C]">Dashboard</Link>
            <span>/</span>
            <span className="text-amber-600 font-bold">Approval Queue</span>
          </div>
          <h1 className="text-2xl font-black text-slate-900 mt-1">Host & Security Approvals</h1>
          <p className="text-xs text-slate-500">
            Review pending visitor access requests, high-risk contractor visits, and unannounced walk-ins.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex p-1 bg-slate-100 rounded-xl border border-slate-200 text-xs">
            <button
              type="button"
              onClick={() => setActiveTab("pending")}
              className={`px-3 py-1.5 rounded-lg font-bold transition-all cursor-pointer ${
                activeTab === "pending"
                  ? "bg-[#0D7B6C] text-white shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Pending Approvals ({pendingItems.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("arriving")}
              className={`px-3 py-1.5 rounded-lg font-bold transition-all cursor-pointer ${
                activeTab === "arriving"
                  ? "bg-[#0D7B6C] text-white shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Arriving / Inside For Host ({arrivingItems.length})
            </button>
          </div>
          <button
            type="button"
            onClick={fetchApprovals}
            disabled={loading}
            className="p-2 rounded-xl bg-white border border-slate-200 text-slate-700 hover:text-slate-900 cursor-pointer"
            title="Refresh"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {loading && approvals.length === 0 ? (
        <div className="p-12 text-center text-slate-500">
          <Loader2 className="w-6 h-6 animate-spin mx-auto text-[#0D7B6C] mb-2" />
          <div>Checking live host inbox &amp; approval queue...</div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {visibleItems.length > 0 ? (
            visibleItems.map((item) => (
              <div
                key={item.visitId}
                className="p-5 rounded-2xl bg-white border border-slate-200 hover:border-slate-300 space-y-4 shadow-xl"
              >
                <div className="flex items-start justify-between">
                  <div>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase tracking-wider ${
                      item.riskLevel === "critical" || item.riskLevel === "high"
                        ? "bg-rose-500/20 text-rose-600 border border-rose-500/30"
                        : "bg-blue-500/20 text-[#0D7B6C] border border-blue-500/30"
                    }`}>
                      {item.riskLevel?.toUpperCase()} RISK • {item.visitorType?.toUpperCase()}
                    </span>
                    <div className="text-base font-extrabold text-slate-900 mt-1.5">{item.visitorName}</div>
                    <div className="text-xs text-slate-500">{item.company || "Individual"} • {item.mobile}</div>
                  </div>
                  <div className="text-right text-[11px] text-slate-500 font-mono">
                    {new Date(item.visitStart).toLocaleDateString([], { month: "short", day: "numeric" })}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                  <div>
                    <span className="text-slate-500 text-[11px]">Building &amp; Host:</span>
                    <div className="text-slate-900 font-semibold">{item.hostName || "Reception Desk"}</div>
                    <div className="text-[11px] text-[#0D7B6C]">{item.propertyName || "OfficeX Facility"}</div>
                  </div>
                  <div>
                    <span className="text-slate-500 text-[11px]">Tenant / Zone:</span>
                    <div className="text-slate-900 font-semibold">{item.tenantName || item.floor || "Lobby"}</div>
                    {item.hostActionStatus && (
                      <div className="text-[10px] font-bold uppercase text-amber-700 mt-0.5">
                        Host Status: {item.hostActionStatus.replace("_", " ")}
                      </div>
                    )}
                  </div>
                  <div className="col-span-2 pt-1 border-t border-slate-200">
                    <span className="text-slate-500 text-[11px]">Purpose:</span>
                    <div className="text-slate-800">{item.purpose || "Business Meeting"}</div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    disabled={processingId === item.visitId}
                    onClick={() => handleDecision(item.visitId, "waiting", { reason: "Host asked visitor to wait in reception" })}
                    className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 text-[11px] font-semibold cursor-pointer"
                  >
                    Ask to Wait
                  </button>
                  <button
                    type="button"
                    disabled={processingId === item.visitId}
                    onClick={() => handleDecision(item.visitId, "security_assist", { reason: "Host requested security assistance / escort" })}
                    className="px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 text-[11px] font-semibold cursor-pointer"
                  >
                    Security Assist
                  </button>
                  {activeTab === "pending" && (
                    <>
                      <button
                        type="button"
                        disabled={processingId === item.visitId}
                        onClick={() => {
                          setModFloor(item.floor || "Main Lobby");
                          setModEndTime(item.visitEnd ? new Date(item.visitEnd).toISOString().slice(0, 16) : "");
                          setActionModal({ mode: "modified", item });
                        }}
                        className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 text-[11px] font-semibold cursor-pointer"
                      >
                        Modify
                      </button>
                      <button
                        type="button"
                        disabled={processingId === item.visitId}
                        onClick={() => setActionModal({ mode: "delegated", item })}
                        className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 text-[11px] font-semibold cursor-pointer"
                      >
                        Delegate
                      </button>
                      <button
                        type="button"
                        disabled={processingId === item.visitId}
                        onClick={() => setActionModal({ mode: "rejected", item })}
                        className="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-bold transition-all disabled:opacity-50 cursor-pointer"
                      >
                        Reject
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    disabled={processingId === item.visitId}
                    onClick={() =>
                      handleDecision(
                        item.visitId,
                        "approved",
                        activeTab === "arriving"
                          ? { reason: "Host accepted arriving guest (VC-06)" }
                          : undefined
                      )
                    }
                    className="px-4 py-2 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white text-xs font-bold shadow-sm transition-all flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                  >
                    {processingId === item.visitId ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle className="w-3.5 h-3.5" />}
                    <span>{activeTab === "arriving" ? "Accept Guest" : "Approve Pass"}</span>
                  </button>
                </div>
              </div>
            ))
          ) : (
            <div className="col-span-2 p-12 text-center text-slate-500 bg-white rounded-3xl border border-slate-200">
              <CheckCircle2 className="w-10 h-10 mx-auto text-emerald-500 mb-2 opacity-60" />
              <div className="font-bold text-slate-900 text-base">
                {activeTab === "pending" ? "Approval Queue is Clear" : "No Arriving Guests Inside"}
              </div>
              <div className="text-xs text-slate-500 mt-1">
                {activeTab === "pending"
                  ? "No visitors or contractors are currently waiting for authorization."
                  : "Checked-in guests awaiting host arrival action (VC-06) will appear here."}
              </div>
            </div>
          )}
        </div>
      )}
      {actionModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 w-full max-w-md shadow-2xl space-y-4">
            <h3 className="text-base font-black text-slate-900">
              {actionModal.mode === "rejected"
                ? `Reject Visit — ${actionModal.item.visitorName}`
                : actionModal.mode === "delegated"
                ? `Delegate Approval — ${actionModal.item.visitorName}`
                : `Modify Visit — ${actionModal.item.visitorName}`}
            </h3>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (actionModal.mode === "rejected") {
                  handleDecision(actionModal.item.visitId, "rejected", { reason: actionReason });
                } else if (actionModal.mode === "delegated") {
                  handleDecision(actionModal.item.visitId, "delegated", {
                    delegatedToName: delegateName,
                    delegatedToEmail: delegateEmail,
                    reason: actionReason || `Delegated to ${delegateName || delegateEmail}`,
                  });
                } else {
                  handleDecision(actionModal.item.visitId, "modified", {
                    floor: modFloor,
                    visitEnd: modEndTime ? new Date(modEndTime).toISOString() : undefined,
                    reason: actionReason || "Modified floor/validity window",
                  });
                }
              }}
              className="space-y-3 text-xs"
            >
              {actionModal.mode === "delegated" && (
                <>
                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">Delegate Host Name *</label>
                    <input
                      required
                      value={delegateName}
                      onChange={(e) => setDelegateName(e.target.value)}
                      placeholder="e.g. Vikram Mehta"
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">Delegate Email</label>
                    <input
                      type="email"
                      value={delegateEmail}
                      onChange={(e) => setDelegateEmail(e.target.value)}
                      placeholder="delegate@company.com"
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                    />
                  </div>
                </>
              )}
              {actionModal.mode === "modified" && (
                <>
                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">Authorized Zone / Floor</label>
                    <input
                      value={modFloor}
                      onChange={(e) => setModFloor(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">Updated Visit End Time</label>
                    <input
                      type="datetime-local"
                      value={modEndTime}
                      onChange={(e) => setModEndTime(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                    />
                  </div>
                </>
              )}
              <div>
                <label className="font-semibold text-slate-700 block mb-1">
                  {actionModal.mode === "rejected" ? "Mandatory Rejection Reason (V-006) *" : "Audit Reason"}
                </label>
                <input
                  required={actionModal.mode === "rejected"}
                  value={actionReason}
                  onChange={(e) => setActionReason(e.target.value)}
                  placeholder="Enter reason for audit log"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setActionModal(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-slate-700 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={processingId === actionModal.item.visitId}
                  className="px-4 py-2 rounded-xl bg-[#0D7B6C] text-white font-bold"
                >
                  Confirm
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
