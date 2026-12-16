"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import {
  X,
  Plus,
  Wrench,
  QrCode,
  Calendar,
  Building2,
  ShieldCheck,
  AlertTriangle,
  RefreshCw,
  Trash2,
  Download,
  Lock,
  Loader2,
} from "lucide-react";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import { usePropertyScope } from "@/lib/rent-roll/use-property-scope";
import { QrCodeImage, downloadQrPng } from "@/components/visitor/QrCodeImage";
import PpmSubscriptionGateModal from "@/components/ops/PpmSubscriptionGateModal";
import OpsBuildingSlotModal, {
  OpsPortfolioProperty,
  OpsQuotaInfo,
} from "@/components/ops/OpsBuildingSlotModal";

interface CoreProperty {
  id: string;
  propertyName: string;
  city?: string | null;
}

export default function AssetRegistryDashboard() {
  const { propertyId: globalPropertyId, isAll: isGlobalAll, scopeReady } = usePropertyScope();
  const [assets, setAssets] = useState<any[]>([]);
  const [properties, setProperties] = useState<CoreProperty[]>([]);
  const [allPortfolioProps, setAllPortfolioProps] = useState<OpsPortfolioProperty[]>([]);
  const [ppmQuota, setPpmQuota] = useState<OpsQuotaInfo | null>(null);
  const [slotModalOpen, setSlotModalOpen] = useState(false);
  const [selectedPropertyId, setSelectedPropertyId] = useState<string>("ALL");
  const [selectedCategory, setSelectedCategory] = useState<string>("All");
  const [selected, setSelected] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [needsSub, setNeedsSub] = useState(false);
  const [subGateOpen, setSubGateOpen] = useState(false);
  const [unitPriceInr, setUnitPriceInr] = useState(6999);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  const [form, setForm] = useState({
    propertyId: "",
    name: "",
    assetCode: "",
    category: "HVAC",
    floorOrZone: "Service Core",
    oemMake: "",
    serialNumber: "",
    criticality: "high",
    frequency: "monthly",
    startWeek: "1",
    vendorName: "",
    technicianName: "",
    amcContractRef: "",
    amcExpiry: "",
    warrantyExpiry: "",
    checklistText: "",
  });

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMsg("");
    try {
      const headers = getClientAuthHeaders();
      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
      const orgParam = org && org !== "default_org" ? `orgId=${encodeURIComponent(org)}` : "";

      const [subRes, ctxRes, assetsRes] = await Promise.all([
        fetch(`/api/ops/ppm/subscription/status${orgParam ? `?${orgParam}` : ""}`, { headers, cache: "no-store" }),
        fetch(`/api/ops/core-context${orgParam ? `?${orgParam}` : ""}`, { headers, cache: "no-store" }),
        fetch(
          `/api/ops/assets?propertyId=${encodeURIComponent(selectedPropertyId)}&category=${encodeURIComponent(selectedCategory)}${orgParam ? `&${orgParam}` : ""}`,
          { headers, cache: "no-store" }
        ),
      ]);

      if (subRes.ok) {
        const subJson = await subRes.json();
        if (subJson.unitPriceInr) setUnitPriceInr(Number(subJson.unitPriceInr));
        if (!subJson.subscribed) {
          setNeedsSub(true);
        } else {
          setNeedsSub(false);
        }
      } else if (subRes.status === 402) {
        setNeedsSub(true);
      }

      if (ctxRes.ok) {
        const ctxJson = await ctxRes.json();
        const props = ctxJson?.data?.properties || [];
        setProperties(props);
        setAllPortfolioProps(ctxJson?.data?.allPortfolioProperties || []);
        setPpmQuota(ctxJson?.data?.ppmQuota || null);
        if (props.length > 0 && !form.propertyId) {
          setForm((prev) => ({ ...prev, propertyId: props[0].id }));
        }
      } else if (ctxRes.status === 402) {
        setNeedsSub(true);
      }

      if (assetsRes.ok) {
        const assetsJson = await assetsRes.json();
        setAssets(Array.isArray(assetsJson.data) ? assetsJson.data : []);
      } else if (assetsRes.status === 402) {
        setNeedsSub(true);
      }
    } catch (err) {
      console.error("Failed loading assets:", err);
      setErrorMsg("Failed to load building assets.");
    } finally {
      setLoading(false);
    }
  }, [selectedPropertyId, selectedCategory]);

  useEffect(() => {
    if (!scopeReady) return;
    setSelectedPropertyId(isGlobalAll || !globalPropertyId ? "ALL" : globalPropertyId);
  }, [globalPropertyId, isGlobalAll, scopeReady]);

  useEffect(() => {
    if (!scopeReady) return;
    loadAll();
  }, [loadAll, scopeReady]);

  const handleCreateAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg("");
    try {
      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
      const checklistTemplate = form.checklistText
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean);

      const res = await fetch("/api/ops/assets", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          orgId: org && org !== "default_org" ? org : undefined,
          propertyId: form.propertyId || properties[0]?.id,
          name: form.name,
          assetCode: form.assetCode || undefined,
          category: form.category,
          floorOrZone: form.floorOrZone,
          oemMake: form.oemMake || undefined,
          serialNumber: form.serialNumber || undefined,
          criticality: form.criticality,
          frequency: form.frequency,
          startWeek: Number(form.startWeek) || 1,
          vendorName: form.vendorName || undefined,
          technicianName: form.technicianName || undefined,
          amcContractRef: form.amcContractRef || undefined,
          amcExpiry: form.amcExpiry || undefined,
          warrantyExpiry: form.warrantyExpiry || undefined,
          checklistTemplate: checklistTemplate.length > 0 ? checklistTemplate : undefined,
        }),
      });
      const json = await res.json();
      if (res.status === 402) {
        setSubGateOpen(true);
        return;
      }
      if (res.status === 403 && (json.code === "PPM_BUILDING_LIMIT_REACHED" || json.code === "PPM_BUILDING_NOT_ACTIVATED")) {
        setErrorMsg(json.message || "Building slot limit reached for your PPM plan.");
        setSlotModalOpen(true);
        return;
      }
      if (!res.ok || !json.success) {
        setErrorMsg(json.message || "Failed to register asset");
        return;
      }
      setAddModalOpen(false);
      setNotice(json.message || "Asset registered & 52-week PPM generated.");
      setForm((prev) => ({
        ...prev,
        name: "",
        assetCode: "",
        oemMake: "",
        serialNumber: "",
        vendorName: "",
        technicianName: "",
        amcContractRef: "",
        checklistText: "",
      }));
      await loadAll();
      setTimeout(() => setNotice(""), 5000);
    } catch {
      setErrorMsg("Network error registering asset");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteAsset = async (assetId: string) => {
    if (!confirm("Remove this asset and its 52-week PPM schedule?")) return;
    try {
      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
      const res = await fetch(
        `/api/ops/assets?id=${encodeURIComponent(assetId)}${org && org !== "default_org" ? `&orgId=${encodeURIComponent(org)}` : ""}`,
        { method: "DELETE", headers: getClientAuthHeaders() }
      );
      if (res.ok) {
        if (selected?.id === assetId) setSelected(null);
        setNotice("Asset deleted cleanly.");
        await loadAll();
        setTimeout(() => setNotice(""), 3500);
      }
    } catch {}
  };

  const totalAssets = assets.length;
  const warrantyActive = assets.filter((a) => a.isWarrantyActive).length;
  const amcActive = assets.filter((a) => a.isAmcActive).length;
  const overdueAssets = assets.filter((a) => (a.overdueTasksCount || 0) > 0).length;

  return (
    <div className="flex font-sans relative pb-16">
      <div className={`flex-1 flex flex-col gap-6 ${selected ? "lg:mr-[400px]" : ""}`}>
        {notice && (
          <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-bold flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#0D7B6C]" />
            <span>{notice}</span>
          </div>
        )}

        {needsSub && (
          <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2.5 text-amber-950">
              <Lock className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                <strong>52-Week PPM &amp; Asset QR Not Active:</strong> Subscribe to unlock equipment passports and automated 52-week scheduling.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setSubGateOpen(true)}
              className="px-4 py-2 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white font-bold text-xs shrink-0 cursor-pointer"
            >
              Activate PPM Plan →
            </button>
          </div>
        )}

        {!needsSub && ppmQuota && !ppmQuota.unlimited && (ppmQuota.needsBuildingSelection || allPortfolioProps.length > ppmQuota.licensedBuildings) && (
          <div className="p-3.5 rounded-2xl bg-sky-50 border border-sky-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 text-sky-950">
              <Building2 className="w-4 h-4 text-sky-700 shrink-0" />
              <span>
                <strong>Building Slots ({ppmQuota.usedBuildings}/{ppmQuota.licensedBuildings}):</strong>{" "}
                Choose which building(s) are active under your PPM plan or upgrade to add more.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setSlotModalOpen(true)}
              className="px-3.5 py-1.5 rounded-xl bg-sky-700 hover:bg-sky-800 text-white font-bold text-xs shrink-0 cursor-pointer"
            >
              Select Licensed Buildings
            </button>
          </div>
        )}

        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white border border-gray-200 rounded-2xl p-5 shadow-xs">
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-gray-900">
              Digital Asset Register &amp; QR Passports
            </h1>
            <p className="text-xs text-gray-500 mt-1">
              Register chillers, DG sets, transformers, lifts, and fire pumps to auto-generate 52-week PPM tasks.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/ops/ppm"
              className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold flex items-center gap-1.5"
            >
              <Calendar className="w-3.5 h-3.5 text-[#0D7B6C]" />
              <span>52-Week PPM Grid</span>
            </Link>
            <button
              type="button"
              onClick={() => (needsSub ? setSubGateOpen(true) : setAddModalOpen(true))}
              className="px-4 py-2 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Register Equipment</span>
            </button>
          </div>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-white rounded-2xl border border-gray-200 p-5">
            <p className="text-[10px] font-bold text-gray-400 uppercase">Total Assets Tracked</p>
            <p className="text-3xl font-black text-gray-900 mt-1">{totalAssets}</p>
          </div>
          <div className="bg-white rounded-2xl border border-gray-200 p-5">
            <p className="text-[10px] font-bold text-gray-400 uppercase">Under Warranty</p>
            <p className="text-3xl font-black text-emerald-700 mt-1">{warrantyActive}</p>
          </div>
          <div className="bg-white rounded-2xl border border-gray-200 p-5">
            <p className="text-[10px] font-bold text-gray-400 uppercase">AMC Active</p>
            <p className="text-3xl font-black text-[#0D7B6C] mt-1">{amcActive}</p>
          </div>
          <div className="bg-white rounded-2xl border border-gray-200 p-5">
            <p className="text-[10px] font-bold text-gray-400 uppercase">Overdue Servicing</p>
            <p className="text-3xl font-black text-rose-600 mt-1">{overdueAssets}</p>
          </div>
        </div>

        {/* Filters */}
        <div className="bg-white rounded-2xl border border-gray-200 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={selectedPropertyId}
              onChange={(e) => setSelectedPropertyId(e.target.value)}
              className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 font-bold text-slate-800"
            >
              <option value="ALL">All Licensed Buildings</option>
              {properties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.propertyName}
                </option>
              ))}
            </select>
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 font-bold text-slate-800"
            >
              <option value="All">All Categories</option>
              <option value="HVAC">HVAC</option>
              <option value="DG Set">DG Set</option>
              <option value="Electrical">Electrical</option>
              <option value="Vertical Transport">Vertical Transport</option>
              <option value="Fire Safety">Fire Safety</option>
              <option value="Plumbing/STP">Plumbing/STP</option>
            </select>
          </div>
          <button
            type="button"
            onClick={loadAll}
            className="px-3 py-1.5 rounded-xl border border-slate-200 text-slate-700 font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>

        {/* Asset Table */}
        <div className="bg-white rounded-2xl border border-gray-200 p-6 overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[760px]">
            <thead>
              <tr className="border-b border-gray-200 text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                <th className="py-3 pr-3">Code</th>
                <th className="py-3 pr-3">Asset Name</th>
                <th className="py-3 pr-3">Category</th>
                <th className="py-3 pr-3">Building &amp; Zone</th>
                <th className="py-3 pr-3">PPM Cadence</th>
                <th className="py-3 pr-3">AMC / Vendor</th>
                <th className="py-3 pr-3">Status</th>
                <th className="py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading && assets.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-500 text-xs">
                    <Loader2 className="w-6 h-6 animate-spin mx-auto text-[#0D7B6C] mb-2" />
                    Loading registered assets...
                  </td>
                </tr>
              ) : assets.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-gray-400">
                    <div className="flex flex-col items-center justify-center gap-1.5">
                      <Wrench className="w-7 h-7 text-gray-300" />
                      <span className="text-xs font-bold text-gray-700">
                        No Building Equipment or Assets Registered
                      </span>
                      <span className="text-[11px] text-gray-400">
                        Click &quot;Register Equipment&quot; to add chillers, DG sets, transformers, or lifts and auto-generate their 52-week schedule.
                      </span>
                    </div>
                  </td>
                </tr>
              ) : (
                assets.map((a) => (
                  <tr
                    key={a.id}
                    onClick={() => setSelected(a)}
                    className={`border-b border-gray-100 text-xs cursor-pointer ${
                      selected?.id === a.id ? "bg-teal-50/40" : "hover:bg-gray-50/60"
                    }`}
                  >
                    <td className="py-3.5 pr-3 font-mono font-bold text-[#0D7B6C]">{a.assetCode}</td>
                    <td className="py-3.5 pr-3 font-bold text-gray-900">{a.name}</td>
                    <td className="py-3.5 pr-3 text-gray-600">{a.category}</td>
                    <td className="py-3.5 pr-3 text-gray-600">
                      <div className="font-medium text-gray-800">{a.propertyName}</div>
                      <div className="text-[11px] text-gray-400">{a.floorOrZone || "Service Core"}</div>
                    </td>
                    <td className="py-3.5 pr-3 uppercase font-mono text-[11px] font-bold text-slate-700">
                      {a.frequency}
                    </td>
                    <td className="py-3.5 pr-3 text-gray-600">{a.vendorName || "In-House FM"}</td>
                    <td className="py-3.5 pr-3">
                      {a.overdueTasksCount > 0 ? (
                        <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold">
                          {a.overdueTasksCount} Overdue
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                          Operational
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelected(a);
                        }}
                        className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold mr-1.5 cursor-pointer"
                      >
                        <QrCode className="w-3.5 h-3.5 inline mr-1" />
                        Passport
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteAsset(a.id);
                        }}
                        className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                        title="Delete Asset"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* QR Asset Passport Side Drawer */}
      {selected && (
        <div className="fixed right-0 top-[60px] bottom-0 w-full sm:w-[390px] bg-white border-l border-slate-200 shadow-2xl p-6 overflow-y-auto z-40 space-y-5">
          <div className="flex items-start justify-between border-b border-slate-100 pb-3">
            <div>
              <span className="text-[10px] font-mono font-bold text-[#0D7B6C] uppercase">
                {selected.assetCode}
              </span>
              <h3 className="text-lg font-black text-slate-900 mt-0.5">{selected.name}</h3>
              <p className="text-xs text-slate-500">
                {selected.propertyName} · {selected.floorOrZone}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSelected(null)}
              className="p-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-col items-center p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
            <QrCodeImage
              value={
                typeof window !== "undefined"
                  ? `${window.location.origin}/ops/ppm?asset=${encodeURIComponent(selected.id)}&qr=${encodeURIComponent(selected.qrToken)}`
                  : selected.qrToken
              }
              size={168}
              alt={`QR Passport ${selected.assetCode}`}
            />
            <span className="text-[11px] font-mono text-slate-500">{selected.assetCode}</span>
            <button
              type="button"
              onClick={() =>
                void downloadQrPng(
                  typeof window !== "undefined"
                    ? `${window.location.origin}/ops/ppm?asset=${encodeURIComponent(selected.id)}&qr=${encodeURIComponent(selected.qrToken)}`
                    : selected.qrToken,
                  `officex-asset-${selected.assetCode}.png`
                )
              }
              className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-xs font-bold text-slate-800 flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#0D7B6C]" />
              <span>Download Equipment QR</span>
            </button>
          </div>

          <div className="space-y-2 text-xs">
            <div className="flex justify-between py-1.5 border-b border-slate-100">
              <span className="text-slate-500">Category</span>
              <span className="font-bold text-slate-900">{selected.category}</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-slate-100">
              <span className="text-slate-500">PPM Frequency</span>
              <span className="font-bold uppercase text-[#0D7B6C]">{selected.frequency}</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-slate-100">
              <span className="text-slate-500">AMC Vendor</span>
              <span className="font-bold text-slate-900">{selected.vendorName || "In-House FM"}</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-slate-100">
              <span className="text-slate-500">Technician</span>
              <span className="font-bold text-slate-900">{selected.technicianName || "—"}</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-slate-100">
              <span className="text-slate-500">AMC Expiry</span>
              <span className="font-mono font-bold text-slate-900">{selected.amcExpiry || "—"}</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-slate-100">
              <span className="text-slate-500">Warranty Expiry</span>
              <span className="font-mono font-bold text-slate-900">{selected.warrantyExpiry || "—"}</span>
            </div>
          </div>

          <Link
            href="/ops/ppm"
            className="w-full py-2.5 px-4 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white text-xs font-bold flex items-center justify-center gap-2"
          >
            <Calendar className="w-4 h-4" />
            <span>Open 52-Week Schedule</span>
          </Link>
        </div>
      )}

      {/* Register Equipment Modal */}
      {addModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl border border-slate-200 max-w-xl w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-lg font-black text-slate-900">
                  Register Equipment &amp; Auto-Generate 52-Week PPM
                </h3>
                <p className="text-xs text-slate-500">
                  Creates QR passport and populates W01–W52 tasks automatically.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAddModalOpen(false)}
                className="p-1.5 rounded-xl bg-slate-100 text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {errorMsg && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            <form onSubmit={handleCreateAsset} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Building *</label>
                  <select
                    required
                    value={form.propertyId}
                    onChange={(e) => setForm({ ...form, propertyId: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
                  >
                    {properties.length === 0 ? (
                      <option value="">No licensed buildings — add in Core</option>
                    ) : (
                      properties.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.propertyName}
                        </option>
                      ))
                    )}
                  </select>
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Asset Name *</label>
                  <input
                    required
                    type="text"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="e.g. Chiller Plant #1 (450 TR)"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Category *</label>
                  <select
                    value={form.category}
                    onChange={(e) => setForm({ ...form, category: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
                  >
                    <option value="HVAC">HVAC</option>
                    <option value="DG Set">DG Set</option>
                    <option value="Electrical">Electrical</option>
                    <option value="Vertical Transport">Vertical Transport</option>
                    <option value="Fire Safety">Fire Safety</option>
                    <option value="Plumbing/STP">Plumbing/STP</option>
                  </select>
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">PPM Cadence *</label>
                  <select
                    value={form.frequency}
                    onChange={(e) => setForm({ ...form, frequency: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
                  >
                    <option value="weekly">Weekly (52/yr)</option>
                    <option value="biweekly">Bi-Weekly (26/yr)</option>
                    <option value="monthly">Monthly (12/yr)</option>
                    <option value="quarterly">Quarterly (4/yr)</option>
                    <option value="half_yearly">Half-Yearly (2/yr)</option>
                    <option value="annual">Annual (1/yr)</option>
                  </select>
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Start Week (1–52)</label>
                  <input
                    type="number"
                    min={1}
                    max={52}
                    value={form.startWeek}
                    onChange={(e) => setForm({ ...form, startWeek: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Asset Code</label>
                  <input
                    type="text"
                    value={form.assetCode}
                    onChange={(e) => setForm({ ...form, assetCode: e.target.value })}
                    placeholder="Auto if blank"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 uppercase font-mono"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Location / Floor</label>
                  <input
                    type="text"
                    value={form.floorOrZone}
                    onChange={(e) => setForm({ ...form, floorOrZone: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">OEM Make</label>
                  <input
                    type="text"
                    value={form.oemMake}
                    onChange={(e) => setForm({ ...form, oemMake: e.target.value })}
                    placeholder="e.g. Carrier / Cummins"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">AMC Vendor</label>
                  <input
                    type="text"
                    value={form.vendorName}
                    onChange={(e) => setForm({ ...form, vendorName: e.target.value })}
                    placeholder="e.g. Carrier Commercial Systems"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Assigned Technician</label>
                  <input
                    type="text"
                    value={form.technicianName}
                    onChange={(e) => setForm({ ...form, technicianName: e.target.value })}
                    placeholder="Engineer name"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">AMC Expiry</label>
                  <input
                    type="date"
                    value={form.amcExpiry}
                    onChange={(e) => setForm({ ...form, amcExpiry: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Warranty Expiry</label>
                  <input
                    type="date"
                    value={form.warrantyExpiry}
                    onChange={(e) => setForm({ ...form, warrantyExpiry: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
                  />
                </div>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">
                  Custom Inspection Checklist (optional, one per line — auto-populated by category if blank)
                </label>
                <textarea
                  rows={2}
                  value={form.checklistText}
                  onChange={(e) => setForm({ ...form, checklistText: e.target.value })}
                  placeholder="Check suction pressure&#10;Clean condenser fins"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAddModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || properties.length === 0}
                  className="px-5 py-2 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white font-bold cursor-pointer disabled:opacity-50"
                >
                  {submitting ? "Saving..." : "Save & Generate 52-Week Plan"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <PpmSubscriptionGateModal
        isOpen={subGateOpen}
        onClose={() => setSubGateOpen(false)}
        onSuccess={() => void loadAll()}
        unitPriceInr={unitPriceInr}
      />
      <OpsBuildingSlotModal
        isOpen={slotModalOpen}
        onClose={() => setSlotModalOpen(false)}
        onSaved={() => void loadAll()}
        onUpgradeClick={() => setSubGateOpen(true)}
        properties={allPortfolioProps}
        licensedBuildings={ppmQuota?.licensedBuildings || 1}
        module="ppm"
      />
    </div>
  );
}
