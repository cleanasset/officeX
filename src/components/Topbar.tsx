"use client";

import React, { useState, useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import {
  Search,
  Bell,
  HelpCircle,
  Building,
  MapPin,
  ArrowRight,
  Menu,
  Settings,
  FileText,
  Layers,
  LogOut,
  Building2,
  ChevronDown,
  Receipt,
  Briefcase,
  UserCheck,
  Users,
  TrendingUp,
  Zap,
  ClipboardList,
  ShieldCheck,
  Compass,
  Landmark,
  User
} from "lucide-react";
import { exitDashboardToOfficeX } from "@/lib/auth-client";
import OwnerStatementModal from "@/components/rent-roll/OwnerStatementModal";
import PropertySelector from "@/components/PropertySelector";
import ModuleChooserModal from "@/components/dashboard/ModuleChooserModal";
import { getAuthCookie, getClientAuthHeaders } from "@/lib/auth-storage";
import {
  canRoleAccessPath,
  getRoleHomeDashboard,
  isRestrictedDelegatedRole,
  normalizeRoleKey,
} from "@/lib/rent-roll/permissions";

const AVAILABLE_ROLES = [
  { key: "owner", label: "Owner / Landlord", sub: "Portfolio, Rent Roll & NOI", route: "/dashboard/owner", icon: Building2 },
  { key: "org_admin", label: "Org Admin (1 Manager)", sub: "Full Operational Authority", route: "/dashboard/owner", icon: Settings },
  { key: "client_principal", label: "Client Principal (3rd Party Owner)", sub: "Managed Account & Statements", route: "/dashboard/owner", icon: Landmark },
  { key: "property_manager", label: "Property Manager", sub: "Daily Operations & Leases", route: "/dashboard/pm", icon: ClipboardList },
  { key: "finance_manager", label: "Finance / AR Manager", sub: "Invoices, Payments & Ageing", route: "/dashboard/finance", icon: Receipt },
  { key: "leasing_manager", label: "Leasing Manager", sub: "Pipeline, Vacancy & Deals", route: "/dashboard/leasing", icon: TrendingUp },
  { key: "facility_manager", label: "Facility Manager", sub: "FM Helpdesk & CAM Meters", route: "/dashboard/fm", icon: Zap },
  { key: "flex_operator", label: "Flex / Coworking", sub: "Seats & Centre P&L", route: "/operate/head-leases", icon: Layers },
  { key: "tenant", label: "Corporate Occupant (Tenant)", sub: "Invoices, Pay Now & TDS", route: "/portal", icon: Users },
  { key: "auditor", label: "Auditor & Compliance", sub: "Snapshots & Immutable Audit", route: "/reporting/mis", icon: ShieldCheck },
];

export default function Topbar() {
  const pathname = usePathname();
  const router = useRouter();

  const [searchQuery, setSearchQuery] = useState("");
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [suggestions, setSuggestions] = useState<any[]>([]);
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Profile Menu & Subscription State
  const [userEmail, setUserEmail] = useState("");
  const [userName, setUserName] = useState("");
  const [brandLogo, setBrandLogo] = useState("");
  const [brandName, setBrandName] = useState("");
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);
  const [isModuleChooserOpen, setIsModuleChooserOpen] = useState(false);
  const profileMenuRef = useRef<HTMLDivElement>(null);

  // Notification Drawer State - Real notifications only, zero synthetic mocks
  const [isNotificationOpen, setIsNotificationOpen] = useState(false);
  const notificationRef = useRef<HTMLDivElement>(null);
  const lastNotificationFetchRef = useRef<number>(0);
  const [notifications, setNotifications] = useState<any[]>([]);

  // Multi-Client Operator State
  const [clients, setClients] = useState<any[]>([]);
  const [selectedClient, setSelectedClient] = useState<any>(null);
  const [isClientDropdownOpen, setIsClientDropdownOpen] = useState(false);
  const [isOwnerStatementOpen, setIsOwnerStatementOpen] = useState(false);
  const clientDropdownRef = useRef<HTMLDivElement>(null);

  // Current User Role
  const [currentRoleKey, setCurrentRoleKey] = useState("owner");

  const unreadCount = notifications.filter((n) => n.unread).length;
  const isAlreadyOnDashboard = pathname.startsWith("/dashboard");
  const isAdminConsole = Boolean(pathname?.startsWith("/admin"));

  const adminDestinations = [
    { name: "Space Approvals", type: "Marketplace", location: "/admin?tab=marketplace&sub=approvals", description: "Review pending host submissions & proofs" },
    { name: "Spaces & Inventory", type: "Marketplace", location: "/admin?tab=marketplace&sub=listings", description: "Manage live DB & catalogue spaces" },
    { name: "Seeker Leads CRM", type: "Marketplace", location: "/admin?tab=marketplace&sub=enquiries", description: "Incoming enquiries & broker assignment" },
    { name: "Site Visits & Tours", type: "Marketplace", location: "/admin?tab=marketplace&sub=visits", description: "Scheduled property tours" },
    { name: "Deals & Commissions", type: "Marketplace", location: "/admin?tab=marketplace&sub=deals", description: "LOIs, leases & brokerage fees" },
    { name: "Instant Bookings", type: "Marketplace", location: "/admin?tab=marketplace&sub=bookings", description: "Day passes, rooms & refunds" },
    { name: "Requirements", type: "Marketplace", location: "/admin?tab=marketplace&sub=requirements", description: "Custom enterprise requirements" },
    { name: "KYC & Lead Queue", type: "Governance", location: "/admin/kyc", description: "Broker RERA & vendor KYC approvals" },
    { name: "Brokerage Escrow", type: "Finance", location: "/admin/escrow", description: "Broker payouts & FM escrow ledger" },
    { name: "Launch Cities & Rules", type: "Settings", location: "/admin?tab=marketplace&sub=settings", description: "Active cities, commissions & hidden slugs" },
  ];

  const commercialDestinations = [
    { name: "PM Operations Console", type: "Dashboard", location: "/dashboard/pm", description: "Delegated properties, leases & receivables" },
    { name: "Space & Building Registry", type: "Registry", location: "/properties/registry", description: "Buildings, floors, suites & occupancy" },
    { name: "Active Leases & Contracts", type: "Contracts", location: "/contracts", description: "Delegated lease master & renewals" },
    { name: "Expiry & Renewals", type: "Renewals", location: "/operate/renewals", description: "Upcoming expirations & notice pipeline" },
    { name: "Rent Roll Register", type: "Register", location: "/properties/rent-roll", description: "All active leases, units & contracts" },
    { name: "Contracts & Expiry Pipeline", type: "Contracts", location: "/properties/rent-roll?tab=contracts", description: "Active agreements & upcoming renewals" },
    { name: "Tenants & Occupiers", type: "Tenants", location: "/properties/rent-roll?tab=tenants", description: "Occupant directory & KYC records" },
    { name: "Invoices & Billing Runs", type: "Billing", location: "/operate/invoices", description: "Monthly rent rolls & tax invoices" },
    { name: "Collections & Aging Ledger", type: "Finance", location: "/operate/collections", description: "Overdue ageing & PTP follow-ups" },
    { name: "Escalation Calendar", type: "Lease", location: "/operate/escalations", description: "Annual step-up rate adjustments" },
    { name: "Utility Sub-Meters", type: "Operations", location: "/operate/meters", description: "Electric & water sub-meter logs" },
    { name: "CAM Pools & True-Up", type: "Operations", location: "/operate/cam-pools", description: "Common area maintenance reconciliations" },
    { name: "Approvals & Maker-Checker", type: "Governance", location: "/approvals", description: "Pending sign-offs & thresholds" }
  ];

  // Sync session state from localStorage & purge any dummy subscriber email
  useEffect(() => {
    if (typeof window !== "undefined") {
      let storedName = localStorage.getItem("officex_user_name") || sessionStorage.getItem("officex_user_name");
      let storedEmail = localStorage.getItem("officex_user_email") || sessionStorage.getItem("officex_user_email");
      const storedRoleKey = localStorage.getItem("officex_active_portal");

      // Strictly purge any legacy synthetic subscriber or @officex.pro email
      if (storedEmail && (storedEmail.includes("officex.pro") || storedEmail.includes("subscriber@officex.in") || storedEmail.includes("google-subscriber") || !storedEmail.includes("@"))) {
        localStorage.removeItem("officex_user_email");
        sessionStorage.removeItem("officex_user_email");
        storedEmail = "";
      }

      // Purge digits-only stored name (like phone number)
      if (storedName && (!/[a-zA-Z]/.test(storedName) || storedName.toLowerCase().includes("subscriber"))) {
        localStorage.removeItem("officex_user_name");
        sessionStorage.removeItem("officex_user_name");
        storedName = "";
      }



      const storedLogo = localStorage.getItem("officex_brand_logo") || localStorage.getItem("officex_org_logo") || "";
      const storedBrand = localStorage.getItem("officex_brand_name") || localStorage.getItem("officex_company_name") || "";
      if (storedLogo) setBrandLogo(storedLogo);
      if (storedBrand) setBrandName(storedBrand);

      if (storedName) {
        setUserName(storedName);
      }
      if (storedEmail) setUserEmail(storedEmail);
      if (storedRoleKey) {
        const normKey = normalizeRoleKey(storedRoleKey);
        if (AVAILABLE_ROLES.some((r) => r.key === storedRoleKey)) {
          setCurrentRoleKey(storedRoleKey);
        } else if (AVAILABLE_ROLES.some((r) => r.key === normKey)) {
          setCurrentRoleKey(normKey);
        } else {
          setCurrentRoleKey(normKey);
        }
      }

      const globalSub =
        localStorage.getItem("officex_subscription") === "active" ||
        sessionStorage.getItem("officex_subscription") === "active" ||
        document.cookie.includes("officex_subscription=active");
      const emailSub = storedEmail
        ? localStorage.getItem(`officex_sub_${storedEmail}`) === "active" ||
          document.cookie.includes(`officex_sub_${encodeURIComponent(storedEmail)}=active`)
        : false;
      setIsSubscribed(globalSub || emailSub);
    }

    // Resolve real user profile from active session
    fetch("/api/users/me", { headers: getClientAuthHeaders() })
      .then((res) => res.json())
      .then((data) => {
        if (data?.user?.email && !data.user.email.includes("officex.pro") && !data.user.email.includes("subscriber@officex.in")) {
          setUserEmail(data.user.email);
          localStorage.setItem("officex_user_email", data.user.email);
          if (data.user.fullName && /[a-zA-Z]/.test(data.user.fullName)) {
            setUserName(data.user.fullName);
            localStorage.setItem("officex_user_name", data.user.fullName);
          }
          if (data.user.dbRole) {
            const serverRoleKey = normalizeRoleKey(data.user.roleKey || data.user.dbRole);
            if (isRestrictedDelegatedRole(serverRoleKey) && serverRoleKey !== "tenant") {
              setCurrentRoleKey(serverRoleKey);
            }
          }
        } else if (!data?.user) {
          if (typeof window !== "undefined" && !localStorage.getItem("officex_user_email")) {
            setUserEmail("");
            setUserName("");
          }
        }
      })
      .catch(() => {});
  }, [pathname]);

  useEffect(() => {
    const activeNormRole = normalizeRoleKey(currentRoleKey);
    const baseList = isAdminConsole
      ? adminDestinations
      : commercialDestinations.filter((d) =>
          canRoleAccessPath(activeNormRole, d.location.split("?")[0])
        );
    if (searchQuery.trim().length > 0) {
      const q = searchQuery.toLowerCase();
      const filtered = baseList.filter(
        (d) =>
          d.name.toLowerCase().includes(q) ||
          d.type.toLowerCase().includes(q) ||
          d.description.toLowerCase().includes(q) ||
          (d.location && d.location.toLowerCase().includes(q))
      );
      setSuggestions(filtered);
      setIsDropdownOpen(true);
    } else {
      setSuggestions([]);
      setIsDropdownOpen(false);
    }
  }, [searchQuery, currentRoleKey, isAdminConsole]);

  // Fetch live notifications from API and sync with local event bus
  const fetchLiveNotifications = async (force = false) => {
    const now = Date.now();
    if (!force && now - lastNotificationFetchRef.current < 15000) {
      return; // Throttle: don't hammer the API more than once every 15s on rapid window focus
    }
    lastNotificationFetchRef.current = now;
    try {
      const authHeaders = getClientAuthHeaders();
      const res = await fetch("/api/notifications", { headers: authHeaders }).catch(() => null);
      if (res && res.ok) {
        const json = await res.json();
        let serverData = Array.isArray(json.data) ? json.data : [];

        let localData: any[] = [];
        try {
          const stored = localStorage.getItem("officex_notifications");
          if (stored) localData = JSON.parse(stored);
        } catch {}

        const isAdmin =
          currentRoleKey === "super_admin" ||
          currentRoleKey === "admin" ||
          pathname.startsWith("/admin") ||
          (userEmail && userEmail.toLowerCase().includes("admin"));

        // If not admin, strictly purge any admin approval tasks from client view
        if (!isAdmin) {
          localData = localData.filter(
            (l: any) => l.tag !== "APPROVAL" && !l.id?.startsWith("prop-del-") && !l.id?.startsWith("admin-")
          );
          serverData = serverData.filter(
            (s: any) => s.tag !== "APPROVAL" && !s.id?.startsWith("prop-del-") && !s.id?.startsWith("admin-")
          );
        }

        const readIds = new Set<string>(
          (() => {
            try {
              const r = JSON.parse(localStorage.getItem("officex_notif_read_ids") || "[]");
              return Array.isArray(r) ? r : [];
            } catch {
              return [];
            }
          })()
        );
        const dismissedIds = new Set<string>(
          (() => {
            try {
              const d = JSON.parse(localStorage.getItem("officex_notif_dismissed_ids") || "[]");
              return Array.isArray(d) ? d : [];
            } catch {
              return [];
            }
          })()
        );

        const serverIds = new Set(serverData.map((s: any) => s.id));
        const merged = [...serverData, ...localData.filter((l: any) => !serverIds.has(l.id))]
          .filter((item: any) => !dismissedIds.has(String(item.id)))
          .map((item: any) => ({
            ...item,
            unread: Boolean(item.unread) && !readIds.has(String(item.id)),
          }));

        setNotifications(merged);
        try {
          localStorage.setItem("officex_notifications", JSON.stringify(merged));
        } catch {}
      }
    } catch (e) {
      console.warn("Failed to fetch live notifications:", e);
    }
  };

  useEffect(() => {
    try {
      const stored = localStorage.getItem("officex_notifications");
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) setNotifications(parsed);
      }
    } catch {}
    fetchLiveNotifications();
    const handleRefresh = () => fetchLiveNotifications();
    window.addEventListener("officex-notification-refresh", handleRefresh);
    window.addEventListener("focus", handleRefresh);
    const interval = setInterval(fetchLiveNotifications, 45000);
    return () => {
      window.removeEventListener("officex-notification-refresh", handleRefresh);
      window.removeEventListener("focus", handleRefresh);
      clearInterval(interval);
    };
  }, []);

  // Fetch Multi-Client accounts
  useEffect(() => {
    fetch("/api/multi-client/clients", { headers: getClientAuthHeaders() })
      .then((res) => res.json())
      .then((data) => {
        if (data.clients && data.clients.length > 0) {
          setClients(data.clients);
          const savedId = typeof window !== "undefined" ? localStorage.getItem("officex_client_account_id") : null;
          const found = data.clients.find((c: any) => c.id === savedId) || data.clients[0];
          setSelectedClient(found);
        }
      })
      .catch(() => {});
  }, []);

  const handleSelectClient = (c: any) => {
    setSelectedClient(c);
    setIsClientDropdownOpen(false);
    if (typeof window !== "undefined") {
      localStorage.setItem("officex_client_account_id", c.id);
      document.cookie = `officex_client_account_id=${encodeURIComponent(c.id)}; path=/; max-age=86400; SameSite=Lax`;
      window.dispatchEvent(new CustomEvent("officex-client-changed", { detail: { client: c } }));
    }
  };

  // Click outside listener for all dropdowns
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsDropdownOpen(false);
      }
      if (profileMenuRef.current && !profileMenuRef.current.contains(event.target as Node)) {
        setIsProfileMenuOpen(false);
      }
      if (notificationRef.current && !notificationRef.current.contains(event.target as Node)) {
        setIsNotificationOpen(false);
      }
      if (clientDropdownRef.current && !clientDropdownRef.current.contains(event.target as Node)) {
        setIsClientDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    setIsDropdownOpen(false);
    const rk = normalizeRoleKey(currentRoleKey);
    if (isAdminConsole) {
      router.push(`/admin?tab=marketplace&sub=listings`);
      return;
    }
    if (isRestrictedDelegatedRole(rk)) {
      if (rk === "property_manager" || rk === "leasing_manager") {
        router.push(`/contracts?search=${encodeURIComponent(searchQuery.trim())}`);
      } else {
        router.push(getRoleHomeDashboard(rk));
      }
      return;
    }
    router.push(`/properties/rent-roll?search=${encodeURIComponent(searchQuery.trim())}`);
  };

  const handleSelectSuggestion = (dest: any) => {
    setIsDropdownOpen(false);
    if (isAdminConsole && dest.location) {
      router.push(dest.location);
      return;
    }
    const rk = normalizeRoleKey(currentRoleKey);
    if (dest.location && canRoleAccessPath(rk, dest.location.split("?")[0])) {
      router.push(dest.location);
    } else if (isRestrictedDelegatedRole(rk)) {
      router.push(getRoleHomeDashboard(rk));
    } else {
      router.push(`/properties/rent-roll?search=${encodeURIComponent(dest.name)}`);
    }
  };

  const persistReadIds = (ids: string[]) => {
    try {
      const prev = JSON.parse(localStorage.getItem("officex_notif_read_ids") || "[]");
      const next = Array.from(new Set([...(Array.isArray(prev) ? prev : []), ...ids.map(String)])).slice(-300);
      localStorage.setItem("officex_notif_read_ids", JSON.stringify(next));
    } catch {}
  };

  const persistDismissedIds = (ids: string[]) => {
    try {
      const prev = JSON.parse(localStorage.getItem("officex_notif_dismissed_ids") || "[]");
      const next = Array.from(new Set([...(Array.isArray(prev) ? prev : []), ...ids.map(String)])).slice(-300);
      localStorage.setItem("officex_notif_dismissed_ids", JSON.stringify(next));
    } catch {}
  };

  const handleMarkAllNotificationsRead = async () => {
    persistReadIds(notifications.map((n) => String(n.id)));
    setNotifications((prev) => prev.map((n) => ({ ...n, unread: false })));
    try {
      const stored = localStorage.getItem("officex_notifications");
      if (stored) {
        const parsed = JSON.parse(stored);
        localStorage.setItem(
          "officex_notifications",
          JSON.stringify(parsed.map((n: any) => ({ ...n, unread: false })))
        );
      }
      const authHeaders = getClientAuthHeaders();
      await fetch("/api/notifications", {
        method: "POST",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ markAllRead: true }),
      }).catch(() => null);
    } catch {}
  };

  const handleClearReadNotifications = () => {
    const toRemove = notifications.filter((n) => !n.unread).map((n) => String(n.id));
    if (toRemove.length === 0) return;
    persistDismissedIds(toRemove);
    setNotifications((prev) => {
      const next = prev.filter((n) => n.unread);
      try {
        localStorage.setItem("officex_notifications", JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const handleClearAllNotifications = () => {
    const ids = notifications.map((n) => String(n.id));
    persistReadIds(ids);
    persistDismissedIds(ids);
    setNotifications([]);
    try {
      localStorage.setItem("officex_notifications", JSON.stringify([]));
    } catch {}
  };

  const handleNotificationClick = async (n: any) => {
    persistReadIds([String(n.id)]);
    setNotifications((prev) =>
      prev.map((item) => (item.id === n.id ? { ...item, unread: false } : item))
    );
    try {
      const stored = localStorage.getItem("officex_notifications");
      if (stored) {
        const parsed = JSON.parse(stored);
        localStorage.setItem(
          "officex_notifications",
          JSON.stringify(
            parsed.map((item: any) => (item.id === n.id ? { ...item, unread: false } : item))
          )
        );
      }
      const authHeaders = getClientAuthHeaders();
      await fetch("/api/notifications", {
        method: "POST",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ id: n.id }),
      }).catch(() => null);
    } catch {}

    setIsNotificationOpen(false);
    if (n.route) {
      let targetRoute = String(n.route);
      if (isAdminConsole && !targetRoute.startsWith("/admin")) {
        if (targetRoute === "/approvals") {
          targetRoute = "/admin?tab=saas&module=rent_roll&sub=contracts";
        } else if (targetRoute.startsWith("/properties") || targetRoute.startsWith("/operate")) {
          targetRoute = "/admin?tab=saas&module=rent_roll";
        } else if (targetRoute.startsWith("/vc/visitors")) {
          targetRoute = "/admin?tab=saas&module=visitor";
        }
      }
      router.push(targetRoute);
    }
  };

  // Exit dashboard handler (keeps OfficeX session active)
  const handleExitDashboard = () => {
    setIsProfileMenuOpen(false);
    exitDashboardToOfficeX(pathname);
  };

  const activeRole = AVAILABLE_ROLES.find((r) => r.key === currentRoleKey) || AVAILABLE_ROLES[0];

  return (
    <header className="h-[60px] bg-white border-b border-slate-200 fixed top-0 right-0 left-0 md:left-[260px] z-20 px-3 sm:px-4 md:px-8 flex items-center justify-between shadow-2xs">
      {/* Left: Mobile Toggle & Breadcrumbs & Selectors */}
      <div className="flex items-center gap-2 sm:gap-3 min-w-0">
        <button
          onClick={() => window.dispatchEvent(new CustomEvent("officex-toggle-sidebar"))}
          className="p-1.5 sm:p-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 md:hidden cursor-pointer active:scale-95 transition-transform shrink-0"
          title="Toggle Navigation Menu"
        >
          <Menu size={18} />
        </button>

        {/* Global Property Selector (Hidden on platform admin console) */}
        {!pathname?.startsWith("/admin") && (
          <div className="min-w-0">
            <PropertySelector />
          </div>
        )}
      </div>

      {/* Right Search, Notification and Profile Avatar */}
      <div className="flex items-center gap-3 sm:gap-4">
        {/* Search Input Box */}
        <div className="relative hidden md:block" ref={dropdownRef}>
          <form onSubmit={handleSearchSubmit}>
            <input
              type="text"
              placeholder={isAdminConsole ? "Search spaces, approvals, leads, KYC..." : "Search rent roll, properties, tenants..."}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onFocus={() => {
                if (searchQuery.trim().length > 0) setIsDropdownOpen(true);
              }}
              className="pl-9 pr-4 py-1.5 rounded-xl border border-slate-200 focus:outline-none focus:border-teal-600 text-xs w-60 lg:w-72 bg-slate-50 transition-colors"
            />
            <Search size={14} className="absolute left-3.5 top-2.5 text-slate-400" />
          </form>

          {/* Autocomplete Dropdown */}
          {isDropdownOpen && (
            <div className="absolute left-0 right-0 mt-2 bg-white rounded-xl border border-slate-200 shadow-2xl overflow-hidden z-50 animate-fadeIn min-w-[280px]">
              {searchQuery.trim().length > 0 && (
                <button
                  type="button"
                  onClick={handleSearchSubmit}
                  className="w-full p-2.5 bg-teal-50/70 border-b border-teal-100 flex items-center gap-2 text-left hover:bg-teal-100/60 transition-colors cursor-pointer"
                >
                  <Search size={14} className="text-teal-700 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <span className="text-xs font-bold text-teal-900 block truncate">
                      {isAdminConsole ? `Search Admin for "${searchQuery}"` : `Search Rent Roll for "${searchQuery}"`}
                    </span>
                    <span className="text-[10px] text-teal-600 font-medium">
                      {isAdminConsole ? "Spaces, approvals, leads, KYC" : "Filter properties, units, tenants"}
                    </span>
                  </div>
                  <ArrowRight size={12} className="text-teal-700 shrink-0" />
                </button>
              )}

              <div className="p-2 bg-slate-50 border-b border-slate-100 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                Modules &amp; Registers
              </div>
              <div className="flex flex-col max-h-64 overflow-y-auto divide-y divide-slate-50">
                {(suggestions.length > 0
                  ? suggestions
                  : isAdminConsole
                  ? adminDestinations.slice(0, 6)
                  : commercialDestinations
                      .filter((d) => canRoleAccessPath(normalizeRoleKey(currentRoleKey), d.location.split("?")[0]))
                      .slice(0, 5)
                ).map((item, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleSelectSuggestion(item)}
                    className="p-2.5 text-left hover:bg-slate-50 flex items-center justify-between transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-6 h-6 rounded-lg bg-teal-50 border border-teal-100 flex items-center justify-center text-teal-700 shrink-0">
                        <Building2 size={12} />
                      </div>
                      <div className="min-w-0">
                        <span className="font-bold text-slate-900 text-xs block truncate">{item.name}</span>
                        <span className="text-[10px] text-slate-400 block truncate">
                          {item.description || item.type}
                        </span>
                      </div>
                    </div>
                    <ArrowRight size={12} className="text-slate-300 shrink-0 ml-2" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Support Link */}
        <Link
          href="/support"
          className="hidden sm:block text-slate-500 hover:text-teal-600 transition-colors p-1"
          title="Help & Documentation"
        >
          <HelpCircle size={18} />
        </Link>

        {/* Notifications Icon with Interactive Rent Roll Drawer */}
        <div className="relative" ref={notificationRef}>
          <button
            type="button"
            onClick={() => {
              const next = !isNotificationOpen;
              setIsNotificationOpen(next);
              if (next) fetchLiveNotifications(true);
            }}
            className="relative text-slate-500 hover:text-teal-600 transition-colors p-2 rounded-xl hover:bg-slate-100 cursor-pointer"
            title="Notifications & Governance Alerts"
          >
            <Bell size={18} />
            {unreadCount > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-black flex items-center justify-center ring-2 ring-white shadow-xs animate-pulse">
                {unreadCount > 9 ? "9+" : unreadCount}
              </span>
            )}
          </button>

          {/* Notifications Dropdown Panel */}
          {isNotificationOpen && (
            <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden z-50 animate-fadeIn text-slate-800">
              <div className="p-3.5 bg-slate-50/80 border-b border-slate-100 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-xs text-slate-900">
                    {isAdminConsole ? "Platform & Marketplace Alerts" : "Rent Roll & Admin Alerts"}
                  </span>
                  {unreadCount > 0 ? (
                    <span className="px-1.5 py-0.5 rounded-full text-[10px] font-black bg-rose-100 text-rose-800 border border-rose-200">
                      {unreadCount} new
                    </span>
                  ) : (
                    <span className="px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-slate-100 text-slate-600">
                      All caught up
                    </span>
                  )}
                </div>
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={handleMarkAllNotificationsRead}
                    className="text-[11px] font-semibold text-teal-700 hover:text-teal-800 hover:underline cursor-pointer"
                  >
                    Mark all read
                  </button>
                )}
              </div>

              <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                {notifications.length === 0 ? (
                  <div className="py-8 px-4 text-center flex flex-col items-center justify-center">
                    <div className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center text-slate-400 mb-2">
                      <Bell size={18} />
                    </div>
                    <span className="text-xs font-bold text-slate-800">No New Notifications</span>
                    <p className="text-[11px] text-slate-400 mt-1 max-w-[240px] leading-relaxed">
                      You are all caught up! Real notifications will appear here when administrative notices, deletion requests, or expiry alerts are dispatched.
                    </p>
                  </div>
                ) : (
                  notifications.map((n) => (
                    <div
                      key={n.id}
                      onClick={() => handleNotificationClick(n)}
                      className={`p-3.5 hover:bg-slate-50 transition-colors cursor-pointer flex gap-3 ${
                        n.unread
                          ? n.severity === "critical"
                            ? "bg-rose-50/40"
                            : "bg-teal-50/30"
                          : "bg-slate-50/70 opacity-65 hover:opacity-90"
                      }`}
                    >
                      <div className="pt-0.5 shrink-0">
                        <span
                          className={`w-2.5 h-2.5 rounded-full inline-block ${
                            !n.unread
                              ? "bg-slate-300"
                              : n.severity === "critical"
                              ? "bg-rose-500 ring-2 ring-rose-200"
                              : n.severity === "warning"
                              ? "bg-amber-500 ring-2 ring-amber-200"
                              : "bg-teal-600 ring-2 ring-teal-200"
                          }`}
                        ></span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span
                            className={`text-[9px] font-black px-1.5 py-0.5 rounded border uppercase tracking-wider truncate ${
                              !n.unread
                                ? "bg-slate-100 text-slate-500 border-slate-200"
                                : n.severity === "critical"
                                ? "bg-rose-50 text-rose-700 border-rose-200"
                                : n.severity === "warning"
                                ? "bg-amber-50 text-amber-700 border-amber-200"
                                : "bg-teal-50 text-teal-700 border-teal-200"
                            }`}
                          >
                            {n.tag || "NOTICE"}
                          </span>
                          <span className="text-[10px] text-slate-400 shrink-0 font-medium">
                            {!n.unread ? `Read · ${n.time}` : n.time}
                          </span>
                        </div>
                        <h4 className={`text-xs leading-snug ${n.unread ? "font-bold text-slate-900" : "font-semibold text-slate-500"}`}>
                          {n.title}
                        </h4>
                        <p className={`text-[11px] mt-0.5 leading-relaxed ${n.unread ? "text-slate-600" : "text-slate-400"}`}>
                          {n.message}
                        </p>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {notifications.length > 0 && (
                <div className="px-3.5 py-2.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={handleClearReadNotifications}
                    disabled={!notifications.some((n) => !n.unread)}
                    className="text-[11px] font-semibold text-slate-600 hover:text-slate-900 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    Clear read
                  </button>
                  <button
                    type="button"
                    onClick={handleClearAllNotifications}
                    className="text-[11px] font-bold text-rose-600 hover:text-rose-700 hover:underline cursor-pointer"
                  >
                    Clear all notifications
                  </button>
                </div>
              )}

            </div>
          )}
        </div>

        {/* User Mini Avatar & Profile Dropdown */}
        <div className="relative" ref={profileMenuRef}>
          <button
            type="button"
            suppressHydrationWarning
            onClick={() => setIsProfileMenuOpen(!isProfileMenuOpen)}
            className="w-9 h-9 rounded-full bg-teal-600 text-white font-black text-xs flex items-center justify-center shadow-md shadow-teal-500/20 hover:scale-105 active:scale-95 transition-all cursor-pointer ring-2 ring-teal-100 overflow-hidden"
            style={{ backgroundColor: "var(--brand-color, #0D7B6C)" }}
          >
            {brandLogo ? (
              <img src={brandLogo} alt="Logo" className="w-full h-full object-cover" />
            ) : (
              ((userName && /[a-zA-Z]/.test(userName)) ? userName : (userEmail && !userEmail.endsWith("@officex.pro")) ? userEmail : "O")[0].toUpperCase()
            )}
          </button>

          {/* Profile Dropdown */}
          {isProfileMenuOpen && (
            <div className="absolute right-0 mt-2 w-64 bg-white rounded-2xl border border-slate-200 shadow-2xl p-2 z-50 animate-fadeIn text-slate-800">
              <div className="p-3 border-b border-slate-100 flex items-center gap-2.5">
                {brandLogo ? (
                  <img src={brandLogo} alt="Logo" className="w-9 h-9 object-contain rounded-xl border border-slate-200 bg-white p-0.5 shrink-0" />
                ) : (
                  <div className="w-8 h-8 rounded-full bg-teal-600 text-white font-black text-xs flex items-center justify-center shrink-0">
                    {((userName && /[a-zA-Z]/.test(userName)) ? userName : (userEmail && !userEmail.endsWith("@officex.pro")) ? userEmail : "O")[0].toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <span suppressHydrationWarning className="text-xs font-bold text-slate-900 block truncate">
                    {brandName || (userName && /[a-zA-Z]/.test(userName) ? userName : userEmail || "Account Overview")}
                  </span>
                  {(userEmail && !userEmail.endsWith("@officex.pro")) && (
                    <span className="text-[11px] text-slate-500 font-mono block truncate">{userEmail}</span>
                  )}
                  <span className="text-[10px] text-emerald-600 font-semibold flex items-center gap-1 mt-0.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                    Verified Account
                  </span>
                </div>
              </div>

              <div className="py-1 space-y-1">
                {/* Only show Dashboard link if not already on the dashboard */}
                {!isAlreadyOnDashboard && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsProfileMenuOpen(false);
                      router.push(getRoleHomeDashboard(normalizeRoleKey(currentRoleKey)));
                    }}
                    className="w-full px-3 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50 rounded-xl flex items-center gap-2.5 cursor-pointer"
                  >
                    <Layers size={15} className="text-teal-600 shrink-0" />
                    <div className="flex flex-col">
                      <span className="font-bold text-slate-900">
                        {isRestrictedDelegatedRole(normalizeRoleKey(currentRoleKey))
                          ? "Workspace Dashboard"
                          : "Portfolio Dashboard"}
                      </span>
                      <span className="text-[10px] text-slate-400 font-normal">Return to main overview</span>
                    </div>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setIsProfileMenuOpen(false);
                    router.push("/profile");
                  }}
                  className="w-full px-3 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50 rounded-xl flex items-center gap-2.5 cursor-pointer"
                >
                  <User size={15} className="text-[#0F8B7D] shrink-0" />
                  <div className="flex flex-col">
                    <span className="font-bold text-slate-900">Account &amp; Subscriptions</span>
                    <span className="text-[10px] text-slate-400 font-normal">
                      Module Quotas, Plans &amp; Password
                    </span>
                  </div>
                </button>

                {!isRestrictedDelegatedRole(normalizeRoleKey(currentRoleKey)) && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsProfileMenuOpen(false);
                      router.push("/settings");
                    }}
                    className="w-full px-3 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50 rounded-xl flex items-center gap-2.5 cursor-pointer"
                  >
                    <Settings size={15} className="text-slate-600 shrink-0" />
                    <div className="flex flex-col">
                      <span className="font-bold text-slate-900">Company &amp; Billing Settings</span>
                      <span className="text-[10px] text-slate-400 font-normal">
                        Your Brand, SPVs, GSTIN &amp; Tax Rules
                      </span>
                    </div>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleExitDashboard}
                  className="w-full px-3 py-2 text-left text-xs font-bold text-rose-600 hover:bg-rose-50 rounded-xl flex items-center gap-2.5 cursor-pointer border-t border-slate-100 mt-1"
                  title="Exit dashboard and return to OfficeX without signing out"
                >
                  <LogOut size={15} className="shrink-0" />
                  <span>Exit Dashboard</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Owner Statement Modal (Owner Settlement Ledger) */}
      <OwnerStatementModal
        isOpen={isOwnerStatementOpen}
        onClose={() => setIsOwnerStatementOpen(false)}
        clientAccountId={selectedClient?.id}
        clientName={selectedClient?.client_name}
      />

      {/* Multi-Module SaaS Chooser Modal */}
      <ModuleChooserModal
        isOpen={isModuleChooserOpen}
        onClose={() => setIsModuleChooserOpen(false)}
      />
    </header>
  );
}
