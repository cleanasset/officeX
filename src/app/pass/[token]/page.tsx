"use client";

import React, { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { QrCodeImage, downloadQrPng } from "@/components/visitor/QrCodeImage";
import {
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  Loader2,
  MapPin,
  ShieldAlert,
  UserCheck,
} from "lucide-react";

interface PublicPassData {
  passNumber: string;
  qrToken: string;
  passStatus: string;
  validFrom: string;
  validTo: string;
  visitorName: string;
  company: string | null;
  visitorType: string;
  propertyName: string | null;
  hostName: string | null;
  floor: string | null;
  zoneId: string | null;
  purpose: string | null;
  visitStart: string;
  visitEnd: string;
  visitStatus: string;
  approvalStatus: string;
}

export default function PublicVisitorPassPage() {
  const params = useParams<{ token: string }>();
  const token = decodeURIComponent(String(params?.token || ""));
  const [passData, setPassData] = useState<PublicPassData | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    if (!token) {
      setErrorMsg("Missing visitor pass token.");
      setLoading(false);
      return;
    }
    fetch(`/api/vc/pass/${encodeURIComponent(token)}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((json) => {
        if (json.success && json.data) {
          setPassData(json.data);
        } else {
          setErrorMsg(json.message || "Pass not found or expired.");
        }
      })
      .catch(() => setErrorMsg("Unable to load visitor pass."))
      .finally(() => setLoading(false));
  }, [token]);

  const handleDownload = async () => {
    if (!passData?.qrToken) return;
    setDownloading(true);
    try {
      const passUrl =
        typeof window !== "undefined"
          ? `${window.location.origin}/pass/${encodeURIComponent(passData.qrToken)}`
          : passData.qrToken;
      await downloadQrPng(
        passUrl,
        `officex-pass-${passData.passNumber || "qr"}.png`
      );
    } finally {
      setDownloading(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="flex items-center gap-2 text-xs text-slate-600 font-semibold">
          <Loader2 className="w-5 h-5 animate-spin text-[#0D7B6C]" />
          <span>Loading your OfficeX Digital Pass...</span>
        </div>
      </div>
    );
  }

  if (errorMsg || !passData) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-sm w-full bg-white border border-rose-200 rounded-3xl p-6 text-center space-y-3 shadow-lg">
          <ShieldAlert className="w-10 h-10 text-rose-500 mx-auto" />
          <h1 className="text-lg font-black text-slate-900">Visitor Pass Unavailable</h1>
          <p className="text-xs text-slate-600">{errorMsg}</p>
        </div>
      </div>
    );
  }

  const isRevoked =
    passData.passStatus === "revoked" ||
    passData.passStatus === "used" ||
    passData.visitStatus === "cancelled" ||
    passData.visitStatus === "denied" ||
    passData.visitStatus === "checked_out";
  const isPending = passData.approvalStatus === "pending";

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-sm bg-white border border-slate-200 rounded-3xl p-6 shadow-xl space-y-5">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <div>
            <div className="text-xs font-black tracking-tight text-slate-900">OFFICEX</div>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Digital Visitor Access Pass
            </div>
          </div>
          <span
            className={`text-[10px] font-bold uppercase px-2.5 py-1 rounded-full border ${
              isRevoked
                ? "bg-rose-50 text-rose-700 border-rose-200"
                : isPending
                ? "bg-amber-50 text-amber-800 border-amber-200"
                : "bg-teal-50 text-[#0D7B6C] border-teal-200"
            }`}
          >
            {isRevoked
              ? passData.visitStatus.replace("_", " ")
              : isPending
              ? "Awaiting Approval"
              : passData.visitStatus === "checked_in"
              ? "Checked In"
              : "Active Pass"}
          </span>
        </div>

        <div className="flex flex-col items-center space-y-2 py-1">
          <div className="w-48 h-48 bg-white p-3 rounded-2xl border border-slate-200 shadow-xs flex items-center justify-center">
            <QrCodeImage
              value={
                typeof window !== "undefined"
                  ? `${window.location.origin}/pass/${encodeURIComponent(passData.qrToken)}`
                  : passData.qrToken
              }
              size={220}
              alt={`QR Pass ${passData.passNumber}`}
            />
          </div>
          <div className="text-xs font-mono font-bold text-[#0D7B6C]">{passData.passNumber}</div>
          <p className="text-[11px] text-slate-500 text-center">
            Show this QR code to Security / Reception Desk at the lobby gate.
          </p>
        </div>

        <div className="text-center space-y-0.5">
          <h1 className="text-xl font-black text-slate-900">{passData.visitorName}</h1>
          <div className="text-xs text-slate-500">
            {passData.company || "Visitor"} • {passData.visitorType?.toUpperCase()}
          </div>
        </div>

        <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500 flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5 text-[#0D7B6C]" />
              Building
            </span>
            <span className="font-bold text-slate-900 text-right">
              {passData.propertyName || "OfficeX Facility"}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500 flex items-center gap-1.5">
              <UserCheck className="w-3.5 h-3.5 text-[#0D7B6C]" />
              Host
            </span>
            <span className="font-semibold text-slate-900 text-right">
              {passData.hostName || "Host Desk"}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500 flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-[#0D7B6C]" />
              Access Zone
            </span>
            <span className="font-semibold text-[#0D7B6C] text-right">
              {passData.floor || passData.zoneId || "Main Lobby"}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500 flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-[#0D7B6C]" />
              Date
            </span>
            <span className="font-semibold text-slate-900">
              {new Date(passData.visitStart).toLocaleDateString("en-IN", {
                day: "2-digit",
                month: "short",
                year: "numeric",
                timeZone: "Asia/Kolkata",
              })}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-[#0D7B6C]" />
              Valid Window
            </span>
            <span className="font-mono font-bold text-slate-900">
              {new Date(passData.visitStart).toLocaleTimeString("en-IN", {
                hour: "2-digit",
                minute: "2-digit",
                timeZone: "Asia/Kolkata",
              })}
              {" – "}
              {new Date(passData.visitEnd).toLocaleTimeString("en-IN", {
                hour: "2-digit",
                minute: "2-digit",
                timeZone: "Asia/Kolkata",
              })}
            </span>
          </div>
        </div>

        <button
          type="button"
          disabled={downloading}
          onClick={handleDownload}
          className="w-full py-3 rounded-2xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white font-bold text-xs flex items-center justify-center gap-2 shadow-sm cursor-pointer disabled:opacity-50"
        >
          <Download className="w-4 h-4" />
          <span>{downloading ? "Generating PNG..." : "Download QR Pass (PNG)"}</span>
        </button>

        <div className="flex items-center justify-center gap-1.5 text-[10px] text-slate-400">
          <CheckCircle2 className="w-3.5 h-3.5 text-[#0D7B6C]" />
          <span>Powered by OfficeX Visitor Security</span>
        </div>
      </div>
    </div>
  );
}
