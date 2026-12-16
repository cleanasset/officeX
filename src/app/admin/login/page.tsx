"use client";

import React, { useState } from "react";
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
  Zap
} from "lucide-react";

export default function AdminLoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError(null);

    try {
      const res = await fetch("/api/auth/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identifier: email.trim().toLowerCase(),
          password: password.trim(),
        }),
      });

      const data = await res.json();

      if (!res.ok || !data.success || !(data.user?.isAdmin || data.user?.role_key === "super_admin")) {
        throw new Error(data.error || "Invalid Super Admin credentials");
      }

      // Server sets HttpOnly signed officex_session_token; purge any legacy JS-accessible auth/role/admin keys (RR-23).
      if (typeof window !== "undefined") {
        for (const k of ["officex_auth", "officex_admin", "officex_role", "officex_role_key", "officex_user_role"]) {
          localStorage.removeItem(k);
          sessionStorage.removeItem(k);
          document.cookie = `${k}=; path=/; expires=Thu, 01 Jan 1970 00:00:01 GMT; SameSite=Lax`;
        }
        localStorage.setItem("officex_user_email", email.trim().toLowerCase());
        localStorage.setItem("officex_user_name", data.user?.fullName || "OfficeX Super Administrator");
      }

      router.push("/admin");
    } catch (err: any) {
      setError(err.message || "Failed to authenticate Super Admin.");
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
          {error && (
            <div className="mb-5 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2 animate-shake">
              <AlertCircle size={15} className="shrink-0 text-rose-600" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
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
                  placeholder="admin@gmail.com"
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
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 transition"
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

          <div className="mt-6 pt-4 border-t border-slate-800/80 text-center">
            <Link
              href="/login"
              className="text-[11px] text-slate-500 hover:text-slate-300 transition"
            >
              ← Return to Standard User Login
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

