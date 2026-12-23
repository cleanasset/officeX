"use client";

import React, { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import Sidebar from "@/components/Sidebar";
import Topbar from "@/components/Topbar";
import MobileBottomNav from "@/components/MobileBottomNav";
import { getClientUserEmail, getAuthCookie, setAuthCookie, getClientAuthHeaders } from "@/lib/auth-storage";
import { canRoleAccessPath, getRoleHomeDashboard, isRestrictedDelegatedRole, normalizeRoleKey } from "@/lib/rent-roll/permissions";

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [mounted, setMounted] = useState(false);
  const [isVerifying, setIsVerifying] = useState(true);

  // The top-level Workspace Hub (/dashboard) is the sovereign launchpad for all users.
  const isWorkspaceHub = pathname === "/dashboard";

  useEffect(() => {
    setMounted(true);
    if (typeof window === "undefined") return;
    if (isWorkspaceHub) {
      setIsVerifying(false);
    } else {
      setIsVerifying(true);
    }

    let cancelled = false;

    const verifyAccess = async () => {
      const email =
        getClientUserEmail() ||
        getAuthCookie("officex_user_email") ||
        localStorage.getItem("officex_user_email") ||
        sessionStorage.getItem("officex_user_email");

      // Purge any legacy client-stored role/admin flags so authority stays strictly server-side (RR-23)
      for (const staleKey of ["officex_auth", "officex_admin", "officex_role", "officex_role_key", "officex_user_role"]) {
        localStorage.removeItem(staleKey);
        sessionStorage.removeItem(staleKey);
      }

      let isServerAdmin = false;
      let resolvedServerRoleKey: string | null = null;
      try {
        const meRes = await fetch("/api/users/me", { headers: getClientAuthHeaders(), cache: "no-store" });
        if (meRes.ok && !cancelled) {
          const meData = await meRes.json();
          const user = meData?.user;
          isServerAdmin = Boolean(user?.isAdmin);
          if (isServerAdmin && pathname === "/dashboard") {
            router.replace("/admin");
            return;
          }
          if (user && !isServerAdmin && !isWorkspaceHub) {
            const rawServerRole = user.roleKey || user.dbRole || "owner";
            const serverRk = normalizeRoleKey(rawServerRole);
            resolvedServerRoleKey = serverRk;
            // Always synchronize active portal to the authoritative server role (clears any stale tenant flag)
            const changed = localStorage.getItem("officex_active_portal") !== serverRk;
            localStorage.setItem("officex_active_portal", serverRk);
            if (changed) {
              window.dispatchEvent(new Event("officex-role-change"));
            }
            if (isRestrictedDelegatedRole(serverRk) && pathname && !canRoleAccessPath(serverRk, pathname)) {
              router.replace(getRoleHomeDashboard(serverRk));
              return;
            }
          }
        }
      } catch {
        // Ignore transient network errors
      }

      const sessionActive =
        getAuthCookie("officex_session_active") === "1" ||
        localStorage.getItem("officex_session_active") === "1" ||
        localStorage.getItem("officex_onboarding_completed") === "1";

      // If neither email nor active session flag exists, redirect to login
      if (!email && !sessionActive && !isWorkspaceHub) {
        let hasSbToken = false;
        try {
          for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key && key.startsWith("sb-") && key.endsWith("-auth-token")) {
              hasSbToken = true;
              break;
            }
          }
        } catch {}

        if (!hasSbToken) {
          router.replace(`/login?redirect=${encodeURIComponent(pathname)}`);
          return;
        }
      }

      if (pathname && !isWorkspaceHub && !isServerAdmin && resolvedServerRoleKey && !canRoleAccessPath(resolvedServerRoleKey, pathname)) {
        router.replace(getRoleHomeDashboard(resolvedServerRoleKey));
        return;
      }

      if (!cancelled) {
        setIsVerifying(false);
      }
    };

    void verifyAccess();

    return () => {
      cancelled = true;
    };
  }, [pathname, router, isWorkspaceHub]);

  if (isWorkspaceHub) {
    return <>{children}</>;
  }

  if (!mounted || isVerifying) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center font-sans">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-3 border-[#0D7B6C] border-t-transparent rounded-full animate-spin" />
          <p className="text-xs font-bold text-slate-500">Loading your workspace...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-slate-50 w-full max-w-full overflow-x-hidden font-sans text-slate-900">
      {/* Canonical Left Navigation Sidebar */}
      <Sidebar />

      {/* Main Panel Flow beside Sidebar */}
      <div className="flex-1 min-w-0 pl-0 md:pl-[260px] flex flex-col max-w-full overflow-x-hidden">
        <Topbar />
        <main className="flex-1 mt-[60px] p-4 md:p-6 lg:p-8 overflow-y-auto min-w-0 max-w-full pb-24 md:pb-8">
          {children}
        </main>
      </div>

      {/* Fixed Mobile Bottom Navigation */}
      <MobileBottomNav />
    </div>
  );
}
