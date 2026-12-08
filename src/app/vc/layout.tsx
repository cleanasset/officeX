"use client";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { exitDashboardToOfficeX, performClientLogout } from "@/lib/auth-client";
import { getClientAuthHeaders, getClientUserEmail } from "@/lib/auth-storage";
import {
  LayoutDashboard,
  Users,
  QrCode,
  CheckCircle,
  Clock,
  UserCheck,
  UserPlus,
  LogOut,
  History,
  HardHat,
  Truck,
  Flame,
  ShieldAlert,
  BadgeAlert,
  FileCheck2,
  Calendar,
  FolderArchive,
  ClipboardList,
  AlertTriangle,
  RotateCcw,
  FileSpreadsheet,
  Building,
  Wrench,
  Activity,
  Layers,
  Settings,
  CreditCard,
  Bell,
  Search,
  ChevronDown,
  ChevronRight,
  Menu,
  X,
  ExternalLink,
  ShieldCheck,
  Sparkles,
  Lock,
  User,
} from "lucide-react";
import ComplianceSubscriptionGateway from "@/components/compliance/ComplianceSubscriptionGateway";
import SubscriptionGateModal from "@/components/visitor/SubscriptionGateModal";

interface NavItem {
  name: string;
  href: string;
  icon: React.ElementType;
  badge?: string;
  badgeColor?: string;
}

interface NavSection {
  title: string;
  items: NavItem[];
}

