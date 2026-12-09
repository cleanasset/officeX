"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import {
  Users,
  Plus,
  Search,
  Building2,
  FileText,
  Mail,
  Phone,
  RefreshCw,
  ArrowRight,
  ShieldCheck,
  Copy,
  Check,
  X,
  ExternalLink,
  Printer,
  Download,
  Share2,
  Calendar,
  DollarSign,
  Layers,
  MapPin,
  Receipt,
  Lock,
  Clock,
  Sparkles,
  Info,
  MessageCircle,
} from "lucide-react";
import Sidebar from "@/components/Sidebar";
import Topbar from "@/components/Topbar";
import MobileBottomNav from "@/components/MobileBottomNav";
import PropertyHierarchyModal, {
  HierarchyTab,
} from "@/components/rent-roll/PropertyHierarchyModal";
import { useWizardDraftResume } from "@/lib/rent-roll/wizard-draft";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import { copyAsyncTextToClipboard } from "@/lib/clipboard";

function formatINR(val: number) {
  if (!val || val === 0) return "₹0.00";
  if (val >= 10000000) {
    return `₹${(val / 10000000).toFixed(2)} Cr`;
  }
  if (val >= 100000) {
    return `₹${(val / 100000).toFixed(2)} L`;
  }
  return `₹${val.toLocaleString("en-IN")}`;
}

