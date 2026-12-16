"use client";

import { useState, useEffect } from "react";
import {
  ROLE_CAPABILITIES,
  SpecRoleKey,
  hasCapability,
  normalizeRoleKey,
  getRoleHomeDashboard,
} from "./permissions";
import { getClientAuthHeaders } from "@/lib/auth-storage";

export function usePermission() {
  const [roleKey, setRoleKey] = useState<SpecRoleKey>("owner");
  const [roleLabel, setRoleLabel] = useState<string>("Owner / Client Principal");

  useEffect(() => {
    if (typeof window === "undefined") return;
    let cancelled = false;

    const syncFromClient = () => {
      const storedKey = normalizeRoleKey(
        localStorage.getItem("officex_active_portal") || "owner"
      );
      setRoleKey(storedKey);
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
        if (!user) return;

        // Purge any legacy JS-stored role/admin keys (RR-23)
        for (const k of ["officex_auth", "officex_admin", "officex_role", "officex_role_key", "officex_user_role"]) {
          localStorage.removeItem(k);
          sessionStorage.removeItem(k);
        }

        if (user.isAdmin) {
          if (!cancelled) {
            setRoleKey("super_admin");
            setRoleLabel("Super Admin");
          }
          return;
        }

        const rawServerRole = user.roleKey || user.dbRole;
        if (!rawServerRole) return;

        const serverRk = normalizeRoleKey(rawServerRole);
        const serverLabel = user.currentRole || "Owner / Client Principal";
        const needsSync = localStorage.getItem("officex_active_portal") !== serverRk;
        localStorage.setItem("officex_active_portal", serverRk);

        if (!cancelled) {
          setRoleKey(serverRk);
          setRoleLabel(serverLabel);
        }
        if (needsSync) {
          window.dispatchEvent(new Event("officex-role-change"));
        }
      } catch {
        // Non-fatal offline or unauthenticated fetch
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
