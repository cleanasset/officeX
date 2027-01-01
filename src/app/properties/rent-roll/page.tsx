"use client";

import React, { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Building2,
  Calendar,
  Filter,
  Download,
  Plus,
  RefreshCw,
  Search,
  TrendingUp,
  Clock,
  Layers,
  ChevronRight,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  FileSpreadsheet,
  Settings,
  Sparkles,
  CreditCard,
  Briefcase,
  FileText,
  Gauge,
  Users,
  Info,
  X,
  SlidersHorizontal,
  Eye,
  Check,
  Building,
  MapPin,
  ExternalLink,
  ChevronDown,
  Receipt,
  Zap,
  Lock,
  Unlock,
  IndianRupee,
  LayoutGrid,
  Maximize2,
  UserPlus,
  ArrowRight,
} from "lucide-react";
import Sidebar from "@/components/Sidebar";
import Topbar from "@/components/Topbar";
import MobileBottomNav from "@/components/MobileBottomNav";

// Rent Roll Modular Subcomponents (§S-10–S-25)
import ContractDetailDrawer from "@/components/rent-roll/ContractDetailDrawer";
import DocumentViewerModal from "@/components/rent-roll/DocumentViewerModal";
import DealsRegisterView from "@/components/rent-roll/DealsRegisterView";
import ExpiryPipelineView from "@/components/rent-roll/ExpiryPipelineView";
import EscalationCalendarView from "@/components/rent-roll/EscalationCalendarView";
import PropertyHierarchyModal, {
  HierarchyTab,
} from "@/components/rent-roll/PropertyHierarchyModal";
import { useWizardDraftResume } from "@/lib/rent-roll/wizard-draft";
import RentRollExcelImporterModal from "@/components/rent-roll/RentRollExcelImporterModal";
import PaymentsCollectionsView from "@/components/rent-roll/PaymentsCollectionsView";
import MultiClientFlexView from "@/components/rent-roll/MultiClientFlexView";
import BillingRunModal from "@/components/rent-roll/BillingRunModal";
import MeterReadingsModal from "@/components/rent-roll/MeterReadingsModal";
import CamPoolModal from "@/components/rent-roll/CamPoolModal";
import SeatCountModal from "@/components/rent-roll/SeatCountModal";
import { getClientAuthHeaders, isUserSubscribedSync } from "@/lib/auth-storage";
import { stripPropertyPrefix } from "@/lib/rent-roll/format-space-label";