export default function TenantDirectoryPage() {
  const [tenants, setTenants] = useState<any[]>([]);
  const [properties, setProperties] = useState<any[]>([]);
  const [selectedPropertyId, setSelectedPropertyId] = useState<string>(() => {
    if (typeof window !== "undefined") {
      return localStorage.getItem("officex_selected_property") || "all";
    }
    return "all";
  });
  const [selectedPropertyName, setSelectedPropertyName] = useState<string>(() => {
    if (typeof window !== "undefined") {
      return localStorage.getItem("officex_selected_property_name") || "All Properties";
    }
    return "All Properties";
  });
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [hierarchyModalOpen, setHierarchyModalOpen] = useState(false);
  const [hierarchyTab, setHierarchyTab] = useState<HierarchyTab>("tenant");
  const [contractModalTarget, setContractModalTarget] = useState<{ propertyId?: string; occupantId?: string }>({});

  const openContractSetupForTenant = (tenant: any) => {
    setSelectedTenantDetails(null);
    setContractModalTarget({
      propertyId: tenant?.property_id || undefined,
      occupantId: tenant?.id || undefined,
    });
    setHierarchyTab("contract");
    setHierarchyModalOpen(true);
  };

  // Restore wizard if page is refreshed in the middle of step 2, 3, etc.
  useWizardDraftResume(setHierarchyModalOpen, setHierarchyTab);

  // Detailed Lease & Tenant Structuring Modal
  const [selectedTenantDetails, setSelectedTenantDetails] = useState<any | null>(null);

  // Executed Contract Document / PDF Viewer Modal
  const [contractViewerOpen, setContractViewerOpen] = useState(false);
  const [contractToView, setContractToView] = useState<any | null>(null);

  // Tenant Sharable Link State & Subscription Verification
  const [copiedTenantId, setCopiedTenantId] = useState<string | null>(null);
  const [copySuccessToast, setCopySuccessToast] = useState<string | null>(null);
  const [subscriptionGateModalOpen, setSubscriptionGateModalOpen] = useState(false);

  const checkIsSubscribed = (): boolean => {
    if (typeof window !== "undefined") {
      const email = (localStorage.getItem("officex_user_email") || "").toLowerCase().trim();
      const isAdmin =
        email === "admin@gmail.com" ||
        email === "medistationlifecare@gmail.com" ||
        localStorage.getItem("officex_admin") === "1" ||
        localStorage.getItem("officex_role") === "super_admin" ||
        localStorage.getItem("officex_user_role") === "super_admin";
      if (isAdmin) return true;
      if (!email) return false;

      const userSub = localStorage.getItem(`officex_sub_${email}`);
      if (userSub === "inactive" || userSub === "false" || userSub === "none") {
        return false;
      }
      if (userSub === "active") {
        return true;
      }

      const ownerSub = localStorage.getItem("officex_owner_subscribed");
      const rentrollSub = localStorage.getItem("officex_rentroll_subscribed");
      const sub = localStorage.getItem("officex_subscription");
      const subStatus = localStorage.getItem("officex_subscription_status");
      return (
        sub === "active" &&
        (subStatus === "active" || ownerSub === "true" || rentrollSub === "true")
      );
    }
    return false;
  };

  const [isSubscribed, setIsSubscribed] = useState<boolean>(() => checkIsSubscribed());

  useEffect(() => {
    const updateSub = () => setIsSubscribed(checkIsSubscribed());
    updateSub();
    if (typeof window !== "undefined") {
      window.addEventListener("focus", updateSub);
      window.addEventListener("storage", updateSub);
      return () => {
        window.removeEventListener("focus", updateSub);
        window.removeEventListener("storage", updateSub);
      };
    }
  }, []);

  const formatPhoneForWhatsApp = (rawPhone?: string): string => {
    if (!rawPhone) return "";
    const clean = rawPhone.replace(/\D/g, "");
    if (clean.length === 10) return `91${clean}`;
    return clean;
  };

  const [inviteTokenCache, setInviteTokenCache] = useState<Record<string, string>>({});

  const fetchOnDemandInviteToken = async (tenantId: string): Promise<string | null> => {
    if (!tenantId) return null;
    if (inviteTokenCache[tenantId]) return inviteTokenCache[tenantId];
    try {
      const res = await fetch("/api/rent-roll/tenants/invite", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({ tenant_id: tenantId }),
      });
      const json = await res.json();
      if (res.ok && json.invite_token) {
        setInviteTokenCache((prev) => ({ ...prev, [tenantId]: json.invite_token }));
        return json.invite_token;
      }
    } catch {}
    return null;
  };

  const getTenantSharableLink = (t: any, explicitToken?: string | null) => {
    const origin = typeof window !== "undefined" && window.location.origin ? window.location.origin : "";
    const cachedTok = explicitToken || t?.invite_token || (t?.id ? inviteTokenCache[t.id] : "");
    if (cachedTok) {
      return `${origin}/invite?token=${encodeURIComponent(cachedTok)}`;
    }
    const matchedProp = properties.find((p) => p.id === t?.property_id);
    const storedProp = typeof window !== "undefined" ? localStorage.getItem("officex_active_property") || localStorage.getItem("officex_company_name") || "" : "";
    const prop = t?.property_name || matchedProp?.property_name || storedProp || properties[0]?.property_name || "Commercial Centre";
    const name = t?.tenant_name || t?.occupant_name || "Tenant";
    const email = t?.email || "";
    const propId = t?.property_id || matchedProp?.id || "";
    const area = t?.area_sqft || matchedProp?.total_leasable_area_sqft || "";
    const unit = t?.unit_number || t?.space_code || "";
    const ownerName = typeof window !== "undefined" ? (localStorage.getItem("officex_company_name") || localStorage.getItem("officex_brand_name") || "Commercial Asset Owner") : "Commercial Asset Owner";

    const occupantId = t?.id || "";
    const inviteToken = occupantId ? `t_${String(occupantId).slice(0, 8)}` : "t_portal";

    const queryParts = [
      "role=tenant",
      `mgr=${encodeURIComponent(name)}`,
      `tenant=${encodeURIComponent(name)}`,
      `prop=${encodeURIComponent(prop)}`,
      `email=${encodeURIComponent(email)}`,
      `owner_sub=${isSubscribed ? "1" : "0"}`,
      `invite=${encodeURIComponent(inviteToken)}`,
    ];
    if (occupantId) queryParts.push(`occupant_id=${encodeURIComponent(occupantId)}`);
    if (propId) queryParts.push(`prop_id=${encodeURIComponent(propId)}`);
    if (area) queryParts.push(`area=${encodeURIComponent(area)}`);
    if (unit) queryParts.push(`unit=${encodeURIComponent(unit)}`);
    if (ownerName) queryParts.push(`owner=${encodeURIComponent(ownerName)}`);

    return `${origin}/invite?${queryParts.join("&")}`;
  };

  const getTenantWhatsAppUrl = (t: any, explicitToken?: string | null) => {
    const link = getTenantSharableLink(t, explicitToken);
    const name = t?.tenant_name || t?.occupant_name || "Tenant";
    const matchedProp = properties.find((p) => p.id === t?.property_id);
    const storedProp = typeof window !== "undefined" ? localStorage.getItem("officex_active_property") || localStorage.getItem("officex_company_name") || "" : "";
    const prop = t?.property_name || matchedProp?.property_name || storedProp || properties[0]?.property_name || "Commercial Centre";
    const phone = formatPhoneForWhatsApp(t?.phone);
    const message = `Hi ${name}, here is your corporate tenant self-service portal access link for ${prop}:\n\n${link}\n\nYou can log in to view GST invoices, rent schedules, payment receipts, and submit facility tickets.`;
    return `https://api.whatsapp.com/send?${phone ? `phone=${phone}&` : ""}text=${encodeURIComponent(message)}`;
  };

  const getTenantMailtoUrl = (t: any, explicitToken?: string | null) => {
    const link = getTenantSharableLink(t, explicitToken);
    const name = t?.tenant_name || t?.occupant_name || "Tenant";
    const matchedProp = properties.find((p) => p.id === t?.property_id);
    const storedProp = typeof window !== "undefined" ? localStorage.getItem("officex_active_property") || localStorage.getItem("officex_company_name") || "" : "";
    const prop = t?.property_name || matchedProp?.property_name || storedProp || properties[0]?.property_name || "Commercial Centre";
    const subject = `Corporate Tenant Portal Access - ${prop}`;
    const body = `Dear ${name},\n\nPlease access your corporate tenant self-service portal using the secure link below:\n\n${link}\n\nVia this portal, you can:\n• View and download executed lease agreements\n• Access statutory GST invoices and rent receipts\n• Submit and track facility maintenance requests\n\nBest regards,\n${prop} Commercial Asset Management`;
    return `mailto:${t?.email || ""}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  };

  const handleShareTenantAction = async (
    t: any,
    channel: "whatsapp" | "email",
    e: React.MouseEvent
  ) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isSubscribed) {
      setSubscriptionGateModalOpen(true);
      return;
    }
    const popup =
      channel === "whatsapp" && typeof window !== "undefined"
        ? window.open("about:blank", "_blank")
        : null;
    if (popup) popup.opener = null;

    const tok = await fetchOnDemandInviteToken(t?.id);
    const targetUrl =
      channel === "whatsapp" ? getTenantWhatsAppUrl(t, tok) : getTenantMailtoUrl(t, tok);
    if (typeof window !== "undefined") {
      if (channel === "whatsapp") {
        if (popup && !popup.closed) {
          popup.location.replace(targetUrl);
        } else {
          window.open(targetUrl, "_blank", "noopener,noreferrer");
        }
      } else {
        window.location.href = targetUrl;
      }
    }
  };

  const handleCopyTenantLink = async (t: any, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!isSubscribed) {
      setSubscriptionGateModalOpen(true);
      return;
    }
    const copied = await copyAsyncTextToClipboard(async () => {
      const tok = await fetchOnDemandInviteToken(t?.id);
      return getTenantSharableLink(t, tok) || null;
    });
    if (copied) {
      setCopiedTenantId(t.id);
      setCopySuccessToast(`✓ Sharable tenant portal link for ${t.tenant_name || t.occupant_name} copied!`);
      setTimeout(() => {
        setCopiedTenantId(null);
        setCopySuccessToast(null);
      }, 3500);
    }
  };

  const handleOpenContractViewer = (t: any, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setContractToView(t);
    setContractViewerOpen(true);
  };

  const handleOpenTenantDetails = (t: any) => {
    setSelectedTenantDetails(t);
  };

  useEffect(() => {
    fetchData();

    if (typeof window !== "undefined") {
      const savedScopeId = localStorage.getItem("officex_selected_property") || "all";
      const savedScopeName = localStorage.getItem("officex_selected_property_name") || "All Properties";
      setSelectedPropertyId(savedScopeId);
      setSelectedPropertyName(savedScopeName);

      const handlePropUpdate = (e: any) => {
        const pId = e.detail?.propertyId || "all";
        const pName = e.detail?.propertyName || "All Properties";
        setSelectedPropertyId(pId);
        setSelectedPropertyName(pName);
      };

      window.addEventListener("officex-property-change", handlePropUpdate);
      return () => window.removeEventListener("officex-property-change", handlePropUpdate);
    }
  }, []);

  const fetchData = async () => {
    try {
      setLoading(true);
      const authHeaders = getClientAuthHeaders();

      const [tenantsRes, propsRes] = await Promise.all([
        fetch("/api/rent-roll/tenants", { headers: authHeaders }).catch(() => null),
        fetch("/api/rent-roll/properties", { headers: authHeaders }).catch(() => null),
      ]);

      if (propsRes && propsRes.ok) {
        const pJson = await propsRes.json();
        if (Array.isArray(pJson.data)) {
          setProperties(pJson.data);
        }
      }

      if (tenantsRes && tenantsRes.ok) {
        const tJson = await tenantsRes.json();
        if (Array.isArray(tJson.data)) {
          setTenants(tJson.data);
        }
      }
    } catch (e) {
      console.error(e);
      setTenants([]);
    } finally {
      setLoading(false);
    }
  };

  const handlePagePropertyChange = (val: string) => {
    setSelectedPropertyId(val);
    const found = properties.find((p) => p.id === val || p.property_name === val);
    const pName = found ? (found.property_name || found.name) : val === "all" ? "All Properties" : val;
    setSelectedPropertyName(pName);
    if (typeof window !== "undefined") {
      localStorage.setItem("officex_selected_property", val);
      localStorage.setItem("officex_selected_property_name", pName);
      window.dispatchEvent(
        new CustomEvent("officex-property-change", {
          detail: { propertyId: val, propertyName: pName },
        })
      );
    }
  };

  const filteredTenants = tenants.filter((t) => {
    const q = searchQuery.toLowerCase();
    const matchesSearch =
      !q ||
      (t.tenant_name && t.tenant_name.toLowerCase().includes(q)) ||
      (t.trade_name && t.trade_name.toLowerCase().includes(q)) ||
      (t.pan && t.pan.toLowerCase().includes(q));

    let matchesProp = true;
    if (selectedPropertyId && selectedPropertyId !== "all") {
      const pId = selectedPropertyId.toLowerCase();
      const pName = selectedPropertyName.toLowerCase();
      const tPropId = (t.property_id || "").toLowerCase();
      const tPropName = (t.property_name || "").toLowerCase();

      const targetPropObj = properties.find(
        (p) => p.id === selectedPropertyId || (p.property_name && p.property_name.toLowerCase() === pName)
      );
      const targetId = (targetPropObj?.id || "").toLowerCase();
      const targetName = (targetPropObj?.property_name || "").toLowerCase();

      matchesProp =
        (tPropId && (tPropId === pId || tPropId === targetId)) ||
        (tPropName && (tPropName === pId || tPropName === pName || tPropName === targetName || (pName !== "all properties" && tPropName.includes(pName)) || (targetName && tPropName.includes(targetName))));
    }

    return matchesSearch && matchesProp;
  });

  return (
    <div className="flex min-h-screen bg-slate-50 w-full max-w-full overflow-x-hidden font-sans text-slate-900">
      <Sidebar />

      <div className="flex-1 min-w-0 pl-0 md:pl-[260px] flex flex-col max-w-full overflow-x-hidden">
        <Topbar />

        <main className="flex-1 mt-[60px] p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto space-y-6">
          {/* Clipboard Copy Toast */}
          {copySuccessToast && (
            <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-center justify-between text-emerald-800 text-xs font-bold animate-in fade-in shadow-xs">
              <div className="flex items-center gap-2">
                <Check className="w-4 h-4 text-emerald-600" />
                <span>{copySuccessToast}</span>
              </div>
              <button
                onClick={() => setCopySuccessToast(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>
          )}

          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 uppercase tracking-wider">
                <Link href="/properties" className="hover:text-slate-800">Portfolio</Link>
                <span>/</span>
                <span className="text-[#0F8B7D] font-bold">Tenant Directory</span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight mt-1">
                Tenant Directory &amp; Occupants
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                Corporate entities, verified GSTIN/PAN legal masters, lease counterparties, and authorized SPOCs.
              </p>
            </div>

            <div className="flex items-center gap-3">
              <button
                onClick={fetchData}
                className="p-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 transition cursor-pointer"
                title="Refresh Tenants"
              >
                <RefreshCw size={15} className={loading ? "animate-spin text-teal-600" : ""} />
              </button>
              <button
                onClick={() => {
                  setHierarchyTab("tenant");
                  setHierarchyModalOpen(true);
                }}
                className="px-4 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7064] text-white text-xs font-bold shadow-md shadow-teal-700/20 flex items-center gap-2 transition cursor-pointer"
              >
                <Plus size={16} />
                <span>Onboard New Tenant</span>
              </button>
            </div>
          </div>

          {/* If No Properties Registered Yet: Point 8 Requirement */}
          {!loading && properties.length === 0 ? (
            <div className="bg-white rounded-3xl border border-amber-300 p-10 text-center max-w-lg mx-auto shadow-2xs space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-amber-100 text-amber-800 flex items-center justify-center mx-auto shadow-2xs">
                <Building2 size={28} />
              </div>
              <div>
                <h3 className="text-base font-black text-amber-950">
                  No Property Registered Yet
                </h3>
                <p className="text-xs text-amber-900/80 mt-1 max-w-md mx-auto leading-relaxed">
                  You must register a commercial property or tower before adding tenants and executing lease agreements.
                </p>
              </div>
              <button
                onClick={() => {
                  setHierarchyTab("property");
                  setHierarchyModalOpen(true);
                }}
                className="px-5 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7064] text-white text-xs font-bold transition inline-flex items-center gap-2 shadow-md shadow-teal-700/20 cursor-pointer"
              >
                <Plus size={16} />
                <span>Add Property First</span>
              </button>
            </div>
          ) : (
            <>
              {/* Search bar & Registered Property Dropdown */}
              <div className="bg-white p-3 sm:p-4 rounded-2xl border border-slate-200 flex flex-col md:flex-row items-center justify-between gap-3 shadow-2xs">
                <div className="flex flex-col sm:flex-row items-center gap-2.5 w-full md:w-auto">
                  <div className="relative w-full sm:w-72">
                    <Search size={15} className="absolute left-3.5 top-3 text-slate-400" />
                    <input
                      type="text"
                      placeholder="Search tenant name, legal entity, PAN..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:border-teal-600"
                    />
                  </div>

                  {/* Registered Property Dropdown */}
                  <div className="w-full sm:w-auto">
                    <select
                      value={
                        selectedPropertyId === "all"
                          ? "all"
                          : properties.some((p) => p.id === selectedPropertyId)
                          ? selectedPropertyId
                          : properties.find((p) => p.property_name?.toLowerCase() === selectedPropertyName.toLowerCase())?.id || "all"
                      }
                      onChange={(e) => handlePagePropertyChange(e.target.value)}
                      className="w-full sm:w-auto px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:border-teal-600 cursor-pointer"
                    >
                      <option value="all">All Registered Properties ({properties.length})</option>
                      {properties.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.property_name} ({p.city || "Commercial"})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="text-xs text-slate-500 font-semibold self-end md:self-auto">
                  <span className="font-black text-slate-900 bg-slate-100 px-2.5 py-1 rounded-lg">
                    {filteredTenants.length} Occupants Registered
                  </span>
                </div>
              </div>

              {/* Table or Empty State */}
              <div className="bg-white rounded-3xl border border-slate-200/90 overflow-hidden shadow-2xs">
                {loading ? (
                  <div className="p-12 text-center text-slate-400 text-xs font-bold flex flex-col items-center gap-2">
                    <RefreshCw size={24} className="animate-spin text-teal-600" />
                    <span>Loading tenant directory...</span>
                  </div>
                ) : filteredTenants.length === 0 ? (
                  <div className="p-12 sm:p-16 text-center max-w-md mx-auto">
                    <div className="w-14 h-14 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-4">
                      <Users size={28} />
                    </div>
                    <h4 className="text-base font-black text-slate-900">No tenants found</h4>
                    <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                      No corporate occupants registered for the selected property filter.
                    </p>
                    <div className="mt-6 flex items-center justify-center gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          setHierarchyTab("tenant");
                          setHierarchyModalOpen(true);
                        }}
                        className="px-5 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7064] text-white text-xs font-bold transition flex items-center gap-2 shadow-md shadow-teal-700/20 cursor-pointer"
                      >
                        <Plus size={15} />
                        <span>Add Tenant to Property</span>
                      </button>
                    </div>
                  </div>
                ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50/80 border-b border-slate-100 text-[10px] font-black text-slate-400 uppercase tracking-wider">
                      <th className="py-3 px-4">Tenant Entity</th>
                      <th className="py-3 px-4">Associated Property</th>
                      <th className="py-3 px-4">Trade Name</th>
                      <th className="py-3 px-4">PAN / GSTIN</th>
                      <th className="py-3 px-4">Leased Unit</th>
                      <th className="py-3 px-4">Portal Status</th>
                      <th className="py-3 px-4 text-right whitespace-nowrap">Share Tenant Portal Link &amp; Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredTenants.map((t) => (
                      <tr
                        key={t.id}
                        onClick={() => handleOpenTenantDetails(t)}
                        title="Click to view tenant & building lease details"
                        className="hover:bg-teal-50/40 transition cursor-pointer group"
                      >
                        <td className="py-3.5 px-4">
                          <div className="font-black text-slate-900 group-hover:text-teal-900 transition flex items-center gap-2">
                            <span>{t.tenant_name || t.occupant_name}</span>
                            <span className="text-[10px] text-teal-700 font-semibold opacity-0 group-hover:opacity-100 transition">
                              (View Details)
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-400">{t.email || "—"}</div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-1.5 font-bold text-slate-800">
                            <Building2 size={13} className="text-teal-600 shrink-0" />
                            <span>{t.property_name || "Commercial Centre"}</span>
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-slate-700 font-semibold">
                          {t.trade_name || t.occupant_name || "—"}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-[11px] text-slate-600">
                          {t.pan || t.pan_number || "—"}
                        </td>
                        <td className="py-3.5 px-4 text-slate-600 font-medium">
                          {t.contract_id && t.unit_number && t.unit_number !== "--"
                            ? t.unit_number
                            : t.contract_id && t.space_code && t.space_code !== "--"
                            ? t.space_code
                            : (
                              <span className="text-[11px] text-amber-700 font-semibold">Pending Contract</span>
                            )}
                        </td>
                        <td className="py-3.5 px-4">
                          {t.contract_id && (t.is_activated || t.portal_status === "active" || t.lease_status === "Active Lease" || t.status === "active") ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-50 text-emerald-800 border border-emerald-200">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                              Live on OfficeX
                            </span>
                          ) : !t.contract_id ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-amber-50 text-amber-800 border border-amber-200">
                              <Clock size={10} className="text-amber-600" />
                              Contract Pending
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-amber-50 text-amber-800 border border-amber-200">
                              <Clock size={10} className="text-amber-600" />
                              Pending Acceptance
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center justify-end gap-1.5 flex-nowrap">
                            {/* Tenant Portal Link Share Group */}
                            {isSubscribed ? (
                              <div className="inline-flex items-center gap-1 bg-slate-50 border border-slate-200/90 rounded-xl px-2 py-1 shadow-2xs">
                                <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 flex items-center gap-1 mr-1">
                                  <Share2 size={11} className="text-[#0F8B7D]" />
                                  <span>Portal Link:</span>
                                </span>

                                {/* WhatsApp Share Button */}
                                <a
                                  href={getTenantWhatsAppUrl(t)}
                                  onClick={(e) => void handleShareTenantAction(t, "whatsapp", e)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] transition inline-flex items-center gap-1 cursor-pointer shadow-2xs whitespace-nowrap"
                                  title={`Share Tenant Portal link via WhatsApp to ${t.tenant_name || t.occupant_name}`}
                                >
                                  <MessageCircle size={12} />
                                  <span>WhatsApp</span>
                                </a>

                                {/* Email Share Button */}
                                <a
                                  href={getTenantMailtoUrl(t)}
                                  onClick={(e) => void handleShareTenantAction(t, "email", e)}
                                  className="px-2 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold text-[11px] transition inline-flex items-center gap-1 cursor-pointer shadow-2xs whitespace-nowrap"
                                  title={`Send Tenant Portal invite email to ${t.email || t.tenant_name}`}
                                >
                                  <Mail size={12} />
                                  <span>Email</span>
                                </a>

                                {/* Copy Tenant Portal Link */}
                                <button
                                  type="button"
                                  onClick={(e) => handleCopyTenantLink(t, e)}
                                  className="px-2 py-1 rounded-lg bg-white hover:bg-slate-100 text-slate-700 font-bold text-[11px] transition inline-flex items-center gap-1 cursor-pointer border border-slate-200 whitespace-nowrap"
                                  title="Copy Tenant Portal Invite Link"
                                >
                                  <Copy size={11} className={copiedTenantId === t.id ? "text-emerald-600" : "text-slate-500"} />
                                  <span>{copiedTenantId === t.id ? "Copied!" : "Copy Link"}</span>
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSubscriptionGateModalOpen(true);
                                }}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 font-bold text-[11px] transition shadow-2xs cursor-pointer whitespace-nowrap"
                                title="Tenant Portal dispatching is a Pro feature. Click to unlock."
                              >
                                <Lock size={12} className="text-amber-700" />
                                <span>Portal Link: Pro Locked</span>
                              </button>
                            )}

                            {/* View Executed Contract or Complete Contract Setup */}
                            {t.contract_id ? (
                              <button
                                type="button"
                                onClick={(e) => handleOpenContractViewer(t, e)}
                                className="px-2.5 py-1.5 rounded-xl bg-teal-50 hover:bg-teal-100 border border-teal-200 text-[#0F8B7D] font-bold text-xs transition inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                                title="View Executed Commercial Lease Contract"
                              >
                                <FileText size={12} />
                                <span>Contract →</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openContractSetupForTenant(t);
                                }}
                                className="px-2.5 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 font-bold text-xs transition inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                                title="Complete Step 3 Commercial Lease Contract"
                              >
                                <FileText size={12} />
                                <span>Add Contract →</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          </>
          )}
        </main>

        {/* ------------------------------------------------------------- */}
        {/* MODAL 1: TENANT & BUILDING LEASE STRUCTURE MODAL               */}
        {/* ------------------------------------------------------------- */}
        {selectedTenantDetails && (
          <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in">
            <div className="bg-white rounded-3xl max-w-2xl w-full border border-slate-200 shadow-2xl p-6 max-h-[90vh] overflow-y-auto space-y-5">
              {/* Modal Header */}
              <div className="flex items-center justify-between border-b border-slate-100 pb-4">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-teal-50 border border-teal-200 text-teal-800 flex items-center justify-center shrink-0">
                    <Users size={22} />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-black uppercase tracking-wider text-teal-700">
                        Corporate Tenant Master
                      </span>
                      {selectedTenantDetails.contract_id ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                          {selectedTenantDetails.lease_status || "Active Lease"}
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-200">
                          Pending Lease Contract
                        </span>
                      )}
                    </div>
                    <h2 className="text-xl font-black text-slate-900 tracking-tight mt-0.5">
                      {selectedTenantDetails.tenant_name}
                    </h2>
                    <p className="text-xs text-slate-500 flex items-center gap-1">
                      <Building2 size={12} className="text-slate-400" />
                      {selectedTenantDetails.property_name || "Property"} ·{" "}
                      {selectedTenantDetails.contract_id
                        ? `Unit: ${selectedTenantDetails.unit_number && selectedTenantDetails.unit_number !== "--" ? selectedTenantDetails.unit_number : "Assigned"}`
                        : "Lease Contract Not Yet Assigned"}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedTenantDetails(null)}
                  className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                  title="Close"
                >
                  <X size={20} />
                </button>
              </div>

              {/* Sharable Tenant Portal Link Box */}
              <div className="p-4 rounded-2xl bg-gradient-to-r from-teal-50/80 via-emerald-50/60 to-slate-50 border border-teal-200 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-bold text-teal-900">
                    <Share2 size={14} className="text-teal-700" />
                    <span>Tenant Self-Service Portal Access Link</span>
                  </div>
                  <span className="text-[10px] font-bold text-teal-800 bg-white border border-teal-200 px-2 py-0.5 rounded-md">
                    Instant Share Ready
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={getTenantSharableLink(selectedTenantDetails)}
                    className="flex-1 px-3 py-2 bg-white rounded-xl border border-teal-200 text-xs font-mono text-slate-700 select-all outline-none"
                  />
                </div>

                <div className="flex items-center gap-2 flex-wrap pt-1">
                  {isSubscribed ? (
                    <>
                      <a
                        href={getTenantWhatsAppUrl(selectedTenantDetails)}
                        onClick={(e) => void handleShareTenantAction(selectedTenantDetails, "whatsapp", e)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl transition flex items-center gap-1.5 shrink-0 cursor-pointer shadow-xs"
                        title="Open WhatsApp with pre-filled invitation"
                      >
                        <MessageCircle size={14} />
                        <span>Share via WhatsApp</span>
                      </a>

                      <a
                        href={getTenantMailtoUrl(selectedTenantDetails)}
                        onClick={(e) => void handleShareTenantAction(selectedTenantDetails, "email", e)}
                        className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl transition flex items-center gap-1.5 shrink-0 cursor-pointer shadow-xs"
                        title="Open email client with pre-filled invitation"
                      >
                        <Mail size={14} />
                        <span>Share via Email</span>
                      </a>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setSubscriptionGateModalOpen(true)}
                      className="px-3.5 py-2 bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 text-xs font-bold rounded-xl transition flex items-center gap-1.5 shrink-0 cursor-pointer shadow-xs"
                    >
                      <Lock size={14} className="text-amber-700" />
                      <span>Unlock WhatsApp &amp; Email Dispatch (Pro)</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={(e) => handleCopyTenantLink(selectedTenantDetails, e)}
                    className="px-3.5 py-2 bg-[#0F8B7D] hover:bg-[#0c7064] text-white text-xs font-bold rounded-xl transition flex items-center gap-1.5 shrink-0 cursor-pointer shadow-xs"
                  >
                    {isSubscribed ? <Copy size={14} /> : <Lock size={14} />}
                    <span>{isSubscribed ? (copiedTenantId === selectedTenantDetails.id ? "Copied!" : "Copy Portal Link") : "Unlock Link"}</span>
                  </button>
                </div>

                <p className="text-[11px] text-slate-500">
                  Share this secure link with {selectedTenantDetails.tenant_name || selectedTenantDetails.occupant_name} via WhatsApp or Email. They can log in to view rent receipts, GST invoices, and submit maintenance tickets.
                </p>
              </div>

              {/* Corporate & Contact Master Profile */}
              <div className="space-y-2">
                <h4 className="text-xs font-black uppercase tracking-wider text-slate-400">
                  Tenant Corporate &amp; Contact Master
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                    <span className="text-[10px] text-slate-400 block font-semibold">Trade / Brand Name</span>
                    <strong className="text-slate-900 font-bold block mt-0.5 truncate">
                      {selectedTenantDetails.trade_name || selectedTenantDetails.tenant_name || "—"}
                    </strong>
                    <span className="text-[10px] text-slate-500 block truncate">
                      {selectedTenantDetails.industry_sector || "Commercial Lessee"}
                    </span>
                  </div>

                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                    <span className="text-[10px] text-slate-400 block font-semibold">Primary Email</span>
                    <strong className="text-slate-900 font-bold block mt-0.5 break-all">
                      {selectedTenantDetails.email || "—"}
                    </strong>
                    <span className="text-[10px] text-slate-500">Authorized Portal Email</span>
                  </div>

                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                    <span className="text-[10px] text-slate-400 block font-semibold">Contact Phone</span>
                    <strong className="text-slate-900 font-bold block mt-0.5">
                      {selectedTenantDetails.phone || "—"}
                    </strong>
                    <span className="text-[10px] text-slate-500 block truncate">
                      {selectedTenantDetails.alt_contact_name
                        ? `Alt: ${selectedTenantDetails.alt_contact_name}${selectedTenantDetails.alt_contact_phone ? ` (${selectedTenantDetails.alt_contact_phone})` : ""}`
                        : selectedTenantDetails.occupant_code || "SPOC Contact"}
                    </span>
                  </div>

                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                    <span className="text-[10px] text-slate-400 block font-semibold">Authorized Signatory &amp; CIN</span>
                    <strong className="text-slate-900 font-bold block mt-0.5 truncate">
                      {selectedTenantDetails.signatory_name
                        ? `${selectedTenantDetails.signatory_name}${selectedTenantDetails.signatory_designation ? ` (${selectedTenantDetails.signatory_designation})` : ""}`
                        : "—"}
                    </strong>
                    <span className="text-[10px] text-slate-500 font-mono block truncate">
                      {selectedTenantDetails.cin_number || selectedTenantDetails.cin || "CIN Not Provided"}
                    </span>
                  </div>
                </div>

                {selectedTenantDetails.address && (
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-xs flex items-start gap-2">
                    <MapPin size={14} className="text-teal-600 shrink-0 mt-0.5" />
                    <div>
                      <span className="text-[10px] text-slate-400 font-semibold uppercase tracking-wider block">
                        Registered / Billing Address
                      </span>
                      <span className="text-slate-800 font-medium leading-relaxed">
                        {selectedTenantDetails.address}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {!selectedTenantDetails.contract_id && (
                <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                  <div className="flex items-start gap-2.5">
                    <Info size={16} className="text-amber-700 shrink-0 mt-0.5" />
                    <div>
                      <strong className="text-amber-950 font-black block">
                        Lease Contract Not Executed Yet (Step 3 Pending)
                      </strong>
                      <p className="text-[11px] text-amber-900/80 mt-0.5 leading-relaxed">
                        Tenant profile is saved, but space allocation, rent, CAM, deposit, and tenure have not been submitted in Step 3 (Lease Contract).
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openContractSetupForTenant(selectedTenantDetails)}
                    className="px-3.5 py-2 rounded-xl bg-amber-900 hover:bg-slate-900 text-white font-bold text-xs transition inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <span>Complete Lease Contract</span>
                    <ArrowRight size={13} />
                  </button>
                </div>
              )}

              {/* Building & Demarcated Space Specifications */}
              <div className="space-y-2">
                <h4 className="text-xs font-black uppercase tracking-wider text-slate-400">
                  Building &amp; Demarcated Space
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                    <span className="text-[10px] text-slate-400 block font-semibold">Building Name</span>
                    <strong className="text-slate-900 font-bold block mt-0.5">
                      {selectedTenantDetails.property_name || "Main Building"}
                    </strong>
                    <span className="text-[10px] text-slate-500">
                      {selectedTenantDetails.contract_id
                        ? "Active Portfolio"
                        : selectedTenantDetails.property_total_sqft
                        ? `${Number(selectedTenantDetails.property_total_sqft).toLocaleString("en-IN")} sq.ft asset`
                        : "Registered Property"}
                    </span>
                  </div>

                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                    <span className="text-[10px] text-slate-400 block font-semibold">Demarcated Space</span>
                    <strong className="text-slate-900 font-bold block mt-0.5">
                      {selectedTenantDetails.contract_id && selectedTenantDetails.unit_number && selectedTenantDetails.unit_number !== "--"
                        ? selectedTenantDetails.unit_number
                        : "Pending Allocation"}
                    </strong>
                    <span className="text-[10px] text-teal-700 font-mono">
                      {selectedTenantDetails.contract_id && selectedTenantDetails.space_code && selectedTenantDetails.space_code !== "--"
                        ? selectedTenantDetails.space_code
                        : "Select in Step 3"}
                    </span>
                  </div>

                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                    <span className="text-[10px] text-slate-400 block font-semibold">Leasable Area</span>
                    <strong className="text-slate-900 font-bold block mt-0.5">
                      {selectedTenantDetails.area_sqft ? `${Number(selectedTenantDetails.area_sqft).toLocaleString("en-IN")} sqft` : "Not Allocated"}
                    </strong>
                    <span className="text-[10px] text-emerald-600 font-bold">
                      {selectedTenantDetails.area_sqft
                        ? "Allocated Capacity"
                        : selectedTenantDetails.property_total_sqft
                        ? `Asset Total: ${Number(selectedTenantDetails.property_total_sqft).toLocaleString("en-IN")} sqft`
                        : "Pending Contract"}
                    </span>
                  </div>

                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                    <span className="text-[10px] text-slate-400 block font-semibold">PAN / GSTIN</span>
                    <strong className="text-slate-900 font-mono font-bold block mt-0.5">
                      {selectedTenantDetails.pan || "—"}
                    </strong>
                    <span className="text-[10px] text-slate-500 font-mono">
                      {selectedTenantDetails.gstin || "—"}
                    </span>
                  </div>
                </div>
              </div>

              {/* How the Lease is Done: Commercial Financial Terms */}
              <div className="space-y-2">
                <h4 className="text-xs font-black uppercase tracking-wider text-slate-400">
                  How Lease is Done (Financial &amp; Legal Structure)
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Monthly Base Rent</span>
                    <p className="text-base font-black text-slate-900 mt-1">
                      {selectedTenantDetails.base_rent_rate ? `₹${Number(selectedTenantDetails.base_rent_rate).toLocaleString("en-IN")} / mo` : "—"}
                    </p>
                    <p className="text-[10px] text-slate-500 mt-0.5 font-medium">
                      {selectedTenantDetails.contract_id ? "As specified in contract" : "Pending Step 3 Contract"}
                    </p>
                  </div>

                  <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">CAM &amp; Maintenance</span>
                    <p className="text-base font-black text-slate-900 mt-1">
                      {!selectedTenantDetails.contract_id
                        ? "—"
                        : selectedTenantDetails.cam_rate
                        ? `₹${Number(selectedTenantDetails.cam_rate).toLocaleString("en-IN")} / mo`
                        : "Nil / Included"}
                    </p>
                    <p className="text-[10px] text-slate-500 mt-0.5 font-medium">
                      {!selectedTenantDetails.contract_id
                        ? "Pending Step 3 Contract"
                        : selectedTenantDetails.parking_rate > 0
                        ? `Parking: ₹${Number(selectedTenantDetails.parking_rate).toLocaleString("en-IN")} / mo`
                        : "Monthly common area upkeep"}
                    </p>
                  </div>

                  <div className="p-3.5 bg-teal-50 border border-teal-200 rounded-xl">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-teal-800">Gross Billed Rent (with GST)</span>
                    <p className="text-base font-black text-teal-900 mt-1">
                      {selectedTenantDetails.gross_monthly_rent ? `₹${Number(selectedTenantDetails.gross_monthly_rent).toLocaleString("en-IN")} / mo` : "—"}
                    </p>
                    <p className="text-[10px] text-teal-700 mt-0.5 font-medium">
                      {selectedTenantDetails.contract_id && selectedTenantDetails.tds_deducted > 0
                        ? `Net Receivable: ₹${Number(selectedTenantDetails.net_monthly_receivable || 0).toLocaleString("en-IN")} / mo (after TDS)`
                        : "Incl. Base + CAM + Parking + 18% GST"}
                    </p>
                  </div>

                  <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Security Deposit (IFRSD)</span>
                    <p className="text-base font-black text-slate-900 mt-1">
                      {selectedTenantDetails.deposit_amount_inr ? `₹${Number(selectedTenantDetails.deposit_amount_inr).toLocaleString("en-IN")}` : "—"}
                    </p>
                    <p className="text-[10px] text-emerald-600 mt-0.5 font-bold">
                      {selectedTenantDetails.contract_id ? "Held in Escrow / Custody" : "Pending Step 3 Contract"}
                    </p>
                  </div>

                  <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Term &amp; Lock-in Period</span>
                    <p className="text-base font-black text-slate-900 mt-1">
                      {!selectedTenantDetails.contract_id
                        ? "—"
                        : selectedTenantDetails.lock_in_months
                        ? `${selectedTenantDetails.lock_in_months} Months Lock-in`
                        : "No Lock-in"}
                    </p>
                    <p className="text-[10px] text-slate-500 mt-0.5">
                      {selectedTenantDetails.start_date && selectedTenantDetails.end_date
                        ? `${selectedTenantDetails.start_date} to ${selectedTenantDetails.end_date}`
                        : "Pending Step 3 Contract"}
                    </p>
                  </div>

                  <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Annual Escalation</span>
                    <p className="text-base font-black text-slate-900 mt-1">
                      {!selectedTenantDetails.contract_id
                        ? "—"
                        : selectedTenantDetails.escalation_value
                        ? `${selectedTenantDetails.escalation_value} Step-up`
                        : "None (Fixed)"}
                    </p>
                    <p className="text-[10px] text-slate-500 mt-0.5">
                      {selectedTenantDetails.contract_id
                        ? `${selectedTenantDetails.escalation_frequency || "Annual"} contractual step-up`
                        : "Pending Step 3 Contract"}
                    </p>
                  </div>
                </div>
              </div>

              {/* Modal Actions */}
              <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-3">
                {selectedTenantDetails.contract_id ? (
                  <button
                    type="button"
                    onClick={() => {
                      handleOpenContractViewer(selectedTenantDetails);
                    }}
                    className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7064] text-white text-xs font-bold transition flex items-center justify-center gap-2 cursor-pointer shadow-xs"
                  >
                    <FileText size={14} />
                    <span>View Contract Document (PDF)</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => openContractSetupForTenant(selectedTenantDetails)}
                    className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7064] text-white text-xs font-bold transition flex items-center justify-center gap-2 cursor-pointer shadow-xs"
                  >
                    <span>Create Lease Contract</span>
                    <ArrowRight size={14} />
                  </button>
                )}

                <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
                  <button
                    type="button"
                    onClick={(e) => handleCopyTenantLink(selectedTenantDetails, e)}
                    className={`px-4 py-2.5 rounded-xl border text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                      isSubscribed
                        ? "border-slate-200 text-slate-700 hover:bg-slate-50"
                        : "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
                    }`}
                  >
                    {isSubscribed ? <Copy size={13} /> : <Lock size={13} className="text-amber-600" />}
                    <span>{isSubscribed ? (copiedTenantId === selectedTenantDetails.id ? "Copied!" : "Copy Sharable Link") : "Pro Link (Locked)"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedTenantDetails(null)}
                    className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ------------------------------------------------------------- */}
        {/* MODAL 2: EXECUTED CONTRACT DOCUMENT / PDF VIEWER MODAL        */}
        {/* ------------------------------------------------------------- */}
        {contractViewerOpen && contractToView && (() => {
          const viewerTenantName = contractToView.tenant_name || contractToView.occupant_name || "Corporate Lessee";
          const viewerPropertyName = contractToView.property_name || (typeof window !== "undefined" ? localStorage.getItem("officex_active_property") : "") || "Commercial Property";
          const viewerSpaceName = contractToView.space_name || contractToView.unit || "Demised Unit";
          const viewerArea = contractToView.area_sqft || contractToView.chargeable_area_sqft || "Demised Area";
          const viewerLessor = (typeof window !== "undefined" ? localStorage.getItem("officex_brand_name") || localStorage.getItem("officex_company_name") || localStorage.getItem("officex_property_spv") : "") || "Commercial Property Asset SPV";
          const viewerPan = contractToView.pan_number || "PAN-REGISTERED";

          return (
            <div className="fixed inset-0 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 z-50 animate-in fade-in">
              <div className="bg-white rounded-3xl max-w-4xl w-full border border-slate-200 shadow-2xl flex flex-col max-h-[94vh] overflow-hidden">
                {/* Top Navigation Bar with Prominent Close Button */}
                <div className="px-6 py-4 border-b border-slate-200 bg-slate-50/90 flex items-center justify-between gap-3 shrink-0">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-800 flex items-center justify-center shrink-0">
                      <FileText size={20} />
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-base font-black text-slate-900">
                          Commercial Lease Agreement — {viewerSpaceName}, {viewerPropertyName}
                        </h3>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                          Legally Executed &amp; Stamp Duty Paid
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 font-mono mt-0.5">
                        Document Code: {contractToView.contract_code || "LEAS-2026-0001"} · Registration Authority: Competent Commercial Inspectorate
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {isSubscribed ? (
                      <button
                        type="button"
                        onClick={() => {
                          if (typeof window !== "undefined") window.print();
                        }}
                        className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold transition cursor-pointer shadow-2xs"
                        title="Print or Save as PDF"
                      >
                        <Printer size={13} />
                        <span>Print / Save PDF</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setHierarchyTab("property");
                          setHierarchyModalOpen(true);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black transition cursor-pointer shadow-xs"
                        title="Pro Subscription required to download official deed"
                      >
                        <Lock size={13} />
                        <span>Subscribe to Download / Print PDF</span>
                      </button>
                    )}

                    {/* Prominent Close Button */}
                    <button
                      type="button"
                      onClick={() => setContractViewerOpen(false)}
                      className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 hover:text-slate-900 transition cursor-pointer flex items-center gap-1.5 text-xs font-bold"
                      title="Close Contract Viewer"
                    >
                      <X size={18} />
                      <span className="hidden sm:inline">Close</span>
                    </button>
                  </div>
                </div>

                {/* Scrollable Document Sheet with Canonical Commercial Legal Formatting matching templates */}
                <div className="flex-1 p-4 sm:p-8 bg-slate-100 overflow-y-auto relative">
                  {!isSubscribed && (
                    <div className="sticky top-0 z-20 mb-4 p-4 rounded-2xl bg-amber-500 text-slate-950 border border-amber-600 shadow-lg flex flex-col sm:flex-row items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <div className="w-9 h-9 rounded-xl bg-slate-950 text-amber-400 flex items-center justify-center shrink-0">
                          <Lock size={18} />
                        </div>
                        <div className="text-left">
                          <div className="font-black text-xs uppercase tracking-wide">Pro Feature: Contract Download &amp; Print Locked</div>
                          <div className="text-[11px] font-medium text-slate-900">
                            Downloading, printing, and executing official commercial lease deeds requires an active subscription.
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setContractViewerOpen(false);
                          setHierarchyTab("property");
                          setHierarchyModalOpen(true);
                        }}
                        className="px-4 py-2 rounded-xl bg-slate-950 hover:bg-slate-900 text-amber-400 text-xs font-black uppercase tracking-wider shadow cursor-pointer transition shrink-0"
                      >
                        Activate Subscription
                      </button>
                    </div>
                  )}

                  <div className={`max-w-3xl mx-auto bg-white rounded-2xl border border-slate-200 p-6 sm:p-10 shadow-lg text-slate-800 font-serif space-y-6 relative ${!isSubscribed ? "filter select-none opacity-90" : ""}`}>
                    {/* Watermark overlay */}
                    <div className="absolute inset-0 pointer-events-none flex flex-col justify-around items-center opacity-5 overflow-hidden z-10 rotate-[-25deg]">
                      <div className="text-3xl font-black text-slate-900 tracking-widest">OFFICEX COMMERCIAL LEASE</div>
                      <div className="text-3xl font-black text-slate-900 tracking-widest">OFFICEX COMMERCIAL LEASE</div>
                      <div className="text-3xl font-black text-slate-900 tracking-widest">OFFICEX COMMERCIAL LEASE</div>
                    </div>

                    {/* ──── 1. EXECUTIVE COMMERCIAL TERMS SUMMARY BOX (Canonical Format) ──── */}
                    <div className="border-2 border-[#0F8B7D] bg-teal-50/40 rounded-xl p-4 font-sans text-xs space-y-2">
                      <div className="text-center font-black text-teal-950 text-sm tracking-wider uppercase border-b border-teal-300 pb-2 mb-2">
                        RENT &amp; LEASE AGREEMENT SUMMARY
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                        <div className="flex justify-between border-b border-teal-100 pb-1">
                          <span className="font-bold text-teal-900 uppercase">Rent Period:</span>
                          <span className="font-mono font-bold text-slate-900">
                            {contractToView.start_date && contractToView.end_date ? `${contractToView.start_date} to ${contractToView.end_date}` : "Not Specified"}
                          </span>
                        </div>
                        <div className="flex justify-between border-b border-teal-100 pb-1">
                          <span className="font-bold text-teal-900 uppercase">Lock-in Period:</span>
                          <span className="font-mono font-bold text-slate-900">
                            {contractToView.lock_in_months ? `${contractToView.lock_in_months} Months` : "No Lock-in"}
                          </span>
                        </div>
                        <div className="flex justify-between border-b border-teal-100 pb-1">
                          <span className="font-bold text-teal-900 uppercase">Monthly Base Rent:</span>
                          <span className="font-mono font-bold text-slate-900">
                            ₹{Number(contractToView.base_rent_rate || 0).toLocaleString("en-IN")}/- (+ 18% GST)
                          </span>
                        </div>
                        <div className="flex justify-between border-b border-teal-100 pb-1">
                          <span className="font-bold text-teal-900 uppercase">Chargeable Area:</span>
                          <span className="font-mono font-bold text-slate-900">
                            {Number(viewerArea || 0).toLocaleString("en-IN")} Sq.Ft
                          </span>
                        </div>
                        <div className="flex justify-between border-b border-teal-100 pb-1">
                          <span className="font-bold text-teal-900 uppercase">Rent Escalation:</span>
                          <span className="font-mono font-bold text-slate-900">
                            {contractToView.escalation_value ? `${contractToView.escalation_value} on last paid rental` : "Fixed (0%)"}
                          </span>
                        </div>
                        <div className="flex justify-between border-b border-teal-100 pb-1">
                          <span className="font-bold text-teal-900 uppercase">Security Deposit:</span>
                          <span className="font-mono font-bold text-slate-900">
                            ₹{Number(contractToView.deposit_amount_inr || 0).toLocaleString("en-IN")}/- (Interest-Free)
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* ──── 2. TITLE & PREAMBLE ──── */}
                    <div className="text-center space-y-1 pt-2">
                      <h2 className="text-lg font-black text-slate-900 uppercase tracking-tight">
                        COMMERCIAL LEASE &amp; OCCUPANCY AGREEMENT
                      </h2>
                      <p className="text-xs text-slate-500 font-sans font-medium">
                        Executed for {viewerSpaceName}, {viewerPropertyName}
                      </p>
                    </div>

                    <div className="text-xs leading-relaxed space-y-3 text-slate-700">
                      <p>
                        This <strong>LEASE AGREEMENT</strong> is made and executed on this <strong>{new Date().toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}</strong> BY and BETWEEN:
                      </p>
                      <div className="p-3 bg-slate-50 border-l-3 border-[#0F8B7D] rounded-r-lg font-sans">
                        <strong>{viewerLessor.toUpperCase()}</strong>, a commercial property entity having its commercial portfolio operations at {viewerPropertyName}, acting through its Authorized Signatory, hereinafter called the <strong>"LESSOR"</strong> (which expression shall unless repugnant to the context mean and include its successors, nominees, administrators and permitted assigns) of the <strong>ONE PART</strong>;
                      </div>
                      <p className="text-center font-bold font-sans">AND</p>
                      <div className="p-3 bg-slate-50 border-l-3 border-emerald-600 rounded-r-lg font-sans">
                        <strong>{viewerTenantName.toUpperCase()}</strong>, carrying on business under PAN: <code>{viewerPan}</code>, having its registered office at {contractToView.address || "Corporate Registered Office"}, acting through its Director / Authorized Signatory, hereinafter called the <strong>"LESSEE"</strong> (which expression shall unless repugnant to the context mean and include its successors-in-interest, nominees and permitted assigns) of the <strong>OTHER PART</strong>.
                      </div>
                    </div>

                    {/* ──── 3. RECITALS ──── */}
                    <div className="space-y-2 text-xs font-sans text-slate-700 pt-2 border-t border-slate-200">
                      <p><strong>WHEREAS:</strong></p>
                      <p>A. The Lessor is the absolute lawful owner and in lawful possession of the commercial premises bearing <strong>{viewerSpaceName}</strong> in <strong>{viewerPropertyName}</strong> admeasuring <strong>{Number(viewerArea || 0).toLocaleString("en-IN")} Sq.Ft</strong> covered/chargeable area (hereinafter referred to as the <strong>"Demised Premises"</strong>);</p>
                      <p>B. The Lessee has approached the Lessor to take on lease the Demised Premises for commercial operations, and the Lessor has agreed to demise the same on the covenants and terms stipulated hereunder.</p>
                    </div>

                    {/* ──── 4. OPERATIVE CLAUSES ──── */}
                    <div className="space-y-3.5 text-xs leading-relaxed text-slate-700 pt-2 border-t border-slate-200 font-sans">
                      <div>
                        <h4 className="font-bold text-slate-900 uppercase">1. Demised Premises &amp; Handover</h4>
                        <p className="mt-0.5 text-slate-600">
                          The Lessor hereby demises to the Lessee, and the Lessee hereby takes on lease, commercial workspace bearing demarcated unit <strong>{viewerSpaceName}, {viewerPropertyName}</strong>, admeasuring a total Chargeable Area of <strong>{Number(viewerArea || 0).toLocaleString("en-IN")} Sq.Ft</strong>, together with appurtenant ingress and egress rights.
                        </p>
                      </div>

                      <div>
                        <h4 className="font-bold text-slate-900 uppercase">2. Lease Period &amp; Lock-in Terms</h4>
                        <p className="mt-0.5 text-slate-600">
                          The lease for the Demised Premises shall be for a total term commencing from <strong>{contractToView.start_date || "Commencement Date"}</strong> to <strong>{contractToView.end_date || "Expiry Date"}</strong>{contractToView.lock_in_months ? <> with a mandatory <strong>Lock-in Period of {contractToView.lock_in_months} Months</strong>. Neither party shall be entitled to terminate this agreement during the lock-in period without cause.</> : ". Standard notice period terms apply."}
                        </p>
                      </div>

                      <div>
                        <h4 className="font-bold text-slate-900 uppercase">3. Monthly Lease Rent &amp; Statutory Deductions</h4>
                        <p className="mt-0.5 text-slate-600">
                          The Lessee covenants to pay to the Lessor an advance monthly lease rent of <strong>₹{Number(contractToView.base_rent_rate || 0).toLocaleString("en-IN")}/-</strong> plus applicable Goods and Services Tax (GST @ 18%), on or before the 5th day of every calendar month. Applicable statutory TDS provisions (e.g., Section 194-I) and quarterly Form 16A certificates shall follow the executed contract tax schedule.
                        </p>
                      </div>

                      <div>
                        <h4 className="font-bold text-slate-900 uppercase">4. Rent Escalation Schedule</h4>
                        <p className="mt-0.5 text-slate-600">
                          {contractToView.escalation_value
                            ? <>After expiry of every {contractToView.escalation_frequency === "Quarterly" ? "3" : contractToView.escalation_frequency === "Biannual" ? "24" : contractToView.escalation_frequency === "Triennial" ? "36" : "12"} months, the monthly leased rent shall be increased by <strong>{contractToView.escalation_value}</strong> on the last paid monthly rental.</>
                            : "The monthly leased rent shall remain fixed across the agreed lease term unless mutually amended."}
                        </p>
                      </div>

                      <div>
                        <h4 className="font-bold text-slate-900 uppercase">5. Interest-Free Refundable Security Deposit (IFRSD)</h4>
                        <p className="mt-0.5 text-slate-600">
                          The Lessee has deposited with the Lessor a sum of <strong>₹{Number(contractToView.deposit_amount_inr || 0).toLocaleString("en-IN")}/-</strong> as interest-free refundable security deposit. The Lessor covenants to refund the full deposit within 7 banking days upon vacant, peaceful handover of the Demised Premises, subject to utility clearances.
                        </p>
                      </div>

                      <div>
                        <h4 className="font-bold text-slate-900 uppercase">6. Common Area Maintenance &amp; Utilities</h4>
                        <p className="mt-0.5 text-slate-600">
                          CAM charges shall be paid monthly by the Lessee. Electricity and sub-metered power backup for {viewerSpaceName} shall be recorded through dedicated calibrated check-meters and billed at applicable tariffs on actual consumption.
                        </p>
                      </div>

                      <div>
                        <h4 className="font-bold text-slate-900 uppercase">7. Jurisdiction &amp; Dispute Resolution</h4>
                        <p className="mt-0.5 text-slate-600">
                          This agreement is governed by the laws of India. Any disputes arising hereunder shall be subject to arbitration under the Arbitration and Conciliation Act, 1996, and the competent courts at the place of the property shall have exclusive jurisdiction.
                        </p>
                      </div>
                    </div>

                    {/* ──── 5. SIGNATURES & WITNESSES BLOCK ──── */}
                    <div className="pt-6 border-t-2 border-slate-200 grid grid-cols-2 gap-6 text-xs text-slate-700 font-sans">
                      <div className="space-y-3">
                        <div className="font-bold text-slate-900">SIGNED &amp; DELIVERED for LESSOR:</div>
                        <div className="p-3 bg-teal-50/50 rounded-xl border border-teal-200 space-y-1">
                          <div className="font-bold text-teal-900">{viewerLessor}</div>
                          <div className="text-[10px] text-slate-500">Authorized Signatory / Landlord</div>
                          <div className="text-[10px] text-slate-400">Signature: ___________________________</div>
                        </div>
                      </div>

                      <div className="space-y-3">
                        <div className="font-bold text-slate-900">SIGNED &amp; DELIVERED for LESSEE:</div>
                        <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-1">
                          <div className="font-bold text-slate-900">{viewerTenantName}</div>
                          <div className="text-[10px] text-slate-500">Authorized Corporate Signatory</div>
                          <div className="text-[10px] text-slate-400">Signature: ___________________________</div>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-6 text-[11px] text-slate-500 font-sans pt-4 border-t border-slate-100">
                      <div>
                        <strong>WITNESS 1:</strong><br />
                        Signature: ______________________<br />
                        Name &amp; Address: ________________
                      </div>
                      <div>
                        <strong>WITNESS 2:</strong><br />
                        Signature: ______________________<br />
                        Name &amp; Address: ________________
                      </div>
                    </div>
                  </div>
                </div>

              {/* Viewer Footer */}
              <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-3 shrink-0">
                {isSubscribed ? (
                  <button
                    type="button"
                    onClick={(e) => handleCopyTenantLink(contractToView, e)}
                    className="px-3.5 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-2xs"
                  >
                    <Copy size={13} />
                    <span>Copy Tenant Portal Link</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setContractViewerOpen(false);
                      setHierarchyTab("property");
                      setHierarchyModalOpen(true);
                    }}
                    className="px-3.5 py-1.5 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-2xs"
                  >
                    <Lock size={13} className="text-amber-600" />
                    <span>Subscribe to Share Portal Link</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setContractViewerOpen(false)}
                  className="px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition cursor-pointer shadow-xs"
                >
                  ✕ Close Document Viewer
                </button>
              </div>
            </div>
          </div>
        );
      })()}

        {/* Unified Canonical Commercial Hierarchy & Tenant Modal */}
        <PropertyHierarchyModal
          isOpen={hierarchyModalOpen}
          onClose={() => {
            setHierarchyModalOpen(false);
            setContractModalTarget({});
          }}
          initialTab={hierarchyTab}
          initialPropertyId={contractModalTarget.propertyId}
          initialOccupantId={contractModalTarget.occupantId}
          onSuccess={fetchData}
        />

        {/* Subscription Gate Modal for Tenant Link Sharing */}
        {subscriptionGateModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in">
            <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 max-w-md w-full p-6 sm:p-7 space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-amber-100 text-amber-800 flex items-center justify-center mx-auto shadow-inner">
                <Lock size={24} />
              </div>
              <div className="text-center">
                <h3 className="text-base font-black text-slate-900">
                  Pro Commercial Subscription Required
                </h3>
                <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                  Generating and dispatching tenant self-service portal links, automated WhatsApp invites, and digital lease onboarding are exclusive to subscribed commercial accounts.
                </p>
              </div>

              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-2">
                <div className="font-bold text-slate-800 flex items-center gap-1.5">
                  <Sparkles size={14} className="text-[#0F8B7D]" />
                  <span>Pro Plan Includes:</span>
                </div>
                <ul className="space-y-1 text-slate-600 text-[11px] list-disc pl-4">
                  <li>Tenant Self-Service Portal Access &amp; Invoicing</li>
                  <li>1-Click WhatsApp &amp; Email Dispatching</li>
                  <li>Legally Executed Lease Agreement PDF Downloads</li>
                  <li>Automated Rent Escalations &amp; CAM Billing</li>
                </ul>
              </div>

              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSubscriptionGateModalOpen(false)}
                  className="flex-1 py-2.5 px-4 rounded-xl border border-slate-200 text-slate-700 font-bold text-xs hover:bg-slate-50 transition cursor-pointer"
                >
                  Cancel
                </button>
                <Link
                  href="/operate/subscription"
                  className="flex-1 py-2.5 px-4 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7064] text-white font-bold text-xs text-center transition shadow-md shadow-teal-900/10 flex items-center justify-center gap-1.5"
                >
                  <span>Unlock Pro Plan</span>
                  <ArrowRight size={13} />
                </Link>
              </div>
            </div>
          </div>
        )}

        <MobileBottomNav />
      </div>
    </div>
  );
}
