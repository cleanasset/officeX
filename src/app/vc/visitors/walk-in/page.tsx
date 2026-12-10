"use client";

import { getClientAuthHeaders } from "@/lib/auth-storage";
import { VisitorPropertyPicker, useVisitorCoreContext } from "@/components/visitor/VisitorCoreContext";
import { QrCodeImage, downloadQrPng } from "@/components/visitor/QrCodeImage";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  Camera,
  CheckCircle2,
  ArrowRight,
  ShieldCheck,
  Sparkles,
  AlertCircle,
  Loader2,
  Download,
} from "lucide-react";

export default function WalkInRegistrationPage() {
  const { context: coreCtx, reload: reloadCore } = useVisitorCoreContext();
  const [selectedPropertyId, setSelectedPropertyId] = useState("");
  const [selectedPropertyName, setSelectedPropertyName] = useState("OfficeX Facility");
  const [visitorName, setVisitorName] = useState("");
  const [company, setCompany] = useState("");
  const [mobile, setMobile] = useState("");
  const [hostName, setHostName] = useState("");
  const [visitorType, setVisitorType] = useState("guest");
  const [riskLevel, setRiskLevel] = useState("low");
  const [zone, setZone] = useState("Main Lobby");
  const [identityType, setIdentityType] = useState("");
  const [identityRefToken, setIdentityRefToken] = useState("");
  const [photoUrl, setPhotoUrl] = useState("");
  const [consentFlag, setConsentFlag] = useState(true);
  const [purpose, setPurpose] = useState("Consultation / Meeting");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [passNumber, setPassNumber] = useState("");
  const [qrToken, setQrToken] = useState("");
  const [approvalStatus, setApprovalStatus] = useState("");

  useEffect(() => {
    if (!selectedPropertyId && coreCtx.properties.length > 0) {
      setSelectedPropertyId(coreCtx.properties[0].id);
      setSelectedPropertyName(coreCtx.properties[0].propertyName);
    }
  }, [coreCtx.properties, selectedPropertyId]);

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") setPhotoUrl(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleWalkInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!consentFlag && coreCtx.requiredFields.consent_required) {
      setErrorMsg("Visitor privacy & NDA consent acknowledgement is required (V-014).");
      return;
    }
    if (coreCtx.requiredFields.photo_required && !photoUrl) {
      setErrorMsg("Visitor photo capture is required by building security policy (V-013).");
      return;
    }
    setIsSubmitting(true);
    setErrorMsg("");

    try {
      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
      const activeProp = coreCtx.properties.find((p) => p.id === selectedPropertyId);
      const start = new Date();
      const end = new Date(start.getTime() + 4 * 60 * 60 * 1000);

      const res = await fetch("/api/vc/visitors", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          orgId: org || undefined,
          strictValidation: true,
          name: visitorName,
          company,
          mobile,
          hostName: hostName.trim(),
          purpose,
          visitorType,
          riskLevel,
          propertyId: activeProp?.id || selectedPropertyId || "",
          propertyName: activeProp?.propertyName || selectedPropertyName || "OfficeX Facility",
          isWalkIn: true,
          floor: zone,
          zoneId: zone,
          visitStart: start.toISOString(),
          visitEnd: end.toISOString(),
          identityType: identityType || undefined,
          identityRefToken: identityRefToken || undefined,
          photoUrl: photoUrl || undefined,
          consentFlag,
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        setErrorMsg(json.message || "Failed to register walk-in visitor");
        setIsSubmitting(false);
        return;
      }

      setPassNumber(json.data.passNumber);
      setQrToken(json.data.qrToken);
      setApprovalStatus(json.data.approvalStatus || "pending");
      setSubmitted(true);
    } catch (err: any) {
      console.error("Walk-in error:", err);
      setErrorMsg("Network error connecting to kiosk service");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6 animate-fadeIn">
      <div className="flex items-center justify-between pb-2 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Link href="/vc/dashboard" className="hover:text-[#0D7B6C]">Dashboard</Link>
            <span>/</span>
            <span className="text-[#0D7B6C] font-bold">Walk-In Kiosk</span>
          </div>
          <h1 className="text-2xl font-black text-slate-900 mt-1">Lobby Walk-In Registration</h1>
          <p className="text-xs text-slate-500">
            Self-service touch kiosk for unannounced guests, job candidates, and courier agents.
          </p>
        </div>

        <Link
          href="/vc/visitors/live"
          className="px-3.5 py-1.5 rounded-xl bg-white border border-slate-200 text-slate-700 hover:text-slate-900 text-xs font-semibold"
        >
          View Inside
        </Link>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 flex-shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {!submitted ? (
        <form onSubmit={handleWalkInSubmit} className="p-6 sm:p-8 rounded-3xl bg-white border border-slate-200 shadow-xl space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#0D7B6C] font-bold uppercase tracking-wider bg-teal-50 p-2.5 rounded-xl border border-teal-200">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4" />
              <span>Kiosk Express Mode — Instant Turnstile Token</span>
            </div>
            <VisitorPropertyPicker
              properties={coreCtx.properties}
              value={selectedPropertyId}
              onChange={(id, prop) => {
                setSelectedPropertyId(id);
                setSelectedPropertyName(prop?.propertyName || "OfficeX Facility");
              }}
              onPropertyAdded={() => reloadCore()}
              compact
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">Your Full Name *</label>
              <input
                type="text"
                required
                placeholder="e.g. Ankit Singhania"
                value={visitorName}
                onChange={(e) => setVisitorName(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-[#0D7B6C]"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">Company / Organization</label>
              <input
                type="text"
                placeholder="e.g. Individual or PwC India"
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-[#0D7B6C]"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">Mobile Number (SMS verification) *</label>
              <input
                type="tel"
                required
                placeholder="+91 98765 43210"
                value={mobile}
                onChange={(e) => setMobile(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-[#0D7B6C]"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">Person / Host You Are Visiting *</label>
              <input
                type="text"
                required
                placeholder="e.g. Arun Jaitley or Company Name"
                value={hostName}
                onChange={(e) => setHostName(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-[#0D7B6C]"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">Visitor Type</label>
              <select
                value={visitorType}
                onChange={(e) => {
                  const val = e.target.value;
                  setVisitorType(val);
                  if (val === "contractor" || val === "vendor") setRiskLevel("high");
                  else setRiskLevel("low");
                }}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-[#0D7B6C]"
              >
                <option value="guest">Guest</option>
                <option value="client">Client</option>
                <option value="interview">Interview Candidate</option>
                <option value="contractor">Contractor / Technician</option>
                <option value="vendor">Vendor</option>
                <option value="service_provider">Service Provider</option>
                <option value="delivery">Delivery / Courier</option>
                <option value="vip">VIP Guest</option>
                <option value="emergency">Emergency / Official</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">Security Risk Tier (V-019)</label>
              <select
                value={riskLevel}
                onChange={(e) => setRiskLevel(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-[#0D7B6C]"
              >
                <option value="low">Standard (Low Risk)</option>
                <option value="medium">Medium Risk (Supervised)</option>
                <option value="high">High Risk (Requires Manager Approval)</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">Access Zone / Floor</label>
              <select
                value={zone}
                onChange={(e) => setZone(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-[#0D7B6C]"
              >
                {coreCtx.accessZones.map((z) => (
                  <option key={z} value={z}>{z}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">ID Type &amp; Ref (Optional / Masked)</label>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={identityType}
                  onChange={(e) => setIdentityType(e.target.value)}
                  className="bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2 text-xs text-slate-900"
                >
                  <option value="">ID Type...</option>
                  <option value="aadhaar">Aadhaar</option>
                  <option value="driving_licence">Driving Licence</option>
                  <option value="passport">Passport</option>
                  <option value="employee_id">Corp/Govt ID</option>
                </select>
                <input
                  type="text"
                  placeholder="Last 4 digits"
                  value={identityRefToken}
                  onChange={(e) => setIdentityRefToken(e.target.value)}
                  className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900"
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">Visit Purpose</label>
              <input
                type="text"
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-[#0D7B6C]"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">Visitor Selfie / ID Photo (V-013)</label>
              <label className="flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 cursor-pointer hover:bg-slate-100">
                <Camera className="w-4 h-4 text-[#0D7B6C]" />
                <span>{photoUrl ? "Photo Captured (Replace)" : "Capture / Upload Photo"}</span>
                <input type="file" accept="image/*" capture="user" onChange={handlePhotoUpload} className="hidden" />
              </label>
            </div>
          </div>

          <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={consentFlag}
                onChange={(e) => setConsentFlag(e.target.checked)}
                className="w-4 h-4 accent-[#0D7B6C] rounded"
              />
              <span>Visitor acknowledges Digital Privacy &amp; NDA Consent (V-014)</span>
            </label>

            <button
              type="submit"
              disabled={isSubmitting}
              className="px-6 py-2.5 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white font-bold text-xs shadow-lg shadow-xs flex items-center gap-2 disabled:opacity-50"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Issuing Pass...</span>
                </>
              ) : (
                <>
                  <span>Submit & Request Access</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </div>
        </form>
      ) : (
        <div className="p-8 rounded-3xl bg-white border border-emerald-500/40 text-center space-y-4 shadow-2xl animate-scaleUp">
          <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 text-[#0D7B6C] flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-8 h-8" />
          </div>
          <h2 className="text-2xl font-black text-slate-900">Walk-In Pass Generated in Database!</h2>
          <div className="text-xs font-mono font-bold text-[#0D7B6C]">{passNumber}</div>
          <div className="inline-block px-3 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider bg-slate-100 border border-slate-300 text-amber-800">
            Approval Status: {approvalStatus.replace("_", " ")}
          </div>
          {qrToken && (
            <div className="flex flex-col items-center gap-2 py-1">
              <div className="w-32 h-32 bg-white p-2 rounded-2xl border border-slate-200">
                <QrCodeImage
                  value={
                    typeof window !== "undefined"
                      ? `${window.location.origin}/pass/${encodeURIComponent(qrToken)}`
                      : qrToken
                  }
                  size={160}
                  alt="Walk-In QR Pass"
                />
              </div>
              <button
                type="button"
                onClick={() =>
                  void downloadQrPng(
                    typeof window !== "undefined"
                      ? `${window.location.origin}/pass/${encodeURIComponent(qrToken)}`
                      : qrToken,
                    `officex-walkin-${passNumber}.png`
                  )
                }
                className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-bold border border-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#0D7B6C]" />
                <span>Download QR PNG</span>
              </button>
            </div>
          )}
          <p className="text-xs text-slate-500 max-w-sm mx-auto">
            {approvalStatus === "pending"
              ? `Routed to Host Approval Queue (${hostName || "Host"}). Once approved, scan pass at reception to enter.`
              : `Pass cleared for check-in. Present ${passNumber} at reception or turnstile.`}
          </p>

          <div className="flex justify-center flex-wrap gap-3 pt-3">
            {approvalStatus === "pending" ? (
              <Link
                href={`/vc/visitors/approvals`}
                className="px-5 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold shadow-md"
              >
                Open Approval Queue
              </Link>
            ) : (
              <Link
                href={`/vc/visitors/check-in?pass=${encodeURIComponent(passNumber)}`}
                className="px-5 py-2 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white text-xs font-bold shadow-md"
              >
                Check In At Desk Now
              </Link>
            )}
            <button
              type="button"
              onClick={() => {
                setSubmitted(false);
                setVisitorName("");
                setCompany("");
                setMobile("");
                setHostName("");
              }}
              className="px-5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-900 text-xs font-bold shadow-md"
            >
              Register Another Walk-In
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
