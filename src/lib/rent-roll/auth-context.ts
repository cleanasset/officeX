import { NextRequest } from "next/server";
import {
  extractVerifiedSession,
  MASTER_ADMIN_EMAILS,
} from "@/lib/auth-server";
import {
  type SpecRoleKey,
  ROLE_CAPABILITIES,
  hasCapability,
  normalizeRoleKey,
  isRestrictedDelegatedRole,
} from "./permissions";
import {
  getDeterministicOrgId,
  getDeterministicClientAccountId,
  getDeterministicUserId,
} from "./ensure-org";

export type { SpecRoleKey };
export { ROLE_CAPABILITIES, hasCapability };
export { getDeterministicOrgId, getDeterministicClientAccountId, getDeterministicUserId };

export interface RentRollAuthContext {
  orgId: string;
  clientAccountId?: string | null;
  userId: string;
  role: SpecRoleKey;
  isPortfolioRole: boolean;
  userEmail?: string | null;
  isAuthenticated: boolean;
  isSuperAdmin: boolean;
}

export const DEFAULT_TEST_ORG_ID = "a411dd64-65db-462d-8eef-336f9768f44d";
export const DEFAULT_TEST_CLIENT_ID = "25341a70-7bdd-4c38-a44e-3f09986be92c";
export const DEFAULT_TEST_USER_ID = "00000000-0000-0000-0000-000000000003";

/**
 * Server-side guard checking authorization
 */
export function assertRolePermission(
  auth: RentRollAuthContext,
  action: string,
  resource: string
): { allowed: boolean; reason?: string } {
  if (auth.role === "super_admin" || auth.role === "org_admin") {
    return { allowed: true };
  }

  // Explicit rule checks
  if (action === "approve_contract") {
    const approverRoles = [
      "finance_manager",
      "finance",
      "approver",
      "owner",
      "client_principal",
      "super_admin",
      "org_admin",
    ];
    if (!approverRoles.includes(auth.role)) {
      return {
        allowed: false,
        reason: `Role '${auth.role}' is not authorized to approve contracts. Approver or Finance Manager role required.`,
      };
    }
  }

  if (action === "create_contract" && auth.role === "facility_manager") {
    return {
      allowed: false,
      reason: "Facility Managers cannot create or edit commercial rent contracts (§5.11).",
    };
  }

  const allowed = hasCapability(auth.role, action);
  if (!allowed) {
    return {
      allowed: false,
      reason: `Role '${auth.role}' does not have capability '${action}' on '${resource}'.`,
    };
  }

  return { allowed: true };
}

export function isAuthenticated(req: Request | NextRequest): boolean {
  const verified = extractVerifiedSession(req);
  if (verified.authenticated) return true;

  const headers = req.headers;
  const cookieHeader = headers.get("cookie") || "";
  const authCookie = cookieHeader
    .split(";")
    .some((c) => c.trim().startsWith("officex_auth=1") || c.trim().startsWith("officex_session_active=1"));
  const rawEmail =
    headers.get("x-user-email") ||
    cookieHeader
      .split(";")
      .find((c) => c.trim().startsWith("officex_user_email="))
      ?.split("=")[1];
  const userEmail = rawEmail ? decodeURIComponent(rawEmail.trim()).toLowerCase() : "";
  const hasAuthHeader = Boolean(headers.get("authorization"));
  return Boolean(
    hasAuthHeader ||
      (authCookie && userEmail && userEmail.includes("@") && !userEmail.endsWith("@officex.pro"))
  );
}

export function isSuperAdmin(req: Request | NextRequest): boolean {
  const auth = getAuthContext(req);
  return auth.isSuperAdmin;
}

