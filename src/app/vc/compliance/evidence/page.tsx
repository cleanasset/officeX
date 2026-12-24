"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import { PropertyChecklistModal } from "@/components/compliance/PropertyChecklistModal";
import {
  FolderArchive,
  Upload,
  FileCheck2,
  Eye,
  CheckCircle2,
  Search,
  RefreshCw,
  Plus,
  X,
  Loader2,
  AlertCircle,
  Building2,
  MapPin,
  Sparkles,
  FileText,
  ClipboardCheck,
  ExternalLink,
  Download,
  Calendar,
  Clock,
  Save,
} from "lucide-react";

const COMMON_DOCUMENT_TYPES = [
  { label: "Fire Safety NOC Renewal", category: "fire_safety" },
  { label: "Lift / Elevator Operating License", category: "hvac_lift" },
  { label: "Pollution Control Consent (CTE / CTO)", category: "environmental" },
  { label: "CEIG Electrical Safety Certificate", category: "structural" },
  { label: "DG Set / STP Compliance Certificate", category: "environmental" },
  { label: "Building Stability Certificate", category: "structural" },
  { label: "Property & Liability Insurance Policy", category: "insurance" },
  { label: "Labour & Contractor Compliance License", category: "labor_law" },
];

export default function PropertiesAndDocumentsPage() {
  const [evidence, setEvidence] = useState<any[]>([]);
  const [obligations, setObligations] = useState<any[]>([]);
  const [allProperties, setAllProperties] = useState<any[]>([]);
  const [activePropFilter, setActivePropFilter] = useState("ALL");
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [propModalOpen, setPropModalOpen] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<any | null>(null);
  const [editDocName, setEditDocName] = useState("");
  const [editIssueDate, setEditIssueDate] = useState("");
  const [editExpiryDate, setEditExpiryDate] = useState("");
  const [isSavingDocEdits, setIsSavingDocEdits] = useState(false);
  const [checklistProp, setChecklistProp] = useState<{
    id: string;
    propertyName: string;
    propertyType?: string | null;
    city?: string | null;
  } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isParsingDoc, setIsParsingDoc] = useState(false);
  const [togglingPropId, setTogglingPropId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState("");
  const [propErrorMsg, setPropErrorMsg] = useState("");
  const [actionNotice, setActionNotice] = useState("");

  // Upload Document form + live preview + extracted metadata
  const [uploadPropertyId, setUploadPropertyId] = useState("");
  const [selectedObligationId, setSelectedObligationId] = useState("NEW");
  const [customRequirement, setCustomRequirement] = useState(COMMON_DOCUMENT_TYPES[0].label);
  const [customCategory, setCustomCategory] = useState("fire_safety");
  const [documentName, setDocumentName] = useState("");
  const [documentUrl, setDocumentUrl] = useState("");
  const [previewObjectUrl, setPreviewObjectUrl] = useState("");
  const [previewMimeType, setPreviewMimeType] = useState("");
  const [extractInfo, setExtractInfo] = useState<{
    confidence: "high" | "medium" | "low";
    notes: string;
    extractedDatesCount: number;
  } | null>(null);
  const [issueDate, setIssueDate] = useState(new Date().toISOString().split("T")[0]);
  const [expiryDate, setExpiryDate] = useState(
    new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().split("T")[0]
  );
  const [verifiedBy, setVerifiedBy] = useState("Chief Safety Officer");

  // Add Property form
  const [propName, setPropName] = useState("");
  const [propCity, setPropCity] = useState("");
  const [propType, setPropType] = useState("office");
  const [propAddress, setPropAddress] = useState("");

  const notify = (msg: string) => {
    setActionNotice(msg);
    setTimeout(() => setActionNotice(""), 4500);
  };

  const cleanupPreviewUrl = (urlToClear?: string) => {
    const target = urlToClear || previewObjectUrl;
    if (target && target.startsWith("blob:")) {
      try {
        URL.revokeObjectURL(target);
      } catch {}
    }
  };

  useEffect(() => {
    return () => {
      cleanupPreviewUrl();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadData = async (propFilter = activePropFilter) => {
    setLoading(true);
    try {
      const headers = getClientAuthHeaders();
      const evUrl =
        propFilter && propFilter !== "ALL"
          ? `/api/cm/evidence?propertyId=${encodeURIComponent(propFilter)}`
          : "/api/cm/evidence";

      const [evRes, oblRes, propRes] = await Promise.all([
        fetch(evUrl, { headers, cache: "no-store" }),
        fetch("/api/cm/obligations", { headers, cache: "no-store" }),
        fetch("/api/cm/properties", { headers, cache: "no-store" }),
      ]);

      const [evJson, oblJson, propJson] = await Promise.all([
        evRes.json(),
        oblRes.json(),
        propRes.json(),
      ]);

      if (evJson.success && Array.isArray(evJson.data)) {
        setEvidence(evJson.data);
      }
      if (oblJson.success && Array.isArray(oblJson.data)) {
        setObligations(oblJson.data);
      }
      if (propJson.success && Array.isArray(propJson.data)) {
        setAllProperties(propJson.data);
        const enrolled = propJson.data.filter((p: any) => p.enrolledForCompliance);
        if (enrolled.length > 0 && !uploadPropertyId) {
          setUploadPropertyId(enrolled[0].id);
        }
      }
    } catch (err) {
      console.error("Error loading properties and documents:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const qObId = params.get("obligationId");
      const qPropId = params.get("propertyId");
      if (qPropId) setActivePropFilter(qPropId);
      if (qObId) {
        setSelectedObligationId(qObId);
        setModalOpen(true);
      }
    }
  }, []);

  useEffect(() => {
    loadData(activePropFilter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePropFilter]);

  const properties = allProperties.filter((p) => p.enrolledForCompliance);
  const rentRollOnlyProperties = allProperties.filter((p) => !p.enrolledForCompliance);
  const selectedPropertyObj =
    activePropFilter !== "ALL" ? properties.find((p) => p.id === activePropFilter) : null;

  const matchingPropertyObligations = obligations.filter(
    (o) => !uploadPropertyId || o.propertyId === uploadPropertyId
  );

  const openUploadModal = (preferredPropId?: string, preferredObligationId?: string) => {
    if (properties.length === 0) {
      setPropErrorMsg("");
      setPropModalOpen(true);
      return;
    }
    const targetProp =
      preferredPropId && preferredPropId !== "ALL"
        ? preferredPropId
        : activePropFilter !== "ALL"
          ? activePropFilter
          : properties[0]?.id || "";
    setUploadPropertyId(targetProp);
    const propObs = obligations.filter((o) => !targetProp || o.propertyId === targetProp);
    const matchedOb = preferredObligationId
      ? obligations.find((o) => o.id === preferredObligationId)
      : null;
    setSelectedObligationId(
      matchedOb ? matchedOb.id : propObs.length > 0 ? propObs[0].id : "NEW"
    );
    setErrorMsg("");
    setExtractInfo(null);
    cleanupPreviewUrl();
    setPreviewObjectUrl("");
    setPreviewMimeType("");
    setModalOpen(true);
  };

  const openDocumentViewer = (doc: any) => {
    setPreviewDoc(doc);
    setEditDocName(doc.documentName || "");
    setEditIssueDate(doc.issueDate || "");
    setEditExpiryDate(doc.expiryDate || "");
  };

  const handleSavePreviewDates = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!previewDoc?.id) return;
    setIsSavingDocEdits(true);
    try {
      const res = await fetch("/api/cm/evidence", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          id: previewDoc.id,
          documentName: editDocName.trim() || previewDoc.documentName,
          issueDate: editIssueDate || null,
          expiryDate: editExpiryDate || null,
        }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        setPreviewDoc((prev: any) => (prev ? { ...prev, ...json.data } : null));
        notify("Certificate dates updated & reminder countdown refreshed.");
        await loadData(activePropFilter);
      } else {
        notify(json.message || json.error || "Could not update dates.");
      }
    } catch {
      notify("Network error saving certificate details.");
    } finally {
      setIsSavingDocEdits(false);
    }
  };

  const handleFilePickedAndExtract = async (file: File) => {
    setErrorMsg("");
    if (!documentName) setDocumentName(file.name);

    // Build instant live preview URL
    cleanupPreviewUrl();
    const objUrl = URL.createObjectURL(file);
    setPreviewObjectUrl(objUrl);
    setPreviewMimeType(file.type || (file.name.toLowerCase().endsWith(".pdf") ? "application/pdf" : ""));

    // Prepare persisted Data URL when <= 2MB
    if (file.size <= 2 * 1024 * 1024) {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string") setDocumentUrl(reader.result);
      };
      reader.readAsDataURL(file);
    } else {
      setDocumentUrl("");
      setErrorMsg("File exceeds 2MB inline storage limit — previewing locally; paste a cloud URL below to save.");
    }

    // Automatically extract dates, domain & requirement on backend
    setIsParsingDoc(true);
    setExtractInfo(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/cm/evidence/parse", {
        method: "POST",
        headers: getClientAuthHeaders(),
        body: formData,
      });
      const json = await res.json();
      if (res.ok && json.success && json.data) {
        const parsed = json.data;
        if (parsed.requirement && selectedObligationId === "NEW") {
          setCustomRequirement(parsed.requirement);
        }
        if (parsed.category && selectedObligationId === "NEW") {
          setCustomCategory(parsed.category);
        }
        if (parsed.issueDate) {
          setIssueDate(parsed.issueDate);
        }
        if (parsed.expiryDate) {
          setExpiryDate(parsed.expiryDate);
        }
        setExtractInfo({
          confidence: parsed.confidence || "low",
          notes: parsed.notes || "Review document preview and confirm dates.",
          extractedDatesCount: Number(parsed.extractedDatesCount || 0),
        });
      }
    } catch {
      setExtractInfo({
        confidence: "low",
        notes: "Could not scan text automatically — verify preview on left and enter dates manually.",
        extractedDatesCount: 0,
      });
    } finally {
      setIsParsingDoc(false);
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
        if (!nextEnrolled && activePropFilter === propertyId) {
          setActivePropFilter("ALL");
        }
        const importedProp = allProperties.find((p) => p.id === propertyId);
        notify(
          nextEnrolled
            ? "Property imported with all Rent Roll details. Configure required documents next."
            : "Property removed from Compliance (still active in Rent Roll)."
        );
        await loadData(nextEnrolled ? propertyId : activePropFilter);
        if (nextEnrolled && importedProp) {
          setActivePropFilter(propertyId);
          if ((importedProp.obligationsCount || 0) === 0) {
            setChecklistProp({
              id: importedProp.id,
              propertyName: importedProp.propertyName,
              propertyType: importedProp.propertyType,
              city: importedProp.city,
            });
          }
        }
      }
    } catch {
      notify("Unable to update property selection.");
    } finally {
      setTogglingPropId(null);
    }
  };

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
      setPropAddress("");
      setActivePropFilter(json.data.id);
      setUploadPropertyId(json.data.id);
      notify(`Property "${json.data.propertyName}" added! Select which statutory documents apply.`);
      await loadData(json.data.id);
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

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!documentUrl.trim() || !documentName.trim()) {
      setErrorMsg("Please upload a document file or enter a valid document URL.");
      return;
    }

    const usingExisting = selectedObligationId && selectedObligationId !== "NEW";
    if (!usingExisting && !uploadPropertyId) {
      setErrorMsg("Please add or select a property first.");
      return;
    }

    setIsSubmitting(true);
    setErrorMsg("");

    try {
      const payload = usingExisting
        ? {
            obligationId: selectedObligationId,
            documentName: documentName.trim(),
            documentUrl: documentUrl.trim(),
            issueDate,
            expiryDate,
            verifiedBy,
          }
        : {
            propertyId: uploadPropertyId,
            requirement: customRequirement.trim() || documentName.trim(),
            category: customCategory,
            documentName: documentName.trim(),
            documentUrl: documentUrl.trim(),
            issueDate,
            expiryDate,
            verifiedBy,
          };

      const res = await fetch("/api/cm/evidence", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify(payload),
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        setErrorMsg(json.message || "Failed to upload document");
        return;
      }

      notify(`Document "${documentName}" saved & reminder scheduled for expiry ${expiryDate}.`);
      setModalOpen(false);
      cleanupPreviewUrl();
      setPreviewObjectUrl("");
      setPreviewMimeType("");
      setDocumentName("");
      setDocumentUrl("");
      setExtractInfo(null);
      await loadData(activePropFilter);
    } catch (err) {
      console.error("Upload error:", err);
      setErrorMsg("Network error saving document");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleVerifyDecision = async (id: string, decision: "verified" | "rejected") => {
    try {
      const res = await fetch("/api/cm/evidence", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({ id, decision }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        notify(`Document marked as ${decision}.`);
        setPreviewDoc((prev: any) =>
          prev && prev.id === id ? { ...prev, verificationStatus: decision } : prev
        );
        await loadData(activePropFilter);
      } else {
        setErrorMsg(json.message || "Failed to update verification status.");
      }
    } catch {}
  };

  const enrolledPropertyIds = new Set(properties.map((p) => p.id));

  const scopedObligations = obligations.filter((o) => {
    if (enrolledPropertyIds.size > 0 && o.propertyId && !enrolledPropertyIds.has(o.propertyId)) {
      return false;
    }
    if (activePropFilter !== "ALL" && o.propertyId !== activePropFilter) {
      return false;
    }
    if (!search) return true;
    const q = search.toLowerCase();
    return (
      (o.requirement || "").toLowerCase().includes(q) ||
      (o.authority || "").toLowerCase().includes(q) ||
      (o.propertyName || "").toLowerCase().includes(q) ||
      (o.category || "").toLowerCase().includes(q)
    );
  });

  const docsByObligation = new Map<string, any[]>();
  for (const doc of evidence) {
    if (!doc.obligationId) continue;
    const list = docsByObligation.get(doc.obligationId) || [];
    list.push(doc);
    docsByObligation.set(doc.obligationId, list);
  }

  const checklistCompletedCount = scopedObligations.filter(
    (o) => (docsByObligation.get(o.id)?.length || 0) > 0 && o.status !== "pending"
  ).length;

  const getDaysUntil = (dateStr?: string | null) => {
    if (!dateStr) return null;
    const todayStr = new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0];
    const diffMs =
      new Date(`${dateStr}T00:00:00`).getTime() - new Date(`${todayStr}T00:00:00`).getTime();
    return Math.round(diffMs / (1000 * 60 * 60 * 24));
  };

  const filtered = evidence.filter(
    (doc) =>
      !search ||
      (doc.documentName || "").toLowerCase().includes(search.toLowerCase()) ||
      (doc.requirement || "").toLowerCase().includes(search.toLowerCase()) ||
      (doc.propertyName || "").toLowerCase().includes(search.toLowerCase()) ||
      (doc.category || "").toLowerCase().includes(search.toLowerCase())
  );

  const isPreviewImage =
    previewMimeType.startsWith("image/") ||
    /\.(png|jpg|jpeg|webp|gif)$/i.test(documentName) ||
    documentUrl.startsWith("data:image/");
  const isPreviewPdf =
    previewMimeType === "application/pdf" ||
    /\.pdf$/i.test(documentName) ||
    documentUrl.startsWith("data:application/pdf");

  return (
    <div className="space-y-6 animate-fadeIn">
      {actionNotice && (
        <div className="fixed top-20 right-6 z-50 p-4 rounded-2xl bg-emerald-50 border border-emerald-500/40 text-emerald-800 text-xs font-semibold shadow-2xl flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-[#0D7B6C]" />
          <span>{actionNotice}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-3 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Link href="/vc/compliance" className="hover:text-[#0D7B6C]">Compliance Dashboard</Link>
            <span>/</span>
            <span className="text-[#0D7B6C] font-bold">Properties &amp; Documents</span>
          </div>
          <h1 className="text-2xl font-black text-slate-900 mt-1">Properties &amp; Documents</h1>
          <p className="text-xs text-slate-500">
            Add or import buildings, upload compliance PDFs/photos with automatic date extraction &amp; preview, and track renewal deadlines.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => loadData(activePropFilter)}
            disabled={loading}
            className="p-2 rounded-xl bg-white border border-slate-200 text-slate-700 hover:text-slate-900 cursor-pointer"
            title="Refresh"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          </button>
          <button
            type="button"
            onClick={() => { setPropErrorMsg(""); setPropModalOpen(true); }}
            className="px-4 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-2xs"
          >
            <Plus className="w-4 h-4 text-[#0D7B6C]" />
            <span>Add Property</span>
          </button>
          {properties.length > 0 && (
            <button
              type="button"
              onClick={() => openUploadModal()}
              className="px-4 py-2 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white font-bold text-xs flex items-center gap-1.5 shadow-sm cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              <span>Upload Document</span>
            </button>
          )}
        </div>
      </div>

      {/* STEP 1: COMPLIANCE PROPERTIES SECTION */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-black text-slate-900 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-[#0D7B6C]" />
            <span>Step 1 · Your Compliance Properties ({properties.length})</span>
          </h2>
          {properties.length > 1 && (
            <button
              type="button"
              onClick={() => setActivePropFilter("ALL")}
              className={`text-xs font-bold px-3 py-1 rounded-lg border cursor-pointer ${
                activePropFilter === "ALL"
                  ? "bg-[#0D7B6C] text-white border-[#0D7B6C]"
                  : "bg-white text-slate-600 border-slate-200 hover:border-slate-300"
              }`}
            >
              Show All Properties
            </button>
          )}
        </div>

        {loading && allProperties.length === 0 ? (
          <div className="p-8 rounded-2xl bg-white border border-slate-200 text-center text-xs text-slate-500">
            <Loader2 className="w-5 h-5 animate-spin mx-auto text-[#0D7B6C] mb-2" />
            Loading your properties...
          </div>
        ) : properties.length === 0 ? (
          <div className="p-10 rounded-3xl bg-white border border-dashed border-slate-300 text-center space-y-3 shadow-2xs">
            <Building2 className="w-10 h-10 text-[#0D7B6C] mx-auto" />
            <div className="text-base font-black text-slate-900">Add or import your first property</div>
            <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
              Add a new property or include one already saved in Rent Roll below. Once added, upload its Fire NOC, Lift License, PCB &amp; certificates — dates are auto-extracted and previewed before saving.
            </p>
            <div className="pt-1">
              <button
                type="button"
                onClick={() => { setPropErrorMsg(""); setPropModalOpen(true); }}
                className="px-5 py-2.5 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Add New Property</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {properties.map((p) => {
              const isSelected = activePropFilter === p.id;
              const docCount = evidence.filter((d) => d.propertyId === p.id).length;
              return (
                <div
                  key={p.id}
                  onClick={() => setActivePropFilter(isSelected ? "ALL" : p.id)}
                  className={`p-5 rounded-2xl border bg-white transition-all cursor-pointer space-y-3 shadow-2xs ${
                    isSelected
                      ? "border-[#0D7B6C] ring-2 ring-[#0D7B6C]/15"
                      : "border-slate-200 hover:border-teal-300"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-black text-slate-900 truncate">{p.propertyName}</div>
                      <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-1.5 mt-0.5">
                        <span className="font-mono font-semibold text-slate-600">{p.propertyCode}</span>
                        <span>·</span>
                        <span className="capitalize">{String(p.propertyType || "office").replace("_", " ")}</span>
                        {p.city && (
                          <>
                            <span>·</span>
                            <span className="inline-flex items-center gap-0.5">
                              <MapPin className="w-3 h-3" />
                              {p.city}{p.state ? `, ${p.state}` : ""}
                            </span>
                          </>
                        )}
                      </div>
                      {(p.address || Number(p.totalAreaSqft) > 0) && (
                        <div className="text-[10px] text-slate-400 truncate mt-1">
                          {p.address ? p.address : ""}
                          {p.address && Number(p.totalAreaSqft) > 0 ? " · " : ""}
                          {Number(p.totalAreaSqft) > 0 ? `${Number(p.totalAreaSqft).toLocaleString("en-IN")} sq ft` : ""}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={togglingPropId === p.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleToggleComplianceEnrollment(p.id, false);
                      }}
                      className="text-[10px] font-semibold px-2 py-1 rounded-lg bg-slate-50 hover:bg-rose-50 text-slate-500 hover:text-rose-700 border border-slate-200 cursor-pointer shrink-0"
                      title="Remove from Compliance list"
                    >
                      Remove
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
                    <span className="text-slate-600 font-semibold truncate">
                      {p.obligationsCount > 0 ? `${p.obligationsCount} checklist items` : "Setup needed"}
                      {activePropFilter === "ALL" || isSelected ? ` · ${docCount} files` : ""}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setChecklistProp({
                            id: p.id,
                            propertyName: p.propertyName,
                            propertyType: p.propertyType,
                            city: p.city,
                          });
                        }}
                        className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-[11px] inline-flex items-center gap-1 transition-colors cursor-pointer"
                        title="Select which statutory documents this building needs"
                      >
                        <ClipboardCheck className="w-3 h-3" />
                        <span>{p.obligationsCount > 0 ? "Checklist" : "Setup Docs"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openUploadModal(p.id);
                        }}
                        className="px-2.5 py-1.5 rounded-xl bg-teal-50 hover:bg-[#0D7B6C] text-[#0D7B6C] hover:text-white border border-teal-200 font-bold text-[11px] inline-flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        <Upload className="w-3 h-3" />
                        <span>Upload</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Import Existing Rent Roll Properties */}
        {rentRollOnlyProperties.length > 0 && (
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div>
              <div className="font-bold text-slate-800">Import Existing Properties from Rent Roll</div>
              <div className="text-[11px] text-slate-500">
                Pull building name, city, address &amp; area automatically — unselected properties remain excluded.
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {rentRollOnlyProperties.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  disabled={togglingPropId === p.id}
                  onClick={() => handleToggleComplianceEnrollment(p.id, true)}
                  className="px-3 py-1.5 rounded-xl bg-white hover:bg-teal-50 border border-slate-300 hover:border-[#0D7B6C] text-slate-700 hover:text-[#0D7B6C] font-semibold text-xs cursor-pointer transition-colors"
                >
                  {togglingPropId === p.id ? "Importing..." : `+ Include ${p.propertyName}`}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* STEP 2: PROPERTY CHECKLIST & DOCUMENTS WORKSPACE */}
      {properties.length > 0 && (
        <div className="space-y-5 pt-2 border-t border-slate-200">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-black text-slate-900 flex items-center gap-2">
                <FolderArchive className="w-4 h-4 text-[#0D7B6C]" />
                <span>
                  Step 2 · Required Documents &amp; Uploaded Files{" "}
                  {selectedPropertyObj ? `for ${selectedPropertyObj.propertyName}` : "Across All Compliance Properties"}
                </span>
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Track every required statutory certificate, upload missing PDFs, inspect full certificate details, or adjust dates.
              </p>
            </div>

            <div className="flex items-center gap-2.5 text-xs">
              {selectedPropertyObj && (
                <button
                  type="button"
                  onClick={() =>
                    setChecklistProp({
                      id: selectedPropertyObj.id,
                      propertyName: selectedPropertyObj.propertyName,
                      propertyType: selectedPropertyObj.propertyType,
                      city: selectedPropertyObj.city,
                    })
                  }
                  className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ClipboardCheck className="w-3.5 h-3.5 text-[#0D7B6C]" />
                  <span>Configure Checklist</span>
                </button>
              )}
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Search document, rule, property..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="bg-white border border-slate-200 rounded-xl pl-9 pr-3 py-1.5 text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:border-[#0D7B6C] w-56"
                />
              </div>
              <span className="text-slate-500 font-semibold">
                Files: <strong className="text-slate-900 font-mono">{filtered.length}</strong>
              </span>
            </div>
          </div>

          {/* Required Document Checklist Slots */}
          <div className="rounded-2xl bg-white border border-slate-200 shadow-2xs overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <ClipboardCheck className="w-4 h-4 text-[#0D7B6C]" />
                <span className="text-xs font-extrabold text-slate-900">
                  Required Document Checklist ({scopedObligations.length})
                </span>
                {scopedObligations.length > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-teal-50 text-[#0D7B6C] border border-teal-200">
                    {checklistCompletedCount} / {scopedObligations.length} Proof Uploaded
                  </span>
                )}
              </div>
              {selectedPropertyObj && scopedObligations.length === 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setChecklistProp({
                      id: selectedPropertyObj.id,
                      propertyName: selectedPropertyObj.propertyName,
                      propertyType: selectedPropertyObj.propertyType,
                      city: selectedPropertyObj.city,
                    })
                  }
                  className="text-xs font-bold text-[#0D7B6C] hover:underline cursor-pointer"
                >
                  + Select Required Documents for {selectedPropertyObj.propertyName}
                </button>
              )}
            </div>

            {scopedObligations.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 space-y-2">
                <p>
                  No statutory document checklist configured yet
                  {selectedPropertyObj ? ` for ${selectedPropertyObj.propertyName}` : ""}.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    const target = selectedPropertyObj || properties[0];
                    if (target) {
                      setChecklistProp({
                        id: target.id,
                        propertyName: target.propertyName,
                        propertyType: target.propertyType,
                        city: target.city,
                      });
                    }
                  }}
                  className="px-4 py-2 rounded-xl bg-[#0D7B6C] text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ClipboardCheck className="w-3.5 h-3.5" />
                  <span>Choose Required Documents</span>
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {scopedObligations.map((ob) => {
                  const linkedDocs = docsByObligation.get(ob.id) || [];
                  const latestDoc = linkedDocs[0] || null;
                  const isMissing = ob.status === "pending" || !latestDoc;
                  const daysLeft = getDaysUntil(latestDoc?.expiryDate || ob.nextDueDate);

                  return (
                    <div
                      key={ob.id}
                      className="px-5 py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors text-xs"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-slate-900 text-[13px]">{ob.requirement}</span>
                          {isMissing ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-amber-50 text-amber-800 border border-amber-200">
                              Missing Proof
                            </span>
                          ) : ob.status === "overdue" || ob.status === "critical_overdue" ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-rose-50 text-rose-700 border border-rose-200">
                              Expired / Overdue
                            </span>
                          ) : ob.status === "due_soon" ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-amber-50 text-amber-700 border border-amber-200">
                              Due Soon
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-emerald-50 text-[#0D7B6C] border border-emerald-200">
                              Uploaded &amp; Active
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-[#0D7B6C]">{ob.propertyName || "Property"}</span>
                          <span>·</span>
                          <span>{ob.authority || "Statutory Authority"}</span>
                          <span>·</span>
                          <span className="capitalize">{String(ob.frequency || "annual").replace("_", " ")}</span>
                          {latestDoc && (
                            <>
                              <span>·</span>
                              <span className="text-slate-700 font-medium truncate max-w-[220px]">
                                File: {latestDoc.documentName}
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                        {latestDoc?.expiryDate || ob.nextDueDate ? (
                          <div className="text-right mr-1">
                            <div className="font-mono font-semibold text-slate-800">
                              Exp: {latestDoc?.expiryDate || ob.nextDueDate}
                            </div>
                            {daysLeft !== null && (
                              <div
                                className={`text-[10px] font-bold ${
                                  daysLeft < 0
                                    ? "text-rose-600"
                                    : daysLeft <= 30
                                      ? "text-amber-700"
                                      : "text-[#0D7B6C]"
                                }`}
                              >
                                {daysLeft < 0
                                  ? `Overdue by ${Math.abs(daysLeft)}d`
                                  : `${daysLeft} days left`}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400 italic mr-1">No expiry date set</span>
                        )}

                        {latestDoc ? (
                          <>
                            <button
                              type="button"
                              onClick={() => openDocumentViewer(latestDoc)}
                              className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-[11px] inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5 text-[#0D7B6C]" />
                              <span>View PDF &amp; Details</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openUploadModal(ob.propertyId, ob.id)}
                              className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-teal-50 text-slate-600 hover:text-[#0D7B6C] font-semibold text-[11px] cursor-pointer"
                            >
                              Renew
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openUploadModal(ob.propertyId, ob.id)}
                            className="px-3.5 py-1.5 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white font-bold text-[11px] inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
                          >
                            <Upload className="w-3.5 h-3.5" />
                            <span>Upload PDF / Photo</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {filtered.length > 0 ? (
            <div className="space-y-2.5">
              <div className="text-xs font-extrabold text-slate-800 flex items-center gap-2">
                <FileCheck2 className="w-4 h-4 text-[#0D7B6C]" />
                <span>Uploaded Certificates &amp; Files ({filtered.length})</span>
              </div>
              {filtered.map((doc) => {
                const daysLeft = getDaysUntil(doc.expiryDate);
                return (
                <div
                  key={doc.id}
                  className="p-4 rounded-2xl bg-white border border-slate-200 shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="p-2.5 rounded-xl bg-teal-50 border border-teal-200 text-[#0D7B6C] shrink-0">
                      <FileCheck2 className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 text-sm truncate">{doc.documentName}</div>
                      <div className="text-slate-500 mt-0.5">
                        <span className="font-semibold text-[#0D7B6C]">{doc.propertyName || "Facility"}</span>
                        {" · "}
                        <strong className="text-slate-800">{doc.requirement}</strong>
                        {" · "}
                        <span className="capitalize">{doc.category?.replace("_", " ")}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 shrink-0">
                    <div className="text-right">
                      <span className="text-slate-700 font-mono font-medium">
                        {doc.issueDate || "—"} → {doc.expiryDate || "Ongoing"}
                      </span>
                      <div className="text-[10px] text-slate-500 flex items-center justify-end gap-1.5">
                        <span>Verified by {doc.verifiedBy || "Safety Lead"}</span>
                        {daysLeft !== null && (
                          <span
                            className={`font-bold ${
                              daysLeft < 0
                                ? "text-rose-600"
                                : daysLeft <= 30
                                  ? "text-amber-700"
                                  : "text-[#0D7B6C]"
                            }`}
                          >
                            ({daysLeft < 0 ? `${Math.abs(daysLeft)}d overdue` : `${daysLeft}d left`})
                          </span>
                        )}
                      </div>
                    </div>

                    <span
                      className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase ${
                        doc.expiryStatus === "expired" || doc.verificationStatus === "rejected"
                          ? "bg-rose-500/20 border border-rose-500/30 text-rose-600"
                          : doc.expiryStatus === "expiring_soon" || doc.verificationStatus === "pending"
                          ? "bg-amber-500/20 border border-amber-500/30 text-amber-800"
                          : "bg-emerald-500/10 border border-emerald-500/30 text-[#0D7B6C]"
                      }`}
                    >
                      {doc.verificationStatus === "pending"
                        ? "PENDING REVIEW"
                        : doc.verificationStatus === "rejected"
                        ? "REJECTED"
                        : doc.expiryStatus === "expired"
                        ? "EXPIRED"
                        : doc.expiryStatus === "expiring_soon"
                        ? "EXPIRING SOON"
                        : "VERIFIED & VALID"}
                    </span>

                    {doc.verificationStatus === "pending" && (
                      <button
                        type="button"
                        onClick={() => handleVerifyDecision(doc.id, "verified")}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] cursor-pointer"
                      >
                        Verify
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => openDocumentViewer(doc)}
                      className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-[11px] inline-flex items-center gap-1.5 cursor-pointer"
                      title="Open PDF & Full Details"
                    >
                      <Eye className="w-3.5 h-3.5 text-[#0D7B6C]" />
                      <span>Open Details &amp; PDF</span>
                    </button>
                  </div>
                </div>
                );
              })}
            </div>
          ) : scopedObligations.length === 0 ? (
            <div className="p-10 text-center text-slate-500 bg-white rounded-3xl border border-slate-200 space-y-3">
              <FolderArchive className="w-8 h-8 mx-auto text-slate-400" />
              <div className="font-bold text-slate-800">
                No documents uploaded yet{selectedPropertyObj ? ` for ${selectedPropertyObj.propertyName}` : ""}
              </div>
              <div className="text-xs text-slate-500 max-w-sm mx-auto">
                Upload a PDF or image certificate — issue &amp; expiry dates are automatically extracted and previewed before you save.
              </div>
              <button
                type="button"
                onClick={() => openUploadModal()}
                className="px-4 py-2 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Upload Document</span>
              </button>
            </div>
          ) : null}
        </div>
      )}

      {/* Upload Document Modal with Live Preview & Automatic Date Extraction */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4">
          <div
            className={`bg-white border border-slate-200 rounded-3xl p-6 sm:p-7 w-full shadow-2xl space-y-5 max-h-[92vh] overflow-y-auto ${
              previewObjectUrl || documentUrl ? "max-w-4xl" : "max-w-lg"
            }`}
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <Upload className="w-5 h-5 text-[#0D7B6C]" />
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">Upload Property Document</h3>
                  <p className="text-[11px] text-slate-500">
                    Upload a certificate to preview &amp; auto-extract Issue / Expiry dates (you can adjust dates manually).
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  cleanupPreviewUrl();
                  setModalOpen(false);
                }}
                className="text-slate-500 hover:text-slate-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {errorMsg && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            <form
              onSubmit={handleUploadSubmit}
              className={`grid gap-6 ${previewObjectUrl || documentUrl ? "grid-cols-1 lg:grid-cols-12" : "grid-cols-1"}`}
            >
              {/* Left Column when File Selected: Live Document Preview */}
              {(previewObjectUrl || documentUrl) && (
                <div className="lg:col-span-5 space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-800 flex items-center gap-1.5">
                      <Eye className="w-3.5 h-3.5 text-[#0D7B6C]" />
                      <span>Document Preview</span>
                    </span>
                    {isParsingDoc && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0D7B6C]">
                        <Loader2 className="w-3 h-3 animate-spin" />
                        Reading dates...
                      </span>
                    )}
                  </div>

                  <div className="rounded-2xl border border-slate-200 bg-slate-50 overflow-hidden min-h-[260px] flex items-center justify-center p-2">
                    {isPreviewPdf ? (
                      <iframe
                        src={previewObjectUrl || documentUrl}
                        title="Certificate Preview"
                        className="w-full h-80 rounded-xl bg-white"
                      />
                    ) : isPreviewImage ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={previewObjectUrl || documentUrl}
                        alt={documentName || "Uploaded Certificate Preview"}
                        className="w-full max-h-80 object-contain rounded-xl"
                      />
                    ) : (
                      <div className="p-6 text-center space-y-2">
                        <FileText className="w-10 h-10 text-[#0D7B6C] mx-auto" />
                        <div className="text-xs font-bold text-slate-800 break-all">{documentName || "Document Attached"}</div>
                        <div className="text-[11px] text-slate-500">Preview stored for verification</div>
                      </div>
                    )}
                  </div>

                  {extractInfo && (
                    <div
                      className={`p-3 rounded-xl border text-[11px] flex items-start gap-2 ${
                        extractInfo.confidence === "high"
                          ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                          : extractInfo.confidence === "medium"
                            ? "bg-teal-50 border-teal-200 text-teal-900"
                            : "bg-amber-50 border-amber-200 text-amber-800"
                      }`}
                    >
                      <Sparkles className="w-4 h-4 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-bold">
                          {extractInfo.confidence === "high"
                            ? "Issue & Expiry Dates Extracted"
                            : extractInfo.confidence === "medium"
                              ? "Partial Dates Extracted"
                              : "Manual Date Verification"}
                        </div>
                        <div className="mt-0.5 leading-relaxed">{extractInfo.notes}</div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Form Fields Column */}
              <div className={`${previewObjectUrl || documentUrl ? "lg:col-span-7" : ""} space-y-3.5 text-xs`}>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">1. Choose Document File (PDF / Image / DOCX) *</label>
                  <input
                    type="file"
                    accept=".pdf,.docx,.txt,image/*"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void handleFilePickedAndExtract(file);
                    }}
                    className="mb-2 block w-full text-[11px] text-slate-700 file:mr-3 file:py-2 file:px-3.5 file:rounded-xl file:border-0 file:bg-teal-50 file:text-[#0D7B6C] file:font-bold hover:file:bg-teal-100 cursor-pointer"
                  />
                  <input
                    type="text"
                    required
                    placeholder="Or paste existing document URL (https://...)"
                    value={documentUrl}
                    onChange={(e) => setDocumentUrl(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 text-slate-900 focus:outline-none focus:border-[#0D7B6C]"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">2. Property *</label>
                    <select
                      required
                      value={uploadPropertyId}
                      onChange={(e) => {
                        const nextProp = e.target.value;
                        setUploadPropertyId(nextProp);
                        const propObs = obligations.filter((o) => !nextProp || o.propertyId === nextProp);
                        setSelectedObligationId(propObs.length > 0 ? propObs[0].id : "NEW");
                      }}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 focus:outline-none focus:border-[#0D7B6C]"
                    >
                      {properties.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.propertyName} ({p.city || "Site"})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">Document / File Name *</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Fire_NOC_2026.pdf"
                      value={documentName}
                      onChange={(e) => setDocumentName(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 focus:outline-none focus:border-[#0D7B6C]"
                    />
                  </div>
                </div>

                <div>
                  <label className="font-semibold text-slate-700 block mb-1">3. Link Existing Rule or Auto-Create Requirement *</label>
                  <select
                    value={selectedObligationId}
                    onChange={(e) => setSelectedObligationId(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 focus:outline-none focus:border-[#0D7B6C]"
                  >
                    {matchingPropertyObligations.map((obl) => (
                      <option key={obl.id} value={obl.id}>
                        {obl.requirement} ({obl.category?.replace("_", " ")})
                      </option>
                    ))}
                    <option value="NEW">+ Auto-create requirement from document</option>
                  </select>
                </div>

                {selectedObligationId === "NEW" && (
                  <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="font-semibold text-slate-700 block mb-1">Requirement Name *</label>
                      <input
                        type="text"
                        required
                        list="common-doc-types"
                        value={customRequirement}
                        onChange={(e) => {
                          const val = e.target.value;
                          setCustomRequirement(val);
                          const preset = COMMON_DOCUMENT_TYPES.find((d) => d.label === val);
                          if (preset) setCustomCategory(preset.category);
                        }}
                        className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                      />
                      <datalist id="common-doc-types">
                        {COMMON_DOCUMENT_TYPES.map((d) => (
                          <option key={d.label} value={d.label} />
                        ))}
                      </datalist>
                    </div>
                    <div>
                      <label className="font-semibold text-slate-700 block mb-1">Domain</label>
                      <select
                        value={customCategory}
                        onChange={(e) => setCustomCategory(e.target.value)}
                        className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                      >
                        <option value="fire_safety">Fire Safety</option>
                        <option value="hvac_lift">Elevator / HVAC</option>
                        <option value="environmental">Environmental (PCB / STP)</option>
                        <option value="structural">Electrical &amp; Structural</option>
                        <option value="labor_law">Labour &amp; Vendor</option>
                        <option value="insurance">Insurance</option>
                        <option value="statutory">Other Statutory</option>
                      </select>
                    </div>
                  </div>
                )}

                <div className="p-3.5 rounded-2xl bg-teal-50/40 border border-teal-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-900">4. Extracted Dates (Edit manually if needed)</span>
                    <span className="text-[10px] font-semibold text-[#0D7B6C]">Used for alerts &amp; calendar</span>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="font-semibold text-slate-700 block mb-1">Issue Date</label>
                      <input
                        type="date"
                        required
                        value={issueDate}
                        onChange={(e) => setIssueDate(e.target.value)}
                        className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-900 focus:outline-none focus:border-[#0D7B6C]"
                      />
                    </div>
                    <div>
                      <label className="font-semibold text-slate-700 block mb-1">Expiry / Renewal Date *</label>
                      <input
                        type="date"
                        required
                        value={expiryDate}
                        onChange={(e) => setExpiryDate(e.target.value)}
                        className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-900 focus:outline-none focus:border-[#0D7B6C]"
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Verified By</label>
                  <input
                    type="text"
                    value={verifiedBy}
                    onChange={(e) => setVerifiedBy(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                  />
                </div>

                <div className="pt-2 flex justify-end gap-2 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => {
                      cleanupPreviewUrl();
                      setModalOpen(false);
                    }}
                    className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmitting || isParsingDoc}
                    className="px-5 py-2 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white text-xs font-black shadow-sm flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                  >
                    {isSubmitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                    <span>Confirm &amp; Save Document</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Full 2-Column Document Details & Inline PDF/Image Viewer */}
      {previewDoc && (() => {
        const linkedProperty = allProperties.find((p) => p.id === previewDoc.propertyId);
        const linkedOb = obligations.find((o) => o.id === previewDoc.obligationId);
        const previewDaysLeft = getDaysUntil(previewDoc.expiryDate);
        const isImg =
          String(previewDoc.documentUrl || "").startsWith("data:image/") ||
          /\.(png|jpg|jpeg|webp|gif)$/i.test(String(previewDoc.documentName || previewDoc.documentUrl || ""));

        return (
          <div className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white border border-slate-200 rounded-3xl p-5 sm:p-6 max-w-5xl w-full shadow-2xl space-y-4 max-h-[92vh] overflow-y-auto">
              {/* Top Bar */}
              <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-200">
                <div>
                  <div className="flex items-center gap-2">
                    <FileCheck2 className="w-5 h-5 text-[#0D7B6C]" />
                    <h3 className="text-base sm:text-lg font-extrabold text-slate-900">
                      {previewDoc.documentName}
                    </h3>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    <span className="font-semibold text-[#0D7B6C]">
                      {previewDoc.propertyName || linkedProperty?.propertyName || "Property"}
                    </span>
                    {linkedProperty?.city ? ` (${linkedProperty.city})` : ""} · {previewDoc.requirement}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {previewDoc.documentUrl && (
                    <a
                      href={previewDoc.documentUrl}
                      download={previewDoc.documentName || "certificate"}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download</span>
                    </a>
                  )}
                  {previewDoc.documentUrl && !String(previewDoc.documentUrl).startsWith("data:") && (
                    <a
                      href={previewDoc.documentUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Open Tab</span>
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => setPreviewDoc(null)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              {/* 2-Column Body */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* Left: PDF / Image Viewer */}
                <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-slate-50 overflow-hidden min-h-[380px] flex flex-col items-center justify-center">
                  {!previewDoc.documentUrl ? (
                    <div className="p-8 text-center text-xs text-slate-500 space-y-2">
                      <FileText className="w-8 h-8 mx-auto text-slate-400" />
                      <p>No file URL attached to this record yet.</p>
                    </div>
                  ) : isImg ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={previewDoc.documentUrl}
                      alt={previewDoc.documentName}
                      className="max-h-[68vh] w-auto object-contain"
                    />
                  ) : (
                    <iframe
                      src={previewDoc.documentUrl}
                      title={previewDoc.documentName}
                      className="w-full h-[68vh] bg-white"
                    />
                  )}
                </div>

                {/* Right: Complete Building + Statutory Details + Date Editor */}
                <div className="lg:col-span-5 flex flex-col justify-between gap-4 text-xs">
                  <div className="space-y-4">
                    {/* Status & Countdown */}
                    <div className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50/80 flex items-center justify-between gap-2">
                      <div>
                        <div className="text-[10px] font-bold uppercase text-slate-500">Certificate Status</div>
                        <div className="text-sm font-black text-slate-900 mt-0.5 capitalize">
                          {previewDoc.verificationStatus === "pending"
                            ? "Pending Verification"
                            : previewDoc.verificationStatus === "rejected"
                              ? "Rejected"
                              : previewDoc.expiryStatus === "expired"
                                ? "Expired — Renewal Needed"
                                : previewDoc.expiryStatus === "expiring_soon"
                                  ? "Expiring Soon"
                                  : "Active & Verified"}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-[10px] font-bold uppercase text-slate-500 flex items-center justify-end gap-1">
                          <Clock className="w-3 h-3" /> Countdown
                        </div>
                        <div
                          className={`text-sm font-black mt-0.5 ${
                            previewDaysLeft === null
                              ? "text-slate-600"
                              : previewDaysLeft < 0
                                ? "text-rose-600"
                                : previewDaysLeft <= 30
                                  ? "text-amber-700"
                                  : "text-[#0D7B6C]"
                          }`}
                        >
                          {previewDaysLeft === null
                            ? "Ongoing"
                            : previewDaysLeft < 0
                              ? `${Math.abs(previewDaysLeft)}d Overdue`
                              : `${previewDaysLeft} Days Left`}
                        </div>
                      </div>
                    </div>

                    {/* Metadata Grid */}
                    <div className="p-4 rounded-2xl border border-slate-200 bg-white space-y-2.5">
                      <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
                        Property &amp; Statutory Details
                      </div>
                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <span className="text-[10px] text-slate-400 block">Property</span>
                          <span className="font-bold text-slate-800">
                            {previewDoc.propertyName || linkedProperty?.propertyName || "—"}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] text-slate-400 block">Location / Type</span>
                          <span className="font-semibold text-slate-700 capitalize">
                            {linkedProperty?.city ? `${linkedProperty.city} · ` : ""}
                            {String(linkedProperty?.propertyType || "commercial").replace("_", " ")}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] text-slate-400 block">Statutory Requirement</span>
                          <span className="font-semibold text-slate-800">{previewDoc.requirement || "—"}</span>
                        </div>
                        <div>
                          <span className="text-[10px] text-slate-400 block">Issuing Authority</span>
                          <span className="font-semibold text-slate-700">
                            {linkedOb?.authority || previewDoc.category?.replace("_", " ") || "Authority"}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] text-slate-400 block">Verified By</span>
                          <span className="font-semibold text-slate-700">
                            {previewDoc.verifiedBy || "Awaiting Approval"}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] text-slate-400 block">Reminder Alerts</span>
                          <span className="font-semibold text-[#0D7B6C]">30d, 15d &amp; 7d before expiry</span>
                        </div>
                      </div>
                    </div>

                    {/* Edit Document Name & Dates */}
                    <form
                      onSubmit={handleSavePreviewDates}
                      className="p-4 rounded-2xl border border-teal-200/80 bg-teal-50/30 space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                          <Calendar className="w-3.5 h-3.5 text-[#0D7B6C]" />
                          Edit Extracted Dates &amp; Name
                        </span>
                      </div>
                      <div>
                        <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                          Certificate / Document Title
                        </label>
                        <input
                          value={editDocName}
                          onChange={(e) => setEditDocName(e.target.value)}
                          className="w-full px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-900"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                            Issue Date
                          </label>
                          <input
                            type="date"
                            value={editIssueDate}
                            onChange={(e) => setEditIssueDate(e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 font-mono"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                            Expiry / Renewal Date
                          </label>
                          <input
                            type="date"
                            value={editExpiryDate}
                            onChange={(e) => setEditExpiryDate(e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 font-mono"
                          />
                        </div>
                      </div>
                      <button
                        type="submit"
                        disabled={isSavingDocEdits}
                        className="w-full py-2 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white font-bold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        {isSavingDocEdits ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Save className="w-3.5 h-3.5" />
                        )}
                        <span>Save Updated Dates</span>
                      </button>
                    </form>
                  </div>

                  {/* Bottom Actions */}
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                    {previewDoc.verificationStatus === "pending" && (
                      <button
                        type="button"
                        onClick={() => handleVerifyDecision(previewDoc.id, "verified")}
                        className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs cursor-pointer"
                      >
                        Approve &amp; Verify
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        const propId = previewDoc.propertyId;
                        const obId = previewDoc.obligationId;
                        setPreviewDoc(null);
                        openUploadModal(propId, obId);
                      }}
                      className="ml-auto px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Upload Renewed PDF</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Guided Required Documents Checklist Modal (runs right after Add/Import Property) */}
      <PropertyChecklistModal
        isOpen={Boolean(checklistProp)}
        property={checklistProp}
        onClose={() => setChecklistProp(null)}
        onInitialized={async (createdCount) => {
          const propNameSaved = checklistProp?.propertyName || "Property";
          setChecklistProp(null);
          notify(
            `${createdCount} required document slot${createdCount === 1 ? "" : "s"} created for ${propNameSaved}. Upload each certificate below.`
          );
          await loadData(activePropFilter);
        }}
      />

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
                <span>{propErrorMsg}</span>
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
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Property Type</label>
                  <select
                    value={propType}
                    onChange={(e) => setPropType(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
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
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
                  />
                </div>
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Address / Zone</label>
                <input
                  value={propAddress}
                  onChange={(e) => setPropAddress(e.target.value)}
                  placeholder="Optional street / sector address"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900"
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
    </div>
  );
}
