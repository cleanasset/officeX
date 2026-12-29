"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import {
  Building2,
  CheckCircle2,
  Users,
  Calendar,
  DollarSign,
  Briefcase,
  Settings,
  Ticket,
  ClipboardList,
  RefreshCw,
  Search,
  Loader2,
  ExternalLink,
  Plus,
  Save,
  ShieldCheck,
  AlertTriangle,
  XCircle,
} from "lucide-react";

export type MarketplaceSubTab =
  | "listings"
  | "approvals"
  | "enquiries"
  | "visits"
  | "deals"
  | "bookings"
  | "requirements"
  | "owners"
  | "settings";

interface Props {
  activeSub: MarketplaceSubTab;
  onSelectSub: (sub: MarketplaceSubTab) => void;
  onOpenPricing?: () => void;
}

const SUB_TABS: Array<{ id: MarketplaceSubTab; label: string; icon: any }> = [
  { id: "listings", label: "Spaces & Inventory", icon: Building2 },
  { id: "approvals", label: "Approvals", icon: CheckCircle2 },
  { id: "enquiries", label: "Leads CRM", icon: Users },
  { id: "visits", label: "Site Visits", icon: Calendar },
  { id: "deals", label: "Deals & LOI", icon: DollarSign },
  { id: "bookings", label: "Instant Bookings", icon: Ticket },
  { id: "requirements", label: "Requirements", icon: ClipboardList },
  { id: "owners", label: "Space Operators", icon: Briefcase },
  { id: "settings", label: "Cities & Rules", icon: Settings },
];

