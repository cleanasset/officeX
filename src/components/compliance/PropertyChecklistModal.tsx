"use client";

import React, { useEffect, useState } from "react";
import { CheckCircle2, ClipboardCheck, Loader2, Plus, ShieldCheck, X } from "lucide-react";
import { getClientAuthHeaders } from "@/lib/auth-storage";

export interface ChecklistTemplateRow {
  key: string;
  requirement: string;
  category: string;
  authority: string;
  frequency: string;
  criticality: string;
  description: string;
  recommendedForTypes: string[];
  alreadyAdded?: boolean;
}

interface CustomChecklistItem {
  requirement: string;
  category: string;
  authority: string;
  frequency: string;
  criticality: string;
}

interface PropertyChecklistModalProps {
  isOpen: boolean;
  property: {
    id: string;
    propertyName: string;
    propertyType?: string | null;
    city?: string | null;
  } | null;
  onClose: () => void;
  onInitialized: (createdCount: number, propertyId: string) => void;
}

const FREQUENCY_LABEL: Record<string, string> = {
  monthly: "Monthly",
  quarterly: "Quarterly",
  half_yearly: "Half-Yearly",
  annual: "Annual",
  triennial: "Every 3 Years",
  one_time: "One-Time",
};

const CRITICALITY_BADGE: Record<string, string> = {
  critical: "bg-red-50 text-red-700 border-red-200",
  high: "bg-amber-50 text-amber-700 border-amber-200",
  medium: "bg-sky-50 text-sky-700 border-sky-200",
  low: "bg-gray-100 text-gray-600 border-gray-200",
};

