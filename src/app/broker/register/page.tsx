"use client";
import React, { useState, useEffect } from "react";
import Link from "next/link";
import { CheckCircle, ArrowRight, ShieldCheck, AlertCircle, Building2, Users, User, HelpCircle, Upload, FileText, X } from "lucide-react";
import { LIVE_MARKETPLACE_CITIES, getLocalitiesForCity } from "@/data/marketplace-cities";

const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const RERA_RE = /^[A-Z0-9/-]{6,20}$/;

const COUNTRY_CODES = [
  { code: "+91", label: "IN +91", minLen: 10, maxLen: 10, placeholder: "9876543210" },
  { code: "+971", label: "AE +971", minLen: 9, maxLen: 9, placeholder: "501234567" },
  { code: "+65", label: "SG +65", minLen: 8, maxLen: 8, placeholder: "81234567" },
  { code: "+44", label: "UK +44", minLen: 10, maxLen: 11, placeholder: "7911123456" },
  { code: "+1", label: "US +1", minLen: 10, maxLen: 10, placeholder: "4155551234" },
];

const PARTNER_TYPES = [
  {
    value: "FIRM",
    title: "Brokerage Firm / Agency",
    short: "Real estate company with a team of agents.",
    detail: "Choose this if you run a registered local or city-level commercial leasing agency that connects companies with offices.",
    example: "e.g. PrimeSpace Advisory LLP",
    icon: Building2,
  },
  {
    value: "CHANNEL_PARTNER",
    title: "Channel Partner / IPC",
    short: "Official partner or large consultancy (IPC).",
    detail: "IPC stands for International Property Consultant — larger advisory firms or official sales partners that handle corporate deals.",
    example: "e.g. JLL, CBRE, Cushman & Wakefield, Knight Frank",
    icon: Users,
  },
  {
    value: "INDIVIDUAL",
    title: "Individual Broker",
    short: "Independent / solo agent working on your own.",
    detail: "Choose this if you work solo under your own name as a freelance commercial property advisor or consultant.",
    example: "e.g. Rohit Sharma (Independent Advisor)",
    icon: User,
  },
];

