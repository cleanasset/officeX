"use client";

import React, { Suspense, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import Sidebar from "@/components/Sidebar";
import Topbar from "@/components/Topbar";
import MobileBottomNav from "@/components/MobileBottomNav";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import { KeyRound, X, CheckCircle2, AlertCircle, Loader2 } from "lucide-react";

function PortalLayoutContent({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const isLoginPage = pathname === "/admin/login";
  const [isAuthorized, setIsAuthorized] = useState(isLoginPage);
  const [pwdModalOpen, setPwdModalOpen] = useState(false);
  const [newAdminPwd, setNewAdminPwd] = useState("");
  const [confirmAdminPwd, setConfirmAdminPwd] = useState("");
  const [pwdSaving, setPwdSaving] = useState(false);
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [pwdSuccess, setPwdSuccess] = useState<string | null>(null);

  const handleUpdateAdminPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdError(null);
    setPwdSuccess(null);
    if (newAdminPwd.length < 10) {
      setPwdError("New password must be at least 10 characters.");
      return;
    }
    if (newAdminPwd !== confirmAdminPwd) {
      setPwdError("Passwords do not match.");
      return;
    }
    setPwdSaving(true);
    try {
      const res = await fetch("/api/admin/security/password", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({ new_password: newAdminPwd, confirm_password: confirmAdminPwd }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setPwdError(data.error || "Failed to update password.");
        return;
      }
      setPwdSuccess("Super Admin password updated successfully.");
      setNewAdminPwd("");
      setConfirmAdminPwd("");
    } catch {
      setPwdError("Network error while updating password.");
    } finally {
      setPwdSaving(false);
    }
  };

  useEffect(() => {
    if (isLoginPage) return;
    let cancelled = false;

    const verifyAdmin = async () => {
      try {
        const res = await fetch("/api/users/me", {
          headers: getClientAuthHeaders(),
          cache: "no-store",
        });
        if (!res.ok) {
          if (!cancelled) {
            setIsAuthorized(false);
            router.replace(`/admin/login?redirect=${encodeURIComponent(pathname)}`);
          }
          return;
        }
        const data = await res.json();
        if (data?.user?.isAdmin) {
          if (!cancelled) setIsAuthorized(true);
        } else if (!cancelled) {
          setIsAuthorized(false);
          router.replace(`/admin/login?redirect=${encodeURIComponent(pathname)}`);
        }
      } catch {
        if (!cancelled) {
          setIsAuthorized(false);
          router.replace(`/admin/login?redirect=${encodeURIComponent(pathname)}`);
        }
      }
    };

    void verifyAdmin();
    return () => {
      cancelled = true;
    };
  }, [pathname, isLoginPage, router]);

  if (isLoginPage) {
    return <>{children}</>;
  }

  if (!isAuthorized) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex flex-col items-center justify-center text-slate-900">
        <div className="w-8 h-8 border-2 border-[#0D7B6C] border-t-transparent rounded-full animate-spin mb-4" />
        <p className="text-xs font-mono text-slate-500 tracking-wider">Verifying Super Admin Authorization...</p>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-slate-50 w-full max-w-full overflow-x-hidden">
      {/* Navigation Sidebar */}
      <Sidebar />
      
      {/* Main Panel */}
      <div className="flex-1 min-w-0 pl-0 md:pl-[260px] flex flex-col max-w-full overflow-x-hidden">
        {/* Top Header Bar */}
        <Topbar />
        
        {/* Main Content Area */}
        <main className="flex-1 mt-[60px] p-4 md:p-8 overflow-y-auto min-w-0 max-w-full overflow-x-hidden pb-24 md:pb-8">
          <div className="flex justify-end mb-4">
            <button
              type="button"
              onClick={() => {
                setPwdError(null);
                setPwdSuccess(null);
                setPwdModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-bold shadow-2xs transition cursor-pointer"
            >
              <KeyRound size={13} className="text-[#0D7B6C]" />
              <span>Change Admin Password</span>
            </button>
          </div>
          {children}
        </main>
      </div>

      {/* Admin Change Password Modal */}
      {pwdModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="relative w-full max-w-md rounded-2xl bg-white border border-slate-200 p-6 shadow-2xl">
            <button
              type="button"
              onClick={() => setPwdModalOpen(false)}
              className="absolute top-4 right-4 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              aria-label="Close"
            >
              <X size={16} />
            </button>
            <h3 className="text-base font-black text-slate-900 mb-1 flex items-center gap-2">
              <KeyRound size={17} className="text-[#0D7B6C]" />
              <span>Change Admin Password</span>
            </h3>
            <p className="text-xs text-slate-500 mb-4">
              Update your Super Admin login password (minimum 10 characters with letters, numbers &amp; symbols).
            </p>
            {pwdError && (
              <div className="mb-3 p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
                <AlertCircle size={14} className="shrink-0" />
                <span>{pwdError}</span>
              </div>
            )}
            {pwdSuccess && (
              <div className="mb-3 p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs flex items-center gap-2">
                <CheckCircle2 size={14} className="shrink-0" />
                <span>{pwdSuccess}</span>
              </div>
            )}
            <form onSubmit={handleUpdateAdminPassword} className="space-y-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">New Password</label>
                <input
                  type="password"
                  required
                  value={newAdminPwd}
                  onChange={(e) => setNewAdminPwd(e.target.value)}
                  placeholder="••••••••••••"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-sm outline-none focus:border-[#0D7B6C]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Confirm New Password</label>
                <input
                  type="password"
                  required
                  value={confirmAdminPwd}
                  onChange={(e) => setConfirmAdminPwd(e.target.value)}
                  placeholder="••••••••••••"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-sm outline-none focus:border-[#0D7B6C]"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPwdModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 text-xs font-bold hover:bg-slate-50 cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={pwdSaving}
                  className="px-4 py-2 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {pwdSaving && <Loader2 size={13} className="animate-spin" />}
                  <span>Save Password</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Fixed Mobile Bottom App Bar */}
      <MobileBottomNav />
    </div>
  );
}

export default function PortalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center"><div className="w-6 h-6 border-2 border-[#0D7B6C] border-t-transparent rounded-full animate-spin" /></div>}>
      <PortalLayoutContent>{children}</PortalLayoutContent>
    </Suspense>
  );
}
