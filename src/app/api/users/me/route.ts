import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";
import {
  applyAuthenticatedSessionCookies,
  extractVerifiedSession,
  findSupabaseAuthUserByEmail,
  formatRoleLabel,
  MASTER_ADMIN_EMAILS,
  resolveTenantPortalAccess,
  roleKeyForPgRole,
} from "@/lib/auth-server";
import { isRestrictedDelegatedRole } from "@/lib/rent-roll/permissions";
import { resolveWorkspaceDelegationScopeByEmail } from "@/lib/rent-roll/delegation-access";

export const revalidate = 0;

// 12 Standard Roles from OFFICEX Rent Roll Specification §5.14 & Table 21
export const SPEC_ROLES = [
  {
    key: "owner",
    label: "Owner / Client Principal",
    badge: "bg-blue-100 text-blue-800 border-blue-300",
    dashboardUrl: "/dashboard/owner",
    description: "Portfolio overview, monthly income, occupancy %, expirations, collections aging and owner statements.",
    icon: "Building2",
    isPrimary: true
  },
  {
    key: "property_manager",
    label: "Property Manager / Centre Manager",
    badge: "bg-emerald-100 text-emerald-800 border-emerald-300",
    dashboardUrl: "/dashboard/pm",
    description: "Daily task queue, pending contract submissions, rent escalations, deposits and document expiries.",
    icon: "ClipboardList",
    isPrimary: true
  },
  {
    key: "finance_manager",
    label: "Finance / AR Manager",
    badge: "bg-purple-100 text-purple-800 border-purple-300",
    dashboardUrl: "/dashboard/finance",
    description: "Aging analysis (0-90+ days), cash collection forecast, delinquent occupants, bad debt and invoice approvals.",
    icon: "Receipt",
    isPrimary: true
  },
  {
    key: "leasing_manager",
    label: "Leasing Manager",
    badge: "bg-amber-100 text-amber-800 border-amber-300",
    dashboardUrl: "/dashboard/leasing",
    description: "Deal pipeline Kanban (Lead → Won), vacancy list, upcoming lease renewals and occupant credit risk.",
    icon: "TrendingUp",
    isPrimary: true
  },
  {
    key: "facility_manager",
    label: "Facility Manager",
    badge: "bg-cyan-100 text-cyan-800 border-cyan-300",
    dashboardUrl: "/dashboard/fm",
    description: "FM action queue, meter readings, CAM pool reconciliation and service charge disputes.",
    icon: "Zap",
    isPrimary: true
  },
  {
    key: "org_admin",
    label: "Organization Admin",
    badge: "bg-indigo-100 text-indigo-800 border-indigo-300",
    dashboardUrl: "/dashboard/owner",
    description: "Full administrative access: subscription settings, billing entities, charge types and user management.",
    icon: "ShieldCheck",
    isPrimary: false
  },
  {
    key: "occupant",
    label: "Occupant (Tenant)",
    badge: "bg-teal-100 text-teal-800 border-teal-300",
    dashboardUrl: "/portal",
    description: "Tenant self-service portal: view & pay invoices, statement of account, documents and raise disputes.",
    icon: "Users",
    isPrimary: false
  },
  {
    key: "platform_support",
    label: "Platform Support",
    badge: "bg-rose-100 text-rose-800 border-rose-300",
    dashboardUrl: "/dashboard/pm",
    description: "Break-glass operational support: diagnostic queues, system health logs and tenant assistance.",
    icon: "Headphones",
    isPrimary: false
  },
  {
    key: "asset_manager",
    label: "Asset Manager",
    badge: "bg-sky-100 text-sky-800 border-sky-300",
    dashboardUrl: "/dashboard/owner",
    description: "Portfolio yield analytics, WALE optimization, capital expenditure and long-term lease rollover.",
    icon: "BarChart3",
    isPrimary: false
  },
  {
    key: "auditor",
    label: "Auditor / Compliance Officer",
    badge: "bg-slate-100 text-slate-800 border-slate-300",
    dashboardUrl: "/dashboard/finance",
    description: "Statutory compliance audit: immutable transaction logs, TDS reconciliation and GST validation.",
    icon: "FileCheck",
    isPrimary: false
  },
  {
    key: "admin_ops",
    label: "Admin / Operations",
    badge: "bg-orange-100 text-orange-800 border-orange-300",
    dashboardUrl: "/properties/rent-roll",
    description: "Data onboarding: legacy data import wizard, column mapping templates and exception resolution.",
    icon: "Layers",
    isPrimary: false
  },
  {
    key: "legal_counsel",
    label: "Legal / Contracts Counsel",
    badge: "bg-stone-100 text-stone-800 border-stone-300",
    dashboardUrl: "/dashboard/pm",
    description: "Lease clauses: lock-in periods, stamp duty compliance, eviction notices and dispute arbitration.",
    icon: "Scale",
    isPrimary: false
  }
];

