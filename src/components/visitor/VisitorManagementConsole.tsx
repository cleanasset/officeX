"use client";

import React, { useState, useEffect } from "react";
import {
  Users, QrCode, Shield, ShieldAlert, ShieldCheck, AlertTriangle,
  Clock, CheckCircle, XCircle, Search, Filter, Plus, Calendar,
  Building, Printer, Download, Eye, ArrowRight, UserCheck,
  Radio, Phone, Mail, Car, FileText, Check, AlertCircle,
  Truck, Package, Flame, Sparkles, RefreshCw, X, ArrowUpRight,
  Smartphone, ExternalLink, Copy, Info, CheckSquare, Trash2, Lock
} from "lucide-react";
import { CountryPhoneInput } from "@/components/ui/CountryPhoneInput";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import { getVisitorEntitlements, VisitorEntitlements } from "@/lib/vc-entitlements";
import { QrCodeImage } from "@/components/visitor/QrCodeImage";

interface VisitorManagementConsoleProps {
  portalRole?: "tenant" | "security" | "fm" | "admin";
  defaultProperty?: string;
  initialTab?: "dashboard" | "reception" | "preregister" | "approvals" | "inside" | "contractor_delivery" | "emergency" | "watchlist";
}

export default function VisitorManagementConsole({
  portalRole = "tenant",
  defaultProperty = "OfficeX Facility",
  initialTab,
}: VisitorManagementConsoleProps) {
  const [currentRole, setCurrentRole] = useState<"tenant" | "security" | "fm" | "admin">(portalRole);
  const [activeTab, setActiveTab] = useState<
    "dashboard" | "reception" | "preregister" | "approvals" | "inside" | "contractor_delivery" | "emergency" | "watchlist"
  >(
    initialTab ||
    (portalRole === "security" ? "reception" : portalRole === "tenant" ? "preregister" : "dashboard")
  );

  const [toast, setToast] = useState<{ message: string; type: "success" | "error" | "info" } | null>(null);
  const [selectedProperty, setSelectedProperty] = useState(defaultProperty || "OfficeX Facility");
  const [searchTerm, setSearchTerm] = useState("");
  const [availableTenants, setAvailableTenants] = useState<{ id: string; name: string }[]>([]);
  
  // Package Entitlements & Upgrade Modal State (defaults to none until verified from server)
  const [entitlements, setEntitlements] = useState<VisitorEntitlements>(getVisitorEntitlements("none"));
  const [showUpgradeModal, setShowUpgradeModal] = useState<string | null>(null);

  useEffect(() => {
    async function loadSub() {
      try {
        const res = await fetch("/api/vc/subscription/status", { headers: getClientAuthHeaders() });
        if (res.ok) {
          const data = await res.json();
          if (data.visitorEntitlements) {
            setEntitlements(data.visitorEntitlements);
          } else if (data.subscribed) {
            setEntitlements(getVisitorEntitlements(data.planName || "pro"));
          }
        }
      } catch {}
    }
    loadSub();
  }, []);

  // Update selectedProperty whenever defaultProperty changes
  useEffect(() => {
    if (defaultProperty) {
      setSelectedProperty(defaultProperty);
    }
  }, [defaultProperty]);

  // Modals & States
  const [selectedVisitForBadge, setSelectedVisitForBadge] = useState<any | null>(null);
  const [selectedVisitForApproval, setSelectedVisitForApproval] = useState<any | null>(null);
  const [approvalDecisionReason, setApprovalDecisionReason] = useState("");
  const [activeEmergencyAlert, setActiveEmergencyAlert] = useState(false);
  const [showAddWatchlistModal, setShowAddWatchlistModal] = useState(false);
  const [newWatchlist, setNewWatchlist] = useState({ name: "", identifier: "", reason: "", riskLevel: "HIGH" });

  // Pre-registration Form
  const [form, setForm] = useState({
    visitorName: "",
    mobile: "",
    email: "",
    company: "",
    visitorType: "client",
    hostName: "",
    tenantName: "",
    purpose: "Meeting",
    visitStart: "",
    visitEnd: "",
    accessZone: "All Commercial Floors",
    vehicleRegistration: "",
    consentFlag: true,
    requiresApproval: false
  });

  // Data Store (Live Persistent Backend Engine)
  const [visitsList, setVisitsList] = useState<any[]>([]);
  const [watchlistEntries, setWatchlistEntries] = useState<any[]>([]);

  // Reception check-in state (VC-04)
  const [scannedPassCode, setScannedPassCode] = useState("");
  const [receptionMatch, setReceptionMatch] = useState<any | null>(null);
  const [speedGateActive, setSpeedGateActive] = useState(false);

  const [isLoading, setIsLoading] = useState(true);
  const [hasLoadedInitial, setHasLoadedInitial] = useState(false);

  const showToast = (message: string, type: "success" | "error" | "info" = "success") => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4000);
  };

  const mapApiVisitToConsole = (r: any) => ({
    id: r.visitId || r.id,
    visitId: r.visitId || r.id,
    visitorName: r.name || r.visitorName || "Guest",
    company: r.company || "Independent",
    mobile: r.mobile || "",
    email: r.email || null,
    visitorType: r.visitorType || "guest",
    hostName: r.hostName || "Reception Desk",
    tenantName: r.tenantName || "General Office",
    purpose: r.purpose || "Meeting",
    visitStart: r.visitStart,
    visitEnd: r.visitEnd,
    approvalStatus: r.approvalStatus || "auto_approved",
    status: r.status === "scheduled" ? (r.approvalStatus === "pending" ? "pending_approval" : "pre_registered") : r.status,
    zone: r.floor || r.zoneId || "Main Lobby",
    passId: r.passNumber || r.passId || "",
    qrToken: r.qrToken || r.passNumber || "",
    riskLevel: r.riskLevel || "low",
    vehicle: r.vehicleReg || r.vehicle || null,
    evacuationStatus: (r.evacuationStatus || "UNACCOUNTED").toUpperCase(),
    checkinAt: r.checkinAt,
    checkoutAt: r.checkoutAt,
    isOverstay: Boolean(r.isOverstay),
    deliveryStatus: r.deliveryStatus || null,
  });

  const fetchVisits = async () => {
    try {
      setIsLoading(true);
      const headers = getClientAuthHeaders();
      const [visRes, wlRes, emRes] = await Promise.all([
        fetch(`/api/vc/visitors?search=${encodeURIComponent(searchTerm)}`, { headers }),
        fetch(`/api/vc/visitors/watchlist`, { headers }),
        fetch(`/api/vc/visitors/emergency`, { headers }),
      ]);

      const evacStatusMap = new Map<string, string>();
      if (emRes.ok) {
        const emJson = await emRes.json();
        if (typeof emJson.emergencyActive === "boolean") {
          setActiveEmergencyAlert(emJson.emergencyActive);
        }
        if (Array.isArray(emJson.occupants)) {
          for (const occ of emJson.occupants) {
            evacStatusMap.set(occ.visitId, String(occ.evacuationStatus || "inside").toUpperCase());
          }
        }
      }

      if (visRes.ok) {
        const data = await visRes.json();
        if (Array.isArray(data.data)) {
          setVisitsList(
            data.data.map((r: any) => {
              const mapped = mapApiVisitToConsole(r);
              const evac = evacStatusMap.get(mapped.id);
              if (evac) mapped.evacuationStatus = evac === "INSIDE" ? "UNACCOUNTED" : evac;
              return mapped;
            })
          );
        }
      }

      if (wlRes.ok) {
        const wlJson = await wlRes.json();
        if (Array.isArray(wlJson.data)) {
          setWatchlistEntries(
            wlJson.data.map((w: any) => ({
              id: w.id,
              name: w.name,
              identifier: w.mobile || w.email || w.identityReference || w.name,
              reason: w.reason,
              riskLevel: String(w.severity || "HIGH").toUpperCase(),
              activeFrom: w.activeFrom ? String(w.activeFrom).split("T")[0] : "",
              flaggedBy: w.createdBy || "Security Desk",
            }))
          );
        }
      }
    } catch (err) {
      console.error("Failed to load visits:", err);
    } finally {
      setIsLoading(false);
      setHasLoadedInitial(true);
    }
  };

  const handleAddWatchlist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWatchlist.name || !newWatchlist.identifier || !newWatchlist.reason) {
      showToast("Please fill in name, identifier, and restriction reason.", "error");
      return;
    }
    try {
      const ident = newWatchlist.identifier.trim();
      const isEmail = ident.includes("@");
      const res = await fetch("/api/vc/visitors/watchlist", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          name: newWatchlist.name,
          mobile: !isEmail ? ident : undefined,
          email: isEmail ? ident : undefined,
          identityReference: ident,
          reason: newWatchlist.reason,
          severity: newWatchlist.riskLevel.toLowerCase(),
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast("✓ Identity added to active security watchlist.", "success");
        setShowAddWatchlistModal(false);
        setNewWatchlist({ name: "", identifier: "", reason: "", riskLevel: "HIGH" });
        await fetchVisits();
      } else {
        showToast(data.message || data.error || "Failed to add to watchlist", "error");
      }
    } catch (err: any) {
      showToast(err.message || "Failed to add to watchlist", "error");
    }
  };

  const handleRemoveWatchlist = async (id: string) => {
    try {
      const res = await fetch(`/api/vc/visitors/watchlist?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: getClientAuthHeaders(),
      });
      if (res.ok) {
        showToast("Entry removed from watchlist.", "info");
        await fetchVisits();
      } else {
        showToast("Failed to remove watchlist entry", "error");
      }
    } catch (err: any) {
      showToast(err.message || "Error removing watchlist entry", "error");
    }
  };

  useEffect(() => {
    fetchVisits();
  }, [searchTerm]);

  useEffect(() => {
    fetch("/api/rent-roll/tenants", { headers: getClientAuthHeaders() })
      .then((r) => r.json())
      .then((data) => {
        const rawList = Array.isArray(data.data) ? data.data : (Array.isArray(data.tenants) ? data.tenants : []);
        const list = rawList.map((t: any) => ({
          id: t.id,
          name: t.tenant_name || t.trade_name || t.occupant_name || t.name || t.tradeName || t.legalName,
        }));
        if (list.length > 0) {
          setAvailableTenants(list);
          setForm((prev) => ({
            ...prev,
            tenantName: prev.tenantName || list[0].name,
            hostName: prev.hostName || `${list[0].name} Office`
          }));
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (currentRole === "tenant" && typeof window !== "undefined") {

      const b = localStorage.getItem("officex_tenant_building");
      if (b) setSelectedProperty(b);
      const myUser = localStorage.getItem("officex_user_name") || "Tenant Lead";
      const myOrg = localStorage.getItem("officex_active_org") || myUser;
      setForm((prev) => ({
        ...prev,
        hostName: myUser,
        tenantName: myOrg
      }));
    }
  }, [portalRole]);

  // KPIs
  const totalExpected = visitsList.length;
  const insideOccupants = visitsList.filter(v => v.status === "checked_in" || v.status === "overstay");
  const insideCount = insideOccupants.length;
  const checkedOutCount = visitsList.filter(v => v.status === "checked_out").length;
  const overstayCount = visitsList.filter(v => v.status === "overstay" || v.isOverstay).length;
  const pendingApprovals = visitsList.filter(v => v.approvalStatus === "pending" || v.status === "pending_approval");
  const contractorsCount = visitsList.filter(v => v.visitorType === "contractor" || v.visitorType === "vendor").length;

  // Handle Pre-registration submission (VC-02, V-001, V-003)
  const handlePreRegister = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!form.visitorName || !form.mobile || !form.visitStart || !form.visitEnd) {
      showToast("Please fill in visitor name, mobile, start time, and end time.", "error");
      return;
    }

    const startTs = new Date(form.visitStart).getTime();
    const endTs = new Date(form.visitEnd).getTime();
    if (endTs <= startTs) {
      showToast("End time must be strictly after start time.", "error");
      return;
    }

    try {
      const res = await fetch("/api/vc/visitors", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          name: form.visitorName.trim(),
          company: form.company.trim() || "Independent",
          visitorType: form.visitorType,
          mobile: form.mobile.trim(),
          email: form.email.trim() || null,
          hostName: form.hostName || "Reception Desk",
          tenantName: form.tenantName || "General Office",
          purpose: form.purpose,
          visitStart: new Date(form.visitStart).toISOString(),
          visitEnd: new Date(form.visitEnd).toISOString(),
          floor: form.accessZone,
          zoneId: form.accessZone,
          vehicleReg: form.vehicleRegistration || undefined,
          requiresApproval: form.requiresApproval,
          consentFlag: form.consentFlag,
          propertyName: selectedProperty,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || data.error || "Failed to register visitor", "error");
        return;
      }

      if (data.data?.isWatchlisted) {
        showToast("🚨 SECURITY WARNING: Visitor is on active watchlist. Routed to Security Manager.", "error");
      } else if (data.duplicateWarning) {
        showToast(`${data.message} (${data.duplicateWarning})`, "info");
      } else {
        showToast(data.message || "🎉 Visitor pre-registered! Digital pass activated.", "success");
      }

      if (data.data) {
        setSelectedVisitForBadge({
          id: data.data.visitId,
          visitorName: form.visitorName.trim(),
          company: form.company.trim() || "Independent",
          hostName: form.hostName || "Reception Desk",
          tenantName: form.tenantName || "General Office",
          zone: form.accessZone,
          passId: data.data.passNumber,
          qrToken: data.data.qrToken,
          visitStart: data.data.validFrom,
          visitEnd: data.data.validTo,
        });
      }
      await fetchVisits();

      // Reset Form
      setForm({
        visitorName: "",
        mobile: "",
        email: "",
        company: "",
        visitorType: "client",
        hostName: form.hostName,
        tenantName: form.tenantName,
        purpose: "Meeting",
        visitStart: "",
        visitEnd: "",
        accessZone: "Floor 14 - Executive Suite",
        vehicleRegistration: "",
        consentFlag: true,
        requiresApproval: false
      });
    } catch (err: any) {
      showToast(err.message || "Network error", "error");
    }
  };

  // Handle Reception Check-in (VC-04, V-008, BR-V04)
  const handleCheckIn = async (visitId: string) => {
    try {
      const res = await fetch(`/api/vc/visitors/check-in`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          visitId,
          checkinMethod: "reception",
          accessPoint: "Main Lobby Speed-Gate #1",
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || data.error || "Cannot check in visitor", "error");
        return;
      }

      setSpeedGateActive(true);
      setTimeout(() => setSpeedGateActive(false), 3000);

      showToast(data.message || "✓ Checked in successfully. Speed-Gate Pulse Issued.", "success");
      setReceptionMatch(null);
      await fetchVisits();
    } catch (err: any) {
      showToast(err.message || "Check-in failed", "error");
    }
  };

  // Handle Checkout (VC-09, V-020, BR-V05)
  const handleCheckOut = async (visitId: string, manualReason?: string) => {
    try {
      const res = await fetch(`/api/vc/visitors/checkout`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          visitId,
          checkoutNotes: manualReason || "Checked out via Console",
          isManualOverride: Boolean(manualReason),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || data.error || "Cannot check out visitor", "error");
        return;
      }
      showToast(manualReason ? `Visitor checked out (${manualReason}).` : (data.message || "Visitor checked out. Badge returned."), "info");
      await fetchVisits();
    } catch (err: any) {
      showToast(err.message || "Checkout failed", "error");
    }
  };

  // Handle Host Approval Decision (VC-03, V-005, V-006, BR-V02)
  const handleApprovalDecision = async (decision: "approved" | "rejected" | "waiting", explicitVisitId?: string) => {
    const targetId = explicitVisitId || selectedVisitForApproval?.id;
    if (!targetId) return;
    try {
      const res = await fetch(`/api/vc/visitors/approvals`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          visitId: targetId,
          decision,
          reason:
            approvalDecisionReason ||
            (decision === "approved"
              ? "Approved by Host"
              : decision === "waiting"
              ? "Placed on hold in waiting room"
              : "Declined by Host"),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || data.error || "Approval action failed", "error");
        return;
      }
      showToast(data.message || `Visit ${decision} successfully.`, decision === "approved" ? "success" : "info");
      setSelectedVisitForApproval(null);
      setApprovalDecisionReason("");
      await fetchVisits();
    } catch (err: any) {
      showToast(err.message || "Approval decision failed", "error");
    }
  };

  // Handle Emergency Roll Call Status Toggle (VC-13, V-031, BR-V07)
  const handleToggleRollCallStatus = async (visitId: string, currentStatus?: string) => {
    const nextStatus = currentStatus === "SAFE" ? "missing" : "safe";
    try {
      const res = await fetch("/api/vc/visitors/emergency", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          visitId,
          evacuationStatus: nextStatus,
        }),
      });
      if (res.ok) {
        showToast(`Visitor marked ${nextStatus.toUpperCase()}`, "success");
        await fetchVisits();
      }
    } catch (err: any) {
      showToast(err.message || "Failed to update emergency roll call", "error");
    }
  };

  return (
    <div className="flex flex-col gap-6 font-sans w-full max-w-full pb-16">
      
      {/* Toast Alert */}
      {toast && (
        <div className={`fixed bottom-6 right-6 z-50 px-4 py-3 rounded-xl shadow-2xl text-xs font-bold text-white flex items-center gap-2 border animate-in fade-in slide-in-from-bottom-2 ${
          toast.type === "error" ? "bg-red-900 border-red-700" : toast.type === "info" ? "bg-slate-900 border-slate-700" : "bg-emerald-900 border-emerald-700"
        }`}>
          {toast.type === "error" ? <AlertTriangle size={16} className="text-red-400" /> : <CheckCircle size={16} className="text-emerald-400" />}
          <span>{toast.message}</span>
        </div>
      )}

      {/* Institutional Module & Role Header */}
      <div className="bg-slate-900 text-white rounded-2xl p-4 sm:p-5 shadow-lg border border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-black uppercase tracking-wider bg-teal-500/20 text-teal-300 px-2.5 py-0.5 rounded-full border border-teal-500/30">
              OFFICEX VISITOR MANAGEMENT
            </span>
            <span className="text-xs text-slate-400 font-bold">|</span>
            <span className="text-xs font-bold text-slate-200">{selectedProperty}</span>
          </div>
          <h1 className="text-lg sm:text-2xl font-black text-white tracking-tight mt-1">
            Touchless Visitor Flow &amp; Optical Speed-Gate Console
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Gunnebo &amp; Boon Edam optical relays, 18-second transit, WhatsApp QR passes, and live inside occupancy.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Role Switcher */}
          <div className="flex items-center bg-slate-800 p-1 rounded-xl border border-slate-700">
            <span className="text-[10px] font-bold text-slate-400 px-2 uppercase">Role:</span>
            {[
              { role: "security", label: "Security & Gates", tab: "reception" },
              { role: "fm", label: "FM & Safety", tab: "dashboard" },
              { role: "admin", label: "Asset Owner", tab: "dashboard" },
              { role: "tenant", label: "Tenant Host", tab: "preregister" }
            ].map((r) => (
              <button
                key={r.role}
                type="button"
                onClick={() => {
                  setCurrentRole(r.role as any);
                  setActiveTab(r.tab as any);
                  showToast(`Operational view switched to ${r.label}.`, "info");
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                  currentRole === r.role ? "bg-white text-slate-900 shadow-xs" : "text-slate-400 hover:text-white"
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Action Strip: Emergency Declare, Refresh, Pre-register */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white border border-slate-200/90 rounded-2xl p-4 shadow-xs">
        <div className="flex items-center gap-2">
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
          <span className="text-xs font-bold text-slate-700">
            Optical Barrier Gates: <strong>6 Turnstiles Synced</strong>
          </span>
          <span className="text-xs text-slate-400">·</span>
          <span className="text-xs text-slate-500 font-medium">
            Active Occupancy: <strong className="text-slate-900">{insideCount} Guests</strong> Inside
          </span>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={async () => {
              const next = !activeEmergencyAlert;
              setActiveEmergencyAlert(next);
              try {
                await fetch("/api/vc/visitors/emergency", {
                  method: "POST",
                  headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
                  body: JSON.stringify({ action: "toggle_emergency", active: next })
                });
              } catch (e) {}
              if (next) {
                setActiveTab("emergency");
                showToast("🚨 EMERGENCY EVACUATION MODE ACTIVATED! Roll-call protocol engaged.", "error");
              } else {
                showToast("Emergency mode cleared. Normal access restored.", "info");
              }
              await fetchVisits();
            }}
            className={`px-3.5 py-2 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 cursor-pointer shadow-xs ${
              activeEmergencyAlert
                ? "bg-red-600 hover:bg-red-700 text-white animate-pulse"
                : "bg-red-50 hover:bg-red-100 text-red-700 border border-red-200"
            }`}
          >
            <Flame size={14} />
            <span>{activeEmergencyAlert ? "EMERGENCY ACTIVE (ROLL-CALL)" : "Declare Emergency"}</span>
          </button>

          <button
            type="button"
            onClick={() => fetchVisits()}
            disabled={isLoading}
            className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw size={14} className={isLoading ? "animate-spin text-teal-600" : ""} /> Refresh
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("preregister")}
            className="px-3.5 py-2 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7368] text-white text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer"
          >
            <Plus size={14} /> Pre-Register Visitor
          </button>
        </div>
      </div>


      {/* Optical Speed-Gate Pulse Simulation Banner */}
      {speedGateActive && (
        <div className="bg-gradient-to-r from-emerald-600 to-teal-700 text-white rounded-xl p-3.5 px-5 shadow-lg flex items-center justify-between animate-pulse">
          <div className="flex items-center gap-3">
            <Radio size={20} className="text-emerald-200 animate-spin" />
            <div>
              <p className="text-xs font-black">GUNNEBO OPTICAL TURNSTILE RELAY ACTIVATED</p>
              <p className="text-[11px] text-emerald-100">Speed-gate flap open · 18-second optical transit window active · Attendance logged.</p>
            </div>
          </div>
          <span className="text-[10px] font-black uppercase px-2.5 py-1 bg-white/20 rounded-md border border-white/30">
            Relay ID: GATE-G01-PULSE
          </span>
        </div>
      )}

      {/* Navigation Tabs (All 8 Core Views) */}
      <div className="flex items-center gap-1 border-b border-slate-200 overflow-x-auto pb-px">
        {[
          { key: "dashboard", label: "Dashboard", icon: Users, badge: totalExpected, proOnly: false },
          { key: "reception", label: "Reception Desk", icon: QrCode, proOnly: false },
          { key: "preregister", label: "Pre-Registration", icon: Plus, proOnly: false },
          { key: "approvals", label: "Approval Queue", icon: Clock, badge: pendingApprovals.length, badgeColor: "bg-amber-100 text-amber-800", proOnly: false },
          { key: "inside", label: "Currently Inside", icon: UserCheck, badge: insideCount, badgeColor: "bg-emerald-100 text-emerald-800", proOnly: false },
          { key: "contractor_delivery", label: "Contractors & Logistics", icon: Truck, badge: contractorsCount, proOnly: true },
          { key: "emergency", label: "Emergency Roll Call", icon: Flame, badge: insideCount, badgeColor: "bg-red-100 text-red-800", proOnly: true },
          { key: "watchlist", label: "Security Watchlist", icon: ShieldAlert, badge: watchlistEntries.length, proOnly: true }
        ].map(t => {
          const Icon = t.icon;
          const isActive = activeTab === t.key;
          const isLocked = t.proOnly && !entitlements.canAccessContractors;
          return (
            <button
              key={t.key}
              onClick={() => {
                if (isLocked) {
                  setShowUpgradeModal(t.label);
                } else {
                  setActiveTab(t.key as any);
                }
              }}
              className={`px-3.5 py-2.5 text-xs font-bold border-b-2 transition-all flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                isActive
                  ? "border-[#0F8B7D] text-[#0F8B7D] bg-teal-50/50"
                  : "border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300"
              }`}
            >
              <Icon size={14} />
              <span>{t.label}</span>
              {isLocked ? (
                <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 flex items-center gap-1 ml-0.5">
                  <Lock size={9} /> Pro
                </span>
              ) : t.badge !== undefined && t.badge > 0 ? (
                <span className={`text-[10px] font-black px-1.5 py-0.2 rounded-full ${t.badgeColor || "bg-slate-100 text-slate-700"}`}>
                  {t.badge}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* ───────────────────────────────────────────────────────────────────────── */}
      {/* TAB 1: EXECUTIVE & SECURITY DASHBOARD (VC-01)                             */}
      {/* ───────────────────────────────────────────────────────────────────────── */}
      {activeTab === "dashboard" && (
        <div className="flex flex-col gap-6">
          {/* KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs">
              <span className="text-[10px] font-bold text-slate-400 uppercase block">Expected Today</span>
              <p className="text-2xl font-black text-slate-900 mt-1">{totalExpected}</p>
              <span className="text-[10px] text-teal-600 font-bold mt-0.5 block">100% Pre-vetted</span>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs">
              <span className="text-[10px] font-bold text-slate-400 uppercase block">Inside Premises</span>
              <p className="text-2xl font-black text-emerald-600 mt-1">{insideCount}</p>
              <span className="text-[10px] text-slate-500 font-medium mt-0.5 block">Active Passes</span>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs">
              <span className="text-[10px] font-bold text-slate-400 uppercase block">Checked Out</span>
              <p className="text-2xl font-black text-slate-900 mt-1">{checkedOutCount}</p>
              <span className="text-[10px] text-slate-500 font-medium mt-0.5 block">Badges Returned</span>
            </div>

            <div className={`p-4 rounded-2xl border shadow-2xs ${overstayCount > 0 ? "bg-amber-50/70 border-amber-200" : "bg-white border-slate-200"}`}>
              <span className="text-[10px] font-bold text-amber-700 uppercase block">Overstay Alerts</span>
              <p className="text-2xl font-black text-amber-700 mt-1">{overstayCount}</p>
              <span className="text-[10px] text-amber-800 font-bold mt-0.5 block">{overstayCount > 0 ? "Security Alerted" : "Zero Violations"}</span>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs">
              <span className="text-[10px] font-bold text-slate-400 uppercase block">Pending Host Approval</span>
              <p className="text-2xl font-black text-blue-600 mt-1">{pendingApprovals.length}</p>
              <span className="text-[10px] text-blue-700 font-bold mt-0.5 block">SLA countdown active</span>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs">
              <span className="text-[10px] font-bold text-slate-400 uppercase block">Evacuation Roll-Call</span>
              <p className="text-2xl font-black text-slate-900 mt-1">{insideCount}</p>
              <span className="text-[10px] text-emerald-600 font-bold mt-0.5 block">Headcount Synced ✓</span>
            </div>
          </div>

          {/* Quick Action Matrix */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="text-sm font-black text-slate-900">Today&apos;s Visitor Flow Activity</h3>
                  <p className="text-[11px] text-slate-500">Real-time gate ingress and egress telemetry.</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-bold px-2 py-0.5 bg-emerald-50 text-emerald-700 rounded-md border border-emerald-200">
                    ● Turnstiles Online
                  </span>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 uppercase text-[10px] font-bold">
                    <tr>
                      <th className="py-2.5 px-3">Visitor</th>
                      <th className="py-2.5 px-3">Type</th>
                      <th className="py-2.5 px-3">Host &amp; Tenant</th>
                      <th className="py-2.5 px-3">Access Zone</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visitsList.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-12 text-center text-slate-500">
                          <Users className="w-8 h-8 mx-auto text-slate-300 mb-2" />
                          <p className="font-bold text-slate-700 text-sm">No scheduled visits for today</p>
                          <p className="text-[11px] text-slate-400 mt-1">
                            Click &quot;+ Pre-Register Visitor&quot; to issue your first pass or register a walk-in at reception.
                          </p>
                        </td>
                      </tr>
                    ) : (
                      visitsList.map(v => (
                      <tr key={v.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3 px-3">
                          <span className="font-bold text-slate-900 block">{v.visitorName}</span>
                          <span className="text-[11px] text-slate-500">{v.company} · {v.mobile}</span>
                        </td>
                        <td className="py-3 px-3">
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-slate-100 text-slate-700">
                            {v.visitorType}
                          </span>
                        </td>
                        <td className="py-3 px-3">
                          <span className="font-bold text-slate-800 block">{v.hostName}</span>
                          <span className="text-[10px] text-slate-500">{v.tenantName}</span>
                        </td>
                        <td className="py-3 px-3">
                          <span className="text-slate-700 font-medium">{v.zone}</span>
                        </td>
                        <td className="py-3 px-3">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                            v.status === "checked_in" ? "bg-emerald-100 text-emerald-800" :
                            v.status === "overstay" ? "bg-amber-100 text-amber-800 animate-pulse" :
                            v.status === "pending_approval" ? "bg-blue-100 text-blue-800" :
                            v.status === "checked_out" ? "bg-slate-100 text-slate-600" : "bg-teal-50 text-teal-800"
                          }`}>
                            {v.status.replace("_", " ")}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right space-x-1.5 whitespace-nowrap">
                          {v.status === "pre_registered" && (
                            <button
                              onClick={() => handleCheckIn(v.id)}
                              className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] cursor-pointer"
                            >
                              Check In
                            </button>
                          )}
                          {v.status === "checked_in" && (
                            <button
                              onClick={() => handleCheckOut(v.id)}
                              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-900 text-white font-bold text-[11px] cursor-pointer"
                            >
                              Check Out
                            </button>
                          )}
                          <button
                            onClick={() => setSelectedVisitForBadge(v)}
                            className="px-2 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 font-bold text-[11px] cursor-pointer"
                          >
                            Badge
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Overstay & Security Focus Card */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs flex flex-col justify-between">
              <div>
                <div className="flex items-center gap-2 mb-3">
                  <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center font-bold">
                    <Clock size={16} />
                  </div>
                  <div>
                    <h3 className="text-xs font-black text-slate-900">Overstay Monitor</h3>
                    <p className="text-[10px] text-slate-500">Auto-escalation for visitors exceeding validity.</p>
                  </div>
                </div>

                {overstayCount === 0 ? (
                  <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 text-center my-4">
                    <CheckCircle size={24} className="text-emerald-600 mx-auto mb-1" />
                    <p className="text-xs font-bold text-emerald-900">Zero Overstay Violations</p>
                    <p className="text-[10px] text-emerald-700 mt-0.5">All active visitors are within scheduled access windows.</p>
                  </div>
                ) : (
                  <div className="space-y-2.5 my-3">
                    {visitsList.filter(v => v.status === "overstay" || v.isOverstay).map(v => (
                      <div key={v.id} className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-950">
                        <div className="flex items-center justify-between font-black text-xs">
                          <span>{v.visitorName}</span>
                          <span className="text-[10px] bg-amber-200 text-amber-900 px-2 py-0.5 rounded-full">+30m Overstay</span>
                        </div>
                        <p className="text-[11px] text-amber-800 mt-0.5">Host: {v.hostName} · Zone: {v.zone}</p>
                        <div className="flex gap-2 mt-2">
                          <button
                            type="button"
                            onClick={() => handleCheckOut(v.id, "Security Overstay Eviction")}
                            className="px-2 py-1 bg-amber-700 hover:bg-amber-800 text-white rounded-lg text-[10px] font-bold cursor-pointer"
                          >
                            Force Checkout
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const res = await fetch("/api/vc/visitors/extend", {
                                  method: "POST",
                                  headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
                                  body: JSON.stringify({
                                    visitId: v.id,
                                    extraMinutes: 60,
                                    reason: "Host approved +1h extension from desk monitor",
                                  }),
                                });
                                const json = await res.json();
                                if (res.ok && json.success) {
                                  showToast(`✓ Visit extended by 60m for ${v.visitorName}.`, "success");
                                  await fetchVisits();
                                } else {
                                  showToast(json.message || "Failed to extend visit", "error");
                                }
                              } catch {
                                showToast("Failed to extend visit", "error");
                              }
                            }}
                            className="px-2 py-1 border border-amber-400 text-amber-900 hover:bg-amber-100 rounded-lg text-[10px] font-bold cursor-pointer"
                          >
                            +1h Extend
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="border-t border-slate-100 pt-3">
                <div className="text-[11px] text-slate-500 flex items-center justify-between">
                  <span>Speed-Gate Transit SLA</span>
                  <span className="font-black text-slate-900">18 Seconds / Visitor</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ───────────────────────────────────────────────────────────────────────── */}
      {/* TAB 2: RECEPTION CHECK-IN DESK & WALK-INS (VC-04, VC-05)                   */}
      {/* ───────────────────────────────────────────────────────────────────────── */}
      {activeTab === "reception" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Quick Scanner & Search */}
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2 mb-4">
                <QrCode size={20} className="text-[#0F8B7D]" />
                <h3 className="text-sm font-black text-slate-900">Scan Visitor QR / Pass Token</h3>
              </div>
              <p className="text-xs text-slate-500 mb-4">
                Use front-desk optical barcode scanner or enter visitor phone number to verify and check in.
              </p>

              <div className="flex gap-2 mb-5">
                <input
                  value={scannedPassCode}
                  onChange={e => setScannedPassCode(e.target.value)}
                  placeholder="Enter QR Code e.g. PASS-QR-88911 or mobile number"
                  className="flex-1 px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-mono focus:outline-none focus:border-[#0F8B7D]"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const q = scannedPassCode.trim();
                    if (!q) {
                      showToast("Enter a pass number, QR token, or mobile number.", "error");
                      return;
                    }
                    try {
                      const res = await fetch(`/api/vc/visitors/verify?query=${encodeURIComponent(q)}`, {
                        headers: getClientAuthHeaders()
                      });
                      const json = await res.json();
                      if (!res.ok || !json.found) {
                        setReceptionMatch(null);
                        showToast(json.message || "No pre-registered visit matching code.", "error");
                        return;
                      }
                      const d = json.data;
                      const matchedVisit = {
                        id: d.visitId,
                        passId: d.passNumber || "",
                        qrToken: d.qrToken || d.passNumber || "",
                        visitorName: d.visitorName,
                        visitorType: d.visitorType || "guest",
                        company: d.visitorCompany || "Individual",
                        mobile: d.visitorMobile || "",
                        hostName: d.hostName || "Host",
                        tenantName: d.tenantName || "Office",
                        purpose: d.purpose || "Visit",
                        visitStart: d.visitStart,
                        visitEnd: d.visitEnd,
                        status: d.status,
                        approvalStatus: d.approvalStatus,
                        zone: d.floor || d.zoneId || d.accessZone || "Main Lobby",
                        accessZone: d.accessZone || d.floor || "Main Lobby",
                        vehicleReg: d.vehicleReg || undefined,
                        isWatchlisted: Boolean(d.isWatchlisted),
                        isOverstay: Boolean(d.isOverstay),
                        canCheckIn: Boolean(d.canCheckIn),
                        clearanceReason: d.clearanceReason || undefined,
                        contractorBlocked: Boolean(d.contractorBlocked),
                        contractorBlockReason: d.contractorBlockReason || undefined,
                      };
                      setReceptionMatch(matchedVisit);
                      if (!d.canCheckIn) {
                        showToast(d.clearanceReason || d.contractorBlockReason || d.watchlistReason || "Gate check-in blocked", "error");
                      } else {
                        showToast(`✓ Clearance verified: ${d.visitorName}`, "success");
                      }
                    } catch (err: any) {
                      showToast(err.message || "Verification failed", "error");
                    }
                  }}
                  className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
                >
                  Verify
                </button>
              </div>

              {receptionMatch && (
                <div className={`border rounded-2xl p-4 mb-4 ${receptionMatch.canCheckIn === false ? "bg-red-50/70 border-red-200" : "bg-teal-50/70 border-teal-200"}`}>
                  <div className="flex items-center justify-between mb-2">
                    <span className={`text-[10px] font-black uppercase tracking-wider ${receptionMatch.canCheckIn === false ? "text-red-800" : "text-teal-800"}`}>
                      {receptionMatch.canCheckIn === false ? "Gate Entry Blocked ✕" : "Invitation Verified ✓"}
                    </span>
                    <span className="text-xs font-mono font-bold text-slate-900">{receptionMatch.passId}</span>
                  </div>
                  <h4 className="text-base font-black text-slate-900">{receptionMatch.visitorName}</h4>
                  <p className="text-xs text-slate-600">{receptionMatch.company} · {receptionMatch.mobile}</p>
                  <p className="text-xs text-slate-600 mt-1">Host: <strong>{receptionMatch.hostName}</strong> ({receptionMatch.tenantName})</p>
                  <p className="text-xs text-slate-600">Access Zone: <strong>{receptionMatch.zone}</strong></p>
                  {(receptionMatch.clearanceReason || receptionMatch.contractorBlockReason) && receptionMatch.canCheckIn === false && (
                    <p className="text-xs font-bold text-red-700 mt-2">
                      {receptionMatch.clearanceReason || receptionMatch.contractorBlockReason}
                    </p>
                  )}

                  <div className="flex gap-2.5 mt-4">
                    <button
                      type="button"
                      disabled={receptionMatch.canCheckIn === false}
                      onClick={() => handleCheckIn(receptionMatch.id)}
                      className="px-4 py-2 bg-[#0F8B7D] hover:bg-[#0c7368] disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-black rounded-xl cursor-pointer shadow-xs"
                    >
                      Issue Badge &amp; Open Gate
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedVisitForBadge(receptionMatch)}
                      className="px-4 py-2 border border-slate-300 text-slate-700 text-xs font-bold rounded-xl hover:bg-white cursor-pointer"
                    >
                      View Badge
                    </button>
                  </div>
                </div>
              )}

              {/* Sample QR Codes for quick demo */}
              <div className="bg-slate-50 rounded-xl p-3 border border-slate-200/80">
                <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider block mb-1.5">
                  1-Click Test Optical Scanners
                </span>
                <div className="flex flex-wrap gap-2">
                  {visitsList.slice(0, 3).map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => {
                        setScannedPassCode(v.passId || v.mobile);
                        setReceptionMatch(v);
                        showToast(`Scanner read pass for ${v.visitorName} (${v.passId})`, "info");
                      }}
                      className="px-2.5 py-1 bg-white border border-slate-200 hover:border-teal-400 rounded-lg text-[11px] font-bold text-slate-700 cursor-pointer shadow-2xs transition-all flex items-center gap-1.5"
                    >
                      <QrCode size={12} className="text-teal-600" />
                      <span>Scan {v.visitorName} ({v.passId})</span>
                    </button>
                  ))}
                  {visitsList.length === 0 && (
                    <span className="text-xs text-slate-400 italic">No pre-registered visitors available. Register one below.</span>
                  )}
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
              <span>Speed-Gate &amp; QR Access Control</span>
              <span className="font-bold text-[#0D7B6C]">API Ready (/api/vc/access-events)</span>
            </div>
          </div>

          {/* Walk-In Fast Registration (VC-05) */}
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs">
            <div className="flex items-center gap-2 mb-4">
              <UserCheck size={20} className="text-teal-700" />
              <h3 className="text-sm font-black text-slate-900">Walk-In Instant Registration</h3>
            </div>
            <p className="text-xs text-slate-500 mb-4">
              Fast registration for unscheduled visitors with instant optical speed-gate admission.
            </p>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const formEl = e.currentTarget;
                const name = ((formEl.elements.namedItem("walkinName") as HTMLInputElement)?.value || "").trim();
                const mobile = ((formEl.elements.namedItem("walkinMobile") as HTMLInputElement)?.value || "").trim();
                const company = ((formEl.elements.namedItem("walkinCompany") as HTMLInputElement)?.value || "").trim() || "Independent Visitor";
                const hostRaw = ((formEl.elements.namedItem("walkinHost") as HTMLInputElement)?.value || "Reception Desk").trim();

                if (!name || !mobile) {
                  showToast("Please enter walk-in visitor name and mobile number.", "error");
                  return;
                }

                try {
                  const now = new Date();
                  const hostName = hostRaw.split(" (")[0] || hostRaw || "Reception Desk";
                  const tenantName = hostRaw.includes("(") ? hostRaw.split("(")[1].replace(")", "") : hostName;

                  const res = await fetch("/api/vc/visitors", {
                    method: "POST",
                    headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
                    body: JSON.stringify({
                      name,
                      company,
                      visitorType: "guest",
                      mobile,
                      hostName,
                      tenantName,
                      purpose: "Unscheduled Walk-In Guest",
                      isWalkIn: true,
                      visitStart: now.toISOString(),
                      visitEnd: new Date(now.getTime() + 4 * 60 * 60 * 1000).toISOString(),
                      floor: "Main Reception & Lobby",
                      zoneId: "Main Lobby",
                      propertyName: selectedProperty
                    })
                  });

                  const data = await res.json();
                  if (!res.ok || !data.success) {
                    showToast(data.message || data.error || "Walk-in registration failed", "error");
                    return;
                  }

                  if (data.data?.isWatchlisted) {
                    showToast("🚨 SECURITY WARNING: Visitor is on active watchlist. Barred from admission.", "error");
                    await fetchVisits();
                    return;
                  }

                  if (data.data?.approvalStatus === "pending") {
                    showToast(`⏳ Walk-in ${name} registered and routed for host approval.`, "info");
                    formEl.reset();
                    await fetchVisits();
                    return;
                  }

                  if (data.data?.visitId) {
                    await handleCheckIn(data.data.visitId);
                    setSelectedVisitForBadge({
                      id: data.data.visitId,
                      visitorName: name,
                      company,
                      hostName,
                      tenantName,
                      zone: "Main Reception & Lobby",
                      passId: data.data.passNumber,
                      qrToken: data.data.qrToken,
                      visitStart: data.data.validFrom,
                      visitEnd: data.data.validTo,
                    });
                  }

                  showToast(`✓ Walk-in guest ${name} admitted!`, "success");
                  formEl.reset();
                  await fetchVisits();
                } catch (err: any) {
                  showToast(err.message || "Failed to process walk-in", "error");
                }
              }}
              className="space-y-3"
            >
              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase">Visitor Full Name *</label>
                <input
                  required
                  name="walkinName"
                  placeholder="e.g. Anand Mahindra"
                  className="mt-1 w-full px-3.5 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-[#0F8B7D]"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-[10px] font-bold text-slate-400 uppercase">Mobile Number *</label>
                  <input
                    required
                    name="walkinMobile"
                    placeholder="+91 98200..."
                    className="mt-1 w-full px-3.5 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-[#0F8B7D]"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-slate-400 uppercase">Company / Org</label>
                  <input
                    name="walkinCompany"
                    placeholder="Guest company"
                    className="mt-1 w-full px-3.5 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-[#0F8B7D]"
                  />
                </div>
              </div>

              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase">Host Person / Office / Department</label>
                <input
                  name="walkinHost"
                  list="walkin-host-options"
                  placeholder="e.g. Rahul Verma (Operations) or Reception Desk"
                  className="mt-1 w-full px-3.5 py-2 rounded-xl border border-slate-200 text-xs bg-white focus:outline-none focus:border-[#0F8B7D]"
                />
                <datalist id="walkin-host-options">
                  {availableTenants.map((t) => (
                    <option key={t.id} value={t.name} />
                  ))}
                  <option value="Building Management (Facilities & Security)" />
                  <option value="Front Desk / Reception" />
                </datalist>
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  className="w-full py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7368] text-white text-xs font-black cursor-pointer shadow-xs transition-all flex items-center justify-center gap-1.5"
                >
                  <UserCheck size={14} />
                  <span>Register, Issue Pass &amp; Pulse Speed-Gate</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ───────────────────────────────────────────────────────────────────────── */}
      {/* TAB 3: VISITOR PRE-REGISTRATION FORM (VC-02)                              */}
      {/* ───────────────────────────────────────────────────────────────────────── */}
      {activeTab === "preregister" && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 md:p-8 shadow-xs max-w-4xl mx-auto">
          <div className="border-b border-slate-200 pb-4 mb-6">
            <h3 className="text-base font-black text-slate-900">Visitor Pre-Registration</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Issue seamless WhatsApp QR invitations before arrival for frictionless turnstile access.
            </p>
          </div>

          <form onSubmit={handlePreRegister} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase">Visitor Name *</label>
                <input
                  required
                  value={form.visitorName}
                  onChange={e => setForm({ ...form, visitorName: e.target.value })}
                  placeholder="e.g. Rajesh Khurana"
                  className="mt-1 w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-[#0F8B7D]"
                />
              </div>

              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase">Company / Organization</label>
                <input
                  value={form.company}
                  onChange={e => setForm({ ...form, company: e.target.value })}
                  placeholder="e.g. Bain & Company"
                  className="mt-1 w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-[#0F8B7D]"
                />
              </div>

              <div>
                <CountryPhoneInput
                  label="MOBILE NUMBER (FOR WHATSAPP PASS)"
                  required
                  value={form.mobile}
                  onChange={(val) => setForm({ ...form, mobile: val })}
                  placeholder="98200 12345"
                />
              </div>

              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase">Email Address</label>
                <input
                  type="email"
                  value={form.email}
                  onChange={e => setForm({ ...form, email: e.target.value })}
                  placeholder="visitor@company.com"
                  className="mt-1 w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-[#0F8B7D]"
                />
              </div>

              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase">Visitor Type</label>
                <select
                  value={form.visitorType}
                  onChange={e => setForm({ ...form, visitorType: e.target.value })}
                  className="mt-1 w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs bg-white focus:outline-none focus:border-[#0F8B7D]"
                >
                  <option value="guest">Guest</option>
                  <option value="client">Client</option>
                  <option value="interview_candidate">Interview Candidate</option>
                  <option value="contractor">Contractor / Technical Vendor</option>
                  <option value="delivery">Delivery / Courier</option>
                  <option value="vip">VIP / Executive Guest</option>
                </select>
              </div>

              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase">Host Company / Department / Office</label>
                <input
                  value={form.tenantName}
                  onChange={e => setForm({ ...form, tenantName: e.target.value })}
                  list="prereg-tenant-options"
                  placeholder="Optional — e.g. Engineering, HQ Desk, or Company"
                  className="mt-1 w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs bg-white focus:outline-none focus:border-[#0F8B7D]"
                />
                <datalist id="prereg-tenant-options">
                  {availableTenants.map((t) => (
                    <option key={t.id} value={t.name} />
                  ))}
                  <option value="General Office" />
                  <option value="Building Management" />
                </datalist>
              </div>

              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase">Visit Start Date &amp; Time *</label>
                <input
                  required
                  type="datetime-local"
                  value={form.visitStart}
                  onChange={e => setForm({ ...form, visitStart: e.target.value })}
                  className="mt-1 w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-[#0F8B7D]"
                />
              </div>

              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase">Visit End Date &amp; Time *</label>
                <input
                  required
                  type="datetime-local"
                  value={form.visitEnd}
                  onChange={e => setForm({ ...form, visitEnd: e.target.value })}
                  className="mt-1 w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-[#0F8B7D]"
                />
              </div>

              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase">Access Zone Permitted</label>
                <select
                  value={form.accessZone}
                  onChange={e => setForm({ ...form, accessZone: e.target.value })}
                  className="mt-1 w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs bg-white focus:outline-none focus:border-[#0F8B7D]"
                >
                  <option>Floor 14 - Executive Suite</option>
                  <option>Floor 6 - Boardroom B</option>
                  <option>Ground Floor - Meeting Lounge</option>
                  <option>Basement 1 - Chiller Plant (Contractor)</option>
                  <option>All Commercial Floors</option>
                </select>
              </div>

              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase">Vehicle License Plate (Optional)</label>
                <input
                  value={form.vehicleRegistration}
                  onChange={e => setForm({ ...form, vehicleRegistration: e.target.value })}
                  placeholder="e.g. MH-02-DN-7711"
                  className="mt-1 w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-[#0F8B7D]"
                />
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.requiresApproval}
                  onChange={e => setForm({ ...form, requiresApproval: e.target.checked })}
                  className="rounded text-[#0F8B7D] focus:ring-0"
                />
                <span>Route to Host Approval Queue before pass generation</span>
              </label>

              <button
                type="submit"
                className="px-6 py-2.5 bg-[#0F8B7D] hover:bg-[#0c7368] text-white text-xs font-black rounded-xl cursor-pointer shadow-xs"
              >
                Generate &amp; Dispatch QR Pass
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ───────────────────────────────────────────────────────────────────────── */}
      {/* TAB 4: APPROVAL QUEUE (VC-03)                                             */}
      {/* ───────────────────────────────────────────────────────────────────────── */}
      {activeTab === "approvals" && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-black text-slate-900">Pending Host &amp; Security Approvals</h3>
              <p className="text-xs text-slate-500">Approvals required before visitors are permitted ingress.</p>
            </div>
            <span className="text-xs font-bold text-blue-700 bg-blue-50 px-3 py-1 rounded-full border border-blue-200">
              {pendingApprovals.length} Requests Pending
            </span>
          </div>

          {pendingApprovals.length === 0 ? (
            <div className="text-center py-12 text-slate-400">
              <CheckCircle size={32} className="mx-auto text-emerald-500 mb-2" />
              <p className="text-sm font-bold text-slate-800">All Approvals Up To Date</p>
              <p className="text-xs text-slate-500">No pending visitor requests in the approval queue.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {pendingApprovals.map(v => (
                <div key={v.id} className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-black text-sm text-slate-900">{v.visitorName}</span>
                      <span className="text-[10px] font-black uppercase px-2 py-0.5 bg-blue-100 text-blue-800 rounded-full">
                        {v.visitorType}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5">{v.company} · {v.mobile}</p>
                    <p className="text-xs text-slate-500">Purpose: <strong>{v.purpose}</strong> · Host: <strong>{v.hostName}</strong> ({v.tenantName})</p>
                    <p className="text-[11px] text-slate-500">Requested Zone: <strong>{v.zone}</strong></p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleApprovalDecision("approved", v.id)}
                      className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl cursor-pointer shadow-xs"
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      onClick={() => handleApprovalDecision("waiting", v.id)}
                      className="px-3 py-2 bg-amber-100 hover:bg-amber-200 text-amber-800 text-xs font-bold rounded-xl cursor-pointer"
                    >
                      Wait
                    </button>
                    <button
                      onClick={() => {
                        setSelectedVisitForApproval(v);
                      }}
                      className="px-3.5 py-2 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-xs font-bold rounded-xl cursor-pointer"
                    >
                      Reject with Reason
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ───────────────────────────────────────────────────────────────────────── */}
      {/* TAB 5: LIVE VISITORS INSIDE & OVERSTAY MONITOR (VC-08, VC-09)              */}
      {/* ───────────────────────────────────────────────────────────────────────── */}
      {activeTab === "inside" && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-black text-slate-900">Live Occupants Inside Building</h3>
              <p className="text-xs text-slate-500">Currently active visitors physically present on campus.</p>
            </div>
            <span className="text-xs font-black text-emerald-800 bg-emerald-50 px-3 py-1 rounded-full border border-emerald-200">
              ● {insideCount} Live Visitors Inside
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 uppercase text-[10px] font-bold">
                <tr>
                  <th className="py-2.5 px-3">Visitor Details</th>
                  <th className="py-2.5 px-3">Host &amp; Tenant</th>
                  <th className="py-2.5 px-3">Check-In Time</th>
                  <th className="py-2.5 px-3">Zone Location</th>
                  <th className="py-2.5 px-3">Overstay Status</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {insideOccupants.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-400">
                      <UserCheck size={28} className="mx-auto text-slate-300 mb-2" />
                      <p className="font-bold text-slate-700 text-xs">No active visitors currently inside</p>
                      <p className="text-[11px] text-slate-400 mt-0.5">All checked-in guests have exited premises.</p>
                    </td>
                  </tr>
                ) : (
                  insideOccupants.map(v => (
                    <tr key={v.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-3">
                        <span className="font-bold text-slate-900 block">{v.visitorName}</span>
                        <span className="text-[11px] text-slate-500">{v.company} · {v.mobile}</span>
                      </td>
                      <td className="py-3 px-3">
                        <span className="font-bold text-slate-800 block">{v.hostName}</span>
                        <span className="text-[10px] text-slate-500">{v.tenantName}</span>
                      </td>
                      <td className="py-3 px-3">
                        <span className="text-slate-700 font-medium">
                          {v.checkinAt ? new Date(v.checkinAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "--"}
                        </span>
                      </td>
                      <td className="py-3 px-3">
                        <span className="font-medium text-slate-700">{v.zone}</span>
                      </td>
                      <td className="py-3 px-3">
                        {v.isOverstay || v.status === "overstay" ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-amber-100 text-amber-800 animate-pulse">
                            Overstay Violation
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-emerald-100 text-emerald-800">
                            Within Validity
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right space-x-1.5 whitespace-nowrap">
                        <button
                          onClick={() => handleCheckOut(v.id)}
                          className="px-3 py-1.5 bg-slate-900 hover:bg-black text-white text-[11px] font-bold rounded-lg cursor-pointer shadow-2xs"
                        >
                          Check Out
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ───────────────────────────────────────────────────────────────────────── */}
      {/* TAB 6: CONTRACTORS & DELIVERY LOGISTICS (VC-11, VC-12)                    */}
      {/* ───────────────────────────────────────────────────────────────────────── */}
      {activeTab === "contractor_delivery" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs">
            <div className="flex items-center gap-2 mb-3">
              <Truck size={20} className="text-teal-700" />
              <h3 className="text-sm font-black text-slate-900">Technical Contractor Access</h3>
            </div>
            <p className="text-xs text-slate-500 mb-4">
              Vendors linked to Work Orders, AMCs, and statutory permits.
            </p>

            <div className="space-y-3">
              {visitsList.filter(v => v.visitorType === "contractor").length === 0 ? (
                <div className="p-6 rounded-xl border border-slate-200 bg-slate-50 text-center text-slate-400 text-xs">
                  No technical contractors currently registered.
                </div>
              ) : (
                visitsList.filter(v => v.visitorType === "contractor").map(c => (
                  <div key={c.id} className="p-3.5 rounded-xl border border-slate-200 bg-slate-50">
                    <div className="flex items-center justify-between font-bold text-xs">
                      <span className="text-slate-900">{c.visitorName} ({c.company})</span>
                      <span className="text-[10px] bg-teal-100 text-teal-800 px-2 py-0.5 rounded-full font-black">WO Linked</span>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-1">Work: <strong>{c.purpose}</strong></p>
                    <p className="text-[11px] text-slate-500">Supervisor: {c.hostName} · Plant Zone: {c.zone}</p>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs">
            <div className="flex items-center gap-2 mb-3">
              <Package size={20} className="text-blue-700" />
              <h3 className="text-sm font-black text-slate-900">Delivery &amp; Logistics Register</h3>
            </div>
            <p className="text-xs text-slate-500 mb-4">
              Courier parcel ingress, vehicle movements, and recipient drop-off status.
            </p>

            <div className="space-y-3">
              {visitsList.filter(v => v.visitorType === "delivery").length === 0 ? (
                <div className="p-6 rounded-xl border border-slate-200 bg-slate-50 text-center text-slate-400 text-xs">
                  No incoming courier or parcel deliveries logged.
                </div>
              ) : (
                visitsList.filter(v => v.visitorType === "delivery").map(d => (
                  <div key={d.id} className="p-3.5 rounded-xl border border-slate-200 bg-slate-50">
                    <div className="flex items-center justify-between font-bold text-xs gap-2">
                      <span className="text-slate-900">{d.company} — {d.visitorName}</span>
                      <div className="flex items-center gap-1.5">
                        <span className={`text-[10px] px-2 py-0.5 rounded-full font-black uppercase ${
                          d.deliveryStatus === "delivered" || d.status === "checked_out"
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-amber-100 text-amber-800"
                        }`}>
                          {d.deliveryStatus === "delivered" || d.status === "checked_out" ? "Delivered ✓" : "At Desk"}
                        </span>
                        {d.deliveryStatus !== "delivered" && d.status !== "checked_out" && (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await fetch("/api/vc/visitors", {
                                  method: "PATCH",
                                  headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
                                  body: JSON.stringify({ visitId: d.id, deliveryStatus: "delivered" }),
                                });
                                await fetch("/api/vc/visitors/checkout", {
                                  method: "POST",
                                  headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
                                  body: JSON.stringify({ visitId: d.id, checkoutNotes: "Delivery handed over" }),
                                });
                                showToast(`Parcel for ${d.hostName} marked delivered.`, "success");
                                await fetchVisits();
                              } catch {
                                showToast("Failed to update delivery status", "error");
                              }
                            }}
                            className="text-[10px] px-2 py-0.5 rounded-lg bg-slate-900 text-white font-bold cursor-pointer"
                          >
                            Mark Delivered
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-1">Recipient: <strong>{d.hostName}</strong> ({d.tenantName})</p>
                    <p className="text-[11px] text-slate-500">Vehicle: {d.vehicle || "Courier"} · Ref: {d.passId || d.id.slice(0, 8)}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* ───────────────────────────────────────────────────────────────────────── */}
      {/* TAB 7: EMERGENCY ROLL CALL PROTOCOL (VC-13, V-030, V-031)                 */}
      {/* ───────────────────────────────────────────────────────────────────────── */}
      {activeTab === "emergency" && (
        <div className="bg-white rounded-2xl border-2 border-red-400 p-6 shadow-md">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-red-200 pb-4 mb-5">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-100 text-red-700 flex items-center justify-center font-black">
                <Flame size={22} />
              </div>
              <div>
                <h3 className="text-base font-black text-red-950">Emergency Evacuation Roll Call</h3>
                <p className="text-xs text-red-800">Live head-count of all visitors inside. Account for every individual.</p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => window.print()}
                className="px-3 py-1.5 bg-red-50 hover:bg-red-100 border border-red-300 text-red-900 rounded-xl text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <Printer size={13} /> Print Evacuation Manifest
              </button>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 mb-5">
            <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-center">
              <span className="text-[10px] font-bold text-red-800 uppercase">Total Inside</span>
              <p className="text-2xl font-black text-red-900">{insideCount}</p>
            </div>
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-center">
              <span className="text-[10px] font-bold text-emerald-800 uppercase">Accounted Safe</span>
              <p className="text-2xl font-black text-emerald-800">
                {insideOccupants.filter(o => o.evacuationStatus === "SAFE").length}
              </p>
            </div>
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-center">
              <span className="text-[10px] font-bold text-amber-800 uppercase">Unaccounted / Missing</span>
              <p className="text-2xl font-black text-amber-800">
                {insideOccupants.filter(o => o.evacuationStatus !== "SAFE").length}
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-red-50/70 text-red-900 uppercase text-[10px] font-bold border-b border-red-200">
                <tr>
                  <th className="py-2.5 px-3">Occupant Name</th>
                  <th className="py-2.5 px-3">Phone</th>
                  <th className="py-2.5 px-3">Host &amp; Tenant</th>
                  <th className="py-2.5 px-3">Last Known Zone</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Toggle Safe</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {insideOccupants.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      <p className="font-bold text-xs">No active occupants inside building</p>
                      <p className="text-[11px] text-slate-400 mt-0.5">Premises are clear.</p>
                    </td>
                  </tr>
                ) : (
                  insideOccupants.map(o => (
                    <tr key={o.id} className="hover:bg-red-50/30">
                      <td className="py-3 px-3 font-bold text-slate-900">{o.visitorName} ({o.company})</td>
                      <td className="py-3 px-3 text-slate-600">{o.mobile}</td>
                      <td className="py-3 px-3 text-slate-700">{o.hostName} · {o.tenantName}</td>
                      <td className="py-3 px-3 font-bold text-slate-800">{o.zone}</td>
                      <td className="py-3 px-3">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                          o.evacuationStatus === "SAFE" ? "bg-emerald-100 text-emerald-800" :
                          o.evacuationStatus === "MISSING" ? "bg-red-100 text-red-800 animate-bounce" : "bg-amber-100 text-amber-800"
                        }`}>
                          {o.evacuationStatus || "UNACCOUNTED"}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right">
                        <button
                          onClick={() => handleToggleRollCallStatus(o.id, o.evacuationStatus || "UNACCOUNTED")}
                          className="px-3 py-1 rounded-lg bg-red-700 hover:bg-red-800 text-white font-bold text-[11px] cursor-pointer"
                        >
                          Change Status
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ───────────────────────────────────────────────────────────────────────── */}
      {/* TAB 8: WATCHLIST MANAGEMENT (VC-14, BR-V10)                               */}
      {/* ───────────────────────────────────────────────────────────────────────── */}
      {activeTab === "watchlist" && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-black text-slate-900">Restricted Watchlist &amp; Security Blocks</h3>
              <p className="text-xs text-slate-500">Security list of restricted identities with automated check-in block.</p>
            </div>
            <button
              type="button"
              onClick={() => setShowAddWatchlistModal(true)}
              className="px-3.5 py-2 bg-slate-900 hover:bg-black text-white rounded-xl text-xs font-bold cursor-pointer transition-all flex items-center gap-1.5"
            >
              <Plus size={14} /> Add Restricted Identity
            </button>
          </div>

          <div className="space-y-3">
            {watchlistEntries.map(w => (
              <div key={w.id} className="p-4 rounded-xl border border-red-200 bg-red-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-black text-sm text-red-950">{w.name}</span>
                    <span className="text-[10px] font-mono text-red-800 bg-red-200/70 px-2 py-0.5 rounded">
                      Ref: {w.identifier}
                    </span>
                    <span className="text-[10px] font-black uppercase bg-red-600 text-white px-2 py-0.5 rounded">
                      {w.riskLevel || "CRITICAL"} RISK
                    </span>
                  </div>
                  <p className="text-xs text-red-900 font-medium mt-1">Reason: {w.reason}</p>
                  <p className="text-[10px] text-red-700 mt-0.5">Active since: {w.activeFrom} · Flagged by: {w.flaggedBy || "Security Desk"}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-black uppercase bg-red-100 text-red-800 border border-red-300 px-2.5 py-1 rounded-full">
                    AUTO-BLOCK ACTIVE
                  </span>
                  <button
                    type="button"
                    onClick={() => handleRemoveWatchlist(w.id)}
                    className="p-1.5 rounded-lg border border-red-300 hover:bg-red-100 text-red-700 text-xs font-bold cursor-pointer"
                    title="Remove from watchlist"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))}
            {watchlistEntries.length === 0 && (
              <div className="p-8 text-center text-slate-500 border border-dashed rounded-xl">
                <ShieldCheck size={32} className="mx-auto text-teal-600 mb-2" />
                <p className="text-xs font-bold text-slate-700">Watchlist is clear</p>
                <p className="text-[11px] text-slate-400">Zero active security restrictions on file.</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ───────────────────────────────────────────────────────────────────────── */}
      {/* MODAL: ADD WATCHLIST ENTRY (VC-14)                                        */}
      {/* ───────────────────────────────────────────────────────────────────────── */}
      {showAddWatchlistModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-md p-6 animate-in fade-in">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2 text-red-700 font-black text-sm">
                <ShieldAlert size={18} />
                <span>Add Identity to Security Watchlist</span>
              </div>
              <button
                type="button"
                onClick={() => setShowAddWatchlistModal(false)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleAddWatchlist} className="space-y-3.5 mt-4">
              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase">Individual / Vendor Name *</label>
                <input
                  required
                  value={newWatchlist.name}
                  onChange={e => setNewWatchlist({ ...newWatchlist, name: e.target.value })}
                  placeholder="e.g. Kunal Singhal or Sub-vendor name"
                  className="mt-1 w-full px-3.5 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-red-500"
                />
              </div>

              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase">Phone / Reg ID / Email *</label>
                <input
                  required
                  value={newWatchlist.identifier}
                  onChange={e => setNewWatchlist({ ...newWatchlist, identifier: e.target.value })}
                  placeholder="+91 98200... or GSTIN / Company"
                  className="mt-1 w-full px-3.5 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-red-500"
                />
              </div>

              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase">Restriction Reason *</label>
                <textarea
                  required
                  value={newWatchlist.reason}
                  onChange={e => setNewWatchlist({ ...newWatchlist, reason: e.target.value })}
                  placeholder="Reason for barring entry e.g. Unauthorized access, safety violation..."
                  className="mt-1 w-full h-20 px-3.5 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-red-500"
                />
              </div>

              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase">Risk Level</label>
                <select
                  value={newWatchlist.riskLevel}
                  onChange={e => setNewWatchlist({ ...newWatchlist, riskLevel: e.target.value as any })}
                  className="mt-1 w-full px-3.5 py-2 rounded-xl border border-slate-200 text-xs bg-white"
                >
                  <option value="CRITICAL">CRITICAL (Immediate Turnstile Barricade)</option>
                  <option value="HIGH">HIGH (Escalate to Security Officer)</option>
                  <option value="MEDIUM">MEDIUM (Escort Mandatory)</option>
                </select>
              </div>

              <div className="flex gap-2 justify-end pt-3">
                <button
                  type="button"
                  onClick={() => setShowAddWatchlistModal(false)}
                  className="px-4 py-2 border border-slate-200 text-slate-700 text-xs font-bold rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white text-xs font-black rounded-xl cursor-pointer shadow-xs"
                >
                  Add to Active Watchlist
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ───────────────────────────────────────────────────────────────────────── */}
      {/* MODAL: PRINTABLE DIGITAL BADGE (VC-07, V-015)                             */}
      {/* ───────────────────────────────────────────────────────────────────────── */}
      {selectedVisitForBadge && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-sm overflow-hidden animate-in fade-in zoom-in-95">
            <div className="bg-gradient-to-r from-teal-800 to-[#0F8B7D] p-5 text-white flex items-center justify-between">
              <div>
                <span className="text-[9px] font-black uppercase tracking-widest bg-white/20 px-2 py-0.5 rounded">
                  OFFICEX EXECUTIVE PASS
                </span>
                <h4 className="text-sm font-black mt-1">{selectedProperty}</h4>
              </div>
              <button
                type="button"
                onClick={() => setSelectedVisitForBadge(null)}
                className="w-7 h-7 rounded-full bg-white/20 hover:bg-white/30 flex items-center justify-center text-white cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>

            <div className="p-6 text-center">
              <div className="w-16 h-16 rounded-full bg-teal-50 border-2 border-teal-500 mx-auto flex items-center justify-center text-teal-800 font-black text-xl mb-3 shadow-inner">
                {selectedVisitForBadge.visitorName?.charAt(0) || "G"}
              </div>

              <h3 className="text-lg font-black text-slate-900">{selectedVisitForBadge.visitorName}</h3>
              <p className="text-xs font-bold text-teal-700">{selectedVisitForBadge.company}</p>

              {/* Dynamic Optical QR Code */}
              <div className="my-4 p-3 bg-slate-50 border border-slate-200 rounded-2xl inline-block">
                <div className="w-36 h-36 bg-white border border-slate-300 rounded-xl flex items-center justify-center font-mono text-[10px] text-slate-500 flex-col gap-1 p-2 mx-auto shadow-inner relative overflow-hidden">
                  <QrCodeImage
                    value={String(selectedVisitForBadge.qrToken || selectedVisitForBadge.passId || selectedVisitForBadge.id)}
                    size={160}
                    alt="Visitor QR Token"
                    className="w-28 h-28 object-contain"
                  />
                  <span className="font-mono font-black text-[9px] text-slate-900 tracking-wider">
                    {selectedVisitForBadge.passId || "PASS-QR-OFFICEX"}
                  </span>
                </div>
                <span className="text-[9.5px] font-bold text-teal-700 block mt-1.5">
                  ● Optical Turnstile Ready · 18-Sec Transit
                </span>
              </div>

              <div className="text-left bg-slate-50 rounded-xl p-3 text-[11px] text-slate-600 space-y-1">
                <p>Host: <strong className="text-slate-900">{selectedVisitForBadge.hostName}</strong> ({selectedVisitForBadge.tenantName})</p>
                <p>Access Zone: <strong className="text-slate-900">{selectedVisitForBadge.zone}</strong></p>
                <p>Validity Window: <strong className="text-slate-900">
                  {selectedVisitForBadge.visitStart
                    ? `${new Date(selectedVisitForBadge.visitStart).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} – ${new Date(selectedVisitForBadge.visitEnd).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                    : "Scheduled Today"}
                </strong></p>
              </div>

              <div className="flex flex-col gap-2 mt-4">
                <div className="flex gap-2">
                  <a
                    href={`https://api.whatsapp.com/send?text=${encodeURIComponent(
                      `*OFFICEX DIGITAL ACCESS PASS*\n🏢 Campus: ${selectedProperty}\n👤 Guest: ${selectedVisitForBadge.visitorName} (${selectedVisitForBadge.company || "Guest"})\n🔑 Pass Token: ${selectedVisitForBadge.passId}\n🚪 Zone: ${selectedVisitForBadge.zone}\n⏰ Window: ${new Date(selectedVisitForBadge.visitStart).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})} - ${new Date(selectedVisitForBadge.visitEnd).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}\n📍 Host: ${selectedVisitForBadge.hostName} · ${selectedVisitForBadge.tenantName}\n\nPresent this digital pass at the reception optical turnstile reader for contactless 18-second transit.`
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black rounded-xl flex items-center justify-center gap-1.5 cursor-pointer shadow-xs transition-all"
                  >
                    <Smartphone size={14} /> WhatsApp Pass
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      const origin = typeof window !== "undefined" ? window.location.origin : "https://www.officex.pro";
                      navigator.clipboard?.writeText?.(
                        `${origin}/vc/badges?pass=${encodeURIComponent(selectedVisitForBadge.passId || "")}&name=${encodeURIComponent(selectedVisitForBadge.visitorName || "")}`
                      );
                      showToast("Digital pass link copied to clipboard!", "success");
                    }}
                    className="px-3.5 py-2.5 border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold rounded-xl cursor-pointer"
                  >
                    Copy Link
                  </button>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="flex-1 py-2.5 bg-slate-900 hover:bg-black text-white text-xs font-black rounded-xl cursor-pointer flex items-center justify-center gap-1.5 shadow-xs"
                  >
                    <Printer size={13} /> Print Thermal Badge
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedVisitForBadge(null)}
                    className="px-4 py-2.5 border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold rounded-xl cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ───────────────────────────────────────────────────────────────────────── */}
      {/* MODAL: APPROVAL REJECTION REASON (VC-03)                                  */}
      {/* ───────────────────────────────────────────────────────────────────────── */}
      {selectedVisitForApproval && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-md p-6 animate-in fade-in">
            <h4 className="text-base font-black text-slate-900">Reject Visitor Request</h4>
            <p className="text-xs text-slate-500 mt-0.5">
              Please record the audit reason for declining visitor access for <strong>{selectedVisitForApproval.visitorName}</strong>.
            </p>

            <textarea
              value={approvalDecisionReason}
              onChange={e => setApprovalDecisionReason(e.target.value)}
              placeholder="e.g. Host unavailable, meeting rescheduled, or security concern..."
              className="mt-4 w-full h-24 p-3 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-red-500"
            />

            <div className="flex gap-2 justify-end mt-4">
              <button
                type="button"
                onClick={() => setSelectedVisitForApproval(null)}
                className="px-4 py-2 border border-slate-200 text-slate-700 text-xs font-bold rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleApprovalDecision("rejected")}
                className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white text-xs font-black rounded-xl cursor-pointer shadow-xs"
              >
                Confirm Rejection
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ───────────────────────────────────────────────────────────────────────── */}
      {/* MODAL: FEATURE RESTRICTION / TIER UPGRADE MODAL                           */}
      {/* ───────────────────────────────────────────────────────────────────────── */}
      {showUpgradeModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-md p-6 sm:p-7 animate-in fade-in space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-600 flex items-center justify-center">
              <Lock size={24} />
            </div>
            <div>
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-black uppercase tracking-wider mb-2">
                Speed-Gate Pro Tier Required
              </div>
              <h4 className="text-lg font-black text-slate-900">
                {showUpgradeModal} is Restricted
              </h4>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                This operational capability is reserved for the <strong>Speed-Gate Pro Plan (₹2,999/month)</strong>. Your current Front-Desk Starter license includes lobby reception check-in, host alerts, and pre-registration passes.
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
              <div className="font-bold text-slate-800 text-[11px] uppercase tracking-wider">Unlocked with Pro Tier:</div>
              <div className="flex items-center gap-2 text-slate-700">
                <Check size={13} className="text-[#0D7B6C] shrink-0" />
                <span>Optical Turnstile Barrier Relays (Gunnebo, Boon Edam)</span>
              </div>
              <div className="flex items-center gap-2 text-slate-700">
                <Check size={13} className="text-[#0D7B6C] shrink-0" />
                <span>Contractor Safety Work Permits (PTW) Gatekeeper</span>
              </div>
              <div className="flex items-center gap-2 text-slate-700">
                <Check size={13} className="text-[#0D7B6C] shrink-0" />
                <span>Live Emergency Evacuation Roll-Call Muster</span>
              </div>
              <div className="flex items-center gap-2 text-slate-700">
                <Check size={13} className="text-[#0D7B6C] shrink-0" />
                <span>Immediate Turnstile Barricade Watchlist</span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setShowUpgradeModal(null)}
                className="px-4 py-2.5 border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold rounded-xl cursor-pointer"
              >
                Dismiss
              </button>
              <a
                href="/operate/pricing?mode=standalone&module=visitor"
                className="px-5 py-2.5 bg-[#0D7B6C] hover:bg-[#0A6357] text-white text-xs font-black rounded-xl transition-all shadow-md shadow-[#0D7B6C]/25 flex items-center gap-1.5 cursor-pointer"
              >
                <span>Upgrade to Pro (₹2,999/mo)</span>
                <ArrowRight size={13} />
              </a>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}

