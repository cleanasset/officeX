"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Building2, Loader2, Plus, X } from "lucide-react";
import { getClientAuthHeaders } from "@/lib/auth-storage";

export interface VisitorCoreProperty {
  id: string;
  propertyName: string;
  propertyCode: string;
  city?: string | null;
  address?: string | null;
  buildings?: Array<{ id: string; buildingName: string; buildingCode?: string | null }>;
  floors?: string[];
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
  }, [reload]);

  return { context, loading, reload };
}

export function VisitorPropertyPicker({
  properties,
  value,
  onChange,
  onPropertyAdded,
  allowAll = false,
  allLabel = "All Buildings",
  compact = false,
}: {
  properties: VisitorCoreProperty[];
  value: string;
  onChange: (propertyId: string, prop?: VisitorCoreProperty) => void;
  onPropertyAdded?: (created: VisitorCoreProperty) => void;
  allowAll?: boolean;
  allLabel?: string;
  compact?: boolean;
}) {
  const [modalOpen, setModalOpen] = useState(false);
  const [name, setName] = useState("");
  const [city, setCity] = useState("");
  const [address, setAddress] = useState("");
  const [saving, setSaving] = useState(false);
  const [errMsg, setErrMsg] = useState("");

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
              <option value="">Default Facility (No Building Added Yet)</option>
            )}
            {properties.map((p) => (
              <option key={p.id} value={p.id}>
                {p.propertyName}
                {p.city ? ` • ${p.city}` : ""}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className={`inline-flex items-center gap-1 rounded-xl border border-teal-200 bg-teal-50 hover:bg-teal-100 text-[#0D7B6C] font-bold ${
            compact ? "px-2.5 py-1.5 text-[11px]" : "px-3 py-2 text-xs"
          } transition-colors cursor-pointer`}
          title="Add Building / Facility"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Add Building</span>
        </button>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 w-full max-w-md shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-200">
              <div>
                <h3 className="text-base font-black text-slate-900">Add Building / Property</h3>
                <p className="text-[11px] text-slate-500">
                  Saved to shared OfficeX Core Properties for Visitor gates &amp; roll call.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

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
                  className="px-4 py-2 rounded-xl border border-slate-200 text-slate-700 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white font-bold flex items-center gap-1.5 disabled:opacity-50"
                >
                  {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Save Building</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
