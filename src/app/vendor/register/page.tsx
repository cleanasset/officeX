"use client";
import React, { useState, useEffect } from "react";
import Link from "next/link";
import { CheckCircle, ArrowRight, ShieldCheck, AlertCircle } from "lucide-react";

export default function VendorRegistrationWizard() {
  const [step, setStep] = useState(1);
  const [name, setName] = useState("");
  const [bizType, setBizType] = useState("Private Limited");
  const [contact, setContact] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [desc, setDesc] = useState("");

  // Step 2: KYC Documents
  const [gstin, setGstin] = useState("");
  const [pan, setPan] = useState("");
  const [bankLast4, setBankLast4] = useState("");
  const [bankIfsc, setBankIfsc] = useState("");

  // Step 3: Services & Cities
  const [selectedCategories, setSelectedCategories] = useState<string[]>(["HVAC", "MEP"]);
  const [citiesInput, setCitiesInput] = useState("Mumbai, Delhi NCR");
  const [yearsInBusiness, setYearsInBusiness] = useState(3);
  const [employeeCount, setEmployeeCount] = useState(15);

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
          setContact((prev) => prev || me.user.fullName);
        }
      })
      .catch(() => {});

    fetch("/api/vendor/register")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.application) {
          setSubmittedApp(data.application);
        }
      })
      .catch(() => {});
  }, []);

  const steps = [
    { num: 1, label: "Company Info" },
    { num: 2, label: "KYC Documents" },
    { num: 3, label: "Services & Cities" },
    { num: 4, label: "Review" }
  ];

  const availableCats = ["HVAC", "MEP", "Electrical", "Housekeeping", "Security", "Fire Safety", "Pest Control"];

  const toggleCategory = (cat: string) => {
    setSelectedCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
    );
  };

  const handleNext = async () => {
    if (step === 1 && (!name.trim() || !contact.trim() || !email.trim())) {
      showToast("Please enter company name, contact person, and email.");
      return;
    }
    if (step < 4) {
      setStep(step + 1);
      return;
    }

    setSubmitting(true);
    try {
      const citiesServed = citiesInput
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean);

      const res = await fetch("/api/vendor/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyName: name.trim(),
          businessType: bizType,
          contactPerson: contact.trim(),
          email: email.trim(),
          phone: phone.trim(),
          description: desc.trim(),
          gstin: gstin.trim(),
          pan: pan.trim(),
          bankAccountLast4: bankLast4.trim(),
          bankIfsc: bankIfsc.trim(),
          categories: selectedCategories.length > 0 ? selectedCategories : ["MEP"],
          citiesServed: citiesServed.length > 0 ? citiesServed : ["Delhi NCR"],
          yearsInBusiness,
          employeeCount,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setSubmittedApp(data.application);
        showToast("Vendor KYC submitted to PostgreSQL! Pending Admin approval.");
      } else {
        showToast(data.error || "Failed to submit vendor onboarding.");
      }
    } catch {
      showToast("Network error submitting vendor onboarding.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-teal-50/50 via-slate-50 to-blue-50/40 font-sans flex flex-col justify-between">
      {toast && (
        <div className="fixed bottom-6 right-6 z-50 bg-gray-900 text-white text-xs font-bold px-4 py-3 rounded-xl shadow-2xl flex items-center gap-2">
          <CheckCircle size={16} className="text-emerald-400" />
          <span>{toast}</span>
        </div>
      )}

      {/* Top Navbar */}
      <div className="px-6 md:px-12 py-5 flex items-center justify-between">
        <Link href="/" className="flex items-center gap-2.5">
          <img src="/logo-removebg-preview.png" alt="OfficeX Logo" className="h-7 w-auto object-contain" />
          <img src="/name-removebg-preview.png" alt="OfficeX" className="h-6 w-auto object-contain" />
        </Link>

        <div className="flex items-center gap-6 text-xs font-semibold text-gray-600">
          <Link href="/vendor/rfqs" className="hover:text-gray-900">Browse Open RFQs</Link>
          <Link href="/vendor" className="hover:text-gray-900">Vendor Console</Link>
          <Link href="/contact" className="px-5 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white text-xs font-bold shadow-md transition-colors">
            Get Help
          </Link>
        </div>
      </div>

      {/* Wizard Container */}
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
                <p className="text-xs font-black text-gray-900">{submittedApp.companyName} — KYC Status: <span className="uppercase text-[#0F8B7D]">{submittedApp.kycStatus}</span></p>
                <p className="text-[11px] text-gray-500 mt-0.5">{submittedApp.email} · {Array.isArray(submittedApp.categories) ? submittedApp.categories.join(", ") : ""}</p>
              </div>
            </div>
            <Link href="/vendor" className="px-4 py-2 rounded-xl bg-[#0F8B7D] text-white text-xs font-bold">
              Vendor Portal
            </Link>
          </div>
        )}

        {/* Stepper */}
        <div className="relative flex items-center justify-between mb-6 px-6">
          <div className="absolute left-10 right-10 top-4 h-0.5 bg-gray-200 z-0" />
          {steps.map((s) => (
            <div key={s.num} className="relative z-10 flex flex-col items-center">
              <div
                className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold transition-all ${
                  step >= s.num
                    ? "bg-[#0F8B7D] text-white shadow-md ring-4 ring-white"
                    : "bg-gray-200 text-gray-500 ring-4 ring-white"
                }`}
              >
                {s.num}
              </div>
              <span className={`text-xs mt-2 font-bold ${step >= s.num ? "text-[#0F8B7D]" : "text-gray-400"}`}>
                {s.label}
              </span>
            </div>
          ))}
        </div>

        {/* Form Card */}
        <div className="bg-white/95 backdrop-blur-md rounded-3xl border border-white/80 p-8 shadow-xl space-y-6">
          {step === 1 && (
            <>
              <h2 className="text-base font-bold text-gray-900">1. Company Information</h2>
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-1.5">COMPANY NAME *</label>
                    <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Enter company name" className="w-full px-4 py-2.5 rounded-xl border border-gray-200 text-xs bg-white" />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-1.5">BUSINESS TYPE</label>
                    <select value={bizType} onChange={(e) => setBizType(e.target.value)} className="w-full px-4 py-2.5 rounded-xl border border-gray-200 text-xs font-semibold text-gray-700 bg-white">
                      <option>Private Limited</option>
                      <option>Public Limited</option>
                      <option>LLP / Partnership</option>
                      <option>Proprietorship</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-1.5">CONTACT PERSON *</label>
                    <input value={contact} onChange={(e) => setContact(e.target.value)} placeholder="Full name" className="w-full px-4 py-2.5 rounded-xl border border-gray-200 text-xs bg-white" />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-1.5">EMAIL ADDRESS *</label>
                    <input type="email" value={email} readOnly={lockedEmail} onChange={(e) => !lockedEmail && setEmail(e.target.value)} placeholder="vendor@company.in" className={`w-full px-4 py-2.5 rounded-xl border border-gray-200 text-xs ${lockedEmail ? "bg-slate-100 text-slate-600 cursor-not-allowed" : "bg-white"}`} />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-1.5">PHONE</label>
                    <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91 98..." className="w-full px-4 py-2.5 rounded-xl border border-gray-200 text-xs bg-white" />
                  </div>
                </div>
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-1.5">COMPANY DESCRIPTION</label>
                  <textarea value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Brief description of FM/MEP capabilities" className="w-full px-4 py-2.5 rounded-xl border border-gray-200 text-xs resize-none h-24 bg-white" />
                </div>
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <h2 className="text-base font-bold text-gray-900">2. Statutory KYC &amp; Payout Banking</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">GSTIN</label>
                  <input value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} placeholder="27AAACT2727Q1ZB" className="w-full px-4 py-2.5 rounded-xl border border-gray-200 font-mono uppercase" />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">PAN NUMBER</label>
                  <input value={pan} onChange={(e) => setPan(e.target.value.toUpperCase())} placeholder="AAACT2727Q" className="w-full px-4 py-2.5 rounded-xl border border-gray-200 font-mono uppercase" />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">BANK ACCOUNT LAST 4 DIGITS</label>
                  <input maxLength={4} value={bankLast4} onChange={(e) => setBankLast4(e.target.value.replace(/\D/g, ""))} placeholder="8829" className="w-full px-4 py-2.5 rounded-xl border border-gray-200 font-mono" />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">IFSC CODE</label>
                  <input value={bankIfsc} onChange={(e) => setBankIfsc(e.target.value.toUpperCase())} placeholder="HDFC0000240" className="w-full px-4 py-2.5 rounded-xl border border-gray-200 font-mono uppercase" />
                </div>
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <h2 className="text-base font-bold text-gray-900">3. Service Trades &amp; Operating Cities</h2>
              <div className="space-y-4 text-xs">
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase block mb-2">SELECT TRADES</label>
                  <div className="flex flex-wrap gap-2">
                    {availableCats.map((cat) => {
                      const active = selectedCategories.includes(cat);
                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => toggleCategory(cat)}
                          className={`px-3 py-1.5 rounded-xl border font-bold cursor-pointer ${
                            active ? "bg-[#0F8B7D] text-white border-[#0F8B7D]" : "bg-white text-gray-700 border-gray-200"
                          }`}
                        >
                          {active ? "✓ " : ""}{cat}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">CITIES SERVED (COMMA SEPARATED)</label>
                  <input value={citiesInput} onChange={(e) => setCitiesInput(e.target.value)} className="w-full px-4 py-2.5 rounded-xl border border-gray-200" />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">YEARS IN BUSINESS</label>
                    <input type="number" min={0} value={yearsInBusiness} onChange={(e) => setYearsInBusiness(Number(e.target.value) || 0)} className="w-full px-4 py-2.5 rounded-xl border border-gray-200" />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">DEPLOYABLE STAFF COUNT</label>
                    <input type="number" min={1} value={employeeCount} onChange={(e) => setEmployeeCount(Number(e.target.value) || 1)} className="w-full px-4 py-2.5 rounded-xl border border-gray-200" />
                  </div>
                </div>
              </div>
            </>
          )}

          {step === 4 && (
            <>
              <h2 className="text-base font-bold text-gray-900">4. Review &amp; Submit KYC</h2>
              <div className="bg-slate-50 rounded-2xl border border-slate-200 p-4 text-xs space-y-1.5">
                <p><strong>Company:</strong> {name} ({bizType})</p>
                <p><strong>Contact:</strong> {contact} · {email} {phone ? `· ${phone}` : ""}</p>
                <p><strong>GSTIN / PAN:</strong> {gstin || "Not provided"} / {pan || "Not provided"}</p>
                <p><strong>Trades:</strong> {selectedCategories.join(", ")}</p>
                <p><strong>Cities:</strong> {citiesInput}</p>
              </div>
            </>
          )}

          <div className="p-4 bg-teal-50/60 border border-teal-100 rounded-2xl flex items-center gap-3 text-xs text-teal-900">
            <span className="text-teal-600">ℹ</span>
            <span>OfficeX operations audits submitted KYC documents before enabling automated Escrow payouts.</span>
          </div>

          <div className="pt-2 flex justify-between">
            {step > 1 ? (
              <button
                type="button"
                onClick={() => setStep(step - 1)}
                className="px-6 py-3 rounded-xl border border-gray-200 text-xs font-bold text-gray-700 hover:bg-gray-50 cursor-pointer"
              >
                ← Back
              </button>
            ) : <div />}

            <button
              type="button"
              onClick={handleNext}
              disabled={submitting}
              className="px-8 py-3 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white text-xs font-bold shadow-md cursor-pointer flex items-center gap-2 disabled:opacity-60"
            >
              {submitting ? "Submitting..." : step === 4 ? "Complete Onboarding & Submit KYC" : "Next Step"} <ArrowRight size={14} />
            </button>
          </div>
        </div>
      </div>

      <div className="py-6 text-center text-xs text-gray-400">
        © 2026 OfficeX Vendor Management Platform
      </div>
    </div>
  );
}
