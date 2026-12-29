"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Building2,
  Building,
  CheckCircle2,
  Upload,
  Sparkles,
  MapPin,
  ArrowRight,
  ShieldCheck,
  Check,
  Users,
  Coins,
  Calendar,
  Phone,
  Mail,
  Loader2,
  ChevronLeft,
  ArrowUpRight,
  X,
  Image as ImageIcon
} from "lucide-react";
import MarketingHeader from "@/components/marketing/MarketingHeader";
import Footer from "@/components/Footer";
import GoogleAddressAutocomplete from "@/components/common/GoogleAddressAutocomplete";
import { normalizeToLaunchCity, validateLaunchCityPincode } from "@/lib/marketplace-pincode";

export default function ListSpacePage() {
  const router = useRouter();
  const [step, setStep] = useState(1);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  // Form State
  const [formData, setFormData] = useState({
    // Step 1: Owner & Operator Info
    operatorType: "commercial_landlord",
    companyName: "",
    brandName: "",
    contactName: "",
    email: "",
    phone: "",
    city: "Delhi NCR",
    
    // Step 2: Space Details
    spaceName: "",
    vertical: "commercial",
    locality: "",
    fullAddress: "",
    pincode: "",
    latitude: null as number | null,
    longitude: null as number | null,
    nearestMetro: "",
    metroDistance: "",
    floorNumber: "",
    totalFloors: "",
    carpetAreaSqft: "",
    powerBackupKva: "",
    parkingSlots: "",
    totalAreaSqft: "12000",
    totalSeats: "120",
    buildingGrade: "Grade A",
    buildingType: "Commercial Tech Park",
    furnishingStatus: "Warm Shell",
    
    // Step 3: Commercials & Pricing (no fake pre-filled defaults)
    rentPerSqft: "",
    camPerSqft: "",
    escalationPct: "",
    availableFrom: "",
    ocAvailable: false,
    fireNocAvailable: false,
    allowBrokers: true,
    managedOfficeMonthly: "",
    dedicatedDeskMonthly: "",
    privateCabinMonthly: "",
    hotDeskMonthly: "",
    virtualOfficeMonthly: "",
    meetingRoomHourly: "",
    dayPassPrice: "",
    lockInMonths: "",
    depositMonths: "",
    
    // Amenities
    amenities: [
      "High-Speed WiFi",
      "Centralized AC",
      "100% Power Backup",
      "Reserved Parking",
      "Cafeteria / Pantry",
      "Meeting & Conference Rooms"
    ],
    
    // Step 4: Photo URLs & Ownership / NOC Verification Document
    photos: [] as string[],
    ownershipDoc: null as null | {
      docType: "ownership_deed" | "property_tax" | "utility_bill" | "sublease_noc" | "authorization_letter";
      fileName: string;
      mimeType: string;
      dataUrl: string;
    }
  });
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [docErrorMsg, setDocErrorMsg] = useState<string | null>(null);
  const [photoUrlInput, setPhotoUrlInput] = useState("");
  const [isUploading, setIsUploading] = useState(false);
  const [lockedEmail, setLockedEmail] = useState(false);

  useEffect(() => {
    fetch("/api/users/me", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((me) => {
        if (me?.user?.email) {
          setFormData((prev) => ({
            ...prev,
            email: me.user.email,
            contactName: prev.contactName || me.user.fullName || "",
          }));
          setLockedEmail(true);
        }
      })
      .catch(() => {});
  }, []);

  // Handle direct multi-file upload via FileReader (supports up to 10 photos, ≤3 MB each)
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const remainingSlots = Math.max(0, 10 - formData.photos.length);
    if (remainingSlots === 0) {
      setErrorMsg("Maximum 10 photos allowed per listing. Remove a photo to add another.");
      e.target.value = "";
      return;
    }

    const picked = Array.from(files).slice(0, remainingSlots);
    const validFiles = picked.filter((f) => {
      if (!f.type.startsWith("image/")) return false;
      if (f.size > 3 * 1024 * 1024) {
        setErrorMsg(`"${f.name}" is larger than 3 MB. Please pick smaller images.`);
        return false;
      }
      return true;
    });
    if (validFiles.length === 0) {
      e.target.value = "";
      return;
    }

    setIsUploading(true);
    const newPhotos: string[] = [];
    let processed = 0;
    const finishOne = () => {
      processed++;
      if (processed === validFiles.length) {
        if (newPhotos.length > 0) {
          setFormData((prev) => ({
            ...prev,
            photos: [...prev.photos, ...newPhotos].slice(0, 10),
          }));
        }
        setIsUploading(false);
      }
    };

    validFiles.forEach((file) => {
      const reader = new FileReader();
      reader.onload = (event) => {
        const result = event.target?.result as string;
        if (result) newPhotos.push(result);
        finishOne();
      };
      reader.onerror = finishOne;
      reader.readAsDataURL(file);
    });
    e.target.value = "";
  };

  const setAsCoverPhoto = (index: number) => {
    setFormData((prev) => {
      if (index <= 0 || index >= prev.photos.length) return prev;
      const copy = [...prev.photos];
      const [chosen] = copy.splice(index, 1);
      copy.unshift(chosen);
      return { ...prev, photos: copy };
    });
  };

  const handleAddPhotoByUrl = () => {
    if (!photoUrlInput.trim()) return;
    setFormData((prev) => ({
      ...prev,
      photos: [...prev.photos, photoUrlInput.trim()]
    }));
    setPhotoUrlInput("");
  };

  const removePhoto = (index: number) => {
    setFormData((prev) => ({
      ...prev,
      photos: prev.photos.filter((_, i) => i !== index)
    }));
  };

  const handleLoadSamplePhotos = () => {
    const samples = [
      "/images/workspace_managed_suite.jpg",
      "/images/showcase_managed_coworking.jpg",
      "/images/showcase_single_tower.jpg",
      "/images/showcase_commercial_warmshell.jpg"
    ];
    setFormData((prev) => ({
      ...prev,
      photos: [...prev.photos, ...samples]
    }));
  };

  const allAmenitiesOptions = [
    "High-Speed WiFi",
    "Centralized AC",
    "100% Power Backup",
    "Reserved Parking",
    "Cafeteria / Pantry",
    "Meeting & Conference Rooms",
    "Free Tea & Coffee",
    "Printing & Scanning",
    "24/7 Biometric Security",
    "CCTV Surveillance",
    "Fire Alarm & Sprinklers",
    "Clean Washrooms",
    "Gymnasium & Wellness",
    "EV Charging Stations",
    "Executive Lounge"
  ];

  const toggleAmenity = (name: string) => {
    setFormData((prev) => ({
      ...prev,
      amenities: prev.amenities.includes(name)
        ? prev.amenities.filter((a) => a !== name)
        : [...prev.amenities, name]
    }));
  };

  const handleOwnershipDocUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setDocErrorMsg(null);
    if (!file) return;
    const allowedTypes = ["application/pdf", "image/png", "image/jpeg", "image/webp"];
    if (!allowedTypes.includes(file.type)) {
      setDocErrorMsg("Please upload a PDF, PNG, JPG, or WebP document.");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setDocErrorMsg("Document must be 2 MB or smaller.");
      return;
    }
    const defaultType =
      formData.operatorType === "commercial_landlord" ? "ownership_deed" : "sublease_noc";
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setFormData((prev) => ({
          ...prev,
          ownershipDoc: {
            docType: prev.ownershipDoc?.docType || defaultType,
            fileName: file.name,
            mimeType: file.type,
            dataUrl: reader.result as string,
          },
        }));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.ownershipDoc?.dataUrl) {
      setErrorMsg(
        formData.operatorType === "commercial_landlord"
          ? "Please upload Ownership Proof (Sale Deed / Property Tax / Utility Bill) in Step 4 before submitting."
          : "Please upload Landlord Sub-Lease Authorization / NOC in Step 4 before submitting."
      );
      return;
    }
    setIsSubmitting(true);
    setErrorMsg(null);

    try {
      const isCommercialVertical = ["commercial", "full_building", "retail", "warehouse"].includes(formData.vertical);
      const payload = {
        ...formData,
        // Never send hidden/unrelated plan prices for commercial listings
        ...(isCommercialVertical
          ? {
              managedOfficeMonthly: "",
              dedicatedDeskMonthly: "",
              privateCabinMonthly: "",
              hotDeskMonthly: "",
              virtualOfficeMonthly: "",
              meetingRoomHourly: "",
              dayPassPrice: "",
            }
          : {}),
      };
      const res = await fetch("/api/marketplace/list-space", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to submit space listing application.");
      }
      setSubmitted(true);
      setTimeout(() => {
        router.push("/marketplace/dashboard?submitted=1");
      }, 1400);
    } catch (err: any) {
      console.error("List space error:", err);
      setErrorMsg(err.message || "Failed to submit listing. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col font-sans">
      <MarketingHeader />

      {/* Hero Banner */}
      <section className="bg-gradient-to-b from-slate-900 via-slate-800 to-slate-900 text-white py-12 px-4 sm:px-6 relative overflow-hidden">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-teal-500/20 via-transparent to-transparent opacity-60" />
        <div className="max-w-4xl mx-auto relative z-10 text-center space-y-4">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-teal-500/10 border border-teal-500/30 text-teal-300 text-xs font-bold">
            <Sparkles size={13} />
            <span>OFFICEX Property Marketplace · Partner Program</span>
          </div>

          <h1 className="text-3xl sm:text-4xl md:text-5xl font-black tracking-tight leading-tight">
            List Your Commercial &amp; Coworking Spaces
          </h1>
          <p className="text-sm sm:text-base text-slate-300 max-w-2xl mx-auto font-medium">
            Join 3,500+ verified coworking operators, managed office developers, and commercial building owners across India. Get high-intent enterprise tenant leads with zero upfront listing fee.
          </p>

          {/* Quick Value Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 max-w-3xl mx-auto text-left">
            <div className="p-3.5 rounded-2xl bg-white/5 border border-white/10 backdrop-blur-md">
              <span className="text-[10px] font-bold text-teal-400 uppercase tracking-wider block">ENTERPRISE LEADS</span>
              <p className="text-xl font-black text-white mt-0.5">15,000+</p>
              <span className="text-[11px] text-slate-300">Monthly active searches</span>
            </div>
            <div className="p-3.5 rounded-2xl bg-white/5 border border-white/10 backdrop-blur-md">
              <span className="text-[10px] font-bold text-teal-400 uppercase tracking-wider block">CITIES COVERED</span>
              <p className="text-xl font-black text-white mt-0.5">4 NCR Cities</p>
              <span className="text-[11px] text-slate-300">Delhi NCR · Noida · Gurgaon · Faridabad</span>
            </div>
            <div className="p-3.5 rounded-2xl bg-white/5 border border-white/10 backdrop-blur-md">
              <span className="text-[10px] font-bold text-teal-400 uppercase tracking-wider block">COMMISSION</span>
              <p className="text-xl font-black text-white mt-0.5">Success Only</p>
              <span className="text-[11px] text-slate-300">Zero upfront listing fee</span>
            </div>
            <div className="p-3.5 rounded-2xl bg-white/5 border border-white/10 backdrop-blur-md">
              <span className="text-[10px] font-bold text-teal-400 uppercase tracking-wider block">DEDICATED CONSOLE</span>
              <p className="text-xl font-black text-white mt-0.5">Partner Portal</p>
              <span className="text-[11px] text-slate-300">Track visits &amp; deals</span>
            </div>
          </div>
        </div>
      </section>

      {/* Main Wizard Container */}
      <main className="flex-1 max-w-3xl w-full mx-auto px-4 py-8">
        {submitted ? (
          <div className="bg-white rounded-3xl border border-gray-200 p-8 sm:p-12 shadow-sm text-center space-y-6 animate-in zoom-in-95 duration-200">
            <div className="w-16 h-16 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto">
              <CheckCircle2 size={36} />
            </div>
            <div className="space-y-2">
              <h2 className="text-2xl font-black text-slate-900">Listing Submitted — Redirecting to Your Dashboard...</h2>
              <p className="text-sm text-slate-600 max-w-md mx-auto">
                Thank you for listing <b>{formData.spaceName || formData.brandName || "your property"}</b> with OfficeX. Taking you to your Property Owner Dashboard to manage listings, leads, visits, LOIs, and leases.
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-left max-w-md mx-auto text-xs space-y-2">
              <div className="flex justify-between">
                <span className="text-slate-500">Listing Status:</span>
                <span className="font-bold text-amber-600">Pending Verification</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Contact Person:</span>
                <span className="font-bold text-slate-900">{formData.contactName || "Operator Admin"}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Target City:</span>
                <span className="font-bold text-slate-900">{formData.city}</span>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-4">
              <Link
                href="/marketplace/dashboard"
                className="w-full sm:w-auto px-6 py-3 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white text-xs font-bold shadow-sm flex items-center justify-center gap-1.5"
              >
                Go to Property Owner Dashboard <ArrowRight size={14} />
              </Link>
              <Link
                href="/marketplace/search"
                className="w-full sm:w-auto px-6 py-3 rounded-xl border border-gray-200 hover:bg-gray-50 text-slate-700 text-xs font-bold"
              >
                Browse Live Marketplace
              </Link>
            </div>
          </div>
        ) : (
          <div className="bg-white rounded-3xl border border-gray-200 p-6 sm:p-10 shadow-sm space-y-8">
            {/* Step Progress Stepper */}
            <div className="flex items-center justify-between border-b border-gray-100 pb-5">
              {[
                { s: 1, label: "Owner Info" },
                { s: 2, label: "Space Specs" },
                { s: 3, label: "Pricing & Plans" },
                { s: 4, label: "Photos & Proof" },
                { s: 5, label: "Review & Submit" }
              ].map((item) => (
                <div key={item.s} className="flex items-center gap-2">
                  <div
                    className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold transition-all ${
                      step === item.s
                        ? "bg-[#0F8B7D] text-white shadow-sm ring-4 ring-teal-50"
                        : step > item.s
                        ? "bg-emerald-500 text-white"
                        : "bg-gray-100 text-gray-400"
                    }`}
                  >
                    {step > item.s ? <Check size={13} /> : item.s}
                  </div>
                  <span className={`text-xs hidden sm:inline font-bold ${step === item.s ? "text-slate-900" : "text-gray-400"}`}>
                    {item.label}
                  </span>
                </div>
              ))}
            </div>

            {/* Step 1: Operator / Owner Info */}
            {step === 1 && (
              <div className="space-y-5 animate-in fade-in duration-150">
                <div>
                  <h3 className="text-base font-bold text-slate-900">Property Owner &amp; Space Host Details</h3>
                  <p className="text-xs text-slate-500">
                    Enter your ownership or workspace brand details to list your property on OfficeX.
                  </p>
                </div>

                <div className="space-y-4 text-xs">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1.5">Property Owner / Host Type *</label>
                    <select
                      value={formData.operatorType}
                      onChange={(e) => {
                        const nextType = e.target.value;
                        setFormData((prev) => ({
                          ...prev,
                          operatorType: nextType,
                          ...(nextType === "commercial_landlord"
                            ? { brandName: "", companyName: "", vertical: "commercial", furnishingStatus: "Warm Shell" }
                            : { vertical: "coworking", furnishingStatus: "Fully Furnished" }),
                        }));
                      }}
                      className="w-full p-3 rounded-xl border border-gray-200 bg-slate-50/50 font-medium focus:ring-2 focus:ring-[#0F8B7D] focus:outline-none"
                    >
                      <option value="commercial_landlord">Commercial Building Owner / Landlord</option>
                      <option value="coworking_operator">Coworking &amp; Flex Space Operator</option>
                      <option value="managed_provider">Managed Office &amp; Enterprise Suite Provider</option>
                      <option value="business_center">Executive Business Center / Virtual Office Host</option>
                    </select>
                  </div>

                  {formData.operatorType !== "commercial_landlord" ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block font-bold text-slate-700 mb-1.5">Brand / Center Name *</label>
                        <input
                          type="text"
                          required
                          placeholder="e.g. WorkNest Coworking"
                          value={formData.brandName}
                          onChange={(e) => setFormData({ ...formData, brandName: e.target.value })}
                          className="w-full p-3 rounded-xl border border-gray-200 bg-slate-50/50 font-medium focus:ring-2 focus:ring-[#0F8B7D] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-slate-700 mb-1.5">Company / LLP Name (Optional)</label>
                        <input
                          type="text"
                          placeholder="e.g. WorkNest Spaces Pvt Ltd"
                          value={formData.companyName}
                          onChange={(e) => setFormData({ ...formData, companyName: e.target.value })}
                          className="w-full p-3 rounded-xl border border-gray-200 bg-slate-50/50 font-medium focus:ring-2 focus:ring-[#0F8B7D] focus:outline-none"
                        />
                      </div>
                    </div>
                  ) : null}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1.5">Your Name *</label>
                      <input
                        type="text"
                        required
                        placeholder="Your full name"
                        value={formData.contactName}
                        onChange={(e) => setFormData({ ...formData, contactName: e.target.value })}
                        className="w-full p-3 rounded-xl border border-gray-200 bg-slate-50/50 font-medium focus:ring-2 focus:ring-[#0F8B7D] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1.5">Email *</label>
                      <input
                        type="email"
                        required
                        readOnly={lockedEmail}
                        placeholder="you@example.com"
                        value={formData.email}
                        onChange={(e) => !lockedEmail && setFormData({ ...formData, email: e.target.value })}
                        className={`w-full p-3 rounded-xl border border-gray-200 font-medium focus:ring-2 focus:ring-[#0F8B7D] focus:outline-none ${lockedEmail ? "bg-slate-100 text-slate-600 cursor-not-allowed" : "bg-slate-50/50"}`}
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1.5">Mobile Number *</label>
                      <input
                        type="tel"
                        required
                        placeholder="+91 98765 43210"
                        value={formData.phone}
                        onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                        className="w-full p-3 rounded-xl border border-gray-200 bg-slate-50/50 font-medium focus:ring-2 focus:ring-[#0F8B7D] focus:outline-none"
                      />
                    </div>
                  </div>
                </div>

                <div className="flex justify-end pt-4">
                  <button
                    type="button"
                    onClick={() => {
                      const needsBrand = formData.operatorType !== "commercial_landlord";
                      if ((needsBrand && !formData.brandName.trim()) || !formData.contactName.trim() || !formData.email.trim() || !formData.phone.trim()) {
                        alert(
                          needsBrand
                            ? "Please fill in brand name, your name, email, and mobile number."
                            : "Please fill in your name, email, and mobile number."
                        );
                        return;
                      }
                      setStep(2);
                    }}
                    className="px-6 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white font-bold text-xs flex items-center gap-1.5 shadow-sm cursor-pointer"
                  >
                    Next: Property Details <ArrowRight size={13} />
                  </button>
                </div>
              </div>
            )}

            {/* Step 2: Space Specifications */}
            {step === 2 && (
              <div className="space-y-5 animate-in fade-in duration-150">
                <div>
                  <h3 className="text-base font-bold text-slate-900">Space Location &amp; Physical Specifications</h3>
                  <p className="text-xs text-slate-500">Provide the exact location and physical parameters of the center.</p>
                </div>

                <div className="space-y-4 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1.5">Building / Space Name *</label>
                      <input
                        type="text"
                        required
                        placeholder="e.g. Apex Corporate Plaza"
                        value={formData.spaceName}
                        onChange={(e) => setFormData({ ...formData, spaceName: e.target.value })}
                        className="w-full p-3 rounded-xl border border-gray-200 bg-slate-50/50 font-medium focus:ring-2 focus:ring-[#0F8B7D] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1.5">Space Type *</label>
                      <select
                        value={formData.vertical}
                        onChange={(e) => setFormData({ ...formData, vertical: e.target.value })}
                        className="w-full p-3 rounded-xl border border-gray-200 bg-slate-50/50 font-medium focus:ring-2 focus:ring-[#0F8B7D] focus:outline-none"
                      >
                        {formData.operatorType === "commercial_landlord" ? (
                          <>
                            <option value="commercial">Commercial Office Floor</option>
                            <option value="full_building">Full Building / Independent Floor Plate</option>
                            <option value="managed_office">Plug &amp; Play / Managed Office</option>
                            <option value="retail">Retail / Showroom</option>
                            <option value="warehouse">Warehouse / Industrial</option>
                          </>
                        ) : (
                          <>
                            <option value="coworking">Coworking Space (Desks &amp; Cabins)</option>
                            <option value="managed_office">Managed Office (Ready Floor)</option>
                            <option value="virtual_office">Virtual Office (GST &amp; Address)</option>
                            <option value="meeting_room">Meeting &amp; Conference Rooms</option>
                            <option value="day_pass">Day Pass Facility</option>
                          </>
                        )}
                      </select>
                    </div>
                  </div>

                  {/* Google Maps Address Search Bar */}
                  <div className="p-4 rounded-2xl bg-teal-50/40 border border-teal-100 space-y-2">
                    <GoogleAddressAutocomplete
                      label="Search Property on Google Maps"
                      required
                      value={formData.fullAddress}
                      placeholder="Search building name, sector, street, or landmark in Delhi NCR..."
                      hint="Select a suggestion to autofill Address, Locality, City, Pincode & GPS coordinates."
                      onChange={(val) => {
                        setFormData((prev) => ({ ...prev, fullAddress: val }));
                        setLocationError(null);
                      }}
                      onAddressSelect={(res) => {
                        const mappedCity = normalizeToLaunchCity(res.city);
                        if (res.city && !mappedCity) {
                          setLocationError(
                            `OfficeX is currently live only in Delhi NCR, Noida, Gurgaon, and Faridabad. Selected location is in ${res.city}${res.pincode ? ` (PIN ${res.pincode})` : ""}.`
                          );
                          setFormData((prev) => ({
                            ...prev,
                            fullAddress: res.fullAddress || res.streetAddress,
                            locality: res.microMarket || prev.locality,
                            pincode: res.pincode || "",
                            latitude: res.latitude,
                            longitude: res.longitude,
                          }));
                          return;
                        }
                        const nextCity = mappedCity || formData.city;
                        const nextPin = res.pincode || formData.pincode;
                        const pinCheck = nextPin ? validateLaunchCityPincode(nextCity, nextPin) : { valid: true };
                        setLocationError(pinCheck.valid ? null : pinCheck.error || null);
                        setFormData((prev) => ({
                          ...prev,
                          fullAddress: res.fullAddress || res.streetAddress,
                          locality: res.microMarket || prev.locality,
                          city: nextCity,
                          pincode: res.pincode || prev.pincode,
                          latitude: res.latitude,
                          longitude: res.longitude,
                        }));
                      }}
                    />
                    {formData.latitude !== null && formData.longitude !== null && !locationError && (
                      <p className="text-[11px] font-bold text-emerald-700 flex items-center gap-1">
                        <MapPin size={12} /> GPS Pinned: {formData.latitude.toFixed(5)}, {formData.longitude.toFixed(5)}
                      </p>
                    )}
                    {locationError && (
                      <p className="text-[11px] font-bold text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-3 py-1.5">
                        {locationError}
                      </p>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1.5">City *</label>
                      <select
                        value={formData.city}
                        onChange={(e) => {
                          const nextCity = e.target.value;
                          setFormData((prev) => ({ ...prev, city: nextCity }));
                          if (formData.pincode.length === 6) {
                            const check = validateLaunchCityPincode(nextCity, formData.pincode);
                            setLocationError(check.valid ? null : check.error || null);
                          }
                        }}
                        className="w-full p-3 rounded-xl border border-gray-200 bg-slate-50/50 font-medium focus:ring-2 focus:ring-[#0F8B7D] focus:outline-none"
                      >
                        <option value="Delhi NCR">Delhi NCR</option>
                        <option value="Gurgaon">Gurgaon (Gurugram)</option>
                        <option value="Noida">Noida</option>
                        <option value="Faridabad">Faridabad</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1.5">Area / Locality *</label>
                      <input
                        type="text"
                        required
                        placeholder="e.g. Sector 62 / Cyber City"
                        value={formData.locality}
                        onChange={(e) => setFormData({ ...formData, locality: e.target.value })}
                        className="w-full p-3 rounded-xl border border-gray-200 bg-slate-50/50 font-medium focus:ring-2 focus:ring-[#0F8B7D] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1.5">Pincode *</label>
                      <input
                        type="text"
                        required
                        maxLength={6}
                        placeholder="201301"
                        value={formData.pincode}
                        onChange={(e) => {
                          const pin = e.target.value.replace(/\D/g, "").slice(0, 6);
                          setFormData((prev) => ({ ...prev, pincode: pin }));
                          if (pin.length === 6) {
                            const check = validateLaunchCityPincode(formData.city, pin);
                            setLocationError(check.valid ? null : check.error || null);
                          } else {
                            setLocationError(null);
                          }
                        }}
                        className={`w-full p-3 rounded-xl border font-medium focus:ring-2 focus:ring-[#0F8B7D] focus:outline-none ${locationError ? "border-rose-400 bg-rose-50/40" : "border-gray-200 bg-slate-50/50"}`}
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1.5">Complete Physical Address *</label>
                    <textarea
                      rows={2}
                      required
                      placeholder="e.g. 4th Floor, Apex Corporate Plaza, Sector 62, Noida"
                      value={formData.fullAddress}
                      onChange={(e) => setFormData({ ...formData, fullAddress: e.target.value })}
                      className="w-full p-3 rounded-xl border border-gray-200 bg-slate-50/50 font-medium focus:ring-2 focus:ring-[#0F8B7D] focus:outline-none"
                    />
                  </div>

                  {/* Additional Documented Specs (S02-02 / S01-03) */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1.5">Carpet Area (sq.ft.)</label>
                      <input
                        type="number"
                        placeholder="9500"
                        value={formData.carpetAreaSqft}
                        onChange={(e) => setFormData({ ...formData, carpetAreaSqft: e.target.value })}
                        className="w-full p-3 rounded-xl border border-gray-200 bg-slate-50/50 font-medium focus:ring-2 focus:ring-[#0F8B7D] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1.5">Floor / Total Floors</label>
                      <div className="flex gap-1.5 min-w-0">
                        <input
                          type="text"
                          placeholder="4th"
                          value={formData.floorNumber}
                          onChange={(e) => setFormData({ ...formData, floorNumber: e.target.value })}
                          className="flex-1 min-w-0 p-3 rounded-xl border border-gray-200 bg-slate-50/50 font-medium focus:ring-2 focus:ring-[#0F8B7D] focus:outline-none"
                        />
                        <input
                          type="number"
                          placeholder="12"
                          value={formData.totalFloors}
                          onChange={(e) => setFormData({ ...formData, totalFloors: e.target.value })}
                          className="flex-1 min-w-0 p-3 rounded-xl border border-gray-200 bg-slate-50/50 font-medium focus:ring-2 focus:ring-[#0F8B7D] focus:outline-none"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1.5">Power Backup (KVA)</label>
                      <input
                        type="number"
                        placeholder="500"
                        value={formData.powerBackupKva}
                        onChange={(e) => setFormData({ ...formData, powerBackupKva: e.target.value })}
                        className="w-full p-3 rounded-xl border border-gray-200 bg-slate-50/50 font-medium focus:ring-2 focus:ring-[#0F8B7D] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1.5">Parking Slots</label>
                      <input
                        type="number"
                        placeholder="20"
                        value={formData.parkingSlots}
                        onChange={(e) => setFormData({ ...formData, parkingSlots: e.target.value })}
                        className="w-full p-3 rounded-xl border border-gray-200 bg-slate-50/50 font-medium focus:ring-2 focus:ring-[#0F8B7D] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1.5">Nearest Metro Station</label>
                      <input
                        type="text"
                        placeholder="e.g. Noida Sector 62 Metro"
                        value={formData.nearestMetro}
                        onChange={(e) => setFormData({ ...formData, nearestMetro: e.target.value })}
                        className="w-full p-3 rounded-xl border border-gray-200 bg-slate-50/50 font-medium focus:ring-2 focus:ring-[#0F8B7D] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1.5">Distance from Metro</label>
                      <input
                        type="text"
                        placeholder="e.g. 400 m / 5 min walk"
                        value={formData.metroDistance}
                        onChange={(e) => setFormData({ ...formData, metroDistance: e.target.value })}
                        className="w-full p-3 rounded-xl border border-gray-200 bg-slate-50/50 font-medium focus:ring-2 focus:ring-[#0F8B7D] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1.5">Total Area (sq.ft.) {formData.vertical !== "virtual_office" && "*"}</label>
                      <input
                        type="number"
                        placeholder="12000"
                        value={formData.totalAreaSqft}
                        onChange={(e) => setFormData({ ...formData, totalAreaSqft: e.target.value })}
                        className="w-full p-3 rounded-xl border border-gray-200 bg-slate-50/50 font-medium focus:ring-2 focus:ring-[#0F8B7D] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1.5">Workstations / Seats {["coworking", "managed_office", "day_pass", "meeting_room"].includes(formData.vertical) && "*"}</label>
                      <input
                        type="number"
                        placeholder="120"
                        value={formData.totalSeats}
                        onChange={(e) => setFormData({ ...formData, totalSeats: e.target.value })}
                        className="w-full p-3 rounded-xl border border-gray-200 bg-slate-50/50 font-medium focus:ring-2 focus:ring-[#0F8B7D] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1.5">Furnishing Status *</label>
                      <select
                        value={formData.furnishingStatus}
                        onChange={(e) => setFormData({ ...formData, furnishingStatus: e.target.value })}
                        className="w-full p-3 rounded-xl border border-gray-200 bg-slate-50/50 font-medium focus:ring-2 focus:ring-[#0F8B7D] focus:outline-none"
                      >
                        <option value="Bare Shell">Bare Shell</option>
                        <option value="Warm Shell">Warm Shell</option>
                        <option value="Semi-Furnished">Semi-Furnished</option>
                        <option value="Fully Furnished">Fully Furnished / Plug &amp; Play</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1.5">Building Grade</label>
                      <select
                        value={formData.buildingGrade}
                        onChange={(e) => setFormData({ ...formData, buildingGrade: e.target.value })}
                        className="w-full p-3 rounded-xl border border-gray-200 bg-slate-50/50 font-medium focus:ring-2 focus:ring-[#0F8B7D] focus:outline-none"
                      >
                        <option value="Grade A">Grade A (Institutional)</option>
                        <option value="Grade A+">Grade A+ (Premium Tech Park)</option>
                        <option value="Grade B">Grade B</option>
                      </select>
                    </div>
                  </div>
                </div>

                <div className="flex justify-between pt-4">
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    className="px-5 py-2.5 rounded-xl border border-gray-200 hover:bg-gray-50 text-slate-700 font-bold text-xs flex items-center gap-1.5"
                  >
                    <ChevronLeft size={13} /> Back
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!formData.spaceName.trim() || !formData.locality.trim() || !formData.fullAddress.trim()) {
                        setLocationError("Please enter Building Name, Locality, and Complete Physical Address.");
                        return;
                      }
                      const pinCheck = validateLaunchCityPincode(formData.city, formData.pincode);
                      if (!pinCheck.valid) {
                        setLocationError(pinCheck.error || "Invalid city/pincode for active NCR launch markets.");
                        return;
                      }
                      const totalAreaNum = Number(formData.totalAreaSqft || 0);
                      const carpetAreaNum = Number(formData.carpetAreaSqft || 0);
                      const totalSeatsNum = Number(formData.totalSeats || 0);
                      if (formData.vertical !== "virtual_office" && (!Number.isFinite(totalAreaNum) || totalAreaNum <= 0)) {
                        setLocationError("Please enter a valid Total Area (sq.ft.) greater than 0.");
                        return;
                      }
                      if (carpetAreaNum > 0 && totalAreaNum > 0 && carpetAreaNum > totalAreaNum) {
                        setLocationError("Carpet Area cannot be greater than Total Area (sq.ft.).");
                        return;
                      }
                      if (["coworking", "managed_office", "day_pass", "meeting_room"].includes(formData.vertical) && (!Number.isFinite(totalSeatsNum) || totalSeatsNum <= 0)) {
                        setLocationError("Please enter a valid Workstations / Seats count greater than 0.");
                        return;
                      }
                      setLocationError(null);
                      setStep(3);
                    }}
                    className="px-6 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white font-bold text-xs flex items-center gap-1.5 shadow-sm"
                  >
                    Next: Pricing &amp; Amenities <ArrowRight size={13} />
                  </button>
                </div>
              </div>
            )}

            {/* Step 3: Pricing & Amenities */}
            {step === 3 && (
              <div className="space-y-5 animate-in fade-in duration-150">
                <div>
                  <h3 className="text-base font-bold text-slate-900">Commercial Pricing &amp; Campus Amenities</h3>
                  <p className="text-xs text-slate-500">Define your monthly seat pricing plans and available facilities.</p>
                </div>

                <div className="space-y-5 text-xs">
                  {/* Dynamic Pricing Inputs Matched to Space Type */}
                  {["commercial", "full_building", "retail", "warehouse"].includes(formData.vertical) ? (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div className="p-3.5 rounded-2xl bg-teal-50/60 border border-teal-100/80">
                        <label className="block font-extrabold text-teal-900 mb-1">Asking Rent (₹ / sq.ft. / mo) *</label>
                        <input
                          type="number"
                          placeholder="85"
                          value={formData.rentPerSqft}
                          onChange={(e) => setFormData({ ...formData, rentPerSqft: e.target.value })}
                          className="w-full p-2.5 rounded-lg border border-teal-200 bg-white font-bold text-teal-800 text-sm focus:outline-none"
                        />
                        {Number(formData.totalAreaSqft) > 0 && Number(formData.rentPerSqft) > 0 && (
                          <span className="block text-[10px] text-teal-700 mt-1 font-semibold">
                            Est. Monthly: ₹{(Number(formData.totalAreaSqft) * Number(formData.rentPerSqft)).toLocaleString("en-IN")}
                          </span>
                        )}
                      </div>
                      <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                        <label className="block font-bold text-slate-800 mb-1">Security Deposit (Months)</label>
                        <input
                          type="number"
                          placeholder="3"
                          value={formData.depositMonths}
                          onChange={(e) => setFormData({ ...formData, depositMonths: e.target.value })}
                          className="w-full p-2.5 rounded-lg border border-slate-200 bg-white font-bold text-slate-800 text-sm focus:outline-none"
                        />
                      </div>
                      <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                        <label className="block font-bold text-slate-800 mb-1">Lock-in Period (Months)</label>
                        <input
                          type="number"
                          placeholder="12"
                          value={formData.lockInMonths}
                          onChange={(e) => setFormData({ ...formData, lockInMonths: e.target.value })}
                          className="w-full p-2.5 rounded-lg border border-slate-200 bg-white font-bold text-slate-800 text-sm focus:outline-none"
                        />
                      </div>
                    </div>
                  ) : formData.vertical === "managed_office" ? (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div className="p-3.5 rounded-2xl bg-teal-50/60 border border-teal-100/80">
                        <label className="block font-extrabold text-teal-900 mb-1">Price per Seat (₹ / mo) *</label>
                        <input
                          type="number"
                          placeholder="12000"
                          value={formData.managedOfficeMonthly}
                          onChange={(e) => setFormData({ ...formData, managedOfficeMonthly: e.target.value })}
                          className="w-full p-2.5 rounded-lg border border-teal-200 bg-white font-bold text-teal-800 text-sm focus:outline-none"
                        />
                      </div>
                      <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                        <label className="block font-bold text-slate-800 mb-1">Security Deposit (Months)</label>
                        <input
                          type="number"
                          placeholder="3"
                          value={formData.depositMonths}
                          onChange={(e) => setFormData({ ...formData, depositMonths: e.target.value })}
                          className="w-full p-2.5 rounded-lg border border-slate-200 bg-white font-bold text-slate-800 text-sm focus:outline-none"
                        />
                      </div>
                      <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                        <label className="block font-bold text-slate-800 mb-1">Lock-in Period (Months)</label>
                        <input
                          type="number"
                          placeholder="12"
                          value={formData.lockInMonths}
                          onChange={(e) => setFormData({ ...formData, lockInMonths: e.target.value })}
                          className="w-full p-2.5 rounded-lg border border-slate-200 bg-white font-bold text-slate-800 text-sm focus:outline-none"
                        />
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        <div className="p-3.5 rounded-2xl bg-teal-50/60 border border-teal-100/80">
                          <label className="block font-extrabold text-teal-900 mb-1">Dedicated Desk (₹/mo)</label>
                          <input
                            type="number"
                            placeholder="8500"
                            value={formData.dedicatedDeskMonthly}
                            onChange={(e) => setFormData({ ...formData, dedicatedDeskMonthly: e.target.value })}
                            className="w-full p-2.5 rounded-lg border border-teal-200 bg-white font-bold text-teal-800 text-sm focus:outline-none"
                          />
                        </div>
                        <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                          <label className="block font-bold text-slate-800 mb-1">Private Cabin (₹/seat/mo)</label>
                          <input
                            type="number"
                            placeholder="12500"
                            value={formData.privateCabinMonthly}
                            onChange={(e) => setFormData({ ...formData, privateCabinMonthly: e.target.value })}
                            className="w-full p-2.5 rounded-lg border border-slate-200 bg-white font-bold text-slate-800 text-sm focus:outline-none"
                          />
                        </div>
                        <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                          <label className="block font-bold text-slate-800 mb-1">Hot Desk (₹/mo)</label>
                          <input
                            type="number"
                            placeholder="6500"
                            value={formData.hotDeskMonthly}
                            onChange={(e) => setFormData({ ...formData, hotDeskMonthly: e.target.value })}
                            className="w-full p-2.5 rounded-lg border border-slate-200 bg-white font-bold text-slate-800 text-sm focus:outline-none"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                        <div>
                          <label className="block font-bold text-slate-700 mb-1.5">Virtual Office (₹/mo)</label>
                          <input
                            type="number"
                            placeholder="1200"
                            value={formData.virtualOfficeMonthly}
                            onChange={(e) => setFormData({ ...formData, virtualOfficeMonthly: e.target.value })}
                            className="w-full p-3 rounded-xl border border-gray-200 bg-slate-50/50 font-medium focus:ring-2 focus:ring-[#0F8B7D] focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block font-bold text-slate-700 mb-1.5">Meeting Room (₹/hr)</label>
                          <input
                            type="number"
                            placeholder="750"
                            value={formData.meetingRoomHourly}
                            onChange={(e) => setFormData({ ...formData, meetingRoomHourly: e.target.value })}
                            className="w-full p-3 rounded-xl border border-gray-200 bg-slate-50/50 font-medium focus:ring-2 focus:ring-[#0F8B7D] focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block font-bold text-slate-700 mb-1.5">Day Pass (₹/day)</label>
                          <input
                            type="number"
                            placeholder="499"
                            value={formData.dayPassPrice}
                            onChange={(e) => setFormData({ ...formData, dayPassPrice: e.target.value })}
                            className="w-full p-3 rounded-xl border border-gray-200 bg-slate-50/50 font-medium focus:ring-2 focus:ring-[#0F8B7D] focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block font-bold text-slate-700 mb-1.5">Deposit (Months)</label>
                          <input
                            type="number"
                            placeholder="2"
                            value={formData.depositMonths}
                            onChange={(e) => setFormData({ ...formData, depositMonths: e.target.value })}
                            className="w-full p-3 rounded-xl border border-gray-200 bg-slate-50/50 font-medium focus:ring-2 focus:ring-[#0F8B7D] focus:outline-none"
                          />
                        </div>
                      </div>
                    </>
                  )}

                  {/* Additional Commercial & Statutory Terms (S01-03 / S02-02) */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1.5">Maintenance / CAM (₹/sq.ft./mo)</label>
                      <input
                        type="number"
                        placeholder="14"
                        value={formData.camPerSqft}
                        onChange={(e) => setFormData({ ...formData, camPerSqft: e.target.value })}
                        className="w-full p-3 rounded-xl border border-gray-200 bg-slate-50/50 font-medium focus:ring-2 focus:ring-[#0F8B7D] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1.5">Annual Escalation (%)</label>
                      <input
                        type="number"
                        min={0}
                        max={25}
                        placeholder="5"
                        value={formData.escalationPct}
                        onChange={(e) => setFormData({ ...formData, escalationPct: e.target.value })}
                        className="w-full p-3 rounded-xl border border-gray-200 bg-slate-50/50 font-medium focus:ring-2 focus:ring-[#0F8B7D] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1.5">Available From</label>
                      <input
                        type="date"
                        value={formData.availableFrom}
                        onChange={(e) => setFormData({ ...formData, availableFrom: e.target.value })}
                        className="w-full p-3 rounded-xl border border-gray-200 bg-slate-50/50 font-medium focus:ring-2 focus:ring-[#0F8B7D] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-4 p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                    <label className="flex items-center gap-2 font-bold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formData.ocAvailable}
                        onChange={(e) => setFormData({ ...formData, ocAvailable: e.target.checked })}
                        className="w-4 h-4 accent-[#0F8B7D]"
                      />
                      Occupancy Certificate (OC) Available
                    </label>
                    <label className="flex items-center gap-2 font-bold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formData.fireNocAvailable}
                        onChange={(e) => setFormData({ ...formData, fireNocAvailable: e.target.checked })}
                        className="w-4 h-4 accent-[#0F8B7D]"
                      />
                      Fire NOC Available
                    </label>
                    <label className="flex items-start gap-2 font-bold text-slate-800 cursor-pointer w-full pt-2 border-t border-slate-200">
                      <input
                        type="checkbox"
                        checked={formData.allowBrokers}
                        onChange={(e) => setFormData({ ...formData, allowBrokers: e.target.checked })}
                        className="w-4 h-4 accent-[#0F8B7D] mt-0.5"
                      />
                      <span>
                        Allow Verified Brokers to bring clients to this property
                        <span className="block text-[11px] font-medium text-slate-500">
                          {formData.allowBrokers
                            ? "Checked: Approved OfficeX brokers can pitch this space & earn agreed brokerage."
                            : "Direct Only (0% brokerage): Brokers are blocked from pitching this space; leads come straight to you."}
                        </span>
                      </span>
                    </label>
                  </div>

                  {/* Amenities Checklist */}
                  <div>
                    <label className="block font-bold text-slate-900 mb-2">Campus Amenities &amp; Inclusions</label>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {allAmenitiesOptions.map((item) => {
                        const checked = formData.amenities.includes(item);
                        return (
                          <button
                            type="button"
                            key={item}
                            onClick={() => toggleAmenity(item)}
                            className={`p-2.5 rounded-xl border text-left flex items-center gap-2 transition-all cursor-pointer ${
                              checked
                                ? "border-[#0F8B7D] bg-teal-50/60 text-[#0F8B7D] font-bold shadow-2xs"
                                : "border-gray-200 bg-white text-slate-600 hover:border-gray-300"
                            }`}
                          >
                            <div
                              className={`w-4 h-4 rounded flex items-center justify-center shrink-0 ${
                                checked ? "bg-[#0F8B7D] text-white" : "border border-gray-300"
                              }`}
                            >
                              {checked && <Check size={11} />}
                            </div>
                            <span className="truncate">{item}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className="flex justify-between pt-4">
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="px-5 py-2.5 rounded-xl border border-gray-200 hover:bg-gray-50 text-slate-700 font-bold text-xs flex items-center gap-1.5"
                  >
                    <ChevronLeft size={13} /> Back
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const v = formData.vertical;
                      const isComm = ["commercial", "full_building", "retail", "warehouse"].includes(v);
                      const hasPrice = isComm
                        ? Number(formData.rentPerSqft) > 0
                        : v === "managed_office"
                        ? Number(formData.managedOfficeMonthly) > 0
                        : v === "virtual_office"
                        ? Number(formData.virtualOfficeMonthly) > 0
                        : v === "meeting_room"
                        ? Number(formData.meetingRoomHourly) > 0
                        : v === "day_pass"
                        ? Number(formData.dayPassPrice) > 0
                        : Number(formData.dedicatedDeskMonthly) > 0 ||
                          Number(formData.hotDeskMonthly) > 0 ||
                          Number(formData.privateCabinMonthly) > 0;
                      if (!hasPrice) {
                        setErrorMsg("Please enter a valid price greater than 0 for your selected space type before continuing.");
                        return;
                      }
                      setErrorMsg(null);
                      setStep(4);
                    }}
                    className="px-6 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white font-bold text-xs flex items-center gap-1.5 shadow-sm cursor-pointer"
                  >
                    Next: Photos &amp; Media <ArrowRight size={13} />
                  </button>
                </div>
              </div>
            )}

            {/* Step 4: Photos & Visual Media */}
            {step === 4 && (
              <div className="space-y-6 animate-in fade-in duration-150">
                <div>
                  <h3 className="text-base font-bold text-slate-900">Workspace Photography &amp; Visuals</h3>
                  <p className="text-xs text-slate-500">Upload high-resolution photos of workstations, private cabins, meeting rooms, and reception.</p>
                </div>

                {/* Dropzone file picker */}
                <div className="border-2 border-dashed border-teal-200 rounded-3xl p-8 text-center hover:border-[#0F8B7D] transition-colors bg-teal-50/20">
                  <input
                    type="file"
                    id="photoFileInput"
                    multiple
                    accept="image/*"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                  <label htmlFor="photoFileInput" className="cursor-pointer flex flex-col items-center justify-center gap-2.5">
                    <div className="w-14 h-14 rounded-2xl bg-teal-50 text-[#0F8B7D] flex items-center justify-center shadow-xs border border-teal-100">
                      <Upload size={24} />
                    </div>
                    <div>
                      <span className="text-sm font-bold text-slate-900 block">Click to upload photos or drag and drop</span>
                      <span className="text-xs text-slate-400">PNG, JPG, WebP supported · High quality photos attract 4x more site visits</span>
                    </div>
                    <span className="mt-1 px-4 py-1.5 rounded-xl bg-[#0F8B7D] text-white text-xs font-bold shadow-xs">
                      Browse Files
                    </span>
                  </label>
                </div>

                {/* URL paste and Sample photos row */}
                <div className="flex flex-col sm:flex-row items-center gap-3">
                  <div className="flex-1 flex gap-2 w-full">
                    <input
                      type="url"
                      placeholder="Or paste an image URL..."
                      value={photoUrlInput}
                      onChange={(e) => setPhotoUrlInput(e.target.value)}
                      className="flex-1 p-2.5 rounded-xl border border-gray-200 text-xs bg-white focus:ring-2 focus:ring-[#0F8B7D] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleAddPhotoByUrl}
                      className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs cursor-pointer"
                    >
                      Add URL
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={handleLoadSamplePhotos}
                    className="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-teal-200 bg-teal-50/70 hover:bg-teal-100 text-[#0F8B7D] font-bold text-xs whitespace-nowrap cursor-pointer"
                  >
                    + Add High-Res Sample Photos
                  </button>
                </div>

                {/* Uploaded Photos Gallery Preview */}
                {formData.photos.length > 0 ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-800">Uploaded Photos ({formData.photos.length})</span>
                      <span className="text-[11px] text-slate-400">First image will be the Featured Cover photo</span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      {formData.photos.map((url, idx) => (
                        <div key={idx} className="relative group rounded-xl overflow-hidden border border-gray-200 aspect-video bg-slate-900 shadow-2xs">
                          <img
                            src={url}
                            alt={`Workspace ${idx + 1}`}
                            className="w-full h-full object-contain"
                          />
                          {idx === 0 ? (
                            <span className="absolute top-1.5 left-1.5 px-2 py-0.5 rounded bg-[#0F8B7D] text-white text-[9px] font-bold shadow-xs">
                              Cover Photo
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setAsCoverPhoto(idx)}
                              className="absolute bottom-1.5 left-1.5 px-2 py-0.5 rounded bg-black/70 hover:bg-[#0F8B7D] text-white text-[9px] font-bold cursor-pointer"
                            >
                              Make Cover
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => removePhoto(idx)}
                            className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-black/70 hover:bg-rose-600 text-white flex items-center justify-center transition-colors shadow-xs cursor-pointer"
                            title="Remove photo"
                          >
                            <X size={12} />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-500 text-center">
                    No custom photos added yet. If none are provided, OfficeX will apply curated high-res Grade-A workspace photography.
                  </div>
                )}

                {/* Ownership Proof / Sub-Lease Authorization NOC (Required for Admin Verification) */}
                <div className="rounded-2xl border border-amber-200 bg-amber-50/40 p-5 space-y-3 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                        <ShieldCheck size={15} className="text-[#0F8B7D]" />
                        {formData.operatorType === "commercial_landlord"
                          ? "Ownership Proof Verification (Required) *"
                          : "Landlord Sub-Lease Authorization / NOC (Required) *"}
                      </h4>
                      <p className="text-[11px] text-slate-600 mt-0.5">
                        {formData.operatorType === "commercial_landlord"
                          ? "Reviewed privately by OfficeX Admin before publishing (Sale Deed, Property Tax Receipt, or latest Utility Bill)."
                          : "Proves you are legally authorized to sub-lease or list this workspace (Head-Lease extract or Landlord NOC)."}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Document Type *</label>
                      <select
                        value={
                          formData.ownershipDoc?.docType ||
                          (formData.operatorType === "commercial_landlord" ? "ownership_deed" : "sublease_noc")
                        }
                        onChange={(e) => {
                          const docType = e.target.value as
                            | "ownership_deed"
                            | "property_tax"
                            | "utility_bill"
                            | "sublease_noc"
                            | "authorization_letter";
                          setFormData((prev) => ({
                            ...prev,
                            ownershipDoc: prev.ownershipDoc
                              ? { ...prev.ownershipDoc, docType }
                              : { docType, fileName: "", mimeType: "", dataUrl: "" },
                          }));
                        }}
                        className="w-full p-2.5 rounded-xl border border-gray-200 bg-white font-medium focus:ring-2 focus:ring-[#0F8B7D] focus:outline-none"
                      >
                        {formData.operatorType === "commercial_landlord" ? (
                          <>
                            <option value="ownership_deed">Sale Deed / Title Document</option>
                            <option value="property_tax">Property Tax Receipt</option>
                            <option value="utility_bill">Latest Electricity / Utility Bill</option>
                          </>
                        ) : (
                          <>
                            <option value="sublease_noc">Landlord Sub-Lease NOC</option>
                            <option value="authorization_letter">Operator Authorization Letter</option>
                            <option value="ownership_deed">Head-Lease / Title Extract</option>
                          </>
                        )}
                      </select>
                    </div>

                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Upload PDF / Image (Max 2 MB) *</label>
                      <label className="flex items-center justify-center gap-2 p-2.5 rounded-xl border border-dashed border-[#0F8B7D]/60 bg-white hover:bg-teal-50/40 cursor-pointer font-bold text-[#0F8B7D]">
                        <Upload size={14} />
                        <span className="truncate">
                          {formData.ownershipDoc?.fileName || "Choose Proof Document"}
                        </span>
                        <input
                          type="file"
                          accept=".pdf,image/png,image/jpeg,image/webp"
                          onChange={handleOwnershipDocUpload}
                          className="hidden"
                        />
                      </label>
                    </div>
                  </div>

                  {formData.ownershipDoc?.dataUrl && (
                    <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-[11px]">
                      <span className="font-bold truncate">✓ Attached: {formData.ownershipDoc.fileName}</span>
                      <button
                        type="button"
                        onClick={() => setFormData((prev) => ({ ...prev, ownershipDoc: null }))}
                        className="text-rose-600 font-bold hover:underline ml-2 shrink-0 cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                  )}

                  {docErrorMsg && (
                    <p className="text-[11px] font-bold text-rose-600">{docErrorMsg}</p>
                  )}
                </div>

                <div className="flex justify-between pt-4">
                  <button
                    type="button"
                    onClick={() => setStep(3)}
                    className="px-5 py-2.5 rounded-xl border border-gray-200 hover:bg-gray-50 text-slate-700 font-bold text-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <ChevronLeft size={13} /> Back
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!formData.ownershipDoc?.dataUrl) {
                        setDocErrorMsg(
                          formData.operatorType === "commercial_landlord"
                            ? "Upload Ownership Proof before continuing."
                            : "Upload Landlord Sub-Lease NOC / Authorization before continuing."
                        );
                        return;
                      }
                      setDocErrorMsg(null);
                      setStep(5);
                    }}
                    className="px-6 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white font-bold text-xs flex items-center gap-1.5 shadow-sm cursor-pointer"
                  >
                    Next: Review &amp; Submit <ArrowRight size={13} />
                  </button>
                </div>
              </div>
            )}

            {/* Step 5: Review & Submit */}
            {step === 5 && (
              <form onSubmit={handleSubmit} className="space-y-6 animate-in fade-in duration-150">
                <div>
                  <h3 className="text-base font-bold text-slate-900">Review Workspace Listing Application</h3>
                  <p className="text-xs text-slate-500">Confirm all details before submitting for marketplace publication.</p>
                </div>

                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3 text-xs">
                  <div className="grid grid-cols-2 gap-2 border-b border-slate-200 pb-2">
                    <div>
                      <span className="text-slate-400 block font-semibold">Workspace Name</span>
                      <span className="font-bold text-slate-900">{formData.spaceName || formData.brandName}</span>
                    </div>
                    <div>
                      <span className="text-slate-400 block font-semibold">Owner / Host</span>
                      <span className="font-bold text-slate-900">{formData.brandName || formData.contactName}</span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 border-b border-slate-200 pb-2">
                    <div>
                      <span className="text-slate-400 block font-semibold">Location</span>
                      <span className="font-bold text-slate-900">
                        {formData.locality}, {formData.city}{formData.pincode ? ` (${formData.pincode})` : ""}
                      </span>
                      {formData.latitude !== null && formData.longitude !== null && (
                        <span className="block text-[10px] text-emerald-700 font-semibold">
                          GPS: {formData.latitude.toFixed(4)}, {formData.longitude.toFixed(4)}
                        </span>
                      )}
                    </div>
                    <div>
                      <span className="text-slate-400 block font-semibold">Space Type &amp; Furnishing</span>
                      <span className="font-bold text-slate-900 capitalize">
                        {formData.vertical.replace(/_/g, " ")} · {formData.furnishingStatus}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block font-semibold">Asking Price</span>
                      <span className="font-bold text-[#0F8B7D]">
                        {["commercial", "full_building", "retail", "warehouse"].includes(formData.vertical)
                          ? `₹${Number(formData.rentPerSqft || 0).toLocaleString("en-IN")} / sq.ft. / mo`
                          : formData.vertical === "managed_office"
                          ? `₹${Number(formData.managedOfficeMonthly || 0).toLocaleString("en-IN")} / seat / mo`
                          : formData.vertical === "virtual_office"
                          ? `₹${Number(formData.virtualOfficeMonthly || 0).toLocaleString("en-IN")} / mo`
                          : formData.vertical === "meeting_room"
                          ? `₹${Number(formData.meetingRoomHourly || 0).toLocaleString("en-IN")} / hr`
                          : formData.vertical === "day_pass"
                          ? `₹${Number(formData.dayPassPrice || 0).toLocaleString("en-IN")} / day`
                          : `₹${Number(formData.dedicatedDeskMonthly || 0).toLocaleString("en-IN")} / desk / mo`}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 border-b border-slate-200 pb-2 text-[11px]">
                    <div>
                      <span className="text-slate-400 block font-semibold">Area / Floor</span>
                      <span className="font-bold text-slate-900">
                        {formData.totalAreaSqft || "—"} sq.ft.
                        {formData.floorNumber ? ` · Floor ${formData.floorNumber}${formData.totalFloors ? `/${formData.totalFloors}` : ""}` : ""}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block font-semibold">CAM / Escalation</span>
                      <span className="font-bold text-slate-900">
                        {formData.camPerSqft ? `₹${formData.camPerSqft}/sq.ft.` : "—"} · {formData.escalationPct || "0"}%/yr
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block font-semibold">Power / Parking</span>
                      <span className="font-bold text-slate-900">
                        {formData.powerBackupKva ? `${formData.powerBackupKva} KVA` : "—"} · {formData.parkingSlots || "0"} Slots
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block font-semibold">Statutory</span>
                      <span className="font-bold text-slate-900">
                        {formData.ocAvailable ? "OC ✓" : "OC —"} · {formData.fireNocAvailable ? "Fire NOC ✓" : "Fire NOC —"}
                      </span>
                    </div>
                  </div>

                  {formData.photos.length > 0 && (
                    <div className="border-b border-slate-200 pb-2">
                      <span className="text-slate-400 block font-semibold mb-1">Attached Photos ({formData.photos.length})</span>
                      <div className="flex gap-2 overflow-x-auto pb-1">
                        {formData.photos.slice(0, 6).map((img, i) => (
                          <div key={i} className="w-16 h-12 rounded-lg overflow-hidden border border-slate-200 shrink-0 bg-slate-200">
                            <img src={img} alt="thumb" className="w-full h-full object-cover" />
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {formData.ownershipDoc?.dataUrl && (
                    <div className="border-b border-slate-200 pb-2 flex items-center justify-between">
                      <div>
                        <span className="text-slate-400 block font-semibold">Verification Document</span>
                        <span className="font-bold text-emerald-700">
                          ✓ {formData.ownershipDoc.fileName} ({formData.ownershipDoc.docType.replace(/_/g, " ")})
                        </span>
                      </div>
                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                        Private · Admin Only
                      </span>
                    </div>
                  )}

                  <div>
                    <span className="text-slate-400 block font-semibold mb-1">Amenities ({formData.amenities.length})</span>
                    <div className="flex flex-wrap gap-1.5">
                      {formData.amenities.map((a) => (
                        <span key={a} className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-slate-700 text-[10px] font-semibold">
                          {a}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Agreement Checkbox */}
                <div className="flex items-start gap-2.5 text-xs text-slate-600 bg-teal-50/40 border border-teal-100 p-3.5 rounded-xl">
                  <input
                    type="checkbox"
                    required
                    id="partnerAgreement"
                    className="mt-0.5 rounded text-[#0F8B7D] focus:ring-[#0F8B7D]"
                  />
                  <label htmlFor="partnerAgreement" className="cursor-pointer">
                    I confirm that I am an authorized representative of <b>{formData.brandName || formData.spaceName || formData.contactName || "this property"}</b> and all stated details, address, and pricing are accurate. I accept the OfficeX Marketplace Partner Terms.
                  </label>
                </div>

                {errorMsg && (
                  <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
                    {errorMsg}
                  </div>
                )}

                <div className="flex justify-between pt-4">
                  <button
                    type="button"
                    onClick={() => setStep(4)}
                    className="px-5 py-2.5 rounded-xl border border-gray-200 hover:bg-gray-50 text-slate-700 font-bold text-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <ChevronLeft size={13} /> Back
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="px-7 py-3 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white font-extrabold text-xs flex items-center gap-2 shadow-md cursor-pointer disabled:opacity-50"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 size={14} className="animate-spin" /> Submitting Listing...
                      </>
                    ) : (
                      <>
                        <ShieldCheck size={14} /> Submit Workspace Listing
                      </>
                    )}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </main>

      <Footer />
    </div>
  );
}
