"use client";

import React, { useState, useEffect, Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import {
  Printer,
  QrCode,
  Smartphone,
  Search,
  Loader2,
} from "lucide-react";

function BadgePassContent() {
  const searchParams = useSearchParams();
  const paramPass = searchParams.get("pass") || "";
  const paramName = searchParams.get("name") || "";

  const [badgeType, setBadgeType] = useState<"standard" | "vip" | "contractor">("standard");
  const [visitorName, setVisitorName] = useState(paramName || "Visitor Guest");
  const [company, setCompany] = useState("Guest Organization");
  const [hostName, setHostName] = useState("Host Contact");
  const [zone, setZone] = useState("Main Lobby");
  const [passNumber, setPassNumber] = useState(paramPass || "PASS-PREVIEW");
  const [qrToken, setQrToken] = useState(paramPass || "PASS-PREVIEW");
  const [validWindow, setValidWindow] = useState("TODAY ONLY");
  const [lookupInput, setLookupInput] = useState(paramPass);
  const [loading, setLoading] = useState(false);

  const loadPassDetails = async (q: string) => {
    if (!q.trim()) return;
    setLoading(true);
    try {
      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
      const res = await fetch(
        `/api/vc/visitors/verify?query=${encodeURIComponent(q.trim())}${org ? `&orgId=${encodeURIComponent(org)}` : ""}`,
        { headers: getClientAuthHeaders() }
      );
      const json = await res.json();
      if (json.success && json.data) {
        const d = json.data;
        setVisitorName(d.name || "Visitor");
        setCompany(d.company || "Individual");
        setHostName(d.hostName || "Host Desk");
        setZone(d.floor || d.zoneId || "Main Lobby");
        setPassNumber(d.passNumber || q.trim());
        setQrToken(d.qrToken || d.passNumber || q.trim());
        if (d.visitorType === "vip") setBadgeType("vip");
        else if (d.visitorType === "contractor" || d.visitorType === "vendor") setBadgeType("contractor");
        else setBadgeType("standard");
        if (d.visitStart && d.visitEnd) {
          setValidWindow(
            `${new Date(d.visitStart).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} – ${new Date(
              d.visitEnd
            ).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
          );
        }
      }
    } catch (err) {
      console.error("Badge lookup error:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (paramPass) {
      loadPassDetails(paramPass);
    }
  }, [paramPass]);

  const handlePrint = () => {
    window.print();
  };

  const whatsappText = `*OFFICEX DIGITAL ACCESS PASS*\nGuest: ${visitorName} (${company})\nPass #: ${passNumber}\nHost: ${hostName}\nZone: ${zone}\nValid: ${validWindow}`;

  return (
    <div className="max-w-3xl mx-auto space-y-6 animate-fadeIn">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-slate-800 print:hidden">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Link href="/vc/dashboard" className="hover:text-blue-400">Dashboard</Link>
            <span>/</span>
            <span className="text-blue-400 font-bold">Badge Designer &amp; Issuance</span>
          </div>
          <h1 className="text-2xl font-black text-white mt-1">Commercial Visitor Pass Badge</h1>
          <p className="text-xs text-slate-400">
            Load any issued Pass # or mobile number to render a scannable thermal badge.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <a
            href={`https://api.whatsapp.com/send?text=${encodeURIComponent(whatsappText)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center gap-1.5"
          >
            <Smartphone className="w-4 h-4" />
            <span>WhatsApp Pass</span>
          </a>
          <button
            type="button"
            onClick={handlePrint}
            className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs flex items-center gap-2 shadow-lg shadow-blue-600/30"
          >
            <Printer className="w-4 h-4" />
            <span>Print Pass</span>
          </button>
        </div>
      </div>

      {/* Live Pass Lookup */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          loadPassDetails(lookupInput);
        }}
        className="p-4 rounded-2xl bg-slate-900/80 border border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs print:hidden"
      >
        <div className="flex items-center gap-2 flex-1 min-w-[220px]">
          <input
            type="text"
            value={lookupInput}
            onChange={(e) => setLookupInput(e.target.value)}
            placeholder="Lookup Pass # or Mobile (e.g. PASS-123456)"
            className="flex-1 bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono"
          />
          <button
            type="submit"
            disabled={loading}
            className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold flex items-center gap-1.5"
          >
            {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
            <span>Load Pass</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {(["standard", "vip", "contractor"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setBadgeType(t)}
              className={`px-3 py-1.5 rounded-lg font-semibold uppercase ${
                badgeType === t ? "bg-blue-600 text-white" : "bg-slate-950 text-slate-400 hover:text-white"
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      </form>

      {/* Pass Canvas Preview */}
      <div className="flex justify-center py-6">
        <div
          className={`w-80 rounded-3xl p-6 border shadow-2xl space-y-4 text-center transition-all ${
            badgeType === "vip"
              ? "bg-gradient-to-b from-purple-950 via-slate-950 to-slate-950 border-purple-500/50"
              : badgeType === "contractor"
              ? "bg-gradient-to-b from-amber-950 via-slate-950 to-slate-950 border-amber-500/50"
              : "bg-gradient-to-b from-slate-900 via-slate-950 to-slate-950 border-slate-700"
          }`}
        >
          <div className="flex items-center justify-between pb-3 border-b border-slate-800">
            <div className="text-left">
              <div className="text-xs font-black tracking-tight text-white">OFFICEX</div>
              <div className="text-[9px] text-slate-400">VISITOR ACCESS PASS</div>
            </div>
            <span
              className={`text-[9px] font-black uppercase px-2 py-0.5 rounded tracking-wider ${
                badgeType === "vip"
                  ? "bg-purple-500/20 text-purple-300 border border-purple-500/40"
                  : badgeType === "contractor"
                  ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                  : "bg-blue-500/20 text-blue-400 border border-blue-500/40"
              }`}
            >
              {badgeType.toUpperCase()} PASS
            </span>
          </div>

          <div className="flex justify-center py-2">
            <div className="w-36 h-36 bg-white p-2.5 rounded-2xl flex items-center justify-center shadow-lg">
              {qrToken ? (
                <img
                  src={`https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=${encodeURIComponent(qrToken)}`}
                  alt="Visitor QR Pass"
                  className="w-full h-full object-contain"
                />
              ) : (
                <QrCode className="w-full h-full text-slate-950" />
              )}
            </div>
          </div>

          <div className="space-y-1">
            <div className="text-lg font-black text-white">{visitorName}</div>
            <div className="text-xs text-slate-400">{company}</div>
          </div>

          <div className="bg-slate-900/90 p-3 rounded-xl border border-slate-800 text-[11px] text-left space-y-1">
            <div className="flex justify-between">
              <span className="text-slate-500">Host:</span>
              <span className="font-semibold text-slate-200">{hostName}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Access Zone:</span>
              <span className="font-semibold text-blue-400">{zone}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Validity:</span>
              <span className="font-mono text-emerald-400 font-bold">{validWindow}</span>
            </div>
          </div>

          <div className="text-[10px] text-slate-500 font-mono">
            {passNumber} • Turnstile Encrypted
          </div>
        </div>
      </div>
    </div>
  );
}

export default function BadgePassPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-slate-400 text-xs">Loading badge renderer...</div>}>
      <BadgePassContent />
    </Suspense>
  );
}
