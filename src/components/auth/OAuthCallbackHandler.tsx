"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { setAuthCookie, getAuthCookie, clearAuthCookie } from "@/lib/auth-storage";

export default function OAuthCallbackHandler() {
  const pathname = usePathname();
  const redirectedRef = useRef(false);

  useEffect(() => {
    if (typeof window === "undefined") return;

    // Immediately record if arriving with OAuth hash before Supabase client strips it
    const hasInitialAuthHash =
      window.location.hash.includes("access_token=") ||
      window.location.hash.includes("refresh_token=") ||
      window.location.search.includes("code=");

    // SignInForm owns /login OAuth exchange so it never races or redirects before officex_session_token is set.
    if (pathname === "/login") {
      return;
    }

    const clearLocalSupabaseTokens = async () => {
      await supabase.auth.signOut({ scope: "local" }).catch(() => {});
      try {
        for (const store of [window.localStorage, window.sessionStorage]) {
          for (let i = store.length - 1; i >= 0; i--) {
            const k = store.key(i);
            if (k && k.startsWith("sb-")) store.removeItem(k);
          }
        }
      } catch {}
    };

    const handleOAuthRedirect = async (session: any) => {
      const sessionUser = session?.user;
      if (!sessionUser || redirectedRef.current) return;

      const currentHash = window.location.hash;
      const isOAuthHashLanding = hasInitialAuthHash || currentHash.includes("access_token=") || window.location.search.includes("code=");
      const isSignupPage = pathname === "/signup";

      // If the user is on a public/app page without an OAuth callback payload, never redirect away.
      if (!isOAuthHashLanding && !isSignupPage) {
        if (pathname === "/") {
          clearAuthCookie("officex_oauth_context");
          clearAuthCookie("officex_oauth_redirect");
          clearAuthCookie("officex_last_rent_roll");
          try {
            localStorage.removeItem("officex_oauth_context");
            localStorage.removeItem("officex_oauth_redirect");
            sessionStorage.removeItem("officex_oauth_context");
            sessionStorage.removeItem("officex_oauth_redirect");
          } catch {}
        }
        return;
      }

      redirectedRef.current = true;

      if (!session.access_token) {
        await clearLocalSupabaseTokens();
        return;
      }

      // Exchange Supabase JWT for server-signed HttpOnly officex_session_token BEFORE navigating to protected pages
      let oauthSessionData: any = null;
      try {
        const oauthRes = await fetch("/api/auth/oauth/session", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({ access_token: session.access_token }),
        });
        if (!oauthRes.ok) {
          await clearLocalSupabaseTokens();
          redirectedRef.current = false;
          return;
        }
        oauthSessionData = await oauthRes.json();
      } catch {
        await clearLocalSupabaseTokens();
        redirectedRef.current = false;
        return;
      }

      await clearLocalSupabaseTokens();

      const email = (sessionUser.email || "").toLowerCase().trim();
      const fullName =
        oauthSessionData?.user?.name ||
        sessionUser.user_metadata?.full_name ||
        sessionUser.user_metadata?.name ||
        "";
      const phone = sessionUser.phone || "";
      const resolvedRoleKey =
        oauthSessionData?.user?.role_key ||
        oauthSessionData?.effective_role_key ||
        "owner";
      const resolvedRoleLabel =
        oauthSessionData?.user?.role ||
        "Property Owner & Asset Manager";

      // 1. Persist display hints & active session marker
      setAuthCookie("officex_session_active", "1");
      localStorage.setItem("officex_session_active", "1");
      sessionStorage.setItem("officex_session_active", "1");
      localStorage.removeItem("officex_admin");
      sessionStorage.removeItem("officex_admin");
      document.cookie = "officex_admin=; path=/; expires=Thu, 01 Jan 1970 00:00:01 GMT; SameSite=Lax";

      if (email) {
        setAuthCookie("officex_user_email", email);
        localStorage.setItem("officex_user_email", email);
        sessionStorage.setItem("officex_user_email", email);
      }
      if (fullName) {
        localStorage.setItem("officex_user_name", fullName);
        sessionStorage.setItem("officex_user_name", fullName);
      }
      if (phone) {
        localStorage.setItem("officex_user_mobile", phone);
        sessionStorage.setItem("officex_user_mobile", phone);
      }

      // Purge any stale subscription indicators so new accounts start strictly on Free Tier
      try {
        localStorage.removeItem("officex_subscription");
        sessionStorage.removeItem("officex_subscription");
        localStorage.removeItem("officex_owner_subscribed");
        localStorage.removeItem("officex_subscription_status");
        sessionStorage.removeItem("officex_subscription_status");
        localStorage.removeItem("officex_rentroll_subscribed");
        localStorage.removeItem("officex_subscribed_sqft");
        sessionStorage.removeItem("officex_subscribed_sqft");
        document.cookie = "officex_subscription=; path=/; expires=Thu, 01 Jan 1970 00:00:01 GMT; SameSite=Lax";
        document.cookie = "officex_owner_subscribed=; path=/; expires=Thu, 01 Jan 1970 00:00:01 GMT; SameSite=Lax";
        document.cookie = "officex_subscription_status=; path=/; expires=Thu, 01 Jan 1970 00:00:01 GMT; SameSite=Lax";

        if (email) {
          fetch(`/api/subscription/status?email=${encodeURIComponent(email)}`, { headers: { "x-user-email": email } })
            .then((r) => r.json())
            .then((d) => {
              if (d?.subscribed && d.plan !== "none" && d.plan !== "free") {
                localStorage.setItem("officex_subscription", "active");
                sessionStorage.setItem("officex_subscription", "active");
                localStorage.setItem("officex_owner_subscribed", "true");
                document.cookie = "officex_subscription=active; path=/; max-age=2592000; SameSite=Lax";
                if (d.subscribed_sqft) {
                  localStorage.setItem("officex_subscribed_sqft", String(d.subscribed_sqft));
                }
              }
            })
            .catch(() => {});
        }
      } catch {}

      window.dispatchEvent(new Event("storage"));
      window.dispatchEvent(new CustomEvent("officex_auth_change", { detail: { user: sessionUser } }));

      // 2. Resolve OAuth Intent / Context
      const cookieCtx = getAuthCookie("officex_oauth_context");
      const localCtx = localStorage.getItem("officex_oauth_context") || "";
      const sessionCtx = sessionStorage.getItem("officex_oauth_context") || "";
      const lastRentRoll = getAuthCookie("officex_last_rent_roll");

      const savedContext = cookieCtx || localCtx || sessionCtx;

      const cookieRedirect = getAuthCookie("officex_oauth_redirect");
      const localRedirect = localStorage.getItem("officex_oauth_redirect") || "";
      const sessionRedirect = sessionStorage.getItem("officex_oauth_redirect") || "";
      const savedRedirect = cookieRedirect || localRedirect || sessionRedirect;

      const referrerHasRentRoll = document.referrer ? document.referrer.toLowerCase().includes("rent-roll") : false;

      const isRentRoll =
        savedContext === "rent-roll" ||
        savedRedirect.includes("rent-roll") ||
        lastRentRoll === "1" ||
        referrerHasRentRoll;

      // Clean up all OAuth redirection tokens so they never fire again
      clearAuthCookie("officex_oauth_context");
      clearAuthCookie("officex_oauth_redirect");
      clearAuthCookie("officex_last_rent_roll");
      try {
        localStorage.removeItem("officex_oauth_context");
        localStorage.removeItem("officex_oauth_redirect");
        sessionStorage.removeItem("officex_oauth_context");
        sessionStorage.removeItem("officex_oauth_redirect");
      } catch {}

      if (savedRedirect && !savedRedirect.startsWith("/login") && !savedRedirect.startsWith("/signup") && !savedRedirect.startsWith("/admin")) {
        if (savedRedirect !== pathname) {
          window.location.replace(savedRedirect);
        }
        return;
      }

      if (isRentRoll) {
        try {
          localStorage.setItem("officex_active_portal", resolvedRoleKey);
        } catch {}

        const targetUrl = savedRedirect && savedRedirect.includes("rent-roll") ? savedRedirect : "/properties/rent-roll";
        window.location.replace(targetUrl);
        return;
      }

      const defaultDash =
        oauthSessionData?.redirect_url ||
        (resolvedRoleKey === "property_manager" ? "/dashboard/pm" : "/dashboard");
      window.location.replace(defaultDash);
    };

    // Check existing Supabase session on mount
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session?.user) {
        void handleOAuthRedirect(session);
      }
    }).catch(() => {});

    // Listen for auth state transitions (e.g. OAuth callback completion)
    const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
      if ((event === "SIGNED_IN" || event === "INITIAL_SESSION") && session?.user) {
        void handleOAuthRedirect(session);
      }
    });

    return () => {
      authListener.subscription.unsubscribe();
    };
  }, [pathname]);

  return null;
}
