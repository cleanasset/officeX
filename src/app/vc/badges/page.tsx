"use client";

import React, { useState, useEffect, Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import { QrCodeImage, downloadQrPng } from "@/components/visitor/QrCodeImage";
import {
  Printer,
  QrCode,
  Smartphone,
  Search,
  Loader2,
  Download,
  Link as LinkIcon,
} from "lucide-react";

function BadgePassContent() {
  const searchParams = useSearchParams();
  const paramPass = searchParams.get("pass") || "";
  const paramName = searchParams.get("name") || "";

  const [badgeType, setBadgeType] = useState<"standard" | "vip" | "contractor">("standard");
  const [visitorName, setVisitorName] = useState(paramName || "Visitor Guest");
  const [company, setCompany] = useState("Guest Organization");
  const [propertyName, setPropertyName] = useState("OfficeX Facility");
  const [hostName, setHostName] = useState("Host Contact");
  const [zone, setZone] = useState("Main Lobby");
  const [photoUrl, setPhotoUrl] = useState("");
  const [passNumber, setPassNumber] = useState(paramPass || "PASS-PREVIEW");
  const [qrToken, setQrToken] = useState(paramPass || "PASS-PREVIEW");
  const [validWindow, setValidWindow] = useState("TODAY ONLY");
  const [lookupInput, setLookupInput] = useState(paramPass);
  const [loading, setLoading] = useState(false);
  const [badgeCfg, setBadgeCfg] = useState({
    company_label: "OFFICEX",
    show_qr: true,
    show_photo: true,
    show_zone: true,
    show_building: true,
  });

  useEffect(() => {
    fetch("/api/vc/settings", { headers: getClientAuthHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (json?.success && json.data?.badgeTemplate) {
          const bt = json.data.badgeTemplate;
          setBadgeCfg({
            company_label: bt.company_label || "OFFICEX",
            show_qr: bt.show_qr !== false,
            show_photo: bt.show_photo !== false,
            show_zone: bt.show_zone !== false,
            show_building: bt.show_building !== false,
          });
        }
      })
      .catch(() => {});
  }, []);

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
        setPropertyName(d.propertyName || "OfficeX Facility");
        setHostName(d.hostName || "Host Desk");
        setZone(d.floor || d.zoneId || "Main Lobby");
        setPhotoUrl(d.photoUrl || "");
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

  const publicPassUrl =
    typeof window !== "undefined" && qrToken && qrToken !== "PASS-PREVIEW"
      ? `${window.location.origin}/pass/${encodeURIComponent(qrToken)}`
      : "";

  const whatsappText = `*OFFICEX DIGITAL ACCESS PASS*\nGuest: ${visitorName} (${company})\nPass #: ${passNumber}\nHost: ${hostName}\nZone: ${zone}\nValid: ${validWindow}${
    publicPassUrl ? `\nOpen QR Pass: ${publicPassUrl}` : ""
  }`;

  return (
    <div className="max-w-3xl mx-auto space-y-6 animate-fadeIn">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-slate-200 print:hidden">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Link href="/vc/dashboard" className="hover:text-[#0D7B6C]">Dashboard</Link>
            <span>/</span>
            <span className="text-[#0D7B6C] font-bold">Badge Designer &amp; Issuance</span>
          </div>
          <h1 className="text-2xl font-black text-slate-900 mt-1">Commercial Visitor Pass Badge</h1>
          <p className="text-xs text-slate-500">
            Load any issued Pass # or mobile number to render a scannable thermal badge.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {publicPassUrl && (
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(publicPassUrl);
                alert("Guest pass link copied! Share directly with visitor (no login needed).");
              }}
              className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-800 border border-slate-200 font-bold text-xs flex items-center gap-1.5 cursor-pointer"
            >
              <LinkIcon className="w-4 h-4 text-[#0D7B6C]" />
              <span>Copy Pass Link</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void downloadQrPng(qrToken || passNumber, `officex-pass-${passNumber}.png`)}
            className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-800 border border-slate-200 font-bold text-xs flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-4 h-4 text-[#0D7B6C]" />
            <span>Download QR</span>
          </button>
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
            className="px-4 py-2 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white font-bold text-xs flex items-center gap-2 shadow-lg shadow-xs cursor-pointer"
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
        className="p-4 rounded-2xl bg-white border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs print:hidden"
      >
        <div className="flex items-center gap-2 flex-1 min-w-[220px]">
          <input
            type="text"
            value={lookupInput}
            onChange={(e) => setLookupInput(e.target.value)}
            placeholder="Lookup Pass # or Mobile (e.g. PASS-123456)"
            className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-mono"
          />
          <button
            type="submit"
            disabled={loading}
            className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-900 font-bold flex items-center gap-1.5"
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
                badgeType === t ? "bg-[#0D7B6C] text-white" : "bg-slate-50 text-slate-500 hover:text-slate-900"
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
          className={`w-80 rounded-3xl p-6 border shadow-xl space-y-4 text-center transition-all ${
            badgeType === "vip"
              ? "bg-gradient-to-b from-purple-50 via-white to-purple-50/40 border-purple-300"
              : badgeType === "contractor"
              ? "bg-gradient-to-b from-amber-50 via-white to-amber-50/40 border-amber-300"
              : "bg-gradient-to-b from-white via-slate-50 to-teal-50/40 border-slate-300"
          }`}
        >
          <div className="flex items-center justify-between pb-3 border-b border-slate-200">
            <div className="text-left">
              <div className="text-xs font-black tracking-tight text-slate-900">{badgeCfg.company_label}</div>
              <div className="text-[9px] text-slate-500">VISITOR ACCESS PASS</div>
            </div>
            <span
              className={`text-[9px] font-black uppercase px-2 py-0.5 rounded tracking-wider ${
                badgeType === "vip"
                  ? "bg-purple-100 text-purple-800 border border-purple-200"
                  : badgeType === "contractor"
                  ? "bg-amber-100 text-amber-800 border border-amber-200"
                  : "bg-teal-50 text-[#0D7B6C] border border-teal-200"
              }`}
            >
              {badgeType.toUpperCase()} PASS
            </span>
          </div>

          {badgeCfg.show_photo && photoUrl && (
            <div className="flex justify-center">
              <img src={photoUrl} alt={visitorName} className="w-16 h-16 rounded-2xl object-cover border border-slate-300 shadow-xs" />
            </div>
          )}

          {badgeCfg.show_qr && (
            <div className="flex justify-center py-1">
              <div className="w-36 h-36 bg-white p-2.5 rounded-2xl flex items-center justify-center border border-slate-200 shadow-sm">
                {qrToken ? (
                  <QrCodeImage value={qrToken} size={180} alt="Visitor QR Pass" />
                ) : (
                  <QrCode className="w-full h-full text-slate-950" />
                )}
              </div>
            </div>
          )}

          <div className="space-y-1">
            <div className="text-lg font-black text-slate-900">{visitorName}</div>
            <div className="text-xs text-slate-500">{company}</div>
          </div>

          <div className="bg-white p-3 rounded-xl border border-slate-200 text-[11px] text-left space-y-1">
            {badgeCfg.show_building && (
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Building:</span>
                <span className="font-semibold text-slate-800 truncate max-w-[160px]">{propertyName}</span>
              </div>
            )}
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Host:</span>
              <span className="font-semibold text-slate-800 truncate max-w-[160px]">{hostName}</span>
            </div>
            {badgeCfg.show_zone && (
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Access Zone:</span>
                <span className="font-semibold text-[#0D7B6C] truncate max-w-[160px]">{zone}</span>
              </div>
            )}
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Validity:</span>
              <span className="font-mono text-[#0D7B6C] font-bold">{validWindow}</span>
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
    <Suspense fallback={<div className="p-8 text-center text-slate-500 text-xs">Loading badge renderer...</div>}>
      <BadgePassContent />
    </Suspense>
  );
}
