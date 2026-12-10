"use client";

import { getClientAuthHeaders } from "@/lib/auth-storage";
import { VisitorPropertyPicker, useVisitorCoreContext } from "@/components/visitor/VisitorCoreContext";
import { QrCodeImage, downloadQrPng } from "@/components/visitor/QrCodeImage";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  UserPlus,
  Calendar,
  Building,
  CheckCircle2,
  ArrowRight,
  ShieldCheck,
  Copy,
  Printer,
  ChevronLeft,
  AlertCircle,
  Loader2,
  Repeat,
  Download,
  Link as LinkIcon,
} from "lucide-react";

const VISITOR_TYPE_VALUE_MAP: Record<string, string> = {
  "guest": "guest",
  "business guest": "guest",
  "client": "client",
  "corporate client": "client",
  "interview candidate": "interview",
  "candidate": "interview",
  "contractor": "contractor",
  "vendor": "vendor",
  "service provider": "service_provider",
  "recurring visitor": "recurring",
  "vip": "vip",
  "vip dignitary": "vip",
  "delivery": "delivery",
  "delivery partner": "delivery",
  "emergency": "emergency",
  "emergency / official": "emergency",
};

export default function VisitorPreRegistrationPage() {
  const { context: coreCtx, reload: reloadCore } = useVisitorCoreContext();

  // Dynamic default local dates/times (avoid UTC midnight drift)
  const formatLocalDate = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const defaultStartDt = new Date(Date.now() + 60 * 60 * 1000);
  defaultStartDt.setMinutes(0, 0, 0);
  const defaultEndDt = new Date(defaultStartDt.getTime() + 2 * 60 * 60 * 1000);
  const today = formatLocalDate(defaultStartDt);
  const defaultHour = `${String(defaultStartDt.getHours()).padStart(2, "0")}:00`;
  const defaultEndDate = formatLocalDate(defaultEndDt);
  const defaultEndHour = `${String(defaultEndDt.getHours()).padStart(2, "0")}:00`;

  // Form state
  const [selectedPropertyId, setSelectedPropertyId] = useState("");
  const [selectedPropertyName, setSelectedPropertyName] = useState("OfficeX Facility");
  const [visitorName, setVisitorName] = useState("");
  const [company, setCompany] = useState("");
  const [mobile, setMobile] = useState("");
  const [email, setEmail] = useState("");
  const [visitorType, setVisitorType] = useState("guest");
  const [hostName, setHostName] = useState("");
  const [hostEmail, setHostEmail] = useState("");
  const [tenantName, setTenantName] = useState("");
  const [purpose, setPurpose] = useState("Business Meeting");
  const [visitDate, setVisitDate] = useState(today);
  const [visitTime, setVisitTime] = useState(defaultHour);
  const [visitEndDate, setVisitEndDate] = useState(defaultEndDate);
  const [visitEndTime, setVisitEndTime] = useState(defaultEndHour);
  const [vehicleNo, setVehicleNo] = useState("");
  const [zone, setZone] = useState("Main Lobby");
  const [identityType, setIdentityType] = useState("");
  const [identityRefToken, setIdentityRefToken] = useState("");
  const [consentFlag, setConsentFlag] = useState(true);
  const [recurrenceRule, setRecurrenceRule] = useState("none");
  const [recurrenceUntil, setRecurrenceUntil] = useState("");
  const [documentFiles, setDocumentFiles] = useState<Array<{ name: string; dataUrl: string }>>([]);
  const [specialInstructions, setSpecialInstructions] = useState("");
  const [requiresApproval, setRequiresApproval] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [dupOfferAllow, setDupOfferAllow] = useState(false);
  const [createdPass, setCreatedPass] = useState<{
    passNumber: string;
    qrToken: string;
    visitorName: string;
    hostName: string;
    propertyName: string;
    validDate: string;
    approvalStatus: string;
    isWatchlisted: boolean;
    occurrenceCount?: number;
    duplicateWarning?: string | null;
  } | null>(null);

  useEffect(() => {
    if (!selectedPropertyId && coreCtx.properties.length > 0) {
      setSelectedPropertyId(coreCtx.properties[0].id);
      setSelectedPropertyName(coreCtx.properties[0].propertyName);
    }
  }, [coreCtx.properties, selectedPropertyId]);

  useEffect(() => {
    if (coreCtx.accessZones.length > 0 && zone === "Main Lobby") {
      setZone(coreCtx.accessZones[0]);
    }
  }, [coreCtx.accessZones]);

  const handleDocUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).slice(0, 5);
    for (const f of files) {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string") {
          setDocumentFiles((prev) => [...prev.slice(0, 4), { name: f.name, dataUrl: reader.result as string }]);
        }
      };
      reader.readAsDataURL(f);
    }
  };

  const submitRegistration = async (allowDuplicateOverride = false) => {
    setIsSubmitting(true);
    setErrorMsg("");
    setDupOfferAllow(false);

    try {
      const startDateTime = new Date(`${visitDate}T${visitTime}:00`);
      const endDateTime = new Date(`${visitEndDate}T${visitEndTime}:00`);
      if (Number.isNaN(startDateTime.getTime()) || Number.isNaN(endDateTime.getTime()) || endDateTime <= startDateTime) {
        setErrorMsg("Visit end date & time must be strictly after start date & time (V-003).");
        setIsSubmitting(false);
        return;
      }
      if (!hostName.trim()) {
        setErrorMsg("Host Person / Employee is required before issuing an invitation (V-002).");
        setIsSubmitting(false);
        return;
      }
      if (coreCtx.requiredFields.consent_required && !consentFlag) {
        setErrorMsg("Visitor privacy & NDA consent acknowledgement is required (V-014).");
        setIsSubmitting(false);
        return;
      }

      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
      const activeProp = coreCtx.properties.find((p) => p.id === selectedPropertyId);

      const res = await fetch("/api/vc/visitors", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          orgId: org || undefined,
          strictValidation: true,
          name: visitorName,
          company,
          mobile,
          email,
          visitorType,
          propertyId: activeProp?.id || selectedPropertyId || "",
          propertyName: activeProp?.propertyName || selectedPropertyName || "OfficeX Facility",
          hostName: hostName.trim(),
          hostEmail: hostEmail || undefined,
          tenantName: tenantName || "General Office",
          purpose,
          visitStart: startDateTime.toISOString(),
          visitEnd: endDateTime.toISOString(),
          floor: zone,
          zoneId: zone,
          vehicleReg: vehicleNo || undefined,
          identityType: identityType || undefined,
          identityRefToken: identityRefToken || undefined,
          consentFlag,
          documentUrls: documentFiles.map((d) => ({ name: d.name, url: d.dataUrl })),
          recurrenceRule,
          recurrenceUntil: recurrenceRule !== "none" ? recurrenceUntil || undefined : undefined,
          specialInstructions,
          requiresApproval,
          allowDuplicate: allowDuplicateOverride,
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        if (json.code === "DUPLICATE_VISIT") {
          setDupOfferAllow(true);
        }
        setErrorMsg(json.message || "Failed to create visitor pass");
        setIsSubmitting(false);
        return;
      }

      setCreatedPass({
        passNumber: json.data.passNumber,
        qrToken: json.data.qrToken,
        visitorName,
        hostName: hostName.trim(),
        propertyName: activeProp?.propertyName || selectedPropertyName || "OfficeX Facility",
        validDate: `${visitDate} ${visitTime} – ${visitEndDate} ${visitEndTime}`,
        approvalStatus: json.data.approvalStatus,
        isWatchlisted: json.data.isWatchlisted,
        occurrenceCount: json.data.occurrenceCount,
        duplicateWarning: json.duplicateWarning || null,
      });
    } catch (err: any) {
      console.error("Submission error:", err);
      setErrorMsg("Network error creating pre-registration pass");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitRegistration(false);
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6 animate-fadeIn">
      {/* Breadcrumb Header */}
      <div className="flex items-center justify-between pb-2 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Link href="/vc/dashboard" className="hover:text-[#0D7B6C]">Dashboard</Link>
            <span>/</span>
            <span className="text-slate-800">Pre-Registration</span>
          </div>
          <h1 className="text-2xl font-black text-slate-900 mt-1">Pre-Register Commercial Visitor</h1>
          <p className="text-xs text-slate-500">
            Issue touchless QR speed-gate invitations to scheduled guests, clients, and contractors.
          </p>
        </div>

        <Link
          href="/vc/visitors/live"
          className="px-3.5 py-1.5 rounded-xl bg-white border border-slate-200 text-slate-700 hover:text-slate-900 text-xs font-semibold flex items-center gap-1.5"
        >
          <ChevronLeft className="w-4 h-4" />
          <span>View Live Inside</span>
        </Link>
      </div>

      {errorMsg && (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-5 h-5 text-rose-600 flex-shrink-0" />
            <span>{errorMsg}</span>
          </div>
          {dupOfferAllow && (
            <button
              type="button"
              onClick={() => submitRegistration(true)}
              className="px-3 py-1.5 rounded-xl bg-amber-600 text-white font-bold text-[11px]"
            >
              Override Duplicate &amp; Issue Pass
            </button>
          )}
        </div>
      )}

      {!createdPass ? (
        <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-3xl p-6 sm:p-8 shadow-xl space-y-6">
          {/* Section 1: Guest Identity */}
          <div className="space-y-4">
            <div className="flex items-center gap-2 pb-2 border-b border-slate-200">
              <UserPlus className="w-4 h-4 text-[#0D7B6C]" />
              <h3 className="text-sm font-extrabold text-slate-900">1. Visitor Identity & Contact</h3>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Full Name *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Shalini Kashyap"
                  value={visitorName}
                  onChange={(e) => setVisitorName(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#0D7B6C]"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Organization / Company
                </label>
                <input
                  type="text"
                  placeholder="e.g. Bain & Company or Individual"
                  value={company}
                  onChange={(e) => setCompany(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#0D7B6C]"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Mobile Number (for WhatsApp / SMS Pass) *
                </label>
                <input
                  type="tel"
                  required
                  placeholder="+91 98111 22334"
                  value={mobile}
                  onChange={(e) => setMobile(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#0D7B6C]"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Email Address
                </label>
                <input
                  type="email"
                  placeholder="shalini@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#0D7B6C]"
                />
              </div>
            </div>

            {/* Visitor Type Selector (All 10 PDF Types from VC-15 Config) */}
            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-2">
                Visitor Category
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {coreCtx.visitorTypes.map((label) => {
                  const typeKey = VISITOR_TYPE_VALUE_MAP[label.toLowerCase()] || label.toLowerCase().replace(/\s+/g, "_");
                  return (
                    <button
                      key={label}
                      type="button"
                      onClick={() => {
                        setVisitorType(typeKey);
                        if (typeKey === "recurring" && recurrenceRule === "none") {
                          setRecurrenceRule("weekly");
                        }
                      }}
                      className={`p-2 rounded-xl border text-xs font-semibold text-left transition-all cursor-pointer ${
                        visitorType === typeKey
                          ? "bg-[#0D7B6C] border-[#0D7B6C] text-white shadow-sm"
                          : "bg-slate-50 border-slate-200 text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Section 2: Host, Building & Schedule */}
          <div className="space-y-4 pt-2">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <Building className="w-4 h-4 text-[#0D7B6C]" />
                <h3 className="text-sm font-extrabold text-slate-900">2. Building, Host &amp; Access Schedule</h3>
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
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Host Person / Employee *
                </label>
                <input
                  type="text"
                  required
                  list="officex-hosts-list"
                  placeholder="e.g. Arun Jaitley (Director)"
                  value={hostName}
                  onChange={(e) => {
                    const val = e.target.value;
                    setHostName(val);
                    const matched = coreCtx.hosts.find((h) => h.name === val || h.email === val);
                    if (matched && !hostEmail) setHostEmail(matched.email);
                  }}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-[#0D7B6C]"
                />
                <datalist id="officex-hosts-list">
                  {coreCtx.hosts.map((h) => (
                    <option key={h.id} value={h.name}>{h.email}</option>
                  ))}
                </datalist>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Host Tenant / Department (Shared Core)
                </label>
                <input
                  type="text"
                  list="officex-tenants-list"
                  placeholder="e.g. Engineering Dept or Tenant Name"
                  value={tenantName}
                  onChange={(e) => setTenantName(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-[#0D7B6C]"
                />
                <datalist id="officex-tenants-list">
                  {coreCtx.tenants.map((t) => (
                    <option key={t.id} value={t.name} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Host Email (for arrival &amp; approval alerts)
                </label>
                <input
                  type="email"
                  placeholder="host@company.com"
                  value={hostEmail}
                  onChange={(e) => setHostEmail(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-[#0D7B6C]"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Authorized Access Zone / Floor
                </label>
                <select
                  value={zone}
                  onChange={(e) => setZone(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-[#0D7B6C]"
                >
                  {Array.from(
                    new Set([
                      ...(coreCtx.properties.find((p) => p.id === selectedPropertyId)?.floors || []),
                      ...coreCtx.accessZones,
                    ])
                  ).map((z) => (
                    <option key={z} value={z}>{z}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Visit Start Date &amp; Time *
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="date"
                    required
                    value={visitDate}
                    onChange={(e) => {
                      setVisitDate(e.target.value);
                      if (visitEndDate < e.target.value) setVisitEndDate(e.target.value);
                    }}
                    className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-[#0D7B6C]"
                  />
                  <input
                    type="time"
                    required
                    value={visitTime}
                    onChange={(e) => setVisitTime(e.target.value)}
                    className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-[#0D7B6C]"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Visit End Date &amp; Time *
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="date"
                    required
                    value={visitEndDate}
                    onChange={(e) => setVisitEndDate(e.target.value)}
                    className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-[#0D7B6C]"
                  />
                  <input
                    type="time"
                    required
                    value={visitEndTime}
                    onChange={(e) => setVisitEndTime(e.target.value)}
                    className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-[#0D7B6C]"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Vehicle Registration (Optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. DL 01 AB 1234"
                  value={vehicleNo}
                  onChange={(e) => setVehicleNo(e.target.value.toUpperCase())}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 uppercase placeholder-slate-400 focus:outline-none focus:border-[#0D7B6C]"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Meeting Purpose
                </label>
                <input
                  type="text"
                  value={purpose}
                  onChange={(e) => setPurpose(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-[#0D7B6C]"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  ID Type (Pre-Fill Optional)
                </label>
                <select
                  value={identityType}
                  onChange={(e) => setIdentityType(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900"
                >
                  <option value="">Verify at Reception Desk</option>
                  <option value="aadhaar">Aadhaar (Last 4 / Masked)</option>
                  <option value="driving_licence">Driving Licence</option>
                  <option value="passport">Passport</option>
                  <option value="employee_id">Corporate / Govt ID</option>
                </select>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  ID Reference (Auto-Masked)
                </label>
                <input
                  type="text"
                  placeholder="Last 4 digits or ID number"
                  value={identityRefToken}
                  onChange={(e) => setIdentityRefToken(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-[#0D7B6C]"
                />
              </div>

              <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-4 p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                <div>
                  <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5 mb-1">
                    <Repeat className="w-3.5 h-3.5 text-[#0D7B6C]" />
                    <span>Recurring Visit Series (V-024)</span>
                  </label>
                  <select
                    value={recurrenceRule}
                    onChange={(e) => setRecurrenceRule(e.target.value)}
                    className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900"
                  >
                    <option value="none">One-Time Visit</option>
                    <option value="daily">Daily Series</option>
                    <option value="weekdays">Weekdays (Mon–Fri)</option>
                    <option value="weekly">Weekly Series</option>
                  </select>
                </div>
                {recurrenceRule !== "none" && (
                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1">
                      Repeat Until Date (max 14 occurrences)
                    </label>
                    <input
                      type="date"
                      required
                      min={visitDate}
                      value={recurrenceUntil}
                      onChange={(e) => setRecurrenceUntil(e.target.value)}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900"
                    />
                  </div>
                )}
              </div>

              <div className="sm:col-span-2">
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Special Gate / Security Instructions (Optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. Escort required, laptop serial verification, NDA check"
                  value={specialInstructions}
                  onChange={(e) => setSpecialInstructions(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Supporting Documents (ID Copy, Signed NDA, Tool List — VC-02)
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 font-semibold cursor-pointer hover:bg-slate-100">
                    <span>Attach Document(s)</span>
                    <input
                      type="file"
                      multiple
                      accept="image/*,.pdf,.doc,.docx"
                      onChange={handleDocUpload}
                      className="hidden"
                    />
                  </label>
                  {documentFiles.map((d, idx) => (
                    <span key={`${d.name}-${idx}`} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-teal-50 border border-teal-200 text-[#0D7B6C] text-[11px] font-semibold">
                      <span>{d.name}</span>
                      <button
                        type="button"
                        onClick={() => setDocumentFiles((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-slate-500 hover:text-rose-600"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Consent & Submit */}
          <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-col gap-2">
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={requiresApproval}
                  onChange={(e) => setRequiresApproval(e.target.checked)}
                  className="w-4 h-4 accent-[#0D7B6C] rounded"
                />
                <span>Hold for Host Approval before check-in (for invites created on behalf of another host)</span>
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={consentFlag}
                  onChange={(e) => setConsentFlag(e.target.checked)}
                  className="w-4 h-4 accent-[#0D7B6C] rounded"
                />
                <span>Visitor NDA &amp; Privacy Notice Consent captured (V-014)</span>
              </label>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="px-6 py-3 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white font-bold text-xs sm:text-sm transition-all flex items-center gap-2 shadow-lg shadow-xs disabled:opacity-50"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Issuing Pass to Database...</span>
                </>
              ) : (
                <>
                  <span>Create Pre-Registration Pass</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </div>
        </form>
      ) : (
        /* PASS GENERATED SUCCESS STATE */
        <div className="bg-white border border-emerald-500/30 rounded-3xl p-6 sm:p-10 shadow-2xl text-center space-y-6">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-[#0D7B6C] mx-auto">
            <CheckCircle2 className="w-8 h-8" />
          </div>

          <div className="space-y-1">
            <h2 className="text-2xl font-black text-slate-900">Digital Visitor Pass Issued</h2>
            <p className="text-xs text-slate-500">
              Pass saved and ready for reception or speed-gate verification.
            </p>
          </div>

          {/* Pass Preview Card */}
          <div className="max-w-sm mx-auto p-6 rounded-2xl bg-slate-50 border border-slate-200 shadow-xl space-y-4 text-left">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <span className="text-xs font-mono font-bold text-[#0D7B6C]">{createdPass.passNumber}</span>
              <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                createdPass.isWatchlisted ? "bg-red-500/20 text-red-400" : "bg-emerald-500/20 text-[#0D7B6C]"
              }`}>
                {createdPass.isWatchlisted ? "WATCHLIST RESTRICTED" : createdPass.approvalStatus.toUpperCase()}
              </span>
            </div>

            <div className="flex justify-center py-2">
              <div className="w-36 h-36 bg-white p-2.5 rounded-2xl flex items-center justify-center border border-slate-200">
                <QrCodeImage
                  value={
                    typeof window !== "undefined"
                      ? `${window.location.origin}/pass/${encodeURIComponent(createdPass.qrToken || createdPass.passNumber)}`
                      : createdPass.qrToken || createdPass.passNumber
                  }
                  size={180}
                  alt="Visitor QR Pass"
                />
              </div>
            </div>

            <div className="text-center space-y-1">
              <div className="text-base font-bold text-slate-900">{createdPass.visitorName}</div>
              <div className="text-xs text-slate-600 font-medium">{createdPass.propertyName}</div>
              <div className="text-xs text-slate-500">Visiting: {createdPass.hostName}</div>
              <div className="text-[11px] text-[#0D7B6C] font-medium">Valid: {createdPass.validDate}</div>
              {createdPass.occurrenceCount && createdPass.occurrenceCount > 1 && (
                <div className="text-[11px] font-bold text-teal-800">
                  Recurring Series: {createdPass.occurrenceCount} scheduled passes created
                </div>
              )}
              {createdPass.duplicateWarning && (
                <div className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1 mt-1">
                  {createdPass.duplicateWarning}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() =>
                void downloadQrPng(
                  typeof window !== "undefined"
                    ? `${window.location.origin}/pass/${encodeURIComponent(createdPass.qrToken || createdPass.passNumber)}`
                    : createdPass.qrToken || createdPass.passNumber,
                  `officex-pass-${createdPass.passNumber}.png`
                )
              }
              className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold border border-slate-300 flex items-center gap-2 cursor-pointer"
            >
              <Download className="w-4 h-4 text-[#0D7B6C]" />
              <span>Download QR PNG</span>
            </button>

            {createdPass.qrToken && (
              <button
                type="button"
                onClick={() => {
                  const url = `${window.location.origin}/pass/${encodeURIComponent(createdPass.qrToken)}`;
                  navigator.clipboard.writeText(url);
                  alert(`Guest Pass Link copied!\n\n${url}\n\nYour guest can open this link on WhatsApp without logging in.`);
                }}
                className="px-4 py-2 rounded-xl bg-teal-50 hover:bg-teal-100 text-[#0D7B6C] text-xs font-bold border border-teal-200 flex items-center gap-2 cursor-pointer"
              >
                <LinkIcon className="w-4 h-4" />
                <span>Copy Guest Pass Link</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(createdPass.passNumber);
                alert(`Pass number ${createdPass.passNumber} copied to clipboard!`);
              }}
              className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold border border-slate-300 flex items-center gap-2"
            >
              <Copy className="w-4 h-4" />
              <span>Copy Pass Number</span>
            </button>

            <Link
              href={`/vc/badges?pass=${encodeURIComponent(createdPass.passNumber)}&name=${encodeURIComponent(createdPass.visitorName)}`}
              className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold border border-slate-300 flex items-center gap-2"
            >
              <Printer className="w-4 h-4" />
              <span>Print / Share Badge</span>
            </Link>

            <Link
              href={`/vc/visitors/check-in?pass=${encodeURIComponent(createdPass.passNumber)}`}
              className="px-4 py-2 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white text-xs font-bold flex items-center gap-2 shadow-lg"
            >
              <span>Check In At Reception</span>
              <ArrowRight className="w-4 h-4" />
            </Link>

            <button
              type="button"
              onClick={() => {
                setCreatedPass(null);
                setVisitorName("");
                setCompany("");
                setMobile("");
                setEmail("");
              }}
              className="px-4 py-2 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white text-xs font-bold flex items-center gap-2 shadow-lg"
            >
              <UserPlus className="w-4 h-4" />
              <span>Register Another Guest</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
