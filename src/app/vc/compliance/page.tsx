"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import {
  FileCheck2,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Plus,
  Search,
  X,
  Upload,
  RefreshCw,
  Loader2,
  AlertCircle,
  Building2,
  CalendarClock,
  ShieldCheck,
  Lock,
  MapPin,
  Mail,
} from "lucide-react";
import ComplianceSubscriptionGateway from "@/components/compliance/ComplianceSubscriptionGateway";
import { PropertyChecklistModal } from "@/components/compliance/PropertyChecklistModal";

export default function ComplianceRegisterPage() {
  const [loading, setLoading] = useState(true);
  const [subChecked, setSubChecked] = useState(false);
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [properties, setProperties] = useState<any[]>([]);
  const [selectedPropertyId, setSelectedPropertyId] = useState("ALL");
  const [pricingMeta, setPricingMeta] = useState<any>(null);
  const [obligations, setObligations] = useState<any[]>([]);
  const [summary, setSummary] = useState<any>({
    totalObligations: 0,
    complianceScore: 0,
    overdueCount: 0,
    criticalOverdueCount: 0,
    dueSoonCount: 0,
    compliantCount: 0,
  });
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("all");
  const [selectedStatus, setSelectedStatus] = useState("all");

  const [modalOpen, setModalOpen] = useState(false);
  const [propModalOpen, setPropModalOpen] = useState(false);
  const [checklistProp, setChecklistProp] = useState<{
    id: string;
    propertyName: string;
    propertyType?: string | null;
    city?: string | null;
  } | null>(null);
  const [extendTarget, setExtendTarget] = useState<any>(null);
  const [extendDate, setExtendDate] = useState("");
  const [extendReason, setExtendReason] = useState("");

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [propErrorMsg, setPropErrorMsg] = useState("");
  const [actionNotice, setActionNotice] = useState("");
  const [togglingPropId, setTogglingPropId] = useState<string | null>(null);
  const [scopeDrawerOpen, setScopeDrawerOpen] = useState(false);
  const [sendingDigest, setSendingDigest] = useState(false);

  // New obligation form
  const [newRequirement, setNewRequirement] = useState("");
  const [newAuthority, setNewAuthority] = useState("");
  const [newCategory, setNewCategory] = useState("fire_safety");
  const [newFrequency, setNewFrequency] = useState("annual");
  const [newOwner, setNewOwner] = useState("");
  const [newPropertyId, setNewPropertyId] = useState("");
  const [newDueDate, setNewDueDate] = useState(
    new Date(Date.now() + 180 * 24 * 60 * 60 * 1000).toISOString().split("T")[0]
  );
  const [newCriticality, setNewCriticality] = useState("critical");
  const [newEvidenceRequired, setNewEvidenceRequired] = useState(true);

  // New Property form
  const [propName, setPropName] = useState("");
  const [propCity, setPropCity] = useState("");
  const [propState, setPropState] = useState("");
  const [propType, setPropType] = useState("office");
  const [propAddress, setPropAddress] = useState("");

  const notify = (msg: string) => {
    setActionNotice(msg);
    setTimeout(() => setActionNotice(""), 4500);
  };

  const loadData = async (propFilter = selectedPropertyId) => {
    setLoading(true);
    try {
      const headers = getClientAuthHeaders();
      const [subRes, propRes, oblRes] = await Promise.all([
        fetch("/api/vc/subscription/status", { headers, cache: "no-store" }),
        fetch("/api/cm/properties", { headers, cache: "no-store" }),
        fetch(
          propFilter && propFilter !== "ALL"
            ? `/api/cm/obligations?propertyId=${encodeURIComponent(propFilter)}`
            : "/api/cm/obligations",
          { headers, cache: "no-store" }
        ),
      ]);

      if (subRes.ok) {
        const subJson = await subRes.json();
        setIsSubscribed(
          Boolean(subJson?.subscribed && subJson?.complianceEntitlements?.tier !== "none")
        );
      } else {
        setIsSubscribed(false);
      }
      setSubChecked(true);

      const propJson = await propRes.json();
      if (propJson.success && Array.isArray(propJson.data)) {
        setProperties(propJson.data);
        setPricingMeta(propJson.pricing || null);
        const enrolledList = propJson.data.filter((p: any) => p.enrolledForCompliance);
        const defaultProp = enrolledList[0] || propJson.data[0];
        if (defaultProp && !newPropertyId) {
          setNewPropertyId(defaultProp.id);
        }
      }

      const oblJson = await oblRes.json();
      if (oblJson.success && Array.isArray(oblJson.data)) {
        setObligations(oblJson.data);
        if (oblJson.summary) {
          setSummary(oblJson.summary);
        }
      }
    } catch (err) {
      console.error("Error loading compliance register:", err);
      setSubChecked(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData(selectedPropertyId);
  }, [selectedPropertyId]);

  const handleAddProperty = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setPropErrorMsg("");
    try {
      const res = await fetch("/api/cm/properties", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          propertyName: propName,
          city: propCity,
          state: propState,
          propertyType: propType,
          address: propAddress,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setPropErrorMsg(json.message || "Failed to add property");
        return;
      }
      setPropModalOpen(false);
      setPropName("");
      setPropCity("");
      setPropState("");
      setPropAddress("");
      setNewPropertyId(json.data.id);
      notify(`Property "${json.data.propertyName}" added! Select which statutory documents apply.`);
      await loadData(selectedPropertyId);
      setChecklistProp({
        id: json.data.id,
        propertyName: json.data.propertyName,
        propertyType: json.data.propertyType,
        city: json.data.city,
      });
    } catch {
      setPropErrorMsg("Network error adding property");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSendRemindersNow = async () => {
    setSendingDigest(true);
    try {
      const res = await fetch("/api/cm/reminders", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({ sendTestIfClear: true }),
      });
      const json = await res.json();
      notify(json.message || "Compliance reminder notifications processed.");
    } catch {
      notify("Unable to send reminder emails right now.");
    } finally {
      setSendingDigest(false);
    }
  };

  const handleToggleComplianceEnrollment = async (propertyId: string, nextEnrolled: boolean) => {
    setTogglingPropId(propertyId);
    try {
      const res = await fetch("/api/cm/properties", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          action: "set_compliance_enrollment",
          propertyId,
          enrolled: nextEnrolled,
        }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        const importedProp = properties.find((p) => p.id === propertyId);
        notify(
          nextEnrolled
            ? "Property added to Compliance management."
            : "Property removed from Compliance scope (still active in Rent Roll)."
        );
        await loadData(selectedPropertyId);
        if (nextEnrolled && importedProp && (importedProp.obligationsCount || 0) === 0) {
          setScopeDrawerOpen(false);
          setChecklistProp({
            id: importedProp.id,
            propertyName: importedProp.propertyName,
            propertyType: importedProp.propertyType,
            city: importedProp.city,
          });
        }
      }
    } catch {
      notify("Unable to update property selection.");
    } finally {
      setTogglingPropId(null);
    }
  };

  const handleCreateObligation = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setErrorMsg("");

    try {
      const targetProp = properties.find((p) => p.id === (newPropertyId || selectedPropertyId));
      const res = await fetch("/api/cm/obligations", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          propertyId: targetProp?.id || undefined,
          propertyName: targetProp?.propertyName || undefined,
          category: newCategory,
          authority: newAuthority || undefined,
          requirement: newRequirement,
          frequency: newFrequency,
          ownerName: newOwner || undefined,
          criticality: newCriticality,
          evidenceRequired: newEvidenceRequired,
          nextDueDate: newDueDate,
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        setErrorMsg(json.message || "Failed to create obligation");
        return;
      }

      setModalOpen(false);
      notify(`Obligation "${newRequirement}" saved.`);
      setNewRequirement("");
      setNewAuthority("");
      setNewOwner("");
      await loadData(selectedPropertyId);
    } catch {
      setErrorMsg("Network error saving obligation");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleMarkCompliant = async (item: any) => {
    try {
      const res = await fetch("/api/cm/obligations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({ id: item.id, status: "compliant" }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        notify(json.message || "Cannot mark compliant — verify required evidence first.");
        return;
      }
      notify(json.message || "Marked compliant and scheduled next cycle.");
      await loadData(selectedPropertyId);
    } catch {
      notify("Error updating status");
    }
  };

  const handleExtendDueDate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!extendTarget) return;
    setIsSubmitting(true);
    try {
      const res = await fetch("/api/cm/obligations/extend", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          obligationId: extendTarget.id,
          extendedTo: extendDate,
          reason: extendReason,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setErrorMsg(json.message || "Extension failed");
        return;
      }
      setExtendTarget(null);
      setExtendDate("");
      setExtendReason("");
      notify(json.message || "Due date extended.");
      await loadData(selectedPropertyId);
    } catch {
      setErrorMsg("Network error extending due date");
    } finally {
      setIsSubmitting(false);
    }
  };

  const filtered = obligations.filter((o) => {
    const q = searchQuery.toLowerCase();
    const matchesSearch =
      !searchQuery ||
      (o.requirement || "").toLowerCase().includes(q) ||
      (o.authority || "").toLowerCase().includes(q) ||
      (o.ownerName || "").toLowerCase().includes(q) ||
      (o.propertyName || "").toLowerCase().includes(q);

    const matchesCategory = selectedCategory === "all" || o.category === selectedCategory;
    const matchesStatus = selectedStatus === "all" || (o.computedStatus || o.status) === selectedStatus;
    return matchesSearch && matchesCategory && matchesStatus;
  });

  const isLocked = subChecked && !isSubscribed;
  const enrolledProperties = properties.filter((p) => p.enrolledForCompliance);
  const rentRollOnlyProperties = properties.filter((p) => !p.enrolledForCompliance);
  const activeProperties = enrolledProperties;

  if (!subChecked) {
    return (
      <div className="py-24 flex flex-col items-center justify-center gap-3 text-slate-500">
        <Loader2 className="w-7 h-7 animate-spin text-[#0D7B6C]" />
        <span className="text-xs font-semibold">Checking Compliance subscription status...</span>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-fadeIn">
      {actionNotice && (
        <div className="fixed top-20 right-6 z-50 p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold shadow-xl flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          <span>{actionNotice}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500 font-medium">
            <Link href="/vc/compliance" className="hover:text-[#0D7B6C]">Compliance</Link>
            <span>/</span>
            <span className="text-[#0D7B6C] font-bold">
              {isLocked ? "Property Setup & Activation" : "Overview"}
            </span>
          </div>
          <h1 className="text-2xl font-black text-slate-900 mt-1">
            {isLocked ? "Choose Properties & Activate Compliance" : "Compliance Overview & Obligations"}
          </h1>
          <p className="text-xs text-slate-600 mt-0.5">
            {isLocked
              ? "Select existing Rent Roll properties or add separate buildings to manage in Compliance, then activate your ₹1,500/property plan."
              : "Track property compliance scores, statutory rules, uploaded certificates, and upcoming renewal dates."}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => loadData(selectedPropertyId)}
            disabled={loading}
            className="p-2 rounded-xl bg-white border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-50 cursor-pointer"
            title="Refresh Overview"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          </button>
          {!isLocked && (
            <>
              <button
                type="button"
                onClick={() => { setPropErrorMsg(""); setPropModalOpen(true); }}
                className="px-4 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-2xs"
              >
                <Building2 className="w-4 h-4 text-[#0D7B6C]" />
                <span>Add Property</span>
              </button>
              <Link
                href="/vc/compliance/evidence"
                className="px-4 py-2 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white font-bold text-xs flex items-center gap-1.5 shadow-sm"
              >
                <Upload className="w-4 h-4" />
                <span>Upload Document</span>
              </Link>
            </>
          )}
        </div>
      </div>

      {/* UNSUBSCRIBED STATE: CLEAN 2-STEP SETUP + 3-STEP HOW IT WORKS */}
      {isLocked ? (
        <div className="space-y-6">
          <div id="compliance-payment-gateway" className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left 6 cols: Select Existing OR Add Separate Compliance Properties */}
            <div className="lg:col-span-6 bg-white border border-slate-200 rounded-3xl p-6 shadow-sm space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-teal-50 border border-teal-200 text-[#0D7B6C] text-[11px] font-extrabold uppercase tracking-wider mb-2">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Step 1 · Select or Add Properties</span>
                  </div>
                  <h2 className="text-lg font-black text-slate-900">Properties for Compliance</h2>
                  <p className="text-xs text-slate-600 mt-1">
                    Only selected properties count toward Compliance billing. Leave Rent Roll properties unchecked if you don&apos;t want to manage them here.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => { setPropErrorMsg(""); setPropModalOpen(true); }}
                  className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-black text-white text-xs font-bold flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add New</span>
                </button>
              </div>

              {/* Selected for Compliance */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <span>Selected for Compliance ({enrolledProperties.length})</span>
                  {enrolledProperties.length > 0 && (
                    <span className="text-[#0D7B6C]">Billed in Step 2 →</span>
                  )}
                </div>

                {enrolledProperties.length === 0 ? (
                  <div className="p-5 rounded-2xl bg-slate-50 border border-dashed border-slate-300 text-center space-y-2.5">
                    <Building2 className="w-7 h-7 text-slate-400 mx-auto" />
                    <div className="text-xs font-bold text-slate-700">No properties selected for Compliance yet</div>
                    <p className="text-[11px] text-slate-500 max-w-sm mx-auto">
                      Click <span className="font-bold text-slate-700">+ Add New</span> to add a building solely for Compliance, or pick from your existing Rent Roll properties below.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                    {enrolledProperties.map((p) => (
                      <div
                        key={p.id}
                        className="p-3.5 rounded-2xl bg-teal-50/50 border border-teal-200 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-extrabold text-slate-900 truncate">{p.propertyName}</div>
                          <div className="text-[11px] text-slate-500 flex items-center gap-2 mt-0.5">
                            <span className="font-mono font-semibold text-slate-600">{p.propertyCode}</span>
                            <span>·</span>
                            <span className="capitalize">{String(p.propertyType || "office").replace("_", " ")}</span>
                            {p.city && (
                              <>
                                <span>·</span>
                                <span className="inline-flex items-center gap-0.5">
                                  <MapPin className="w-3 h-3" />
                                  {p.city}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={togglingPropId === p.id}
                          onClick={() => handleToggleComplianceEnrollment(p.id, false)}
                          className="px-3 py-1.5 rounded-xl bg-white hover:bg-rose-50 border border-teal-200 hover:border-rose-200 text-[#0D7B6C] hover:text-rose-700 text-[11px] font-bold shrink-0 transition-colors cursor-pointer"
                          title="Exclude from Compliance scope"
                        >
                          {togglingPropId === p.id ? "Updating..." : "Selected ✓"}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Optional Rent Roll Portfolio Properties */}
              {rentRollOnlyProperties.length > 0 && (
                <div className="pt-3 border-t border-slate-100 space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    <span>From Your Rent Roll Portfolio ({rentRollOnlyProperties.length})</span>
                    <span className="text-slate-400 font-medium normal-case">Optional · Not billed unless added</span>
                  </div>
                  <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                    {rentRollOnlyProperties.map((p) => (
                      <div
                        key={p.id}
                        className="p-3 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-800 truncate">{p.propertyName}</div>
                          <div className="text-[11px] text-slate-500 flex items-center gap-1.5 mt-0.5">
                            <span>{p.city || "India"}</span>
                            <span>·</span>
                            <span className="font-mono text-[10px]">{p.propertyCode}</span>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={togglingPropId === p.id}
                          onClick={() => handleToggleComplianceEnrollment(p.id, true)}
                          className="px-3 py-1.5 rounded-xl bg-white hover:bg-teal-50 border border-slate-300 hover:border-[#0D7B6C] text-slate-700 hover:text-[#0D7B6C] text-[11px] font-bold shrink-0 transition-colors cursor-pointer"
                        >
                          {togglingPropId === p.id ? "Adding..." : "+ Include"}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Right 6 cols: Pricing & Razorpay / Coupon Gateway */}
            <div className="lg:col-span-6">
              <ComplianceSubscriptionGateway
                initialPropertyCount={Math.max(1, enrolledProperties.length)}
                subtitle={
                  enrolledProperties.length > 0
                    ? `Activating Compliance for your ${enrolledProperties.length} selected ${enrolledProperties.length === 1 ? "property" : "properties"}.`
                    : "Select or add at least 1 property on the left (or set license count below) to unlock all Compliance modules."
                }
                onSuccess={() => loadData(selectedPropertyId)}
              />
            </div>
          </div>

          {/* Clean 3-step summary instead of cluttered blurred fake table */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-5 rounded-2xl bg-white border border-slate-200 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-extrabold text-[#0D7B6C] uppercase tracking-wider">1. Properties</span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">Unlocked</span>
              </div>
              <div className="text-sm font-bold text-slate-900">Choose or Add Sites</div>
              <p className="text-xs text-slate-500 leading-relaxed">
                Pick only the Rent Roll buildings you want governed here, or add separate properties exclusively for Compliance.
              </p>
            </div>
            <div className="p-5 rounded-2xl bg-white border border-slate-200 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider">2. Obligations</span>
                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">
                  <Lock className="w-2.5 h-2.5" /> Locked
                </span>
              </div>
              <div className="text-sm font-bold text-slate-900">Track Fire NOC, Lift &amp; PCB</div>
              <p className="text-xs text-slate-500 leading-relaxed">
                Once subscribed, add statutory obligations per property, assign leads, and view automatic 52-week renewal due dates.
              </p>
            </div>
            <div className="p-5 rounded-2xl bg-white border border-slate-200 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider">3. Documents &amp; Audits</span>
                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">
                  <Lock className="w-2.5 h-2.5" /> Locked
                </span>
              </div>
              <div className="text-sm font-bold text-slate-900">Upload Certificates in Vault</div>
              <p className="text-xs text-slate-500 leading-relaxed">
                Attach PDF/image proof directly inside Evidence Vault, run inspections, raise CAPAs, and export audit reports.
              </p>
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* Optional Portfolio Scope Manager when Subscribed */}
          {scopeDrawerOpen && properties.length > 0 && (
            <div className="p-4 rounded-2xl bg-white border border-teal-200 shadow-xs space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs font-extrabold text-slate-900">Manage Properties in Compliance Scope</div>
                  <div className="text-[11px] text-slate-500">Include or exclude Rent Roll buildings from your Compliance dashboards.</div>
                </div>
                <button
                  type="button"
                  onClick={() => setScopeDrawerOpen(false)}
                  className="text-xs font-bold text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  Done
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {properties.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    disabled={togglingPropId === p.id}
                    onClick={() => handleToggleComplianceEnrollment(p.id, !p.enrolledForCompliance)}
                    className={`px-3 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
                      p.enrolledForCompliance
                        ? "bg-teal-50 border-[#0D7B6C] text-[#0D7B6C]"
                        : "bg-slate-50 border-slate-200 text-slate-600 hover:border-slate-300"
                    }`}
                  >
                    <span>{p.enrolledForCompliance ? "✓" : "+"}</span>
                    <span>{p.propertyName}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Property Switcher Bar */}
          <div className="p-4 rounded-2xl bg-white border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs shadow-2xs">
            <div className="flex flex-wrap items-center gap-2">
              <Building2 className="w-4 h-4 text-[#0D7B6C]" />
              <span className="font-bold text-slate-700">Active Property Scope:</span>
              <select
                value={selectedPropertyId}
                onChange={(e) => setSelectedPropertyId(e.target.value)}
                className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 text-slate-900 font-semibold focus:outline-none focus:border-[#0D7B6C]"
              >
                <option value="ALL">All Selected Properties ({activeProperties.length})</option>
                {activeProperties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.propertyName} ({p.propertyCode}) — {p.obligationsCount > 0 ? `${p.complianceScore}%` : "Setup pending"}
                  </option>
                ))}
              </select>
              {activeProperties.length === 0 && !loading && (
                <button
                  type="button"
                  onClick={() => { setPropErrorMsg(""); setPropModalOpen(true); }}
                  className="text-[#0D7B6C] font-bold text-[11px] underline cursor-pointer"
                >
                  + Add your first Compliance property
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 text-[11px] text-slate-500">
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 font-bold">
                <ShieldCheck className="w-3.5 h-3.5" />
                {pricingMeta?.unlimitedProperties
                  ? "Unlimited Properties Active"
                  : `${activeProperties.length}/${pricingMeta?.licensedPropertyCount || 1} Properties Licensed`}
              </span>
            </div>
          </div>

          <div className="space-y-6">
          {/* Top 4 Executive Overview KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-2xs flex items-center justify-between">
              <div>
                <div className="text-[11px] text-slate-500 font-semibold uppercase">Compliance Score</div>
                {(summary.totalObligations || 0) === 0 && obligations.length === 0 ? (
                  <>
                    <div className="text-2xl font-black text-slate-400 mt-1">—</div>
                    <div className="text-[10px] text-slate-400 mt-0.5">Upload docs to score</div>
                  </>
                ) : (
                  <>
                    <div
                      className={`text-2xl font-black mt-1 ${
                        summary.complianceScore >= 85
                          ? "text-emerald-600"
                          : summary.complianceScore >= 60
                            ? "text-amber-600"
                            : "text-rose-600"
                      }`}
                    >
                      {summary.complianceScore}%
                    </div>
                    <div className="text-[10px] text-slate-400 mt-0.5">Weighted rating</div>
                  </>
                )}
              </div>
              <CheckCircle2 className="w-7 h-7 text-emerald-500/30" />
            </div>

            <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-2xs flex items-center justify-between">
              <div>
                <div className="text-[11px] text-slate-500 font-semibold uppercase">Properties</div>
                <div className="text-2xl font-black text-slate-900 mt-1">{activeProperties.length}</div>
                <div className="text-[10px] text-slate-400 mt-0.5">Active in Compliance</div>
              </div>
              <Building2 className="w-7 h-7 text-[#0D7B6C]/30" />
            </div>

            <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-2xs flex items-center justify-between">
              <div>
                <div className="text-[11px] text-slate-500 font-semibold uppercase">Due Soon (30d)</div>
                <div className="text-2xl font-black text-amber-600 mt-1">{summary.dueSoonCount}</div>
                <div className="text-[10px] text-slate-400 mt-0.5">Upcoming renewals</div>
              </div>
              <Clock className="w-7 h-7 text-amber-500/30" />
            </div>

            <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-2xs flex items-center justify-between">
              <div>
                <div className="text-[11px] text-slate-500 font-semibold uppercase">Overdue</div>
                <div className="text-2xl font-black text-rose-600 mt-1">{summary.overdueCount}</div>
                <div className="text-[10px] text-slate-400 mt-0.5">Action required</div>
              </div>
              <AlertTriangle className="w-7 h-7 text-rose-500/30" />
            </div>
          </div>

          {/* Clean Executive Split: Properties Overview + Reminders & Deadlines */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7 p-5 rounded-2xl bg-white border border-slate-200 shadow-2xs space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-black text-slate-900">Your Compliance Properties</h2>
                <div className="flex items-center gap-3 text-xs">
                  {rentRollOnlyProperties.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setScopeDrawerOpen((v) => !v)}
                      className="text-[#0D7B6C] font-bold hover:underline cursor-pointer"
                    >
                      Import from Rent Roll ({rentRollOnlyProperties.length})
                    </button>
                  )}
                  <Link href="/vc/compliance/evidence" className="text-slate-600 font-semibold hover:text-[#0D7B6C]">
                    Manage Docs →
                  </Link>
                </div>
              </div>

              {activeProperties.length === 0 ? (
                <div className="p-6 rounded-xl bg-slate-50 border border-dashed border-slate-300 text-center space-y-2">
                  <div className="text-xs font-bold text-slate-800">No Compliance properties added yet</div>
                  <p className="text-[11px] text-slate-500">
                    Click <strong>Add Property</strong> or <strong>Import from Rent Roll</strong> to pull existing property details, then upload documents.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {activeProperties.slice(0, 6).map((p) => (
                    <div key={p.id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-extrabold text-slate-900 truncate">{p.propertyName}</div>
                        <div className="text-[11px] text-slate-500 truncate">
                          {p.city || "India"} · {p.obligationsCount > 0 ? `${p.obligationsCount} tracked` : "Add docs"}
                        </div>
                      </div>
                      <Link
                        href={`/vc/compliance/evidence?propertyId=${p.id}`}
                        className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:border-[#0D7B6C] text-[11px] font-bold text-[#0D7B6C] shrink-0"
                      >
                        Docs →
                      </Link>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="lg:col-span-5 p-5 rounded-2xl bg-white border border-slate-200 shadow-2xs flex flex-col justify-between space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-black text-slate-900">Deadlines &amp; Reminders</h2>
                <Link href="/vc/compliance/calendar" className="text-xs font-bold text-[#0D7B6C] hover:underline">
                  Calendar →
                </Link>
              </div>

              {obligations.length === 0 ? (
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-500">
                  Once you upload property documents, expiry dates are automatically extracted and scheduled for Dashboard &amp; Email reminders.
                </div>
              ) : (
                <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                  {obligations.slice(0, 4).map((ob) => {
                    const st = ob.computedStatus || ob.status;
                    return (
                      <div key={ob.id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <div className="font-bold text-slate-900 truncate">{ob.requirement}</div>
                          <div className="text-[10px] text-slate-500 truncate">{ob.propertyName || "Facility"}</div>
                        </div>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                            st === "overdue" || st === "critical_overdue"
                              ? "bg-rose-50 text-rose-700 border border-rose-200"
                              : st === "due_soon"
                                ? "bg-amber-50 text-amber-800 border border-amber-200"
                                : "bg-emerald-50 text-emerald-700 border border-emerald-200"
                          }`}
                        >
                          {ob.nextDueDate || "Scheduled"}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs">
                <Link href="/vc/settings" className="text-slate-500 hover:text-slate-800 font-medium">
                  Configure alerts →
                </Link>
                <button
                  type="button"
                  disabled={sendingDigest}
                  onClick={handleSendRemindersNow}
                  className="inline-flex items-center gap-1.5 text-[#0D7B6C] font-bold hover:underline cursor-pointer disabled:opacity-50"
                >
                  <Mail className="w-3.5 h-3.5" />
                  <span>{sendingDigest ? "Sending..." : "Send Reminder Email"}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Search, Filter & Manual Rule Trigger */}
          <div className="p-4 rounded-2xl bg-white border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs shadow-2xs">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Search mandate, authority, owner, property..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="bg-slate-50 border border-slate-200 rounded-xl pl-9 pr-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#0D7B6C] w-64"
                />
              </div>

              <select
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-700 focus:outline-none focus:border-[#0D7B6C]"
              >
                <option value="all">All Domains</option>
                <option value="fire_safety">Fire Safety</option>
                <option value="hvac_lift">Elevator / HVAC</option>
                <option value="environmental">Environmental (PCB/STP)</option>
                <option value="labor_law">Labour &amp; Security</option>
                <option value="structural">Structural Stability</option>
                <option value="vendor_contract">Vendor &amp; Contract SLA</option>
                <option value="insurance">Insurance</option>
              </select>

              <select
                value={selectedStatus}
                onChange={(e) => setSelectedStatus(e.target.value)}
                className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-700 focus:outline-none focus:border-[#0D7B6C]"
              >
                <option value="all">All Statuses</option>
                <option value="compliant">Compliant</option>
                <option value="due_soon">Due Soon (30d)</option>
                <option value="overdue">Overdue</option>
                <option value="critical_overdue">Critical Overdue</option>
                <option value="in_progress">Extended / In Progress</option>
              </select>
            </div>

            <div className="flex items-center gap-3">
              <span className="text-slate-600 font-semibold">
                Tracked Rules: <span className="text-slate-900 font-mono font-bold">{filtered.length}</span>
              </span>
              <button
                type="button"
                onClick={() => { setErrorMsg(""); setModalOpen(true); }}
                className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-black text-white font-bold text-xs flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Manual Rule</span>
              </button>
            </div>
          </div>

          {/* Obligations Grid */}
          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-xs">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 font-bold border-b border-slate-200 uppercase tracking-wider">
                <tr>
                  <th className="py-3 px-4">Requirement &amp; Property</th>
                  <th className="py-3 px-4">Authority &amp; Frequency</th>
                  <th className="py-3 px-4">Assigned Lead</th>
                  <th className="py-3 px-4">Next Due Date</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {loading && obligations.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-slate-500">
                      <Loader2 className="w-6 h-6 animate-spin mx-auto text-[#0D7B6C] mb-2" />
                      <div>Loading statutory register...</div>
                    </td>
                  </tr>
                ) : filtered.length > 0 ? (
                  filtered.map((item) => {
                    const effStatus = item.computedStatus || item.status;
                    return (
                      <tr key={item.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3.5 px-4">
                          <div className="font-bold text-slate-900 text-sm">{item.requirement}</div>
                          <div className="text-[11px] text-[#0D7B6C] font-medium">
                            {item.propertyName || "Facility"} · {item.category?.replace("_", " ")} · <span className="uppercase">{item.criticality}</span>
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-slate-800">{item.authority || "Regulatory Authority"}</div>
                          <div className="text-[11px] capitalize font-mono text-slate-500">{item.frequency}</div>
                        </td>
                        <td className="py-3.5 px-4 text-slate-700">{item.ownerName || "Compliance Lead"}</td>
                        <td className="py-3.5 px-4 font-mono text-slate-700">
                          {item.nextDueDate
                            ? new Date(item.nextDueDate).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })
                            : effStatus === "pending"
                              ? "Awaiting Document"
                              : "Ongoing"}
                        </td>
                        <td className="py-3.5 px-4">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                              effStatus === "compliant"
                                ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                : effStatus === "pending" || effStatus === "due_soon" || effStatus === "in_progress"
                                ? "bg-amber-50 text-amber-800 border border-amber-200"
                                : "bg-rose-50 text-rose-700 border border-rose-200"
                            }`}
                          >
                            {effStatus === "pending" ? "missing proof" : effStatus?.replace("_", " ")}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-right space-x-1.5 whitespace-nowrap">
                          <Link
                            href={`/vc/compliance/evidence?obligationId=${item.id}`}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold text-xs border border-slate-200 inline-flex items-center gap-1"
                          >
                            <Upload className="w-3 h-3" />
                            <span>Evidence</span>
                          </Link>
                          {effStatus !== "compliant" && (
                            <button
                              type="button"
                              onClick={() => handleMarkCompliant(item)}
                              className="px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-semibold text-xs border border-emerald-200 cursor-pointer"
                            >
                              Complete
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setExtendTarget(item);
                              setExtendDate(item.nextDueDate || new Date(Date.now() + 30 * 86400000).toISOString().split("T")[0]);
                              setExtendReason("");
                              setErrorMsg("");
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 font-semibold text-xs border border-amber-200 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <CalendarClock className="w-3 h-3" />
                            <span>Extend</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-slate-500 space-y-3">
                      <FileCheck2 className="w-8 h-8 mx-auto text-slate-400 opacity-60" />
                      <div>No compliance items tracked yet. Add a property &amp; select its required documents to begin.</div>
                      <div className="flex items-center justify-center gap-2 pt-1">
                        <Link
                          href="/vc/compliance/evidence"
                          className="px-4 py-2 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white text-xs font-bold inline-flex items-center gap-1.5"
                        >
                          <Building2 className="w-3.5 h-3.5" />
                          <span>Properties &amp; Documents</span>
                        </Link>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          </div>
        </>
      )}

      {/* Add Property Modal */}
      {propModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 max-w-md w-full shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <Building2 className="w-5 h-5 text-[#0D7B6C]" /> Add Compliance Property
              </h3>
              <button type="button" onClick={() => setPropModalOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            {propErrorMsg && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-xs flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <div>{propErrorMsg}</div>
                  <Link href="/vc/billing" className="text-[#0D7B6C] font-bold underline mt-1 inline-block">
                    Go to Plan &amp; Billing →
                  </Link>
                </div>
              </div>
            )}
            <form onSubmit={handleAddProperty} className="space-y-3 text-xs">
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Property / Building Name *</label>
                <input
                  required
                  value={propName}
                  onChange={(e) => setPropName(e.target.value)}
                  placeholder="e.g. Nexus Business Park Tower B"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 focus:outline-none focus:border-[#0D7B6C]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Property Type</label>
                  <select
                    value={propType}
                    onChange={(e) => setPropType(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 focus:outline-none focus:border-[#0D7B6C]"
                  >
                    <option value="office">Commercial Office</option>
                    <option value="flex_workspace">Flex / Coworking</option>
                    <option value="retail">Retail / Mall</option>
                    <option value="mixed">Mixed Use</option>
                    <option value="residential">Residential</option>
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">City</label>
                  <input
                    value={propCity}
                    onChange={(e) => setPropCity(e.target.value)}
                    placeholder="e.g. Bengaluru"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 focus:outline-none focus:border-[#0D7B6C]"
                  />
                </div>
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Address / Zone</label>
                <input
                  value={propAddress}
                  onChange={(e) => setPropAddress(e.target.value)}
                  placeholder="Optional street / sector address"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 focus:outline-none focus:border-[#0D7B6C]"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setPropModalOpen(false)} className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold">
                  Cancel
                </button>
                <button type="submit" disabled={isSubmitting} className="px-4 py-2 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white font-bold cursor-pointer">
                  {isSubmitting ? "Saving..." : "Save Property"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Obligation Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 sm:p-8 max-w-lg w-full shadow-2xl space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <FileCheck2 className="w-5 h-5 text-[#0D7B6C]" />
                <h3 className="text-base font-extrabold text-slate-900">Add Compliance Obligation</h3>
              </div>
              <button type="button" onClick={() => setModalOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>

            {errorMsg && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            <form onSubmit={handleCreateObligation} className="space-y-4 text-xs">
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Property / Site</label>
                <select
                  value={newPropertyId}
                  onChange={(e) => setNewPropertyId(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                >
                  {properties.length === 0 ? (
                    <option value="">Default Organization Facility</option>
                  ) : (
                    properties.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.propertyName} ({p.propertyCode})
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div>
                <label className="font-semibold text-slate-700 block mb-1">Requirement / Certificate Title *</label>
                <input
                  type="text"
                  required
                  value={newRequirement}
                  onChange={(e) => setNewRequirement(e.target.value)}
                  placeholder="e.g. Form 15 Annual Fire Safety NOC Certificate"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 text-slate-900"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Category *</label>
                  <select
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                  >
                    <option value="fire_safety">Fire &amp; Life Safety</option>
                    <option value="hvac_lift">Lift &amp; HVAC Inspection</option>
                    <option value="environmental">Environmental (PCB / STP)</option>
                    <option value="labor_law">Labour Law &amp; Security</option>
                    <option value="structural">Structural Audit</option>
                    <option value="vendor_contract">Vendor / Contract SLA</option>
                    <option value="insurance">Property / Liability Insurance</option>
                  </select>
                </div>

                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Criticality</label>
                  <select
                    value={newCriticality}
                    onChange={(e) => setNewCriticality(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                  >
                    <option value="critical">Critical (Statutory Stoppage Risk)</option>
                    <option value="high">High Priority</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Authority</label>
                  <input
                    type="text"
                    value={newAuthority}
                    onChange={(e) => setNewAuthority(e.target.value)}
                    placeholder="e.g. State Fire Brigade"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Frequency</label>
                  <select
                    value={newFrequency}
                    onChange={(e) => setNewFrequency(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                  >
                    <option value="monthly">Monthly</option>
                    <option value="quarterly">Quarterly</option>
                    <option value="half_yearly">Half-Yearly</option>
                    <option value="annual">Annual</option>
                    <option value="biennial">Biennial</option>
                    <option value="one_time">Permanent / One-Time</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Owner / Lead Name or Email</label>
                  <input
                    type="text"
                    value={newOwner}
                    onChange={(e) => setNewOwner(e.target.value)}
                    placeholder="e.g. safety@company.com"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Next Due Date *</label>
                  <input
                    type="date"
                    required
                    value={newDueDate}
                    onChange={(e) => setNewDueDate(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newEvidenceRequired}
                  onChange={(e) => setNewEvidenceRequired(e.target.checked)}
                />
                <span>Mandatory document evidence required before completion</span>
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold">
                  Cancel
                </button>
                <button type="submit" disabled={isSubmitting} className="px-5 py-2 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white font-black cursor-pointer">
                  {isSubmitting ? "Saving..." : "Save Obligation"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Extension Modal (BR-C07) */}
      {extendTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 max-w-md w-full shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-200">
              <h3 className="text-base font-extrabold text-slate-900">Extend Compliance Due Date</h3>
              <button type="button" onClick={() => setExtendTarget(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Original due date ({extendTarget.nextDueDate}) is retained in schedule history &amp; audit trail.
            </p>
            {errorMsg && (
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">
                {errorMsg}
              </div>
            )}
            <form onSubmit={handleExtendDueDate} className="space-y-3 text-xs">
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Extended To Date *</label>
                <input
                  type="date"
                  required
                  value={extendDate}
                  onChange={(e) => setExtendDate(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Reason for Extension *</label>
                <textarea
                  required
                  rows={3}
                  value={extendReason}
                  onChange={(e) => setExtendReason(e.target.value)}
                  placeholder="e.g. Municipal inspector rescheduled visit by 14 days"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setExtendTarget(null)} className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 font-bold">
                  Cancel
                </button>
                <button type="submit" disabled={isSubmitting} className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-black cursor-pointer">
                  {isSubmitting ? "Applying..." : "Approve Extension"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Guided Required Documents Checklist Modal (runs right after Add/Import Property) */}
      <PropertyChecklistModal
        isOpen={Boolean(checklistProp)}
        property={checklistProp}
        onClose={() => setChecklistProp(null)}
        onInitialized={async (createdCount, targetPropId) => {
          const name = checklistProp?.propertyName || "Property";
          setChecklistProp(null);
          setSelectedPropertyId(targetPropId);
          notify(`${createdCount} statutory document slots initialized for ${name}. Upload proof in Properties & Documents.`);
          await loadData(targetPropId);
        }}
      />
    </div>
  );
}
