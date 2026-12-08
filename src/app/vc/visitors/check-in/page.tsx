"use client";

import { getClientAuthHeaders } from "@/lib/auth-storage";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  QrCode,
  Search,
  CheckCircle2,
  AlertTriangle,
  UserCheck,
  ShieldCheck,
  Printer,
  Camera,
  AlertCircle,
  Loader2,
  X,
} from "lucide-react";

export default function ReceptionCheckInPage() {
  const [passQuery, setPassQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [verifiedVisitor, setVerifiedVisitor] = useState<any>(null);
  const [isCheckingIn, setIsCheckingIn] = useState(false);
  const [checkedInSuccess, setCheckedInSuccess] = useState(false);
  const [vehicleReg, setVehicleReg] = useState("");
  const [photoUrl, setPhotoUrl] = useState("");
  const [identityType, setIdentityType] = useState("");
  const [identityRefToken, setIdentityRefToken] = useState("");
  const [consentFlag, setConsentFlag] = useState(true);
  const [qrScanActive, setQrScanActive] = useState(false);
  const [webcamActive, setWebcamActive] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const runVerifyLookup = async (queryText: string) => {
    if (!queryText.trim()) return;
    setLoading(true);
    setErrorMsg("");
    setVerifiedVisitor(null);
    setCheckedInSuccess(false);

    try {
      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "default_org" : "default_org";
      const res = await fetch(`/api/vc/visitors/verify?query=${encodeURIComponent(queryText.trim())}&orgId=${encodeURIComponent(org)}`, {
        headers: getClientAuthHeaders(),
      });
      const json = await res.json();

      if (!res.ok || !json.success) {
        setErrorMsg(json.message || "No matching visitor or active pass found");
        return;
      }

      setVerifiedVisitor(json.data);
      if (json.data.vehicleReg) setVehicleReg(json.data.vehicleReg);
      if (json.data.photoUrl) setPhotoUrl(json.data.photoUrl);
      if (json.data.identityType) setIdentityType(json.data.identityType);
      if (json.data.identityRefToken) setIdentityRefToken(json.data.identityRefToken);
      setConsentFlag(json.data.consentFlag !== false);
    } catch (err: any) {
      console.error("Lookup error:", err);
      setErrorMsg("Network error connecting to verification service");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const passParam = params.get("pass") || params.get("visitId");
      if (passParam) {
        setPassQuery(passParam);
        void runVerifyLookup(passParam);
      }
    }
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const stopCamera = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setQrScanActive(false);
    setWebcamActive(false);
  };

  const startQrScanner = async () => {
    setErrorMsg("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      streamRef.current = stream;
      setQrScanActive(true);
      setWebcamActive(false);
      setTimeout(() => {
        if (videoRef.current) videoRef.current.srcObject = stream;
      }, 100);

      const BarcodeDet = (window as any).BarcodeDetector;
      if (BarcodeDet) {
        const detector = new BarcodeDet({ formats: ["qr_code"] });
        const pollTimer = setInterval(async () => {
          if (!videoRef.current || !streamRef.current) {
            clearInterval(pollTimer);
            return;
          }
          try {
            const codes = await detector.detect(videoRef.current);
            if (codes.length > 0 && codes[0].rawValue) {
              clearInterval(pollTimer);
              stopCamera();
              setPassQuery(codes[0].rawValue);
              void runVerifyLookup(codes[0].rawValue);
            }
          } catch {}
        }, 500);
      }
    } catch {
      setErrorMsg("Camera unavailable or blocked by browser permissions. Enter Pass # or Mobile manually.");
    }
  };

  const startPhotoCamera = async () => {
    setErrorMsg("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" } });
      streamRef.current = stream;
      setWebcamActive(true);
      setQrScanActive(false);
      setTimeout(() => {
        if (videoRef.current) videoRef.current.srcObject = stream;
      }, 100);
    } catch {
      setErrorMsg("Camera not accessible. Use Upload Photo instead.");
    }
  };

  const captureSnapshot = () => {
    if (!videoRef.current) return;
    const canvas = document.createElement("canvas");
    canvas.width = videoRef.current.videoWidth || 320;
    canvas.height = videoRef.current.videoHeight || 240;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
      setPhotoUrl(canvas.toDataURL("image/jpeg", 0.8));
    }
    stopCamera();
  };

  const handlePhotoFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      if (typeof r.result === "string") setPhotoUrl(r.result);
    };
    r.readAsDataURL(f);
  };

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    await runVerifyLookup(passQuery);
  };

  const handleConfirmCheckin = async () => {
    if (!verifiedVisitor?.visitId) return;

    setIsCheckingIn(true);
    setErrorMsg("");

    try {
      const res = await fetch("/api/vc/visitors/check-in", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          visitId: verifiedVisitor.visitId,
          vehicleReg: vehicleReg || undefined,
          photoUrl: photoUrl || undefined,
          identityType: identityType || undefined,
          identityRefToken: identityRefToken || undefined,
          consentFlag,
          checkinMethod: "reception_gate",
          accessPoint: `${verifiedVisitor.propertyName || "Main Lobby"} Speed-Gate #1`,
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        setErrorMsg(json.message || "Failed to complete check-in");
        return;
      }

      setCheckedInSuccess(true);
    } catch (err: any) {
      console.error("Check-in error:", err);
      setErrorMsg("Failed to connect to check-in service");
    } finally {
      setIsCheckingIn(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6 animate-fadeIn">
      <div className="flex items-center justify-between pb-2 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Link href="/vc/dashboard" className="hover:text-[#0D7B6C]">Dashboard</Link>
            <span>/</span>
            <span className="text-[#0D7B6C] font-bold">Reception Check-In</span>
          </div>
          <h1 className="text-2xl font-black text-slate-900 mt-1">Reception & Speed-Gate Desk</h1>
          <p className="text-xs text-slate-500">
            Scan visitor invitation QR token or search by mobile number to issue turnstile access credentials.
          </p>
        </div>

        <Link
          href="/vc/visitors/live"
          className="px-3.5 py-1.5 rounded-xl bg-white border border-slate-200 text-slate-700 hover:text-slate-900 text-xs font-semibold"
        >
          View Live Inside
        </Link>
      </div>

      {/* QR Scanner / Lookup Box */}
      <div className="p-6 rounded-3xl bg-white border border-slate-200 shadow-xl space-y-4">
        <div className="text-sm font-bold text-slate-900 flex items-center gap-2">
          <QrCode className="w-5 h-5 text-[#0D7B6C]" />
          <span>Scan Guest Pass or Enter Mobile / Pass #</span>
        </div>

        <form onSubmit={handleLookup} className="flex flex-wrap gap-2">
          <input
            type="text"
            required
            placeholder="e.g. PASS-891024-A1B2 or +91 98201 11223"
            value={passQuery}
            onChange={(e) => setPassQuery(e.target.value)}
            className="flex-1 min-w-[200px] bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#0D7B6C] uppercase font-mono tracking-wider"
          />
          <button
            type="button"
            onClick={qrScanActive ? stopCamera : startQrScanner}
            className="px-4 py-2.5 bg-teal-50 hover:bg-teal-100 text-[#0D7B6C] border border-teal-200 font-bold text-xs rounded-xl flex items-center gap-1.5"
          >
            <QrCode className="w-4 h-4" />
            <span>{qrScanActive ? "Close Scanner" : "Scan QR Camera"}</span>
          </button>
          <button
            type="submit"
            disabled={loading}
            className="px-5 py-2.5 bg-[#0D7B6C] hover:bg-[#0A6357] text-white font-bold text-xs rounded-xl shadow-sm flex items-center gap-2 disabled:opacity-50"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            <span>{loading ? "Verifying..." : "Verify"}</span>
          </button>
        </form>

        {(qrScanActive || webcamActive) && (
          <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
            <div className="flex items-center justify-between text-xs font-bold text-slate-800">
              <span>{qrScanActive ? "Point camera at Visitor QR Pass" : "Live Reception Photo Capture"}</span>
              <button type="button" onClick={stopCamera} className="text-slate-500 hover:text-slate-900">
                <X className="w-4 h-4" />
              </button>
            </div>
            <video ref={videoRef} autoPlay playsInline className="w-full max-h-56 rounded-xl bg-slate-900 object-cover" />
            {webcamActive && (
              <button
                type="button"
                onClick={captureSnapshot}
                className="px-4 py-2 rounded-xl bg-[#0D7B6C] text-white text-xs font-bold"
              >
                Capture Photo Snapshot
              </button>
            )}
          </div>
        )}

        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-800 text-xs flex items-center gap-2 animate-fadeIn">
            <AlertCircle className="w-4 h-4 text-rose-600 flex-shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}
      </div>

      {/* Verified Guest Details Card */}
      {verifiedVisitor && !checkedInSuccess && (
        <div className="p-6 rounded-3xl bg-white border border-blue-500/40 shadow-2xl space-y-5 animate-scaleUp">
          <div className="flex items-center justify-between pb-3 border-b border-slate-200">
            <div>
              <span className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                verifiedVisitor.canCheckIn
                  ? "bg-emerald-500/20 text-[#0D7B6C] border-emerald-500/30"
                  : "bg-red-500/20 text-red-400 border-red-500/30"
              }`}>
                {verifiedVisitor.canCheckIn ? "VERIFICATION PASSED" : `BLOCKED: ${verifiedVisitor.clearance}`}
              </span>
              <h2 className="text-xl font-black text-slate-900 mt-1">{verifiedVisitor.name}</h2>
              <div className="text-xs text-slate-500">{verifiedVisitor.company || "Individual Visitor"}</div>
            </div>

            <div className="text-right">
              <span className="text-xs font-mono font-bold text-[#0D7B6C]">{verifiedVisitor.passNumber || "NO PASS"}</span>
              <div className={`text-[11px] font-semibold mt-0.5 ${verifiedVisitor.isWatchlisted ? "text-red-400" : "text-[#0D7B6C]"}`}>
                {verifiedVisitor.isWatchlisted ? "WATCHLIST MATCH (RESTRICTED)" : "WATCHLIST CLEARED"}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 p-4 rounded-2xl border border-slate-200">
            <div>
              <span className="text-slate-500">Building / Property:</span>
              <div className="text-slate-900 font-semibold">{verifiedVisitor.propertyName || "OfficeX Facility"}</div>
            </div>
            <div>
              <span className="text-slate-500">Host Person:</span>
              <div className="text-slate-900 font-semibold">{verifiedVisitor.hostName || "Reception Desk"}</div>
            </div>
            <div>
              <span className="text-slate-500">Tenant / Org:</span>
              <div className="text-slate-900 font-semibold">{verifiedVisitor.tenantName || "General Office"}</div>
            </div>
            <div>
              <span className="text-slate-500">Authorized Zone / Floor:</span>
              <div className="text-slate-800">{verifiedVisitor.floor || "Lobby"}</div>
            </div>
            <div>
              <span className="text-slate-500">ID Type &amp; Masked Ref (V-013):</span>
              <div className="flex gap-1.5 mt-0.5">
                <select
                  value={identityType}
                  onChange={(e) => setIdentityType(e.target.value)}
                  className="bg-white border border-slate-300 rounded px-2 py-1 text-xs text-slate-900"
                >
                  <option value="">ID Type...</option>
                  <option value="aadhaar">Aadhaar</option>
                  <option value="driving_licence">DL</option>
                  <option value="passport">Passport</option>
                  <option value="employee_id">Corp ID</option>
                </select>
                <input
                  type="text"
                  placeholder="Last 4 digits"
                  value={identityRefToken}
                  onChange={(e) => setIdentityRefToken(e.target.value)}
                  className="w-full bg-white border border-slate-300 rounded px-2 py-1 text-xs text-slate-900 font-mono"
                />
              </div>
            </div>
            <div>
              <span className="text-slate-500">Allocated Vehicle:</span>
              <input
                type="text"
                placeholder="Enter reg (e.g. DL 03 CE 5541)"
                value={vehicleReg}
                onChange={(e) => setVehicleReg(e.target.value.toUpperCase())}
                className="w-full mt-0.5 bg-white border border-slate-300 rounded px-2 py-1 text-xs text-slate-900 font-mono"
              />
            </div>
          </div>

          {/* Photo Capture & Consent Controls (V-013 / V-014) */}
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-3">
              {photoUrl ? (
                <img src={photoUrl} alt="Visitor" className="w-12 h-12 rounded-xl object-cover border border-slate-300" />
              ) : (
                <div className="w-12 h-12 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-400">
                  <Camera className="w-5 h-5" />
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={startPhotoCamera}
                  className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-800 font-semibold hover:bg-slate-100"
                >
                  Take Camera Photo
                </button>
                <label className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-800 font-semibold hover:bg-slate-100 cursor-pointer">
                  <span>Upload Photo</span>
                  <input type="file" accept="image/*" onChange={handlePhotoFile} className="hidden" />
                </label>
              </div>
            </div>

            <label className="flex items-center gap-2 text-slate-800 font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={consentFlag}
                onChange={(e) => setConsentFlag(e.target.checked)}
                className="w-4 h-4 accent-[#0D7B6C] rounded"
              />
              <span>Privacy &amp; NDA Consent Verified (V-014)</span>
            </label>
          </div>

          {verifiedVisitor.isWatchlisted && (
            <div className="p-3 bg-rose-50 border border-rose-300 rounded-xl text-rose-800 text-xs flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-rose-600 flex-shrink-0" />
              <div>
                <strong>Security Alert:</strong> {verifiedVisitor.watchlistReason || "Identity is on restricted entry list."} Contact Security Manager.
              </div>
            </div>
          )}

          {verifiedVisitor.clearanceReason && !verifiedVisitor.canCheckIn && !verifiedVisitor.isWatchlisted && (
            <div className="p-3 bg-amber-50 border border-amber-300 rounded-xl text-amber-900 text-xs flex items-center gap-2">
              <AlertCircle className="w-5 h-5 text-amber-600 flex-shrink-0" />
              <span>{verifiedVisitor.clearanceReason}</span>
            </div>
          )}

          <div className="flex items-center justify-between pt-2">
            <span className="text-xs text-slate-500 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#0D7B6C]" />
              <span>Turnstiles will unlatch for 15 seconds</span>
            </span>

            <button
              type="button"
              disabled={!verifiedVisitor.canCheckIn || isCheckingIn}
              onClick={handleConfirmCheckin}
              className="px-6 py-2.5 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white font-black text-xs sm:text-sm shadow-sm transition-all flex items-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {isCheckingIn ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserCheck className="w-4 h-4" />}
              <span>{isCheckingIn ? "Opening Gate..." : "Open Turnstile & Check In"}</span>
            </button>
          </div>
        </div>
      )}

      {/* Checked In Success */}
      {checkedInSuccess && (
        <div className="p-8 rounded-3xl bg-white border border-emerald-500/40 text-center space-y-4 shadow-2xl animate-scaleUp">
          <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 text-[#0D7B6C] flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-8 h-8" />
          </div>
          <h2 className="text-2xl font-black text-slate-900">Visitor Checked In!</h2>
          <p className="text-xs text-slate-500 max-w-sm mx-auto">
            Speed-gate #1 opened. Visit logged into live building occupancy and notification dispatched to host {verifiedVisitor?.hostName}.
          </p>

          <div className="flex justify-center gap-3 pt-2">
            <Link
              href={`/vc/badges?name=${encodeURIComponent(verifiedVisitor?.name || "")}&pass=${encodeURIComponent(verifiedVisitor?.passNumber || "")}`}
              className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold border border-slate-300 flex items-center gap-1.5"
            >
              <Printer className="w-4 h-4" />
              <span>Print Visitor Badge</span>
            </Link>

            <button
              type="button"
              onClick={() => {
                setVerifiedVisitor(null);
                setPassQuery("");
                setCheckedInSuccess(false);
              }}
              className="px-4 py-2 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white text-xs font-bold shadow-md"
            >
              Scan Next Guest
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
