"use client";
import React, { useState, useEffect } from "react";
import Link from "next/link";
import { CheckCircle, ArrowRight, ShieldCheck, AlertCircle } from "lucide-react";

export default function BrokerRegistrationWizard() {
  const [step, setStep] = useState(1);
  const [brokerType, setBrokerType] = useState("FIRM");
  const [companyName, setCompanyName] = useState("");
  const [contactPerson, setContactPerson] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");

  // Step 2: RERA & Tax Docs
  const [reraApplicable, setReraApplicable] = useState(true);
  const [reraRegistrationNo, setReraRegistrationNo] = useState("");
  const [pan, setPan] = useState("");
  const [gstin, setGstin] = useState("");
  const [bankLast4, setBankLast4] = useState("");
  const [bankIfsc, setBankIfsc] = useState("");

  // Step 3: Services & Cities
  const [selectedServices, setSelectedServices] = useState<string[]>(["COMMERCIAL_LEASING", "MANAGED_OFFICE"]);
  const [citiesInput, setCitiesInput] = useState("Delhi NCR, Noida, Gurgaon, Faridabad");
  const [microMarketsInput, setMicroMarketsInput] = useState("Cyber City, Sector 62");
  const [yearsInBusiness, setYearsInBusiness] = useState(4);
  const [teamSizeBand, setTeamSizeBand] = useState("1-10");
  const [typicalDealSizeBand, setTypicalDealSizeBand] = useState("25-100 Seats");
  const [docUrls, setDocUrls] = useState<Array<{ type: string; number?: string; url: string }>>([]);

  const handleCertUpload = (e: React.ChangeEvent<HTMLInputElement>, docType: "RERA" | "PAN") => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      showToast("Certificate file must be 2 MB or smaller.");
      e.target.value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      if (!dataUrl.startsWith("data:")) return;
      setDocUrls((prev) => [
        ...prev.filter((d) => d.type !== docType),
        { type: docType, number: docType === "RERA" ? reraRegistrationNo : pan, url: dataUrl },
      ]);
      showToast(`${docType} certificate attached (${file.name}).`);
    };
    reader.readAsDataURL(file);
  };

  const [submitting, setSubmitting] = useState(false);
  const [submittedApp, setSubmittedApp] = useState<any | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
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
    if (step === 1 && (!companyName.trim() || !contactPerson.trim() || !email.trim())) {
      showToast("Please enter firm/partner name, contact person, and email.");
      return;
    }
    if (step === 2 && reraApplicable && !reraRegistrationNo.trim()) {
      showToast("Enter your RERA Registration Number or uncheck RERA applicable.");
      return;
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
          phone: phone.trim(),
          reraApplicable,
          reraRegistrationNo: reraRegistrationNo.trim(),
          pan: pan.trim(),
          gstin: gstin.trim(),
          bankAccountLast4: bankLast4.trim(),
          bankIfsc: bankIfsc.trim(),
          services: selectedServices.length > 0 ? selectedServices : ["COMMERCIAL_LEASING"],
          operatingCities: citiesInput.split(",").map((c) => c.trim()).filter(Boolean),
          operatingMicroMarkets: microMarketsInput.split(",").map((m) => m.trim()).filter(Boolean),
          yearsInBusiness,
          teamSizeBand,
          typicalDealSizeBand,
          docUrls,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setSubmittedApp(data.application);
        showToast("Broker RERA KYC submitted! Pending Super Admin approval.");
      } else {
        showToast(data.error || "Failed to submit broker KYC.");
      }
    } catch {
      showToast("Network error submitting broker KYC.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-50 via-teal-50/40 to-slate-100 font-sans flex flex-col justify-between">
      {toast && (
        <div className="fixed bottom-6 right-6 z-50 bg-gray-900 text-white text-xs font-bold px-4 py-3 rounded-xl shadow-2xl flex items-center gap-2">
          <CheckCircle size={16} className="text-emerald-400" />
          <span>{toast}</span>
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
        {submittedApp && (
          <div className="bg-white rounded-2xl border border-teal-200 p-5 flex items-center justify-between shadow-sm">
            <div className="flex items-center gap-3">
              {submittedApp.kycStatus === "approved" ? (
                <ShieldCheck size={22} className="text-emerald-600" />
              ) : (
                <AlertCircle size={22} className="text-amber-600" />
              )}
              <div>
                <p className="text-xs font-black text-gray-900">
                  {submittedApp.companyName} — RERA KYC: <span className="uppercase text-[#0F8B7D]">{submittedApp.kycStatus}</span>
                </p>
                <p className="text-[11px] text-gray-500 mt-0.5">
                  {submittedApp.email} {submittedApp.reraRegistrationNo ? `· RERA: ${submittedApp.reraRegistrationNo}` : ""}
                </p>
              </div>
            </div>
            <Link href="/broker" className="px-4 py-2 rounded-xl bg-[#0F8B7D] text-white text-xs font-bold">
              Open Broker Hub
            </Link>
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
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">PARTNER TYPE</label>
                    <select value={brokerType} onChange={(e) => setBrokerType(e.target.value)} className="w-full px-4 py-2.5 rounded-xl border border-gray-200 bg-white font-semibold">
                      <option value="FIRM">Commercial Brokerage Firm</option>
                      <option value="CHANNEL_PARTNER">Channel Partner / IPC</option>
                      <option value="INDIVIDUAL">Individual Advisory Partner</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">FIRM / PARTNER NAME *</label>
                    <input value={companyName} onChange={(e) => setCompanyName(e.target.value)} placeholder="e.g. PrimeSpace Advisory LLP" className="w-full px-4 py-2.5 rounded-xl border border-gray-200" />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">CONTACT PERSON *</label>
                    <input value={contactPerson} onChange={(e) => setContactPerson(e.target.value)} placeholder="Full name" className="w-full px-4 py-2.5 rounded-xl border border-gray-200" />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">OFFICIAL EMAIL *</label>
                    <input type="email" value={email} readOnly={lockedEmail} onChange={(e) => !lockedEmail && setEmail(e.target.value)} placeholder="partner@brokerage.in" className={`w-full px-4 py-2.5 rounded-xl border border-gray-200 ${lockedEmail ? "bg-slate-100 text-slate-600 cursor-not-allowed" : ""}`} />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">PHONE</label>
                    <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91 98..." className="w-full px-4 py-2.5 rounded-xl border border-gray-200" />
                  </div>
                </div>
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <h2 className="text-base font-bold text-gray-900">2. RERA Compliance &amp; Payout Banking</h2>
              <div className="space-y-4 text-xs">
                <label className="flex items-center gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                  <input type="checkbox" checked={reraApplicable} onChange={(e) => setReraApplicable(e.target.checked)} className="w-4 h-4 accent-[#0F8B7D]" />
                  <span className="font-bold text-gray-800">RERA Registered Real Estate Agent / Channel Partner</span>
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">RERA REGISTRATION NO {reraApplicable ? "*" : ""}</label>
                    <input value={reraRegistrationNo} onChange={(e) => setReraRegistrationNo(e.target.value.toUpperCase())} placeholder="A51800012345" className="w-full px-4 py-2.5 rounded-xl border border-gray-200 font-mono uppercase" />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">PAN NUMBER</label>
                    <input value={pan} onChange={(e) => setPan(e.target.value.toUpperCase())} placeholder="AAACT2727Q" className="w-full px-4 py-2.5 rounded-xl border border-gray-200 font-mono uppercase" />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">GSTIN (OPTIONAL)</label>
                    <input value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} placeholder="27AAACT2727Q1ZB" className="w-full px-4 py-2.5 rounded-xl border border-gray-200 font-mono uppercase" />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">BANK LAST 4</label>
                      <input maxLength={4} value={bankLast4} onChange={(e) => setBankLast4(e.target.value.replace(/\D/g, ""))} placeholder="4421" className="w-full px-3 py-2.5 rounded-xl border border-gray-200 font-mono" />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">IFSC</label>
                      <input value={bankIfsc} onChange={(e) => setBankIfsc(e.target.value.toUpperCase())} placeholder="HDFC0000240" className="w-full px-3 py-2.5 rounded-xl border border-gray-200 font-mono uppercase" />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                  <label className="p-3 rounded-xl border border-dashed border-slate-300 bg-slate-50 hover:bg-slate-100 cursor-pointer flex flex-col gap-1">
                    <span className="text-[10px] font-bold text-gray-500 uppercase">Upload RERA Certificate (PDF/Image, ≤2 MB)</span>
                    <input type="file" accept=".pdf,image/*" onChange={(e) => handleCertUpload(e, "RERA")} className="text-[11px]" />
                    {docUrls.some((d) => d.type === "RERA") && (
                      <span className="text-[11px] font-bold text-emerald-700">✓ RERA file attached</span>
                    )}
                  </label>
                  <label className="p-3 rounded-xl border border-dashed border-slate-300 bg-slate-50 hover:bg-slate-100 cursor-pointer flex flex-col gap-1">
                    <span className="text-[10px] font-bold text-gray-500 uppercase">Upload PAN Card (PDF/Image, ≤2 MB)</span>
                    <input type="file" accept=".pdf,image/*" onChange={(e) => handleCertUpload(e, "PAN")} className="text-[11px]" />
                    {docUrls.some((d) => d.type === "PAN") && (
                      <span className="text-[11px] font-bold text-emerald-700">✓ PAN file attached</span>
                    )}
                  </label>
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
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">OPERATING CITIES</label>
                    <input value={citiesInput} onChange={(e) => setCitiesInput(e.target.value)} className="w-full px-4 py-2.5 rounded-xl border border-gray-200" />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">MICRO-MARKETS</label>
                    <input value={microMarketsInput} onChange={(e) => setMicroMarketsInput(e.target.value)} className="w-full px-4 py-2.5 rounded-xl border border-gray-200" />
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">YEARS ACTIVE</label>
                    <input type="number" min={0} value={yearsInBusiness} onChange={(e) => setYearsInBusiness(Number(e.target.value) || 0)} className="w-full px-3 py-2.5 rounded-xl border border-gray-200" />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">TEAM SIZE</label>
                    <select value={teamSizeBand} onChange={(e) => setTeamSizeBand(e.target.value)} className="w-full px-3 py-2.5 rounded-xl border border-gray-200 bg-white">
                      <option>1-10</option>
                      <option>11-50</option>
                      <option>50+</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">TYPICAL DEAL SIZE</label>
                    <select value={typicalDealSizeBand} onChange={(e) => setTypicalDealSizeBand(e.target.value)} className="w-full px-3 py-2.5 rounded-xl border border-gray-200 bg-white">
                      <option>10-25 Seats</option>
                      <option>25-100 Seats</option>
                      <option>100+ Seats / Full Floor</option>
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
                <p><strong>Partner:</strong> {companyName} ({brokerType})</p>
                <p><strong>Contact:</strong> {contactPerson} · {email} {phone ? `· ${phone}` : ""}</p>
                <p><strong>RERA No:</strong> {reraApplicable ? reraRegistrationNo : "Exempt"} · <strong>PAN:</strong> {pan || "—"}</p>
                <p><strong>Cities:</strong> {citiesInput} ({microMarketsInput})</p>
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
              {submitting ? "Submitting..." : step === 4 ? "Submit Broker RERA KYC" : "Next Step"} <ArrowRight size={14} />
            </button>
          </div>
        </div>
      </div>

      <div className="py-5 text-center text-xs text-gray-400">
        © 2026 OfficeX Channel Partner &amp; Brokerage Platform
      </div>
    </div>
  );
}
