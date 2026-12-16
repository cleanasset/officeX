"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import {
  Download,
  Check,
  RefreshCw,
  Calendar as CalendarIcon,
  CheckCircle,
  X,
  ShieldCheck,
  Plus,
  Wrench,
  Lock,
  Building2,
} from "lucide-react";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import { usePropertyScope } from "@/lib/rent-roll/use-property-scope";
import PpmSubscriptionGateModal from "@/components/ops/PpmSubscriptionGateModal";
import OpsBuildingSlotModal, {
  OpsPortfolioProperty,
  OpsQuotaInfo,
} from "@/components/ops/OpsBuildingSlotModal";

interface ChecklistEntry {
  item: string;
  checked: boolean;
  note?: string;
}

interface PpmTaskCell {
  taskId?: string;
  weekNumber: number;
  weekLabel: string;
  scheduledDate?: string;
  status: "done" | "progress" | "sched" | "overdue" | "skipped";
  assignedTo?: string | null;
  checklistResponses?: ChecklistEntry[];
  readings?: Record<string, string>;
  remarks?: string;
  workOrderRef?: string;
  completedBy?: string | null;
  completedAt?: string | null;
}

interface PPMAssetRow {
  assetId: string;
  assetCode: string;
  assetName: string;
  category: string;
  propertyId: string;
  propertyName: string;
  location: string;
  assignedVendor: string;
  technician: string;
  frequency: string;
  checklistTemplate: string[];
  schedule: Record<string, "done" | "progress" | "sched" | "overdue" | "skipped">;
  tasks: Record<string, PpmTaskCell>;
}

interface PPMStats {
  totalTasks: number;
  doneTasks: number;
  overdueTasks: number;
  inProgressTasks: number;
  scheduledTasks: number;
  dueToDateTasks: number;
  onSchedulePct: number;
}

const ALL_52_WEEKS = Array.from({ length: 52 }, (_, i) => `W${String(i + 1).padStart(2, "0")}`);

const QUARTERS: Record<string, { label: string; weeks: string[] }> = {
  Q1: { label: "Q1: W01 – W13 (Jan–Mar)", weeks: ALL_52_WEEKS.slice(0, 13) },
  Q2: { label: "Q2: W14 – W26 (Apr–Jun)", weeks: ALL_52_WEEKS.slice(13, 26) },
  Q3: { label: "Q3: W27 – W39 (Jul–Sep)", weeks: ALL_52_WEEKS.slice(26, 39) },
  Q4: { label: "Q4: W40 – W52 (Oct–Dec)", weeks: ALL_52_WEEKS.slice(39, 52) },
  ALL: { label: "Full 52-Week Annual Grid (W01 – W52)", weeks: ALL_52_WEEKS },
};

function getCurrentQuarterKey(): string {
  const month = new Date().getMonth();
  if (month < 3) return "Q1";
  if (month < 6) return "Q2";
  if (month < 9) return "Q3";
  return "Q4";
}

