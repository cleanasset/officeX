"use client";

import React, { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import dynamic from "next/dynamic";
import { 
  MapPin, ShieldCheck, ChevronRight, ChevronLeft, Star, 
  Award, Sparkles, Calendar, FileText, CheckCircle, X, 
  Download, Zap, Wind, ArrowUpDown, Camera, Dumbbell, 
  ArrowLeftRight, Check, Compass, BatteryCharging, Leaf, Shield, Scale, Send,
  Navigation
} from "lucide-react";
import MarketingHeader from "@/components/marketing/MarketingHeader";
import { savePublicEnquiry, savePublicVisit } from "@/lib/leasingStore";

const RealGoogleMap = dynamic(() => import("@/components/RealGoogleMap"), {
  ssr: false,
  loading: () => (
    <div className="w-full h-80 bg-slate-100 rounded-2xl flex items-center justify-center text-xs font-semibold text-gray-400">
      Loading Google Map Location...
    </div>
  )
});

interface PropertyDetailsClientProps {
  property: any;
  units: any[];
  compliances: any[];
  similarProperties: any[];
  isSimilarFallback?: boolean;
  detailBasePath?: string;
}

export default function PropertyDetailsClient({
  property,
  units,
  compliances,
  similarProperties,
  isSimilarFallback,
  detailBasePath = "/public/property"
}: PropertyDetailsClientProps) {
  const gradeLabel = (() => {
    const raw = String(property?.grade || "").trim();
    if (!raw) return "Grade A";
    return /^grade\b/i.test(raw) ? raw : `Grade ${raw}`;
  })();
  const isSqftSpace =
    ["commercial", "commercial_office", "office", "full_building", "retail", "warehouse"].includes(
      String(property?.vertical || "").toLowerCase()
    ) ||
    String(property?.verticalLabel || "").toLowerCase().includes("commercial") ||
    String(property?.price || "").toLowerCase().includes("sq.ft");
  const [activeTab, setActiveTab] = useState<"specs" | "compliance" | "location">("specs");
  const [showProposalModal, setShowProposalModal] = useState(false);
  const [showVisitModal, setShowVisitModal] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [currentImageIdx, setCurrentImageIdx] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  // Proposal Form State
  const [proposalForm, setProposalForm] = useState({
    companyName: "",
    leasingType: "",
    seats: "",
    areaSqft: "",
    moveInDate: "Immediate",
    email: "",
    phone: ""
  });
  const [isSubmittingProposal, setIsSubmittingProposal] = useState(false);

  // Visit Form State
  const [visitForm, setVisitForm] = useState({
    visitorName: "",
    visitorEmail: "",
    visitorPhone: "",
    companyName: "",
    seats: "",
    areaSqft: "",
    purpose: ""
  });
  const [visitDate, setVisitDate] = useState("");
  const [visitTime, setVisitTime] = useState("10:00 AM - 11:00 AM");
  const [bookedSlots, setBookedSlots] = useState<string[]>([]);
  const [isSubmittingVisit, setIsSubmittingVisit] = useState(false);

  const VISIT_TIME_SLOTS = [
    "10:00 AM - 11:00 AM",
    "11:00 AM - 12:00 PM",
    "02:00 PM - 03:00 PM",
    "04:00 PM - 05:00 PM",
  ];

  React.useEffect(() => {
    if (!showVisitModal || !visitDate || !property?.id) {
      setBookedSlots([]);
      return;
    }
    let cancelled = false;
    fetch(`/api/marketplace/enquiries/availability?listingId=${encodeURIComponent(property.id)}&date=${encodeURIComponent(visitDate)}`)
      .then((r) => (r.ok ? r.json() : { bookedSlots: [] }))
      .then((d) => {
        if (cancelled) return;
        const taken = Array.isArray(d.bookedSlots) ? d.bookedSlots : [];
        setBookedSlots(taken);
        if (taken.includes(visitTime)) {
          const firstOpen = VISIT_TIME_SLOTS.find((s) => !taken.includes(s));
          if (firstOpen) setVisitTime(firstOpen);
        }
      })
      .catch(() => { if (!cancelled) setBookedSlots([]); });
    return () => { cancelled = true; };
  }, [showVisitModal, visitDate, property?.id]);

  // Instant Booking (Day Pass / Meeting Room / Virtual Office + Razorpay) State
  const [showBookingModal, setShowBookingModal] = useState(false);
  const [bookingForm, setBookingForm] = useState({
    bookingType: "day_pass" as "day_pass" | "meeting_room" | "virtual_office",
    seekerName: "",
    seekerEmail: "",
    seekerPhone: "",
    companyName: "",
    bookingDate: new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0],
    startTime: "10:00",
    endTime: "18:00",
    quantity: 1
  });
  const [isBookingSubmitting, setIsBookingSubmitting] = useState(false);
  const [confirmedPass, setConfirmedPass] = useState<{
    bookingCode: string;
    passCode: string;
    passUrl: string;
    totalInr: number;
  } | null>(null);

  React.useEffect(() => {
    if (typeof window !== "undefined" && window.location.search.includes("book=1")) {
      setShowBookingModal(true);
    }
  }, []);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  };

  const handleProposalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!proposalForm.companyName.trim() || !proposalForm.email.trim() || !proposalForm.phone.trim()) {
      showToast("Please fill in name/company, email, and phone number.");
      return;
    }
    if (!proposalForm.leasingType) {
      showToast("Please select how you want to lease this property.");
      return;
    }
    setIsSubmittingProposal(true);

    try {
      // 1. Post to Marketplace Enquiries DB
      const res = await fetch("/api/marketplace/enquiries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          listingId: property.id,
          listingSlug: property.slug,
          listingName: property.name || property.title,
          seekerName: proposalForm.companyName,
          seekerEmail: proposalForm.email,
          seekerPhone: proposalForm.phone,
          companyName: proposalForm.companyName,
          seatsRequired: !isSqftSpace && Number(proposalForm.seats) > 0 ? Number(proposalForm.seats) : null,
          notes: [
            `Leasing Type: ${proposalForm.leasingType}`,
            isSqftSpace && proposalForm.areaSqft.trim() ? `Required area: ${proposalForm.areaSqft.trim()} sq.ft.` : "",
          ].filter(Boolean).join(" · "),
          moveInDate: proposalForm.moveInDate,
          budget: property.baseRentPsf ? `₹${property.baseRentPsf}/sq.ft.` : undefined,
          city: property.city,
          vertical: property.vertical || "commercial",
          isSiteVisit: false
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || "Unable to submit proposal request.");
        return;
      }

      // 2. Save to local leasing store for backward compatibility
      savePublicEnquiry({
        companyName: proposalForm.companyName,
        contactName: proposalForm.companyName,
        email: proposalForm.email,
        phone: proposalForm.phone,
        propertyTitle: property.name || property.title || "Commercial Property",
        buildingName: property.name || "Commercial Building",
        seats: proposalForm.seats,
        moveInDate: proposalForm.moveInDate,
        budget: property.baseRentPsf ? `₹${property.baseRentPsf}/sq.ft.` : "Commercial Market Budget"
      });

      showToast(`Formal leasing proposal generated for ${proposalForm.companyName}! Added to Marketplace Leads.`);
      setProposalForm({ companyName: "", leasingType: "", seats: "", areaSqft: "", moveInDate: "Immediate", email: "", phone: "" });
      setShowProposalModal(false);
    } catch (err) {
      console.error("Proposal submit error:", err);
      showToast("Network error submitting proposal request.");
    } finally {
      setIsSubmittingProposal(false);
    }
  };

  const handleVisitSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!visitDate || !visitForm.visitorName.trim() || !visitForm.visitorPhone.trim() || !visitForm.visitorEmail.trim()) {
      showToast("Please enter visitor name, email, phone, and preferred visit date.");
      return;
    }
    setIsSubmittingVisit(true);

    try {
      const res = await fetch("/api/marketplace/enquiries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          listingId: property.id,
          listingSlug: property.slug,
          listingName: property.name || property.title,
          seekerName: visitForm.visitorName.trim(),
          seekerEmail: visitForm.visitorEmail.trim(),
          seekerPhone: visitForm.visitorPhone.trim(),
          companyName: visitForm.companyName.trim() || visitForm.visitorName.trim(),
          seatsRequired: !isSqftSpace && Number(visitForm.seats) > 0 ? Number(visitForm.seats) : null,
          notes: [
            visitForm.purpose ? `Purpose: ${visitForm.purpose}` : "",
            isSqftSpace && visitForm.areaSqft.trim() ? `Required area: ${visitForm.areaSqft.trim()} sq.ft.` : "",
          ].filter(Boolean).join(" · ") || undefined,
          city: property.city,
          isSiteVisit: true,
          visitDate: visitDate,
          visitTime: visitTime
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || "Failed to schedule site visit.");
        return;
      }

      savePublicVisit({
        companyName: visitForm.companyName || visitForm.visitorName,
        propertyTitle: property.name || property.title || "Commercial Workspace",
        date: visitDate,
        time: visitTime,
        email: visitForm.visitorEmail,
        phone: visitForm.visitorPhone
      });

      showToast(`Visit request sent for ${visitDate} (${visitTime}). Pending owner confirmation!`);
      setVisitForm({ visitorName: "", visitorEmail: "", visitorPhone: "", companyName: "", seats: "", areaSqft: "", purpose: "" });
      setShowVisitModal(false);
    } catch (err) {
      console.error("Visit submit error:", err);
      showToast("Network error scheduling site visit.");
    } finally {
      setIsSubmittingVisit(false);
    }
  };

  const loadRazorpayScript = (): Promise<boolean> => {
    return new Promise((resolve) => {
      if (typeof window !== "undefined" && (window as any).Razorpay) {
        resolve(true);
        return;
      }
      const script = document.createElement("script");
      script.src = "https://checkout.razorpay.com/v1/checkout.js";
      script.onload = () => resolve(true);
      script.onerror = () => resolve(false);
      document.body.appendChild(script);
    });
  };

  const handleInstantBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bookingForm.seekerName.trim() || !bookingForm.seekerEmail.trim() || !bookingForm.seekerPhone.trim() || !bookingForm.bookingDate) {
      showToast("Please complete name, email, phone, and booking date.");
      return;
    }
    setIsBookingSubmitting(true);
    try {
      const createRes = await fetch("/api/marketplace/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          listingId: property.id,
          listingSlug: property.slug,
          listingName: property.name || property.title,
          ...bookingForm,
        }),
      });
      const createData = await createRes.json().catch(() => ({}));
      if (!createRes.ok || !createData.razorpayOrder) {
        showToast(createData.error || "Unable to initiate Razorpay booking order.");
        setIsBookingSubmitting(false);
        return;
      }

      const loaded = await loadRazorpayScript();
      if (!loaded || !(window as any).Razorpay) {
        showToast("Razorpay checkout failed to load. Please check connectivity.");
        setIsBookingSubmitting(false);
        return;
      }

      const rzp = new (window as any).Razorpay({
        key: createData.razorpayOrder.keyId,
        amount: createData.razorpayOrder.amount,
        currency: createData.razorpayOrder.currency,
        name: "OfficeX Marketplace",
        description: `${bookingForm.bookingType.replace("_", " ").toUpperCase()} - ${property.name || property.title}`,
        order_id: createData.razorpayOrder.id,
        prefill: {
          name: bookingForm.seekerName,
          email: bookingForm.seekerEmail,
          contact: bookingForm.seekerPhone,
        },
        theme: { color: "#0F8B7D" },
        modal: {
          ondismiss: () => setIsBookingSubmitting(false),
        },
        handler: async (response: any) => {
          try {
            const verifyRes = await fetch("/api/marketplace/bookings/verify", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                bookingId: createData.booking.id,
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
              }),
            });
            const verifyData = await verifyRes.json().catch(() => ({}));
            if (verifyRes.ok && verifyData.success) {
              setConfirmedPass({
                bookingCode: verifyData.booking.bookingCode,
                passCode: verifyData.passCode,
                passUrl: verifyData.passUrl,
                totalInr: Number(verifyData.booking.totalInr || 0),
              });
              showToast("Payment verified! Workspace Pass generated.");
            } else {
              showToast(verifyData.error || "Payment verification failed.");
            }
          } catch {
            showToast("Failed to verify payment.");
          } finally {
            setIsBookingSubmitting(false);
          }
        },
      });
      rzp.open();
    } catch (err) {
      console.error("Instant booking error:", err);
      showToast("Booking checkout failed.");
      setIsBookingSubmitting(false);
    }
  };

  const downloadPropertyPack = () => {
    const cityStr = property.city || "Delhi NCR";
    const specs = property.specs || property.pricingPlans?.specs || {};
    const plans = property.pricingPlans || {};
    const lines = [
      "===============================================================",
      "OFFICEX VERIFIED PROPERTY SPECIFICATION PACK",
      "===============================================================",
      "",
      "PROPERTY DETAILS:",
      `Building Name: ${property.name || property.title || "Commercial Property"}`,
      `Address: ${property.address || property.location || cityStr}`,
      `Category: ${property.verticalLabel || property.furnishing || "Commercial"}`,
      `Grade: ${gradeLabel}`,
      property.totalArea ? `Total Area: ${Number(property.totalArea).toLocaleString("en-IN")} sq.ft.` : null,
      specs.carpetAreaSqft ? `Carpet Area: ${Number(specs.carpetAreaSqft).toLocaleString("en-IN")} sq.ft.` : null,
      property.totalSeats ? `Capacity / Seats: ${Number(property.totalSeats).toLocaleString("en-IN")} seats` : null,
      specs.floorNumber ? `Floor: ${specs.floorNumber}${specs.totalFloors ? ` of ${specs.totalFloors}` : ""}` : null,
      property.furnishing ? `Furnishing: ${property.furnishing}` : null,
      "",
      "COMMERCIAL TERMS (AS SUBMITTED BY OWNER):",
      `Quoted Rate: ${property.price || "On Request"}`,
      specs.camPerSqft ? `Maintenance / CAM: ₹${specs.camPerSqft} / sq.ft. / mo` : null,
      specs.escalationPct != null ? `Annual Escalation: ${specs.escalationPct}%` : null,
      `Security Deposit: ${plans.depositMonths ? `${plans.depositMonths} Months` : "Not specified"}`,
      `Lock-in Period: ${plans.lockInMonths ? `${plans.lockInMonths} Months` : "Not specified"}`,
      specs.availableFrom ? `Available From: ${specs.availableFrom}` : null,
      `Broker Policy: ${property.allowBrokers === false ? "Direct Only (No Brokers)" : "Verified Brokers Welcome"}`,
      "",
      "OWNER-DECLARED INFRASTRUCTURE & STATUTORY STATUS:",
      specs.powerBackupKva ? `Power Backup: ${specs.powerBackupKva} kVA` : null,
      specs.parkingSlots != null ? `Parking Slots: ${specs.parkingSlots}` : null,
      `Occupancy Certificate (OC): ${specs.ocAvailable ? "Declared Available" : "Not provided yet"}`,
      `Fire NOC: ${specs.fireNocAvailable ? "Declared Available" : "Not provided yet"}`,
      "",
      "===============================================================",
      "Generated via OFFICEX · https://www.officex.pro",
      "===============================================================",
    ].filter((x) => x !== null).join("\n");

    const blob = new Blob([lines], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `OFFICEX-Property-Pack-${(property.name || "Space").replace(/\s+/g, "_")}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    showToast("Downloaded verified OFFICEX Property Pack!");
  };

  return (
    <div className="min-h-screen bg-gray-50/50 font-sans pb-16">
      <MarketingHeader activePath="/marketplace" />

      {toast && (
        <div className="fixed bottom-6 right-6 z-50 bg-gray-900 text-white text-xs font-bold px-4 py-3 rounded-xl shadow-2xl flex items-center gap-2">
          <CheckCircle size={16} className="text-emerald-400" />
          <span>{toast}</span>
        </div>
      )}

      {/* Top Breadcrumb Header */}
      <div className="bg-white border-b border-gray-200 px-4 sm:px-8 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-gray-500">
        <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
          <Link href="/" className="hover:text-gray-900">Home</Link>
          <ChevronRight size={12} />
          <Link href="/marketplace/search" className="hover:text-gray-900">Commercial Spaces</Link>
          <ChevronRight size={12} />
          <Link href={`/marketplace/search?city=${encodeURIComponent(property.city || "Delhi")}`} className="hover:text-gray-900">{property.city || "Delhi"}</Link>
          <ChevronRight size={12} />
          <span className="font-bold text-gray-900 truncate max-w-[200px] sm:max-w-none">{property.name || "Commercial Property"}</span>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={downloadPropertyPack}
            className="w-full sm:w-auto justify-center px-3.5 py-1.5 rounded-lg border border-gray-200 font-bold text-gray-700 hover:bg-gray-50 flex items-center gap-1.5 text-xs"
          >
            <Download size={13} /> Download Property Pack
          </button>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
        {(() => {
          const imageList: string[] = Array.isArray(property.images) && property.images.length > 0
            ? property.images
            : [property.imageUrl || "/images/workspace_managed_suite.jpg"];
          const activeImg = imageList[currentImageIdx] || imageList[0];
          const plans = property.pricingPlans || {};
          const specs = property.specs || plans.specs || {};
          const isCommercialType =
            ["commercial", "commercial_office", "office", "full_building", "retail", "warehouse"].includes(
              String(property.vertical || "").toLowerCase()
            ) ||
            String(property.verticalLabel || "").toLowerCase().includes("commercial") ||
            String(property.price || "").toLowerCase().includes("sq.ft");
          const hasInstantBook =
            !isCommercialType &&
            Boolean(plans.dayPassPrice || plans.meetingRoomHourly || plans.virtualOfficeMonthly);
          const visiblePlans: Array<{ label: string; value: string; highlight?: boolean }> = [];
          if (isCommercialType) {
            if (plans.rentPerSqft) visiblePlans.push({ label: "Base Rent", value: `₹${Number(plans.rentPerSqft).toLocaleString("en-IN")}/sq.ft./mo`, highlight: true });
            if (specs.camPerSqft) visiblePlans.push({ label: "Maintenance / CAM", value: `₹${Number(specs.camPerSqft).toLocaleString("en-IN")}/sq.ft./mo` });
            if (specs.escalationPct != null) visiblePlans.push({ label: "Annual Escalation", value: `${specs.escalationPct}%` });
          } else {
            if (plans.dedicatedDeskMonthly) visiblePlans.push({ label: "Dedicated Desk", value: `₹${Number(plans.dedicatedDeskMonthly).toLocaleString("en-IN")}/seat/mo`, highlight: true });
            if (plans.privateCabinMonthly) visiblePlans.push({ label: "Private Cabin", value: `₹${Number(plans.privateCabinMonthly).toLocaleString("en-IN")}/seat/mo` });
            if (plans.hotDeskMonthly) visiblePlans.push({ label: "Hot Desk", value: `₹${Number(plans.hotDeskMonthly).toLocaleString("en-IN")}/mo` });
            if (plans.managedOfficeMonthly) visiblePlans.push({ label: "Managed Suite", value: `₹${Number(plans.managedOfficeMonthly).toLocaleString("en-IN")}/seat/mo` });
            if (plans.virtualOfficeMonthly) visiblePlans.push({ label: "Virtual Office", value: `₹${Number(plans.virtualOfficeMonthly).toLocaleString("en-IN")}/mo` });
            if (plans.dayPassPrice) visiblePlans.push({ label: "Day Pass", value: `₹${Number(plans.dayPassPrice).toLocaleString("en-IN")}/day` });
            if (plans.meetingRoomHourly) visiblePlans.push({ label: "Meeting Room", value: `₹${Number(plans.meetingRoomHourly).toLocaleString("en-IN")}/hr` });
            if (plans.rentPerSqft) visiblePlans.push({ label: "Warm Shell Rent", value: `₹${Number(plans.rentPerSqft).toLocaleString("en-IN")}/sq.ft./mo` });
          }

          return (
            <div className="grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-6 items-start">
              {/* LEFT COLUMN: Hero + Tabs + Content (NO wasted vertical gap!) */}
              <div className="space-y-5 min-w-0">
                {/* Hero Image Gallery (Full uncropped preview + click-to-zoom Lightbox) */}
                <div className="space-y-3">
                  <div
                    onClick={() => setLightboxOpen(true)}
                    className="h-[300px] sm:h-[430px] rounded-3xl overflow-hidden relative shadow-sm border border-gray-200 group bg-slate-900 cursor-zoom-in"
                  >
                    {/* Subtle blurred backdrop fills edges nicely for portrait/square images */}
                    <img
                      src={activeImg}
                      alt=""
                      aria-hidden="true"
                      className="absolute inset-0 w-full h-full object-cover blur-2xl scale-110 opacity-45"
                    />
                    <img
                      src={activeImg}
                      alt={property.name}
                      className="relative z-10 w-full h-full object-contain transition-opacity duration-300"
                      onError={(e) => { e.currentTarget.src = "/images/showcase_commercial_warmshell.jpg"; }}
                    />

                    {/* Badges (real values only — no fake 0.00 (12)!) */}
                    <div className="absolute top-4 left-4 z-20 flex gap-2 flex-wrap">
                      <span className="px-3 py-1 rounded-lg bg-white/95 backdrop-blur-md text-emerald-700 text-xs font-black shadow-sm flex items-center gap-1">
                        <ShieldCheck size={14} /> VERIFIED {gradeLabel.toUpperCase()}
                      </span>
                      {property.avgRating && Number(property.avgRating) > 0 && Number(property.totalReviews) > 0 && (
                        <span className="px-2.5 py-1 rounded-lg bg-amber-500 text-white text-xs font-black shadow-sm flex items-center gap-1">
                          <Star size={12} className="fill-white" /> {property.avgRating} ({property.totalReviews})
                        </span>
                      )}
                      <span className="px-3 py-1 rounded-lg bg-teal-600/90 backdrop-blur-md text-white text-xs font-black shadow-sm">
                        {property.verticalLabel || property.furnishing || "Commercial"}
                      </span>
                    </div>

                    <div className="absolute top-4 right-4 z-20 flex items-center gap-2">
                      {imageList.length > 1 && (
                        <div className="bg-black/60 backdrop-blur-md text-white text-xs font-bold px-3 py-1 rounded-full flex items-center gap-1.5 shadow-md">
                          <Camera size={13} />
                          <span>{currentImageIdx + 1} / {imageList.length}</span>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setLightboxOpen(true);
                        }}
                        className="bg-black/60 hover:bg-black/80 backdrop-blur-md text-white text-[11px] font-bold px-3 py-1 rounded-full shadow-md cursor-pointer"
                      >
                        Full View
                      </button>
                    </div>

                    {imageList.length > 1 && (
                      <>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setCurrentImageIdx((prev) => (prev === 0 ? imageList.length - 1 : prev - 1));
                          }}
                          className="absolute left-3 top-1/2 -translate-y-1/2 z-20 w-9 h-9 rounded-full bg-white/85 hover:bg-white text-slate-800 flex items-center justify-center shadow-lg transition cursor-pointer"
                          title="Previous Photo"
                        >
                          <ChevronLeft size={18} />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setCurrentImageIdx((prev) => (prev === imageList.length - 1 ? 0 : prev + 1));
                          }}
                          className="absolute right-3 top-1/2 -translate-y-1/2 z-20 w-9 h-9 rounded-full bg-white/85 hover:bg-white text-slate-800 flex items-center justify-center shadow-lg transition cursor-pointer"
                          title="Next Photo"
                        >
                          <ChevronRight size={18} />
                        </button>
                      </>
                    )}

                    <div className="absolute bottom-4 left-4 right-4 sm:right-auto z-20 bg-black/70 backdrop-blur-md text-white p-3.5 px-5 rounded-2xl">
                      <h1 className="text-xl sm:text-2xl font-black">{property.name || "Commercial Property"}</h1>
                      <p className="text-xs text-gray-200 flex items-center gap-1.5 mt-0.5">
                        <MapPin size={13} className="text-teal-400 shrink-0" /> {property.address || property.city || "Commercial Micro-Market"}
                      </p>
                    </div>
                  </div>

                  {/* Full-Screen Photo Lightbox */}
                  {lightboxOpen && (
                    <div
                      className="fixed inset-0 z-50 bg-black/90 backdrop-blur-sm flex flex-col items-center justify-center p-4"
                      onClick={() => setLightboxOpen(false)}
                    >
                      <div className="w-full max-w-5xl flex items-center justify-between text-white text-xs pb-3" onClick={(e) => e.stopPropagation()}>
                        <span className="font-bold truncate">{property.name} · Photo {currentImageIdx + 1} of {imageList.length}</span>
                        <button
                          type="button"
                          onClick={() => setLightboxOpen(false)}
                          className="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <X size={14} /> Close
                        </button>
                      </div>
                      <div className="relative w-full max-w-5xl flex-1 flex items-center justify-center min-h-0" onClick={(e) => e.stopPropagation()}>
                        {imageList.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setCurrentImageIdx((prev) => (prev === 0 ? imageList.length - 1 : prev - 1))}
                            className="absolute left-2 w-10 h-10 rounded-full bg-white/20 hover:bg-white/35 text-white flex items-center justify-center cursor-pointer"
                          >
                            <ChevronLeft size={22} />
                          </button>
                        )}
                        <img
                          src={activeImg}
                          alt={property.name}
                          className="max-h-[78vh] max-w-full object-contain rounded-xl shadow-2xl"
                        />
                        {imageList.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setCurrentImageIdx((prev) => (prev === imageList.length - 1 ? 0 : prev + 1))}
                            className="absolute right-2 w-10 h-10 rounded-full bg-white/20 hover:bg-white/35 text-white flex items-center justify-center cursor-pointer"
                          >
                            <ChevronRight size={22} />
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {imageList.length > 1 && (
                    <div className="flex gap-2.5 overflow-x-auto pb-1 scrollbar-none">
                      {imageList.map((url, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setCurrentImageIdx(idx)}
                          className={`relative w-20 h-14 sm:w-24 sm:h-16 rounded-xl overflow-hidden shrink-0 border-2 transition-all cursor-pointer ${
                            currentImageIdx === idx ? "border-[#0F8B7D] ring-2 ring-teal-200 shadow-md scale-105" : "border-gray-200 opacity-60 hover:opacity-100"
                          }`}
                        >
                          <img
                            src={url}
                            alt={`Thumbnail ${idx + 1}`}
                            className="w-full h-full object-cover"
                            onError={(e) => { e.currentTarget.src = "/images/showcase_commercial_warmshell.jpg"; }}
                          />
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Tabs Header */}
                <div className="bg-white rounded-2xl border border-gray-200 p-1.5 flex flex-col sm:flex-row gap-1.5 sm:gap-2 shadow-xs">
                  {[
                    { id: "specs", label: "Specifications & Amenities" },
                    { id: "compliance", label: "Compliance Status" },
                    { id: "location", label: "Location & Map" }
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      onClick={() => setActiveTab(tab.id as any)}
                      className={`flex-1 py-2.5 px-3 rounded-xl text-xs font-bold transition-all text-center cursor-pointer ${
                        activeTab === tab.id
                          ? "bg-[#0F8B7D] text-white shadow-xs"
                          : "text-gray-600 hover:text-gray-900"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {/* Tab 1: Real Owner-Entered Specifications & Amenities */}
                {activeTab === "specs" && (
                  <div className="bg-white rounded-3xl border border-gray-200 p-5 sm:p-7 shadow-sm space-y-6">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-base font-bold text-gray-900">Property Specifications</h2>
                      <span className="text-[11px] text-slate-500 font-medium">As submitted by owner / operator</span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                      <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-100 space-y-0.5">
                        <p className="text-[10px] font-bold text-slate-400 uppercase">Total Area</p>
                        <p className="font-bold text-slate-900">
                          {property.totalArea ? `${Number(property.totalArea).toLocaleString("en-IN")} sq.ft.` : "Not specified"}
                        </p>
                      </div>
                      <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-100 space-y-0.5">
                        <p className="text-[10px] font-bold text-slate-400 uppercase">Carpet Area</p>
                        <p className="font-bold text-slate-900">
                          {specs.carpetAreaSqft ? `${Number(specs.carpetAreaSqft).toLocaleString("en-IN")} sq.ft.` : "Not specified"}
                        </p>
                      </div>
                      <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-100 space-y-0.5">
                        <p className="text-[10px] font-bold text-slate-400 uppercase">Capacity / Seats</p>
                        <p className="font-bold text-slate-900">
                          {property.totalSeats ? `${Number(property.totalSeats).toLocaleString("en-IN")} seats` : "Not specified"}
                        </p>
                      </div>
                      <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-100 space-y-0.5">
                        <p className="text-[10px] font-bold text-slate-400 uppercase">Floor</p>
                        <p className="font-bold text-slate-900">
                          {specs.floorNumber
                            ? `${specs.floorNumber}${specs.totalFloors ? ` / ${specs.totalFloors} floors` : ""}`
                            : "Not specified"}
                        </p>
                      </div>
                      <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-100 space-y-0.5">
                        <p className="text-[10px] font-bold text-slate-400 uppercase">Furnishing</p>
                        <p className="font-bold text-slate-900">{property.furnishing || "Not specified"}</p>
                      </div>
                      <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-100 space-y-0.5">
                        <p className="text-[10px] font-bold text-slate-400 uppercase">Building Type</p>
                        <p className="font-bold text-slate-900">{property.buildingType || gradeLabel}</p>
                      </div>
                      <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-100 space-y-0.5">
                        <p className="text-[10px] font-bold text-slate-400 uppercase">Power Backup</p>
                        <p className="font-bold text-slate-900">
                          {specs.powerBackupKva ? `${Number(specs.powerBackupKva).toLocaleString("en-IN")} kVA` : "Not specified"}
                        </p>
                      </div>
                      <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-100 space-y-0.5">
                        <p className="text-[10px] font-bold text-slate-400 uppercase">Parking Slots</p>
                        <p className="font-bold text-slate-900">
                          {specs.parkingSlots != null && specs.parkingSlots !== "" ? `${specs.parkingSlots} slots` : "Not specified"}
                        </p>
                      </div>
                      <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-100 space-y-0.5">
                        <p className="text-[10px] font-bold text-slate-400 uppercase">Available From</p>
                        <p className="font-bold text-slate-900">{specs.availableFrom || "Immediate / On Request"}</p>
                      </div>
                    </div>

                    {property.description && (
                      <div className="pt-4 border-t border-gray-100 space-y-2">
                        <h3 className="text-xs font-bold text-gray-400 uppercase tracking-wider">About This Workspace</h3>
                        <p className="text-xs leading-relaxed text-gray-700 font-normal whitespace-pre-line">
                          {property.description}
                        </p>
                      </div>
                    )}

                    {(property.operatingHours?.monSat || property.nearestMetro) && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 text-xs">
                        {property.operatingHours?.monSat && (
                          <div className="p-3.5 rounded-2xl bg-teal-50/50 border border-teal-100/60 space-y-1">
                            <span className="text-[10px] font-bold text-teal-800 uppercase tracking-wider block">Operating Hours</span>
                            <p className="font-bold text-slate-800">Mon - Sat: {property.operatingHours.monSat}</p>
                            <p className="text-[11px] text-slate-500">Sunday: {property.operatingHours.sun || "Closed"}</p>
                          </div>
                        )}
                        {property.nearestMetro && (
                          <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-100 space-y-1">
                            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">Nearest Metro</span>
                            <p className="font-bold text-slate-900">{property.nearestMetro}</p>
                            <p className="text-[11px] text-slate-500">{property.metroDistance || "Distance not specified"}</p>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="pt-4 border-t border-gray-100">
                      <h3 className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-3">Amenities Selected by Owner</h3>
                      {Array.isArray(property.amenities) && property.amenities.length > 0 ? (
                        <div className="flex flex-wrap gap-2 text-xs">
                          {property.amenities.map((amenity: string) => (
                            <span key={amenity} className="px-3 py-1.5 rounded-xl bg-gray-50 border border-gray-200 text-gray-700 font-semibold flex items-center gap-1.5">
                              <Check size={12} className="text-teal-600" /> {amenity}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-slate-500">No amenities listed by the owner yet.</p>
                      )}
                    </div>
                  </div>
                )}

                {/* Tab 2: Real Compliance Status (NO fabricated dates or insurers!) */}
                {activeTab === "compliance" && (
                  <div className="bg-white rounded-3xl border border-gray-200 p-5 sm:p-7 shadow-sm space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="text-base font-bold text-gray-900">Statutory Compliance Status</h2>
                      <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 text-[11px] font-bold border border-slate-200">
                        {Array.isArray(compliances) && compliances.length > 0 ? "From Verified Registry" : "Owner-Declared"}
                      </span>
                    </div>

                    {Array.isArray(compliances) && compliances.length > 0 ? (
                      <div className="border border-gray-200 rounded-2xl overflow-x-auto text-xs">
                        <div className="min-w-[460px]">
                          <div className="grid grid-cols-4 bg-gray-50 p-3 px-4 font-bold text-[10px] text-gray-400 uppercase">
                            <span>Certificate</span>
                            <span>Authority</span>
                            <span>Expiry Date</span>
                            <span className="text-right">Status</span>
                          </div>
                          {compliances.map((c: any, idx: number) => (
                            <div key={c.id || c.name || idx} className="grid grid-cols-4 p-3.5 px-4 border-t border-gray-100 items-center">
                              <span className="font-bold text-gray-900">{c.name || c.title}</span>
                              <span className="text-gray-600">{c.authority || "—"}</span>
                              <span className="text-gray-600 font-mono">{c.expiryDate || c.expiry || "—"}</span>
                              <span className="text-right">
                                <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-bold border border-emerald-200">
                                  {c.status || "Valid"}
                                </span>
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-3 text-xs">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
                            <span className="font-bold text-slate-900">Occupancy Certificate (OC)</span>
                            <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${specs.ocAvailable ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-700"}`}>
                              {specs.ocAvailable ? "Declared Available" : "Not Provided"}
                            </span>
                          </div>
                          <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
                            <span className="font-bold text-slate-900">Fire Safety NOC</span>
                            <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${specs.fireNocAvailable ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-700"}`}>
                              {specs.fireNocAvailable ? "Declared Available" : "Not Provided"}
                            </span>
                          </div>
                        </div>
                        <p className="text-[11px] text-slate-500 bg-amber-50/70 border border-amber-200/80 rounded-xl p-3">
                          OfficeX only displays certificate numbers, insurers, and expiry dates once verified documents are uploaded. Request the compliance pack during site visit or LOI review.
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {/* Tab 3: Real Location & Map (NO fake commute score or drive times!) */}
                {activeTab === "location" && (() => {
                  const city = (property.city || "").toLowerCase();
                  const defaultLat = city.includes("noida") ? 28.5355 : city.includes("gurgaon") || city.includes("gurugram") ? 28.4595 : 28.6139;
                  const defaultLng = city.includes("noida") ? 77.3910 : city.includes("gurgaon") || city.includes("gurugram") ? 77.0266 : 77.2090;
                  const realLat = Number(property.latitude) || defaultLat;
                  const realLng = Number(property.longitude) || defaultLng;

                  return (
                    <div className="bg-white rounded-3xl border border-gray-200 p-5 sm:p-7 shadow-sm space-y-5">
                      <div>
                        <h2 className="text-base font-bold text-gray-900">Location &amp; Connectivity</h2>
                        <p className="text-xs text-gray-500 mt-0.5">
                          {property.address || `${property.locality || ""}, ${property.city}`}
                        </p>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                        <div className="p-4 rounded-2xl bg-teal-50/50 border border-teal-100">
                          <p className="text-[10px] font-bold text-teal-700 uppercase">Nearest Metro</p>
                          <p className="font-bold text-gray-900 mt-1">{property.nearestMetro || "Not specified"}</p>
                          {property.metroDistance && <p className="text-[11px] text-gray-500">{property.metroDistance}</p>}
                        </div>
                        <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200">
                          <p className="text-[10px] font-bold text-slate-500 uppercase">City / Locality</p>
                          <p className="font-bold text-gray-900 mt-1">
                            {[property.locality, property.city, property.pincode].filter(Boolean).join(" · ") || property.city}
                          </p>
                        </div>
                      </div>

                      <div className="space-y-2">
                        <h3 className="text-xs font-bold text-gray-400 uppercase tracking-wider">Map View</h3>
                        <div className="h-80 w-full rounded-2xl overflow-hidden border border-gray-200 relative shadow-inner">
                          <RealGoogleMap
                            properties={[{
                              id: property.id || "space-1",
                              title: property.name,
                              buildingName: property.name,
                              location: property.address || `${property.locality || ""}, ${property.city}`,
                              subLocation: property.locality || property.city,
                              area: property.totalArea ? `${Number(property.totalArea).toLocaleString("en-IN")} sq.ft.` : "—",
                              capacity: property.capacity || "—",
                              furnishing: property.furnishing || property.verticalLabel || "Commercial",
                              price: property.price || "On Request",
                              pricePerSqft: property.pricePerSqft || "",
                              pricePerSeat: property.pricePerSeat || "",
                              energyRating: gradeLabel,
                              propertyScore: property.avgRating ? Math.round(Number(property.avgRating) * 20) : 0,
                              commuteScore: 0,
                              readiness: specs.availableFrom || "On Request",
                              lat: realLat,
                              lng: realLng,
                              image: property.imageUrl || imageList[0],
                            }]}
                            selectedProperty={null}
                            onSelectProperty={() => {}}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* RIGHT STICKY COLUMN: Pricing Card + Honest Listing Summary (NO fake 94/100 score!) */}
              <div className="space-y-5 lg:sticky lg:top-6">
                <div className="bg-white rounded-3xl border border-gray-200 p-5 sm:p-6 shadow-sm space-y-4">
                  <div className="flex items-baseline justify-between border-b border-gray-100 pb-4">
                    <div>
                      <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Starting From</span>
                      <p className="text-2xl sm:text-3xl font-black text-gray-900 mt-0.5 whitespace-nowrap">
                        {property.price || "On Request"}
                      </p>
                    </div>
                    <div className="text-right">
                      <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Category</span>
                      <p className="text-xs font-bold text-teal-700 capitalize">{property.verticalLabel || "Commercial"}</p>
                      <p className="text-[11px] text-gray-500">{gradeLabel}</p>
                    </div>
                  </div>

                  {visiblePlans.length > 0 && (
                    <div className="space-y-1.5 pb-3 border-b border-gray-100 text-xs">
                      <span className="text-[10px] font-extrabold text-gray-400 uppercase tracking-wider block mb-1">
                        {isCommercialType ? "Lease Pricing" : "Available Plans"}
                      </span>
                      {visiblePlans.map((vp) => (
                        <div
                          key={vp.label}
                          className={`flex justify-between items-center py-1.5 px-2.5 rounded-lg ${
                            vp.highlight ? "bg-teal-50/70" : "bg-slate-50"
                          }`}
                        >
                          <span className="font-semibold text-slate-700">{vp.label}</span>
                          <span className={`font-bold ${vp.highlight ? "text-[#0F8B7D]" : "text-slate-900"}`}>{vp.value}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="space-y-2 text-xs">
                    <div className="flex justify-between text-gray-600">
                      <span>Lock-in Period</span>
                      <span className="font-bold text-gray-900">{plans.lockInMonths ? `${plans.lockInMonths} Months` : "Not specified"}</span>
                    </div>
                    <div className="flex justify-between text-gray-600">
                      <span>Security Deposit</span>
                      <span className="font-bold text-gray-900">{plans.depositMonths ? `${plans.depositMonths} Months` : "Not specified"}</span>
                    </div>
                    <div className="flex justify-between text-gray-600">
                      <span>Availability</span>
                      <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-bold text-[10px]">
                        {specs.availableFrom || "Immediate / On Request"}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-3 pt-3 border-t border-gray-100">
                    {hasInstantBook && (
                      <div className="space-y-1.5">
                        <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 block">
                          Option 1 · Quick Paid Booking (No Tour Needed)
                        </span>
                        <button
                          onClick={() => {
                            setConfirmedPass(null);
                            const firstType = plans.dayPassPrice
                              ? "day_pass"
                              : plans.meetingRoomHourly
                              ? "meeting_room"
                              : "virtual_office";
                            setBookingForm((prev) => ({ ...prev, bookingType: firstType }));
                            setShowBookingModal(true);
                          }}
                          className="w-full py-2.5 px-3 rounded-xl bg-[#192A56] hover:bg-[#122044] text-white text-xs font-bold shadow-md cursor-pointer transition-all text-left flex items-center gap-2.5"
                        >
                          <Zap size={15} className="shrink-0 text-amber-300" />
                          <span>
                            <span className="block leading-tight">Book Day Pass / Meeting Room</span>
                            <span className="block text-[10px] font-medium text-slate-300 mt-0.5">
                              Paid 1-day desk, hourly room, or virtual address — instant pass
                            </span>
                          </span>
                        </button>
                      </div>
                    )}

                    <div className="space-y-2">
                      <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 block">
                        {hasInstantBook ? "Option 2 · Rent / Lease Office Space" : "How to Lease This Space"}
                      </span>
                      <div className="grid grid-cols-4 gap-1 text-[9px] font-bold text-center text-slate-600 bg-slate-50 border border-slate-100 rounded-xl p-2">
                        <div><span className="block text-[#0F8B7D] font-black">1</span>Visit / Quote</div>
                        <div><span className="block text-[#0F8B7D] font-black">2</span>LOI Terms</div>
                        <div><span className="block text-[#0F8B7D] font-black">3</span>Accept LOI</div>
                        <div><span className="block text-[#0F8B7D] font-black">4</span>Lease Signed</div>
                      </div>
                      <button
                        onClick={() => setShowVisitModal(true)}
                        className="w-full py-2.5 px-3 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white text-xs font-bold shadow-md cursor-pointer transition-all text-left flex items-center gap-2.5"
                      >
                        <Calendar size={15} className="shrink-0 text-teal-100" />
                        <span>
                          <span className="block leading-tight">Schedule Guided Site Visit (Free)</span>
                          <span className="block text-[10px] font-medium text-teal-50/90 mt-0.5">
                            Free walkthrough tour with owner or broker before leasing
                          </span>
                        </span>
                      </button>
                      <button
                        onClick={() => setShowProposalModal(true)}
                        className="w-full py-2.5 px-3 rounded-xl border border-gray-200 hover:bg-gray-50 text-gray-800 text-xs font-bold cursor-pointer transition-all text-left flex items-center gap-2.5"
                      >
                        <Send size={15} className="shrink-0 text-[#0F8B7D]" />
                        <span>
                          <span className="block leading-tight">Request Commercial Proposal</span>
                          <span className="block text-[10px] font-medium text-slate-500 mt-0.5">
                            Skip tour — get custom rent, deposit &amp; lease quote directly
                          </span>
                        </span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Listing Facts & Verification Card (replaces fabricated 94/100 score!) */}
                <div className="bg-white rounded-3xl border border-gray-200 p-5 shadow-sm space-y-3 text-xs">
                  <div className="flex items-center justify-between border-b border-gray-100 pb-3">
                    <span className="text-[11px] font-black text-slate-900 uppercase tracking-wide flex items-center gap-1.5">
                      <ShieldCheck size={14} className="text-[#0F8B7D]" /> Listing Summary
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        property.allowBrokers === false
                          ? "bg-slate-100 text-slate-700"
                          : "bg-teal-50 text-[#0F8B7D]"
                      }`}
                    >
                      {property.allowBrokers === false ? "Direct Only" : "Brokers Welcome"}
                    </span>
                  </div>
                  <div className="space-y-2">
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-500">Property Type</span>
                      <span className="font-bold text-slate-900">{property.verticalLabel || "Commercial"}</span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-500">Area</span>
                      <span className="font-bold text-slate-900">
                        {property.totalArea ? `${Number(property.totalArea).toLocaleString("en-IN")} sq.ft.` : "—"}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-500">Seats</span>
                      <span className="font-bold text-slate-900">
                        {property.totalSeats ? Number(property.totalSeats).toLocaleString("en-IN") : "—"}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-500">OC Status</span>
                      <span className="font-bold text-slate-900">{specs.ocAvailable ? "Declared" : "Not provided"}</span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-500">Fire NOC</span>
                      <span className="font-bold text-slate-900">{specs.fireNocAvailable ? "Declared" : "Not provided"}</span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-500">Broker Policy</span>
                      <span className="font-bold text-slate-900">
                        {property.allowBrokers === false ? "Direct (0% fee)" : "Brokers Allowed"}
                      </span>
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-400 pt-2 border-t border-gray-100">
                    All specs shown above come directly from the owner&apos;s submission. No estimated scores or unverified dates are displayed.
                  </p>
                </div>
              </div>
            </div>
          );
        })()}

        {/* SECTION: Similar Recommended Workspaces */}
        {similarProperties.length > 0 && (
        <div className="pt-10 border-t border-gray-200 space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-black text-gray-900">Similar Verified Workspaces in {property.city || "Delhi NCR"}</h2>
              <p className="text-xs text-gray-400 mt-0.5">Top-scoring commercial spaces in the same micromarket</p>
            </div>
            <Link
              href={`/marketplace/search?city=${encodeURIComponent(property.city || "Delhi NCR")}`}
              className="text-xs font-bold text-[#0F8B7D] hover:underline flex items-center gap-1"
            >
              Browse All Spaces <ChevronRight size={13} />
            </Link>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {similarProperties.map((sim: any) => (
              <div
                key={sim.id}
                className="bg-white rounded-3xl border border-gray-200 overflow-hidden shadow-xs hover:shadow-md transition-all flex flex-col group"
              >
                <div className="h-44 relative overflow-hidden">
                  <img
                    src={sim.imageUrl || "/images/workspace_dedicated_desks.jpg"}
                    alt={sim.name}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    onError={(e) => { e.currentTarget.src = "/images/showcase_commercial_warmshell.jpg"; }}
                  />
                  <div className="absolute top-3 left-3 flex gap-1.5">
                    <span className="px-2 py-0.5 rounded-md bg-white/95 backdrop-blur-sm text-[9px] font-black text-emerald-700 shadow-sm flex items-center gap-1">
                      <Check size={10} strokeWidth={3} /> VERIFIED
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-blue-600 text-[9px] font-black text-white shadow-sm">
                      {sim.grade || "GRADE A"}
                    </span>
                  </div>

                  {Number(sim.propertyScore) > 0 && (
                    <div className="absolute bottom-3 right-3 bg-gray-900/90 backdrop-blur-md text-white px-2.5 py-1 rounded-xl flex items-center gap-1.5 shadow-md">
                      <Star size={11} className="text-amber-400 fill-amber-400" />
                      <span className="text-xs font-black">{sim.propertyScore}</span>
                      <span className="text-[9px] text-gray-300">/100</span>
                    </div>
                  )}
                </div>

                <div className="p-5 flex-1 flex flex-col justify-between space-y-4">
                  <div>
                    <h3 className="font-bold text-gray-900 text-sm leading-snug">{sim.name}</h3>
                    <p className="text-xs text-gray-400 mt-1 flex items-center gap-1">
                      <MapPin size={11} className="text-gray-400 shrink-0" /> {sim.address || sim.location || property.city || "Delhi NCR"}
                    </p>

                    <div className="grid grid-cols-2 gap-2 mt-3 pt-3 border-t border-gray-100 text-[11px]">
                      <div>
                        <span className="text-gray-400 block text-[9px] font-bold uppercase">STARTING RENT</span>
                        <span className="font-black text-gray-900">{sim.price || "On Request"}</span>
                      </div>
                      <div>
                        <span className="text-gray-400 block text-[9px] font-bold uppercase">CAPACITY</span>
                        <span className="font-bold text-gray-800">{sim.capacity || sim.area || "Flexible Layout"}</span>
                      </div>
                    </div>
                  </div>

                  <Link
                    href={`${detailBasePath}/${sim.id}`}
                    className="w-full py-2.5 rounded-xl bg-teal-50 hover:bg-[#0F8B7D] text-[#0F8B7D] hover:text-white text-xs font-bold text-center transition-all flex items-center justify-center gap-1 shadow-2xs"
                  >
                    View Space Details <ChevronRight size={12} />
                  </Link>
                </div>
              </div>
            ))}
          </div>
        </div>
        )}
      </div>

      {/* Official OFFICEX Platform Footer */}
      <footer className="mt-16 bg-gray-950 text-white border-t border-gray-800">
        <div className="max-w-7xl mx-auto px-8 py-12 grid grid-cols-1 md:grid-cols-4 gap-8 text-xs">
          <div className="space-y-3">
            <Link href="/" className="flex items-center gap-3 w-fit">
              <img src="/logo-removebg-preview.png" alt="OfficeX Logo" className="h-8 w-auto object-contain" />
              <img src="/name-removebg-preview.png" alt="OfficeX" className="h-8 w-auto object-contain" />
            </Link>
            <p className="text-gray-400 leading-relaxed text-[11px]">
              The unified operating platform for commercial workspaces — streamlining discovery, transactions, vendor procurement, and building operations.
            </p>
          </div>

          <div className="space-y-2">
            <h4 className="font-bold text-white uppercase text-[10px] tracking-wider">Marketplaces</h4>
            <ul className="space-y-1.5 text-gray-400">
              <li><Link href="/marketplace/search" className="hover:text-white">Find Office Space</Link></li>
              <li><Link href="/marketplace/list-space" className="hover:text-white">List Your Space</Link></li>
              <li><Link href="/fm-marketplace" className="hover:text-white">Hire FM Vendors</Link></li>
              <li><Link href="/fm-marketplace/compare" className="hover:text-white">FM Quote Comparison</Link></li>
            </ul>
          </div>

          <div className="space-y-2">
            <h4 className="font-bold text-white uppercase text-[10px] tracking-wider">Operations Suite</h4>
            <ul className="space-y-1.5 text-gray-400">
              <li><Link href="/broker" className="hover:text-white">Broker Partner Portal</Link></li>
              <li><Link href="/marketplace/my-requests" className="hover:text-white">My Enquiries &amp; LOIs</Link></li>
              <li><Link href="/operate" className="hover:text-white">OfficeX.PRO SaaS Suite</Link></li>
              <li><Link href="/portal" className="hover:text-white">Tenant Portal</Link></li>
            </ul>
          </div>

          <div className="space-y-2">
            <h4 className="font-bold text-white uppercase text-[10px] tracking-wider">Trust & Security</h4>
            <p className="text-gray-400 text-[11px] leading-relaxed">
              DPDP Act 2023 Compliant • AES-256 Bit Encryption • Direct Bank Settlement Integrated
            </p>
            <p className="text-[10px] text-gray-500 pt-2">© 2026 OfficeX Workspaces Pvt Ltd. All rights reserved.</p>
          </div>
        </div>
      </footer>

      {/* Request Proposal Modal */}
      {showProposalModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border border-gray-200 max-w-lg w-full p-8 shadow-2xl space-y-5 animate-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between border-b border-gray-100 pb-4">
              <div>
                <h3 className="text-lg font-black text-gray-900">Request Commercial Proposal</h3>
                <p className="text-xs text-gray-400 mt-0.5">{property.name || "Commercial Property"}</p>
              </div>
              <button onClick={() => setShowProposalModal(false)} className="text-gray-400 hover:text-gray-600">
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleProposalSubmit} className="space-y-4 text-xs">
              <div>
                <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-1">NAME / COMPANY *</label>
                <input
                  value={proposalForm.companyName}
                  onChange={(e) => setProposalForm({ ...proposalForm, companyName: e.target.value })}
                  placeholder="Your name or company name"
                  className="w-full px-4 py-2.5 rounded-xl border border-gray-200 focus:outline-none focus:border-[#0F8B7D]"
                  required
                />
              </div>

              <div>
                <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-1">HOW DO YOU WANT TO LEASE THIS PROPERTY? *</label>
                <select
                  required
                  value={proposalForm.leasingType}
                  onChange={(e) => setProposalForm({ ...proposalForm, leasingType: e.target.value })}
                  className="w-full px-4 py-2.5 rounded-xl border border-gray-200 bg-white focus:outline-none focus:border-[#0F8B7D] font-semibold"
                >
                  <option value="">Select leasing option...</option>
                  {isSqftSpace ? (
                    <>
                      <option value="Long-Term Office Lease (1–5+ yrs)">Long-Term Office Lease (1–5+ yrs)</option>
                      <option value="Short-Term / Flexible Lease (< 12 months)">Short-Term / Flexible Lease (&lt; 12 months)</option>
                      <option value="Full Floor / Full Building Lease">Full Floor / Full Building Lease</option>
                    </>
                  ) : (
                    <>
                      <option value="Dedicated Desks (Monthly)">Dedicated Desks (Monthly)</option>
                      <option value="Private Cabin / Managed Office (Monthly)">Private Cabin / Managed Office (Monthly)</option>
                      {property.pricingPlans?.dayPassPrice && (
                        <option value="Day Pass (1 Day — Instant Booking)">Day Pass (1 Day — Instant Booking)</option>
                      )}
                      {property.pricingPlans?.meetingRoomHourly && (
                        <option value="Meeting / Conference Room (Hourly — Instant Booking)">Meeting / Conference Room (Hourly)</option>
                      )}
                      {property.pricingPlans?.virtualOfficeMonthly && (
                        <option value="Virtual Office (Address Only — Monthly)">Virtual Office (Address Only)</option>
                      )}
                    </>
                  )}
                </select>
                {proposalForm.leasingType.includes("Instant Booking") || proposalForm.leasingType.startsWith("Meeting /") || proposalForm.leasingType.startsWith("Virtual Office") ? (
                  <button
                    type="button"
                    onClick={() => {
                      const nextType = proposalForm.leasingType.startsWith("Day Pass")
                        ? "day_pass"
                        : proposalForm.leasingType.startsWith("Meeting")
                        ? "meeting_room"
                        : "virtual_office";
                      setShowProposalModal(false);
                      setConfirmedPass(null);
                      setBookingForm((prev) => ({ ...prev, bookingType: nextType }));
                      setShowBookingModal(true);
                    }}
                    className="mt-1.5 w-full py-2 px-3 rounded-xl bg-[#192A56] hover:bg-[#122044] text-white text-[11px] font-bold cursor-pointer"
                  >
                    Switch to Instant Online Booking (No Wait / No Quote) →
                  </button>
                ) : null}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-1">
                    {isSqftSpace ? "REQUIRED AREA (SQ.FT.)" : "REQUIRED SEATS"}
                  </label>
                  <input
                    type="number"
                    min={1}
                    placeholder={isSqftSpace ? "e.g. 5000" : "e.g. 25"}
                    value={isSqftSpace ? proposalForm.areaSqft : proposalForm.seats}
                    onChange={(e) =>
                      setProposalForm(
                        isSqftSpace
                          ? { ...proposalForm, areaSqft: e.target.value }
                          : { ...proposalForm, seats: e.target.value }
                      )
                    }
                    className="w-full px-4 py-2.5 rounded-xl border border-gray-200 focus:outline-none focus:border-[#0F8B7D]"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-1">TARGET MOVE-IN</label>
                  <select
                    value={proposalForm.moveInDate}
                    onChange={(e) => setProposalForm({ ...proposalForm, moveInDate: e.target.value })}
                    className="w-full px-4 py-2.5 rounded-xl border border-gray-200 bg-white"
                  >
                    <option>Immediate</option>
                    <option>Within 30 days</option>
                    <option>Within 60 days</option>
                    <option>Q4 2026</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-1">OFFICIAL EMAIL</label>
                  <input
                    type="email"
                    value={proposalForm.email}
                    onChange={(e) => setProposalForm({ ...proposalForm, email: e.target.value })}
                    placeholder="name@company.com"
                    className="w-full px-4 py-2.5 rounded-xl border border-gray-200 focus:outline-none focus:border-[#0F8B7D]"
                    required
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-1">PHONE NUMBER</label>
                  <input
                    value={proposalForm.phone}
                    onChange={(e) => setProposalForm({ ...proposalForm, phone: e.target.value })}
                    placeholder="+91 98765 43210"
                    className="w-full px-4 py-2.5 rounded-xl border border-gray-200 focus:outline-none focus:border-[#0F8B7D]"
                  />
                </div>
              </div>

              <div className="p-3.5 bg-teal-50/70 rounded-xl border border-teal-100 text-teal-900 text-[11px] flex items-center gap-2">
                <Shield size={14} className="text-[#0F8B7D] shrink-0" />
                <span>Proposal includes lock-in terms, CAM escalation terms, and official LOI draft.</span>
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowProposalModal(false)}
                  className="px-5 py-2.5 rounded-xl border border-gray-200 font-bold text-gray-600 hover:bg-gray-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingProposal}
                  className="px-6 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white font-bold shadow-md cursor-pointer"
                >
                  {isSubmittingProposal ? "Generating..." : "Submit Proposal Request"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Schedule Visit Modal */}
      {showVisitModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border border-gray-200 max-w-md w-full p-8 shadow-2xl space-y-5 animate-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between border-b border-gray-100 pb-4">
              <div>
                <h3 className="text-lg font-black text-gray-900">Schedule Guided Site Visit</h3>
                <p className="text-xs text-gray-400 mt-0.5">
                  {property.allowBrokers === false
                    ? "The property owner's team will confirm your visit."
                    : "Our property team or assigned advisor will confirm your visit."}
                </p>
              </div>
              <button onClick={() => setShowVisitModal(false)} className="text-gray-400 hover:text-gray-600">
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleVisitSubmit} className="space-y-3.5 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-1">VISITOR NAME *</label>
                  <input
                    type="text"
                    required
                    value={visitForm.visitorName}
                    onChange={(e) => setVisitForm({ ...visitForm, visitorName: e.target.value })}
                    placeholder="Full name"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 focus:outline-none focus:border-[#0F8B7D]"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-1">COMPANY / BRAND (OPTIONAL)</label>
                  <input
                    type="text"
                    value={visitForm.companyName}
                    onChange={(e) => setVisitForm({ ...visitForm, companyName: e.target.value })}
                    placeholder="Company / Brand"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 focus:outline-none focus:border-[#0F8B7D]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-1">EMAIL *</label>
                  <input
                    type="email"
                    required
                    value={visitForm.visitorEmail}
                    onChange={(e) => setVisitForm({ ...visitForm, visitorEmail: e.target.value })}
                    placeholder="you@company.com"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 focus:outline-none focus:border-[#0F8B7D]"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-1">PHONE *</label>
                  <input
                    type="tel"
                    required
                    value={visitForm.visitorPhone}
                    onChange={(e) => setVisitForm({ ...visitForm, visitorPhone: e.target.value })}
                    placeholder="+91 98..."
                    className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 focus:outline-none focus:border-[#0F8B7D]"
                  />
                </div>
              </div>

              <div>
                <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-1">SELECT DATE *</label>
                <input
                  type="date"
                  min={new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0]}
                  value={visitDate}
                  onChange={(e) => setVisitDate(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl border border-gray-200 focus:outline-none focus:border-[#0F8B7D]"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-1">PREFERRED TIME SLOT</label>
                  <select
                    value={visitTime}
                    onChange={(e) => setVisitTime(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-white"
                  >
                    {VISIT_TIME_SLOTS.map((slot) => {
                      const isTaken = bookedSlots.includes(slot);
                      return (
                        <option key={slot} value={slot} disabled={isTaken}>
                          {slot}{isTaken ? " (Already Booked)" : ""}
                        </option>
                      );
                    })}
                  </select>
                  {bookedSlots.length > 0 && (
                    <span className="text-[10px] text-amber-700 font-semibold block mt-1">
                      {bookedSlots.length} slot(s) already reserved on this date.
                    </span>
                  )}
                </div>
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-1">
                    {isSqftSpace ? "AREA NEEDED (SQ.FT.)" : "SEATS NEEDED (OPTIONAL)"}
                  </label>
                  <input
                    type="number"
                    min={1}
                    placeholder={isSqftSpace ? "e.g. 5000" : "e.g. 20"}
                    value={isSqftSpace ? visitForm.areaSqft : visitForm.seats}
                    onChange={(e) =>
                      setVisitForm(
                        isSqftSpace
                          ? { ...visitForm, areaSqft: e.target.value }
                          : { ...visitForm, seats: e.target.value }
                      )
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200"
                  />
                </div>
              </div>

              <div>
                <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-1">
                  WHAT ARE YOU LOOKING FOR? (OPTIONAL)
                </label>
                <select
                  value={visitForm.purpose}
                  onChange={(e) => setVisitForm({ ...visitForm, purpose: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-white"
                >
                  <option value="">Select purpose...</option>
                  {isSqftSpace ? (
                    <>
                      <option value="Full Floor / Long-Term Office Lease">Full Floor / Long-Term Office Lease</option>
                      <option value="Partial Floor / Commercial Space">Partial Floor / Commercial Space</option>
                      <option value="Inspection Before Proposal">Inspection Before Proposal</option>
                    </>
                  ) : (
                    <>
                      <option value="Private Cabin / Managed Office">Private Cabin / Managed Office</option>
                      <option value="Dedicated Desks (Monthly)">Dedicated Desks (Monthly)</option>
                      <option value="Large Meeting Room / Event Space">Large Meeting Room / Event Space</option>
                      <option value="Just Exploring Before Booking">Just Exploring Before Booking</option>
                    </>
                  )}
                </select>
                <p className="text-[10px] text-slate-500 mt-1">
                  Request only — no payment required. The owner or assigned advisor confirms your slot by email.
                </p>
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowVisitModal(false)}
                  className="px-5 py-2.5 rounded-xl border border-gray-200 font-bold text-gray-600 hover:bg-gray-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingVisit || (Boolean(visitDate) && bookedSlots.length >= VISIT_TIME_SLOTS.length)}
                  className="px-6 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white font-bold shadow-md cursor-pointer disabled:opacity-50"
                >
                  {isSubmittingVisit ? "Sending Request..." : "Request Site Visit"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Instant Pass & Room Razorpay Checkout Modal */}
      {showBookingModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border border-gray-200 max-w-lg w-full p-7 shadow-2xl space-y-5 animate-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between border-b border-gray-100 pb-4">
              <div>
                <h3 className="text-lg font-black text-gray-900">Instant Workspace Checkout</h3>
                <p className="text-xs text-gray-500 mt-0.5">{property.name || property.title}</p>
              </div>
              <button onClick={() => setShowBookingModal(false)} className="text-gray-400 hover:text-gray-600">
                <X size={18} />
              </button>
            </div>

            {confirmedPass ? (
              <div className="space-y-4 text-center py-4">
                <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
                  <CheckCircle size={26} />
                </div>
                <div>
                  <h4 className="text-base font-black text-gray-900">Booking Confirmed & Paid!</h4>
                  <p className="text-xs text-gray-500 mt-1">Booking Ref: {confirmedPass.bookingCode} · Total ₹{confirmedPass.totalInr.toLocaleString("en-IN")}</p>
                </div>
                <div className="p-4 rounded-2xl bg-teal-50 border border-dashed border-teal-400">
                  <p className="text-[10px] font-bold uppercase text-teal-700">Reception Verification Code</p>
                  <p className="text-xl font-mono font-black text-[#0F8B7D] tracking-widest mt-1">{confirmedPass.passCode}</p>
                </div>
                <div className="flex justify-center gap-3 pt-2">
                  <a
                    href={confirmedPass.passUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="px-5 py-2.5 rounded-xl bg-[#0F8B7D] text-white text-xs font-bold hover:bg-[#0D7A6E]"
                  >
                    Open & Print Pass / GST Receipt
                  </a>
                  <button
                    onClick={() => setShowBookingModal(false)}
                    className="px-5 py-2.5 rounded-xl border border-gray-200 text-xs font-bold text-gray-700 hover:bg-gray-50"
                  >
                    Done
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleInstantBooking} className="space-y-3.5 text-xs">
                {(() => {
                  const modalPlans = property.pricingPlans || {};
                  const offeredTypes = [
                    modalPlans.dayPassPrice ? { id: "day_pass", label: "Day Pass" } : null,
                    modalPlans.meetingRoomHourly ? { id: "meeting_room", label: "Meeting Room" } : null,
                    modalPlans.virtualOfficeMonthly ? { id: "virtual_office", label: "Virtual Office" } : null,
                  ].filter(Boolean) as Array<{ id: string; label: string }>;
                  const list = offeredTypes.length > 0 ? offeredTypes : [
                    { id: "day_pass", label: "Day Pass" },
                    { id: "meeting_room", label: "Meeting Room" },
                    { id: "virtual_office", label: "Virtual Office" },
                  ];
                  return (
                    <div className={`grid gap-2 ${list.length === 1 ? "grid-cols-1" : list.length === 2 ? "grid-cols-2" : "grid-cols-3"}`}>
                      {list.map((bt) => (
                        <button
                          key={bt.id}
                          type="button"
                          onClick={() => setBookingForm({ ...bookingForm, bookingType: bt.id as any })}
                          className={`py-2 px-2 rounded-xl border font-bold text-[11px] transition-all cursor-pointer ${
                            bookingForm.bookingType === bt.id
                              ? "bg-[#192A56] text-white border-[#192A56]"
                              : "bg-white text-gray-700 border-gray-200 hover:bg-gray-50"
                          }`}
                        >
                          {bt.label}
                        </button>
                      ))}
                    </div>
                  );
                })()}

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1">FULL NAME *</label>
                    <input
                      type="text"
                      required
                      value={bookingForm.seekerName}
                      onChange={(e) => setBookingForm({ ...bookingForm, seekerName: e.target.value })}
                      placeholder="Your name"
                      className="w-full px-3.5 py-2 rounded-xl border border-gray-200"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1">COMPANY</label>
                    <input
                      type="text"
                      value={bookingForm.companyName}
                      onChange={(e) => setBookingForm({ ...bookingForm, companyName: e.target.value })}
                      placeholder="Optional"
                      className="w-full px-3.5 py-2 rounded-xl border border-gray-200"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1">EMAIL *</label>
                    <input
                      type="email"
                      required
                      value={bookingForm.seekerEmail}
                      onChange={(e) => setBookingForm({ ...bookingForm, seekerEmail: e.target.value })}
                      placeholder="you@company.com"
                      className="w-full px-3.5 py-2 rounded-xl border border-gray-200"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1">PHONE *</label>
                    <input
                      type="tel"
                      required
                      value={bookingForm.seekerPhone}
                      onChange={(e) => setBookingForm({ ...bookingForm, seekerPhone: e.target.value })}
                      placeholder="+91 98..."
                      className="w-full px-3.5 py-2 rounded-xl border border-gray-200"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1">DATE *</label>
                    <input
                      type="date"
                      required
                      value={bookingForm.bookingDate}
                      onChange={(e) => setBookingForm({ ...bookingForm, bookingDate: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-gray-200"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1">
                      {bookingForm.bookingType === "meeting_room" ? "HOURS" : bookingForm.bookingType === "virtual_office" ? "MONTHS" : "PASSES"}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      value={bookingForm.quantity}
                      onChange={(e) => setBookingForm({ ...bookingForm, quantity: Math.max(1, Number(e.target.value) || 1) })}
                      className="w-full px-3 py-2 rounded-xl border border-gray-200"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1">START TIME</label>
                    <input
                      type="time"
                      value={bookingForm.startTime}
                      onChange={(e) => setBookingForm({ ...bookingForm, startTime: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-gray-200"
                    />
                  </div>
                </div>

                <p className="text-[11px] text-gray-500 bg-slate-50 rounded-xl p-2.5 border border-slate-100">
                  Authoritative pricing (+18% GST) is computed server-side from the operator&apos;s verified rate card before launching Razorpay checkout.
                </p>

                <div className="flex justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowBookingModal(false)}
                    className="px-5 py-2.5 rounded-xl border border-gray-200 font-bold text-gray-600 hover:bg-gray-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isBookingSubmitting}
                    className="px-6 py-2.5 rounded-xl bg-[#192A56] hover:bg-[#122044] text-white font-bold shadow-md cursor-pointer"
                  >
                    {isBookingSubmitting ? "Processing..." : "Pay & Confirm via Razorpay"}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