export function PropertyChecklistModal({
  isOpen,
  property,
  onClose,
  onInitialized,
}: PropertyChecklistModalProps) {
  const [templates, setTemplates] = useState<ChecklistTemplateRow[]>([]);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [customItems, setCustomItems] = useState<CustomChecklistItem[]>([]);
  const [customName, setCustomName] = useState("");
  const [customAuthority, setCustomAuthority] = useState("");
  const [customCategory, setCustomCategory] = useState("statutory");
  const [customFrequency, setCustomFrequency] = useState("annual");
  const [showCustomRow, setShowCustomRow] = useState(false);

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !property?.id) return;
    let active = true;
    setLoading(true);
    setError(null);
    setCustomItems([]);
    setShowCustomRow(false);

    const pType = encodeURIComponent(property.propertyType || "office");
    fetch(`/api/cm/properties/checklist?propertyId=${encodeURIComponent(property.id)}&propertyType=${pType}`, {
      headers: { ...getClientAuthHeaders() },
    })
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.message || json.error || "Could not load standard document templates.");
        return json;
      })
      .then((json) => {
        if (!active) return;
        const rows: ChecklistTemplateRow[] = Array.isArray(json.data) ? json.data : [];
        setTemplates(rows);
        // Pre-select recommended templates that are not already added
        const normalizedType = String(property.propertyType || "office").toLowerCase();
        const preselected = rows
          .filter(
            (r) =>
              !r.alreadyAdded &&
              (r.recommendedForTypes.includes(normalizedType) || r.criticality === "critical")
          )
          .map((r) => r.key);
        setSelectedKeys(preselected);
      })
      .catch((err: any) => {
        if (active) setError(err?.message || "Could not load standard document templates.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [isOpen, property?.id, property?.propertyType]);

  if (!isOpen || !property) return null;

  const availableTemplates = templates.filter((t) => !t.alreadyAdded);
  const totalSelected = selectedKeys.length + customItems.length;

  const toggleKey = (key: string) => {
    setSelectedKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const selectAllAvailable = () => {
    setSelectedKeys(availableTemplates.map((t) => t.key));
  };

  const clearSelection = () => {
    setSelectedKeys([]);
  };

  const addCustomItem = () => {
    const trimmed = customName.trim();
    if (!trimmed) return;
    setCustomItems((prev) => [
      ...prev,
      {
        requirement: trimmed,
        category: customCategory,
        authority: customAuthority.trim() || "Municipal / Statutory Authority",
        frequency: customFrequency,
        criticality: "high",
      },
    ]);
    setCustomName("");
    setCustomAuthority("");
    setShowCustomRow(false);
  };

  const handleSaveChecklist = async () => {
    if (totalSelected === 0) {
      onClose();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/cm/properties/checklist", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          propertyId: property.id,
          templateKeys: selectedKeys,
          customItems,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.message || json.error || "Failed to initialize document checklist");
      }
      onInitialized(Number(json.createdCount || totalSelected), property.id);
    } catch (err: any) {
      setError(err?.message || "Could not save document checklist");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl border border-gray-200 max-w-3xl w-full shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="p-5 sm:p-6 border-b border-gray-100 flex items-start justify-between gap-4 bg-gradient-to-r from-[#0A4D3C]/[0.04] to-transparent">
          <div>
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#0A4D3C]">
              <ClipboardCheck className="w-4 h-4" />
              Step 2 • Configure Required Documents
            </div>
            <h2 className="text-xl font-bold text-gray-900 mt-1">
              Which documents apply to {property.propertyName}?
            </h2>
            <p className="text-xs text-gray-500 mt-1">
              Select the statutory certificates required for this{" "}
              <span className="font-semibold text-gray-700 capitalize">
                {(property.propertyType || "commercial").replace(/_/g, " ")}
              </span>{" "}
              property{property.city ? ` in ${property.city}` : ""}. Each selected item becomes a{" "}
              <span className="font-semibold text-amber-700">Missing Proof</span> slot ready for PDF upload.
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-500 shrink-0"
            title="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Selection Toolbar */}
        <div className="px-5 sm:px-6 py-3 bg-gray-50/80 border-b border-gray-100 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-bold text-gray-800">
              {totalSelected} document{totalSelected === 1 ? "" : "s"} selected
            </span>
            {templates.some((t) => t.alreadyAdded) && (
              <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">
                {templates.filter((t) => t.alreadyAdded).length} already added
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={selectAllAvailable}
              disabled={availableTemplates.length === 0}
              className="px-2.5 py-1 rounded-md border border-gray-200 bg-white font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-40"
            >
              Select All ({availableTemplates.length})
            </button>
            <button
              type="button"
              onClick={clearSelection}
              className="px-2.5 py-1 rounded-md border border-gray-200 bg-white font-semibold text-gray-600 hover:bg-gray-50"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => setShowCustomRow((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#0A4D3C]/10 text-[#0A4D3C] font-semibold hover:bg-[#0A4D3C]/15"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Custom
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-3 flex-1">
          {error && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
              {error}
            </div>
          )}

          {showCustomRow && (
            <div className="p-4 rounded-xl border border-[#0A4D3C]/30 bg-[#0A4D3C]/[0.03] space-y-3">
              <p className="text-xs font-bold text-[#0A4D3C]">Add Custom Property Document</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  placeholder="Document name (e.g. Airport Height NOC)"
                  className="px-3 py-2 rounded-lg border border-gray-300 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-[#0A4D3C]/20"
                />
                <input
                  value={customAuthority}
                  onChange={(e) => setCustomAuthority(e.target.value)}
                  placeholder="Issuing authority (e.g. AAI / Municipal Corp)"
                  className="px-3 py-2 rounded-lg border border-gray-300 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-[#0A4D3C]/20"
                />
                <select
                  value={customCategory}
                  onChange={(e) => setCustomCategory(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-gray-300 text-xs bg-white"
                >
                  <option value="statutory">Statutory / Municipal</option>
                  <option value="fire_safety">Fire &amp; Life Safety</option>
                  <option value="hvac_lift">Lift &amp; HVAC</option>
                  <option value="environmental">Environmental &amp; Water</option>
                  <option value="structural">Structural &amp; Electrical</option>
                  <option value="insurance">Insurance</option>
                  <option value="labor_law">Labour &amp; Vendor Compliance</option>
                </select>
                <div className="flex items-center gap-2">
                  <select
                    value={customFrequency}
                    onChange={(e) => setCustomFrequency(e.target.value)}
                    className="flex-1 px-3 py-2 rounded-lg border border-gray-300 text-xs bg-white"
                  >
                    <option value="annual">Annual</option>
                    <option value="half_yearly">Half-Yearly</option>
                    <option value="quarterly">Quarterly</option>
                    <option value="monthly">Monthly</option>
                    <option value="triennial">Every 3 Years</option>
                    <option value="one_time">One-Time</option>
                  </select>
                  <button
                    type="button"
                    onClick={addCustomItem}
                    disabled={!customName.trim()}
                    className="px-3 py-2 rounded-lg bg-[#0A4D3C] text-white text-xs font-semibold hover:bg-[#083D2F] disabled:opacity-40"
                  >
                    Add
                  </button>
                </div>
              </div>
            </div>
          )}

          {customItems.length > 0 && (
            <div className="space-y-2">
              {customItems.map((item, idx) => (
                <div
                  key={`${item.requirement}-${idx}`}
                  className="flex items-center justify-between gap-3 p-3 rounded-xl border border-[#0A4D3C]/30 bg-emerald-50/40"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-gray-900">{item.requirement}</span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#0A4D3C] text-white">
                        Custom
                      </span>
                    </div>
                    <p className="text-xs text-gray-500 mt-0.5">
                      {item.authority} • {FREQUENCY_LABEL[item.frequency] || item.frequency}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCustomItems((prev) => prev.filter((_, i) => i !== idx))}
                    className="text-xs font-semibold text-red-600 hover:text-red-700"
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}

          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center text-gray-500 text-xs gap-2">
              <Loader2 className="w-6 h-6 animate-spin text-[#0A4D3C]" />
              Loading standard statutory requirements for this building...
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5">
              {templates.map((tpl) => {
                const isAdded = Boolean(tpl.alreadyAdded);
                const checked = isAdded || selectedKeys.includes(tpl.key);
                return (
                  <label
                    key={tpl.key}
                    className={`flex items-start gap-3 p-3.5 rounded-xl border transition cursor-pointer ${
                      isAdded
                        ? "border-emerald-200 bg-emerald-50/40 opacity-80 cursor-default"
                        : checked
                          ? "border-[#0A4D3C] bg-[#0A4D3C]/[0.03] shadow-xs"
                          : "border-gray-200 hover:border-gray-300 bg-white"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={isAdded}
                      onChange={() => !isAdded && toggleKey(tpl.key)}
                      className="mt-1 h-4 w-4 rounded border-gray-300 text-[#0A4D3C] focus:ring-[#0A4D3C]"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-gray-900">{tpl.requirement}</span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {isAdded ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-800">
                              <CheckCircle2 className="w-3 h-3" />
                              In Checklist
                            </span>
                          ) : (
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                                CRITICALITY_BADGE[tpl.criticality] || CRITICALITY_BADGE.medium
                              }`}
                            >
                              {tpl.criticality}
                            </span>
                          )}
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-gray-100 text-gray-700">
                            {FREQUENCY_LABEL[tpl.frequency] || tpl.frequency}
                          </span>
                        </div>
                      </div>
                      <p className="text-xs text-gray-500 mt-1">{tpl.description}</p>
                      <p className="text-[11px] text-gray-500 mt-1 font-medium">
                        Issuing Authority: <span className="text-gray-700">{tpl.authority}</span>
                      </p>
                    </div>
                  </label>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-5 sm:p-6 border-t border-gray-100 bg-gray-50/70 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-gray-500">
            <ShieldCheck className="w-4 h-4 text-[#0A4D3C]" />
            <span>Score starts at 0% until you upload actual certificates.</span>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-4 py-2.5 rounded-xl border border-gray-200 bg-white text-sm font-semibold text-gray-700 hover:bg-gray-50"
            >
              Skip for Now
            </button>
            <button
              type="button"
              onClick={handleSaveChecklist}
              disabled={saving || totalSelected === 0}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#0A4D3C] text-white text-sm font-semibold hover:bg-[#083D2F] disabled:opacity-50 shadow-sm"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              Save Checklist ({totalSelected})
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
