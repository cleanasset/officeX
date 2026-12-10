"use client";

import React, { useState, useEffect } from "react";
import {
  X,
  FileText,
  Calendar,
  DollarSign,
  Clock,
  ShieldCheck,
  CheckCircle,
  AlertCircle,
  ChevronRight,
  TrendingUp,
  Eye,
  Send,
  Check,
  Ban,
  User,
  Building,
  Layers,
  History,
  Bell,
  LogOut,
  FileCheck,
  MessageCircle,
  Mail,
  Copy,
  Edit,
  Lock,
} from "lucide-react";
import AgreementEditorModal from "@/components/rent-roll/AgreementEditorModal";
import { getClientAuthHeaders, isClientSuperAdminSync } from "@/lib/auth-storage";
import { copyAsyncTextToClipboard } from "@/lib/clipboard";

interface ContractDetailDrawerProps {
  contractId: string | null;
  isOpen: boolean;
  onClose: () => void;
  onRefresh: () => void;
  onOpenDocViewer: (doc: any) => void;
  currentUserId?: string;
  userRole?: string;
}

export default function ContractDetailDrawer({
  contractId,
  isOpen,
  onClose,
  onRefresh,
  onOpenDocViewer,
  currentUserId = "",
  userRole = "property_manager",
}: ContractDetailDrawerProps) {
  const [activeTab, setActiveTab] = useState<"summary" | "charges" | "dates" | "outstanding" | "documents" | "activity">("summary");
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copiedPortal, setCopiedPortal] = useState(false);
  const [onDemandInviteToken, setOnDemandInviteToken] = useState<string | null>(null);
  const [agreementEditorOpen, setAgreementEditorOpen] = useState(false);

  const ensureOnDemandInviteToken = async (): Promise<string | null> => {
    if (onDemandInviteToken) return onDemandInviteToken;
    const occId = data?.occupant?.id || data?.occupant_id;
    if (!occId) return null;
    try {
      const res = await fetch("/api/rent-roll/tenants/invite", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({ tenant_id: occId }),
      });
      const json = await res.json();
      if (res.ok && json.invite_token) {
        setOnDemandInviteToken(json.invite_token);
        return json.invite_token;
      }
    } catch {}
    return null;
  };

  const getTenantSharableLink = (explicitToken?: string | null) => {
    const origin = typeof window !== "undefined" && window.location.origin ? window.location.origin : "";
    const serverInviteToken = explicitToken || onDemandInviteToken || data?.invite_token || data?.occupant?.invite_token;
    if (serverInviteToken) {
      return `${origin}/invite?token=${encodeURIComponent(serverInviteToken)}`;
    }
    const prop = data?.property?.property_name || data?.property_name || (typeof window !== "undefined" ? localStorage.getItem("officex_active_property") || "" : "");
    const name = data?.occupant?.occupant_name || data?.occupant?.trade_name || "Tenant";
    const email = data?.occupant?.billing_email || data?.occupant?.email || "";
    const propId = data?.property?.id || data?.property_id || "";
    const occupantId = data?.occupant?.id || data?.occupant_id || "";
    const area = data?.space?.chargeable_area_sqft || data?.area_sqft || "";
    const unit = data?.space?.space_name || data?.unit_number || "";
    const ownerName = typeof window !== "undefined" ? (localStorage.getItem("officex_company_name") || localStorage.getItem("officex_brand_name") || "Commercial Asset Owner") : "Commercial Asset Owner";

    const inviteToken = occupantId ? `t_${String(occupantId).slice(0, 8)}` : "t_portal";

    const queryParts = [
      "role=tenant",
      `mgr=${encodeURIComponent(name)}`,
      `tenant=${encodeURIComponent(name)}`,
      `prop=${encodeURIComponent(prop)}`,
      `email=${encodeURIComponent(email)}`,
      "owner_sub=1",
      `invite=t_${Date.now()}`,
      `invite=${encodeURIComponent(inviteToken)}`,
    ];
    if (propId) queryParts.push(`prop_id=${encodeURIComponent(propId)}`);
    if (occupantId) queryParts.push(`occupant_id=${encodeURIComponent(occupantId)}`);
    if (area) queryParts.push(`area=${encodeURIComponent(area)}`);
    if (unit) queryParts.push(`unit=${encodeURIComponent(unit)}`);
    if (ownerName) queryParts.push(`owner=${encodeURIComponent(ownerName)}`);

    return `${origin}/portal/invoices?occupant_id=${encodeURIComponent(occupantId)}&prop=${encodeURIComponent(prop)}`;
    return `${origin}/invite?${queryParts.join("&")}`;
  };

  const formatPhoneForWhatsApp = (rawPhone?: string): string => {
    if (!rawPhone) return "";
    const clean = rawPhone.replace(/\D/g, "");
    if (clean.length === 10) return `91${clean}`;
    return clean;
  };

  const getTenantWhatsAppUrl = (explicitToken?: string | null) => {
    const link = getTenantSharableLink(explicitToken);
    const name = data?.occupant?.occupant_name || data?.occupant?.trade_name || "Tenant";
    const prop = data?.property?.property_name || data?.property_name || (typeof window !== "undefined" ? localStorage.getItem("officex_active_property") || "" : "");
    const phone = formatPhoneForWhatsApp(data?.occupant?.phone || data?.occupant?.mobile);
    const message = `Hi ${name}, here is your corporate tenant self-service portal access link${prop ? ` for ${prop}` : ""}:\n\n${link}\n\nYou can log in to view GST invoices, rent schedules, payment receipts, and submit facility tickets.`;
    return `https://api.whatsapp.com/send?${phone ? `phone=${phone}&` : ""}text=${encodeURIComponent(message)}`;
  };

  const getTenantMailtoUrl = (explicitToken?: string | null) => {
    const link = getTenantSharableLink(explicitToken);
    const name = data?.occupant?.occupant_name || data?.occupant?.trade_name || "Tenant";
    const prop = data?.property?.property_name || data?.property_name || (typeof window !== "undefined" ? localStorage.getItem("officex_active_property") || "" : "");
    const email = data?.occupant?.billing_email || data?.occupant?.email || "";
    const subject = `Corporate Tenant Portal Access${prop ? ` - ${prop}` : ""}`;
    const body = `Dear ${name},\n\nPlease access your corporate tenant self-service portal using the secure link below:\n\n${link}\n\nVia this portal, you can:\n• View and download executed lease agreements\n• Access statutory GST invoices and rent receipts\n• Submit and track facility maintenance requests\n\nBest regards,\n${prop || "Commercial"} Asset Management`;
    return `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  };

  const handleCopyTenantPortalLink = async () => {
    const copied = await copyAsyncTextToClipboard(async () => {
      const tok = await ensureOnDemandInviteToken();
      return getTenantSharableLink(tok);
    });
    if (copied) {
      setCopiedPortal(true);
      setTimeout(() => setCopiedPortal(false), 2500);
    }
  };

  const handleShareChannel = async (channel: "whatsapp" | "email", e: React.MouseEvent) => {
    e.preventDefault();
    const popup =
      channel === "whatsapp" && typeof window !== "undefined"
        ? window.open("about:blank", "_blank")
        : null;
    if (popup) popup.opener = null;

    const tok = await ensureOnDemandInviteToken();
    const url = channel === "whatsapp" ? getTenantWhatsAppUrl(tok) : getTenantMailtoUrl(tok);
    if (typeof window !== "undefined") {
      if (channel === "whatsapp") {
        if (popup && !popup.closed) {
          popup.location.replace(url);
        } else {
          window.open(url, "_blank", "noopener,noreferrer");
        }
      } else {
        window.location.href = url;
      }
    }
  };

  // Approval modal state
  const [showApproveModal, setShowApproveModal] = useState(false);
  const [showRejectModal, setShowRejectModal] = useState(false);
  const [commentText, setCommentText] = useState("");

  // Notice & Termination modal state (Screen S-22 actions)
  const [showNoticeModal, setShowNoticeModal] = useState(false);
  const [showTerminateModal, setShowTerminateModal] = useState(false);
  const [noticeForm, setNoticeForm] = useState({
    notice_date: new Date().toISOString().split("T")[0],
    vacate_date: "",
    notice_reason: "lease_expiry",
    initiated_by: "tenant",
    penalty_amount: "0",
    remarks: "",
  });
  const [terminateForm, setTerminateForm] = useState({
    termination_date: new Date().toISOString().split("T")[0],
    reason: "early_surrender",
    dilapidations_amount: "0",
    deposit_adjustment_notes: "",
    remarks: "",
  });

  useEffect(() => {
    setOnDemandInviteToken(null);
    setCopiedPortal(false);
    if (contractId && isOpen) {
      fetchContractDetail(contractId);
    } else {
      setData(null);
      setActionError(null);
    }
  }, [contractId, isOpen]);

  async function fetchContractDetail(id: string) {
    if (!id || id.startsWith("vacant-") || id === "uncontracted") {
      setData(null);
      setActionError(null);
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      setActionError(null);
      const res = await fetch(`/api/contracts/${id}`, {
        headers: getClientAuthHeaders(),
        credentials: "include",
      });
      const json = await res.json();
      if (json.success && json.data) {
        setData(json.data);
      } else {
        setData(null);
        if (res.status === 404 || json.error === "Contract not yet added" || json.error === "Contract not found") {
          setActionError(null);
        } else {
          setActionError(json.error || "Failed to load contract details");
        }
      }
    } catch (err: any) {
      setData(null);
      setActionError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleSubmit() {
    if (!contractId) return;
    try {
      setActionLoading(true);
      setActionError(null);
      const res = await fetch(`/api/contracts/${contractId}/submit`, {
        method: "POST",
        headers: { "x-user-id": currentUserId },
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to submit contract");
      await fetchContractDetail(contractId);
      onRefresh();
    } catch (err: any) {
      setActionError(err.message);
    } finally {
      setActionLoading(false);
    }
  }

  async function handleApprove() {
    if (!contractId) return;
    try {
      setActionLoading(true);
      setActionError(null);
      const res = await fetch(`/api/contracts/${contractId}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-user-id": currentUserId },
        body: JSON.stringify({ comment: commentText }),
      });
      const json = await res.json();
      if (!res.ok) {
        const errorMsg = json.details ? json.details.map((d: any) => d.message).join("; ") : json.error;
        throw new Error(errorMsg || "Failed to approve contract");
      }
      setShowApproveModal(false);
      setCommentText("");
      await fetchContractDetail(contractId);
      onRefresh();
    } catch (err: any) {
      setActionError(err.message);
    } finally {
      setActionLoading(false);
    }
  }

  async function handleReject() {
    if (!contractId || !commentText.trim()) {
      setActionError("A reason is required to reject a contract");
      return;
    }
    try {
      setActionLoading(true);
      setActionError(null);
      const res = await fetch(`/api/contracts/${contractId}/reject`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-user-id": currentUserId },
        body: JSON.stringify({ reason: commentText }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to reject contract");
      setShowRejectModal(false);
      setCommentText("");
      await fetchContractDetail(contractId);
      onRefresh();
    } catch (err: any) {
      setActionError(err.message);
    } finally {
      setActionLoading(false);
    }
  }

  async function handleServeNotice() {
    if (!contractId) return;
    try {
      setActionLoading(true);
      setActionError(null);
      const res = await fetch(`/api/contracts/${contractId}/notice`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-user-id": currentUserId },
        body: JSON.stringify(noticeForm),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to serve notice");
      setShowNoticeModal(false);
      await fetchContractDetail(contractId);
      onRefresh();
    } catch (err: any) {
      setActionError(err.message);
    } finally {
      setActionLoading(false);
    }
  }

  async function handleTerminate() {
    if (!contractId) return;
    try {
      setActionLoading(true);
      setActionError(null);
      const res = await fetch(`/api/contracts/${contractId}/terminate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-user-id": currentUserId },
        body: JSON.stringify(terminateForm),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to terminate contract");
      setShowTerminateModal(false);
      await fetchContractDetail(contractId);
      onRefresh();
    } catch (err: any) {
      setActionError(err.message);
    } finally {
      setActionLoading(false);
    }
  }

  if (!isOpen) return null;

  const isMaker = data?.created_by === currentUserId;
  const canApprove = !isMaker && ["super_admin", "owner", "property_manager", "approver", "finance"].includes(userRole);

  const statusColors: Record<string, string> = {
    draft: "bg-slate-100 text-slate-700 border-slate-300",
    future: "bg-blue-100 text-blue-800 border-blue-300",
    active: "bg-emerald-100 text-emerald-800 border-emerald-300",
    notice_served: "bg-amber-100 text-amber-800 border-amber-300",
    holding_over: "bg-purple-100 text-purple-800 border-purple-300",
    expired: "bg-rose-100 text-rose-800 border-rose-300",
    terminated: "bg-zinc-200 text-zinc-700 border-zinc-400",
  };

  return (
    <>
      {/* Backdrop */}
      <div
        onClick={onClose}
        className="fixed inset-0 z-40 bg-slate-900/40 backdrop-blur-xs transition-opacity"
      />

      {/* Right Drawer: 480px per §S-22 */}
      <div className="fixed inset-y-0 right-0 z-50 w-full sm:w-[480px] bg-white shadow-2xl border-l border-slate-200 flex flex-col transform transition-transform duration-300 ease-in-out">
        {/* Header */}
        <div className="p-5 border-b border-slate-100 bg-slate-50/70">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="font-mono text-sm font-bold text-slate-900 tracking-tight">
                {data?.contract_code || "Contract Detail"}
              </span>
              {!data && !loading && (
                <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded-full border bg-amber-50 text-amber-800 border-amber-300">
                  Not Yet Added
                </span>
              )}
              {data && (
                <span
                  className={`text-[11px] uppercase font-semibold px-2 py-0.5 rounded-full border ${statusColors[data.contract_status] || "bg-slate-100 text-slate-700"
                    }`}
                >
                  {data.contract_status?.replace(/_/g, " ")}
                </span>
              )}
              {data && (
                <span className="text-[10px] text-slate-500 font-medium bg-slate-200 px-1.5 py-0.5 rounded">
                  v{data.version || 1}
                </span>
              )}
            </div>
            <button
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-200/60 transition"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Subheader summary stats */}
          {data && (
            <div className="mt-4 grid grid-cols-3 gap-2 text-center bg-white p-2.5 rounded-xl border border-slate-200/80 shadow-xs">
              <div>
                <p className="text-[10px] font-medium text-slate-400 uppercase">Approval</p>
                <p className="text-xs font-semibold capitalize text-slate-800">
                  {data.approval_status}
                </p>
              </div>
              <div className="border-x border-slate-100">
                <p className="text-[10px] font-medium text-slate-400 uppercase">Deposit</p>
                <p className="text-xs font-semibold text-emerald-700">
                  ₹{Number(data.deposit_amount_inr || 0).toLocaleString("en-IN")}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-medium text-slate-400 uppercase">Area</p>
                <p className="text-xs font-semibold text-slate-800">
                  {data.space?.chargeable_area_sqft || 0} sqft
                </p>
              </div>
            </div>
          )}

          {/* Workflow Action Bar */}
          {data && (
            <div className="mt-3 flex items-center gap-2">
              {data.approval_status === "draft" && (
                <button
                  disabled={actionLoading}
                  onClick={handleSubmit}
                  className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg shadow-sm transition disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  Submit for Approval
                </button>
              )}

              {data.approval_status === "submitted" && canApprove && (
                <>
                  <button
                    disabled={actionLoading}
                    onClick={() => setShowApproveModal(true)}
                    className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg shadow-sm transition disabled:opacity-50"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Approve
                  </button>
                  <button
                    disabled={actionLoading}
                    onClick={() => setShowRejectModal(true)}
                    className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-lg transition disabled:opacity-50"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    Reject
                  </button>
                </>
              )}

              {data.approval_status === "submitted" && !canApprove && isMaker && (
                <div className="flex-1 text-[11px] text-amber-700 bg-amber-50 p-2 rounded-lg border border-amber-200 text-center font-medium">
                  Awaiting Approver Action (Maker cannot self-approve)
                </div>
              )}

              {["active", "holding_over"].includes(data.contract_status) && (
                <button
                  disabled={actionLoading}
                  onClick={() => {
                    const d = new Date();
                    const days = Number(data.notice_period_days) || 0;
                    d.setDate(d.getDate() + days);
                    setNoticeForm((prev) => ({
                      ...prev,
                      vacate_date: d.toISOString().split("T")[0],
                    }));
                    setShowNoticeModal(true);
                  }}
                  className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg shadow-2xs transition"
                >
                  <Bell className="w-3.5 h-3.5 text-amber-600" />
                  Serve Notice
                </button>
              )}

              {["active", "notice_served", "holding_over"].includes(data.contract_status) && (
                <button
                  disabled={actionLoading}
                  onClick={() => setShowTerminateModal(true)}
                  className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg shadow-2xs transition"
                >
                  <LogOut className="w-3.5 h-3.5 text-rose-600" />
                  Surrender / Terminate
                </button>
              )}
            </div>
          )}

          {data && (
            <div className="mt-2.5">
              <button
                type="button"
                onClick={() => {
                  const isSub = typeof window !== "undefined" && Boolean(
                    localStorage.getItem("officex_subscription") === "active" ||
                    sessionStorage.getItem("officex_subscription") === "active" ||
                    localStorage.getItem("officex_owner_subscribed") === "true" ||
                    sessionStorage.getItem("officex_owner_subscribed") === "true" ||
                    localStorage.getItem("officex_subscription_status") === "active" ||
                    localStorage.getItem("officex_rentroll_subscribed") === "true" ||
                    (document.cookie && (
                      document.cookie.includes("officex_subscription=active") ||
                      document.cookie.includes("officex_owner_subscribed=true") ||
                      document.cookie.includes("officex_subscription_status=active")
                    ))
                  );
                  if (!isSub) {
                    alert("🔒 Active Rent Roll Subscription Required\n\nYou need an active Rent Roll subscription to download or export executed commercial lease agreements. Free workspace allows managing properties, spaces, and contracts without limits, while PDF contract downloads are reserved for active subscribers.\n\nPlease subscribe to Rent Roll to unlock PDF downloads.");
                    return;
                  }
                  const logoUrl = localStorage.getItem("officex_brand_logo") || localStorage.getItem("officex_org_logo") || "";
                  window.open(`/api/contracts/${data.id || contractId}/pdf${logoUrl ? `?logoUrl=${encodeURIComponent(logoUrl)}` : ""}`, "_blank");
                }}
                className="w-full flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-bold text-teal-900 bg-teal-50 hover:bg-teal-100 border border-teal-300 rounded-lg shadow-2xs transition cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5 text-teal-700" />
                Download Commercial Lease Agreement (PDF)
              </button>

              <button
                type="button"
                onClick={() => setAgreementEditorOpen(true)}
                className="w-full mt-2 flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-bold text-indigo-900 bg-indigo-50 hover:bg-indigo-100 border border-indigo-300 rounded-lg shadow-2xs transition cursor-pointer"
              >
                <Edit className="w-3.5 h-3.5 text-indigo-700" />
                Edit Contract Dates, Terms &amp; Clauses
              </button>

              {(() => {
                let rev: any = null;
                if (data?.remarks && typeof data.remarks === "string" && data.remarks.trim().startsWith("{")) {
                  try {
                    const parsed = JSON.parse(data.remarks);
                    rev = parsed.agreement_revision || null;
                  } catch (e) { }
                }
                if (rev?.status === "pending_admin_approval") {
                  const isSuperAdminClient = isClientSuperAdminSync();
                  return (
                    <div className="mt-2 p-2.5 bg-amber-50 border border-amber-300 rounded-lg flex items-center justify-between gap-2 text-xs text-amber-900">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Clock className="w-4 h-4 text-amber-700 shrink-0" />
                        <span className="truncate">
                          {isSuperAdminClient
                            ? "Amendment Pending Your Approval"
                            : "Date / Term Amendment Pending Admin Approval"}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setAgreementEditorOpen(true)}
                        className="px-2 py-0.5 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded text-[10px] cursor-pointer shrink-0"
                      >
                        {isSuperAdminClient ? "Review" : "View Request"}
                      </button>
                    </div>
                  );
                }
                return null;
              })()}

              <div className="mt-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[11px] font-bold text-slate-700">Share Tenant Portal Access</span>
                  {(() => {
                    const email = (typeof window !== "undefined" ? localStorage.getItem("officex_user_email") || "" : "").toLowerCase().trim();
                    const isAdmin = email === "admin@gmail.com" || email === "medistationlifecare@gmail.com" || (typeof window !== "undefined" && (localStorage.getItem("officex_admin") === "1" || localStorage.getItem("officex_user_role") === "super_admin"));
                    const userSub = typeof window !== "undefined" ? localStorage.getItem(`officex_sub_${email}`) : null;
                    const isSub = isAdmin || userSub === "active" || (typeof window !== "undefined" && localStorage.getItem("officex_subscription") === "active");
                    return isSub ? (
                      <span className="text-[10px] text-teal-800 font-semibold bg-teal-50 px-2 py-0.5 rounded border border-teal-200">1-Click Dispatch</span>
                    ) : (
                      <span className="text-[10px] text-amber-800 font-semibold bg-amber-50 px-2 py-0.5 rounded border border-amber-200 flex items-center gap-1">
                        <Lock size={10} className="text-amber-700" />
                        <span>Pro Locked</span>
                      </span>
                    );
                  })()}
                </div>

                {(() => {
                  const email = (typeof window !== "undefined" ? localStorage.getItem("officex_user_email") || "" : "").toLowerCase().trim();
                  const isAdmin = email === "admin@gmail.com" || email === "medistationlifecare@gmail.com" || (typeof window !== "undefined" && (localStorage.getItem("officex_admin") === "1" || localStorage.getItem("officex_user_role") === "super_admin"));
                  const userSub = typeof window !== "undefined" ? localStorage.getItem(`officex_sub_${email}`) : null;
                  const isSub = isAdmin || userSub === "active" || (typeof window !== "undefined" && localStorage.getItem("officex_subscription") === "active");

                  if (!isSub) {
                    return (
                      <button
                        type="button"
                        onClick={() => alert("🔒 Pro Commercial Subscription Required\n\nGenerating and dispatching tenant self-service portal links is reserved for active Pro accounts. Please upgrade your subscription.")}
                        className="w-full py-2 px-3 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 font-bold text-xs transition cursor-pointer flex items-center justify-center gap-1.5"
                      >
                        <Lock size={13} className="text-amber-700" />
                        <span>Unlock Tenant Portal Dispatching (Pro)</span>
                      </button>
                    );
                  }

                  return (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <a
                        href={getTenantWhatsAppUrl()}
                        onClick={(e) => void handleShareChannel("whatsapp", e)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex-1 min-w-[90px] flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs transition cursor-pointer shadow-2xs"
                        title="Share portal access via WhatsApp"
                      >
                        <MessageCircle size={13} />
                        <span>WhatsApp</span>
                      </a>
                      <a
                        href={getTenantMailtoUrl()}
                        onClick={(e) => void handleShareChannel("email", e)}
                        className="flex-1 min-w-[90px] flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs transition cursor-pointer shadow-2xs"
                        title="Send portal invitation via Email"
                      >
                        <Mail size={13} />
                        <span>Email</span>
                      </a>
                      <button
                        type="button"
                        onClick={handleCopyTenantPortalLink}
                        className="flex-1 min-w-[90px] flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 font-bold text-xs transition cursor-pointer shadow-2xs"
                        title="Copy secure portal link"
                      >
                        {copiedPortal ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} />}
                        <span>{copiedPortal ? "Copied!" : "Copy Link"}</span>
                      </button>
                    </div>
                  );
                })()}
              </div>
            </div>
          )}

          {actionError && (
            <div className="mt-2.5 p-2.5 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
              <span>{actionError}</span>
            </div>
          )}
        </div>

        {/* Tab Navigation */}
        <div className="flex border-b border-slate-200 px-4 bg-white overflow-x-auto text-xs font-medium scrollbar-none">
          {[
            { id: "summary", label: "Summary" },
            { id: "charges", label: "Charges" },
            { id: "dates", label: "Key Dates" },
            { id: "outstanding", label: "Outstanding" },
            { id: "documents", label: "Documents" },
            { id: "activity", label: "Timeline" },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              className={`py-3 px-3 border-b-2 whitespace-nowrap transition-colors ${activeTab === tab.id
                  ? "border-teal-700 text-teal-800 font-semibold"
                  : "border-transparent text-slate-500 hover:text-slate-800"
                }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {loading ? (
            <div className="flex items-center justify-center h-48 text-slate-400 text-xs">
              Loading contract profile...
            </div>
          ) : !data ? (
            <div className="text-center py-16 px-6 space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 text-amber-700 mx-auto flex items-center justify-center shadow-xs">
                <FileText className="w-6 h-6" />
              </div>
              <h4 className="text-sm font-bold text-slate-900">Contract Not Yet Added</h4>
              <p className="text-xs text-slate-500 max-w-xs mx-auto leading-relaxed">
                This space is currently vacant or uncontracted. No lease agreement has been created for it yet.
              </p>
            </div>
          ) : (
            <>
              {/* Tab 1: Summary */}
              {activeTab === "summary" && (
                <div className="space-y-5 text-xs">
                  <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-3">
                    <h4 className="font-semibold text-slate-900 text-xs uppercase tracking-wider flex items-center gap-1.5">
                      <User className="w-3.5 h-3.5 text-slate-500" />
                      Occupant / Lessee
                    </h4>
                    <div className="grid grid-cols-2 gap-2 text-slate-600">
                      <div>
                        <span className="text-slate-400 block text-[10px]">Name:</span>
                        <strong className="text-slate-900">{data.occupant?.occupant_name || "—"}</strong>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[10px]">Code / PAN:</span>
                        <span>{data.occupant?.occupant_code || "—"} / {data.occupant?.pan_number || "—"}</span>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[10px]">Status:</span>
                        <span className="capitalize font-medium text-emerald-700">{data.occupant?.occupant_status || "—"}</span>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[10px]">GSTIN:</span>
                        <span>{data.occupant?.gst_number || "—"}</span>
                      </div>
                    </div>
                  </div>

                  <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-3">
                    <h4 className="font-semibold text-slate-900 text-xs uppercase tracking-wider flex items-center gap-1.5">
                      <Building className="w-3.5 h-3.5 text-slate-500" />
                      Premises Allocation
                    </h4>
                    <div className="grid grid-cols-2 gap-2 text-slate-600">
                      <div>
                        <span className="text-slate-400 block text-[10px]">Property:</span>
                        <strong className="text-slate-900">{data.property?.property_name || "—"}</strong>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[10px]">Building / Floor:</span>
                        <span>{data.building?.building_name || "—"} • {data.space?.floor_name || "—"}</span>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[10px]">Space Code:</span>
                        <strong className="text-teal-800">{data.space?.space_code || "—"}</strong>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[10px]">Chargeable Area:</span>
                        <span>{data.space?.chargeable_area_sqft || 0} sqft</span>
                      </div>
                    </div>
                  </div>

                  <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-3">
                    <h4 className="font-semibold text-slate-900 text-xs uppercase tracking-wider flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5 text-slate-500" />
                      Contract Terms
                    </h4>
                    <div className="grid grid-cols-2 gap-2 text-slate-600">
                      <div>
                        <span className="text-slate-400 block text-[10px]">Type:</span>
                        <span className="capitalize">{data.contract_type?.replace(/_/g, " ")}</span>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[10px]">Billing Model:</span>
                        <span className="capitalize">{data.billing_model}</span>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[10px]">Lock-in Period:</span>
                        <span>{data.lock_in_period_days ? `${Math.round(data.lock_in_period_days / 30)} Months` : "None"}</span>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[10px]">Notice Period:</span>
                        <span>{data.notice_period_days ? `${data.notice_period_days} Days` : "None"}</span>
                      </div>
                    </div>
                  </div>

                  {data.remarks && (
                    <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-2">
                      <h4 className="font-semibold text-slate-900 text-xs uppercase tracking-wider flex items-center gap-1.5">
                        <FileCheck className="w-3.5 h-3.5 text-teal-800" />
                        Statutory Covenants & Audit Remarks
                      </h4>
                      <p className="text-xs text-slate-700 whitespace-pre-line leading-relaxed font-mono bg-white p-2.5 rounded-lg border border-slate-200">
                        {data.remarks}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* Tab 2: Charges & Rent Steps */}
              {activeTab === "charges" && (
                <div className="space-y-4">
                  <div className="flex justify-between items-center">
                    <h4 className="font-bold text-slate-900 text-xs uppercase tracking-wider">
                      Contract Charges ({data.charges?.length || 0})
                    </h4>
                  </div>
                  {data.charges?.map((ch: any) => (
                    <div key={ch.id} className="p-3.5 bg-slate-50 rounded-xl border border-slate-200 space-y-2 text-xs">
                      <div className="flex justify-between items-start">
                        <div>
                          <strong className="text-slate-900 capitalize">{ch.component?.replace(/_/g, " ")}</strong>
                          <p className="text-[10px] text-slate-400 capitalize">{ch.calc_basis} • {ch.billing_mode} billing</p>
                        </div>
                        <div className="text-right">
                          <span className="text-sm font-bold text-teal-800">
                            ₹{Number(ch.rate || 0).toLocaleString("en-IN")}
                          </span>
                          <span className="text-[10px] text-slate-400 block">/ {ch.rate_period}</span>
                        </div>
                      </div>

                      {/* Associated Rent Steps / Escalation schedule */}
                      {ch.rent_steps?.length > 0 && (
                        <div className="mt-2 pt-2 border-t border-slate-200">
                          <p className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider mb-1.5 flex items-center gap-1">
                            <TrendingUp className="w-3 h-3 text-teal-600" />
                            Escalation Step-ups ({ch.rent_steps.length})
                          </p>
                          <div className="space-y-1">
                            {ch.rent_steps.map((st: any) => (
                              <div key={st.id} className="flex justify-between text-[11px] bg-white p-1.5 rounded border border-slate-100">
                                <span>Step #{st.step_no}: {st.effective_date}</span>
                                <span className="font-semibold text-slate-800">
                                  ₹{st.rate} ({st.escalation_type} +{st.escalation_value}%)
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Tab 3: Key Dates */}
              {activeTab === "dates" && (() => {
                let meta: any = {};
                if (data?.source_row_id && typeof data.source_row_id === "string" && data.source_row_id.trim().startsWith("{")) {
                  try { meta = JSON.parse(data.source_row_id); } catch {}
                }
                const fitoutDays = Number(meta.fitout_days || 0) || 0;
                const rcdDate = meta.rcd_date || data.commencement_date || data.start_date;
                const fitoutConc = Array.isArray(data?.concessions)
                  ? data.concessions.find((cn: any) => cn.concession_type === "rent_free" || cn.concession_type === "fitout_period")
                  : null;
                const fitoutDisplay = fitoutDays > 0
                  ? `${fitoutDays} Days${fitoutConc?.end_date ? ` (${fitoutConc.start_date} → ${fitoutConc.end_date})` : ""}`
                  : "None (Billing Starts Day 1)";

                return (
                  <div className="space-y-3 text-xs">
                    {[
                      { label: "Lease Start Date (Handover)", date: data.start_date },
                      { label: "Rent-Free Fit-out Moratorium", date: fitoutDisplay },
                      { label: "Rent Commencement Date (RCD)", date: rcdDate },
                      { label: "CAM During Fit-out", date: meta.cam_payable_during_fitout ? "Payable (Billed)" : "Waived (₹0)" },
                      { label: "Lock-in End Date", date: meta.lock_in_end_date || "—" },
                      { label: "Lease Expiry Date", date: data.end_date },
                      { label: "Renewal Notice Date", date: data.renewal_date || "—" },
                    ].map((d, i) => (
                      <div key={i} className="flex justify-between items-center p-3 bg-slate-50 rounded-lg border border-slate-200">
                        <span className="text-slate-600 font-medium">{d.label}</span>
                        <span className="font-mono font-semibold text-slate-900 text-right">{d.date}</span>
                      </div>
                    ))}

                    <div className="pt-2">
                      <button
                        type="button"
                        onClick={() => setAgreementEditorOpen(true)}
                        className="w-full py-2.5 px-3 rounded-xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-300 text-indigo-900 font-bold text-xs transition flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Edit className="w-3.5 h-3.5 text-indigo-700" />
                        <span>Edit Dates / Fit-out / Terms (Requires Admin Approval)</span>
                      </button>
                    </div>
                  </div>
                );
              })()}

              {/* Tab 4: Outstanding & Deposits */}
              {activeTab === "outstanding" && (
                <div className="space-y-4 text-xs">
                  <div className="bg-emerald-50/70 p-4 rounded-xl border border-emerald-200">
                    <p className="text-emerald-800 text-[10px] uppercase font-semibold">Security Deposit Agreed</p>
                    <p className="text-xl font-bold text-emerald-950 mt-1">
                      ₹{Number(data.deposit_amount_inr || 0).toLocaleString("en-IN")}
                    </p>
                    <p className="text-[11px] text-emerald-700 capitalize mt-1">
                      Status: {data.deposit_status || "pending"}
                    </p>
                  </div>
                  <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 text-slate-500">
                    <p className="font-medium text-slate-700">Billing & Payment Invoicing</p>
                    <p className="text-[11px] mt-1">Invoice calculations and collections are tracked in Phase P2 & P3.</p>
                  </div>
                </div>
              )}

              {/* Tab 5: Documents Repository */}
              {activeTab === "documents" && (
                <div className="space-y-3 text-xs">
                  <div className="flex justify-between items-center">
                    <h4 className="font-bold text-slate-900 text-xs uppercase tracking-wider">
                      Contract Documents ({data.documents?.length || 0})
                    </h4>
                  </div>
                  {data.documents?.length === 0 ? (
                    <div className="p-6 text-center text-slate-400 bg-slate-50 rounded-xl border border-dashed border-slate-200">
                      No documents uploaded yet. Contract activation requires an executed lease deed.
                    </div>
                  ) : (
                    data.documents?.map((doc: any) => (
                      <div key={doc.id} className="p-3 bg-white rounded-xl border border-slate-200 flex items-center justify-between shadow-xs">
                        <div className="flex items-center gap-2.5">
                          <FileText className="w-5 h-5 text-slate-400" />
                          <div>
                            <p className="font-semibold text-slate-900">{doc.file_name}</p>
                            <p className="text-[10px] text-slate-400 capitalize">
                              {doc.doc_type?.replace(/_/g, " ")} • v{doc.version} • {doc.status}
                            </p>
                          </div>
                        </div>
                        <button
                          onClick={() => onOpenDocViewer(doc)}
                          className="flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          View
                        </button>
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* Tab 6: Activity & Audit Timeline */}
              {activeTab === "activity" && (
                <div className="space-y-3 text-xs">
                  <h4 className="font-bold text-slate-900 text-xs uppercase tracking-wider flex items-center gap-1.5">
                    <History className="w-3.5 h-3.5 text-slate-500" />
                    Audit Log & Workflow Timeline
                  </h4>
                  <div className="relative pl-6 border-l-2 border-slate-200 space-y-4 my-3">
                    <div className="relative">
                      <div className="absolute -left-[31px] top-1 w-3 h-3 bg-teal-600 rounded-full border-2 border-white" />
                      <p className="font-semibold text-slate-900">Contract Created (Version {data.version})</p>
                      <p className="text-[10px] text-slate-400">{new Date(data.created_at).toLocaleString("en-IN")}</p>
                    </div>
                    {data.remarks && (
                      <div className="relative">
                        <div className="absolute -left-[31px] top-1 w-3 h-3 bg-slate-400 rounded-full border-2 border-white" />
                        <p className="font-semibold text-slate-900">Remarks / Approval Note</p>
                        <p className="text-[11px] text-slate-600 bg-slate-50 p-2 rounded border border-slate-200 mt-1">
                          {data.remarks}
                        </p>
                      </div>
                    )}
                    {data.tasks?.map((t: any) => (
                      <div key={t.id} className="relative">
                        <div className="absolute -left-[31px] top-1 w-3 h-3 bg-amber-500 rounded-full border-2 border-white" />
                        <p className="font-semibold text-slate-900">{t.title}</p>
                        <p className="text-[10px] text-slate-400">Status: {t.status} • Priority: {t.priority}</p>
                        {t.resolution_comment && (
                          <p className="text-[11px] text-slate-600 italic mt-0.5">"{t.resolution_comment}"</p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Approval Modal */}
      {showApproveModal && (
        <div className="fixed inset-0 z-60 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-xl p-6 border border-slate-200 space-y-4">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <CheckCircle className="w-5 h-5 text-emerald-600" />
              Approve Contract {data?.contract_code}
            </h3>
            <p className="text-xs text-slate-500">
              Approving will activate or set status to future based on the commencement date. Please provide an audit comment.
            </p>
            <textarea
              rows={3}
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              placeholder="Approval comment or reference note..."
              className="w-full p-2.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setShowApproveModal(false)}
                className="px-3.5 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                Cancel
              </button>
              <button
                disabled={actionLoading}
                onClick={handleApprove}
                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg shadow-sm"
              >
                Confirm Approval
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rejection Modal */}
      {showRejectModal && (
        <div className="fixed inset-0 z-60 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-xl p-6 border border-slate-200 space-y-4">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Ban className="w-5 h-5 text-rose-600" />
              Reject Contract {data?.contract_code}
            </h3>
            <p className="text-xs text-slate-500">
              Rejecting will revert the contract status back to draft. A clear rejection reason is mandatory.
            </p>
            <textarea
              rows={3}
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              placeholder="Reason for rejection (mandatory)..."
              className="w-full p-2.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setShowRejectModal(false)}
                className="px-3.5 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                Cancel
              </button>
              <button
                disabled={actionLoading || !commentText.trim()}
                onClick={handleReject}
                className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg shadow-sm disabled:opacity-50"
              >
                Confirm Rejection
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Serve Notice Modal (Screen S-22 / §4.13) */}
      {showNoticeModal && (
        <div className="fixed inset-0 z-60 flex items-center justify-center bg-slate-900/60 backdrop-blur-2xs p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-xl p-6 border border-slate-200 space-y-4">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Bell className="w-5 h-5 text-amber-600" />
              Serve Notice — {data?.contract_code}
            </h3>
            <p className="text-xs text-slate-500">
              Serving notice will transition the contract to &apos;Notice Served&apos; status and update the vacate timeline.
            </p>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Notice Date</label>
                <input
                  type="date"
                  value={noticeForm.notice_date}
                  onChange={(e) => setNoticeForm({ ...noticeForm, notice_date: e.target.value })}
                  className="w-full p-2 border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Proposed Vacate Date</label>
                <input
                  type="date"
                  value={noticeForm.vacate_date}
                  onChange={(e) => setNoticeForm({ ...noticeForm, vacate_date: e.target.value })}
                  className="w-full p-2 border border-slate-300 rounded-lg text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Initiated By</label>
                <select
                  value={noticeForm.initiated_by}
                  onChange={(e) => setNoticeForm({ ...noticeForm, initiated_by: e.target.value })}
                  className="w-full p-2 border border-slate-300 rounded-lg text-xs capitalize"
                >
                  <option value="tenant">Tenant</option>
                  <option value="landlord">Landlord / Owner</option>
                </select>
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Notice Reason</label>
                <select
                  value={noticeForm.notice_reason}
                  onChange={(e) => setNoticeForm({ ...noticeForm, notice_reason: e.target.value })}
                  className="w-full p-2 border border-slate-300 rounded-lg text-xs"
                >
                  <option value="lease_expiry">Lease Expiry</option>
                  <option value="early_relocation">Early Relocation</option>
                  <option value="commercial_default">Commercial Default</option>
                  <option value="mutual_surrender">Mutual Surrender</option>
                </select>
              </div>
            </div>

            <div>
              <label className="font-semibold text-slate-700 block mb-1 text-xs">Notice Remarks / Handover Notes</label>
              <textarea
                rows={2}
                value={noticeForm.remarks}
                onChange={(e) => setNoticeForm({ ...noticeForm, remarks: e.target.value })}
                placeholder="Optional notes or joint inspection scheduling..."
                className="w-full p-2.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setShowNoticeModal(false)}
                className="px-3.5 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                Cancel
              </button>
              <button
                disabled={actionLoading}
                onClick={handleServeNotice}
                className="px-4 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg shadow-sm"
              >
                Confirm Notice Served
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Surrender / Terminate Modal (Screen S-22 / §4.13) */}
      {showTerminateModal && (
        <div className="fixed inset-0 z-60 flex items-center justify-center bg-slate-900/60 backdrop-blur-2xs p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-xl p-6 border border-slate-200 space-y-4">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <LogOut className="w-5 h-5 text-rose-600" />
              Surrender & Terminate Space
            </h3>
            <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800">
              <strong>Warning:</strong> Terminating will mark the contract as &apos;Terminated&apos; and release the demised space ({data?.space?.space_name || "Space"}) back to <strong>Vacant</strong> status.
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Termination Date</label>
                <input
                  type="date"
                  value={terminateForm.termination_date}
                  onChange={(e) => setTerminateForm({ ...terminateForm, termination_date: e.target.value })}
                  className="w-full p-2 border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Dilapidations / Fitout Repair (₹)</label>
                <input
                  type="number"
                  value={terminateForm.dilapidations_amount}
                  onChange={(e) => setTerminateForm({ ...terminateForm, dilapidations_amount: e.target.value })}
                  className="w-full p-2 border border-slate-300 rounded-lg text-xs"
                />
              </div>
            </div>

            <div>
              <label className="font-semibold text-slate-700 block mb-1 text-xs">Termination Reason</label>
              <select
                value={terminateForm.reason}
                onChange={(e) => setTerminateForm({ ...terminateForm, reason: e.target.value })}
                className="w-full p-2 border border-slate-300 rounded-lg text-xs"
              >
                <option value="early_surrender">Early Handover / Mutual Surrender</option>
                <option value="contract_completion">Normal Lease Completion</option>
                <option value="default_forfeiture">Default Eviction / Forfeiture</option>
              </select>
            </div>

            <div>
              <label className="font-semibold text-slate-700 block mb-1 text-xs">Security Deposit Settlement Notes</label>
              <textarea
                rows={2}
                value={terminateForm.deposit_adjustment_notes}
                onChange={(e) => setTerminateForm({ ...terminateForm, deposit_adjustment_notes: e.target.value })}
                placeholder="e.g. ₹50,000 adjusted for electricity dues, remaining ₹4,50,000 refunded via RTGS..."
                className="w-full p-2.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-500"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setShowTerminateModal(false)}
                className="px-3.5 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                Cancel
              </button>
              <button
                disabled={actionLoading}
                onClick={handleTerminate}
                className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg shadow-sm"
              >
                Confirm Termination & Release Space
              </button>
            </div>
          </div>
        </div>
      )}

      {agreementEditorOpen && (
        <AgreementEditorModal
          contractId={data?.id || contractId}
          contractCode={data?.contract_code}
          tenantName={data?.occupant?.occupant_name || data?.occupant?.trade_name}
          propertyName={data?.property?.property_name || data?.property_name}
          isOpen={agreementEditorOpen}
          onClose={() => setAgreementEditorOpen(false)}
          onSuccess={() => {
            if (contractId) fetchContractDetail(contractId);
            if (typeof onRefresh === "function") onRefresh();
          }}
          isAdmin={isClientSuperAdminSync()}
        />
      )}
    </>
  );
}
