"use client";

import React, { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import {
  ShieldCheck,
  Lock,
  Mail,
  ArrowRight,
  Loader2,
  AlertCircle,
  KeyRound,
  CheckCircle2,
  Eye,
  EyeOff,
} from "lucide-react";

function maskAdminEmail(raw: string): string {
  const clean = raw.trim().toLowerCase();
  const [local, domain] = clean.split("@");
  if (!local || !domain) return "";
  if (local.length <= 2) return `${local[0] || ""}•••@${domain}`;
  return `${local[0]}•••${local[local.length - 1]}@${domain}`;
}

export default function AdminLoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"password" | "otp">("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  // OTP state
  const [otpStep, setOtpStep] = useState<1 | 2>(1);
  const [otpCode, setOtpCode] = useState("");
  const [maskedEmail, setMaskedEmail] = useState("");
  const [cooldown, setCooldown] = useState(0);

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setInterval(() => setCooldown((prev) => prev - 1), 1000);
    return () => clearInterval(t);
  }, [cooldown]);

  const finishAdminSession = (cleanEmail: string, fullName?: string) => {
    // Server sets HttpOnly signed officex_session_token; purge any legacy JS-accessible auth/role/admin keys (RR-23).
    if (typeof window !== "undefined") {
      for (const k of ["officex_auth", "officex_admin", "officex_role", "officex_role_key", "officex_user_role"]) {
        localStorage.removeItem(k);
        sessionStorage.removeItem(k);
        document.cookie = `${k}=; path=/; expires=Thu, 01 Jan 1970 00:00:01 GMT; SameSite=Lax`;
      }
      localStorage.setItem("officex_user_email", cleanEmail);
      localStorage.setItem("officex_user_name", fullName || "OfficeX Super Administrator");
    }
    router.push("/admin");
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError(null);
    setInfo(null);

    const cleanEmail = email.trim().toLowerCase();
    try {
      const res = await fetch("/api/auth/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identifier: cleanEmail,
          password: password.trim(),
        }),
      });

      const data = await res.json();

      if (!res.ok || !data.success || !(data.user?.isAdmin || data.user?.role_key === "super_admin")) {
        throw new Error(
          "Your admin credentials are incorrect. Please check them or sign in via email verification code."
        );
      }

      finishAdminSession(cleanEmail, data.user?.fullName || data.user?.name);
    } catch (err: any) {
      setError(
        err?.message === "Failed to fetch"
          ? "Unable to reach server. Please retry."
          : "Your admin credentials are incorrect. Please check them or sign in via email verification code."
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleSendOtp = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes("@")) {
      setError("Please enter your authorized admin email address.");
      return;
    }

    setIsLoading(true);
    setError(null);
    setInfo(null);

    try {
      const res = await fetch("/api/auth/admin-otp/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: cleanEmail }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to send verification code. Please retry.");
        return;
      }
      const masked = data.masked || maskAdminEmail(cleanEmail);
      setMaskedEmail(masked);
      setOtpStep(2);
      setCooldown(30);
      setInfo(data.message || `A 6-digit verification code has been sent to ${masked}.`);
    } catch {
      setError("Unable to send verification code. Please retry.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    const cleanCode = otpCode.trim();
    if (cleanCode.length !== 6) {
      setError("Enter the 6-digit verification code.");
      return;
    }

    setIsLoading(true);
    setError(null);
    setInfo(null);

    try {
      const res = await fetch("/api/auth/admin-otp/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: cleanEmail, code: cleanCode }),
      });
      const data = await res.json();
      if (!res.ok || !data.success || !(data.user?.isAdmin || data.user?.role_key === "super_admin")) {
        setError(data.error || "Your admin verification code is incorrect or expired.");
        return;
      }
      finishAdminSession(cleanEmail, data.user?.fullName || data.user?.name);
    } catch {
      setError("Verification failed. Please retry.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col items-center justify-center p-4 relative overflow-hidden">
      <div className="relative w-full max-w-md z-10">
        {/* Header Branding */}
        <div className="text-center mb-8 flex flex-col items-center">
          <Link href="/" className="inline-flex items-center gap-2.5 mb-5 group">
            <Image
              src="/logo-removebg-preview.png"
              alt="OfficeX Logo"
              width={42}
              height={42}
              className="object-contain group-hover:scale-105 transition-transform"
              style={{ width: "auto", height: "36px" }}
              priority
            />
            <Image
              src="/name-removebg-preview.png"
              alt="OfficeX"
              width={135}
              height={32}
              className="object-contain"
              style={{ width: "auto", height: "28px" }}
              priority
            />
          </Link>

          <div className="inline-flex items-center gap-2.5 px-3 py-1 rounded-full bg-teal-50 border border-teal-200 text-[#0D7B6C] text-[11px] font-bold tracking-wider uppercase mb-4">
            <ShieldCheck size={14} className="text-[#0D7B6C]" />
            <span>Master Governance Console</span>
          </div>

          <h1 className="text-2xl font-black text-slate-900 tracking-tight">
            OfficeX Super Admin
          </h1>
          <p className="text-xs text-slate-600 mt-1.5">
            Full governance access to Marketplaces, SaaS Modules &amp; Accounts
          </p>
        </div>

        {/* Card */}
        <div className="bg-white border border-slate-200 rounded-3xl p-6 sm:p-8 shadow-sm">
          {/* Mode Tabs */}
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl mb-5">
            <button
              type="button"
              onClick={() => {
                setMode("password");
                setError(null);
                setInfo(null);
              }}
              className={`py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
                mode === "password" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500 hover:text-slate-800"
              }`}
            >
              Password Login
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("otp");
                setOtpStep(1);
                setOtpCode("");
                setError(null);
                setInfo(null);
              }}
              className={`py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
                mode === "otp" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500 hover:text-slate-800"
              }`}
            >
              Email Code (OTP)
            </button>
          </div>

          {error && (
            <div className="mb-5 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2">
              <AlertCircle size={15} className="shrink-0 text-rose-600 mt-0.5" />
              <span className="leading-relaxed">{error}</span>
            </div>
          )}

          {info && (
            <div className="mb-5 p-3 rounded-xl bg-teal-50 border border-teal-200 text-teal-800 text-xs flex items-start gap-2">
              <CheckCircle2 size={15} className="shrink-0 text-[#0D7B6C] mt-0.5" />
              <span className="leading-relaxed">{info}</span>
            </div>
          )}

          {mode === "password" ? (
            <form onSubmit={handlePasswordSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Admin Email Address
                </label>
                <div className="relative">
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Enter authorized admin email"
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 font-medium text-xs focus:border-[#0D7B6C] outline-none transition placeholder:text-slate-400"
                  />
                  <Mail size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-bold text-slate-700">
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setMode("otp");
                      setOtpStep(1);
                      setError(null);
                      setInfo(null);
                    }}
                    className="text-[11px] font-bold text-[#0D7B6C] hover:underline cursor-pointer"
                  >
                    Use 6-digit email code →
                  </button>
                </div>
                <div className="relative">
                  <input
                    type={showPassword ? "text" : "password"}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter admin password"
                    className="w-full pl-10 pr-10 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 font-mono font-medium text-xs focus:border-[#0D7B6C] outline-none transition placeholder:text-slate-400"
                  />
                  <Lock size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 transition cursor-pointer"
                  >
                    {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={isLoading}
                className="w-full mt-2 py-3 rounded-xl bg-gradient-to-r from-[#0F8B7D] to-teal-600 hover:from-[#0D7A6E] hover:to-teal-500 text-white text-xs font-bold tracking-wide flex items-center justify-center gap-2 shadow-lg shadow-teal-900/30 transition cursor-pointer disabled:opacity-60"
              >
                {isLoading ? (
                  <>
                    <Loader2 size={15} className="animate-spin" />
                    <span>Verifying Credentials...</span>
                  </>
                ) : (
                  <>
                    <span>Enter Super Admin Portal</span>
                    <ArrowRight size={15} />
                  </>
                )}
              </button>
            </form>
          ) : otpStep === 1 ? (
            <form onSubmit={handleSendOtp} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Authorized Admin Email Address
                </label>
                <div className="relative">
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Enter authorized admin email"
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 font-medium text-xs focus:border-[#0D7B6C] outline-none transition placeholder:text-slate-400"
                  />
                  <Mail size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                </div>
                <p className="text-[11px] text-slate-500 mt-1.5 leading-relaxed">
                  We will send a 6-digit verification code to enter the Admin Dashboard. You can change your admin password inside once logged in.
                </p>
              </div>

              <button
                type="submit"
                disabled={isLoading}
                className="w-full py-3 rounded-xl bg-gradient-to-r from-[#0F8B7D] to-teal-600 hover:from-[#0D7A6E] hover:to-teal-500 text-white text-xs font-bold tracking-wide flex items-center justify-center gap-2 shadow-lg shadow-teal-900/30 transition cursor-pointer disabled:opacity-60"
              >
                {isLoading ? (
                  <>
                    <Loader2 size={15} className="animate-spin" />
                    <span>Sending Code...</span>
                  </>
                ) : (
                  <>
                    <KeyRound size={15} />
                    <span>Send 6-Digit Verification Code</span>
                  </>
                )}
              </button>
            </form>
          ) : (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <div className="flex items-center justify-between text-[11px]">
                <button
                  type="button"
                  onClick={() => {
                    setOtpStep(1);
                    setOtpCode("");
                    setError(null);
                    setInfo(null);
                  }}
                  className="font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  ← Change email
                </button>
                <span className="font-mono font-bold text-[#0D7B6C] bg-teal-50 border border-teal-200 px-2.5 py-0.5 rounded-full">
                  {maskedEmail || maskAdminEmail(email)}
                </span>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  6-Digit Verification Code
                </label>
                <input
                  type="text"
                  required
                  maxLength={6}
                  autoFocus
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ""))}
                  placeholder="000000"
                  className="w-full text-center tracking-[0.35em] font-mono font-bold py-3 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0D7B6C]"
                />
              </div>

              <button
                type="submit"
                disabled={isLoading || otpCode.length !== 6}
                className="w-full py-3 rounded-xl bg-gradient-to-r from-[#0F8B7D] to-teal-600 hover:from-[#0D7A6E] hover:to-teal-500 text-white text-xs font-bold tracking-wide flex items-center justify-center gap-2 shadow-lg shadow-teal-900/30 transition cursor-pointer disabled:opacity-50"
              >
                {isLoading ? (
                  <>
                    <Loader2 size={15} className="animate-spin" />
                    <span>Verifying...</span>
                  </>
                ) : (
                  <>
                    <span>Verify &amp; Enter Admin Dashboard</span>
                    <ArrowRight size={15} />
                  </>
                )}
              </button>

              <div className="text-center text-xs">
                {cooldown > 0 ? (
                  <span className="text-slate-400 font-mono text-[11px]">Resend code in {cooldown}s</span>
                ) : (
                  <button
                    type="button"
                    disabled={isLoading}
                    onClick={() => handleSendOtp()}
                    className="text-[#0D7B6C] font-bold hover:underline cursor-pointer"
                  >
                    Resend 6-digit code
                  </button>
                )}
              </div>
            </form>
          )}

          <div className="mt-6 pt-4 border-t border-slate-200 text-center">
            <Link
              href="/login"
              className="text-[11px] font-semibold text-slate-500 hover:text-slate-800 transition"
            >
              ← Return to Standard User Login
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
