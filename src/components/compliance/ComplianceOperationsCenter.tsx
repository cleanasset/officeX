"use client";

import React, { useState, useEffect, useMemo } from "react";
import {
  ShieldCheck, ShieldAlert, AlertTriangle, CheckCircle, Clock,
  Calendar, FileText, Upload, Plus, Search, Filter, Eye,
  Building, Wrench, Flame, Zap, Award, AlertCircle, ChevronRight,
  TrendingUp, Download, RefreshCw, X, ChevronDown, Check,
  BarChart3, Layers, SlidersHorizontal, Lock, CheckCircle2, ArrowRight,
  Compass, Building2
} from "lucide-react";
import { getComplianceEntitlements, ComplianceEntitlements } from "@/lib/vc-entitlements";
import { getClientAuthHeaders } from "@/lib/auth-storage";

interface ComplianceOperationsCenterProps {
  portalRole?: "owner" | "fm" | "admin";
  defaultProperty?: string;
}

// Mandatory Statutory Document Catalog for Indian Commercial Buildings & Towers
export interface MandatoryDocumentTemplate {
  key: string;
  name: string;
  shortTitle: string;
  category: string;
  authority: string;
  frequency: string;
  criticality: "CRITICAL" | "HIGH" | "MEDIUM";
  weight: number;
  description: string;
  iconType: "fire" | "lift" | "env" | "building" | "power" | "electrical" | "structural" | "water";
}

export const MANDATORY_STATUTORY_DOCUMENTS: MandatoryDocumentTemplate[] = [
  {
    key: "fire_noc",
    name: "Fire Safety Certificate & NOC (Form-B Inspection)",
    shortTitle: "Fire Safety NOC",
    category: "Fire & Life Safety",
    authority: "Directorate of Fire & Emergency Services",
    frequency: "ANNUAL",
    criticality: "CRITICAL",
    weight: 25,
    description: "Annual municipal fire prevention, hydrants, sprinklers & life safety inspection clearance.",
    iconType: "fire"
  },
  {
    key: "lift_license",
    name: "Elevator & Escalator Safety License (Form-A)",
    shortTitle: "Lift Safety License",
    category: "Lift & Escalator",
    authority: "Chief Electrical Inspectorate / PWD Lift Division",
    frequency: "ANNUAL",
    criticality: "CRITICAL",
    weight: 20,
    description: "Annual statutory lift operation license, rope test & emergency brake safety certificate.",
    iconType: "lift"
  },
  {
    key: "spcb_cto",
    name: "Pollution Control Board Consent to Operate (CTO)",
    shortTitle: "SPCB Consent (CTO)",
    category: "Environmental",
    authority: "State Pollution Control Board (SPCB / CPCB)",
    frequency: "BIENNIAL",
    criticality: "HIGH",
    weight: 15,
    description: "Air & Water Pollution Prevention Acts consent for building emissions & effluent discharge.",
    iconType: "env"
  },
  {
    key: "occupancy_cert",
    name: "Commercial Occupancy Certificate (OC) / BU Permission",
    shortTitle: "Occupancy Certificate (OC)",
    category: "Municipal & Structural",
    authority: "Municipal Urban Development Authority",
    frequency: "PERMANENT",
    criticality: "CRITICAL",
    weight: 15,
    description: "Permanent building authorization certifying construction per approved sanction plans.",
    iconType: "building"
  },
  {
    key: "dg_cpcb",
    name: "Diesel Generator CPCB-IV Emission & Noise Test",
    shortTitle: "DG Emission & Noise Test",
    category: "Electrical & Power",
    authority: "Central Pollution Control Board (CPCB)",
    frequency: "QUARTERLY",
    criticality: "HIGH",
    weight: 10,
    description: "Acoustic enclosure noise dbA check and stack emission particulate monitoring report.",
    iconType: "power"
  },
  {
    key: "electrical_substation",
    name: "Electrical Substation & Transformer Safety NOC (CEIG)",
    shortTitle: "Electrical Substation NOC",
    category: "Electrical & Power",
    authority: "Central / State Electrical Inspectorate to Govt (CEIG)",
    frequency: "ANNUAL",
    criticality: "HIGH",
    weight: 10,
    description: "Transformer insulation resistance, HT/LT switchgear, and earth-pit resistance sign-off.",
    iconType: "electrical"
  },
  {
    key: "facade_audit",
    name: "Building Facade Stability & BMU Anchor Audit",
    shortTitle: "Facade & BMU Audit",
    category: "Structural Safety",
    authority: "Certified Chartered Structural Engineer",
    frequency: "ANNUAL",
    criticality: "MEDIUM",
    weight: 5,
    description: "Glass curtain-wall integrity, anchor bolt pull tests, and BMU cradle load certificate.",
    iconType: "structural"
  },
  {
    key: "stp_water",
    name: "STP Treated Water Quality & Discharge Lab Test",
    shortTitle: "Water / STP Lab Test",
    category: "Environmental",
    authority: "State Pollution Control Board / Accredited Lab",
    frequency: "QUARTERLY",
    criticality: "MEDIUM",
    weight: 5,
    description: "Sewage treatment plant treated effluent BOD/COD/TDS testing certifying reuse standards.",
    iconType: "water"
  }
];

// Mock Detector: Identifies legacy dummy IDs to guarantee zero mock data
const isMockEntry = (item: any): boolean => {
  if (!item || typeof item !== "object") return true;
  const id = String(item.id || "");
  if (
    id.startsWith("obl-00") ||
    id === "obl-001" || id === "obl-002" || id === "obl-003" || id === "obl-004" || id === "obl-005" || id === "obl-006" ||
    id === "INC-2026-081" || id === "INC-2026-082" || id === "INC-2026-083" || id === "INC-2026-089" || id === "INC-2026-092" || id === "INC-2026-104" ||
    id === "CAPA-2026-089" || id === "CAPA-2026-092" || id === "CAPA-2026-104" || id === "CAPA-2026-105" || id === "CAPA-2026-106" ||
    id.startsWith("PTW-2026-40") || id.startsWith("PTW-2026-44") ||
    id === "RSK-001" || id === "RSK-002" || id === "RSK-003"
  ) {
    return true;
  }
  const certNo = String(item.certificateNumber || "");
  if (
    certNo === "NOC-MH-2025-8812-B" ||
    certNo === "LIFT-INSP-2025-441" ||
    certNo === "SPCB/CTO/AIR-WATER/9902" ||
    certNo === "DG-CPCB-Q2-2026-118" ||
    certNo === "MCGM-OC-COMM-2022-771" ||
    certNo === "STRUCT-FACADE-2025-309"
  ) {
    return true;
  }
  return false;
};

