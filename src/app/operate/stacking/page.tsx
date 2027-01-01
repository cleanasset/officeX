"use client";

import React, { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import {
  Layers,
  Building,
  CheckCircle,
  AlertTriangle,
  Clock,
  Wrench,
  HelpCircle,
  TrendingUp,
  FileText,
  ExternalLink,
  ChevronRight,
  Filter,
  Maximize2,
  Calendar,
  X,
  Info,
  RefreshCw,
  PlusCircle,
} from "lucide-react";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import { usePermission } from "@/lib/rent-roll/use-permission";

interface Unit {
  space_id: string;
  space_code: string;
  space_name: string;
  area_sqft: number;
  carpet_sqft: number;
  status: "occupied" | "vacant" | "under_notice" | "fitting_out" | "maintenance" | string;
  occupant_name: string | null;
  contract_code: string | null;
  contract_id: string | null;
  rate_psf: number;
  monthly_rent: number;
  expiry_date: string | null;
}

interface Floor {
  floor_name: string;
  total_area_sqft: number;
  occupied_area_sqft: number;
  occupancy_pct: number;
  units: Unit[];
}

interface StackingData {
  property_id: string;
  property_name: string;
  building_id: string;
  building_name: string;
  properties: Array<{ id: string; name: string; code: string; spaceCount?: number }>;
  buildings: Array<{ id: string; name: string; code: string; spaceCount?: number }>;
  metrics: {
    total_building_area_sqft: number;
    occupied_area_sqft: number;
    vacant_area_sqft: number;
    under_notice_area_sqft: number;
    fitting_out_area_sqft: number;
    occupancy_rate_pct: number;
    monthly_rent_roll: number;
    wale_years: number;
  };
  floors: Floor[];
}

export default function StackingPlanPage() {
  const { role } = usePermission();
  const isOwnerOrAdmin = role === "owner" || role === "org_admin" || role === "super_admin";
  const [data, setData] = useState<StackingData | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [selectedUnit, setSelectedUnit] = useState<Unit | null>(null);
  const [filterStatus, setFilterStatus] = useState<string>("all");
  const [hoveredUnit, setHoveredUnit] = useState<Unit | null>(null);
  const [selectedPropertyId, setSelectedPropertyId] = useState<string>("");
  const [selectedBuildingId, setSelectedBuildingId] = useState<string>("");

  const uniqueProperties = useMemo(() => {
    if (!data?.properties) return [];
    const seen = new Set<string>();
    return data.properties.filter((p) => {
      const norm = (p.name || "").trim().toLowerCase();
      if (!norm || seen.has(norm)) return false;
      seen.add(norm);
      return true;
    });
  }, [data?.properties]);

  useEffect(() => {
    const savedScope = typeof window !== "undefined" ? localStorage.getItem("officex_selected_property") || "" : "";
    if (savedScope && savedScope !== "all") {
      setSelectedPropertyId(savedScope);
      fetchStackingData(savedScope);
    } else {
      fetchStackingData();
    }

    const handlePropertyUpdate = (e: any) => {
      const propId = e.detail?.propertyId || "";
      if (propId && propId !== "all") {
        setSelectedPropertyId(propId);
        setSelectedBuildingId("");
        fetchStackingData(propId, "");
      } else {
        setSelectedPropertyId("");
        setSelectedBuildingId("");
        fetchStackingData("", "");
      }
    };
    window.addEventListener("officex-property-change", handlePropertyUpdate);
    return () => window.removeEventListener("officex-property-change", handlePropertyUpdate);
  }, []);

  const fetchStackingData = async (propId?: string, bldgId?: string) => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const activeProp = propId !== undefined ? propId : selectedPropertyId;
      const activeBldg = bldgId !== undefined ? bldgId : selectedBuildingId;
      const params = new URLSearchParams();
      if (activeProp && activeProp !== "all") params.set("property_id", activeProp);
      if (activeBldg && activeBldg !== "all") params.set("building_id", activeBldg);

      const res = await fetch(`/api/stacking?${params.toString()}`, {
        headers: getClientAuthHeaders(),
      });
      const json = await res.json();
      if (res.ok && json.success && json.data) {
        setData(json.data);
        if (json.data.property_id && (!selectedPropertyId || selectedPropertyId === "all")) {
          setSelectedPropertyId(json.data.property_id);
        }
        if (json.data.building_id) {
          setSelectedBuildingId(json.data.building_id);
        }
      } else {
        setErrorMessage(json.message || "Failed to load building elevation data.");
      }
    } catch (e: any) {
      console.error(e);
      setErrorMessage(e.message || "Network error loading stacking plan.");
    } finally {
      setLoading(false);
    }
  };

  const handlePropertyChange = (propId: string) => {
    setSelectedPropertyId(propId);
    setSelectedBuildingId("");
    if (typeof window !== "undefined") {
      localStorage.setItem("officex_selected_property", propId);
      window.dispatchEvent(new CustomEvent("officex-property-change", { detail: { propertyId: propId } }));
    }
    fetchStackingData(propId, "");
  };

  const handleBuildingChange = (bldgId: string) => {
    setSelectedBuildingId(bldgId);
    fetchStackingData(selectedPropertyId, bldgId);
  };

  const getStatusConfig = (status: string) => {
    switch (status) {
      case "occupied":
        return {
          label: "Occupied",
          bg: "bg-[#0D7B6C]",
          hoverBg: "hover:bg-[#09574C]",
          border: "border-emerald-600",
          text: "text-white",
          lightBg: "bg-emerald-50 text-emerald-800 border-emerald-200",
        };
      case "under_notice":
        return {
          label: "Under Notice",
          bg: "bg-amber-500",
          hoverBg: "hover:bg-amber-600",
          border: "border-amber-600",
          text: "text-white",
          lightBg: "bg-amber-50 text-amber-800 border-amber-200",
        };
      case "fitting_out":
        return {
          label: "Fitting Out",
          bg: "bg-blue-500",
          hoverBg: "hover:bg-blue-600",
          border: "border-blue-600",
          text: "text-white",
          lightBg: "bg-blue-50 text-blue-800 border-blue-200",
        };
      case "maintenance":
        return {
          label: "Maintenance / Common",
          bg: "bg-purple-500",
          hoverBg: "hover:bg-purple-600",
          border: "border-purple-600",
          text: "text-white",
          lightBg: "bg-purple-50 text-purple-800 border-purple-200",
        };
      case "vacant":
      default:
        return {
          label: "Vacant (Available)",
          bg: "bg-slate-200",
          hoverBg: "hover:bg-slate-300",
          border: "border-slate-300",
          text: "text-slate-700",
          lightBg: "bg-slate-100 text-slate-800 border-slate-200",
        };
    }
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <div className="p-3.5 sm:p-6 lg:p-8 max-w-7xl mx-auto space-y-4 sm:space-y-6 pb-28 md:pb-16">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-6 border-b border-slate-200">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="px-2 py-0.5 text-xs font-semibold uppercase tracking-wider bg-emerald-100 text-emerald-800 rounded">
                Floor Stacking Matrix
              </span>
              <span className="text-xs text-slate-500 font-mono">Elevation Architecture View</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight flex items-center gap-2.5">
              <Layers className="text-[#0D7B6C] shrink-0" size={24} />
              Interactive Stacking Plan
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 mt-1">
              Multi-floor building elevation diagram color-coded by lease status with proportional spatial demising.
            </p>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
            {/* Property Selector */}
            {uniqueProperties.length > 0 && (
              <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-3 py-1.5 shadow-sm">
                <Building className="w-4 h-4 text-[#0D7B6C] shrink-0" />
                <select
                  value={selectedPropertyId || data?.property_id || ""}
                  onChange={(e) => handlePropertyChange(e.target.value)}
                  className="text-xs sm:text-sm font-semibold text-slate-800 bg-transparent outline-none cursor-pointer"
                >
                  {uniqueProperties.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Building / Tower Selector (if multi-tower property) */}
            {data?.buildings && data.buildings.length > 1 && (
              <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-3 py-1.5 shadow-sm">
                <Layers className="w-4 h-4 text-slate-500 shrink-0" />
                <select
                  value={selectedBuildingId || data.building_id || ""}
                  onChange={(e) => handleBuildingChange(e.target.value)}
                  className="text-xs sm:text-sm font-semibold text-slate-800 bg-transparent outline-none cursor-pointer"
                >
                  {data.buildings.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="px-3 py-2 text-xs sm:text-sm border border-slate-200 rounded-xl bg-white shadow-sm font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#0D7B6C]"
            >
              <option value="all">All Units</option>
              <option value="occupied">Occupied Only</option>
              <option value="vacant">Vacant (Available)</option>
              <option value="under_notice">Under Notice</option>
              <option value="fitting_out">Fitting Out</option>
            </select>
            <button
              onClick={() => fetchStackingData(selectedPropertyId, selectedBuildingId)}
              className="px-3 sm:px-4 py-2 text-xs sm:text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 shadow-sm flex items-center gap-1.5"
            >
              <RefreshCw size={14} className={loading ? "animate-spin text-[#0D7B6C]" : "text-slate-500"} />
              Refresh
            </button>
          </div>
        </div>

        {/* Property Switcher Tabs */}
        {uniqueProperties.length > 1 && (
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            <span className="text-xs font-semibold text-slate-500 mr-1 flex items-center gap-1.5 shrink-0">
              <Building size={14} className="text-[#0D7B6C]" /> Switch Property:
            </span>
            {uniqueProperties.map((p) => {
              const isActive = (selectedPropertyId || data?.property_id) === p.id;
              return (
                <button
                  key={p.id}
                  onClick={() => handlePropertyChange(p.id)}
                  className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 shrink-0 cursor-pointer ${
                    isActive
                      ? "bg-[#0D7B6C] text-white shadow-sm ring-1 ring-[#0D7B6C]"
                      : "bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 shadow-2xs"
                  }`}
                >
                  <Building size={14} className={isActive ? "text-white" : "text-[#0D7B6C]"} />
                  <span>{p.name}</span>
                </button>
              );
            })}
          </div>
        )}

        {loading ? (
          <div className="py-24 text-center bg-white rounded-2xl border border-slate-200 shadow-sm">
            <div className="w-10 h-10 border-4 border-[#0D7B6C] border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
            <p className="text-slate-700 font-semibold text-sm">Generating building elevation stacking plan...</p>
            <p className="text-slate-400 text-xs mt-1">Retrieving floor plates, tenant leases, and spatial boundaries</p>
          </div>
        ) : errorMessage ? (
          <div className="py-16 text-center bg-white rounded-2xl border border-rose-200 shadow-sm p-8 space-y-4">
            <AlertTriangle className="mx-auto text-rose-500" size={44} />
            <div>
              <h3 className="text-base font-bold text-slate-900">Failed to Load Stacking Plan</h3>
              <p className="text-xs text-slate-500 max-w-md mx-auto mt-1">{errorMessage}</p>
            </div>
            <button
              onClick={() => fetchStackingData(selectedPropertyId, selectedBuildingId)}
              className="px-4 py-2 bg-[#0D7B6C] text-white text-xs font-semibold rounded-xl hover:bg-[#09574C] transition"
            >
              Retry Loading
            </button>
          </div>
        ) : data ? (
          <>
            {/* KPI Overview Tiles */}
            <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-3 sm:gap-4">
              <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                <div className="text-xs font-medium text-slate-500 uppercase tracking-wide">Building Occupancy</div>
                <div className="text-2xl font-bold text-slate-900 mt-1.5 flex items-baseline gap-1.5">
                  {data.metrics.occupancy_rate_pct}%
                  {data.metrics.total_building_area_sqft > 0 && (
                    <span className="text-xs font-semibold text-emerald-600">
                      {data.metrics.occupancy_rate_pct >= 85 ? "High Occupancy" : "Active Lease Mix"}
                    </span>
                  )}
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  {Number(data.metrics?.occupied_area_sqft ?? 0).toLocaleString("en-IN")} / {Number(data.metrics?.total_building_area_sqft ?? 0).toLocaleString("en-IN")} sq ft
                </div>
              </div>

              <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                <div className="text-xs font-medium text-slate-500 uppercase tracking-wide">Vacant Area</div>
                <div className="text-2xl font-bold text-amber-600 mt-1.5">
                  {Number(data.metrics?.vacant_area_sqft ?? 0).toLocaleString("en-IN")} <span className="text-sm font-normal text-slate-500">sq ft</span>
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  Ready for immediate leasing
                </div>
              </div>

              <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                <div className="text-xs font-medium text-slate-500 uppercase tracking-wide">Monthly Rent Roll</div>
                <div className="text-2xl font-bold text-[#0D7B6C] mt-1.5">
                  ₹{(Number(data.metrics?.monthly_rent_roll ?? 0) / 100000).toFixed(2)} <span className="text-sm font-normal text-slate-500">Lakh</span>
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  Run-rate from occupied suites
                </div>
              </div>

              <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                <div className="text-xs font-medium text-slate-500 uppercase tracking-wide">WALE (Income)</div>
                <div className="text-2xl font-bold text-slate-900 mt-1.5 flex items-baseline gap-1">
                  {data.metrics.wale_years} <span className="text-sm font-normal text-slate-500">Years</span>
                </div>
                <div className="text-xs text-emerald-600 font-medium mt-1">Stable tenure profile</div>
              </div>

              <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm col-span-2 md:col-span-1">
                <div className="text-xs font-medium text-slate-500 uppercase tracking-wide">Under Notice</div>
                <div className="text-2xl font-bold text-amber-600 mt-1.5">
                  {Number(data.metrics?.under_notice_area_sqft ?? 0).toLocaleString("en-IN")} <span className="text-sm font-normal text-slate-500">sq ft</span>
                </div>
                <div className="text-xs text-slate-500 mt-1">Expiring in next 90 days</div>
              </div>
            </div>

            {/* Legend */}
            <div className="bg-white px-5 py-3.5 rounded-xl border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 uppercase">
                <Filter size={14} /> Demising Legend:
              </div>
              <div className="flex flex-wrap items-center gap-4 text-xs font-medium">
                <div className="flex items-center gap-2">
                  <span className="w-3.5 h-3.5 rounded bg-[#0D7B6C]"></span>
                  <span className="text-slate-700">Occupied</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-3.5 h-3.5 rounded bg-amber-500"></span>
                  <span className="text-slate-700">Under Notice</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-3.5 h-3.5 rounded bg-blue-500"></span>
                  <span className="text-slate-700">Fitting Out</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-3.5 h-3.5 rounded bg-purple-500"></span>
                  <span className="text-slate-700">Maintenance / Service</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-3.5 h-3.5 rounded bg-slate-200 border border-slate-300"></span>
                  <span className="text-slate-700">Vacant (Leasable)</span>
                </div>
              </div>
            </div>

            {/* Main Interactive Elevation Stacking Stack */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-4 border-b border-slate-100 gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-teal-50 text-[#0D7B6C] flex items-center justify-center font-bold shrink-0">
                    <Building size={20} />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-slate-900">{data.building_name}</h3>
                    <p className="text-xs text-slate-500">{data.property_name} • Elevation Stacking Diagram</p>
                  </div>
                </div>
                <div className="text-xs text-slate-400 italic">
                  Hover over units for demising specs; click to open contract drawer
                </div>
              </div>

              {/* Check if floors exist */}
              {data.floors.length === 0 ? (
                <div className="py-14 text-center bg-slate-50/70 rounded-xl border border-dashed border-slate-200 p-6">
                  <Building className="mx-auto text-slate-400 mb-3" size={40} />
                  <h4 className="text-sm font-bold text-slate-800">No Spatial Units Configured in this Tower</h4>
                  <p className="text-xs text-slate-500 max-w-md mx-auto mt-1 mb-4">
                    There are currently no demised floor spaces or active suites mapped for {data.building_name} ({data.property_name}).
                  </p>
                  <Link
                    href={isOwnerOrAdmin ? "/properties/rent-roll" : "/properties/registry"}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#0D7B6C] text-white text-xs font-semibold rounded-xl hover:bg-[#09574C] transition shadow-sm"
                  >
                    <Layers size={14} /> {isOwnerOrAdmin ? "Open Rent Roll Registry" : "Open Space Registry"}
                  </Link>
                </div>
              ) : (
                /* Stacked Floors from Top to Bottom */
                <div className="space-y-4">
                  {data.floors.map((floor, fIdx) => (
                    <div key={fIdx} className="group relative bg-slate-50/70 p-3.5 rounded-xl border border-slate-200 hover:border-slate-300 transition-colors">
                      <div className="flex items-center justify-between text-xs mb-2">
                        <div className="flex items-center gap-2 font-bold text-slate-800">
                          <span className="w-6 h-6 rounded-md bg-white border border-slate-200 flex items-center justify-center text-[11px] text-slate-600">
                            {(() => {
                              const fl = String(floor.floor_name || "").trim().toLowerCase();
                              if (fl.includes("ground") || fl === "g" || fl === "gf") return "G";
                              if (fl.includes("basement") || /^b\d+/.test(fl)) {
                                const bm = fl.match(/\d+/);
                                return bm ? `B${bm[0]}` : "B";
                              }
                              const nm = fl.match(/-?\d+/);
                              return nm ? nm[0] : data.floors.length - fIdx;
                            })()}
                          </span>
                          <span>{floor.floor_name}</span>
                        </div>
                        <div className="flex items-center gap-3 text-slate-500">
                          <span>Total: <strong className="text-slate-700">{Number(floor.total_area_sqft ?? 0).toLocaleString("en-IN")} sq ft</strong></span>
                          <span>•</span>
                          <span>Occupancy: <strong className={floor.occupancy_pct >= 85 ? "text-emerald-700 font-bold" : "text-amber-700 font-bold"}>{floor.occupancy_pct}%</strong></span>
                        </div>
                      </div>

                      {/* Proportional Stacking Bar */}
                      <div className="overflow-x-auto scrollbar-thin pb-1">
                        <div className="h-14 min-w-[460px] sm:min-w-0 w-full bg-slate-100 rounded-lg flex overflow-hidden p-1 gap-1 border border-slate-200/80 shadow-inner">
                        {floor.units.map((unit, uIdx) => {
                          const widthPct = Math.max((unit.area_sqft / (floor.total_area_sqft || 1)) * 100, 10);
                          const isFiltered = filterStatus !== "all" && unit.status !== filterStatus;
                          const config = getStatusConfig(unit.status);

                          return (
                            <div
                              key={uIdx}
                              style={{ width: `${widthPct}%` }}
                              onClick={() => setSelectedUnit(unit)}
                              onMouseEnter={() => setHoveredUnit(unit)}
                              onMouseLeave={() => setHoveredUnit(null)}
                              className={`relative h-full rounded cursor-pointer transition-all duration-150 flex flex-col justify-center px-2.5 overflow-hidden ${
                                config.bg
                              } ${config.hoverBg} ${config.text} ${
                                isFiltered ? "opacity-25" : "opacity-100"
                              } ${selectedUnit?.space_id === unit.space_id ? "ring-2 ring-offset-2 ring-[#0D7B6C] z-10" : ""}`}
                            >
                              <div className="flex items-center justify-between font-bold text-[11px] leading-tight truncate">
                                <span className="truncate">{unit.space_name || unit.space_code}</span>
                                <span className="text-[10px] opacity-90">{Math.round(Number(unit.area_sqft ?? 0)).toLocaleString("en-IN")} sf</span>
                              </div>
                              <div className="text-[10px] opacity-95 truncate mt-0.5">
                                {unit.occupant_name || (unit.status === "vacant" ? "Vacant" : config.label)}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                ))}
                </div>
              )}
            </div>

            {/* Slide-out / Bottom Unit Demising Drawer */}
            {selectedUnit && (
              <div className="fixed inset-y-0 right-0 w-full sm:w-[460px] bg-white shadow-2xl z-50 p-6 border-l border-slate-200 overflow-y-auto animate-in slide-in-from-right duration-200">
                <div className="flex items-center justify-between pb-4 border-b border-slate-200">
                  <div className="flex items-center gap-2">
                    <span className={`px-2.5 py-1 text-xs font-bold rounded-md border ${getStatusConfig(selectedUnit.status).lightBg}`}>
                      {getStatusConfig(selectedUnit.status).label}
                    </span>
                    <h3 className="text-lg font-bold text-slate-900">{selectedUnit.space_name || selectedUnit.space_code}</h3>
                  </div>
                  <button
                    onClick={() => setSelectedUnit(null)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                  >
                    <X size={18} />
                  </button>
                </div>

                <div className="py-5 space-y-6">
                  {/* Space Specification */}
                  <div className="space-y-3">
                    <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Spatial Demising</h4>
                    <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-2.5 text-sm">
                      <div className="flex justify-between">
                        <span className="text-slate-500">Unit Name:</span>
                        <span className="font-semibold text-slate-900">{selectedUnit.space_name}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">Chargeable Area:</span>
                        <span className="font-bold text-slate-900">{Number(selectedUnit.area_sqft ?? 0).toLocaleString("en-IN")} sq ft</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">Carpet Area:</span>
                        <span className="font-medium text-slate-700">{Number(selectedUnit.carpet_sqft ?? 0).toLocaleString("en-IN")} sq ft</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">Building:</span>
                        <span className="font-medium text-slate-700">{data.building_name}</span>
                      </div>
                    </div>
                  </div>

                  {/* Occupant & Contract Terms */}
                  {selectedUnit.occupant_name ? (
                    <div className="space-y-3">
                      <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Contractual Commercials</h4>
                      <div className="bg-emerald-50/50 p-4 rounded-xl border border-emerald-200 space-y-2.5 text-sm">
                        <div className="flex justify-between">
                          <span className="text-slate-600">Occupant Entity:</span>
                          <span className="font-bold text-slate-900">{selectedUnit.occupant_name}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-600">Contract Reference:</span>
                          <span className="font-mono text-xs font-bold text-emerald-800 bg-white px-2 py-0.5 rounded border border-emerald-300">
                            {selectedUnit.contract_code}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-600">Current Base Rent:</span>
                          <span className="font-bold text-slate-900">₹{Number(selectedUnit.rate_psf ?? 0).toFixed(2)} psf / month</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-600">Monthly Contracted Run:</span>
                          <span className="font-bold text-[#0D7B6C]">₹{Number(selectedUnit.monthly_rent ?? 0).toLocaleString("en-IN")}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-600">Lease Expiry Date:</span>
                          <span className="font-semibold text-slate-900">{selectedUnit.expiry_date || "—"}</span>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 text-center space-y-2">
                      <Info className="mx-auto text-slate-400" size={24} />
                      <p className="text-sm font-semibold text-slate-700">Space is currently vacant</p>
                      <p className="text-xs text-slate-500">Available for leasing — enter contract rent terms when creating a new lease.</p>
                      <Link
                        href="/contracts/new"
                        className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#0D7B6C] text-white rounded-lg hover:bg-[#09574C]"
                      >
                        <PlusCircle size={14} /> Generate LOI / New Lease
                      </Link>
                    </div>
                  )}

                  {/* Actions */}
                  <div className="pt-4 border-t border-slate-200 flex gap-3">
                    {selectedUnit.contract_id && (
                      <a
                        href={`/contracts/${selectedUnit.contract_id}`}
                        className="flex-1 py-2.5 px-4 bg-[#0D7B6C] hover:bg-[#09574C] text-white text-xs font-bold rounded-xl text-center flex items-center justify-center gap-1.5 shadow-sm"
                      >
                        <FileText size={14} /> Open Lease Contract
                      </a>
                    )}
                    <button
                      onClick={() => setSelectedUnit(null)}
                      className="py-2.5 px-4 border border-slate-200 text-slate-700 text-xs font-bold rounded-xl hover:bg-slate-50"
                    >
                      Close
                    </button>
                  </div>
                </div>
              </div>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}
