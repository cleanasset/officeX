export function setAuthCookie(name: string, value: string, maxAge = 86400) {
  if (typeof document === "undefined") return;
  const secure = typeof window !== "undefined" && window.location.protocol === "https:" ? "; Secure" : "";
  // 1. Current origin / host cookie
  document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${maxAge}; SameSite=Lax${secure}`;
  // 2. Wildcard root domain cookie so officex.pro and www.officex.pro share context in InPrivate windows
  if (typeof window !== "undefined" && window.location.hostname.includes("officex.pro")) {
    document.cookie = `${name}=${encodeURIComponent(value)}; domain=.officex.pro; path=/; max-age=${maxAge}; SameSite=Lax${secure}`;
  }
}

export function getAuthCookie(name: string): string {
  if (typeof document === "undefined") return "";
  const match = document.cookie.match(new RegExp("(^|;\\s*)" + name + "=([^;]*)"));
  return match ? decodeURIComponent(match[2]) : "";
}

export function clearAuthCookie(name: string) {
  if (typeof document === "undefined") return;
  document.cookie = `${name}=; path=/; expires=Thu, 01 Jan 1970 00:00:01 GMT; SameSite=Lax`;
  if (typeof window !== "undefined" && window.location.hostname.includes("officex.pro")) {
    document.cookie = `${name}=; domain=.officex.pro; path=/; expires=Thu, 01 Jan 1970 00:00:01 GMT; SameSite=Lax`;
  }
}

const PURGED_TEST_ACCOUNTS = new Set<string>([]);

/**
 * Universal client-side resolver for user email across all sessions, cookies and localStorage.
 * Guarantees that all API requests consistently pass the user identity header.
 * Automatically purges stale data caches when user accounts switch or if from purged test accounts.
 */
export function getClientUserEmail(): string {
  if (typeof window === "undefined") return "";

  const sanitizeStaleUserCache = (email: string) => {
    if (!email) return "";
    const cleanEmail = email.trim().toLowerCase();
    
    // Disallow synthetic @officex.pro or pure numbers as user emails
    if (cleanEmail.endsWith("@officex.pro") || !cleanEmail.includes("@")) {
      return "";
    }
    
    // If the browser holds session data from a purged test account, wipe it completely
    if (PURGED_TEST_ACCOUNTS.has(cleanEmail)) {
      const keysToWipe = [
        "officex_user_properties",
        "officex_active_leases",
        "officex_active_tenants",
        "officex_onboarded_property_details",
        "officex_selected_property",
        "officex_total_portfolio_sqft",
        "officex_org_id",
        "officex_org_name",
        "officex_client_account_id",
        "officex_property_name"
      ];
      keysToWipe.forEach(k => {
        try { localStorage.removeItem(k); } catch {}
        try { sessionStorage.removeItem(k); } catch {}
      });
      return "";
    }

    // Check if user email switched in active session
    const lastActive = (localStorage.getItem("officex_active_session_owner") || "").trim().toLowerCase();
    if (lastActive && lastActive !== cleanEmail && !lastActive.endsWith("@officex.pro")) {
      const keysToWipe = [
        "officex_user_properties",
        "officex_active_leases",
        "officex_active_tenants",
        "officex_onboarded_property_details",
        "officex_selected_property",
        "officex_total_portfolio_sqft",
        "officex_org_id",
        "officex_org_name",
        "officex_client_account_id",
        "officex_property_name"
      ];
      keysToWipe.forEach(k => {
        try { localStorage.removeItem(k); } catch {}
        try { sessionStorage.removeItem(k); } catch {}
      });
    }
    try { localStorage.setItem("officex_active_session_owner", cleanEmail); } catch {}
    return cleanEmail;
  };

  const fromLocal = (localStorage.getItem("officex_user_email") || "").trim().toLowerCase();
  if (fromLocal) {
    const cleaned = sanitizeStaleUserCache(fromLocal);
    if (cleaned) return cleaned;
    else {
      try { localStorage.removeItem("officex_user_email"); } catch {}
    }
  }

  const fromSession = (sessionStorage.getItem("officex_user_email") || "").trim().toLowerCase();
  if (fromSession) {
    const cleaned = sanitizeStaleUserCache(fromSession);
    if (cleaned) {
      try { localStorage.setItem("officex_user_email", cleaned); } catch {}
      return cleaned;
    } else {
      try { sessionStorage.removeItem("officex_user_email"); } catch {}
    }
  }

  const fromCookie = getAuthCookie("officex_user_email").trim().toLowerCase();
  if (fromCookie) {
    const cleaned = sanitizeStaleUserCache(fromCookie);
    if (cleaned) {
      try { localStorage.setItem("officex_user_email", cleaned); } catch {}
      return cleaned;
    } else {
      clearAuthCookie("officex_user_email");
    }
  }

  // 4. Check active Supabase auth session token in localStorage
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith("sb-") && key.endsWith("-auth-token")) {
        const item = localStorage.getItem(key);
        if (item) {
          const parsed = JSON.parse(item);
          const sbEmail = (parsed.user?.email || "").trim().toLowerCase();
          if (sbEmail) {
            const cleaned = sanitizeStaleUserCache(sbEmail);
            if (cleaned) {
              try {
                localStorage.setItem("officex_user_email", cleaned);
                setAuthCookie("officex_user_email", cleaned);
              } catch {}
              return cleaned;
            }
          }
        }
      }
    }
  } catch {}

  return "";
}

/**
 * Helper to build auth headers for client-side fetch requests
 */
export function getClientAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  const email = getClientUserEmail();
  if (email) headers["x-user-email"] = email;

  if (typeof window !== "undefined") {
    const orgId = localStorage.getItem("officex_org_id") || getAuthCookie("officex_org_id");
    if (orgId) headers["x-org-id"] = orgId;
    const clientAccId = localStorage.getItem("officex_client_account_id") || getAuthCookie("officex_client_account_id");
    if (clientAccId) headers["x-client-account-id"] = clientAccId;
    const plan = localStorage.getItem("officex_subscription_plan") || localStorage.getItem("officex_selected_plan");
    if (plan) headers["x-subscription-plan"] = plan;
    const sqft = localStorage.getItem("officex_subscribed_sqft");
    if (sqft) headers["x-subscribed-sqft"] = sqft;
  }
  return headers;
}

const SUPER_ADMIN_EMAILS = new Set([
  "admin@gmail.com",
  "medistationlifecare@gmail.com",
  "admin@officex.pro",
]);

/**
 * Synchronous client-side check for verified OfficeX Super Admin session.
 */
export function isClientSuperAdminSync(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const email = (
      getClientUserEmail() ||
      localStorage.getItem("officex_user_email") ||
      sessionStorage.getItem("officex_user_email") ||
      getAuthCookie("officex_user_email") ||
      ""
    )
      .toLowerCase()
      .trim();

    if (SUPER_ADMIN_EMAILS.has(email)) return true;

    const roleLocal = (localStorage.getItem("officex_role") || "").toLowerCase().trim();
    const roleCookie = getAuthCookie("officex_role").toLowerCase().trim();
    const roleKeyCookie = getAuthCookie("officex_role_key").toLowerCase().trim();
    const adminFlag =
      localStorage.getItem("officex_admin") === "1" ||
      sessionStorage.getItem("officex_admin") === "1" ||
      getAuthCookie("officex_admin") === "1";

    return Boolean(
      adminFlag ||
        roleLocal === "super_admin" ||
        roleCookie === "super_admin" ||
        roleKeyCookie === "super_admin"
    );
  } catch {
    return false;
  }
}

/**
 * Synchronous client-side check for active subscription.
 * Checks super admin whitelist, user-scoped sub keys, universal sub keys, and cookies.
 * Prevents UI stage/state flickering between locked and unlocked on page refresh or navigation.
 */
export function isUserSubscribedSync(): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (isClientSuperAdminSync()) return true;

    const email = (getClientUserEmail() || localStorage.getItem("officex_user_email") || sessionStorage.getItem("officex_user_email") || "").toLowerCase().trim();
    if (!email) return false;

    // Check user-scoped key first (prevents cross-tenant pollution)
    const userScoped = localStorage.getItem(`officex_sub_${email}`);
    if (userScoped === "active") return true;
    if (userScoped === "inactive") return false;

    // Check universal active flags across localStorage, sessionStorage, and cookies
    return Boolean(
      localStorage.getItem("officex_subscription") === "active" ||
      localStorage.getItem("officex_subscription_status") === "active" ||
      localStorage.getItem("officex_owner_subscribed") === "true" ||
      localStorage.getItem("officex_rentroll_subscribed") === "true" ||
      sessionStorage.getItem("officex_subscription") === "active" ||
      sessionStorage.getItem("officex_owner_subscribed") === "true" ||
      getAuthCookie("officex_subscription") === "active" ||
      getAuthCookie("officex_owner_subscribed") === "true"
    );
  } catch {
    return false;
  }
}