export default function RentRollRegisterPage() {
  const router = useRouter();
  // As-of-date and Views (§S-10)
  const [asOfDate, setAsOfDate] = useState<string>(() => {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  });
  const [currentView, setCurrentView] = useState<"current" | "contracted" | "forecast">("contracted");
  const [smartImporterOpen, setSmartImporterOpen] = useState(false);
  const [paymentsOpen, setPaymentsOpen] = useState(false);
  const [multiClientOpen, setMultiClientOpen] = useState(false);
  const [billingRunOpen, setBillingRunOpen] = useState(false);
  const [metersOpen, setMetersOpen] = useState(false);
  const [camPoolOpen, setCamPoolOpen] = useState(false);
  const [seatCountOpen, setSeatCountOpen] = useState(false);
  const [isSnapshotLocked, setIsSnapshotLocked] = useState(false);
  const [snapshotData, setSnapshotData] = useState<any>(null);
  const [moreToolsOpen, setMoreToolsOpen] = useState(false);
  const moreToolsRef = React.useRef<HTMLDivElement>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState("");
  const [propertyFilter, setPropertyFilter] = useState("all");
  const [expiryFilter, setExpiryFilter] = useState("all");

  // Register Data
  const [registerData, setRegisterData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  // Selected Contract for 480px Drawer (§S-22)
  const [selectedContractId, setSelectedContractId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Vacant Space Action Modal (§S-10)
  const [selectedVacantSpace, setSelectedVacantSpace] = useState<any | null>(null);
  const [vacantModalOpen, setVacantModalOpen] = useState(false);

  // Column Customizer State
  const [showColumnChooser, setShowColumnChooser] = useState(false);
  const [visibleColumns, setVisibleColumns] = useState<Record<string, boolean>>({
    building: true,
    floor: true,
    model: true,
    area: true,
    rate: true,
    baseRent: true,
    cam: true,
    grossRent: true,
    escalation: true,
    expiry: true,
    arrears: true,
    status: true,
  });

  // Modals
  const [preloadSpaceId, setPreloadSpaceId] = useState<string | undefined>(undefined);
  const [preloadPropertyId, setPreloadPropertyId] = useState<string | undefined>(undefined);
  const [dealsOpen, setDealsOpen] = useState(false);
  const [expiryOpen, setExpiryOpen] = useState(false);
  const [escalationOpen, setEscalationOpen] = useState(false);
  const [masterDataOpen, setMasterDataOpen] = useState(false);
  const [hierarchyTab, setHierarchyTab] = useState<HierarchyTab>("property");

  // Restore wizard if page is refreshed in the middle of step 2, 3, etc.
  useWizardDraftResume(setMasterDataOpen, setHierarchyTab, setPreloadSpaceId);

  // Document Viewer Modal (§S-23)
  const [viewerDoc, setViewerDoc] = useState<any>(null);
  const [viewerOpen, setViewerOpen] = useState(false);

  // RR-14: Hydration safe capacity & subscription state
  const [licensedCapacity, setLicensedCapacity] = useState<number>(0);
  const [isUserSubscribed, setIsUserSubscribed] = useState<boolean>(false);
  const [mounted, setMounted] = useState<boolean>(false);
  const [showGracePeriodModal, setShowGracePeriodModal] = useState(false);
  const [dismissedCapacityValue, setDismissedCapacityValue] = useState<string | null>(null);

  // Persist active view / tab selection across refreshes
  useEffect(() => {
    if (typeof window !== "undefined" && currentView) {
      sessionStorage.setItem("officex_rentroll_view", currentView);
    }
  }, [currentView]);

  const effectiveAumSqft = Number(registerData?.summary?.total_leasable_area_sqft || 0);
  const effectiveCapacity = licensedCapacity > 0 ? licensedCapacity : 500000;
  const capacityPercent = isUserSubscribed && licensedCapacity > 0
    ? Math.min(100, Math.max(0, (effectiveAumSqft / effectiveCapacity) * 100))
    : 0;
  const percentRemaining = Math.max(0, 100 - capacityPercent);
  const isApproachingLimit = isUserSubscribed && licensedCapacity > 0 && percentRemaining <= 5 && effectiveAumSqft > 0;

  const isLeasing = registerData?.is_leasing_role || false;

  useEffect(() => {
    setMounted(true);
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const viewParam = params.get("view");
      const tabParam = params.get("tab");
      if (tabParam === "meter-readings") {
        setMetersOpen(true);
      } else if (tabParam === "collections") {
        setPaymentsOpen(true);
      } else if (tabParam === "cam-pools") {
        setCamPoolOpen(true);
      }
      const syncSub = isUserSubscribedSync();
      setIsUserSubscribed(syncSub);
      if (viewParam === "current" || viewParam === "contracted" || viewParam === "forecast") {
        setCurrentView(!syncSub && viewParam !== "contracted" ? "contracted" : viewParam);
      } else {
        const storedView = sessionStorage.getItem("officex_rentroll_view");
        if (storedView === "current" || storedView === "contracted" || storedView === "forecast") {
          setCurrentView(!syncSub && storedView !== "contracted" ? "contracted" : storedView);
        }
      }
      const stored = Number(localStorage.getItem("officex_subscribed_sqft"));
      if (stored && stored > 0) setLicensedCapacity(stored);
      setDismissedCapacityValue(localStorage.getItem("officex_dismissed_capacity_warning"));
    }
  }, []);

  useEffect(() => {
    fetchRegisterData();
  }, [asOfDate, currentView, propertyFilter, expiryFilter]);

  // RR-08: Automatically refresh rent roll register on contract save / space updates
  useEffect(() => {
    const handleRentRollUpdated = () => {
      fetchRegisterData();
    };
    window.addEventListener("rent_roll_updated", handleRentRollUpdated);
    return () => window.removeEventListener("rent_roll_updated", handleRentRollUpdated);
  }, [asOfDate, currentView, propertyFilter, expiryFilter]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const userEmail = (localStorage.getItem("officex_user_email") || "").toLowerCase().trim();
      if (userEmail) {
        fetch('/api/subscription/status', { headers: { 'x-user-email': userEmail } })
          .then(async (r) => {
            if (!r.ok) return null; // Never wipe paying user's subscription flags on transient 5xx
            return r.json().catch(() => null);
          })
          .then((d) => {
            if (!d) return;
            if (d?.subscribed && d.plan !== "none" && d.plan !== "free") {
              setIsUserSubscribed(true);
              const urlP = new URLSearchParams(window.location.search);
              const savedV = sessionStorage.getItem("officex_rentroll_view");
              const reqTab = urlP.get("tab");
              const reqView = urlP.get("view");
              if (reqTab !== "contracts" && reqTab !== "contracted" && reqView !== "contracted" && savedV !== "contracted") {
                setCurrentView("current");
              }
              const cap = Number(d.subscribed_sqft) || 0;
              if (cap > 0) {
                setLicensedCapacity(cap);
                localStorage.setItem("officex_subscribed_sqft", String(cap));
              }
              localStorage.setItem(`officex_sub_${userEmail}`, "active");
              localStorage.setItem("officex_subscription", "active");
              localStorage.setItem("officex_subscription_status", "active");
              localStorage.setItem("officex_owner_subscribed", "true");
              localStorage.setItem("officex_rentroll_subscribed", "true");
            } else {
              setIsUserSubscribed(false);
              setLicensedCapacity(0);
              setCurrentView("contracted");
              localStorage.setItem(`officex_sub_${userEmail}`, "inactive");
              localStorage.removeItem("officex_subscription");
              localStorage.removeItem("officex_subscription_status");
              localStorage.removeItem("officex_owner_subscribed");
              localStorage.removeItem("officex_rentroll_subscribed");
            }
          })
          .catch(() => { });
      }

      localStorage.setItem("officex_rentroll_onboarded", "true");
      localStorage.setItem("officex_onboarding_completed", "1");
      sessionStorage.setItem("officex_onboarding_completed", "1");
      document.cookie = "officex_onboarding_completed=1; path=/; max-age=2592000; SameSite=Lax";
      const savedScope = localStorage.getItem("officex_selected_property");
      if (savedScope) setPropertyFilter(savedScope);

      // Handle deep-link triggers from Onboarding or direct URL navigation
      const urlParams = new URLSearchParams(window.location.search);
      const tabParam = urlParams.get("tab");
      if (tabParam === "contracts" || tabParam === "contracted") {
        setCurrentView("contracted");
      } else if (tabParam === "rentroll" && isUserSubscribedSync()) {
        setCurrentView("current");
      } else if (!isUserSubscribedSync()) {
        // Free tier users default to the contracts & properties workspace view
        setCurrentView("contracted");
      }
      if (urlParams.get("openContract") === "1" || urlParams.get("tab") === "newContract") {
        setPreloadSpaceId(undefined);
        setHierarchyTab("contract");
        setMasterDataOpen(true);
      }
      if (urlParams.get("openTenant") === "1" || urlParams.get("tab") === "newTenant" || urlParams.get("addTenant") === "1") {
        setPreloadSpaceId(undefined);
        setHierarchyTab("tenant");
        setMasterDataOpen(true);
      }
      if (urlParams.get("openImport") === "1" || urlParams.get("tab") === "import") {
        setSmartImporterOpen(true);
      }
      if (urlParams.get("openBilling") === "1" || urlParams.get("tab") === "billing") {
        setBillingRunOpen(true);
      }

      const handlePropertyUpdate = (e: any) => {
        if (e.detail?.propertyId) {
          setPropertyFilter(e.detail.propertyId);
        }
      };
      window.addEventListener("officex-property-change", handlePropertyUpdate);
      return () => window.removeEventListener("officex-property-change", handlePropertyUpdate);
    }
  }, []);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (moreToolsRef.current && !moreToolsRef.current.contains(event.target as Node)) {
        setMoreToolsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  async function fetchRegisterData() {
    try {
      setLoading(true);
      const params = new URLSearchParams();
      params.set("as_of_date", asOfDate);
      params.set("view", currentView);
      if (propertyFilter !== "all") params.set("property_id", propertyFilter);
      if (expiryFilter !== "all") params.set("expiry_window", expiryFilter);

      const res = await fetch(`/api/rent-roll/register?${params.toString()}`, {
        headers: getClientAuthHeaders(),
      });
      const json = await res.json();
      if (json.success) {
        setRegisterData(json);
        checkSnapshotStatus(asOfDate.slice(0, 7));
      }
    } catch (err) {
      console.error("Failed to load rent roll register", err);
    } finally {
      setLoading(false);
    }
  }

  async function checkSnapshotStatus(periodStr: string) {
    try {
      const res = await fetch(`/api/rent-roll/snapshots?period=${encodeURIComponent(periodStr)}`, {
        headers: getClientAuthHeaders(),
      });
      const data = await res.json();
      if (data.success && data.snapshot) {
        setIsSnapshotLocked(Boolean(data.snapshot.isLocked));
        setSnapshotData(data.snapshot);
      }
    } catch { }
  }

  async function handleToggleSnapshotLock() {
    try {
      const action = isSnapshotLocked ? "unlock" : "lock";
      const periodStr = asOfDate.slice(0, 7);
      const res = await fetch("/api/rent-roll/snapshots", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          period: periodStr,
          action,
          totalOccupiedAreaSqft: registerData?.summary?.total_occupied_area_sqft || 0,
          totalLeasableAreaSqft: registerData?.summary?.total_leasable_area_sqft || 0,
          monthlyBaseRentInr: registerData?.summary?.total_monthly_base_rent || 0,
          monthlyGrossRentInr: registerData?.summary?.total_gross_monthly || 0,
        }),
      });
      const data = await res.json();
      if (data.success) {
        checkSnapshotStatus(periodStr);
      }
    } catch (err) {
      console.error("Failed to toggle snapshot lock:", err);
    }
  }

  // Filter rows based on search and property scope
  const visibleRows = useMemo(() => {
    if (!registerData?.rows) return [];
    let rows = registerData.rows;

    // Strict client-side property scope filter
    if (propertyFilter && propertyFilter !== "all") {
      const savedScopeName = typeof window !== "undefined" ? localStorage.getItem("officex_selected_property_name") : null;
      rows = rows.filter((r: any) => {
        const matchesId = r.property_id === propertyFilter;
        const matchesPropId = r.property_name && r.property_name.toLowerCase() === propertyFilter.toLowerCase();
        const matchesSavedName = savedScopeName && savedScopeName !== "All Properties" && r.property_name && r.property_name.toLowerCase() === savedScopeName.toLowerCase();
        return matchesId || matchesPropId || matchesSavedName;
      });
    }

    if (!searchQuery.trim()) return rows;
    const q = searchQuery.toLowerCase();
    return rows.filter(
      (r: any) =>
        r.contract_code?.toLowerCase().includes(q) ||
        r.space_name?.toLowerCase().includes(q) ||
        r.space_code?.toLowerCase().includes(q) ||
        r.occupant_name?.toLowerCase().includes(q) ||
        r.property_name?.toLowerCase().includes(q) ||
        r.building_name?.toLowerCase().includes(q)
    );
  }, [registerData, searchQuery, propertyFilter]);

  // Group visible rows by property (§S-10: Group by Property with subtotal headers)
  const groupedRows = useMemo(() => {
    const groups: Record<string, any[]> = {};
    visibleRows.forEach((r: any) => {
      const pName = r.property_name || "Commercial Portfolio";
      if (!groups[pName]) groups[pName] = [];
      groups[pName].push(r);
    });
    return groups;
  }, [visibleRows]);

  // Export CSV Handler with Role Masking & Subscription Lock (RR-VW-06, RR-29)
  function handleExportCSV() {
    if (!isUserSubscribed) {
      router.push("/operate/subscription");
      return;
    }
    if (!visibleRows.length) return;
    const headers = [
      "Row Type",
      "Contract Code",
      "Space Code",
      "Space Name",
      "Building",
      "Floor",
      "Occupant",
      "GSTIN",
      "Area (sqft)",
      "Current Rate (INR/sqft)",
      "Monthly Base Rent (INR)",
      "CAM (INR)",
      "Gross Monthly (INR)",
      "Security Deposit Held (INR)",
      "Deposit Status",
      "Start Date",
      "Lock-in End Date",
      "Expiry Date",
      "Escalation Summary",
      "Status",
      "Arrears Status",
    ];

    const csvLines = [headers.join(",")];
    visibleRows.forEach((r: any) => {
      const floorLabel = r.floor === 0 ? "Ground Floor" : (r.floor !== undefined && r.floor !== null ? `Floor ${r.floor}` : "—");
      csvLines.push(
        [
          `"${r.type}"`,
          `"${r.contract_code}"`,
          `"${r.space_code}"`,
          `"${r.space_name}"`,
          `"${r.building_name || "—"}"`,
          `"${floorLabel}"`,
          `"${r.occupant_name}"`,
          `"${r.gstin || "—"}"`,
          r.area_sqft || 0,
          isLeasing ? '"Confidential"' : (r.current_rate_per_sqft || 0),
          isLeasing ? '"Confidential"' : (r.monthly_base_rent || 0),
          isLeasing ? '"Confidential"' : (r.cam_monthly_inr || 0),
          isLeasing ? '"Confidential"' : (r.gross_monthly_recurring_inr || 0),
          isLeasing ? '"Confidential"' : (r.deposit_held_amount || 0),
          `"${r.deposit_status || "—"}"`,
          `"${r.start_date}"`,
          `"${r.lock_in_end_date || "—"}"`,
          `"${r.expiry_date}"`,
          `"${r.escalation_summary || "—"}"`,
          `"${r.status}"`,
          `"${r.arrears_status || "No"}"`,
        ].join(",")
      );
    });

    const blob = new Blob([csvLines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", `Rent_Roll_Register_${asOfDate}_${currentView}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  return (
    <div className="flex min-h-screen bg-slate-50 w-full max-w-full overflow-x-hidden font-sans text-slate-900">
      {/* Canonical Left Sidebar */}
      <Sidebar />

      {/* Main Panel beside Sidebar */}
      <div className="flex-1 min-w-0 pl-0 md:pl-[260px] flex flex-col max-w-full overflow-x-hidden">
        <Topbar />

        <div className="flex-1 mt-[60px] min-w-0 max-w-full">
          {/* Main SaaS Workspace */}
          <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6 space-y-6 pb-28 md:pb-8">
            {/* Clean Executive Header */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-200">
              <div>
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-400 uppercase tracking-wider">
                  <Link href="/properties" className="hover:text-slate-800 transition">Portfolio</Link>
                  <span>/</span>
                  <span className="text-teal-700 font-bold">Rent Roll Register</span>
                </div>
                <div className="flex items-center gap-2 mt-1 flex-wrap">
                  <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
                    Rent Roll Register
                  </h1>
                  {mounted && !isUserSubscribed && (
                    <span className="text-[10px] font-black uppercase tracking-wider px-2.5 py-1 rounded-md bg-amber-50 text-amber-900 border border-amber-300 flex items-center gap-1 shadow-2xs">
                      <Lock size={11} className="text-amber-700" />
                      Rent Roll Locked · Free Property Tier Active
                    </span>
                  )}
                  {isSnapshotLocked && (
                    <span className="text-[10px] font-black uppercase tracking-wider px-2.5 py-1 rounded-md bg-emerald-100 text-emerald-950 border border-emerald-300 flex items-center gap-1 shadow-2xs">
                      <Lock size={12} className="text-emerald-700" />
                      Locked Snapshot ({snapshotData?.period || asOfDate.slice(0, 7)}) · Read-Only
                    </span>
                  )}
                  {isLeasing && (
                    <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-300">
                      Leasing Scoped (Financials Masked)
                    </span>
                  )}
                </div>
                <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                  {mounted && !isUserSubscribed
                    ? "Manage your commercial properties, demarcated spaces, active occupants, and 39-point lease agreements. (Institutional Rent Roll calculation & CAM billing locked)."
                    : "Institutional schedule of commercial demised spaces, active occupant agreements, escalations, and arrears."}
                </p>
              </div>

              {/* Action Buttons Suite */}
              <div className="flex items-center gap-2.5 flex-wrap">
                {mounted && !isUserSubscribed ? (
                  <Link
                    href="/operate/subscription"
                    className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold transition flex items-center gap-1.5 shadow-sm cursor-pointer"
                  >
                    <Lock size={13} />
                    <span>Unlock Institutional Rent Roll</span>
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={() => setBillingRunOpen(true)}
                    className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition flex items-center gap-2 shadow-sm cursor-pointer active:scale-95 border border-slate-700"
                  >
                    <Receipt size={14} className="text-teal-400" />
                    <span>Run Monthly Billing / Invoices</span>
                  </button>
                )}

                {/* Secondary: Import */}
                <button
                  type="button"
                  onClick={() => setSmartImporterOpen(true)}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition flex items-center gap-1.5 shadow-2xs cursor-pointer"
                >
                  <FileSpreadsheet size={14} className="text-teal-600" />
                  <span>Import Excel / CSV</span>
                </button>

                {/* Operations Dropdown */}
                <div className="relative" ref={moreToolsRef}>
                  <button
                    type="button"
                    onClick={() => setMoreToolsOpen(!moreToolsOpen)}
                    className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition flex items-center gap-1.5 shadow-2xs cursor-pointer"
                  >
                    <SlidersHorizontal size={14} className="text-slate-500" />
                    <span>Operations</span>
                    <ChevronDown size={13} className={`text-slate-400 transition-transform ${moreToolsOpen ? "rotate-180" : ""}`} />
                  </button>

                  {moreToolsOpen && (
                    <div className="absolute left-0 sm:left-auto sm:right-0 mt-2 w-56 max-w-[calc(100vw-2rem)] bg-white rounded-2xl shadow-xl border border-slate-200 py-1.5 z-50 animate-in fade-in duration-100">
                      <div className="px-3.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400 border-b border-slate-100">
                        Operations & Utilities
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setMetersOpen(true);
                          setMoreToolsOpen(false);
                        }}
                        className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-2.5 transition cursor-pointer"
                      >
                        <Zap size={14} className="text-amber-500" />
                        <span>Utility Meters</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCamPoolOpen(true);
                          setMoreToolsOpen(false);
                        }}
                        className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-2.5 transition cursor-pointer"
                      >
                        <Layers size={14} className="text-teal-600" />
                        <span>CAM Pools & Recoveries</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSeatCountOpen(true);
                          setMoreToolsOpen(false);
                        }}
                        className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-2.5 transition cursor-pointer"
                      >
                        <Briefcase size={14} className="text-indigo-600" />
                        <span>Seat & Flex Tracking</span>
                      </button>
                      <div className="my-1 border-t border-slate-100" />
                      <a
                        href={`/api/invoices/export-tally?period=${encodeURIComponent(asOfDate.slice(0, 7))}`}
                        download
                        onClick={() => setMoreToolsOpen(false)}
                        className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-2.5 transition cursor-pointer"
                      >
                        <Download size={14} className="text-slate-500" />
                        <span>Export Tally XML</span>
                      </a>
                      <button
                        type="button"
                        onClick={() => {
                          handleToggleSnapshotLock();
                          setMoreToolsOpen(false);
                        }}
                        className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-2.5 transition cursor-pointer"
                      >
                        {isSnapshotLocked ? <Unlock size={14} className="text-emerald-600" /> : <Lock size={14} className="text-slate-500" />}
                        <span>{isSnapshotLocked ? "Unlock Period Snapshot" : "Lock Period Snapshot"}</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Add Property CTA */}
                <button
                  type="button"
                  onClick={() => {
                    setPreloadSpaceId(undefined);
                    setHierarchyTab("property");
                    setMasterDataOpen(true);
                  }}
                  className="px-3.5 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-bold shadow-xs flex items-center gap-1.5 transition cursor-pointer"
                >
                  <Building2 size={14} className="text-[#0F8B7D]" />
                  <span>Add Property</span>
                </button>

                {/* Add Tenant CTA */}
                <button
                  type="button"
                  onClick={() => {
                    setPreloadSpaceId(undefined);
                    setHierarchyTab("tenant");
                    setMasterDataOpen(true);
                  }}
                  className="px-3.5 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-bold shadow-xs flex items-center gap-1.5 transition cursor-pointer"
                >
                  <UserPlus size={14} className="text-[#0F8B7D]" />
                  <span>Add Tenant</span>
                </button>

                {/* Primary CTA: New Contract */}
                <button
                  type="button"
                  onClick={() => {
                    setPreloadSpaceId(undefined);
                    setHierarchyTab("contract");
                    setMasterDataOpen(true);
                  }}
                  className="px-4 py-2 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7064] text-white text-xs font-bold shadow-sm shadow-teal-900/10 flex items-center gap-1.5 transition cursor-pointer"
                >
                  <Plus size={15} />
                  <span>New Contract</span>
                </button>
              </div>
            </div>

            {/* Unsubscribed Account Banner */}
            {mounted && !isUserSubscribed && (
              <div className="bg-gradient-to-r from-teal-50 via-emerald-50 to-slate-50 border-2 border-teal-300 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs">
                <div className="flex items-start sm:items-center gap-3.5">
                  <div className="w-10 h-10 rounded-2xl bg-[#0D7B6C] text-white flex items-center justify-center shrink-0 shadow-xs">
                    <Building2 className="w-5 h-5 text-teal-200" />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs sm:text-sm font-extrabold text-slate-900">Subscription Required for Automated Rent Roll &amp; CAM Billing</span>
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-amber-100 text-amber-800 border border-amber-200">
                        Unsubscribed Account
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 font-medium mt-1 leading-relaxed max-w-3xl">
                      To activate automated lease escalations, institutional CAM pooling, and board-ready financial registers, please subscribe to an active licensed square footage capacity.
                    </p>
                  </div>
                </div>
                <Link
                  href="/operate/rent-roll/pricing"
                  className="px-5 py-2.5 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white text-xs font-extrabold shrink-0 transition-all shadow-xs text-center flex items-center justify-center gap-2 group cursor-pointer"
                >
                  <span>Subscribe to Rent Roll</span>
                  <ArrowRight size={14} className="group-hover:translate-x-0.5 transition-transform" />
                </Link>
              </div>
            )}

            {/* Capacity Warning Alert (if applicable) */}
            {mounted && isApproachingLimit && dismissedCapacityValue !== String(effectiveCapacity) && (
              <div className="relative overflow-hidden rounded-2xl border-2 border-amber-400 bg-gradient-to-r from-amber-50 via-orange-50/60 to-amber-50 p-4 sm:p-5 shadow-xs">
                <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                  <div className="flex items-start gap-3.5">
                    <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-900 flex items-center justify-center shrink-0 border border-amber-300">
                      <AlertTriangle className="w-5 h-5 text-amber-700 animate-pulse" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[11px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md bg-amber-200 text-amber-950">
                          Capacity Warning · {percentRemaining.toFixed(0)}% Remaining
                        </span>
                        <span className="text-xs font-bold text-teal-900 bg-teal-100/90 px-2 py-0.5 rounded-md flex items-center gap-1">
                          <ShieldCheck className="w-3.5 h-3.5 text-teal-700" />
                          Grace Period Active
                        </span>
                      </div>
                      <h3 className="text-base font-extrabold text-slate-900 mt-1">
                        Approaching Licensed Quota ({effectiveAumSqft.toLocaleString("en-IN")} / {effectiveCapacity.toLocaleString("en-IN")} Sq.Ft)
                      </h3>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Link
                      href="/operate/subscription"
                      className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold rounded-xl transition flex items-center gap-1.5 shadow-2xs shrink-0"
                    >
                      <Zap size={14} />
                      <span>Upgrade Quota</span>
                    </Link>
                    <button
                      type="button"
                      onClick={() => {
                        const capKey = String(effectiveCapacity);
                        setDismissedCapacityValue(capKey);
                        if (typeof window !== "undefined") {
                          localStorage.setItem("officex_dismissed_capacity_warning", capKey);
                        }
                      }}
                      aria-label="Dismiss capacity warning"
                      title="Dismiss notification"
                      className="p-2 rounded-xl text-amber-800/80 hover:text-amber-950 hover:bg-amber-200/70 transition cursor-pointer shrink-0"
                    >
                      <X size={16} />
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Top 5 KPI Summary Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
              {/* Chip 1: Spaces */}
              <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-2xs hover:shadow-xs transition">
                <div className="flex items-center justify-between text-slate-400">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Spaces
                  </span>
                  <LayoutGrid className="w-4 h-4 text-slate-400" />
                </div>
                <p className="text-2xl font-black text-slate-900 mt-1 font-mono tracking-tight">
                  {registerData?.summary?.total_spaces_count || registerData?.rows?.length || 0}
                </p>
                <span className="text-[11px] text-slate-500 font-medium block mt-1">
                  {registerData?.summary?.vacant_spaces_count || 0} vacant ({registerData?.summary?.vacancy_rate_percent || 0}%)
                </span>
              </div>

              {/* Chip 2: Occupied Area & % */}
              <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-2xs hover:shadow-xs transition">
                <div className="flex items-center justify-between text-slate-400">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Occupied Area
                  </span>
                  <Maximize2 className="w-4 h-4 text-slate-400" />
                </div>
                <p className="text-2xl font-black text-slate-900 mt-1 font-mono tracking-tight">
                  {Number(registerData?.summary?.total_occupied_area_sqft || 0).toLocaleString("en-IN")}{" "}
                  <span className="text-xs font-normal text-slate-400">sqft</span>
                </p>
                <span className="text-[11px] text-teal-700 font-semibold block mt-1">
                  {registerData?.summary?.occupancy_rate_percent || 0}% Occupancy
                </span>
              </div>

              {/* Chip 3: Monthly Base Rent */}
              <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-2xs hover:shadow-xs transition">
                <div className="flex items-center justify-between text-slate-400">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Monthly Base
                  </span>
                  <IndianRupee className="w-4 h-4 text-slate-400" />
                </div>
                <p className="text-2xl font-black text-slate-900 mt-1 font-mono tracking-tight">
                  {mounted && !isUserSubscribed ? (
                    <span className="inline-flex items-center gap-1 text-amber-700 text-xs font-bold">
                      <Lock className="w-3.5 h-3.5" /> Pro Plan
                    </span>
                  ) : isLeasing ? (
                    <span className="text-slate-400 text-xs font-bold">Confidential</span>
                  ) : (
                    `₹${Number(registerData?.summary?.total_monthly_base_rent || 0).toLocaleString("en-IN")}`
                  )}
                </p>
                <span className="text-[11px] text-teal-700 font-medium flex items-center gap-1 mt-1">
                  <TrendingUp className="w-3 h-3" /> {mounted && !isUserSubscribed ? "Locked · Free Tier" : `As of ${asOfDate}`}
                </span>
              </div>

              {/* Chip 4: WALE */}
              <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-2xs hover:shadow-xs transition">
                <div className="flex items-center justify-between text-slate-400">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    WALE
                  </span>
                  <Clock className="w-4 h-4 text-slate-400" />
                </div>
                <p className="text-2xl font-black text-teal-900 mt-1 font-mono tracking-tight">
                  {mounted && !isUserSubscribed ? (
                    <span className="inline-flex items-center gap-1 text-amber-700 text-xs font-bold">
                      <Lock className="w-3.5 h-3.5" /> Pro Plan
                    </span>
                  ) : (
                    <>
                      {registerData?.summary?.wale_years || 0} <span className="text-xs font-normal text-slate-500">y</span>
                    </>
                  )}
                </p>
                <span className="text-[11px] text-slate-500 font-medium block mt-1">
                  Weighted lease expiry
                </span>
              </div>

              {/* Chip 5: Exceptions & Arrears */}
              <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-2xs hover:shadow-xs transition">
                <div className="flex items-center justify-between text-slate-400">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Exceptions
                  </span>
                  <ShieldCheck className="w-4 h-4 text-slate-400" />
                </div>
                <p className="text-2xl font-black text-slate-900 mt-1 font-mono tracking-tight">
                  {mounted && !isUserSubscribed ? (
                    <span className="inline-flex items-center gap-1 text-amber-700 text-xs font-bold">
                      <Lock className="w-3.5 h-3.5" /> Pro Plan
                    </span>
                  ) : (
                    registerData?.summary?.exceptions_count || 0
                  )}
                </p>
                <span
                  className={`text-[11px] font-medium block mt-1 ${mounted && !isUserSubscribed
                      ? "text-amber-700 font-semibold"
                      : (registerData?.summary?.total_outstanding_arrears || 0) > 0
                      ? "text-rose-600 font-bold"
                      : "text-emerald-700 font-semibold"
                    }`}
                >
                  {mounted && !isUserSubscribed
                    ? "Subscribe to unlock"
                    : isLeasing
                    ? "Arrears Flagged"
                    : (registerData?.summary?.total_outstanding_arrears || 0) > 0
                      ? `₹${Number(registerData?.summary?.total_outstanding_arrears || 0).toLocaleString("en-IN")} arrears`
                      : "Clear (₹0 arrears)"}
                </span>
              </div>
            </div>

            {/* View Tabs & Control Filter Bar (§S-10) */}
            <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs overflow-hidden">
              {/* Top Bar: View Selector & As-of-Date */}
              <div className="p-4 border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-4 bg-slate-50/60">
                {/* View Selector: Current / Contracted / Forecast (§S-10) */}
                <div className="flex bg-slate-200/80 p-1 rounded-xl text-xs font-semibold gap-1">
                  <button
                    onClick={() => {
                      if (mounted && !isUserSubscribed) {
                        router.push("/operate/subscription");
                        return;
                      }
                      setCurrentView("current");
                    }}
                    className={`px-3.5 py-1.5 rounded-lg transition cursor-pointer flex items-center gap-1.5 ${currentView === "current"
                        ? "bg-white text-slate-900 shadow-xs font-bold"
                        : "text-slate-600 hover:text-slate-900"
                      }`}
                  >
                    {mounted && !isUserSubscribed && <Lock size={12} className="text-amber-700" />}
                    <span>{mounted && !isUserSubscribed ? "Rent Roll (Locked)" : "Institutional Rent Roll"}</span>
                  </button>

                  <button
                    onClick={() => setCurrentView("contracted")}
                    className={`px-3.5 py-1.5 rounded-lg transition cursor-pointer ${currentView === "contracted"
                        ? "bg-white text-slate-900 shadow-xs font-bold"
                        : "text-slate-600 hover:text-slate-900"
                      }`}
                  >
                    <span>Property &amp; Lease Registry</span>
                  </button>

                  <button
                    onClick={() => {
                      if (mounted && !isUserSubscribed) {
                        router.push("/operate/subscription");
                        return;
                      }
                      setCurrentView("forecast");
                    }}
                    className={`px-3.5 py-1.5 rounded-lg transition cursor-pointer flex items-center gap-1.5 ${currentView === "forecast"
                        ? "bg-white text-slate-900 shadow-xs font-bold"
                        : "text-slate-600 hover:text-slate-900"
                      }`}
                  >
                    {mounted && !isUserSubscribed && <Lock size={12} className="text-amber-700" />}
                    <span>{mounted && !isUserSubscribed ? "Forecast (Locked)" : "Forecast (+ Deals Weighted)"}</span>
                  </button>
                </div>

                {/* As-of-Date Picker & Actions */}
                <div className="flex items-center gap-2.5 text-xs flex-wrap">
                  <div className="flex items-center gap-1.5 bg-white border border-slate-300 rounded-xl px-3 py-1.5 shadow-2xs">
                    <Calendar className="w-4 h-4 text-teal-700 shrink-0" />
                    <span className="font-medium text-slate-600 hidden sm:inline">As of:</span>
                    <input
                      type="date"
                      value={asOfDate}
                      onChange={(e) => setAsOfDate(e.target.value)}
                      className="border-none font-semibold text-slate-900 focus:outline-none bg-transparent"
                    />
                  </div>

                  {/* Columns Chooser Dropdown */}
                  <div className="relative">
                    <button
                      onClick={() => setShowColumnChooser(!showColumnChooser)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold rounded-xl transition shadow-2xs cursor-pointer"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />
                      <span>Columns</span>
                      <ChevronDown className="w-3 h-3 text-slate-400" />
                    </button>

                    {showColumnChooser && (
                      <div className="absolute right-0 mt-2 w-56 bg-white rounded-2xl shadow-xl border border-slate-200 p-3 z-40 space-y-2 animate-in fade-in duration-100">
                        <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider pb-1 border-b border-slate-100">
                          Customize Columns
                        </p>
                        <div className="space-y-1.5 max-h-60 overflow-y-auto">
                          {Object.keys(visibleColumns).map((colKey) => (
                            <label
                              key={colKey}
                              className="flex items-center gap-2 text-xs font-medium text-slate-700 hover:text-slate-900 cursor-pointer select-none"
                            >
                              <input
                                type="checkbox"
                                checked={visibleColumns[colKey]}
                                onChange={(e) =>
                                  setVisibleColumns({ ...visibleColumns, [colKey]: e.target.checked })
                                }
                                className="rounded text-teal-700 focus:ring-teal-700"
                              />
                              <span className="capitalize">{colKey.replace(/([A-Z])/g, " $1")}</span>
                            </label>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  <button
                    onClick={handleExportCSV}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold rounded-xl transition shadow-2xs cursor-pointer"
                  >
                    <Download className="w-4 h-4 text-slate-500" />
                    <span className="hidden sm:inline">Export</span>
                  </button>

                  <button
                    onClick={fetchRegisterData}
                    className="p-1.5 text-slate-400 hover:text-slate-600 rounded-xl hover:bg-slate-200/60 transition cursor-pointer"
                    title="Refresh data"
                  >
                    <RefreshCw className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* View Mode Context Helper Banner */}
              <div className="px-4 py-2 bg-slate-50/90 border-b border-slate-200/70 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-bold text-slate-800">
                    {currentView === "current" && "Institutional Rent Roll"}
                    {currentView === "contracted" && "Property & Lease Registry"}
                    {currentView === "forecast" && "Revenue Forecast"}
                  </span>
                  <span className="text-slate-300 hidden sm:inline">·</span>
                  <span className="text-[11px] text-slate-500">
                    {currentView === "current" && `Verified in-place cash flow as of ${asOfDate}. Excludes prospective deals and future uncommenced leases.`}
                    {currentView === "contracted" && `Complete registry of active & future executed leases (${registerData?.summary?.active_contracts_count || 0} active, 0 future).`}
                    {currentView === "forecast" && `Active commitments + weighted prospective pipeline deals (${registerData?.summary?.forecast_deals_count || 0} active pipeline deals).`}
                  </span>
                </div>
                {currentView === "forecast" && (registerData?.summary?.forecast_deals_count || 0) === 0 && (
                  <span className="text-[11px] text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200 font-medium">
                    0 pipeline deals in CRM — matches contracted base
                  </span>
                )}
              </div>

              {/* Search & Filter Bar */}
              <div className="p-3.5 sm:p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs bg-white">
                <div className="relative flex-1 min-w-[220px] max-w-md">
                  <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Search by space, occupant, building, contract code..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 border border-slate-200 bg-slate-50/60 hover:bg-white focus:bg-white rounded-xl text-xs focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700 focus:outline-none transition"
                  />
                </div>

                <div className="flex items-center gap-2">
                  <select
                    value={expiryFilter}
                    onChange={(e) => setExpiryFilter(e.target.value)}
                    className="py-2 px-3 border border-slate-200 bg-white hover:border-slate-300 rounded-xl text-xs font-medium text-slate-700 outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700 transition cursor-pointer"
                  >
                    <option value="all">All Expiry Windows</option>
                    <option value="1">Expiring in 1 Month</option>
                    <option value="3">Expiring in 3 Months</option>
                    <option value="6">Expiring in 6 Months</option>
                    <option value="12">Expiring in 12 Months</option>
                  </select>
                </div>
              </div>

              {/* 100% Mobile Responsive Cards View (sm:hidden) */}
              <div className="sm:hidden p-3 space-y-3">
                {loading ? (
                  <div className="p-8 text-center text-slate-400 text-xs">
                    <RefreshCw className="w-5 h-5 animate-spin mx-auto text-teal-700 mb-2" />
                    Recalculating rent roll register for {asOfDate}...
                  </div>
                ) : visibleRows.length === 0 ? (
                  <div className="p-8 text-center text-slate-500 text-xs flex flex-col items-center justify-center gap-2 bg-white rounded-2xl border border-slate-200 shadow-2xs">
                    <FileText className="w-8 h-8 text-slate-300 mb-1" />
                    <span className="font-bold text-slate-800 text-sm">Your Rent Roll is Empty</span>
                    <span className="text-xs text-slate-400 max-w-xs">No active leases or data in your portfolio. Get started by onboarding a property or creating your first contract.</span>
                    <div className="flex flex-wrap items-center justify-center gap-2 mt-2">
                      <button
                        type="button"
                        onClick={() => {
                          setPreloadSpaceId(undefined);
                          setPreloadPropertyId(undefined);
                          setHierarchyTab("property");
                          setMasterDataOpen(true);
                        }}
                        className="px-3.5 py-2 rounded-xl bg-[#0F8B7D] text-white font-bold text-xs hover:bg-[#0c7064] transition shadow-xs inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Building2 size={13} />
                        <span>Register Property</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPreloadSpaceId(undefined);
                          setHierarchyTab("tenant");
                          setMasterDataOpen(true);
                        }}
                        className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs transition cursor-pointer"
                      >
                        Add Tenant
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPreloadSpaceId(undefined);
                          setHierarchyTab("contract");
                          setMasterDataOpen(true);
                        }}
                        className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs transition cursor-pointer"
                      >
                        New Contract
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    {visibleRows.map((r: any) => {
                      const isVacant = r.type === "vacant_space";
                      const isDeal = r.type === "forecast_deal";
                      const isFuture = r.status === "future";
                      const isHoldingOver = r.status === "holding_over";
                      const isNotice = r.status === "notice_served";
                      const cleanMobileSpace = stripPropertyPrefix(r.space_name, r.property_name) || r.space_name;
                      const cleanMobileBldg = stripPropertyPrefix(r.building_name, r.property_name);
                      const displayMobileBldg = cleanMobileBldg || (r.building_name?.toLowerCase() === r.property_name?.toLowerCase() ? "Main Building" : r.building_name) || "";

                      return (
                        <div
                          key={r.id}
                          onClick={() => {
                            if (isVacant) {
                              setSelectedVacantSpace(r);
                              setVacantModalOpen(true);
                            } else if (!isDeal) {
                              setSelectedContractId(r.id);
                              setDrawerOpen(true);
                            }
                          }}
                          className={`p-4 rounded-2xl border transition active:scale-[0.99] cursor-pointer shadow-2xs space-y-2.5 ${isHoldingOver
                              ? "bg-rose-50/70 border-rose-200"
                              : isNotice
                                ? "bg-amber-50/70 border-amber-200"
                                : isVacant
                                  ? "bg-slate-100/70 border-slate-200 text-slate-500"
                                  : isDeal
                                    ? "bg-amber-50/40 border-amber-200 text-amber-950"
                                    : isFuture
                                      ? "bg-blue-50/50 border-blue-200 text-blue-950"
                                      : "bg-white border-slate-200 text-slate-900"
                            }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="font-black text-sm text-slate-900 truncate flex items-center gap-1.5">
                                <span>{isVacant ? "(Vacant Space)" : r.occupant_name}</span>
                                {r.is_critical && (
                                  <span className="text-amber-500 text-xs" title="Critical Occupant">★</span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500 font-medium mt-0.5 flex items-center gap-1.5 flex-wrap">
                                <span className="font-bold text-teal-800">{cleanMobileSpace}</span>
                                <span className="font-mono text-[10px] text-slate-400">({r.space_code})</span>
                                {displayMobileBldg && <span>· {displayMobileBldg}</span>}
                                <span>· {r.floor_name || (r.floor === 0 ? "Ground Floor" : `Floor ${r.floor || 1}`)}</span>
                              </div>
                            </div>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[9.5px] font-black uppercase tracking-wider shrink-0 ${isVacant
                                  ? "bg-slate-200 text-slate-600"
                                  : isHoldingOver
                                    ? "bg-rose-100 text-rose-800 border border-rose-300"
                                    : isNotice
                                      ? "bg-amber-100 text-amber-800 border border-amber-300"
                                      : isFuture
                                        ? "bg-blue-100 text-blue-800"
                                        : r.status === "active"
                                          ? "bg-emerald-100 text-emerald-800"
                                          : "bg-purple-100 text-purple-800"
                                }`}
                            >
                              {r.status?.replace(/_/g, " ")}
                            </span>
                          </div>

                          <div className="grid grid-cols-2 gap-2 text-xs pt-2 border-t border-slate-100">
                            <div>
                              <span className="text-[10px] text-slate-400 uppercase font-bold block">
                                {isLeasing ? "Arrears Flag" : "Monthly Base"}
                              </span>
                              {isLeasing ? (
                                <span className={`inline-block font-bold text-xs px-2 py-0.5 rounded-md ${r.has_arrears ? "bg-rose-100 text-rose-800" : "bg-emerald-100 text-emerald-800"
                                  }`}>
                                  {r.arrears_status === "Yes" ? "Overdue: Yes" : "Overdue: No"}
                                </span>
                              ) : (
                                <span className="font-mono font-bold text-teal-900 text-sm">
                                  {isVacant
                                    ? `(₹${Number(r.asking_rent || 0).toLocaleString("en-IN")})`
                                    : `₹${Math.round(r.monthly_base_rent || 0).toLocaleString("en-IN")}`}
                                </span>
                              )}
                            </div>
                            <div className="text-right">
                              <span className="text-[10px] text-slate-400 uppercase font-bold block">Area</span>
                              <span className="font-mono font-bold text-slate-700">
                                {r.area_sqft ? Number(r.area_sqft).toLocaleString("en-IN") : "—"} sqft
                              </span>
                            </div>
                          </div>

                          <div className="text-[10px] text-slate-500 flex items-center justify-between pt-1">
                            <span>
                              Expiry: <strong className="text-slate-700">{r.expiry_date || "—"}</strong>
                              {r.days_to_expiry !== null && r.days_to_expiry < 90 && (
                                <span className="ml-1 text-rose-600 font-bold">({r.days_to_expiry}d left)</span>
                              )}
                            </span>
                            <span className="text-teal-700 font-bold flex items-center gap-0.5">
                              {isVacant ? "Available Actions" : "Open Drawer"} <ChevronRight size={12} />
                            </span>
                          </div>
                        </div>
                      );
                    })}

                    {/* Mobile Totals Footer Card */}
                    <div className="p-4 rounded-2xl bg-slate-900 text-white shadow-lg space-y-1">
                      <span className="text-[10px] uppercase font-bold tracking-wider text-teal-300 block">
                        TOTAL REGISTER ({visibleRows.length} ROWS)
                      </span>
                      <div className="flex items-center justify-between">
                        <span className="text-xs text-slate-300 font-medium">
                          {visibleRows.reduce((sum: number, r: any) => sum + (r.area_sqft || 0), 0).toLocaleString("en-IN")} sqft
                        </span>
                        <span className="font-mono font-bold text-base text-white">
                          {isLeasing ? (
                            "Financials Confidential"
                          ) : (
                            `₹${Math.round(visibleRows.reduce((sum: number, r: any) => sum + (r.monthly_base_rent || 0), 0)).toLocaleString("en-IN")}`
                          )}
                        </span>
                      </div>
                    </div>
                  </>
                )}
              </div>

              {/* Desktop Spreadsheet Grid (hidden sm:block with S-10 standard columns) */}
              <div className="hidden sm:block overflow-x-auto">
                <table className="w-full text-left border-separate border-spacing-0 text-xs whitespace-nowrap">
                  <thead className="sticky top-0 z-20">
                    <tr className="bg-slate-100/90 text-slate-600 font-bold uppercase text-[10px] tracking-wider select-none">
                      <th className="p-3.5 sticky left-0 bg-slate-100 z-30 min-w-[240px] max-w-[260px] border-b-2 border-r-2 border-slate-300 shadow-[4px_0_8px_-2px_rgba(0,0,0,0.12)]">
                        Space & Code
                      </th>
                      {visibleColumns.building && (
                        <th className="p-3.5 min-w-[150px] border-b-2 border-r border-slate-200 bg-slate-50/95">
                          Building & Floor
                        </th>
                      )}
                      <th className="p-3.5 min-w-[180px] border-b-2 border-r border-slate-200 bg-slate-50/95">
                        Occupant / Lessee
                      </th>
                      {visibleColumns.model && (
                        <th className="p-3.5 min-w-[90px] border-b-2 border-r border-slate-200 bg-slate-50/95">
                          Model
                        </th>
                      )}
                      {visibleColumns.area && (
                        <th className="p-3.5 text-right min-w-[100px] border-b-2 border-r border-slate-200 bg-slate-50/95">
                          Area (sqft)
                        </th>
                      )}
                      {visibleColumns.rate && !isLeasing && (
                        <th className="p-3.5 text-right min-w-[110px] border-b-2 border-r border-slate-200 bg-slate-50/95">
                          Rate (₹/sqft)
                        </th>
                      )}
                      {visibleColumns.baseRent && !isLeasing && (
                        <th className="p-3.5 text-right min-w-[125px] border-b-2 border-r border-slate-200 bg-slate-50/95">
                          Monthly Base
                        </th>
                      )}
                      {visibleColumns.cam && !isLeasing && (
                        <th className="p-3.5 text-right min-w-[115px] border-b-2 border-r border-slate-200 bg-slate-50/95">
                          CAM (₹)
                        </th>
                      )}
                      {visibleColumns.grossRent && !isLeasing && (
                        <th className="p-3.5 text-right min-w-[130px] border-b-2 border-r border-slate-200 bg-slate-50/95">
                          Gross Monthly
                        </th>
                      )}
                      {visibleColumns.escalation && (
                        <th className="p-3.5 min-w-[130px] border-b-2 border-r border-slate-200 bg-slate-50/95">
                          Escalation
                        </th>
                      )}
                      {visibleColumns.expiry && (
                        <th className="p-3.5 min-w-[110px] border-b-2 border-r border-slate-200 bg-slate-50/95">
                          Expiry Date
                        </th>
                      )}
                      {visibleColumns.arrears && (
                        <th className="p-3.5 text-center min-w-[120px] border-b-2 border-r border-slate-200 bg-slate-50/95">
                          {isLeasing ? "Arrears Y/N" : "Outstanding Arrears"}
                        </th>
                      )}
                      {visibleColumns.status && (
                        <th className="p-3.5 text-center min-w-[110px] border-b-2 border-r border-slate-200 bg-slate-50/95">
                          Status
                        </th>
                      )}
                      <th className="p-3.5 text-right min-w-[90px] border-b-2 border-slate-200 bg-slate-50/95">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {loading ? (
                      <tr>
                        <td colSpan={14} className="p-12 text-center text-slate-400">
                          <RefreshCw className="w-5 h-5 animate-spin mx-auto text-teal-700 mb-2" />
                          Recalculating rent roll register for {asOfDate}...
                        </td>
                      </tr>
                    ) : visibleRows.length === 0 ? (
                      <tr>
                        <td colSpan={14} className="p-16 text-center text-slate-500">
                          <div className="flex flex-col items-center justify-center gap-2.5 max-w-md mx-auto">
                            <div className="w-12 h-12 rounded-2xl bg-teal-50 border border-teal-200/80 flex items-center justify-center text-[#0F8B7D] mb-1 shadow-2xs">
                              <Building2 className="w-6 h-6" />
                            </div>
                            <span className="font-extrabold text-slate-900 text-base">Your Rent Roll is Empty</span>
                            <span className="text-xs text-slate-400 leading-relaxed max-w-sm">
                              No active contracts or units in this workspace. Set up your property or create your first lease deed to start tracking collections and escalations.
                            </span>
                            <div className="flex items-center gap-2.5 mt-3">
                              <button
                                type="button"
                                onClick={() => {
                                  setPreloadSpaceId(undefined);
                                  setPreloadPropertyId(undefined);
                                  setHierarchyTab("property");
                                  setMasterDataOpen(true);
                                }}
                                className="px-4 py-2.5 rounded-xl bg-[#0F8B7D] text-white font-bold text-xs hover:bg-[#0c7064] transition shadow-xs inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                <Building2 size={14} />
                                <span>Register Property</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setPreloadSpaceId(undefined);
                                  setHierarchyTab("tenant");
                                  setMasterDataOpen(true);
                                }}
                                className="px-4 py-2.5 rounded-xl bg-white border border-slate-300 text-slate-700 font-bold text-xs hover:bg-slate-50 transition shadow-2xs cursor-pointer inline-flex items-center gap-1.5"
                              >
                                <UserPlus size={14} className="text-[#0F8B7D]" />
                                <span>Add Tenant</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setPreloadSpaceId(undefined);
                                  setHierarchyTab("contract");
                                  setMasterDataOpen(true);
                                }}
                                className="px-4 py-2.5 rounded-xl bg-white border border-slate-300 text-slate-700 font-bold text-xs hover:bg-slate-50 transition shadow-2xs cursor-pointer inline-flex items-center gap-1.5"
                              >
                                <Plus size={14} />
                                <span>New Contract</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setSmartImporterOpen(true)}
                                className="px-3.5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs transition cursor-pointer inline-flex items-center gap-1.5"
                              >
                                <FileSpreadsheet size={14} />
                                <span>Import Excel</span>
                              </button>
                            </div>
                          </div>
                        </td>
                      </tr>
                    ) : (
                      Object.entries(groupedRows).map(([propName, propRows]) => {
                        // RR-70: Exclude payable head_lease and forecast_deal rows from receivable property subtotals
                        const receivableRows = propRows.filter(
                          (r: any) =>
                            r.type !== "head_lease" &&
                            r.direction !== "payable" &&
                            r.type !== "forecast_deal"
                        );
                        const propArea = receivableRows.reduce((sum: number, r: any) => sum + (r.area_sqft || 0), 0);
                        const propRent = receivableRows.reduce((sum: number, r: any) => sum + (r.monthly_base_rent || 0), 0);
                        const propArrears = receivableRows.reduce((sum: number, r: any) => sum + (r.outstanding_amount_inr || 0), 0);
                        const propHasArrears = receivableRows.some((r: any) => r.has_arrears);

                        return (
                          <React.Fragment key={`group-${propName}`}>
                            {/* Property Group Subtotal Header per S-10 */}
                            <tr className="bg-slate-100/90 font-bold text-xs select-none">
                              {/* Sticky Property Header Cell (Stays anchored when scrolling horizontally) */}
                              <td className="p-3.5 sticky left-0 z-10 bg-slate-100 min-w-[240px] max-w-[260px] border-t-2 border-b border-r-2 border-slate-300 shadow-[4px_0_8px_-2px_rgba(0,0,0,0.08)]">
                                <div className="flex items-center gap-2">
                                  <Building2 className="w-4 h-4 text-teal-700 shrink-0" />
                                  <span className="font-extrabold text-slate-900 text-sm tracking-tight truncate" title={propName}>
                                    {propName}
                                  </span>
                                  <span className="text-slate-500 font-mono text-[11px] shrink-0 font-semibold bg-slate-200/80 px-1.5 py-0.5 rounded">
                                    {propRows.length} {propRows.length === 1 ? "space" : "spaces"}
                                  </span>
                                </div>
                              </td>

                              {/* Scrollable Subtotal Metrics Cell */}
                              <td
                                colSpan={
                                  (visibleColumns.building ? 1 : 0) +
                                  1 + // Occupant
                                  (visibleColumns.model ? 1 : 0) +
                                  (visibleColumns.area ? 1 : 0) +
                                  (visibleColumns.rate && !isLeasing ? 1 : 0) +
                                  (visibleColumns.baseRent && !isLeasing ? 1 : 0) +
                                  (visibleColumns.cam && !isLeasing ? 1 : 0) +
                                  (visibleColumns.grossRent && !isLeasing ? 1 : 0) +
                                  (visibleColumns.escalation ? 1 : 0) +
                                  (visibleColumns.expiry ? 1 : 0) +
                                  (visibleColumns.arrears ? 1 : 0) +
                                  (visibleColumns.status ? 1 : 0) +
                                  1 // Actions
                                }
                                className="p-3.5 bg-slate-100 border-t-2 border-b border-slate-300 text-right"
                              >
                                <div className="flex items-center justify-end gap-6 font-mono text-xs pr-4 text-slate-700">
                                  <span>
                                    Area: <strong className="text-slate-900">{propArea.toLocaleString("en-IN")}</strong> sq ft
                                  </span>
                                  {!isLeasing && (
                                    <span>
                                      Monthly Base:{" "}
                                      <strong className="text-teal-900">
                                        ₹{Math.round(propRent).toLocaleString("en-IN")}
                                      </strong>
                                    </span>
                                  )}
                                  <span>
                                    Arrears:{" "}
                                    <strong
                                      className={
                                        propHasArrears ? "text-rose-600 font-bold" : "text-emerald-700"
                                      }
                                    >
                                      {isLeasing
                                        ? propHasArrears
                                          ? "Yes"
                                          : "No"
                                        : `₹${Math.round(propArrears).toLocaleString("en-IN")}`}
                                    </strong>
                                  </span>
                                </div>
                              </td>
                            </tr>

                            {propRows.map((r: any) => {
                              const isVacant = r.type === "vacant_space";
                              const isDeal = r.type === "forecast_deal";
                              const isFuture = r.status === "future";
                              const isHoldingOver = r.status === "holding_over";
                              const isNotice = r.status === "notice_served";

                              const cleanSpaceName = stripPropertyPrefix(r.space_name, r.property_name || propName) || r.space_name;
                              const rawBuilding = r.building_name || "";
                              const cleanBuilding = stripPropertyPrefix(rawBuilding, r.property_name || propName);
                              const displayBuilding = cleanBuilding || (rawBuilding.toLowerCase() === (r.property_name || propName).toLowerCase() ? "Main Building" : rawBuilding) || "—";

                              return (
                                <tr
                                  key={r.id}
                                  onClick={() => {
                                    if (isVacant) {
                                      setSelectedVacantSpace(r);
                                      setVacantModalOpen(true);
                                    } else if (!isDeal) {
                                      setSelectedContractId(r.id);
                                      setDrawerOpen(true);
                                    }
                                  }}
                                  className={`transition cursor-pointer group ${isHoldingOver
                                      ? "bg-rose-50 border-l-4 border-l-rose-500 hover:bg-rose-100/70"
                                      : isNotice
                                        ? "bg-amber-50 border-l-4 border-l-amber-500 hover:bg-amber-100/70"
                                        : isVacant
                                          ? "bg-slate-50 text-slate-500 hover:bg-slate-100"
                                          : isDeal
                                            ? "bg-amber-50/50 text-amber-900 italic hover:bg-amber-100/60"
                                            : isFuture
                                              ? "bg-blue-50/50 hover:bg-blue-100/60 text-blue-950"
                                              : "bg-white hover:bg-slate-50 text-slate-900"
                                    }`}
                                >
                                  {/* 1. Space & Code (Sticky with solid background to prevent horizontal scroll overlap) */}
                                  <td className={`p-3.5 sticky left-0 z-10 font-bold min-w-[240px] max-w-[260px] border-b border-r-2 border-slate-300 shadow-[4px_0_8px_-2px_rgba(0,0,0,0.08)] transition-colors ${isHoldingOver
                                      ? "bg-rose-50 group-hover:bg-rose-100"
                                      : isNotice
                                        ? "bg-amber-50 group-hover:bg-amber-100"
                                        : isVacant
                                          ? "bg-slate-50 group-hover:bg-slate-100"
                                          : isDeal
                                            ? "bg-amber-50 group-hover:bg-amber-100"
                                            : isFuture
                                              ? "bg-blue-50 group-hover:bg-blue-100"
                                              : "bg-white group-hover:bg-slate-50"
                                    }`}>
                                    <span className="block text-slate-900 truncate" title={cleanSpaceName}>{cleanSpaceName}</span>
                                    <span className="text-[10px] text-slate-400 font-mono block">{r.space_code}</span>
                                  </td>

                                  {/* 2. Building & Floor */}
                                  {visibleColumns.building && (
                                    <td className="p-3.5 text-slate-600 border-b border-r border-slate-200/80 min-w-[150px]">
                                      <span className="font-semibold text-slate-800 block truncate" title={displayBuilding}>{displayBuilding}</span>
                                      <span className="block text-[10px] text-slate-400 font-medium">{r.floor_name || (r.floor === 0 ? "Ground Floor" : `Floor ${r.floor || 1}`)}</span>
                                    </td>
                                  )}

                                  {/* 3. Occupant */}
                                  <td className="p-3.5 border-b border-r border-slate-200/80 min-w-[180px]">
                                    {isVacant ? (
                                      <span className="text-slate-400 italic font-semibold">(Vacant Space)</span>
                                    ) : isDeal ? (
                                      <span className="font-semibold text-amber-800">{r.occupant_name}</span>
                                    ) : (
                                      <div>
                                        <div className="flex items-center gap-1.5 font-bold text-slate-900">
                                          <span className="truncate max-w-[180px]" title={r.occupant_name}>{r.occupant_name}</span>
                                          {r.is_critical && (
                                            <span className="text-amber-500 text-xs shrink-0" title="Critical Occupant">★</span>
                                          )}
                                          {r.status === "lease_pending" && (
                                            <span className="text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded shrink-0">
                                              Lease Pending
                                            </span>
                                          )}
                                        </div>
                                        <span className="text-[10px] text-slate-400 font-mono block truncate">
                                          {r.status === "lease_pending"
                                            ? "Enrolled Tenant · Active Assignment"
                                            : `${r.contract_code}${r.occupant_trade_name && r.occupant_trade_name !== "—" && r.occupant_trade_name !== r.occupant_name ? ` · Trade: ${r.occupant_trade_name}` : ""} · ${r.industry}`}
                                        </span>
                                      </div>
                                    )}
                                  </td>

                                  {/* 4. Model */}
                                  {visibleColumns.model && (
                                    <td className="p-3.5 text-[11px] font-semibold text-slate-600 capitalize border-b border-r border-slate-200/80 min-w-[90px]">
                                      <span>{r.billing_model || "area"}</span>
                                      {Number(r.leased_seats || r.seats || 0) > 0 && r.billing_model === "seats" && (
                                        <span className="block text-[10px] font-mono text-teal-700 font-bold normal-case">
                                          {r.leased_seats || r.seats} seats
                                          {r.workstations_capacity > 0 ? ` / ${r.workstations_capacity}` : ""}
                                        </span>
                                      )}
                                    </td>
                                  )}

                                  {/* 5. Area */}
                                  {visibleColumns.area && (
                                    <td className="p-3.5 text-right font-mono font-medium border-b border-r border-slate-200/80 min-w-[100px] tabular-nums">
                                      {r.area_sqft ? Number(r.area_sqft).toLocaleString("en-IN") : "—"}
                                    </td>
                                  )}

                                  {/* 6. Current Rate (Hidden if Leasing) */}
                                  {visibleColumns.rate && !isLeasing && (
                                    <td className="p-3.5 text-right font-mono text-slate-700 border-b border-r border-slate-200/80 min-w-[110px] tabular-nums">
                                      {isVacant
                                        ? (r.asking_rate_per_sqft ? `(₹${r.asking_rate_per_sqft})` : "—")
                                        : r.billing_model === "seats" && r.rate_per_seat
                                          ? `₹${Number(r.rate_per_seat).toLocaleString("en-IN")}/seat`
                                          : r.billing_model === "fixed"
                                            ? "Fixed"
                                            : r.current_rate_per_sqft
                                              ? `₹${r.current_rate_per_sqft}`
                                              : "—"}
                                    </td>
                                  )}

                                  {/* 7. Monthly Base Rent (Hidden if Leasing) */}
                                  {visibleColumns.baseRent && !isLeasing && (
                                    <td className="p-3.5 text-right font-mono border-b border-r border-slate-200/80 min-w-[125px] tabular-nums">
                                      {isVacant ? (
                                        <span className="text-slate-400">
                                          (₹{Number(r.asking_rent || 0).toLocaleString("en-IN")})
                                        </span>
                                      ) : isDeal ? (
                                        <span className="font-semibold text-amber-800">
                                          ₹{Math.round(r.monthly_base_rent || 0).toLocaleString("en-IN")}
                                        </span>
                                      ) : (
                                        <strong className="text-teal-900 font-bold">
                                          ₹{Math.round(r.monthly_base_rent || 0).toLocaleString("en-IN")}
                                        </strong>
                                      )}
                                    </td>
                                  )}

                                  {/* 8. CAM Monthly (Hidden if Leasing) */}
                                  {visibleColumns.cam && !isLeasing && (
                                    <td className="p-3.5 text-right font-mono text-slate-600 border-b border-r border-slate-200/80 min-w-[115px] tabular-nums">
                                      {r.cam_monthly_inr ? `₹${Math.round(r.cam_monthly_inr).toLocaleString("en-IN")}` : "—"}
                                    </td>
                                  )}

                                  {/* 9. Gross Monthly (Hidden if Leasing) */}
                                  {visibleColumns.grossRent && !isLeasing && (
                                    <td className="p-3.5 text-right font-mono font-bold text-slate-900 border-b border-r border-slate-200/80 min-w-[130px] tabular-nums">
                                      {r.gross_monthly_recurring_inr ? `₹${Math.round(r.gross_monthly_recurring_inr).toLocaleString("en-IN")}` : "—"}
                                    </td>
                                  )}

                                  {/* 10. Escalation Summary */}
                                  {visibleColumns.escalation && (
                                    <td className="p-3.5 text-[11px] text-slate-600 border-b border-r border-slate-200/80 min-w-[130px]">
                                      <span>{r.escalation_summary || "—"}</span>
                                      {r.next_escalation_date && (
                                        <span className="block text-[10px] text-teal-700 font-semibold">
                                          Next: {r.next_escalation_date}
                                          {!isLeasing && r.next_escalation_uplift_inr > 0
                                            ? ` (+₹${Math.round(r.next_escalation_uplift_inr).toLocaleString("en-IN")}/mo)`
                                            : ""}
                                        </span>
                                      )}
                                    </td>
                                  )}

                                  {/* 11. Expiry Date */}
                                  {visibleColumns.expiry && (
                                    <td className="p-3.5 font-mono text-[11px] font-semibold text-slate-700 border-b border-r border-slate-200/80 min-w-[110px]">
                                      <span>{r.expiry_date || "—"}</span>
                                      {r.days_to_expiry !== null && r.days_to_expiry < 90 && (
                                        <span className="block text-[10px] text-rose-600 font-bold">
                                          {r.days_to_expiry}d left
                                        </span>
                                      )}
                                    </td>
                                  )}

                                  {/* 12. Arrears / Outstanding (Role-Masked if Leasing) */}
                                  {visibleColumns.arrears && (
                                    <td className="p-3.5 text-center font-mono border-b border-r border-slate-200/80 min-w-[120px] tabular-nums">
                                      {isLeasing ? (
                                        <span className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-black ${r.has_arrears ? "bg-rose-100 text-rose-800" : "bg-emerald-100 text-emerald-800"
                                          }`}>
                                          {r.arrears_status === "Yes" ? "Overdue" : "Clear"}
                                        </span>
                                      ) : (
                                        <span className={r.has_arrears ? "text-rose-700 font-bold" : "text-slate-400"}>
                                          {r.has_arrears ? `₹${Math.round(r.outstanding_amount_inr).toLocaleString("en-IN")}` : "0"}
                                        </span>
                                      )}
                                    </td>
                                  )}

                                  {/* 13. Status Chip */}
                                  {visibleColumns.status && (
                                    <td className="p-3.5 text-center border-b border-r border-slate-200/80 min-w-[110px]">
                                      <span
                                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider inline-block ${isVacant
                                            ? "bg-slate-200 text-slate-600"
                                            : isHoldingOver
                                              ? "bg-rose-100 text-rose-800 border border-rose-300"
                                              : isNotice
                                                ? "bg-amber-100 text-amber-800 border border-amber-300"
                                                : isFuture
                                                  ? "bg-blue-100 text-blue-800"
                                                  : r.status === "active"
                                                    ? "bg-emerald-100 text-emerald-800"
                                                    : "bg-purple-100 text-purple-800"
                                          }`}
                                      >
                                        {r.status?.replace(/_/g, " ")}
                                      </span>
                                    </td>
                                  )}

                                  {/* 14. Details Action */}
                                  <td className="p-3.5 text-right border-b border-slate-200/80 min-w-[90px]">
                                    <span className="text-teal-700 font-bold text-xs flex items-center justify-end gap-1">
                                      {isVacant ? "Actions" : "View"} <ChevronRight className="w-3.5 h-3.5" />
                                    </span>
                                  </td>
                                </tr>
                              );
                            })}
                          </React.Fragment>
                        );
                      })
                    )}
                  </tbody>

                  {/* Totals Row (§S-10: Sum of Monthly Base Rent for Visible Rows) */}
                  {visibleRows.length > 0 && (
                    <tfoot>
                      <tr className="bg-slate-100 font-bold text-slate-900 text-xs">
                        <td className="p-4 sticky left-0 bg-slate-100 z-10 min-w-[240px] max-w-[260px] border-t-2 border-b border-r-2 border-slate-300 shadow-[4px_0_8px_-2px_rgba(0,0,0,0.12)] font-extrabold">
                          TOTALS ({visibleRows.length} Visible Rows)
                        </td>
                        <td className="border-t-2 border-b border-r border-slate-200/80" colSpan={(visibleColumns.building ? 1 : 0) + 1 + (visibleColumns.model ? 1 : 0)}></td>
                        <td className="p-4 text-right font-mono border-t-2 border-b border-r border-slate-200/80 min-w-[100px] tabular-nums">
                          {visibleRows
                            .reduce((sum: number, r: any) => sum + (r.area_sqft || 0), 0)
                            .toLocaleString("en-IN")}{" "}
                          sqft
                        </td>
                        {visibleColumns.rate && !isLeasing && <td className="p-4 border-t-2 border-b border-r border-slate-200/80 min-w-[110px]"></td>}
                        {visibleColumns.baseRent && !isLeasing && (
                          <td className="p-4 text-right font-mono text-teal-900 text-sm border-t-2 border-b border-r border-slate-200/80 min-w-[125px] tabular-nums">
                            ₹
                            {Math.round(
                              visibleRows.reduce((sum: number, r: any) => sum + (r.monthly_base_rent || 0), 0)
                            ).toLocaleString("en-IN")}
                          </td>
                        )}
                        {visibleColumns.cam && !isLeasing && (
                          <td className="p-4 text-right font-mono text-slate-700 border-t-2 border-b border-r border-slate-200/80 min-w-[115px] tabular-nums">
                            ₹
                            {Math.round(
                              visibleRows.reduce((sum: number, r: any) => sum + (r.cam_monthly_inr || 0), 0)
                            ).toLocaleString("en-IN")}
                          </td>
                        )}
                        {visibleColumns.grossRent && !isLeasing && (
                          <td className="p-4 text-right font-mono font-black text-slate-900 border-t-2 border-b border-r border-slate-200/80 min-w-[130px] tabular-nums">
                            ₹
                            {Math.round(
                              visibleRows.reduce((sum: number, r: any) => sum + (r.gross_monthly_recurring_inr || 0), 0)
                            ).toLocaleString("en-IN")}
                          </td>
                        )}
                        <td className="p-4 border-t-2 border-b border-slate-300" colSpan={(visibleColumns.escalation ? 1 : 0) + (visibleColumns.expiry ? 1 : 0) + (visibleColumns.arrears ? 1 : 0) + (visibleColumns.status ? 1 : 0) + 1}></td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>
          </main>

          {/* Vacant Space Action Modal (§S-10) */}
          {vacantModalOpen && selectedVacantSpace && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 animate-in fade-in duration-150">
              <div className="relative w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden p-6 space-y-4">
                <div className="flex items-start justify-between border-b border-slate-100 pb-3">
                  <div>
                    <span className="text-[10px] font-black uppercase tracking-wider text-teal-800 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded-md">
                      Vacant Space Opportunity
                    </span>
                    <h3 className="text-lg font-black text-slate-900 mt-1">
                      {selectedVacantSpace.space_name} ({selectedVacantSpace.space_code})
                    </h3>
                    <p className="text-xs text-slate-500">
                      {selectedVacantSpace.building_name} · {selectedVacantSpace.floor_name || (selectedVacantSpace.floor === 0 ? "Ground Floor" : `Floor ${selectedVacantSpace.floor || 1}`)}
                    </p>
                  </div>
                  <button
                    onClick={() => setVacantModalOpen(false)}
                    className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 transition cursor-pointer"
                  >
                    <X size={18} />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200/80 text-xs">
                  <div>
                    <span className="text-[10px] text-slate-400 font-bold uppercase block">Chargeable Area</span>
                    <span className="font-mono font-bold text-slate-800 text-sm">
                      {selectedVacantSpace.area_sqft?.toLocaleString("en-IN")} sqft
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 font-bold uppercase block">Asking Rate</span>
                    <span className="font-mono font-bold text-teal-900 text-sm">
                      {selectedVacantSpace.asking_rate_per_sqft ? `₹${selectedVacantSpace.asking_rate_per_sqft}/sqft` : "—"}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 font-bold uppercase block">Carpet Area</span>
                    <span className="font-mono font-bold text-slate-800">
                      {selectedVacantSpace.carpet_area_sqft?.toLocaleString("en-IN")} sqft
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 font-bold uppercase block">Monthly Potential</span>
                    <span className="font-mono font-bold text-teal-900">
                      ₹{Number(selectedVacantSpace.asking_rent || 0).toLocaleString("en-IN")}
                    </span>
                  </div>
                </div>

                <div className="space-y-2 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setVacantModalOpen(false);
                      setPreloadPropertyId(selectedVacantSpace.property_id || undefined);
                      setPreloadSpaceId(selectedVacantSpace.space_id);
                      setHierarchyTab("tenant");
                      setMasterDataOpen(true);
                    }}
                    className="w-full py-2.5 px-4 rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-800 font-bold text-xs border border-teal-200 flex items-center justify-center gap-2 transition cursor-pointer"
                  >
                    <UserPlus size={15} className="text-[#0F8B7D]" />
                    <span>Assign / Add Tenant to this Space</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setVacantModalOpen(false);
                      setPreloadPropertyId(selectedVacantSpace.property_id || undefined);
                      setPreloadSpaceId(selectedVacantSpace.space_id);
                      setHierarchyTab("contract");
                      setMasterDataOpen(true);
                    }}
                    className="w-full py-2.5 px-4 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7064] text-white font-bold text-xs shadow-md flex items-center justify-center gap-2 transition cursor-pointer"
                  >
                    <Plus size={15} />
                    <span>Create Lease Contract for this Space</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setVacantModalOpen(false);
                      setDealsOpen(true);
                    }}
                    className="w-full py-2.5 px-4 rounded-xl border border-slate-300 hover:bg-slate-50 text-slate-700 font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer"
                  >
                    <Briefcase size={15} className="text-amber-600" />
                    <span>Create Prospective Deal in Pipeline</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Contract Detail Drawer (480px per §S-22) */}
          <ContractDetailDrawer
            contractId={selectedContractId}
            isOpen={drawerOpen}
            onClose={() => {
              setDrawerOpen(false);
              setSelectedContractId(null);
            }}
            onRefresh={fetchRegisterData}
            onOpenDocViewer={(doc) => {
              setViewerDoc(doc);
              setViewerOpen(true);
            }}
          />

          {/* Document Viewer Modal with Watermark (§S-23) */}
          <DocumentViewerModal
            isOpen={viewerOpen}
            onClose={() => {
              setViewerOpen(false);
              setViewerDoc(null);
            }}
            document={viewerDoc}
          />

          {/* Deals Pipeline Modal (§S-18) */}
          <DealsRegisterView
            isOpen={dealsOpen}
            onClose={() => setDealsOpen(false)}
            onConvertToContract={(prefill) => {
              if (prefill?.space_id) {
                setPreloadSpaceId(prefill.space_id);
              }
              setHierarchyTab("contract");
              setMasterDataOpen(true);
            }}
          />

          {/* Expiry Pipeline Modal (§S-24) */}
          <ExpiryPipelineView
            isOpen={expiryOpen}
            onClose={() => setExpiryOpen(false)}
            onDealCreated={() => {
              fetchRegisterData();
            }}
          />

          {/* Escalation Calendar Modal (§S-25) */}
          <EscalationCalendarView
            isOpen={escalationOpen}
            onClose={() => setEscalationOpen(false)}
          />

          {/* Unified Commercial Hierarchy, Tenant & Lease Setup */}
          <PropertyHierarchyModal
            isOpen={masterDataOpen}
            onClose={() => {
              setMasterDataOpen(false);
              setPreloadSpaceId(undefined);
              setPreloadPropertyId(undefined);
            }}
            initialTab={hierarchyTab}
            initialSpaceId={preloadSpaceId}
            initialPropertyId={
              hierarchyTab === "property"
                ? preloadPropertyId
                : preloadPropertyId || (propertyFilter !== "all" ? propertyFilter : undefined)
            }
            onSuccess={fetchRegisterData}
          />

          {/* Smart Excel / CSV Bulk Importer Modal */}
          <RentRollExcelImporterModal
            isOpen={smartImporterOpen}
            onClose={() => setSmartImporterOpen(false)}
            onSuccess={() => {
              setSmartImporterOpen(false);
              fetchRegisterData();
            }}
          />

          {/* Payments & Collections Modal (§5.9, §5.13, §4.10) */}
          <PaymentsCollectionsView
            isOpen={paymentsOpen}
            onClose={() => setPaymentsOpen(false)}
            onRefreshParent={fetchRegisterData}
          />

          {/* Multi-Client & Flex Operations Modal (§4.3, §4.7, §5.10–11) */}
          <MultiClientFlexView
            isOpen={multiClientOpen}
            onClose={() => setMultiClientOpen(false)}
          />

          {/* Grace Period Policy Dialog Modal (§OI-8) */}
          {showGracePeriodModal && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
              <div className="relative w-full max-w-xl rounded-2xl bg-white border border-slate-200 p-6 shadow-2xl space-y-4">
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-teal-100 text-teal-800 flex items-center justify-center">
                      <ShieldCheck className="w-5 h-5 text-teal-700" />
                    </div>
                    <div>
                      <h3 className="text-base font-extrabold text-slate-900">
                        OfficeX Commercial Grace Period Policy
                      </h3>
                      <span className="text-xs text-slate-500 font-medium">
                        Protected Lease Terms · Zero Hard Lock Guarantee
                      </span>
                    </div>
                  </div>
                  <button
                    onClick={() => setShowGracePeriodModal(false)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="space-y-3 text-xs text-slate-600 leading-relaxed bg-slate-50 p-4 rounded-xl border border-slate-200/80">
                  <div className="flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 text-teal-600 shrink-0 mt-0.5" />
                    <div>
                      <strong className="text-slate-900">Zero Commercial Lockouts:</strong> Operations are never hard-locked.
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    onClick={() => setShowGracePeriodModal(false)}
                    className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs rounded-xl transition cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* S-40 Monthly Billing Run Modal */}
          <BillingRunModal
            isOpen={billingRunOpen}
            onClose={() => setBillingRunOpen(false)}
            onSuccess={fetchRegisterData}
          />

          {/* S-31 Sub-Meter Utility Readings Modal */}
          <MeterReadingsModal
            isOpen={metersOpen}
            onClose={() => setMetersOpen(false)}
            onSuccess={fetchRegisterData}
          />

          {/* S-52 Annual CAM Pool True-Up Modal */}
          <CamPoolModal
            isOpen={camPoolOpen}
            onClose={() => setCamPoolOpen(false)}
            onSuccess={fetchRegisterData}
          />

          {/* S-32 Monthly Flex Seat Count Submission Modal */}
          <SeatCountModal
            isOpen={seatCountOpen}
            onClose={() => setSeatCountOpen(false)}
            onSuccess={fetchRegisterData}
          />
        </div>
      </div>

      {/* Fixed Mobile Bottom App Bar */}
      <MobileBottomNav />
    </div>
  );
}