export function MarketplaceSubTabBar({ activeSub, onSelectSub, onOpenPricing }: Props) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 bg-white border border-slate-200 rounded-2xl p-2 shadow-2xs">
      {SUB_TABS.map((t) => {
        const Icon = t.icon;
        const isActive = activeSub === t.id;
        return (
          <button
            key={t.id}
            type="button"
            onClick={() => onSelectSub(t.id)}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
              isActive
                ? "bg-[#0F8B7D] text-white shadow-xs"
                : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            }`}
          >
            <Icon size={13} />
            <span>{t.label}</span>
          </button>
        );
      })}
      {onOpenPricing && (
        <button
          type="button"
          onClick={onOpenPricing}
          className="px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 transition cursor-pointer ml-auto"
        >
          <DollarSign size={13} />
          <span>Tariffs &amp; GST</span>
        </button>
      )}
      <Link
        href="/admin/kyc"
        className="px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 text-slate-700 bg-slate-100 hover:bg-slate-200 transition"
      >
        <ShieldCheck size={13} />
        <span>Unified KYC</span>
      </Link>
    </div>
  );
}

export default function AdminMarketplaceSubViews({
  activeSub,
}: {
  activeSub: Exclude<MarketplaceSubTab, "listings">;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [rows, setRows] = useState<any[]>([]);
  const [metrics, setMetrics] = useState<any>({});
  const [brokers, setBrokers] = useState<any[]>([]);
  const [settings, setSettings] = useState<any>(null);
  const [newCityName, setNewCityName] = useState("");
  const [savingSettings, setSavingSettings] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [revertTarget, setRevertTarget] = useState<any | null>(null);
  const [revertRemarks, setRevertRemarks] = useState("");

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ view: activeSub, limit: "50" });
      if (q.trim()) params.set("q", q.trim());
      if (statusFilter !== "all") params.set("status", statusFilter);

      const res = await fetch(`/api/admin/marketplace?${params.toString()}`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || `Failed to load ${activeSub}`);
      }

      if (activeSub === "approvals") setRows(data.approvals || []);
      else if (activeSub === "enquiries") {
        setRows(data.enquiries || []);
        const bRes = await fetch("/api/admin/marketplace?view=brokers&limit=100", { cache: "no-store" });
        const bJson = bRes.ok ? await bRes.json() : { brokers: [] };
        setBrokers((bJson.brokers || []).filter((b: any) => b.kycStatus === "approved"));
      } else if (activeSub === "visits") setRows(data.visits || []);
      else if (activeSub === "deals") {
        setRows(data.deals || []);
        setMetrics(data.metrics || {});
      } else if (activeSub === "bookings") {
        setRows(data.bookings || []);
        setMetrics(data.metrics || {});
      } else if (activeSub === "requirements") setRows(data.requirements || []);
      else if (activeSub === "owners") setRows(data.owners || []);
      else if (activeSub === "settings") setSettings(data.settings || null);
    } catch (e: any) {
      setError(e?.message || "Failed to fetch data");
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [activeSub, q, statusFilter]);

  useEffect(() => {
    setQ("");
    setStatusFilter("all");
  }, [activeSub]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function sendUpdate(payload: Record<string, any>, successMsg: string) {
    setBusyId(String(payload.id || "settings"));
    try {
      const res = await fetch("/api/admin/marketplace", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        notify(json.error || "Update failed");
        return false;
      }
      notify(json.message || successMsg);
      await loadData();
      return true;
    } catch {
      notify("Network error updating record");
      return false;
    } finally {
      setBusyId(null);
    }
  }

  async function promoteToDeal(enq: any) {
    setBusyId(enq.id);
    try {
      const res = await fetch("/api/admin/marketplace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          view: "deal",
          data: {
            enquiryId: enq.id,
            listingId: enq.listingId || null,
            clientName: enq.companyName || enq.seekerName,
            intentType: "lease",
            dealStage: "inquiry",
            brokerEmail: enq.brokerEmail || null,
            brokerName: enq.brokerName || null,
            notes: `Promoted from enquiry (${enq.listingName || enq.city || ""})`,
          },
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success) {
        notify("Enquiry promoted to Deals Pipeline!");
      } else {
        notify(json.error || "Failed to create deal");
      }
    } finally {
      setBusyId(null);
    }
  }

  async function saveMarketplaceSettings() {
    if (!settings) return;
    setSavingSettings(true);
    try {
      await sendUpdate({ view: "settings", settings }, "Marketplace launch cities & rules saved!");
    } finally {
      setSavingSettings(false);
    }
  }

  const addLaunchCity = () => {
    const clean = newCityName.trim();
    if (!clean || !settings) return;
    const exists = (settings.launchCities || []).some(
      (c: any) => String(c.city || "").toLowerCase() === clean.toLowerCase()
    );
    if (exists) {
      notify(`${clean} is already in the list.`);
      return;
    }
    setSettings({
      ...settings,
      launchCities: [
        ...(settings.launchCities || []),
        { city: clean, active: false, priority: (settings.launchCities?.length || 0) + 1, propertiesCount: 0 },
      ],
    });
    setNewCityName("");
  };

  return (
    <div className="space-y-4 bg-white border border-slate-200 rounded-3xl p-5 sm:p-6 shadow-xs text-xs">
      {toast && (
        <div className="fixed bottom-6 right-6 z-50 bg-slate-900 text-white text-xs font-bold px-4 py-3 rounded-xl shadow-2xl flex items-center gap-2">
          <CheckCircle2 size={15} className="text-emerald-400" />
          <span>{toast}</span>
        </div>
      )}

      {/* Header + Filters */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-slate-100">
        <div>
          <h2 className="text-base font-black text-slate-900 capitalize">
            {SUB_TABS.find((t) => t.id === activeSub)?.label}
          </h2>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Live PostgreSQL records via <code>/api/admin/marketplace?view={activeSub}</code>
          </p>
        </div>
        {activeSub !== "settings" && (
          <div className="flex flex-wrap items-center gap-2">
            {activeSub !== "approvals" && (
              <div className="relative">
                <input
                  type="text"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && loadData()}
                  placeholder="Search..."
                  className="pl-8 pr-3 py-1.5 rounded-xl border border-slate-300 text-xs outline-none w-48 focus:border-[#0F8B7D]"
                />
                <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              </div>
            )}
            {(activeSub === "enquiries" || activeSub === "visits" || activeSub === "deals" || activeSub === "bookings") && (
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-3 py-1.5 rounded-xl border border-slate-300 text-xs bg-white font-semibold"
              >
                <option value="all">All Statuses</option>
                {activeSub === "enquiries" && ["new", "contacted", "visit_scheduled", "negotiating", "closed_won", "closed_lost"].map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
                {activeSub === "visits" && ["scheduled", "completed", "cancelled", "no_show"].map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
                {activeSub === "deals" && ["inquiry", "visit_scheduled", "visit_completed", "negotiation", "loi_issued", "contract_signed", "closed_won", "closed_lost"].map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
                {activeSub === "bookings" && ["pending_payment", "confirmed", "checked_in", "completed", "cancelled"].map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
              </select>
            )}
            <button
              type="button"
              onClick={loadData}
              className="p-2 rounded-xl border border-slate-300 hover:bg-slate-50 text-slate-600 cursor-pointer"
              title="Refresh"
            >
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-semibold flex items-center gap-2">
          <AlertTriangle size={14} /> {error}
        </div>
      )}

      {loading ? (
        <div className="py-14 flex items-center justify-center gap-2 text-slate-500">
          <Loader2 size={18} className="animate-spin text-[#0F8B7D]" /> Loading live data...
        </div>
      ) : activeSub === "settings" ? (
        !settings ? (
          <p className="py-8 text-center text-slate-400">No settings loaded.</p>
        ) : (
          <div className="space-y-6">
            {/* Launch Cities */}
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-black text-slate-900">Launch Cities (Live Marketplace Filter)</h3>
                  <p className="text-[11px] text-slate-500">Toggle which cities appear live on public search. Counts combine DB + master catalog.</p>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    placeholder="Add city (e.g. Pune)"
                    value={newCityName}
                    onChange={(e) => setNewCityName(e.target.value)}
                    className="px-3 py-1.5 rounded-xl border border-slate-300 text-xs w-40"
                  />
                  <button
                    type="button"
                    onClick={addLaunchCity}
                    className="px-3 py-1.5 rounded-xl bg-slate-900 text-white font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Plus size={13} /> Add City
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {(settings.launchCities || []).map((c: any, idx: number) => (
                  <div
                    key={c.city}
                    className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 ${
                      c.active ? "bg-emerald-50/60 border-emerald-200" : "bg-slate-50 border-slate-200"
                    }`}
                  >
                    <div>
                      <p className="font-black text-slate-900 text-sm">{c.city}</p>
                      <p className="text-[11px] text-slate-500">
                        {Number(c.propertiesCount || 0).toLocaleString("en-IN")} live spaces · Priority #{c.priority || idx + 1}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const updated = [...settings.launchCities];
                        updated[idx] = { ...updated[idx], active: !updated[idx].active };
                        setSettings({ ...settings, launchCities: updated });
                      }}
                      className={`px-3 py-1 rounded-full font-black text-[10px] uppercase cursor-pointer ${
                        c.active ? "bg-emerald-600 text-white" : "bg-slate-300 text-slate-700"
                      }`}
                    >
                      {c.active ? "Live" : "Off"}
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* Commission Rules */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-4 border-t border-slate-100">
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5">
                <label className="text-[10px] font-bold uppercase text-slate-500">Standard Brokerage (%)</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="50"
                  value={settings.commissionRules?.standardBrokeragePct ?? 10}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      commissionRules: { ...settings.commissionRules, standardBrokeragePct: Number(e.target.value) },
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono font-bold"
                />
              </div>
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5">
                <label className="text-[10px] font-bold uppercase text-slate-500">Day Pass / Booking Fee (%)</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="50"
                  value={settings.commissionRules?.dayPassPlatformFeePct ?? 15}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      commissionRules: { ...settings.commissionRules, dayPassPlatformFeePct: Number(e.target.value) },
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono font-bold"
                />
              </div>
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5">
                <label className="text-[10px] font-bold uppercase text-slate-500">Lock-in Threshold (Months)</label>
                <input
                  type="number"
                  min="0"
                  value={settings.commissionRules?.lockinThresholdMonths ?? 12}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      commissionRules: { ...settings.commissionRules, lockinThresholdMonths: Number(e.target.value) },
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono font-bold"
                />
              </div>
            </div>

            {/* Policy Toggles */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-4 border-t border-slate-100">
              {[
                ["requireReraForBrokers", "Require RERA for Brokers"],
                ["requirePanGstForOperators", "Require PAN/GST for Hosts"],
                ["autoPublishApprovedOperators", "Auto-Publish Verified Hosts"],
              ].map(([key, label]) => (
                <label key={key} className="p-3.5 rounded-2xl border border-slate-200 flex items-center justify-between cursor-pointer bg-slate-50/70">
                  <span className="font-bold text-slate-800">{label}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.verificationPolicy?.[key])}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        verificationPolicy: { ...settings.verificationPolicy, [key]: e.target.checked },
                      })
                    }
                    className="w-4 h-4 accent-[#0F8B7D]"
                  />
                </label>
              ))}
            </div>

            {/* Hidden Master Catalogue Slugs */}
            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2 pt-3">
              <label className="text-[10px] font-bold uppercase text-slate-600 block">
                Hidden Master Catalogue Listing Slugs (comma-separated)
              </label>
              <input
                type="text"
                placeholder="e.g. officex-pannal, space-104"
                value={Array.isArray(settings.hiddenMasterIds) ? settings.hiddenMasterIds.join(", ") : ""}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    hiddenMasterIds: e.target.value
                      .split(",")
                      .map((s) => s.trim())
                      .filter(Boolean),
                  })
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono text-xs"
              />
              <p className="text-[11px] text-slate-500">
                Any slug listed here is immediately hidden from public search and Broker inventory without touching the master JSON file.
              </p>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                disabled={savingSettings}
                onClick={saveMarketplaceSettings}
                className="px-6 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7368] text-white font-black flex items-center gap-2 shadow-sm cursor-pointer disabled:opacity-60"
              >
                <Save size={14} /> {savingSettings ? "Saving..." : "Save Cities & Marketplace Rules"}
              </button>
            </div>
          </div>
        )
      ) : activeSub === "approvals" ? (
        <div className="space-y-3">
          {rows.length === 0 ? (
            <p className="py-10 text-center text-slate-400">No pending space approvals right now.</p>
          ) : (
            rows.map((item) => (
              <div key={item.id} className="p-4 rounded-2xl border border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <img
                    src={item.featuredImage || item.images?.[0] || "/images/showcase_commercial_warmshell.jpg"}
                    alt={item.title}
                    className="w-16 h-14 rounded-xl object-cover border border-slate-200 bg-slate-100 shrink-0"
                    onError={(e) => { e.currentTarget.src = "/images/showcase_commercial_warmshell.jpg"; }}
                  />
                  <div className="space-y-0.5">
                    <div className="font-black text-slate-900 text-sm">{item.title}</div>
                    <div className="text-slate-500">
                      {[item.requesterName, item.requesterRole, item.ownerEmail].filter(Boolean).join(" · ")}
                    </div>
                    <div className="text-slate-600 font-semibold">{item.details}</div>
                    {item.complianceDocs?.ownershipDoc?.dataUrl ? (
                      <a
                        href={item.complianceDocs.ownershipDoc.dataUrl}
                        download={item.complianceDocs.ownershipDoc.fileName || "ownership-proof"}
                        className="inline-block text-[11px] font-bold text-emerald-700 underline pt-0.5"
                      >
                        Download Proof: {item.complianceDocs.ownershipDoc.fileName}
                      </a>
                    ) : (
                      <span className="inline-block text-[11px] font-bold text-amber-700 pt-0.5">No ownership proof attached</span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    disabled={busyId === item.id}
                    onClick={() => {
                      setRevertTarget(item);
                      setRevertRemarks("");
                    }}
                    className="px-3.5 py-2 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold cursor-pointer flex items-center gap-1"
                  >
                    <XCircle size={13} /> Revert
                  </button>
                  <button
                    disabled={busyId === item.id}
                    onClick={() => sendUpdate({ view: "moderation", id: item.id, action: "approve" }, "Space approved & published!")}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer flex items-center gap-1"
                  >
                    <CheckCircle2 size={13} /> Approve &amp; Publish
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      ) : activeSub === "enquiries" ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <p className="text-[11px] text-slate-500">
              <b>Round-Robin</b> matches approved brokers by <b>same business area first</b>, then <b>same city</b> — and automatically skips <b>Direct Only (0% Fee)</b> properties.
            </p>
            <button
              disabled={busyId === "rr-all" || brokers.length === 0}
              onClick={async () => {
                setBusyId("rr-all");
                try {
                  const res = await fetch("/api/admin/marketplace", {
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ view: "auto_assign_round_robin" }),
                  });
                  const json = await res.json().catch(() => ({}));
                  notify(json.message || json.error || "Round-Robin completed.");
                  await loadData();
                } finally {
                  setBusyId(null);
                }
              }}
              className="px-3 py-1.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white font-bold text-[11px] cursor-pointer disabled:opacity-50"
            >
              {busyId === "rr-all" ? "Assigning..." : "Auto-Assign Unassigned (Area Round-Robin)"}
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-50 text-[10px] font-bold uppercase text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="p-3">Seeker / Company</th>
                  <th className="p-3">Space / City</th>
                  <th className="p-3">Seats / Budget</th>
                  <th className="p-3">Assigned Broker</th>
                  <th className="p-3">Status</th>
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.length === 0 ? (
                  <tr><td colSpan={6} className="p-10 text-center text-slate-400">No enquiries found.</td></tr>
                ) : rows.map((r) => {
                  const isDirectOnly = r.listingAllowBrokers === false;
                  return (
                    <tr key={r.id} className="hover:bg-slate-50/70">
                      <td className="p-3">
                        <div className="font-bold text-slate-900">{r.companyName || r.seekerName}</div>
                        <div className="text-[11px] text-slate-500">{r.seekerEmail} · {r.seekerPhone}</div>
                      </td>
                      <td className="p-3">
                        <div className="font-semibold text-slate-800">{r.listingName || "General Enquiry"}</div>
                        <div className="text-[11px] text-slate-500">
                          {r.listingArea ? `${r.listingArea}, ` : ""}{r.city || "—"}
                        </div>
                        {isDirectOnly && (
                          <span className="inline-block mt-1 px-2 py-0.5 rounded-full bg-slate-100 border border-slate-300 text-slate-700 text-[9px] font-black uppercase">
                            Direct Only · No Brokers
                          </span>
                        )}
                      </td>
                      <td className="p-3 text-slate-700">
                        {r.seatsRequired || "—"} seats ·{" "}
                        {r.budget
                          ? /^\d+(\.\d+)?$/.test(String(r.budget).trim())
                            ? `₹${Math.round(Number(r.budget)).toLocaleString("en-IN")}`
                            : r.budget
                          : "—"}
                      </td>
                      <td className="p-3">
                        {isDirectOnly ? (
                          <span className="text-[11px] font-bold text-slate-600">Direct Owner (0% Fee)</span>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <select
                              value={r.brokerEmail || ""}
                              disabled={busyId === r.id}
                              onChange={(e) => sendUpdate({ view: "assign_lead", id: r.id, enquiryId: r.id, brokerEmail: e.target.value }, "Lead assignment updated!")}
                              className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-[11px] font-semibold"
                            >
                              <option value="">Direct Owner (0%)</option>
                              {brokers.map((b) => (
                                <option key={b.id} value={b.email}>{b.companyName || b.contactPerson}</option>
                              ))}
                            </select>
                            {!r.brokerEmail && brokers.length > 0 && (
                              <button
                                disabled={busyId === r.id}
                                title="Auto-assign via Nearest Area/City Round-Robin"
                                onClick={() => sendUpdate({ view: "auto_assign_round_robin", id: r.id, enquiryId: r.id }, "Auto-assigned via Round-Robin!")}
                                className="px-2 py-1 rounded-lg bg-teal-50 hover:bg-teal-100 border border-teal-200 text-[#0F8B7D] font-bold text-[10px] cursor-pointer whitespace-nowrap"
                              >
                                Auto
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="p-3">
                        <select
                          value={r.status}
                          disabled={busyId === r.id}
                          onChange={(e) => sendUpdate({ view: "enquiry", id: r.id, status: e.target.value }, "Enquiry status updated!")}
                          className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-[11px] font-bold uppercase"
                        >
                          {["new", "contacted", "visit_scheduled", "negotiating", "closed_won", "closed_lost"].map((s) => (
                            <option key={s} value={s}>{s.replace(/_/g, " ")}</option>
                          ))}
                        </select>
                      </td>
                      <td className="p-3 text-right">
                        <button
                          disabled={busyId === r.id}
                          onClick={() => promoteToDeal(r)}
                          className="px-2.5 py-1 rounded-lg bg-teal-50 hover:bg-teal-100 border border-teal-200 text-teal-800 font-bold text-[11px] cursor-pointer"
                        >
                          + Deal
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : activeSub === "visits" ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead className="bg-slate-50 text-[10px] font-bold uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="p-3">Visitor</th>
                <th className="p-3">Scheduled</th>
                <th className="p-3">Host / Broker</th>
                <th className="p-3">Feedback</th>
                <th className="p-3 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.length === 0 ? (
                <tr><td colSpan={5} className="p-10 text-center text-slate-400">No site visits scheduled yet.</td></tr>
              ) : rows.map((r) => (
                <tr key={r.id}>
                  <td className="p-3">
                    <div className="font-bold text-slate-900">{r.visitorName}</div>
                    <div className="text-[11px] text-slate-500">{r.visitorEmail || "—"} · {r.visitorPhone || "—"}</div>
                  </td>
                  <td className="p-3 font-mono">{r.scheduledDate} · {r.scheduledTime}</td>
                  <td className="p-3 text-slate-700">{r.hostName || "—"} {r.brokerEmail ? `(${r.brokerEmail})` : ""}</td>
                  <td className="p-3 text-slate-600">{r.feedback || "—"}</td>
                  <td className="p-3 text-right">
                    <select
                      value={r.status}
                      disabled={busyId === r.id}
                      onChange={(e) => sendUpdate({ view: "visit", id: r.id, status: e.target.value }, "Site visit updated!")}
                      className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-[11px] font-bold uppercase"
                    >
                      {["scheduled", "completed", "cancelled", "no_show"].map((s) => (
                        <option key={s} value={s}>{s.replace(/_/g, " ")}</option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : activeSub === "deals" ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
              <span className="text-[10px] font-bold uppercase text-slate-500">Pipeline Value (excl. Lost)</span>
              <div className="text-xl font-black text-slate-900 mt-0.5">₹{Math.round(metrics.totalPipelineValue || 0).toLocaleString("en-IN")}</div>
            </div>
            <div className="p-3.5 rounded-2xl bg-teal-50 border border-teal-200">
              <span className="text-[10px] font-bold uppercase text-teal-800">Won Commission</span>
              <div className="text-xl font-black text-[#0F8B7D] mt-0.5">₹{Math.round(metrics.totalCommissionEarned || 0).toLocaleString("en-IN")}</div>
            </div>
            <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
              <span className="text-[10px] font-bold uppercase text-slate-500">Active Deals</span>
              <div className="text-xl font-black text-slate-900 mt-0.5">{metrics.activeDealsCount || 0}</div>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-50 text-[10px] font-bold uppercase text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="p-3">Client / Intent</th>
                  <th className="p-3">Broker</th>
                  <th className="p-3">Value / Comm.</th>
                  <th className="p-3">LOI / Lease Ref</th>
                  <th className="p-3">Stage</th>
                  <th className="p-3 text-right">Payout</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.length === 0 ? (
                  <tr><td colSpan={6} className="p-10 text-center text-slate-400">No leasing deals yet.</td></tr>
                ) : rows.map((d) => (
                  <tr key={d.id}>
                    <td className="p-3">
                      <div className="font-bold text-slate-900">{d.clientName}</div>
                      <div className="text-[10px] uppercase font-bold text-slate-400">{d.intentType || "lease"}</div>
                    </td>
                    <td className="p-3 text-slate-600">{d.brokerName || d.brokerEmail || "Direct"}</td>
                    <td className="p-3 font-mono">
                      ₹{Number(d.dealValue || 0).toLocaleString("en-IN")}
                      <div className="text-[10px] text-[#0F8B7D] font-bold flex items-center gap-1.5 mt-0.5">
                        <span>Comm: ₹{Number(d.commissionAmount || 0).toLocaleString("en-IN")} ({d.commissionRate || 0}%)</span>
                        {d.commissionPayoutStatus !== "paid" && (
                          <button
                            type="button"
                            disabled={busyId === d.id}
                            onClick={() => {
                              const next = window.prompt(
                                `Set brokerage commission % for "${d.clientName}" (0–50). Note: 1 month rent ≈ 8.33% of annual TCV.`,
                                String(d.commissionRate ?? 10)
                              );
                              if (next === null) return;
                              const pct = Number(next.trim());
                              if (!Number.isFinite(pct) || pct < 0 || pct > 50) {
                                notify("Enter a valid percentage between 0 and 50.");
                                return;
                              }
                              sendUpdate({ view: "deal", id: d.id, commissionRate: pct }, `Commission updated to ${pct}%!`);
                            }}
                            className="px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-600 font-sans font-bold text-[9px] cursor-pointer"
                          >
                            Edit %
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="p-3 font-mono text-[11px]">{d.leaseData?.leaseRef || d.loiData?.loiRef || "—"}</td>
                    <td className="p-3">
                      <select
                        value={d.dealStage}
                        disabled={busyId === d.id}
                        onChange={(e) => sendUpdate({ view: "deal", id: d.id, dealStage: e.target.value }, "Deal stage updated!")}
                        className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-[11px] font-bold uppercase"
                      >
                        {["inquiry", "visit_scheduled", "visit_completed", "negotiation", "loi_issued", "contract_signed", "closed_won", "closed_lost"].map((s) => (
                          <option key={s} value={s}>{s.replace(/_/g, " ")}</option>
                        ))}
                      </select>
                    </td>
                    <td className="p-3 text-right">
                      {d.commissionPayoutStatus === "paid" ? (
                        <span className="text-emerald-700 font-bold text-[10px]">✓ {d.commissionTxId || "Paid"}</span>
                      ) : (
                        <button
                          disabled={busyId === d.id}
                          onClick={() => sendUpdate({ view: "brokerage", id: d.id, commissionPayoutStatus: "paid" }, "Brokerage marked Paid!")}
                          className="px-2.5 py-1 rounded-lg bg-slate-900 text-white font-bold text-[10px] cursor-pointer"
                        >
                          Mark Paid
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : activeSub === "bookings" ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200">
              <span className="text-[10px] font-bold uppercase text-emerald-800">Paid Bookings GMV</span>
              <div className="text-xl font-black text-emerald-900 mt-0.5">₹{Math.round(metrics.paidGmvInr || 0).toLocaleString("en-IN")}</div>
            </div>
            <div className="p-3.5 rounded-2xl bg-teal-50 border border-teal-200">
              <span className="text-[10px] font-bold uppercase text-teal-800">Platform Fees</span>
              <div className="text-xl font-black text-[#0F8B7D] mt-0.5">₹{Math.round(metrics.platformFeesInr || 0).toLocaleString("en-IN")}</div>
            </div>
            <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200">
              <span className="text-[10px] font-bold uppercase text-rose-800">Refunded Total</span>
              <div className="text-xl font-black text-rose-700 mt-0.5">₹{Math.round(metrics.refundedInr || 0).toLocaleString("en-IN")}</div>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-50 text-[10px] font-bold uppercase text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="p-3">Booking / Pass</th>
                  <th className="p-3">Seeker</th>
                  <th className="p-3">Space / Date</th>
                  <th className="p-3">Total / Fee / Host</th>
                  <th className="p-3">Status</th>
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.length === 0 ? (
                  <tr><td colSpan={6} className="p-10 text-center text-slate-400">No instant bookings yet.</td></tr>
                ) : rows.map((b) => (
                  <tr key={b.id}>
                    <td className="p-3 font-mono">
                      <div className="font-bold text-slate-900">{b.bookingCode}</div>
                      <div className="text-[10px] text-teal-700">{b.passCode || "—"}</div>
                    </td>
                    <td className="p-3">
                      <div className="font-bold text-slate-900">{b.seekerName}</div>
                      <div className="text-[11px] text-slate-500">{b.seekerEmail}</div>
                    </td>
                    <td className="p-3">
                      <div className="font-semibold text-slate-800">{b.listingName}</div>
                      <div className="text-[11px] text-slate-500 capitalize">{String(b.bookingType || "").replace(/_/g, " ")} · {b.bookingDate}</div>
                    </td>
                    <td className="p-3 font-mono">
                      ₹{Number(b.totalInr || 0).toLocaleString("en-IN")}
                      <div className="text-[10px] text-slate-500">Fee ₹{Number(b.platformFeeInr || 0)} · Host ₹{Number(b.hostPayoutInr || 0)}</div>
                    </td>
                    <td className="p-3">
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-800 text-[10px] font-bold uppercase">{b.bookingStatus}</span>
                      <div className="text-[10px] uppercase font-bold text-slate-500 mt-0.5">Pay: {b.paymentStatus}</div>
                    </td>
                    <td className="p-3 text-right space-x-1.5 whitespace-nowrap">
                      {b.bookingStatus !== "cancelled" && (
                        <button
                          disabled={busyId === b.id}
                          onClick={() => sendUpdate({ view: "booking", id: b.id, bookingStatus: "cancelled" }, "Booking cancelled.")}
                          className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 font-bold text-[10px] cursor-pointer"
                        >
                          Cancel
                        </button>
                      )}
                      {b.paymentStatus === "paid" && (
                        <button
                          disabled={busyId === b.id}
                          onClick={() => sendUpdate({ view: "booking", id: b.id, bookingStatus: "cancelled", paymentStatus: "refunded", notes: "Marked refunded by admin — issue actual transfer in Razorpay Dashboard." }, "Booking marked refunded.")}
                          className="px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-bold text-[10px] cursor-pointer"
                        >
                          Mark Refunded
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : activeSub === "requirements" ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead className="bg-slate-50 text-[10px] font-bold uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="p-3">Company / Contact</th>
                <th className="p-3">City / Type</th>
                <th className="p-3">Seats / Area</th>
                <th className="p-3">Budget / Move-In</th>
                <th className="p-3 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.length === 0 ? (
                <tr><td colSpan={5} className="p-10 text-center text-slate-400">No enterprise requirement briefs submitted yet.</td></tr>
              ) : rows.map((reqRow) => (
                <tr key={reqRow.id}>
                  <td className="p-3">
                    <div className="font-bold text-slate-900">{reqRow.companyName}</div>
                    <div className="text-[11px] text-slate-500">{reqRow.contactPerson || "—"} · {reqRow.email || "—"}</div>
                  </td>
                  <td className="p-3">{reqRow.targetCity} · {reqRow.workspaceType || "—"}</td>
                  <td className="p-3 font-mono">{reqRow.seatsRequired} seats {reqRow.areaSqft ? `/ ${reqRow.areaSqft} sqft` : ""}</td>
                  <td className="p-3">{reqRow.monthlyBudget || "—"} · {reqRow.targetMoveIn || "—"}</td>
                  <td className="p-3 text-right">
                    <select
                      value={reqRow.status}
                      disabled={busyId === reqRow.id}
                      onChange={(e) => sendUpdate({ view: "requirement", id: reqRow.id, status: e.target.value }, "Requirement updated!")}
                      className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-[11px] font-bold uppercase"
                    >
                      {["submitted", "matched", "in_progress", "closed"].map((s) => (
                        <option key={s} value={s}>{s.replace(/_/g, " ")}</option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : activeSub === "owners" ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead className="bg-slate-50 text-[10px] font-bold uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="p-3">Operator / Company</th>
                <th className="p-3">Type</th>
                <th className="p-3">Listings</th>
                <th className="p-3">Verified</th>
                <th className="p-3 text-right">Account Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.length === 0 ? (
                <tr><td colSpan={5} className="p-10 text-center text-slate-400">No space operators registered yet.</td></tr>
              ) : rows.map((o) => (
                <tr key={o.id}>
                  <td className="p-3">
                    <div className="font-bold text-slate-900">{o.companyName || o.contactName || "Space Host"}</div>
                    <div className="text-[11px] text-slate-500">{o.email || "—"} · {o.phone || "—"}</div>
                  </td>
                  <td className="p-3 capitalize text-slate-700">{String(o.operatorType || "").replace(/_/g, " ")}</td>
                  <td className="p-3 font-mono font-bold">{o.listingsCount || 0}</td>
                  <td className="p-3">
                    <button
                      disabled={busyId === o.id}
                      onClick={() => sendUpdate({ view: "owner", id: o.id, verified: !o.verified }, "Operator verification updated!")}
                      className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase cursor-pointer ${
                        o.verified ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-600"
                      }`}
                    >
                      {o.verified ? "Verified" : "Unverified"}
                    </button>
                  </td>
                  <td className="p-3 text-right">
                    <button
                      disabled={busyId === o.id}
                      onClick={() => sendUpdate({ view: "owner", id: o.id, status: o.status === "suspended" ? "active" : "suspended" }, "Operator status updated!")}
                      className={`px-3 py-1 rounded-lg text-[10px] font-bold uppercase cursor-pointer ${
                        o.status === "suspended" ? "bg-emerald-600 text-white" : "bg-rose-50 text-rose-700 border border-rose-200"
                      }`}
                    >
                      {o.status === "suspended" ? "Activate" : "Suspend"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {/* Revert Listing Modal (Requires Admin Note) */}
      {revertTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setRevertTarget(null)}
        >
          <div
            className="bg-white w-full max-w-md rounded-2xl border border-slate-200 shadow-2xl p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div>
              <h3 className="text-base font-black text-slate-900">Revert Listing for Changes</h3>
              <p className="text-xs text-slate-500 mt-0.5">{revertTarget.title}</p>
            </div>

            <div className="space-y-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Quick reasons</span>
              <div className="flex flex-wrap gap-1.5">
                {[
                  "Upload clearer office photos",
                  "Upload clearer ownership proof",
                  "Attach Fire NOC certificate",
                  "Attach Occupancy Certificate (OC)",
                  "Correct area / pricing details",
                ].map((reason) => (
                  <button
                    key={reason}
                    type="button"
                    onClick={() =>
                      setRevertRemarks((prev) =>
                        prev.includes(reason) ? prev : prev.trim() ? `${prev.trim()}; ${reason}` : reason
                      )
                    }
                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-rose-50 hover:text-rose-700 border border-slate-200 text-[11px] font-semibold text-slate-700 cursor-pointer"
                  >
                    + {reason}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-[11px] font-bold text-slate-700 block mb-1">
                Admin Remarks / Note for Owner *
              </label>
              <textarea
                rows={4}
                value={revertRemarks}
                onChange={(e) => setRevertRemarks(e.target.value)}
                placeholder="Explain exactly what the owner needs to fix before resubmitting..."
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-rose-500/30 focus:border-rose-500"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setRevertTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!revertRemarks.trim() || busyId === revertTarget.id}
                onClick={async () => {
                  const target = revertTarget;
                  const note = revertRemarks.trim();
                  setRevertTarget(null);
                  setRevertRemarks("");
                  await sendUpdate(
                    { view: "moderation", id: target.id, action: "revert", adminRemarks: note },
                    "Listing reverted with your note!"
                  );
                }}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                Send Revert Request
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
