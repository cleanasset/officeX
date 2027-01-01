"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import {
  ShieldCheck,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Clock,
  ArrowRight,
  FileText,
  Building2,
  Calendar,
  Layers,
  Search,
  Filter,
  RefreshCw,
  Eye,
  Check,
  X,
  FileSpreadsheet,
  TrendingUp,
  User,
  ArrowLeft,
  Receipt,
  Download,
  AlertCircle,
  HelpCircle,
  CheckCheck
} from "lucide-react";
import Topbar from "@/components/Topbar";
import Sidebar from "@/components/Sidebar";
import MobileBottomNav from "@/components/MobileBottomNav";
import { getClientAuthHeaders } from "@/lib/auth-storage";

interface SubmittedContract {
  id: string;
  type: string;
  contractCode: string;
  occupantName: string;
  spaceName: string;
  propertyName: string;
  monthlyRent: string;
  financialImpact: string;
  submittedBy: string;
  makerRole: string;
  submittedDate: string;
  dueDate: string;
  priority: "High" | "Medium" | "Low";
  targetStatus: "active" | "future";
  startDate: string;
  endDate: string;
  escalationTerms: string;
  depositAmount: string;
  isMaker: boolean;
}

interface SubmittedInvoice {
  id: string;
  invoice_number: string;
  invoice_date: string;
  due_date: string;
  occupant_name: string;
  property_name: string;
  space_name?: string;
  contract_code?: string;
  subtotal: number;
  gst_amount: number;
  gross_total: number;
  submitted_by?: string;
  status: string;
  lines?: any[];
}

interface PaymentDispute {
  id: string;
  dispute_code: string;
  invoice_id: string;
  dispute_type: string;
  dispute_reason: string;
  occupant_response?: string;
  dispute_status: string;
  created_at: string;
}

