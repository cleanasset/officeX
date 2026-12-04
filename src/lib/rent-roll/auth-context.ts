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
  if (!auth.isAuthenticated) {
    return {
      allowed: false,
      reason: "Unauthorized: Valid authentication session required.",
    };
  }

  if (auth.isSuperAdmin && auth.role === "super_admin") {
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
  return Boolean(verified.authenticated && verified.signed && verified.email);
}

export function isSuperAdmin(req: Request | NextRequest): boolean {
  const auth = getAuthContext(req);
  return auth.isSuperAdmin;
}

export function getAuthContext(req: Request | NextRequest): RentRollAuthContext {
  const headers = req.headers;
  const cookieHeader = headers.get("cookie") || "";
  const verified = extractVerifiedSession(req);
  const authenticated = Boolean(verified.authenticated && verified.signed && verified.email);

  let orgId = "";
  let clientAccountId = "";
  let userId = "";

  // 1. Authoritative Email Resolution — ONLY from HMAC-signed session cookie (never headers or unsigned cookies)
  const userEmail: string | null =
    authenticated &&
    verified.email &&
    verified.email.includes("@") &&
    !verified.email.endsWith("@officex.pro")
      ? verified.email.toLowerCase().trim()
      : null;

  // 2. Role Resolution — unauthenticated callers fail closed to "occupant" with isAuthenticated=false
  let role: SpecRoleKey = "occupant";
  const roleCookieRaw = cookieHeader
    .split(";")
    .find((c) => c.trim().startsWith("officex_role_key="))
    ?.split("=")[1]
    ?.trim();

  const isMasterAdmin = Boolean(
    authenticated &&
      userEmail &&
      verified.isSuperAdmin &&
      MASTER_ADMIN_EMAILS.has(userEmail)
  );

  if (authenticated && userEmail) {
    const signedRoleKey = normalizeRoleKey(verified.roleKey || "owner");
    if (isMasterAdmin) {
      let decodedCookieRole: string | null = null;
      if (roleCookieRaw) {
        try {
          decodedCookieRole = decodeURIComponent(roleCookieRaw);
        } catch {
          decodedCookieRole = roleCookieRaw;
        }
      }
      role = normalizeRoleKey(decodedCookieRole || signedRoleKey);
    } else if (isRestrictedDelegatedRole(signedRoleKey)) {
      role = signedRoleKey;
    } else {
      role = signedRoleKey;
    }
  }

  // Client Account filter (only used to scope sub-accounts inside the caller's own authorized org)
  if (authenticated && userEmail) {
    clientAccountId = headers.get("x-client-account-id") || "";
    const clientCookie = cookieHeader
      .split(";")
      .find((c) => c.trim().startsWith("officex_client_account_id="));
    if (clientCookie && !clientAccountId) {
      try {
        clientAccountId = decodeURIComponent(clientCookie.split("=")[1].trim());
      } catch {
        clientAccountId = clientCookie.split("=")[1].trim();
      }
    }
  }

  try {
    const url = new URL(req.url);
    if (authenticated && userEmail && url.searchParams.get("client_account_id") && !clientAccountId) {
      clientAccountId = url.searchParams.get("client_account_id")!;
    }
    const requestedRole = url.searchParams.get("role");
    if (requestedRole && isMasterAdmin) {
      role = normalizeRoleKey(requestedRole);
    }
  } catch {
    // ignore URL parse errors
  }

  // Prevent non-master-admins from ever assuming super_admin
  if (!isMasterAdmin && role === "super_admin") {
    role = "owner";
  }

  // 4. Deterministic Organization Isolation (never trust unauthenticated or cross-org x-org-id)
  if (authenticated && userEmail) {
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