export default function PPMCalendarDashboard() {
  const { propertyId: globalPropertyId, isAll: isGlobalAll, scopeReady } = usePropertyScope();
  const [selectedQuarter, setSelectedQuarter] = useState<string>(getCurrentQuarterKey());
  const [selectedCategory, setSelectedCategory] = useState<string>("All");
  const [selectedPropertyId, setSelectedPropertyId] = useState<string>("ALL");
  const [properties, setProperties] = useState<Array<{ id: string; propertyName: string }>>([]);
  const [allPortfolioProps, setAllPortfolioProps] = useState<OpsPortfolioProperty[]>([]);
  const [ppmQuota, setPpmQuota] = useState<OpsQuotaInfo | null>(null);
  const [slotModalOpen, setSlotModalOpen] = useState(false);
  const [assets, setAssets] = useState<PPMAssetRow[]>([]);
  const [stats, setStats] = useState<PPMStats | null>(null);
  const [propertyName, setPropertyName] = useState<string>("Commercial Portfolio");
  const [fiscalYear, setFiscalYear] = useState<number>(new Date().getFullYear());
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [needsSub, setNeedsSub] = useState<boolean>(false);
  const [subGateOpen, setSubGateOpen] = useState<boolean>(false);
  const [unitPriceInr, setUnitPriceInr] = useState<number>(6999);
  const [toast, setToast] = useState<string | null>(null);

  const [addBldgOpen, setAddBldgOpen] = useState(false);
  const [newBldgName, setNewBldgName] = useState("");
  const [newBldgCity, setNewBldgCity] = useState("");

  // Active task drawer state
  const [activeSlot, setActiveSlot] = useState<{
    asset: PPMAssetRow;
    week: string;
    detail?: PpmTaskCell;
  } | null>(null);
  const [taskStatus, setTaskStatus] = useState<"done" | "progress" | "sched" | "overdue" | "skipped">("sched");
  const [taskChecklist, setTaskChecklist] = useState<ChecklistEntry[]>([]);
  const [taskRemarks, setTaskRemarks] = useState("");
  const [taskWorkOrder, setTaskWorkOrder] = useState("");
  const [savingTask, setSavingTask] = useState(false);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  };

  const fetchPPMData = useCallback(async () => {
    setIsLoading(true);
    try {
      const headers = getClientAuthHeaders();
      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
      const orgParam = org && org !== "default_org" ? `orgId=${encodeURIComponent(org)}` : "";

      const [subRes, ctxRes, ppmRes] = await Promise.all([
        fetch(`/api/ops/ppm/subscription/status${orgParam ? `?${orgParam}` : ""}`, { headers, cache: "no-store" }),
        fetch(`/api/ops/core-context${orgParam ? `?${orgParam}` : ""}`, { headers, cache: "no-store" }),
        fetch(
          `/api/ops/ppm?propertyId=${encodeURIComponent(selectedPropertyId)}&category=${encodeURIComponent(selectedCategory)}&year=${fiscalYear}${orgParam ? `&${orgParam}` : ""}`,
          { headers, cache: "no-store" }
        ),
      ]);

      if (subRes.ok) {
        const sJson = await subRes.json();
        if (sJson.unitPriceInr) setUnitPriceInr(Number(sJson.unitPriceInr));
        setNeedsSub(!sJson.subscribed);
      } else if (subRes.status === 402) {
        setNeedsSub(true);
      }

      if (ctxRes.ok) {
        const cJson = await ctxRes.json();
        setProperties(cJson?.data?.properties || []);
        setAllPortfolioProps(cJson?.data?.allPortfolioProperties || []);
        setPpmQuota(cJson?.data?.ppmQuota || null);
      }

      if (ppmRes.ok) {
        const data = await ppmRes.json();
        setAssets(Array.isArray(data.schedule) ? data.schedule : []);
        setStats(data.stats || null);
        if (data.property?.name) setPropertyName(data.property.name);
        if (data.fiscalYear) setFiscalYear(Number(data.fiscalYear));
      } else if (ppmRes.status === 402) {
        setNeedsSub(true);
        setAssets([]);
      }
    } catch (err) {
      console.error("Failed to load PPM schedule:", err);
      showToast("Error loading 52-week PPM schedule.");
    } finally {
      setIsLoading(false);
    }
  }, [selectedPropertyId, selectedCategory, fiscalYear]);

  useEffect(() => {
    if (!scopeReady) return;
    setSelectedPropertyId(isGlobalAll || !globalPropertyId ? "ALL" : globalPropertyId);
  }, [globalPropertyId, isGlobalAll, scopeReady]);

  useEffect(() => {
    if (!scopeReady) return;
    fetchPPMData();
  }, [fetchPPMData, scopeReady]);

  const activeWeeks = QUARTERS[selectedQuarter]?.weeks || ALL_52_WEEKS.slice(0, 13);

  const openTaskDrawer = (asset: PPMAssetRow, week: string) => {
    const detail = asset.tasks?.[week];
    const baseChecklist: ChecklistEntry[] =
      detail?.checklistResponses && detail.checklistResponses.length > 0
        ? detail.checklistResponses
        : (asset.checklistTemplate || []).map((item) => ({ item, checked: false }));

    setActiveSlot({ asset, week, detail });
    setTaskStatus(detail?.status || "sched");
    setTaskChecklist(baseChecklist);
    setTaskRemarks(detail?.remarks || "");
    setTaskWorkOrder(detail?.workOrderRef || "");
  };

  const handleSaveTask = async (overrideStatus?: "done" | "progress" | "sched" | "overdue" | "skipped") => {
    if (!activeSlot) return;
    setSavingTask(true);
    const nextStatus = overrideStatus || taskStatus;
    try {
      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
      const res = await fetch("/api/ops/ppm", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          orgId: org && org !== "default_org" ? org : undefined,
          taskId: activeSlot.detail?.taskId,
          assetId: activeSlot.asset.assetId,
          week: activeSlot.week,
          fiscalYear,
          status: nextStatus,
          checklistResponses: taskChecklist,
          remarks: taskRemarks,
          workOrderRef: taskWorkOrder,
        }),
      });
      const json = await res.json();
      if (res.status === 402) {
        setSubGateOpen(true);
        return;
      }
      if (!res.ok || !json.success) {
        showToast(json.message || "Failed to update task");
        return;
      }
      showToast(`Saved ${activeSlot.asset.assetName} [${activeSlot.week}] (${nextStatus.toUpperCase()})`);
      setActiveSlot(null);
      await fetchPPMData();
    } catch {
      showToast("Network error saving PPM update");
    } finally {
      setSavingTask(false);
    }
  };

  const handleAddBuilding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBldgName.trim()) return;
    try {
      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
      const res = await fetch("/api/ops/core-context", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          orgId: org && org !== "default_org" ? org : undefined,
          propertyName: newBldgName.trim(),
          city: newBldgCity.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (res.status === 402 || json.code === "PPM_BUILDING_LIMIT_REACHED") {
        setAddBldgOpen(false);
        setSubGateOpen(true);
        return;
      }
      if (!res.ok || !json.success) {
        showToast(json.message || "Could not add building");
        return;
      }
      setAddBldgOpen(false);
      setNewBldgName("");
      setNewBldgCity("");
      showToast(`Added building ${json.data.propertyName}`);
      await fetchPPMData();
    } catch {
      showToast("Error adding building");
    }
  };

  const escapeCsv = (val: unknown) => {
    let s = String(val ?? "");
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };

  const handleExportCsv = () => {
    if (!assets.length) return;
    const header = [
      "Asset Code",
      "Asset Name",
      "Category",
      "Building",
      "Location",
      "Vendor",
      "Technician",
      "Frequency",
      ...ALL_52_WEEKS,
    ];
    const rows = assets.map((a) =>
      [
        a.assetCode,
        a.assetName,
        a.category,
        a.propertyName,
        a.location,
        a.assignedVendor,
        a.technician,
        a.frequency,
        ...ALL_52_WEEKS.map((w) => a.schedule[w] || "—"),
      ]
        .map(escapeCsv)
        .join(",")
    );

    const csvContent = [header.map(escapeCsv).join(","), ...rows].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", `OfficeX_52_Week_PPM_${fiscalYear}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast("52-Week PPM Schedule exported as CSV!");
  };

  const renderCell = (asset: PPMAssetRow, week: string) => {
    const st = asset.schedule[week];
    if (!st) {
      return (
        <button
          type="button"
          onClick={() => openTaskDrawer(asset, week)}
          className="w-7 h-7 rounded-lg bg-gray-50/70 hover:bg-gray-100 mx-auto transition-colors cursor-pointer border border-transparent hover:border-gray-300"
          title={`${week}: Not Scheduled (Click to schedule)`}
        />
      );
    }
    if (st === "done") {
      return (
        <button
          type="button"
          onClick={() => openTaskDrawer(asset, week)}
          className="w-7 h-7 rounded-lg bg-emerald-100 hover:bg-emerald-200 text-emerald-800 flex items-center justify-center mx-auto text-xs font-black shadow-2xs transition-transform hover:scale-110 cursor-pointer"
          title={`${week}: Completed`}
        >
          <Check size={13} strokeWidth={3} />
        </button>
      );
    }
    if (st === "progress") {
      return (
        <button
          type="button"
          onClick={() => openTaskDrawer(asset, week)}
          className="w-7 h-7 rounded-lg bg-blue-100 hover:bg-blue-200 text-blue-800 flex items-center justify-center mx-auto text-xs font-bold shadow-2xs transition-transform hover:scale-110 cursor-pointer"
          title={`${week}: In Progress`}
        >
          <RefreshCw size={11} className="animate-spin" />
        </button>
      );
    }
    if (st === "overdue") {
      return (
        <button
          type="button"
          onClick={() => openTaskDrawer(asset, week)}
          className="w-7 h-7 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-700 flex items-center justify-center mx-auto text-xs font-black shadow-2xs transition-transform hover:scale-110 cursor-pointer border border-rose-300"
          title={`${week}: Overdue`}
        >
          !
        </button>
      );
    }
    if (st === "skipped") {
      return (
        <button
          type="button"
          onClick={() => openTaskDrawer(asset, week)}
          className="w-7 h-7 rounded-lg bg-slate-100 text-slate-500 flex items-center justify-center mx-auto text-[10px] font-bold cursor-pointer"
          title={`${week}: Skipped`}
        >
          –
        </button>
      );
    }
    return (
      <button
        type="button"
        onClick={() => openTaskDrawer(asset, week)}
        className="w-7 h-7 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-800 flex items-center justify-center mx-auto text-[10px] font-bold shadow-2xs transition-transform hover:scale-110 cursor-pointer"
        title={`${week}: Scheduled`}
      >
        ●
      </button>
    );
  };

  return (
    <div className="flex flex-col gap-6 font-sans w-full max-w-full pb-20">
      {toast && (
        <div className="fixed bottom-6 right-6 z-50 bg-slate-900 text-white text-xs font-bold px-4 py-3 rounded-2xl shadow-2xl flex items-center gap-2 border border-slate-700">
          <CheckCircle size={16} className="text-teal-400" />
          <span>{toast}</span>
        </div>
      )}

      {/* Sibling Navigation */}
      <div className="flex items-center gap-2 border-b border-slate-200/80 pb-2 flex-wrap">
        <Link
          href="/ops/assets"
          className="px-4 py-2.5 text-xs font-bold rounded-xl border bg-white text-slate-600 hover:bg-slate-50 border-slate-200 flex items-center gap-2"
        >
          <Wrench size={14} />
          <span>Asset Registry &amp; QR Passports</span>
        </Link>
        <Link
          href="/ops/ppm"
          className="px-4 py-2.5 text-xs font-black rounded-xl border bg-teal-50 text-[#0F8B7D] border-teal-200 flex items-center gap-2"
        >
          <CalendarIcon size={14} className="text-[#0F8B7D]" />
          <span>52-Week Equipment PPM Schedule</span>
        </Link>
        <Link
          href="/properties/compliance"
          className="px-4 py-2.5 text-xs font-bold rounded-xl border bg-white text-slate-600 hover:bg-slate-50 border-slate-200 flex items-center gap-2"
        >
          <ShieldCheck size={14} />
          <span>Statutory Compliance</span>
        </Link>
      </div>

      {needsSub && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5 text-amber-950">
            <Lock className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              <strong>52-Week PPM Subscription Required:</strong> Activate a 52-Week PPM plan to schedule equipment, track checklists, and monitor adherence.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setSubGateOpen(true)}
            className="px-4 py-2 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white font-bold text-xs shrink-0 cursor-pointer"
          >
            Activate 52-Week PPM →
          </button>
        </div>
      )}

      {!needsSub && ppmQuota && !ppmQuota.unlimited && (ppmQuota.needsBuildingSelection || allPortfolioProps.length > ppmQuota.licensedBuildings) && (
        <div className="p-3.5 rounded-2xl bg-sky-50 border border-sky-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 text-sky-950">
            <Building2 className="w-4 h-4 text-sky-700 shrink-0" />
            <span>
              <strong>Building Slots ({ppmQuota.usedBuildings}/{ppmQuota.licensedBuildings}):</strong>{" "}
              You have {allPortfolioProps.length} properties, while your PPM plan covers {ppmQuota.licensedBuildings} building(s).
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
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl md:text-2xl font-black text-gray-900 tracking-tight">
              52-Week PPM Preventive Maintenance Schedule
            </h1>
            <span className="px-2.5 py-0.5 text-[11px] font-bold bg-teal-50 text-[#0F8B7D] border border-teal-200 rounded-full">
              {fiscalYear} Grid
            </span>
          </div>
          <p className="text-xs text-gray-500 font-medium mt-1">
            Live database schedule for <strong>{propertyName}</strong> · Click any week cell to execute inspection checklists or log completion.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          <Link
            href="/ops/assets"
            className="px-3.5 py-2.5 bg-white hover:bg-slate-50 text-slate-800 border border-slate-200 font-bold rounded-xl text-xs flex items-center gap-1.5"
          >
            <Plus size={14} className="text-[#0F8B7D]" />
            <span>Add Asset</span>
          </Link>
          <button
            type="button"
            onClick={fetchPPMData}
            disabled={isLoading}
            className="p-2.5 bg-gray-50 hover:bg-gray-100 text-gray-700 rounded-xl border border-gray-200 cursor-pointer"
            title="Refresh Schedule"
          >
            <RefreshCw size={14} className={isLoading ? "animate-spin text-[#0F8B7D]" : ""} />
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={assets.length === 0}
            className="px-4 py-2.5 bg-[#0F8B7D] hover:bg-teal-800 text-white font-bold rounded-xl text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Download size={14} />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3.5">
        <div className="bg-white rounded-2xl border border-gray-200 p-4">
          <span className="text-[10px] font-bold text-gray-400 uppercase block">TOTAL SCHEDULED</span>
          <p className="text-2xl font-black text-gray-900 mt-0.5">{stats?.totalTasks || 0}</p>
          <span className="text-[10px] text-gray-500">Due to date: {stats?.dueToDateTasks || 0}</span>
        </div>
        <div className="bg-white rounded-2xl border border-gray-200 p-4">
          <span className="text-[10px] font-bold text-gray-400 uppercase block">COMPLETED (DONE)</span>
          <p className="text-2xl font-black text-emerald-600 mt-0.5">{stats?.doneTasks || 0}</p>
          <span className="text-[10px] text-emerald-700 font-bold">Inspected &amp; Logged</span>
        </div>
        <div className="bg-white rounded-2xl border border-gray-200 p-4">
          <span className="text-[10px] font-bold text-gray-400 uppercase block">IN PROGRESS</span>
          <p className="text-2xl font-black text-blue-600 mt-0.5">{stats?.inProgressTasks || 0}</p>
          <span className="text-[10px] text-blue-700 font-bold">Active Work</span>
        </div>
        <div className="bg-white rounded-2xl border border-gray-200 p-4">
          <span className="text-[10px] font-bold text-gray-400 uppercase block">OVERDUE</span>
          <p className="text-2xl font-black text-rose-600 mt-0.5">{stats?.overdueTasks || 0}</p>
          <span className="text-[10px] text-rose-700 font-bold">SLA Escalation</span>
        </div>
        <div className="bg-white rounded-2xl border border-gray-200 p-4 col-span-2 md:col-span-1 flex items-center justify-between">
          <div>
            <span className="text-[10px] font-bold text-gray-400 uppercase block">PPM ADHERENCE</span>
            <p className="text-2xl font-black text-[#0F8B7D] mt-0.5">
              {(stats?.totalTasks || 0) > 0 ? `${stats?.onSchedulePct ?? 100}%` : "—"}
            </p>
            <span className="text-[10px] text-teal-700 font-bold">
              {(stats?.totalTasks || 0) > 0 ? "Done vs Due" : "Awaiting assets"}
            </span>
          </div>
          <div className="w-10 h-10 rounded-xl bg-teal-50 border border-teal-200 flex items-center justify-center text-[#0F8B7D]">
            <ShieldCheck size={20} />
          </div>
        </div>
      </div>

      {/* Filters Bar */}
      <div className="bg-white border border-gray-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={selectedPropertyId}
            onChange={(e) => setSelectedPropertyId(e.target.value)}
            className="bg-gray-50 border border-gray-200 rounded-xl px-3 py-1.5 font-bold text-gray-900"
          >
            <option value="ALL">All Licensed Buildings</option>
            {properties.map((p) => (
              <option key={p.id} value={p.id}>
                {p.propertyName}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => (needsSub ? setSubGateOpen(true) : setAddBldgOpen(true))}
            className="px-2.5 py-1.5 rounded-xl bg-teal-50 border border-teal-200 text-[#0F8B7D] font-bold flex items-center gap-1 cursor-pointer"
          >
            <Building2 size={13} />
            <span>+ Building</span>
          </button>

          <select
            value={selectedQuarter}
            onChange={(e) => setSelectedQuarter(e.target.value)}
            className="bg-gray-50 border border-gray-200 rounded-xl px-3 py-1.5 font-bold text-gray-900"
          >
            {Object.entries(QUARTERS).map(([k, q]) => (
              <option key={k} value={k}>
                {q.label}
              </option>
            ))}
          </select>

          <select
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
            className="bg-gray-50 border border-gray-200 rounded-xl px-3 py-1.5 font-bold text-gray-900"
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

        <div className="flex items-center gap-3 text-[11px] font-semibold text-gray-600">
          <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-emerald-100 border border-emerald-300 inline-block" /> Done</span>
          <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-amber-100 border border-amber-300 inline-block" /> Scheduled</span>
          <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-blue-100 border border-blue-300 inline-block" /> Progress</span>
          <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-rose-100 border border-rose-300 inline-block" /> Overdue</span>
        </div>
      </div>

      {/* 52-Week Matrix Table */}
      <div className="bg-white border border-gray-200 rounded-2xl shadow-xs overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-gray-200 bg-gray-50 text-[10px] font-bold text-gray-500 uppercase tracking-wider">
              <th className="py-3 px-4 sticky left-0 bg-gray-50 z-10 min-w-[230px]">Asset &amp; Building</th>
              <th className="py-3 px-3 min-w-[110px]">Cadence</th>
              {activeWeeks.map((wk) => (
                <th key={wk} className="py-3 px-1.5 text-center min-w-[38px] font-mono">
                  {wk}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {assets.length === 0 ? (
              <tr>
                <td colSpan={activeWeeks.length + 2} className="py-14 text-center text-gray-400">
                  <Wrench className="w-7 h-7 text-gray-300 mx-auto mb-2" />
                  <p className="text-xs font-bold text-gray-700">
                    {needsSub ? "Activate 52-Week PPM to begin scheduling" : "No PPM Equipment Registered Yet"}
                  </p>
                  <p className="text-[11px] text-gray-400 mt-0.5">
                    Add HVAC chillers, DG sets, transformers, or lifts in Asset Registry to auto-populate the 52-week calendar.
                  </p>
                </td>
              </tr>
            ) : (
              assets.map((asset) => (
                <tr key={asset.assetId} className="hover:bg-slate-50/60">
                  <td className="py-3 px-4 sticky left-0 bg-white z-10 border-r border-gray-100">
                    <div className="font-bold text-gray-900">{asset.assetName}</div>
                    <div className="text-[11px] text-gray-500">
                      {asset.assetCode} · {asset.propertyName} · {asset.assignedVendor}
                    </div>
                  </td>
                  <td className="py-3 px-3">
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px] font-bold uppercase">
                      {asset.frequency}
                    </span>
                  </td>
                  {activeWeeks.map((wk) => (
                    <td key={wk} className="py-2.5 px-1 text-center">
                      {renderCell(asset, wk)}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Task Execution Drawer */}
      {activeSlot && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl border border-slate-200 max-w-lg w-full p-6 shadow-2xl space-y-4 text-xs">
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div>
                <span className="text-[10px] font-mono font-bold text-[#0D7B6C] uppercase">
                  {activeSlot.asset.assetCode} · {activeSlot.week} ({activeSlot.detail?.scheduledDate || `${fiscalYear}`})
                </span>
                <h3 className="text-lg font-black text-slate-900 mt-0.5">
                  {activeSlot.asset.assetName}
                </h3>
                <p className="text-xs text-slate-500">
                  {activeSlot.asset.propertyName} · {activeSlot.asset.assignedVendor}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveSlot(null)}
                className="p-1.5 rounded-xl bg-slate-100 text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="font-bold text-slate-700 block mb-1.5">Task Status</label>
              <div className="grid grid-cols-5 gap-1.5">
                {(["sched", "progress", "done", "overdue", "skipped"] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setTaskStatus(st)}
                    className={`py-2 rounded-xl font-bold uppercase text-[10px] border cursor-pointer ${
                      taskStatus === st
                        ? "bg-[#0D7B6C] text-white border-[#0D7B6C]"
                        : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            {taskChecklist.length > 0 && (
              <div className="space-y-1.5">
                <label className="font-bold text-slate-700 block">Technician Inspection Checklist</label>
                <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                  {taskChecklist.map((entry, idx) => (
                    <label
                      key={idx}
                      className="flex items-start gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={entry.checked}
                        onChange={(e) =>
                          setTaskChecklist((prev) =>
                            prev.map((c, i) => (i === idx ? { ...c, checked: e.target.checked } : c))
                          )
                        }
                        className="mt-0.5 accent-[#0D7B6C]"
                      />
                      <span className={entry.checked ? "line-through text-slate-400" : "text-slate-800"}>
                        {entry.item}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="font-bold text-slate-700 block mb-1">Work Order / PTW Ref (optional)</label>
                <input
                  type="text"
                  value={taskWorkOrder}
                  onChange={(e) => setTaskWorkOrder(e.target.value)}
                  placeholder="e.g. WO-2026-014"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Technician Remarks</label>
                <input
                  type="text"
                  value={taskRemarks}
                  onChange={(e) => setTaskRemarks(e.target.value)}
                  placeholder="Pressures normal, filter cleaned"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setActiveSlot(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingTask}
                onClick={() => void handleSaveTask()}
                className="px-5 py-2 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white font-bold cursor-pointer disabled:opacity-50"
              >
                {savingTask ? "Saving..." : "Save PPM Log"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Building Modal */}
      {addBldgOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
          <form onSubmit={handleAddBuilding} className="bg-white rounded-3xl border border-slate-200 max-w-md w-full p-6 shadow-2xl space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black text-slate-900">Add Building to PPM Workspace</h3>
              <button type="button" onClick={() => setAddBldgOpen(false)} className="text-slate-500 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              required
              type="text"
              value={newBldgName}
              onChange={(e) => setNewBldgName(e.target.value)}
              placeholder="Building Name (e.g. Cyber Park Tower A)"
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
            />
            <input
              type="text"
              value={newBldgCity}
              onChange={(e) => setNewBldgCity(e.target.value)}
              placeholder="City (optional)"
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAddBldgOpen(false)} className="px-4 py-2 rounded-xl bg-slate-100 font-bold cursor-pointer">
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#0D7B6C] text-white font-bold cursor-pointer">
                Add &amp; Activate
              </button>
            </div>
          </form>
        </div>
      )}

      <PpmSubscriptionGateModal
        isOpen={subGateOpen}
        onClose={() => setSubGateOpen(false)}
        onSuccess={() => void fetchPPMData()}
        unitPriceInr={unitPriceInr}
      />
      <OpsBuildingSlotModal
        isOpen={slotModalOpen}
        onClose={() => setSlotModalOpen(false)}
        onSaved={() => void fetchPPMData()}
        onUpgradeClick={() => setSubGateOpen(true)}
        properties={allPortfolioProps}
        licensedBuildings={ppmQuota?.licensedBuildings || 1}
        module="ppm"
      />
    </div>
  );
}