export default function ApprovalsInboxPage() {
  // Top Level Domain Tabs (§S-06 Spec)
  // Tab 1: Contract Approvals | Tab 2: Invoice Approvals (NEW) | Tab 3: Payment Disputes
  const [domainTab, setDomainTab] = useState<"contracts" | "invoices" | "disputes">("contracts");

  // Global Alert Message
  const [alertMessage, setAlertMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // -------------------------------------------------------------------------
  // TAB 1: CONTRACT APPROVALS STATE
  // -------------------------------------------------------------------------
  const [contractSubTab, setContractSubTab] = useState<"pending" | "approved" | "rejected">("pending");
  const [typeFilter, setTypeFilter] = useState("all");
  const [contractSearch, setContractSearch] = useState("");
  const [contractLoading, setContractLoading] = useState(false);

  const [selectedContract, setSelectedContract] = useState<SubmittedContract | null>(null);
  const [isApproveOpen, setIsApproveOpen] = useState(false);
  const [isRejectOpen, setIsRejectOpen] = useState(false);
  const [isCompareOpen, setIsCompareOpen] = useState(false);
  const [approvalComment, setApprovalComment] = useState("");
  const [rejectionReason, setRejectionReason] = useState("");
  const [isSubmittingContract, setIsSubmittingContract] = useState(false);

  const [contracts, setContracts] = useState<SubmittedContract[]>([]);
  const [selectedContractIds, setSelectedContractIds] = useState<string[]>([]);
  const [isBulkApprovingContracts, setIsBulkApprovingContracts] = useState(false);
  const [historyItems, setHistoryItems] = useState<any[]>([]);

  // -------------------------------------------------------------------------
  // TAB 2: INVOICE APPROVALS STATE (§S-06 TAB 2 NEW)
  // -------------------------------------------------------------------------
  const [invoices, setInvoices] = useState<SubmittedInvoice[]>([]);
  const [invoiceLoading, setInvoiceLoading] = useState(false);
  const [invoiceSearch, setInvoiceSearch] = useState("");
  const [propertyFilter, setPropertyFilter] = useState("all");
  const [dateFromFilter, setDateFromFilter] = useState("");
  const [dateToFilter, setDateToFilter] = useState("");
  const [minAmountFilter, setMinAmountFilter] = useState("");
  const [maxAmountFilter, setMaxAmountFilter] = useState("");

  const [selectedInvoice, setSelectedInvoice] = useState<SubmittedInvoice | null>(null);
  const [isInvoiceApproveOpen, setIsInvoiceApproveOpen] = useState(false);
  const [isInvoiceRejectOpen, setIsInvoiceRejectOpen] = useState(false);
  const [invoiceApprovalComment, setInvoiceApprovalComment] = useState("");
  const [invoiceRejectionReason, setInvoiceRejectionReason] = useState("");
  const [isSubmittingInvoice, setIsSubmittingInvoice] = useState(false);
  const [selectedInvoiceLines, setSelectedInvoiceLines] = useState<any[]>([]);

  // -------------------------------------------------------------------------
  // TAB 3: PAYMENT DISPUTES STATE
  // -------------------------------------------------------------------------
  const [disputes, setDisputes] = useState<PaymentDispute[]>([]);
  const [disputeLoading, setDisputeLoading] = useState(false);
  const [disputeSearch, setDisputeSearch] = useState("");

  // Initial Data Fetching
  useEffect(() => {
    fetchSubmittedContracts();
    fetchDraftInvoices();
    fetchDisputes();
  }, []);

  const fetchSubmittedContracts = async () => {
    try {
      setContractLoading(true);
      const res = await fetch("/api/contracts?approval_status=submitted&limit=500", {
        headers: getClientAuthHeaders(),
      });
      if (res.ok) {
        const json = await res.json();
        if (json.data && json.data.length > 0) {
          const apiItems: SubmittedContract[] = json.data.map((row: any) => {
            const rentAmt = Number(row.monthly_base_rent || row.contract?.contract_rent_inr || row.base_rent_rate || 0);
            const depAmt = Number(row.contract?.security_deposit_inr || row.contract?.deposit_amount_inr || 0);
            return {
              id: row.contract.id,
              type: row.contract?.source_row_id?.includes('"imported_via":"bulk_import"') ? "Imported Contract" : "New Contract",
              contractCode: row.contract.contract_code,
              occupantName: row.occupant_name || "Commercial Tenant",
              spaceName: row.space_name || "Designated Floor",
              propertyName: row.property_name || "Portfolio Asset",
              monthlyRent: `₹${Math.round(rentAmt).toLocaleString("en-IN")}`,
              financialImpact: `₹${Math.round(rentAmt).toLocaleString("en-IN")} / month`,
              submittedBy:
                row.created_by_name ||
                row.created_by_email ||
                (row.contract.created_by ? `User ${row.contract.created_by.slice(0, 6)}` : "Operations Team"),
              makerRole: row.contract?.source_row_id?.includes('"imported_via":"bulk_import"') ? "Bulk Import Maker" : "Property Manager",
              submittedDate: new Date(row.contract.created_at || Date.now()).toLocaleDateString("en-GB"),
              dueDate: "Pending Review",
              priority: "High",
              targetStatus: row.contract.start_date > new Date().toISOString().split("T")[0] ? "future" : "active",
              startDate: row.contract.start_date || "",
              endDate: row.contract.end_date || "",
              escalationTerms: row.escalation_value ? `+${row.escalation_value}%` : "Fixed",
              depositAmount: `₹${Math.round(depAmt).toLocaleString("en-IN")}`,
              isMaker: false,
            };
          });
          setContracts(apiItems);
        } else {
          setContracts([]);
        }
      }
    } catch (e) {
      setContracts([]);
    } finally {
      setContractLoading(false);
    }
  };

  const fetchDraftInvoices = async () => {
    try {
      setInvoiceLoading(true);
      const res = await fetch("/api/invoices?status=draft&limit=200", {
        headers: getClientAuthHeaders(),
      });
      if (res.ok) {
        const json = await res.json();
        if (json.invoices && json.invoices.length > 0) {
          const mapped = json.invoices.map((inv: any) => ({
            id: inv.id,
            invoice_number: inv.invoice_number,
            invoice_date: inv.invoice_date,
            due_date: inv.due_date,
            occupant_name: inv.occupant_name || "Commercial Occupant",
            property_name: inv.property_name || "Portfolio Asset",
            space_name: inv.space_name || inv.space_code,
            contract_code: inv.contract_code,
            subtotal: parseFloat(inv.subtotal || inv.base_rent || "0"),
            gst_amount: parseFloat(inv.gst_amount || "0"),
            gross_total: parseFloat(inv.gross_total || inv.net_payable || "0"),
            submitted_by: "Automated Billing Engine",
            status: inv.status || "draft",
          }));
          setInvoices(mapped);
        } else {
          setInvoices([]);
        }
      }
    } catch (e) {
      console.error("Failed to load draft invoices", e);
      setInvoices([]);
    } finally {
      setInvoiceLoading(false);
    }
  };

  const fetchDisputes = async () => {
    try {
      setDisputeLoading(true);
      const res = await fetch("/api/collections/dispute", {
        headers: getClientAuthHeaders(),
      });
      if (res.ok) {
        const json = await res.json();
        if (json.data && json.data.length > 0) {
          setDisputes(json.data);
        } else {
          setDisputes([]);
        }
      }
    } catch (e) {
      console.error("Failed to load disputes", e);
      setDisputes([]);
    } finally {
      setDisputeLoading(false);
    }
  };

  // -------------------------------------------------------------------------
  // CONTRACT APPROVAL / REJECT ACTIONS
  // -------------------------------------------------------------------------
  const handleContractApproveConfirm = async () => {
    if (!selectedContract) return;
    setIsSubmittingContract(true);
    setAlertMessage(null);

    try {
      const res = await fetch(`/api/contracts/${selectedContract.id}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({ comment: approvalComment || "Approved by Checker" }),
      });

      const data = await res.json();

      if (!res.ok) {
        setAlertMessage({
          type: "error",
          text: data.error || data.message || "Approval failed (maker-checker separation rule).",
        });
        setIsSubmittingContract(false);
        return;
      }

      setAlertMessage({
        type: "success",
        text: `Contract ${selectedContract.contractCode} approved successfully! Confirmation email dispatched to submitter.`,
      });

      setContracts((prev) => prev.filter((c) => c.id !== selectedContract.id));
      setHistoryItems((prev) => [
        {
          id: `HIST-${Date.now()}`,
          code: selectedContract.contractCode,
          occupant: selectedContract.occupantName,
          action: "Approved",
          date: "Today",
          approver: "You (Authorized Approver)",
          impact: selectedContract.financialImpact,
        },
        ...prev,
      ]);

      setIsApproveOpen(false);
      setSelectedContract(null);
      setApprovalComment("");
    } catch (err: any) {
      setAlertMessage({
        type: "error",
        text: "Network issue while approving contract. Please retry.",
      });
    } finally {
      setIsSubmittingContract(false);
    }
  };

  const handleContractRejectConfirm = async () => {
    if (!selectedContract) return;
    if (!rejectionReason.trim()) {
      setAlertMessage({ type: "error", text: "A rejection reason is mandatory." });
      return;
    }

    setIsSubmittingContract(true);
    setAlertMessage(null);

    try {
      const res = await fetch(`/api/contracts/${selectedContract.id}/reject`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({ reason: rejectionReason }),
      });

      const data = await res.json();

      if (!res.ok) {
        setAlertMessage({
          type: "error",
          text: data.error || data.message || "Failed to reject contract.",
        });
        setIsSubmittingContract(false);
        return;
      }

      setAlertMessage({
        type: "success",
        text: `Contract ${selectedContract.contractCode} rejected and reverted to draft. Rejection notification sent to maker.`,
      });

      setContracts((prev) => prev.filter((c) => c.id !== selectedContract.id));
      setHistoryItems((prev) => [
        {
          id: `HIST-${Date.now()}`,
          code: selectedContract.contractCode,
          occupant: selectedContract.occupantName,
          action: "Rejected",
          date: "Today",
          approver: "You (Authorized Approver)",
          reason: rejectionReason,
          impact: "Returned to draft",
        },
        ...prev,
      ]);

      setIsRejectOpen(false);
      setSelectedContract(null);
      setRejectionReason("");
    } catch (err: any) {
      setAlertMessage({
        type: "error",
        text: "Network issue while rejecting contract.",
      });
    } finally {
      setIsSubmittingContract(false);
    }
  };

  // -------------------------------------------------------------------------
  // INVOICE APPROVAL WORKFLOW ACTIONS (§S-06 Tab 2)
  // -------------------------------------------------------------------------
  const openInvoiceApproveModal = async (inv: SubmittedInvoice) => {
    setSelectedInvoice(inv);
    setInvoiceApprovalComment("");
    setIsInvoiceApproveOpen(true);

    // Try fetching full lines from API
    try {
      const res = await fetch(`/api/invoices/${inv.id}`, { headers: getClientAuthHeaders() });
      if (res.ok) {
        const json = await res.json();
        const lines = json?.invoice?.line_items || json?.data?.lines;
        if (Array.isArray(lines) && lines.length > 0) {
          setSelectedInvoiceLines(lines);
          return;
        }
      }
    } catch (e) {
      // leave empty lines instead of fabricating
    }

    setSelectedInvoiceLines(inv.lines || []);
  };

  const handleInvoiceApproveConfirm = async () => {
    if (!selectedInvoice) return;
    setIsSubmittingInvoice(true);
    setAlertMessage(null);

    try {
      const res = await fetch(`/api/invoices/${selectedInvoice.id}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({ approval_comment: invoiceApprovalComment || "Approved by Checker" }),
      });

      const data = await res.json();

      if (!res.ok) {
        setAlertMessage({
          type: "error",
          text: data.error || "Approval failed for invoice.",
        });
        setIsSubmittingInvoice(false);
        return;
      }

      if (res.status === 202 || data.awaiting_second_approver) {
        setAlertMessage({
          type: "success",
          text:
            data.message ||
            `First approval (1/2) recorded for ${selectedInvoice.invoice_number}. A second distinct approver is required before issuing.`,
        });
        setIsInvoiceApproveOpen(false);
        setSelectedInvoice(null);
        setInvoiceApprovalComment("");
        return;
      }

      setAlertMessage({
        type: "success",
        text: `Invoice ${selectedInvoice.invoice_number} approved and issued! Tax invoice dispatched to occupant.`,
      });

      // Remove from pending invoice list
      setInvoices((prev) => prev.filter((i) => i.id !== selectedInvoice.id));
      setIsInvoiceApproveOpen(false);
      setSelectedInvoice(null);
      setInvoiceApprovalComment("");
    } catch (err: any) {
      setAlertMessage({
        type: "error",
        text: err?.message || `Network error while approving invoice ${selectedInvoice.invoice_number}. Please try again.`,
      });
    } finally {
      setIsSubmittingInvoice(false);
    }
  };

  const handleInvoiceRejectConfirm = async () => {
    if (!selectedInvoice) return;
    if (!invoiceRejectionReason.trim()) {
      setAlertMessage({ type: "error", text: "Reason for rejection is required." });
      return;
    }

    setIsSubmittingInvoice(true);
    setAlertMessage(null);

    try {
      const res = await fetch(`/api/invoices/${selectedInvoice.id}/reject`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({ reason: invoiceRejectionReason }),
      });

      const data = await res.json();

      if (!res.ok) {
        setAlertMessage({
          type: "error",
          text: data.error || "Failed to reject invoice.",
        });
        setIsSubmittingInvoice(false);
        return;
      }

      setAlertMessage({
        type: "success",
        text: `Invoice ${selectedInvoice.invoice_number} rejected. Rejection reason recorded and email sent.`,
      });

      setInvoices((prev) => prev.filter((i) => i.id !== selectedInvoice.id));
      setIsInvoiceRejectOpen(false);
      setSelectedInvoice(null);
      setInvoiceRejectionReason("");
    } catch (err: any) {
      setAlertMessage({
        type: "error",
        text: err?.message || `Network error while rejecting invoice ${selectedInvoice.invoice_number}. Please try again.`,
      });
    } finally {
      setIsSubmittingInvoice(false);
    }
  };

  const handleApproveAllInvoices = async () => {
    if (!invoices.length) return;
    if (!confirm(`Are you sure you want to approve all ${invoices.length} pending draft invoices?`)) return;

    setIsSubmittingInvoice(true);
    let successCount = 0;
    let awaitingSecondCount = 0;
    const removedIds = new Set<string>();

    for (const inv of invoices) {
      try {
        const res = await fetch(`/api/invoices/${inv.id}/approve`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
          body: JSON.stringify({ approval_comment: "Batch approved via Approvals Inbox" }),
        });
        if (res.ok) {
          const data = await res.json().catch(() => ({}));
          if (res.status === 202 || data.awaiting_second_approver) {
            awaitingSecondCount++;
          } else {
            successCount++;
            removedIds.add(inv.id);
          }
        }
      } catch {
        // leave in queue
      }
    }

    const failedCount = invoices.length - successCount - awaitingSecondCount;
    setInvoices((prev) => prev.filter((i) => !removedIds.has(i.id)));
    setAlertMessage({
      type: failedCount === 0 ? "success" : "error",
      text: `Batch action complete: ${successCount} issued, ${awaitingSecondCount} awaiting second approver (> ₹10L), ${failedCount} failed/blocked.`,
    });
    setIsSubmittingInvoice(false);
  };

  const handleBulkApproveContracts = async () => {
    if (selectedContractIds.length === 0) return;
    if (!confirm(`Approve ${selectedContractIds.length} selected contract(s)? Maker-checker rules will be enforced per contract.`)) return;

    setIsBulkApprovingContracts(true);
    setAlertMessage(null);
    try {
      const res = await fetch("/api/contracts/bulk-approve", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          contract_ids: selectedContractIds,
          comment: "Bulk approved via Approvals Inbox",
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setAlertMessage({
          type: "error",
          text: data.error || data.message || "Bulk approval failed.",
        });
        return;
      }

      const approvedIds: string[] = Array.isArray(data.approvedIds) ? data.approvedIds : [];
      const approvedSet = new Set(approvedIds);
      const failedCount = Array.isArray(data.failed) ? data.failed.length : 0;

      if (approvedIds.length > 0) {
        const newlyApproved = contracts.filter((c) => approvedSet.has(c.id));
        setContracts((prev) => prev.filter((c) => !approvedSet.has(c.id)));
        setSelectedContractIds((prev) => prev.filter((id) => !approvedSet.has(id)));
        setHistoryItems((prev) => [
          ...newlyApproved.map((c) => ({
            id: `HIST-${Date.now()}-${c.id.slice(0, 6)}`,
            code: c.contractCode,
            occupant: c.occupantName,
            action: "Approved",
            date: "Today",
            approver: "You (Bulk Approval)",
            impact: c.financialImpact,
          })),
          ...prev,
        ]);
      }

      const firstErr = Array.isArray(data.failed) && data.failed[0]?.error ? ` (${data.failed[0].error})` : "";
      setAlertMessage({
        type: failedCount === 0 ? "success" : approvedIds.length > 0 ? "success" : "error",
        text: `Bulk approve complete: ${data.approvedCount || approvedIds.length} approved${failedCount > 0 ? `, ${failedCount} skipped/blocked${firstErr}` : ""}.`,
      });
    } catch (err: any) {
      setAlertMessage({
        type: "error",
        text: err?.message || "Network error during bulk approval.",
      });
    } finally {
      setIsBulkApprovingContracts(false);
    }
  };

  // -------------------------------------------------------------------------
  // FILTERING LOGIC
  // -------------------------------------------------------------------------
  const filteredContracts = contracts.filter((c) => {
    if (typeFilter !== "all" && !c.type.toLowerCase().includes(typeFilter.toLowerCase())) {
      return false;
    }
    if (contractSearch.trim()) {
      const q = contractSearch.toLowerCase();
      return (
        c.contractCode.toLowerCase().includes(q) ||
        c.occupantName.toLowerCase().includes(q) ||
        c.submittedBy.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const filteredInvoices = invoices.filter((inv) => {
    if (invoiceSearch.trim()) {
      const q = invoiceSearch.toLowerCase();
      const match =
        inv.invoice_number.toLowerCase().includes(q) ||
        inv.occupant_name.toLowerCase().includes(q) ||
        (inv.contract_code && inv.contract_code.toLowerCase().includes(q));
      if (!match) return false;
    }
    if (propertyFilter !== "all" && inv.property_name !== propertyFilter) {
      return false;
    }
    if (dateFromFilter && inv.invoice_date < dateFromFilter) {
      return false;
    }
    if (dateToFilter && inv.invoice_date > dateToFilter) {
      return false;
    }
    if (minAmountFilter && inv.gross_total < parseFloat(minAmountFilter)) {
      return false;
    }
    if (maxAmountFilter && inv.gross_total > parseFloat(maxAmountFilter)) {
      return false;
    }
    return true;
  });

  const filteredDisputes = disputes.filter((disp) => {
    if (disputeSearch.trim()) {
      const q = disputeSearch.toLowerCase();
      return (
        disp.dispute_code.toLowerCase().includes(q) ||
        disp.invoice_id.toLowerCase().includes(q) ||
        disp.dispute_reason.toLowerCase().includes(q)
      );
    }
    return true;
  });

  // Unique properties for filter dropdown
  const uniqueProperties = Array.from(new Set(invoices.map((i) => i.property_name).filter(Boolean)));

  return (
    <div className="flex min-h-screen bg-slate-50 w-full max-w-full overflow-x-hidden font-sans text-slate-900">
      <Sidebar />
      <div className="flex-1 min-w-0 pl-0 md:pl-[260px] flex flex-col max-w-full overflow-x-hidden">
        <Topbar />

        <main className="flex-1 mt-[60px] max-w-7xl w-full mx-auto p-4 sm:p-6 lg:p-8 space-y-6 pb-24 md:pb-8">
          {/* Breadcrumb & Navigation Back */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs text-slate-500 font-medium">
              <Link href="/dashboard" className="hover:text-slate-900">
                Dashboard
              </Link>
              <span>/</span>
              <span className="text-slate-900 font-bold">Approvals Inbox</span>
            </div>

            <div className="flex items-center gap-3">
              <Link
                href="/properties/rent-roll?tab=rentroll"
                className="text-xs font-bold text-[#0F8B7D] hover:underline flex items-center gap-1"
              >
                <ArrowLeft size={13} />
                <span>Rent Roll Register</span>
              </Link>
              <span className="text-slate-300">|</span>
              <Link
                href="/dashboard/owner"
                className="text-xs font-bold text-slate-600 hover:text-slate-900 flex items-center gap-1"
              >
                <span>Owner Dashboard</span>
                <ArrowRight size={13} />
              </Link>
            </div>
          </div>

          {/* Header */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-200">
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-teal-100 text-teal-800 border border-teal-200 uppercase tracking-wider">
                  Maker-Checker Governance
                </span>
                <span className="text-xs text-slate-500 font-medium">
                  Unified Sign-Off Desk
                </span>
              </div>
            <h1 className="text-2xl font-black text-slate-900 tracking-tight mt-1 flex items-center gap-2">
              <ShieldCheck size={24} className="text-[#0F8B7D]" />
              <span>Approvals Inbox</span>
            </h1>
            <p className="text-xs text-slate-500">
              Review and authorize submitted commercial contracts, monthly billing invoices, and tenant payment disputes with maker-checker governance.
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={() => {
                fetchSubmittedContracts();
                fetchDraftInvoices();
                fetchDisputes();
              }}
              className="p-2 rounded-xl bg-white border border-slate-200 text-slate-600 hover:text-slate-900 shadow-2xs transition-colors"
              title="Refresh Queue"
            >
              <RefreshCw size={15} className={contractLoading || invoiceLoading ? "animate-spin text-[#0F8B7D]" : ""} />
            </button>
            <div className="px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-bold shadow-2xs flex items-center gap-2">
              <span>Awaiting Approval:</span>
              <span className="w-5 h-5 rounded-full bg-[#0F8B7D] text-white flex items-center justify-center text-[11px] font-bold">
                {contracts.length + invoices.length + disputes.filter((d) => d.dispute_status === "open").length}
              </span>
            </div>
          </div>
        </div>

        {/* Global Feedback Banner */}
        {alertMessage && (
          <div
            className={`p-4 rounded-2xl border text-xs font-semibold flex items-center gap-2.5 animate-fadeIn ${
              alertMessage.type === "success"
                ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                : "bg-rose-50 border-rose-200 text-rose-800"
            }`}
          >
            {alertMessage.type === "success" ? (
              <CheckCircle2 size={18} className="text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle size={18} className="text-rose-600 shrink-0" />
            )}
            <span className="flex-1">{alertMessage.text}</span>
            <button onClick={() => setAlertMessage(null)} className="text-slate-400 hover:text-slate-700">
              <X size={14} />
            </button>
          </div>
        )}

        {/* THREE PRIMARY DOMAIN TABS (§S-06 SPEC) */}
        <div className="flex border-b border-slate-200">
          <button
            onClick={() => setDomainTab("contracts")}
            className={`px-5 py-3 text-xs font-bold border-b-2 transition-all flex items-center gap-2 cursor-pointer ${
              domainTab === "contracts"
                ? "border-[#0F8B7D] text-[#0F8B7D] bg-teal-50/40"
                : "border-transparent text-slate-500 hover:text-slate-900 hover:border-slate-300"
            }`}
          >
            <FileText size={16} />
            <span>Tab 1: Contract Approvals</span>
            <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-slate-200 text-slate-700 font-bold">
              {contracts.length}
            </span>
          </button>

          <button
            onClick={() => setDomainTab("invoices")}
            className={`px-5 py-3 text-xs font-bold border-b-2 transition-all flex items-center gap-2 cursor-pointer ${
              domainTab === "invoices"
                ? "border-[#0F8B7D] text-[#0F8B7D] bg-teal-50/40"
                : "border-transparent text-slate-500 hover:text-slate-900 hover:border-slate-300"
            }`}
          >
            <Receipt size={16} />
            <span>Tab 2: Invoice Approvals (NEW)</span>
            <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-amber-200 text-amber-900 font-bold">
              {invoices.length}
            </span>
          </button>

          <button
            onClick={() => setDomainTab("disputes")}
            className={`px-5 py-3 text-xs font-bold border-b-2 transition-all flex items-center gap-2 cursor-pointer ${
              domainTab === "disputes"
                ? "border-[#0F8B7D] text-[#0F8B7D] bg-teal-50/40"
                : "border-transparent text-slate-500 hover:text-slate-900 hover:border-slate-300"
            }`}
          >
            <AlertCircle size={16} />
            <span>Tab 3: Payment Disputes</span>
            <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-rose-200 text-rose-900 font-bold">
              {disputes.length}
            </span>
          </button>
        </div>

        {/* ========================================================================= */}
        {/* DOMAIN TAB 1: CONTRACT APPROVALS */}
        {/* ========================================================================= */}
        {domainTab === "contracts" && (
          <div className="space-y-4">
            {/* Sub-Tabs & Filters */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3 rounded-2xl border border-slate-200 shadow-2xs">
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => setContractSubTab("pending")}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    contractSubTab === "pending"
                      ? "bg-[#0F8B7D] text-white shadow-2xs"
                      : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
                  }`}
                >
                  Pending ({contracts.length})
                </button>
                <button
                  onClick={() => setContractSubTab("approved")}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    contractSubTab === "approved"
                      ? "bg-[#0F8B7D] text-white shadow-2xs"
                      : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
                  }`}
                >
                  Approved by Me (30d)
                </button>
                <button
                  onClick={() => setContractSubTab("rejected")}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    contractSubTab === "rejected"
                      ? "bg-[#0F8B7D] text-white shadow-2xs"
                      : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
                  }`}
                >
                  Rejected (30d)
                </button>
              </div>

              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search size={14} className="absolute left-2.5 top-2.5 text-slate-400" />
                  <input
                    type="text"
                    value={contractSearch}
                    onChange={(e) => setContractSearch(e.target.value)}
                    placeholder="Search code, occupant..."
                    className="pl-8 pr-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-[#0F8B7D]"
                  />
                </div>

                <select
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value)}
                  className="text-xs font-semibold px-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-slate-700 focus:outline-none"
                >
                  <option value="all">All Types</option>
                  <option value="new contract">New Contract</option>
                  <option value="financial change">Financial Change</option>
                  <option value="escalation">Escalation Apply</option>
                  <option value="billing run">Billing Run</option>
                </select>

                {contractSubTab === "pending" && selectedContractIds.length > 0 && (
                  <button
                    onClick={handleBulkApproveContracts}
                    disabled={isBulkApprovingContracts}
                    className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold shadow-2xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <CheckCheck size={14} />
                    <span>
                      {isBulkApprovingContracts
                        ? "Approving..."
                        : `Approve Selected (${selectedContractIds.length})`}
                    </span>
                  </button>
                )}
              </div>
            </div>

            {/* Pending Contracts Table */}
            {contractSubTab === "pending" && (
              <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                        <th className="py-3 px-3 font-semibold w-9">
                          <input
                            type="checkbox"
                            aria-label="Select all filtered contracts"
                            checked={
                              filteredContracts.length > 0 &&
                              filteredContracts.every((c) => selectedContractIds.includes(c.id))
                            }
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedContractIds(filteredContracts.map((c) => c.id));
                              } else {
                                const visibleSet = new Set(filteredContracts.map((c) => c.id));
                                setSelectedContractIds((prev) => prev.filter((id) => !visibleSet.has(id)));
                              }
                            }}
                            className="rounded border-slate-300 text-[#0F8B7D] focus:ring-[#0F8B7D]"
                          />
                        </th>
                        <th className="py-3 px-3.5 font-semibold">Priority</th>
                        <th className="py-3 px-3.5 font-semibold">Approval Type</th>
                        <th className="py-3 px-3.5 font-semibold">Record Code</th>
                        <th className="py-3 px-3.5 font-semibold">Occupant & Property</th>
                        <th className="py-3 px-3.5 font-semibold">Submitted By</th>
                        <th className="py-3 px-3.5 font-semibold">Financial Impact</th>
                        <th className="py-3 px-3.5 font-semibold">Due Date</th>
                        <th className="py-3 px-3.5 font-semibold text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredContracts.map((item) => (
                        <tr key={item.id} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-3.5 px-3">
                            <input
                              type="checkbox"
                              aria-label={`Select contract ${item.contractCode}`}
                              checked={selectedContractIds.includes(item.id)}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setSelectedContractIds((prev) =>
                                    prev.includes(item.id) ? prev : [...prev, item.id]
                                  );
                                } else {
                                  setSelectedContractIds((prev) => prev.filter((id) => id !== item.id));
                                }
                              }}
                              className="rounded border-slate-300 text-[#0F8B7D] focus:ring-[#0F8B7D]"
                            />
                          </td>
                          <td className="py-3.5 px-3.5">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                item.priority === "High"
                                  ? "bg-rose-100 text-rose-800 border border-rose-200"
                                  : "bg-amber-100 text-amber-800 border border-amber-200"
                              }`}
                            >
                              {item.priority}
                            </span>
                          </td>
                          <td className="py-3.5 px-3.5">
                            <span className="font-semibold text-slate-700 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                              {item.type}
                            </span>
                          </td>
                          <td className="py-3.5 px-3.5">
                            <div className="font-mono font-bold text-slate-900">{item.contractCode}</div>
                            <span className="text-[10px] text-slate-400">Target: {item.targetStatus}</span>
                          </td>
                          <td className="py-3.5 px-3.5">
                            <div className="font-bold text-slate-900">{item.occupantName}</div>
                            <span className="text-[11px] text-slate-500">{item.propertyName} · {item.spaceName}</span>
                          </td>
                          <td className="py-3.5 px-3.5">
                            <div className="font-medium text-slate-800">{item.submittedBy}</div>
                            <span className="text-[10px] text-slate-400">{item.makerRole} on {item.submittedDate}</span>
                          </td>
                          <td className="py-3.5 px-3.5">
                            <div className="font-mono font-bold text-emerald-700">{item.financialImpact}</div>
                            <span className="text-[10px] text-slate-400">Rent: {item.monthlyRent}</span>
                          </td>
                          <td className="py-3.5 px-3.5 font-semibold text-slate-700">
                            {item.dueDate}
                          </td>
                          <td className="py-3.5 px-3.5 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                onClick={() => {
                                  setSelectedContract(item);
                                  setIsCompareOpen(true);
                                }}
                                className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold transition-colors flex items-center gap-1"
                                title="Side-by-side comparison"
                              >
                                <Eye size={12} />
                                <span>Compare</span>
                              </button>

                              <button
                                onClick={() => {
                                  setSelectedContract(item);
                                  setIsRejectOpen(true);
                                }}
                                className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold transition-colors flex items-center gap-1 cursor-pointer"
                              >
                                <X size={12} />
                                <span>Reject</span>
                              </button>

                              <button
                                onClick={() => {
                                  setSelectedContract(item);
                                  setIsApproveOpen(true);
                                }}
                                className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold shadow-2xs transition-colors flex items-center gap-1 cursor-pointer"
                              >
                                <Check size={12} />
                                <span>Approve</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>

                  {filteredContracts.length === 0 && (
                    <div className="p-8 text-center text-xs text-slate-400 italic">
                      No contracts currently pending approval matching your filter.
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* History Table */}
            {contractSubTab !== "pending" && (
              <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-2xs">
                <h3 className="text-sm font-bold text-slate-900 mb-3">
                  {contractSubTab === "approved" ? "Approved Contracts (Last 30 Days)" : "Rejected Items (Last 30 Days)"}
                </h3>
                <div className="divide-y divide-slate-100 text-xs">
                  {historyItems
                    .filter((h) => (contractSubTab === "approved" ? h.action === "Approved" : h.action === "Rejected"))
                    .map((h) => (
                      <div key={h.id} className="py-3 flex items-center justify-between">
                        <div>
                          <div className="font-bold text-slate-900">{h.occupant}</div>
                          <span className="font-mono text-slate-500">{h.code} · {h.date}</span>
                          {h.reason && <p className="text-rose-700 text-[11px] mt-0.5 italic">Reason: "{h.reason}"</p>}
                        </div>
                        <div className="text-right">
                          <span
                            className={`px-2 py-0.5 rounded font-bold text-[10px] ${
                              h.action === "Approved" ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-800"
                            }`}
                          >
                            {h.action}
                          </span>
                          <div className="font-mono text-[11px] text-slate-700 mt-0.5">{h.impact}</div>
                        </div>
                      </div>
                    ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ========================================================================= */}
        {/* DOMAIN TAB 2: INVOICE APPROVALS (NEW §S-06) */}
        {/* ========================================================================= */}
        {domainTab === "invoices" && (
          <div className="space-y-4">
            {/* Filter Bar & Batch Actions */}
            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs space-y-3">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  {/* Search */}
                  <div className="relative">
                    <Search size={14} className="absolute left-2.5 top-2.5 text-slate-400" />
                    <input
                      type="text"
                      value={invoiceSearch}
                      onChange={(e) => setInvoiceSearch(e.target.value)}
                      placeholder="Search occupant or invoice #..."
                      className="pl-8 pr-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-[#0F8B7D] w-52"
                    />
                  </div>

                  {/* Property Filter */}
                  <select
                    value={propertyFilter}
                    onChange={(e) => setPropertyFilter(e.target.value)}
                    className="text-xs font-semibold px-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-slate-700 focus:outline-none"
                  >
                    <option value="all">All Properties</option>
                    {uniqueProperties.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>

                  {/* Date Range */}
                  <div className="flex items-center gap-1.5 text-xs text-slate-500">
                    <span>From:</span>
                    <input
                      type="date"
                      value={dateFromFilter}
                      onChange={(e) => setDateFromFilter(e.target.value)}
                      className="px-2 py-1 rounded-xl bg-slate-50 border border-slate-200 text-xs focus:outline-none"
                    />
                    <span>To:</span>
                    <input
                      type="date"
                      value={dateToFilter}
                      onChange={(e) => setDateToFilter(e.target.value)}
                      className="px-2 py-1 rounded-xl bg-slate-50 border border-slate-200 text-xs focus:outline-none"
                    />
                  </div>

                  {/* Amount Range */}
                  <div className="flex items-center gap-1 text-xs text-slate-500">
                    <input
                      type="number"
                      placeholder="Min ₹"
                      value={minAmountFilter}
                      onChange={(e) => setMinAmountFilter(e.target.value)}
                      className="w-20 px-2 py-1 rounded-xl bg-slate-50 border border-slate-200 text-xs focus:outline-none"
                    />
                    <span>-</span>
                    <input
                      type="number"
                      placeholder="Max ₹"
                      value={maxAmountFilter}
                      onChange={(e) => setMaxAmountFilter(e.target.value)}
                      className="w-20 px-2 py-1 rounded-xl bg-slate-50 border border-slate-200 text-xs focus:outline-none"
                    />
                  </div>
                </div>

                {/* Batch Actions (§S-06 Tab 2) */}
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      const csvContent =
                        "data:text/csv;charset=utf-8," +
                        ["Invoice #,Occupant,Property,Gross Total,Tax,Date,Status"]
                          .concat(
                            filteredInvoices.map(
                              (i) =>
                                `"${i.invoice_number}","${i.occupant_name}","${i.property_name}",${i.gross_total},${i.gst_amount},"${i.invoice_date}","${i.status}"`
                            )
                          )
                          .join("\n");
                      const encodedUri = encodeURI(csvContent);
                      const link = document.createElement("a");
                      link.setAttribute("href", encodedUri);
                      link.setAttribute("download", `Pending_Invoices_${new Date().toISOString().slice(0, 10)}.csv`);
                      document.body.appendChild(link);
                      link.click();
                      document.body.removeChild(link);
                    }}
                    className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold transition-all flex items-center gap-1.5 shadow-2xs"
                  >
                    <Download size={13} />
                    <span>Download Summary</span>
                  </button>

                  <button
                    onClick={handleApproveAllInvoices}
                    disabled={isSubmittingInvoice || filteredInvoices.length === 0}
                    className="px-3.5 py-1.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7064] text-white text-xs font-bold transition-all flex items-center gap-1.5 shadow-2xs cursor-pointer disabled:opacity-50"
                  >
                    <CheckCheck size={14} />
                    <span>Approve All ({filteredInvoices.length})</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Invoices List Table */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                      <th className="py-3 px-3.5 font-semibold">Invoice #</th>
                      <th className="py-3 px-3.5 font-semibold">Date</th>
                      <th className="py-3 px-3.5 font-semibold">Occupant & Property</th>
                      <th className="py-3 px-3.5 font-semibold">Taxable Amount</th>
                      <th className="py-3 px-3.5 font-semibold">Tax (GST)</th>
                      <th className="py-3 px-3.5 font-semibold">Total Payable</th>
                      <th className="py-3 px-3.5 font-semibold">Submitted By</th>
                      <th className="py-3 px-3.5 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredInvoices.map((inv) => (
                      <tr key={inv.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3.5 px-3.5 font-mono font-bold text-slate-900">
                          {inv.invoice_number}
                          {inv.contract_code && (
                            <div className="text-[10px] text-slate-400 font-normal">
                              Contract: {inv.contract_code}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-3.5 text-slate-600">
                          <div>{inv.invoice_date}</div>
                          <span className="text-[10px] text-slate-400">Due: {inv.due_date}</span>
                        </td>
                        <td className="py-3.5 px-3.5">
                          <div className="font-bold text-slate-900">{inv.occupant_name}</div>
                          <div className="text-[11px] text-slate-500">
                            {inv.property_name} {inv.space_name ? `· ${inv.space_name}` : ""}
                          </div>
                        </td>
                        <td className="py-3.5 px-3.5 font-mono font-bold text-slate-900">
                          ₹{inv.subtotal.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                        </td>
                        <td className="py-3.5 px-3.5 font-mono text-slate-600">
                          ₹{inv.gst_amount.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                        </td>
                        <td className="py-3.5 px-3.5 font-mono font-bold text-emerald-700">
                          ₹{inv.gross_total.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                        </td>
                        <td className="py-3.5 px-3.5 text-slate-600">
                          <div>{inv.submitted_by || "Billing Run"}</div>
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                            Draft Pending
                          </span>
                        </td>
                        <td className="py-3.5 px-3.5 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              onClick={() => {
                                setSelectedInvoice(inv);
                                setInvoiceRejectionReason("");
                                setIsInvoiceRejectOpen(true);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold transition-colors flex items-center gap-1 cursor-pointer"
                            >
                              <X size={12} />
                              <span>Reject</span>
                            </button>

                            <button
                              onClick={() => openInvoiceApproveModal(inv)}
                              className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold shadow-2xs transition-colors flex items-center gap-1 cursor-pointer"
                            >
                              <Check size={12} />
                              <span>Approve</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {filteredInvoices.length === 0 && (
                  <div className="p-8 text-center text-xs text-slate-400 italic">
                    No draft invoices currently awaiting approval.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* DOMAIN TAB 3: PAYMENT DISPUTES */}
        {/* ========================================================================= */}
        {domainTab === "disputes" && (
          <div className="space-y-4">
            <div className="flex items-center justify-between bg-white p-3 rounded-2xl border border-slate-200 shadow-2xs">
              <div className="relative">
                <Search size={14} className="absolute left-2.5 top-2.5 text-slate-400" />
                <input
                  type="text"
                  value={disputeSearch}
                  onChange={(e) => setDisputeSearch(e.target.value)}
                  placeholder="Search dispute code or invoice..."
                  className="pl-8 pr-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-[#0F8B7D] w-64"
                />
              </div>

              <span className="text-xs text-slate-500 font-medium">
                Active Tenant Disputes Under Arbitration: <strong className="text-slate-900">{disputes.length}</strong>
              </span>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                      <th className="py-3 px-3.5 font-semibold">Dispute Code</th>
                      <th className="py-3 px-3.5 font-semibold">Invoice #</th>
                      <th className="py-3 px-3.5 font-semibold">Type</th>
                      <th className="py-3 px-3.5 font-semibold">Tenant Reason</th>
                      <th className="py-3 px-3.5 font-semibold">Status</th>
                      <th className="py-3 px-3.5 font-semibold">Logged On</th>
                      <th className="py-3 px-3.5 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredDisputes.map((disp) => (
                      <tr key={disp.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3.5 px-3.5 font-mono font-bold text-slate-900">
                          {disp.dispute_code}
                        </td>
                        <td className="py-3.5 px-3.5 font-mono text-slate-700">
                          {disp.invoice_id}
                        </td>
                        <td className="py-3.5 px-3.5">
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200 uppercase">
                            {disp.dispute_type.replace("_", " ")}
                          </span>
                        </td>
                        <td className="py-3.5 px-3.5 max-w-xs">
                          <p className="text-slate-900 font-medium line-clamp-2">{disp.dispute_reason}</p>
                          {disp.occupant_response && (
                            <span className="text-[10px] text-slate-500 block mt-0.5">
                              Response: {disp.occupant_response}
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-3.5">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              disp.dispute_status === "open"
                                ? "bg-amber-100 text-amber-800"
                                : disp.dispute_status === "under_review"
                                ? "bg-blue-100 text-blue-800"
                                : "bg-emerald-100 text-emerald-800"
                            }`}
                          >
                            {disp.dispute_status.toUpperCase()}
                          </span>
                        </td>
                        <td className="py-3.5 px-3.5 text-slate-500">
                          {new Date(disp.created_at).toLocaleDateString("en-GB")}
                        </td>
                        <td className="py-3.5 px-3.5 text-right">
                          <Link
                            href="/dashboard/finance"
                            className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold transition-colors inline-block"
                          >
                            Resolve in Finance →
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {filteredDisputes.length === 0 && (
                  <div className="p-8 text-center text-xs text-slate-400 italic">
                    No active payment or billing disputes on record.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* MODAL 1: APPROVE CONTRACT MODAL */}
        {/* ========================================================================= */}
        {isApproveOpen && selectedContract && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-fadeIn">
            <div className="bg-white rounded-3xl p-6 max-w-lg w-full shadow-2xl border border-slate-200 text-slate-900">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
                    <CheckCircle2 size={18} />
                  </div>
                  <h3 className="text-base font-black text-slate-950">
                    Approve Contract {selectedContract.contractCode}
                  </h3>
                </div>
                <button onClick={() => setIsApproveOpen(false)} className="text-slate-400 hover:text-slate-700">
                  <X size={18} />
                </button>
              </div>

              <div className="mt-4 p-3.5 bg-slate-50 rounded-2xl border border-slate-200 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500">Occupant:</span>
                  <span className="font-bold text-slate-900">{selectedContract.occupantName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Space & Center:</span>
                  <span className="font-medium text-slate-800">
                    {selectedContract.spaceName} ({selectedContract.propertyName})
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Monthly Rent:</span>
                  <span className="font-mono font-bold text-slate-900">{selectedContract.monthlyRent}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Lease Period:</span>
                  <span className="font-mono text-slate-700">
                    {selectedContract.startDate} → {selectedContract.endDate}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Target Lifecycle Status:</span>
                  <span className="px-2 py-0.5 rounded font-bold text-[10px] bg-blue-100 text-blue-800">
                    {selectedContract.targetStatus.toUpperCase()}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Submitted By:</span>
                  <span className="text-slate-700">
                    {selectedContract.submittedBy} ({selectedContract.makerRole})
                  </span>
                </div>
              </div>

              <div className="mt-4">
                <label className="text-[11px] font-bold text-slate-700 block mb-1">
                  Approval Notes / Comment (Optional)
                </label>
                <textarea
                  value={approvalComment}
                  onChange={(e) => setApprovalComment(e.target.value)}
                  placeholder="Terms reviewed against commercial LOI. Approved for tenant onboarding."
                  rows={2}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <div className="mt-5 pt-3 border-t border-slate-100 flex items-center justify-between">
                <span className="text-[11px] text-slate-500">Enforces maker-checker governance</span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setIsApproveOpen(false)}
                    className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleContractApproveConfirm}
                    disabled={isSubmittingContract}
                    className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-md shadow-emerald-600/25 transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Check size={14} />
                    <span>{isSubmittingContract ? "Approving..." : "Confirm Approval"}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* MODAL 2: REJECT CONTRACT MODAL */}
        {/* ========================================================================= */}
        {isRejectOpen && selectedContract && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-fadeIn">
            <div className="bg-white rounded-3xl p-6 max-w-lg w-full shadow-2xl border border-slate-200 text-slate-900">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-rose-100 text-rose-700 flex items-center justify-center">
                    <XCircle size={18} />
                  </div>
                  <h3 className="text-base font-black text-slate-950">
                    Reject Contract {selectedContract.contractCode}
                  </h3>
                </div>
                <button onClick={() => setIsRejectOpen(false)} className="text-slate-400 hover:text-slate-700">
                  <X size={18} />
                </button>
              </div>

              <p className="text-xs text-slate-600 mt-3">
                Rejecting this contract will return it to <strong className="text-slate-900 font-bold">Draft</strong> status so the submitter ({selectedContract.submittedBy}) can modify commercial terms or attach missing documents.
              </p>

              <div className="mt-4">
                <label className="text-[11px] font-bold text-slate-700 block mb-1">
                  Rejection Reason (Required) <span className="text-rose-600">*</span>
                </label>
                <textarea
                  required
                  value={rejectionReason}
                  onChange={(e) => setRejectionReason(e.target.value)}
                  placeholder="e.g. Deposit amount does not match standard 3-month calculation. Please adjust before resubmitting."
                  rows={3}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs focus:bg-white focus:outline-none focus:ring-2 focus:ring-rose-500"
                />
              </div>

              <div className="mt-5 pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  onClick={() => setIsRejectOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  onClick={handleContractRejectConfirm}
                  disabled={isSubmittingContract || !rejectionReason.trim()}
                  className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-md shadow-rose-600/25 transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <X size={14} />
                  <span>{isSubmittingContract ? "Rejecting..." : "Confirm Rejection"}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* MODAL 3: SIDE-BY-SIDE COMPARE DRAWER */}
        {/* ========================================================================= */}
        {isCompareOpen && selectedContract && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-fadeIn">
            <div className="bg-white rounded-3xl p-6 max-w-2xl w-full shadow-2xl border border-slate-200 text-slate-900">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <h3 className="text-base font-black text-slate-950">
                  Side-by-Side Review: {selectedContract.contractCode}
                </h3>
                <button onClick={() => setIsCompareOpen(false)} className="text-slate-400 hover:text-slate-700">
                  <X size={18} />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-4 mt-4 text-xs">
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200">
                  <div className="font-bold text-slate-500 uppercase tracking-wider text-[10px] mb-2">
                    BASELINE / PROPOSAL
                  </div>
                  <div className="space-y-2">
                    <div>
                      <span className="text-slate-400 block text-[10px]">Monthly Base Rent</span>
                      <span className="font-mono font-bold text-slate-700">₹32,00,000</span>
                    </div>
                    <div>
                      <span className="text-slate-400 block text-[10px]">Escalation Schedule</span>
                      <span className="text-slate-700">+4.5% annual</span>
                    </div>
                    <div>
                      <span className="text-slate-400 block text-[10px]">Deposit Required</span>
                      <span className="font-mono text-slate-700">₹96,00,000</span>
                    </div>
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-teal-50/50 border border-teal-200">
                  <div className="font-bold text-teal-800 uppercase tracking-wider text-[10px] mb-2">
                    SUBMITTED BY MAKER
                  </div>
                  <div className="space-y-2">
                    <div>
                      <span className="text-teal-600 block text-[10px]">Monthly Base Rent</span>
                      <span className="font-mono font-bold text-teal-950">{selectedContract.monthlyRent}</span>
                    </div>
                    <div>
                      <span className="text-teal-600 block text-[10px]">Escalation Schedule</span>
                      <span className="text-teal-950 font-medium">{selectedContract.escalationTerms}</span>
                    </div>
                    <div>
                      <span className="text-teal-600 block text-[10px]">Deposit Amount</span>
                      <span className="font-mono font-bold text-teal-950">{selectedContract.depositAmount}</span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-5 pt-3 border-t border-slate-100 flex justify-end gap-2">
                <button
                  onClick={() => setIsCompareOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-semibold"
                >
                  Close Preview
                </button>
                <button
                  onClick={() => {
                    setIsCompareOpen(false);
                    setIsApproveOpen(true);
                  }}
                  className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold"
                >
                  Proceed to Approve →
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* MODAL 4: INVOICE APPROVAL CONFIRMATION DIALOG (§S-06 Tab 2 Workflow) */}
        {/* ========================================================================= */}
        {isInvoiceApproveOpen && selectedInvoice && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-fadeIn">
            <div className="bg-white rounded-3xl p-6 max-w-lg w-full shadow-2xl border border-slate-200 text-slate-900">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
                    <Receipt size={18} />
                  </div>
                  <h3 className="text-base font-black text-slate-950">
                    Approve Invoice {selectedInvoice.invoice_number}
                  </h3>
                </div>
                <button onClick={() => setIsInvoiceApproveOpen(false)} className="text-slate-400 hover:text-slate-700">
                  <X size={18} />
                </button>
              </div>

              {/* Invoice Summary */}
              <div className="mt-4 p-3.5 bg-slate-50 rounded-2xl border border-slate-200 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500">Occupant:</span>
                  <span className="font-bold text-slate-900">{selectedInvoice.occupant_name}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Property / Space:</span>
                  <span className="font-medium text-slate-800">
                    {selectedInvoice.property_name} {selectedInvoice.space_name ? `· ${selectedInvoice.space_name}` : ""}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Invoice Date & Due Date:</span>
                  <span className="font-mono text-slate-700">
                    {selectedInvoice.invoice_date} → {selectedInvoice.due_date}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Taxable Subtotal:</span>
                  <span className="font-mono font-bold text-slate-900">
                    ₹{selectedInvoice.subtotal.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">GST (18%):</span>
                  <span className="font-mono text-slate-700">
                    ₹{selectedInvoice.gst_amount.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="flex justify-between pt-1 border-t border-slate-200">
                  <span className="font-bold text-slate-900">Gross Total Payable:</span>
                  <span className="font-mono font-black text-emerald-700 text-sm">
                    ₹{selectedInvoice.gross_total.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                  </span>
                </div>
              </div>

              {/* Line Items Breakdown */}
              <div className="mt-3">
                <span className="text-[11px] font-bold text-slate-700 block mb-1">
                  Line Items Breakdown
                </span>
                <div className="max-h-32 overflow-y-auto rounded-xl border border-slate-200 text-xs">
                  <table className="w-full text-left">
                    <thead className="bg-slate-100 text-slate-500 text-[10px]">
                      <tr>
                        <th className="py-1 px-2.5">Component</th>
                        <th className="py-1 px-2 text-right">Taxable</th>
                        <th className="py-1 px-2 text-right">GST</th>
                        <th className="py-1 px-2.5 text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {selectedInvoiceLines.map((line, idx) => (
                        <tr key={idx} className="hover:bg-slate-50">
                          <td className="py-1.5 px-2.5 font-medium text-slate-800">
                            {line.description || line.charge_type_id || "Rent Line"}
                          </td>
                          <td className="py-1.5 px-2 text-right font-mono">
                            ₹{Number(line.amount || line.amount_inr || line.subtotal || 0).toLocaleString("en-IN")}
                          </td>
                          <td className="py-1.5 px-2 text-right font-mono text-slate-500">
                            {line.gst_rate || 18}%
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-mono font-bold text-emerald-700">
                            ₹{Number(line.total || line.gross_total || line.amount || 0).toLocaleString("en-IN")}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Optional Comment */}
              <div className="mt-3">
                <label className="text-[11px] font-bold text-slate-700 block mb-1">
                  Approval Notes / Comment (Optional)
                </label>
                <textarea
                  value={invoiceApprovalComment}
                  onChange={(e) => setInvoiceApprovalComment(e.target.value)}
                  placeholder="Verified against occupancy schedule and meter logs. Approved for tenant billing."
                  rows={2}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <div className="mt-5 pt-3 border-t border-slate-100 flex items-center justify-between">
                <span className="text-[11px] text-slate-500">Issuance updates status to 'issued'</span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setIsInvoiceApproveOpen(false)}
                    className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleInvoiceApproveConfirm}
                    disabled={isSubmittingInvoice}
                    className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-md shadow-emerald-600/25 transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Check size={14} />
                    <span>{isSubmittingInvoice ? "Issuing..." : "Confirm Approve"}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* MODAL 5: INVOICE REJECTION DIALOG (REQUIRED COMMENT §S-06) */}
        {/* ========================================================================= */}
        {isInvoiceRejectOpen && selectedInvoice && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-fadeIn">
            <div className="bg-white rounded-3xl p-6 max-w-lg w-full shadow-2xl border border-slate-200 text-slate-900">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-rose-100 text-rose-700 flex items-center justify-center">
                    <XCircle size={18} />
                  </div>
                  <h3 className="text-base font-black text-slate-950">
                    Reject Invoice {selectedInvoice.invoice_number}
                  </h3>
                </div>
                <button onClick={() => setIsInvoiceRejectOpen(false)} className="text-slate-400 hover:text-slate-700">
                  <X size={18} />
                </button>
              </div>

              <p className="text-xs text-slate-600 mt-3">
                Rejecting invoice <strong className="text-slate-900">{selectedInvoice.invoice_number}</strong> for {selectedInvoice.occupant_name} will cancel the draft and notify the billing team. A rejection reason is mandatory.
              </p>

              <div className="mt-4">
                <label className="text-[11px] font-bold text-slate-700 block mb-1">
                  Reason for Rejection (Required) <span className="text-rose-600">*</span>
                </label>
                <textarea
                  required
                  value={invoiceRejectionReason}
                  onChange={(e) => setInvoiceRejectionReason(e.target.value)}
                  placeholder="e.g. Electricity sub-meter reading discrepancy for Suite 401. Recalculate utility line item."
                  rows={3}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs focus:bg-white focus:outline-none focus:ring-2 focus:ring-rose-500"
                />
              </div>

              <div className="mt-5 pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  onClick={() => setIsInvoiceRejectOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  onClick={handleInvoiceRejectConfirm}
                  disabled={isSubmittingInvoice || !invoiceRejectionReason.trim()}
                  className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-md shadow-rose-600/25 transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <X size={14} />
                  <span>{isSubmittingInvoice ? "Rejecting..." : "Confirm Rejection"}</span>
                </button>
              </div>
            </div>
          </div>
        )}
        </main>
      </div>
      <MobileBottomNav />
    </div>
  );
}
