"use client";

import React, { Suspense, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import Sidebar from "@/components/Sidebar";
import Topbar from "@/components/Topbar";
import MobileBottomNav from "@/components/MobileBottomNav";
import SubscriptionGate from "@/components/SubscriptionGate";
import { canRoleAccessPath, getRoleHomeDashboard, isRestrictedDelegatedRole, normalizeRoleKey } from "@/lib/rent-roll/permissions";
import { getAuthCookie, setAuthCookie, getClientAuthHeaders } from "@/lib/auth-storage";

// Public marketing & product landing pages under /operate render their own sovereign
// MarketingHeader, full-width Hero, Pricing tables, and Footer. They must NEVER be squeezed
// inside the internal application Sidebar or Topbar.
const MARKETING_LANDING_ROUTES = new Set([
  "/operate",
  "/operate/pricing",
  "/operate/rent-roll",
  "/operate/rent-roll/pricing",
  "/operate/helpdesk",
  "/operate/ppm",
  "/operate/compliance",
  "/operate/visitors",
]);

// Internal Financial and Rent Roll calculation routes that require an active subscription
const PAID_FINANCIAL_ROUTES = new Set([
  "/operate/owner-statements",
  "/operate/forecast",
  "/operate/pnl",
  "/operate/mis",
  "/operate/collections",
  "/operate/invoices",
  "/operate/stacking",
  "/operate/cam-pools",
  "/operate/snapshots",
  "/operate/escalations",
  "/operate/exceptions",
  "/operate/head-leases",
]);

export default function OperateLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname() || "";
  const router = useRouter();
  const cleanPath = pathname.replace(/\/$/, "");
  const [roleHome, setRoleHome] = useState<string>("/dashboard/owner");
  const [accessChecked, setAccessChecked] = useState<boolean>(false);

  const isMarketingLanding =
    MARKETING_LANDING_ROUTES.has(cleanPath) ||
    cleanPath.startsWith("/operate/pricing");

  useEffect(() => {
    if (isMarketingLanding || typeof window === "undefined") {
      setAccessChecked(true);
      return;
    }
    let cancelled = false;
    const isAdmin =
      localStorage.getItem("officex_admin") === "1" ||
      sessionStorage.getItem("officex_admin") === "1";
    const rawRole =
      getAuthCookie("officex_role_key") ||
      localStorage.getItem("officex_role_key") ||
      sessionStorage.getItem("officex_role_key") ||
      localStorage.getItem("officex_active_portal") ||
      getAuthCookie("officex_user_role") ||
      localStorage.getItem("officex_user_role") ||
      "owner";
    const rk = isAdmin ? "super_admin" : normalizeRoleKey(rawRole);
    const home = getRoleHomeDashboard(rk);
    setRoleHome(home);

    if (!canRoleAccessPath(rk, cleanPath)) {
      setAccessChecked(false);
      router.replace(home);
      return;
    }

    if (isAdmin || isRestrictedDelegatedRole(rk)) {
      setAccessChecked(true);
    }

    const verifyServerRole = async () => {
      try {
        const res = await fetch("/api/users/me", {
          headers: getClientAuthHeaders(),
          cache: "no-store",
        });
        if (!res.ok || cancelled) {
          if (!cancelled) setAccessChecked(true);
          return;
        }
        const data = await res.json();
        const user = data?.user;
        if (!user || user.isAdmin || cancelled) {
          if (!cancelled) setAccessChecked(true);
          return;
        }
        const rawServerRole = user.roleKey || user.dbRole;
        if (rawServerRole) {
          const serverRk = normalizeRoleKey(rawServerRole);
          if (isRestrictedDelegatedRole(serverRk)) {
            const serverLabel = user.currentRole || "Delegated Workspace";
            const serverHome = getRoleHomeDashboard(serverRk);
            const changed =
              getAuthCookie("officex_role_key") !== serverRk ||
              localStorage.getItem("officex_role_key") !== serverRk ||
              localStorage.getItem("officex_active_portal") !== serverRk;

            localStorage.setItem("officex_role_key", serverRk);
            sessionStorage.setItem("officex_role_key", serverRk);
            localStorage.setItem("officex_active_portal", serverRk);
            setAuthCookie("officex_role_key", serverRk);
            localStorage.setItem("officex_user_role", serverLabel);
            sessionStorage.setItem("officex_user_role", serverLabel);
            setAuthCookie("officex_user_role", serverLabel);
            if (changed) {
              window.dispatchEvent(new Event("officex-role-change"));
            }
            setRoleHome(serverHome);
            if (!canRoleAccessPath(serverRk, cleanPath)) {
              setAccessChecked(false);
              router.replace(serverHome);
              return;
            }
          }
        }
      } catch {
        // Ignore transient network errors and rely on synchronous client check
      }
      if (!cancelled) {
        setAccessChecked(true);
      }
    };

    void verifyServerRole();

    return () => {
      cancelled = true;
    };
  }, [cleanPath, isMarketingLanding, router]);

  if (isMarketingLanding) {
    return <>{children}</>;
  }

  if (!accessChecked) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="w-6 h-6 border-2 border-teal-600 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  const isPaidFinancial = PAID_FINANCIAL_ROUTES.has(cleanPath);

  const mainContent = isPaidFinancial ? (
    <SubscriptionGate portalName="Rent Roll & Financial Suite" fallbackLandingPage={roleHome}>
      {children}
    </SubscriptionGate>
  ) : (
    children
  );

  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-50 flex items-center justify-center"><div className="w-6 h-6 border-2 border-teal-600 border-t-transparent rounded-full animate-spin" /></div>}>
      <div className="flex min-h-screen bg-slate-50 w-full max-w-full overflow-x-hidden font-sans text-slate-900">
        {/* Canonical Left Navigation Sidebar */}
        <Sidebar />

        {/* Main Panel Flow beside Sidebar */}
        <div className="flex-1 min-w-0 pl-0 md:pl-[260px] flex flex-col max-w-full overflow-x-hidden">
          <Topbar />
          <main className="flex-1 mt-[60px] p-3 sm:p-6 lg:p-8 overflow-y-auto min-w-0 max-w-full pb-24 md:pb-8">
            {mainContent}
          </main>
        </div>

        {/* Fixed Mobile Bottom Navigation */}
        <MobileBottomNav />
      </div>
    </Suspense>
  );
}
