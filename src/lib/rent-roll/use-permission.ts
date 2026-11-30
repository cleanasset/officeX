"use client";

import { useState, useEffect } from "react";
import {
  ROLE_CAPABILITIES,
  SpecRoleKey,
  hasCapability,
  normalizeRoleKey,
  getRoleHomeDashboard,
  isRestrictedDelegatedRole,
} from "./permissions";
import { getAuthCookie, setAuthCookie, getClientAuthHeaders } from "@/lib/auth-storage";

export function usePermission() {
  const [roleKey, setRoleKey] = useState<SpecRoleKey>("owner");
  const [roleLabel, setRoleLabel] = useState<string>("Owner / Client Principal");

  useEffect(() => {
    if (typeof window === "undefined") return;
    let cancelled = false;

    const syncFromClient = () => {
      const isAdmin =
        localStorage.getItem("officex_admin") === "1" ||
        sessionStorage.getItem("officex_admin") === "1";
      if (isAdmin) {
        setRoleKey("super_admin");
        setRoleLabel("Super Admin");
        return;
      }

      const storedKey = normalizeRoleKey(
        getAuthCookie("officex_role_key") ||
          localStorage.getItem("officex_role_key") ||
          sessionStorage.getItem("officex_role_key") ||
          localStorage.getItem("officex_active_portal") ||
          getAuthCookie("officex_user_role") ||
          localStorage.getItem("officex_user_role") ||
          sessionStorage.getItem("officex_user_role") ||
          "owner"
      );
      const storedLabel =
        localStorage.getItem("officex_user_role") ||
        sessionStorage.getItem("officex_user_role") ||
        getAuthCookie("officex_user_role") ||
        "Owner / Client Principal";
      setRoleKey(storedKey);
      setRoleLabel(storedLabel);
    };

    syncFromClient();

    const syncFromServer = async () => {
      try {
        const res = await fetch("/api/users/me", {
          headers: getClientAuthHeaders(),
          cache: "no-store",
        });
        if (!res.ok || cancelled) return;
        const data = await res.json();
        const user = data?.user;
        if (!user || user.isAdmin) return;

        const rawServerRole = user.roleKey || user.dbRole;
        if (!rawServerRole) return;

        const serverRk = normalizeRoleKey(rawServerRole);
        if (!isRestrictedDelegatedRole(serverRk)) return;

        const serverLabel = user.currentRole || "Delegated Workspace";
        const needsSync =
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

        if (!cancelled) {
          setRoleKey(serverRk);
          setRoleLabel(serverLabel);
        }
        if (needsSync) {
          window.dispatchEvent(new Event("officex-role-change"));
        }
      } catch {
        // Non-fatal offline or unauthenticated fetch; keep client storage state
      }
    };

    void syncFromServer();

    window.addEventListener("officex-role-change", syncFromClient);
    window.addEventListener("storage", syncFromClient);
    return () => {
      cancelled = true;
      window.removeEventListener("officex-role-change", syncFromClient);
      window.removeEventListener("storage", syncFromClient);
    };
  }, []);

  const can = (action: string, resource?: string): boolean => {
    return hasCapability(roleKey, action);
  };

  return {
    role: roleKey,
    roleLabel,
    homeDashboard: getRoleHomeDashboard(roleKey),
    can,
    isOwner: roleKey === "owner" || roleKey === "client_principal" || roleKey === "org_admin" || roleKey === "asset_manager",
    isPM: roleKey === "property_manager",
    isFinance: roleKey === "finance_manager" || roleKey === "finance",
    isLeasing: roleKey === "leasing_manager",
    isFM: roleKey === "facility_manager",
    isTenant: roleKey === "tenant" || roleKey === "occupant",
    isAdmin: roleKey === "org_admin" || roleKey === "super_admin",
    isApprover: ["finance_manager", "finance", "approver", "owner", "client_principal", "org_admin", "super_admin"].includes(roleKey),
    canApproveContracts: ["finance_manager", "finance", "approver", "owner", "client_principal", "org_admin", "super_admin"].includes(roleKey),
    canCreateContracts: ["property_manager", "owner", "org_admin", "super_admin"].includes(roleKey),
  };
}
