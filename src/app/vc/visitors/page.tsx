"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import * as XLSX from "xlsx";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import { VisitorPropertyPicker, useVisitorCoreContext } from "@/components/visitor/VisitorCoreContext";
import {
  Search,
  Download,
  RefreshCw,
  Loader2,
  UserPlus,
  Printer,
  Edit3,
  FileSpreadsheet,
  History,
  Ban,
  X,
} from "lucide-react";

export default function VisitorMasterHistoryPage() {
  const { context: coreCtx, reload: reloadCore } = useVisitorCoreContext();
  const [selectedPropertyId, setSelectedPropertyId] = useState("ALL");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [visits, setVisits] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [editVisit, setEditVisit] = useState<any | null>(null);
  const [editHost, setEditHost] = useState("");
  const [editFloor, setEditFloor] = useState("");
  const [editEnd, setEditEnd] = useState("");
  const [editReason, setEditReason] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [cancellingAction, setCancellingAction] = useState<"cancel" | "cancel_series" | null>(null);
  const [auditVisit, setAuditVisit] = useState<any | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditData, setAuditData] = useState<{
    auditLogs: any[];
    approvals: any[];
    accessEvents: any[];
  } | null>(null);

  const fetchVisits = async (exportFmt?: string) => {
    setLoading(true);
    try {
      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
      const params = new URLSearchParams({ status: statusFilter });
      if (org) params.set("orgId", org);
      if (selectedPropertyId && selectedPropertyId !== "ALL") params.set("propertyId", selectedPropertyId);
      if (dateFrom) params.set("dateFrom", dateFrom);
      if (dateTo) params.set("dateTo", dateTo);
      if (exportFmt) params.set("exportFormat", exportFmt);
      const res = await fetch(`/api/vc/visitors?${params.toString()}`, { headers: getClientAuthHeaders() });
      if (!res.ok) {
        if (exportFmt) {
          const errJson = await res.json().catch(() => ({}));
          alert(errJson.error || errJson.message || "Permission denied for visitor data export.");
          return null;
        }
        return null;
      }
      const json = await res.json();
      if (json.success && Array.isArray(json.data)) {
        setVisits(json.data);
        return json.data as any[];
      }
      return null;
    } catch (err) {
      console.error("Error fetching visitor history:", err);
      return null;
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchVisits();
  }, [statusFilter, selectedPropertyId, dateFrom, dateTo]);

  const handleExportCSV = async () => {
    const dataRows = await fetchVisits("csv");
    if (!dataRows || dataRows.length === 0) {
      if (dataRows) alert("No records to export");
      return;
    }

    const escapeCsvCell = (val: unknown) => {
      let s = String(val ?? "");
      if (/^[=+\-@\t\r]/.test(s)) {
        s = `'${s}`;
      }
      return `"${s.replace(/"/g, '""')}"`;
    };

    const headers = ["PassNumber,VisitorName,Type,Company,Mobile,Building,HostName,OfficeDept,Floor,VisitStart,CheckIn,CheckOut,Status"];
    const rows = dataRows.map((v) =>
      [
        v.passNumber,
        v.name,
        v.visitorType,
        v.company,
        v.mobile,
        v.propertyName,
        v.hostName,
        v.tenantName,
        v.floor,
        v.visitStart,
        v.checkinAt,
        v.checkoutAt,
        v.status,
      ]
        .map(escapeCsvCell)
        .join(",")
    );

    const blob = new Blob([headers.concat(rows).join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", `officex_visitor_history_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleExportXLSX = async () => {
    const dataRows = await fetchVisits("xlsx");
    if (!dataRows || dataRows.length === 0) {
      if (dataRows) alert("No records to export");
      return;
    }
    const sheetData = dataRows.map((v) => ({
      PassNumber: v.passNumber || "",
      VisitorName: v.name || "",
      Type: v.visitorType || "",
      Company: v.company || "",
      Mobile: v.mobile || "",
      Building: v.propertyName || "",
      HostName: v.hostName || "",
      TenantOrDept: v.tenantName || "",
      FloorZone: v.floor || "",
      VisitStart: v.visitStart || "",
      VisitEnd: v.visitEnd || "",
      CheckIn: v.checkinAt || "",
      CheckOut: v.checkoutAt || "",
      Status: v.status || "",
    }));
    const ws = XLSX.utils.json_to_sheet(sheetData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "VisitorHistory");
    XLSX.writeFile(wb, `officex_visitor_history_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const handlePrintPdf = async () => {
    const allowed = await fetchVisits("pdf");
    if (allowed) window.print();
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editVisit || !editReason.trim()) return;
    setSavingEdit(true);
    try {
      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
      const res = await fetch("/api/vc/visitors", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          orgId: org || undefined,
          visitId: editVisit.visitId,
          hostName: editHost.trim() || undefined,
          floor: editFloor.trim() || undefined,
          visitEnd: editEnd ? new Date(editEnd).toISOString() : undefined,
          reason: editReason.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        alert(json.message || "Failed to update visit");
        return;
      }
      setEditVisit(null);
      setEditReason("");
      await fetchVisits();
    } catch {
      alert("Network error updating visit");
    } finally {
      setSavingEdit(false);
    }
  };

  const handleCancelVisit = async (action: "cancel" | "cancel_series") => {
    if (!editVisit) return;
    if (!editReason.trim()) {
      alert("Please enter a mandatory audit reason before cancelling (V-024).");
      return;
    }
    setCancellingAction(action);
    try {
      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
      const res = await fetch("/api/vc/visitors", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          orgId: org || undefined,
          visitId: editVisit.visitId,
          action,
          reason: editReason.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        alert(json.message || "Failed to cancel pass");
        return;
      }
      setEditVisit(null);
      setEditReason("");
      await fetchVisits();
    } catch {
      alert("Network error cancelling pass");
    } finally {
      setCancellingAction(null);
    }
  };

  const openAuditTrail = async (visit: any) => {
    setAuditVisit(visit);
    setAuditData(null);
    setAuditLoading(true);
    try {
      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
      const params = new URLSearchParams({ visitId: visit.visitId });
      if (org) params.set("orgId", org);
      const res = await fetch(`/api/vc/visitors/audit?${params.toString()}`, {
        headers: getClientAuthHeaders(),
      });
      const json = await res.json();
      if (res.ok && json.success && json.data) {
        setAuditData({
          auditLogs: Array.isArray(json.data.auditLogs) ? json.data.auditLogs : [],
          approvals: Array.isArray(json.data.approvals) ? json.data.approvals : [],
          accessEvents: Array.isArray(json.data.accessEvents) ? json.data.accessEvents : [],
        });
      }
    } catch {
      setAuditData({ auditLogs: [], approvals: [], accessEvents: [] });
    } finally {
      setAuditLoading(false);
    }
  };

  const filtered = visits.filter(
    (v) =>
      !search ||
      (v.name || "").toLowerCase().includes(search.toLowerCase()) ||
      (v.company || "").toLowerCase().includes(search.toLowerCase()) ||
      (v.hostName || "").toLowerCase().includes(search.toLowerCase()) ||
      (v.mobile || "").includes(search) ||
      (v.passNumber || "").toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-6 animate-fadeIn">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Link href="/vc/dashboard" className="hover:text-[#0D7B6C]">Dashboard</Link>
            <span>/</span>
            <span className="text-[#0D7B6C] font-bold">Visitor Master Log</span>
          </div>
          <h1 className="text-2xl font-black text-slate-900 mt-1">Visitor History &amp; Records</h1>
          <p className="text-xs text-slate-500">
            Complete historical audit trail of all guests, contractors, deliveries, and VIP arrivals.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <Link
            href="/vc/visitors/pre-register"
            className="px-3.5 py-2 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white text-xs font-bold transition-all flex items-center gap-1.5 shadow-sm"
          >
            <UserPlus className="w-4 h-4" />
            <span>Pre-Register Guest</span>
          </Link>
          <button
            type="button"
            onClick={handleExportCSV}
            className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-bold transition-all flex items-center gap-1.5"
          >
            <Download className="w-4 h-4" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={handleExportXLSX}
            className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-bold transition-all flex items-center gap-1.5"
          >
            <FileSpreadsheet className="w-4 h-4 text-[#0D7B6C]" />
            <span>XLSX</span>
          </button>
          <button
            type="button"
            onClick={handlePrintPdf}
            className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-bold transition-all flex items-center gap-1.5"
          >
            <Printer className="w-4 h-4" />
            <span>PDF / Print</span>
          </button>
        </div>
      </div>

      <div className="p-4 rounded-2xl bg-white border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs print:hidden">
        <div className="flex items-center gap-2.5 flex-wrap">
          <VisitorPropertyPicker
            properties={coreCtx.properties}
            value={selectedPropertyId}
            onChange={(id) => setSelectedPropertyId(id)}
            onPropertyAdded={() => reloadCore()}
            allowAll
            compact
          />
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search visitor, host, company, pass #..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="bg-slate-50 border border-slate-200 rounded-xl pl-9 pr-3 py-2 text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:border-[#0D7B6C] w-60"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-700 focus:outline-none focus:border-[#0D7B6C]"
          >
            <option value="all">All Statuses</option>
            <option value="scheduled">Scheduled / Expected</option>
            <option value="inside">Active Inside</option>
            <option value="pending_approval">Pending Approval</option>
            <option value="checked_out">Checked Out</option>
            <option value="overstay">Overstay Alert</option>
            <option value="denied">Denied Access</option>
          </select>

          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            aria-label="Date From"
            className="bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2 text-slate-700"
          />
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            aria-label="Date To"
            className="bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2 text-slate-700"
          />
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => fetchVisits()}
            className="p-2 rounded-xl bg-white border border-slate-200 text-slate-500 hover:text-slate-900"
            title="Refresh"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
          <div className="text-xs text-slate-500">
            Total Logs: <span className="text-slate-900 font-mono font-bold">{filtered.length}</span>
          </div>
        </div>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-xl">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 text-slate-500 font-bold border-b border-slate-200">
            <tr>
              <th className="py-3 px-4">Visitor &amp; Pass #</th>
              <th className="py-3 px-4">Type &amp; Company</th>
              <th className="py-3 px-4">Host &amp; Office</th>
              <th className="py-3 px-4">Visit Window</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4 text-right">Pass</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-slate-700">
            {loading && visits.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-12 text-center text-slate-500">
                  <Loader2 className="w-6 h-6 animate-spin mx-auto text-[#0D7B6C] mb-2" />
                  <div>Loading master visitor log from database...</div>
                </td>
              </tr>
            ) : filtered.length > 0 ? (
              filtered.map((v) => (
                <tr key={v.visitId} className="hover:bg-slate-100">
                  <td className="py-3.5 px-4">
                    <div className="font-bold text-slate-900">{v.name}</div>
                    <div className="text-[11px] text-[#0D7B6C] font-mono">{v.passNumber || "No Pass #"}</div>
                  </td>
                  <td className="py-3.5 px-4">
                    <span className="text-[10px] uppercase font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 mr-1.5">
                      {v.visitorType}
                    </span>
                    <span>{v.company || "Individual"}</span>
                  </td>
                  <td className="py-3.5 px-4">
                    <div className="text-slate-900">{v.hostName || "Reception Desk"}</div>
                    <div className="text-[11px] text-slate-500">
                      {v.propertyName || "OfficeX Facility"} · {v.tenantName || v.floor || "Lobby"}
                    </div>
                  </td>
                  <td className="py-3.5 px-4 font-mono text-slate-500 text-[11px]">
                    {v.visitStart
                      ? new Date(v.visitStart).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
                      : "Scheduled"}
                  </td>
                  <td className="py-3.5 px-4">
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                        v.status === "checked_in"
                          ? "bg-emerald-500/10 text-[#0D7B6C] border border-emerald-500/30"
                          : v.status === "checked_out"
                          ? "bg-slate-100 text-slate-500 border border-slate-300"
                          : v.status === "overstay"
                          ? "bg-amber-500/20 text-amber-800 border border-amber-500/30"
                          : v.status === "denied"
                          ? "bg-rose-500/20 text-rose-600 border border-rose-500/30"
                          : "bg-blue-500/10 text-[#0D7B6C] border border-blue-500/30"
                      }`}
                    >
                      {v.status?.replace("_", " ")}
                    </span>
                  </td>
                  <td className="py-3.5 px-4 text-right space-x-1.5 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => openAuditTrail(v)}
                      className="px-2.5 py-1 rounded-lg bg-teal-50 hover:bg-teal-100 text-[#0D7B6C] border border-teal-200 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <History className="w-3 h-3" />
                      <span>Audit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditVisit(v);
                        setEditHost(v.hostName || "");
                        setEditFloor(v.floor || "");
                        setEditEnd(v.visitEnd ? new Date(v.visitEnd).toISOString().slice(0, 16) : "");
                        setEditReason("");
                      }}
                      className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Edit3 className="w-3 h-3" />
                      <span>Edit</span>
                    </button>
                    <Link
                      href={`/vc/badges?pass=${encodeURIComponent(v.passNumber || "")}&name=${encodeURIComponent(v.name || "")}`}
                      className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 inline-flex items-center gap-1"
                    >
                      <Printer className="w-3 h-3" />
                      <span>Badge</span>
                    </Link>
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={6} className="py-12 text-center text-slate-500">
                  <div>No visitor history records found matching criteria.</div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {editVisit && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 w-full max-w-md shadow-2xl space-y-4">
            <h3 className="text-base font-black text-slate-900">
              Edit Visit Record — {editVisit.name}
            </h3>
            <form onSubmit={handleSaveEdit} className="space-y-3 text-xs">
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Host Person</label>
                <input
                  value={editHost}
                  onChange={(e) => setEditHost(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Access Zone / Floor</label>
                <input
                  value={editFloor}
                  onChange={(e) => setEditFloor(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Visit End Time</label>
                <input
                  type="datetime-local"
                  value={editEnd}
                  onChange={(e) => setEditEnd(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Mandatory Audit Reason (V-034) *</label>
                <input
                  required
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  placeholder="Why is host/zone/time being updated?"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <div className="flex flex-wrap items-center gap-1.5">
                  {editVisit.status !== "checked_out" && editVisit.status !== "cancelled" && (
                    <button
                      type="button"
                      disabled={Boolean(cancellingAction)}
                      onClick={() => handleCancelVisit("cancel")}
                      className="px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <Ban className="w-3 h-3" />
                      <span>{cancellingAction === "cancel" ? "Cancelling..." : "Cancel Pass"}</span>
                    </button>
                  )}
                  {editVisit.seriesId && (
                    <button
                      type="button"
                      disabled={Boolean(cancellingAction)}
                      onClick={() => handleCancelVisit("cancel_series")}
                      className="px-3 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 font-bold cursor-pointer disabled:opacity-50"
                    >
                      {cancellingAction === "cancel_series" ? "Cancelling..." : "Cancel Series"}
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2 ml-auto">
                  <button
                    type="button"
                    onClick={() => setEditVisit(null)}
                    className="px-4 py-2 rounded-xl border border-slate-200 text-slate-700 font-semibold cursor-pointer"
                  >
                    Close
                  </button>
                  <button
                    type="submit"
                    disabled={savingEdit}
                    className="px-4 py-2 rounded-xl bg-[#0D7B6C] text-white font-bold cursor-pointer"
                  >
                    {savingEdit ? "Saving..." : "Save with Audit Log"}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {auditVisit && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-center justify-end">
          <div className="bg-white border-l border-slate-200 w-full max-w-xl h-full overflow-y-auto p-6 shadow-2xl space-y-5">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#0D7B6C]">
                  Immutable Audit Trail (V-034)
                </div>
                <h3 className="text-lg font-black text-slate-900 mt-0.5">{auditVisit.name}</h3>
                <div className="text-xs text-slate-500 font-mono">
                  Pass {auditVisit.passNumber || "Pending"} • Visit {auditVisit.visitId?.slice(0, 8)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAuditVisit(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {auditLoading ? (
              <div className="py-16 text-center text-slate-500 text-xs flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-[#0D7B6C]" />
                <span>Loading chronological audit events &amp; diffs...</span>
              </div>
            ) : (
              <div className="space-y-5 text-xs">
                <div>
                  <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-2">
                    Change History &amp; Field Diffs ({auditData?.auditLogs?.length || 0})
                  </h4>
                  {auditData?.auditLogs && auditData.auditLogs.length > 0 ? (
                    <div className="space-y-2.5">
                      {auditData.auditLogs.map((log: any) => (
                        <div key={log.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-slate-900">{log.action}</span>
                            <span className="text-[10px] font-mono text-slate-500 whitespace-nowrap">
                              {new Date(log.timestamp).toLocaleString()}
                            </span>
                          </div>
                          {log.diff?.reason && (
                            <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1">
                              <strong>Reason:</strong> {log.diff.reason}
                            </div>
                          )}
                          {(log.diff?.before || log.diff?.after) && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] font-mono">
                              <div className="p-2 rounded-lg bg-white border border-slate-200 overflow-x-auto">
                                <div className="text-[10px] font-bold text-slate-400 uppercase mb-1">Before</div>
                                <pre className="text-slate-700 whitespace-pre-wrap break-all">
                                  {JSON.stringify(log.diff.before ?? {}, null, 2)}
                                </pre>
                              </div>
                              <div className="p-2 rounded-lg bg-white border border-teal-200 overflow-x-auto">
                                <div className="text-[10px] font-bold text-[#0D7B6C] uppercase mb-1">After</div>
                                <pre className="text-slate-800 whitespace-pre-wrap break-all">
                                  {JSON.stringify(log.diff.after ?? {}, null, 2)}
                                </pre>
                              </div>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-slate-500">
                      No mutation audit entries recorded yet for this visit.
                    </div>
                  )}
                </div>

                <div>
                  <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-2">
                    Host &amp; Security Approvals ({auditData?.approvals?.length || 0})
                  </h4>
                  {auditData?.approvals && auditData.approvals.length > 0 ? (
                    <div className="space-y-2">
                      {auditData.approvals.map((ap: any) => (
                        <div key={ap.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                          <div>
                            <div className="font-bold text-slate-900 uppercase">
                              {ap.decision || ap.status} {ap.approverName ? `• ${ap.approverName}` : ""}
                            </div>
                            {(ap.reason || ap.decisionReason) && (
                              <div className="text-slate-600 mt-0.5">{ap.reason || ap.decisionReason}</div>
                            )}
                          </div>
                          <div className="text-[10px] font-mono text-slate-500">
                            {new Date(ap.createdAt || ap.decidedAt).toLocaleString()}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-500">
                      Auto-authorized or no pending approval requests logged.
                    </div>
                  )}
                </div>

                <div>
                  <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-2">
                    Turnstile &amp; Gate Events ({auditData?.accessEvents?.length || 0})
                  </h4>
                  {auditData?.accessEvents && auditData.accessEvents.length > 0 ? (
                    <div className="space-y-2">
                      {auditData.accessEvents.map((ev: any) => (
                        <div key={ev.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                          <div>
                            <div className="font-bold text-slate-900">
                              {ev.accessPoint} ({ev.direction?.toUpperCase()})
                            </div>
                            <div className="text-[11px] text-slate-600">
                              Result: <span className="font-semibold">{ev.result}</span> • Source: {ev.sourceSystem}
                            </div>
                          </div>
                          <div className="text-[10px] font-mono text-slate-500">
                            {new Date(ev.timestamp).toLocaleString()}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-500">
                      No physical gate scan events logged for this visit.
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
