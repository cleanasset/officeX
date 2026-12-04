"use client";

import React, { useState, useEffect, useRef } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Building2,
  Receipt,
  CreditCard,
  FileText,
  FolderLock,
  User,
  Menu,
  X,
  Bell,
  ChevronDown,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  LogOut,
  Sparkles,
  Home,
  FileCheck,
  Download,
  Lock,
  LifeBuoy,
  ShieldAlert
} from "lucide-react";

import { getClientAuthHeaders } from "@/lib/auth-storage";
import { exitDashboardToOfficeX } from "@/lib/auth-client";
import { formatPropertySpaceLabel, stripPropertyPrefix } from "@/lib/rent-roll/format-space-label";

export default function TenantPortalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [currentOccupant, setCurrentOccupant] = useState<any>(null);
  const [outstandingAmount, setOutstandingAmount] = useState<number>(0);
  const [nextDueDate, setNextDueDate] = useState<string | null>(null);
  const [primaryContract, setPrimaryContract] = useState<any>(null);
  const [ownerSubscribed, setOwnerSubscribed] = useState<boolean | null>(null);
  const [checkingSubscription, setCheckingSubscription] = useState(true);
  const [accessRestricted, setAccessRestricted] = useState(false);
  const [brandLogo, setBrandLogo] = useState<string>("");
  const [brandName, setBrandName] = useState<string>("");
  const [storedTenantName, setStoredTenantName] = useState<string>("");
  const [urlQuerySuffix, setUrlQuerySuffix] = useState<string>("");
  const [portalMenuOpen, setPortalMenuOpen] = useState(false);
  const portalMenuRef = useRef<HTMLDivElement>(null);
  const summaryInFlightRef = useRef(false);
  const lastSummaryFetchRef = useRef(0);

  const [propertyDecommissioned, setPropertyDecommissioned] = useState<{
    active: boolean;
    propertyName: string;
    message: string;
    countdown: number;
  }>({
    active: false,
    propertyName: "",
    message: "",
    countdown: 5,
  });

  function triggerPropertyDecommissioned(propertyName?: string, message?: string) {
    if (typeof window !== "undefined") {
      localStorage.removeItem("officex_tenant_occupant_id");
      localStorage.removeItem("officex_tenant_name");
      localStorage.removeItem("officex_tenant_email");
      localStorage.removeItem("officex_active_property");
      sessionStorage.clear();
      document.cookie = "officex_tenant_id=; path=/; max-age=0";
    }

    setPropertyDecommissioned((prev) => {
      if (prev.active) return prev;
      return {
        active: true,
        propertyName: propertyName || "Commercial Property",
        message: message || "The property owner has deleted or decommissioned this commercial property. Associated leases and your tenant portal session have been deactivated.",
        countdown: 5,
      };
    });
  }

  // Live countdown timer for auto-redirect
  useEffect(() => {
    if (!propertyDecommissioned.active) return;
    if (propertyDecommissioned.countdown <= 0) {
      window.location.href = "/login?reason=property_deleted";
      return;
    }
    const timer = setTimeout(() => {
      setPropertyDecommissioned((prev) => ({
        ...prev,
        countdown: prev.countdown - 1,
      }));
    }, 1000);
    return () => clearTimeout(timer);
  }, [propertyDecommissioned.active, propertyDecommissioned.countdown]);

  // Real-time Heartbeat Polling: Every 60s & on tab refocus (debounced) to avoid DB pool contention
  useEffect(() => {
    const heartbeat = setInterval(() => {
      if (!propertyDecommissioned.active) {
        const savedOccId = typeof window !== "undefined" ? localStorage.getItem("officex_tenant_occupant_id") || "" : "";
        loadPortalSummary(savedOccId || undefined);
      }
    }, 60000);

    const onRefocus = () => {
      if (
        !propertyDecommissioned.active &&
        typeof document !== "undefined" &&
        !document.hidden &&
        Date.now() - lastSummaryFetchRef.current >= 10000
      ) {
        const savedOccId = typeof window !== "undefined" ? localStorage.getItem("officex_tenant_occupant_id") || "" : "";
        loadPortalSummary(savedOccId || undefined);
      }
    };

    window.addEventListener("focus", onRefocus);
    document.addEventListener("visibilitychange", onRefocus);

    const onCustomDecommission = (e: any) => {
      triggerPropertyDecommissioned(e.detail?.property_name, e.detail?.message);
    };
    window.addEventListener("propertyDecommissioned", onCustomDecommission);

    return () => {
      clearInterval(heartbeat);
      window.removeEventListener("focus", onRefocus);
      document.removeEventListener("visibilitychange", onRefocus);
      window.removeEventListener("propertyDecommissioned", onCustomDecommission);
    };
  }, [propertyDecommissioned.active]);


  useEffect(() => {
    if (typeof window !== "undefined") {
      const bLogo = localStorage.getItem("officex_brand_logo") || localStorage.getItem("officex_org_logo") || "";
      const bName = localStorage.getItem("officex_brand_name") || localStorage.getItem("officex_company_name") || "";
      const tName = localStorage.getItem("officex_tenant_name") || localStorage.getItem("officex_user_name") || "";
      if (bLogo) setBrandLogo(bLogo);
      if (bName) setBrandName(bName);
      if (tName) setStoredTenantName(tName);
      setUrlQuerySuffix(window.location.search || "");
    }

    const handleClickOutside = (e: MouseEvent) => {
      if (portalMenuRef.current && !portalMenuRef.current.contains(e.target as Node)) {
        setPortalMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);

    const savedOccId = typeof window !== "undefined" ? localStorage.getItem("officex_tenant_occupant_id") || "" : "";
    loadPortalSummary(savedOccId || undefined);

    const handleOccChange = (e: any) => {
      loadPortalSummary(e.detail?.id);
    };
    window.addEventListener("occupantChanged", handleOccChange);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      window.removeEventListener("occupantChanged", handleOccChange);
    };
  }, []);

  async function loadPortalSummary(occId?: string) {
    if (summaryInFlightRef.current) return;
    summaryInFlightRef.current = true;
    lastSummaryFetchRef.current = Date.now();
    try {
      const searchParams = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
      const urlOccId = searchParams?.get("occupant_id") || "";
      const urlEmail = searchParams?.get("email") || "";
      const urlProp = searchParams?.get("prop") || "";

      if (urlProp && typeof window !== "undefined") {
        localStorage.setItem("officex_active_property", urlProp);
      }

      const savedOccId = occId || urlOccId || (typeof window !== "undefined" ? localStorage.getItem("officex_tenant_occupant_id") || "" : "");
      const authHeaders = getClientAuthHeaders();

      const queryParts: string[] = [];
      if (savedOccId) queryParts.push(`occupant_id=${encodeURIComponent(savedOccId)}`);
      if (urlEmail) queryParts.push(`email=${encodeURIComponent(urlEmail)}`);
      if (urlProp) queryParts.push(`prop=${encodeURIComponent(urlProp)}`);

      const url = queryParts.length > 0 ? `/api/portal/summary?${queryParts.join("&")}` : `/api/portal/summary`;
      const res = await fetch(url, { headers: authHeaders });
      const json = await res.json().catch(() => ({}));

      // Immediate detection: Property deleted by owner or tenant deactivated
      if (res.status === 410 || json.property_deleted || json.account_deactivated) {
        triggerPropertyDecommissioned(json.property_name, json.message);
        return;
      }
      if (res.status === 401 || res.status === 403) {
        if (!urlOccId && typeof window !== "undefined" && localStorage.getItem("officex_tenant_occupant_id")) {
          localStorage.removeItem("officex_tenant_occupant_id");
          document.cookie = "officex_tenant_occupant_id=; path=/; max-age=0";
          const retryRes = await fetch("/api/portal/summary", { headers: authHeaders });
          const retryJson = await retryRes.json().catch(() => ({}));
          if (retryRes.ok && retryJson.success && retryJson.occupant) {
            setAccessRestricted(false);
            setOwnerSubscribed(retryJson.owner_subscribed !== false);
            setCurrentOccupant(retryJson.occupant);
            setPrimaryContract(retryJson.contracts?.[0] || null);
            setOutstandingAmount(retryJson.summary?.total_outstanding_inr || 0);
            setNextDueDate(retryJson.summary?.next_due_date || null);
            return;
          }
          if (retryRes.status === 401) {
            router.replace(`/login?redirect=${encodeURIComponent(pathname || "/portal")}`);
            return;
          }
        }
        if (res.status === 401) {
          router.replace(`/login?redirect=${encodeURIComponent(pathname || "/portal")}`);
          return;
        }
        setAccessRestricted(true);
        return;
      }
      if (json.success) {
        if (json.owner_subscribed === false) {
          setOwnerSubscribed(false);
          setCheckingSubscription(false);
          if (typeof window !== "undefined") {
            localStorage.removeItem("officex_subscription");
            sessionStorage.removeItem("officex_subscription");
          }
          return;
        } else {
          setOwnerSubscribed(true);
        }

        if (!json.occupant) {
          setAccessRestricted(true);
          return;
        }
        setAccessRestricted(false);
        setCurrentOccupant(json.occupant);
        setPrimaryContract(json.contracts && json.contracts.length > 0 ? json.contracts[0] : null);
        if (json.landlord_bank_details?.spv_name && !brandName) {
          setBrandName(json.landlord_bank_details.spv_name);
        }
        if (json.occupant?.id) {
          if (typeof window !== "undefined") {
            localStorage.setItem("officex_tenant_occupant_id", json.occupant.id);
            if (json.occupant.occupant_name) {
              localStorage.setItem("officex_tenant_name", json.occupant.occupant_name);
            }
          }
        }
        setOutstandingAmount(json.summary?.total_outstanding_inr || 0);
        setNextDueDate(json.summary?.next_due_date || null);
      }
    } catch (e) {
      console.error("Failed to load portal summary", e);
    } finally {
      summaryInFlightRef.current = false;
      setCheckingSubscription(false);
    }
  }

  const navLinks = [
    { href: "/portal", label: "Dashboard", icon: Home, badge: null },
    {
      href: "/portal/invoices",
      label: "Invoices & Pay",
      icon: Receipt,
      badge: outstandingAmount > 0 ? `₹${(outstandingAmount / 100000).toFixed(2)}L` : null,
      badgeColor: "bg-red-500 text-white"
    },
    { href: "/portal/payments", label: "Payments & Ledger", icon: CreditCard, badge: null },
    { href: "/portal/disputes", label: "Disputes & Support", icon: LifeBuoy, badge: null },
    {
      href: "/portal/contract",
      label: "My Lease Contract",
      icon: FileText,
      badge: primaryContract?.status === "active" ? "Active" : primaryContract ? String(primaryContract.status) : "Pending",
      badgeColor: primaryContract?.status === "active" ? "bg-emerald-500/20 text-emerald-400" : "bg-amber-500/20 text-amber-300",
    },
    { href: "/portal/documents", label: "Documents & NOC", icon: FolderLock, badge: null },
    { href: "/portal/profile", label: "Profile & Contacts", icon: User, badge: null },
  ];

  const tenantDisplayName =
    currentOccupant?.occupant_name ||
    storedTenantName ||
    "Commercial Tenant";

  const cleanUnitLabel = primaryContract
    ? stripPropertyPrefix(primaryContract.space_name || primaryContract.space_code, primaryContract.property_name) || "Unit Demarcated"
    : "";

  const assignedSpaceName = primaryContract
    ? (formatPropertySpaceLabel({
        propertyName: primaryContract.property_name,
        spaceName: primaryContract.space_name,
        spaceCode: primaryContract.space_code,
      }) || primaryContract.space_name || `${primaryContract.property_name} - Leased Space`)
    : (currentOccupant?.unit_number || "Active Commercial Lease");

  if (!checkingSubscription && accessRestricted) {
    return (
      <div className="min-h-screen bg-[#071324] flex items-center justify-center p-4 sm:p-6 font-sans">
        <div className="w-full max-w-md bg-white rounded-3xl p-7 sm:p-8 shadow-2xl border border-slate-200 text-center space-y-5">
          <div className="w-14 h-14 rounded-2xl bg-indigo-50 border border-indigo-200 text-indigo-600 flex items-center justify-center mx-auto">
            <Lock size={28} />
          </div>
          <div className="space-y-2">
            <span className="inline-block text-[10px] font-black uppercase tracking-wider text-indigo-800 bg-indigo-50 border border-indigo-200 px-3 py-1 rounded-full">
              Tenant Portal · Invitation Required
            </span>
            <h1 className="text-xl font-black text-slate-900 tracking-tight">
              No Tenant Account Linked
            </h1>
            <p className="text-xs text-slate-600 leading-relaxed">
              The Tenant Portal is accessible exclusively to invited corporate tenants. Please open the invitation link shared by your property manager or sign in with your invited tenant email.
            </p>
          </div>
          <div className="pt-2 border-t border-slate-100 flex flex-col sm:flex-row gap-3">
            <Link
              href="/login?redirect=/portal"
              className="flex-1 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition text-center"
            >
              Sign In as Tenant
            </Link>
            <button
              type="button"
              onClick={() => exitDashboardToOfficeX(pathname)}
              className="flex-1 py-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition text-center cursor-pointer"
            >
              Exit Dashboard
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (ownerSubscribed === false) {
    const ownerName =
      (typeof window !== "undefined" &&
        (localStorage.getItem("officex_company_name") || localStorage.getItem("officex_brand_name"))) ||
      "Property Owner";
    const propertyName =
      (typeof window !== "undefined" && localStorage.getItem("officex_active_property")) ||
      "Commercial Property";

    return (
      <div className="min-h-screen bg-[#071324] flex items-center justify-center p-4 sm:p-6 font-sans">
        <div className="w-full max-w-lg bg-white rounded-3xl p-7 sm:p-9 shadow-2xl border border-slate-200 text-center space-y-5 animate-in fade-in zoom-in-95 duration-200">
          <div className="w-16 h-16 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center mx-auto shadow-sm">
            <Lock size={30} />
          </div>

          <div className="space-y-2">
            <span className="inline-block text-[10px] font-black uppercase tracking-wider text-amber-900 bg-amber-100 border border-amber-200 px-3 py-1 rounded-full">
              Subscription Inactive
            </span>
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
              Rent Roll is Not Yet Subscribed by Property Owner
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed pt-1">
              This tenant portal for <strong className="text-slate-900">{propertyName}</strong> cannot be opened because the property owner (<strong className="text-slate-900">{ownerName}</strong>) has not yet activated their OfficeX Rent Roll subscription.
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-left space-y-2">
            <div className="text-[11px] font-black uppercase tracking-wider text-slate-500">
              Pending Activation Features:
            </div>
            <ul className="text-xs text-slate-600 space-y-1.5">
              <li className="flex items-center gap-2">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                <span>Commercial lease contracts &amp; demarcated space documents</span>
              </li>
              <li className="flex items-center gap-2">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                <span>Monthly GST tax invoices &amp; automated rent demand notes</span>
              </li>
              <li className="flex items-center gap-2">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                <span>Online payment settlement (NEFT, RTGS, Razorpay, UPI)</span>
              </li>
            </ul>
          </div>

          <p className="text-xs text-slate-500 leading-relaxed">
            Please contact your landlord or property management team and request them to activate their OfficeX Rent Roll subscription.
          </p>

          <div className="pt-2 border-t border-slate-100 flex flex-col sm:flex-row gap-3">
            <button
              onClick={() => window.location.reload()}
              className="flex-1 py-3 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7064] text-white text-xs font-bold transition shadow-md shadow-teal-700/20 cursor-pointer"
            >
              Refresh Status
            </button>
            <button
              type="button"
              onClick={() => exitDashboardToOfficeX(pathname)}
              className="flex-1 py-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition text-center cursor-pointer"
            >
              Exit Dashboard
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 font-sans text-slate-900 flex">
      {/* 1. Left Sidebar for Desktop (Width 256px) */}
      <aside className="hidden md:flex flex-col w-64 bg-slate-900 border-r border-slate-800 text-white fixed inset-y-0 left-0 z-40 shadow-xl">
        {/* Brand & Logo Header */}
        <div className="px-4 py-3.5 border-b border-slate-800 shrink-0">
          <Link href="/portal" className="flex items-center gap-2.5 group min-w-0">
            {brandLogo ? (
              <img 
                src={brandLogo} 
                alt={brandName || "Property Brand"} 
                className="h-7 max-w-[100px] object-contain group-hover:scale-105 transition-transform shrink-0" 
              />
            ) : (
              <Image 
                src="/officex-shield.png" 
                alt="OfficeX Logo" 
                width={30} 
                height={30} 
                className="object-contain group-hover:scale-105 transition-transform shrink-0"
                style={{ width: "auto", height: "28px" }}
              />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="font-black text-sm tracking-tight text-white truncate">
                  {brandName ? brandName.toUpperCase() : "OFFICEX"}
                </span>
                <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-400/30 shrink-0">
                  TENANT
                </span>
              </div>
              <p className="text-[10px] text-slate-400 font-medium truncate">Self-Service Lease Portal</p>
            </div>
          </Link>
        </div>

        {/* Compact Active Occupant & Space Strip */}
        <div className="px-3.5 py-2.5 mx-3 mt-3 mb-2 rounded-xl bg-slate-800/75 border border-slate-700/60 space-y-1 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-black text-white truncate" title={tenantDisplayName}>
              {tenantDisplayName}
            </p>
            <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" title="Active Lease" />
          </div>
          <p className="text-[11px] text-indigo-300 font-semibold truncate" title={assignedSpaceName}>
            {assignedSpaceName}
          </p>
          {primaryContract?.chargeable_area_sqft && (
            <p className="text-[10px] text-slate-400">
              {Number(primaryContract.chargeable_area_sqft).toLocaleString("en-IN")} sq.ft. · Commercial
            </p>
          )}
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 px-3 py-1.5 space-y-1 overflow-y-auto">
          {navLinks.map((link) => {
            const Icon = link.icon;
            const isActive = pathname === link.href;
            const dynamicHref = `${link.href}${urlQuerySuffix}`;
            return (
              <Link
                key={link.href}
                href={dynamicHref}
                className={`flex items-center justify-between px-3 py-2 rounded-xl text-xs font-bold transition-all ${
                  isActive
                    ? "bg-indigo-600 text-white shadow-md font-black"
                    : "text-slate-400 hover:text-white hover:bg-slate-800/70"
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Icon size={15} className={`shrink-0 ${isActive ? "text-white" : "text-slate-400"}`} />
                  <span className="truncate">{link.label}</span>
                </div>
                {link.badge && (
                  <span className={`text-[10px] font-black px-1.5 py-0.5 rounded-full shrink-0 ${link.badgeColor || "bg-slate-800 text-slate-300"}`}>
                    {link.badge}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>

        {/* User Footer Strip */}
        <div className="px-3 py-3 border-t border-slate-800/90 shrink-0">
          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
            <Link
              href={`/portal/profile${currentOccupant?.id ? `?occupant_id=${encodeURIComponent(currentOccupant.id)}` : ""}`}
              className="flex items-center gap-2 truncate hover:text-white transition-colors min-w-0"
              title="Profile & Contacts"
            >
              <div className="w-6 h-6 rounded-full bg-indigo-600 text-white flex items-center justify-center font-bold text-[10px] shrink-0">
                {tenantDisplayName.charAt(0).toUpperCase()}
              </div>
              <span className="truncate font-semibold text-slate-300">{tenantDisplayName}</span>
            </Link>
            <button
              type="button"
              onClick={() => exitDashboardToOfficeX(pathname)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 hover:text-rose-200 font-bold text-[11px] transition-colors shrink-0 cursor-pointer"
              title="Exit Dashboard (stay signed in to OfficeX)"
            >
              <LogOut size={12} />
              <span>Exit</span>
            </button>
          </div>
        </div>
      </aside>

      {/* 2. Main Container with Sidebar Offset */}
      <div className="flex-1 md:pl-64 flex flex-col min-h-screen">
        {/* Top Header Bar */}
        <header className="sticky top-0 z-30 bg-white border-b border-slate-200 shadow-xs h-16 flex items-center justify-between px-4 sm:px-8">
          <div className="flex items-center gap-3">
            {/* Mobile Hamburger Button */}
            <button
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="md:hidden p-2 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-100 cursor-pointer"
              aria-label="Toggle Navigation"
            >
              {mobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
            </button>

            {/* Mobile Brand Logo */}
            <Link href="/portal" className="md:hidden flex items-center gap-2">
              {brandLogo ? (
                <img src={brandLogo} alt={brandName || "Logo"} className="h-6 max-w-[90px] object-contain" />
              ) : (
                <Image 
                  src="/officex-shield.png" 
                  alt="OfficeX Logo" 
                  width={26} 
                  height={26} 
                  className="object-contain"
                  style={{ width: "auto", height: "24px" }}
                />
              )}
              <span className="font-black text-sm tracking-tight text-slate-900">{brandName ? brandName.toUpperCase() : "OFFICEX"}</span>
              <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                PORTAL
              </span>
            </Link>

            {/* Context Breadcrumb / Unit */}
            {primaryContract && (
              <div className="hidden sm:flex items-center gap-2 text-xs font-semibold text-slate-500">
                <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-bold border border-slate-200">
                  Asset: {primaryContract.property_name || "Commercial Centre"}
                </span>
                <span>•</span>
                <span className="text-slate-600 font-bold">{cleanUnitLabel || "Unit Demarcated"}</span>
              </div>
            )}
          </div>

          {/* Right Header Actions */}
          <div className="flex items-center gap-3">
            {/* Live Balance Pill */}
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-900">
              <span className="text-[10px] font-black uppercase tracking-wider text-indigo-600">Balance:</span>
              <span className="text-xs font-black">
                ₹{Number(outstandingAmount).toLocaleString("en-IN")}
              </span>
            </div>

            <Link
              href={`/portal/invoices${currentOccupant?.id ? `?occupant_id=${encodeURIComponent(currentOccupant.id)}&action=pay` : "?action=pay"}`}
              className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs shadow-xs"
            >
              <CreditCard size={13} /> {outstandingAmount > 0 ? "Settle Due" : "Invoices"}
            </Link>

            {/* User Avatar & Account / Logout Dropdown */}
            <div className="relative" ref={portalMenuRef}>
              <button
                type="button"
                onClick={() => setPortalMenuOpen((prev) => !prev)}
                className="flex items-center gap-1.5 px-2 py-1 rounded-full bg-slate-100 hover:bg-slate-200 border border-slate-200 transition-colors cursor-pointer"
                title={`Signed in as ${tenantDisplayName}`}
              >
                <div className="w-7 h-7 rounded-full bg-indigo-600 text-white flex items-center justify-center font-black text-xs shadow-xs">
                  {tenantDisplayName.charAt(0).toUpperCase()}
                </div>
                <ChevronDown size={13} className={`text-slate-500 transition-transform ${portalMenuOpen ? "rotate-180" : ""}`} />
              </button>

              {portalMenuOpen && (
                <div className="absolute right-0 mt-2 w-56 rounded-2xl bg-white border border-slate-200 shadow-2xl py-2 z-50 animate-in fade-in slide-in-from-top-2 duration-150">
                  <div className="px-4 py-2.5 border-b border-slate-100 bg-slate-50/70">
                    <p className="text-xs font-black text-slate-900 truncate">{tenantDisplayName}</p>
                    <p className="text-[10px] font-bold text-indigo-600 uppercase tracking-wider mt-0.5">
                      Tenant Portal Session
                    </p>
                  </div>
                  <div className="py-1 space-y-0.5 text-xs">
                    <Link
                      href={`/portal/profile${currentOccupant?.id ? `?occupant_id=${encodeURIComponent(currentOccupant.id)}` : ""}`}
                      onClick={() => setPortalMenuOpen(false)}
                      className="flex items-center gap-2.5 px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50 hover:text-indigo-700"
                    >
                      <User size={14} />
                      <span>Profile &amp; Contacts</span>
                    </Link>
                  </div>
                  <div className="pt-1.5 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => {
                        setPortalMenuOpen(false);
                        exitDashboardToOfficeX(pathname);
                      }}
                      className="w-full flex items-center gap-2.5 px-4 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50 transition-colors text-left cursor-pointer"
                      title="Exit Dashboard and stay signed in to OfficeX"
                    >
                      <LogOut size={14} />
                      <span>Exit Dashboard</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Mobile Navigation Drawer */}
        {mobileMenuOpen && (
          <div className="md:hidden border-b border-slate-200 bg-slate-900 text-white p-4 space-y-3 animate-in fade-in slide-in-from-top duration-150 z-30">
            <div className="flex items-center gap-3 pb-3 border-b border-slate-800">
              <Image 
                src="/logo-removebg-preview.png" 
                alt="OfficeX Logo" 
                width={28} 
                height={28} 
                className="object-contain shrink-0"
                style={{ width: "auto", height: "26px" }}
              />
              <div className="min-w-0">
                <p className="text-xs font-bold text-white truncate">{tenantDisplayName}</p>
                <p className="text-[10px] text-slate-400 truncate">{assignedSpaceName}</p>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-1">
              {navLinks.map((link) => {
                const Icon = link.icon;
                const isActive = pathname === link.href;
                const dynamicHref = `${link.href}${urlQuerySuffix}`;
                return (
                  <Link
                    key={link.href}
                    href={dynamicHref}
                    onClick={() => setMobileMenuOpen(false)}
                    className={`flex items-center justify-between px-3 py-2 rounded-xl text-xs font-bold ${
                      isActive ? "bg-indigo-600 text-white" : "text-slate-300 hover:bg-slate-800"
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <Icon size={16} />
                      <span>{link.label}</span>
                    </div>
                    {link.badge && (
                      <span className="text-[10px] font-black px-1.5 py-0.5 rounded-full bg-slate-800 text-indigo-300">
                        {link.badge}
                      </span>
                    )}
                  </Link>
                );
              })}
              <div className="pt-2 mt-2 border-t border-slate-800 grid grid-cols-1 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    exitDashboardToOfficeX(pathname);
                  }}
                  className="flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-bold text-rose-400 hover:bg-rose-950/50 text-left cursor-pointer"
                >
                  <LogOut size={15} />
                  <span>Exit Dashboard</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Main Content Body */}
        <main className="flex-1 p-4 sm:p-8 max-w-7xl w-full mx-auto">
          {children}
        </main>

        {/* Footer */}
        <footer className="border-t border-slate-200 bg-white py-4 px-6 text-center text-xs text-slate-400 font-medium">
          <p>© 2026 OFFICEX Rent Roll. Commercial Tenant Portal — Bank-grade 256-bit SSL encrypted.</p>
        </footer>
      </div>

      {/* Real-time Property Deletion / Decommissioning Notice Modal */}
      {propertyDecommissioned.active && (
        <div className="fixed inset-0 z-[9999] bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-4 select-none pointer-events-auto animate-fadeIn">
          <div className="bg-white rounded-3xl max-w-lg w-full p-8 shadow-2xl border-2 border-rose-300 text-center space-y-6 animate-scaleUp">
            {/* Warning Icon Badge */}
            <div className="relative mx-auto w-20 h-20 flex items-center justify-center">
              <div className="absolute inset-0 rounded-full border-4 border-rose-500/30 animate-ping" />
              <div className="w-16 h-16 rounded-2xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center shadow-inner">
                <AlertTriangle className="w-9 h-9 animate-bounce text-rose-600" />
              </div>
            </div>

            <div className="space-y-2">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-100 text-rose-800 text-[10px] font-black uppercase tracking-wider">
                <Building2 size={12} />
                <span>Commercial Asset Decommissioned</span>
              </div>
              <h2 className="text-xl font-black text-slate-900 tracking-tight">
                Property Deleted by Owner
              </h2>
              <p className="text-xs text-slate-600 leading-relaxed max-w-md mx-auto">
                {propertyDecommissioned.message ||
                  `The property owner has permanently deleted or archived this commercial property (${propertyDecommissioned.propertyName}). In accordance with lease governance protocols, your commercial lease contract has been terminated and portal access deactivated.`}
              </p>
            </div>

            {/* Notice Callout */}
            <div className="p-4 bg-rose-50/80 border border-rose-200 rounded-2xl text-left space-y-1.5">
              <div className="flex items-center gap-2 text-rose-900 font-extrabold text-xs">
                <ShieldAlert size={14} className="text-rose-600 shrink-0" />
                <span>Automated Session Deactivation &amp; Logout</span>
              </div>
              <p className="text-[11px] text-rose-700 leading-normal">
                All recurring billing schedules, invoice generation, and settlement options have ceased for this asset. Your active tenant session has been purged.
              </p>
            </div>

            {/* Countdown and Action */}
            <div className="space-y-3 pt-2">
              <div className="text-xs font-bold text-slate-500 flex items-center justify-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
                <span>
                  Redirecting to sign-in in{" "}
                  <span className="font-mono text-rose-600 text-sm font-black">
                    {propertyDecommissioned.countdown}
                  </span>{" "}
                  seconds...
                </span>
              </div>

              <button
                type="button"
                onClick={() => {
                  window.location.href = "/login?reason=property_deleted";
                }}
                className="w-full py-3.5 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs shadow-lg shadow-rose-600/25 flex items-center justify-center gap-2 transition cursor-pointer"
              >
                <LogOut size={15} />
                <span>Acknowledge &amp; Sign Out Now</span>
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
