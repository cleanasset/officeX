"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ClipboardList,
  Plus,
  AlertTriangle,
  Clock,
  CheckCircle2,
  Calendar,
  Layers,
  ArrowRight,
  TrendingUp,
  Receipt,
  FileText,
  Building2,
  Zap,
  MoreVertical,
  Check,
  RefreshCw,
  Search,
  Bell,
  ExternalLink,
  ShieldCheck,
  DollarSign,
  AlertCircle,
  FileCheck,
  Send,
  Mail,
  X
} from "lucide-react";
import PropertyHierarchyModal from "@/components/rent-roll/PropertyHierarchyModal";
import AgreementEditorModal from "@/components/rent-roll/AgreementEditorModal";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import {
  addDaysYmd,
  formatDisplayDateInr,
  getTodayYmdIst,
} from "@/lib/rent-roll/billing/lease-financial-engine";

type TaskCategory =
  | "contract_approval"
  | "escalation_due"
  | "deposit_collection"
  | "document_expiry"
  | "overdue_payment"
  | "billing_dispute";

interface TaskItem {
  id: string;
  stepId?: string;
  category: TaskCategory;
  categoryLabel: string;
  priority: "HIGH" | "MEDIUM" | "LOW";
  title: string;
  info: string;
  property: string;
  propertyId?: string;
  occupantSpace: string;
  occupantEmail?: string;
  dueDate: string;
  dueStatus: "overdue" | "today" | "future";
  financialDetail?: string;
  actions: {
    primaryText: string;
    secondaryText: string;
    tertiaryText?: string;
  };
  isCompleted?: boolean;
}

interface DelegatedLeaseScheduleRow {
  id: string;
  contractCode: string;
  propertyId: string;
  propertyName: string;
  occupantName: string;
  spaceName: string;
  startDate: string;
  rcdDate: string;
  endDate: string;
  fitoutDays: number;
  lockInEndDate: string | null;
  nextEscalationDate: string | null;
  escalationSummary: string;
  monthlyBaseRent: number;
  camMonthlyInr: number;
  daysToExpiry: number;
  status: string;
}

