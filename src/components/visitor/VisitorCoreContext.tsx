"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Building2, Check, Loader2, Lock, Plus, Settings2, X } from "lucide-react";
import { getClientAuthHeaders } from "@/lib/auth-storage";

export interface VisitorCoreProperty {
  id: string;
  propertyName: string;
  propertyCode: string;
  city?: string | null;
  address?: string | null;
  activatedForVisitor?: boolean;
  buildings?: Array<{ id: string; buildingName: string; buildingCode?: string | null }>;
  floors?: string[];
}

export interface VisitorBuildingQuota {
  licensedBuildings: number;
  usedBuildings: number;
  remainingBuildings: number;
  unlimited: boolean;
  needsBuildingSelection: boolean;
}

export interface VisitorCoreTenant {
  id: string;
  name: string;
  email?: string | null;
  phone?: string | null;
  type?: string | null;
}

export interface VisitorCoreHost {
  id: string;
  name: string;
  email: string;
  role: string;
}

export interface VisitorCoreContextData {
  properties: VisitorCoreProperty[];
  allPortfolioProperties: VisitorCoreProperty[];
  visitorQuota: VisitorBuildingQuota;
  tenants: VisitorCoreTenant[];
  hosts: VisitorCoreHost[];
  vendors: Array<{ id: string; name: string; categories: string[] }>;
  contracts: Array<{ id: string; contractCode: string; status: string }>;
  workOrders: Array<{ id: string; label: string; status: string }>;
  visitorTypes: string[];
  accessZones: string[];
  requiredFields: {
    photo_required: boolean;
    id_required: boolean;
    consent_required: boolean;
  };
}

const DEFAULT_CTX: VisitorCoreContextData = {
  properties: [],
  allPortfolioProperties: [],
  visitorQuota: {
    licensedBuildings: 1,
    usedBuildings: 0,
    remainingBuildings: 1,
    unlimited: false,
    needsBuildingSelection: false,
  },
  tenants: [],
  hosts: [],
  vendors: [],
  contracts: [],
  workOrders: [],
  visitorTypes: [
    "Guest",
    "Client",
    "Interview Candidate",
    "Contractor",
    "Vendor",
    "Service Provider",
    "Recurring Visitor",
    "Delivery Partner",
    "VIP",
    "Emergency",
  ],
  accessZones: [
    "Main Lobby",
    "Executive Floors",
    "Meeting Suites",
    "Service Core",
    "Basement Parking",
    "All Commercial Floors",
  ],
  requiredFields: {
    photo_required: false,
    id_required: false,
    consent_required: true,
  },
};

export function useVisitorCoreContext() {
  const [context, setContext] = useState<VisitorCoreContextData>(DEFAULT_CTX);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
      const url = org
        ? `/api/vc/core-context?orgId=${encodeURIComponent(org)}`
        : "/api/vc/core-context";
      const res = await fetch(url, { headers: getClientAuthHeaders(), cache: "no-store" });
      if (!res.ok) return;
      const json = await res.json();
      if (json.success && json.data) {
        setContext({
          properties: Array.isArray(json.data.properties) ? json.data.properties : [],
          allPortfolioProperties: Array.isArray(json.data.allPortfolioProperties)
            ? json.data.allPortfolioProperties
            : Array.isArray(json.data.properties)
            ? json.data.properties
            : [],
          visitorQuota: json.data.visitorQuota || DEFAULT_CTX.visitorQuota,
          tenants: Array.isArray(json.data.tenants) ? json.data.tenants : [],
          hosts: Array.isArray(json.data.hosts) ? json.data.hosts : [],
          vendors: Array.isArray(json.data.vendors) ? json.data.vendors : [],
          contracts: Array.isArray(json.data.contracts) ? json.data.contracts : [],
          workOrders: Array.isArray(json.data.workOrders) ? json.data.workOrders : [],
          visitorTypes:
            Array.isArray(json.data.visitorTypes) && json.data.visitorTypes.length > 0
              ? json.data.visitorTypes
              : DEFAULT_CTX.visitorTypes,
          accessZones:
            Array.isArray(json.data.accessZones) && json.data.accessZones.length > 0
              ? json.data.accessZones
              : DEFAULT_CTX.accessZones,
          requiredFields: json.data.requiredFields || DEFAULT_CTX.requiredFields,
        });
      }
    } catch (err) {
      console.error("Failed to load visitor core context:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    reload();
    if (typeof window === "undefined") return;
    const syncHandler = () => {
      void reload();
    };
    window.addEventListener("officex_vc_core_updated", syncHandler);
    return () => window.removeEventListener("officex_vc_core_updated", syncHandler);
  }, [reload]);

  return { context, loading, reload };
}