export default function ComplianceOperationsCenter({
  portalRole = "owner",
  defaultProperty = "Commercial Asset"
}: ComplianceOperationsCenterProps) {
  const [activeTab, setActiveTab] = useState<
    "dashboard" | "register" | "calendar" | "evidence" | "incidents" | "capa" | "permits" | "risks" | "inspections"
  >("dashboard");

  const [toast, setToast] = useState<{ message: string; type: "success" | "error" | "info" } | null>(null);
  const [selectedProperty, setSelectedProperty] = useState(defaultProperty);
  const [propertiesList, setPropertiesList] = useState<any[]>([]);
  const [selectedPropertyId, setSelectedPropertyId] = useState<string>("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");

  // Package Entitlements & Feature Restrictions State
  const [entitlements, setEntitlements] = useState<ComplianceEntitlements>(getComplianceEntitlements("none"));
  const [showUpgradeModal, setShowUpgradeModal] = useState<string | null>(null);

  useEffect(() => {
    async function loadSub() {
      try {
        const res = await fetch("/api/vc/subscription/status", { headers: getClientAuthHeaders() });
        if (res.ok) {
          const data = await res.json();
          if (data.complianceEntitlements) {
            setEntitlements(data.complianceEntitlements);
          } else if (data.subscribed) {
            setEntitlements(getComplianceEntitlements(data.planName || "enterprise"));
          }
        }
      } catch {}
    }
    loadSub();
  }, []);

  // Modals & Upload State
  const [selectedObligation, setSelectedObligation] = useState<any | null>(null);
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [uploadObligationId, setUploadObligationId] = useState<string | null>(null);
  const [selectedIncidentForCapa, setSelectedIncidentForCapa] = useState<any | null>(null);

  // Upload Form State
  const [uploadFormData, setUploadFormData] = useState({
    requirementKey: "",
    name: "",
    category: "Fire & Life Safety",
    authority: "",
    frequency: "ANNUAL",
    criticality: "CRITICAL" as "CRITICAL" | "HIGH" | "MEDIUM",
    weight: 20,
    certificateNumber: "",
    issueDate: new Date().toISOString().split("T")[0],
    expiryDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().split("T")[0],
    isPermanent: false,
    fileName: ""
  });

  // Compliance Datasets (CM-01 to CM-16) - Live Persistent Backend Store
  const [obligations, setObligations] = useState<any[]>([]);
  const [incidents, setIncidents] = useState<any[]>([]);
  const [capas, setCapas] = useState<any[]>([]);
  const [permits, setPermits] = useState<any[]>([]);
  const [risks, setRisks] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);

  const fetchComplianceData = async () => {
    try {
      setIsLoading(true);
      const headers = getClientAuthHeaders();
      const propQuery = selectedPropertyId ? `?propertyId=${encodeURIComponent(selectedPropertyId)}` : "";
      const [propRes, oblRes, evRes, incRes, capaRes, permRes, riskRes] = await Promise.all([
        fetch("/api/cm/properties", { headers }),
        fetch(`/api/cm/obligations${propQuery}`, { headers }),
        fetch(`/api/cm/evidence${propQuery}`, { headers }),
        fetch(`/api/cm/incidents${propQuery}`, { headers }),
        fetch("/api/cm/capa", { headers }),
        fetch(`/api/cm/permits${propQuery}`, { headers }),
        fetch(`/api/cm/risks${propQuery}`, { headers }),
      ]);

      if (propRes.ok) {
        const propJson = await propRes.json();
        const propsArr = Array.isArray(propJson.data) ? propJson.data : [];
        setPropertiesList(propsArr);
        if (propsArr.length > 0 && !selectedPropertyId) {
          setSelectedPropertyId(propsArr[0].id);
          setSelectedProperty(propsArr[0].propertyName);
        }
      }

      const evRows = evRes.ok ? (await evRes.json()).data || [] : [];
      if (oblRes.ok) {
        const oblJson = await oblRes.json();
        const rawObs = Array.isArray(oblJson.data) ? oblJson.data : [];
        const weightMap: Record<string, number> = { critical: 25, high: 15, medium: 10, low: 5 };
        setObligations(
          rawObs.map((o: any) => {
            const matchedEv = evRows.find((e: any) => e.obligationId === o.id);
            const effStatus = o.computedStatus || o.status;
            return {
              id: o.id,
              name: o.requirement,
              requirementKey: o.subcategory || o.id,
              category: o.category,
              authority: o.authority || "Regulatory Authority",
              frequency: String(o.frequency || "annual").toUpperCase(),
              criticality: String(o.criticality || "medium").toUpperCase(),
              weight: weightMap[String(o.criticality || "medium").toLowerCase()] || 10,
              status: effStatus === "due_soon" ? "expiring_soon" : effStatus === "critical_overdue" ? "overdue" : effStatus,
              dueDate: o.nextDueDate || "",
              expiryDate: o.nextDueDate || "",
              issueDate: matchedEv?.issueDate || "",
              certificateNumber: matchedEv?.documentName || o.subcategory || "Registered",
              fileName: matchedEv?.documentUrl || "",
              verified: Boolean(matchedEv?.verificationStatus === "verified" || effStatus === "compliant"),
              ownerName: o.ownerName || "Compliance Lead",
              propertyName: o.propertyName || selectedProperty,
            };
          })
        );
      }

      if (incRes.ok) {
        const incJson = await incRes.json();
        setIncidents(
          (Array.isArray(incJson.data) ? incJson.data : []).map((inc: any) => ({
            id: inc.id,
            title: `${String(inc.incidentType).replace("_", " ")} — ${String(inc.description || "").slice(0, 80)}`,
            severity: inc.severity,
            location: inc.location,
            immediateAction: inc.immediateAction || "Logged for investigation",
            status: inc.status,
          }))
        );
      }

      if (capaRes.ok) {
        const capaJson = await capaRes.json();
        setCapas(
          (Array.isArray(capaJson.data) ? capaJson.data : []).map((c: any) => ({
            id: c.id,
            action: c.action || c.title,
            owner: c.ownerName,
            dueDate: c.dueDate,
            status: c.status,
            evidenceAttached: Boolean(c.evidenceUrl),
            evidenceFileName: c.evidenceUrl || "",
          }))
        );
      }

      if (permRes.ok) {
        const permJson = await permRes.json();
        setPermits(
          (Array.isArray(permJson.data) ? permJson.data : []).map((p: any) => ({
            id: p.id,
            permitNumber: p.permitNumber,
            permitType: p.permitType,
            contractor: p.contractorName,
            location: p.propertyName || "Facility",
            riskControls: p.riskControls,
            vendorPrerequisiteValid: true,
            status: p.status === "pending" ? "pending_approval" : p.status,
          }))
        );
      }

      if (riskRes.ok) {
        const riskJson = await riskRes.json();
        setRisks(
          (Array.isArray(riskJson.data) ? riskJson.data : []).map((r: any) => ({
            ...r,
            rating: r.inherentScore >= 15 ? "CRITICAL" : r.inherentScore >= 10 ? "HIGH" : "MEDIUM",
            owner: r.ownerName || "Safety Officer",
          }))
        );
      }
    } catch (err) {
      console.error("Failed to load compliance data:", err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchComplianceData();
  }, [selectedPropertyId]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const orgName = localStorage.getItem("officex_org_name") || localStorage.getItem("officex_active_org");
      if (orgName) {
        setSelectedProperty(orgName);
      }
    }
  }, []);

  const showToast = (message: string, type: "success" | "error" | "info" = "success") => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4000);
  };

  // Open upload modal pre-filled with a statutory document template
  const openUploadForTemplate = (tpl: MandatoryDocumentTemplate) => {
    setUploadFormData({
      requirementKey: tpl.key,
      name: tpl.name,
      category: tpl.category,
      authority: tpl.authority,
      frequency: tpl.frequency,
      criticality: tpl.criticality,
      weight: tpl.weight,
      certificateNumber: "",
      issueDate: new Date().toISOString().split("T")[0],
      expiryDate: tpl.frequency === "PERMANENT" ? "2099-12-31" : new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().split("T")[0],
      isPermanent: tpl.frequency === "PERMANENT",
      fileName: ""
    });
    setUploadObligationId(null);
    setShowUploadModal(true);
  };

  // Handle saving real user-uploaded certificate to persistent PostgreSQL vault
  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadFormData.name.trim()) return;

    const expiry = uploadFormData.isPermanent ? "2099-12-31" : (uploadFormData.expiryDate || "2099-12-31");
    const certNum = uploadFormData.certificateNumber.trim() || `CERT-${Date.now().toString().slice(-6)}`;
    const fileName = uploadFormData.fileName || `${uploadFormData.name.replace(/[^a-zA-Z0-9]/g, "_")}.pdf`;
    const headers = { "Content-Type": "application/json", ...getClientAuthHeaders() };

    const catLower = uploadFormData.category.toLowerCase();
    const mappedCategory = catLower.includes("fire")
      ? "fire_safety"
      : catLower.includes("lift") || catLower.includes("electrical") || catLower.includes("power")
      ? "hvac_lift"
      : catLower.includes("env") || catLower.includes("water")
      ? "environmental"
      : catLower.includes("structural")
      ? "structural"
      : "statutory";

    try {
      let targetObId = uploadObligationId;
      if (!targetObId) {
        const oblRes = await fetch("/api/cm/obligations", {
          method: "POST",
          headers,
          body: JSON.stringify({
            propertyId: selectedPropertyId || undefined,
            propertyName: selectedProperty,
            requirement: uploadFormData.name.trim(),
            subcategory: uploadFormData.requirementKey || undefined,
            category: mappedCategory,
            authority: uploadFormData.authority.trim() || "Government Regulatory Authority",
            frequency: uploadFormData.frequency.toLowerCase(),
            criticality: uploadFormData.criticality.toLowerCase(),
            nextDueDate: expiry,
          }),
        });
        const oblJson = await oblRes.json();
        if (!oblRes.ok || !oblJson.success) {
          showToast(oblJson.message || "Failed to register obligation", "error");
          return;
        }
        targetObId = oblJson.data.id;
      }

      const evRes = await fetch("/api/cm/evidence", {
        method: "POST",
        headers,
        body: JSON.stringify({
          obligationId: targetObId,
          documentName: `${certNum} (${fileName})`,
          documentUrl: fileName,
          issueDate: uploadFormData.issueDate,
          expiryDate: expiry,
        }),
      });
      const evJson = await evRes.json();
      if (!evRes.ok || !evJson.success) {
        showToast(evJson.message || "Obligation saved, but evidence attachment failed", "error");
        return;
      }

      showToast(`✓ "${uploadFormData.name}" saved to Compliance Vault!`, "success");
      setShowUploadModal(false);
      setUploadObligationId(null);
      await fetchComplianceData();
    } catch (err: any) {
      showToast(err.message || "Failed to upload evidence", "error");
    }
  };

  // Handle Certificate Official Download Record
  const handleDownloadCertificate = (o: any) => {
    const content = `OFFICEX STATUTORY COMPLIANCE VAULT
==================================================
Asset: ${selectedProperty}
Document: ${o.name}
Registration / Certificate No: ${o.certificateNumber}
Regulatory Authority: ${o.authority}
Category: ${o.category}
Frequency: ${o.frequency}
Issue Date: ${o.issueDate || "N/A"}
Expiry / Due Date: ${o.dueDate || o.expiryDate || "N/A"}
Verification Status: ${o.verified ? "VERIFIED BY COMPLIANCE OFFICER" : "PENDING VERIFICATION"}
Attached Evidence File: ${o.fileName || "official_certified_scan.pdf"}
Vault Timestamp: ${o.uploadedAt || new Date().toISOString()}
==================================================
`;
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${o.name.replace(/[^a-zA-Z0-9]/g, "_")}_Record.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast(`Downloading official record for ${o.name}...`, "info");
  };

  // Icon Helper for Template Cards
  const renderDocIcon = (type: string, className: string = "w-5 h-5") => {
    switch (type) {
      case "fire": return <Flame className={`${className} text-orange-500`} />;
      case "lift": return <Building className={`${className} text-purple-600`} />;
      case "env": return <Compass className={`${className} text-emerald-600`} />;
      case "building": return <Building2 className={`${className} text-blue-600`} />;
      case "power": return <Zap className={`${className} text-amber-500`} />;
      case "electrical": return <Zap className={`${className} text-yellow-600`} />;
      case "structural": return <Layers className={`${className} text-slate-700`} />;
      case "water": return <RefreshCw className={`${className} text-cyan-600`} />;
      default: return <FileText className={`${className} text-teal-600`} />;
    }
  };

  // BR-C03 Weighted Score Calculation
  const { complianceScore, totalWeight, compliantCount, dueCount, overdueCount, criticalOverdueCount } = useMemo(() => {
    if (obligations.length === 0) {
      return {
        complianceScore: 0,
        totalWeight: 0,
        compliantCount: 0,
        dueCount: 0,
        overdueCount: 0,
        criticalOverdueCount: 0
      };
    }

    let tWeight = 0;
    let eWeight = 0;
    let cCount = 0;
    let dCount = 0;
    let oCount = 0;
    let critOverdue = 0;

    obligations.forEach(o => {
      tWeight += o.weight;
      if (o.status === "compliant") {
        eWeight += o.weight;
        cCount++;
      } else if (o.status === "expiring_soon") {
        eWeight += o.weight * 0.85;
      } else if (o.status === "due") {
        eWeight += o.weight * 0.50;
        dCount++;
      } else if (o.status === "overdue") {
        oCount++;
        if (o.criticality === "CRITICAL") critOverdue++;
      }
    });

    const score = tWeight > 0 ? Math.round((eWeight / tWeight) * 100) : 0;
    return {
      complianceScore: score,
      totalWeight: tWeight,
      compliantCount: cCount,
      dueCount: dCount,
      overdueCount: oCount,
      criticalOverdueCount: critOverdue
    };
  }, [obligations]);

  // Handle Evidence Verification (C-012 / BR-C06)
  const handleVerifyEvidence = async (oblId: string) => {
    try {
      const res = await fetch("/api/cm/obligations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({ id: oblId, status: "compliant" }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || "Mandatory verified evidence required first.", "error");
        return;
      }
      showToast(data.message || "Obligation marked compliant.", "success");
      await fetchComplianceData();
    } catch (err: any) {
      showToast(err.message || "Verification failed", "error");
    }
  };

  // Handle CAPA Closure (BR-C08, C-022, C-023)
  const handleCloseCapa = async (capa: any) => {
    const proof = capa.evidenceFileName || prompt("Enter resolution evidence URL / proof reference to close CAPA:");
    if (!proof) return;
    try {
      const res = await fetch("/api/cm/capa", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          id: capa.id,
          status: "closed",
          evidenceUrl: proof,
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || data.error || "CAPA cannot close without attached evidence.", "error");
        return;
      }
      showToast("✓ CAPA closed with validated audit evidence.", "success");
      await fetchComplianceData();
    } catch (err: any) {
      showToast(err.message || "Failed to close CAPA", "error");
    }
  };

  // Handle Permit Approval (BR-C11, C-029)
  const handleApprovePermit = async (permit: any) => {
    try {
      const res = await fetch("/api/cm/permits", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          id: permit.id,
          status: "approved",
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || data.error || "Approval blocked: Contractor prerequisite expired.", "error");
        return;
      }
      showToast("Permit to Work approved and active.", "success");
      await fetchComplianceData();
    } catch (err: any) {
      showToast(err.message || "Failed to approve permit", "error");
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

      {/* Top Banner & Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white border border-slate-200/90 rounded-2xl p-5 shadow-xs">
        <div>
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-teal-50 text-[#0F8B7D] border border-teal-200">
              INSTITUTIONAL GOVERNANCE SUITE
            </span>
            <span className="text-xs font-bold text-slate-400">|</span>
            <span className="text-xs font-bold text-slate-600">{selectedProperty}</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight mt-1">
            Statutory Compliance Radar &amp; EHS Center
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Institutional statutory compliance repository, automated renewal radar, audit-ready evidence vault, CAPA, and PTW.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {propertiesList.length > 0 && (
            <select
              value={selectedPropertyId}
              onChange={(e) => {
                const pid = e.target.value;
                setSelectedPropertyId(pid);
                const found = propertiesList.find((p) => p.id === pid);
                if (found) setSelectedProperty(found.propertyName);
              }}
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-800 text-xs font-bold"
            >
              {propertiesList.map((p) => (
                <option key={p.id} value={p.id}>{p.propertyName}</option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={async () => {
              const pName = prompt("Enter New Property / Site Name:");
              if (!pName || !pName.trim()) return;
              const pCity = prompt("City (optional):") || "";
              try {
                const res = await fetch("/api/cm/properties", {
                  method: "POST",
                  headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
                  body: JSON.stringify({ propertyName: pName.trim(), city: pCity.trim() }),
                });
                const json = await res.json();
                if (!res.ok || !json.success) {
                  showToast(json.message || "Could not add property", "error");
                  return;
                }
                setSelectedPropertyId(json.data.id);
                setSelectedProperty(json.data.propertyName);
                showToast(`✓ Property "${json.data.propertyName}" added!`, "success");
                await fetchComplianceData();
              } catch {
                showToast("Failed to add property", "error");
              }
            }}
            className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer"
          >
            <Plus size={14} className="text-teal-700" /> Add Property
          </button>
          <button
            onClick={() => fetchComplianceData()}
            disabled={isLoading}
            className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw size={14} className={isLoading ? "animate-spin text-teal-600" : ""} /> Refresh
          </button>

          <button
            onClick={() => {
              setUploadFormData({
                requirementKey: "custom",
                name: "",
                category: "Fire & Life Safety",
                authority: "",
                frequency: "ANNUAL",
                criticality: "HIGH",
                weight: 15,
                certificateNumber: "",
                issueDate: new Date().toISOString().split("T")[0],
                expiryDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().split("T")[0],
                isPermanent: false,
                fileName: ""
              });
              setUploadObligationId(null);
              setShowUploadModal(true);
            }}
            className="px-3.5 py-2 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7368] text-white text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer"
          >
            <Upload size={14} /> Upload Evidence
          </button>
          <button
            onClick={async () => {
              const title = prompt("Enter Incident Title (e.g. Chiller refrigerant leak in basement):");
              if (!title) return;
              const location = prompt("Enter Location (e.g. Basement 1 Chiller Plant):") || "Main Facility";
              const action = prompt("Enter Immediate Action Taken (e.g. Isolated line, activated exhaust):") || "Immediate isolation";
              try {
                const res = await fetch("/api/cm/incidents", {
                  method: "POST",
                  headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
                  body: JSON.stringify({
                    propertyId: selectedPropertyId || undefined,
                    propertyName: selectedProperty,
                    location,
                    incidentType: "safety",
                    severity: "high",
                    description: title,
                    immediateAction: action,
                  })
                });
                const data = await res.json();
                if (res.ok && data.success) {
                  showToast(data.message || "Incident logged. Linked CAPA initialized.", "success");
                  await fetchComplianceData();
                } else {
                  showToast(data.message || data.error || "Failed to log incident", "error");
                }
              } catch (err: any) {
                showToast(err.message || "Error logging incident", "error");
              }
            }}
            className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-black text-white text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer"
          >
            <AlertTriangle size={14} /> Log Incident
          </button>
        </div>
      </div>

      {/* Critical Overdue Gating Banner (BR-C04) */}
      {criticalOverdueCount > 0 && (
        <div className="bg-red-50 border border-red-200 text-red-950 rounded-2xl p-4 shadow-xs flex items-center justify-between animate-pulse">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-xl bg-red-100 text-red-700 flex items-center justify-center shrink-0">
              <Flame size={18} />
            </div>
            <div>
              <p className="text-xs font-black">CRITICAL STATUTORY COMPLIANCE OVERDUE</p>
              <p className="text-[11px] text-red-800">
                1 or more critical obligations are past renewal date. Municipal audit liability active.
              </p>
            </div>
          </div>
          <button
            onClick={() => { setActiveTab("register"); setCategoryFilter("Structural Safety"); }}
            className="px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-black cursor-pointer shadow-xs"
          >
            View Critical Item
          </button>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex items-center gap-1 border-b border-slate-200 overflow-x-auto pb-px">
        {[
          { key: "dashboard", label: "Dashboard", icon: BarChart3, enterpriseOnly: false },
          { key: "register", label: "Obligations Register", icon: FileText, badge: entitlements.maxLicenses < 48 ? Math.min(15, obligations.length) : obligations.length, enterpriseOnly: false },
          { key: "calendar", label: "52-Week Calendar", icon: Calendar, enterpriseOnly: false },
          { key: "evidence", label: "Evidence Vault", icon: Upload, enterpriseOnly: false },
          { key: "incidents", label: "Incidents Register", icon: AlertCircle, badge: incidents.length, enterpriseOnly: false },
          { key: "capa", label: "CAPA Board", icon: CheckCircle2, badge: capas.filter(c => c.status !== "closed").length, badgeColor: "bg-amber-100 text-amber-800", enterpriseOnly: true },
          { key: "permits", label: "Permits to Work (PTW)", icon: ShieldCheck, badge: permits.length, enterpriseOnly: true },
          { key: "risks", label: "Risk Matrix 5x5", icon: ShieldAlert, badge: risks.length, enterpriseOnly: true }
        ].map(t => {
          const Icon = t.icon;
          const isActive = activeTab === t.key;
          const isLocked = t.enterpriseOnly && !entitlements.canAccessCapa;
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
                <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 flex items-center gap-1 ml-0.5">
                  <Lock size={9} /> Enterprise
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
      {/* TAB 1: EXECUTIVE DASHBOARD & WEIGHTED SCORECARD (CM-01, BR-C03)           */}
      {/* ───────────────────────────────────────────────────────────────────────── */}
      {activeTab === "dashboard" && (
        <div className="flex flex-col gap-6">
          {/* Top Scorecard Matrix */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="bg-gradient-to-br from-teal-800 to-[#0F8B7D] p-5 rounded-2xl text-white shadow-md flex items-center justify-between">
              <div>
                <span className="text-[10px] font-black uppercase tracking-widest text-teal-200">WEIGHTED COMPLIANCE SCORE</span>
                <p className="text-4xl font-black mt-1">{complianceScore}%</p>
                <span className="text-[10px] text-teal-100 font-bold block mt-1">Weighted Score Active</span>
              </div>
              <div className="w-14 h-14 rounded-2xl bg-white/15 border border-white/20 flex items-center justify-center text-white">
                <Award size={28} />
              </div>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-2xs">
              <span className="text-[10px] font-bold text-slate-400 uppercase block">Compliant Obligations</span>
              <p className="text-3xl font-black text-emerald-600 mt-1">{compliantCount} / {obligations.length}</p>
              <span className="text-[10px] text-slate-500 font-medium mt-1 block">Valid Certificates Uploaded</span>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-2xs">
              <span className="text-[10px] font-bold text-slate-400 uppercase block">Due in 30 Days</span>
              <p className="text-3xl font-black text-amber-600 mt-1">{dueCount}</p>
              <span className="text-[10px] text-amber-700 font-bold mt-1 block">Renewal Workflows Initiated</span>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-2xs">
              <span className="text-[10px] font-bold text-slate-400 uppercase block">Open CAPAs</span>
              <p className="text-3xl font-black text-blue-600 mt-1">{capas.filter(c => c.status !== "closed").length}</p>
              <span className="text-[10px] text-blue-700 font-bold mt-1 block">Remediation in progress</span>
            </div>
          </div>

          {/* Critical Obligation Radar Cards */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-sm font-black text-slate-900">Critical Statutory Radar (Top 6 Obligations)</h3>
                <p className="text-xs text-slate-500">Live validity clocks and issuing authority linkages.</p>
              </div>
              <button
                onClick={() => setActiveTab("register")}
                className="text-xs font-bold text-[#0F8B7D] hover:underline flex items-center gap-1 cursor-pointer"
              >
                <span>View All In Register</span>
                <ArrowRight size={13} />
              </button>
            </div>

            {obligations.length === 0 ? (
              <div className="p-8 text-center flex flex-col items-center justify-center gap-3 border border-dashed border-slate-200 rounded-2xl bg-gradient-to-b from-slate-50/70 to-teal-50/20">
                <div className="w-12 h-12 rounded-2xl bg-teal-100 text-[#0F8B7D] flex items-center justify-center">
                  <ShieldCheck size={26} />
                </div>
                <div>
                  <h4 className="text-sm font-black text-slate-900">Setup Your Asset's Statutory Compliance Vault</h4>
                  <p className="text-xs text-slate-500 max-w-lg mt-1">
                    No statutory documents uploaded yet. As a new user, you must upload your building's mandatory certificates first to activate live validity radar and institutional scoring.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2 mt-2">
                  <button
                    onClick={() => setActiveTab("evidence")}
                    className="px-4 py-2 bg-[#0F8B7D] hover:bg-teal-700 text-white text-xs font-black rounded-xl transition-all shadow-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <Upload size={14} /> View All Upload Options (Evidence Vault)
                  </button>
                  <button
                    onClick={() => openUploadForTemplate(MANDATORY_STATUTORY_DOCUMENTS[0])}
                    className="px-3.5 py-2 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-bold rounded-xl cursor-pointer"
                  >
                    + Upload Fire NOC
                  </button>
                  <button
                    onClick={() => openUploadForTemplate(MANDATORY_STATUTORY_DOCUMENTS[1])}
                    className="px-3.5 py-2 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-bold rounded-xl cursor-pointer"
                  >
                    + Upload Lift License
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                {obligations.map(o => (
                  <div key={o.id} className="p-4 rounded-xl border border-slate-200 hover:border-teal-400 transition-all bg-slate-50/50">
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-slate-200 text-slate-700">
                        {o.category}
                      </span>
                      <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${
                        o.status === "compliant" ? "bg-emerald-100 text-emerald-800" :
                        o.status === "expiring_soon" ? "bg-amber-100 text-amber-800" :
                        o.status === "due" ? "bg-blue-100 text-blue-800" : "bg-red-100 text-red-800 animate-pulse"
                      }`}>
                        {o.status.replace("_", " ")}
                      </span>
                    </div>

                    <h4 className="text-xs font-black text-slate-900 line-clamp-1">{o.name}</h4>
                    <p className="text-[11px] text-slate-500 mt-0.5">{o.authority}</p>

                    <div className="mt-3 pt-2.5 border-t border-slate-200/80 flex items-center justify-between text-[10px]">
                      <span className="text-slate-500">Due: <strong>{o.dueDate}</strong></span>
                      <span className="font-bold text-teal-800">Weight: {o.weight}%</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ───────────────────────────────────────────────────────────────────────── */}
      {/* TAB 2: OBLIGATIONS REGISTER (CM-02, CM-03)                                */}
      {/* ───────────────────────────────────────────────────────────────────────── */}
      {activeTab === "register" && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
            <div>
              <h3 className="text-sm font-black text-slate-900">Compliance Obligation Register</h3>
              <p className="text-xs text-slate-500">Master register of all statutory, contractual, and safety obligations.</p>
            </div>

            <div className="flex items-center gap-2">
              <select
                value={categoryFilter}
                onChange={e => setCategoryFilter(e.target.value)}
                className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs bg-white focus:outline-none focus:border-[#0F8B7D]"
              >
                <option value="all">All Categories</option>
                <option value="Fire & Life Safety">Fire &amp; Life Safety</option>
                <option value="Lift & Escalator">Lift &amp; Escalator</option>
                <option value="Environmental">Environmental (SPCB)</option>
                <option value="Electrical & Power">Electrical &amp; Power</option>
                <option value="Structural Safety">Structural Safety</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 uppercase text-[10px] font-bold">
                <tr>
                  <th className="py-2.5 px-3">Obligation Name</th>
                  <th className="py-2.5 px-3">Category</th>
                  <th className="py-2.5 px-3">Regulatory Authority</th>
                  <th className="py-2.5 px-3">Frequency</th>
                  <th className="py-2.5 px-3">Due Date</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {obligations.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 px-4 text-center">
                      <div className="flex flex-col items-center justify-center gap-2">
                        <div className="w-10 h-10 rounded-xl bg-teal-50 text-[#0F8B7D] flex items-center justify-center">
                          <ShieldCheck size={20} />
                        </div>
                        <h4 className="text-xs font-bold text-slate-900">No Compliance Obligations Registered</h4>
                        <p className="text-[11px] text-slate-500 max-w-sm">
                          Your statutory register is clean. Upload statutory certificates (Fire NOC, Lift License, Pollution CTO) to track renewals.
                        </p>
                        <button
                          onClick={() => setShowUploadModal(true)}
                          className="mt-1 px-3.5 py-1.5 bg-[#0F8B7D] text-white text-xs font-bold rounded-lg hover:bg-teal-700 transition-colors cursor-pointer flex items-center gap-1 shadow-2xs"
                        >
                          <Upload size={13} /> Upload First Statutory NOC
                        </button>
                      </div>
                    </td>
                  </tr>
                ) : (
                  obligations
                    .filter(o => categoryFilter === "all" || o.category === categoryFilter)
                    .map(o => (
                    <tr key={o.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-3">
                        <span className="font-black text-slate-900 block">{o.name}</span>
                        <span className="text-[10px] text-slate-500">Ref: {o.certificateNumber}</span>
                      </td>
                      <td className="py-3 px-3 text-slate-700">{o.category}</td>
                      <td className="py-3 px-3 text-slate-600">{o.authority}</td>
                      <td className="py-3 px-3 font-bold text-slate-800">{o.frequency}</td>
                      <td className="py-3 px-3 font-medium text-slate-700">{o.dueDate}</td>
                      <td className="py-3 px-3">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                          o.status === "compliant" ? "bg-emerald-100 text-emerald-800" :
                          o.status === "expiring_soon" ? "bg-amber-100 text-amber-800" :
                          o.status === "due" ? "bg-blue-100 text-blue-800" : "bg-red-100 text-red-800"
                        }`}>
                          {o.status.replace("_", " ")}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right space-x-1.5 whitespace-nowrap">
                        {!o.verified && (
                          <button
                            onClick={() => handleVerifyEvidence(o.id)}
                            className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] rounded-lg cursor-pointer shadow-2xs"
                          >
                            Verify
                          </button>
                        )}
                        <button
                          onClick={() => {
                            setUploadObligationId(o.id);
                            setShowUploadModal(true);
                          }}
                          className="px-2 py-1 border border-slate-200 hover:bg-slate-50 text-slate-700 font-bold text-[11px] rounded-lg cursor-pointer"
                        >
                          Upload
                        </button>
                      </td>
                    </tr>
                  )))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ───────────────────────────────────────────────────────────────────────── */}
      {/* TAB 3: 52-WEEK COMPLIANCE CALENDAR (CM-04)                                */}
      {/* ───────────────────────────────────────────────────────────────────────── */}
      {activeTab === "calendar" && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-black text-slate-900">52-Week Compliance Renewal Pipeline</h3>
              <p className="text-xs text-slate-500">Upcoming municipal statutory milestones, audits, and OEM renewals.</p>
            </div>
            <span className="text-xs font-bold text-teal-800 bg-teal-50 px-3 py-1 rounded-full border border-teal-200">
              FY 2026–2027 Schedule
            </span>
          </div>

          {obligations.length === 0 ? (
            <div className="py-12 px-4 text-center border border-dashed border-slate-200 rounded-2xl bg-slate-50/50 flex flex-col items-center justify-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-teal-50 text-[#0F8B7D] flex items-center justify-center">
                <Calendar size={24} />
              </div>
              <h4 className="text-sm font-black text-slate-900">No Scheduled Statutory Milestones</h4>
              <p className="text-xs text-slate-500 max-w-md">
                Your 52-week renewal pipeline is currently clear. Upload your building&apos;s statutory certificates (Fire NOC, Lift License, Pollution CTO) to automatically schedule municipal audits and renewal milestones.
              </p>
              <button
                onClick={() => setActiveTab("evidence")}
                className="px-4 py-2 bg-[#0F8B7D] hover:bg-[#0c7368] text-white text-xs font-bold rounded-xl cursor-pointer shadow-xs flex items-center gap-1.5"
              >
                <Upload size={14} /> Go to Evidence Vault &amp; Upload
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              {[
                { label: "Q1 · Apr – Jun", start: "04-01", end: "06-30" },
                { label: "Q2 · Jul – Sep", start: "07-01", end: "09-30" },
                { label: "Q3 · Oct – Dec", start: "10-01", end: "12-31" },
                { label: "Q4 · Jan – Mar", start: "01-01", end: "03-31" }
              ].map((q, idx) => {
                const qItems = obligations.filter(o => {
                  const d = o.dueDate || o.expiryDate || "";
                  const mDay = d.slice(5);
                  return mDay >= q.start && mDay <= q.end;
                });
                return (
                  <div key={idx} className="p-4 rounded-xl border border-slate-200 bg-slate-50 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <span className="font-black text-xs text-slate-900">{q.label}</span>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                          qItems.length > 0 ? "bg-teal-100 text-teal-800" : "bg-slate-200 text-slate-600"
                        }`}>
                          {qItems.length} {qItems.length === 1 ? "Item" : "Items"}
                        </span>
                      </div>
                      <div className="space-y-2 mt-2">
                        {qItems.length === 0 ? (
                          <p className="text-[11px] text-slate-400 py-3 text-center">No renewals this quarter</p>
                        ) : (
                          qItems.map(item => (
                            <div key={item.id} className="p-3 bg-white rounded-lg border border-slate-200 text-xs space-y-1">
                              <p className="font-bold text-slate-900 line-clamp-1">{item.name}</p>
                              <p className="text-[11px] text-slate-500">Due: {item.dueDate} · {item.authority}</p>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ───────────────────────────────────────────────────────────────────────── */}
      {/* TAB 4: EVIDENCE VAULT & VERIFICATION (CM-05)                              */}
      {/* ───────────────────────────────────────────────────────────────────────── */}
      {activeTab === "evidence" && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-black text-slate-900">Statutory Evidence &amp; Certificate Vault</h3>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-teal-50 text-[#0F8B7D] border border-teal-200">
                  {obligations.length} / {MANDATORY_STATUTORY_DOCUMENTS.length} Uploaded
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Audit-ready document storage with versioning and Compliance Manager sign-off.
              </p>
            </div>
            <button
              onClick={() => {
                setUploadFormData({
                  requirementKey: "custom",
                  name: "",
                  category: "Fire & Life Safety",
                  authority: "",
                  frequency: "ANNUAL",
                  criticality: "HIGH",
                  weight: 15,
                  certificateNumber: "",
                  issueDate: new Date().toISOString().split("T")[0],
                  expiryDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().split("T")[0],
                  isPermanent: false,
                  fileName: ""
                });
                setUploadObligationId(null);
                setShowUploadModal(true);
              }}
              className="px-4 py-2 bg-[#0F8B7D] hover:bg-[#0c7368] text-white text-xs font-black rounded-xl cursor-pointer shadow-xs flex items-center gap-1.5 self-start sm:self-auto"
            >
              <Plus size={14} /> Upload Custom Document
            </button>
          </div>

          {/* Uploaded Certificates List */}
          {obligations.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-black uppercase text-slate-700 tracking-wider">
                  Uploaded &amp; Verified Certificates ({obligations.length})
                </h4>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {obligations.map(o => (
                  <div key={o.id} className="p-4 rounded-2xl border border-slate-200 bg-slate-50/80 hover:border-teal-400 hover:bg-white transition-all shadow-2xs flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-2">
                          <FileText size={18} className="text-[#0F8B7D]" />
                          <span className="text-[10px] font-bold text-slate-400 uppercase">{o.category}</span>
                        </div>
                        <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${
                          o.verified ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"
                        }`}>
                          {o.verified ? "Verified ✓" : "Pending Sign-Off"}
                        </span>
                      </div>
                      <h4 className="font-black text-xs text-slate-900 line-clamp-2">{o.name}</h4>
                      <p className="text-[11px] text-slate-500 mt-1">Authority: {o.authority}</p>
                      <p className="text-[10px] text-slate-400 font-mono mt-0.5">Reg/Cert: {o.certificateNumber}</p>
                      {o.expiryDate && (
                        <p className="text-[10px] text-slate-600 font-medium mt-1">
                          Valid until: <strong className="text-slate-800">{o.expiryDate === "2099-12-31" ? "Permanent" : o.expiryDate}</strong>
                        </p>
                      )}
                    </div>

                    <div className="flex gap-2 mt-4 pt-3 border-t border-slate-200">
                      <button
                        onClick={() => handleDownloadCertificate(o)}
                        className="flex-1 py-1.5 bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 rounded-xl text-[11px] font-bold cursor-pointer flex items-center justify-center gap-1 shadow-2xs"
                      >
                        <Download size={12} /> Download
                      </button>
                      {!o.verified && (
                        <button
                          onClick={() => handleVerifyEvidence(o.id)}
                          className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-[11px] font-bold cursor-pointer"
                        >
                          Verify
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Options to Upload Everything First (Mandatory Statutory Catalog) */}
          <div className="space-y-4 pt-2">
            <div className="p-4 rounded-2xl bg-gradient-to-br from-teal-50/60 to-emerald-50/40 border border-teal-200/80">
              <div className="flex items-start sm:items-center justify-between gap-3">
                <div>
                  <h4 className="text-xs font-black uppercase text-teal-950 tracking-wide">
                    {obligations.length === 0 ? "Step 1: Upload Mandatory Commercial Certificates First" : "Pending Mandatory Documents"}
                  </h4>
                  <p className="text-[11px] text-teal-800 mt-0.5">
                    {obligations.length === 0
                      ? "As a new user, you have not uploaded anything yet. Please select and upload each mandatory certificate below to complete your asset's statutory baseline:"
                      : "Upload the remaining mandatory commercial licenses below to achieve 100% audit readiness:"}
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full text-[10px] font-black bg-white text-[#0F8B7D] border border-teal-200 shrink-0">
                  {MANDATORY_STATUTORY_DOCUMENTS.filter(m => !obligations.some(o => o.requirementKey === m.key || o.name.toLowerCase().includes(m.shortTitle.toLowerCase()))).length} Pending
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {MANDATORY_STATUTORY_DOCUMENTS
                .filter(m => !obligations.some(o => o.requirementKey === m.key || o.name.toLowerCase().includes(m.shortTitle.toLowerCase())))
                .map(doc => (
                  <div
                    key={doc.key}
                    className="p-5 rounded-2xl border-2 border-dashed border-slate-200 hover:border-teal-400 bg-white hover:bg-teal-50/20 transition-all flex flex-col justify-between group shadow-2xs"
                  >
                    <div>
                      <div className="flex items-center justify-between mb-2.5">
                        <div className="p-2 rounded-xl bg-slate-100 group-hover:bg-teal-100 text-slate-700 group-hover:text-[#0F8B7D] transition-colors">
                          {renderDocIcon(doc.iconType)}
                        </div>
                        <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                          Required · Not Uploaded
                        </span>
                      </div>

                      <h4 className="text-xs font-black text-slate-900 group-hover:text-[#0F8B7D] transition-colors leading-tight">
                        {doc.name}
                      </h4>
                      <p className="text-[11px] font-medium text-slate-500 mt-1">
                        Authority: <strong className="text-slate-700">{doc.authority}</strong>
                      </p>
                      <p className="text-[10px] text-slate-400 mt-0.5">
                        Cycle: {doc.frequency} · Weight: {doc.weight}%
                      </p>
                      <p className="text-[11px] text-slate-600 mt-2 leading-relaxed bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                        {doc.description}
                      </p>
                    </div>

                    <div className="mt-4 pt-3 border-t border-slate-100">
                      <button
                        onClick={() => openUploadForTemplate(doc)}
                        className="w-full py-2.5 bg-[#0F8B7D] hover:bg-[#0c7368] text-white text-xs font-black rounded-xl cursor-pointer shadow-xs flex items-center justify-center gap-1.5 transition-all"
                      >
                        <Upload size={13} /> Upload {doc.shortTitle}
                      </button>
                    </div>
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}

      {/* ───────────────────────────────────────────────────────────────────────── */}
      {/* TAB 5: INCIDENTS & CAPA BOARD (CM-07, CM-08)                              */}
      {/* ───────────────────────────────────────────────────────────────────────── */}
      {(activeTab === "incidents" || activeTab === "capa") && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Incidents Column */}
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-sm font-black text-slate-900">Incident Register</h3>
                <p className="text-xs text-slate-500">Safety, environmental, and equipment failure incidents.</p>
              </div>
              <span className="text-xs font-bold text-slate-700 bg-slate-100 px-2.5 py-0.5 rounded-full">
                {incidents.length} Logged
              </span>
            </div>

            <div className="space-y-3">
              {incidents.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400">
                  No incidents logged. Safety register is completely clean.
                </div>
              ) : (
                incidents.map(inc => (
                  <div key={inc.id} className="p-4 rounded-xl border border-slate-200 bg-slate-50">
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="font-mono text-[10px] font-bold text-slate-500">{inc.id}</span>
                      <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${
                        inc.severity === "critical" ? "bg-red-100 text-red-800 animate-pulse" :
                        inc.severity === "moderate" ? "bg-amber-100 text-amber-800" : "bg-blue-100 text-blue-800"
                      }`}>
                        {inc.severity}
                      </span>
                    </div>
                    <h4 className="font-bold text-xs text-slate-900">{inc.title}</h4>
                    <p className="text-[11px] text-slate-600 mt-1">Location: {inc.location}</p>
                    <p className="text-[11px] text-slate-500 mt-0.5">Immediate Action: <strong>{inc.immediateAction}</strong></p>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* CAPA Column */}
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-sm font-black text-slate-900">CAPA Management</h3>
                <p className="text-xs text-slate-500">Corrective actions with evidence verification closure rules.</p>
              </div>
              <span className="text-xs font-bold text-blue-700 bg-blue-50 px-2.5 py-0.5 rounded-full">
                {capas.filter(c => c.status !== "closed").length} Open Actions
              </span>
            </div>

            <div className="space-y-3">
              {capas.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400">
                  No open corrective or preventive actions.
                </div>
              ) : (
                capas.map(c => (
                  <div key={c.id} className="p-4 rounded-xl border border-slate-200 bg-slate-50">
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="font-mono text-[10px] font-bold text-slate-500">{c.id}</span>
                      <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${
                        c.status === "closed" ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"
                      }`}>
                        {c.status.replace("_", " ")}
                      </span>
                    </div>
                    <h4 className="font-bold text-xs text-slate-900">{c.action}</h4>
                    <p className="text-[11px] text-slate-600 mt-1">Owner: {c.owner} · Due: <strong>{c.dueDate}</strong></p>

                    <div className="flex items-center justify-between mt-3 pt-2 border-t border-slate-200 text-[10px]">
                      <span className="text-slate-500">
                        Evidence: {c.evidenceAttached ? <strong className="text-emerald-700">Uploaded ✓</strong> : <span className="text-red-600">Missing</span>}
                      </span>

                      {c.status !== "closed" && (
                        <button
                          onClick={() => handleCloseCapa(c)}
                          className="px-2.5 py-1 bg-slate-900 hover:bg-black text-white rounded-lg font-bold cursor-pointer"
                        >
                          Close CAPA
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* ───────────────────────────────────────────────────────────────────────── */}
      {/* TAB 6: PERMITS TO WORK (CM-09, BR-C11)                                    */}
      {/* ───────────────────────────────────────────────────────────────────────── */}
      {activeTab === "permits" && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs">
          <div className="flex items-center justify-between mb-5">
            <div>
              <h3 className="text-sm font-black text-slate-900">Permit to Work (PTW) Governance</h3>
              <p className="text-xs text-slate-500">Hot work, height work, and confined space permits with contractor prerequisite checks.</p>
            </div>
            <button
              onClick={() => showToast("Permit request dialog initialized.", "info")}
              className="px-3.5 py-2 bg-[#0F8B7D] hover:bg-[#0c7368] text-white text-xs font-bold rounded-xl cursor-pointer shadow-xs"
            >
              + Request Permit
            </button>
          </div>

          <div className="space-y-3">
            {permits.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">
                No active work permits. Issue Hot Work, Height Work, or Confined Space permits when contractors are on-site.
              </div>
            ) : (
              permits.map(p => (
              <div key={p.id} className="p-4 rounded-xl border border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-slate-500">{p.id}</span>
                    <span className="font-black text-xs text-slate-900">{p.title}</span>
                    <span className="text-[10px] font-black uppercase px-2 py-0.5 bg-slate-200 text-slate-800 rounded">
                      {p.permitType.replace("_", " ")}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-1">Contractor: <strong>{p.contractor}</strong> · Location: {p.location}</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">Controls: {p.riskControls}</p>

                  {!p.vendorPrerequisiteValid && (
                    <div className="mt-2 text-[10px] text-red-700 bg-red-100 p-1.5 rounded-lg font-bold flex items-center gap-1">
                      <AlertTriangle size={12} />
                      <span>{p.prerequisiteError}</span>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <span className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase ${
                    p.status === "active" ? "bg-emerald-100 text-emerald-800" :
                    p.status === "approval_blocked" ? "bg-red-100 text-red-800" : "bg-blue-100 text-blue-800"
                  }`}>
                    {p.status.replace("_", " ")}
                  </span>

                  {p.status === "pending_approval" && (
                    <button
                      onClick={() => handleApprovePermit(p)}
                      className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg cursor-pointer"
                    >
                      Approve PTW
                    </button>
                  )}
                  {p.status === "approval_blocked" && (
                    <button
                      onClick={() => handleApprovePermit(p)}
                      className="px-3 py-1.5 bg-red-100 text-red-800 hover:bg-red-200 text-xs font-bold rounded-lg cursor-pointer"
                    >
                      Verify Prerequisite
                    </button>
                  )}
                </div>
              </div>
            )))}
          </div>
        </div>
      )}

      {/* ───────────────────────────────────────────────────────────────────────── */}
      {/* TAB 7: 5x5 RISK MATRIX REGISTER (CM-13, BR-C10)                           */}
      {/* ───────────────────────────────────────────────────────────────────────── */}
      {activeTab === "risks" && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs">
          <div className="flex items-center justify-between mb-5">
            <div>
              <h3 className="text-sm font-black text-slate-900">5×5 EHS Risk Register</h3>
              <p className="text-xs text-slate-500">Inherent risk score = Likelihood × Impact; residual risk calculated post-mitigation.</p>
            </div>
            <button
              type="button"
              onClick={async () => {
                const stmt = prompt("Enter Risk Statement:");
                const cat = prompt("Enter Risk Category (fire_life_safety, statutory, environmental, operational):") || "statutory";
                if (!stmt) return;
                const mit = prompt("Enter Control Mitigation Plan:") || "Preventive engineering controls & inspection monitoring.";
                try {
                  const res = await fetch("/api/cm/risks", {
                    method: "POST",
                    headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
                    body: JSON.stringify({
                      propertyId: selectedPropertyId || undefined,
                      category: cat,
                      statement: stmt,
                      likelihood: 3,
                      impact: 4,
                      mitigation: mit,
                    }),
                  });
                  const json = await res.json();
                  if (!res.ok || !json.success) {
                    showToast(json.message || "Failed to save risk", "error");
                    return;
                  }
                  showToast(json.message || "Risk recorded in PostgreSQL matrix.", "success");
                  await fetchComplianceData();
                } catch {
                  showToast("Network error saving risk", "error");
                }
              }}
              className="px-3.5 py-2 bg-slate-900 hover:bg-black text-white text-xs font-bold rounded-xl cursor-pointer"
            >
              Register Risk
            </button>
          </div>

          <div className="space-y-3">
            {risks.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">
                No EHS risks identified. Safety matrix is clear.
              </div>
            ) : (
              risks.map(r => (
              <div key={r.id} className="p-4 rounded-xl border border-slate-200 bg-slate-50">
                <div className="flex items-center justify-between mb-1.5">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-slate-500">{r.id}</span>
                    <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-slate-200 text-slate-700">
                      {r.category}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                      r.inherentScore >= 16 ? "bg-red-100 text-red-800" :
                      r.inherentScore >= 10 ? "bg-amber-100 text-amber-800" : "bg-blue-100 text-blue-800"
                    }`}>
                      Inherent: {r.inherentScore} ({r.rating})
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800">
                      Residual: {r.residualScore}
                    </span>
                  </div>
                </div>

                <p className="text-xs font-bold text-slate-900">{r.statement}</p>
                <p className="text-[11px] text-slate-600 mt-1">
                  Mitigation Controls: <strong className="text-slate-800">{r.mitigation}</strong>
                </p>
              </div>
            )))}
          </div>
        </div>
      )}

      {/* ───────────────────────────────────────────────────────────────────────── */}
      {/* MODAL: UPLOAD STATUTORY EVIDENCE (CM-05)                                  */}
      {/* ───────────────────────────────────────────────────────────────────────── */}
      {showUploadModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-lg p-6 animate-in fade-in my-8">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <h4 className="text-base font-black text-slate-900">Upload Statutory Document</h4>
                <p className="text-xs text-slate-500 mt-0.5">Attach audit-ready certificate scan &amp; set renewal clocks.</p>
              </div>
              <button
                onClick={() => setShowUploadModal(false)}
                className="p-1.5 rounded-xl hover:bg-slate-100 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleUploadSubmit} className="space-y-4 mt-4">
              <div>
                <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">Document / Obligation Name *</label>
                <input
                  required
                  value={uploadFormData.name}
                  onChange={e => setUploadFormData(prev => ({ ...prev, name: e.target.value }))}
                  placeholder="e.g. Fire Safety Certificate & NOC (Form-B)"
                  className="mt-1 w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-semibold focus:outline-none focus:border-[#0F8B7D] focus:ring-1 focus:ring-[#0F8B7D]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">Regulatory Authority *</label>
                  <input
                    required
                    value={uploadFormData.authority}
                    onChange={e => setUploadFormData(prev => ({ ...prev, authority: e.target.value }))}
                    placeholder="e.g. Directorate of Fire & Emergency Services"
                    className="mt-1 w-full px-3.5 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-[#0F8B7D]"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">Category</label>
                  <select
                    value={uploadFormData.category}
                    onChange={e => setUploadFormData(prev => ({ ...prev, category: e.target.value }))}
                    className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 text-xs bg-white focus:outline-none focus:border-[#0F8B7D]"
                  >
                    <option value="Fire & Life Safety">Fire &amp; Life Safety</option>
                    <option value="Lift & Escalator">Lift &amp; Escalator</option>
                    <option value="Environmental">Environmental (SPCB)</option>
                    <option value="Municipal & Structural">Municipal &amp; Structural</option>
                    <option value="Electrical & Power">Electrical &amp; Power</option>
                    <option value="Structural Safety">Structural Safety</option>
                    <option value="General Statutory">General Statutory</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">Certificate / Registration Number *</label>
                  <input
                    required
                    value={uploadFormData.certificateNumber}
                    onChange={e => setUploadFormData(prev => ({ ...prev, certificateNumber: e.target.value }))}
                    placeholder="e.g. NOC-MH-2026-9041"
                    className="mt-1 w-full px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-mono font-bold focus:outline-none focus:border-[#0F8B7D]"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">Inspection Frequency</label>
                  <select
                    value={uploadFormData.frequency}
                    onChange={e => {
                      const freq = e.target.value;
                      setUploadFormData(prev => ({
                        ...prev,
                        frequency: freq,
                        isPermanent: freq === "PERMANENT",
                        expiryDate: freq === "PERMANENT" ? "2099-12-31" : prev.expiryDate
                      }));
                    }}
                    className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 text-xs bg-white focus:outline-none focus:border-[#0F8B7D]"
                  >
                    <option value="ANNUAL">Annual Mandatory</option>
                    <option value="BIENNIAL">Biennial (Every 2 Years)</option>
                    <option value="QUARTERLY">Quarterly Monitoring</option>
                    <option value="MONTHLY">Monthly Audit</option>
                    <option value="PERMANENT">Permanent Asset License</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">Issue Date</label>
                  <input
                    type="date"
                    required
                    value={uploadFormData.issueDate}
                    onChange={e => setUploadFormData(prev => ({ ...prev, issueDate: e.target.value }))}
                    className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-[#0F8B7D]"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                    {uploadFormData.isPermanent ? "Expiry Date (Permanent)" : "Expiry Date *"}
                  </label>
                  <input
                    type="date"
                    disabled={uploadFormData.isPermanent}
                    required={!uploadFormData.isPermanent}
                    value={uploadFormData.isPermanent ? "" : uploadFormData.expiryDate}
                    onChange={e => setUploadFormData(prev => ({ ...prev, expiryDate: e.target.value }))}
                    className={`mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-[#0F8B7D] ${
                      uploadFormData.isPermanent ? "bg-slate-100 text-slate-400 cursor-not-allowed" : ""
                    }`}
                  />
                </div>
              </div>

              <div className="border-2 border-dashed border-teal-200 rounded-2xl p-5 text-center bg-teal-50/20 hover:bg-teal-50/40 transition-colors">
                <Upload size={26} className="mx-auto text-[#0F8B7D] mb-1.5" />
                <p className="text-xs font-bold text-slate-800">Drop PDF / Scanned Statutory Clearance</p>
                <p className="text-[10px] text-slate-400 mt-0.5">Government stamped scans up to 25MB (PDF, JPG, PNG)</p>
                <input
                  type="file"
                  onChange={e => {
                    const file = e.target.files?.[0];
                    if (file) {
                      setUploadFormData(prev => ({ ...prev, fileName: file.name }));
                    }
                  }}
                  className="mt-2 text-[11px] text-slate-600 block mx-auto file:mr-2 file:py-1 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-teal-50 file:text-[#0F8B7D] hover:file:bg-teal-100 cursor-pointer"
                />
                {uploadFormData.fileName && (
                  <p className="text-[11px] font-mono text-emerald-700 font-bold mt-1">
                    ✓ Attached: {uploadFormData.fileName}
                  </p>
                )}
              </div>

              <div className="flex gap-2.5 justify-end pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowUploadModal(false)}
                  className="px-4 py-2 border border-slate-200 text-slate-700 text-xs font-bold rounded-xl cursor-pointer hover:bg-slate-50 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 bg-[#0F8B7D] hover:bg-[#0c7368] text-white text-xs font-black rounded-xl cursor-pointer shadow-xs transition-all flex items-center gap-1.5"
                >
                  <Check size={14} /> Save to Compliance Vault
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ───────────────────────────────────────────────────────────────────────── */}
      {/* MODAL: COMPLIANCE TIER UPGRADE MODAL                                      */}
      {/* ───────────────────────────────────────────────────────────────────────── */}
      {showUpgradeModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-md p-6 sm:p-7 animate-in fade-in space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-[#0D7B6C] flex items-center justify-center">
              <ShieldCheck size={26} />
            </div>
            <div>
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-black uppercase tracking-wider mb-2">
                Institutional Governance Plan Required
              </div>
              <h4 className="text-lg font-black text-slate-900">
                {showUpgradeModal} is Restricted
              </h4>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                This institutional feature requires the <strong>Institutional Governance Plan (₹3,499/month)</strong>. Your current Core Statutory Radar license covers 15 baseline building licenses (Fire NOC, Lift Act, DG sets, Pollution CTO).
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
              <div className="font-bold text-slate-800 text-[11px] uppercase tracking-wider">Unlocked with Institutional Governance:</div>
              <div className="flex items-center gap-2 text-slate-700">
                <Check size={13} className="text-[#0D7B6C] shrink-0" />
                <span>All 48 Commercial Building Statutory Licenses</span>
              </div>
              <div className="flex items-center gap-2 text-slate-700">
                <Check size={13} className="text-[#0D7B6C] shrink-0" />
                <span>Locked CAPA Root-Cause Workflows &amp; Proof Verification</span>
              </div>
              <div className="flex items-center gap-2 text-slate-700">
                <Check size={13} className="text-[#0D7B6C] shrink-0" />
                <span>High-Risk Permits to Work (PTW) Approval Engine</span>
              </div>
              <div className="flex items-center gap-2 text-slate-700">
                <Check size={13} className="text-[#0D7B6C] shrink-0" />
                <span>1-Click REIT &amp; Institutional Due Diligence Audit Pack</span>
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
                href="/operate/pricing?mode=standalone&module=compliance"
                className="px-5 py-2.5 bg-[#0D7B6C] hover:bg-[#0A6357] text-white text-xs font-black rounded-xl transition-all shadow-md shadow-[#0D7B6C]/25 flex items-center gap-1.5 cursor-pointer"
              >
                <span>Upgrade to Enterprise (₹3,499/mo)</span>
                <ArrowRight size={13} />
              </a>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
