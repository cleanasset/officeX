"use client";
import React, { useState, useEffect } from "react";
import { Filter, Download, ShieldCheck, CheckCircle, Loader2 } from "lucide-react";

export default function VendorInvoicesAndPayouts() {
  const [invoices, setInvoices] = useState<any[]>([]);
  const [summary, setSummary] = useState({
    totalGrossInr: 0,
    platformFeeInr: 0,
    netPayoutInr: 0,
    escrowHeldInr: 0,
    releasedInr: 0,
  });
  const [statusFilter, setStatusFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/payouts")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.success) {
          setInvoices(Array.isArray(data.invoices) ? data.invoices : []);
          if (data.summary) setSummary(data.summary);
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const kpis = [
    { label: "Total Invoiced", value: `₹${Math.round(summary.totalGrossInr).toLocaleString("en-IN")}` },
    { label: "Platform Fee (10%)", value: `₹${Math.round(summary.platformFeeInr).toLocaleString("en-IN")}` },
    { label: "Net Released", value: `₹${Math.round(summary.releasedInr).toLocaleString("en-IN")}`, valColor: "text-emerald-700" },
    { label: "Held in Escrow", value: `₹${Math.round(summary.escrowHeldInr).toLocaleString("en-IN")}`, valColor: "text-blue-600" }
  ];

  const filteredInvoices = invoices.filter((inv) =>
    statusFilter === "all" ? true : inv.escrowStatus === statusFilter
  );

  const handleExportInvoices = () => {
    const headers = ["Invoice No", "WO ID", "Period", "Gross Amount", "Platform Fee", "Net Payout", "Paid Date", "Transaction ID", "Status"];
    const rows = filteredInvoices.map((inv) => [
      inv.invoiceNo,
      inv.workOrderId,
      inv.billingPeriod,
      inv.grossAmountInr,
      inv.platformFeeInr,
      inv.netPayoutInr,
      inv.paidDate || "-",
      inv.transactionId || "-",
      inv.escrowStatus,
    ]);
    const csvContent = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");

    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", `OfficeX_Vendor_Invoice_Ledger_${new Date().toISOString().split("T")[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    setToast("Vendor invoice ledger downloaded as CSV!");
    setTimeout(() => setToast(null), 3000);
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
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-black text-gray-900">Invoices &amp; Payouts</h1>
          <p className="text-sm text-gray-500 mt-1">Track live work-order billing, platform commissions, and Razorpay Escrow releases.</p>
        </div>
        <button
          onClick={handleExportInvoices}
          className="px-5 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white text-xs font-bold flex items-center gap-2 shadow-sm cursor-pointer"
        >
          <Download size={14} /> Export CSV
        </button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {kpis.map((k) => (
          <div key={k.label} className="bg-white rounded-2xl border border-gray-200 p-5 shadow-sm">
            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">{k.label}</span>
            <p className={`text-2xl sm:text-3xl font-black mt-2 ${k.valColor || "text-gray-900"}`}>{k.value}</p>
          </div>
        ))}
      </div>

      {/* Payout Model Banner */}
      <div className="bg-blue-50/70 border border-blue-200 rounded-2xl p-5 flex items-start gap-3">
        <ShieldCheck size={20} className="text-blue-600 shrink-0 mt-0.5" />
        <div>
          <p className="text-xs font-bold text-blue-900">Escrow Payout Settlement Model</p>
          <p className="text-xs text-blue-800 mt-0.5 leading-relaxed">
            Payouts are held in escrow upon Work Order award and released via Razorpay Route upon client verification of milestones (90% Net Vendor Payout / 10% Platform Fee).
          </p>
        </div>
      </div>

      {/* Invoice Ledger Table */}
      <div className="bg-white rounded-2xl border border-gray-200 p-6 shadow-sm">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-base font-bold text-gray-900">Invoice Ledger</h2>
          <div className="flex items-center gap-2">
            <Filter size={13} className="text-gray-400" />
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3.5 py-2 rounded-xl border border-gray-200 text-xs font-bold text-gray-600 bg-white"
            >
              <option value="all">All Statuses</option>
              <option value="escrow_held">Escrow Held</option>
              <option value="released">Released / Paid</option>
              <option value="disputed">Disputed</option>
            </select>
          </div>
        </div>

        {loading ? (
          <div className="py-10 flex items-center justify-center gap-2 text-xs text-gray-500">
            <Loader2 size={16} className="animate-spin text-[#0F8B7D]" /> Loading live escrow ledger...
          </div>
        ) : (
          <div className="overflow-x-auto w-full">
            <table className="w-full text-left border-collapse min-w-[750px]">
              <thead>
                <tr className="border-b border-gray-200 text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                  <th className="py-3">INVOICE NO</th>
                  <th className="py-3">WO ID</th>
                  <th className="py-3">PERIOD</th>
                  <th className="py-3">GROSS AMOUNT</th>
                  <th className="py-3">PLATFORM FEE</th>
                  <th className="py-3">NET PAYOUT</th>
                  <th className="py-3">PAID DATE</th>
                  <th className="py-3">TRANSACTION ID</th>
                  <th className="py-3 text-right">STATUS</th>
                </tr>
              </thead>
              <tbody>
                {filteredInvoices.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-10 text-center text-xs text-gray-400">
                      No escrow invoices recorded for your vendor account yet.
                    </td>
                  </tr>
                ) : (
                  filteredInvoices.map((inv) => (
                    <tr key={inv.id} className="border-b border-gray-100 text-xs hover:bg-gray-50/50">
                      <td className="py-3.5 font-bold text-gray-900">{inv.invoiceNo}</td>
                      <td className="py-3.5 font-mono font-semibold text-blue-600">{inv.workOrderId}</td>
                      <td className="py-3.5 text-gray-600">{inv.billingPeriod}</td>
                      <td className="py-3.5 font-semibold text-gray-900">₹{Number(inv.grossAmountInr || 0).toLocaleString("en-IN")}</td>
                      <td className="py-3.5 text-red-500 font-semibold">₹{Number(inv.platformFeeInr || 0).toLocaleString("en-IN")}</td>
                      <td className="py-3.5 font-bold text-gray-900">₹{Number(inv.netPayoutInr || 0).toLocaleString("en-IN")}</td>
                      <td className="py-3.5 text-gray-500">{inv.paidDate || "—"}</td>
                      <td className="py-3.5 font-mono text-gray-500">{inv.transactionId || "—"}</td>
                      <td className="py-3.5 text-right">
                        {inv.escrowStatus === "released" ? (
                          <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Paid
                          </span>
                        ) : (
                          <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                            {inv.escrowStatus === "disputed" ? "Disputed" : "In Escrow"}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
