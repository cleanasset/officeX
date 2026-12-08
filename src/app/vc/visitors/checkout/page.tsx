"use client";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import {
  LogOut,
  Search,
  CheckCircle2,
  QrCode,
  AlertCircle,
  Loader2,
  UserCheck,
  ShieldAlert,
  X,
} from "lucide-react";

export default function VisitorCheckoutPage() {
  const [passInput, setPassInput] = useState("");
  const [checkoutNotes, setCheckoutNotes] = useState("");
  const [badgeReturned, setBadgeReturned] = useState(true);
  const [isManualOverride, setIsManualOverride] = useState(false);
  const [lookingUp, setLookingUp] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [matchedVisit, setMatchedVisit] = useState<any>(null);
  const [checkoutResult, setCheckoutResult] = useState<any>(null);
  const [qrScanActive, setQrScanActive] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const lookupQuery = async (rawQ: string) => {
    if (!rawQ.trim()) return;
    setLookingUp(true);
    setErrorMsg("");
    setMatchedVisit(null);
    try {
      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
      const res = await fetch(
        `/api/vc/visitors/verify?query=${encodeURIComponent(rawQ.trim())}${org ? `&orgId=${encodeURIComponent(org)}` : ""}`,
        { headers: getClientAuthHeaders() }
      );
      const json = await res.json();
      if (!res.ok || !json.success) {
        setErrorMsg(json.message || "No active visitor pass found for this query");
        return;
      }
      setMatchedVisit(json.data);
    } catch {
      setErrorMsg("Network error looking up visitor pass");
    } finally {
      setLookingUp(false);
    }
  };

  const handleLookup = async () => {
    await lookupQuery(passInput);
  };

  const stopCamera = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setQrScanActive(false);
  };

  const startQrScanner = async () => {
    setErrorMsg("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      streamRef.current = stream;
      setQrScanActive(true);
      setTimeout(() => {
        if (videoRef.current) videoRef.current.srcObject = stream;
      }, 100);
      const BarcodeDet = (window as any).BarcodeDetector;
      if (BarcodeDet) {
        const detector = new BarcodeDet({ formats: ["qr_code"] });
        const timer = setInterval(async () => {
          if (!videoRef.current || !streamRef.current) {
            clearInterval(timer);
            return;
          }
          try {
            const codes = await detector.detect(videoRef.current);
            if (codes.length > 0 && codes[0].rawValue) {
              clearInterval(timer);
              stopCamera();
              setPassInput(codes[0].rawValue);
              void lookupQuery(codes[0].rawValue);
            }
          } catch {}
        }, 500);
      }
    } catch {
      setErrorMsg("Camera scanner unavailable. Enter Pass # or Mobile manually.");
    }
  };

  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const passParam = params.get("pass") || params.get("visitId");
      if (passParam) {
        setPassInput(passParam);
        void lookupQuery(passParam);
      }
    }
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const handleCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passInput.trim() && !matchedVisit?.visitId) return;
    if (isManualOverride && !checkoutNotes.trim()) {
      setErrorMsg("Override reason is mandatory when performing a manual security checkout.");
      return;
    }

    setSubmitting(true);
    setErrorMsg("");
    try {
      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
      const res = await fetch("/api/vc/visitors/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          orgId: org || undefined,
          visitId: matchedVisit?.visitId || undefined,
          query: matchedVisit?.visitId ? undefined : passInput.trim(),
          checkoutNotes: checkoutNotes.trim() || undefined,
          badgeReturned,
          isManualOverride,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setErrorMsg(json.message || "Failed to process checkout");
        return;
      }
      setCheckoutResult(json.data);
    } catch {
      setErrorMsg("Network error processing checkout");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto space-y-6 animate-fadeIn">
      <div className="flex items-center justify-between pb-2 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Link href="/vc/dashboard" className="hover:text-[#0D7B6C]">Dashboard</Link>
            <span>/</span>
            <span className="text-[#0D7B6C] font-bold">Checkout Desk</span>
          </div>
          <h1 className="text-2xl font-black text-slate-900 mt-1">Visitor Checkout &amp; Pass Return</h1>
          <p className="text-xs text-slate-500">
            Record visitor exit, recover physical RFID badges, or log manual security overrides.
          </p>
        </div>

        <Link
          href="/vc/visitors/live"
          className="px-3.5 py-1.5 rounded-xl bg-white border border-slate-200 text-slate-700 hover:text-slate-900 text-xs font-semibold"
        >
          View Live Inside
        </Link>
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {!checkoutResult ? (
        <form onSubmit={handleCheckout} className="p-6 sm:p-8 rounded-3xl bg-white border border-slate-200 shadow-xl space-y-4">
          <div>
            <label className="text-xs font-semibold text-slate-700 block mb-1">
              Scan Exit QR or Enter Pass # / Mobile
            </label>
            <div className="flex flex-wrap gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <QrCode className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  placeholder="e.g. PASS-891024-A1B2 or +91 98201 11223"
                  value={passInput}
                  onChange={(e) => {
                    setPassInput(e.target.value);
                    setMatchedVisit(null);
                  }}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-9 pr-3.5 py-2.5 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#0D7B6C] font-mono tracking-wider"
                />
              </div>
              <button
                type="button"
                onClick={qrScanActive ? stopCamera : startQrScanner}
                className="px-3.5 py-2.5 rounded-xl bg-teal-50 hover:bg-teal-100 text-[#0D7B6C] text-xs font-bold flex items-center gap-1.5 border border-teal-200"
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>{qrScanActive ? "Close Cam" : "Scan QR"}</span>
              </button>
              <button
                type="button"
                onClick={handleLookup}
                disabled={lookingUp || !passInput.trim()}
                className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold flex items-center gap-1.5 border border-slate-300 disabled:opacity-50"
              >
                {lookingUp ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                <span>Find</span>
              </button>
            </div>
          </div>

          {qrScanActive && (
            <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
              <div className="flex items-center justify-between text-xs font-bold text-slate-800">
                <span>Scan Exit QR Badge</span>
                <button type="button" onClick={stopCamera} className="text-slate-500 hover:text-slate-900">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <video ref={videoRef} autoPlay playsInline className="w-full max-h-52 rounded-xl bg-slate-900 object-cover" />
            </div>
          )}

          {matchedVisit && (
            <div className="p-4 rounded-2xl bg-slate-50 border border-teal-200 text-xs space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-900 text-sm flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-[#0D7B6C]" />
                  <span>{matchedVisit.name}</span>
                </span>
                <span className="font-mono text-[#0D7B6C] font-bold">{matchedVisit.passNumber}</span>
              </div>
              <div className="text-slate-600">
                {matchedVisit.propertyName || "OfficeX Facility"} • {matchedVisit.company || "Individual"} • Host: <strong className="text-slate-900">{matchedVisit.hostName}</strong> • Status:{" "}
                <strong className="uppercase text-[#0D7B6C]">{matchedVisit.status?.replace("_", " ")}</strong>
              </div>
            </div>
          )}

          <label className="flex items-center justify-between p-3.5 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer text-xs">
            <span className="font-semibold text-slate-900">Physical Access Card / Badge Deposited</span>
            <input
              type="checkbox"
              checked={badgeReturned}
              onChange={(e) => setBadgeReturned(e.target.checked)}
              className="w-4 h-4 accent-blue-600 rounded"
            />
          </label>

          <label className="flex items-center justify-between p-3.5 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer text-xs">
            <span className="font-semibold text-amber-800 flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4" />
              <span>Manual Security Override (requires audit reason)</span>
            </span>
            <input
              type="checkbox"
              checked={isManualOverride}
              onChange={(e) => setIsManualOverride(e.target.checked)}
              className="w-4 h-4 accent-amber-500 rounded"
            />
          </label>

          <div>
            <label className="text-xs font-semibold text-slate-700 block mb-1">
              Checkout Notes {isManualOverride ? "* (Required for override)" : "(Optional)"}
            </label>
            <textarea
              rows={2}
              required={isManualOverride}
              placeholder="e.g. Regular meeting concluded, or Security override: guest forgot to tap out at turnstile."
              value={checkoutNotes}
              onChange={(e) => setCheckoutNotes(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#0D7B6C]"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs shadow-lg shadow-xs flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <LogOut className="w-4 h-4" />}
            <span>{submitting ? "Processing Exit..." : "Confirm Exit & Close Visit Pass"}</span>
          </button>
        </form>
      ) : (
        <div className="p-8 rounded-3xl bg-white border border-emerald-500/40 text-center space-y-4 shadow-2xl animate-scaleUp">
          <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 text-[#0D7B6C] flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-8 h-8" />
          </div>
          <h2 className="text-2xl font-black text-slate-900">Checkout Successfully Logged!</h2>
          <p className="text-xs text-slate-500">
            Pass <span className="font-mono text-slate-900">{checkoutResult.passNumber || passInput}</span> has been{" "}
            {checkoutResult.badgeReturned ? "returned & deactivated" : "closed"}. Exit timestamp:{" "}
            {new Date(checkoutResult.checkoutAt).toLocaleTimeString("en-IN")}.
          </p>

          <button
            type="button"
            onClick={() => {
              setCheckoutResult(null);
              setMatchedVisit(null);
              setPassInput("");
              setCheckoutNotes("");
              setIsManualOverride(false);
            }}
            className="px-5 py-2 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white text-xs font-bold"
          >
            Process Next Checkout
          </button>
        </div>
      )}
    </div>
  );
}
