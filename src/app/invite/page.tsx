"use client";

import React, { useState, useEffect, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import {
  Building2,
  ShieldCheck,
  CheckCircle2,
  ArrowRight,
  UserCheck,
  Briefcase,
  Layers,
  Sparkles,
  Lock,
  Loader2,
  MapPin,
  Users,
  Eye,
  EyeOff,
  AlertCircle,
  KeyRound
} from "lucide-react";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import { getRoleHomeDashboard, normalizeRoleKey } from "@/lib/rent-roll/permissions";
import { supabase } from "@/lib/supabase";

function InviteContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const tokenParam = searchParams.get("token") || searchParams.get("t") || "";
  const roleParam = searchParams.get("role") || "pm_company";
  const mgrParam = searchParams.get("mgr") || "";
  const propParam = searchParams.get("prop") || "";
  const propIdParam = searchParams.get("prop_id") || "";
  const unitParam = searchParams.get("unit") || "";
  const areaParam = searchParams.get("area") || "";
  const ownerParam = searchParams.get("owner") || "";
  const emailParam = searchParams.get("email") || "";
  const inviteParam = searchParams.get("invite") || "";
  const tenantParam = searchParams.get("tenant") || searchParams.get("entity") || "";
  const occupantIdParam = searchParams.get("occupant_id") || "";

  const [resolvedInvite, setResolvedInvite] = useState<any | null>(null);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [isAccepting, setIsAccepting] = useState(false);
  const [managerName, setManagerName] = useState(mgrParam);
  const [managerEmail, setManagerEmail] = useState(emailParam);
  const [invitePassword, setInvitePassword] = useState("");
  const [inviteConfirmPassword, setInviteConfirmPassword] = useState("");
  const [showInvitePassword, setShowInvitePassword] = useState(false);
  const [alreadyHasPassword, setAlreadyHasPassword] = useState(false);
  const [inviteGoogleOnly, setInviteGoogleOnly] = useState(false);
  const [activationError, setActivationError] = useState<string | null>(null);
  const [ownerSubscribed, setOwnerSubscribed] = useState<boolean | null>(null);
  const [hasActiveContract, setHasActiveContract] = useState<boolean>(true);

  const isOpaqueTenantToken = Boolean(tokenParam && !tokenParam.startsWith("inv_"));
  const effectiveRole = resolvedInvite?.role || (isOpaqueTenantToken ? "tenant" : roleParam);
  const effectiveMgr = resolvedInvite?.contact_name || resolvedInvite?.tenant_name || mgrParam;
  const effectiveProp = resolvedInvite?.property_name || propParam;
  const effectiveOwner = resolvedInvite?.owner_name || ownerParam || "Commercial Asset Owner";
  const effectiveEmail = resolvedInvite?.email || emailParam;
  const effectiveTenant = resolvedInvite?.tenant_name || tenantParam;
  const effectiveOccupantId = resolvedInvite?.occupant_id || occupantIdParam;
  const isTenant = effectiveRole === "tenant" || effectiveRole === "occupant";

  // Initial property details resolution with local storage fallbacks
  const [propertyDetails, setPropertyDetails] = useState<{
    name: string;
    location: string;
    totalArea: number;
    occupancyPct: number;
    monthlyRevenue: number;
    tenants: Array<{ name: string; space: string; monthlyRent: number; term: string; status: string }>;
  }>(() => {
    let name = propParam && propParam !== "Commercial Centre" ? propParam : "";
    let totalArea = Number(areaParam) > 0 ? Number(areaParam) : 0;
    let location = "";

    if (typeof window !== "undefined") {
      const act = localStorage.getItem("officex_active_property");
      if (act && act !== "Commercial Centre" && !name) name = act;
      try {
        const snap = JSON.parse(localStorage.getItem("officex_onboarded_property_details") || "{}");
        if (snap?.propertyName && (!name || name === "Commercial Centre")) name = snap.propertyName;
        if (snap?.areaSqft && totalArea === 0 && Number(snap.areaSqft) > 0) totalArea = Number(snap.areaSqft);
        if (snap?.city || snap?.state) location = `${snap.city || ""}${snap.state ? `, ${snap.state}` : ""}`;
      } catch {}
      const portSqft = Number(localStorage.getItem("officex_total_portfolio_sqft"));
      if (portSqft > 0 && totalArea === 0) totalArea = portSqft;
    }

    return {
      name: name || propParam || "",
      location,
      totalArea: totalArea > 0 ? totalArea : 0,
      occupancyPct: 0,
      monthlyRevenue: 0,
      tenants: [],
    };
  });

  useEffect(() => {
    if (isOpaqueTenantToken) {
      setTokenError(null);
      fetch(`/api/invite/resolve?token=${encodeURIComponent(tokenParam)}`)
        .then(async (r) => {
          const json = await r.json().catch(() => null);
          if (!r.ok || !json?.success || !json.invite) {
            setTokenError(json?.error || "Invalid or expired invitation link.");
            setOwnerSubscribed(true);
            return;
          }
          const inv = json.invite;
          setResolvedInvite(inv);
          setManagerName(inv.contact_name || inv.tenant_name || "");
          setManagerEmail(inv.email || "");
          setAlreadyHasPassword(Boolean(inv.has_password));
          setInviteGoogleOnly(Boolean(inv.is_google_account && !inv.has_password));
          setOwnerSubscribed(Boolean(inv.owner_subscribed));
          setHasActiveContract(Boolean(inv.has_active_contract));
          setPropertyDetails({
            name: inv.property_name || "",
            location: inv.property_location || "",
            totalArea: Number(inv.area_sqft || 0),
            occupancyPct: inv.has_active_contract ? 100 : 0,
            monthlyRevenue: Number(inv.monthly_rent_inr || 0),
            tenants: [],
          });
          if (inv.occupant_id && typeof window !== "undefined") {
            localStorage.setItem("officex_tenant_occupant_id", inv.occupant_id);
            if (inv.tenant_name) {
              localStorage.setItem("officex_tenant_name", inv.tenant_name);
            }
          }

          // Complete activation automatically if returning from Google OAuth on /invite
          try {
            const { data: { session } } = await supabase.auth.getSession();
            const oauthEmail = session?.user?.email?.trim().toLowerCase() || "";
            const invEmail = (inv.email || "").trim().toLowerCase();
            if (session?.access_token && oauthEmail && (!invEmail || oauthEmail === invEmail) && inv.owner_subscribed) {
              setIsAccepting(true);
              const actRes = await fetch("/api/invite/activate", {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Authorization: `Bearer ${session.access_token}`,
                },
                body: JSON.stringify({
                  token: tokenParam,
                  role: "tenant",
                  authMode: "google_oauth",
                  email: oauthEmail,
                  name: inv.contact_name || inv.tenant_name || session.user.user_metadata?.full_name || "",
                  propertyName: inv.property_name || "",
                  occupant_id: inv.occupant_id,
                }),
              });
              const actJson = await actRes.json().catch(() => null);
              if (actRes.ok && actJson?.success) {
                finalizeClientInviteStorage(actJson, inv.tenant_name || "", oauthEmail, inv.property_name || "");
                router.push(actJson.redirect_url || `/portal?occupant_id=${encodeURIComponent(inv.occupant_id)}`);
                return;
              } else {
                setIsAccepting(false);
              }
            }
          } catch {
            setIsAccepting(false);
          }
        })
        .catch(() => {
          setTokenError("Unable to verify invitation link. Please request a fresh link.");
          setOwnerSubscribed(true);
        });
      return;
    }

    if (mgrParam) setManagerName(mgrParam);
    if (emailParam) setManagerEmail(emailParam);

    // Strictly check if property owner has an active subscription.
    // RR-51: Signed delegation/team invite tokens (inv_v1.*) issued by an org owner must work in fresh/incognito browsers
    // where localStorage is empty (the server verifies the signed HMAC token on activation).
    const isSignedDelegationInvite = tokenParam.startsWith("inv_v1.");
    const ownerSubParam = searchParams.get("owner_sub");
    if (ownerSubParam === "0" || ownerSubParam === "false") {
      setOwnerSubscribed(false);
    } else if (ownerSubParam === "1" || ownerSubParam === "true" || isSignedDelegationInvite) {
      setOwnerSubscribed(true);
    } else if (typeof window !== "undefined") {
      const sub = localStorage.getItem("officex_subscription");
      const subStatus = localStorage.getItem("officex_subscription_status");
      const ownerSub = localStorage.getItem("officex_owner_subscribed");
      const rentrollSub = localStorage.getItem("officex_rentroll_subscribed");
      const isSub = sub === "active" || subStatus === "active" || ownerSub === "true" || rentrollSub === "true";
      setOwnerSubscribed(isSub);
    } else {
      setOwnerSubscribed(false);
    }

    const hasActiveSession =
      typeof window !== "undefined" &&
      (document.cookie.includes("officex_session_active=1") ||
        localStorage.getItem("officex_session_active") === "1" ||
        sessionStorage.getItem("officex_session_active") === "1");

    if (!hasActiveSession) return;

    const authHeaders = typeof window !== "undefined" ? getClientAuthHeaders() : {};

    // Fetch live portfolio data from DB with auth context (only when signed in)
    Promise.all([
      fetch("/api/rent-roll/properties", { headers: authHeaders }).then((r) => r.json()).catch(() => null),
      fetch("/api/contracts", { headers: authHeaders }).then((r) => r.json()).catch(() => null),
      fetch("/api/rent-roll/tenants", { headers: authHeaders }).then((r) => r.json()).catch(() => null),
      fetch("/api/spaces", { headers: authHeaders }).then((r) => r.json()).catch(() => null),
      fetch("/api/rent-roll/register?view=current", { headers: authHeaders }).then((r) => r.json()).catch(() => null),
    ]).then(([propData, contractData, tenantsData, spacesData, registerData]) => {
      const props = propData?.data || [];
      const contracts = contractData?.data || [];
      const tenantsList = tenantsData?.data || [];
      const spacesList = spacesData?.data || [];
      const regRows = registerData?.rows || [];

      let effName = propParam && propParam !== "Commercial Centre" ? propParam : "";
      let effArea = Number(areaParam) > 0 ? Number(areaParam) : 0;
      let effLocation = "";

      // Match property from API strictly — NEVER fall back to unrelated props[0]
      const foundProp = (effName || propIdParam)
        ? props.find((p: any) =>
            (propIdParam && p.id === propIdParam) ||
            (effName && p.property_name?.toLowerCase().trim() === effName.toLowerCase().trim()) ||
            (effName && p.property_name?.toLowerCase().includes(effName.toLowerCase().trim()))
          )
        : null;

      if (foundProp) {
        effName = foundProp.property_name || effName;
        if (effArea === 0) {
          effArea = parseFloat(foundProp.total_leasable_area_sqft || 0) || 0;
        }
        if (foundProp.city || foundProp.state) {
          effLocation = `${foundProp.city || ""}${foundProp.state ? `, ${foundProp.state}` : ""}`;
        }
      }

      // Check client storage fallbacks if API returned empty
      if (typeof window !== "undefined") {
        if (!effName || effName === "Commercial Centre") {
          const act = localStorage.getItem("officex_active_property");
          if (act && act !== "Commercial Centre") effName = act;
          else {
            try {
              const snap = JSON.parse(localStorage.getItem("officex_onboarded_property_details") || "{}");
              if (snap?.propertyName) effName = snap.propertyName;
              if (snap?.areaSqft && effArea === 0) effArea = parseFloat(snap.areaSqft) || 0;
              if (snap?.city || snap?.state) effLocation = `${snap.city || ""}${snap.state ? `, ${snap.state}` : ""}`;
            } catch {}
          }
        }
        if (effArea === 0) {
          const storedSqft = Number(localStorage.getItem("officex_total_portfolio_sqft"));
          if (storedSqft > 0) effArea = storedSqft;
        }
      }

      if (effArea === 0 && spacesList.length > 0 && foundProp) {
        effArea = spacesList
          .filter((s: any) => s.property_id === foundProp.id)
          .reduce((acc: number, s: any) => acc + (parseFloat(s.chargeable_area_sqft || s.area_sqft || 0) || 0), 0);
      }

      if (!effName) {
        effName = propParam || "";
      }

      // Resolve tenants strictly for this invited property — NEVER leak other tenants!
      let matchedTenants: any[] = [];
      if (foundProp || effName) {
        matchedTenants = contracts
          .filter((c: any) =>
            foundProp
              ? (c.property_id === foundProp.id || c.property_name?.toLowerCase() === foundProp.property_name?.toLowerCase())
              : (effName && c.property_name?.toLowerCase().includes(effName.toLowerCase()))
          )
          .map((c: any) => ({
            name: c.occupant_name || c.tenant_name || "Tenant",
            space: c.space_name ? `${c.space_name} (${c.space_code || "Unit"})` : "Demarcated Space",
            monthlyRent: Number(c.base_rent_rate || 0),
            term: c.end_date ? `Lease to ${new Date(c.end_date).toLocaleDateString("en-IN")}` : "Active Term",
            status: c.contract_status === "active" ? "Active" : (c.contract_status || "Active"),
          }));

        if (matchedTenants.length === 0 && tenantsList.length > 0) {
          matchedTenants = tenantsList
            .filter((t: any) =>
              foundProp
                ? (t.property_id === foundProp.id || t.property_name?.toLowerCase() === foundProp.property_name?.toLowerCase())
                : (effName && t.property_name?.toLowerCase().includes(effName.toLowerCase()))
            )
            .map((t: any) => ({
              name: t.tenant_name || t.trade_name || "Tenant",
              space: t.unit_number || "Demarcated Space",
              monthlyRent: Number(t.base_rent_rate || t.gross_monthly_rent || 0),
              term: t.end_date ? `Lease to ${new Date(t.end_date).toLocaleDateString("en-IN")}` : "Active Term",
              status: t.lease_status || "Active",
            }));
        }
      }

      // If tenant invite and tenant found in tenantsList, save occupant ID into localStorage for portal
      const q = (mgrParam || "").toLowerCase().trim();
      const em = (emailParam || "").toLowerCase().trim();
      const tent = (tenantParam || "").toLowerCase().trim();

      const tenantMatch = tenantsList.find((t: any) => {
        return (
          (em && (t.email?.toLowerCase() === em || t.primary_email?.toLowerCase() === em)) ||
          (tent && (t.tenant_name?.toLowerCase().includes(tent) || t.trade_name?.toLowerCase().includes(tent))) ||
          (q && (
            t.tenant_name?.toLowerCase().includes(q) ||
            t.occupant_name?.toLowerCase().includes(q) ||
            t.trade_name?.toLowerCase().includes(q) ||
            t.signatory_name?.toLowerCase().includes(q) ||
            t.contact_name?.toLowerCase().includes(q) ||
            t.alt_contact_name?.toLowerCase().includes(q) ||
            q.includes(t.tenant_name?.toLowerCase() || "___") ||
            q.includes(t.occupant_name?.toLowerCase() || "___")
          )) ||
          (foundProp && t.property_id === foundProp.id)
        );
      });

      if (occupantIdParam && typeof window !== "undefined") {
        localStorage.setItem("officex_tenant_occupant_id", occupantIdParam);
        localStorage.setItem("officex_tenant_name", mgrParam || tenantParam || "Corporate Occupant");
      } else if (tenantMatch && typeof window !== "undefined") {
        localStorage.setItem("officex_tenant_occupant_id", tenantMatch.id);
        if (tenantMatch.tenant_name) localStorage.setItem("officex_tenant_name", tenantMatch.tenant_name);
      }

      // Check if this corporate occupant has an executed contract saved in the database
      const tenantHasContract = contracts.some((c: any) => {
        const isTargetProp = foundProp
          ? (c.property_id === foundProp.id || c.property_name?.toLowerCase() === foundProp.property_name?.toLowerCase())
          : (effName ? c.property_name?.toLowerCase().includes(effName.toLowerCase()) : true);

        const isTargetOccupant =
          (tenantMatch && c.occupant_id === tenantMatch.id) ||
          (tenantMatch && c.occupant_name?.toLowerCase() === tenantMatch.tenant_name?.toLowerCase()) ||
          (mgrParam && (c.occupant_name?.toLowerCase().includes(mgrParam.toLowerCase()) || mgrParam.toLowerCase().includes(c.occupant_name?.toLowerCase()))) ||
          (tenantParam && (c.occupant_name?.toLowerCase().includes(tenantParam.toLowerCase()) || tenantParam.toLowerCase().includes(c.occupant_name?.toLowerCase()))) ||
          Boolean(isTargetProp);

        return isTargetProp && isTargetOccupant && (c.contract_status === "active" || c.approval_status === "approved" || Number(c.base_rent_rate || c.monthly_rent || 0) > 0);
      });
      const isOccupantActive = isTenant ? true : (tenantHasContract || contracts.length > 0);
      setHasActiveContract(isOccupantActive);

      setPropertyDetails({
        name: effName,
        location: effLocation,
        totalArea: effArea,
        occupancyPct: matchedTenants.length > 0 ? 100 : (isTenant ? 100 : 0),
        monthlyRevenue: matchedTenants.reduce((s: number, t: any) => s + t.monthlyRent, 0),
        tenants: matchedTenants,
      });
    });
  }, [tokenParam, mgrParam, emailParam, propParam]);

  const getRoleDisplayName = (r: string) => {
    if (r === "tenant" || r === "occupant") return "Commercial Tenant / Corporate Occupant";
    if (r === "pm_company" || r === "pm_agency") return "PM Company (Property Management Company)";
    if (r === "fm_company" || r === "fm_operator") return "FM Company (Facilities Management Company)";
    if (r === "msp") return "MSP (Managed Service Provider)";
    if (r === "org_admin") return "Another User (Role: Org Admin)";
    if (r === "property_manager") return "Another User (Role: Property Manager)";
    if (r === "user_pm_or_admin") return "Another User (Role: Property Manager or Org Admin)";
    if (r === "auditor") return "Auditor (Read-Only Access)";
    if (r === "finance_maker") return "Finance Maker";
    if (r === "finance_checker") return "Finance Checker";
    if (r === "finance_controller") return "Finance Controller";
    if (r === "finance_manager" || r === "finance") return "Finance Manager";
    if (r === "approver") return "Approver";
    if (r === "leasing_manager") return "Leasing Manager";
    if (r === "facility_manager") return "Facility Manager";
    if (r === "asset_manager") return "Asset Manager";
    return "Property Manager / Operations Lead";
  };

  const finalizeClientInviteStorage = (
    actJson: any,
    displayNameInput: string,
    displayEmailInput: string,
    propInput: string
  ) => {
    if (typeof window === "undefined") return;
    const displayName = actJson?.user?.name || displayNameInput;
    const displayEmail = actJson?.user?.email || displayEmailInput;
    const propToAssign = actJson?.delegated_property_name || propInput || propertyDetails.name || effectiveProp;
    const occId = actJson?.occupant_id || effectiveOccupantId || "";
    const resolvedRoleKey = isTenant
      ? "tenant"
      : normalizeRoleKey(actJson?.role_key || actJson?.user?.role_key || effectiveRole);
    const homeDashboard = getRoleHomeDashboard(resolvedRoleKey);

    localStorage.setItem("officex_subscription", "active");
    sessionStorage.setItem("officex_subscription", "active");
    document.cookie = "officex_subscription=active; path=/; max-age=2592000; SameSite=Lax";

    // Security: NEVER write a third-party Owner's org_id into the invited user's client storage/cookies.
    // All backend authorization must be resolved server-side from verified user email + property_delegations.
    localStorage.removeItem("officex_org_id");
    sessionStorage.removeItem("officex_org_id");
    document.cookie = "officex_org_id=; path=/; expires=Thu, 01 Jan 1970 00:00:01 GMT; SameSite=Lax";
    localStorage.removeItem("officex_admin");
    sessionStorage.removeItem("officex_admin");
    document.cookie = "officex_admin=; path=/; expires=Thu, 01 Jan 1970 00:00:01 GMT; SameSite=Lax";
    localStorage.removeItem("officex_role");
    localStorage.removeItem("officex_user_properties");

    localStorage.setItem("officex_user_name", displayName);
    sessionStorage.setItem("officex_user_name", displayName);
    document.cookie = `officex_user_name=${encodeURIComponent(displayName)}; path=/; max-age=604800; SameSite=Lax`;

    localStorage.setItem("officex_user_email", displayEmail);
    sessionStorage.setItem("officex_user_email", displayEmail);
    document.cookie = `officex_user_email=${encodeURIComponent(displayEmail)}; path=/; max-age=604800; SameSite=Lax`;

    const roleKey = resolvedRoleKey;

    localStorage.setItem("officex_active_portal", roleKey);
    sessionStorage.setItem("officex_active_portal", roleKey);
    localStorage.setItem("officex_dashboard", homeDashboard);
    sessionStorage.setItem("officex_dashboard", homeDashboard);
    document.cookie = `officex_dashboard=${encodeURIComponent(homeDashboard)}; path=/; max-age=604800; SameSite=Lax`;

    if (isTenant && occId) {
      localStorage.setItem("officex_tenant_name", effectiveTenant || displayName);
      sessionStorage.setItem("officex_tenant_name", effectiveTenant || displayName);
      localStorage.setItem("officex_tenant_occupant_id", occId);
      sessionStorage.setItem("officex_tenant_occupant_id", occId);
      document.cookie = `officex_tenant_occupant_id=${encodeURIComponent(occId)}; path=/; max-age=604800; SameSite=Lax`;
    }

    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const candidatePropId =
      (propIdParam && uuidRe.test(propIdParam) ? propIdParam : "") ||
      (resolvedInvite?.property_id && uuidRe.test(String(resolvedInvite.property_id)) ? String(resolvedInvite.property_id) : "") ||
      (actJson?.delegated_properties?.[0]?.propertyId && uuidRe.test(String(actJson.delegated_properties[0].propertyId))
        ? String(actJson.delegated_properties[0].propertyId)
        : "");

    localStorage.setItem("officex_company_name", effectiveOwner);
    localStorage.setItem("officex_brand_name", effectiveOwner);
    localStorage.setItem("officex_active_property", propToAssign);
    localStorage.setItem("officex_selected_property", candidatePropId || "all");
    localStorage.setItem("officex_selected_property_name", candidatePropId ? propToAssign : "All Properties");

    if (!isTenant) {
      localStorage.setItem("officex_has_manager", "true");
      localStorage.setItem("officex_manager_name", displayName);
      localStorage.setItem("officex_manager_email", displayEmail);
      localStorage.setItem("officex_manager_dashboard_activated", "true");
      localStorage.setItem("officex_manager_status", "activated");

      try {
        const currentAssigns = JSON.parse(localStorage.getItem("officex_property_assignments") || "{}");
        const existing = currentAssigns[propToAssign] || {};
        currentAssigns[propToAssign] = {
          ...existing,
          name: displayName,
          email: displayEmail,
          type: effectiveRole,
          scope: existing.scope || "whole_property",
          managedTenantNames: existing.managedTenantNames || "all",
          managedFloors: existing.managedFloors || "all",
        };
        localStorage.setItem("officex_property_assignments", JSON.stringify(currentAssigns));
      } catch {}
    }

    localStorage.setItem("officex_session_active", "1");
    document.cookie = "officex_session_active=1; path=/; max-age=604800; SameSite=Lax";
  };

  const handleGoogleInviteActivate = async () => {
    if (ownerSubscribed === false) return;
    setActivationError(null);
    setIsAccepting(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const targetEmail = (managerEmail || effectiveEmail || "").trim().toLowerCase();
      if (session?.access_token && session.user?.email?.toLowerCase() === targetEmail) {
        const res = await fetch("/api/invite/activate", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            token: tokenParam,
            role: effectiveRole,
            authMode: "google_oauth",
            email: targetEmail,
            name: managerName.trim() || effectiveMgr,
            propertyName: propertyDetails.name || effectiveProp,
            occupant_id: effectiveOccupantId,
          }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.success) {
          setActivationError(json?.error || "Google account verification failed.");
          setIsAccepting(false);
          return;
        }
        finalizeClientInviteStorage(json, managerName, targetEmail, propertyDetails.name || effectiveProp);
        router.push(json.redirect_url || (isTenant ? `/portal?occupant_id=${encodeURIComponent(json.occupant_id || effectiveOccupantId)}` : "/dashboard/pm"));
        return;
      }

      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: typeof window !== "undefined" ? window.location.href : undefined,
        },
      });
      if (error || !data?.url) {
        setActivationError(error?.message || "Unable to connect to Google authentication.");
        setIsAccepting(false);
        return;
      }
      window.location.href = data.url;
    } catch (e: any) {
      setActivationError(e?.message || "Google authentication failed.");
      setIsAccepting(false);
    }
  };

  const handleAcceptInvite = async () => {
    if (ownerSubscribed === false) {
      alert("This invitation cannot be opened or accepted because the property owner has not yet subscribed to OfficeX Rent Roll. Both third-party property management assignment and corporate tenant portal links require an active property owner subscription.");
      return;
    }

    setActivationError(null);

    const displayName = managerName.trim() || effectiveMgr || (isTenant ? "Authorized Tenant Representative" : "Designated Property Manager");
    const displayEmail = (managerEmail.trim() || effectiveEmail || "").toLowerCase();
    const propToAssign = propertyDetails.name || effectiveProp;

    if (!displayEmail || !displayEmail.includes("@") || displayEmail === "tenant-portal@occupant.local") {
      setActivationError("Please enter a valid work or personal email address so you can sign in anytime.");
      return;
    }

    if (!invitePassword) {
      setActivationError(alreadyHasPassword
        ? "Please enter your existing OfficeX password to link this portal."
        : "Please create a password to protect your account for future sign-ins.");
      return;
    }

    if (!alreadyHasPassword) {
      if (invitePassword.length < 8 || !/[A-Z]/.test(invitePassword) || !/[a-z]/.test(invitePassword) || !/[0-9]/.test(invitePassword)) {
        setActivationError("Password must be at least 8 characters and include uppercase, lowercase, and a number.");
        return;
      }
      if (invitePassword !== inviteConfirmPassword) {
        setActivationError("Passwords do not match. Please confirm your password.");
        return;
      }
    }

    setIsAccepting(true);

    try {
      const res = await fetch("/api/invite/activate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: tokenParam,
          role: effectiveRole,
          authMode: alreadyHasPassword ? "verify_existing_password" : "create_password",
          password: invitePassword,
          name: displayName,
          email: displayEmail,
          propertyName: propToAssign,
          occupant_id: effectiveOccupantId,
        }),
      });

      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        if (json?.requires_existing_password) {
          setAlreadyHasPassword(true);
        }
        setActivationError(json?.error || "Could not activate your account. Please check your details and try again.");
        setIsAccepting(false);
        return;
      }

      finalizeClientInviteStorage(json, displayName, displayEmail, propToAssign);

      if (isTenant) {
        const occId = json.occupant_id || effectiveOccupantId || (typeof window !== "undefined" ? localStorage.getItem("officex_tenant_occupant_id") || "" : "");
        router.push(json.redirect_url || `/portal?occupant_id=${encodeURIComponent(occId)}&prop=${encodeURIComponent(propToAssign)}`);
      } else {
        const storedAssigns = JSON.parse(localStorage.getItem("officex_property_assignments") || "{}");
        const aObj = storedAssigns[propToAssign] || {};
        const scopeParam = aObj.scope || "whole_property";
        const tenantsParam = Array.isArray(aObj.managedTenantNames) ? aObj.managedTenantNames.join(",") : "";
        const floorsParam = Array.isArray(aObj.managedFloors) ? aObj.managedFloors.join(",") : "";
        const rk = normalizeRoleKey(json?.role_key || json?.user?.role_key || effectiveRole);
        if (rk === "property_manager") {
          router.push(`/dashboard/pm?role=${encodeURIComponent(effectiveRole)}&mgr=${encodeURIComponent(displayName)}&prop=${encodeURIComponent(propToAssign)}&scope=${encodeURIComponent(scopeParam)}&tenants=${encodeURIComponent(tenantsParam)}&floors=${encodeURIComponent(floorsParam)}`);
        } else {
          router.push(json.redirect_url || getRoleHomeDashboard(rk));
        }
      }
    } catch (err: any) {
      setActivationError(err?.message || "Connection error during activation. Please retry.");
      setIsAccepting(false);
    }
  };

  // 1. Subscription Verification Loading State
  if (ownerSubscribed === null) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-4">
        <div className="bg-white rounded-3xl p-8 max-w-md w-full text-center space-y-4 shadow-2xl border border-slate-200">
          <Loader2 className="w-9 h-9 animate-spin text-[#0F8B7D] mx-auto" />
          <h3 className="text-sm font-black text-slate-900">Verifying Subscription &amp; Credentials...</h3>
          <p className="text-xs text-slate-500">Checking property owner subscription status and institutional access controls.</p>
        </div>
      </div>
    );
  }

  // 0. Invalid or tampered opaque token state
  if (tokenError) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-4 sm:p-6 font-sans text-slate-900">
        <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl border border-rose-200 p-7 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center mx-auto">
            <Lock size={26} />
          </div>
          <h2 className="text-lg font-black text-slate-900">Invalid or Expired Invitation</h2>
          <p className="text-xs text-slate-600 leading-relaxed">{tokenError}</p>
          <Link
            href="/"
            className="w-full py-3 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white font-bold text-xs uppercase tracking-wider transition block"
          >
            Return to OfficeX Homepage
          </Link>
        </div>
      </div>
    );
  }

  // 2. Subscription Inactive: Neither third-party manager/company nor tenant links can open without subscription
  if (ownerSubscribed === false) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-4 sm:p-6 font-sans text-slate-900">
        <div className="w-full max-w-lg bg-white rounded-3xl shadow-2xl border border-amber-300 relative overflow-hidden animate-in fade-in zoom-in-95 duration-200">
          {/* Top Warning Ribbon */}
          <div className="h-2 bg-gradient-to-r from-amber-500 via-rose-500 to-amber-600" />

          <div className="p-6 sm:p-8 space-y-6">
            {/* Brand Header */}
            <div className="flex items-center justify-between pb-4 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <Image src="/logo-removebg-preview.png" alt="OfficeX" width={38} height={38} className="object-contain" />
                <div>
                  <h1 className="text-base font-black text-slate-900 leading-tight">OfficeX Workspace</h1>
                  <p className="text-[11px] text-slate-500 font-semibold">Institutional Access Verification</p>
                </div>
              </div>
              <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-rose-800 bg-rose-50 border border-rose-200 px-2.5 py-1 rounded-full">
                <Lock size={12} className="text-rose-600" />
                Access Inactive
              </span>
            </div>

            {/* Locked State Core Card */}
            <div className="bg-gradient-to-br from-amber-50 via-rose-50/40 to-slate-50 rounded-2xl p-6 border border-amber-300 text-center space-y-3.5">
              <div className="w-16 h-16 rounded-2xl bg-amber-100 border border-amber-300 text-amber-800 flex items-center justify-center mx-auto shadow-inner">
                <Lock size={30} className="text-amber-800" />
              </div>

              <div className="inline-block px-3 py-1 rounded-full bg-amber-200/80 border border-amber-300 text-amber-950 text-[11px] font-black uppercase tracking-wider">
                Link Available Only If Subscribed
              </div>

              <h2 className="text-xl font-black text-slate-900">
                {isTenant ? "Tenant Portal Link Inactive" : "Management Link Inactive"}
              </h2>

              <p className="text-xs text-slate-600 leading-relaxed max-w-md mx-auto">
                This invitation link for <strong className="text-slate-900">{propertyDetails.name || effectiveProp || "Commercial Property"}</strong> cannot be opened because the property owner (<strong className="text-slate-900">{effectiveOwner}</strong>) does not have an active OfficeX Rent Roll subscription.
              </p>

              <div className="p-3.5 bg-white/90 rounded-xl border border-amber-200/90 text-[11px] text-slate-600 text-left space-y-2 shadow-2xs">
                <div className="flex justify-between">
                  <span className="font-semibold text-slate-500">Invitation Role:</span>
                  <span className="font-bold text-slate-900">{getRoleDisplayName(effectiveRole)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="font-semibold text-slate-500">Commercial Asset:</span>
                  <span className="font-bold text-slate-900">{propertyDetails.name || effectiveProp}</span>
                </div>
                <div className="flex justify-between">
                  <span className="font-semibold text-slate-500">Property Owner / SPV:</span>
                  <span className="font-bold text-slate-900">{effectiveOwner}</span>
                </div>
                <div className="flex justify-between items-center pt-1.5 border-t border-slate-100">
                  <span className="font-semibold text-slate-500">Access Status:</span>
                  <span className="font-black text-rose-700 bg-rose-50 px-2.5 py-0.5 rounded border border-rose-200">
                    Locked · Subscription Required
                  </span>
                </div>
              </div>

              <p className="text-[11px] text-amber-900 font-medium bg-amber-100/70 p-2.5 rounded-xl border border-amber-200 text-left">
                ℹ Institutional Rule: Third-party property management assignment links and corporate tenant portal links cannot be opened until the commercial property owner activates an active Rent Roll subscription.
              </p>
            </div>

            {/* Action CTAs */}
            <div className="space-y-2.5">
              <Link
                href="/operate/rent-roll/pricing"
                className="w-full py-3.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7367] text-white font-black text-xs uppercase tracking-wider shadow-lg hover:shadow-xl transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                <Sparkles size={14} />
                <span>Property Owner: Subscribe to Activate Links</span>
              </Link>

              <Link
                href="/"
                className="w-full py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs uppercase tracking-wider transition text-center block"
              >
                Return to OfficeX Homepage
              </Link>
            </div>

            <p className="text-[11px] text-center text-slate-400 font-medium">
              Are you an assigned manager or tenant? Contact your property owner to activate their subscription so this link can open.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-4 sm:p-6 font-sans text-slate-900">
      <div className="w-full max-w-xl bg-white rounded-3xl shadow-2xl border border-slate-200 relative overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        {/* Top Gradient Ribbon */}
        <div className="h-2 bg-gradient-to-r from-[#0F8B7D] via-teal-400 to-[#071324]" />

        <div className="p-6 sm:p-8 space-y-6">
          {/* Brand Header */}
          <div className="flex items-center justify-between pb-5 border-b border-slate-100">
            <div className="flex items-center gap-3">
              <Image src="/logo-removebg-preview.png" alt="OfficeX" width={38} height={38} className="object-contain" />
              <div>
                <h1 className="text-base font-black text-slate-900 leading-tight">OfficeX Workspace</h1>
                <p className="text-[11px] text-slate-500 font-semibold">Institutional Property Management Portal</p>
              </div>
            </div>
            <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-teal-800 bg-teal-50 border border-teal-200 px-2.5 py-1 rounded-full">
              <ShieldCheck size={12} className="text-[#0F8B7D]" />
              Verified Invitation
            </span>
          </div>

          {/* Invitation Banner Card */}
          <div className="bg-gradient-to-br from-teal-50/80 via-emerald-50/50 to-slate-50 rounded-2xl p-5 border border-teal-200/90 space-y-3">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#0F8B7D] text-white flex items-center justify-center shrink-0 shadow-md">
                <Building2 size={20} />
              </div>
              <div>
                <div className="text-[11px] font-bold text-teal-700 uppercase tracking-wider">
                  {isTenant ? "Tenant Workspace Invitation" : "Delegation Request"}
                </div>
                <h2 className="text-lg font-black text-slate-900">
                  {isTenant
                    ? (effectiveProp ? `Leased Unit at ${effectiveProp}` : "Corporate Tenant Workspace Portal")
                    : (effectiveProp ? `Manage ${effectiveProp}` : "Commercial Property Management Invitation")}
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Invited by <strong className="text-slate-900">{effectiveOwner}</strong> {isTenant ? "to access your corporate tenant portal." : "to assume operational property management oversight."}
                </p>
              </div>
            </div>

            {/* Role Breakdown Badge */}
            <div className="pt-2 border-t border-teal-200/60 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-600">Assigned Portal Role:</span>
              <span className="font-extrabold text-[#0F8B7D] bg-white px-2.5 py-1 rounded-lg border border-teal-200 shadow-2xs">
                {getRoleDisplayName(effectiveRole)}
              </span>
            </div>
          </div>

          {/* Assigned Company, Property & Tenant Details Card */}
          <div className="bg-slate-50/90 rounded-2xl p-4.5 border border-slate-200/90 space-y-3.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                <span className="text-[11px] font-black uppercase tracking-wider text-slate-700">
                  Assigned Commercial Portfolio
                </span>
              </div>
              <span className="text-[10px] font-bold text-teal-800 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded-md">
                {effectiveOwner}
              </span>
            </div>

            {/* Property Overview */}
            <div className="p-3 bg-white rounded-xl border border-slate-200 shadow-2xs flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-teal-50 border border-teal-200 text-teal-800 flex items-center justify-center shrink-0">
                  <Building2 size={18} />
                </div>
                <div>
                  <h3 className="text-xs font-black text-slate-900">{propertyDetails.name || effectiveProp || "Commercial Asset"}</h3>
                  {propertyDetails.location ? (
                    <p className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5">
                      <MapPin size={11} className="text-slate-400" />
                      {propertyDetails.location}
                    </p>
                  ) : null}
                </div>
              </div>
              <div className="text-right">
                <div className="text-xs font-bold text-slate-900">
                  {propertyDetails.totalArea > 0 ? `${propertyDetails.totalArea.toLocaleString("en-IN")} sqft` : "—"}
                </div>
                <div className="text-[10px] font-bold text-emerald-600">
                  {propertyDetails.occupancyPct}% Leased
                </div>
              </div>
            </div>

            {/* Active Tenants or Demised Premises Section */}
            {isTenant ? (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-[11px] font-bold text-slate-500">
                  <span className="flex items-center gap-1.5 text-teal-900 font-extrabold">
                    <ShieldCheck size={14} className="text-[#0F8B7D]" />
                    Corporate Demised Premises Allocation
                  </span>
                  <span className={hasActiveContract ? "text-emerald-700 font-bold bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200 text-[10px]" : "text-amber-800 font-bold bg-amber-50 px-2 py-0.5 rounded border border-amber-200 text-[10px]"}>
                    {hasActiveContract ? "Active Commercial Lease" : "Pre-Lease Onboarding (Contract Pending)"}
                  </span>
                </div>

                <div className="p-3.5 bg-gradient-to-br from-teal-50/70 via-emerald-50/40 to-slate-50 rounded-xl border border-teal-200/90 space-y-2.5 shadow-2xs">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-xs font-black text-slate-900 flex flex-wrap items-center gap-1.5">
                        <span>Corporate Occupant:</span>
                        <span className="text-[#0F8B7D] font-extrabold uppercase">
                          {effectiveTenant || (managerName && managerName.toLowerCase() !== "tenant" ? managerName : null) || effectiveMgr || "Corporate Occupant"}
                        </span>
                        {effectiveTenant && managerName && effectiveTenant.toLowerCase() !== managerName.toLowerCase() && (
                          <span className="text-[10px] text-slate-500 font-medium">({managerName})</span>
                        )}
                      </div>
                      <div className="text-[10px] text-slate-500 mt-0.5">
                        {hasActiveContract ? (
                          <>Institutional Lease at <strong className="text-slate-800">{propertyDetails.name}</strong></>
                        ) : (
                          <>Enrolled Occupant at <strong className="text-slate-800">{propertyDetails.name}</strong> (Lease Contract in Preparation)</>
                        )}
                      </div>
                    </div>
                    <span className={hasActiveContract ? "text-[10px] font-black text-emerald-800 bg-emerald-100/90 border border-emerald-300 px-2.5 py-0.5 rounded-full" : "text-[10px] font-black text-amber-800 bg-amber-100/90 border border-amber-300 px-2.5 py-0.5 rounded-full"}>
                      {hasActiveContract ? "Verified & Active" : "Contract in Preparation"}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs pt-2 border-t border-teal-100">
                    <div className="bg-white p-2.5 rounded-lg border border-slate-200/80">
                      <span className="text-[9.5px] text-slate-400 font-bold uppercase block">Demised Area</span>
                      <span className="font-mono font-bold text-slate-800 text-xs">
                        {propertyDetails.totalArea > 0 ? `${propertyDetails.totalArea.toLocaleString("en-IN")} sq.ft.` : "—"}
                      </span>
                    </div>
                    <div className="bg-white p-2.5 rounded-lg border border-slate-200/80">
                      <span className="text-[9.5px] text-slate-400 font-bold uppercase block">Occupancy Status</span>
                      <span className={`font-bold text-xs flex items-center gap-1 ${hasActiveContract ? "text-emerald-700" : "text-amber-700"}`}>
                        <CheckCircle2 size={12} className={hasActiveContract ? "text-emerald-600" : "text-amber-600"} />
                        {hasActiveContract ? "100% Leased" : "Pending Lease Contract"}
                      </span>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-teal-100/70 text-[11px] text-slate-600 flex items-center justify-between">
                    <span className="text-slate-500 font-medium">Tenant Portal Access:</span>
                    <span className="font-bold text-[#0F8B7D]">GST Invoices · Rent Ledger · Facility Tickets</span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px] font-bold text-slate-500">
                  <span className="flex items-center gap-1.5">
                    <Users size={12} className="text-slate-400" />
                    Active Commercial Tenants ({propertyDetails.tenants.length})
                  </span>
                  <span className="text-slate-400 font-normal">Monthly Contracted Rent</span>
                </div>

                <div className="space-y-1.5">
                  {propertyDetails.tenants.length === 0 ? (
                    propertyDetails.totalArea > 0 ? (
                      <div className="p-3.5 bg-teal-50/70 border border-teal-200/80 rounded-xl text-center space-y-1">
                        <p className="text-xs font-bold text-teal-950">Asset Operational ({propertyDetails.totalArea.toLocaleString("en-IN")} Sq.Ft)</p>
                        <p className="text-[11px] text-teal-700">
                          This commercial asset is fully registered. Upon accepting, your console will be activated to manage rent roll, operations, and leases.
                        </p>
                      </div>
                    ) : (
                      <div className="p-3 bg-amber-50/80 border border-amber-200/80 rounded-xl text-center">
                        <p className="text-xs font-bold text-amber-900">Commercial Asset Setup Active</p>
                        <p className="text-[11px] text-amber-700 mt-0.5">
                          Upon accepting, your console will be activated to manage operations and onboard leases.
                        </p>
                      </div>
                    )
                  ) : (
                    propertyDetails.tenants.map((t, idx) => (
                      <div
                        key={idx}
                        className="p-2.5 bg-white rounded-xl border border-slate-200/80 flex items-center justify-between hover:border-slate-300 transition"
                      >
                        <div>
                          <div className="text-xs font-black text-slate-900 flex items-center gap-2">
                            <span>{t.name}</span>
                            <span className="text-[9px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 px-1.5 py-0.2 rounded">
                              {t.status}
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-500 mt-0.5">
                            {t.space} · <span className="text-slate-400">{t.term}</span>
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-xs font-black text-teal-800">
                            ₹{(t.monthlyRent / 100000).toFixed(2)} L
                          </div>
                          <div className="text-[10px] text-slate-400">/ month</div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Option B: Account Activation / Password Setup */}
          <div className="space-y-3.5">
            {alreadyHasPassword && (
              <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-900 flex items-start gap-2">
                <KeyRound size={15} className="text-blue-600 shrink-0 mt-0.5" />
                <div>
                  <strong>Existing OfficeX Account Detected</strong> — Enter your current password for{" "}
                  <strong className="font-mono">{managerEmail || effectiveEmail}</strong> to attach this workspace to your login.
                </div>
              </div>
            )}

            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1">
                {isTenant ? "Company / Representative Legal Name" : "Your Name / Representative Legal Name"}
              </label>
              <input
                type="text"
                value={managerName}
                onChange={(e) => setManagerName(e.target.value)}
                placeholder={isTenant ? "e.g. Acme Corporate Pvt Ltd" : "e.g. Apex Property Operations Pvt Ltd"}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-900 focus:border-[#0F8B7D] outline-none"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1">
                {isTenant ? "Tenant Login Email Address" : "Operations Login Email Address"}
              </label>
              <input
                type="email"
                value={managerEmail}
                onChange={(e) => setManagerEmail(e.target.value)}
                readOnly={Boolean(resolvedInvite?.email)}
                placeholder={isTenant ? "billing@company.com" : "operations@management.com"}
                className={`w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs font-semibold text-slate-900 focus:border-[#0F8B7D] outline-none ${
                  resolvedInvite?.email ? "bg-slate-100 text-slate-700 cursor-not-allowed" : "bg-white"
                }`}
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-bold text-slate-700">
                  {alreadyHasPassword ? "Existing Account Password *" : "Create Portal Password *"}
                </label>
                {alreadyHasPassword && (
                  <Link
                    href={`/login?email=${encodeURIComponent(managerEmail || effectiveEmail)}`}
                    className="text-[11px] font-semibold text-[#0F8B7D] hover:underline"
                  >
                    Forgot password?
                  </Link>
                )}
              </div>
              <div className="relative">
                <input
                  type={showInvitePassword ? "text" : "password"}
                  value={invitePassword}
                  onChange={(e) => setInvitePassword(e.target.value)}
                  placeholder={alreadyHasPassword ? "Enter your OfficeX password" : "Min 8 chars (A-Z, a-z, 0-9)"}
                  autoComplete={alreadyHasPassword ? "current-password" : "new-password"}
                  className="w-full pl-3.5 pr-10 py-2.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-900 focus:border-[#0F8B7D] outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowInvitePassword(!showInvitePassword)}
                  className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label={showInvitePassword ? "Hide password" : "Show password"}
                >
                  {showInvitePassword ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
              {!alreadyHasPassword && (
                <p className="text-[10.5px] text-slate-500 mt-1">
                  Must contain at least 8 characters, 1 uppercase letter, 1 lowercase letter, and 1 number. You will use this email &amp; password on future Sign Ins.
                </p>
              )}
            </div>

            {!alreadyHasPassword && (
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Confirm Password *
                </label>
                <input
                  type={showInvitePassword ? "text" : "password"}
                  value={inviteConfirmPassword}
                  onChange={(e) => setInviteConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  autoComplete="new-password"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-900 focus:border-[#0F8B7D] outline-none"
                />
              </div>
            )}

            {activationError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-start gap-2">
                <AlertCircle size={15} className="shrink-0 mt-0.5 text-rose-600" />
                <span>{activationError}</span>
              </div>
            )}
          </div>

          {/* Capabilities Granted */}
          <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200 space-y-2">
            <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              Authorized Capabilities Granted Upon Activation:
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-700">
              {isTenant ? (
                <>
                  <div className="flex items-center gap-1.5">
                    <CheckCircle2 size={13} className="text-[#0F8B7D] shrink-0" />
                    <span>View Lease Contracts &amp; Units</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <CheckCircle2 size={13} className="text-[#0F8B7D] shrink-0" />
                    <span>GST Invoices &amp; Rent Receipts</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <CheckCircle2 size={13} className="text-[#0F8B7D] shrink-0" />
                    <span>Facility Maintenance &amp; Tickets</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <CheckCircle2 size={13} className="text-[#0F8B7D] shrink-0" />
                    <span>Digital NOCs &amp; Agreements</span>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-center gap-1.5">
                    <CheckCircle2 size={13} className="text-[#0F8B7D] shrink-0" />
                    <span>Rent Roll &amp; Lease Operations</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <CheckCircle2 size={13} className="text-[#0F8B7D] shrink-0" />
                    <span>Tenant Approvals &amp; Ticketing</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <CheckCircle2 size={13} className="text-[#0F8B7D] shrink-0" />
                    <span>CAM &amp; Utility Sub-metering</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <CheckCircle2 size={13} className="text-[#0F8B7D] shrink-0" />
                    <span>PPM Maintenance Tasks</span>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Accept & Activate CTA Buttons */}
          <div className="space-y-2.5">
            <button
              onClick={handleAcceptInvite}
              disabled={isAccepting}
              className="w-full py-3.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white font-black text-xs uppercase tracking-wider shadow-lg hover:shadow-xl transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            >
              {isAccepting ? (
                <>
                  <Loader2 size={15} className="animate-spin" />
                  <span>{isTenant ? "Activating Your Tenant Portal..." : "Activating Your Management Portal..."}</span>
                </>
              ) : alreadyHasPassword ? (
                <>
                  <span>{isTenant ? "Verify Password & Enter Tenant Portal" : "Verify Password & Enter Portal"}</span>
                  <ArrowRight size={14} />
                </>
              ) : isTenant ? (
                <>
                  <span>Create Account &amp; Enter Tenant Portal</span>
                  <ArrowRight size={14} />
                </>
              ) : (
                <>
                  <span>Create Account &amp; Enter Property Portal</span>
                  <ArrowRight size={14} />
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleGoogleInviteActivate}
              disabled={isAccepting}
              className="w-full py-3 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 font-bold text-xs flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-60"
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" />
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" />
              </svg>
              <span>{inviteGoogleOnly ? "Continue with Google (Recommended)" : "Or Activate with Google"}</span>
            </button>
          </div>

          <p className="text-[11px] text-center text-slate-400 font-medium">
            This workspace invitation is backed by 256-bit encrypted access controls. No credit card required.
          </p>
        </div>
      </div>
    </div>
  );
}

export default function InvitePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center text-slate-800">
          <Loader2 className="w-8 h-8 animate-spin text-[#0D7B6C]" />
        </div>
      }
    >
      <InviteContent />
    </Suspense>
  );
}
