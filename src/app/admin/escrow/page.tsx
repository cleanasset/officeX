"use client";
import React, { useState, useEffect } from "react";
import { CheckCircle, Download, RefreshCw, Loader2 } from "lucide-react";

export default function AdminEscrowControlDashboard() {
  const [invoices, setInvoices] = useState<any[]>([]);
  const [brokerDeals, setBrokerDeals] = useState<any[]>([]);
  const [summary, setSummary] = useState({
    totalGrossInr: 0, platformFeeInr: 0, netPayoutInr: 0, escrowHeldInr: 0, releasedInr: 0
  });
  const [loading, setLoading] = useState(true);
  const [actingId, setActingId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  async function loadEscrowAndBrokerage() {
    setLoading(true);
    try {
      const [pRes, dRes] = await Promise.all([
        fetch("/api/payouts"),
        fetch("/api/admin/marketplace?view=deals"),
      ]);
      const pData = pRes.ok ? await pRes.json() : null;
      const dData = dRes.ok ? await dRes.json() : null;

      if (pData?.success) {
        setInvoices(Array.isArray(pData.invoices) ? pData.invoices : []);
        if (pData.summary) setSummary(pData.summary);
      }
      if (dData?.success && Array.isArray(dData.deals)) {
        setBrokerDeals(dData.deals.filter((d: any) => d.brokerEmail || Number(d.commissionAmount || 0) > 0));
      }
    } catch {
      showToast("Failed to load nodal escrow ledger.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadEscrowAndBrokerage();
  }, []);

  async function handleEscrowAction(invoiceId: string, action: "release_escrow" | "dispute_hold") {
    setActingId(invoiceId);
    try {
      const res = await fetch("/api/payouts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invoiceId, action }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        showToast(action === "release_escrow" ? "Escrow payout released cleanly." : "Milestone flagged as Disputed.");
        await loadEscrowAndBrokerage();
      } else {
        showToast(data.error || "Escrow action failed.");
      }
    } finally {
      setActingId(null);
    }
  }

  async function settleBrokerage(dealId: string) {
    setActingId(dealId);
    try {
      const res = await fetch("/api/admin/marketplace", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ view: "brokerage", id: dealId, commissionPayoutStatus: "paid" }),
      });
      if (res.ok) {
        showToast("Broker commission marked Paid!");
        await loadEscrowAndBrokerage();
      } else {
        showToast("Failed to settle broker commission.");
      }
    } finally {
      setActingId(null);
    }
  }

  const exportCsv = () => {
    const headers = ["Invoice No", "WO ID", "Vendor", "Gross", "Platform Fee", "Net Payout", "Status", "TX"];
    const rows = invoices.map((i) => [
      i.invoiceNo, i.workOrderId, `"${i.vendorName}"`, i.grossAmountInr, i.platformFeeInr, i.netPayoutInr, i.escrowStatus, i.transactionId || "-"
    ]);
    const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `OfficeX_Admin_Escrow_${new Date().toISOString().split("T")[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("Exported Escrow Audit Report");
  };

  const pendingBrokerageInr = brokerDeals
    .filter((d) => d.commissionPayoutStatus !== "paid")
    .reduce((acc, d) => acc + Number(d.commissionAmount || 0), 0);
  const paidBrokerageInr = brokerDeals
    .filter((d) => d.commissionPayoutStatus === "paid")
    .reduce((acc, d) => acc + Number(d.commissionAmount || 0), 0);

  const escrowStats = [
    { label: "Total Escrow Held", value: `₹${Math.round(summary.escrowHeldInr).toLocaleString("en-IN")}`, sub: `${invoices.filter((i) => i.escrowStatus === "escrow_held").length} Held`, color: "text-blue-600" },
    { label: "Released to Vendors", value: `₹${Math.round(summary.releasedInr).toLocaleString("en-IN")}`, sub: "90% Auto Split", color: "text-emerald-600" },
    { label: "Commission Retained", value: `₹${Math.round(summary.platformFeeInr).toLocaleString("en-IN")}`, sub: "10% Platform Fee", color: "text-purple-600" },
    { label: "Brokerage Settlements", value: `₹${Math.round(pendingBrokerageInr).toLocaleString("en-IN")}`, sub: `Pending · ₹${Math.round(paidBrokerageInr).toLocaleString("en-IN")} Paid (${brokerDeals.length} deals)`, color: "text-slate-900" }
  ];

  return (
    <div className="flex flex-col gap-6 font-sans w-full max-w-full pb-12">
      {toast && (
        <div className="fixed bottom-6 right-6 z-50 bg-gray-900 text-white text-xs font-bold px-4 py-3 rounded-xl shadow-2xl flex items-center gap-2">
          <CheckCircle size={16} className="text-emerald-400" />
          <span>{toast}</span>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 w-full">
        <div>
          <h1 className="text-xl md:text-2xl font-black text-gray-900">Razorpay Nodal Escrow &amp; Brokerage Controller</h1>
          <p className="text-xs text-gray-500 mt-0.5">Super Admin live nodal escrow ledger, FM 90/10 disbursements, and Broker commission payouts.</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button onClick={loadEscrowAndBrokerage} className="px-3.5 py-2 rounded-xl bg-white border border-gray-200 text-xs font-bold text-gray-700 flex items-center gap-1.5 cursor-pointer">
            <RefreshCw size={13} /> Refresh Ledger
          </button>
          <button onClick={exportCsv} className="px-4 py-2 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer">
            <Download size={13} /> Export Ledger
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4 w-full">
        {escrowStats.map((stat, i) => (
          <div key={i} className="bg-white rounded-2xl border border-gray-200 p-4 md:p-5 shadow-2xs">
            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">{stat.label}</span>
            <div className={`text-2xl md:text-3xl font-black mt-1 ${stat.color}`}>{stat.value}</div>
            <span className="text-[10px] font-semibold text-gray-500 mt-0.5 block">{stat.sub}</span>
          </div>
        ))}
      </div>

      <div className="bg-white rounded-2xl border border-gray-200 p-4 md:p-6 shadow-2xs w-full">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <span className="text-[10px] font-black uppercase tracking-wider text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-full">
              Pillar 2 · FM Marketplace
            </span>
            <h2 className="text-base font-black text-gray-900 mt-1">FM Vendor Escrow Milestone Ledgers (90/10 Split)</h2>
          </div>
        </div>
        {loading ? (
          <div className="py-10 flex items-center justify-center gap-2 text-xs text-gray-500">
            <Loader2 size={16} className="animate-spin text-[#0F8B7D]" /> Loading Escrow Ledger...
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-gray-200 text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                  <th className="py-3 pr-3">Invoice</th>
                  <th className="py-3 pr-3">WO ID</th>
                  <th className="py-3 pr-3">Vendor</th>
                  <th className="py-3 pr-3">Gross Amount</th>
                  <th className="py-3 pr-3">Net Payout (90%)</th>
                  <th className="py-3 pr-3">Status</th>
                  <th className="py-3 text-right">Super Admin Action</th>
                </tr>
              </thead>
              <tbody>
                {invoices.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-xs text-gray-500">No FM escrow transactions recorded yet.</td>
                  </tr>
                ) : invoices.map((acc) => (
                  <tr key={acc.id} className="border-b border-gray-100 text-xs hover:bg-gray-50/50">
                    <td className="py-3 pr-3 font-mono font-bold text-[#0F8B7D]">{acc.invoiceNo}</td>
                    <td className="py-3 pr-3 font-semibold text-gray-900">{acc.workOrderId}</td>
                    <td className="py-3 pr-3 text-gray-600">{acc.vendorName}</td>
                    <td className="py-3 pr-3 font-bold">₹{Number(acc.grossAmountInr || 0).toLocaleString("en-IN")}</td>
                    <td className="py-3 pr-3 font-black text-gray-900">₹{Number(acc.netPayoutInr || 0).toLocaleString("en-IN")}</td>
                    <td className="py-3 pr-3 uppercase font-bold text-[10px]">{acc.escrowStatus}</td>
                    <td className="py-3 text-right space-x-2">
                      {acc.escrowStatus !== "released" ? (
                        <>
                          <button
                            disabled={actingId === acc.id}
                            onClick={() => handleEscrowAction(acc.id, "release_escrow")}
                            className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold text-[10px] cursor-pointer"
                          >
                            Authorize Payout
                          </button>
                          <button
                            disabled={actingId === acc.id}
                            onClick={() => handleEscrowAction(acc.id, "dispute_hold")}
                            className="px-3 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-bold text-[10px] cursor-pointer"
                          >
                            Hold Dispute
                          </button>
                        </>
                      ) : (
                        <span className="text-emerald-600 font-bold text-[10px]">✓ {acc.transactionId}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Pillar 1: Property Marketplace Brokerage Commission Ledger */}
      <div className="bg-white rounded-2xl border border-gray-200 p-4 md:p-6 shadow-2xs w-full">
        <div className="mb-4">
          <span className="text-[10px] font-black uppercase tracking-wider text-[#0F8B7D] bg-teal-50 border border-teal-200 px-2 py-0.5 rounded-full">
            Pillar 1 · Property Marketplace
          </span>
          <h2 className="text-base font-black text-gray-900 mt-1">Leasing &amp; Broker Commission Settlements</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-gray-200 text-[10px] font-bold text-gray-400 uppercase">
                <th className="py-3 pr-3">Client</th>
                <th className="py-3 pr-3">Broker</th>
                <th className="py-3 pr-3">LOI / Lease Ref</th>
                <th className="py-3 pr-3">Stage</th>
                <th className="py-3 pr-3">Commission</th>
                <th className="py-3 pr-3">Payout</th>
                <th className="py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {brokerDeals.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-xs text-gray-500">No broker commission settlements yet.</td>
                </tr>
              ) : brokerDeals.map((d) => (
                <tr key={d.id} className="border-b border-gray-100">
                  <td className="py-3 pr-3 font-bold text-gray-900">{d.clientName}</td>
                  <td className="py-3 pr-3 text-gray-600">{d.brokerName || d.brokerEmail || "Direct / Platform"}</td>
                  <td className="py-3 pr-3 font-mono text-[10px] text-slate-600">
                    {d.leaseData?.leaseRef || d.loiData?.loiRef || "—"}
                  </td>
                  <td className="py-3 pr-3 uppercase font-bold text-[10px]">{d.dealStage}</td>
                  <td className="py-3 pr-3 font-bold text-[#0F8B7D]">₹{Number(d.commissionAmount || 0).toLocaleString("en-IN")}</td>
                  <td className="py-3 pr-3 uppercase font-bold text-[10px]">{d.commissionPayoutStatus || "pending"}</td>
                  <td className="py-3 text-right">
                    {d.commissionPayoutStatus !== "paid" ? (
                      <button
                        disabled={actingId === d.id}
                        onClick={() => settleBrokerage(d.id)}
                        className="px-3 py-1 bg-[#192A56] text-white rounded-lg font-bold text-[10px] cursor-pointer"
                      >
                        Mark Paid
                      </button>
                    ) : (
                      <span className="text-emerald-600 font-bold text-[10px]">✓ {d.commissionTxId}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