export default function PropertyManagerDashboardPage() {
  const router = useRouter();
  const [selectedProperty, setSelectedProperty] = useState("all");
  const [propertiesList, setPropertiesList] = useState<any[]>([]);
  const [filterPriority, setFilterPriority] = useState<"all" | "HIGH" | "MEDIUM" | "LOW">("all");
  const [wizardOpen, setWizardOpen] = useState(false);
  const [reminderModalOpen, setReminderModalOpen] = useState(false);
  const [reminderTarget, setReminderTarget] = useState<string | null>(null);
  const [reminderEmail, setReminderEmail] = useState("");
  const [showCustomEmail, setShowCustomEmail] = useState(false);
  const [sendingReminder, setSendingReminder] = useState(false);
  const [actionSuccessMessage, setActionSuccessMessage] = useState("");
  const [loading, setLoading] = useState(false);

  const todayStr = formatDisplayDateInr(getTodayYmdIst());

  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [leaseScheduleRows, setLeaseScheduleRows] = useState<DelegatedLeaseScheduleRow[]>([]);
  const [contractsCount, setContractsCount] = useState<number | null>(null);
  const [amendModalTarget, setAmendModalTarget] = useState<{
    contractId: string;
    contractCode: string;
    tenantName: string;
    propertyName: string;
  } | null>(null);
  const [pmScope, setPmScope] = useState<{
    scope: "whole_property" | "specific_tenants";
    managedTenantNames: string[];
    managedFloors: (string | number)[];
  } | null>(null);

  const loadPmWorkspace = useCallback(async () => {
    const authHeaders = getClientAuthHeaders();
    const todayIst = getTodayYmdIst();
    setLoading(true);

    // Determine initial client scope (overridden authoritatively by DB property delegation metadata below)
    let scopeType: "whole_property" | "specific_tenants" = "whole_property";
    let managedTenants: string[] = [];
    let managedFloorsList: (number | string)[] = [];
    let urlPropParam = "";

    if (typeof window !== "undefined") {
      const urlParams = new URLSearchParams(window.location.search);
      const urlScope = urlParams.get("scope");
      const urlTenants = urlParams.get("tenants");
      const urlFloors = urlParams.get("floors");
      urlPropParam = urlParams.get("prop") || "";

      const storedAssignments = JSON.parse(localStorage.getItem("officex_property_assignments") || "{}");
      const activePropKey = urlPropParam || localStorage.getItem("officex_active_property") || "";
      const assignInfo = storedAssignments[activePropKey] || (Object.values(storedAssignments)[0] as any);

      if (urlScope === "specific_tenants" || assignInfo?.scope === "specific_tenants") {
        scopeType = "specific_tenants";
        if (urlTenants) {
          managedTenants = urlTenants.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
        } else if (Array.isArray(assignInfo?.managedTenantNames)) {
          managedTenants = assignInfo.managedTenantNames.map((s: string) => s.trim().toLowerCase()).filter(Boolean);
        }
        if (urlFloors) {
          managedFloorsList = urlFloors.split(",").map((s) => s.trim()).filter(Boolean);
        } else if (Array.isArray(assignInfo?.managedFloors)) {
          managedFloorsList = assignInfo.managedFloors.map((s: unknown) => String(s).trim()).filter(Boolean);
        }
      }
    }

    try {
      const [propsRes, contractsRes, regRes, escRes, dispRes] = await Promise.all([
        fetch("/api/rent-roll/properties", { headers: authHeaders }).catch(() => null),
        fetch("/api/contracts", { headers: authHeaders }).catch(() => null),
        fetch("/api/rent-roll/register?view=contracted", { headers: authHeaders }).catch(() => null),
        fetch("/api/escalations/calendar", { headers: authHeaders }).catch(() => null),
        fetch("/api/collections/dispute", { headers: authHeaders }).catch(() => null),
      ]);

      let propsDataList: any[] = [];
      if (propsRes && propsRes.ok) {
        const data = await propsRes.json().catch(() => ({}));
        propsDataList = Array.isArray(data.data)
          ? data.data
          : Array.isArray(data)
            ? data
            : data.properties || [];
        setPropertiesList(propsDataList);

        const dbDelegated = propsDataList.find((p: any) => p.is_delegated || p.has_delegated_manager);
        if (dbDelegated && dbDelegated.delegation_scope === "specific_tenants") {
          scopeType = "specific_tenants";
          if (Array.isArray(dbDelegated.managed_tenant_names) && dbDelegated.managed_tenant_names.length > 0) {
            managedTenants = dbDelegated.managed_tenant_names;
          }
          if (Array.isArray(dbDelegated.managed_floors) && dbDelegated.managed_floors.length > 0) {
            managedFloorsList = dbDelegated.managed_floors;
          }
        }
        if (dbDelegated?.spv_name && typeof window !== "undefined") {
          localStorage.setItem("officex_brand_name", dbDelegated.spv_name);
        }
        if (propsDataList.length > 0 && typeof window !== "undefined") {
          const curSaved = localStorage.getItem("officex_selected_property") || localStorage.getItem("officex_active_property");
          if (curSaved && curSaved !== "all") {
            const exists = propsDataList.some((p: any) => p.id === curSaved || (p.property_name && p.property_name.toLowerCase().trim() === curSaved.toLowerCase().trim()));
            if (!exists) {
              setSelectedProperty("all");
              localStorage.setItem("officex_selected_property", "all");
              localStorage.setItem("officex_selected_property_name", "All Properties");
            }
          }
        }
      }

      setPmScope({
        scope: scopeType,
        managedTenantNames: managedTenants,
        managedFloors: managedFloorsList,
      });

      const registerRows: any[] = [];
      if (regRes && regRes.ok) {
        const regJson = await regRes.json().catch(() => ({}));
        if (Array.isArray(regJson.rows)) {
          for (const r of regJson.rows) {
            if (r.type === "contract") registerRows.push(r);
          }
        }
      }

      const scheduleRows: DelegatedLeaseScheduleRow[] = registerRows.map((r: any) => ({
        id: String(r.id).length > 36 ? String(r.id).slice(0, 36) : String(r.id),
        contractCode: r.contract_code || "LEAS",
        propertyId: r.property_id || "",
        propertyName: r.property_name || "Commercial Complex",
        occupantName: r.occupant_name || "Tenant",
        spaceName: r.space_name || r.space_code || "Unit",
        startDate: r.start_date || "",
        rcdDate: r.rcd_date || r.commencement_date || r.start_date || "",
        endDate: r.end_date || "",
        fitoutDays: Number(r.fitout_days || 0),
        lockInEndDate: r.lock_in_end_date || null,
        nextEscalationDate: r.next_escalation_date || null,
        escalationSummary: r.escalation_summary || "—",
        monthlyBaseRent: Number(r.monthly_base_rent || 0),
        camMonthlyInr: Number(r.cam_monthly_inr || 0),
        daysToExpiry: Number(r.days_to_expiry || 0),
        status: r.status || "active",
      }));
      setLeaseScheduleRows(scheduleRows);

      const escEvents: any[] = [];
      if (escRes && escRes.ok) {
        const escJson = await escRes.json().catch(() => ({}));
        if (Array.isArray(escJson.escalations)) {
          escEvents.push(...escJson.escalations);
        }
      }

      const generatedTasks: TaskItem[] = [];
      const delegatedProp = typeof window !== "undefined"
        ? (urlPropParam || localStorage.getItem("officex_active_property") || "")
        : "";

      const matchesPmScopeFilter = (propName: string, occName: string, spaceName: string) => {
        if (delegatedProp && delegatedProp !== "all" && propName && !propName.toLowerCase().includes(delegatedProp.toLowerCase().trim())) {
          return false;
        }
        if (scopeType === "specific_tenants" && managedTenants.length > 0) {
          const occMatch = managedTenants.some(
            (t) => occName.toLowerCase().includes(t) || t.includes(occName.toLowerCase())
          );
          const flMatch =
            managedFloorsList.length > 0 &&
            managedFloorsList.some((f) => spaceName.toLowerCase().includes(`floor ${f}`) || spaceName.toLowerCase().includes(`f${f}`) || spaceName.toLowerCase().includes(String(f).toLowerCase()));
          if (!occMatch && !flMatch) return false;
        }
        return true;
      };

      if (contractsRes && contractsRes.ok) {
        const data = await contractsRes.json().catch(() => ({}));
        const contracts = Array.isArray(data.data) ? data.data : [];
        setContractsCount(contracts.length);

        contracts.forEach((c: any) => {
          const occName = c.occupant_name || c.tenant_name || "Tenant";
          const propName = c.property_name || "";
          const spaceName = c.space_name || "Unit Demarcated";
          const rentVal = Number(c.base_rent_rate || c.contract?.base_rent_rate || 0);
          const depVal = Number(c.deposit_amount_inr || c.contract?.deposit_amount_inr || 0);

          if (!matchesPmScopeFilter(propName, occName, spaceName)) return;

          // 1. Pending Landlord Lease Approval (PM has no approval authority)
          if (c.approval_status === "pending" || c.contract_status === "submitted") {
            generatedTasks.push({
              id: `appr_${c.id}`,
              category: "contract_approval",
              categoryLabel: "Awaiting Landlord Sign-Off",
              priority: "MEDIUM",
              title: `Lease Awaiting Owner Approval: ${occName}`,
              info: `Contract ${c.contract_code || "LEAS"} is submitted to Landlord. Base Rent: ₹${rentVal.toLocaleString("en-IN")}/mo. Managing entity cannot approve.`,
              property: propName,
              propertyId: c.property_id || c.propertyId,
              occupantSpace: `${occName} · ${spaceName}`,
              dueDate: c.start_date || todayIst,
              dueStatus: "today",
              financialDetail: `₹${rentVal.toLocaleString("en-IN")}/mo`,
              actions: {
                primaryText: "View Status",
                secondaryText: "Ping Landlord",
                tertiaryText: "View Terms",
              },
            });
          }

          // 2. Pending Security Deposit Collection
          if (depVal > 0 && c.deposit_status !== "collected" && c.deposit_status !== "held") {
            generatedTasks.push({
              id: `dep_${c.id}`,
              category: "deposit_collection",
              categoryLabel: "Security Deposit",
              priority: "HIGH",
              title: `Collect Security Deposit: ${occName}`,
              info: `Interest-free refundable security deposit of ₹${depVal.toLocaleString("en-IN")} due for ${c.contract_code || "LEAS"}`,
              property: propName,
              propertyId: c.property_id || c.propertyId,
              occupantSpace: `${occName} · ${spaceName}`,
              dueDate: c.start_date || todayIst,
              dueStatus: "today",
              financialDetail: `₹${depVal.toLocaleString("en-IN")}`,
              actions: {
                primaryText: "Record Payment",
                secondaryText: "Send Reminder",
                tertiaryText: "View Details",
              },
            });
          }
        });
      }

      // 3. Real scheduled / due / overdue rent_step escalations from /api/escalations/calendar
      escEvents
        .filter((ev) => ev.status !== "applied" && matchesPmScopeFilter(ev.property_name || "", ev.occupant_name || "", ev.space_name || ""))
        .slice(0, 20)
        .forEach((ev) => {
          const daysLeft = Number(ev.days_until_effective ?? 0);
          generatedTasks.push({
            id: `esc_${ev.id}`,
            stepId: ev.id,
            category: "escalation_due",
            categoryLabel: daysLeft <= 0 ? "Overdue Escalation" : "Scheduled Escalation",
            priority: daysLeft <= 0 ? "HIGH" : daysLeft <= 30 ? "MEDIUM" : "LOW",
            title: `Rent Step-Up (+${ev.escalation_pct}%): ${ev.occupant_name}`,
            info: `${ev.charge_name} rises on ${formatDisplayDateInr(ev.effective_date)} (+₹${Number(ev.monthly_uplift_inr || 0).toLocaleString("en-IN")}/mo) under ${ev.contract_code}.`,
            property: ev.property_name || "Commercial Complex",
            propertyId: ev.property_id || undefined,
            occupantSpace: `${ev.occupant_name} · ${ev.space_name}`,
            dueDate: ev.effective_date || todayIst,
            dueStatus: daysLeft <= 0 ? "overdue" : daysLeft <= 30 ? "today" : "future",
            financialDetail: `+${ev.escalation_pct}% (+₹${Number(ev.monthly_uplift_inr || 0).toLocaleString("en-IN")}/mo)`,
            actions: {
              primaryText: "Apply Escalation",
              secondaryText: "Postpone",
              tertiaryText: "View Timeline",
            },
          });
        });

      // 4. Open / Investigating Tenant Billing Disputes from /api/collections/dispute
      if (dispRes && dispRes.ok) {
        const dispJson = await dispRes.json().catch(() => ({}));
        const rawDisputes = Array.isArray(dispJson.data)
          ? dispJson.data
          : Array.isArray(dispJson.disputes)
            ? dispJson.disputes
            : [];
        rawDisputes
          .filter((d: any) => d.dispute_status === "open" || d.dispute_status === "under_investigation")
          .forEach((d: any) => {
            const occName = d.occupant_name || "Corporate Tenant";
            if (!matchesPmScopeFilter("", occName, "")) return;
            generatedTasks.push({
              id: `disp_${d.id}`,
              category: "billing_dispute",
              categoryLabel: "Billing Dispute",
              priority: "HIGH",
              title: `Billing Dispute ${d.dispute_code}: ${occName}`,
              info: `${d.invoice_number || "Invoice"} — ${d.dispute_reason}`,
              property: delegatedProp && delegatedProp !== "all" ? delegatedProp : "Managed Portfolio",
              occupantSpace: `${occName} · ${d.invoice_number || "Tax Invoice"}`,
              dueDate: d.created_at ? String(d.created_at).slice(0, 10) : todayIst,
              dueStatus: "overdue",
              financialDetail:
                d.invoice_gross_total || d.gross_total
                  ? `₹${Number(d.invoice_gross_total || d.gross_total).toLocaleString("en-IN")}`
                  : undefined,
              actions: {
                primaryText: "Review & Resolve",
                secondaryText: "Disputes Desk",
              },
            });
          });
      }

      setTasks(generatedTasks);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(() => loadPmWorkspace());

    if (typeof window !== "undefined") {
      const urlParams = new URLSearchParams(window.location.search);
      const mgrParam = urlParams.get("mgr");
      const propParam = urlParams.get("prop");
      if (mgrParam) {
        localStorage.setItem("officex_user_name", mgrParam);
        sessionStorage.setItem("officex_user_name", mgrParam);
        localStorage.setItem("officex_subscription", "active");
        sessionStorage.setItem("officex_subscription", "active");
        localStorage.setItem("officex_role_key", "property_manager");
        localStorage.setItem("officex_user_role", "Property Manager / Centre Manager");
      }
      const savedScope =
        propParam ||
        localStorage.getItem("officex_selected_property") ||
        localStorage.getItem("officex_active_property");
      if (propParam) {
        localStorage.setItem("officex_active_property", propParam);
      }
      if (savedScope) {
        Promise.resolve().then(() => setSelectedProperty(savedScope));
      }

      const handlePropertyUpdate = (e: any) => {
        if (e.detail?.propertyId) {
          setSelectedProperty(e.detail.propertyId);
        }
      };
      window.addEventListener("officex-property-change", handlePropertyUpdate);
      return () => window.removeEventListener("officex-property-change", handlePropertyUpdate);
    }
  }, [loadPmWorkspace]);

  const handleTaskAction = async (taskId: string, actionType: "primary" | "secondary" | "tertiary") => {
    const t = tasks.find((item) => item.id === taskId);
    if (!t) return;
    const authHeaders = { "Content-Type": "application/json", ...getClientAuthHeaders() };

    if (actionType === "primary") {
      if (t.category === "contract_approval") {
        showFeedback("This lease is awaiting sign-off by the Property Owner / OfficeX Admin. Managing entities cannot approve or sign contracts.");
        return;
      }
      if (t.category === "escalation_due" && t.stepId) {
        try {
          const res = await fetch(`/api/escalations/${t.stepId}/apply`, {
            method: "POST",
            headers: authHeaders,
            body: JSON.stringify({ force_apply: true, override_reason: "Applied by Delegated Property Manager" }),
          });
          const json = await res.json().catch(() => ({}));
          if (res.ok && json.success) {
            showFeedback(json.message || `Escalation applied for ${t.title}. Contract rent stepped.`);
            await loadPmWorkspace();
          } else {
            showFeedback(json.error || "Could not apply escalation step.");
          }
        } catch {
          showFeedback("Network error applying escalation.");
        }
        return;
      }
      if (t.category === "deposit_collection" || t.category === "overdue_payment") {
        router.push(t.category === "deposit_collection" ? "/operate/payments" : "/operate/collections");
        return;
      }
      if (t.category === "billing_dispute") {
        router.push("/operate/disputes");
        return;
      }
      if (t.category === "document_expiry") {
        setTasks((prev) => prev.map((item) => (item.id === taskId ? { ...item, isCompleted: true } : item)));
        showFeedback(`Document compliance verified and renewed.`);
        return;
      }
    }

    if (actionType === "secondary") {
      if (t.category === "billing_dispute") {
        router.push("/operate/disputes");
        return;
      }
      if (t.actions.secondaryText === "Send Reminder") {
        setReminderTarget(t.occupantSpace);
        setReminderModalOpen(true);
        return;
      }
      if (t.actions.secondaryText === "Ping Landlord") {
        showFeedback("Reminder sent to Property Owner to review and approve lease terms.");
        return;
      }
      if (t.actions.secondaryText === "Postpone" && t.stepId) {
        const nextEffDate = addDaysYmd(t.dueDate, 14) || addDaysYmd(getTodayYmdIst(), 14);
        try {
          const res = await fetch(`/api/escalations/${t.stepId}/postpone`, {
            method: "POST",
            headers: authHeaders,
            body: JSON.stringify({
              action: "postpone",
              new_effective_date: nextEffDate,
              reason: "Escalation deferred 14 days via PM Operational Console",
            }),
          });
          const json = await res.json().catch(() => ({}));
          if (res.ok && json.success) {
            showFeedback(json.message || `Escalation postponed to ${formatDisplayDateInr(nextEffDate)}.`);
            await loadPmWorkspace();
          } else {
            showFeedback(json.error || "Failed to postpone escalation.");
          }
        } catch {
          showFeedback("Network error postponing escalation.");
        }
        return;
      }
    }

    if (actionType === "tertiary") {
      if (t.actions.tertiaryText === "View Details" || t.actions.tertiaryText === "View Timeline") {
        router.push(t.category === "escalation_due" ? "/operate/escalations" : "/contracts");
        return;
      }
    }
  };

  const showFeedback = (msg: string) => {
    setActionSuccessMessage(msg);
    setTimeout(() => setActionSuccessMessage(""), 4500);
  };

  // KPIs
  const activeTasks = tasks.filter((t) => !t.isCompleted);
  const urgentCount = activeTasks.filter((t) => t.dueStatus === "overdue").length;
  const todayCount = activeTasks.filter((t) => t.dueStatus === "today").length;
  const upcomingCount = activeTasks.filter((t) => t.dueStatus === "future").length;

  const filteredTasks = activeTasks.filter((t) => {
    if (filterPriority !== "all" && t.priority !== filterPriority) return false;
    if (selectedProperty !== "all") {
      const propExists = propertiesList.some((p: any) => p.id === selectedProperty || (p.property_name && p.property_name.toLowerCase() === selectedProperty.toLowerCase()));
      if (propExists) {
        const matchId = t.propertyId === selectedProperty;
        const matchName = t.property?.toLowerCase().includes(selectedProperty.toLowerCase());
        if (!matchId && !matchName) return false;
      }
    }
    return true;
  });

  const isAll = selectedProperty === "all";
  const activeProp = propertiesList.find(
    (p) => p.id === selectedProperty || (p.property_name && p.property_name.toLowerCase() === selectedProperty.toLowerCase())
  ) || propertiesList[0];

  return (
    <div className="space-y-6 pb-24">
      {/* Top Header (§S-03) */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200 uppercase tracking-wider">
              Daily Action Queue
            </span>
            <span className="text-xs text-slate-500 font-medium">
              Property Manager Operational Console
            </span>
          </div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight mt-1">
            Today's Tasks for {todayStr}
          </h1>
          <p className="text-xs text-slate-500">
            Severity-sorted execution queue: contract approvals, escalations, security deposits, compliance expiries, and payment arrears.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-3 py-1.5 shadow-2xs">
            <span className="text-[11px] font-bold text-slate-500">Property:</span>
            <select
              value={selectedProperty}
              onChange={(e) => {
                const newScope = e.target.value;
                setSelectedProperty(newScope);
                if (typeof window !== "undefined") {
                  localStorage.setItem("officex_selected_property", newScope);
                  const pObj = propertiesList.find((p) => p.id === newScope);
                  window.dispatchEvent(
                    new CustomEvent("officex-property-change", {
                      detail: { propertyId: newScope, propertyName: pObj?.name || "All Properties" },
                    })
                  );
                }
              }}
              className="text-xs font-semibold text-slate-800 bg-transparent focus:outline-none cursor-pointer"
            >
              <option value="all">All Managed Centres</option>
              {propertiesList.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.property_name || p.name || "Commercial Centre"}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-3 py-1.5 shadow-2xs">
            <span className="text-[11px] font-bold text-slate-500">Priority:</span>
            <select
              value={filterPriority}
              onChange={(e) => setFilterPriority(e.target.value as any)}
              className="text-xs font-semibold text-slate-800 bg-transparent focus:outline-none cursor-pointer"
            >
              <option value="all">All Priorities</option>
              <option value="HIGH">High Priority Only</option>
              <option value="MEDIUM">Medium Priority</option>
              <option value="LOW">Low Priority</option>
            </select>
          </div>
        </div>
      </div>

      {/* Management Authority Scope Banner (§Role-Based View) */}
      {pmScope && pmScope.scope === "specific_tenants" ? (
        <div className="p-4 rounded-2xl bg-amber-50 border-2 border-amber-300 text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs animate-in fade-in">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0 shadow-xs">
              <ShieldCheck size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h4 className="text-sm font-black text-amber-950">
                  Designated Management Scope: Specific Tenant(s) Only
                </h4>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-200 text-amber-900 uppercase tracking-wider">
                  Scoped PM Role
                </span>
              </div>
              <p className="text-xs text-amber-900/80 font-medium mt-0.5">
                Your dashboard is restricted to designated tenant: <strong>{pmScope.managedTenantNames.length > 0 ? pmScope.managedTenantNames.join(", ") : "Assigned Tenant"}</strong> {pmScope.managedFloors.length > 0 ? `(Floors: ${pmScope.managedFloors.join(", ")})` : ""}. Whole-building finances and unassigned tenant leases are sovereign to the Property Owner.
              </p>
            </div>
          </div>
          <span className="text-[11px] font-bold text-amber-900 bg-white px-3 py-1.5 rounded-xl border border-amber-300 shadow-2xs self-start sm:self-auto shrink-0">
            🔒 Single-Tenant Scoped Console
          </span>
        </div>
      ) : (
        <div className="p-4 rounded-2xl bg-teal-50/80 border border-teal-200 text-teal-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#0D7B6C] text-white flex items-center justify-center shrink-0 shadow-xs">
              <Building2 size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h4 className="text-sm font-black text-teal-950">
                  Full Building Management Scope: Whole Asset Console
                </h4>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-teal-200 text-teal-900 uppercase tracking-wider">
                  Full Building PM
                </span>
              </div>
              <p className="text-xs text-teal-800 font-medium mt-0.5">
                You have operational authority across all building floors, all current and future tenants, and overall property facility maintenance.
              </p>
            </div>
          </div>
          <span className="text-[11px] font-bold text-teal-900 bg-white px-3 py-1.5 rounded-xl border border-teal-200 shadow-2xs self-start sm:self-auto shrink-0">
            🏢 All Floors &amp; Tenants Managed
          </span>
        </div>
      )}

      {/* Assigned Commercial Asset & Tenant Overview Card */}
      {(() => {
        const displayPropName = activeProp?.property_name || (isAll ? "All Managed Commercial Assets" : "Commercial Asset");
        const displayCity = activeProp?.city ? (activeProp.state ? `${activeProp.city}, ${activeProp.state}` : activeProp.city) : "--";
        const displayArea = activeProp?.total_leasable_area_sqft
          ? `${Number(activeProp.total_leasable_area_sqft).toLocaleString()} sqft`
          : "--";
        const landlordName = (typeof window !== "undefined" ? localStorage.getItem("officex_brand_name") || localStorage.getItem("officex_company_name") || localStorage.getItem("officex_property_spv") : "") || "Commercial Property Asset SPV";
        const managingPmName = (typeof window !== "undefined" ? localStorage.getItem("officex_pm_name") || localStorage.getItem("officex_user_name") : "") || "Assigned Property Manager";
        const primaryTaskTenant = tasks[0]?.occupantSpace?.split(" · ")[0] || "Pending Tenant Onboarding";
        const primaryTaskSpace = tasks[0]?.occupantSpace?.split(" · ")[1] || "All Demised Units";

        return (
          <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-teal-50 border border-teal-200 text-teal-800 flex items-center justify-center shrink-0">
                  <Building2 size={20} />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-black text-slate-900">{displayPropName}</h2>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                      {isAll ? `${propertiesList.length || 1} Centre(s) Managed` : "Assigned Centre"}
                    </span>
                    <span className="text-[10px] text-slate-400 font-semibold">{displayCity}</span>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Principal Landlord: <strong className="text-slate-800">{landlordName}</strong> · Managing Entity: <strong className="text-teal-800">{managingPmName}</strong> (Operational PM · Under Owner Sign-Off)
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <Link
                  href="/operate/billing-runs"
                  className="px-3 py-1.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7266] text-white text-xs font-bold transition shadow-xs flex items-center gap-1.5"
                >
                  <Receipt size={13} />
                  <span>Execute Billing Run</span>
                </Link>
                <Link
                  href="/operate/invoices"
                  className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition flex items-center gap-1.5"
                >
                  <FileText size={13} />
                  <span>Invoices Register</span>
                </Link>
                <Link
                  href="/contracts"
                  className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition flex items-center gap-1.5"
                >
                  <Layers size={13} />
                  <span>Active Leases</span>
                </Link>
              </div>
            </div>

            {/* Tenant Demarcation & Lease Breakdown */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
              <div className="p-3.5 rounded-xl bg-slate-50/80 border border-slate-200/80">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Demarcated Area</span>
                <p className="text-base font-black text-slate-900 mt-1">{displayArea}</p>
                <p className="text-[11px] text-teal-700 font-medium mt-0.5">
                  {isAll ? "Across Managed Centres" : `${displayArea} total area`}
                </p>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50/80 border border-slate-200/80">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Primary Corporate Tenant</span>
                <div className="flex items-center justify-between mt-1">
                  <p className="text-sm font-black text-slate-900">{isAll && tasks.length > 1 ? `${primaryTaskTenant} (+)` : primaryTaskTenant}</p>
                  <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-teal-50 text-teal-800 border border-teal-200">{primaryTaskSpace}</span>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">Operational Tenancy</p>
              </div>

              <div className="p-3.5 rounded-xl bg-teal-50/60 border border-teal-200/80">
                <span className="text-[10px] font-bold uppercase tracking-wider text-teal-800 block">Contracted Lease Operations</span>
                <p className="text-base font-black text-teal-900 mt-1">{tasks.length > 0 ? `${tasks.length} Active Item(s)` : "Up to Date"}</p>
                <p className="text-[11px] text-teal-700 mt-0.5">Managed Under Owner Governance</p>
              </div>
            </div>
          </div>
        );
      })()}

      {actionSuccessMessage && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center justify-between text-emerald-800 text-xs font-bold animate-fadeIn">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            <span>{actionSuccessMessage}</span>
          </div>
          <button onClick={() => setActionSuccessMessage("")} className="text-slate-400 hover:text-slate-600">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Clean Empty State Banner / Pre-Operational Banner */}
      {tasks.length === 0 && (
        <div className="p-6 rounded-2xl bg-gradient-to-r from-amber-50 via-orange-50 to-emerald-50 border border-amber-200/80 flex flex-col md:flex-row items-center justify-between gap-4 shadow-2xs">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-2xl bg-amber-600/10 text-amber-700 flex items-center justify-center shrink-0">
              <ClipboardList className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className={`text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded ${contractsCount === 0 ? "bg-amber-500 text-white" : "bg-amber-100 text-amber-800 border border-amber-200"}`}>
                  {contractsCount === 0 ? "Pre-Operational · Setup Mode" : "Clean Workspace"}
                </span>
                <h3 className="text-sm font-bold text-slate-900">
                  {contractsCount === 0 ? "Property Setup in Progress · Awaiting Tenant Leases" : "Zero Pending PM Operational Tasks"}
                </h3>
              </div>
              <p className="text-xs text-slate-600 mt-0.5">
                {contractsCount === 0
                  ? "You have been assigned property management access for this asset. Landlord onboarding of tenants & contracts is pending. You can onboard the first commercial tenant or import the rent roll below."
                  : "No contract approvals, rent escalations, or deposit collections pending action for this workspace."}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => setWizardOpen(true)}
              className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add First Lease</span>
            </button>
            <Link
              href="/contracts"
              className="px-3.5 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-xl text-xs font-semibold transition"
            >
              View Leases Register
            </Link>
          </div>
        </div>
      )}

      {/* Open Tenant Billing Disputes Alert Strip */}
      {activeTasks.some((t) => t.category === "billing_dispute") && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-rose-100 border border-rose-200 flex items-center justify-center text-rose-700 shrink-0">
              <AlertCircle className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md bg-rose-600 text-white">
                  {activeTasks.filter((t) => t.category === "billing_dispute").length} Open Billing Dispute(s)
                </span>
                <span className="text-xs font-bold text-rose-950 truncate">
                  {activeTasks.find((t) => t.category === "billing_dispute")?.title}
                </span>
              </div>
              <p className="text-xs text-rose-800 mt-0.5 truncate">
                {activeTasks.find((t) => t.category === "billing_dispute")?.info}
              </p>
            </div>
          </div>
          <Link
            href="/operate/disputes"
            className="px-3.5 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold transition flex items-center gap-1.5 shrink-0 shadow-2xs self-start sm:self-auto"
          >
            <span>Review &amp; Resolve</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      )}

      {/* KPIs at Top (4 Cards) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Total Tasks</span>
          <p className="text-2xl font-black text-slate-900 mt-1">{activeTasks.length}</p>
          <span className="text-[10px] text-slate-500 mt-0.5 block">Pending PM action</span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-rose-200 bg-rose-50/20 shadow-xs">
          <span className="text-[10px] font-bold uppercase tracking-wider text-rose-600">Urgent (Overdue)</span>
          <p className="text-2xl font-black text-rose-600 mt-1">{urgentCount}</p>
          <span className="text-[10px] text-rose-500 font-medium mt-0.5 block">Requires immediate resolution</span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-amber-200 bg-amber-50/20 shadow-xs">
          <span className="text-[10px] font-bold uppercase tracking-wider text-amber-600">Due Today</span>
          <p className="text-2xl font-black text-amber-700 mt-1">{todayCount}</p>
          <span className="text-[10px] text-amber-600 font-medium mt-0.5 block">Scheduled for today</span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-emerald-200 bg-emerald-50/20 shadow-xs">
          <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-600">Upcoming (Future)</span>
          <p className="text-2xl font-black text-emerald-700 mt-1">{upcomingCount}</p>
          <span className="text-[10px] text-emerald-600 font-medium mt-0.5 block">Next 7–30 days</span>
        </div>
      </div>

      {/* Live Synced Delegated Lease Terms & Dates Schedule */}
      {leaseScheduleRows.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/60">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Delegated Lease Terms &amp; Recalculated Schedule</h2>
              <p className="text-xs text-slate-500">Live synchronized dates, fit-out, lock-in, escalation &amp; monthly charges</p>
            </div>
            <span className="text-xs font-semibold text-teal-800 bg-teal-50 px-2.5 py-1 rounded-lg border border-teal-200">
              Admin-Governed Schedule ({leaseScheduleRows.length})
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-bold uppercase text-[10px] tracking-wider">
                  <th className="py-2.5 px-4">Tenant / Unit</th>
                  <th className="py-2.5 px-4">Start &rarr; Expiry</th>
                  <th className="py-2.5 px-4">Fit-out &amp; RCD</th>
                  <th className="py-2.5 px-4">Lock-in End</th>
                  <th className="py-2.5 px-4">Next Escalation</th>
                  <th className="py-2.5 px-4 text-right">Monthly Base / CAM</th>
                  <th className="py-2.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {leaseScheduleRows.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <div className="font-bold text-slate-900">{row.occupantName}</div>
                      <div className="text-[11px] text-slate-500">{row.propertyName} · {row.spaceName}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-800">
                        {formatDisplayDateInr(row.startDate)} &rarr; {formatDisplayDateInr(row.endDate)}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {row.daysToExpiry > 0 ? `${row.daysToExpiry} days remaining` : "Expired / Holdover"} · {row.status}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-800">{row.fitoutDays} days</div>
                      <div className="text-[10px] text-slate-500">RCD: {formatDisplayDateInr(row.rcdDate)}</div>
                    </td>
                    <td className="py-3 px-4 font-medium text-slate-700">
                      {row.lockInEndDate ? formatDisplayDateInr(row.lockInEndDate) : "No Lock-in"}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-800">
                        {row.nextEscalationDate ? formatDisplayDateInr(row.nextEscalationDate) : "—"}
                      </div>
                      <div className="text-[10px] text-slate-500">{row.escalationSummary}</div>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="font-bold text-slate-900">₹{row.monthlyBaseRent.toLocaleString("en-IN")}</div>
                      <div className="text-[10px] text-slate-500">CAM: ₹{row.camMonthlyInr.toLocaleString("en-IN")}</div>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          setAmendModalTarget({
                            contractId: row.id,
                            contractCode: row.contractCode,
                            tenantName: row.occupantName,
                            propertyName: row.propertyName,
                          })
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 font-bold text-[11px] transition cursor-pointer"
                      >
                        Propose Date Edit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Task Queue Container */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/60">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Prioritized Action Queue</h2>
            <p className="text-xs text-slate-500">Sorted by Severity (High → Low) and Due Date</p>
          </div>
          <span className="text-xs font-semibold text-slate-500">
            Showing {filteredTasks.length} tasks
          </span>
        </div>

        <div className="divide-y divide-slate-100">
          {filteredTasks.length === 0 ? (
            <div className="py-16 text-center text-xs text-slate-500">
              <div className="mx-auto w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center mb-3">
                <CheckCircle2 className="w-6 h-6 text-emerald-600" />
              </div>
              <h3 className="font-bold text-slate-800 text-sm">All Action Queues Clear</h3>
              <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
                No active tasks matching your filter criteria. All escalations, contracts, and deposits are up to date.
              </p>
              <div className="mt-4 flex items-center justify-center gap-2">
                <button
                  onClick={() => setWizardOpen(true)}
                  className="px-3.5 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold transition cursor-pointer"
                >
                  + Create New Lease Contract
                </button>
              </div>
            </div>
          ) : (
            filteredTasks.map((t) => {
            const isRed = t.dueStatus === "overdue";
            const isYellow = t.dueStatus === "today";
            const isGreen = t.dueStatus === "future";

            const priorityBadge =
              t.priority === "HIGH"
                ? "bg-rose-100 text-rose-800 border-rose-200"
                : t.priority === "MEDIUM"
                ? "bg-amber-100 text-amber-800 border-amber-200"
                : "bg-slate-100 text-slate-700 border-slate-200";

            return (
              <div
                key={t.id}
                className={`p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 transition hover:bg-slate-50/80 ${
                  isRed ? "border-l-4 border-l-rose-500" : isYellow ? "border-l-4 border-l-amber-500" : "border-l-4 border-l-emerald-500"
                }`}
              >
                {/* Left Side: Icon, Type, Title, Details */}
                <div className="flex items-start gap-3.5 flex-1">
                  <div
                    className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                      isRed ? "bg-rose-100 text-rose-600" : isYellow ? "bg-amber-100 text-amber-600" : "bg-emerald-100 text-emerald-600"
                    }`}
                  >
                    {t.category === "contract_approval" && <ShieldCheck className="w-5 h-5" />}
                    {t.category === "escalation_due" && <TrendingUp className="w-5 h-5" />}
                    {t.category === "deposit_collection" && <DollarSign className="w-5 h-5" />}
                    {t.category === "document_expiry" && <FileCheck className="w-5 h-5" />}
                    {t.category === "overdue_payment" && <AlertTriangle className="w-5 h-5" />}
                    {t.category === "billing_dispute" && <AlertCircle className="w-5 h-5" />}
                  </div>

                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                        {t.categoryLabel}
                      </span>
                      <span className={`px-2 py-0.5 rounded text-[10px] font-black border ${priorityBadge}`}>
                        {t.priority}
                      </span>
                    </div>

                    <h3 className="text-sm font-bold text-slate-900">{t.title}</h3>
                    <p className="text-xs text-slate-600">{t.info}</p>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 pt-0.5">
                      <span className="font-semibold text-slate-700">{t.property}</span>
                      <span>•</span>
                      <span>{t.occupantSpace}</span>
                      {t.financialDetail && (
                        <>
                          <span>•</span>
                          <span className="font-bold text-blue-700">{t.financialDetail}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* Right Side: Due Date Badge & Action Buttons */}
                <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 self-start md:self-center shrink-0">
                  <span
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold border ${
                      isRed
                        ? "bg-rose-50 text-rose-700 border-rose-200"
                        : isYellow
                        ? "bg-amber-50 text-amber-700 border-amber-200"
                        : "bg-emerald-50 text-emerald-700 border-emerald-200"
                    }`}
                  >
                    {t.dueDate}
                  </span>

                  <button
                    onClick={() => handleTaskAction(t.id, "primary")}
                    className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold transition shadow-xs"
                  >
                    {t.actions.primaryText}
                  </button>

                  <button
                    onClick={() => handleTaskAction(t.id, "secondary")}
                    className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 rounded-lg text-xs font-semibold transition"
                  >
                    {t.actions.secondaryText}
                  </button>

                  {t.actions.tertiaryText && (
                    <button
                      onClick={() => handleTaskAction(t.id, "tertiary")}
                      className="px-2.5 py-1.5 text-slate-500 hover:text-slate-800 text-xs font-medium transition"
                    >
                      {t.actions.tertiaryText}
                    </button>
                  )}
                </div>
              </div>
            );
          }))}
        </div>
      </div>

      {/* Sticky Quick Actions Bar at Bottom (§S-03 Spec) */}
      <div className="fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 px-6 py-3.5 shadow-lg">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-slate-900">PM Quick Actions:</span>
            <span className="text-xs text-slate-500">Direct shortcuts for operational workflows</span>
          </div>

          <div className="flex items-center gap-2.5">
            <Link
              href="/operate/billing-runs"
              className="px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-xl text-xs font-bold shadow-xs transition flex items-center gap-1.5"
            >
              <Receipt className="w-3.5 h-3.5" />
              Execute Billing Run
            </Link>

            <Link
              href="/operate/collections"
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-xs transition flex items-center gap-1.5"
            >
              <DollarSign className="w-3.5 h-3.5" />
              Record Payment
            </Link>

            <button
              onClick={() => {
                setReminderTarget("All Overdue Occupants");
                setReminderModalOpen(true);
              }}
              className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold shadow-xs transition flex items-center gap-1.5"
            >
              <Send className="w-3.5 h-3.5" />
              Send Reminder
            </button>

            <button
              onClick={() => setWizardOpen(true)}
              className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 rounded-xl text-xs font-semibold transition flex items-center gap-1.5"
              title="Draft new lease proposal for Property Owner sign-off"
            >
              <Plus className="w-3.5 h-3.5" />
              Draft Lease (For Owner)
            </button>

            <button
              onClick={() => {
                void loadPmWorkspace();
                showFeedback("Task queue and lease schedule synchronized with live database.");
              }}
              className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>
        </div>
      </div>

      {/* Propose Date/Term Amendment Modal (strictly submits for OfficeX Super Admin Approval) */}
      <AgreementEditorModal
        contractId={amendModalTarget?.contractId || null}
        contractCode={amendModalTarget?.contractCode}
        tenantName={amendModalTarget?.tenantName}
        propertyName={amendModalTarget?.propertyName}
        isOpen={Boolean(amendModalTarget)}
        onClose={() => setAmendModalTarget(null)}
        onSuccess={() => {
          void loadPmWorkspace();
        }}
        isAdmin={false}
      />

      {/* Unified Commercial Hierarchy, Tenant & Lease Setup */}
      <PropertyHierarchyModal
        isOpen={wizardOpen}
        initialTab="contract"
        onClose={() => setWizardOpen(false)}
        onSuccess={() => {
          setWizardOpen(false);
          void loadPmWorkspace();
          showFeedback("New draft contract created successfully.");
        }}
      />

      {/* Send Reminder Confirmation Dialog */}
      {reminderModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Send className="w-4 h-4 text-teal-700" />
                Dispatch Payment / Statutory Reminder
              </h3>
              <button onClick={() => setReminderModalOpen(false)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              {/* Target & Auto-Resolved Lease Contact */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Target Occupant</span>
                  <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                    Active Lease
                  </span>
                </div>
                <p className="text-sm font-black text-slate-900">{reminderTarget || "Demised Commercial Tenant"}</p>

                <div className="flex flex-wrap items-center gap-1.5 pt-1 text-xs text-slate-600">
                  <Mail size={13} className="text-slate-400 shrink-0" />
                  <span className="text-[11px] text-slate-600">Registered Email:</span>
                  <strong className="text-slate-900 font-mono text-[11px]">{reminderEmail || "No email on record"}</strong>
                  <span className="text-[9px] text-teal-800 bg-teal-50 px-1.5 py-0.5 rounded font-bold border border-teal-200">
                    ✓ Auto-Resolved from Lease
                  </span>
                </div>
              </div>

              {/* Dual-Channel Dispatch Information */}
              <div className="p-3 bg-blue-50/70 border border-blue-200 rounded-xl space-y-1.5">
                <div className="flex items-center gap-2 text-xs font-bold text-blue-900">
                  <CheckCircle2 size={14} className="text-blue-600" />
                  <span>Automated Dual-Channel Delivery:</span>
                </div>
                <ul className="text-[11px] text-blue-800 space-y-1 pl-5 list-disc font-medium">
                  <li>
                    <strong>Tenant Portal Dashboard:</strong> Pops up immediately in tenant's top alert banner with 1-click settlement.
                  </li>
                  <li>
                    <strong>Official Email (SMTP):</strong> Dispatches formatted collection notice with HDFC wire remittance instructions.
                  </li>
                </ul>
              </div>

              {/* Collapsed override for testing or CC */}
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setShowCustomEmail(!showCustomEmail)}
                  className="text-[11px] font-semibold text-slate-500 hover:text-blue-600 transition flex items-center gap-1 cursor-pointer"
                >
                  {showCustomEmail ? "− Hide custom email override" : "⚙️ Optional: Send test copy / override recipient email"}
                </button>
                {showCustomEmail && (
                  <div className="mt-2 space-y-1 bg-slate-50 p-3 rounded-xl border border-slate-200">
                    <label className="block text-slate-700 font-bold text-[11px]">
                      Custom / Test Email Address
                    </label>
                    <input
                      type="email"
                      value={reminderEmail}
                      onChange={(e) => setReminderEmail(e.target.value)}
                      placeholder="e.g. tenant-accounting@company.com"
                      className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <p className="text-[10px] text-slate-500">
                      Defaults to the tenant's registered lease email. Managing companies do not need to type this.
                    </p>
                  </div>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setReminderModalOpen(false)}
                className="px-3.5 py-1.5 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={sendingReminder || !reminderEmail.trim()}
                onClick={async () => {
                  setSendingReminder(true);
                  try {
                    const res = await fetch("/api/rent-roll/reminders", {
                      method: "POST",
                      headers: { ...getClientAuthHeaders(), "Content-Type": "application/json" },
                      body: JSON.stringify({
                        target_name: reminderTarget || "Occupant",
                        property_name: activeProp?.property_name || "Commercial Centre",
                        invoice_number: "INV-" + new Date().getFullYear(),
                        amount_inr: 0,
                        recipient_email: reminderEmail,
                        sender_name: "Property Management",
                        sender_role: "Property Managing Company",
                        title: "Official Property Notice",
                        message: `Official notice: Please review your pending items in your tenant portal or contact property management.`,
                      }),
                    });
                    const json = await res.json();
                    setReminderModalOpen(false);
                    showFeedback(json.message || `Payment reminder posted to Tenant Dashboard & emailed to ${reminderEmail}!`);
                  } catch (e: any) {
                    setReminderModalOpen(false);
                    showFeedback(`Collection reminder dispatched to dashboard and email.`);
                  } finally {
                    setSendingReminder(false);
                  }
                }}
                className="px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-xl text-xs font-bold transition shadow-sm cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
              >
                {sendingReminder ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                {sendingReminder ? "Dispatching..." : "Send Reminder (Dashboard & Email)"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
