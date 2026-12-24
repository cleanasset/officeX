"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import {
  Building2,
  Plus,
  Layers,
  Search,
  Filter,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  RefreshCw,
  Building,
  MapPin,
  Users,
  Coins,
  ChevronRight,
  Edit2,
  Eye,
  FileSpreadsheet,
  Trash2,
  RotateCcw,
} from "lucide-react";
import Sidebar from "@/components/Sidebar";
import Topbar from "@/components/Topbar";
import MobileBottomNav from "@/components/MobileBottomNav";
import PropertyHierarchyModal, {
  HierarchyTab,
} from "@/components/rent-roll/PropertyHierarchyModal";
import { useWizardDraftResume } from "@/lib/rent-roll/wizard-draft";
import PropertyDetailModal from "@/components/rent-roll/PropertyDetailModal";
import RentRollExcelImporterModal from "@/components/rent-roll/RentRollExcelImporterModal";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import { usePermission } from "@/lib/rent-roll/use-permission";

export default function SpaceAndBuildingRegistryPage() {
  const { role, homeDashboard } = usePermission();
  const isOwnerOrAdmin = role === "owner" || role === "org_admin" || role === "super_admin";
  const [properties, setProperties] = useState<any[]>([]);
  const [spaces, setSpaces] = useState<any[]>([]);
  const [registerRows, setRegisterRows] = useState<any[]>([]);
  const [tenants, setTenants] = useState<any[]>([]);
  const [selectedPropertyIdForHierarchy, setSelectedPropertyIdForHierarchy] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedBuilding, setSelectedBuilding] = useState("all");
  const [activeTab, setActiveTab] = useState<"properties" | "units" | "approvals">("properties");
  const [hierarchyModalOpen, setHierarchyModalOpen] = useState(false);
  const [hierarchyTab, setHierarchyTab] = useState<HierarchyTab>("property");

  // Restore wizard if page is refreshed in the middle of step 2, 3, etc.
  useWizardDraftResume(setHierarchyModalOpen, setHierarchyTab);
  const [selectedPropertyForDetail, setSelectedPropertyForDetail] = useState<any | null>(null);
  const [propertyDetailMode, setPropertyDetailMode] = useState<"view" | "edit">("view");
  const [excelImporterOpen, setExcelImporterOpen] = useState(false);
  const [selectedPropertyScope, setSelectedPropertyScope] = useState<string>("all");
  const [selectedPropertyScopeName, setSelectedPropertyScopeName] = useState<string>("All Properties");
  const [selectedPropertyIds, setSelectedPropertyIds] = useState<string[]>([]);
  const [selectedPendingIds, setSelectedPendingIds] = useState<string[]>([]);
  const [bulkActionLoading, setBulkActionLoading] = useState<boolean>(false);

  useEffect(() => {
    fetchRegistryData();

    if (typeof window !== "undefined") {
      const urlParams = new URLSearchParams(window.location.search);
      const tabParam = urlParams.get("tab");
      if (tabParam === "units" || tabParam === "spaces") {
        setActiveTab("units");
      } else if (tabParam === "approvals") {
        setActiveTab("approvals");
      } else if (tabParam === "properties") {
        setActiveTab("properties");
      }

      const savedScope = localStorage.getItem("officex_selected_property") || "all";
      const savedName = localStorage.getItem("officex_selected_property_name") || "All Properties";
      setSelectedPropertyScope(savedScope);
      setSelectedPropertyScopeName(savedName);

      const handlePropUpdate = (e: any) => {
        const pId = e.detail?.propertyId || "all";
        const pName = e.detail?.propertyName || "All Properties";
        setSelectedPropertyScope(pId);
        setSelectedPropertyScopeName(pName);
      };
      window.addEventListener("officex-property-change", handlePropUpdate);
      return () => window.removeEventListener("officex-property-change", handlePropUpdate);
    }
  }, []);

  const fetchRegistryData = async () => {
    try {
      setLoading(true);
      const authHeaders = getClientAuthHeaders();

      const [propsRes, spacesRes, regRes, tenantsRes] = await Promise.all([
        fetch("/api/rent-roll/properties", { headers: authHeaders }).catch(() => null),
        fetch("/api/spaces", { headers: authHeaders }).catch(() => null),
        fetch("/api/rent-roll/register?view=contracted", { headers: authHeaders }).catch(() => null),
        fetch("/api/rent-roll/tenants", { headers: authHeaders }).catch(() => null),
      ]);

      let loadedProps: any[] = [];
      if (propsRes && propsRes.ok) {
        const json = await propsRes.json();
        if (Array.isArray(json.data)) {
          loadedProps = json.data;
          setProperties(json.data);

          // Auto-heal stale selected property scope if property was deleted or doesn't exist
          if (typeof window !== "undefined") {
            const curScope = localStorage.getItem("officex_selected_property");
            if (curScope && curScope !== "all") {
              const exists = json.data.some(
                (p: any) =>
                  p.id === curScope ||
                  (p.property_name && p.property_name.toLowerCase().trim() === curScope.toLowerCase().trim())
              );
              if (!exists) {
                localStorage.setItem("officex_selected_property", "all");
                localStorage.setItem("officex_selected_property_name", "All Properties");
                setSelectedPropertyScope("all");
                setSelectedPropertyScopeName("All Properties");
              }
            }
          }
        }
      }

      let loadedRegRows: any[] = [];
      if (regRes && regRes.ok) {
        const json = await regRes.json();
        if (Array.isArray(json.rows)) {
          loadedRegRows = json.rows;
          setRegisterRows(json.rows);
        }
      }

      let loadedTenants: any[] = [];
      if (tenantsRes && tenantsRes.ok) {
        const json = await tenantsRes.json();
        if (Array.isArray(json.data)) {
          loadedTenants = json.data;
          setTenants(json.data);
        }
      }

      if (spacesRes && spacesRes.ok) {
        const json = await spacesRes.json();
        if (Array.isArray(json.data) && json.data.length > 0) {
          setSpaces(
            json.data.map((s: any) => {
              const matchedTenant = loadedTenants.find(
                (t: any) =>
                  t.space_id === s.id ||
                  (s.space_name && t.unit_number && t.unit_number.toLowerCase().trim() === s.space_name.toLowerCase().trim()) ||
                  (s.space_code && t.space_code && t.space_code.toLowerCase().trim() === s.space_code.toLowerCase().trim())
              );
              const matchedRow = loadedRegRows.find(
                (r: any) =>
                  r.space_id === s.id ||
                  (s.space_name && r.space_name?.toLowerCase().trim() === s.space_name.toLowerCase().trim()) ||
                  (s.space_code && r.space_code?.toLowerCase().trim() === s.space_code.toLowerCase().trim())
              );
              const occName =
                matchedTenant?.tenant_name ||
                matchedTenant?.occupant_name ||
                (matchedRow?.occupant_name &&
                  !matchedRow.occupant_name.includes("Vacant") &&
                  matchedRow.occupant_name !== "—"
                  ? matchedRow.occupant_name
                  : null);
              let parsedMeta: any = {};
              if (s.source_row_id) {
                try {
                  parsedMeta = typeof s.source_row_id === "string" ? JSON.parse(s.source_row_id) : s.source_row_id;
                } catch {}
              }
              const isSelfOccupied = Boolean(parsedMeta?.self_occupied || parsedMeta?.occupancy_mode === "occupied_self");
              const isOccupied = Boolean(occName) || isSelfOccupied || s.occupancy_status === "occupied" || (matchedTenant && matchedTenant.lease_status !== "Unassigned");
              const tenantPsf = matchedTenant?.base_rent_rate && Number(s.chargeable_area_sqft || s.area_sqft || 0) > 0
                ? Math.round(Number(matchedTenant.base_rent_rate) / Number(s.chargeable_area_sqft || s.area_sqft || 1))
                : 0;

              return {
                id: s.id,
                space_number: s.space_name || s.space_code,
                building_name: s.building_name || s.property_name || "Main Tower",
                floor_name: s.floor_name || (s.space_name?.toLowerCase().includes("ground") ? "Ground Floor" : s.space_name?.toLowerCase().includes("floor") ? s.space_name : null),
                floor_number: s.floor_name ? s.floor_name.replace(/floor\s*/i, "") : "1",
                chargeable_area: Number(s.chargeable_area_sqft || s.area_sqft || 0),
                status: isOccupied ? "occupied" : "available",
                is_self_occupied: isSelfOccupied,
                occupant_name: occName,
                contract_code: matchedTenant?.contract_code || matchedRow?.contract_code || null,
                standard_rate_psf: Number(matchedRow?.rate_per_sqft || tenantPsf || s.standard_rate_psf || s.rate_per_sqft || 0),
                workstations: s.workstations_count || parsedMeta?.workstations_count || null,
                fitout: s.fitout_condition || parsedMeta?.fitout_condition || null,
                space_type: s.space_type || "Office",
              };
            })
          );
        } else if (loadedProps.length > 0) {
          setSpaces(
            loadedProps.map((p: any) => ({
              id: p.id,
              space_number: `Unit ${p.property_code ? p.property_code.slice(-4) : "101"}`,
              building_name: p.property_name,
              floor_number: "1",
              chargeable_area: Number(p.total_leasable_area_sqft || 0),
              status: "available",
              occupant_name: null,
              contract_code: null,
              standard_rate_psf: Number(p.price_per_sqft || 0),
            }))
          );
        } else {
          setSpaces([]);
        }
      }
    } catch (e) {
      console.error(e);
      setProperties([]);
      setSpaces([]);
    } finally {
      setLoading(false);
    }
  };

  const handleToggleSpaceOccupancy = async (spaceId: string, currentStatus: string) => {
    const nextStatus = currentStatus === "occupied" || currentStatus === "leased" ? "vacant" : "occupied";
    try {
      const authHeaders = getClientAuthHeaders();
      const res = await fetch(`/api/spaces/${spaceId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({ occupancy_status: nextStatus }),
      });
      if (res.ok) {
        setSpaces((prev) =>
          prev.map((s) => (s.id === spaceId ? { ...s, status: nextStatus } : s))
        );
      }
    } catch { }
  };

  const handleOpenRegisterProperty = () => {
    // Check licensed portfolio quota
    const effectiveCap = Number(localStorage.getItem("officex_subscribed_sqft")) || 250000;
    const currentTotalSqft = properties
      .filter((p) => !p.is_pending_deletion)
      .reduce(
        (acc, p) => acc + Number(p.total_leasable_area_sqft || p.area_sqft || 0),
        0
      );
    if (currentTotalSqft >= effectiveCap) {
      if (
        confirm(
          `⛔ Portfolio Capacity Limit Reached:\n\nYou are managing ${currentTotalSqft.toLocaleString(
            "en-IN"
          )} Sq.Ft out of your ${effectiveCap.toLocaleString(
            "en-IN"
          )} Sq.Ft plan limit (100% capacity used).\n\nAdding more properties requires a plan expansion or additional square footage.\n\nClick OK to open the Plan Upgrades & Sq.Ft expansion console.`
        )
      ) {
        window.location.href = "/operate/subscription";
      }
      return;
    }
    setSelectedPropertyIdForHierarchy(undefined);
    setHierarchyTab("property");
    setHierarchyModalOpen(true);
  };

  const handleOpenAddTenantForProperty = (p: any) => {
    setSelectedPropertyIdForHierarchy(p.id);
    if (typeof window !== "undefined") {
      localStorage.setItem("officex_selected_property", p.id);
      localStorage.setItem("officex_selected_property_name", p.property_name);
      localStorage.setItem("officex_active_property", p.property_name);
    }
    setHierarchyTab("tenant");
    setHierarchyModalOpen(true);
  };

  const handleDeleteProperty = async (propertyId: string, propertyName: string) => {
    if (
      !confirm(
        `Commercial Property Removal:\n\nAre you sure you want to request deletion for "${propertyName}"?\n\n• The property will be moved to the "Pending Deletions & Approvals" tab for Admin governance review.\n• It will NOT be deleted permanently until an Admin approves it.\n\n⚠️ IMPORTANT CAPACITY NOTICE:\nDeleting this property will NOT restore or refund your licensed Sq.Ft quota. Once utilized, licensed area remains consumed under your current subscription.`
      )
    ) {
      return;
    }
    try {
      setLoading(true);
      const authHeaders = getClientAuthHeaders();
      const res = await fetch(`/api/rent-roll/properties/${propertyId}`, {
        method: "DELETE",
        headers: authHeaders,
      });
      const d = await res.json().catch(() => ({}));
      if (res.ok) {
        alert(`✓ Deletion Request Submitted:\n\nProperty "${propertyName}" has been moved to "Pending Deletions & Approvals" tab for Admin review.`);
        setActiveTab("approvals");
        await fetchRegistryData();
      } else {
        alert(d.message || d.error || "Failed to process property deletion request");
      }
    } catch {
      alert("Network error requesting property deletion");
    } finally {
      setLoading(false);
    }
  };

  const handleBulkRequestDeletion = async () => {
    if (selectedPropertyIds.length === 0) return;
    const selectedCount = selectedPropertyIds.length;
    if (
      !confirm(
        `BULK PROPERTY REMOVAL:\n\nAre you sure you want to request deletion for all ${selectedCount} selected properties?\n\n• The properties will be moved to the "Pending Deletions & Approvals" tab for Admin governance review.\n• They will NOT be deleted permanently until an Admin approves them.\n\n⚠️ IMPORTANT CAPACITY NOTICE:\nDeleting properties will not refund your licensed Sq.Ft quota.`
      )
    ) {
      return;
    }
    try {
      setBulkActionLoading(true);
      const authHeaders = getClientAuthHeaders();
      const res = await fetch("/api/rent-roll/properties", {
        method: "DELETE",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({ ids: selectedPropertyIds, action: "request_deletion" }),
      });
      const d = await res.json().catch(() => ({}));
      if (res.ok && d.success) {
        alert(`✓ Bulk Deletion Request Submitted:\n\n${d.count || selectedCount} properties have been moved to the "Pending Deletions & Approvals" tab for Admin review.`);
        setSelectedPropertyIds([]);
        setActiveTab("approvals");
        await fetchRegistryData();
      } else {
        alert(d.message || d.error || "Failed to submit bulk deletion request");
      }
    } catch {
      alert("Network error processing bulk property deletion");
    } finally {
      setBulkActionLoading(false);
    }
  };

  const handleBulkCancelPending = async () => {
    if (selectedPendingIds.length === 0) return;
    const selectedCount = selectedPendingIds.length;
    if (
      !confirm(
        `Are you sure you want to cancel deletion requests for ${selectedCount} selected properties?\n\nThey will be restored to your active registered properties list.`
      )
    ) {
      return;
    }
    try {
      setBulkActionLoading(true);
      const authHeaders = getClientAuthHeaders();
      const res = await fetch("/api/rent-roll/properties", {
        method: "DELETE",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({ ids: selectedPendingIds, action: "cancel" }),
      });
      const d = await res.json().catch(() => ({}));
      if (res.ok && d.success) {
        alert(`✓ Successfully restored ${d.count || selectedCount} properties to active registered list.`);
        setSelectedPendingIds([]);
        setActiveTab("properties");
        await fetchRegistryData();
      } else {
        alert(d.message || d.error || "Failed to cancel deletion requests");
      }
    } catch {
      alert("Network error cancelling deletion requests");
    } finally {
      setBulkActionLoading(false);
    }
  };

  const handleBulkPurgePending = async () => {
    if (selectedPendingIds.length === 0) return;
    const selectedCount = selectedPendingIds.length;
    if (
      !confirm(
        `PERMANENT PURGE CONFIRMATION:\n\nAre you sure you want to permanently delete all ${selectedCount} selected properties?\n\n• Demarcated spaces will be purged.\n• Associated contracts will be terminated.\n• This action CANNOT be undone.`
      )
    ) {
      return;
    }
    try {
      setBulkActionLoading(true);
      const authHeaders = getClientAuthHeaders();
      const res = await fetch("/api/rent-roll/properties", {
        method: "DELETE",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({ ids: selectedPendingIds, action: "approve_permanent" }),
      });
      const d = await res.json().catch(() => ({}));
      if (res.ok && d.success) {
        alert(`✓ Permanently purged ${d.count || selectedCount} properties from database.`);
        setSelectedPendingIds([]);
        await fetchRegistryData();
      } else {
        alert(d.message || d.error || "Failed to purge properties");
      }
    } catch {
      alert("Network error purging properties");
    } finally {
      setBulkActionLoading(false);
    }
  };

  const handleApprovePermanentDelete = async (propertyId: string, propertyName: string) => {
    if (
      !confirm(
        `PERMANENT PURGE CONFIRMATION:\n\nAre you sure you want to permanently delete "${propertyName}"?\n\nThis will permanently purge this property, its demarcated spaces, and terminate any associated contracts. This action CANNOT be undone.`
      )
    ) {
      return;
    }
    try {
      setLoading(true);
      const authHeaders = getClientAuthHeaders();
      const res = await fetch(`/api/rent-roll/properties/${propertyId}?action=approve_permanent`, {
        method: "DELETE",
        headers: authHeaders,
      });
      const d = await res.json().catch(() => ({}));
      if (res.ok) {
        alert(`Property "${propertyName}" has been permanently purged from master database.`);
        if (typeof window !== "undefined") {
          const activeProp = localStorage.getItem("officex_active_property");
          if (activeProp === propertyName || activeProp === propertyId) {
            localStorage.removeItem("officex_active_property");
          }
        }
        await fetchRegistryData();
      } else {
        alert(d.message || d.error || "Failed to permanently purge property");
      }
    } catch {
      alert("Network error permanently purging property");
    } finally {
      setLoading(false);
    }
  };

  const handleCancelDeletionRequest = async (propertyId: string) => {
    try {
      setLoading(true);
      const authHeaders = getClientAuthHeaders();
      const res = await fetch(`/api/rent-roll/properties/${propertyId}?action=cancel`, {
        method: "DELETE",
        headers: authHeaders,
      });
      const d = await res.json().catch(() => ({}));
      if (res.ok) {
        alert("Deletion request cancelled successfully. Property restored to active registered list.");
        await fetchRegistryData();
      } else {
        alert(d.message || d.error || "Failed to cancel deletion request");
      }
    } catch {
      alert("Network error cancelling deletion request");
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteSpace = async (spaceId: string, spaceNumber: string) => {
    if (!confirm(`Are you sure you want to permanently delete unit "${spaceNumber}"?\n\nThis will remove it from the space registry and rent roll.`)) {
      return;
    }
    try {
      const authHeaders = getClientAuthHeaders();
      const res = await fetch(`/api/spaces/${spaceId}`, {
        method: "DELETE",
        headers: authHeaders,
      });
      if (res.ok) {
        setSpaces((prev) => prev.filter((s) => s.id !== spaceId));
        await fetchRegistryData();
      } else {
        const d = await res.json().catch(() => ({}));
        alert(d.message || "Failed to delete unit");
      }
    } catch {
      alert("Network error deleting unit");
    }
  };

  const registeredProperties = properties.filter((p) => !p.is_pending_deletion);
  const pendingDeletionProperties = properties.filter((p) => Boolean(p.is_pending_deletion));

  const filteredProperties = registeredProperties.filter((p) => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return true;
    return (
      (p.property_name && p.property_name.toLowerCase().includes(q)) ||
      (p.city && p.city.toLowerCase().includes(q)) ||
      (p.property_code && p.property_code.toLowerCase().includes(q))
    );
  });

  const filteredPendingProperties = pendingDeletionProperties.filter((p) => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return true;
    return (
      (p.property_name && p.property_name.toLowerCase().includes(q)) ||
      (p.city && p.city.toLowerCase().includes(q)) ||
      (p.property_code && p.property_code.toLowerCase().includes(q))
    );
  });

  const filteredSpaces = spaces.filter((s) => {
    const q = searchQuery.toLowerCase().trim();
    const matchSearch =
      !q ||
      (s.space_number && s.space_number.toLowerCase().includes(q)) ||
      (s.space_name && s.space_name.toLowerCase().includes(q)) ||
      (s.building_name && s.building_name.toLowerCase().includes(q)) ||
      (s.property_name && s.property_name.toLowerCase().includes(q));
    const matchBuilding =
      selectedBuilding === "all" || s.building_name === selectedBuilding || s.property_name === selectedBuilding;

    return matchSearch && matchBuilding;
  });

  return (
    <div className="flex min-h-screen bg-slate-50 w-full max-w-full overflow-x-hidden font-sans text-slate-900">
      <Sidebar />

      <div className="flex-1 min-w-0 pl-0 md:pl-[260px] flex flex-col max-w-full overflow-x-hidden">
        <Topbar />

        <main className="flex-1 mt-[60px] p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto space-y-6">
          {/* Breadcrumb & Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 uppercase tracking-wider">
                <Link href={homeDashboard} className="hover:text-slate-800">
                  {isOwnerOrAdmin ? "Portfolio" : "Workspace"}
                </Link>
                <span>/</span>
                <span className="text-[#0F8B7D] font-bold">Property &amp; Space Registry</span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight mt-1">
                Property &amp; Space Registry
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                Master database of registered commercial properties, towers, floors, and demarcated units.
              </p>
            </div>

            <div className="flex items-center gap-3">
              <button
                onClick={fetchRegistryData}
                className="p-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 transition cursor-pointer"
                title="Refresh Registry"
              >
                <RefreshCw size={15} className={loading ? "animate-spin text-teal-600" : ""} />
              </button>
              {isOwnerOrAdmin && (
                <>
                  <button
                    onClick={() => setExcelImporterOpen(true)}
                    className="px-3.5 py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-semibold shadow-2xs transition flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                    <span>Upload in Bulk</span>
                  </button>
                  <button
                    onClick={handleOpenRegisterProperty}
                    className="px-4 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7064] text-white text-xs font-bold shadow-md shadow-teal-700/20 flex items-center gap-2 transition cursor-pointer"
                  >
                    <Plus size={16} />
                    <span>Register Property</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Tab Navigation: Properties vs Demarcated Units vs Pending Approvals */}
          <div className="flex items-center gap-3 border-b border-slate-200">
            <button
              onClick={() => setActiveTab("properties")}
              className={`pb-3 px-2 text-xs sm:text-sm font-black flex items-center gap-2 border-b-2 transition cursor-pointer ${activeTab === "properties"
                ? "border-[#0F8B7D] text-[#0F8B7D]"
                : "border-transparent text-slate-500 hover:text-slate-800"
                }`}
            >
              <Building2 size={16} />
              <span>Registered Properties ({registeredProperties.length})</span>
            </button>
            <button
              onClick={() => setActiveTab("units")}
              className={`pb-3 px-2 text-xs sm:text-sm font-black flex items-center gap-2 border-b-2 transition cursor-pointer ${activeTab === "units"
                ? "border-[#0F8B7D] text-[#0F8B7D]"
                : "border-transparent text-slate-500 hover:text-slate-800"
                }`}
            >
              <Layers size={16} />
              <span>Demarcated Units &amp; Spaces ({spaces.length})</span>
            </button>
            {isOwnerOrAdmin && (
              <button
                onClick={() => setActiveTab("approvals")}
                className={`pb-3 px-2 text-xs sm:text-sm font-black flex items-center gap-2 border-b-2 transition cursor-pointer ${activeTab === "approvals"
                  ? "border-amber-500 text-amber-700"
                  : "border-transparent text-slate-500 hover:text-slate-800"
                  }`}
              >
                <AlertTriangle size={16} className={pendingDeletionProperties.length > 0 ? "text-amber-500" : ""} />
                <span>Pending Deletions &amp; Approvals</span>
                {pendingDeletionProperties.length > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                    {pendingDeletionProperties.length}
                  </span>
                )}
              </button>
            )}
          </div>

          {/* Search & Filter Bar */}
          <div className="bg-white p-3 sm:p-4 rounded-2xl border border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3 shadow-2xs">
            <div className="relative w-full sm:w-80">
              <Search size={15} className="absolute left-3.5 top-3 text-slate-400" />
              <input
                type="text"
                placeholder={
                  activeTab === "properties"
                    ? "Search property name, city, code..."
                    : activeTab === "units"
                      ? "Search unit number, wing, or tower..."
                      : "Search pending properties..."
                }
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:border-teal-600"
              />
            </div>
            <div className="flex items-center gap-2 w-full sm:w-auto justify-end text-xs">
              <span className="text-slate-500 font-semibold hidden sm:inline">Showing:</span>
              <span className="font-black text-slate-900 bg-slate-100 px-2.5 py-1 rounded-lg">
                {activeTab === "properties"
                  ? `${filteredProperties.length} Properties`
                  : activeTab === "units"
                    ? `${filteredSpaces.length} Units Demarcated`
                    : `${filteredPendingProperties.length} Pending Approval`}
              </span>
            </div>
          </div>

          {/* TAB 1: REGISTERED PROPERTIES */}
          {activeTab === "properties" && (
            <div className="bg-white rounded-3xl border border-slate-200/90 overflow-hidden shadow-2xs">
              {loading ? (
                <div className="p-12 text-center text-slate-400 text-xs font-bold flex flex-col items-center gap-2">
                  <RefreshCw size={24} className="animate-spin text-teal-600" />
                  <span>Loading property registry records...</span>
                </div>
              ) : filteredProperties.length === 0 ? (
                registeredProperties.length > 0 ? (
                  <div className="p-12 text-center max-w-md mx-auto space-y-3">
                    <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
                      <Search size={22} />
                    </div>
                    <h4 className="text-sm font-black text-slate-900">
                      No properties match &quot;{searchQuery}&quot;
                    </h4>
                    <p className="text-xs text-slate-500">
                      Try clearing your search query to view all {registeredProperties.length} registered properties.
                    </p>
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      className="px-4 py-2 rounded-xl bg-teal-50 text-[#0F8B7D] font-bold text-xs hover:bg-teal-100 transition cursor-pointer"
                    >
                      Clear Search
                    </button>
                  </div>
                ) : (
                  <div className="p-12 sm:p-16 text-center max-w-md mx-auto">
                    <div className="w-14 h-14 rounded-2xl bg-teal-50 text-teal-600 flex items-center justify-center mx-auto mb-4">
                      <Building2 size={28} />
                    </div>
                    <h4 className="text-base font-black text-slate-900">No properties registered yet</h4>
                    <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                      {isOwnerOrAdmin
                        ? "Register your property or business park to manage leases, rent rolls, and tenant allocations."
                        : "Delegated commercial assets assigned to your account will appear here."}
                    </p>
                    {isOwnerOrAdmin && (
                      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                        <button
                          onClick={() => setExcelImporterOpen(true)}
                          className="px-4 py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-bold transition flex items-center gap-2 shadow-2xs cursor-pointer"
                        >
                          <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                          <span>Upload via Excel Sheet</span>
                        </button>
                        <button
                          onClick={handleOpenRegisterProperty}
                          className="px-5 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7064] text-white text-xs font-bold transition flex items-center gap-2 shadow-md shadow-teal-700/20 cursor-pointer"
                        >
                          <Plus size={15} />
                          <span>Register Property Now</span>
                        </button>
                      </div>
                    )}
                  </div>
                )
              ) : (() => {
                const allPropertiesSelected = filteredProperties.length > 0 && filteredProperties.every((p) => selectedPropertyIds.includes(p.id));

                const toggleSelectAllProperties = () => {
                  if (allPropertiesSelected) {
                    setSelectedPropertyIds([]);
                  } else {
                    setSelectedPropertyIds(filteredProperties.map((p) => p.id));
                  }
                };

                const toggleSelectProperty = (id: string) => {
                  if (selectedPropertyIds.includes(id)) {
                    setSelectedPropertyIds(selectedPropertyIds.filter((item) => item !== id));
                  } else {
                    setSelectedPropertyIds([...selectedPropertyIds, id]);
                  }
                };

                return (
                  <div>
                    {/* Bulk Selection Bar */}
                    {selectedPropertyIds.length > 0 && (
                      <div className="p-3.5 bg-gradient-to-r from-teal-950 via-slate-900 to-slate-950 text-white flex flex-wrap items-center justify-between gap-3 border-b border-teal-500/30">
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-xl bg-teal-500/20 border border-teal-400/40 text-teal-300 flex items-center justify-center font-bold text-xs shrink-0">
                            {selectedPropertyIds.length}
                          </div>
                          <div>
                            <div className="text-xs font-bold text-white flex items-center gap-2">
                              <span>{selectedPropertyIds.length} of {filteredProperties.length} Properties Selected</span>
                            </div>
                            <p className="text-[11px] text-slate-300">
                              Bulk operations apply across your selected commercial properties
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          {selectedPropertyIds.length < filteredProperties.length && (
                            <button
                              type="button"
                              onClick={() => setSelectedPropertyIds(filteredProperties.map((p) => p.id))}
                              className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold transition cursor-pointer"
                            >
                              Select All ({filteredProperties.length})
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setSelectedPropertyIds([])}
                            className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 text-xs font-semibold transition cursor-pointer"
                          >
                            Deselect All
                          </button>
                          <button
                            type="button"
                            disabled={bulkActionLoading}
                            onClick={handleBulkRequestDeletion}
                            className="px-4 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition flex items-center gap-1.5 shadow-md shadow-rose-900/40 cursor-pointer disabled:opacity-50"
                          >
                            <Trash2 size={13} />
                            <span>Request Deletion for Selected ({selectedPropertyIds.length})</span>
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-50/80 border-b border-slate-100 text-[10px] font-black text-slate-400 uppercase tracking-wider">
                            <th className="py-3 px-4 w-10 text-center">
                              <input
                                type="checkbox"
                                checked={allPropertiesSelected}
                                onChange={toggleSelectAllProperties}
                                className="w-4 h-4 rounded text-teal-600 accent-teal-600 border-slate-300 cursor-pointer focus:ring-0"
                                title="Select or deselect all visible properties"
                              />
                            </th>
                            <th className="py-3 px-4 whitespace-nowrap">Property Name</th>
                            <th className="py-3 px-4 whitespace-nowrap">Code</th>
                            <th className="py-3 px-4 whitespace-nowrap">Location</th>
                            <th className="py-3 px-4 whitespace-nowrap">Leasable Area</th>
                            <th className="py-3 px-4 whitespace-nowrap">Base Rate PSF</th>
                            <th className="py-3 px-4 whitespace-nowrap">Occupancy &amp; Tenants</th>
                            <th className="py-3 px-4 whitespace-nowrap">Status</th>
                            <th className="py-3 px-4 text-right whitespace-nowrap">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {filteredProperties.map((p) => {
                            const isSelected = selectedPropertyIds.includes(p.id);
                            const propRegRows = registerRows.filter(
                          (r) =>
                            r.property_id === p.id ||
                            (r.property_name && r.property_name.toLowerCase().trim() === p.property_name.toLowerCase().trim())
                        );
                        const propSpaces = spaces.filter(
                          (s) =>
                            s.property_id === p.id ||
                            (s.building_name && s.building_name.toLowerCase().includes(p.property_name.toLowerCase().trim()))
                        );
                        const propTenants = tenants.filter(
                          (t) =>
                            t.property_id === p.id ||
                            (t.property_name && t.property_name.toLowerCase().trim() === p.property_name.toLowerCase().trim()) ||
                            (t.property_name && p.property_name && (
                              t.property_name.toLowerCase().includes(p.property_name.toLowerCase().trim()) ||
                              p.property_name.toLowerCase().includes(t.property_name.toLowerCase().trim())
                            ))
                        );

                        // STRICT RULE: Only show tenant names and compute leased sq.ft if an active/executed contract exists!
                        const activeContracts = propRegRows.filter(
                          (r) =>
                            Boolean(r.contract_id) &&
                            r.occupant_name &&
                            !r.occupant_name.includes("Vacant") &&
                            r.occupant_name !== "—"
                        );

                        const contractedTenants = propTenants.filter(
                          (t) =>
                            Boolean(t.contract_id) &&
                            t.lease_status !== "Unassigned" &&
                            String(t.lease_status || "").toLowerCase() !== "pending"
                        );

                        const rawOccupants = [
                          ...activeContracts.map((r) => r.occupant_name),
                          ...contractedTenants.map((t) => t.tenant_name || t.occupant_name || t.trade_name),
                        ].filter((name) => name && !name.includes("Vacant") && name !== "—");

                        const uniqueOccupants = Array.from(new Set(rawOccupants));
                        const hasPendingLease = !uniqueOccupants.length && propTenants.some(
                          (t) =>
                            String(t.lease_status || "").toLowerCase().includes("pending") ||
                            String(t.status || "").toLowerCase().includes("pending")
                        );

                        const occupiedSqft = uniqueOccupants.length > 0
                          ? (
                            activeContracts.reduce((sum, r) => sum + (Number(r.area_sqft) || 0), 0) ||
                            contractedTenants.reduce((sum, t) => sum + (Number(t.area_sqft) || 0), 0)
                          )
                          : 0;

                        const totalPropArea =
                          Number(p.total_leasable_area_sqft) ||
                          propSpaces.reduce((sum, s) => sum + (Number(s.chargeable_area) || 0), 0) ||
                          0;
                        const occupancyPct = totalPropArea > 0 && uniqueOccupants.length > 0
                          ? Math.min(100, Math.round((occupiedSqft / totalPropArea) * 100))
                          : 0;
                        const isFullyLeased = uniqueOccupants.length > 0 && occupancyPct >= 99;

                        // Effective Base Rate PSF (only from contracted leases)
                        const tenantWithRate = contractedTenants.find((t) => Number(t.base_rent_rate) > 0);
                        const effectivePsf =
                          uniqueOccupants.length > 0
                            ? (Number(p.price_per_sqft) > 0
                                ? Number(p.price_per_sqft)
                                : tenantWithRate && Number(tenantWithRate.area_sqft) > 0
                                  ? Math.round(Number(tenantWithRate.base_rent_rate) / Number(tenantWithRate.area_sqft))
                                  : activeContracts.find((r) => Number(r.current_rate_per_sqft) > 0)?.current_rate_per_sqft ||
                                  null)
                            : (Number(p.price_per_sqft) > 0 ? Number(p.price_per_sqft) : null);

                        return (
                          <tr
                            key={p.id}
                            onClick={() => {
                              setSelectedPropertyForDetail(p);
                              setPropertyDetailMode("view");
                            }}
                            className={`transition cursor-pointer group ${isSelected ? "bg-teal-50/70" : "hover:bg-teal-50/40"}`}
                          >
                            <td className="py-3.5 px-4 text-center" onClick={(e) => e.stopPropagation()}>
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => toggleSelectProperty(p.id)}
                                className="w-4 h-4 rounded text-teal-600 accent-teal-600 border-slate-300 cursor-pointer focus:ring-0"
                              />
                            </td>
                            <td className="py-3.5 px-4 font-black text-slate-900">
                              <div className="flex items-center gap-2">
                                <div className="w-7 h-7 rounded-lg bg-teal-100 text-teal-800 flex items-center justify-center font-bold text-xs shrink-0 group-hover:bg-[#0F8B7D] group-hover:text-white transition">
                                  <Building size={14} />
                                </div>
                                <div>
                                  <span className="group-hover:text-[#0F8B7D] transition">{p.property_name}</span>
                                  <div className="text-[10px] text-slate-400 font-normal">
                                    {p.property_type ? p.property_type.toUpperCase() : "COMMERCIAL"}
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td className="py-3.5 px-4 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                              {p.property_code || "—"}
                            </td>
                            <td className="py-3.5 px-4 text-slate-700 font-semibold whitespace-nowrap">
                              <div className="flex items-center gap-1 text-slate-600">
                                <MapPin size={12} className="text-teal-600 shrink-0" />
                                <span>{p.city ? `${p.city}${p.state ? `, ${p.state}` : ""}` : "India"}</span>
                              </div>
                            </td>
                            <td className="py-3.5 px-4 font-black text-slate-900 whitespace-nowrap">
                              {Number(p.total_leasable_area_sqft || 0).toLocaleString("en-IN")} sq.ft
                            </td>
                            <td className="py-3.5 px-4 font-mono font-bold text-slate-800 whitespace-nowrap">
                              {effectivePsf ? `₹${Number(effectivePsf).toLocaleString("en-IN")}/sqft` : "—"}
                            </td>
                            <td className="py-3.5 px-4 min-w-[200px]">
                              {uniqueOccupants.length > 0 ? (
                                <div className="flex flex-col gap-0.5">
                                  <div className="flex items-center gap-1.5 font-bold text-teal-900">
                                    <Users size={12} className="text-[#0F8B7D] shrink-0" />
                                    <span>{uniqueOccupants.join(", ")}</span>
                                  </div>
                                  <span className={`text-[10px] font-medium ${hasPendingLease ? "text-amber-700 font-bold" : "text-slate-500"}`}>
                                    {hasPendingLease
                                      ? "Lease Pending Acceptance"
                                      : occupiedSqft > 0
                                        ? `${occupiedSqft.toLocaleString("en-IN")} sq.ft leased`
                                        : "Contract active"}
                                  </span>
                                </div>
                              ) : (
                                <span className="text-slate-400 italic text-[11px]">— Vacant Asset</span>
                              )}
                            </td>
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              {isFullyLeased ? (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300 uppercase tracking-wider">
                                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
                                  100% Leased
                                </span>
                              ) : occupancyPct > 0 ? (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-blue-100 text-blue-800 border border-blue-300 uppercase tracking-wider">
                                  <span className="w-1.5 h-1.5 rounded-full bg-blue-600" />
                                  {occupancyPct}% Leased
                                </span>
                              ) : uniqueOccupants.length > 0 || hasPendingLease ? (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-amber-100 text-amber-800 border border-amber-300 uppercase tracking-wider">
                                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                                  LEASE PENDING
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-slate-100 text-slate-700 border border-slate-200 uppercase tracking-wider">
                                  <span className="w-1.5 h-1.5 rounded-full bg-slate-400" />
                                  Vacant Asset
                                </span>
                              )}
                            </td>
                            <td className="py-3.5 px-4 text-right whitespace-nowrap">
                              <div className="flex items-center justify-end gap-1.5 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                                <button
                                  onClick={() => {
                                    setSelectedPropertyForDetail(p);
                                    setPropertyDetailMode("view");
                                  }}
                                  className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition flex items-center gap-1 cursor-pointer whitespace-nowrap"
                                  title="View Full Property Details"
                                >
                                  <Eye size={13} />
                                  <span>Details</span>
                                </button>
                                <button
                                  onClick={() => {
                                    setSelectedPropertyForDetail(p);
                                    setPropertyDetailMode("edit");
                                  }}
                                  className="px-2.5 py-1.5 rounded-xl bg-teal-50 hover:bg-teal-100 text-[#0F8B7D] border border-teal-200/80 text-xs font-bold transition flex items-center gap-1 cursor-pointer whitespace-nowrap"
                                  title="Edit Property (Delete option inside)"
                                >
                                  <Edit2 size={13} />
                                  <span>Edit</span>
                                </button>

                                {!isFullyLeased && (
                                  <button
                                    onClick={() => handleOpenAddTenantForProperty(p)}
                                    className="px-2.5 py-1.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7064] text-white text-xs font-bold transition flex items-center gap-1 cursor-pointer whitespace-nowrap shadow-2xs"
                                    title="Onboard Tenant & Commercial Lease for this Property"
                                  >
                                    <Plus size={13} />
                                    <span>Add Lease</span>
                                  </button>
                                )}

                                <Link
                                  href={isOwnerOrAdmin ? `/properties/rent-roll?property=${encodeURIComponent(p.id)}` : "/contracts"}
                                  className="text-[#0F8B7D] font-bold text-xs hover:underline flex items-center gap-0.5 ml-1 whitespace-nowrap"
                                  title={isOwnerOrAdmin ? "Open Rent Roll" : "Open Active Leases"}
                                >
                                  <span>{isOwnerOrAdmin ? "Rent Roll" : "Leases"}</span>
                                  <ChevronRight size={13} className="shrink-0" />
                                </Link>

                                {isOwnerOrAdmin && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleDeleteProperty(p.id, p.property_name);
                                    }}
                                    className="p-1.5 rounded-xl border border-transparent hover:border-rose-200 text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
                                    title="Request Deletion for this property"
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()}
            </div>
          )}

          {/* TAB 2: DEMARCATED UNITS & SPACES */}
          {activeTab === "units" && (
            <div className="bg-white rounded-3xl border border-slate-200/90 overflow-hidden shadow-2xs">
              {loading ? (
                <div className="p-12 text-center text-slate-400 text-xs font-bold flex flex-col items-center gap-2">
                  <RefreshCw size={24} className="animate-spin text-teal-600" />
                  <span>Loading space registry records...</span>
                </div>
              ) : filteredSpaces.length === 0 ? (
                <div className="p-12 sm:p-16 text-center max-w-md mx-auto">
                  <div className="w-14 h-14 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-4">
                    <Layers size={28} />
                  </div>
                  <h4 className="text-base font-black text-slate-900">No units demarcated yet</h4>
                  <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                    You haven&apos;t demarcated any individual office floors or spaces yet. Demarcate units to allocate to tenants.
                  </p>
                  <div className="mt-6 flex items-center justify-center gap-3">
                    <button
                      onClick={() => {
                        setHierarchyTab("space");
                        setHierarchyModalOpen(true);
                      }}
                      className="px-5 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7064] text-white text-xs font-bold transition flex items-center gap-2 shadow-md shadow-teal-700/20 cursor-pointer"
                    >
                      <Plus size={15} />
                      <span>Demarcate Unit Now</span>
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {isOwnerOrAdmin && (
                    <div className="px-4 py-3 border-b border-slate-100 bg-slate-50/40 flex items-center justify-between gap-3">
                      <span className="text-[11px] font-semibold text-slate-500">
                        Showing <strong className="text-slate-800">{filteredSpaces.length}</strong> demarcated unit{filteredSpaces.length === 1 ? "" : "s"}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedPropertyIdForHierarchy(undefined);
                          setHierarchyTab("space");
                          setHierarchyModalOpen(true);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-[#0F8B7D] hover:bg-[#0c7064] text-white text-[11px] font-bold transition flex items-center gap-1.5 cursor-pointer"
                      >
                        <Plus size={13} />
                        <span>Demarcate Unit</span>
                      </button>
                    </div>
                  )}
                  <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50/80 border-b border-slate-100 text-[10px] font-black text-slate-400 uppercase tracking-wider">
                        <th className="py-3 px-4">Space # / Unit</th>
                        <th className="py-3 px-4">Tower / Property</th>
                        <th className="py-3 px-4">Floor</th>
                        <th className="py-3 px-4">Chargeable Sq.Ft</th>
                        <th className="py-3 px-4">Base Rate PSF</th>
                        <th className="py-3 px-4">Occupant / Lessee</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredSpaces.map((space) => (
                        <tr key={space.id} className="hover:bg-teal-50/30 transition">
                          <td className="py-3.5 px-4 font-black text-slate-900">
                            <div>
                              <span>{space.space_number}</span>
                              <div className="text-[10px] text-slate-400 font-medium flex items-center gap-1.5 mt-0.5">
                                <span className="uppercase">{space.space_type || "Office"}</span>
                                {space.workstations && (
                                  <>
                                    <span>•</span>
                                    <span>{space.workstations} Desks</span>
                                  </>
                                )}
                                {space.fitout && (
                                  <>
                                    <span>•</span>
                                    <span>{space.fitout}</span>
                                  </>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="py-3.5 px-4 text-slate-700 font-semibold">
                            {space.building_name || "Main Tower"}
                          </td>
                          <td className="py-3.5 px-4 text-slate-600 font-medium">
                            {space.floor_name || (space.floor_number === 0 || space.floor_number === "0" ? "Ground Floor" : `Floor ${space.floor_number || 1}`)}
                          </td>
                          <td className="py-3.5 px-4 font-black text-slate-900">
                            {parseFloat(space.chargeable_area || 0).toLocaleString("en-IN")} sq.ft
                          </td>
                          <td className="py-3.5 px-4 font-mono font-bold text-slate-800">
                            {space.standard_rate_psf > 0 ? `₹${space.standard_rate_psf}/sqft` : "—"}
                          </td>
                          <td className="py-3.5 px-4 font-bold text-slate-800">
                            {space.occupant_name ? (
                              <div className="flex items-center gap-1.5 text-teal-800">
                                <Building size={12} className="text-[#0F8B7D] shrink-0" />
                                <span>{space.occupant_name}</span>
                              </div>
                            ) : space.is_self_occupied ? (
                              <span className="text-amber-700 font-semibold">Self-Occupied / Offline</span>
                            ) : (
                              <span className="text-slate-400 font-normal italic">— (Vacant)</span>
                            )}
                          </td>
                          <td className="py-3.5 px-4">
                            <button
                              type="button"
                              onClick={() => handleToggleSpaceOccupancy(space.id, space.status)}
                              title="Click to toggle Vacant / Occupied"
                              className={`px-2.5 py-1 rounded-lg text-[10px] font-black border transition cursor-pointer flex items-center gap-1.5 shadow-2xs ${
                                space.is_self_occupied && !space.occupant_name
                                  ? "bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100"
                                  : space.status === "occupied" || space.status === "leased"
                                  ? "bg-blue-50 text-blue-800 border-blue-300 hover:bg-blue-100"
                                  : "bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100"
                              }`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  space.is_self_occupied && !space.occupant_name
                                    ? "bg-amber-500"
                                    : space.status === "occupied" || space.status === "leased"
                                    ? "bg-blue-600"
                                    : "bg-emerald-600"
                                }`}
                              />
                              <span>
                                {space.is_self_occupied && !space.occupant_name
                                  ? "Self-Occupied / Offline"
                                  : space.status === "occupied" || space.status === "leased"
                                  ? space.occupant_name ? `Occupied (${space.occupant_name})` : "Occupied (Tenant)"
                                  : "Vacant (Available)"}
                              </span>
                            </button>
                          </td>
                          <td className="py-3.5 px-4 text-right">
                            <div className="flex items-center justify-end gap-2">
                              <Link
                                href={isOwnerOrAdmin ? "/properties/rent-roll" : "/contracts"}
                                className="text-[#0F8B7D] font-bold text-xs hover:underline flex items-center gap-0.5"
                              >
                                <span>{isOwnerOrAdmin ? "Rent Roll" : "Leases"}</span>
                                <ChevronRight size={13} />
                              </Link>
                              <button
                                type="button"
                                disabled={Boolean(space.contract_code || space.occupant_name)}
                                onClick={() => handleDeleteSpace(space.id, space.space_number)}
                                className={`p-1 rounded-md transition ${
                                  space.contract_code || space.occupant_name
                                    ? "text-slate-300 cursor-not-allowed"
                                    : "text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                                }`}
                                title={
                                  space.contract_code || space.occupant_name
                                    ? `Protected: Active lease (${space.contract_code || space.occupant_name}). Terminate lease before deleting.`
                                    : "Delete unit from space registry"
                                }
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                </>
              )}
            </div>
          )}

          {/* TAB 3: PENDING DELETIONS & APPROVALS */}
          {activeTab === "approvals" && (() => {
            const allPendingSelected = filteredPendingProperties.length > 0 && filteredPendingProperties.every((p) => selectedPendingIds.includes(p.id));

            const toggleSelectAllPending = () => {
              if (allPendingSelected) {
                setSelectedPendingIds([]);
              } else {
                setSelectedPendingIds(filteredPendingProperties.map((p) => p.id));
              }
            };

            const toggleSelectPending = (id: string) => {
              if (selectedPendingIds.includes(id)) {
                setSelectedPendingIds(selectedPendingIds.filter((item) => item !== id));
              } else {
                setSelectedPendingIds([...selectedPendingIds, id]);
              }
            };

            return (
              <div className="space-y-4">
                <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-amber-900 text-xs">
                  <div className="flex items-start gap-3">
                    <AlertTriangle size={20} className="text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <h4 className="font-bold text-amber-950">Property Deletion Governance &amp; Approvals</h4>
                      <p className="mt-0.5 text-amber-800 leading-relaxed">
                        Properties held in this approval queue before final purge. You can cancel deletion requests to restore them to your active registry, or permanently purge them.
                      </p>
                    </div>
                  </div>
                  {filteredPendingProperties.length > 0 && (
                    <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                      <button
                        type="button"
                        disabled={bulkActionLoading}
                        onClick={toggleSelectAllPending}
                        className="px-3 py-1.5 rounded-xl border border-amber-300 bg-white hover:bg-amber-100/50 text-amber-900 text-xs font-bold transition cursor-pointer shadow-2xs"
                      >
                        {allPendingSelected ? "Deselect All" : `Select All (${filteredPendingProperties.length})`}
                      </button>
                    </div>
                  )}
                </div>

                {/* Bulk Pending Action Bar */}
                {selectedPendingIds.length > 0 && (
                  <div className="p-3.5 bg-gradient-to-r from-amber-950 via-slate-900 to-slate-950 text-white rounded-2xl flex flex-wrap items-center justify-between gap-3 shadow-lg border border-amber-500/30 animate-in fade-in duration-150">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-xl bg-amber-500/20 border border-amber-400/40 text-amber-300 flex items-center justify-center font-bold text-xs shrink-0">
                        {selectedPendingIds.length}
                      </div>
                      <div>
                        <div className="text-xs font-bold text-white flex items-center gap-2">
                          <span>{selectedPendingIds.length} of {filteredPendingProperties.length} Pending Properties Selected</span>
                        </div>
                        <p className="text-[11px] text-slate-300">
                          Bulk governance actions across selected pending properties
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedPendingIds([])}
                        className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 text-xs font-semibold transition cursor-pointer"
                      >
                        Clear Selection
                      </button>
                      <button
                        type="button"
                        disabled={bulkActionLoading}
                        onClick={handleBulkCancelPending}
                        className="px-3.5 py-1.5 rounded-xl border border-white/20 bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <RotateCcw size={13} />
                        <span>Cancel Requests &amp; Restore ({selectedPendingIds.length})</span>
                      </button>
                      <button
                        type="button"
                        disabled={bulkActionLoading}
                        onClick={handleBulkPurgePending}
                        className="px-4 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition flex items-center gap-1.5 shadow-md shadow-rose-900/40 cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 size={13} />
                        <span>Approve &amp; Purge Selected ({selectedPendingIds.length})</span>
                      </button>
                    </div>
                  </div>
                )}

                <div className="bg-white rounded-3xl border border-slate-200/90 overflow-hidden shadow-2xs">
                  {loading ? (
                    <div className="p-12 text-center text-slate-400 text-xs font-bold flex flex-col items-center gap-2">
                      <RefreshCw size={24} className="animate-spin text-teal-600" />
                      <span>Loading pending deletion records...</span>
                    </div>
                  ) : filteredPendingProperties.length === 0 ? (
                    <div className="p-12 sm:p-16 text-center max-w-md mx-auto">
                      <div className="w-14 h-14 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto mb-4">
                        <CheckCircle2 size={28} />
                      </div>
                      <h4 className="text-base font-black text-slate-900">No properties pending deletion</h4>
                      <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                        All your properties are active. When a deletion request is initiated on an occupied property, it will appear here for admin governance.
                      </p>
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-50/80 border-b border-slate-100 text-[10px] font-black text-slate-400 uppercase tracking-wider">
                            <th className="py-3 px-4 w-10 text-center">
                              <input
                                type="checkbox"
                                checked={allPendingSelected}
                                onChange={toggleSelectAllPending}
                                className="w-4 h-4 rounded text-teal-600 accent-teal-600 border-slate-300 cursor-pointer focus:ring-0"
                                title="Select or deselect all pending properties"
                              />
                            </th>
                            <th className="py-3 px-4 whitespace-nowrap">Property Name</th>
                            <th className="py-3 px-4 whitespace-nowrap">Code</th>
                            <th className="py-3 px-4 whitespace-nowrap">Location</th>
                            <th className="py-3 px-4 whitespace-nowrap">Leasable Area</th>
                            <th className="py-3 px-4">Reason / Notes</th>
                            <th className="py-3 px-4 whitespace-nowrap">Requested By</th>
                            <th className="py-3 px-4 whitespace-nowrap">Status</th>
                            <th className="py-3 px-4 text-right whitespace-nowrap">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {filteredPendingProperties.map((p) => {
                            const isSelected = selectedPendingIds.includes(p.id);
                            return (
                              <tr key={p.id} className={`transition ${isSelected ? "bg-amber-100/60" : "hover:bg-amber-50/30"}`}>
                                <td className="py-3.5 px-4 text-center" onClick={(e) => e.stopPropagation()}>
                                  <input
                                    type="checkbox"
                                    checked={isSelected}
                                    onChange={() => toggleSelectPending(p.id)}
                                    className="w-4 h-4 rounded text-teal-600 accent-teal-600 border-slate-300 cursor-pointer focus:ring-0"
                                  />
                                </td>
                                <td className="py-3.5 px-4 font-black text-slate-900">
                                  <div className="flex items-center gap-2">
                                    <div className="w-7 h-7 rounded-lg bg-amber-100 text-amber-800 flex items-center justify-center font-bold text-xs shrink-0">
                                      <Building size={14} />
                                    </div>
                                    <div>
                                      <span className="text-slate-900">{p.property_name}</span>
                                      <div className="text-[10px] text-slate-400 font-normal">
                                        {p.property_type ? p.property_type.toUpperCase() : "COMMERCIAL"}
                                      </div>
                                    </div>
                                  </div>
                                </td>
                                <td className="py-3.5 px-4 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                                  {p.property_code || "—"}
                                </td>
                                <td className="py-3.5 px-4 text-slate-700 font-semibold whitespace-nowrap">
                                  <div className="flex items-center gap-1 text-slate-600">
                                    <MapPin size={12} className="text-teal-600 shrink-0" />
                                    <span>{p.city ? `${p.city}${p.state ? `, ${p.state}` : ""}` : "India"}</span>
                                  </div>
                                </td>
                                <td className="py-3.5 px-4 font-black text-slate-900 whitespace-nowrap">
                                  {Number(p.total_leasable_area_sqft || 0).toLocaleString("en-IN")} sq.ft
                                </td>
                                <td className="py-3.5 px-4">
                                  <div className="text-xs text-slate-700 font-medium">
                                    {p.pending_deletion_reason || "User requested property deletion"}
                                  </div>
                                  {p.pending_deletion_active_contracts > 0 && (
                                    <div className="text-[10px] font-bold text-rose-600 mt-0.5">
                                      ⚠️ {p.pending_deletion_active_contracts} active lease contract(s)
                                    </div>
                                  )}
                                </td>
                                <td className="py-3.5 px-4 text-slate-600 text-[11px] whitespace-nowrap">
                                  <div>{p.pending_deletion_requested_by || "Admin / User"}</div>
                                  {p.pending_deletion_requested_at && (
                                    <div className="text-[10px] text-slate-400">
                                      {new Date(p.pending_deletion_requested_at).toLocaleDateString()}
                                    </div>
                                  )}
                                </td>
                                <td className="py-3.5 px-4 whitespace-nowrap">
                                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-black bg-amber-100 text-amber-800 border border-amber-300 uppercase tracking-wider">
                                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                                    PENDING APPROVAL
                                  </span>
                                </td>
                                <td className="py-3.5 px-4 text-right whitespace-nowrap">
                                  <div className="flex items-center justify-end gap-2">
                                    <button
                                      type="button"
                                      onClick={() => handleApprovePermanentDelete(p.id, p.property_name)}
                                      className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition flex items-center gap-1.5 shadow-xs cursor-pointer"
                                      title="Admin Action: Permanently purge this property from database"
                                    >
                                      <Trash2 size={13} />
                                      <span>Approve &amp; Permanently Delete</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleCancelDeletionRequest(p.id)}
                                      className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold transition flex items-center gap-1.5 shadow-2xs cursor-pointer"
                                      title="Cancel deletion request and restore to active registered list"
                                    >
                                      <RotateCcw size={13} />
                                      <span>Reject / Restore</span>
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            );
          })()}
        </main>

        {/* Unified Canonical Commercial Hierarchy, Space & Property Modal */}
        <PropertyHierarchyModal
          isOpen={hierarchyModalOpen}
          onClose={() => {
            setHierarchyModalOpen(false);
            setSelectedPropertyIdForHierarchy(undefined);
          }}
          initialTab={hierarchyTab}
          initialPropertyId={selectedPropertyIdForHierarchy}
          onSuccess={fetchRegistryData}
        />

        {/* Full Property Detail & Edit Modal */}
        <PropertyDetailModal
          property={selectedPropertyForDetail}
          isOpen={Boolean(selectedPropertyForDetail)}
          onClose={() => setSelectedPropertyForDetail(null)}
          onPropertyUpdated={fetchRegistryData}
          initialMode={propertyDetailMode}
          onAddLease={(prop) => handleOpenAddTenantForProperty(prop)}
        />

        {/* Bulk Excel Importer Modal */}
        <RentRollExcelImporterModal
          isOpen={excelImporterOpen}
          onClose={() => setExcelImporterOpen(false)}
          onSuccess={() => {
            setExcelImporterOpen(false);
            fetchRegistryData();
          }}
        />

        <MobileBottomNav />
      </div>
    </div>
  );
}