export function VisitorPropertyPicker({
  properties,
  allProperties,
  visitorQuota,
  value,
  onChange,
  onPropertyAdded,
  allowAll = false,
  allowManage = false,
  allLabel = "All Buildings",
  compact = false,
}: {
  properties: VisitorCoreProperty[];
  allProperties?: VisitorCoreProperty[];
  visitorQuota?: VisitorBuildingQuota;
  value: string;
  onChange: (propertyId: string, prop?: VisitorCoreProperty) => void;
  onPropertyAdded?: (created: VisitorCoreProperty) => void;
  allowAll?: boolean;
  allowManage?: boolean;
  allLabel?: string;
  compact?: boolean;
}) {
  const [modalOpen, setModalOpen] = useState(false);
  const [selectModalOpen, setSelectModalOpen] = useState(false);
  const [dismissedPrompt, setDismissedPrompt] = useState(false);
  const [internalAllProps, setInternalAllProps] = useState<VisitorCoreProperty[]>([]);
  const [internalQuota, setInternalQuota] = useState<VisitorBuildingQuota | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [savingSelection, setSavingSelection] = useState(false);
  const [selectErr, setSelectErr] = useState("");
  const [name, setName] = useState("");
  const [city, setCity] = useState("");
  const [address, setAddress] = useState("");
  const [saving, setSaving] = useState(false);
  const [errMsg, setErrMsg] = useState("");

  const refreshQuotaSnapshot = useCallback(async () => {
    try {
      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
      const url = org
        ? `/api/vc/core-context?orgId=${encodeURIComponent(org)}`
        : "/api/vc/core-context";
      const res = await fetch(url, { headers: getClientAuthHeaders(), cache: "no-store" });
      if (!res.ok) return;
      const json = await res.json();
      if (json.success && json.data) {
        const portfolio = Array.isArray(json.data.allPortfolioProperties)
          ? (json.data.allPortfolioProperties as VisitorCoreProperty[])
          : [];
        setInternalAllProps(portfolio);
        if (json.data.visitorQuota) {
          setInternalQuota(json.data.visitorQuota as VisitorBuildingQuota);
        }
        const activeIds = portfolio.filter((p) => p.activatedForVisitor).map((p) => p.id);
        setSelectedIds(activeIds);
      }
    } catch {}
  }, []);

  useEffect(() => {
    if (allProperties && visitorQuota) {
      setInternalAllProps(allProperties);
      setInternalQuota(visitorQuota);
      setSelectedIds(allProperties.filter((p) => p.activatedForVisitor).map((p) => p.id));
    } else {
      void refreshQuotaSnapshot();
    }
  }, [allProperties, visitorQuota, refreshQuotaSnapshot]);

  const effectiveQuota = visitorQuota || internalQuota;
  const effectivePortfolio = allProperties || internalAllProps;
  const limitReached = Boolean(
    effectiveQuota &&
      !effectiveQuota.unlimited &&
      effectiveQuota.usedBuildings >= effectiveQuota.licensedBuildings
  );

  // Prompt automatically on first load (on management dashboard) when existing Core buildings haven't been explicitly activated yet
  useEffect(() => {
    if (
      allowManage &&
      effectiveQuota?.needsBuildingSelection &&
      effectivePortfolio.length > 0 &&
      !dismissedPrompt
    ) {
      setSelectModalOpen(true);
    }
  }, [allowManage, effectiveQuota?.needsBuildingSelection, effectivePortfolio.length, dismissedPrompt]);

  const togglePropertySelection = (id: string) => {
    setSelectErr("");
    setSelectedIds((prev) => {
      if (prev.includes(id)) {
        return prev.filter((item) => item !== id);
      }
      if (effectiveQuota && !effectiveQuota.unlimited && prev.length >= effectiveQuota.licensedBuildings) {
        setSelectErr(
          `Your plan covers up to ${effectiveQuota.licensedBuildings} active building(s). Deselect one or upgrade slots in Billing.`
        );
        return prev;
      }
      return [...prev, id];
    });
  };

  const handleSaveSelection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedIds.length === 0) {
      setSelectErr("Please select at least 1 building to activate for Visitor Management.");
      return;
    }
    setSavingSelection(true);
    setSelectErr("");
    try {
      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
      const res = await fetch("/api/vc/core-context", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          orgId: org || undefined,
          propertyIds: selectedIds,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setSelectErr(json.message || "Failed to update active Visitor buildings");
        return;
      }
      setSelectModalOpen(false);
      setDismissedPrompt(true);
      await refreshQuotaSnapshot();
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("officex_vc_core_updated"));
      }
      const firstProp = effectivePortfolio.find((p) => p.id === selectedIds[0]);
      if (firstProp) onPropertyAdded?.(firstProp);
    } catch {
      setSelectErr("Network error activating buildings");
    } finally {
      setSavingSelection(false);
    }
  };

  const handleAddBuilding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    setErrMsg("");
    try {
      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
      const res = await fetch("/api/vc/core-context", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          orgId: org || undefined,
          propertyName: name.trim(),
          city: city.trim() || undefined,
          address: address.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setErrMsg(json.message || "Failed to add building");
        return;
      }
      const created: VisitorCoreProperty = json.data;
      setModalOpen(false);
      setName("");
      setCity("");
      setAddress("");
      await refreshQuotaSnapshot();
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("officex_vc_core_updated"));
      }
      onPropertyAdded?.(created);
      onChange(created.id, created);
    } catch {
      setErrMsg("Network error saving building");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="flex items-center gap-2 flex-wrap">
        <div className="relative flex items-center">
          <Building2 className="w-3.5 h-3.5 text-[#0D7B6C] absolute left-3 pointer-events-none" />
          <select
            value={value}
            onChange={(e) => {
              const id = e.target.value;
              onChange(
                id,
                properties.find((p) => p.id === id)
              );
            }}
            aria-label="Select Property or Building"
            className={`bg-slate-50 border border-slate-200 rounded-xl pl-8 pr-3 ${
              compact ? "py-1.5 text-[11px]" : "py-2 text-xs"
            } font-semibold text-slate-900 focus:outline-none focus:border-[#0D7B6C]`}
          >
            {allowAll && <option value="ALL">{allLabel} ({properties.length})</option>}
            {!allowAll && properties.length === 0 && (
              <option value="">
                {effectiveQuota?.needsBuildingSelection
                  ? "Select / Activate Building First"
                  : "Default Facility (No Building Added Yet)"}
              </option>
            )}
            {properties.map((p) => (
              <option key={p.id} value={p.id}>
                {p.propertyName}
                {p.city ? ` • ${p.city}` : ""}
              </option>
            ))}
          </select>
        </div>

        {allowManage && effectivePortfolio.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setSelectErr("");
              setSelectModalOpen(true);
            }}
            className={`inline-flex items-center gap-1 rounded-xl border ${
              effectiveQuota?.needsBuildingSelection
                ? "border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800"
                : "border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700"
            } font-bold ${compact ? "px-2.5 py-1.5 text-[11px]" : "px-3 py-2 text-xs"} transition-colors cursor-pointer`}
            title="Select which existing buildings are active for Visitor Management"
          >
            <Settings2 className="w-3.5 h-3.5" />
            <span>
              {effectiveQuota?.needsBuildingSelection
                ? `Activate Buildings (0/${effectiveQuota.unlimited ? "∞" : effectiveQuota.licensedBuildings})`
                : `Active ${properties.length}/${effectiveQuota?.unlimited ? "∞" : effectiveQuota?.licensedBuildings || 1}`}
            </span>
          </button>
        )}

        {allowManage && (
          <button
            type="button"
            onClick={() => {
              setErrMsg("");
              setModalOpen(true);
            }}
            className={`inline-flex items-center gap-1 rounded-xl border ${
              limitReached
                ? "border-slate-200 bg-slate-100 text-slate-500 hover:bg-slate-200"
                : "border-teal-200 bg-teal-50 hover:bg-teal-100 text-[#0D7B6C]"
            } font-bold ${
              compact ? "px-2.5 py-1.5 text-[11px]" : "px-3 py-2 text-xs"
            } transition-colors cursor-pointer`}
            title={limitReached ? "Building limit reached — click for options" : "Add Building / Facility"}
          >
            {limitReached ? <Lock className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            <span>Add Building</span>
          </button>
        )}
      </div>

      {selectModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 w-full max-w-lg shadow-2xl space-y-4">
            <div className="flex items-start justify-between pb-2 border-b border-slate-200 gap-3">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#0D7B6C]">
                  Visitor Building Slots ({selectedIds.length} /{" "}
                  {effectiveQuota?.unlimited ? "Unlimited" : effectiveQuota?.licensedBuildings || 1})
                </div>
                <h3 className="text-base font-black text-slate-900 mt-0.5">
                  Choose Buildings to Activate for Visitor Flow
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Select which properties from your OfficeX portfolio should run Visitor Management under your active plan.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectModalOpen(false);
                  setDismissedPrompt(true);
                }}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {selectErr && (
              <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-medium">
                {selectErr}
              </div>
            )}

            <form onSubmit={handleSaveSelection} className="space-y-3 text-xs">
              <div className="max-h-64 overflow-y-auto space-y-2 pr-1">
                {effectivePortfolio.map((p) => {
                  const checked = selectedIds.includes(p.id);
                  const disabledAdd =
                    !checked &&
                    Boolean(effectiveQuota && !effectiveQuota.unlimited && selectedIds.length >= effectiveQuota.licensedBuildings);
                  return (
                    <label
                      key={p.id}
                      onClick={(ev) => {
                        ev.preventDefault();
                        if (!disabledAdd || checked) togglePropertySelection(p.id);
                        else {
                          setSelectErr(
                            `Your subscription covers ${effectiveQuota?.licensedBuildings} building(s). Upgrade slots in Billing to activate more.`
                          );
                        }
                      }}
                      className={`flex items-center justify-between p-3 rounded-2xl border transition-all cursor-pointer ${
                        checked
                          ? "bg-teal-50/70 border-[#0D7B6C]"
                          : disabledAdd
                          ? "bg-slate-50 border-slate-200 opacity-60"
                          : "bg-white border-slate-200 hover:border-slate-300"
                      }`}
                    >
                      <div>
                        <div className="font-bold text-slate-900">{p.propertyName}</div>
                        <div className="text-[11px] text-slate-500">
                          {p.propertyCode}
                          {p.city ? ` • ${p.city}` : ""}
                        </div>
                      </div>
                      <div
                        className={`w-5 h-5 rounded-md border flex items-center justify-center ${
                          checked
                            ? "bg-[#0D7B6C] border-[#0D7B6C] text-white"
                            : "bg-white border-slate-300"
                        }`}
                      >
                        {checked && <Check className="w-3.5 h-3.5" />}
                      </div>
                    </label>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <Link
                  href="/vc/billing"
                  className="text-[11px] font-bold text-[#0D7B6C] hover:underline"
                >
                  Need more buildings? Upgrade slots →
                </Link>
                <div className="flex items-center gap-2 ml-auto">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectModalOpen(false);
                      setDismissedPrompt(true);
                    }}
                    className="px-3.5 py-2 rounded-xl border border-slate-200 text-slate-700 font-semibold cursor-pointer"
                  >
                    Later
                  </button>
                  <button
                    type="submit"
                    disabled={savingSelection || selectedIds.length === 0}
                    className="px-4 py-2 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white font-bold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                  >
                    {savingSelection && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>Activate Selected ({selectedIds.length})</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 w-full max-w-md shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-200">
              <div>
                <h3 className="text-base font-black text-slate-900">Add Building / Property</h3>
                <p className="text-[11px] text-slate-500">
                  Slots used: {effectiveQuota?.usedBuildings ?? properties.length} /{" "}
                  {effectiveQuota?.unlimited ? "Unlimited" : effectiveQuota?.licensedBuildings ?? 1} building(s).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {limitReached ? (
              <div className="space-y-4 text-xs">
                <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 space-y-1.5">
                  <div className="font-bold flex items-center gap-1.5">
                    <Lock className="w-4 h-4 text-amber-700" />
                    <span>Visitor Building Limit Reached</span>
                  </div>
                  <p className="text-[11px] text-amber-800 leading-relaxed">
                    Your current Visitor subscription includes{" "}
                    <strong>{effectiveQuota?.licensedBuildings} active building(s)</strong>, and all{" "}
                    <strong>{effectiveQuota?.usedBuildings}</strong> slots are already in use.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {effectivePortfolio.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setModalOpen(false);
                        setSelectModalOpen(true);
                      }}
                      className="px-3.5 py-2 rounded-xl border border-slate-200 text-slate-700 font-semibold cursor-pointer"
                    >
                      Manage Active Buildings
                    </button>
                  )}
                  <Link
                    href="/vc/billing"
                    className="px-4 py-2 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white font-bold"
                  >
                    Upgrade Building Slots →
                  </Link>
                </div>
              </div>
            ) : (
              <>
                {errMsg && (
                  <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs">
                    {errMsg}
                  </div>
                )}

                <form onSubmit={handleAddBuilding} className="space-y-3 text-xs">
                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">Building / Tower Name *</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. OfficeX Cyber Park — Tower A"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 focus:outline-none focus:border-[#0D7B6C]"
                    />
                  </div>
                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">City</label>
                    <input
                      type="text"
                      placeholder="e.g. Bengaluru"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 focus:outline-none focus:border-[#0D7B6C]"
                    />
                  </div>
                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">Street Address (Optional)</label>
                    <input
                      type="text"
                      placeholder="e.g. Outer Ring Road, Bellandur"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 focus:outline-none focus:border-[#0D7B6C]"
                    />
                  </div>
                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setModalOpen(false)}
                      className="px-4 py-2 rounded-xl border border-slate-200 text-slate-700 font-semibold cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={saving}
                      className="px-4 py-2 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white font-bold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                    >
                      {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>Save Building</span>
                    </button>
                  </div>
                </form>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
