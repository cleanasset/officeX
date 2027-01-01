"use client";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { getCanonicalAppUrl } from "@/lib/app-url";
import {
  Building2,
  TrendingUp,
  Receipt,
  Users,
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  ArrowDownRight,
  Calendar,
  Layers,
  Clock,
  CheckCircle2,
  DollarSign,
  PieChart,
  BarChart3,
  FileText,
  Download,
  Share2,
  RefreshCw,
  ChevronRight,
  ShieldAlert,
  Sparkles,
  MapPin,
  ExternalLink,
  ChevronDown,
  Eye,
  Check,
  X,
  CreditCard,
  Briefcase,
  Copy,
  UserCheck,
  Plus,
  FileSpreadsheet,
  Landmark,
  MessageCircle,
  Mail
} from "lucide-react";
import { getDelegatedEntityLabel } from "@/components/rent-roll/RentRollOnboardingWizard";
import PropertyHierarchyModal, { HierarchyTab } from "@/components/rent-roll/PropertyHierarchyModal";
import { useWizardDraftResume } from "@/lib/rent-roll/wizard-draft";
import RentRollExcelImporterModal from "@/components/rent-roll/RentRollExcelImporterModal";
import OwnerStatementModal from "@/components/rent-roll/OwnerStatementModal";
import { getClientAuthHeaders, isUserSubscribedSync } from "@/lib/auth-storage";
import {
  getTodayYmdIst,
  signedDiffDaysYmd,
} from "@/lib/rent-roll/billing/lease-financial-engine";

interface PropertySummary {
  id: string;
  name: string;
  code: string;
  location: string;
  areaSqft: number;
  occupiedSqft: number;
  occupancyPct: number;
  monthlyRevenue: number;
  status: "Performing" | "Stabilized" | "At Risk";
  assignedManager?: { name: string; email: string; type: string } | null;
  lat?: number;
  lng?: number;
}

interface OccupantRank {
  rank: number;
  name: string;
  property: string;
  space: string;
  monthlyRent: number;
  status: "Active" | "Expiring Soon" | "Expired";
}

interface ExpirationItem {
  id: string;
  occupant: string;
  property: string;
  space: string;
  expiryDate: string;
  daysLeft: number;
  status: "renewed" | "under_negotiation" | "approaching" | "vacating";
  renewalStatusText: string;
}

function formatINR(val: number): string {
  if (!val || isNaN(val)) return "₹0";
  if (val >= 10000000) {
    return `₹${(val / 10000000).toFixed(2)} Cr`;
  }
  if (val >= 100000) {
    return `₹${(val / 100000).toFixed(2)} L`;
  }
  return `₹${Math.round(val).toLocaleString("en-IN")}`;
}

