"use client";

import React, { useEffect, useState } from "react";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import { Check, X, Store, RefreshCw } from "lucide-react";

interface SalesRow {
  id: string;
  contract_id: string;
  contract_code: string | null;
  occupant_name: string | null;
  period: string;
  gross_sales: string;
  net_sales: string;
  status: string;
  remarks: string | null;
  turnover_terms: {
    turnover_mode: string;
    mg_amount: number;
    turnover_pct: number;
    sales_breakpoint: number;
  } | null;
  calculated_rent: {
    billable_rent: number;
    turnover_component: number;
    mg_component: number;
    is_provisional_mg: boolean;
  } | null;
}

export default function RetailSalesPage() {
  const [period, setPeriod] = useState(new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 7));
  const [rows, setRows] = useState<SalesRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [showEntryForm, setShowEntryForm] = useState(false);
  const [entryContractId, setEntryContractId] = useState("");
  const [entryGross, setEntryGross] = useState("");
  const [entryDeductions, setEntryDeductions] = useState("0");
  const [entrySaving, setEntrySaving] = useState(false);

  const handleSubmitSales = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    setError(null);
    if (!entryContractId.trim() || !entryGross || Number(entryGross) < 0) {
      setError("Enter a valid Contract ID and Gross Sales amount.");
      return;
    }
    setEntrySaving(true);
    try {
      const res = await fetch("/api/rent-roll/retail-sales", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          contract_id: entryContractId.trim(),
          period,
          gross_sales: Number(entryGross),
          deductions: Number(entryDeductions) || 0,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Failed to record sales declaration.");
        return;
      }
      setMessage("Sales declaration submitted successfully.");
      setShowEntryForm(false);
      setEntryContractId("");
      setEntryGross("");
      setEntryDeductions("0");
      load();
    } catch {
      setError("Network error submitting sales declaration.");
    } finally {
      setEntrySaving(false);
    }
  };

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/rent-roll/retail-sales?period=${encodeURIComponent(period)}`, {
        headers: getClientAuthHeaders(),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Failed to load retail sales declarations.");
        setRows([]);
      } else {
        setRows(Array.isArray(json.declarations) ? json.declarations : []);
      }
    } catch {
      setError("Network error while loading retail sales declarations.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [period]);

  const handleReview = async (id: string, action: "approve" | "reject") => {
    setMessage(null);
    setError(null);
    try {
      const res = await fetch("/api/rent-roll/retail-sales", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({ id, action }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Action failed.");
        return;
      }
      setMessage(
        action === "approve"
          ? `Approved.${json.calculated_rent ? ` Billable rent: ₹${Number(json.calculated_rent.billable_rent).toLocaleString("en-IN")}` : ""}`
          : "Sales declaration rejected."
      );
      load();
    } catch {
      setError("Network error.");
    }
  };

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Store size={20} className="text-[#0D7B6C]" /> Retail Turnover &amp; Minimum Guarantee Sales
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Review monthly net sales declarations submitted by retail tenants and compute turnover / MG rent.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="month"
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
            className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 bg-white font-medium"
          />
          <button
            onClick={() => setShowEntryForm((v) => !v)}
            className="px-3 py-1.5 text-xs rounded-lg bg-[#0D7B6C] text-white hover:bg-[#0A6357] font-semibold cursor-pointer"
          >
            {showEntryForm ? "Close Form" : "+ Record Sales"}
          </button>
          <button
            onClick={load}
            className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold flex items-center gap-1"
          >
            <RefreshCw size={13} /> Refresh
          </button>
        </div>
      </div>

      {showEntryForm && (
        <form onSubmit={handleSubmitSales} className="bg-white rounded-2xl border border-slate-200 p-4 grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs items-end">
          <div>
            <label className="font-bold text-slate-700 block mb-1">Contract ID *</label>
            <input type="text" value={entryContractId} onChange={(e) => setEntryContractId(e.target.value)} placeholder="Contract UUID" className="w-full px-3 py-1.5 rounded-lg border border-slate-300" />
          </div>
          <div>
            <label className="font-bold text-slate-700 block mb-1">Gross Sales (₹) *</label>
            <input type="number" min="0" step="any" value={entryGross} onChange={(e) => setEntryGross(e.target.value)} placeholder="e.g. 2500000" className="w-full px-3 py-1.5 rounded-lg border border-slate-300" />
          </div>
          <div>
            <label className="font-bold text-slate-700 block mb-1">Deductions (₹)</label>
            <input type="number" min="0" step="any" value={entryDeductions} onChange={(e) => setEntryDeductions(e.target.value)} placeholder="0" className="w-full px-3 py-1.5 rounded-lg border border-slate-300" />
          </div>
          <button type="submit" disabled={entrySaving} className="px-4 py-1.5 rounded-lg bg-[#0D7B6C] hover:bg-[#0A6357] text-white font-bold disabled:opacity-50 cursor-pointer">
            {entrySaving ? "Saving…" : "Submit Declaration"}
          </button>
        </form>
      )}

      {error && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs">{error}</div>}
      {message && <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs">{message}</div>}

      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-x-auto">
        {loading ? (
          <div className="p-10 text-center text-xs text-slate-500">Loading retail sales declarations…</div>
        ) : rows.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            No retail sales declarations submitted for {period}.
          </div>
        ) : (
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 uppercase text-[10px]">
              <tr>
                <th className="px-4 py-3">Contract</th>
                <th className="px-4 py-3">Tenant</th>
                <th className="px-4 py-3 text-right">Gross Sales</th>
                <th className="px-4 py-3 text-right">Net Sales</th>
                <th className="px-4 py-3 text-right">Computed Rent</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="px-4 py-3 font-mono font-semibold text-slate-800">{r.contract_code || "—"}</td>
                  <td className="px-4 py-3 text-slate-700">{r.occupant_name || "—"}</td>
                  <td className="px-4 py-3 text-right font-mono">₹{Number(r.gross_sales).toLocaleString("en-IN")}</td>
                  <td className="px-4 py-3 text-right font-mono">₹{Number(r.net_sales).toLocaleString("en-IN")}</td>
                  <td className="px-4 py-3 text-right font-mono font-bold text-[#0D7B6C]">
                    {r.calculated_rent
                      ? `₹${Number(r.calculated_rent.billable_rent).toLocaleString("en-IN")}${r.calculated_rent.is_provisional_mg ? " (Provisional MG)" : ""}`
                      : "—"}
                  </td>
                  <td className="px-4 py-3 capitalize font-semibold">{r.status}</td>
                  <td className="px-4 py-3 text-right">
                    {r.status === "submitted" && (
                      <div className="inline-flex gap-1.5">
                        <button
                          onClick={() => handleReview(r.id, "approve")}
                          className="px-2.5 py-1 rounded bg-emerald-600 text-white hover:bg-emerald-700 inline-flex items-center gap-1"
                        >
                          <Check size={12} /> Approve
                        </button>
                        <button
                          onClick={() => handleReview(r.id, "reject")}
                          className="px-2.5 py-1 rounded bg-rose-600 text-white hover:bg-rose-700 inline-flex items-center gap-1"
                        >
                          <X size={12} /> Reject
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
