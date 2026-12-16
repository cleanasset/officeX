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

      // Clean up invalid or stale admin flags if user is not actually admin@gmail.com
      const isSuperAdminEmail = email && (email.toLowerCase().trim() === "admin@gmail.com" || email.toLowerCase().trim() === "medistationlifecare@gmail.com");
      if (!isSuperAdminEmail) {
        if (localStorage.getItem("officex_admin") === "1" || sessionStorage.getItem("officex_admin") === "1") {
          localStorage.removeItem("officex_admin");
          sessionStorage.removeItem("officex_admin");
          document.cookie = "officex_admin=; path=/; max-age=0; SameSite=Lax";
        }
      }

      // Only redirect /dashboard -> /admin when the server-verified session itself holds isAdmin: true.
      // Google OAuth intentionally grants isSuperAdmin: false so owners can use /dashboard & Rent Roll without bouncing to /admin/login.
      if (isSuperAdminEmail && pathname === "/dashboard" && (localStorage.getItem("officex_admin") === "1" || sessionStorage.getItem("officex_admin") === "1")) {
        try {
          const meRes = await fetch("/api/users/me", { headers: getClientAuthHeaders(), cache: "no-store" });
          if (meRes.ok) {
            const meData = await meRes.json();
            if (meData?.user?.isAdmin && !cancelled) {
              router.replace("/admin");
              return;
            }
          }
        } catch {}
      }

      const sessionActive =
        getAuthCookie("officex_session_active") === "1" ||
        localStorage.getItem("officex_session_active") === "1" ||
        localStorage.getItem("officex_onboarding_completed") === "1";

      // If neither email nor active session flag exists, redirect to login
      if (!email && !sessionActive && !isWorkspaceHub) {
        // Also check if any Supabase token exists before redirecting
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

      // Role isolation guard: prevent invited third-party roles from opening other roles' dashboards
      const rawRoleKey =
        getAuthCookie("officex_role_key") ||
        localStorage.getItem("officex_role_key") ||
        sessionStorage.getItem("officex_role_key") ||
        localStorage.getItem("officex_active_portal") ||
        getAuthCookie("officex_user_role") ||
        localStorage.getItem("officex_user_role") ||
        "owner";
      const rk = isSuperAdminEmail ? "super_admin" : normalizeRoleKey(rawRoleKey);
      if (pathname && !isWorkspaceHub && !canRoleAccessPath(rk, pathname)) {
        router.replace(getRoleHomeDashboard(rk));
        return;
      }

      if (!isWorkspaceHub && !isSuperAdminEmail) {
        try {
          const res = await fetch("/api/users/me", {
            headers: getClientAuthHeaders(),
            cache: "no-store",
          });
          if (res.ok && !cancelled) {
            const data = await res.json();
            const user = data?.user;
            if (user && !user.isAdmin) {
              const rawServerRole = user.roleKey || user.dbRole;
              if (rawServerRole) {
                const serverRk = normalizeRoleKey(rawServerRole);
                if (isRestrictedDelegatedRole(serverRk)) {
                  const serverLabel = user.currentRole || "Delegated Workspace";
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
                  if (pathname && !canRoleAccessPath(serverRk, pathname)) {
                    router.replace(getRoleHomeDashboard(serverRk));
                    return;
                  }
                }
              }
            }
          }
        } catch {
          // Ignore transient network errors; synchronous client check already passed
        }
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