export default function BrokerRegistrationWizard() {
  const [step, setStep] = useState(1);
  const [brokerType, setBrokerType] = useState("FIRM");
  const isIndividual = brokerType === "INDIVIDUAL";
  const [companyName, setCompanyName] = useState("");
  const [contactPerson, setContactPerson] = useState("");
  const [email, setEmail] = useState("");
  const [phoneCountryCode, setPhoneCountryCode] = useState("+91");
  const [phone, setPhone] = useState("");
  const activeCountry = COUNTRY_CODES.find((c) => c.code === phoneCountryCode) || COUNTRY_CODES[0];

  // Step 2: RERA & Tax Docs
  const [reraApplicable, setReraApplicable] = useState(true);
  const [reraRegistrationNo, setReraRegistrationNo] = useState("");
  const [pan, setPan] = useState("");
  const [gstin, setGstin] = useState("");
  const [bankLast4, setBankLast4] = useState("");
  const [bankIfsc, setBankIfsc] = useState("");

  // Step 3: Services & Cities (start blank so partners enter their real details)
  const [selectedServices, setSelectedServices] = useState<string[]>([]);
  const [selectedCities, setSelectedCities] = useState<string[]>([]);
  const [selectedAreas, setSelectedAreas] = useState<string[]>([]);
  const [customAreaInput, setCustomAreaInput] = useState("");
  const [yearsInBusiness, setYearsInBusiness] = useState<string>("");
  const [teamSizeBand, setTeamSizeBand] = useState("");
  const [typicalDealSizeBand, setTypicalDealSizeBand] = useState("");
  const [editingSubmitted, setEditingSubmitted] = useState(false);

  const availableAreas = Array.from(
    new Set(selectedCities.flatMap((c) => getLocalitiesForCity(c)))
  ).slice(0, 24);

  const toggleCity = (cName: string) => {
    setSelectedCities((prev) =>
      prev.includes(cName) ? prev.filter((x) => x !== cName) : [...prev, cName]
    );
  };

  const toggleArea = (areaName: string) => {
    setSelectedAreas((prev) =>
      prev.includes(areaName) ? prev.filter((x) => x !== areaName) : [...prev, areaName]
    );
  };
  const [docUrls, setDocUrls] = useState<Array<{ type: string; number?: string; url: string; fileName?: string }>>([]);

  const handleCertUpload = (e: React.ChangeEvent<HTMLInputElement>, docType: "RERA" | "PAN") => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      showToast("Certificate file must be 2 MB or smaller.", "error");
      e.target.value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      if (!dataUrl.startsWith("data:")) return;
      setDocUrls((prev) => [
        ...prev.filter((d) => d.type !== docType),
        { type: docType, number: docType === "RERA" ? reraRegistrationNo : pan, url: dataUrl, fileName: file.name },
      ]);
      showToast(`${docType} certificate attached (${file.name}).`);
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const removeCert = (docType: "RERA" | "PAN") => {
    setDocUrls((prev) => prev.filter((d) => d.type !== docType));
  };

  const [submitting, setSubmitting] = useState(false);
  const [submittedApp, setSubmittedApp] = useState<any | null>(null);
  const [toast, setToast] = useState<{ text: string; type: "success" | "error" } | null>(null);

  const showToast = (text: string, type: "success" | "error" = "success") => {
    setToast({ text, type });
    setTimeout(() => setToast(null), 4000);
  };

  const [lockedEmail, setLockedEmail] = useState(false);

  useEffect(() => {
    fetch("/api/users/me", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((me) => {
        if (me?.user?.email) {
          setEmail(me.user.email);
          setLockedEmail(true);
        }
        if (me?.user?.fullName) {
          setContactPerson((prev) => prev || me.user.fullName);
        }
      })
      .catch(() => {});

    fetch("/api/broker/register")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.application) setSubmittedApp(data.application);
      })
      .catch(() => {});
  }, []);

  const steps = [
    { num: 1, label: "Partner Profile" },
    { num: 2, label: "RERA & Tax KYC" },
    { num: 3, label: "Markets & Scope" },
    { num: 4, label: "Review" },
  ];

  const availableServices = [
    "COMMERCIAL_LEASING",
    "MANAGED_OFFICE",
    "COWORKING_ADVISORY",
    "RETAIL_SPACES",
    "WAREHOUSE_INDUSTRIAL",
  ];

  const toggleService = (s: string) => {
    setSelectedServices((prev) =>
      prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]
    );
  };

  const handleNext = async () => {
    if (step === 1) {
      if (!companyName.trim() || !contactPerson.trim() || !email.trim()) {
        showToast("Please enter firm/partner name, contact person, and email.", "error");
        return;
      }
      const digits = phone.replace(/\D/g, "");
      if (!digits) {
        showToast("Please enter your mobile / business phone number.", "error");
        return;
      }
      if (digits.length < activeCountry.minLen || digits.length > activeCountry.maxLen) {
        showToast(
          activeCountry.minLen === activeCountry.maxLen
            ? `Phone number for ${activeCountry.code} must be exactly ${activeCountry.minLen} digits.`
            : `Phone number for ${activeCountry.code} must be ${activeCountry.minLen}–${activeCountry.maxLen} digits.`,
          "error"
        );
        return;
      }
    }
    if (step === 2) {
      const cleanRera = reraRegistrationNo.trim().toUpperCase();
      const cleanPan = pan.trim().toUpperCase();
      const cleanGst = gstin.trim().toUpperCase();
      const cleanIfsc = bankIfsc.trim().toUpperCase();
      const cleanLast4 = bankLast4.trim();

      if (reraApplicable) {
        if (!cleanRera) {
          showToast("Enter your RERA Registration Number or uncheck the RERA box.", "error");
          return;
        }
        if (!RERA_RE.test(cleanRera)) {
          showToast("RERA No. must be 6–20 characters (letters, numbers, / or -, no spaces).", "error");
          return;
        }
      }
      if (cleanPan && !PAN_RE.test(cleanPan)) {
        showToast("Enter a valid 10-character PAN (e.g. ABCDE1234F).", "error");
        return;
      }
      if (cleanGst && !GSTIN_RE.test(cleanGst)) {
        showToast("Enter a valid 15-character GSTIN (e.g. 27AAACT2727Q1ZB).", "error");
        return;
      }
      if (cleanLast4 && cleanLast4.length !== 4) {
        showToast("Bank account last 4 digits must be exactly 4 numbers.", "error");
        return;
      }
      if (cleanIfsc && !IFSC_RE.test(cleanIfsc)) {
        showToast("Enter a valid 11-character IFSC (e.g. HDFC0000240).", "error");
        return;
      }
    }
    if (step === 3) {
      if (selectedServices.length === 0) {
        showToast("Please select at least 1 service you offer.", "error");
        return;
      }
      if (selectedCities.length === 0) {
        showToast("Please select at least 1 operating city.", "error");
        return;
      }
    }
    if (step < 4) {
      setStep(step + 1);
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/broker/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brokerType,
          companyName: companyName.trim(),
          contactPerson: contactPerson.trim(),
          email: email.trim(),
          phone: phone.trim() ? `${phoneCountryCode} ${phone.replace(/\D/g, "")}` : "",
          reraApplicable,
          reraRegistrationNo: reraRegistrationNo.trim(),
          pan: pan.trim(),
          gstin: gstin.trim(),
          bankAccountLast4: bankLast4.trim(),
          bankIfsc: bankIfsc.trim(),
          services: selectedServices.length > 0 ? selectedServices : ["COMMERCIAL_LEASING"],
          operatingCities: selectedCities,
          operatingMicroMarkets: [
            ...selectedAreas,
            ...customAreaInput.split(",").map((m) => m.trim()).filter(Boolean),
          ],
          yearsInBusiness: Number(yearsInBusiness) || 0,
          teamSizeBand: isIndividual ? "1 (Solo)" : (teamSizeBand || "1-10"),
          typicalDealSizeBand: typicalDealSizeBand || "Small Team (1-25 Seats)",
          docUrls,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setSubmittedApp(data.application);
        setEditingSubmitted(false);
        showToast("Broker KYC submitted! Waiting for Admin approval.");
      } else {
        showToast(data.error || "Failed to submit broker KYC.", "error");
      }
    } catch {
      showToast("Network error submitting broker KYC.", "error");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-50 via-teal-50/40 to-slate-100 font-sans flex flex-col justify-between">
      {toast && (
        <div
          className={`fixed bottom-6 right-6 z-50 text-white text-xs font-bold px-4 py-3 rounded-xl shadow-2xl flex items-center gap-2 ${
            toast.type === "error" ? "bg-rose-600" : "bg-gray-900"
          }`}
        >
          {toast.type === "error" ? (
            <AlertCircle size={16} className="text-white shrink-0" />
          ) : (
            <CheckCircle size={16} className="text-emerald-400 shrink-0" />
          )}
          <span>{toast.text}</span>
        </div>
      )}

      {/* Top Navbar */}
      <div className="px-6 md:px-12 py-5 flex items-center justify-between bg-white/80 backdrop-blur-md border-b border-gray-200">
        <Link href="/marketplace" className="flex items-center gap-2.5">
          <img src="/logo-removebg-preview.png" alt="OfficeX Logo" className="h-7 w-auto object-contain" />
          <img src="/name-removebg-preview.png" alt="OfficeX" className="h-6 w-auto object-contain" />
        </Link>

        <div className="flex items-center gap-5 text-xs font-semibold text-gray-600">
          <Link href="/marketplace/search" className="hover:text-gray-900">Marketplace Inventory</Link>
          <Link href="/broker" className="px-4 py-2 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white font-bold">
            Broker Partner Hub
          </Link>
        </div>
      </div>

      <div className="max-w-2xl w-full mx-auto px-4 py-8 space-y-6">
        {submittedApp && !editingSubmitted ? (
          <div className="bg-white rounded-3xl border border-gray-200 p-8 shadow-xl text-center space-y-5">
            <div
              className={`w-14 h-14 rounded-2xl flex items-center justify-center mx-auto ${
                submittedApp.kycStatus === "approved"
                  ? "bg-emerald-100 text-emerald-700"
                  : submittedApp.kycStatus === "rejected"
                  ? "bg-rose-100 text-rose-700"
                  : "bg-amber-100 text-amber-700"
              }`}
            >
              {submittedApp.kycStatus === "approved" ? (
                <ShieldCheck size={28} />
              ) : (
                <AlertCircle size={28} />
              )}
            </div>
            <div className="space-y-1.5">
              <span
                className={`inline-block px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider ${
                  submittedApp.kycStatus === "approved"
                    ? "bg-emerald-100 text-emerald-800"
                    : submittedApp.kycStatus === "rejected"
                    ? "bg-rose-100 text-rose-800"
                    : "bg-amber-100 text-amber-800"
                }`}
              >
                {String(submittedApp.kycStatus || "pending_review").replace(/_/g, " ")}
              </span>
              <h2 className="text-lg font-black text-slate-900">
                {submittedApp.kycStatus === "approved"
                  ? "Your Broker Account Is Approved!"
                  : submittedApp.kycStatus === "rejected"
                  ? "Changes Requested on Your Application"
                  : "Application Submitted — Under Admin Review"}
              </h2>
              <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                {submittedApp.kycStatus === "approved"
                  ? "You can now browse live spaces, register client leads with 14-day protection, and track commissions in Broker Hub."
                  : submittedApp.kycStatus === "rejected"
                  ? submittedApp.adminNotes || "Please update your details/documents and resubmit for review."
                  : "We received your Broker KYC application. Our Admin team will review your details shortly — no need to submit again."}
              </p>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 text-left text-xs space-y-1 max-w-md mx-auto">
              <p><strong>Partner:</strong> {submittedApp.companyName}</p>
              <p><strong>Email:</strong> {submittedApp.email}</p>
              {submittedApp.reraRegistrationNo && (
                <p><strong>RERA No:</strong> {submittedApp.reraRegistrationNo}</p>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              <Link
                href="/broker"
                className="px-6 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white text-xs font-bold shadow-sm inline-flex items-center gap-1.5"
              >
                <span>Open Broker Hub</span> <ArrowRight size={14} />
              </Link>
              <button
                type="button"
                onClick={() => {
                  setStep(1);
                  setEditingSubmitted(true);
                }}
                className="px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer"
              >
                Edit / Update Application
              </button>
            </div>
          </div>
        ) : (
        <>
        {submittedApp && editingSubmitted && (
          <div className="bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3 flex items-center justify-between text-xs">
            <span className="font-semibold text-amber-900">Editing your submitted application ({String(submittedApp.kycStatus).replace(/_/g, " ")}).</span>
            <button
              type="button"
              onClick={() => setEditingSubmitted(false)}
              className="font-bold text-amber-900 underline cursor-pointer"
            >
              Cancel Edit
            </button>
          </div>
        )}

        {/* Stepper */}
        <div className="relative flex items-center justify-between mb-6 px-6">
          <div className="absolute left-10 right-10 top-4 h-0.5 bg-gray-200 z-0" />
          {steps.map((s) => (
            <div key={s.num} className="relative z-10 flex flex-col items-center">
              <div
                className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold ${
                  step >= s.num ? "bg-[#0F8B7D] text-white shadow-md ring-4 ring-white" : "bg-gray-200 text-gray-500 ring-4 ring-white"
                }`}
              >
                {s.num}
              </div>
              <span className={`text-xs mt-2 font-bold ${step >= s.num ? "text-[#0F8B7D]" : "text-gray-400"}`}>{s.label}</span>
            </div>
          ))}
        </div>

        <div className="bg-white rounded-3xl border border-gray-200 p-8 shadow-xl space-y-6">
          {step === 1 && (
            <>
              <h2 className="text-base font-bold text-gray-900">1. Broker / Channel Partner Information</h2>
              <div className="space-y-4 text-xs">
                {/* Interactive Partner Type Cards with plain-English explanation */}
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase flex items-center gap-1.5 mb-2">
                    <HelpCircle size={12} className="text-[#0F8B7D]" />
                    <span>PARTNER TYPE — PICK WHAT FITS YOU BEST</span>
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {PARTNER_TYPES.map((pt) => {
                      const Icon = pt.icon;
                      const active = brokerType === pt.value;
                      return (
                        <button
                          key={pt.value}
                          type="button"
                          onClick={() => setBrokerType(pt.value)}
                          className={`group relative text-left p-3.5 rounded-2xl border-2 transition-all duration-300 cursor-pointer ${
                            active
                              ? "border-[#0F8B7D] bg-teal-50/70 shadow-md ring-2 ring-[#0F8B7D]/15 -translate-y-0.5"
                              : "border-gray-200 bg-white hover:border-teal-300 hover:bg-slate-50"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2 mb-2">
                            <span
                              className={`w-8 h-8 rounded-xl flex items-center justify-center transition-colors duration-300 ${
                                active ? "bg-[#0F8B7D] text-white" : "bg-slate-100 text-slate-500 group-hover:bg-teal-100 group-hover:text-[#0F8B7D]"
                              }`}
                            >
                              <Icon size={16} />
                            </span>
                            <span
                              className={`w-4 h-4 rounded-full border-2 flex items-center justify-center transition-all duration-300 ${
                                active ? "border-[#0F8B7D] bg-[#0F8B7D] scale-110" : "border-gray-300 bg-white"
                              }`}
                            >
                              {active && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                            </span>
                          </div>
                          <p className={`text-xs font-black leading-snug ${active ? "text-[#064E46]" : "text-slate-800"}`}>
                            {pt.title}
                          </p>
                          <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">{pt.short}</p>
                        </button>
                      );
                    })}
                  </div>

                  {/* Smooth animated explanation strip for selected type */}
                  {(() => {
                    const current = PARTNER_TYPES.find((p) => p.value === brokerType) || PARTNER_TYPES[0];
                    return (
                      <div
                        key={current.value}
                        className="mt-3 p-3.5 rounded-2xl bg-gradient-to-r from-teal-50 via-white to-slate-50 border border-teal-200 flex items-start gap-2.5 animate-in fade-in slide-in-from-top-1 duration-300"
                      >
                        <ShieldCheck size={16} className="text-[#0F8B7D] shrink-0 mt-0.5" />
                        <div className="space-y-0.5">
                          <p className="text-xs font-bold text-[#064E46]">{current.title}</p>
                          <p className="text-[11px] text-slate-600 leading-relaxed">{current.detail}</p>
                          <p className="text-[10.5px] font-semibold text-teal-700">{current.example}</p>
                        </div>
                      </div>
                    );
                  })()}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">
                      {isIndividual ? "DISPLAY NAME / ADVISORY BRAND *" : "REGISTERED COMPANY / FIRM NAME *"}
                    </label>
                    <input
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      placeholder={isIndividual ? "e.g. Rohit Sharma Advisory" : "e.g. PrimeSpace Advisory LLP"}
                      className="w-full px-4 py-2.5 rounded-xl border border-gray-200"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">
                      {isIndividual ? "YOUR FULL NAME *" : "AUTHORIZED CONTACT PERSON *"}
                    </label>
                    <input
                      value={contactPerson}
                      onChange={(e) => setContactPerson(e.target.value)}
                      placeholder={isIndividual ? "e.g. Rohit Sharma" : "Full name of representative"}
                      className="w-full px-4 py-2.5 rounded-xl border border-gray-200"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">
                      {isIndividual ? "PERSONAL / WORK EMAIL *" : "OFFICIAL COMPANY EMAIL *"}
                    </label>
                    <input type="email" value={email} readOnly={lockedEmail} onChange={(e) => !lockedEmail && setEmail(e.target.value)} placeholder={isIndividual ? "you@gmail.com" : "partner@company.in"} className={`w-full px-4 py-2.5 rounded-xl border border-gray-200 ${lockedEmail ? "bg-slate-100 text-slate-600 cursor-not-allowed" : ""}`} />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">
                      {isIndividual ? "MOBILE NUMBER *" : "BUSINESS / OFFICE PHONE *"}
                    </label>
                    <div className="flex gap-2">
                      <select
                        value={phoneCountryCode}
                        onChange={(e) => {
                          const nextCode = e.target.value;
                          const nextCfg = COUNTRY_CODES.find((c) => c.code === nextCode) || COUNTRY_CODES[0];
                          setPhoneCountryCode(nextCode);
                          setPhone((prev) => prev.replace(/\D/g, "").slice(0, nextCfg.maxLen));
                        }}
                        aria-label="Country code"
                        className="px-2.5 py-2.5 rounded-xl border border-gray-200 bg-white font-semibold text-xs shrink-0 focus:outline-none focus:ring-2 focus:ring-[#0F8B7D]/25 focus:border-[#0F8B7D]"
                      >
                        {COUNTRY_CODES.map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                      <input
                        type="tel"
                        inputMode="numeric"
                        maxLength={activeCountry.maxLen}
                        value={phone}
                        onChange={(e) =>
                          setPhone(e.target.value.replace(/\D/g, "").slice(0, activeCountry.maxLen))
                        }
                        placeholder={activeCountry.placeholder}
                        className="flex-1 min-w-0 px-4 py-2.5 rounded-xl border border-gray-200 font-mono focus:outline-none focus:ring-2 focus:ring-[#0F8B7D]/25 focus:border-[#0F8B7D]"
                      />
                    </div>
                    <span
                      className={`text-[10px] mt-1 block font-medium ${
                        phone.length === 0
                          ? "text-slate-400"
                          : phone.length >= activeCountry.minLen && phone.length <= activeCountry.maxLen
                          ? "text-emerald-600"
                          : "text-rose-500"
                      }`}
                    >
                      {phone.length}/{activeCountry.maxLen} digits ·{" "}
                      {activeCountry.minLen === activeCountry.maxLen
                        ? `Exact ${activeCountry.minLen}-digit number`
                        : `${activeCountry.minLen}–${activeCountry.maxLen} digits`}{" "}
                      ({activeCountry.code})
                    </span>
                  </div>
                </div>
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <h2 className="text-base font-bold text-gray-900">2. RERA Compliance &amp; Payout Banking</h2>
              <div className="space-y-4 text-xs">
                <label className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-slate-50 border border-slate-200 hover:border-teal-300 cursor-pointer transition-colors">
                  <input
                    type="checkbox"
                    checked={reraApplicable}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setReraApplicable(checked);
                      if (!checked) {
                        setReraRegistrationNo("");
                        removeCert("RERA");
                      }
                    }}
                    className="w-4 h-4 accent-[#0F8B7D] mt-0.5 shrink-0"
                  />
                  <span>
                    <span className="font-bold text-gray-800 block">I have a RERA Registration</span>
                    <span className="text-[11px] text-slate-500">
                      RERA = Real Estate Regulatory Authority license. Required for new developer projects, but some coworking/flex advisors may not hold one — uncheck if not applicable.
                    </span>
                  </span>
                </label>

                {!reraApplicable && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-medium">
                    No problem — you can apply without RERA using your {isIndividual ? "Personal PAN Card" : "Company PAN Card"}. Admin will review your application manually.
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {reraApplicable && (
                    <div>
                      <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">
                        {isIndividual ? "PERSONAL RERA NO *" : "FIRM RERA REGISTRATION NO *"}
                      </label>
                      <input
                        maxLength={20}
                        value={reraRegistrationNo}
                        onChange={(e) => setReraRegistrationNo(e.target.value.toUpperCase().replace(/[^A-Z0-9/-]/g, ""))}
                        placeholder="e.g. A51800012345"
                        className="w-full px-4 py-2.5 rounded-xl border border-gray-200 font-mono uppercase focus:outline-none focus:ring-2 focus:ring-[#0F8B7D]/25 focus:border-[#0F8B7D]"
                      />
                      <span
                        className={`text-[10px] mt-1 block font-medium ${
                          reraRegistrationNo.length === 0
                            ? "text-slate-400"
                            : RERA_RE.test(reraRegistrationNo)
                            ? "text-emerald-600"
                            : "text-rose-500"
                        }`}
                      >
                        {reraRegistrationNo.length}/20 · Format: 6–20 letters/digits, / or - (no spaces) · e.g. A51800012345
                      </span>
                    </div>
                  )}
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">
                      {isIndividual ? "PERSONAL PAN NUMBER" : "COMPANY / LLP PAN NUMBER"}
                    </label>
                    <input
                      maxLength={10}
                      value={pan}
                      onChange={(e) => setPan(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
                      placeholder={isIndividual ? "ABCDE1234F" : "AAACT2727Q"}
                      className="w-full px-4 py-2.5 rounded-xl border border-gray-200 font-mono uppercase focus:outline-none focus:ring-2 focus:ring-[#0F8B7D]/25 focus:border-[#0F8B7D]"
                    />
                    <span
                      className={`text-[10px] mt-1 block font-medium ${
                        pan.length === 0
                          ? "text-slate-400"
                          : PAN_RE.test(pan)
                          ? "text-emerald-600"
                          : "text-rose-500"
                      }`}
                    >
                      {pan.length}/10 · Format: 5 letters + 4 digits + 1 letter · e.g. ABCDE1234F
                    </span>
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">
                      {isIndividual ? "GSTIN (OPTIONAL — IF REGISTERED)" : "COMPANY GSTIN (OPTIONAL)"}
                    </label>
                    <input
                      maxLength={15}
                      value={gstin}
                      onChange={(e) => setGstin(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
                      placeholder="27AAACT2727Q1ZB"
                      className="w-full px-4 py-2.5 rounded-xl border border-gray-200 font-mono uppercase focus:outline-none focus:ring-2 focus:ring-[#0F8B7D]/25 focus:border-[#0F8B7D]"
                    />
                    <span
                      className={`text-[10px] mt-1 block font-medium ${
                        gstin.length === 0
                          ? "text-slate-400"
                          : GSTIN_RE.test(gstin)
                          ? "text-emerald-600"
                          : "text-rose-500"
                      }`}
                    >
                      {gstin.length}/15 · Format: 2 digits + 10-char PAN + 1 + Z + 1 · e.g. 27AAACT2727Q1ZB
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">
                        {isIndividual ? "PERSONAL BANK LAST 4" : "COMPANY BANK LAST 4"}
                      </label>
                      <input
                        maxLength={4}
                        value={bankLast4}
                        onChange={(e) => setBankLast4(e.target.value.replace(/\D/g, ""))}
                        placeholder="4421"
                        className="w-full px-3 py-2.5 rounded-xl border border-gray-200 font-mono focus:outline-none focus:ring-2 focus:ring-[#0F8B7D]/25 focus:border-[#0F8B7D]"
                      />
                      <span
                        className={`text-[10px] mt-1 block font-medium ${
                          bankLast4.length === 0
                            ? "text-slate-400"
                            : bankLast4.length === 4
                            ? "text-emerald-600"
                            : "text-rose-500"
                        }`}
                      >
                        {bankLast4.length}/4 · Last 4 digits (e.g. 4421)
                      </span>
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">IFSC CODE</label>
                      <input
                        maxLength={11}
                        value={bankIfsc}
                        onChange={(e) => setBankIfsc(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
                        placeholder="HDFC0000240"
                        className="w-full px-3 py-2.5 rounded-xl border border-gray-200 font-mono uppercase focus:outline-none focus:ring-2 focus:ring-[#0F8B7D]/25 focus:border-[#0F8B7D]"
                      />
                      <span
                        className={`text-[10px] mt-1 block font-medium ${
                          bankIfsc.length === 0
                            ? "text-slate-400"
                            : IFSC_RE.test(bankIfsc)
                            ? "text-emerald-600"
                            : "text-rose-500"
                        }`}
                      >
                        {bankIfsc.length}/11 · 4 letters + 0 + 6 chars · e.g. HDFC0000240
                      </span>
                    </div>
                  </div>
                </div>

                {/* Clean Custom Upload Cards */}
                <div className={`grid grid-cols-1 ${reraApplicable ? "sm:grid-cols-2" : ""} gap-3 pt-1`}>
                  {(reraApplicable
                    ? ([
                        { type: "RERA" as const, title: isIndividual ? "Personal RERA Certificate" : "Firm RERA Certificate" },
                        { type: "PAN" as const, title: isIndividual ? "Personal PAN Card" : "Company PAN Card" },
                      ])
                    : ([
                        { type: "PAN" as const, title: isIndividual ? "Personal PAN Card" : "Company PAN Card" },
                      ])
                  ).map((doc) => {
                    const attached = docUrls.find((d) => d.type === doc.type);
                    const inputId = `broker-upload-${doc.type}`;
                    return (
                      <div
                        key={doc.type}
                        className={`p-4 rounded-2xl border-2 border-dashed transition-all ${
                          attached ? "border-emerald-300 bg-emerald-50/50" : "border-slate-300 bg-slate-50/70 hover:border-[#0F8B7D] hover:bg-teal-50/30"
                        }`}
                      >
                        <input
                          id={inputId}
                          type="file"
                          accept=".pdf,image/png,image/jpeg,image/webp"
                          onChange={(e) => handleCertUpload(e, doc.type)}
                          className="sr-only"
                        />
                        <div className="flex items-start gap-3">
                          <span
                            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                              attached ? "bg-emerald-100 text-emerald-700" : "bg-white border border-slate-200 text-slate-500"
                            }`}
                          >
                            {attached ? <FileText size={16} /> : <Upload size={16} />}
                          </span>
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-bold text-slate-900">{doc.title}</p>
                            {attached ? (
                              <>
                                <p className="text-[11px] font-semibold text-emerald-700 truncate mt-0.5" title={attached.fileName || `${doc.type} attached`}>
                                  ✓ {attached.fileName || `${doc.type} file attached`}
                                </p>
                                <div className="flex items-center gap-3 mt-2">
                                  <label htmlFor={inputId} className="text-[11px] font-bold text-[#0F8B7D] hover:underline cursor-pointer">
                                    Replace file
                                  </label>
                                  <button
                                    type="button"
                                    onClick={() => removeCert(doc.type)}
                                    className="text-[11px] font-bold text-rose-600 hover:underline flex items-center gap-0.5 cursor-pointer"
                                  >
                                    <X size={11} /> Remove
                                  </button>
                                </div>
                              </>
                            ) : (
                              <>
                                <p className="text-[11px] text-slate-500 mt-0.5">PDF, JPG, PNG or WebP · Max 2 MB</p>
                                <label
                                  htmlFor={inputId}
                                  className="inline-flex items-center gap-1.5 mt-2 px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:border-[#0F8B7D] hover:text-[#0F8B7D] text-[11px] font-bold text-slate-700 cursor-pointer shadow-2xs transition-colors"
                                >
                                  <Upload size={12} /> Choose File
                                </label>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <h2 className="text-base font-bold text-gray-900">3. Operating Cities &amp; Transaction Focus</h2>
              <div className="space-y-4 text-xs">
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase block mb-2">SERVICES</label>
                  <div className="flex flex-wrap gap-2">
                    {availableServices.map((srv) => {
                      const active = selectedServices.includes(srv);
                      return (
                        <button
                          key={srv}
                          type="button"
                          onClick={() => toggleService(srv)}
                          className={`px-3 py-1.5 rounded-xl border font-bold cursor-pointer ${
                            active ? "bg-[#0F8B7D] text-white border-[#0F8B7D]" : "bg-white text-gray-700 border-gray-200"
                          }`}
                        >
                          {active ? "✓ " : ""}{srv.replace(/_/g, " ")}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase block mb-2">OPERATING CITIES * (PICK 1 OR MORE)</label>
                  <div className="flex flex-wrap gap-2">
                    {LIVE_MARKETPLACE_CITIES.map((c) => {
                      const active = selectedCities.includes(c.name);
                      return (
                        <button
                          key={c.name}
                          type="button"
                          onClick={() => toggleCity(c.name)}
                          className={`px-3.5 py-1.5 rounded-xl border font-bold cursor-pointer transition-colors ${
                            active ? "bg-[#0F8B7D] text-white border-[#0F8B7D]" : "bg-white text-gray-700 border-gray-200 hover:border-teal-300"
                          }`}
                        >
                          {active ? "✓ " : ""}{c.name}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase block mb-2">
                    BUSINESS AREAS / MICRO-MARKETS (OPTIONAL)
                  </label>
                  {selectedCities.length === 0 ? (
                    <p className="text-[11px] text-slate-400 bg-slate-50 border border-slate-200 rounded-xl p-3">
                      Select 1 or more operating cities above to pick popular business areas.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap gap-1.5">
                        {availableAreas.map((area) => {
                          const active = selectedAreas.includes(area);
                          return (
                            <button
                              key={area}
                              type="button"
                              onClick={() => toggleArea(area)}
                              className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors ${
                                active ? "bg-teal-50 text-[#064E46] border-[#0F8B7D]" : "bg-white text-slate-600 border-slate-200 hover:border-teal-300"
                              }`}
                            >
                              {active ? "✓ " : "+ "}{area}
                            </button>
                          );
                        })}
                      </div>
                      <input
                        value={customAreaInput}
                        onChange={(e) => setCustomAreaInput(e.target.value)}
                        placeholder="Other area not listed? Type here (comma-separated)"
                        className="w-full px-3.5 py-2 rounded-xl border border-gray-200 text-xs"
                      />
                    </div>
                  )}
                </div>

                <div className={`grid grid-cols-1 ${isIndividual ? "sm:grid-cols-2" : "sm:grid-cols-3"} gap-3`}>
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">YEARS OF EXPERIENCE</label>
                    <select value={yearsInBusiness} onChange={(e) => setYearsInBusiness(e.target.value)} className="w-full px-3 py-2.5 rounded-xl border border-gray-200 bg-white">
                      <option value="">Select...</option>
                      <option value="1">Less than 2 years</option>
                      <option value="3">2 – 5 years</option>
                      <option value="7">5 – 10 years</option>
                      <option value="12">10+ years</option>
                    </select>
                  </div>
                  {!isIndividual && (
                    <div>
                      <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">TEAM SIZE</label>
                      <select value={teamSizeBand} onChange={(e) => setTeamSizeBand(e.target.value)} className="w-full px-3 py-2.5 rounded-xl border border-gray-200 bg-white">
                        <option value="">Select...</option>
                        <option>1-10</option>
                        <option>11-50</option>
                        <option>50+</option>
                      </select>
                    </div>
                  )}
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">TYPICAL CLIENT REQUIREMENT</label>
                    <select value={typicalDealSizeBand} onChange={(e) => setTypicalDealSizeBand(e.target.value)} className="w-full px-3 py-2.5 rounded-xl border border-gray-200 bg-white">
                      <option value="">Select...</option>
                      <option>Small Team (1-25 Seats)</option>
                      <option>Mid-Size Office (25-100 Seats)</option>
                      <option>Large Floor (100-500 Seats)</option>
                      <option>Full Floor / Building (25,000+ sq.ft.)</option>
                    </select>
                  </div>
                </div>
              </div>
            </>
          )}

          {step === 4 && (
            <>
              <h2 className="text-base font-bold text-gray-900">4. Review &amp; Submit Broker KYC</h2>
              <div className="bg-slate-50 rounded-2xl border border-slate-200 p-4 text-xs space-y-1.5">
                <p><strong>Partner:</strong> {companyName} ({isIndividual ? "Individual Broker" : brokerType.replace(/_/g, " ")})</p>
                <p><strong>Contact:</strong> {contactPerson} · {email} {phone ? `· ${phoneCountryCode} ${phone}` : ""}</p>
                <p><strong>RERA No:</strong> {reraApplicable ? reraRegistrationNo : "Not Applicable"} · <strong>PAN:</strong> {pan || "—"}</p>
                <p>
                  <strong>Cities:</strong> {selectedCities.join(", ")}
                  {(() => {
                    const areas = [
                      ...selectedAreas,
                      ...customAreaInput.split(",").map((m) => m.trim()).filter(Boolean),
                    ];
                    return areas.length > 0 ? ` (${areas.join(", ")})` : "";
                  })()}
                </p>
              </div>
            </>
          )}

          <div className="pt-2 flex justify-between">
            {step > 1 ? (
              <button type="button" onClick={() => setStep(step - 1)} className="px-6 py-3 rounded-xl border border-gray-200 text-xs font-bold text-gray-700 hover:bg-gray-50 cursor-pointer">
                ← Back
              </button>
            ) : <div />}

            <button
              type="button"
              onClick={handleNext}
              disabled={submitting}
              className="px-8 py-3 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white text-xs font-bold shadow-md cursor-pointer flex items-center gap-2 disabled:opacity-60"
            >
              {submitting ? "Submitting..." : step === 4 ? "Submit Broker KYC" : "Next Step"} <ArrowRight size={14} />
            </button>
          </div>
        </div>
        </>
        )}
      </div>

      <div className="py-5 text-center text-xs text-gray-400">
        © 2026 OfficeX Channel Partner &amp; Brokerage Platform
      </div>
    </div>
  );
}
