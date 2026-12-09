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
import { SPEC_ROLES } from "@/lib/rent-roll/spec-roles";

export const revalidate = 0;

export async function GET(req: NextRequest) {
  try {
    const cookieHeader = req.headers.get("cookie") || "";
    const session = extractVerifiedSession(req);
    let effectiveEmail = session.authenticated && session.signed && session.email ? session.email : null;

    // Also allow verified Supabase JWT bearer token when no cookie is present
    if (!effectiveEmail) {
      const authHeader = req.headers.get("authorization") || "";
      const bearer = authHeader.toLowerCase().startsWith("bearer ")
        ? authHeader.slice(7).trim()
        : "";
      if (bearer && bearer.split(".").length === 3) {
        try {
          const { createEphemeralSupabaseClient } = await import("@/lib/supabase");
          const { data: userRes } = await createEphemeralSupabaseClient().auth.getUser(bearer);
          if (userRes?.user?.email) {
            effectiveEmail = userRes.user.email.trim().toLowerCase();
          }
        } catch {}
      }
    }

    // Disallow synthetic @officex.pro or invalid email
    if (effectiveEmail && (effectiveEmail.endsWith("@officex.pro") || !effectiveEmail.includes("@"))) {
      effectiveEmail = null;
    }

    if (!effectiveEmail) {
      return NextResponse.json(
        {
          success: false,
          error: "Unauthorized: No verified user session.",
          user: null,
        },
        { status: 401 }
      );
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

    const currentStoredRoleKey = cookieHeader
      .split(";")
      .find((c) => c.trim().startsWith("officex_role_key="))
      ?.split("=")[1]
      ?.trim();
    const currentStoredRole = cookieHeader
      .split(";")
      .find((c) => c.trim().startsWith("officex_user_role="));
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
      isSuperAdmin: Boolean(session.isSuperAdmin && !isRestrictedPgUser && MASTER_ADMIN_EMAILS.has(email)),
      role: resolvedRoleKey,
    });

    // Derive active role strictly from server-signed session & DB truth (RR-23)
    const activeRoleLabel = tenantAccess.isPureTenant
      ? "Tenant Occupant"
      : isRestrictedPgUser
      ? formatRoleLabel(effectiveDbRole)
      : session.signed && session.roleKey === "super_admin" && MASTER_ADMIN_EMAILS.has(email)
      ? "Super Administrator"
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
        isAdmin: Boolean(session.isSuperAdmin && !isRestrictedPgUser && MASTER_ADMIN_EMAILS.has(email)),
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

    // Self-heal stale role cookies only for verified signed sessions (never mint sessions from headers/unsigned cookies).
    const hasVerifiableBrowserSession = session.authenticated && session.signed;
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
        isSuperAdmin: Boolean(
          session.isSuperAdmin &&
          !isRestrictedPgUser &&
          MASTER_ADMIN_EMAILS.has(email)
        ),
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
