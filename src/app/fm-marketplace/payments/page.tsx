"use client";
import React, { useState, useEffect } from "react";
import { Download, Lock, CheckCircle, Shield, DollarSign, Loader2 } from "lucide-react";

export default function PaymentsAndEscrowLedger() {
  const [statusFilter, setStatusFilter] = useState("all");
  const [invoices, setInvoices] = useState<any[]>([]);
  const [summary, setSummary] = useState({
    totalGrossInr: 0,
    platformFeeInr: 0,
    netPayoutInr: 0,
    escrowHeldInr: 0,
    releasedInr: 0,
  });
  const [loading, setLoading] = useState(true);
  const [releasingId, setReleasingId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  async function loadPayouts() {
    setLoading(true);
    try {
      const res = await fetch("/api/payouts");
      if (res.ok) {
        const data = await res.json();
        setInvoices(Array.isArray(data.invoices) ? data.invoices : []);
        if (data.summary) setSummary(data.summary);
      }
    } catch {
      setInvoices([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadPayouts();
  }, []);

  const kpis = [
    { label: "MARKETPLACE GTV", value: `₹${Math.round(summary.totalGrossInr).toLocaleString("en-IN")}`, icon: <DollarSign size={16} className="text-[#0F8B7D]" /> },
    { label: "ESCROW CURRENTLY HELD", value: `₹${Math.round(summary.escrowHeldInr).toLocaleString("en-IN")}`, icon: <Lock size={16} className="text-blue-500" /> },
    { label: "RELEASED TO VENDORS (90%)", value: `₹${Math.round(summary.releasedInr).toLocaleString("en-IN")}`, icon: <CheckCircle size={16} className="text-emerald-500" />, valColor: "text-emerald-700" },
    { label: "OFFICEX COMMISSION (10%)", value: `₹${Math.round(summary.platformFeeInr).toLocaleString("en-IN")}`, icon: <Shield size={16} className="text-teal-500" />, valColor: "text-[#0F8B7D]" }
  ];

  const filtered = invoices.filter((t) =>
    statusFilter === "all" ? true : t.escrowStatus === statusFilter
  );

  const handleVerifyRelease = async (invId: string, vendor: string) => {
    setReleasingId(invId);
    try {
      const res = await fetch("/api/payouts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "release_escrow", invoiceId: invId }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        showToast(`Escrow released to ${vendor}! Net payout ₹${Number(data.vendorSplit || 0).toLocaleString("en-IN")}.`);
        await loadPayouts();
      } else {
        showToast(data.error || "Failed to release escrow funds.");
      }
    } catch {
      showToast("Network error releasing escrow.");
    } finally {
      setReleasingId(null);
    }
  };

  const handleExportCsv = () => {
    const headers = ["Invoice No", "WO ID", "Vendor", "Period", "Gross", "Platform Fee", "Net Payout", "Status", "TX ID"];
    const rows = filtered.map((t) => [
      t.invoiceNo,
      t.workOrderId,
      `"${t.vendorName}"`,
      t.billingPeriod,
      t.grossAmountInr,
      t.platformFeeInr,
      t.netPayoutInr,
      t.escrowStatus,
      t.transactionId || "-",
    ]);
    const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `OfficeX_Escrow_Ledger_${new Date().toISOString().split("T")[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("Exported Escrow Report (.csv)");
  };

  return (
    <div className="flex flex-col gap-6 font-sans">
      {toast && (
        <div className="fixed bottom-6 right-6 z-50 bg-gray-900 text-white text-xs font-bold px-4 py-3 rounded-xl shadow-2xl flex items-center gap-2">
          <CheckCircle size={16} className="text-emerald-400" />
          <span>{toast}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 w-full">
        <div>
          <h1 className="text-xl md:text-2xl font-black text-gray-900">Payments &amp; Escrow Ledger</h1>
          <p className="text-xs text-gray-500 mt-0.5">Track escrow status, automated payouts, and platform commissions.</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3.5 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-700 bg-white"
          >
            <option value="all">All Statuses</option>
            <option value="escrow_held">Escrow Held</option>
            <option value="released">Released</option>
            <option value="disputed">Disputed</option>
          </select>
          <button
            onClick={handleExportCsv}
            className="px-4 py-2 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer"
          >
            <Download size={13} /> Export Report
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 md:gap-4 w-full">
        {kpis.map((k) => (
          <div key={k.label} className="bg-white rounded-2xl border border-gray-200 p-4 md:p-5 flex items-center justify-between shadow-2xs">
            <div>
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">{k.label}</p>
              <p className={`text-2xl md:text-3xl font-black mt-1 ${k.valColor || "text-gray-900"}`}>{k.value}</p>
            </div>
            <div className="w-8 h-8 md:w-9 md:h-9 rounded-xl bg-gray-50 flex items-center justify-center font-bold shrink-0">
              {k.icon}
            </div>
          </div>
        ))}
      </div>

      {/* Ledger Table */}
      <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-sm">
        {loading ? (
          <div className="py-12 flex items-center justify-center gap-2 text-xs text-gray-500">
            <Loader2 size={18} className="animate-spin text-[#0F8B7D]" /> Loading live escrow ledger...
          </div>
        ) : (
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-gray-200 bg-gray-50/50 text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                <th className="py-3 px-6">PERIOD</th>
                <th className="py-3 px-4">INVOICE NO</th>
                <th className="py-3 px-4">WO ID</th>
                <th className="py-3 px-4">VENDOR</th>
                <th className="py-3 px-4">GROSS AMOUNT</th>
                <th className="py-3 px-4">PLATFORM FEE (10%)</th>
                <th className="py-3 px-4">NET PAYOUT</th>
                <th className="py-3 px-4">STATUS</th>
                <th className="py-3 px-6 text-right">ACTIONS</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-xs text-gray-400">
                    No escrow transactions yet. Award an RFQ Work Order to generate an escrow-backed invoice.
                  </td>
                </tr>
              ) : (
                filtered.map((t) => (
                  <tr key={t.id} className="border-b border-gray-100 text-xs hover:bg-gray-50/50">
                    <td className="py-3.5 px-6 text-gray-500">{t.billingPeriod}</td>
                    <td className="py-3.5 px-4 font-bold text-gray-900">{t.invoiceNo}</td>
                    <td className="py-3.5 px-4 font-mono font-semibold text-blue-600">{t.workOrderId}</td>
                    <td className="py-3.5 px-4 font-semibold text-gray-800">{t.vendorName}</td>
                    <td className="py-3.5 px-4 font-semibold text-gray-900">₹{Number(t.grossAmountInr || 0).toLocaleString("en-IN")}</td>
                    <td className="py-3.5 px-4 font-bold text-[#0F8B7D]">₹{Number(t.platformFeeInr || 0).toLocaleString("en-IN")}</td>
                    <td className="py-3.5 px-4 font-bold text-gray-900">₹{Number(t.netPayoutInr || 0).toLocaleString("en-IN")}</td>
                    <td className="py-3.5 px-4">
                      {t.escrowStatus === "released" ? (
                        <span className="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          Released ({t.transactionId || "TX"})
                        </span>
                      ) : (
                        <span className="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                          {t.escrowStatus === "disputed" ? "Disputed" : "Escrow Held"}
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-6 text-right">
                      {t.escrowStatus !== "released" ? (
                        <button
                          onClick={() => handleVerifyRelease(t.id, t.vendorName)}
                          disabled={releasingId === t.id}
                          className="text-xs font-bold text-blue-600 hover:underline cursor-pointer disabled:opacity-50"
                        >
                          {releasingId === t.id ? "Releasing..." : "Verify & Release"}
                        </button>
                      ) : (
                        <span className="text-[11px] font-bold text-emerald-600">✓ Paid ({t.paidDate})</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
