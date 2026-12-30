"use client";
import React, { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import {
  Building2, Users, Calendar, TrendingUp, DollarSign, ShieldCheck,
  AlertCircle, Plus, X, MapPin, CheckCircle2, Loader2, LayoutDashboard,
  RefreshCw, LogOut, ExternalLink, ArrowRight, Bell, Phone, Mail,
  Search, FileText, UserCircle, Lock, LogIn
} from "lucide-react";
import { performClientLogout } from "@/lib/auth-client";
import { LIVE_MARKETPLACE_CITIES, getLocalitiesForCity } from "@/data/marketplace-cities";

const SERVICE_OPTIONS = [
  "COMMERCIAL_LEASING",
  "MANAGED_OFFICE",
  "COWORKING_ADVISORY",
  "RETAIL_SPACES",
  "WAREHOUSE_INDUSTRIAL",
];

const SERVICE_DESCRIPTIONS: Record<string, string> = {
  COMMERCIAL_LEASING: "Warm/bare shell office floors & full buildings",
  MANAGED_OFFICE: "Ready-to-move custom enterprise suites",
  COWORKING_ADVISORY: "Shared desks, cabins, day passes & meeting rooms",
  RETAIL_SPACES: "High-street & mall retail spaces",
  WAREHOUSE_INDUSTRIAL: "Warehouses, factories & industrial parks",
};

const COUNTRY_CODES = [
  { code: "+91", label: "IN +91", maxDigits: 10 },
  { code: "+971", label: "AE +971", maxDigits: 9 },
  { code: "+65", label: "SG +65", maxDigits: 8 },
  { code: "+44", label: "UK +44", maxDigits: 10 },
  { code: "+1", label: "US +1", maxDigits: 10 },
];

function splitPhone(raw?: string | null): { code: string; local: string } {
  const cleaned = String(raw || "").trim();
  const match = COUNTRY_CODES.find((c) => cleaned.startsWith(c.code));
  if (match) {
    return {
      code: match.code,
      local: cleaned.slice(match.code.length).replace(/\D/g, "").slice(0, match.maxDigits),
    };
  }
  const digits = cleaned.replace(/\D/g, "");
  return { code: "+91", local: digits.length > 10 ? digits.slice(-10) : digits };
}

type BrokerTab =
  | "overview"
  | "inventory"
  | "leads"
  | "pipeline"
  | "visits"
  | "commissions"
  | "profile";

interface OwnerContact {
  listingName: string;
  locality: string | null;
  city: string;
  allowBrokers: boolean;
  companyName: string | null;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  source: "owner" | "coordinator" | "officex_desk";
}

function OwnerContactCell({ oc }: { oc?: OwnerContact | null }) {
  if (!oc) {
    return (
      <div className="text-[11px] text-slate-500">
        <span className="font-semibold text-slate-700 block">OfficeX Leasing Desk</span>
        <span>Admin coordinates owner contact</span>
      </div>
    );
  }
  if (oc.source === "officex_desk") {
    return (
      <div className="text-[11px]">
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-bold text-[10px]">
          OfficeX Desk
        </span>
        <span className="block text-slate-500 mt-0.5">Owner pending — coordinate via Admin</span>
      </div>
    );
  }
  return (
    <div className="text-[11px] space-y-0.5">
      <div className="font-bold text-slate-800">
        {oc.contactName || oc.companyName || "Property Owner"}
        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-teal-50 text-[#0F8B7D] text-[9px] font-black uppercase">
          {oc.source === "owner" ? "Owner" : "Coordinator"}
        </span>
      </div>
      {oc.companyName && oc.contactName && oc.companyName !== oc.contactName && (
        <div className="text-slate-500">{oc.companyName}</div>
      )}
      {oc.phone && (
        <div className="text-slate-600 flex items-center gap-1">
          <Phone size={10} className="text-[#0F8B7D]" /> {oc.phone}
        </div>
      )}
      {oc.email && (
        <div className="text-slate-500 flex items-center gap-1 truncate max-w-[200px]">
          <Mail size={10} className="text-slate-400" /> {oc.email}
        </div>
      )}
    </div>
  );
}

export default function BrokerPartnerDashboard() {
  const [activeTab, setActiveTab] = useState<BrokerTab>("overview");
  const [userInfo, setUserInfo] = useState<{ email: string; name: string; isSuperAdmin?: boolean } | null>(null);
  const [defaultCommPct, setDefaultCommPct] = useState<number>(10);
  const [application, setApplication] = useState<any | null>(null);
  const [listings, setListings] = useState<any[]>([]);
  const [enquiries, setEnquiries] = useState<any[]>([]);
  const [deals, setDeals] = useState<any[]>([]);
  const [visits, setVisits] = useState<any[]>([]);
  const [commissionSummary, setCommissionSummary] = useState({
    totalTcv: 0, wonTcv: 0, earnedCommission: 0, paidCommission: 0, pendingCommission: 0,
  });
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<null | "unauth" | "no_application">(null);

  // Inventory filters
  const [spaceQuery, setSpaceQuery] = useState("");
  const [spaceCity, setSpaceCity] = useState("all");

  // Broker notifications bell
  const [alerts, setAlerts] = useState<any[]>([]);
  const [bellOpen, setBellOpen] = useState(false);

  // Register Lead modal
  const [modalListing, setModalListing] = useState<any | null>(null);
  const [leadForm, setLeadForm] = useState({
    clientName: "",
    contactName: "",
    contactEmail: "",
    contactPhone: "",
    seatsRequired: 25,
    monthlyBudget: "",
    scheduleVisit: true,
    visitDate: new Date(Date.now() + 330 * 60 * 1000 + 86400000).toISOString().split("T")[0],
    visitTime: "11:00 AM - 12:00 PM",
    notes: "",
  });
  const [submittingLead, setSubmittingLead] = useState(false);
  const [toast, setToast] = useState<{ text: string; type: "success" | "error" } | null>(null);

  // Inline Profile & KYC Edit state (stays inside /broker — never redirects to onboarding)
  const [editingProfile, setEditingProfile] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileForm, setProfileForm] = useState({
    brokerType: "INDIVIDUAL",
    companyName: "",
    contactPerson: "",
    phoneCode: "+91",
    phoneLocal: "",
    reraApplicable: true,
    reraRegistrationNo: "",
    pan: "",
    gstin: "",
    bankAccountLast4: "",
    bankIfsc: "",
    services: [] as string[],
    operatingCities: [] as string[],
    operatingMicroMarkets: [] as string[],
    customAreaInput: "",
    yearsInBusiness: "",
    teamSizeBand: "1-10",
    typicalDealSizeBand: "",
  });
  const [newReraDoc, setNewReraDoc] = useState<{ fileName: string; dataUrl: string } | null>(null);
  const [newPanDoc, setNewPanDoc] = useState<{ fileName: string; dataUrl: string } | null>(null);

  function startEditingProfile() {
    if (!application) return;
    const { code, local } = splitPhone(application.phone);
    setProfileForm({
      brokerType: String(application.brokerType || "INDIVIDUAL").toUpperCase(),
      companyName: String(application.companyName || ""),
      contactPerson: String(application.contactPerson || ""),
      phoneCode: code,
      phoneLocal: local,
      reraApplicable: application.reraApplicable !== false,
      reraRegistrationNo: String(application.reraRegistrationNo || ""),
      pan: String(application.pan || ""),
      gstin: String(application.gstin || ""),
      bankAccountLast4: String(application.bankAccountLast4 || ""),
      bankIfsc: String(application.bankIfsc || ""),
      services: Array.isArray(application.services) ? application.services : [],
      operatingCities: Array.isArray(application.operatingCities) ? application.operatingCities : [],
      operatingMicroMarkets: Array.isArray(application.operatingMicroMarkets) ? application.operatingMicroMarkets : [],
      customAreaInput: "",
      yearsInBusiness: application.yearsInBusiness !== undefined && application.yearsInBusiness !== null ? String(application.yearsInBusiness) : "",
      teamSizeBand: String(application.teamSizeBand || "1-10"),
      typicalDealSizeBand: String(application.typicalDealSizeBand || ""),
    });
    setNewReraDoc(null);
    setNewPanDoc(null);
    setEditingProfile(true);
  }

  function handleDocPick(e: React.ChangeEvent<HTMLInputElement>, target: "rera" | "pan") {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      showToast("File must be 2 MB or smaller.", "error");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const payload = { fileName: file.name, dataUrl: String(reader.result || "") };
      if (target === "rera") setNewReraDoc(payload);
      else setNewPanDoc(payload);
    };
    reader.readAsDataURL(file);
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!profileForm.companyName.trim() || !profileForm.contactPerson.trim()) {
      showToast("Name / Firm and Contact Person are required.", "error");
      return;
    }
    const cc = COUNTRY_CODES.find((c) => c.code === profileForm.phoneCode) || COUNTRY_CODES[0];
    if (profileForm.phoneLocal && profileForm.phoneLocal.length !== cc.maxDigits && profileForm.phoneCode === "+91") {
      showToast("Indian mobile number (+91) must be exactly 10 digits.", "error");
      return;
    }
    if (profileForm.reraApplicable && !/^[A-Z0-9/-]{6,20}$/.test(profileForm.reraRegistrationNo.trim().toUpperCase())) {
      showToast("RERA No. must be 6–20 characters (no spaces).", "error");
      return;
    }
    if (profileForm.pan.trim() && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(profileForm.pan.trim().toUpperCase())) {
      showToast("PAN must match format ABCDE1234F.", "error");
      return;
    }
    if (profileForm.gstin.trim() && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(profileForm.gstin.trim().toUpperCase())) {
      showToast("GSTIN must be a valid 15-character GSTIN.", "error");
      return;
    }
    if (profileForm.bankIfsc.trim() && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(profileForm.bankIfsc.trim().toUpperCase())) {
      showToast("IFSC must match format HDFC0000240.", "error");
      return;
    }
    if (profileForm.operatingCities.length === 0) {
      showToast("Select at least one operating city.", "error");
      return;
    }
    if (profileForm.services.length === 0) {
      showToast("Select at least one service.", "error");
      return;
    }

    const mergedAreas = Array.from(
      new Set([
        ...profileForm.operatingMicroMarkets,
        ...profileForm.customAreaInput.split(",").map((x) => x.trim()).filter(Boolean),
      ])
    );

    const existingDocs: Array<{ type: string; number?: string; url: string }> = Array.isArray(application?.docUrls)
      ? [...application.docUrls]
      : [];
    let nextDocs = [...existingDocs];
    if (newReraDoc) {
      nextDocs = nextDocs.filter((d) => String(d.type).toLowerCase() !== "rera");
      nextDocs.push({ type: "rera", number: profileForm.reraRegistrationNo.trim().toUpperCase(), url: newReraDoc.dataUrl });
    }
    if (newPanDoc) {
      nextDocs = nextDocs.filter((d) => String(d.type).toLowerCase() !== "pan");
      nextDocs.push({ type: "pan", number: profileForm.pan.trim().toUpperCase(), url: newPanDoc.dataUrl });
    }

    setSavingProfile(true);
    try {
      const res = await fetch("/api/broker/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brokerType: profileForm.brokerType,
          companyName: profileForm.companyName.trim(),
          contactPerson: profileForm.contactPerson.trim(),
          email: application?.email || userInfo?.email,
          phone: profileForm.phoneLocal ? `${profileForm.phoneCode} ${profileForm.phoneLocal}` : "",
          reraApplicable: profileForm.reraApplicable,
          reraRegistrationNo: profileForm.reraApplicable ? profileForm.reraRegistrationNo.trim().toUpperCase() : null,
          pan: profileForm.pan.trim().toUpperCase() || null,
          gstin: profileForm.gstin.trim().toUpperCase() || null,
          bankAccountLast4: profileForm.bankAccountLast4.replace(/\D/g, "").slice(-4) || null,
          bankIfsc: profileForm.bankIfsc.trim().toUpperCase() || null,
          services: profileForm.services,
          operatingCities: profileForm.operatingCities,
          operatingMicroMarkets: mergedAreas,
          yearsInBusiness: Number(profileForm.yearsInBusiness) || 0,
          teamSizeBand: profileForm.brokerType === "INDIVIDUAL" ? "1 (Solo)" : profileForm.teamSizeBand,
          typicalDealSizeBand: profileForm.typicalDealSizeBand || "25-100 Seats",
          docUrls: newReraDoc || newPanDoc ? nextDocs : [],
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        showToast("Broker profile updated!");
        setEditingProfile(false);
        await loadWorkspace();
      } else {
        showToast(data.error || "Failed to save profile changes.", "error");
      }
    } catch {
      showToast("Network error saving profile.", "error");
    } finally {
      setSavingProfile(false);
    }
  }

  function showToast(text: string, type: "success" | "error" = "success") {
    setToast({ text, type });
    setTimeout(() => setToast(null), 3500);
  }

  useEffect(() => {
    if (typeof window === "undefined") return;
    const tabParam = new URLSearchParams(window.location.search).get("tab");
    if (tabParam && ["overview", "inventory", "leads", "pipeline", "visits", "commissions", "profile"].includes(tabParam)) {
      setActiveTab(tabParam as BrokerTab);
    }
  }, []);

  async function loadAlerts() {
    try {
      const res = await fetch("/api/notifications?module=broker", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setAlerts(Array.isArray(data.notifications) ? data.notifications : []);
      }
    } catch {
      // silent
    }
  }

  async function loadWorkspace() {
    setLoading(true);
    setAuthError(null);
    try {
      const res = await fetch("/api/broker/deals", { cache: "no-store" });
      if (res.status === 401) {
        setAuthError("unauth");
        return;
      }
      if (res.status === 403) {
        setAuthError("no_application");
        return;
      }
      const data = await res.json();
      if (data.success) {
        setUserInfo(data.user || null);
        if (typeof data.defaultCommissionPct === "number") setDefaultCommPct(data.defaultCommissionPct);
        setApplication(data.application || null);
        setListings(Array.isArray(data.listings) ? data.listings : []);
        setEnquiries(Array.isArray(data.enquiries) ? data.enquiries : []);
        setDeals(Array.isArray(data.deals) ? data.deals : []);
        setVisits(Array.isArray(data.visits) ? data.visits : []);
        if (data.commissionSummary) setCommissionSummary(data.commissionSummary);
        await loadAlerts();
      }
    } catch {
      showToast("Failed to load Broker workspace.", "error");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadWorkspace();
  }, []);

  async function handleSubmitLead(e: React.FormEvent) {
    e.preventDefault();
    if (!leadForm.clientName.trim() || (!leadForm.contactEmail.trim() && !leadForm.contactPhone.trim())) {
      showToast("Client name and contact email/phone are required.", "error");
      return;
    }
    setSubmittingLead(true);
    try {
      const res = await fetch("/api/broker/deals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          listingId: modalListing?.id || null,
          listingName: modalListing?.name || "Commercial Requirement",
          ...leadForm,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        showToast("Client lead & 14-day attribution locked!");
        setModalListing(null);
        setLeadForm({ ...leadForm, clientName: "", contactName: "", contactEmail: "", contactPhone: "", notes: "" });
        await loadWorkspace();
      } else {
        showToast(data.error || "Failed to register client lead.", "error");
      }
    } catch {
      showToast("Network error registering lead.", "error");
    } finally {
      setSubmittingLead(false);
    }
  }

  async function advanceDeal(dealId: string, dealStage: string) {
    try {
      const res = await fetch("/api/broker/deals", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: dealId, dealStage }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        showToast(`Deal moved to ${dealStage.replace(/_/g, " ")}.`);
        await loadWorkspace();
      } else {
        showToast(data.error || "Update failed.", "error");
      }
    } catch {
      showToast("Network error updating deal.", "error");
    }
  }

  const isApprovedBroker = application?.kycStatus === "approved" || Boolean(userInfo?.isSuperAdmin);

  function daysSince(dateStr?: string | null): number {
    if (!dateStr) return 0;
    const ms = Date.now() - new Date(dateStr).getTime();
    return Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 86400000) : 0;
  }

  function lockDaysRemaining(dateStr?: string | null): number {
    const elapsed = daysSince(dateStr);
    return Math.max(0, 14 - elapsed);
  }

  const availableCities = useMemo(() => {
    const set = new Set<string>();
    for (const l of listings) if (l.city) set.add(String(l.city));
    return Array.from(set).sort();
  }, [listings]);

  const filteredListings = useMemo(() => {
    const q = spaceQuery.trim().toLowerCase();
    return listings.filter((l) => {
      if (spaceCity !== "all" && String(l.city || "").toLowerCase() !== spaceCity.toLowerCase()) return false;
      if (!q) return true;
      return (
        String(l.name || "").toLowerCase().includes(q) ||
        String(l.locality || "").toLowerCase().includes(q) ||
        String(l.city || "").toLowerCase().includes(q) ||
        String(l.vertical || "").toLowerCase().includes(q)
      );
    });
  }, [listings, spaceQuery, spaceCity]);

  const navItems: Array<{ id: BrokerTab; label: string; icon: any; count?: number }> = [
    { id: "overview", label: "Overview", icon: LayoutDashboard },
    { id: "inventory", label: "Verified Spaces", icon: Building2, count: listings.length },
    { id: "leads", label: "Client Leads", icon: Users, count: enquiries.length },
    { id: "pipeline", label: "Deals & LOIs", icon: TrendingUp, count: deals.length },
    { id: "visits", label: "Site Visits", icon: Calendar, count: visits.length },
    { id: "commissions", label: "Commissions", icon: DollarSign },
    { id: "profile", label: "Profile & KYC", icon: UserCircle },
  ];

  const kycBadgeLabel = (application?.kycStatus || (userInfo?.isSuperAdmin ? "admin" : "pending")).replace(/_/g, " ").toUpperCase();

  return (
    <div className="min-h-screen bg-slate-50 font-sans flex">
      {toast && (
        <div
          className={`fixed bottom-6 right-6 z-50 px-4 py-3 rounded-xl text-xs font-bold shadow-2xl text-white flex items-center gap-2 ${
            toast.type === "error" ? "bg-rose-600" : "bg-slate-900"
          }`}
        >
          {toast.type === "error" ? <AlertCircle size={15} /> : <CheckCircle2 size={15} />}
          <span>{toast.text}</span>
        </div>
      )}

      {/* Left Dark Sidebar (Fixed to viewport — never scrolls away) */}
      <aside className="hidden md:flex md:fixed md:inset-y-0 md:left-0 z-30 w-64 shrink-0 bg-slate-900 text-slate-100 flex-col border-r border-slate-800 h-screen">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center gap-2.5">
          <Link href="/marketplace" className="flex items-center gap-2.5 min-w-0">
            <img src="/logo-removebg-preview.png" alt="OfficeX Logo" className="h-7 w-auto object-contain shrink-0" />
            <div className="min-w-0">
              <div className="font-black text-sm text-white leading-tight tracking-tight">OfficeX</div>
              <span className="inline-block px-1.5 py-0.5 rounded bg-[#0F8B7D] text-white text-[9px] font-black uppercase tracking-wider mt-0.5">
                Broker Portal
              </span>
            </div>
          </Link>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto text-xs font-bold">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl transition cursor-pointer ${
                  isActive
                    ? "bg-[#0F8B7D] text-white shadow-sm"
                    : "text-slate-300 hover:bg-slate-800 hover:text-white"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon size={15} />
                  <span>{item.label}</span>
                </span>
                {typeof item.count === "number" && (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                      isActive ? "bg-white/20 text-white" : "bg-slate-800 text-slate-300"
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800 space-y-2.5 text-xs">
          {(application || userInfo) && (
            <div className="p-3 rounded-xl bg-slate-800/80 border border-slate-700 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <p className="font-bold text-white truncate">
                  {application?.companyName || userInfo?.name || "Broker Partner"}
                </p>
                <span
                  className={`px-1.5 py-0.5 rounded text-[8px] font-black uppercase shrink-0 ${
                    isApprovedBroker ? "bg-emerald-500/20 text-emerald-300" : "bg-amber-500/20 text-amber-300"
                  }`}
                >
                  {isApprovedBroker ? "Approved" : "Pending"}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 truncate">{application?.email || userInfo?.email}</p>
            </div>
          )}

          <Link
            href="/marketplace/search"
            className="flex items-center justify-between px-3 py-2 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white font-semibold"
          >
            <span>Browse Marketplace</span>
            <ExternalLink size={13} />
          </Link>
          <Link
            href="/marketplace"
            className="flex items-center justify-between px-3 py-2 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white font-semibold"
          >
            <span>Exit Dashboard</span>
            <ArrowRight size={13} />
          </Link>
          <button
            type="button"
            onClick={() => performClientLogout("/marketplace")}
            className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-rose-300 hover:bg-rose-950/50 hover:text-rose-200 font-bold cursor-pointer"
          >
            <LogOut size={14} />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Right Main Area */}
      <div className="flex-1 min-w-0 flex flex-col md:pl-64">
        {/* Clean Single Sticky Top Bar */}
        <header className="bg-white border-b border-gray-200 px-4 sm:px-8 py-3.5 flex flex-wrap items-center justify-between gap-3 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <Link href="/marketplace" className="md:hidden shrink-0">
              <img src="/logo-removebg-preview.png" alt="OfficeX" className="h-6 w-auto object-contain" />
            </Link>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-black text-slate-900 truncate">
                {navItems.find((n) => n.id === activeTab)?.label || "Broker Dashboard"}
              </h1>
              <p className="text-[11px] text-slate-500 truncate">
                {userInfo?.email
                  ? `Account: ${userInfo.email} · KYC: ${kycBadgeLabel}`
                  : "OfficeX Channel Partner & Brokerage Console"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 relative">
            {/* Broker Alerts Bell */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  const next = !bellOpen;
                  setBellOpen(next);
                  if (next) loadAlerts();
                }}
                title="Lead & Commission Alerts"
                className="relative p-2 rounded-xl border border-gray-200 bg-white hover:bg-slate-50 text-slate-700 cursor-pointer"
              >
                <Bell size={15} />
                {alerts.length > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-rose-600 text-white text-[9px] font-black flex items-center justify-center">
                    {alerts.length > 9 ? "9+" : alerts.length}
                  </span>
                )}
              </button>
              {bellOpen && (
                <div className="absolute right-0 mt-2 w-80 bg-white rounded-2xl border border-gray-200 shadow-2xl z-40 overflow-hidden">
                  <div className="px-4 py-2.5 bg-slate-50 border-b border-gray-100 flex items-center justify-between">
                    <span className="text-xs font-black text-slate-900">Broker Alerts</span>
                    <button onClick={() => setBellOpen(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                      <X size={14} />
                    </button>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-gray-100">
                    {alerts.length === 0 ? (
                      <div className="p-5 text-center text-xs text-slate-400">No assigned leads or payouts yet.</div>
                    ) : (
                      alerts.map((a) => (
                        <button
                          key={a.id}
                          type="button"
                          onClick={() => {
                            setBellOpen(false);
                            if (a.tag === "COMMISSION PAID") setActiveTab("commissions");
                            else if (a.tag === "VISIT TOMORROW" || a.tag === "VISIT TODAY") setActiveTab("visits");
                            else setActiveTab("leads");
                          }}
                          className="w-full text-left px-4 py-3 hover:bg-teal-50/50 transition cursor-pointer"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="px-1.5 py-0.5 rounded bg-teal-50 text-[#0F8B7D] text-[9px] font-black uppercase">
                              {a.tag}
                            </span>
                            <span className="text-[10px] text-slate-400">{a.time}</span>
                          </div>
                          <p className="text-xs font-bold text-slate-900 mt-1">{a.title}</p>
                          <p className="text-[11px] text-slate-500 mt-0.5">{a.message}</p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={loadWorkspace}
              className="px-3 py-1.5 rounded-xl border border-gray-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
              <span className="hidden sm:inline">Refresh</span>
            </button>

            <button
              type="button"
              disabled={!isApprovedBroker || Boolean(authError)}
              onClick={() => setModalListing({ id: null, name: "Multi-Property Commercial Requirement" })}
              title={isApprovedBroker ? "Register a client lead with 14-day attribution lock" : "Admin RERA KYC approval required"}
              className="px-4 py-2 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white text-xs font-bold flex items-center gap-1.5 shadow-sm transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Plus size={14} />
              <span className="hidden sm:inline">{isApprovedBroker ? "Register Client Lead" : "KYC Pending"}</span>
              <span className="sm:hidden">Lead</span>
            </button>
          </div>
        </header>

        {/* Mobile Tab Strip */}
        <div className="md:hidden flex overflow-x-auto gap-1.5 px-4 py-2 bg-white border-b border-gray-200 text-xs font-bold">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 shrink-0 cursor-pointer ${
                  isActive ? "bg-[#0F8B7D] text-white" : "bg-slate-100 text-slate-700"
                }`}
              >
                <Icon size={13} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-8 py-6 space-y-6">
          {authError === "unauth" ? (
            <div className="bg-amber-50 border border-amber-200 rounded-2xl p-8 text-center space-y-3">
              <LogIn size={28} className="mx-auto text-amber-700" />
              <h3 className="text-base font-black text-amber-950">Sign in to open the Broker Portal</h3>
              <p className="text-xs text-amber-800 max-w-md mx-auto">
                Sign in with your Broker / Channel Partner account, or complete the 4-step registration first.
              </p>
              <div className="flex justify-center gap-3 pt-2">
                <Link href="/login?redirect=/broker" className="px-5 py-2.5 rounded-xl bg-amber-900 text-white text-xs font-bold">
                  Sign In
                </Link>
                <Link href="/broker/register" className="px-5 py-2.5 rounded-xl border border-amber-300 bg-white text-amber-900 text-xs font-bold">
                  Register as Broker
                </Link>
              </div>
            </div>
          ) : authError === "no_application" ? (
            <div className="bg-teal-50 border border-teal-200 rounded-2xl p-8 text-center space-y-3">
              <UserCircle size={30} className="mx-auto text-[#0F8B7D]" />
              <h3 className="text-base font-black text-[#064E46]">Complete your Broker registration first</h3>
              <p className="text-xs text-slate-600 max-w-md mx-auto">
                You&apos;re signed in — submit your 4-step Partner &amp; KYC profile to unlock your Broker Dashboard.
              </p>
              <Link
                href="/broker/register"
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white text-xs font-bold"
              >
                Complete Broker Registration <ArrowRight size={13} />
              </Link>
            </div>
          ) : loading ? (
            <div className="py-20 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 size={18} className="animate-spin text-[#0F8B7D]" /> Loading Broker Portal...
            </div>
          ) : (
            <>
              {/* KYC Status Banner (shown on Overview & Profile) */}
              {(activeTab === "overview" || activeTab === "profile") && (
                <div
                  className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    isApprovedBroker ? "bg-white border-gray-200" : "bg-amber-50 border-amber-300"
                  }`}
                >
                  <div className="flex items-center gap-3">
                    {isApprovedBroker ? (
                      <ShieldCheck size={22} className="text-emerald-600 shrink-0" />
                    ) : (
                      <AlertCircle size={22} className="text-amber-600 shrink-0" />
                    )}
                    <div>
                      <p className="text-sm font-bold text-slate-900">
                        {application?.companyName || userInfo?.name || "Broker Partner Workspace"}
                        <span
                          className={`ml-2 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                            isApprovedBroker
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : "bg-amber-100 text-amber-900 border-amber-300"
                          }`}
                        >
                          KYC: {kycBadgeLabel}
                        </span>
                      </p>
                      <p className="text-xs text-slate-600 mt-0.5">
                        {isApprovedBroker
                          ? `${application?.reraRegistrationNo ? `RERA: ${application.reraRegistrationNo} · ` : ""}Default brokerage rate: ${defaultCommPct}% of annual TCV (or custom rate agreed by Admin per deal).`
                          : "Admin RERA KYC approval is required before you can register client leads or receive Round-Robin leads."}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab("profile")}
                    className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold whitespace-nowrap cursor-pointer"
                  >
                    View Profile &amp; KYC
                  </button>
                </div>
              )}

              {/* TAB 1: OVERVIEW */}
              {activeTab === "overview" && (
                <div className="space-y-6">
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                    <div className="bg-white rounded-2xl border border-gray-200 p-4">
                      <span className="text-[11px] font-bold text-slate-400 uppercase">Client Leads</span>
                      <p className="text-2xl font-black text-slate-900 mt-1">{enquiries.length}</p>
                      <span className="text-[10px] text-slate-500">14-day lock protected</span>
                    </div>
                    <div className="bg-white rounded-2xl border border-gray-200 p-4">
                      <span className="text-[11px] font-bold text-slate-400 uppercase">Active Deals</span>
                      <p className="text-2xl font-black text-slate-900 mt-1">{deals.length}</p>
                      <span className="text-[10px] text-slate-500">TCV: ₹{Math.round(commissionSummary.totalTcv).toLocaleString("en-IN")}</span>
                    </div>
                    <div className="bg-white rounded-2xl border border-gray-200 p-4">
                      <span className="text-[11px] font-bold text-slate-400 uppercase">Scheduled Tours</span>
                      <p className="text-2xl font-black text-slate-900 mt-1">{visits.length}</p>
                      <span className="text-[10px] text-slate-500">Site visits coordinated</span>
                    </div>
                    <div className="bg-white rounded-2xl border border-gray-200 p-4">
                      <span className="text-[11px] font-bold text-slate-400 uppercase">Earned Brokerage</span>
                      <p className="text-2xl font-black text-[#0F8B7D] mt-1">
                        ₹{Math.round(commissionSummary.earnedCommission).toLocaleString("en-IN")}
                      </p>
                      <span className="text-[10px] text-slate-500">
                        Paid: ₹{Math.round(commissionSummary.paidCommission).toLocaleString("en-IN")}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                    <div className="lg:col-span-2 bg-white rounded-2xl border border-gray-200 p-6 space-y-4">
                      <h2 className="text-sm font-black text-slate-900">Quick Actions</h2>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                        <button
                          type="button"
                          onClick={() => setActiveTab("inventory")}
                          className="p-4 rounded-xl border border-teal-200 bg-teal-50/60 hover:bg-teal-100/60 text-left transition space-y-1 cursor-pointer"
                        >
                          <Building2 size={18} className="text-[#0F8B7D]" />
                          <p className="font-bold text-slate-900">Pitch Spaces ({listings.length})</p>
                          <p className="text-[11px] text-slate-600">Broker-eligible verified properties</p>
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveTab("leads")}
                          className="p-4 rounded-xl border border-gray-200 hover:bg-slate-50 text-left transition space-y-1 cursor-pointer"
                        >
                          <Users size={18} className="text-blue-600" />
                          <p className="font-bold text-slate-900">My Client Leads ({enquiries.length})</p>
                          <p className="text-[11px] text-slate-600">Assigned leads &amp; owner contacts</p>
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveTab("commissions")}
                          className="p-4 rounded-xl border border-gray-200 hover:bg-slate-50 text-left transition space-y-1 cursor-pointer"
                        >
                          <DollarSign size={18} className="text-emerald-600" />
                          <p className="font-bold text-slate-900">Commission Ledger</p>
                          <p className="text-[11px] text-slate-600">Pending &amp; paid payouts</p>
                        </button>
                      </div>
                    </div>

                    <div className="bg-white rounded-2xl border border-gray-200 p-6 space-y-3 text-xs">
                      <h2 className="text-sm font-black text-slate-900">How Broker Deals Work</h2>
                      <ol className="space-y-2 text-slate-600 list-decimal list-inside">
                        <li>Receive a lead (Admin Round-Robin) or register your own client.</li>
                        <li>See <b>Client</b> + <b>Owner / OfficeX Desk</b> contact in <b>Client Leads</b>.</li>
                        <li>Coordinate the site visit &amp; update stage in <b>Deals &amp; LOIs</b>.</li>
                        <li>Owner / Admin issues LOI &amp; finalizes the lease.</li>
                        <li>Admin releases brokerage &amp; shares TX ref in <b>Commissions</b>.</li>
                      </ol>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 2: VERIFIED SPACES */}
              {activeTab === "inventory" && (
                <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
                    <div className="relative flex-1 max-w-md">
                      <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                      <input
                        value={spaceQuery}
                        onChange={(e) => setSpaceQuery(e.target.value)}
                        placeholder="Search by space name, locality, city, or type..."
                        className="w-full pl-9 pr-3 py-2 rounded-xl border border-gray-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-[#0F8B7D]"
                      />
                    </div>
                    <div className="flex items-center gap-2 text-xs">
                      <select
                        value={spaceCity}
                        onChange={(e) => setSpaceCity(e.target.value)}
                        className="px-3 py-2 rounded-xl border border-gray-200 bg-white font-semibold"
                      >
                        <option value="all">All Cities ({listings.length})</option>
                        {availableCities.map((c) => (
                          <option key={c} value={c}>{c}</option>
                        ))}
                      </select>
                      <span className="text-[11px] text-slate-500 hidden sm:inline">
                        Direct-Only spaces are hidden automatically
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {filteredListings.length === 0 ? (
                      <div className="col-span-full bg-white rounded-2xl border border-dashed border-gray-300 p-8 text-center text-xs text-slate-500">
                        No matching broker-eligible spaces found.
                      </div>
                    ) : (
                      filteredListings.map((l) => (
                        <div key={l.id} className="bg-white rounded-2xl border border-gray-200 p-4 flex flex-col justify-between space-y-3 text-xs">
                          <div>
                            <div className="flex items-center justify-between gap-2">
                              <span className="px-2 py-0.5 rounded bg-teal-50 text-[#0F8B7D] font-bold text-[10px] uppercase">
                                {String(l.vertical || "commercial").replace(/_/g, " ")}
                              </span>
                              <span className="text-[10px] font-bold text-emerald-700">Brokers Welcome</span>
                            </div>
                            <h4 className="font-bold text-slate-900 text-sm mt-2">{l.name}</h4>
                            <p className="text-slate-500 flex items-center gap-1 mt-0.5">
                              <MapPin size={11} /> {l.locality ? `${l.locality}, ` : ""}{l.city}
                            </p>
                            <p className="font-black text-slate-900 mt-2">
                              {l.startingPrice ? `₹${Number(l.startingPrice).toLocaleString("en-IN")}${l.startingPriceUnit === "per_sqft_month" ? "/sq.ft./mo" : "/mo"}` : "On Request"}
                              {l.totalSeats ? ` · ${l.totalSeats} seats` : ""}
                              {l.totalAreaSqft ? ` · ${Number(l.totalAreaSqft).toLocaleString("en-IN")} sq.ft.` : ""}
                            </p>
                          </div>
                          <button
                            disabled={!isApprovedBroker}
                            onClick={() => setModalListing(l)}
                            className="w-full py-2 rounded-xl bg-[#192A56] hover:bg-[#122044] text-white font-bold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            {isApprovedBroker ? "Register Client Lead" : "Awaiting RERA KYC Approval"}
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {/* TAB 3: CLIENT LEADS */}
              {activeTab === "leads" && (
                <div className="bg-white rounded-2xl border border-gray-200 overflow-x-auto text-xs">
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-slate-50 text-[10px] uppercase font-bold text-slate-400 border-b border-gray-200">
                      <tr>
                        <th className="p-3.5 pl-5">Client Contact</th>
                        <th className="p-3.5">Space &amp; Requirement</th>
                        <th className="p-3.5">Property Owner / Coordinator</th>
                        <th className="p-3.5">14-Day Lock</th>
                        <th className="p-3.5 pr-5">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {enquiries.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="p-10 text-center text-slate-500">
                            No client leads assigned or registered yet. Assigned Round-Robin leads will appear here.
                          </td>
                        </tr>
                      ) : (
                        enquiries.map((e) => {
                          const rem = lockDaysRemaining(e.updatedAt || e.createdAt);
                          return (
                            <tr key={e.id} className="align-top hover:bg-slate-50/60">
                              <td className="p-3.5 pl-5">
                                <div className="font-bold text-slate-900">{e.companyName || e.seekerName}</div>
                                <div className="text-[11px] text-slate-600">{e.seekerName}</div>
                                <div className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5">
                                  <Phone size={10} /> {e.seekerPhone || "—"}
                                </div>
                                <div className="text-[11px] text-slate-500 flex items-center gap-1">
                                  <Mail size={10} /> {e.seekerEmail || "—"}
                                </div>
                              </td>
                              <td className="p-3.5">
                                <div className="font-bold text-slate-800">{e.listingName || "General Requirement"}</div>
                                <div className="text-[11px] text-slate-500">{e.city || "—"}</div>
                                <div className="text-[11px] text-slate-600 mt-1">
                                  {e.seatsRequired || "—"} seats
                                  {e.budget
                                    ? ` · ${/^\d+(\.\d+)?$/.test(String(e.budget).trim()) ? `₹${Math.round(Number(e.budget)).toLocaleString("en-IN")}` : e.budget}`
                                    : ""}
                                </div>
                                {e.notes && <div className="text-[10px] text-slate-500 mt-1 max-w-[220px]">{e.notes}</div>}
                              </td>
                              <td className="p-3.5">
                                <OwnerContactCell oc={e.ownerContact} />
                              </td>
                              <td className="p-3.5">
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                    rem > 3
                                      ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                      : rem > 0
                                      ? "bg-amber-50 text-amber-800 border border-amber-200"
                                      : "bg-slate-100 text-slate-600 border border-slate-200"
                                  }`}
                                >
                                  <Lock size={10} /> {rem > 0 ? `${rem}d left` : "Expired"}
                                </span>
                              </td>
                              <td className="p-3.5 pr-5">
                                <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-800 font-bold text-[10px] uppercase">
                                  {String(e.status || "new").replace(/_/g, " ")}
                                </span>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {/* TAB 4: DEALS & LOIs */}
              {activeTab === "pipeline" && (
                <div className="bg-white rounded-2xl border border-gray-200 overflow-x-auto text-xs">
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-slate-50 text-[10px] uppercase font-bold text-slate-400 border-b border-gray-200">
                      <tr>
                        <th className="p-3.5 pl-5">Client</th>
                        <th className="p-3.5">Property Owner / Coordinator</th>
                        <th className="p-3.5">TCV (Annual)</th>
                        <th className="p-3.5">Est. Brokerage</th>
                        <th className="p-3.5">LOI / Lease</th>
                        <th className="p-3.5 pr-5">Pipeline Stage</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {deals.length === 0 ? (
                        <tr><td colSpan={6} className="p-8 text-center text-slate-500">No attributed deals registered yet.</td></tr>
                      ) : (
                        deals.map((d) => (
                          <tr key={d.id} className="align-top">
                            <td className="p-3.5 pl-5 font-bold text-slate-900">
                              <div>{d.clientName}</div>
                              <div className="text-[10px] font-medium text-slate-500 mt-0.5">{d.notes || "Marketplace Deal"}</div>
                              {(() => {
                                const age = daysSince(d.updatedAt || d.createdAt);
                                if (["negotiation", "loi_issued"].includes(d.dealStage) && age >= 14) {
                                  return <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[9px] font-black uppercase">SLA &gt;14d ({age}d)</span>;
                                }
                                if (["inquiry", "visit_scheduled"].includes(d.dealStage) && age >= 7) {
                                  return <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[9px] font-black uppercase">Stale ({age}d)</span>;
                                }
                                return null;
                              })()}
                            </td>
                            <td className="p-3.5"><OwnerContactCell oc={d.ownerContact} /></td>
                            <td className="p-3.5 font-semibold">₹{Number(d.dealValue || 0).toLocaleString("en-IN")}</td>
                            <td className="p-3.5 font-bold text-[#0F8B7D]">
                              ₹{Number(d.commissionAmount || 0).toLocaleString("en-IN")}
                              <span className="block text-[10px] text-slate-500 font-medium">{d.commissionRate}% of TCV</span>
                            </td>
                            <td className="p-3.5 text-[11px]">
                              {d.leaseData?.leaseRef ? (
                                <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-mono font-bold">
                                  {d.leaseData.leaseRef}
                                </span>
                              ) : d.loiData?.loiRef ? (
                                <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 font-bold">
                                  {d.loiData.loiRef} ({d.loiData.status})
                                </span>
                              ) : (
                                <span className="text-slate-400">Pending</span>
                              )}
                            </td>
                            <td className="p-3.5 pr-5">
                              <select
                                value={d.dealStage}
                                disabled={d.dealStage === "closed_won"}
                                onChange={(e) => advanceDeal(d.id, e.target.value)}
                                className="px-2.5 py-1 rounded-lg border border-gray-200 bg-slate-50 font-bold text-[11px]"
                              >
                                <option value="inquiry">Inquiry</option>
                                <option value="visit_scheduled">Site Visit Scheduled</option>
                                <option value="visit_completed">Visit Completed</option>
                                <option value="negotiation">Negotiation / LOI</option>
                                <option value="loi_issued">LOI Issued</option>
                                {d.dealStage === "closed_won" && <option value="closed_won">Closed Won</option>}
                                <option value="closed_lost">Closed Lost</option>
                              </select>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {/* TAB 5: SITE VISITS */}
              {activeTab === "visits" && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  {visits.length === 0 ? (
                    <div className="col-span-full bg-white rounded-2xl border border-dashed border-gray-300 p-8 text-center text-slate-500">
                      No client site visits scheduled yet.
                    </div>
                  ) : (
                    visits.map((v) => (
                      <div key={v.id} className="bg-white rounded-2xl border border-gray-200 p-4 space-y-1.5">
                        <div className="flex justify-between">
                          <span className="px-2 py-0.5 rounded bg-teal-600 text-white font-bold text-[10px]">
                            {v.scheduledDate} · {v.scheduledTime}
                          </span>
                          <span className="font-bold uppercase text-teal-800 text-[10px]">{v.status}</span>
                        </div>
                        <p className="font-bold text-slate-900 text-sm">{v.visitorName}</p>
                        <p className="text-slate-500">{v.visitorEmail} · {v.visitorPhone}</p>
                        {(v.rating || v.feedback) && (
                          <div className="mt-1.5 p-2 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-700">
                            {v.rating ? <span className="font-bold text-amber-600 mr-1.5">{"★".repeat(v.rating)} ({v.rating}/5)</span> : null}
                            {v.feedback ? <span>{v.feedback}</span> : null}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* TAB 6: COMMISSIONS */}
              {activeTab === "commissions" && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                    <div className="bg-white rounded-2xl border border-gray-200 p-4">
                      <span className="text-[10px] font-bold text-slate-400 uppercase">Won TCV</span>
                      <p className="text-xl font-black text-slate-900 mt-1">₹{Math.round(commissionSummary.wonTcv).toLocaleString("en-IN")}</p>
                    </div>
                    <div className="bg-white rounded-2xl border border-gray-200 p-4">
                      <span className="text-[10px] font-bold text-slate-400 uppercase">Earned Brokerage</span>
                      <p className="text-xl font-black text-[#0F8B7D] mt-1">₹{Math.round(commissionSummary.earnedCommission).toLocaleString("en-IN")}</p>
                    </div>
                    <div className="bg-amber-50 rounded-2xl border border-amber-200 p-4">
                      <span className="text-[10px] font-bold text-amber-800 uppercase">Pending Payout</span>
                      <p className="text-xl font-black text-amber-900 mt-1">₹{Math.round(commissionSummary.pendingCommission).toLocaleString("en-IN")}</p>
                    </div>
                    <div className="bg-emerald-50 rounded-2xl border border-emerald-200 p-4">
                      <span className="text-[10px] font-bold text-emerald-800 uppercase">Paid Out</span>
                      <p className="text-xl font-black text-emerald-900 mt-1">₹{Math.round(commissionSummary.paidCommission).toLocaleString("en-IN")}</p>
                    </div>
                  </div>

                  <div className="bg-white rounded-2xl border border-gray-200 overflow-x-auto text-xs">
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-slate-50 text-[10px] uppercase font-bold text-slate-400 border-b border-gray-200">
                        <tr>
                          <th className="p-3.5 pl-5">Client</th>
                          <th className="p-3.5">Stage</th>
                          <th className="p-3.5">TCV</th>
                          <th className="p-3.5">Rate</th>
                          <th className="p-3.5">Brokerage Fee</th>
                          <th className="p-3.5">Payout Status</th>
                          <th className="p-3.5 pr-5">TX Ref</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {deals.length === 0 ? (
                          <tr><td colSpan={7} className="p-8 text-center text-slate-500">No commission entries yet.</td></tr>
                        ) : (
                          deals.map((d) => (
                            <tr key={d.id}>
                              <td className="p-3.5 pl-5 font-bold text-slate-900">{d.clientName}</td>
                              <td className="p-3.5 uppercase font-bold text-[11px]">{String(d.dealStage || "").replace(/_/g, " ")}</td>
                              <td className="p-3.5">₹{Number(d.dealValue || 0).toLocaleString("en-IN")}</td>
                              <td className="p-3.5 font-semibold">{d.commissionRate || 0}%</td>
                              <td className="p-3.5 font-bold text-[#0F8B7D]">₹{Number(d.commissionAmount || 0).toLocaleString("en-IN")}</td>
                              <td className="p-3.5">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                    d.commissionPayoutStatus === "paid"
                                      ? "bg-emerald-100 text-emerald-800"
                                      : "bg-amber-50 text-amber-800 border border-amber-200"
                                  }`}
                                >
                                  {d.commissionPayoutStatus || "pending"}
                                </span>
                              </td>
                              <td className="p-3.5 pr-5 font-mono text-slate-500">{d.commissionTxId || "—"}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* TAB 7: PROFILE & KYC */}
              {activeTab === "profile" && (
                <div className="bg-white rounded-2xl border border-gray-200 p-6 space-y-5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 pb-4">
                    <div>
                      <h2 className="text-base font-black text-slate-900">Partner Profile &amp; KYC Details</h2>
                      <p className="text-slate-500 mt-0.5">Update any field directly here — used for verification, city/area Round-Robin matching, and payouts.</p>
                    </div>
                    {application && !editingProfile && (
                      <button
                        type="button"
                        onClick={startEditingProfile}
                        className="px-4 py-2 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        Edit Profile
                      </button>
                    )}
                    {editingProfile && (
                      <button
                        type="button"
                        onClick={() => setEditingProfile(false)}
                        className="px-4 py-2 rounded-xl border border-gray-200 hover:bg-slate-50 text-slate-700 font-bold cursor-pointer"
                      >
                        Cancel
                      </button>
                    )}
                  </div>

                  {!application ? (
                    <div className="space-y-3">
                      <p className="text-slate-500">No broker application submitted yet for {userInfo?.email}.</p>
                      <Link href="/broker/register" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0F8B7D] text-white font-bold">
                        Complete Registration <ArrowRight size={13} />
                      </Link>
                    </div>
                  ) : editingProfile ? (
                    <form onSubmit={handleSaveProfile} className="space-y-5">
                      {/* Basic Details */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                        <div>
                          <label className="text-[10px] font-bold uppercase text-slate-400 block mb-1">Partner Type</label>
                          <select
                            value={profileForm.brokerType}
                            onChange={(e) => setProfileForm({ ...profileForm, brokerType: e.target.value })}
                            className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-white font-semibold"
                          >
                            <option value="FIRM">Brokerage Firm / Agency</option>
                            <option value="CHANNEL_PARTNER">Channel Partner / IPC</option>
                            <option value="INDIVIDUAL">Individual Broker</option>
                          </select>
                        </div>
                        <div>
                          <label className="text-[10px] font-bold uppercase text-slate-400 block mb-1">
                            {profileForm.brokerType === "INDIVIDUAL" ? "Your Name / Brand *" : "Firm / Company Name *"}
                          </label>
                          <input
                            required
                            value={profileForm.companyName}
                            onChange={(e) => setProfileForm({ ...profileForm, companyName: e.target.value })}
                            className="w-full px-3 py-2 rounded-xl border border-gray-200"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] font-bold uppercase text-slate-400 block mb-1">Contact Person *</label>
                          <input
                            required
                            value={profileForm.contactPerson}
                            onChange={(e) => setProfileForm({ ...profileForm, contactPerson: e.target.value })}
                            className="w-full px-3 py-2 rounded-xl border border-gray-200"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] font-bold uppercase text-slate-400 block mb-1">Email (Account)</label>
                          <input disabled value={application.email || ""} className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-slate-50 text-slate-500" />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="text-[10px] font-bold uppercase text-slate-400 block mb-1">Phone Number</label>
                          <div className="flex gap-2">
                            <select
                              value={profileForm.phoneCode}
                              onChange={(e) => {
                                const next = COUNTRY_CODES.find((c) => c.code === e.target.value) || COUNTRY_CODES[0];
                                setProfileForm({
                                  ...profileForm,
                                  phoneCode: e.target.value,
                                  phoneLocal: profileForm.phoneLocal.slice(0, next.maxDigits),
                                });
                              }}
                              className="px-2.5 py-2 rounded-xl border border-gray-200 bg-white font-semibold"
                            >
                              {COUNTRY_CODES.map((c) => (
                                <option key={c.code} value={c.code}>{c.label}</option>
                              ))}
                            </select>
                            <input
                              value={profileForm.phoneLocal}
                              onChange={(e) => {
                                const max = (COUNTRY_CODES.find((c) => c.code === profileForm.phoneCode) || COUNTRY_CODES[0]).maxDigits;
                                setProfileForm({ ...profileForm, phoneLocal: e.target.value.replace(/\D/g, "").slice(0, max) });
                              }}
                              placeholder="10-digit number"
                              className="flex-1 px-3 py-2 rounded-xl border border-gray-200"
                            />
                          </div>
                        </div>
                      </div>

                      {/* RERA, Tax & Banking */}
                      <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                        <label className="flex items-center gap-2 font-bold text-slate-800 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={profileForm.reraApplicable}
                            onChange={(e) => setProfileForm({ ...profileForm, reraApplicable: e.target.checked, reraRegistrationNo: e.target.checked ? profileForm.reraRegistrationNo : "" })}
                            className="w-4 h-4 accent-[#0F8B7D]"
                          />
                          I have a RERA Registration
                        </label>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                          {profileForm.reraApplicable && (
                            <div>
                              <label className="text-[10px] font-bold uppercase text-slate-400 block mb-1">RERA No. *</label>
                              <input
                                value={profileForm.reraRegistrationNo}
                                maxLength={20}
                                onChange={(e) => setProfileForm({ ...profileForm, reraRegistrationNo: e.target.value.toUpperCase().replace(/\s/g, "") })}
                                className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-white font-mono"
                              />
                              <span className="text-[10px] text-slate-500">6–20 chars, no spaces</span>
                            </div>
                          )}
                          <div>
                            <label className="text-[10px] font-bold uppercase text-slate-400 block mb-1">PAN Number</label>
                            <input
                              value={profileForm.pan}
                              maxLength={10}
                              onChange={(e) => setProfileForm({ ...profileForm, pan: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })}
                              className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-white font-mono"
                            />
                            <span className="text-[10px] text-slate-500">Format: ABCDE1234F</span>
                          </div>
                          <div>
                            <label className="text-[10px] font-bold uppercase text-slate-400 block mb-1">GSTIN (Optional)</label>
                            <input
                              value={profileForm.gstin}
                              maxLength={15}
                              onChange={(e) => setProfileForm({ ...profileForm, gstin: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })}
                              className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-white font-mono"
                            />
                            <span className="text-[10px] text-slate-500">15 characters</span>
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="text-[10px] font-bold uppercase text-slate-400 block mb-1">Bank Last 4</label>
                              <input
                                value={profileForm.bankAccountLast4}
                                maxLength={4}
                                onChange={(e) => setProfileForm({ ...profileForm, bankAccountLast4: e.target.value.replace(/\D/g, "").slice(0, 4) })}
                                className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-white font-mono"
                              />
                            </div>
                            <div>
                              <label className="text-[10px] font-bold uppercase text-slate-400 block mb-1">IFSC</label>
                              <input
                                value={profileForm.bankIfsc}
                                maxLength={11}
                                onChange={(e) => setProfileForm({ ...profileForm, bankIfsc: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })}
                                className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-white font-mono"
                              />
                            </div>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                          {profileForm.reraApplicable && (
                            <label className="flex items-center justify-between px-3 py-2 rounded-xl border border-dashed border-slate-300 bg-white cursor-pointer hover:border-[#0F8B7D]">
                              <span className="truncate text-[11px] font-semibold text-slate-700">
                                {newReraDoc ? `New RERA: ${newReraDoc.fileName}` : "Replace RERA Certificate (optional, ≤2 MB)"}
                              </span>
                              <span className="px-2 py-0.5 rounded bg-slate-100 text-[10px] font-bold shrink-0 ml-2">Choose</span>
                              <input type="file" accept=".pdf,image/*" className="hidden" onChange={(e) => handleDocPick(e, "rera")} />
                            </label>
                          )}
                          <label className="flex items-center justify-between px-3 py-2 rounded-xl border border-dashed border-slate-300 bg-white cursor-pointer hover:border-[#0F8B7D]">
                            <span className="truncate text-[11px] font-semibold text-slate-700">
                              {newPanDoc ? `New PAN: ${newPanDoc.fileName}` : "Replace PAN Card (optional, ≤2 MB)"}
                            </span>
                            <span className="px-2 py-0.5 rounded bg-slate-100 text-[10px] font-bold shrink-0 ml-2">Choose</span>
                            <input type="file" accept=".pdf,image/*" className="hidden" onChange={(e) => handleDocPick(e, "pan")} />
                          </label>
                        </div>
                      </div>

                      {/* Services, Cities & Business Areas */}
                      <div className="space-y-4">
                        <div>
                          <label className="text-[10px] font-bold uppercase text-slate-400 block mb-1.5">Services *</label>
                          <div className="flex flex-wrap gap-2">
                            {SERVICE_OPTIONS.map((srv) => {
                              const active = profileForm.services.includes(srv);
                              return (
                                <button
                                  key={srv}
                                  type="button"
                                  onClick={() =>
                                    setProfileForm({
                                      ...profileForm,
                                      services: active
                                        ? profileForm.services.filter((s) => s !== srv)
                                        : [...profileForm.services, srv],
                                    })
                                  }
                                  className={`px-3 py-2 rounded-xl border text-left cursor-pointer ${
                                    active ? "bg-[#0F8B7D] border-[#0F8B7D] text-white" : "bg-white border-gray-200 text-slate-700"
                                  }`}
                                >
                                  <span className="font-bold text-[11px] block">{srv.replace(/_/g, " ")}</span>
                                  <span className={`text-[10px] block mt-0.5 ${active ? "text-teal-50/90" : "text-slate-400"}`}>
                                    {SERVICE_DESCRIPTIONS[srv] || ""}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div>
                          <label className="text-[10px] font-bold uppercase text-slate-400 block mb-1.5">
                            Operating Cities * (used for Round-Robin Lead Matching)
                          </label>
                          <div className="flex flex-wrap gap-2">
                            {LIVE_MARKETPLACE_CITIES.map((cityOpt) => {
                              const cityName = cityOpt.name;
                              const active = profileForm.operatingCities.includes(cityName);
                              return (
                                <button
                                  key={cityName}
                                  type="button"
                                  onClick={() =>
                                    setProfileForm({
                                      ...profileForm,
                                      operatingCities: active
                                        ? profileForm.operatingCities.filter((c) => c !== cityName)
                                        : [...profileForm.operatingCities, cityName],
                                    })
                                  }
                                  className={`px-3.5 py-1.5 rounded-full border font-bold text-[11px] cursor-pointer ${
                                    active ? "bg-[#0F8B7D] border-[#0F8B7D] text-white" : "bg-white border-gray-200 text-slate-700"
                                  }`}
                                >
                                  {active ? "✓ " : ""}{cityName}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div>
                          <label className="text-[10px] font-bold uppercase text-slate-400 block mb-1.5">
                            Business Areas / Micro-Markets (Nearest-First Match)
                          </label>
                          {(() => {
                            const suggested = Array.from(
                              new Set(profileForm.operatingCities.flatMap((c) => getLocalitiesForCity(c)))
                            );
                            return suggested.length > 0 ? (
                              <div className="flex flex-wrap gap-1.5 mb-2">
                                {suggested.slice(0, 28).map((area) => {
                                  const active = profileForm.operatingMicroMarkets.includes(area);
                                  return (
                                    <button
                                      key={area}
                                      type="button"
                                      onClick={() =>
                                        setProfileForm({
                                          ...profileForm,
                                          operatingMicroMarkets: active
                                            ? profileForm.operatingMicroMarkets.filter((a) => a !== area)
                                            : [...profileForm.operatingMicroMarkets, area],
                                        })
                                      }
                                      className={`px-2.5 py-1 rounded-full border text-[11px] font-semibold cursor-pointer ${
                                        active ? "bg-teal-600 border-teal-600 text-white" : "bg-slate-50 border-slate-200 text-slate-600"
                                      }`}
                                    >
                                      {active ? "✓ " : ""}{area}
                                    </button>
                                  );
                                })}
                              </div>
                            ) : null;
                          })()}
                          <input
                            value={profileForm.customAreaInput}
                            onChange={(e) => setProfileForm({ ...profileForm, customAreaInput: e.target.value })}
                            placeholder="Add custom areas separated by commas (e.g. Cyber City, Golf Course Road)"
                            className="w-full px-3 py-2 rounded-xl border border-gray-200"
                          />
                        </div>

                        <div className={`grid grid-cols-1 ${profileForm.brokerType === "INDIVIDUAL" ? "sm:grid-cols-2" : "sm:grid-cols-3"} gap-3`}>
                          <div>
                            <label className="text-[10px] font-bold uppercase text-slate-400 block mb-1">Years of Experience</label>
                            <select
                              value={profileForm.yearsInBusiness}
                              onChange={(e) => setProfileForm({ ...profileForm, yearsInBusiness: e.target.value })}
                              className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-white"
                            >
                              <option value="">Select...</option>
                              <option value="1">Less than 2 years</option>
                              <option value="3">2 – 5 years</option>
                              <option value="7">5 – 10 years</option>
                              <option value="12">10+ years</option>
                            </select>
                          </div>
                          {profileForm.brokerType !== "INDIVIDUAL" && (
                            <div>
                              <label className="text-[10px] font-bold uppercase text-slate-400 block mb-1">Team Size</label>
                              <select
                                value={profileForm.teamSizeBand}
                                onChange={(e) => setProfileForm({ ...profileForm, teamSizeBand: e.target.value })}
                                className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-white"
                              >
                                <option>1-10</option>
                                <option>11-50</option>
                                <option>50+</option>
                              </select>
                            </div>
                          )}
                          <div>
                            <label className="text-[10px] font-bold uppercase text-slate-400 block mb-1">Typical Client Requirement</label>
                            <select
                              value={profileForm.typicalDealSizeBand}
                              onChange={(e) => setProfileForm({ ...profileForm, typicalDealSizeBand: e.target.value })}
                              className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-white"
                            >
                              <option value="">Select...</option>
                              <option>Small Team (1-25 Seats)</option>
                              <option>Mid-Size Office (25-100 Seats)</option>
                              <option>Large Floor (100-500 Seats)</option>
                              <option>Full Floor / Building (25,000+ sq.ft.)</option>
                            </select>
                          </div>
                        </div>
                      </div>

                      <div className="flex justify-end gap-2 pt-3 border-t border-gray-100">
                        <button
                          type="button"
                          onClick={() => setEditingProfile(false)}
                          className="px-4 py-2 rounded-xl border border-gray-200 font-bold text-slate-700 cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={savingProfile}
                          className="px-5 py-2 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white font-bold cursor-pointer disabled:opacity-60"
                        >
                          {savingProfile ? "Saving..." : "Save Profile Changes"}
                        </button>
                      </div>
                    </form>
                  ) : (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">Partner Type</span>
                          <span className="font-bold text-slate-900 mt-0.5 block">{application.brokerType}</span>
                        </div>
                        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">Name / Firm</span>
                          <span className="font-bold text-slate-900 mt-0.5 block">{application.companyName}</span>
                        </div>
                        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">Contact Person</span>
                          <span className="font-bold text-slate-900 mt-0.5 block">{application.contactPerson}</span>
                        </div>
                        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">Email</span>
                          <span className="font-bold text-slate-900 mt-0.5 block">{application.email}</span>
                        </div>
                        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">Phone</span>
                          <span className="font-bold text-slate-900 mt-0.5 block">{application.phone || "—"}</span>
                        </div>
                        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">RERA No.</span>
                          <span className="font-mono font-bold text-slate-900 mt-0.5 block">
                            {application.reraApplicable ? application.reraRegistrationNo || "Not provided" : "Not applicable"}
                          </span>
                        </div>
                        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">PAN / GSTIN</span>
                          <span className="font-mono font-bold text-slate-900 mt-0.5 block">
                            {application.pan || "—"} {application.gstin ? `· ${application.gstin}` : ""}
                          </span>
                        </div>
                        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">Payout Bank</span>
                          <span className="font-mono font-bold text-slate-900 mt-0.5 block">
                            {application.bankAccountLast4 ? `•••• ${application.bankAccountLast4}` : "—"}
                            {application.bankIfsc ? ` · ${application.bankIfsc}` : ""}
                          </span>
                        </div>
                        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">Experience / Deal Size</span>
                          <span className="font-bold text-slate-900 mt-0.5 block">
                            {application.yearsInBusiness ?? 0} yrs · {application.typicalDealSizeBand || "—"}
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="p-4 rounded-xl bg-teal-50/50 border border-teal-100">
                          <span className="text-[10px] font-bold uppercase text-teal-800 block mb-1.5">Operating Cities (Round-Robin Group)</span>
                          <div className="flex flex-wrap gap-1.5">
                            {(Array.isArray(application.operatingCities) && application.operatingCities.length > 0
                              ? application.operatingCities
                              : ["Not set"]
                            ).map((c: string) => (
                              <span key={c} className="px-2.5 py-1 rounded-full bg-white border border-teal-200 text-teal-900 font-bold text-[11px]">
                                {c}
                              </span>
                            ))}
                          </div>
                        </div>
                        <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                          <span className="text-[10px] font-bold uppercase text-slate-500 block mb-1.5">Business Areas (Nearest-First Match)</span>
                          <div className="flex flex-wrap gap-1.5">
                            {(Array.isArray(application.operatingMicroMarkets) && application.operatingMicroMarkets.length > 0
                              ? application.operatingMicroMarkets
                              : ["All areas in selected city"]
                            ).map((m: string) => (
                              <span key={m} className="px-2.5 py-1 rounded-full bg-white border border-slate-300 text-slate-700 font-semibold text-[11px]">
                                {m}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>

                      <div>
                        <span className="text-[10px] font-bold uppercase text-slate-400 block mb-2">Submitted KYC Documents</span>
                        {Array.isArray(application.docUrls) && application.docUrls.length > 0 ? (
                          <div className="flex flex-wrap gap-2">
                            {application.docUrls.map((doc: any, idx: number) => (
                              <span
                                key={`${doc.type}-${idx}`}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold text-[11px]"
                              >
                                <FileText size={13} /> {String(doc.type || "Document").toUpperCase()} attached
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="text-slate-500">No documents uploaded yet.</span>
                        )}
                      </div>

                      {application.adminNotes && (
                        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900">
                          <span className="font-bold block">Admin Review Note:</span>
                          <span>{application.adminNotes}</span>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </main>
      </div>

      {/* Register Client Lead Modal */}
      {modalListing && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border border-gray-200 max-w-lg w-full p-7 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <div>
                <h3 className="text-base font-black text-gray-900">Register Client Lead &amp; Visit</h3>
                <p className="text-xs text-gray-500">{modalListing.name}</p>
              </div>
              <button onClick={() => setModalListing(null)} className="text-gray-400 hover:text-gray-700 cursor-pointer">
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSubmitLead} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1">CLIENT COMPANY *</label>
                  <input required value={leadForm.clientName} onChange={(e) => setLeadForm({ ...leadForm, clientName: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-gray-200" />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1">CONTACT PERSON</label>
                  <input value={leadForm.contactName} onChange={(e) => setLeadForm({ ...leadForm, contactName: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-gray-200" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1">CLIENT EMAIL</label>
                  <input type="email" value={leadForm.contactEmail} onChange={(e) => setLeadForm({ ...leadForm, contactEmail: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-gray-200" />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1">CLIENT PHONE</label>
                  <input value={leadForm.contactPhone} onChange={(e) => setLeadForm({ ...leadForm, contactPhone: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-gray-200" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1">SEATS</label>
                  <input type="number" min={1} value={leadForm.seatsRequired} onChange={(e) => setLeadForm({ ...leadForm, seatsRequired: Math.max(1, Number(e.target.value) || 1) })} className="w-full px-3 py-2 rounded-xl border border-gray-200" />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1">MONTHLY BUDGET (INR)</label>
                  <input type="number" value={leadForm.monthlyBudget} onChange={(e) => setLeadForm({ ...leadForm, monthlyBudget: e.target.value })} placeholder="Auto from listing" className="w-full px-3 py-2 rounded-xl border border-gray-200" />
                </div>
              </div>
              <label className="flex items-center gap-2 pt-1 cursor-pointer">
                <input type="checkbox" checked={leadForm.scheduleVisit} onChange={(e) => setLeadForm({ ...leadForm, scheduleVisit: e.target.checked })} className="w-4 h-4 accent-[#0F8B7D]" />
                <span className="font-bold text-gray-800">Also schedule a guided site visit</span>
              </label>
              {leadForm.scheduleVisit && (
                <div className="grid grid-cols-2 gap-3">
                  <input type="date" value={leadForm.visitDate} onChange={(e) => setLeadForm({ ...leadForm, visitDate: e.target.value })} className="px-3 py-2 rounded-xl border border-gray-200" />
                  <select value={leadForm.visitTime} onChange={(e) => setLeadForm({ ...leadForm, visitTime: e.target.value })} className="px-3 py-2 rounded-xl border border-gray-200 bg-white">
                    <option>10:00 AM - 11:00 AM</option>
                    <option>11:00 AM - 12:00 PM</option>
                    <option>02:00 PM - 03:00 PM</option>
                    <option>04:00 PM - 05:00 PM</option>
                  </select>
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalListing(null)} className="px-4 py-2 rounded-xl border border-gray-200 font-bold text-gray-600 cursor-pointer">Cancel</button>
                <button type="submit" disabled={submittingLead} className="px-5 py-2 rounded-xl bg-[#0F8B7D] text-white font-bold cursor-pointer disabled:opacity-60">
                  {submittingLead ? "Saving..." : "Register Attributed Lead"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