export default function OwnerDashboardPage() {
  const [scope, setScope] = useState("all");
  const [period, setPeriod] = useState(() => {
    const istYmd = getTodayYmdIst();
    const [yr, mo] = istYmd.split("-").map(Number);
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return `${months[(mo || 1) - 1]}-${yr}`;
  });
  const [loading, setLoading] = useState(false);
  const [lastRefreshed, setLastRefreshed] = useState("Just now");
  const [statementModalOpen, setStatementModalOpen] = useState(false);
  const [isOnboarded, setIsOnboarded] = useState<boolean>(true);
  const [hierarchyModalOpen, setHierarchyModalOpen] = useState(false);
  const [hierarchyInitialTab, setHierarchyInitialTab] = useState<HierarchyTab>("building");

  // Restore wizard if page is refreshed in the middle of step 2, 3, etc.
  useWizardDraftResume(setHierarchyModalOpen, setHierarchyInitialTab);
  const [showNextStepBanner, setShowNextStepBanner] = useState(true);
  const [excelImporterOpen, setExcelImporterOpen] = useState(false);

  // Dynamic Data States (Zero pre-feeded mock data - cleanly empty until live data created)
  const [properties, setProperties] = useState<PropertySummary[]>([]);
  const [topOccupants, setTopOccupants] = useState<OccupantRank[]>([]);
  const [expirations, setExpirations] = useState<ExpirationItem[]>([]);
  const [agingBuckets, setAgingBuckets] = useState({
    b0_30: { count: 0, amount: 0 },
    b31_60: { count: 0, amount: 0 },
    b61_90: { count: 0, amount: 0 },
    b90_plus: { count: 0, amount: 0 },
    totalOutstanding: 0,
  });
  const [currentInvoicedTotal, setCurrentInvoicedTotal] = useState(0);
  const [currentInvoicedCount, setCurrentInvoicedCount] = useState(0);

  const [monthlyRevenueData, setMonthlyRevenueData] = useState<Array<{ month: string; collected: number; pending: number; projected: number }>>([]);
  const [delegatedCount, setDelegatedCount] = useState(0);
  const [ownerRemittanceDue, setOwnerRemittanceDue] = useState(0);
  const [openDisputes, setOpenDisputes] = useState<any[]>([]);
  const [pendingUtrs, setPendingUtrs] = useState<any[]>([]);
  const [brandLogo, setBrandLogo] = useState<string>("");
  const [brandName, setBrandName] = useState<string>("");

  // Delegated Manager State (§Manager Activation & Property Assignment)
  const [hasDelegatedManager, setHasDelegatedManager] = useState(false);
  const [delegatedManagerName, setDelegatedManagerName] = useState("");
  const [delegatedManagerEmail, setDelegatedManagerEmail] = useState("");
  const [delegatedManagerType, setDelegatedManagerType] = useState("pm_company");
  const [delegatedManagerUserRole, setDelegatedManagerUserRole] = useState("");
  const [managerLinkCopied, setManagerLinkCopied] = useState(false);
  const [propertyAssignments, setPropertyAssignments] = useState<Record<string, any>>({});
  const [reassignModalProperty, setReassignModalProperty] = useState<PropertySummary | null>(null);
  const [selectedNewManagerName, setSelectedNewManagerName] = useState("");
  const [selectedNewManagerEmail, setSelectedNewManagerEmail] = useState("");
  const [showManagerActivationBanner, setShowManagerActivationBanner] = useState(true);
  const [showBankingBanner, setShowBankingBanner] = useState(false);
  const [erpStatusLabel, setErpStatusLabel] = useState<string | null>(null);
  const [showSettingsBanner, setShowSettingsBanner] = useState(false);
  const [isActionsMenuOpen, setIsActionsMenuOpen] = useState(false);
  const [isRentRollSubscribed, setIsRentRollSubscribed] = useState<boolean>(() => isUserSubscribedSync());
  const actionsMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const onboardedFlag = localStorage.getItem("officex_rentroll_onboarded") === "true";
      setIsOnboarded(onboardedFlag);
      setIsRentRollSubscribed(isUserSubscribedSync());
      const uEmail = (localStorage.getItem("officex_user_email") || "").toLowerCase().trim();
      if (uEmail) {
        fetch('/api/subscription/status', { headers: getClientAuthHeaders() })
          .then(async (r) => {
            if (!r.ok) return null; // Never wipe paying user's subscription flags on transient 5xx
            return r.json().catch(() => null);
          })
          .then((d) => {
            if (!d) return;
            if (d?.subscribed && d.plan !== "none" && d.plan !== "free") {
              setIsRentRollSubscribed(true);
              localStorage.setItem(`officex_sub_${uEmail}`, "active");
              localStorage.setItem("officex_subscription", "active");
              localStorage.setItem("officex_subscription_status", "active");
              localStorage.setItem("officex_owner_subscribed", "true");
              localStorage.setItem("officex_rentroll_subscribed", "true");
            } else {
              setIsRentRollSubscribed(false);
              localStorage.setItem(`officex_sub_${uEmail}`, "inactive");
              localStorage.removeItem("officex_subscription");
              localStorage.removeItem("officex_subscription_status");
              localStorage.removeItem("officex_owner_subscribed");
              localStorage.removeItem("officex_rentroll_subscribed");
            }
          })
          .catch(() => {
            setIsRentRollSubscribed(isUserSubscribedSync());
          });
      } else {
        setIsRentRollSubscribed(isUserSubscribedSync());
      }
      const logo = localStorage.getItem("officex_brand_logo") || localStorage.getItem("officex_org_logo") || "";
      const bName = localStorage.getItem("officex_brand_name") || localStorage.getItem("officex_company_name") || "";
      if (logo) setBrandLogo(logo);
      if (bName) setBrandName(bName);

      const hasMgr = localStorage.getItem("officex_has_manager") === "true";
      const mgrName = localStorage.getItem("officex_manager_name") || "";
      const mgrEmail = localStorage.getItem("officex_manager_email") || "";
      const mgrType = localStorage.getItem("officex_manager_type") || "pm_company";
      const mgrUserRole = localStorage.getItem("officex_manager_user_role") || "";
      setHasDelegatedManager(hasMgr && Boolean(mgrName || mgrEmail));
      setDelegatedManagerName(mgrName);
      setDelegatedManagerEmail(mgrEmail);
      setDelegatedManagerType(mgrType);
      setDelegatedManagerUserRole(mgrUserRole);
      const isDismissed = localStorage.getItem("officex_dismiss_manager_banner") === "true";
      setShowManagerActivationBanner(!isDismissed);
      const isBankingDismissed = localStorage.getItem("officex_dismiss_banking_banner") === "true";
      const isSettingsDismissed = localStorage.getItem("officex_dismiss_settings_banner") === "true";
      const authHeaders = getClientAuthHeaders();
      fetch("/api/settings", { headers: authHeaders })
        .then((r) => r.json())
        .then((res) => {
          if (res.success) {
            if (!isSettingsDismissed && (!res.data?.organisation?.name || res.data.organisation.name.trim() === "")) {
              setShowSettingsBanner(true);
            }
          }
        })
        .catch(() => {});
      if (!isBankingDismissed) {
        fetch("/api/settings/billing-entities", { headers: authHeaders })
          .then((r) => r.json())
          .then((res) => {
            const entities = Array.isArray(res.data) ? res.data : [];
            const hasConfiguredBank = entities.some(
              (b: any) => Boolean(b.bank_account_number && b.bank_ifsc)
            );
            setShowBankingBanner(hasConfiguredBank);
          })
          .catch(() => setShowBankingBanner(false));
        fetch("/api/settings/erp-integrations", { headers: authHeaders })
          .then((r) => (r.ok ? r.json() : null))
          .then((res) => {
            if (!res) return;
            const cfg = res.config || res.data || res;
            const active: string[] = [];
            if (cfg?.tally?.enabled || cfg?.tally?.configured || cfg?.tally?.server_url) active.push("Tally Prime");
            if (cfg?.hostbooks?.enabled || cfg?.hostbooks?.company_id) active.push("HostBooks");
            if (cfg?.zoho?.enabled || cfg?.zoho?.organization_id) active.push("Zoho Books");
            setErpStatusLabel(active.length > 0 ? `${active.join(" · ")} Connected` : "ERP Not Configured");
          })
          .catch(() => setErpStatusLabel("ERP Not Configured"));
      } else {
        setShowBankingBanner(false);
      }

      try {
        const assigns = JSON.parse(localStorage.getItem("officex_property_assignments") || "{}");
        setPropertyAssignments(assigns);
      } catch {}
    }
  }, []);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (actionsMenuRef.current && !actionsMenuRef.current.contains(event.target as Node)) {
        setIsActionsMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const getManagerSharableLink = () => {
    const origin = getCanonicalAppUrl();
    const activePropName = (typeof window !== "undefined" ? localStorage.getItem("officex_selected_property_name") || localStorage.getItem("officex_active_property") || "" : "") || properties.find((p) => p.id === scope)?.name || properties[0]?.name || "";
    return `${origin}/invite?role=${encodeURIComponent(delegatedManagerType)}&mgr=${encodeURIComponent(delegatedManagerName)}&prop=${encodeURIComponent(activePropName)}&owner=${encodeURIComponent(brandName || "Commercial Property Owner")}&invite=act_${Date.now()}`;
  };

  const getManagerWhatsAppUrl = () => {
    const link = getManagerSharableLink();
    const activePropName = (typeof window !== "undefined" ? localStorage.getItem("officex_selected_property_name") || localStorage.getItem("officex_active_property") || "" : "") || properties.find((p) => p.id === scope)?.name || properties[0]?.name || "Commercial Assets";
    const text = `Hi ${delegatedManagerName}, you have been appointed as Managing Partner for ${activePropName}. Click the link below to activate your administrative portal and manage operations:\n\n${link}`;
    return `https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`;
  };

  const getManagerMailtoUrl = () => {
    const link = getManagerSharableLink();
    const activePropName = properties[0]?.name || "Commercial Assets";
    const subject = `Managing Partner Delegation - ${activePropName}`;
    const body = `Dear ${delegatedManagerName},\n\nYou have been authorized as the Managing Partner for ${activePropName}.\n\nPlease activate your operational workspace via the link below:\n\n${link}\n\nVia this portal, you can:\n• Manage commercial tenant leases and rent roll\n• Monitor collections, deposits, and statutory GST compliances\n• Coordinate facility desk and operations\n\nBest regards,\n${brandName || "Property Owner"}`;
    return `mailto:${delegatedManagerEmail || ""}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  };

  const handleCopyManagerActivationLink = () => {
    const inviteLink = getManagerSharableLink();
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(inviteLink);
      setManagerLinkCopied(true);
      setTimeout(() => setManagerLinkCopied(false), 3000);
    }
  };

  const handleDismissManagerActivationBanner = () => {
    setShowManagerActivationBanner(false);
    if (typeof window !== "undefined") {
      localStorage.setItem("officex_dismiss_manager_banner", "true");
    }
  };

  const handleDismissSettingsBanner = () => {
    setShowSettingsBanner(false);
    if (typeof window !== "undefined") {
      localStorage.setItem("officex_dismiss_settings_banner", "true");
    }
  };

  const handleSaveManagerAssignment = async () => {
    if (!reassignModalProperty) return;
    const currentAssignments = { ...propertyAssignments };
    const isRemoving = !selectedNewManagerName.trim() && !selectedNewManagerEmail.trim();
    const assignedObj = !isRemoving
      ? {
          name: selectedNewManagerName.trim(),
          email: selectedNewManagerEmail.trim().toLowerCase(),
          type: delegatedManagerType,
          assignedAt: new Date().toISOString(),
        }
      : null;

    if (assignedObj) {
      currentAssignments[reassignModalProperty.id] = assignedObj;
      currentAssignments[reassignModalProperty.name] = assignedObj;
    } else {
      delete currentAssignments[reassignModalProperty.id];
      delete currentAssignments[reassignModalProperty.name];
    }

    setPropertyAssignments(currentAssignments);
    if (typeof window !== "undefined") {
      localStorage.setItem("officex_property_assignments", JSON.stringify(currentAssignments));
    }

    // Persist third-party delegation directly in PostgreSQL so manager dashboard resolves live across devices
    try {
      await fetch(`/api/rent-roll/properties/${reassignModalProperty.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          clear_delegation: isRemoving,
          has_delegated_manager: !isRemoving,
          manager_name: assignedObj?.name || null,
          manager_email: assignedObj?.email || null,
          manager_type: assignedObj?.type || delegatedManagerType,
        }),
      });
    } catch (err) {
      console.warn("Could not persist property manager delegation:", err);
    }

    // Update in live properties list
    setProperties((prev) =>
      prev.map((p) =>
        p.id === reassignModalProperty.id ? { ...p, assignedManager: assignedObj } : p
      )
    );
    setReassignModalProperty(null);
  };

  useEffect(() => {
    fetchDashboardMetrics();
  }, [period]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const savedScope = localStorage.getItem("officex_selected_property");
      if (savedScope) setScope(savedScope);

      const handlePropertyUpdate = (e: any) => {
        if (e.detail?.propertyId) {
          setScope(e.detail.propertyId);
        }
      };
      window.addEventListener("officex-property-change", handlePropertyUpdate);
      return () => window.removeEventListener("officex-property-change", handlePropertyUpdate);
    }
  }, []);

  const fetchDashboardMetrics = async () => {
    try {
      setLoading(true);

      const authHeaders = getClientAuthHeaders();

      // 1. Fetch live properties, tenants, contracts, rent-roll register, and invoices in parallel
      const [propRes, tenantsRes, contractsRes, registerRes, invRes] = await Promise.all([
        fetch("/api/rent-roll/properties", { headers: authHeaders }).catch(() => null),
        fetch("/api/rent-roll/tenants", { headers: authHeaders }).catch(() => null),
        fetch("/api/contracts?approval_status=approved", { headers: authHeaders }).catch(() => null),
        fetch("/api/rent-roll/register", { headers: authHeaders }).catch(() => null),
        fetch("/api/invoices", { headers: authHeaders }).catch(() => null),
      ]);

      let contractsData: any[] = [];
      if (contractsRes && contractsRes.ok) {
        const cJson = await contractsRes.json();
        if (Array.isArray(cJson.data)) {
          contractsData = cJson.data;
        }
      }

      let tenantsData: any[] = [];
      if (tenantsRes && tenantsRes.ok) {
        const tJson = await tenantsRes.json();
        if (Array.isArray(tJson.data)) {
          tenantsData = tJson.data;
        }
      }

      let liveMonthlyRent = 0;
      let registerRows: any[] = [];
      if (registerRes && registerRes.ok) {
        const regJson = await registerRes.json();
        if (regJson.success) {
          liveMonthlyRent = Number(regJson.summary?.total_monthly_base_rent || 0);
          registerRows = regJson.rows || [];
        }
      }

      let liveProps: PropertySummary[] = [];
      if (propRes && propRes.ok) {
        const json = await propRes.json();
        if (Array.isArray(json.data) && json.data.length > 0) {
          setIsOnboarded(true);
          let storedAssignments: Record<string, any> = {};
          if (typeof window !== "undefined") {
            try {
              storedAssignments = JSON.parse(localStorage.getItem("officex_property_assignments") || "{}");
            } catch {
              storedAssignments = {};
            }
          }
          const hasMgr = typeof window !== "undefined" && localStorage.getItem("officex_has_manager") === "true";
          const mgrName = typeof window !== "undefined" ? localStorage.getItem("officex_manager_name") || "" : "";
          const mgrEmail = typeof window !== "undefined" ? localStorage.getItem("officex_manager_email") || "" : "";
          const mgrType = typeof window !== "undefined" ? localStorage.getItem("officex_manager_type") || "pm_agency" : "pm_agency";

          liveProps = json.data.map((p: any) => {
            const dbAssigned =
              p.has_delegated_manager || p.manager_name || p.manager_email
                ? {
                    name: p.manager_name || "Assigned Property Manager",
                    email: p.manager_email || "",
                    type: p.manager_type || mgrType,
                  }
                : null;
            const assigned =
              dbAssigned ||
              storedAssignments[p.id] ||
              storedAssignments[p.property_name] ||
              (hasMgr && mgrName ? { name: mgrName, email: mgrEmail, type: mgrType } : null);

            // Compute revenue from live rent roll per property cleanly
            const totalArea = parseFloat(p.total_leasable_area_sqft || 0);
            const propContractRows = registerRows.filter(
              (r: any) => r.type === "contract" && (r.property_id === p.id || r.property_name === p.property_name)
            );
            const propMonthlyRent = propContractRows.reduce(
              (sum: number, r: any) => sum + Number(r.monthly_base_rent || 0),
              0
            );
            const seenPropOccSpaces = new Set<string>();
            const propOccArea = propContractRows.reduce((sum: number, r: any) => {
              if (r.space_id) {
                if (seenPropOccSpaces.has(r.space_id)) return sum;
                seenPropOccSpaces.add(r.space_id);
              }
              return sum + Number(r.area_sqft || 0);
            }, 0);
            const occArea = propOccArea > 0 ? propOccArea : parseFloat(p.occupied_area_sqft || 0);
            const occPct = totalArea > 0 ? Math.min(100, Math.round((occArea / totalArea) * 100)) : 0;

            const finalRevenue =
              propMonthlyRent > 0
                ? propMonthlyRent
                : json.data.length === 1 && liveMonthlyRent > 0
                  ? liveMonthlyRent
                  : 0;

            return {
              id: p.id,
              name: p.property_name || "Commercial Property",
              code: p.property_code || "PROP",
              location: p.city ? `${p.city}${p.state ? `, ${p.state}` : ""}` : (p.location || ""),
              areaSqft: totalArea,
              occupiedSqft: occArea,
              occupancyPct: occPct,
              monthlyRevenue: finalRevenue,
              status: "Performing" as const,
              assignedManager: assigned,
            };
          });
        }
      }

      setProperties(liveProps);

      // Auto-heal stale property scope if selected property no longer exists
      if (typeof window !== "undefined") {
        const curScope = localStorage.getItem("officex_selected_property");
        if (curScope && curScope !== "all") {
          const exists = liveProps.some((p) => p.id === curScope || p.name.toLowerCase().trim() === curScope.toLowerCase().trim());
          if (!exists) {
            localStorage.setItem("officex_selected_property", "all");
            localStorage.setItem("officex_selected_property_name", "All Properties");
            setScope("all");
          }
        }
      }

      // Universal Portfolio Floor: sync cumulative sq.ft across all properties
      if (liveProps.length > 0) {
        const cumulativeSqft = liveProps.reduce((sum, p) => sum + (p.areaSqft || 0), 0);
        if (cumulativeSqft > 0 && typeof window !== "undefined") {
          localStorage.setItem("officex_total_portfolio_sqft", String(cumulativeSqft));
          sessionStorage.setItem("officex_total_portfolio_sqft", String(cumulativeSqft));
        }
      }

      // Auto-dismiss the "Add Buildings, Spaces & Tenants" banner if portfolio already has properties
      if (liveProps.length > 0) {
        setShowNextStepBanner(false);
      }

      // 2. Populate Top Occupants from register rows or contracts
      const activeContractRows = registerRows.filter((r: any) => r.type === "contract");
      if (activeContractRows.length > 0) {
        const topOccs: OccupantRank[] = activeContractRows.map((r: any, idx: number) => ({
          rank: idx + 1,
          name: r.occupant_name || "Tenant",
          property: r.property_name || liveProps[0]?.name || "Property",
          space: `${r.space_name || "Unit"} ${r.space_code ? `(${r.space_code})` : ""}`,
          monthlyRent: Number(r.monthly_base_rent || 0),
          status: "Active" as const,
        }));
        setTopOccupants(topOccs);

        const todayIst = getTodayYmdIst();
        const expList: ExpirationItem[] = activeContractRows.map((r: any) => {
          const endYmd = r.end_date ? String(r.end_date).slice(0, 10) : "";
          const daysLeft = endYmd ? (signedDiffDaysYmd(todayIst, endYmd) ?? 0) : 0;
          return {
            id: r.id,
            occupant: r.occupant_name || "Tenant",
            property: r.property_name || liveProps[0]?.name || "Property",
            space: r.space_name || "Unit",
            expiryDate: r.end_date || "",
            daysLeft: isNaN(daysLeft) ? 0 : daysLeft,
            status: daysLeft < 90 ? "approaching" : "renewed",
            renewalStatusText: daysLeft < 90 ? `${daysLeft} days remaining` : "Active Term",
          };
        });
        setExpirations(expList);
      } else if (contractsData.length > 0) {
        const sortedContracts = [...contractsData].sort(
          (a, b) => (Number(b.base_rent_rate) || 0) - (Number(a.base_rent_rate) || 0)
        );
        const topOccs: OccupantRank[] = sortedContracts.slice(0, 5).map((c: any, idx: number) => ({
          rank: idx + 1,
          name: c.occupant_name || c.tenant_name || "Tenant",
          property: c.property_name || liveProps[0]?.name || "Property",
          space: c.space_name || "Unit",
          monthlyRent: Number(c.base_rent_rate || 0),
          status: "Active" as const,
        }));
        setTopOccupants(topOccs);
      } else {
        setTopOccupants([]);
        setExpirations([]);
      }

      // 3. Process live invoices (total issued even if paid -> RR-52) & real aging from collections API
      let issuedGrossTotal = 0;
      let issuedCount = 0;
      if (invRes && invRes.ok) {
        try {
          const invJson = await invRes.json();
          const invList = invJson.data || invJson.invoices || [];
          if (Array.isArray(invList)) {
            const liveIssued = invList.filter(
              (i: any) => !["draft", "cancelled", "written_off"].includes(String(i.status || "").toLowerCase())
            );
            issuedCount = liveIssued.length;
            issuedGrossTotal = Math.round(
              liveIssued.reduce(
                (sum: number, i: any) => sum + (Number(i.gross_total) || Number(i.grossTotal) || 0),
                0
              ) * 100
            ) / 100;
          }
        } catch {}
      }
      setCurrentInvoicedTotal(issuedGrossTotal);
      setCurrentInvoicedCount(issuedCount);

      const agingRes = await fetch("/api/collections/aging", { headers: authHeaders }).catch(() => null);
      if (agingRes && agingRes.ok) {
        const agingJson = await agingRes.json();
        const b = agingJson.buckets || {};
        setAgingBuckets({
          b0_30: {
            count: (b.not_yet_due?.count || 0) + (b.current_0_30?.count || 0),
            amount: Math.round(((b.not_yet_due?.amount || 0) + (b.current_0_30?.amount || 0)) * 100) / 100,
          },
          b31_60: { count: b.overdue_31_60?.count || 0, amount: b.overdue_31_60?.amount || 0 },
          b61_90: { count: b.overdue_61_90?.count || 0, amount: b.overdue_61_90?.amount || 0 },
          b90_plus: { count: b.critical_90_plus?.count || 0, amount: b.critical_90_plus?.amount || 0 },
          totalOutstanding: Number(agingJson.total_outstanding || 0),
        });
      } else {
        setAgingBuckets({
          b0_30: { count: issuedCount, amount: issuedGrossTotal },
          b31_60: { count: 0, amount: 0 },
          b61_90: { count: 0, amount: 0 },
          b90_plus: { count: 0, amount: 0 },
          totalOutstanding: issuedGrossTotal,
        });
      }

      // 4. Fetch Multi-Client Mandates & Owner Statement
      const clientRes = await fetch("/api/multi-client/clients", { headers: authHeaders }).catch(() => null);
      if (clientRes && clientRes.ok) {
        const cJson = await clientRes.json();
        const clients = cJson.data || cJson.clients || [];
        setDelegatedCount(clients.filter((c: any) => !c.is_self).length);
      }

      const [stmtRes, dispRes, payRes] = await Promise.all([
        fetch("/api/multi-client/owner-statement", { headers: authHeaders }).catch(() => null),
        fetch("/api/collections/dispute", { headers: authHeaders }).catch(() => null),
        fetch("/api/payments", { headers: authHeaders }).catch(() => null),
      ]);
      if (stmtRes && stmtRes.ok) {
        const sJson = await stmtRes.json();
        const stmt = sJson.statement || sJson.data;
        if (stmt) {
          setOwnerRemittanceDue(stmt.net_remittance_inr || 0);
        }
      }
      if (dispRes && dispRes.ok) {
        const dJson = await dispRes.json().catch(() => ({}));
        const allDisp = Array.isArray(dJson.data)
          ? dJson.data
          : Array.isArray(dJson.disputes)
            ? dJson.disputes
            : [];
        setOpenDisputes(
          allDisp.filter(
            (d: any) => d.dispute_status === "open" || d.dispute_status === "under_investigation"
          )
        );
      } else {
        setOpenDisputes([]);
      }
      if (payRes && payRes.ok) {
        const pJson = await payRes.json().catch(() => ({}));
        const allPmts = Array.isArray(pJson.data) ? pJson.data : [];
        setPendingUtrs(allPmts.filter((p: any) => p.status === "pending_verification"));
      } else {
        setPendingUtrs([]);
      }

      setLastRefreshed(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
    } catch (e) {
      console.error("Owner metrics fetch error:", e);
    } finally {
      setLoading(false);
    }
  };

  const handleOnboardingComplete = async (data: any) => {
    if (typeof window !== "undefined") {
      localStorage.setItem("officex_rentroll_onboarded", "true");
      localStorage.setItem("officex_active_property", data.propertyName);
      if (data.spvName) localStorage.setItem("officex_property_spv", data.spvName);
      if (data.bankAccount) localStorage.setItem("officex_bank_account", data.bankAccount);
      if (data.bankIfsc) localStorage.setItem("officex_bank_ifsc", data.bankIfsc);
    }

    const newProp: PropertySummary = {
      id: `prop-${Date.now()}`,
      name: data.propertyName,
      code: data.propertyName.replace(/[^A-Za-z0-9]/g, "").slice(0, 6).toUpperCase() || "COMM",
      location: data.city,
      areaSqft: data.areaSqft,
      occupiedSqft: 0,
      occupancyPct: 0,
      monthlyRevenue: 0,
      status: "Performing",
    };

    setProperties([newProp]);
    setIsOnboarded(true);

    try {
      const res = await fetch("/api/rent-roll/properties", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          property_name: data.propertyName,
          property_type: data.propertyType,
          total_leasable_area_sqft: data.areaSqft,
          city: data.city || "Bengaluru",
          state: data.city && data.city.includes(",") ? data.city.split(",")[1].trim() : "Karnataka",
          country: "India",
          spv_name: data.spvName,
          bank_account: data.bankAccount,
          bank_ifsc: data.bankIfsc,
        }),
      });
      if (res.ok) {
        await fetchDashboardMetrics();
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("officex-property-change", { detail: { propertyName: data.propertyName } }));
        }
      }
    } catch (err) {
      console.error("Failed to persist property:", err);
    }
  };



  // Header KPI Computations (Clean, live computations with zero fake data)
  const displayedProperties =
    scope === "all" || !properties.some((p) => p.id === scope)
      ? properties
      : properties.filter((p) => p.id === scope);
  const totalPropertiesCount = displayedProperties.length;
  const totalLeasableArea = displayedProperties.reduce((acc, p) => acc + p.areaSqft, 0);
  const totalOccupiedArea = displayedProperties.reduce((acc, p) => acc + p.occupiedSqft, 0);
  const occupancyPercentage = totalLeasableArea > 0 ? Math.round((totalOccupiedArea / totalLeasableArea) * 1000) / 10 : 0;
  const totalMonthlyRevenue = displayedProperties.reduce((acc, p) => acc + p.monthlyRevenue, 0);
  const collectionsRate = 0.0; // Clean, zero pre-feeded rate until live billing occurs

  // Subscribed Capacity Tracking (Strictly 2% remaining threshold)
  const rawSubscribed = (typeof window !== "undefined" && Number(localStorage.getItem("officex_subscribed_sqft"))) || 0;
  const usedSqft = totalLeasableArea;
  const subscribedSqft = rawSubscribed && rawSubscribed > 0 ? rawSubscribed : (usedSqft > 0 ? usedSqft * 2 : 0);
  const remainingSqft = Math.max(0, subscribedSqft - usedSqft);
  const percentRemaining = subscribedSqft > 0 ? (remainingSqft / subscribedSqft) * 100 : 100;
  // STRICT REQUIREMENT: Warning ONLY comes when strictly 2% or less remains
  const is2PercentWarning = percentRemaining <= 2 && percentRemaining > 0 && usedSqft > 0;

  return (
    <div className="space-y-6 pb-12">
      {/* 2% Capacity Warning Banner (Strictly triggers when only 2% or less capacity remains) */}
      {is2PercentWarning && (
        <div className="bg-amber-50 border-2 border-amber-400 p-4 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-amber-950 shadow-sm animate-pulse">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-200 text-amber-800 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5 text-amber-700" />
            </div>
            <div>
              <h4 className="font-extrabold text-sm text-amber-900">
                ⚠️ Capacity Warning: Only {percentRemaining.toFixed(1)}% ({remainingSqft.toLocaleString("en-IN")} sq.ft) Remaining!
              </h4>
              <p className="text-xs text-amber-800 mt-0.5">
                You have utilized {usedSqft.toLocaleString("en-IN")} sq.ft out of your {subscribedSqft.toLocaleString("en-IN")} sq.ft subscribed quota. Expand your quota to register additional buildings.
              </p>
            </div>
          </div>
          <Link
            href="/operate/rent-roll/pricing"
            className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shrink-0 transition shadow-xs text-center"
          >
            Expand Quota (From ₹1/sq.ft)
          </Link>
        </div>
      )}

      {/* Delegated Manager Active & Link Status Banner */}
      {showManagerActivationBanner && hasDelegatedManager && delegatedManagerName && (
        <div className="bg-emerald-50/80 border border-emerald-200/80 rounded-2xl px-4 py-3 flex items-center justify-between gap-3 shadow-2xs">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <UserCheck className="w-4 h-4 text-white" />
            </div>
            <div className="text-xs text-slate-700 truncate">
              <span className="font-bold text-slate-900">Managing Partner:</span>{" "}
              {delegatedManagerName} {delegatedManagerEmail && `(${delegatedManagerEmail})`} · Sovereign access granted for day-to-day operations.
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
            <a
              href={getManagerWhatsAppUrl()}
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer shadow-2xs"
              title="Share manager link via WhatsApp"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>WhatsApp</span>
            </a>
            <a
              href={getManagerMailtoUrl()}
              className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer shadow-2xs"
              title="Send manager invite via Email"
            >
              <Mail className="w-3.5 h-3.5" />
              <span>Email</span>
            </a>
            <button
              type="button"
              onClick={handleCopyManagerActivationLink}
              className="px-2.5 py-1.5 rounded-lg bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-50 text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer shadow-2xs"
            >
              <Copy className="w-3.5 h-3.5 text-emerald-600" />
              <span>{managerLinkCopied ? "Copied!" : "Copy Link"}</span>
            </button>
            <button
              type="button"
              onClick={handleDismissManagerActivationBanner}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 transition cursor-pointer"
              title="Dismiss"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Onboarding Notice: Complete Company & Billing Profile */}
      {showSettingsBanner && (
        <div className="bg-gradient-to-r from-emerald-50 via-teal-50 to-white border border-emerald-200/90 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-2xs">
          <div className="flex items-start sm:items-center gap-3.5 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-[#0D7B6C] text-white flex items-center justify-center shrink-0 shadow-xs">
              <Building2 className="w-5 h-5 text-teal-200" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs sm:text-sm font-extrabold text-slate-900">Complete Your Company &amp; Billing Profile</span>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-100 text-emerald-800 border border-emerald-200">
                  Recommended Setup
                </span>
              </div>
              <p className="text-xs text-slate-600 font-medium mt-1 leading-relaxed max-w-3xl">
                Add your company name, GSTIN, and settlement bank account in Settings to generate legally compliant tax invoices, rent receipts, and branded tenant statements.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Link
              href="/settings"
              className="px-4 py-2.5 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white text-xs font-extrabold shrink-0 transition-all shadow-xs text-center flex items-center justify-center gap-2 group cursor-pointer"
            >
              <span>Complete Profile</span>
              <ArrowRight size={14} className="group-hover:translate-x-0.5 transition-transform" />
            </Link>
            <button
              type="button"
              onClick={handleDismissSettingsBanner}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 transition cursor-pointer"
              title="Dismiss"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Free Workspace Tier Capabilities Banner */}
      {!isRentRollSubscribed && (
        <div className="bg-gradient-to-r from-teal-50 via-emerald-50 to-slate-50 border border-teal-200/90 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-2xs">
          <div className="flex items-start sm:items-center gap-3.5">
            <div className="w-10 h-10 rounded-2xl bg-[#0D7B6C] text-white flex items-center justify-center shrink-0 shadow-xs">
              <Building2 className="w-5 h-5 text-teal-200" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs sm:text-sm font-extrabold text-slate-900">Free Operational Workspace Active</span>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-teal-100 text-[#0D7B6C] border border-teal-200">
                  Properties · Units · Tenants · Contracts
                </span>
              </div>
              <p className="text-xs text-slate-600 font-medium mt-1 leading-relaxed max-w-3xl">
                You can add and manage commercial properties, configure demarcated units, register tenants, create contracts, and assign third-party property managers freely. Automated Rent Roll calculation &amp; CAM billing requires an active subscription.
              </p>
            </div>
          </div>
          <Link
            href="/properties/rent-roll"
            className="px-4 py-2.5 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white text-xs font-extrabold shrink-0 transition-all shadow-xs text-center flex items-center justify-center gap-2 group cursor-pointer"
          >
            <span>Unlock Rent Roll</span>
            <ArrowRight size={14} className="group-hover:translate-x-0.5 transition-transform" />
          </Link>
        </div>
      )}

      {/* Dashboard Top Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-200/80">
        <div className="flex items-center gap-3.5">
          {brandLogo && (
            <div className="w-12 h-12 rounded-2xl bg-white border border-slate-200 shadow-2xs p-1 flex items-center justify-center shrink-0">
              <img src={brandLogo} alt="Brand Logo" className="max-h-full max-w-full object-contain rounded-lg" />
            </div>
          )}
          <div>
            <h1 className="text-2xl font-black text-slate-900 tracking-tight">
              Portfolio Overview
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              {totalPropertiesCount} {totalPropertiesCount === 1 ? "asset" : "assets"} · {totalLeasableArea.toLocaleString("en-IN")} sqft leasable area · {occupancyPercentage.toFixed(0)}% leased
            </p>
          </div>
        </div>

        {/* Clean, Structured Action Bar */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Scope Selector */}
          <div className="relative">
            <select
              value={scope}
              onChange={(e) => {
                const newScope = e.target.value;
                setScope(newScope);
                if (typeof window !== "undefined") {
                  localStorage.setItem("officex_selected_property", newScope);
                  const pObj = properties.find((p) => p.id === newScope);
                  window.dispatchEvent(
                    new CustomEvent("officex-property-change", {
                      detail: { propertyId: newScope, propertyName: pObj?.name || "All Properties" },
                    })
                  );
                }
              }}
              className="appearance-none pl-3.5 pr-8 py-2 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-800 shadow-2xs hover:border-slate-300 focus:outline-none focus:ring-2 focus:ring-teal-600 cursor-pointer"
            >
              <option value="all">
                {properties.length > 0 ? `Consolidated Portfolio (${properties.length})` : "Consolidated Portfolio (0)"}
              </option>
              {properties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>

          {/* Primary Action: Add Property / Unit */}
          <button
            onClick={() => {
              setHierarchyInitialTab("property");
              setHierarchyModalOpen(true);
            }}
            className="px-3.5 py-2 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7064] text-white text-xs font-bold shadow-sm shadow-teal-700/20 transition flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add Asset / Unit</span>
          </button>

          {/* Secondary Action: Upload in Bulk */}
          <button
            onClick={() => setExcelImporterOpen(true)}
            className="px-3 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-semibold shadow-2xs transition flex items-center gap-1.5 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
            <span>Upload in Bulk</span>
          </button>

          {/* Operations Dropdown */}
          <div className="relative" ref={actionsMenuRef}>
            <button
              type="button"
              onClick={() => setIsActionsMenuOpen(!isActionsMenuOpen)}
              className="px-3 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-semibold shadow-2xs transition flex items-center gap-1.5 cursor-pointer"
            >
              <Briefcase className="w-3.5 h-3.5 text-slate-500" />
              <span>Operations ▾</span>
            </button>

            {isActionsMenuOpen && (
              <div className="absolute right-0 mt-2 w-56 bg-white rounded-xl border border-slate-200 shadow-xl p-1.5 z-40 animate-fadeIn text-slate-800">
                <Link
                  href="/dashboard/owner/banking"
                  onClick={() => setIsActionsMenuOpen(false)}
                  className="w-full px-3 py-2 rounded-lg text-left text-xs font-semibold hover:bg-slate-50 text-slate-700 flex items-center gap-2"
                >
                  <Landmark className="w-4 h-4 text-[#0D7B6C]" />
                  <span>Banking &amp; ERP Sync</span>
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    setIsActionsMenuOpen(false);
                    setStatementModalOpen(true);
                  }}
                  className="w-full px-3 py-2 rounded-lg text-left text-xs font-semibold hover:bg-slate-50 text-slate-700 flex items-center gap-2 cursor-pointer"
                >
                  <Receipt className="w-4 h-4 text-slate-500" />
                  <span>Owner Statement</span>
                </button>
                <Link
                  href="/settings/delegation"
                  onClick={() => setIsActionsMenuOpen(false)}
                  className="w-full px-3 py-2 rounded-lg text-left text-xs font-semibold hover:bg-slate-50 text-slate-700 flex items-center gap-2"
                >
                  <Briefcase className="w-4 h-4 text-teal-700" />
                  <span>Team &amp; Delegation</span>
                </Link>
              </div>
            )}
          </div>

          {/* Refresh button */}
          <button
            onClick={fetchDashboardMetrics}
            className="p-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-600 shadow-2xs transition cursor-pointer"
            title="Refresh Metrics"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin text-teal-600" : ""}`} />
          </button>
        </div>
      </div>

      {/* Dedicated Banking Coordinates & Direct ERP Invoicing Status Strip */}
      {showBankingBanner && (
        <div className="bg-slate-50/90 rounded-2xl border border-slate-200/90 p-3.5 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 relative">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#0D7B6C]/10 border border-[#0D7B6C]/20 flex items-center justify-center text-[#0D7B6C] shrink-0">
              <Landmark size={18} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 border border-emerald-200">
                  Remittance Bank Active
                </span>
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                  erpStatusLabel && erpStatusLabel.includes("Connected")
                    ? "text-emerald-800 bg-emerald-50 border-emerald-200"
                    : "text-amber-800 bg-amber-50 border-amber-200"
                }`}>
                  {erpStatusLabel || "ERP Setup Available"}
                </span>
              </div>
              <p className="text-xs text-slate-600 mt-0.5 truncate">
                {erpStatusLabel && erpStatusLabel.includes("Connected")
                  ? "Direct accounting sync is configured for issued invoices and verified UTR receipts."
                  : "Configure Tally Prime, Zoho Books, or HostBooks sync under Bank & ERP to automate accounting export."}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 self-start sm:self-auto">
            <Link
              href="/dashboard/owner/banking"
              className="px-3 py-1.5 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white text-xs font-bold transition flex items-center gap-1 shadow-2xs cursor-pointer"
            >
              <span>Manage Bank &amp; ERP</span>
              <ChevronRight size={13} />
            </Link>
            <button
              type="button"
              onClick={() => {
                setShowBankingBanner(false);
                if (typeof window !== "undefined") {
                  localStorage.setItem("officex_dismiss_banking_banner", "true");
                }
              }}
              className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-200/50 transition cursor-pointer"
              title="Dismiss"
            >
              <X size={15} />
            </button>
          </div>
        </div>
      )}

      {/* Open Tenant Billing Disputes Alert Strip */}
      {openDisputes.length > 0 && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-rose-100 border border-rose-200 flex items-center justify-center text-rose-700 shrink-0">
              <AlertTriangle size={18} />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md bg-rose-600 text-white">
                  {openDisputes.length} Open {openDisputes.length === 1 ? "Dispute" : "Disputes"}
                </span>
                <span className="text-xs font-bold text-rose-950 truncate">
                  {openDisputes[0].dispute_code} · {openDisputes[0].occupant_name || "Corporate Tenant"} ({openDisputes[0].invoice_number || "Invoice"})
                </span>
              </div>
              <p className="text-xs text-rose-800 mt-0.5 truncate">
                {openDisputes[0].dispute_reason}
              </p>
            </div>
          </div>
          <Link
            href="/operate/disputes"
            className="px-3.5 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold transition flex items-center gap-1.5 shrink-0 shadow-2xs self-start sm:self-auto"
          >
            <span>Review &amp; Resolve</span>
            <ArrowRight size={13} />
          </Link>
        </div>
      )}

      {/* Pending Bank Wire UTR Verifications Strip */}
      {pendingUtrs.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-100 border border-amber-200 flex items-center justify-center text-amber-800 shrink-0">
              <Landmark size={18} />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md bg-amber-600 text-white">
                  {pendingUtrs.length} Pending Bank {pendingUtrs.length === 1 ? "Transfer" : "Transfers"}
                </span>
                <span className="text-xs font-bold text-amber-950 truncate">
                  {pendingUtrs[0].occupant_name || "Tenant"} · UTR {pendingUtrs[0].payment_ref || pendingUtrs[0].payment_code} · ₹{Number(pendingUtrs[0].amount_inr || 0).toLocaleString("en-IN")}
                </span>
              </div>
              <p className="text-xs text-amber-800 mt-0.5 truncate">
                Confirm bank statement credit to mark the tenant&apos;s invoice as Paid.
              </p>
            </div>
          </div>
          <Link
            href="/operate/payments"
            className="px-3.5 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold transition flex items-center gap-1.5 shrink-0 shadow-2xs self-start sm:self-auto"
          >
            <span>Verify &amp; Mark Paid</span>
            <ArrowRight size={13} />
          </Link>
        </div>
      )}

      {/* Executive KPI Cards (5 Cards) — Clean, Spacious, Real Indian Figures */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3.5">
        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs hover:border-slate-300 transition">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Portfolio Assets</span>
            <Building2 className="w-4 h-4 text-slate-400" />
          </div>
          <p className="text-2xl font-black text-slate-900 mt-1.5">{totalPropertiesCount}</p>
          <div className="text-[11px] text-slate-500 font-medium mt-1 flex items-center gap-1.5">
            <span className={`w-1.5 h-1.5 rounded-full inline-block ${totalPropertiesCount > 0 ? "bg-emerald-500" : "bg-slate-300"}`} />
            {totalPropertiesCount > 0 ? `${totalPropertiesCount} Active ${totalPropertiesCount === 1 ? "Asset" : "Assets"}` : "0 Active assets"}
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs hover:border-slate-300 transition">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Total Leasable Area</span>
            <Layers className="w-4 h-4 text-slate-400" />
          </div>
          <p className="text-2xl font-black text-slate-900 mt-1.5">
            {totalLeasableArea.toLocaleString("en-IN")} <span className="text-xs font-normal text-slate-400">sqft</span>
          </p>
          <div className="text-[11px] text-teal-700 font-medium mt-1">
            {totalOccupiedArea.toLocaleString("en-IN")} sqft occupied
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs hover:border-slate-300 transition">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Occupancy Rate</span>
            <PieChart className="w-4 h-4 text-emerald-600" />
          </div>
          <p className="text-2xl font-black text-emerald-700 mt-1.5">{occupancyPercentage.toFixed(1)}%</p>
          <div className="text-[11px] text-emerald-700 font-semibold mt-1">
            {totalLeasableArea > 0 ? (occupancyPercentage >= 95 ? "Fully Leased Capacity" : `${occupancyPercentage.toFixed(0)}% Leased`) : "Vacant portfolio"}
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs hover:border-slate-300 transition">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Monthly Rent Roll</span>
            <TrendingUp className="w-4 h-4 text-teal-700" />
          </div>
          <p className="text-2xl font-black text-teal-800 mt-1.5">
            {formatINR(totalMonthlyRevenue)}
          </p>
          <div className="text-[11px] text-slate-500 font-medium mt-1">
            {totalMonthlyRevenue > 0 ? "Contracted monthly lease" : "₹0 Active lease revenue"}
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs hover:border-slate-300 transition">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Current Invoiced</span>
            <Receipt className="w-4 h-4 text-blue-600" />
          </div>
          <p className="text-2xl font-black text-slate-900 mt-1.5">
            {formatINR(currentInvoicedTotal > 0 ? currentInvoicedTotal : agingBuckets.totalOutstanding)}
          </p>
          <div className="text-[11px] text-slate-500 font-medium mt-1">
            {currentInvoicedCount > 0
              ? `${currentInvoicedCount} issued invoice${currentInvoicedCount === 1 ? "" : "s"} • Open ₹${Math.round(agingBuckets.totalOutstanding).toLocaleString("en-IN")}`
              : agingBuckets.totalOutstanding > 0
                ? `${period} Billing`
                : "No invoices issued"}
          </div>
        </div>
      </div>

      {/* Main Overview Grid: Properties (7 Cols) & Billing Cash Flow (5 Cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Properties & Assets (7 Cols) */}
        <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Portfolio Properties</h3>
              <p className="text-xs text-slate-500">Active commercial assets, occupancy, and contracted cash flow</p>
            </div>
            <Link
              href="/properties/rent-roll"
              className="text-xs font-semibold text-teal-700 hover:text-teal-900 flex items-center gap-1"
            >
              Open Full Rent Roll <ChevronRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {displayedProperties.length === 0 ? (
            <div className="py-12 px-4 text-center border border-dashed border-slate-200 rounded-xl bg-slate-50/50">
              <Building2 className="w-10 h-10 text-slate-300 mx-auto mb-2" />
              <h4 className="text-xs font-bold text-slate-700">No Commercial Properties in Register</h4>
              <p className="text-[11px] text-slate-400 mt-0.5 max-w-sm mx-auto">
                No commercial assets registered yet. Click below to onboard your primary commercial tower or import an Excel rent roll.
              </p>
              <div className="flex items-center justify-center gap-2 mt-4">
                <button
                  onClick={() => {
                    setHierarchyInitialTab("property");
                    setHierarchyModalOpen(true);
                  }}
                  className="px-3.5 py-1.5 rounded-lg bg-[#0F8B7D] hover:bg-[#0c7367] text-white text-xs font-bold shadow-xs transition cursor-pointer"
                >
                  + Add Property
                </button>
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50/80 text-slate-600 font-semibold border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3">Property Name</th>
                    <th className="py-2.5 px-3 text-right">Total Area</th>
                    <th className="py-2.5 px-3 text-right">Occupancy</th>
                    <th className="py-2.5 px-3 text-right">Monthly Rev</th>
                    <th className="py-2.5 px-3 text-center">Status</th>
                    <th className="py-2.5 px-3">Managing Partner</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {displayedProperties.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50/80 transition">
                      <td className="py-3 px-3">
                        <div className="font-bold text-slate-900">{p.name}</div>
                        <div className="text-[10px] text-slate-400 flex items-center gap-1 mt-0.5">
                          <MapPin className="w-3 h-3 text-slate-400" />
                          {p.location}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right text-slate-700 font-medium">
                        {p.areaSqft.toLocaleString("en-IN")} sqft
                      </td>
                      <td className="py-3 px-3 text-right">
                        <span className="font-bold text-slate-900">{p.occupancyPct}%</span>
                        <div className="w-16 bg-slate-100 h-1.5 rounded-full overflow-hidden ml-auto mt-1">
                          <div
                            className="bg-emerald-500 h-full rounded-full"
                            style={{ width: `${p.occupancyPct}%` }}
                          />
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-bold text-teal-800">
                        {formatINR(p.monthlyRevenue)}
                      </td>
                      <td className="py-3 px-3 text-center">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            p.status === "Performing"
                              ? "bg-emerald-100 text-emerald-800"
                              : p.status === "Stabilized"
                              ? "bg-blue-100 text-blue-800"
                              : "bg-amber-100 text-amber-800"
                          }`}
                        >
                          {p.status}
                        </span>
                      </td>
                      <td className="py-3 px-3">
                        {p.assignedManager?.name ? (
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-teal-50 border border-teal-200 text-teal-800 text-[10px] font-bold">
                              <UserCheck className="w-3 h-3 text-teal-600" />
                              {p.assignedManager.name}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setReassignModalProperty(p);
                                setSelectedNewManagerName(p.assignedManager?.name || "");
                                setSelectedNewManagerEmail(p.assignedManager?.email || "");
                              }}
                              className="text-[10px] text-teal-700 hover:text-teal-900 font-bold underline cursor-pointer"
                            >
                              Change
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px] font-medium">
                              Self-Managed
                            </span>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Right Column: Billing & Cash Flow Summary (5 Cols) */}
        <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Billing &amp; Cash Flow</h3>
              <p className="text-xs text-slate-500">{period} Billing Run &amp; Collections</p>
            </div>
            <Link
              href="/operate/billing-runs"
              className="text-xs font-semibold text-teal-700 hover:text-teal-900 flex items-center gap-1"
            >
              Billing Runs <ChevronRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {agingBuckets.totalOutstanding > 0 ? (
            <div className="p-4 rounded-xl bg-slate-50/70 border border-slate-200 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Total Outstanding</span>
                  <div className="font-extrabold text-sm text-slate-900">Active Billing Cycle</div>
                </div>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">
                  Collections Active
                </span>
              </div>

              <div className="pt-2 border-t border-slate-200 flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900">Total Invoiced Amount</span>
                <span className="text-base font-black text-teal-900">₹{Math.round(agingBuckets.totalOutstanding).toLocaleString("en-IN")}</span>
              </div>
            </div>
          ) : (
            <div className="p-6 rounded-xl bg-slate-50/70 border border-slate-200 text-center space-y-2">
              <p className="text-xs font-bold text-slate-700">No Invoices Pending</p>
              <p className="text-[11px] text-slate-500">
                Execute a billing run for your active contracts to generate monthly tax invoices.
              </p>
            </div>
          )}

          <div className="flex items-center gap-2 pt-1">
            <Link
              href="/operate/billing-runs"
              className="flex-1 py-2 text-center rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-800 font-bold text-xs transition border border-teal-200/80"
            >
              Open Billing Runs
            </Link>
            <Link
              href="/properties/rent-roll"
              className="flex-1 py-2 text-center rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs transition shadow-2xs"
            >
              View Lease Contract
            </Link>
          </div>
        </div>
      </div>

      {/* Top Tenants & Upcoming Expirations */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Top Occupants by Rent (6 Cols) */}
        <div className="lg:col-span-6 bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Top Tenants &amp; Leases</h3>
              <p className="text-xs text-slate-500">Highest gross contributing commercial occupants</p>
            </div>
            <span className="text-xs font-semibold text-slate-400">Rank 1–5</span>
          </div>

          {topOccupants.length === 0 ? (
            <div className="py-12 px-4 text-center border border-dashed border-slate-200 rounded-xl bg-slate-50/50">
              <Users className="w-10 h-10 text-slate-300 mx-auto mb-2" />
              <h4 className="text-xs font-bold text-slate-700">No Active Tenant Contracts</h4>
              <p className="text-[11px] text-slate-400 mt-0.5 max-w-sm mx-auto">
                Add corporate tenants and execute 39-point canonical lease agreements to track top revenue contributors.
              </p>
              <Link
                href="/properties/rent-roll"
                className="inline-block mt-3 px-3 py-1.5 rounded-lg bg-teal-50 border border-teal-200 text-teal-800 hover:bg-teal-100 text-xs font-bold transition"
              >
                + Add First Lease Agreement
              </Link>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3">#</th>
                    <th className="py-2.5 px-3">Occupant</th>
                    <th className="py-2.5 px-3">Property / Space</th>
                    <th className="py-2.5 px-3 text-right">Monthly Rent</th>
                    <th className="py-2.5 px-3 text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {topOccupants.map((occ) => (
                    <tr key={occ.rank} className="hover:bg-slate-50/80 transition">
                      <td className="py-2.5 px-3 font-bold text-slate-400">{occ.rank}</td>
                      <td className="py-2.5 px-3 font-bold text-slate-900">{occ.name}</td>
                      <td className="py-2.5 px-3 text-slate-600">
                        <div>{occ.property}</div>
                        <div className="text-[10px] text-slate-400">{occ.space}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-bold text-blue-700">
                        ₹{occ.monthlyRent.toLocaleString("en-IN")}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            occ.status === "Active"
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-amber-100 text-amber-800"
                          }`}
                        >
                          {occ.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Lease Expiration Pipeline (6 Cols) */}
        <div className="lg:col-span-6 bg-white rounded-2xl border border-slate-200/90 p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Lease Expiration Pipeline</h3>
              <p className="text-xs text-slate-500">Upcoming contract renewals within 90 days</p>
            </div>
            <Link
              href="/properties/rent-roll"
              className="text-xs font-semibold text-teal-700 hover:text-teal-900"
            >
              View Pipeline →
            </Link>
          </div>

          {expirations.length === 0 ? (
            <div className="py-12 px-4 text-center border border-dashed border-slate-200 rounded-xl bg-slate-50/50">
              <Clock className="w-10 h-10 text-slate-300 mx-auto mb-2" />
              <h4 className="text-xs font-bold text-slate-700">No Upcoming 90-Day Expirations</h4>
              <p className="text-[11px] text-slate-400 mt-0.5 max-w-sm mx-auto">
                All tenant agreements are currently active within their lock-in periods with zero pending renewals.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3">Occupant</th>
                    <th className="py-2.5 px-3">Property</th>
                    <th className="py-2.5 px-3">Expiry Date</th>
                    <th className="py-2.5 px-3 text-center">Days Left</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {expirations.map((exp) => {
                    const badgeColor =
                      exp.daysLeft < 30
                        ? "bg-rose-100 text-rose-800 border-rose-300"
                        : exp.daysLeft <= 60
                        ? "bg-amber-100 text-amber-800 border-amber-300"
                        : "bg-emerald-100 text-emerald-800 border-emerald-300";

                    return (
                      <tr key={exp.id} className="hover:bg-slate-50/80 transition">
                        <td className="py-2.5 px-3">
                          <div className="font-bold text-slate-900">{exp.occupant}</div>
                          <div className="text-[10px] text-slate-400">{exp.space}</div>
                        </td>
                        <td className="py-2.5 px-3 text-slate-600">{exp.property}</td>
                        <td className="py-2.5 px-3 font-mono text-slate-700">{exp.expiryDate}</td>
                        <td className="py-2.5 px-3 text-center">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${badgeColor}`}>
                            {exp.daysLeft} days
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <div className="flex items-center justify-end gap-1">
                            <Link
                              href="/properties/rent-roll"
                              className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-[10px] font-semibold"
                            >
                              Contract
                            </Link>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Collections & Aging Schedule */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-xs space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Collections & Aging Schedule</h3>
            <p className="text-xs text-slate-500">Receivables status categorized by payment aging</p>
          </div>
          <div className="text-xs font-bold text-rose-600 bg-rose-50 px-2.5 py-1 rounded-lg border border-rose-200">
            Total Outstanding: {formatINR(agingBuckets.totalOutstanding)}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <Link
            href="/dashboard/finance"
            className="p-4 rounded-xl bg-slate-50/70 border border-slate-200 hover:border-emerald-300 hover:bg-emerald-50/40 transition group"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 group-hover:text-emerald-700">0–30 Days (Current)</span>
              <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
            </div>
            <p className="text-lg font-black text-slate-900 group-hover:text-emerald-950 mt-1">
              {formatINR(agingBuckets.b0_30.amount)}
            </p>
            <p className="text-xs text-slate-500 mt-0.5">{agingBuckets.b0_30.count} invoices on schedule</p>
          </Link>

          <Link
            href="/dashboard/finance"
            className="p-4 rounded-xl bg-slate-50/70 border border-slate-200 hover:border-amber-300 hover:bg-amber-50/40 transition group"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 group-hover:text-amber-700">31–60 Days</span>
              <span className="w-2 h-2 rounded-full bg-amber-500"></span>
            </div>
            <p className="text-lg font-black text-slate-900 group-hover:text-amber-950 mt-1">
              {formatINR(agingBuckets.b31_60.amount)}
            </p>
            <p className="text-xs text-slate-500 mt-0.5">{agingBuckets.b31_60.count} invoices in early arrears</p>
          </Link>

          <Link
            href="/dashboard/finance"
            className="p-4 rounded-xl bg-slate-50/70 border border-slate-200 hover:border-orange-300 hover:bg-orange-50/40 transition group"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 group-hover:text-orange-700">61–90 Days</span>
              <span className="w-2 h-2 rounded-full bg-orange-500"></span>
            </div>
            <p className="text-lg font-black text-slate-900 group-hover:text-orange-950 mt-1">
              {formatINR(agingBuckets.b61_90.amount)}
            </p>
            <p className="text-xs text-slate-500 mt-0.5">{agingBuckets.b61_90.count} invoices high risk</p>
          </Link>

          <Link
            href="/dashboard/finance"
            className="p-4 rounded-xl bg-slate-50/70 border border-slate-200 hover:border-rose-300 hover:bg-rose-50/40 transition group"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 group-hover:text-rose-700">90+ Days (Critical)</span>
              <span className="w-2 h-2 rounded-full bg-rose-500"></span>
            </div>
            <p className="text-lg font-black text-slate-900 group-hover:text-rose-950 mt-1">
              {formatINR(agingBuckets.b90_plus.amount)}
            </p>
            <p className="text-xs text-slate-500 mt-0.5">{agingBuckets.b90_plus.count} default provision pending</p>
          </Link>
        </div>
      </div>

      {/* Asset Management & Remittance Mandates */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-xs space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Asset Management & Remittance Mandates</h3>
            <p className="text-xs text-slate-500">Direct owner operations vs delegated third-party management</p>
          </div>
          <button
            onClick={() => setStatementModalOpen(true)}
            className="text-xs font-semibold text-teal-700 hover:text-teal-900 flex items-center gap-1 cursor-pointer"
          >
            View Settlement Statement →
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="p-4 rounded-xl bg-slate-50/80 border border-slate-200">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Directly Managed Properties</span>
            <h4 className="text-base font-bold text-slate-900 mt-1">
              {totalPropertiesCount > 0 ? `${totalPropertiesCount} Direct Assets` : "0 Direct Assets"}
            </h4>
            <p className="text-xs text-slate-600 mt-1">
              Monthly Contracted Rent: <span className="font-semibold text-slate-900">{formatINR(totalMonthlyRevenue)}</span>
            </p>
          </div>

          <div className="p-4 rounded-xl bg-slate-50/80 border border-slate-200">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Delegated Properties</span>
            <h4 className="text-base font-bold text-slate-900 mt-1">
              {delegatedCount > 0 ? `${delegatedCount} Delegated Mandates` : "0 Delegated Mandates"}
            </h4>
            <p className="text-xs text-slate-600 mt-1">
              {delegatedCount > 0 ? "Active Third-Party Management Mandate" : "No external client mandates active"}
            </p>
          </div>

          <div className="p-4 rounded-xl bg-teal-50/60 border border-teal-200/80 flex flex-col justify-between">
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-teal-800">Net Owner Remittance Due</span>
              <h4 className="text-lg font-black text-teal-900 mt-1">
                {formatINR(ownerRemittanceDue)}
              </h4>
              <p className="text-[11px] text-teal-700 mt-0.5">
                {ownerRemittanceDue > 0 ? "Pending remittance disbursement" : "All balances settled"}
              </p>
            </div>
            <button
              onClick={() => setStatementModalOpen(true)}
              className="mt-3 w-full py-2 bg-[#0F8B7D] hover:bg-[#0c7367] text-white rounded-lg text-xs font-bold transition text-center cursor-pointer shadow-xs"
            >
              Open Settlement Statement
            </button>
          </div>
        </div>
      </div>

      {/* Owner Statement Modal (Owner Settlement Ledger) */}
      <OwnerStatementModal
        isOpen={statementModalOpen}
        onClose={() => setStatementModalOpen(false)}
      />

      {/* Re-assign Manager Modal */}
      {reassignModalProperty && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border border-slate-200 max-w-md w-full p-6 shadow-2xl space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-black text-slate-900">
                  Assign Property Management
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Property: <strong className="text-teal-800">{reassignModalProperty.name}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReassignModalProperty(null)}
                className="p-1.5 rounded-xl hover:bg-slate-100 text-slate-400 hover:text-slate-700 transition cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="space-y-3">
              {hasDelegatedManager && delegatedManagerName && (
                <div
                  onClick={() => {
                    setSelectedNewManagerName(delegatedManagerName);
                    setSelectedNewManagerEmail(delegatedManagerEmail);
                  }}
                  className={`p-3 rounded-2xl border transition cursor-pointer flex items-center justify-between ${
                    selectedNewManagerName === delegatedManagerName
                      ? "border-[#0D7B6C] bg-teal-50/70"
                      : "border-slate-200 hover:border-slate-300"
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <UserCheck className="w-4 h-4 text-teal-700" />
                    <div>
                      <span className="text-xs font-bold text-slate-900 block">
                        {delegatedManagerName} (Delegated Partner)
                      </span>
                      <span className="text-[10px] text-slate-500 font-medium">
                        {delegatedManagerEmail} · Activated Dashboard
                      </span>
                    </div>
                  </div>
                  <span className="text-[10px] font-bold text-teal-800 bg-white px-2 py-0.5 rounded border border-teal-200">
                    Active
                  </span>
                </div>
              )}

              <div
                onClick={() => {
                  setSelectedNewManagerName("");
                  setSelectedNewManagerEmail("");
                }}
                className={`p-3 rounded-2xl border transition cursor-pointer flex items-center justify-between ${
                  !selectedNewManagerName
                    ? "border-[#0D7B6C] bg-teal-50/70"
                    : "border-slate-200 hover:border-slate-300"
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <Building2 className="w-4 h-4 text-slate-500" />
                  <div>
                    <span className="text-xs font-bold text-slate-900 block">
                      Self-Managed
                    </span>
                    <span className="text-[10px] text-slate-500 font-medium">
                      Owner manages leases and day-to-day operations directly
                    </span>
                  </div>
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Or Assign Another Manager
                </label>
                <input
                  type="text"
                  placeholder="Manager / Agency Name"
                  value={selectedNewManagerName}
                  onChange={(e) => setSelectedNewManagerName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-900 focus:border-[#0D7B6C] outline-none mb-2"
                />
                <input
                  type="email"
                  placeholder="Manager Email Address"
                  value={selectedNewManagerEmail}
                  onChange={(e) => setSelectedNewManagerEmail(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-900 focus:border-[#0D7B6C] outline-none"
                />
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setReassignModalProperty(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 text-xs font-bold transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveManagerAssignment}
                className="px-5 py-2 rounded-xl bg-[#0D7B6C] hover:bg-[#0a6357] text-white text-xs font-bold transition shadow-xs cursor-pointer"
              >
                Confirm Assignment
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Property Hierarchy, Units & Lease Contracts Modal (Zero Mock Data) */}
      <PropertyHierarchyModal
        isOpen={hierarchyModalOpen}
        onClose={() => setHierarchyModalOpen(false)}
        initialTab={hierarchyInitialTab}
        onSuccess={fetchDashboardMetrics}
      />

      {/* Smart Excel / CSV Bulk Rent Roll Importer Modal */}
      <RentRollExcelImporterModal
        isOpen={excelImporterOpen}
        onClose={() => setExcelImporterOpen(false)}
        onSuccess={fetchDashboardMetrics}
      />
    </div>
  );
}
