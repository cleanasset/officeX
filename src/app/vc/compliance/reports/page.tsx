"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import { Download, Printer, RefreshCw, Loader2 } from "lucide-react";

export default function ComplianceReportsPage() {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const loadMis = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/cm/reports", { headers: getClientAuthHeaders() });
      const json = await res.json();
      if (json.success && json.data) setData(json.data);
    } catch {}
    setLoading(false);
  };

  useEffect(() => {
    loadMis();
  }, []);

  const handleCsvDownload = async () => {
    try {
      const res = await fetch("/api/cm/reports?format=csv", { headers: getClientAuthHeaders() });
      if (!res.ok) return;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `officex-compliance-mis-${new Date().toISOString().split("T")[0]}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {}
  };

  const s = data?.summary || {
    complianceScore: 0,
    totalObligations: 0,
    overdueCount: 0,
    criticalOverdueCount: 0,
    openCapaCount: 0,
    openIncidentsCount: 0,
    expiringEvidenceCount: 0,
    propertiesCount: 0,
  };

  return (
    <div className="space-y-6 animate-fadeIn">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Link href="/vc/compliance" className="hover:text-[#0D7B6C]">Dashboard</Link>
            <span>/</span>
            <span className="text-[#0D7B6C] font-bold">Reports &amp; Executive MIS</span>
          </div>
          <h1 className="text-2xl font-black text-slate-900 mt-1">Compliance Intelligence &amp; Audit Reports</h1>
          <p className="text-xs text-slate-500">
            Live MIS reconciled directly from PostgreSQL compliance registers, evidence, incidents &amp; CAPA.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button type="button" onClick={loadMis} className="p-2 rounded-xl bg-white border border-slate-200 text-slate-700 hover:text-slate-900 cursor-pointer">
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          </button>
          <button type="button" onClick={() => window.print()} className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-900 font-bold text-xs flex items-center gap-1.5 cursor-pointer">
            <Printer className="w-4 h-4" />
            <span>Print / PDF</span>
          </button>
          <button type="button" onClick={handleCsvDownload} className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center gap-1.5 shadow-md cursor-pointer">
            <Download className="w-4 h-4" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {loading && !data ? (
        <div className="p-12 text-center text-slate-500">
          <Loader2 className="w-6 h-6 animate-spin mx-auto text-[#0D7B6C] mb-2" />
          <div>Compiling real-time Compliance MIS...</div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-md">
              <div className="text-xs text-slate-500 font-semibold uppercase">Weighted Compliance Score</div>
              <div className="text-3xl font-black text-[#0D7B6C] mt-1">{s.complianceScore}%</div>
              <div className="text-[11px] text-slate-500 mt-1">
                Across {s.propertiesCount} properties &amp; {s.totalObligations} obligations
              </div>
            </div>

            <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-md">
              <div className="text-xs text-slate-500 font-semibold uppercase">Open Actions &amp; Incidents</div>
              <div className="text-3xl font-black text-amber-700 mt-1">{s.openCapaCount} CAPA · {s.openIncidentsCount} Inc</div>
              <div className="text-[11px] text-slate-500 mt-1">{s.expiringEvidenceCount} expiring/expired certificates</div>
            </div>

            <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-md">
              <div className="text-xs text-slate-500 font-semibold uppercase">Overdue &amp; Critical Items</div>
              <div className="text-3xl font-black text-rose-600 mt-1">{s.overdueCount} ({s.criticalOverdueCount} Critical)</div>
              <div className="text-[11px] text-slate-500 mt-1">Direct drill-down below</div>
            </div>
          </div>

          <div className="p-6 rounded-3xl bg-white border border-slate-200 shadow-xl space-y-4">
            <h3 className="text-sm font-extrabold text-slate-900">Live Obligation &amp; Statutory Status Breakdown</h3>
            {(!data?.obligations || data.obligations.length === 0) ? (
              <div className="text-xs text-slate-500 py-6 text-center">
                No compliance obligations registered yet. Add properties &amp; obligations to populate your executive MIS.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 text-xs">
                {data.obligations.slice(0, 20).map((o: any) => (
                  <div key={o.id} className="py-3 flex items-center justify-between gap-4">
                    <div>
                      <div className="font-bold text-slate-900">{o.requirement}</div>
                      <div className="text-slate-500">{o.propertyName || "Facility"} · {o.authority || o.category} · Due: {o.nextDueDate || "—"}</div>
                    </div>
                    <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                      o.computedStatus === "compliant"
                        ? "bg-emerald-500/20 text-[#0D7B6C]"
                        : o.computedStatus === "due_soon"
                        ? "bg-amber-500/20 text-amber-800"
                        : "bg-rose-500/20 text-rose-600"
                    }`}>
                      {String(o.computedStatus).replace("_", " ")}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
