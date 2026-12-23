"use client";

import React, { useState, useEffect, useRef } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight,
  ArrowLeft,
  Lock,
  Mail,
  Phone,
  ShieldCheck,
  CheckCircle2,
  Building2,
  ExternalLink,
  Eye,
  EyeOff,
  RefreshCw,
  Sparkles,
  Layers,
  AlertCircle,
  TrendingUp,
  DollarSign,
  Calendar,
  X,
  Globe,
  KeyRound,
  Check,
  Building,
  Loader2,
  Users,
  Settings,
  ClipboardList
} from "lucide-react";
import { setAuthCookie, getAuthCookie, clearAuthCookie } from "@/lib/auth-storage";
import {
  validateRedirect,
  maskIdentifier,
  detectIdentifierType,
  WorkspaceMembership,
  MOCK_USERS,
  AUTH_LOCALES,
  findMockUser
} from "@/lib/auth-utils";
import { supabase } from "@/lib/supabase";
import {
  canRoleAccessPath,
  getRoleHomeDashboard,
  isRestrictedDelegatedRole,
  normalizeRoleKey,
} from "@/lib/rent-roll/permissions";
import RoleSelectorModal, { SpecRoleItem } from "@/components/auth/RoleSelectorModal";

interface SignInFormProps {
  initialRedirect?: string;
  initialRole?: string;
  initialContext?: string;
}

type Step = "identifier" | "password" | "code" | "sso" | "mfa" | "workspace_chooser" | "signed_in_success" | "no_workspace" | "google_account";
type Lang = "en" | "hi";