export function getAuthContext(req: Request | NextRequest): RentRollAuthContext {
  const headers = req.headers;
  const cookieHeader = headers.get("cookie") || "";
  const verified = extractVerifiedSession(req);

  let orgId = "";
  let clientAccountId = headers.get("x-client-account-id") || "";
  let userId = "";

  // 1. Authoritative Email Resolution (signed token / HttpOnly auth cookie NEVER overridden by headers)
  let userEmail: string | null = verified.authenticated && verified.email ? verified.email : null;

  if (!userEmail) {
    const emailCookie = cookieHeader
      .split(";")
      .find((c) => c.trim().startsWith("officex_user_email="));
    const parsedCookieEmail = emailCookie
      ? decodeURIComponent(emailCookie.split("=")[1].trim()).toLowerCase().trim()
      : "";
    if (
      parsedCookieEmail &&
      parsedCookieEmail.includes("@") &&
      !parsedCookieEmail.endsWith("@officex.pro")
    ) {
      userEmail = parsedCookieEmail;
    } else {
      const rawHeaderEmail = headers.get("x-user-email");
      const parsedHeaderEmail = rawHeaderEmail ? rawHeaderEmail.trim().toLowerCase() : "";
      if (
        parsedHeaderEmail &&
        parsedHeaderEmail.includes("@") &&
        !parsedHeaderEmail.endsWith("@officex.pro")
      ) {
        userEmail = parsedHeaderEmail;
      }
    }
  }

  // 2. Role Resolution (enforces signed session lock for delegated/restricted third-party roles)
  let role: SpecRoleKey = "property_manager";
  const headerRoleRaw = headers.get("x-user-role");
  const roleCookieRaw = cookieHeader
    .split(";")
    .find((c) => c.trim().startsWith("officex_role_key="))
    ?.split("=")[1]
    ?.trim();

  if (verified.signed && verified.roleKey) {
    const signedRoleKey = normalizeRoleKey(verified.roleKey);
    if (verified.isSuperAdmin && MASTER_ADMIN_EMAILS.has(userEmail || "")) {
      role = normalizeRoleKey(
        (roleCookieRaw ? decodeURIComponent(roleCookieRaw) : null) ||
          headerRoleRaw ||
          signedRoleKey
      );
    } else if (isRestrictedDelegatedRole(signedRoleKey)) {
      // Strictly lock third-party delegated & tenant users to their signed role — zero escalation
      role = signedRoleKey;
    } else {
      role = signedRoleKey;
    }
  } else {
    if (roleCookieRaw) {
      role = normalizeRoleKey(decodeURIComponent(roleCookieRaw));
    } else if (headerRoleRaw) {
      role = normalizeRoleKey(headerRoleRaw);
    }
  }

  // Client Account filter (only used to scope sub-accounts inside the caller's own authorized org)
  const clientCookie = cookieHeader
    .split(";")
    .find((c) => c.trim().startsWith("officex_client_account_id="));
  if (clientCookie && !clientAccountId) {
    clientAccountId = decodeURIComponent(clientCookie.split("=")[1].trim());
  }

  try {
    const url = new URL(req.url);
    if (url.searchParams.get("client_account_id") && !clientAccountId) {
      clientAccountId = url.searchParams.get("client_account_id")!;
    }
    // Only super admins with verified admin credentials can switch preview role via ?role=
    const reqAdminCookie = cookieHeader
      .split(";")
      .some((c) => c.trim() === "officex_admin=1" || c.trim() === "officex_role=super_admin");
    const requestedRole = url.searchParams.get("role");
    if (
      requestedRole &&
      userEmail &&
      MASTER_ADMIN_EMAILS.has(userEmail) &&
      (verified.isSuperAdmin || reqAdminCookie)
    ) {
      role = normalizeRoleKey(requestedRole);
    }
  } catch {
    // ignore URL parse errors
  }

  const authCookie = cookieHeader
    .split(";")
    .some((c) => c.trim().startsWith("officex_auth=1") || c.trim().startsWith("officex_session_active=1"));
  const hasAuthHeader = Boolean(headers.get("authorization"));
  const authenticated = Boolean(
    verified.authenticated || hasAuthHeader || (authCookie && userEmail && userEmail.includes("@"))
  );

  // 3. Super Admin flag strictly restricted to whitelisted master admin identities (never trust org_admin/spoofed headers)
  const hasAdminFlag =
    verified.isSuperAdmin ||
    cookieHeader.split(";").some((c) => c.trim() === "officex_admin=1" || c.trim() === "officex_role=super_admin");

  const isMasterAdmin = Boolean(
    authenticated &&
      userEmail &&
      MASTER_ADMIN_EMAILS.has(userEmail) &&
      (verified.signed ? verified.isSuperAdmin : hasAdminFlag || role === "super_admin")
  );

  // Prevent non-master-admins from ever spoofing super_admin role
  if (!isMasterAdmin && role === "super_admin") {
    role = "owner";
  }

  // 4. Deterministic Organization Isolation:
  // Non-super-admin users ALWAYS resolve strictly to their own deterministic orgId.
  // They NEVER inherit a Landlord's orgId from spoofable headers or cookies — third-party access
  // is evaluated solely via PostgreSQL-verified delegation metadata (`resolveWorkspaceDelegationScope`).
  if (userEmail) {
    userId = getDeterministicUserId(userEmail);
    const explicitHeaderOrgId = headers.get("x-org-id");
    const explicitHeaderClientId = headers.get("x-client-account-id");

    if (isMasterAdmin) {
      orgId = explicitHeaderOrgId || DEFAULT_TEST_ORG_ID;
      clientAccountId = explicitHeaderClientId || DEFAULT_TEST_CLIENT_ID;
    } else {
      orgId = getDeterministicOrgId(userEmail);
      clientAccountId = explicitHeaderClientId || getDeterministicClientAccountId(userEmail);
    }
  }

  if (!userId) userId = "";
  if (!orgId) orgId = "";
  if (!clientAccountId) clientAccountId = "";

  const isPortfolioRole = [
    "super_admin",
    "org_admin",
    "owner",
    "property_manager",
    "finance",
    "finance_manager",
    "asset_manager",
  ].includes(role);

  return {
    orgId,
    clientAccountId: isPortfolioRole && clientAccountId === "all" ? null : clientAccountId,
    userId,
    role,
    isPortfolioRole,
    userEmail,
    isAuthenticated: authenticated,
    isSuperAdmin: isMasterAdmin,
  };
}