export default function VisitorComplianceLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [selectedProperty, setSelectedProperty] = useState("Main Office");
  const [visitorGateOpen, setVisitorGateOpen] = useState(false);
  const [moduleQuery, setModuleQuery] = useState("");
  const [currentTime, setCurrentTime] = useState("");
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [liveKpis, setLiveKpis] = useState<{
    insideCount: number;
    pendingApprovals: number;
    complianceScore: number;
    emergencyActive: boolean;
  }>({ insideCount: 0, pendingApprovals: 0, complianceScore: 0, emergencyActive: false });
  const [liveAlerts, setLiveAlerts] = useState<any[]>([]);
  const [complianceSubActive, setComplianceSubActive] = useState<boolean | null>(null);
  const [visitorSubActive, setVisitorSubActive] = useState<boolean | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncModule = () => {
      const m = (new URLSearchParams(window.location.search).get("module") || "").toLowerCase();
      setModuleQuery(m);
    };
    syncModule();
    window.addEventListener("popstate", syncModule);
    return () => window.removeEventListener("popstate", syncModule);
  }, [pathname]);

  const isSettingsOrBilling = pathname === "/vc/settings" || pathname === "/vc/billing";
  const isCompliancePath =
    Boolean(pathname?.startsWith("/vc/compliance")) ||
    (isSettingsOrBilling &&
      (moduleQuery === "compliance" ||
        (!moduleQuery && complianceSubActive === true && visitorSubActive === false)));
  const isVisitorPath =
    pathname === "/vc/dashboard" ||
    Boolean(pathname?.startsWith("/vc/visitors")) ||
    Boolean(pathname?.startsWith("/vc/badges")) ||
    (isSettingsOrBilling &&
      (moduleQuery === "visitor" ||
        moduleQuery === "visitors" ||
        (!moduleQuery && visitorSubActive === true && complianceSubActive === false)));
  const effectiveMode: "all" | "visitor" | "compliance" = isCompliancePath
    ? "compliance"
    : isVisitorPath
      ? "visitor"
      : "all";
  const [orgPropertyCount, setOrgPropertyCount] = useState<number>(1);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [userProfile, setUserProfile] = useState<{
    name: string;
    email: string;
    role: string;
  }>({ name: "Account", email: "", role: "Workspace Member" });
  const profileRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);
  const isLightShell = true;

  const loadSubscriptionState = async () => {
    try {
      const headers = getClientAuthHeaders();
      const [subRes, propRes] = await Promise.all([
        fetch("/api/vc/subscription/status", { headers, cache: "no-store" }),
        fetch("/api/cm/properties", { headers, cache: "no-store" }),
      ]);
      if (subRes.ok) {
        const subJson = await subRes.json();
        const cActive = Boolean(
          subJson?.subscribed && subJson?.complianceEntitlements?.tier !== "none"
        );
        const vActive = Boolean(
          subJson?.subscribed && subJson?.visitorEntitlements?.tier !== "none"
        );
        setComplianceSubActive(cActive);
        setVisitorSubActive(vActive);
      } else {
        setComplianceSubActive(false);
        setVisitorSubActive(false);
      }
      if (propRes.ok) {
        const propJson = await propRes.json();
        if (Array.isArray(propJson?.data)) {
          const count =
            typeof propJson.enrolledCount === "number"
              ? propJson.enrolledCount
              : propJson.data.length;
          setOrgPropertyCount(Math.max(1, count));
        }
      }
    } catch {
      setComplianceSubActive(false);
      setVisitorSubActive(false);
    }
  };

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setProfileMenuOpen(false);
      }
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotificationsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const orgName = localStorage.getItem("officex_org_name");
      if (orgName) setSelectedProperty(orgName);

      const fallbackEmail =
        getClientUserEmail() ||
        localStorage.getItem("officex_user_email") ||
        sessionStorage.getItem("officex_user_email") ||
        "";
      const fallbackName =
        localStorage.getItem("officex_user_name") ||
        sessionStorage.getItem("officex_user_name") ||
        (fallbackEmail ? fallbackEmail.split("@")[0].replace(/[._-]/g, " ") : "Account");
      const fallbackRole =
        localStorage.getItem("officex_user_role") ||
        sessionStorage.getItem("officex_user_role") ||
        "Property Owner";
      setUserProfile({ name: fallbackName, email: fallbackEmail, role: fallbackRole });

      fetch("/api/users/me", { headers: getClientAuthHeaders() })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d?.user) {
            setUserProfile((prev) => ({
              name: d.user.fullName?.trim() || prev.name,
              email: d.user.email || prev.email,
              role: d.user.currentRole || prev.role,
            }));
          }
        })
        .catch(() => {});
    }
    const loadHeaderData = async () => {
      try {
        const headers = getClientAuthHeaders();
        const notifUrl = isCompliancePath
          ? "/api/notifications?module=compliance"
          : isVisitorPath
            ? "/api/notifications?module=visitor"
            : "/api/notifications";
        const [dashRes, notifRes] = await Promise.all([
          fetch("/api/vc/dashboard", { headers }),
          fetch(notifUrl, { headers }),
        ]);
        if (dashRes.ok) {
          const dashJson = await dashRes.json();
          if (dashJson.success && dashJson.data) {
            setLiveKpis({
              insideCount: dashJson.data.visitorStats?.insideNow || 0,
              pendingApprovals: dashJson.data.visitorStats?.pendingApprovals || 0,
              complianceScore: dashJson.data.complianceStats?.score || 0,
              emergencyActive: Boolean(dashJson.data.visitorStats?.emergencyActive),
            });
          }
        }
        if (notifRes.ok) {
          const notifJson = await notifRes.json();
          if (Array.isArray(notifJson.data)) {
            setLiveAlerts(notifJson.data.slice(0, 5));
          } else {
            setLiveAlerts([]);
          }
        }
      } catch {}
    };
    loadSubscriptionState();
    loadHeaderData();
    const poll = setInterval(loadHeaderData, 20000);
    window.addEventListener("officex_auth_change", loadSubscriptionState);
    return () => {
      clearInterval(poll);
      window.removeEventListener("officex_auth_change", loadSubscriptionState);
    };
  }, [isCompliancePath, isVisitorPath]);

  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      setCurrentTime(
        now.toLocaleTimeString("en-IN", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: true,
        })
      );
    };
    updateClock();
    const interval = setInterval(updateClock, 1000);
    return () => clearInterval(interval);
  }, []);

  const navigationSections: NavSection[] = [
    {
      title: "Core Overview",
      items: [
        {
          name: "Command Center",
          href: "/vc/dashboard",
          icon: LayoutDashboard,
          badge: "Live",
          badgeColor: "bg-emerald-50 text-emerald-700 border border-emerald-200",
        },
      ],
    },
    {
      title: "Visitor Management",
      items: [
        {
          name: "Live Inside Campus",
          href: "/vc/visitors/live",
          icon: Users,
          badge: liveKpis.insideCount > 0 ? `${liveKpis.insideCount} Inside` : undefined,
          badgeColor: "bg-teal-50 text-[#0D7B6C] border border-teal-200",
        },
        {
          name: "Pre-Register Visitor",
          href: "/vc/visitors/pre-register",
          icon: UserPlus,
        },
        {
          name: "Host Approvals",
          href: "/vc/visitors/approvals",
          icon: CheckCircle,
          badge: liveKpis.pendingApprovals > 0 ? `${liveKpis.pendingApprovals} Pending` : undefined,
          badgeColor: "bg-amber-50 text-amber-700 border border-amber-200",
        },
        {
          name: "Reception Check-In",
          href: "/vc/visitors/check-in",
          icon: QrCode,
        },
        {
          name: "Walk-In Kiosk",
          href: "/vc/visitors/walk-in",
          icon: UserCheck,
        },
        {
          name: "Visitor Checkout",
          href: "/vc/visitors/checkout",
          icon: LogOut,
        },
        {
          name: "Visitor Master Log",
          href: "/vc/visitors",
          icon: History,
        },
        {
          name: "Gate & Access Events",
          href: "/vc/visitors/access-events",
          icon: Activity,
        },
        {
          name: "Contractors & Vendors",
          href: "/vc/visitors/contractor",
          icon: HardHat,
        },
        {
          name: "Delivery Register",
          href: "/vc/visitors/delivery",
          icon: Truck,
        },
        {
          name: "Emergency Roll Call",
          href: "/vc/visitors/emergency",
          icon: Flame,
          badge: "Live",
          badgeColor: "bg-rose-50 text-rose-700 border border-rose-200",
        },
        {
          name: "Security Watchlist",
          href: "/vc/visitors/watchlist",
          icon: ShieldAlert,
        },
        {
          name: "Pass & Badge Design",
          href: "/vc/badges",
          icon: BadgeAlert,
        },
      ],
    },
    {
      title: "Compliance & EHS",
      items: [
        {
          name: "Compliance Dashboard",
          href: "/vc/compliance",
          icon: LayoutDashboard,
          badge:
            complianceSubActive === true && liveKpis.complianceScore > 0
              ? `${liveKpis.complianceScore}%`
              : undefined,
          badgeColor: isLightShell
            ? "bg-teal-50 text-[#0D7B6C] border border-teal-200"
            : "bg-emerald-500/20 text-emerald-400",
        },
        {
          name: "Properties & Documents",
          href: "/vc/compliance/evidence",
          icon: FolderArchive,
        },
        {
          name: "Compliance Calendar",
          href: "/vc/compliance/calendar",
          icon: Calendar,
        },
        {
          name: "Audits & Checklists",
          href: "/vc/compliance/inspections",
          icon: ClipboardList,
        },
        {
          name: "Incident Register",
          href: "/vc/compliance/incidents",
          icon: AlertTriangle,
        },
        {
          name: "CAPA Management",
          href: "/vc/compliance/capa",
          icon: RotateCcw,
        },
        {
          name: "Permits to Work (PTW)",
          href: "/vc/compliance/permits",
          icon: Wrench,
        },
        {
          name: "Vendor Compliance",
          href: "/vc/compliance/vendor",
          icon: Users,
        },
        {
          name: "Asset Compliance",
          href: "/vc/compliance/assets",
          icon: Building,
        },
        {
          name: "Contract Compliance",
          href: "/vc/compliance/contracts",
          icon: FileCheck2,
        },
        {
          name: "Risk Heatmap",
          href: "/vc/compliance/risks",
          icon: Activity,
        },
        {
          name: "Audit Findings",
          href: "/vc/compliance/audit",
          icon: ShieldCheck,
        },
        {
          name: "Reports & MIS",
          href: "/vc/compliance/reports",
          icon: FileSpreadsheet,
        },
      ],
    },
    {
      title: "System & Administration",
      items: [
        {
          name: "Settings & Workflows",
          href: isVisitorPath
            ? "/vc/settings?module=visitor"
            : isCompliancePath
              ? "/vc/settings?module=compliance"
              : "/vc/settings",
          icon: Settings,
        },
        {
          name: "Plan & Billing",
          href: isVisitorPath
            ? "/vc/billing?module=visitor"
            : isCompliancePath
              ? "/vc/billing?module=compliance"
              : "/vc/billing",
          icon: CreditCard,
          badge: (isVisitorPath ? visitorSubActive : isCompliancePath ? complianceSubActive : visitorSubActive && complianceSubActive)
            ? "Active"
            : "Subscribe",
          badgeColor: (isVisitorPath ? visitorSubActive : isCompliancePath ? complianceSubActive : visitorSubActive && complianceSubActive)
            ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
            : "bg-amber-50 text-amber-700 border border-amber-200",
        },
      ],
    },
  ];

  const isComplianceChecking = Boolean(
    isCompliancePath && pathname !== "/vc/compliance" && complianceSubActive === null
  );
  const isComplianceLockedRoute = Boolean(
    isCompliancePath && pathname !== "/vc/compliance" && complianceSubActive === false
  );
  const isVisitorChecking = Boolean(isVisitorPath && visitorSubActive === null);
  const isVisitorLockedRoute = Boolean(isVisitorPath && visitorSubActive === false);

  const filteredSections = navigationSections.filter((section) => {
    if (effectiveMode === "visitor") {
      return section.title !== "Compliance & EHS";
    }
    if (effectiveMode === "compliance") {
      if (isCompliancePath && section.title === "Core Overview") return false;
      return section.title !== "Visitor Management";
    }
    return true;
  });

  const brandHref = isCompliancePath
    ? "/vc/compliance"
    : isVisitorPath
      ? "/vc/dashboard"
      : "/vc/dashboard";
  const brandProductLabel = isCompliancePath
    ? "STATUTORY COMPLIANCE"
    : isVisitorPath
      ? "VISITOR FLOW"
      : "OPERATIONS PORTAL";

  return (
    <div
      className={`h-screen overflow-hidden flex flex-col font-sans antialiased ${
        isLightShell
          ? "bg-[#F8FAFC] text-slate-900 selection:bg-[#0D7B6C] selection:text-white"
          : "bg-[#070A0F] text-slate-100 selection:bg-blue-600 selection:text-white"
      }`}
    >
      {/* Top Header Bar */}
      <header
        className={`sticky top-0 z-40 px-4 py-2.5 flex items-center justify-between border-b backdrop-blur-md ${
          isLightShell
            ? "bg-white/95 border-slate-200 text-slate-900 shadow-2xs"
            : "bg-[#0B0F19]/90 border-slate-800/80"
        }`}
      >
        <div className="flex items-center gap-3">
          {/* Mobile hamburger */}
          <button
            type="button"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className={`lg:hidden p-1.5 rounded-lg ${
              isLightShell
                ? "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
                : "text-slate-400 hover:text-white hover:bg-slate-800"
            }`}
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>

          {/* Logo Brand */}
          {isLightShell ? (
            <Link href={brandHref} className="flex items-center gap-2.5">
              <Image
                src="/logo-removebg-preview.png"
                alt="OfficeX Logo"
                width={32}
                height={32}
                className="w-8 h-8 object-contain"
              />
              <Image
                src="/name-removebg-preview.png"
                alt="OfficeX"
                width={108}
                height={22}
                className="h-5 w-auto object-contain hidden sm:block"
              />
              <span className="h-4 w-px bg-slate-200 hidden sm:block mx-0.5" />
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-teal-50 text-[#0D7B6C] border border-teal-200">
                {isCompliancePath ? "Compliance" : isVisitorPath ? "Visitor Management" : "Operations Portal"}
              </span>
            </Link>
          ) : (
            <Link href={brandHref} className="flex items-center gap-2.5">
              <div className={`w-9 h-9 rounded-xl flex items-center justify-center shadow-sm ${isCompliancePath ? "bg-gradient-to-tr from-[#0D7B6C] to-emerald-500 shadow-emerald-500/20" : "bg-gradient-to-tr from-blue-600 to-teal-500 shadow-blue-500/20"}`}>
                <ShieldCheck className="w-5 h-5 text-white" />
              </div>
              <div className="hidden sm:block leading-none">
                <div className="text-sm font-black tracking-tight flex items-center gap-1.5 text-white">
                  <span>OFFICEX</span>
                  <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${isCompliancePath ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/30" : "bg-blue-500/20 text-blue-400 border-blue-500/30"}`}>
                    {brandProductLabel}
                  </span>
                </div>
                <div className="text-[10px] mt-0.5 text-slate-400">
                  {isCompliancePath ? "52-Week Statutory Governance Cloud" : "Commercial Workplace Cloud"}
                </div>
              </div>
            </Link>
          )}

          {/* Organization Scope Badge (hidden on light Compliance shell for clean UI) */}
          {!isLightShell && (
            <div className="hidden md:flex items-center gap-1.5 ml-4 pl-4 border-l border-slate-800">
              <Building className="w-4 h-4 text-slate-400" />
              <span className="border text-xs font-semibold rounded-lg px-2.5 py-1.5 bg-slate-900 border-slate-800 text-slate-200">
                {selectedProperty}
              </span>
            </div>
          )}
        </div>

        {/* Live Telemetry Pill (Visitor active only) */}
        {isVisitorPath && visitorSubActive === true && (
          <div className="hidden 2xl:flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-[#0D7B6C] text-xs font-semibold">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            <span>Gate Desk Online</span>
            <span className="text-slate-400 font-mono">| {currentTime}</span>
          </div>
        )}

        {/* Right Action Icons & Organization */}
        <div className="flex items-center gap-3">
          {/* Visitor-only quick action triggers (hidden when already on that page or Command Center) */}
          {isVisitorPath && visitorSubActive === true && (
            <>
              {pathname !== "/vc/visitors/emergency" && pathname !== "/vc/dashboard" && (
                <Link
                  href="/vc/visitors/emergency"
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-bold transition-all shadow-2xs"
                >
                  <Flame className="w-3.5 h-3.5 text-rose-600" />
                  <span className="hidden sm:inline">Emergency Roll Call</span>
                </Link>
              )}

              {pathname !== "/vc/visitors/pre-register" && pathname !== "/vc/dashboard" && (
                <Link
                  href="/vc/visitors/pre-register"
                  className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0D7B6C] hover:bg-[#0A6357] text-white text-xs font-bold transition-all shadow-2xs"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Pre-Register</span>
                </Link>
              )}
            </>
          )}

          {/* Notifications Dropdown */}
          <div className="relative" ref={notifRef}>
            <button
              type="button"
              onClick={() => setNotificationsOpen(!notificationsOpen)}
              className={`relative p-2 rounded-lg border ${
                isLightShell
                  ? "bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-600"
                  : "bg-slate-900 hover:bg-slate-800 border-slate-800 text-slate-300"
              }`}
            >
              <Bell className="w-4 h-4" />
              {liveAlerts.length > 0 && (
                <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-[#0D7B6C] ring-2 ring-white" />
              )}
            </button>

            {notificationsOpen && (
              <div
                className={`absolute right-0 mt-2 w-80 border rounded-2xl shadow-2xl p-4 z-50 text-xs space-y-3 ${
                  isLightShell
                    ? "bg-white border-slate-200 text-slate-800"
                    : "bg-slate-900 border-slate-800 text-slate-200"
                }`}
              >
                <div className={`flex items-center justify-between pb-2 border-b ${isLightShell ? "border-slate-100" : "border-slate-800"}`}>
                  <span className={`font-bold ${isLightShell ? "text-slate-900" : "text-white"}`}>
                    {isCompliancePath ? "Compliance Alerts" : "Real-Time Alerts"}
                  </span>
                  <span className="text-[10px] text-slate-400">{liveAlerts.length} Recent</span>
                </div>
                <div className="space-y-2 max-h-72 overflow-y-auto">
                  {liveAlerts.length === 0 ? (
                    <div className="p-3 text-center text-slate-500">
                      {isCompliancePath ? "No statutory compliance alerts yet." : "No active alerts right now."}
                    </div>
                  ) : (
                    liveAlerts.map((al) => (
                      <Link
                        key={al.id}
                        href={al.route || brandHref}
                        onClick={() => setNotificationsOpen(false)}
                        className={`p-2.5 rounded-xl border flex items-start gap-2.5 block ${
                          isLightShell
                            ? "bg-slate-50 border-slate-200 hover:border-teal-300"
                            : "bg-slate-950/80 border-slate-800/80 hover:border-slate-700"
                        }`}
                      >
                        <UserCheck className="w-4 h-4 text-[#0D7B6C] shrink-0 mt-0.5" />
                        <div>
                          <div className={`font-semibold ${isLightShell ? "text-slate-900" : "text-slate-200"}`}>{al.title}</div>
                          <div className="text-[11px] text-slate-500">{al.message}</div>
                          <div className="text-[10px] text-slate-400 mt-1">{al.time}</div>
                        </div>
                      </Link>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Plan Status Link */}
          <Link
            href={
              isVisitorPath
                ? "/vc/billing?module=visitor"
                : isCompliancePath
                  ? "/vc/billing?module=compliance"
                  : "/vc/billing"
            }
            className="flex items-center gap-2 px-3 py-1.5 rounded-lg border transition-all text-xs bg-white border-slate-200 hover:border-[#0D7B6C] text-slate-700"
          >
            <span
              className={`w-2 h-2 rounded-full ${
                (isVisitorPath
                  ? visitorSubActive
                  : isCompliancePath
                    ? complianceSubActive
                    : visitorSubActive)
                  ? "bg-emerald-500"
                  : "bg-amber-500"
              }`}
            />
            <span className="font-semibold hidden md:inline">
              {isVisitorPath
                ? visitorSubActive
                  ? "Visitor Plan Active"
                  : "Visitor Plan Needed"
                : isCompliancePath
                  ? complianceSubActive
                    ? "Active Plan"
                    : "Activate Plan"
                  : "Workspace Billing"}
            </span>
          </Link>

          {/* Right-Corner Profile Menu */}
          <div className="relative" ref={profileRef}>
            <button
              type="button"
              onClick={() => setProfileMenuOpen((v) => !v)}
              className={`flex items-center gap-2 px-2.5 py-1.5 rounded-full border transition-all text-xs cursor-pointer ${
                isLightShell
                  ? "bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-800"
                  : "bg-slate-900 hover:bg-slate-800 border-slate-800 text-slate-200"
              }`}
              title={userProfile.email || userProfile.name}
            >
              <span className="w-6 h-6 rounded-full bg-[#0D7B6C] text-white flex items-center justify-center font-bold text-[11px] shrink-0">
                {(userProfile.name || userProfile.email || "U").charAt(0).toUpperCase()}
              </span>
              <span className="hidden sm:inline font-bold max-w-[100px] truncate">
                {userProfile.name.split(" ")[0]}
              </span>
              <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${profileMenuOpen ? "rotate-180" : ""}`} />
            </button>

            {profileMenuOpen && (
              <div
                className={`absolute right-0 mt-2 w-64 rounded-2xl border shadow-2xl py-2 z-50 text-xs ${
                  isLightShell
                    ? "bg-white border-slate-200 text-slate-800"
                    : "bg-slate-900 border-slate-800 text-slate-200"
                }`}
              >
                <div className={`px-4 py-3 border-b ${isLightShell ? "border-slate-100 bg-slate-50/70" : "border-slate-800 bg-slate-950/60"} rounded-t-2xl`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className={`font-extrabold text-sm truncate ${isLightShell ? "text-slate-900" : "text-white"}`}>
                      {userProfile.name}
                    </span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                      Signed In
                    </span>
                  </div>
                  {userProfile.email && (
                    <div className="text-[11px] text-slate-500 truncate mt-0.5">{userProfile.email}</div>
                  )}
                  <div className="text-[10px] font-semibold text-[#0D7B6C] mt-0.5">{userProfile.role}</div>
                </div>

                <div className="py-1.5 space-y-0.5">
                  <Link
                    href="/profile"
                    onClick={() => setProfileMenuOpen(false)}
                    className={`flex items-center gap-2.5 px-4 py-2 font-semibold transition-colors ${
                      isLightShell ? "hover:bg-teal-50/70 hover:text-[#0D7B6C]" : "hover:bg-slate-800"
                    }`}
                  >
                    <User className="w-4 h-4 text-[#0D7B6C]" />
                    <span>Account &amp; Profile</span>
                  </Link>
                  <Link
                    href={
                      isVisitorPath
                        ? "/vc/billing?module=visitor"
                        : isCompliancePath
                          ? "/vc/billing?module=compliance"
                          : "/vc/billing"
                    }
                    onClick={() => setProfileMenuOpen(false)}
                    className={`flex items-center gap-2.5 px-4 py-2 font-semibold transition-colors ${
                      isLightShell ? "hover:bg-teal-50/70 hover:text-[#0D7B6C]" : "hover:bg-slate-800"
                    }`}
                  >
                    <CreditCard className="w-4 h-4 text-[#0D7B6C]" />
                    <span>Plan &amp; Billing</span>
                  </Link>
                  <Link
                    href={
                      isVisitorPath
                        ? "/vc/settings?module=visitor"
                        : isCompliancePath
                          ? "/vc/settings?module=compliance"
                          : "/vc/settings"
                    }
                    onClick={() => setProfileMenuOpen(false)}
                    className={`flex items-center gap-2.5 px-4 py-2 font-semibold transition-colors ${
                      isLightShell ? "hover:bg-teal-50/70 hover:text-[#0D7B6C]" : "hover:bg-slate-800"
                    }`}
                  >
                    <Settings className="w-4 h-4 text-[#0D7B6C]" />
                    <span>{isVisitorPath ? "Gate & Alert Settings" : "Alerts & Reminder Settings"}</span>
                  </Link>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      exitDashboardToOfficeX(pathname);
                    }}
                    className={`w-full text-left flex items-center gap-2.5 px-4 py-2 font-semibold transition-colors cursor-pointer ${
                      isLightShell ? "hover:bg-slate-100 text-slate-700" : "hover:bg-slate-800 text-slate-200"
                    }`}
                  >
                    <ExternalLink className="w-4 h-4 text-slate-400" />
                    <span>Exit to OfficeX Home</span>
                  </button>
                </div>

                <div className={`pt-1.5 border-t ${isLightShell ? "border-slate-100" : "border-slate-800"}`}>
                  <button
                    type="button"
                    onClick={() =>
                      performClientLogout(
                        isCompliancePath
                          ? "/operate/compliance"
                          : isVisitorPath
                            ? "/operate/visitors"
                            : "/operate"
                      )
                    }
                    className="w-full text-left flex items-center gap-2.5 px-4 py-2 font-bold text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                  >
                    <LogOut className="w-4 h-4" />
                    <span>Sign Out</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main App Body with Sidebar */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Desktop Collapsible Sidebar */}
        <aside
          className={`hidden lg:flex flex-col h-full shrink-0 border-r transition-all duration-200 select-none ${
            isLightShell
              ? "bg-white border-slate-200"
              : "bg-[#0A0E18] border-slate-800/70"
          } ${sidebarCollapsed ? "w-16" : "w-64"}`}
        >
          {/* Scrollable Navigation */}
          <div className="flex-1 min-h-0 overflow-y-auto px-3 py-4 space-y-6">
            {filteredSections.map((section, idx) => (
              <div key={idx} className="space-y-1">
                {!sidebarCollapsed && (
                  <div className={`px-3 text-[10px] font-black uppercase tracking-wider mb-2 ${isLightShell ? "text-slate-400" : "text-slate-500"}`}>
                    {section.title}
                  </div>
                )}
                {section.items.map((item) => {
                  const isActive = pathname === item.href;
                  const Icon = item.icon;
                  const isItemLocked = Boolean(
                    (isCompliancePath &&
                      complianceSubActive === false &&
                      section.title === "Compliance & EHS" &&
                      item.href !== "/vc/compliance") ||
                    (isVisitorPath &&
                      visitorSubActive === false &&
                      (section.title === "Core Overview" || section.title === "Visitor Management"))
                  );
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={`flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold transition-all group ${
                        isActive
                          ? isLightShell
                            ? "bg-[#0D7B6C] text-white shadow-sm"
                            : "bg-blue-600 text-white shadow-lg shadow-blue-600/30"
                          : isLightShell
                            ? "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
                            : "text-slate-400 hover:text-white hover:bg-slate-900/80"
                      }`}
                      title={sidebarCollapsed ? item.name : undefined}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Icon
                          className={`w-4 h-4 shrink-0 ${
                            isActive
                              ? "text-white"
                              : isLightShell
                                ? "text-slate-400 group-hover:text-[#0D7B6C]"
                                : "text-slate-400 group-hover:text-blue-400"
                          }`}
                        />
                        {!sidebarCollapsed && <span className="truncate">{item.name}</span>}
                      </div>

                      {!sidebarCollapsed && isItemLocked ? (
                        <Lock className={`w-3.5 h-3.5 shrink-0 ${isActive ? "text-white" : "text-amber-500"}`} />
                      ) : !sidebarCollapsed && item.badge ? (
                        <span
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded tracking-tight shrink-0 ${
                            isActive && isLightShell
                              ? "bg-white/20 text-white"
                              : item.badgeColor || (isLightShell ? "bg-slate-100 text-slate-700" : "bg-slate-800 text-slate-300")
                          }`}
                        >
                          {item.badge}
                        </span>
                      ) : null}
                    </Link>
                  );
                })}
              </div>
            ))}
          </div>

          {/* Bottom Sidebar Exit & Collapse Toggle */}
          <div className={`p-3 border-t flex items-center justify-between gap-2 ${isLightShell ? "border-slate-200" : "border-slate-800/70"}`}>
            {!sidebarCollapsed && (
              <button
                type="button"
                onClick={() => exitDashboardToOfficeX(pathname)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-bold transition-colors cursor-pointer ${
                  isLightShell
                    ? "bg-rose-50 hover:bg-rose-100 border-rose-200 text-rose-700"
                    : "bg-rose-950/60 hover:bg-rose-900/60 border-rose-500/30 text-rose-300"
                }`}
                title="Exit Dashboard"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Exit Dashboard</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
              className={`p-1.5 rounded-lg text-xs ml-auto ${
                isLightShell ? "text-slate-500 hover:text-slate-900 hover:bg-slate-100" : "text-slate-400 hover:text-white hover:bg-slate-800"
              }`}
              title="Toggle sidebar"
            >
              {sidebarCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
          </div>
        </aside>

        {/* Mobile Slide-Out Menu */}
        {mobileMenuOpen && (
          <div className="lg:hidden fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex">
            <div className={`w-72 h-full p-4 overflow-y-auto space-y-6 ${isLightShell ? "bg-white text-slate-900" : "bg-[#0A0E18] text-slate-100"}`}>
              <div className={`flex items-center justify-between pb-3 border-b ${isLightShell ? "border-slate-200" : "border-slate-800"}`}>
                <span className={`font-bold text-sm ${isLightShell ? "text-slate-900" : "text-white"}`}>
                  {isCompliancePath ? "Compliance Navigation" : isVisitorPath ? "Visitor Flow Navigation" : "Workspace Navigation"}
                </span>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className={`p-1 rounded ${isLightShell ? "text-slate-500 hover:text-slate-900" : "text-slate-400 hover:text-white"}`}
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {filteredSections.map((section, idx) => (
                <div key={idx} className="space-y-1">
                  <div className={`text-[10px] font-black uppercase tracking-wider mb-2 ${isLightShell ? "text-slate-400" : "text-slate-500"}`}>
                    {section.title}
                  </div>
                  {section.items.map((item) => {
                    const isActive = pathname === item.href;
                    const Icon = item.icon;
                    const isItemLocked = Boolean(
                      (isCompliancePath &&
                        complianceSubActive === false &&
                        section.title === "Compliance & EHS" &&
                        item.href !== "/vc/compliance") ||
                      (isVisitorPath &&
                        visitorSubActive === false &&
                        (section.title === "Core Overview" || section.title === "Visitor Management"))
                    );
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={() => setMobileMenuOpen(false)}
                        className={`flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold transition-all ${
                          isActive
                            ? isLightShell ? "bg-[#0D7B6C] text-white" : "bg-blue-600 text-white"
                            : isLightShell ? "text-slate-600 hover:text-slate-900 hover:bg-slate-100" : "text-slate-400 hover:text-white hover:bg-slate-900"
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <Icon className="w-4 h-4" />
                          <span>{item.name}</span>
                        </div>
                        {isItemLocked ? (
                          <Lock className={`w-3.5 h-3.5 ${isActive ? "text-white" : "text-amber-500"}`} />
                        ) : item.badge ? (
                          <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${item.badgeColor || (isLightShell ? "bg-slate-100 text-slate-700" : "bg-slate-800 text-slate-300")}`}>
                            {item.badge}
                          </span>
                        ) : null}
                      </Link>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Main Content Area */}
        <main className={`flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 lg:p-8 ${isLightShell ? "bg-[#F8FAFC] text-slate-900" : "bg-[#070A0F] text-slate-100"}`}>
          {isVisitorChecking || isComplianceChecking ? (
            <div className="max-w-xl mx-auto my-12 bg-white border border-slate-200 rounded-3xl p-8 shadow-xs text-center space-y-3">
              <div className="w-8 h-8 rounded-full border-2 border-[#0D7B6C] border-t-transparent animate-spin mx-auto" />
              <div className="text-sm font-bold text-slate-900">Verifying Active Subscription...</div>
              <p className="text-xs text-slate-500">Checking your workspace entitlements before loading module data.</p>
            </div>
          ) : isVisitorLockedRoute ? (
            <div className="max-w-2xl mx-auto my-8 space-y-6">
              <div className="bg-white border border-slate-200 rounded-3xl p-8 shadow-sm text-center space-y-4">
                <div className="w-14 h-14 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center mx-auto">
                  <Lock className="w-7 h-7" />
                </div>
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-bold uppercase tracking-wider">
                  Visitor Subscription Required
                </div>
                <h2 className="text-xl sm:text-2xl font-black text-slate-900">
                  Visitor Management Is Locked
                </h2>
                <p className="text-xs sm:text-sm text-slate-600 max-w-lg mx-auto leading-relaxed">
                  An active Visitor Flow subscription is required to access the Visitor Dashboard, Pre-Registration, Check-In Kiosk, Host Approvals, Badges, Watchlist, and Emergency Roll Call.
                </p>
                <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => setVisitorGateOpen(true)}
                    className="px-6 py-2.5 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white text-xs font-bold shadow-xs transition-all cursor-pointer"
                  >
                    Activate Visitor Plan
                  </button>
                  <Link
                    href="/operate/pricing?mode=standalone&module=visitor"
                    className="px-5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold border border-slate-200 transition-colors"
                  >
                    View Visitor Pricing
                  </Link>
                </div>
              </div>
              <SubscriptionGateModal
                isOpen={visitorGateOpen}
                onClose={() => setVisitorGateOpen(false)}
                onSuccess={() => {
                  setVisitorGateOpen(false);
                  loadSubscriptionState();
                }}
                productCode="VISITOR"
                moduleName="Visitor Management Suite"
              />
            </div>
          ) : isComplianceLockedRoute ? (
            <div className="max-w-3xl mx-auto my-6 space-y-6">
              <div className="bg-white border border-slate-200 rounded-3xl p-6 sm:p-8 shadow-sm text-center space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center mx-auto">
                  <Lock className="w-6 h-6" />
                </div>
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-bold uppercase tracking-wider">
                  Subscription Required
                </div>
                <h2 className="text-xl sm:text-2xl font-black text-slate-900">
                  Compliance Workspace Locked
                </h2>
                <p className="text-xs sm:text-sm text-slate-600 max-w-xl mx-auto leading-relaxed">
                  Without an active Compliance subscription, you can still add and manage your properties first. Activate your plan below to unlock Calendar, Evidence Vault, Audits, Incidents, CAPA, Work Permits, Risk Heatmap, and Reports.
                </p>
                <div className="pt-2">
                  <Link
                    href="/vc/compliance"
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0D7B6C] hover:underline"
                  >
                    <span>← Go to Property Setup (/vc/compliance)</span>
                  </Link>
                </div>
              </div>
              <ComplianceSubscriptionGateway
                initialPropertyCount={orgPropertyCount}
                onSuccess={loadSubscriptionState}
              />
            </div>
          ) : (
            children
          )}
        </main>
      </div>
    </div>
  );
}