export default function SignInForm({
  initialRedirect,
  initialRole,
  initialContext
}: SignInFormProps) {
  const isRentRollContext =
    initialContext === "rent-roll" ||
    (initialRedirect ? initialRedirect.includes("rent-roll") : false);

  const isOperateContext =
    !isRentRollContext && (
      initialContext === "operate" ||
      (initialRedirect ? initialRedirect.includes("operate") : false)
    );

  const isFmContext =
    initialContext === "fm" ||
    (initialRedirect ? initialRedirect.includes("fm") : false);

  const isMarketplaceContext = !isRentRollContext && !isOperateContext && !isFmContext;

  const defaultRedirect = isRentRollContext
    ? "/operate/rent-roll"
    : isOperateContext
      ? "/operate"
      : isFmContext
        ? "/fm-marketplace"
        : "/";

  const safeRedirect = validateRedirect(initialRedirect, defaultRedirect);

  const LOGIN_COUNTRY_CODES = [
    { code: "+91", flag: "🇮🇳", name: "India (+91)" },
    { code: "+1", flag: "🇺🇸", name: "USA / Canada (+1)" },
    { code: "+44", flag: "🇬🇧", name: "UK (+44)" },
    { code: "+971", flag: "🇦🇪", name: "UAE (+971)" },
    { code: "+65", flag: "🇸🇬", name: "Singapore (+65)" },
    { code: "+61", flag: "🇦🇺", name: "Australia (+61)" },
    { code: "+49", flag: "🇩🇪", name: "Germany (+49)" },
    { code: "+81", flag: "🇯🇵", name: "Japan (+81)" }
  ];

  // Locale state: English or Hindi
  const [lang, setLang] = useState<Lang>("en");
  const t = AUTH_LOCALES[lang];

  // Primary workflow state
  const [step, setStep] = useState<Step>("identifier");
  const [successUserName, setSuccessUserName] = useState("");
  const [isOnboardingNeeded, setIsOnboardingNeeded] = useState(false);
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [otpDigits, setOtpDigits] = useState(["", "", "", "", "", ""]);
  const [mfaDigits, setMfaDigits] = useState(["", "", "", "", "", ""]);
  const [trustDevice, setTrustDevice] = useState(true);
  const [rememberChoice, setRememberChoice] = useState(true);

  // States from discovery
  const [authType, setAuthType] = useState<"email">("email");
  const [channel, setChannel] = useState<"email">("email");
  const [maskedId, setMaskedId] = useState("");
  const [ssoDomain, setSsoDomain] = useState("");
  const [ssoOrgName, setSsoOrgName] = useState("");
  const [ssoProvider, setSsoProvider] = useState("");
  const [ssoUrl, setSsoUrl] = useState("");
  const [cooldown, setCooldown] = useState(0);

  // Memberships for Context Chooser
  const [memberships, setMemberships] = useState<WorkspaceMembership[]>([]);
  const [selectedMembershipId, setSelectedMembershipId] = useState<string>("");

  // Role Selection Modal (§5.14)
  const [isRoleModalOpen, setIsRoleModalOpen] = useState(false);
  const [fetchedRoles, setFetchedRoles] = useState<SpecRoleItem[]>([]);

  // No Workspace Setup State (Client Spec Section 17 & Table 52)
  const [setupMode, setSetupMode] = useState<"choose" | "create_org" | "enter_invite">("choose");
  const [setupRole, setSetupRole] = useState<"owner" | "broker" | "vendor" | "tenant">("owner");
  const [setupOrgName, setSetupOrgName] = useState("");
  const [setupPropertyName, setSetupPropertyName] = useState("");
  const [setupCity, setSetupCity] = useState("Pan-India");
  const [customSetupCity, setCustomSetupCity] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [isSettingUpOrg, setIsSettingUpOrg] = useState(false);

  // Recovery Modal state (3 distinct steps: 1=Request, 2=Verify, 3=Set Password)
  const [isRecoveryOpen, setIsRecoveryOpen] = useState(false);
  const [recoveryStep, setRecoveryStep] = useState<1 | 2 | 3>(1);
  const [recoveryIdentifier, setRecoveryIdentifier] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [revokeOtherSessions, setRevokeOtherSessions] = useState(true);
  const [recoveryCooldown, setRecoveryCooldown] = useState(0);

  // Feedback states
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");
  const [infoMessage, setInfoMessage] = useState("");

  // Unregistered user check state
  const [userNotFound, setUserNotFound] = useState(false);
  const [notFoundEmail, setNotFoundEmail] = useState("");
  const [signupRedirectUrl, setSignupRedirectUrl] = useState("");
  const [signupCountdown, setSignupCountdown] = useState(10);
  const [isGoogleAccount, setIsGoogleAccount] = useState(false);

  const otpInputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const mfaInputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const oauthHandledRef = useRef(false);
  const isRecoveryFlowRef = useRef(false);
  const [isRecoveryLinkMode, setIsRecoveryLinkMode] = useState(false);

  // Timer countdown for redirecting unregistered user to signup
  useEffect(() => {
    if (!userNotFound || !signupRedirectUrl) return;
    if (signupCountdown <= 0) {
      window.location.replace(signupRedirectUrl);
      return;
    }
    const timer = setTimeout(() => {
      setSignupCountdown((prev) => prev - 1);
    }, 1000);
    return () => clearTimeout(timer);
  }, [userNotFound, signupRedirectUrl, signupCountdown]);

  // Reset loading state if user returns from external OAuth or cancels modal/window
  useEffect(() => {
    const handleResetLoading = () => {
      setIsLoading(false);
    };
    window.addEventListener("pageshow", handleResetLoading);
    window.addEventListener("focus", handleResetLoading);
    return () => {
      window.removeEventListener("pageshow", handleResetLoading);
      window.removeEventListener("focus", handleResetLoading);
    };
  }, []);

  // Timer countdown for OTP resend
  useEffect(() => {
    if (cooldown <= 0) return;
    const interval = setInterval(() => {
      setCooldown((prev) => prev - 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [cooldown]);

  // Timer countdown for Recovery Code resend
  useEffect(() => {
    if (recoveryCooldown <= 0) return;
    const interval = setInterval(() => {
      setRecoveryCooldown((prev) => prev - 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [recoveryCooldown]);

  // Sync initial identifier & name if prefilled in query, sessionStorage, or localStorage
  useEffect(() => {
    if (typeof window !== "undefined") {
      const urlParams = new URLSearchParams(window.location.search);
      const queryEmail = (urlParams.get("email") || urlParams.get("identifier") || "").trim().toLowerCase();
      const queryName = (urlParams.get("name") || "").trim();
      const savedEmail = queryEmail || localStorage.getItem("officex_user_email") || sessionStorage.getItem("officex_user_email") || localStorage.getItem("officex_remembered_email");
      const savedName = queryName || localStorage.getItem("officex_user_name") || sessionStorage.getItem("officex_user_name");

      if (savedEmail && !identifier) {
        setIdentifier(savedEmail);
      }
      if (savedName && savedName !== "Commercial Account" && !successUserName) {
        setSuccessUserName(savedName);
      }
    }
  }, []);

  // Listen for Supabase active session (Google OAuth redirect & recovery link)
  useEffect(() => {
    const initialSearch = typeof window !== "undefined" ? window.location.search : "";
    const initialHash = typeof window !== "undefined" ? window.location.hash : "";
    const initialParams = new URLSearchParams(initialSearch);
    const hashParams = new URLSearchParams(initialHash.replace(/^#/, ""));
    const hashAccessToken = hashParams.get("access_token") || "";
    const hashRefreshToken = hashParams.get("refresh_token") || "";
    const hashType = hashParams.get("type") || "";
    const isRecoveryLanding =
      initialParams.get("reset") === "true" ||
      hashType === "recovery" ||
      initialHash.includes("type=recovery");

    if (isRecoveryLanding) {
      isRecoveryFlowRef.current = true;
      setIsRecoveryLinkMode(true);
      setIsRecoveryOpen(true);
      setRecoveryStep(3);
      if (typeof window !== "undefined" && initialHash) {
        window.history.replaceState(null, "", `${window.location.pathname}${initialSearch}`);
      }
    }

    const completeSupabaseOAuth = async (session: any) => {
      // Never auto-login when user is resetting their password via a recovery link
      if (isRecoveryFlowRef.current) return;
      if (!session?.user || oauthHandledRef.current) return;
      oauthHandledRef.current = true;

      if (typeof window !== "undefined" && window.location.hash) {
        window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
      }

      const u = session.user;
      const cleanEmail = (u.email || "").toLowerCase();
      const fullName = u.user_metadata?.full_name || u.user_metadata?.name || "";

      if (cleanEmail) {
        localStorage.setItem("officex_user_email", cleanEmail);
        sessionStorage.setItem("officex_user_email", cleanEmail);
        localStorage.setItem("officex_email_verified", "1");
      }
      if (u.phone) {
        localStorage.setItem("officex_user_mobile", u.phone);
        sessionStorage.setItem("officex_user_mobile", u.phone);
        localStorage.setItem("officex_phone_verified", "1");
      }
      if (fullName) {
        localStorage.setItem("officex_user_name", fullName);
        sessionStorage.setItem("officex_user_name", fullName);
      }

      let oauthSessionData: any = null;
      const clearSbTokens = async () => {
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

      if (!session.access_token) {
        await clearSbTokens();
        oauthHandledRef.current = false;
        setError("Google session expired. Please click Sign in with Google again.");
        setIsLoading(false);
        return;
      }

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
          const errData = await oauthRes.json().catch(() => ({}));
          await clearSbTokens();
          oauthHandledRef.current = false;
          setError(errData?.error || "Unable to complete Google sign-in. Please retry.");
          setIsLoading(false);
          return;
        }
        oauthSessionData = await oauthRes.json();
        // Clear browser-accessible Supabase JWT right after exchanging for HttpOnly server session (RR-23)
        await clearSbTokens();
      } catch {
        await clearSbTokens();
        oauthHandledRef.current = false;
        setError("Network error while verifying Google sign-in. Please retry.");
        setIsLoading(false);
        return;
      }

      await handleAuthSuccess(
        cleanEmail || u.phone || identifier,
        oauthSessionData?.user?.role || "Property Owner & Asset Manager",
        oauthSessionData?.memberships || [],
        oauthSessionData?.user?.name || fullName || cleanEmail.split("@")[0] || "Member",
        {
          redirectUrl: oauthSessionData?.redirect_url,
          needsContextChoice: oauthSessionData?.needs_context_choice,
          tenantAccess: oauthSessionData?.tenant_access,
          roleKey: oauthSessionData?.user?.role_key || oauthSessionData?.effective_role_key,
        }
      );
    };

    const checkSupabaseAuth = async () => {
      if (isRecoveryFlowRef.current) {
        try {
          if (hashAccessToken && hashRefreshToken) {
            const { data } = await supabase.auth.setSession({
              access_token: hashAccessToken,
              refresh_token: hashRefreshToken,
            });
            if (data?.session?.user?.email) {
              setRecoveryIdentifier(data.session.user.email);
            }
          } else {
            const { data: { session } } = await supabase.auth.getSession();
            if (session?.user?.email) {
              setRecoveryIdentifier(session.user.email);
            }
          }
        } catch {}
        return;
      }

      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.user) {
          await completeSupabaseOAuth(session);
          return;
        }
        // Fallback: if Supabase returned tokens in the URL hash before detectSessionInUrl settled
        if (hashAccessToken && hashRefreshToken && hashType !== "recovery") {
          const { data: restored, error: restoreErr } = await supabase.auth.setSession({
            access_token: hashAccessToken,
            refresh_token: hashRefreshToken,
          });
          if (!restoreErr && restored?.session?.user) {
            await completeSupabaseOAuth(restored.session);
            return;
          }
        }
        if (typeof window !== "undefined" && window.location.hash === "#") {
          window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
        }
      } catch (e) {
        console.error("Supabase session check error:", e);
      }
    };

    checkSupabaseAuth();

    const { data: authListener } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (event === "PASSWORD_RECOVERY") {
        isRecoveryFlowRef.current = true;
        setIsRecoveryLinkMode(true);
        setIsRecoveryOpen(true);
        setRecoveryStep(3);
        if (session?.user?.email) {
          setRecoveryIdentifier(session.user.email);
        }
        return;
      }
      if ((event === "SIGNED_IN" || event === "INITIAL_SESSION") && session?.user && !isRecoveryFlowRef.current) {
        await completeSupabaseOAuth(session);
      }
    });

    return () => {
      authListener.subscription.unsubscribe();
    };
  }, []);

  // --------------------------------------------------------------------------
  // STEP 1: Handle Identifier Submission (Discovery)
  // --------------------------------------------------------------------------
  const handleIdentifierSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setInfoMessage("");

    const clean = identifier.trim();
    if (!clean) {
      setError(
        lang === "hi"
          ? "कृपया एक वैध कार्य या व्यक्तिगत ईमेल दर्ज करें।"
          : "Enter a valid work or personal email address."
      );
      return;
    }

    if (!clean.includes("@")) {
      setError(
        lang === "hi"
          ? "कृपया अपना ईमेल पता दर्ज करें। मोबाइल सत्यापन उपलब्ध नहीं है।"
          : "Please enter your email address to continue. Phone SMS/WhatsApp verification is currently offline."
      );
      return;
    }

    setIsLoading(true);

    try {
      const res = await fetch("/api/auth/discover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: clean })
      });

      const data = await res.json();

      if (!res.ok) {
        if (res.status === 404 || data.not_registered || data.user_exists === false) {
          setUserNotFound(true);
          setNotFoundEmail(clean);
          setSignupCountdown(10);
          try { sessionStorage.setItem("officex_signup_email", clean); } catch {}
          const signupTarget = isRentRollContext
            ? `/signup?context=rent-roll&redirect=${encodeURIComponent(safeRedirect)}`
            : `/signup?redirect=${encodeURIComponent(safeRedirect)}`;
          setSignupRedirectUrl(signupTarget);
          setError(""); // Clear generic error to ensure no duplicate banner is shown
          setIsLoading(false);
          return;
        }

        setError(data.error || "Please enter a valid work or personal email address.");
        setIsLoading(false);
        return;
      }

      setUserNotFound(false);
      setAuthType("email");
      if (data.user_name) {
        setSuccessUserName(data.user_name);
      }
      setMaskedId(data.masked || maskIdentifier(clean));

      if (data.is_google_only || data.is_google_user) {
        setIsGoogleAccount(true);
      } else {
        setIsGoogleAccount(false);
      }

      // 0. Account registered with Google Sign-In only (never created an email password)
      if (data.next === "google" || data.is_google_only) {
        setStep("google_account");
        setIsLoading(false);
        return;
      }

      // 1. Enterprise SSO
      if (data.next === "sso") {
        setSsoDomain(data.domain || clean.split("@")[1] || "company.com");
        setSsoOrgName(data.org_name || "Enterprise Partner");
        setSsoProvider(data.sso_provider || "Enterprise SAML / OIDC");
        setSsoUrl(data.sso_url || "#");
        setStep("sso");
      }
      // 2. One-time Code (Email OTP)
      else if (data.next === "code") {
        setChannel("email");
        try {
          const sendRes = await fetch("/api/auth/code/send", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ identifier: clean, channel: "email" }),
          });
          const sendData = await sendRes.json();
          if (sendRes.ok) {
            setStep("code");
            setCooldown(sendData.cooldown || 30);
            if (sendData.masked) setMaskedId(sendData.masked);
            setInfoMessage(
              lang === "hi"
                ? `सत्यापन कोड ${sendData.masked || maskedId} पर भेजा गया।`
                : `Verification code dispatched to ${sendData.masked || maskedId}.`
            );
          } else {
            setError(sendData.error || "Unable to dispatch verification code. Please retry or sign in with Google.");
          }
        } catch {
          setError("Network error while dispatching verification code. Please retry or sign in with Google.");
        }
      }
      // 3. Password (Reserved for Super Admin)
      else if (data.next === "password") {
        setStep("password");
      } else {
        setError("Unable to process sign in. Please continue with Google.");
      }
    } catch (err) {
      setError("Unable to connect to authentication services. Please check your network connection.");
    } finally {
      setIsLoading(false);
    }
  };

  // --------------------------------------------------------------------------
  // STEP 2A: Handle Password Authentication
  // --------------------------------------------------------------------------
  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) {
      setError(lang === "hi" ? "कृपया अपना पासवर्ड दर्ज करें।" : "Enter your password to continue.");
      return;
    }

    setIsLoading(true);
    setError("");

    try {
      const res = await fetch("/api/auth/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identifier: identifier.trim(),
          password
        })
      });

      const data = await res.json();

      if (!res.ok) {
        if (data.is_google_account) {
          setIsGoogleAccount(true);
          setStep("google_account");
          setError(data.error || "This account was registered with Google. Please sign in using Google.");
          setIsLoading(false);
          return;
        }
        setError(data.error || "Incorrect password. Please verify and try again.");
        setIsLoading(false);
        return;
      }

      if (data.mfa_required) {
        setIsLoading(false);
        setStep("mfa");
        return;
      }

      const normInput = identifier.trim().toLowerCase();
      const isSuperAdmin =
        normInput === "admin@gmail.com" ||
        normInput === "medistationlifecare@gmail.com" ||
        data.user?.role === "super_admin" ||
        data.user?.role === "Super Administrator";

      if (isSuperAdmin) {
        if (typeof window !== "undefined") {
          localStorage.setItem("officex_user_email", normInput);
        }
        setStep("signed_in_success");
        setTimeout(() => {
          window.location.href = "/admin";
        }, 300);
        return;
      }

      // Standard commercial users: clear any leftover admin flag
      if (typeof window !== "undefined") {
        localStorage.removeItem("officex_admin");
        sessionStorage.removeItem("officex_admin");
        document.cookie = "officex_admin=; path=/; expires=Thu, 01 Jan 1970 00:00:01 GMT";
      }

      if (data.memberships && data.memberships.length > 0) {
        setMemberships(data.memberships);
        setSelectedMembershipId(data.memberships[0].id);
      }

      await handleAuthSuccess(
        data.user?.identifier || identifier,
        data.user?.role || "Commercial Member",
        data.memberships,
        data.user?.name || successUserName,
        {
          redirectUrl: data.redirect_url,
          needsContextChoice: data.needs_context_choice,
          tenantAccess: data.tenant_access,
          roleKey: data.user?.role_key || data.effective_role_key,
        }
      );
    } catch (err) {
      setError("Connection error during sign-in. Please retry.");
    } finally {
      setIsLoading(false);
    }
  };

  // Reusable verification code dispatcher calling /api/auth/code/send (Email only)
  const sendVerificationCode = async (targetChannel: "email" = "email") => {
    setIsLoading(true);
    setError("");
    try {
      const res = await fetch("/api/auth/code/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier, channel: "email" }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to dispatch verification email.");
        return false;
      }
      setChannel("email");
      setCooldown(data.cooldown || 30);
      if (data.masked) setMaskedId(data.masked);
      setInfoMessage(
        lang === "hi"
          ? `हमने ${data.masked || maskedId} पर ईमेल द्वारा सत्यापन कोड भेजा है।`
          : `Verification code dispatched to your email (${data.masked || maskedId}).`
      );
      return true;
    } catch {
      setError("Network connection issue while sending verification email.");
      return false;
    } finally {
      setIsLoading(false);
    }
  };

  // Switch to Email OTP code
  const handleSwitchToEmailCode = async () => {
    const ok = await sendVerificationCode("email");
    if (ok) {
      setStep("code");
    }
  };

  // --------------------------------------------------------------------------
  // STEP 2B: Handle OTP Digit Change & Verification
  // --------------------------------------------------------------------------
  const handleOtpChange = (index: number, val: string) => {
    if (!/^\d*$/.test(val)) return;

    const newDigits = [...otpDigits];
    newDigits[index] = val.slice(-1);
    setOtpDigits(newDigits);

    if (val && index < 5) {
      otpInputRefs.current[index + 1]?.focus();
    }

    if (index === 5 && val) {
      const fullCode = newDigits.join("");
      if (fullCode.length === 6) {
        verifyOtpCode(fullCode);
      }
    }
  };

  const handleOtpKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace" && !otpDigits[index] && index > 0) {
      otpInputRefs.current[index - 1]?.focus();
    }
  };

  const handleOtpPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6);
    if (!pasted) return;

    const newDigits = [...otpDigits];
    for (let i = 0; i < 6; i++) {
      newDigits[i] = pasted[i] || "";
    }
    setOtpDigits(newDigits);

    if (pasted.length === 6) {
      verifyOtpCode(pasted);
    } else {
      otpInputRefs.current[pasted.length]?.focus();
    }
  };

  const verifyOtpCode = async (code: string) => {
    setIsLoading(true);
    setError("");

    try {
      const res = await fetch("/api/auth/code/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identifier: identifier.trim(),
          code
        })
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.error || "Invalid or expired verification code.");
        setIsLoading(false);
        return;
      }

      if (data.mfa_required) {
        setIsLoading(false);
        setStep("mfa");
        return;
      }

      const normInput = identifier.trim().toLowerCase();
      const isSuperAdmin =
        normInput === "admin@gmail.com" ||
        normInput === "medistationlifecare@gmail.com" ||
        data.user?.role === "super_admin" ||
        data.user?.role === "Super Administrator";

      if (isSuperAdmin) {
        if (typeof window !== "undefined") {
          localStorage.setItem("officex_user_email", normInput);
        }
        setStep("signed_in_success");
        setTimeout(() => {
          window.location.href = "/admin";
        }, 300);
        return;
      }

      // Standard commercial users: clear any leftover admin flag
      if (typeof window !== "undefined") {
        localStorage.removeItem("officex_admin");
        sessionStorage.removeItem("officex_admin");
        document.cookie = "officex_admin=; path=/; expires=Thu, 01 Jan 1970 00:00:01 GMT";
      }

      if (data.memberships && data.memberships.length > 0) {
        setMemberships(data.memberships);
        setSelectedMembershipId(data.memberships[0].id);
      }

      await handleAuthSuccess(
        data.user?.identifier || identifier,
        data.user?.role || "Commercial Member",
        data.memberships,
        data.user?.name || successUserName,
        {
          redirectUrl: data.redirect_url,
          needsContextChoice: data.needs_context_choice,
          tenantAccess: data.tenant_access,
          roleKey: data.user?.role_key || data.effective_role_key,
        }
      );
    } catch (err) {
      setError("Failed to verify code. Please check your network.");
    } finally {
      setIsLoading(false);
    }
  };

  // --------------------------------------------------------------------------
  // STEP 3: Handle MFA Verification (TOTP Authenticator)
  // --------------------------------------------------------------------------
  const handleMfaChange = (index: number, val: string) => {
    if (!/^\d*$/.test(val)) return;

    const newDigits = [...mfaDigits];
    newDigits[index] = val.slice(-1);
    setMfaDigits(newDigits);

    if (val && index < 5) {
      mfaInputRefs.current[index + 1]?.focus();
    }

    if (index === 5 && val) {
      const fullCode = newDigits.join("");
      if (fullCode.length === 6) {
        verifyMfaCode(fullCode);
      }
    }
  };

  const handleMfaKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace" && !mfaDigits[index] && index > 0) {
      mfaInputRefs.current[index - 1]?.focus();
    }
  };

  const verifyMfaCode = async (code: string) => {
    setIsLoading(true);
    setError("");

    try {
      const res = await fetch("/api/auth/mfa/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identifier: identifier.trim(),
          code,
          trust_device: trustDevice
        })
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.error || "Invalid authenticator code. Please retry.");
        setIsLoading(false);
        return;
      }

      const normInput = identifier.trim().toLowerCase();
      const isSuperAdmin =
        normInput === "admin@gmail.com" ||
        normInput === "medistationlifecare@gmail.com" ||
        data.user?.role === "super_admin" ||
        data.user?.role === "Super Administrator";

      if (isSuperAdmin) {
        if (typeof window !== "undefined") {
          localStorage.setItem("officex_user_email", normInput);
        }
        setStep("signed_in_success");
        setTimeout(() => {
          window.location.href = "/admin";
        }, 300);
        return;
      }

      // Standard commercial users: clear any leftover admin flag
      if (typeof window !== "undefined") {
        localStorage.removeItem("officex_admin");
        sessionStorage.removeItem("officex_admin");
        document.cookie = "officex_admin=; path=/; expires=Thu, 01 Jan 1970 00:00:01 GMT";
      }

      if (data.memberships && data.memberships.length > 0) {
        setMemberships(data.memberships);
        setSelectedMembershipId(data.memberships[0].id);
      }

      await handleAuthSuccess(
        data.user?.identifier || identifier,
        data.user?.role || "Commercial Member",
        data.memberships,
        data.user?.name || successUserName,
        {
          redirectUrl: data.redirect_url,
          needsContextChoice: data.needs_context_choice,
          tenantAccess: data.tenant_access,
        }
      );
    } catch (err) {
      setError("Failed to verify authenticator code.");
    } finally {
      setIsLoading(false);
    }
  };

  // --------------------------------------------------------------------------
  // Handle Authentication Success & Context Resolution
  // --------------------------------------------------------------------------
  const handleAuthSuccess = async (
    userEmailOrPhone: string,
    roleName: string,
    availableMemberships?: WorkspaceMembership[],
    userNameParam?: string,
    authOptions?: {
      redirectUrl?: string | null;
      needsContextChoice?: boolean;
      roleKey?: string | null;
      tenantAccess?: {
        isTenant?: boolean;
        isPureTenant?: boolean;
        primaryOccupant?: { id?: string; occupant_name?: string } | null;
      } | null;
    }
  ) => {
    setIsLoading(true);
    setInfoMessage(lang === "hi" ? "सत्यापित किया जा रहा है..." : "Verifying account & active subscription...");

    const cleanVal = userEmailOrPhone.trim().toLowerCase();
    const isEmail = cleanVal.includes("@") && !cleanVal.endsWith("@officex.pro");
    const verifiedRoleKey = normalizeRoleKey(authOptions?.roleKey || roleName || "owner");

    if (typeof window !== "undefined") {
      sessionStorage.setItem("officex_session_active", "1");
      localStorage.setItem("officex_session_active", "1");

      // Purge any legacy browser-readable auth, role, or admin keys (RR-23)
      for (const staleKey of ["officex_auth", "officex_user_role", "officex_role_key", "officex_role", "officex_admin"]) {
        localStorage.removeItem(staleKey);
        sessionStorage.removeItem(staleKey);
        if (document.cookie.includes(`${staleKey}=`)) {
          clearAuthCookie(staleKey);
        }
      }

      // Clear any stale delegated/cross-org override from previous sessions
      localStorage.removeItem("officex_org_id");
      sessionStorage.removeItem("officex_org_id");
      document.cookie = "officex_org_id=; path=/; expires=Thu, 01 Jan 1970 00:00:01 GMT; SameSite=Lax";

      let rawName = userNameParam || successUserName;
      if (rawName && /[a-zA-Z]/.test(rawName)) {
        localStorage.setItem("officex_user_name", rawName.trim());
        sessionStorage.setItem("officex_user_name", rawName.trim());
      }

      const previousEmail = (typeof window !== "undefined" ? (localStorage.getItem("officex_user_email") || "") : "").toLowerCase().trim();
      if (previousEmail && previousEmail !== cleanVal && !previousEmail.endsWith("@officex.pro")) {
        // Clear previous user's cached onboarding and properties for a fresh new account login
        localStorage.removeItem("officex_onboarding_completed");
        sessionStorage.removeItem("officex_onboarding_completed");
        localStorage.removeItem("officex_property_id");
        localStorage.removeItem("officex_property_name");
        localStorage.removeItem("officex_user_properties");
        document.cookie = "officex_onboarding_completed=0; path=/; max-age=0";
      }

      if (isEmail) {
        sessionStorage.setItem("officex_user_email", cleanVal);
        localStorage.setItem("officex_user_email", cleanVal);
        localStorage.setItem("officex_email_verified", "1");
        setAuthCookie("officex_user_email", cleanVal, 86400 * 7);
      } else if (/^\+?[0-9\s-]+$/.test(cleanVal)) {
        sessionStorage.setItem("officex_user_mobile", cleanVal);
        localStorage.setItem("officex_user_mobile", cleanVal);
        sessionStorage.setItem("officex_user_phone", cleanVal);
        localStorage.setItem("officex_user_phone", cleanVal);
        localStorage.setItem("officex_phone_verified", "1");
      }

      setAuthCookie("officex_session_active", "1", 86400 * 7);
    }

    const normalizedEmail = (userEmailOrPhone || "").trim().toLowerCase();
    // Only redirect to /admin if the user explicitly logged in as admin@gmail.com with Super Admin credentials
    const isStrictSuperAdmin =
      (normalizedEmail === "admin@gmail.com" || normalizedEmail === "medistationlifecare@gmail.com") &&
      roleName.toLowerCase().includes("super_admin");

    if (isStrictSuperAdmin) {
      // Server sets HttpOnly signed officex_session_token + officex_admin/officex_role (RR-23); do not store role/admin flags in JS storage or non-HttpOnly cookies.
      setStep("signed_in_success");
      setTimeout(() => {
        window.location.href = "/admin";
      }, 300);
      return;
    }

    // Standard commercial users (including Google sign-in): clear any legacy admin flags
    if (typeof window !== "undefined") {
      localStorage.removeItem("officex_admin");
      sessionStorage.removeItem("officex_admin");
      if (localStorage.getItem("officex_role") === "super_admin") {
        localStorage.removeItem("officex_role");
      }
      if (document.cookie.includes("officex_admin=")) {
        clearAuthCookie("officex_admin");
      }
    }

    // Authoritative Subscription & Quota Check BEFORE redirect
    let isUserSubscribed = false;
    let userSubscribedSqft = 0;
    let userPortfolioSqft = 0;
    let userPlan = "none";

    if (isEmail) {
      try {
        const subRes = await fetch('/api/subscription/status', { headers: { 'x-user-email': cleanVal } });
        if (subRes.ok) {
          const subData = await subRes.json();
          if (subData?.subscribed && subData.plan !== "none" && subData.plan !== "free") {
            isUserSubscribed = true;
            userPlan = subData.plan || "commercial-suite";
            userSubscribedSqft = Number(subData.subscribed_sqft) || 0;
            userPortfolioSqft = Number(subData.totalPortfolioSqft) || 0;
          }
        }
      } catch (err) {
        console.warn("Subscription status verification error:", err);
      }

      // Check current portfolio area if not returned
      if (isUserSubscribed && userPortfolioSqft === 0) {
        try {
          const areaRes = await fetch("/api/subscription/portfolio-area");
          if (areaRes.ok) {
            const areaJson = await areaRes.json();
            if (areaJson.totalPortfolioSqft) {
              userPortfolioSqft = Number(areaJson.totalPortfolioSqft);
            }
          }
        } catch {}
      }

      if (typeof window !== "undefined") {
        if (isUserSubscribed) {
          localStorage.setItem("officex_subscription", "active");
          sessionStorage.setItem("officex_subscription", "active");
          localStorage.setItem("officex_owner_subscribed", "true");
          localStorage.setItem("officex_subscription_status", "active");
          localStorage.setItem("officex_subscription_plan", userPlan);
          localStorage.setItem("officex_subscribed_sqft", String(userSubscribedSqft));
          sessionStorage.setItem("officex_subscribed_sqft", String(userSubscribedSqft));
          localStorage.setItem("officex_total_portfolio_sqft", String(userPortfolioSqft));
          sessionStorage.setItem("officex_total_portfolio_sqft", String(userPortfolioSqft));
          localStorage.setItem(`officex_sub_${cleanVal}`, "active");
          sessionStorage.setItem(`officex_sub_${cleanVal}`, "active");

          document.cookie = "officex_subscription=active; path=/; max-age=2592000; SameSite=Lax";
          document.cookie = "officex_owner_subscribed=true; path=/; max-age=2592000; SameSite=Lax";
          document.cookie = `officex_sub_${encodeURIComponent(cleanVal)}=active; path=/; max-age=2592000; SameSite=Lax`;
        } else {
          // Strictly unsubscribed: clear all subscription indicators
          localStorage.removeItem("officex_subscription");
          sessionStorage.removeItem("officex_subscription");
          localStorage.removeItem("officex_owner_subscribed");
          localStorage.removeItem("officex_subscription_status");
          sessionStorage.removeItem("officex_subscription_status");
          localStorage.removeItem("officex_rentroll_subscribed");
          localStorage.removeItem("officex_subscription_plan");
          localStorage.removeItem("officex_selected_plan");
          localStorage.setItem("officex_subscribed_sqft", "0");
          sessionStorage.setItem("officex_subscribed_sqft", "0");
          localStorage.setItem(`officex_sub_${cleanVal}`, "inactive");
          sessionStorage.setItem(`officex_sub_${cleanVal}`, "inactive");

          document.cookie = "officex_subscription=; path=/; expires=Thu, 01 Jan 1970 00:00:01 GMT; SameSite=Lax";
          document.cookie = "officex_owner_subscribed=; path=/; expires=Thu, 01 Jan 1970 00:00:01 GMT; SameSite=Lax";
          document.cookie = `officex_sub_${encodeURIComponent(cleanVal)}=; path=/; expires=Thu, 01 Jan 1970 00:00:01 GMT; SameSite=Lax`;
        }
      }
    }

    const storedName = (typeof window !== "undefined" && (localStorage.getItem("officex_user_name") || sessionStorage.getItem("officex_user_name"))) || "";
    setSuccessUserName(storedName || userEmailOrPhone.split("@")[0] || "Member");

    // Read stored OAuth redirect and context (restores destination after Google OAuth)
    const storedRedirect = (typeof window !== "undefined" && (
      sessionStorage.getItem("officex_oauth_redirect") ||
      localStorage.getItem("officex_oauth_redirect") ||
      getAuthCookie("officex_oauth_redirect")
    )) || "";

    const storedContext = (typeof window !== "undefined" && (
      sessionStorage.getItem("officex_oauth_context") ||
      localStorage.getItem("officex_oauth_context") ||
      getAuthCookie("officex_oauth_context")
    )) || "";

    // Clean up temporary OAuth markers once consumed
    if (typeof window !== "undefined") {
      localStorage.removeItem("officex_oauth_redirect");
      sessionStorage.removeItem("officex_oauth_redirect");
      localStorage.removeItem("officex_oauth_context");
      sessionStorage.removeItem("officex_oauth_context");
      clearAuthCookie("officex_oauth_redirect");
      clearAuthCookie("officex_oauth_context");
    }

    const explicitRedirect = initialRedirect || storedRedirect || "";
    const tenantAccess = authOptions?.tenantAccess;
    const isPureTenant = Boolean(tenantAccess?.isPureTenant);
    const hasTenantAccess = Boolean(tenantAccess?.isTenant);

    if (typeof window !== "undefined") {
      if (isPureTenant || (hasTenantAccess && explicitRedirect.startsWith("/portal"))) {
        if (tenantAccess?.primaryOccupant?.id) {
          localStorage.setItem("officex_tenant_occupant_id", tenantAccess.primaryOccupant.id);
          sessionStorage.setItem("officex_tenant_occupant_id", tenantAccess.primaryOccupant.id);
          document.cookie = `officex_tenant_occupant_id=${encodeURIComponent(tenantAccess.primaryOccupant.id)}; path=/; max-age=604800; SameSite=Lax`;
        }
        if (tenantAccess?.primaryOccupant?.occupant_name) {
          localStorage.setItem("officex_tenant_name", tenantAccess.primaryOccupant.occupant_name);
        }
      } else if (hasTenantAccess && tenantAccess?.primaryOccupant?.id) {
        const dualRoleKey = isRestrictedDelegatedRole(verifiedRoleKey) ? verifiedRoleKey : "owner";
        localStorage.setItem("officex_tenant_occupant_id", tenantAccess.primaryOccupant.id);
        sessionStorage.setItem("officex_tenant_occupant_id", tenantAccess.primaryOccupant.id);
        document.cookie = `officex_tenant_occupant_id=${encodeURIComponent(tenantAccess.primaryOccupant.id)}; path=/; max-age=604800; SameSite=Lax`;
        localStorage.setItem("officex_active_portal", dualRoleKey);
      } else {
        // Non-tenant users must never carry stale tenant context
        localStorage.removeItem("officex_tenant_occupant_id");
        sessionStorage.removeItem("officex_tenant_occupant_id");
        localStorage.removeItem("officex_tenant_name");
        document.cookie = "officex_tenant_occupant_id=; path=/; expires=Thu, 01 Jan 1970 00:00:01 GMT";
        const effectiveStoredRoleKey = isStrictSuperAdmin
          ? "super_admin"
          : (verifiedRoleKey === "tenant" ? "owner" : verifiedRoleKey);
        localStorage.setItem("officex_active_portal", effectiveStoredRoleKey);
        sessionStorage.setItem("officex_active_portal", effectiveStoredRoleKey);
      }
    }

    const activeNonAdminRoleKey = isStrictSuperAdmin
      ? "super_admin"
      : (isPureTenant ? "tenant" : verifiedRoleKey);
    const defaultRoleHome = getRoleHomeDashboard(activeNonAdminRoleKey);

    // Respect explicit deep link redirect first (e.g. ?redirect=/portal or ?redirect=/operate)
    if (
      explicitRedirect &&
      !explicitRedirect.startsWith("/login") &&
      !explicitRedirect.startsWith("/signup") &&
      !explicitRedirect.startsWith("/onboarding")
    ) {
      if (explicitRedirect.startsWith("/portal") && !hasTenantAccess) {
        setStep("signed_in_success");
        setTimeout(() => {
          window.location.href = defaultRoleHome;
        }, 300);
        return;
      }
      const explicitPathOnly = explicitRedirect.split("?")[0];
      let explicitDest = (explicitRedirect.startsWith("/admin") && !isStrictSuperAdmin)
        ? defaultRoleHome
        : explicitRedirect;
      if (!isStrictSuperAdmin && isRestrictedDelegatedRole(activeNonAdminRoleKey) && !canRoleAccessPath(activeNonAdminRoleKey, explicitPathOnly)) {
        explicitDest = defaultRoleHome;
      }
      setStep("signed_in_success");
      setTimeout(() => {
        window.location.href = explicitDest;
      }, 300);
      return;
    }

    // Invited tenants logging in normally via /login see Workspace Chooser:
    // Tenant Dashboard alongside FM Marketplace, Office Marketplace, and Rent Roll / SaaS tools.
    if (
      hasTenantAccess &&
      availableMemberships &&
      availableMemberships.length > 1
    ) {
      setMemberships(availableMemberships);
      setSelectedMembershipId(availableMemberships[0].id);
      setStep("workspace_chooser");
      setIsLoading(false);
      return;
    }

    // Restricted third-party delegated users (PM, FM, Leasing, Auditor) always land on their isolated home console
    if (!isStrictSuperAdmin && isRestrictedDelegatedRole(activeNonAdminRoleKey)) {
      setStep("signed_in_success");
      setTimeout(() => {
        window.location.href = defaultRoleHome;
      }, 300);
      return;
    }

    // Determine target destination
    const targetCandidate = explicitRedirect || safeRedirect || "";
    const isFromRentRoll =
      storedContext === "rent-roll" ||
      isRentRollContext ||
      targetCandidate.includes("rent-roll");

    let destination = "";
    if (isFromRentRoll) {
      if (isUserSubscribed) {
        // Subscribed user can go straight to the active Rent Roll workspace
        destination = (targetCandidate && !targetCandidate.startsWith("/login") && !targetCandidate.startsWith("/signup"))
          ? targetCandidate
          : "/dashboard/owner";
      } else {
        // Unsubscribed user returns to the Rent Roll landing page so they see their logged-in state and can subscribe!
        destination = "/operate/rent-roll";
      }
    } else if (targetCandidate && !targetCandidate.startsWith("/signup") && !targetCandidate.startsWith("/login") && !targetCandidate.startsWith("/onboarding")) {
      destination = (targetCandidate.startsWith("/admin") && !isStrictSuperAdmin) ? "/dashboard" : targetCandidate;
    } else {
      destination = "/dashboard";
    }

    setStep("signed_in_success");
    setTimeout(() => {
      window.location.href = destination;
    }, 300);
    return;
  };

  const handleSelectRole = async (r: SpecRoleItem) => {
    try {
      await fetch("/api/session/context", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspace_url: r.dashboardUrl || "/dashboard/owner",
          role: r.label,
        }),
      });
    } catch {}
    setIsRoleModalOpen(false);
    setStep("signed_in_success");
    setTimeout(() => {
      window.location.href = r.dashboardUrl || "/dashboard/owner";
    }, 400);
  };

  // --------------------------------------------------------------------------
  // Handle Onboarding / Create New Organization (No Workspace Yet)
  // --------------------------------------------------------------------------
  const handleCreateNewOrg = () => {
    setIsSettingUpOrg(true);
    const orgName = setupOrgName.trim() || `${successUserName || "My"}'s Commercial Asset`;
    const propName = setupPropertyName.trim() || "Commercial Tower 1";
    const city = (setupCity === "CUSTOM" && customSetupCity.trim()) ? customSetupCity.trim() : setupCity || "Pan-India";

    const roleTitle = setupRole === "owner"
      ? "Property Owner & Asset Manager"
      : setupRole === "broker"
        ? "Broker / Channel Partner"
        : setupRole === "vendor"
          ? "Facility / Service Vendor"
          : "Corporate Tenant / Occupier";

    const workspaceUrl = setupRole === "owner"
      ? "/properties"
      : setupRole === "broker"
        ? "/leasing"
        : setupRole === "vendor"
          ? "/vendor"
          : "/tenant";

    const newMembership: WorkspaceMembership = {
      id: `mem_${Date.now()}`,
      orgId: `org_${Date.now()}`,
      orgName,
      role: roleTitle,
      roleCode: setupRole === "owner" ? "OWNER" : setupRole === "broker" ? "LEASING" : setupRole === "vendor" ? "VENDOR" : "TENANT",
      workspaceTitle: setupRole === "owner" ? "Commercial Asset Desk" : setupRole === "broker" ? "Leasing Broker CRM" : setupRole === "vendor" ? "Vendor Hub" : "Corporate Workplace",
      workspaceUrl,
      propertyScope: `${propName} · ${city}`,
      badge: setupRole === "owner" ? "Asset Owner" : setupRole === "broker" ? "Leasing" : setupRole === "vendor" ? "Vendor" : "Tenant",
      badgeColor: "bg-blue-500/20 text-blue-700 border-blue-400/30",
      isLastUsed: true
    };

    const userProp = {
      id: `prop-${Date.now()}`,
      name: propName,
      type: "Commercial Office",
      city: city,
      state: city.toLowerCase().includes("delhi") ? "Delhi" : city.toLowerCase().includes("mumbai") ? "Maharashtra" : "India",
      totalArea: 15000,
      grade: "Grade A",
      inviteCode: `OX-${Math.floor(1000 + Math.random() * 9000)}`,
      ownerName: orgName || successUserName || "Commercial Asset Owner",
      createdAt: new Date().toISOString()
    };

    if (typeof window !== "undefined") {
      localStorage.setItem("officex_active_org", orgName);
      localStorage.setItem("officex_property_city", city);
      localStorage.setItem("officex_user_properties", "[]");
    }

    handleSelectWorkspace(newMembership);
  };

  // --------------------------------------------------------------------------
  // Handle Workspace Selection (Context Switch)
  // --------------------------------------------------------------------------
  const handleSelectWorkspace = async (membership: WorkspaceMembership) => {
    const isTenantChoice =
      membership.roleCode === "TENANT" || membership.workspaceUrl.startsWith("/portal");
    const roleKeyToStore = isTenantChoice
      ? "tenant"
      : membership.roleCode === "ADMIN"
      ? "super_admin"
      : membership.roleCode === "PM"
      ? "property_manager"
      : membership.roleCode === "FM"
      ? "facility_manager"
      : membership.roleCode === "LEASING"
      ? "leasing_manager"
      : membership.roleCode === "AUDITOR"
      ? "auditor"
      : "owner";

    if (typeof window !== "undefined") {
      sessionStorage.setItem("officex_dashboard", membership.workspaceUrl);
      sessionStorage.setItem("officex_active_portal", membership.workspaceUrl.replace("/", ""));
      sessionStorage.setItem("officex_active_org", membership.orgName);

      localStorage.setItem("officex_dashboard", membership.workspaceUrl);
      localStorage.setItem("officex_active_portal", membership.workspaceUrl.replace("/", ""));
      localStorage.setItem("officex_active_org", membership.orgName);

      if (isTenantChoice) {
        try {
          const parsedUrl = new URL(membership.workspaceUrl, window.location.origin);
          const occParam = parsedUrl.searchParams.get("occupant_id");
          if (occParam) {
            localStorage.setItem("officex_tenant_occupant_id", occParam);
            sessionStorage.setItem("officex_tenant_occupant_id", occParam);
            document.cookie = `officex_tenant_occupant_id=${encodeURIComponent(occParam)}; path=/; max-age=604800; SameSite=Lax`;
          }
        } catch {}
      }

      if (rememberChoice) {
        localStorage.setItem("officex_default_workspace", membership.id);
      }

      document.cookie = `officex_dashboard=${encodeURIComponent(membership.workspaceUrl)}; path=/; max-age=604800; SameSite=Lax`;
    }

    try {
      await fetch("/api/session/context", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          membership_id: membership.id,
          workspace_url: membership.workspaceUrl,
          role: membership.role,
          org_name: membership.orgName
        })
      });
    } catch {
      // Non-blocking
    }

    let destination = membership.workspaceUrl || "/dashboard/owner";
    if (
      !isTenantChoice &&
      initialRedirect &&
      !initialRedirect.startsWith("/login") &&
      !initialRedirect.startsWith("/signup") &&
      !initialRedirect.startsWith("/onboarding") &&
      (!isRestrictedDelegatedRole(roleKeyToStore) || canRoleAccessPath(roleKeyToStore, initialRedirect.split("?")[0]))
    ) {
      destination = initialRedirect;
    }

    setStep("signed_in_success");
    setTimeout(() => {
      window.location.href = destination;
    }, 450);
  };

  // --------------------------------------------------------------------------
  // Social OAuth (Google via Supabase)
  // --------------------------------------------------------------------------
  const handleOAuthSignIn = async (provider: "google" = "google") => {
    setIsLoading(true);
    setError("");
    setInfoMessage(lang === "hi" ? "Google से जुड़ रहा है..." : "Connecting to Google...");

    try {
      const activeCtx = isRentRollContext ? "rent-roll" : isOperateContext ? "operate" : isFmContext ? "fm" : "marketplace";
      const targetDestination = (safeRedirect && !safeRedirect.startsWith("/login") && !safeRedirect.startsWith("/signup") && !safeRedirect.startsWith("/admin"))
        ? safeRedirect
        : (isRentRollContext ? "/operate/rent-roll" : "/dashboard");

      if (typeof window !== "undefined") {
        setAuthCookie("officex_oauth_context", activeCtx, 7200);
        setAuthCookie("officex_oauth_redirect", targetDestination, 7200);
        localStorage.setItem("officex_oauth_context", activeCtx);
        localStorage.setItem("officex_oauth_redirect", targetDestination);
        sessionStorage.setItem("officex_oauth_context", activeCtx);
        sessionStorage.setItem("officex_oauth_redirect", targetDestination);
        if (isRentRollContext) {
          setAuthCookie("officex_last_rent_roll", "1", 7200);
          setAuthCookie("officex_oauth_role", "owner", 7200);
          localStorage.setItem("officex_oauth_role", "owner");
          sessionStorage.setItem("officex_oauth_role", "owner");
        }
      }

      const redirectUrl = typeof window !== "undefined"
        ? `${window.location.origin}/login`
        : "https://www.officex.pro/login";

      const { data, error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: redirectUrl,
        },
      });

      if (oauthError) {
        if (oauthError.message?.toLowerCase().includes("not enabled") || oauthError.message?.toLowerCase().includes("unsupported")) {
          setError(
            lang === "hi"
              ? "कृपया Supabase डैशबोर्ड में Google प्रदाता सक्षम करें।"
              : "Google provider is not yet enabled in your Supabase Dashboard. Please paste your Client ID and Secret in Supabase -> Authentication -> Providers -> Google."
          );
        } else {
          setError(oauthError.message || "Failed to initiate Google sign in.");
        }
        setIsLoading(false);
        return;
      }

      if (data?.url) {
        // Safety timeout to reset spinner if user returns / cancels without page reload
        setTimeout(() => {
          setIsLoading(false);
        }, 6000);
        window.location.href = data.url;
      } else {
        setIsLoading(false);
      }
    } catch (err: any) {
      setError(err?.message || "Failed to connect to Google authentication.");
      setIsLoading(false);
    }
  };

  // --------------------------------------------------------------------------
  // Self-Serve Account Recovery Hub Handlers (3-Step Verified Flow)
  // --------------------------------------------------------------------------
  const handleStartRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = recoveryIdentifier.trim().toLowerCase();
    if (!clean || !clean.includes("@")) {
      setError(lang === "hi" ? "कृपया अपना पंजीकृत ईमेल पता दर्ज करें।" : "Enter your registered email address.");
      return;
    }

    setIsLoading(true);
    setError("");
    setInfoMessage("");

    try {
      const res = await fetch("/api/auth/recover/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: clean })
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to send recovery code. Please retry.");
        setIsLoading(false);
        return;
      }
      setRecoveryStep(2);
      setRecoveryCooldown(60);
      setInfoMessage(data.message || (lang === "hi" ? "6-अंकीय सत्यापन कोड भेजा गया है।" : "A 6-digit recovery code has been dispatched."));
    } catch (err) {
      setError("Recovery service unavailable. Please retry.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleVerifyRecoveryCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = recoveryCode.trim();
    if (!cleanCode || cleanCode.length !== 6) {
      setError(lang === "hi" ? "कृपया 6-अंकीय सत्यापन कोड दर्ज करें।" : "Enter the complete 6-digit recovery code.");
      return;
    }

    setIsLoading(true);
    setError("");
    setInfoMessage("");

    try {
      const res = await fetch("/api/auth/recover/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identifier: recoveryIdentifier.trim(),
          code: cleanCode
        })
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Invalid or expired recovery code. Please check your email or resend.");
        setIsLoading(false);
        return;
      }

      // Code verified successfully! Now show the password update screen
      setRecoveryStep(3);
      setInfoMessage(lang === "hi" ? "कोड सत्यापित! कृपया नया पासवर्ड सेट करें।" : "Code verified successfully. Please set your new password.");
    } catch (err) {
      setError("Verification service error. Please retry.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleResendRecoveryCode = async () => {
    if (recoveryCooldown > 0 || !recoveryIdentifier) return;
    setIsLoading(true);
    setError("");
    try {
      const res = await fetch("/api/auth/recover/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: recoveryIdentifier.trim() })
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to resend code.");
        return;
      }
      setRecoveryCooldown(60);
      setInfoMessage(data.message || (lang === "hi" ? "सत्यापन कोड पुनः भेजा गया।" : "A new recovery code has been sent."));
    } catch {
      setError("Failed to resend code. Please retry.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleConfirmRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPassword || newPassword.length < 10) {
      setError(lang === "hi" ? "नया पासवर्ड कम से कम 10 अक्षरों का होना चाहिए।" : "New password must contain at least 10 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError(lang === "hi" ? "पासवर्ड मेल नहीं खाते।" : "Passwords do not match.");
      return;
    }

    setIsLoading(true);
    setError("");
    setInfoMessage("");

    try {
      // If user arrived via a legacy Supabase password recovery link, update password directly via Supabase session
      if (isRecoveryLinkMode && !recoveryCode.trim()) {
        const { error: updErr } = await supabase.auth.updateUser({ password: newPassword });
        if (updErr) {
          setError(updErr.message || "Recovery link expired or invalid. Please request a new 6-digit recovery code.");
          setIsLoading(false);
          return;
        }
        await supabase.auth.signOut({ scope: "local" }).catch(() => {});
        isRecoveryFlowRef.current = false;
        setIsRecoveryLinkMode(false);
      } else {
        const res = await fetch("/api/auth/recover/confirm", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            identifier: recoveryIdentifier.trim(),
            code: recoveryCode.trim(),
            new_password: newPassword,
            revoke_others: revokeOtherSessions
          })
        });
        const data = await res.json();
        if (!res.ok) {
          setError(data.error || "Password reset failed.");
          setIsLoading(false);
          return;
        }

        try {
          await supabase.auth.updateUser({ password: newPassword });
        } catch (e) {
          // Non-blocking
        }
      }

      setIsRecoveryOpen(false);
      setRecoveryStep(1);
      setRecoveryCode("");
      setNewPassword("");
      setConfirmPassword("");
      setInfoMessage(lang === "hi" ? "पासवर्ड सफलतापूर्वक अपडेट हो गया! अब आप साइन इन कर सकते हैं।" : "Password reset successfully! You can now sign in.");
      if (recoveryIdentifier.trim()) setIdentifier(recoveryIdentifier.trim());
      setStep("password");
    } catch (err) {
      setError("Error updating password.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="w-full max-w-[440px] mx-auto">
      {/* Centered Sign-In Container */}
      <div>
        {/* Header Branding (Back Button Left, Logo Centered, Language Toggle Right) */}
        <div className="relative flex items-center justify-center mb-6 px-1">
          <button
            type="button"
            onClick={() => {
              if (typeof window !== "undefined" && window.history.length > 1) {
                window.history.back();
              } else if (typeof window !== "undefined") {
                window.location.href = "/";
              }
            }}
            className="absolute left-0 inline-flex items-center justify-center w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200/80 border border-slate-200 text-slate-700 hover:text-slate-900 transition-all cursor-pointer"
            aria-label={lang === "hi" ? "वापस जाएं" : "Go back"}
            title={lang === "hi" ? "वापस जाएं" : "Go back"}
          >
            <ArrowLeft size={16} />
          </button>

          <Link href="/" className="inline-flex items-center gap-2 group">
            <Image
              src="/logo-removebg-preview.png"
              alt="OfficeX Logo"
              width={40}
              height={40}
              className="h-7 w-auto object-contain group-hover:scale-105 transition-transform"
              style={{ height: "28px" }}
              priority
            />
            <Image
              src="/name-removebg-preview.png"
              alt="OfficeX"
              width={125}
              height={30}
              className="h-6 w-auto object-contain"
              style={{ height: "23px" }}
              priority
            />
          </Link>

          {/* Language Toggle */}
          <div className="absolute right-0 flex items-center gap-2">
            <button
              type="button"
              onClick={() => setLang(lang === "en" ? "hi" : "en")}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-100 hover:bg-slate-200/80 border border-slate-200 text-[11px] sm:text-xs font-semibold text-slate-700 hover:text-slate-900 transition-all cursor-pointer"
              title="Switch Language (English / हिन्दी)"
            >
              <Globe size={13} className="text-blue-600" />
              <span>{lang === "en" ? "हिन्दी" : "English"}</span>
            </button>
          </div>
        </div>

        {/* Main Card Container (Pure Light Theme) */}
        <div className="bg-white border border-slate-200/90 rounded-3xl p-6 sm:p-8 shadow-xl shadow-slate-200/50 text-slate-900 relative overflow-hidden">
          {/* Soft Ambient Light Glow */}
          <div className="absolute -top-20 -right-20 w-40 h-40 bg-blue-100/60 rounded-full blur-2xl pointer-events-none" />

          {/* Global Error Banner */}
          {error && !userNotFound && (
            <div
              role="alert"
              className="mb-5 p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-start gap-2.5 animate-fadeIn"
            >
              <AlertCircle size={16} className="shrink-0 text-rose-600 mt-0.5" />
              <span className="leading-relaxed">{error}</span>
            </div>
          )}

          {/* Global Info Banner */}
          {infoMessage && (
            <div className="mb-5 p-3.5 rounded-2xl bg-blue-50 border border-blue-200 text-blue-800 text-xs font-semibold flex items-start gap-2.5 animate-fadeIn">
              <CheckCircle2 size={16} className="shrink-0 text-blue-600 mt-0.5" />
              <span className="leading-relaxed">{infoMessage}</span>
            </div>
          )}

          {/* ===============================================================
                AUTHENTICATION CONFIRMED / SIGNED IN SUCCESS
                =============================================================== */}
          {step === "workspace_chooser" && (
            <div className="animate-fadeIn">
              <div className="mb-5">
                <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-teal-800 bg-teal-50 border border-teal-200 px-2.5 py-1 rounded-full mb-2">
                  <Sparkles size={11} />
                  Choose Destination Workspace
                </span>
                <h2 className="text-2xl font-black text-slate-950 tracking-tight">
                  Where would you like to sign in?
                </h2>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Select a workspace linked to <strong className="text-slate-900">{successUserName || identifier}</strong>.
                </p>
              </div>

              <div className="space-y-3 mb-4 max-h-[52vh] overflow-y-auto pr-0.5">
                {memberships.map((m) => {
                  const isTenantCard = m.roleCode === "TENANT";
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => handleSelectWorkspace(m)}
                      className={`w-full p-4 rounded-2xl border text-left transition-all cursor-pointer group shadow-2xs ${
                        isTenantCard
                          ? "bg-indigo-50/70 border-indigo-200 hover:bg-indigo-50 hover:border-indigo-500"
                          : "bg-slate-50/80 border-slate-200 hover:bg-white hover:border-[#0F8B7D]"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3">
                          <div
                            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 text-white shadow-xs ${
                              isTenantCard ? "bg-indigo-600" : "bg-[#0F8B7D]"
                            }`}
                          >
                            {isTenantCard ? <Users size={18} /> : <Building2 size={18} />}
                          </div>
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-black text-slate-900">
                                {m.workspaceTitle}
                              </span>
                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${m.badgeColor}`}>
                                {m.badge}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-600 mt-0.5 font-medium">
                              {m.propertyScope}
                            </p>
                          </div>
                        </div>
                        <ArrowRight
                          size={16}
                          className="text-slate-400 group-hover:text-slate-800 group-hover:translate-x-0.5 transition-all shrink-0 mt-2"
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {step === "signed_in_success" && (
            <div className="text-center py-8 animate-fadeIn">
              <div className="w-16 h-16 mx-auto rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center mb-4 shadow-sm">
                <CheckCircle2 size={32} />
              </div>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-black text-emerald-800 bg-emerald-100/80 border border-emerald-200 px-3 py-1 rounded-full uppercase tracking-wider mb-2">
                <CheckCircle2 size={12} />
                Authentication Confirmed
              </span>
              <h2 className="text-2xl font-black text-slate-950 tracking-tight mt-1">
                {isOnboardingNeeded ? "Welcome to OfficeX!" : "Signed In Successfully!"}
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 mt-2 font-medium max-w-xs mx-auto">
                {isOnboardingNeeded
                  ? `Welcome${successUserName ? `, ${successUserName}` : ""}. Setting up your business onboarding...`
                  : `Welcome back${successUserName ? `, ${successUserName}` : ""}. Taking you to OfficeX...`}
              </p>
              <div className="mt-6 flex justify-center items-center gap-2 text-xs font-bold text-[#0F8B7D]">
                <Loader2 size={16} className="animate-spin" />
                <span>Redirecting...</span>
              </div>
            </div>
          )}

          {/* ===============================================================
                STEP 1: IDENTIFIER-FIRST ENTRY (Wireframe Section 15)
                =============================================================== */}
          {step === "identifier" && (
            <div>
              {isRentRollContext ? null : isOperateContext ? (
                <div className="mb-4 inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-teal-50 border border-teal-200 text-xs font-bold text-[#0D7B6C] shadow-2xs animate-fadeIn">
                  <Layers size={14} className="text-[#0D7B6C]" />
                  <span>OfficeX Operate · Institutional CRE &amp; FM Suite</span>
                </div>
              ) : isFmContext ? (
                <div className="mb-4 inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-teal-50 border border-teal-200 text-xs font-bold text-[#0F8B7D] shadow-2xs animate-fadeIn">
                  <ShieldCheck size={14} className="text-[#0F8B7D]" />
                  <span>OfficeX FM Marketplace · Facilities &amp; Trades</span>
                </div>
              ) : (
                <div className="mb-4 inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-blue-50 border border-blue-200 text-xs font-bold text-blue-700 shadow-2xs animate-fadeIn">
                  <Building2 size={14} className="text-blue-600" />
                  <span>OfficeX Marketplace · Commercial Real Estate</span>
                </div>
              )}
              <div className="mb-6">
                <h1 className="text-2xl sm:text-3xl font-black text-slate-950 tracking-tight">
                  {isRentRollContext
                    ? "Sign in to Rent Roll"
                    : isOperateContext
                      ? "Sign in to OfficeX Operate"
                      : isFmContext
                        ? "Sign in to FM Marketplace"
                        : "Sign in to OfficeX"}
                </h1>
                <p className="text-xs sm:text-sm text-slate-600 mt-1.5 font-normal leading-relaxed">
                  {isRentRollContext
                    ? "Sign in as Property Owner to manage commercial leases, automated escalations, collections, and property cash flows."
                    : isOperateContext
                      ? "Manage tower compliance, 52-week maintenance calendars, visitor speed-gates, and tenant helpdesk."
                      : isFmContext
                        ? "Hire pre-vetted facility vendors or manage work order bids and facility AMCs."
                        : "Search Grade-A commercial office spaces, list properties for lease, or manage brokerage client mandates."}
                </p>
              </div>

              {userNotFound && (
                <div className="mb-5 p-4 rounded-2xl bg-amber-50/90 border border-amber-200 text-amber-950 shadow-sm animate-fadeIn">
                  <div className="flex items-start gap-3">
                    <div className="w-8 h-8 rounded-xl bg-amber-100 border border-amber-300/60 flex items-center justify-center shrink-0 text-amber-700 mt-0.5">
                      <AlertCircle size={18} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-black uppercase tracking-wider text-amber-800 bg-amber-100/80 px-2 py-0.5 rounded-md">
                          Account Not Registered
                        </span>
                        <span className="text-[11px] text-amber-700 font-bold">
                          Redirecting in {signupCountdown}s
                        </span>
                      </div>
                      <p className="text-xs text-amber-900 mt-1.5 leading-relaxed font-medium">
                        No registered account found for <strong className="font-bold text-slate-900 underline">{notFoundEmail}</strong>. Please create a new account to continue.
                      </p>
                      <div className="mt-3">
                        <Link
                          href={signupRedirectUrl || "/signup"}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7064] text-white font-bold text-xs transition-all shadow-xs cursor-pointer"
                        >
                          <span>Sign Up / Create Account</span>
                          <ArrowRight size={13} />
                        </Link>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              <form onSubmit={handleIdentifierSubmit} className="space-y-4">
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="identifier-input"
                    className="text-[11px] font-bold text-slate-700 uppercase tracking-wider block"
                  >
                    {t.identifierLabel}
                  </label>

                  <div className="relative">
                    <input
                      id="identifier-input"
                      type="email"
                      value={identifier}
                      onChange={(e) => {
                        setIdentifier(e.target.value);
                        if (userNotFound) {
                          setUserNotFound(false);
                          setError("");
                        }
                      }}
                      placeholder={t.identifierPlaceholder}
                      autoComplete="username"
                      autoFocus
                      required
                      className="w-full pl-10 pr-3 py-3 rounded-xl bg-slate-50/80 border border-slate-300 text-slate-900 placeholder:text-slate-400 text-[13px] sm:text-sm font-medium focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-600 transition-all shadow-2xs"
                    />
                    <Mail size={16} className="absolute left-3.5 top-3.5 text-slate-400" />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isLoading}
                  className="w-full py-3.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-bold text-sm shadow-md shadow-blue-500/25 transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 mt-2"
                >
                  <span>{isLoading ? t.checkingIdentifier : t.continueBtn}</span>
                  <ArrowRight size={16} />
                </button>

                {/* "or" Divider */}
                <div className="relative my-4">
                  <div className="absolute inset-0 flex items-center">
                    <div className="w-full border-t border-slate-200" />
                  </div>
                  <div className="relative flex justify-center text-[11px] uppercase">
                    <span className="bg-white px-3 text-slate-500 font-bold">
                      {t.orDivider}
                    </span>
                  </div>
                </div>

                {/* Social OAuth (Google) */}
                <div>
                  <button
                    type="button"
                    onClick={() => handleOAuthSignIn("google")}
                    disabled={isLoading}
                    className="w-full py-2.5 px-4 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 hover:border-slate-300 text-slate-800 font-semibold text-xs transition-all flex items-center justify-center gap-3 cursor-pointer disabled:opacity-50 shadow-2xs"
                  >
                    <svg width="18" height="18" viewBox="0 0 24 24">
                      <path
                        fill="#4285F4"
                        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                      />
                    </svg>
                    <span>{t.continueWithGoogle}</span>
                  </button>
                </div>

                {/* Recovery & Sign-up Links */}
                <div className="pt-4 border-t border-slate-200 space-y-2 text-center text-xs">
                  <div>
                    <button
                      type="button"
                      onClick={() => {
                        setRecoveryIdentifier(identifier);
                        setIsRecoveryOpen(true);
                      }}
                      className="text-slate-600 hover:text-slate-900 transition-colors cursor-pointer font-medium"
                    >
                      {t.cantSignIn}
                    </button>
                  </div>
                  <div>
                    <span className="text-slate-500">{t.newToOfficeX} </span>
                    <Link
                      href={
                        isRentRollContext
                          ? `/signup?context=rent-roll&role=owner&module=rent-roll&redirect=${encodeURIComponent(safeRedirect)}`
                          : isOperateContext
                            ? `/signup?context=operate&redirect=${encodeURIComponent(safeRedirect)}`
                            : isFmContext
                              ? `/signup?context=fm&redirect=${encodeURIComponent(safeRedirect)}`
                              : `/signup?context=marketplace&redirect=${encodeURIComponent(safeRedirect)}`
                      }
                      className="text-blue-600 hover:text-blue-700 font-bold hover:underline transition-colors inline-block whitespace-nowrap"
                    >
                      {isRentRollContext
                        ? "Set up Rent Roll\u00A0→"
                        : isOperateContext
                          ? "Request Access for Operate\u00A0→"
                          : isFmContext
                            ? "Register as Vendor or Client\u00A0→"
                            : "Create an Account\u00A0→"}
                    </Link>
                  </div>
                </div>
              </form>
            </div>
          )}

          {/* ===============================================================
                STEP 2G: GOOGLE SIGN-IN ACCOUNT (Created with Google OAuth)
                =============================================================== */}
          {step === "google_account" && (
            <div>
              <div className="flex items-center justify-between mb-5">
                <button
                  type="button"
                  onClick={() => {
                    setError("");
                    setStep("identifier");
                  }}
                  className="text-xs font-semibold text-slate-600 hover:text-blue-600 flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <ArrowLeft size={14} />
                  <span>{t.changeIdentifier}</span>
                </button>
                <span className="text-xs font-semibold text-blue-800 bg-blue-50 px-2.5 py-0.5 rounded-full border border-blue-200 font-mono">
                  {maskedId}
                </span>
              </div>

              <div className="mb-6">
                <h2 className="text-2xl font-black text-slate-950 tracking-tight">
                  {t.welcomeBack}
                </h2>
                <p className="text-xs text-slate-600 mt-1">
                  This account is registered with <strong className="text-slate-900">Google Sign-In</strong>.
                </p>
              </div>

              <div className="space-y-4">
                <button
                  type="button"
                  onClick={() => handleOAuthSignIn("google")}
                  disabled={isLoading}
                  className="w-full py-3.5 px-4 rounded-xl bg-white hover:bg-slate-50 active:bg-slate-100 border-2 border-slate-300 text-slate-800 font-bold text-sm shadow-sm transition-all flex items-center justify-center gap-3 cursor-pointer hover:border-slate-400 group"
                >
                  <svg className="w-5 h-5 shrink-0 group-hover:scale-105 transition-transform" viewBox="0 0 24 24">
                    <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                    <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                    <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" />
                    <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" />
                  </svg>
                  <span>Sign in with Google</span>
                  <ArrowRight size={16} className="text-slate-400 group-hover:text-slate-600 transition-colors" />
                </button>

                <div className="pt-4 border-t border-slate-200 space-y-2.5 text-center">
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    Prefer to sign in with email &amp; password too? Verify your registered email to create a password anytime.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setError("");
                      setInfoMessage("");
                      setRecoveryIdentifier(identifier.trim());
                      setRecoveryCode("");
                      setNewPassword("");
                      setConfirmPassword("");
                      setRecoveryStep(1);
                      setIsRecoveryOpen(true);
                    }}
                    className="w-full py-2.5 px-4 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-800 font-bold text-xs transition-all flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <KeyRound size={14} className="text-blue-600" />
                    <span>Create a Password for Email Login</span>
                  </button>
                  <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-slate-100 text-slate-500 text-[10px] font-medium">
                    <ShieldCheck size={12} className="text-blue-600 shrink-0" />
                    <span>A 6-digit verification code will be sent to {maskedId}</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ===============================================================
                STEP 2A: PASSWORD AUTHENTICATION (Wireframe Step 2a)
                =============================================================== */}
          {step === "password" && (
            <div>
              <div className="flex items-center justify-between mb-5">
                <button
                  type="button"
                  onClick={() => {
                    setError("");
                    setStep("identifier");
                  }}
                  className="text-xs font-semibold text-slate-600 hover:text-blue-600 flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <ArrowLeft size={14} />
                  <span>{t.changeIdentifier}</span>
                </button>
                <span className="text-xs font-semibold text-blue-800 bg-blue-50 px-2.5 py-0.5 rounded-full border border-blue-200 font-mono">
                  {maskedId}
                </span>
              </div>

              <div className="mb-6">
                <h2 className="text-2xl font-black text-slate-950 tracking-tight">
                  {t.welcomeBack}
                </h2>
                <p className="text-xs text-slate-600 mt-1">
                  Enter password for <strong className="text-slate-900">{maskedId}</strong>
                </p>
              </div>

              <form onSubmit={handlePasswordSubmit} className="space-y-4">
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="password-input"
                      className="text-[11px] font-bold text-slate-700 uppercase tracking-wider"
                    >
                      {t.passwordLabel}
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setRecoveryIdentifier(identifier);
                        setIsRecoveryOpen(true);
                      }}
                      className="text-[11px] text-blue-600 hover:text-blue-700 font-semibold hover:underline cursor-pointer"
                    >
                      {t.forgotPassword}
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      id="password-input"
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={t.passwordPlaceholder}
                      autoComplete="current-password"
                      autoFocus
                      required
                      className="w-full pl-10 pr-10 py-3 rounded-xl bg-slate-50/80 border border-slate-300 text-slate-900 placeholder:text-slate-400 text-sm font-medium focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-600 transition-all shadow-2xs"
                    />
                    <Lock size={16} className="absolute left-3.5 top-3.5 text-slate-400" />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3.5 top-3.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                      aria-label={showPassword ? "Hide password" : "Show password"}
                    >
                      {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isLoading}
                  className="w-full py-3.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-bold text-sm shadow-md shadow-blue-500/25 transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 mt-3"
                >
                  <span>{isLoading ? t.verifying : t.signInBtn}</span>
                  <ArrowRight size={16} />
                </button>

                {isGoogleAccount && (
                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={() => handleOAuthSignIn("google")}
                      className="w-full py-3 px-4 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 font-bold text-xs shadow-xs flex items-center justify-center gap-2.5 cursor-pointer transition-all hover:border-slate-400 group"
                    >
                      <svg className="w-4 h-4 shrink-0 group-hover:scale-105 transition-transform" viewBox="0 0 24 24">
                        <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                        <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                        <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" />
                        <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" />
                      </svg>
                      <span>Or Sign in with Google</span>
                    </button>
                  </div>
                )}

                <div className="pt-4 border-t border-slate-200 text-center">
                  <button
                    type="button"
                    onClick={handleSwitchToEmailCode}
                    className="text-xs text-blue-600 hover:text-blue-700 font-semibold hover:underline cursor-pointer"
                  >
                    {t.sendCodeInstead}
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* ===============================================================
                STEP 2B: ONE-TIME CODE OTP (WhatsApp / SMS / Email)
                =============================================================== */}
          {step === "code" && (
            <div>
              <div className="flex items-center justify-between mb-5">
                <button
                  type="button"
                  onClick={() => {
                    setError("");
                    setStep("identifier");
                  }}
                  className="text-xs font-semibold text-slate-600 hover:text-blue-600 flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <ArrowLeft size={14} />
                  <span>{t.changeIdentifier}</span>
                </button>
                <span className="text-xs font-semibold text-blue-800 bg-blue-50 px-2.5 py-0.5 rounded-full border border-blue-200 font-mono">
                  {maskedId}
                </span>
              </div>

              <div className="mb-5">
                <h2 className="text-2xl font-black text-slate-950 tracking-tight">
                  {t.enterCode}
                </h2>
                <p className="text-xs text-slate-600 mt-1">
                  {lang === "hi" ? "सत्यापन कोड ईमेल पर भेजा गया " : "Verification code sent to email "}{" "}
                  <strong className="text-slate-900">{maskedId}</strong>
                </p>
              </div>

              <div className="space-y-5">
                {/* 6 Individual Code Inputs */}
                <div className="flex justify-between gap-2" onPaste={handleOtpPaste}>
                  {otpDigits.map((digit, idx) => (
                    <input
                      key={idx}
                      ref={(el) => {
                        otpInputRefs.current[idx] = el;
                      }}
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={1}
                      value={digit}
                      onChange={(e) => handleOtpChange(idx, e.target.value)}
                      onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                      autoFocus={idx === 0}
                      className="w-11 sm:w-12 h-14 text-center text-xl font-bold bg-slate-50 border border-slate-300 rounded-xl text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-600 shadow-2xs"
                    />
                  ))}
                </div>

                <button
                  type="button"
                  disabled={isLoading || otpDigits.join("").length !== 6}
                  onClick={() => verifyOtpCode(otpDigits.join(""))}
                  className="w-full py-3.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-bold text-sm shadow-md shadow-blue-500/25 transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-40"
                >
                  <span>{isLoading ? t.verifyingCode : t.verifyAndSignIn}</span>
                  <ArrowRight size={16} />
                </button>

                <p className="text-[11px] text-slate-500 text-center font-normal">
                  {t.neverShareCode}
                </p>

                <div className="pt-4 border-t border-slate-200 flex flex-col items-center justify-center gap-2 text-xs text-slate-600">
                  {cooldown > 0 ? (
                    <span className="text-slate-500 font-mono">
                      {t.resendIn} {cooldown}s
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={isLoading}
                      onClick={() => sendVerificationCode("email")}
                      className="text-blue-600 hover:underline font-bold cursor-pointer disabled:opacity-50"
                    >
                      {lang === "hi" ? "ईमेल पर कोड पुनः भेजें" : "Resend Code to Email"}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setError("");
                      setStep("password");
                    }}
                    className="text-xs text-slate-500 hover:text-blue-600 font-semibold cursor-pointer transition-colors mt-1"
                  >
                    {lang === "hi" ? "पासवर्ड से साइन इन करें →" : "Sign in with password instead →"}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ===============================================================
                STEP 2C: ENTERPRISE SSO SCREEN
                =============================================================== */}
          {step === "sso" && (
            <div>
              <div className="flex items-center justify-between mb-5">
                <button
                  type="button"
                  onClick={() => {
                    setError("");
                    setStep("identifier");
                  }}
                  className="text-xs font-semibold text-slate-600 hover:text-blue-600 flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <ArrowLeft size={14} />
                  <span>{t.changeIdentifier}</span>
                </button>
                <span className="text-xs font-semibold text-blue-800 bg-blue-50 px-2.5 py-0.5 rounded-full border border-blue-200 font-mono">
                  @{ssoDomain}
                </span>
              </div>

              <div className="mb-6">
                <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 border border-blue-200 flex items-center justify-center mb-3 shadow-2xs">
                  <Building2 size={24} />
                </div>
                <h2 className="text-2xl font-black text-slate-950 tracking-tight">
                  {t.enterpriseSsoActive}
                </h2>
                <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                  Single Sign-On (SAML / OIDC) verified for{" "}
                  <strong className="text-slate-900 font-semibold">{ssoOrgName}</strong> (
                  @{ssoDomain}).
                </p>
              </div>

              <div className="space-y-4">
                <button
                  type="button"
                  onClick={() => handleAuthSuccess(identifier, "Enterprise Occupier Director")}
                  className="w-full py-3.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-bold text-sm shadow-md shadow-blue-500/25 transition-all flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>{t.continueWithOrgSso}</span>
                  <ExternalLink size={16} />
                </button>

                <p className="text-[11px] text-slate-500 text-center">
                  Identity managed by <span className="text-slate-700 font-medium">{ssoProvider}</span>.
                </p>
              </div>
            </div>
          )}

          {/* ===============================================================
                STEP 3: MULTI-FACTOR AUTHENTICATION (MFA / TOTP)
                =============================================================== */}
          {step === "mfa" && (
            <div>
              <div className="flex items-center justify-between mb-5">
                <button
                  type="button"
                  onClick={() => {
                    setError("");
                    setStep("identifier");
                  }}
                  className="text-xs font-semibold text-slate-600 hover:text-blue-600 flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <ArrowLeft size={14} />
                  <span>{t.changeIdentifier}</span>
                </button>
                <span className="text-xs font-semibold text-rose-800 bg-rose-50 px-2.5 py-0.5 rounded-full border border-rose-200 font-mono">
                  Assurance Level 2 (AAL2)
                </span>
              </div>

              <div className="mb-6">
                <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 border border-rose-200 flex items-center justify-center mb-3 shadow-2xs">
                  <ShieldCheck size={24} />
                </div>
                <h2 className="text-2xl font-black text-slate-950 tracking-tight">
                  {t.confirmItsYou}
                </h2>
                <p className="text-xs text-slate-600 mt-1">
                  {t.mfaDescription}
                </p>
              </div>


              <div className="space-y-4">
                <div className="flex justify-between gap-2">
                  {mfaDigits.map((digit, idx) => (
                    <input
                      key={idx}
                      ref={(el) => {
                        mfaInputRefs.current[idx] = el;
                      }}
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={1}
                      value={digit}
                      onChange={(e) => handleMfaChange(idx, e.target.value)}
                      onKeyDown={(e) => handleMfaKeyDown(idx, e)}
                      autoFocus={idx === 0}
                      className="w-11 sm:w-12 h-14 text-center text-xl font-bold bg-slate-50 border border-slate-300 rounded-xl text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-rose-500 focus:border-rose-600 shadow-2xs"
                    />
                  ))}
                </div>

                <div className="flex items-center gap-2 pt-2 text-xs text-slate-700">
                  <input
                    id="trust-device"
                    type="checkbox"
                    checked={trustDevice}
                    onChange={(e) => setTrustDevice(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                  />
                  <label htmlFor="trust-device" className="cursor-pointer select-none text-[11px] font-medium">
                    {t.trustThisDevice}
                  </label>
                </div>

                <button
                  type="button"
                  disabled={isLoading || mfaDigits.join("").length !== 6}
                  onClick={() => verifyMfaCode(mfaDigits.join(""))}
                  className="w-full py-3.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-bold text-sm shadow-md shadow-blue-500/25 transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-40"
                >
                  <span>{isLoading ? t.verifying : t.confirmMfaBtn}</span>
                  <ArrowRight size={16} />
                </button>
              </div>
            </div>
          )}



          {/* ===============================================================
                CLIENT SPEC SECTION 17 / TABLE 52: NO WORKSPACE YET
                =============================================================== */}
          {step === "no_workspace" && (
            <div className="animate-fadeIn">
              <div className="mb-5">
                <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-blue-50 border border-blue-200 text-[10px] font-bold text-blue-700 mb-2">
                  <CheckCircle2 size={12} />
                  <span>Identity Verified</span>
                </div>
                <h2 className="text-2xl font-black text-slate-950 tracking-tight">
                  No Workspace Yet
                </h2>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  You're signed in as <strong className="text-slate-900 font-semibold">{successUserName || identifier || "user"}</strong>, but no commercial organisation or building has added you yet.
                </p>
              </div>

              {setupMode === "choose" && (
                <div className="space-y-3 mb-5">
                  <div className="text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1">
                    Choose How to Get Started:
                  </div>

                  {/* Card 1: Set Up an Asset / Organisation */}
                  <button
                    type="button"
                    onClick={() => setSetupMode("create_org")}
                    className="w-full p-4 rounded-2xl bg-blue-50/60 border border-blue-200 hover:bg-blue-50 hover:border-blue-500 text-left transition-all cursor-pointer group shadow-2xs"
                  >
                    <div className="flex items-start gap-3">
                      <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0 shadow-sm">
                        <Building2 size={20} />
                      </div>
                      <div className="space-y-0.5 flex-1">
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-bold text-slate-900 group-hover:text-blue-700 transition-colors">
                            Register a Commercial Asset / Business
                          </span>
                          <ArrowRight size={15} className="text-blue-600 group-hover:translate-x-1 transition-transform" />
                        </div>
                        <p className="text-[11px] text-slate-600 leading-relaxed">
                          For Building Owners, Landlords, Brokers & Service Vendors. Sets up your portfolio, Live Rent Roll & building operations.
                        </p>
                      </div>
                    </div>
                  </button>

                  {/* Card 2: Join Existing Company via Invite */}
                  <button
                    type="button"
                    onClick={() => setSetupMode("enter_invite")}
                    className="w-full p-4 rounded-2xl bg-slate-50 border border-slate-200 hover:bg-slate-100 hover:border-slate-300 text-left transition-all cursor-pointer group shadow-2xs"
                  >
                    <div className="flex items-start gap-3">
                      <div className="w-10 h-10 rounded-xl bg-slate-700 text-white flex items-center justify-center shrink-0 shadow-sm">
                        <Users size={20} />
                      </div>
                      <div className="space-y-0.5 flex-1">
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-bold text-slate-900 group-hover:text-slate-950 transition-colors">
                            Join an Existing Company / Building
                          </span>
                          <ArrowRight size={15} className="text-slate-500 group-hover:translate-x-1 transition-transform" />
                        </div>
                        <p className="text-[11px] text-slate-600 leading-relaxed">
                          For Corporate Tenants & Employees. Enter a 6-digit company invite code or request access to your office floor.
                        </p>
                      </div>
                    </div>
                  </button>

                  <div className="pt-3 text-center space-y-2">
                    <Link
                      href="/signup?step=3"
                      className="text-xs text-blue-600 hover:text-blue-800 font-semibold inline-flex items-center gap-1.5"
                    >
                      <span>Need full business registration & KYC (S05–S12)? Complete here</span>
                      <ArrowRight size={13} />
                    </Link>
                    <div>
                      <button
                        type="button"
                        onClick={() => {
                          setStep("identifier");
                          setSetupMode("choose");
                        }}
                        className="text-[11px] text-slate-500 hover:text-slate-800 font-medium underline cursor-pointer"
                      >
                        Sign out / Use a different account
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {setupMode === "create_org" && (
                <div className="space-y-4 mb-4 animate-fadeIn">
                  <div className="flex items-center justify-between mb-2">
                    <button
                      type="button"
                      onClick={() => setSetupMode("choose")}
                      className="text-xs font-semibold text-slate-600 hover:text-blue-600 flex items-center gap-1 cursor-pointer"
                    >
                      <ArrowLeft size={13} />
                      <span>Back to Options</span>
                    </button>
                    <span className="text-[10px] font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full border border-blue-200 uppercase tracking-wider">
                      Organisation Setup
                    </span>
                  </div>

                  {/* Organisation Focus Selector */}
                  <div>
                    <label className="text-[10px] font-bold text-slate-700 uppercase tracking-wider block mb-1.5">
                      Select Organisation Type / Business Focus *
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      {[
                        { id: "owner", label: "Property Owner / Landlord", badge: "Commercial Asset Portfolio & Leases" },
                        { id: "broker", label: "Broker / Advisory Partner", badge: "Commercial Leasing & Deals" },
                        { id: "vendor", label: "FM & Service Contractor", badge: "FM Contracts & Operations" },
                        { id: "tenant", label: "Corporate Tenant / Occupier", badge: "Workplace & Leased Office Space" }
                      ].map((r) => (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => setSetupRole(r.id as any)}
                          className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between ${setupRole === r.id
                              ? "bg-blue-50 border-blue-600 text-blue-900 font-bold ring-1 ring-blue-600 shadow-2xs"
                              : "bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100 font-medium"
                            }`}
                        >
                          <span className="text-xs block font-bold leading-tight">{r.label}</span>
                          <span className="text-[9.5px] text-blue-700 font-semibold block mt-1">{r.badge}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Company Legal Name */}
                  <div>
                    <label className="text-[10px] font-bold text-slate-700 uppercase tracking-wider block mb-1">
                      Company / Entity Legal Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={setupOrgName}
                      onChange={(e) => setSetupOrgName(e.target.value)}
                      placeholder="e.g. Prestige Commercial Realty Ltd"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-slate-50 text-slate-900 text-xs font-medium focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>

                  {/* First Property Name (For Owners) */}
                  {setupRole === "owner" && (
                    <div>
                      <label className="text-[10px] font-bold text-slate-700 uppercase tracking-wider block mb-1">
                        Primary Commercial Building Name *
                      </label>
                      <input
                        type="text"
                        required
                        value={setupPropertyName}
                        onChange={(e) => setSetupPropertyName(e.target.value)}
                        placeholder="e.g. Horizon Business Park"
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-slate-50 text-slate-900 text-xs font-medium focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                      <p className="text-[10px] text-slate-500 mt-1">
                        We will initialize your live Rent Roll and Building FM desk with this property.
                      </p>
                    </div>
                  )}

                  {/* City */}
                  <div>
                    <label className="text-[10px] font-bold text-slate-700 uppercase tracking-wider block mb-1">
                      Operating Market / City *
                    </label>
                    <select
                      value={setupCity}
                      onChange={(e) => setSetupCity(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-slate-50 text-slate-900 text-xs font-medium focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 cursor-pointer"
                    >
                      <optgroup label="🌍 Global & Pan-India Coverage">
                        <option value="Pan-India">Pan-India (All India Metros & Regions)</option>
                        <option value="Worldwide / Global Operations">Worldwide / Global Operations</option>
                      </optgroup>

                      <optgroup label="🏢 Top Indian Commercial Metros (Tier-1)">
                        <option value="Mumbai MMR">Mumbai MMR (BKC / Nariman Pt / Andheri / Navi Mumbai)</option>
                        <option value="Bengaluru">Bengaluru (Whitefield / ORR / CBD / Electronic City)</option>
                        <option value="Delhi">Delhi (CBD / Aerocity / Connaught Place)</option>
                        <option value="Gurgaon">Gurgaon / Gurugram (Cyber City / Golf Course Rd)</option>
                        <option value="Noida">Noida (Sector 62 / Expressway / Greater Noida)</option>
                        <option value="Hyderabad">Hyderabad (Hitec City / Financial District / Gachibowli)</option>
                        <option value="Pune">Pune (Kharadi / Hinjewadi / Viman Nagar)</option>
                        <option value="Chennai">Chennai (OMR / Guindy / Mount Road)</option>
                        <option value="Kolkata">Kolkata (Sector V / New Town / Park Street)</option>
                        <option value="Ahmedabad">Ahmedabad / GIFT City</option>
                      </optgroup>

                      <optgroup label="📍 Emerging Indian Commercial Hubs (Tier-2)">
                        <option value="Jaipur">Jaipur / Rajasthan</option>
                        <option value="Chandigarh">Chandigarh / Mohali / Panchkula</option>
                        <option value="Kochi">Kochi / Kerala</option>
                        <option value="Indore">Indore / Madhya Pradesh</option>
                        <option value="Lucknow">Lucknow / Uttar Pradesh</option>
                        <option value="Coimbatore">Coimbatore / Tamil Nadu</option>
                        <option value="Nagpur">Nagpur / Maharashtra</option>
                        <option value="Bhubaneswar">Bhubaneswar / Odisha</option>
                        <option value="Visakhapatnam">Visakhapatnam / Andhra Pradesh</option>
                        <option value="Surat">Surat & Vadodara / Gujarat</option>
                        <option value="Goa">Goa</option>
                        <option value="Guwahati">Guwahati / North East</option>
                      </optgroup>

                      <optgroup label="🌐 International Commercial Hubs">
                        <option value="Dubai / UAE">Dubai & UAE / Middle East (DIFC / Business Bay)</option>
                        <option value="Singapore">Singapore & Southeast Asia (Marina Bay / CBD)</option>
                        <option value="London / UK">London & UK / Europe (City of London / Canary Wharf)</option>
                        <option value="New York / USA">New York & North America (Manhattan / Midtown)</option>
                        <option value="San Francisco / USA">San Francisco / Silicon Valley</option>
                        <option value="Riyadh / Saudi Arabia">Riyadh / Saudi Arabia (KAFD / Olaya)</option>
                        <option value="Sydney / Australia">Sydney & Australia (CBD)</option>
                        <option value="Tokyo / Japan">Tokyo & East Asia</option>
                        <option value="Frankfurt / Europe">Frankfurt & Western Europe</option>
                      </optgroup>

                      <optgroup label="✍ Other / Specific City">
                        <option value="CUSTOM">Other (Specify Custom City / Country)</option>
                      </optgroup>
                    </select>

                    {setupCity === "CUSTOM" && (
                      <div className="mt-2 animate-fadeIn">
                        <input
                          type="text"
                          required
                          value={customSetupCity}
                          onChange={(e) => setCustomSetupCity(e.target.value)}
                          placeholder="Type your city, state or country..."
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-blue-500 shadow-2xs"
                        />
                      </div>
                    )}
                  </div>

                  {/* Submit Button */}
                  <button
                    type="button"
                    disabled={isSettingUpOrg || !setupOrgName.trim() || (setupRole === "owner" && !setupPropertyName.trim())}
                    onClick={handleCreateNewOrg}
                    className="w-full py-3.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-bold text-xs shadow-md shadow-blue-500/25 transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-40"
                  >
                    {isSettingUpOrg ? (
                      <>
                        <Loader2 size={15} className="animate-spin" />
                        <span>Provisioning Workspace...</span>
                      </>
                    ) : (
                      <>
                        <span>Launch {setupRole === "owner" ? "Building Workspace & Rent Roll" : "Workspace"}</span>
                        <ArrowRight size={15} />
                      </>
                    )}
                  </button>
                </div>
              )}

              {setupMode === "enter_invite" && (
                <div className="space-y-4 mb-4 animate-fadeIn">
                  <div className="flex items-center justify-between mb-2">
                    <button
                      type="button"
                      onClick={() => setSetupMode("choose")}
                      className="text-xs font-semibold text-slate-600 hover:text-blue-600 flex items-center gap-1 cursor-pointer"
                    >
                      <ArrowLeft size={13} />
                      <span>Back to Options</span>
                    </button>
                    <span className="text-[10px] font-bold text-slate-700 bg-slate-100 px-2 py-0.5 rounded-full border border-slate-200 uppercase tracking-wider">
                      Company Invitation
                    </span>
                  </div>

                  <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-900 leading-relaxed">
                    If your facility administrator, employer, or landlord invited you to OfficeX, enter the 6-character code from your invitation email or SMS.
                  </div>

                  <div>
                    <label className="text-[10px] font-bold text-slate-700 uppercase tracking-wider block mb-1">
                      Corporate Invitation Code (e.g. OX-9281)
                    </label>
                    <input
                      type="text"
                      value={inviteCode}
                      onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                      placeholder="OX-XXXX"
                      maxLength={8}
                      className="w-full text-center tracking-[0.2em] font-mono font-bold text-base py-3 rounded-xl border border-slate-300 bg-slate-50 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>

                  <button
                    type="button"
                    disabled={inviteCode.trim().length < 4}
                    onClick={() => {
                      const tenantMembership: WorkspaceMembership = {
                        id: `mem_tenant_${Date.now()}`,
                        orgId: `org_tenant_${inviteCode.toLowerCase().replace(/[^a-z0-9]/g, "")}`,
                        orgName: `Corporate Tenant (${inviteCode})`,
                        role: "Corporate Workplace Admin",
                        roleCode: "TENANT",
                        workspaceTitle: "Enterprise Workplace Portal",
                        workspaceUrl: "/tenant",
                        propertyScope: "Commercial Facility Suite",
                        badge: "Occupier",
                        badgeColor: "bg-indigo-500/20 text-indigo-700 border-indigo-400/30",
                        isLastUsed: true
                      };
                      handleSelectWorkspace(tenantMembership);
                    }}
                    className="w-full py-3.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-bold text-xs shadow-md shadow-blue-500/25 transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-40"
                  >
                    <span>Connect to Company Workspace</span>
                    <ArrowRight size={15} />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Security / Privacy Bar */}
        <div className="mt-6 text-center flex flex-wrap items-center justify-center gap-3 text-xs font-medium text-slate-500">
          <Link href="/privacy" className="hover:text-slate-900 transition-colors">
            {t.privacy}
          </Link>
          <span>·</span>
          <Link href="/terms" className="hover:text-slate-900 transition-colors">
            {t.terms}
          </Link>
          <span>·</span>
          <Link href="/security" className="hover:text-slate-900 transition-colors">
            {t.security}
          </Link>
        </div>
      </div>

      {/* =====================================================================
          SELF-SERVE RECOVERY HUB MODAL (3-Step Verified Flow) - Light Theme
          ===================================================================== */}
      {isRecoveryOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-fadeIn">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 sm:p-8 max-w-md w-full shadow-2xl relative text-slate-900">
            <button
              type="button"
              onClick={() => {
                setIsRecoveryOpen(false);
                setRecoveryStep(1);
              }}
              className="absolute top-5 right-5 text-slate-400 hover:text-slate-700 p-1.5 rounded-xl hover:bg-slate-100 transition-colors cursor-pointer"
            >
              <X size={18} />
            </button>

            <div className="mb-5">
              <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 border border-blue-200 flex items-center justify-center mb-3 shadow-2xs">
                <KeyRound size={20} />
              </div>
              <h3 className="text-xl font-black text-slate-950 tracking-tight">
                {recoveryStep === 1 && t.recoveryTitle}
                {recoveryStep === 2 && (lang === "hi" ? "सत्यापन कोड दर्ज करें" : "Verify Recovery Code")}
                {recoveryStep === 3 && (lang === "hi" ? "नया पासवर्ड सेट करें" : "Set New Password")}
              </h3>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                {recoveryStep === 1 && t.recoverySubtitle}
                {recoveryStep === 2 && (lang === "hi"
                  ? `${maskIdentifier(recoveryIdentifier)} पर भेजा गया 6-अंकीय सत्यापन कोड दर्ज करें।`
                  : `Enter the 6-digit recovery code sent to ${maskIdentifier(recoveryIdentifier)}.`
                )}
                {recoveryStep === 3 && (lang === "hi"
                  ? "कोड सत्यापित हो गया है! कृपया अपना नया सुरक्षित पासवर्ड सेट करें।"
                  : "Code verified! Please create a new secure password to continue."
                )}
              </p>
            </div>

            {/* Error & Info in Modal */}
            {error && (
              <div className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2 animate-fadeIn">
                <AlertCircle size={15} className="shrink-0 text-rose-600" />
                <span>{error}</span>
              </div>
            )}
            {infoMessage && (
              <div className="mb-4 p-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-700 text-xs font-semibold flex items-center gap-2 animate-fadeIn">
                <CheckCircle2 size={15} className="shrink-0 text-blue-600" />
                <span>{infoMessage}</span>
              </div>
            )}

            {/* STEP 1: Enter email */}
            {recoveryStep === 1 && (
              <form onSubmit={handleStartRecovery} className="space-y-4">
                <div>
                  <label className="text-[10px] font-bold text-slate-700 uppercase tracking-wider block mb-1">
                    Registered Email Address
                  </label>
                  <div className="relative">
                    <input
                      type="email"
                      required
                      value={recoveryIdentifier}
                      onChange={(e) => setRecoveryIdentifier(e.target.value)}
                      placeholder="name@company.com or personal email"
                      className="w-full pl-9 pr-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 shadow-2xs"
                    />
                    <Mail size={15} className="absolute left-3 top-3 text-slate-400" />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isLoading}
                  className="w-full py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-md shadow-blue-500/25 transition-all cursor-pointer flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  <span>{isLoading ? "Sending..." : t.sendRecoveryCode}</span>
                  <ArrowRight size={14} />
                </button>
              </form>
            )}

            {/* STEP 2: Verify 6-digit Code (Must verify before password update is unlocked) */}
            {recoveryStep === 2 && (
              <form onSubmit={handleVerifyRecoveryCode} className="space-y-4 text-xs">
                <div>
                  <label className="text-[10px] font-bold text-slate-700 uppercase tracking-wider block mb-1">
                    6-Digit Recovery Code
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={6}
                    autoFocus
                    value={recoveryCode}
                    onChange={(e) => setRecoveryCode(e.target.value.replace(/\D/g, ""))}
                    placeholder="000000"
                    className="w-full text-center tracking-[0.35em] font-mono font-bold py-3 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 shadow-2xs"
                  />
                </div>

                <button
                  type="submit"
                  disabled={isLoading || recoveryCode.trim().length !== 6}
                  className="w-full py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-md shadow-blue-500/25 transition-all cursor-pointer flex items-center justify-center gap-2 disabled:opacity-40"
                >
                  <span>{isLoading ? "Verifying code..." : "Verify Code →"}</span>
                  <ArrowRight size={14} />
                </button>

                <div className="pt-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
                  {recoveryCooldown > 0 ? (
                    <span className="text-slate-400 font-mono text-[11px]">
                      {t.resendIn} {recoveryCooldown}s
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={isLoading}
                      onClick={handleResendRecoveryCode}
                      className="text-blue-600 hover:text-blue-800 font-semibold hover:underline cursor-pointer"
                    >
                      Resend Code
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setError("");
                      setRecoveryStep(1);
                    }}
                    className="text-slate-500 hover:text-slate-800 transition-colors cursor-pointer text-[11px]"
                  >
                    Change email
                  </button>
                </div>
              </form>
            )}

            {/* STEP 3: Create & Confirm New Password (Only after verification) */}
            {recoveryStep === 3 && (
              <form onSubmit={handleConfirmRecovery} className="space-y-3.5 text-xs">
                <div>
                  <label className="text-[10px] font-bold text-slate-700 uppercase tracking-wider block mb-1">
                    {t.newPasswordLabel} (≥ 10 characters)
                  </label>
                  <input
                    type="password"
                    required
                    autoFocus
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="••••••••••••"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 shadow-2xs"
                  />
                </div>

                <div>
                  <label className="text-[10px] font-bold text-slate-700 uppercase tracking-wider block mb-1">
                    {t.confirmPasswordLabel}
                  </label>
                  <input
                    type="password"
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="••••••••••••"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 shadow-2xs"
                  />
                </div>

                <div className="flex items-center gap-2 pt-1 text-slate-700">
                  <input
                    id="revoke-all"
                    type="checkbox"
                    checked={revokeOtherSessions}
                    onChange={(e) => setRevokeOtherSessions(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                  />
                  <label htmlFor="revoke-all" className="cursor-pointer text-[11px] font-medium">
                    {t.revokeOtherSessions}
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={isLoading}
                  className="w-full py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-md shadow-blue-500/25 transition-all cursor-pointer mt-2 disabled:opacity-50"
                >
                  {isLoading ? "Updating..." : t.resetPasswordBtn}
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Role Picker Modal (§5.14) */}
      <RoleSelectorModal
        isOpen={isRoleModalOpen}
        roles={fetchedRoles}
        onSelectRole={handleSelectRole}
        onClose={() => setIsRoleModalOpen(false)}
        canDismiss={false}
      />
    </div>
  );
}
