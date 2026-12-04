"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Building2,
  Briefcase,
  CheckCircle2,
  Eye,
  Filter,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  Store,
  UserCheck,
  Users,
  Wrench,
  X,
  MessageSquare,
} from "lucide-react";
import { getClientAuthHeaders } from "@/lib/auth-storage";

type FilterOption = {
  id: string;
  label: string;
  count: number;
};

export default function AdminUserDirectoryPage() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [users, setUsers] = useState<any[]>([]);
  const [orgs, setOrgs] = useState<any[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [ecosystemFilter, setEcosystemFilter] = useState<string>("all");
  const [roleFilter, setRoleFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [inspectingUser, setInspectingUser] = useState<any | null>(null);

  async function loadDirectory() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/users", {
        headers: getClientAuthHeaders(),
        credentials: "include",
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.error || "Failed to load platform users.");
      } else {
        setUsers(data.users || []);
        setOrgs(data.organizations || []);
        setCounts(data.counts || {});
      }
    } catch {
      setError("Network error while loading live user directory.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadDirectory();
  }, []);

  const ecosystemFilters: FilterOption[] = [
    { id: "all", label: "All Users", count: counts.all ?? users.length },
    { id: "rent_roll", label: "Rent Roll Ecosystem", count: counts.rent_roll_all ?? 0 },
    { id: "marketplace", label: "Office Marketplace", count: counts.marketplace_owner ?? 0 },
    { id: "package", label: "Full Package Suites", count: counts.package ?? 0 },
    { id: "subscribed", label: "Subscribed / Active", count: counts.subscribed ?? 0 },
    { id: "unsubscribed", label: "Unsubscribed", count: counts.unsubscribed ?? 0 },
  ];

  const roleFilters: FilterOption[] = [
    { id: "all", label: "All Roles", count: users.length },
    { id: "property_owner", label: "Property Owners", count: counts.property_owner ?? 0 },
    { id: "property_manager", label: "Property Managers", count: counts.property_manager ?? 0 },
    { id: "facility_manager", label: "Facility Managers", count: counts.facility_manager ?? 0 },
    { id: "finance_manager", label: "Finance / AR", count: counts.finance_manager ?? 0 },
    { id: "leasing_manager", label: "Leasing / Brokers", count: counts.leasing_manager ?? 0 },
    { id: "tenant", label: "Tenants / Occupants", count: counts.tenant ?? 0 },
    { id: "auditor", label: "Auditors", count: counts.auditor ?? 0 },
    { id: "marketplace_owner", label: "Marketplace Owners", count: users.filter((u) => u.effectiveRole === "marketplace_owner").length },
    { id: "super_admin", label: "Super Admins", count: counts.super_admin ?? 0 },
  ];

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return users.filter((u) => {
      if (ecosystemFilter === "rent_roll" && !u.isRentRollUser) return false;
      if (ecosystemFilter === "marketplace" && !u.isMarketplaceHost) return false;
      if (ecosystemFilter === "package" && !u.modules?.allInOne && u.effectiveRole !== "super_admin") return false;
      if (ecosystemFilter === "subscribed" && !u.activeSubscription && !u.vcSubscription && !(u.entitlements?.length > 0)) return false;
      if (ecosystemFilter === "unsubscribed" && (u.activeSubscription || u.vcSubscription || u.entitlements?.length > 0 || u.effectiveRole === "super_admin")) return false;

      if (roleFilter !== "all") {
        if (roleFilter === "marketplace_owner") {
          if (!u.isMarketplaceHost) return false;
        } else if (u.effectiveRole !== roleFilter) {
          return false;
        }
      }

      if (q) {
        const hay = `${u.fullName || ""} ${u.email || ""} ${u.orgName || ""} ${u.effectiveRoleLabel || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [users, ecosystemFilter, roleFilter, searchQuery]);

  return (
    <div className="min-h-screen bg-slate-50 p-6 md:p-8 font-sans">
      <div className="max-w-7xl mx-auto space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-bold text-[#0F8B7D] mb-1">
              <Link href="/admin?tab=users" className="hover:underline">
                ← Back to Super Admin Console
              </Link>
            </div>
            <h1 className="text-2xl font-black text-slate-900">OfficeX Platform Users &amp; Role Classification</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Live PostgreSQL user ledger segmented across Rent Roll roles, Office Marketplace operators, and active subscriptions.
            </p>
          </div>
          <button
            type="button"
            onClick={loadDirectory}
            disabled={loading}
            className="px-4 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-xs font-bold text-slate-700 flex items-center gap-2 cursor-pointer self-start"
          >
            {loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
            <span>Refresh Live Data</span>
          </button>
        </div>

        {/* Summary KPI Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {[
            { label: "Total Platform Users", value: counts.all ?? users.length, tone: "text-slate-900" },
            { label: "Property Owners", value: counts.property_owner ?? 0, tone: "text-teal-700" },
            { label: "Property Managers", value: counts.property_manager ?? 0, tone: "text-indigo-700" },
            { label: "Tenants / Occupants", value: counts.tenant ?? 0, tone: "text-amber-700" },
            { label: "Marketplace Hosts", value: counts.marketplace_owner ?? 0, tone: "text-blue-700" },
            { label: "Active Subscriptions", value: counts.subscribed ?? 0, tone: "text-emerald-700" },
          ].map((k) => (
            <div key={k.label} className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">{k.label}</span>
              <div className={`text-2xl font-black mt-1 ${k.tone}`}>{k.value}</div>
            </div>
          ))}
        </div>

        {error && (
          <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
            {error}
          </div>
        )}

        {/* Filter Controls */}
        <div className="bg-white border border-slate-200 rounded-3xl p-5 shadow-xs space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-black uppercase text-slate-400 mr-1 flex items-center gap-1">
                <Filter size={11} /> Module:
              </span>
              {ecosystemFilters.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setEcosystemFilter(f.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                    ecosystemFilter === f.id
                      ? "bg-[#0F8B7D] text-white"
                      : "bg-slate-100 hover:bg-slate-200 text-slate-700"
                  }`}
                >
                  {f.label} ({f.count})
                </button>
              ))}
            </div>

            <div className="relative w-full md:w-72">
              <Search size={14} className="absolute left-3 top-2.5 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name, email, role, org..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs focus:outline-none focus:border-[#0F8B7D]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 pt-3 border-t border-slate-100">
            <span className="text-[10px] font-black uppercase text-slate-400 mr-1">Role Filter:</span>
            {roleFilters.map((rf) => (
              <button
                key={rf.id}
                type="button"
                onClick={() => setRoleFilter(rf.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                  roleFilter === rf.id
                    ? "bg-slate-900 text-white"
                    : "bg-slate-100 hover:bg-slate-200 text-slate-600"
                }`}
              >
                {rf.label} ({rf.count})
              </button>
            ))}
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-2xl">
            <table className="w-full text-left text-xs text-slate-700">
              <thead className="bg-slate-50 text-slate-500 uppercase text-[10px] font-extrabold border-b border-slate-200">
                <tr>
                  <th className="p-3">User &amp; Organization</th>
                  <th className="p-3">Email &amp; Effective Role</th>
                  <th className="p-3">SaaS / Marketplace Status</th>
                  <th className="p-3">Portfolio Footprint</th>
                  <th className="p-3">Registered</th>
                  <th className="p-3 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-slate-400">
                      <Loader2 size={18} className="animate-spin inline mr-2" /> Loading live PostgreSQL user records...
                    </td>
                  </tr>
                ) : filteredUsers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-slate-400">
                      No users match the selected filters.
                    </td>
                  </tr>
                ) : (
                  filteredUsers.map((u) => {
                    const userProps = u.properties || [];
                    const totalArea = Number(u.totalAreaSqft || 0);
                    return (
                      <tr key={`${u.id}-${u.email}`} className="hover:bg-slate-50/70">
                        <td className="p-3">
                          <div className="font-bold text-slate-900">{u.fullName || "User Account"}</div>
                          <div className="text-[10px] text-slate-500 font-mono">{u.orgName}</div>
                        </td>
                        <td className="p-3">
                          <div className="font-mono text-slate-800">{u.email}</div>
                          <div className="flex flex-wrap items-center gap-1 mt-1">
                            <span className="px-2 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200 text-[10px] font-bold">
                              {u.effectiveRoleLabel}
                            </span>
                            {u.isMarketplaceHost && u.effectiveRole !== "marketplace_owner" && (
                              <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                                Marketplace Host
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="p-3">
                          {u.activeSubscription ? (
                            <div className="space-y-0.5">
                              <span className="inline-block px-2 py-0.5 rounded font-bold text-[10px] bg-emerald-50 text-emerald-800 border border-emerald-200">
                                {u.activeSubscription.planName} · ₹{Number(u.activeSubscription.amount || 0).toLocaleString("en-IN")}
                              </span>
                              <div className="text-[10px] font-mono text-slate-500">
                                {u.activeSubscription.durationMonths || 1} mo · {u.activeSubscription.daysRemaining}d left (ends {u.activeSubscription.endsAt || "—"})
                              </div>
                            </div>
                          ) : u.vcSubscription ? (
                            <span className="px-2 py-0.5 rounded font-bold text-[10px] bg-indigo-50 text-indigo-800 border border-indigo-200">
                              VC Pass Active ({u.vcSubscription.daysRemaining}d left)
                            </span>
                          ) : u.isMarketplaceHost ? (
                            <span className="px-2 py-0.5 rounded font-bold text-[10px] bg-amber-50 text-amber-800 border border-amber-200">
                              {u.marketplace?.listingsCount || 0} Marketplace Listings
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded font-bold text-[10px] bg-slate-100 text-slate-600">
                              {u.effectiveRole === "tenant" ? "Tenant Portal Access" : u.effectiveRole === "property_manager" ? "Delegated Manager Access" : "No Paid Subscription"}
                            </span>
                          )}
                        </td>
                        <td className="p-3">
                          <div className="font-mono font-bold text-slate-800">
                            {userProps.length > 0 ? `${userProps.length} Props · ${totalArea.toLocaleString("en-IN")} sq.ft` : "0 Properties"}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {u.activeLeasesCount || 0} Active Leases
                          </div>
                        </td>
                        <td className="p-3 font-mono text-[11px] text-slate-500">
                          {u.createdAt ? new Date(u.createdAt).toLocaleDateString("en-IN") : "—"}
                        </td>
                        <td className="p-3 text-right">
                          <button
                            type="button"
                            onClick={() => setInspectingUser(u)}
                            className="px-3 py-1.5 rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-800 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Eye size={12} />
                            <span>User Detail</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* User Detail Dossier Modal */}
      {inspectingUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="bg-white rounded-3xl max-w-3xl w-full p-6 space-y-5 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-base font-black text-slate-900">{inspectingUser.fullName}</h3>
                <p className="text-xs text-slate-500 font-mono">
                  {inspectingUser.email} · {inspectingUser.effectiveRoleLabel} · Org: {inspectingUser.orgName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectingUser(null)}
                className="p-2 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
                <span className="text-[10px] text-slate-400 uppercase font-bold block">Effective Role</span>
                <span className="font-bold text-slate-900 mt-0.5 block">{inspectingUser.effectiveRoleLabel}</span>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
                <span className="text-[10px] text-slate-400 uppercase font-bold block">Properties &amp; Area</span>
                <span className="font-bold text-teal-800 mt-0.5 block">
                  {inspectingUser.properties?.length || 0} · {Number(inspectingUser.totalAreaSqft || 0).toLocaleString("en-IN")} sq.ft
                </span>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
                <span className="text-[10px] text-slate-400 uppercase font-bold block">Active Leases</span>
                <span className="font-bold text-slate-900 mt-0.5 block">{inspectingUser.activeLeasesCount || 0}</span>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
                <span className="text-[10px] text-slate-400 uppercase font-bold block">Total Paid</span>
                <span className="font-bold text-emerald-700 font-mono mt-0.5 block">
                  ₹{Number(inspectingUser.totalPaidAmount || 0).toLocaleString("en-IN")}
                </span>
              </div>
            </div>

            {/* Subscriptions */}
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-slate-800 uppercase">Subscriptions &amp; Remaining Days</h4>
              {(!inspectingUser.subscriptions || inspectingUser.subscriptions.length === 0) && !inspectingUser.vcSubscription ? (
                <div className="p-3 rounded-xl border border-dashed border-slate-200 text-xs text-slate-500">
                  No subscription records under this account.
                </div>
              ) : (
                <div className="border border-slate-200 rounded-xl overflow-hidden text-xs">
                  <table className="w-full text-left">
                    <thead className="bg-slate-50 text-[10px] uppercase font-bold text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="p-2.5">Plan</th>
                        <th className="p-2.5">Cycle &amp; Period</th>
                        <th className="p-2.5">Remaining</th>
                        <th className="p-2.5">Amount</th>
                        <th className="p-2.5">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(inspectingUser.subscriptions || []).map((s: any, idx: number) => (
                        <tr key={idx}>
                          <td className="p-2.5 font-bold text-slate-900">{s.planName}</td>
                          <td className="p-2.5 font-mono text-[11px] text-slate-600">
                            {s.billingCycle} ({s.durationMonths || 1} mo) · {s.startsAt || "—"} → {s.endsAt || "—"}
                          </td>
                          <td className="p-2.5 font-mono font-bold text-teal-700">{s.daysRemaining} days</td>
                          <td className="p-2.5 font-mono font-bold">₹{Number(s.amount || 0).toLocaleString("en-IN")}</td>
                          <td className="p-2.5 uppercase font-bold text-[10px]">{s.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Modules */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
              {[
                { label: "Commercial Rent Roll", active: Boolean(inspectingUser.modules?.rentRoll), icon: Building2 },
                { label: "Visitor Management", active: Boolean(inspectingUser.modules?.visitors), icon: UserCheck },
                { label: "Statutory Compliance", active: Boolean(inspectingUser.modules?.compliance), icon: ShieldCheck },
                { label: "CAFM & PPM", active: Boolean(inspectingUser.modules?.ppm), icon: Wrench },
                { label: "Tenant Helpdesk", active: Boolean(inspectingUser.modules?.helpdesk), icon: MessageSquare },
                { label: "Lease CRM", active: Boolean(inspectingUser.modules?.leaseCrm), icon: Briefcase },
              ].map((m) => {
                const Icon = m.icon;
                return (
                  <div key={m.label} className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between">
                    <span className="flex items-center gap-1.5 font-semibold text-slate-700">
                      <Icon size={14} className={m.active ? "text-teal-600" : "text-slate-400"} />
                      {m.label}
                    </span>
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${m.active ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-500"}`}>
                      {m.active ? "ACTIVE" : "LOCKED"}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* Properties */}
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-slate-800 uppercase">Linked Properties ({inspectingUser.properties?.length || 0})</h4>
              {(inspectingUser.properties || []).length === 0 ? (
                <p className="text-xs text-slate-400">No linked properties.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  {inspectingUser.properties.map((p: any) => (
                    <div key={p.id} className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between">
                      <div>
                        <div className="font-bold text-slate-900">{p.name}</div>
                        <div className="text-[10px] text-slate-500">{p.city || "—"} {p.state ? `, ${p.state}` : ""}</div>
                      </div>
                      <span className="font-mono font-bold text-teal-800">{Number(p.totalAreaSqft || 0).toLocaleString("en-IN")} sq.ft</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
