"use client";

import { getClientAuthHeaders } from "@/lib/auth-storage";
import {
  getBillingPeriodOptionsIst,
  getCurrentBillingPeriodLabelIst,
} from "@/lib/rent-roll/billing/lease-financial-engine";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import {
  CheckCircle,
  Database,
  Code2,
  Table,
  Download,
  KeyRound,
  Copy,
  AlertTriangle,
} from "lucide-react";

export default function TallySyncPage() {
  const periodOptions = getBillingPeriodOptionsIst(4, 2);
  const [period, setPeriod] = useState(() => getCurrentBillingPeriodLabelIst());
  const [voucherType, setVoucherType] = useState("all");
  const [vouchers, setVouchers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [config, setConfig] = useState<any>(null);
  const [syncedCounts, setSyncedCounts] = useState<{ invoices: number; payments: number; credit_notes: number }>({
    invoices: 0,
    payments: 0,
    credit_notes: 0,
  });
  const [bridgeMeta, setBridgeMeta] = useState<{ has_token: boolean; token_preview: string | null }>({
    has_token: false,
    token_preview: null,
  });
  const [newToken, setNewToken] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [recentLogs, setRecentLogs] = useState<any[]>([]);

  useEffect(() => {
    fetchVouchers();
  }, [period, voucherType]);

  const fetchVouchers = async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/sync/tally?period=${encodeURIComponent(period)}&type=${encodeURIComponent(voucherType)}`,
        { headers: getClientAuthHeaders() }
      );
      const json = await res.json();
      if (json.success) {
        setVouchers(Array.isArray(json.data) ? json.data : []);
        if (json.config) setConfig(json.config);
        if (json.synced_counts) setSyncedCounts(json.synced_counts);
        if (json.bridge) setBridgeMeta(json.bridge);
        if (Array.isArray(json.recent_logs)) setRecentLogs(json.recent_logs);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  const handleGenerateBridgeToken = async () => {
    setNotice(null);
    try {
      const res = await fetch("/api/sync/tally", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({ action: "generate_bridge_token" }),
      });
      const json = await res.json();
      if (res.ok && json.token) {
        setNewToken(json.token);
        setBridgeMeta({ has_token: true, token_preview: json.token_preview });
        setNotice({ ok: true, text: "New Tally Bridge token created. Copy it now — it won't be shown again." });
      } else {
        setNotice({ ok: false, text: json.error || "Failed to generate token." });
      }
    } catch (e: any) {
      setNotice({ ok: false, text: e?.message || "Network error." });
    }
  };

  const handleCopyToken = async () => {
    if (!newToken) return;
    await navigator.clipboard?.writeText(newToken);
    setNotice({ ok: true, text: "Sync token copied to clipboard." });
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <div className="p-8 max-w-7xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-6 border-b border-slate-200">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="px-2 py-0.5 text-xs font-semibold uppercase tracking-wider bg-emerald-100 text-emerald-800 rounded">
                TALLYPRIME
              </span>
              <span className="text-xs text-slate-500 font-mono">XML Import &amp; Local Sync Bridge</span>
            </div>
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight flex items-center gap-2.5">
              <Database className="text-[#0D7B6C]" size={26} />
              TallyPrime Accounting Sync
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              Export balanced Sales Invoices (CGST/SGST/IGST), Receipts, and Credit Notes with auto-created Tally ledger masters, or run the local Windows Sync Bridge.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <select
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white shadow-sm font-medium text-slate-700"
            >
              {periodOptions.map((opt) => (
                <option key={opt} value={opt}>{opt}</option>
              ))}
              <option value="all">All Periods</option>
            </select>

            <select
              value={voucherType}
              onChange={(e) => setVoucherType(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white shadow-sm font-medium text-slate-700"
            >
              <option value="all">All Vouchers</option>
              <option value="sales">Sales Invoices</option>
              <option value="receipts">Receipts</option>
              <option value="credit_notes">Credit Notes</option>
            </select>

            <a
              href={`/api/sync/tally?period=${encodeURIComponent(period)}&type=${encodeURIComponent(voucherType)}&format=xml`}
              download
              className="px-4 py-2 text-sm font-semibold text-white bg-[#0D7B6C] hover:bg-[#09574C] rounded-lg shadow-sm flex items-center gap-1.5"
            >
              <Code2 size={16} /> Download Tally XML
            </a>

            <a
              href={`/api/sync/tally?period=${encodeURIComponent(period)}&type=${encodeURIComponent(voucherType)}&format=csv`}
              download
              className="px-4 py-2 text-sm font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 shadow-sm flex items-center gap-1.5"
            >
              <Table size={16} /> Export CSV Journal
            </a>
          </div>
        </div>

        {notice && (
          <div className={`p-3.5 rounded-xl text-xs font-semibold flex items-center gap-2 border ${notice.ok ? "bg-emerald-50 border-emerald-200 text-emerald-900" : "bg-rose-50 border-rose-200 text-rose-800"}`}>
            {notice.ok ? <CheckCircle size={16} className="text-emerald-600" /> : <AlertTriangle size={16} className="text-rose-600" />}
            <span>{notice.text}</span>
          </div>
        )}

        {/* Ledger Mapping Overview Card */}
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm grid grid-cols-2 md:grid-cols-4 gap-4 text-xs">
          <div className="space-y-1">
            <span className="text-slate-400 font-semibold block">Tally Company Name</span>
            <span className="font-bold text-slate-900 text-sm">{config?.company_name || "Set in Banking & ERP"}</span>
          </div>
          <div className="space-y-1">
            <span className="text-slate-400 font-semibold block">Sales / Bank Ledgers</span>
            <span className="font-bold text-slate-900 text-xs">{config?.sales_ledger || "Commercial Base Rental Income"}</span>
            <span className="text-slate-500 block">{config?.bank_ledger || "Operating Bank A/c"}</span>
          </div>
          <div className="space-y-1">
            <span className="text-slate-400 font-semibold block">GST Tax Ledgers</span>
            <span className="font-bold text-slate-900 text-xs">
              {config?.gst_cgst_ledger || "Output CGST 9%"} / {config?.gst_sgst_ledger || "Output SGST 9%"}
            </span>
            <span className="text-slate-500 block">{config?.gst_igst_ledger || "Output IGST 18%"}</span>
          </div>
          <div className="space-y-1">
            <span className="text-slate-400 font-semibold block">Already Synced (No Duplicates)</span>
            <span className="font-bold text-[#0D7B6C] text-sm">
              {syncedCounts.invoices} Inv · {syncedCounts.payments} Rct · {syncedCounts.credit_notes} CN
            </span>
          </div>
        </div>

        {/* End-User Automatic TallyPrime Bridge Setup */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <div>
              <h3 className="text-base font-bold text-slate-900">Connect Your Own TallyPrime PC (Port 9000)</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                TallyPrime runs locally on your Windows PC, so OfficeX connects securely via your private sync token — zero shared credentials.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={handleGenerateBridgeToken}
                className="px-3.5 py-2 text-xs font-bold text-white bg-[#0D7B6C] hover:bg-[#09574C] rounded-lg flex items-center gap-1.5"
              >
                <KeyRound size={14} /> {bridgeMeta.has_token ? "Rotate Sync Token" : "Generate Sync Token"}
              </button>
              <a
                href="/api/sync/tally/connector?format=mjs"
                download
                className="px-3.5 py-2 text-xs font-bold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5"
              >
                <Download size={14} /> Download Bridge (.mjs)
              </a>
              <a
                href="/api/sync/tally/connector?format=bat"
                download
                className="px-3.5 py-2 text-xs font-bold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5"
              >
                <Download size={14} /> Windows Launcher (.bat)
              </a>
            </div>
          </div>

          {newToken && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <div>
                <span className="font-bold text-amber-900 block">Save this token now (shown once):</span>
                <code className="font-mono text-amber-950 break-all">{newToken}</code>
              </div>
              <button
                onClick={handleCopyToken}
                className="px-3 py-1.5 bg-amber-600 text-white rounded-lg font-bold inline-flex items-center gap-1 shrink-0"
              >
                <Copy size={13} /> Copy
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs text-slate-600">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
              <strong className="text-slate-900 block mb-1">1. Open TallyPrime (Port 9000)</strong>
              In TallyPrime press <kbd className="px-1 bg-white border rounded">F1</kbd> → Settings → Connectivity → Client/Server → set <strong>Both</strong> (Port <strong>9000</strong>).
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
              <strong className="text-slate-900 block mb-1">2. Set Exact Company Name</strong>
              Match your TallyPrime company name inside{" "}
              <Link href="/dashboard/owner/banking" className="text-[#0D7B6C] underline font-semibold">
                Banking &amp; ERP Setup
              </Link>.
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
              <strong className="text-slate-900 block mb-1">3. Run Bridge or Import XML</strong>
              Put both downloaded files in one folder and run <code>run-officex-tally.bat</code>, <strong>or</strong> import the XML file in Tally via <kbd className="px-1 bg-white border rounded">Alt+O</kbd>.
            </div>
          </div>

          {recentLogs.length > 0 && (
            <div className="pt-2 border-t border-slate-100 text-xs space-y-1">
              <div className="font-bold text-slate-700">Recent TallyPrime Sync Results:</div>
              {recentLogs.slice(0, 5).map((l) => (
                <div key={l.id} className="flex justify-between text-slate-600">
                  <span className="font-mono">{l.detail || l.action}</span>
                  <span className="text-slate-400">{new Date(l.created_at).toLocaleString("en-IN")}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Vouchers List */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Accounting Journal Vouchers ({vouchers.length} Total)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">Balanced double-entry debits and credits with CGST/SGST/IGST split</p>
            </div>
          </div>

          {loading ? (
            <div className="py-16 text-center">
              <div className="w-8 h-8 border-4 border-[#0D7B6C] border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
              <p className="text-xs text-slate-500">Generating Tally accounting vouchers...</p>
            </div>
          ) : vouchers.length === 0 ? (
            <div className="text-center py-12 px-4 border border-dashed border-slate-200 rounded-xl bg-slate-50/50">
              <Table className="w-10 h-10 text-slate-300 mx-auto mb-3" />
              <h4 className="text-sm font-bold text-slate-800">No Journal Entries Found</h4>
              <p className="text-xs text-slate-500 max-w-sm mx-auto mt-1">
                No issued invoices, receipts, or credit notes exist for ({period}). Issue tenant invoices or record payments first.
              </p>
              <div className="mt-4 flex justify-center gap-3">
                <Link
                  href="/billing"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0D7B6C] rounded-lg shadow-sm hover:bg-[#09574C]"
                >
                  Go to Billing
                </Link>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {vouchers.map((v, idx) => (
                <div key={idx} className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-3">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-slate-900 bg-white px-2 py-0.5 rounded border border-slate-200">
                        {v.voucher_number}
                      </span>
                      <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-teal-50 text-teal-800">
                        {v.tally_type}
                      </span>
                      <span className="text-xs font-semibold text-slate-600">{v.party_ledger}</span>
                    </div>
                    <div className="flex items-center gap-3 text-xs">
                      <span className="text-slate-400 font-mono">{v.date}</span>
                      <span className="font-bold text-slate-900 text-sm">₹{Number(v.total_amount).toLocaleString("en-IN")}</span>
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-500 italic">{v.narration}</p>
                  <div className="bg-white rounded-lg border border-slate-200 overflow-hidden">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-500 font-semibold border-b border-slate-200">
                        <tr>
                          <th className="py-2 px-3">Tally Ledger Account</th>
                          <th className="py-2 px-3 text-right">Debit (INR)</th>
                          <th className="py-2 px-3 text-right">Credit (INR)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 font-mono text-[11px]">
                        {v.entries.map((entry: any, eIdx: number) => (
                          <tr key={eIdx}>
                            <td className="py-1.5 px-3 font-sans font-medium text-slate-800">{entry.ledger}</td>
                            <td className="py-1.5 px-3 text-right text-emerald-700 font-semibold">
                              {entry.debit > 0 ? `₹${Number(entry.debit).toLocaleString("en-IN")}` : "—"}
                            </td>
                            <td className="py-1.5 px-3 text-right text-slate-700">
                              {entry.credit > 0 ? `₹${Number(entry.credit).toLocaleString("en-IN")}` : "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