export async function GET(req: NextRequest) {
  try {
    const cookieHeader = req.headers.get("cookie") || "";
    const session = extractVerifiedSession(req);
    const emailCookie = cookieHeader
      .split(";")
      .find((c) => c.trim().startsWith("officex_user_email="));
    const headerEmail = req.headers.get("x-user-email");
    let effectiveEmail = session.email
      || (emailCookie ? decodeURIComponent(emailCookie.split("=")[1].trim()) : headerEmail || null);

    // Disallow synthetic @officex.pro or invalid email
    if (effectiveEmail && (effectiveEmail.endsWith("@officex.pro") || !effectiveEmail.includes("@"))) {
      effectiveEmail = null;
    }

    if (!effectiveEmail) {
      const publicRoles = SPEC_ROLES.filter((r) => r.key !== "occupant");
      return NextResponse.json({
        success: true,
        user: null,
        tenant_access: {
          is_tenant: false,
          is_pure_tenant: false,
          has_business_access: false,
          primary_occupant_id: null,
          occupants: [],
        },
        delegated_access: {
          is_delegated: false,
          properties: [],
        },
        roles: publicRoles,
        count: publicRoles.length,
      });
    }

    let matchedUser: any = null;

    try {
      const found = await db
        .select({
          id: users.id,
          email: users.email,
          fullName: users.fullName,
          role: users.role,
        })
        .from(users)
        .where(eq(users.email, effectiveEmail.toLowerCase()))
        .limit(1);
      if (found.length > 0) {
        matchedUser = found[0];
      }
    } catch {}

    // Try finding via Supabase Admin if not yet in Postgres table
    if (!matchedUser) {
      const match = await findSupabaseAuthUserByEmail(effectiveEmail);
      if (match && match.email) {
        matchedUser = {
          id: match.id,
          email: match.email,
          fullName: match.user_metadata?.full_name || match.user_metadata?.name || match.email.split("@")[0],
          role: match.user_metadata?.role || "property_manager"
        };
      }
    }

    const tenantAccess = await resolveTenantPortalAccess(effectiveEmail);
    // Normal users who are NOT invited active occupants never see the Tenant role option
    const visibleRoles = tenantAccess.isTenant
      ? SPEC_ROLES
      : SPEC_ROLES.filter((r) => r.key !== "occupant");

    if (!matchedUser && !tenantAccess.isTenant) {
      return NextResponse.json({
        success: true,
        user: null,
        tenant_access: {
          is_tenant: false,
          is_pure_tenant: false,
          has_business_access: true,
          primary_occupant_id: null,
          occupants: [],
        },
        delegated_access: {
          is_delegated: false,
          properties: [],
        },
        roles: visibleRoles,
        count: visibleRoles.length,
      });
    }

    const email = matchedUser?.email || effectiveEmail.toLowerCase();
    let fullName = (matchedUser?.fullName || tenantAccess.primaryOccupant?.occupant_name || "").trim();
    if (!fullName || !/[a-zA-Z]/.test(fullName)) {
      fullName = email.split("@")[0] || "User";
    }

    const dbRoleRaw = matchedUser?.role || (tenantAccess.isTenant ? "tenant_admin" : "owner");
    const effectiveDbRole =
      dbRoleRaw === "tenant_admin" && !tenantAccess.isPureTenant ? "owner" : dbRoleRaw;
    const resolvedRoleKey = tenantAccess.isPureTenant
      ? "tenant"
      : roleKeyForPgRole(effectiveDbRole);

    const currentStoredRole = cookieHeader
      .split(";")
      .find((c) => c.trim().startsWith("officex_user_role="));
    const currentStoredRoleKey = cookieHeader
      .split(";")
      .find((c) => c.trim().startsWith("officex_role_key="))
      ?.split("=")[1]
      ?.trim();
    const rawStoredRole = currentStoredRole
      ? decodeURIComponent(currentStoredRole.split("=")[1].trim())
      : "";
    const isStaleTenantCookie =
      !tenantAccess.isTenant &&
      (currentStoredRoleKey === "tenant" || rawStoredRole.toLowerCase().includes("tenant"));
    const isRestrictedPgUser =
      isRestrictedDelegatedRole(resolvedRoleKey) && !MASTER_ADMIN_EMAILS.has(email);

    const delegationScope = await resolveWorkspaceDelegationScopeByEmail({
      email,
      isSuperAdmin: !isRestrictedPgUser && MASTER_ADMIN_EMAILS.has(email),
      role: resolvedRoleKey,
    });

    const activeRoleLabel = tenantAccess.isPureTenant
      ? "Tenant Occupant"
      : isRestrictedPgUser
      ? formatRoleLabel(effectiveDbRole)
      : rawStoredRole && !isStaleTenantCookie
      ? rawStoredRole
      : effectiveDbRole
      ? formatRoleLabel(effectiveDbRole)
      : "Property Owner & Asset Manager";

    const res = NextResponse.json({
      success: true,
      user: {
        id: matchedUser?.id || tenantAccess.primaryOccupant?.id || "usr_session_default",
        email,
        fullName,
        currentRole: activeRoleLabel,
        dbRole: effectiveDbRole,
        roleKey: resolvedRoleKey,
        isAdmin: !isRestrictedPgUser && MASTER_ADMIN_EMAILS.has(email),
      },
      tenant_access: {
        is_tenant: tenantAccess.isTenant,
        is_pure_tenant: tenantAccess.isPureTenant,
        has_business_access: tenantAccess.hasBusinessAccess,
        primary_occupant_id: tenantAccess.primaryOccupant?.id || null,
        occupants: tenantAccess.occupants,
      },
      delegated_access: {
        is_delegated: delegationScope.hasDelegatedAccess,
        properties: delegationScope.delegatedProperties.map((d) => ({
          id: d.propertyId,
          name: d.propertyName,
          spv_name: d.spvName || null,
        })),
      },
      roles: visibleRoles,
      count: visibleRoles.length,
    });

    // Self-heal stale cookies/tokens when an authenticated browser session has an
    // out-of-sync role cookie (delegated Postgres user OR non-tenant carrying stale 'tenant' cookie).
    const hasVerifiableBrowserSession =
      session.authenticated ||
      Boolean(req.headers.get("authorization")) ||
      (Boolean(emailCookie) &&
        (cookieHeader.includes("officex_auth=1") || cookieHeader.includes("officex_session_active=1")));
    const needsDelegatedCookieHeal =
      isRestrictedPgUser &&
      resolvedRoleKey !== "tenant" &&
      (!session.signed ||
        session.roleKey !== resolvedRoleKey ||
        currentStoredRoleKey !== resolvedRoleKey ||
        cookieHeader.includes("officex_admin=1"));
    const needsNonTenantCookieHeal = !tenantAccess.isTenant && isStaleTenantCookie;

    if (hasVerifiableBrowserSession && (needsDelegatedCookieHeal || needsNonTenantCookieHeal)) {
      applyAuthenticatedSessionCookies(res, {
        email,
        userRole: activeRoleLabel,
        roleKey: resolvedRoleKey,
        isSuperAdmin:
          !isRestrictedPgUser &&
          MASTER_ADMIN_EMAILS.has(email) &&
          effectiveDbRole === "super_admin",
        occupantId: tenantAccess.primaryOccupant?.id || null,
      });
    }

    return res;
  } catch (error: any) {
    console.error("Error in GET /api/users/me:", error);
    return NextResponse.json(
      { error: "Failed to fetch user roles", message: error.message },
      { status: 500 }
    );
  }
}
