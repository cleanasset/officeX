"use client";

import React, { useEffect, useState } from "react";
import { Building2, Check, X } from "lucide-react";
import { getClientAuthHeaders } from "@/lib/auth-storage";

export interface OpsPortfolioProperty {
  id: string;
  propertyName: string;
  city?: string | null;
  activatedForPpm?: boolean;
}

export interface OpsQuotaInfo {
  licensedBuildings: number;
  usedBuildings: number;
  remainingBuildings: number;
  unlimited: boolean;
  needsBuildingSelection?: boolean;
}

interface OpsBuildingSlotModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaved: () => void;
  onUpgradeClick?: () => void;
  properties: OpsPortfolioProperty[];
  licensedBuildings: number;
  module?: "ppm" | "helpdesk";
}

export default function OpsBuildingSlotModal({
  isOpen,
  onClose,
  onSaved,
  onUpgradeClick,
  properties,
  licensedBuildings,
  module = "ppm",
}: OpsBuildingSlotModalProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    const preActivated = properties.filter((p) => p.activatedForPpm).map((p) => p.id);
    setSelectedIds(
      preActivated.length > 0
        ? preActivated.slice(0, licensedBuildings)
        : properties.slice(0, licensedBuildings).map((p) => p.id)
    );
    setErrorMsg("");
  }, [isOpen, properties, licensedBuildings]);

  if (!isOpen) return null;

  const toggleId = (id: string) => {
    setErrorMsg("");
    setSelectedIds((prev) => {
      if (prev.includes(id)) {
        return prev.filter((item) => item !== id);
      }
      if (prev.length >= licensedBuildings) {
        setErrorMsg(
          `Your plan includes ${licensedBuildings} building slot(s). Deselect one or upgrade to add more.`
        );
        return prev;
      }
      return [...prev, id];
    });
  };

  const handleSave = async () => {
    if (selectedIds.length === 0) {
      setErrorMsg("Select at least 1 building to activate.");
      return;
    }
    setSaving(true);
    setErrorMsg("");
    try {
      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
      const res = await fetch("/api/ops/core-context", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          orgId: org && org !== "default_org" ? org : undefined,
          module,
          propertyIds: selectedIds,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setErrorMsg(json.message || "Could not save licensed building selection.");
        return;
      }
      onSaved();
      onClose();
    } catch {
      setErrorMsg("Network error saving building selection.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
      <div className="bg-white rounded-3xl border border-slate-200 max-w-md w-full p-6 shadow-2xl space-y-4 text-xs">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
              <Building2 className="w-4 h-4 text-[#0D7B6C]" />
              <span>Select Licensed Buildings</span>
            </h3>
            <p className="text-[11px] text-slate-500 mt-1">
              Choose up to <strong>{licensedBuildings}</strong> building(s) to activate under your current plan ({selectedIds.length}/{licensedBuildings} selected).
            </p>
          </div>
          <button type="button" onClick={onClose} className="text-slate-500 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
          {properties.map((p) => {
            const active = selectedIds.includes(p.id);
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => toggleId(p.id)}
                className={`w-full flex items-center justify-between p-3 rounded-xl border text-left transition cursor-pointer ${
                  active
                    ? "bg-teal-50/70 border-[#0D7B6C] text-slate-900"
                    : "bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100"
                }`}
              >
                <div>
                  <div className="font-bold">{p.propertyName}</div>
                  {p.city && <div className="text-[10px] text-slate-500">{p.city}</div>}
                </div>
                <div
                  className={`w-5 h-5 rounded-md border flex items-center justify-center ${
                    active ? "bg-[#0D7B6C] border-[#0D7B6C] text-white" : "bg-white border-slate-300"
                  }`}
                >
                  {active && <Check className="w-3.5 h-3.5" />}
                </div>
              </button>
            );
          })}
        </div>

        {errorMsg && (
          <p className="text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
            {errorMsg}
          </p>
        )}

        <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
          {onUpgradeClick ? (
            <button
              type="button"
              onClick={() => {
                onClose();
                onUpgradeClick();
              }}
              className="text-[11px] font-bold text-[#0D7B6C] hover:underline cursor-pointer"
            >
              + Upgrade Building Slots
            </button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl bg-slate-100 font-bold text-slate-700 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="px-4 py-2 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white font-bold cursor-pointer disabled:opacity-50"
            >
              {saving ? "Saving..." : "Save Slots"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
