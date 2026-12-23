"use client";

import React, { useState, useEffect, useMemo, Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Receipt,
  Search,
  Filter,
  CheckSquare,
  Square,
  CreditCard,
  ChevronRight,
  Download,
  AlertTriangle,
  HelpCircle,
  FileText,
  Clock,
  CheckCircle2,
  X,
  ArrowRight,
  ShieldCheck,
  Eye,
  Send,
  Landmark,
  Copy,
  Check,
  Printer
} from "lucide-react";
import { initiateRazorpayPayment } from "@/lib/razorpay-client";
import { getClientAuthHeaders } from "@/lib/auth-storage";

interface PortalInvoice {
  id: string;
  invoice_number: string;
  invoice_date: string;
  due_date: string;
  period_start: string;
  period_end: string;
  subtotal: string;
  gst_amount: string;
  gross_total: string;
  amount_paid: string;
  balance_due: string;
  status: string;
  dispute_status: string;
  contract_code: string;
  space_name: string;
  property_name: string;
  property_city?: string | null;
  property_state?: string | null;
  occupant_name?: string;
  occupant_email?: string | null;
  occupant_phone?: string | null;
  occupant_gstin?: string | null;
  occupant_pan?: string | null;
  occupant_address?: string | null;
  landlord_name?: string | null;
  landlord_gstin?: string | null;
  landlord_pan?: string | null;
  landlord_address?: string | null;
  landlord_email?: string | null;
  tds_policy?: { enabled?: boolean; presetMode?: string; rentRatePercent?: number; sectionNote?: string } | null;
  line_items?: any[];
}

function TenantInvoicesContent() {
  const searchParams = useSearchParams();
  const preselectId = searchParams.get("pay");

  const [invoices, setInvoices] = useState<PortalInvoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterTab, setFilterTab] = useState<"unpaid" | "paid" | "all">("unpaid");
  const [searchTerm, setSearchTerm] = useState("");

  // Multi-select state
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [payMode, setPayMode] = useState<"full" | "custom">("full");
  const [customAmount, setCustomAmount] = useState<string>("");

  // Drawer / Details modal state
  const [selectedInvoice, setSelectedInvoice] = useState<PortalInvoice | null>(null);

  // Dispute modal state (§T-05)
  const [disputeModalOpen, setDisputeModalOpen] = useState(false);
  const [disputeInvoice, setDisputeInvoice] = useState<PortalInvoice | null>(null);
  const [disputeReason, setDisputeReason] = useState("wrong_rate");
  const [disputedAmount, setDisputedAmount] = useState("");
  const [disputeDescription, setDisputeDescription] = useState("");
  const [submittingDispute, setSubmittingDispute] = useState(false);
  const [disputeSuccessMsg, setDisputeSuccessMsg] = useState<string | null>(null);

  // Payment result screen (§T-03)
  const [paymentResult, setPaymentResult] = useState<any | null>(null);
  const [isProcessingPayment, setIsProcessingPayment] = useState(false);

  // Net Banking / Direct Bank Transfer State (§T-02 / §T-03)
  const [netBankingModalOpen, setNetBankingModalOpen] = useState(false);
  const [gatewayNotConnectedModalOpen, setGatewayNotConnectedModalOpen] = useState(false);
  const [fitoutInfo, setFitoutInfo] = useState<{
    is_fitout_active?: boolean;
    fitout_start_date?: string | null;
    fitout_end_date?: string | null;
    rcd_date?: string | null;
    cam_payable_during_fitout?: boolean;
  } | null>(null);
  const [landlordBankDetails, setLandlordBankDetails] = useState<any>({
    configured: false,
    name: "",
    bankName: "",
    bankAccountNumber: "",
    bankIfscCode: "",
    bankBranch: "",
    upiId: "",
  });
  const [utrNumber, setUtrNumber] = useState("");
  const [remittingBank, setRemittingBank] = useState("");
  const [transferMethod, setTransferMethod] = useState("NEFT");
  const [transferDate, setTransferDate] = useState(() => new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0]);
  const [transferNotes, setTransferNotes] = useState("");
  const [submittingTransfer, setSubmittingTransfer] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [netBankingSuccessResult, setNetBankingSuccessResult] = useState<any | null>(null);
  const [requestingBankDetails, setRequestingBankDetails] = useState(false);
  const [bankRequestNotice, setBankRequestNotice] = useState<string | null>(null);

  // Dynamic Landlord Brand Logo & Entity State
  const [brandLogo, setBrandLogo] = useState<string>("");
  const [brandName, setBrandName] = useState<string>("");
  const [companyName, setCompanyName] = useState<string>("");
  const [tenantDisplayName, setTenantDisplayName] = useState<string>("");
  const [landlordBank, setLandlordBank] = useState<{
    spv_name?: string;
    bank_name?: string;
    account_number?: string;
    ifsc_code?: string;
  } | null>(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const storedLogo = localStorage.getItem("officex_brand_logo") || localStorage.getItem("officex_org_logo") || "";
      const storedBrand = localStorage.getItem("officex_brand_name") || "";
      const storedCompany = localStorage.getItem("officex_company_name") || localStorage.getItem("officex_property_spv") || "";
      const storedTenant = localStorage.getItem("officex_tenant_name") || "";
      const storedBankAcc = localStorage.getItem("officex_bank_account") || "";
      const storedBankIfsc = localStorage.getItem("officex_bank_ifsc") || "";
      const storedBankName = localStorage.getItem("officex_bank_name") || "";
      const storedSpv = localStorage.getItem("officex_property_spv") || "";

      if (storedLogo) setBrandLogo(storedLogo);
      if (storedBrand) setBrandName(storedBrand);
      if (storedCompany) setCompanyName(storedCompany);
      if (storedTenant) setTenantDisplayName(storedTenant);
      if (storedBankAcc && storedBankIfsc) {
        setLandlordBank({
          spv_name: storedSpv || storedCompany || "Commercial Landlord SPV",
          bank_name: storedBankName || "Commercial Bank",
          account_number: storedBankAcc,
          ifsc_code: storedBankIfsc,
        });
      }
    }

    loadInvoices();

    const handleOccChange = () => {
      loadInvoices();
      fetchLandlordBankDetails();
    };
    window.addEventListener("occupantChanged", handleOccChange);
    return () => window.removeEventListener("occupantChanged", handleOccChange);
  }, [filterTab]);

  useEffect(() => {
    fetchLandlordBankDetails();
  }, []);

  function getActiveOccupantId(): string {
    const urlOccId = searchParams.get("occupant_id") || "";
    if (urlOccId && typeof window !== "undefined") {
      localStorage.setItem("officex_tenant_occupant_id", urlOccId);
      return urlOccId;
    }
    return typeof window !== "undefined" ? localStorage.getItem("officex_tenant_occupant_id") || "" : "";
  }

  async function loadInvoices() {
    try {
      setLoading(true);
      const savedOccId = getActiveOccupantId();
      const occQuery = savedOccId ? `&occupant_id=${encodeURIComponent(savedOccId)}` : "";
      const url = `/api/portal/invoices?status=${filterTab}${occQuery}`;
      const authHeaders = getClientAuthHeaders();
      const res = await fetch(url, { headers: authHeaders });
      const json = await res.json().catch(() => ({}));

      if (res.status === 410 || json.property_deleted || json.account_deactivated) {
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("propertyDecommissioned", { detail: json }));
        }
        return;
      }

      if (json.success) {
        if (json.occupant_id && typeof window !== "undefined" && !savedOccId) {
          localStorage.setItem("officex_tenant_occupant_id", json.occupant_id);
        }
        const list: PortalInvoice[] = json.invoices || [];
        setInvoices(list);

        // Fetch fit-out status asynchronously only when empty so invoices render immediately
        if (list.length === 0 && !fitoutInfo) {
          const summaryUrl = savedOccId
            ? `/api/portal/summary?occupant_id=${encodeURIComponent(savedOccId)}`
            : `/api/portal/summary`;
          fetch(summaryUrl, { headers: authHeaders })
            .then((r) => (r.ok ? r.json() : null))
            .then((summaryJson) => {
              if (summaryJson?.success) {
                const c0 = Array.isArray(summaryJson.contracts) ? summaryJson.contracts[0] : null;
                setFitoutInfo(
                  c0
                    ? {
                        is_fitout_active: Boolean(c0.is_fitout_active),
                        fitout_start_date: c0.fitout_start_date || null,
                        fitout_end_date: c0.fitout_end_date || null,
                        rcd_date: c0.rcd_date || null,
                        cam_payable_during_fitout: Boolean(c0.cam_payable_during_fitout),
                      }
                    : null
                );
              }
            })
            .catch(() => {});
        }

        // Pre-select ONLY the requested invoice or overdue invoices on load (so future-due invoices aren't bundled automatically)
        const todayStr = new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0];

        const preselected = new Set<string>();
        list.forEach((inv) => {
          const bal = Number(inv.balance_due) || 0;
          if (bal > 0) {
            const dueDate = inv.due_date ? String(inv.due_date).split("T")[0] : "";
            if (preselectId && inv.id === preselectId) {
              preselected.add(inv.id);
            } else if (!preselectId && dueDate && dueDate < todayStr) {
              preselected.add(inv.id);
            }
          }
        });

        setSelectedIds(preselected);
      }
    } catch (e) {
      console.error("Failed to load invoices", e);
    } finally {
      setLoading(false);
    }
  }

  // Filtered by search
  const displayedInvoices = useMemo(() => {
    if (!searchTerm.trim()) return invoices;
    const q = searchTerm.toLowerCase();
    return invoices.filter(
      (inv) =>
        inv.invoice_number?.toLowerCase().includes(q) ||
        inv.period_start?.toLowerCase().includes(q) ||
        inv.space_name?.toLowerCase().includes(q)
    );
  }, [invoices, searchTerm]);

  // Selected invoices total sum
  const selectedSum = useMemo(() => {
    let sum = 0;
    invoices.forEach((inv) => {
      if (selectedIds.has(inv.id)) {
        sum += Number(inv.balance_due) || 0;
      }
    });
    return Math.round(sum * 100) / 100;
  }, [invoices, selectedIds]);

  const finalPayAmount = useMemo(() => {
    if (payMode === "custom") {
      const parsed = Number(customAmount) || 0;
      return Math.min(parsed, selectedSum);
    }
    return selectedSum;
  }, [payMode, customAmount, selectedSum]);

  function toggleSelect(id: string) {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  }

  function toggleSelectAll() {
    if (selectedIds.size === displayedInvoices.length) {
      setSelectedIds(new Set());
    } else {
      const allUnpaid = new Set<string>();
      displayedInvoices.forEach((inv) => {
        if ((Number(inv.balance_due) || 0) > 0) allUnpaid.add(inv.id);
      });
      setSelectedIds(allUnpaid);
    }
  }

  // Payment Execution (Screen T-03: Razorpay checkout)
  async function handleProceedPayment() {
    if (selectedIds.size === 0 || finalPayAmount <= 0) return;

    if (payMode === "custom" && Number(customAmount) < 1000) {
      alert("Minimum partial payment amount is ₹1,000.");
      return;
    }

    try {
      setIsProcessingPayment(true);

      const occId = getActiveOccupantId();
      const authHeaders = getClientAuthHeaders();

      // 1. Create order
      const orderRes = await fetch("/api/portal/payments/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
          invoice_ids: Array.from(selectedIds),
          pay_amount_inr: finalPayAmount,
          ...(occId ? { occupant_id: occId } : {}),
        }),
      });
      const orderJson = await orderRes.json().catch(() => ({}));
      if (!orderRes.ok || !orderJson.success) {
        alert(orderJson.error || "Failed to create payment order. Please try custom partial payment or Net Banking UTR.");
        return;
      }

      // 2. Launch Razorpay Checkout
      await initiateRazorpayPayment({
        orderId: orderJson.order_id,
        razorpayKey: orderJson.key,
        skipDefaultVerify: true,
        amount: orderJson.amount_paise,
        receipt: orderJson.receipt,
        description: `Settlement for ${selectedIds.size} lease invoice(s)`,
        onSuccess: async (res) => {
          // 3. Verify signature + capture on server and auto-allocate (safe try/catch — customer was already charged!)
          try {
            const verifyRes = await fetch("/api/portal/payments/verify", {
              method: "POST",
              headers: { "Content-Type": "application/json", ...authHeaders },
              body: JSON.stringify({
                razorpay_payment_id: res.razorpay_payment_id,
                razorpay_order_id: res.razorpay_order_id,
                order_id: res.razorpay_order_id,
                razorpay_signature: res.razorpay_signature,
                invoice_ids: Array.from(selectedIds),
                amount_inr: orderJson.amount_inr || finalPayAmount,
                payment_mode: "online",
                ...(occId ? { occupant_id: occId } : {}),
              }),
            });
            const verifyJson = await verifyRes.json().catch(() => ({}));
            if (verifyRes.ok && verifyJson.success) {
              setPaymentResult({
                amount_paid: orderJson.amount_inr || finalPayAmount,
                payment_ref: res.razorpay_payment_id,
                date: new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }),
                allocations: verifyJson.allocations || [],
              });
              loadInvoices();
              fetchLandlordBankDetails();
            } else {
              alert(`Payment received (Ref: ${res.razorpay_payment_id}), but verification failed: ${verifyJson.error || `HTTP ${verifyRes.status}`}. Please share this Payment ID with building management.`);
            }
          } catch (vErr: any) {
            alert(`Payment received (Ref: ${res.razorpay_payment_id}), but server verification timed out (${vErr?.message || "network error"}). Please share this Payment ID with building management — do NOT pay twice.`);
          }
        },
        onFailure: (err) => {
          console.error("Razorpay failure callback", err);
          if (err?.description) alert(err.description);
        },
      });
    } catch (e: any) {
      console.warn("Payment initiation halted:", e?.message || e);
      alert(e?.message || "Failed to launch payment checkout");
    } finally {
      setIsProcessingPayment(false);
    }
  }

  // Dispute submission (§T-05)
  async function handleSubmitDispute() {
    if (!disputeInvoice) return;
    if (disputeDescription.trim().length < 5) {
      alert("Please provide a description of at least 5 characters explaining the discrepancy.");
      return;
    }

    try {
      setSubmittingDispute(true);
      const occId = getActiveOccupantId();
      const res = await fetch("/api/portal/disputes", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          invoice_id: disputeInvoice.id,
          reason_code: disputeReason,
          disputed_amount: disputedAmount || disputeInvoice.balance_due,
          description: disputeDescription,
          ...(occId ? { occupant_id: occId } : {}),
        }),
      });
      const json = await res.json();
      if (json.success) {
        setDisputeSuccessMsg(json.message);
        setTimeout(() => {
          setDisputeModalOpen(false);
          setDisputeSuccessMsg(null);
          setDisputeDescription("");
          loadInvoices();
    fetchLandlordBankDetails();
        }, 2000);
      } else {
        alert(json.error || "Failed to submit dispute");
      }
    } catch (e) {
      console.error(e);
      alert("Failed to submit dispute");
    } finally {
      setSubmittingDispute(false);
    }
  }

  // Load Landlord's Bank Account for Direct Transfer (strictly scoped to occupant's landlord org)
  async function fetchLandlordBankDetails() {
    try {
      const occId = getActiveOccupantId();
      const bankUrl = occId
        ? `/api/portal/payments/netbanking?occupant_id=${encodeURIComponent(occId)}`
        : "/api/portal/payments/netbanking";
      const res = await fetch(bankUrl, { headers: getClientAuthHeaders() });
      if (res.ok) {
        const json = await res.json();
        const bd = json.bank_details;
        const acct = bd?.bankAccountNumber || bd?.account_number || bd?.bank_account_number || "";
        if (bd?.configured && acct) {
          setLandlordBankDetails({
            configured: true,
            name: bd.name || bd.spv_name || bd.beneficiary_name || bd.legal_name || "Beneficiary SPV",
            bankName: bd.bankName || bd.bank_name || "",
            bankAccountNumber: acct,
            bankIfscCode: bd.bankIfscCode || bd.ifsc_code || bd.bank_ifsc || "",
            bankBranch: bd.bankBranch || bd.branch || "",
            upiId: bd.upiId || bd.upi_id || "",
          });
          return;
        }
        setLandlordBankDetails({
          configured: false,
          name: bd?.spv_name || bd?.name || "",
          bankName: "",
          bankAccountNumber: "",
          bankIfscCode: "",
          bankBranch: "",
          upiId: "",
        });
        return;
      }
      setLandlordBankDetails({
        configured: false,
        name: "",
        bankName: "",
        bankAccountNumber: "",
        bankIfscCode: "",
        bankBranch: "",
        upiId: "",
      });
    } catch (e) {
      console.error("Failed to load landlord bank details:", e);
      setLandlordBankDetails({
        configured: false,
        name: "",
        bankName: "",
        bankAccountNumber: "",
        bankIfscCode: "",
        bankBranch: "",
        upiId: "",
      });
    }
  }

  function handleCopy(text: string, fieldName: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(text);
      setCopiedField(fieldName);
      setTimeout(() => setCopiedField(null), 2000);
    }
  }

  // Submit Net Banking Direct Payment Proof (§T-03)
  async function handleSubmitNetBankingTransfer() {
    if (!utrNumber || utrNumber.trim().length === 0) {
      alert("Please enter the Bank Transaction / UTR reference number.");
      return;
    }

    try {
      setSubmittingTransfer(true);
      const occId = getActiveOccupantId();
      const res = await fetch("/api/portal/payments/netbanking", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          amount: finalPayAmount,
          reference_id: utrNumber.trim(),
          payment_method: transferMethod.toLowerCase(),
          payment_date: transferDate,
          bank_name: remittingBank,
          invoice_ids: Array.from(selectedIds),
          notes: transferNotes,
          ...(occId ? { occupant_id: occId } : {}),
        }),
      });

      const json = await res.json();
      if (json.success) {
        setNetBankingSuccessResult({
          payment_id: json.payment_id,
          utr: utrNumber.trim(),
          amount: finalPayAmount,
          method: transferMethod,
          date: transferDate,
          bank_name: remittingBank,
          invoices_count: selectedIds.size,
        });
        setNetBankingModalOpen(false);
        setUtrNumber("");
        setRemittingBank("");
        setTransferNotes("");
        loadInvoices();
    fetchLandlordBankDetails();
      } else {
        alert(json.error || "Failed to record Net Banking transfer.");
      }
    } catch (e: any) {
      console.error("Net banking submission error:", e);
      alert(e.message || "Failed to submit bank transfer details.");
    } finally {
      setSubmittingTransfer(false);
    }
  }

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-32">
      {/* Header Strip */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">Invoices & Settlement</h1>
          <p className="text-xs font-medium text-slate-500 mt-1">
            Review monthly lease invoices, pay via Corporate Net Banking, or export Purchase Bills for HostBooks.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            const occId = getActiveOccupantId();
            const q = occId ? `?occupant_id=${encodeURIComponent(occId)}` : "";
            window.open(`/api/portal/invoices/export-hostbooks${q}`, "_blank");
          }}
          className="px-3.5 py-2 rounded-xl bg-white hover:bg-emerald-50 border border-slate-200 hover:border-emerald-300 text-slate-800 text-xs font-bold flex items-center gap-1.5 shadow-2xs transition cursor-pointer self-start sm:self-auto"
          title="Download Purchase Bills & Paid UTRs formatted for HostBooks"
        >
          <Download size={14} className="text-emerald-600" />
          <span>Export for HostBooks (CSV)</span>
        </button>
      </div>

      {/* Filter Tabs & Search (§T-02 Wireframe) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3 rounded-2xl border border-slate-200 shadow-2xs">
        {/* Status Filters */}
        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
          <button
            onClick={() => setFilterTab("unpaid")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              filterTab === "unpaid"
                ? "bg-white text-slate-900 shadow-xs font-black"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Unpaid Invoices
          </button>
          <button
            onClick={() => setFilterTab("paid")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              filterTab === "paid"
                ? "bg-white text-slate-900 shadow-xs font-black"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Paid History
          </button>
          <button
            onClick={() => setFilterTab("all")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              filterTab === "all"
                ? "bg-white text-slate-900 shadow-xs font-black"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            All Invoices
          </button>
        </div>

        {/* Search */}
        <div className="relative w-full sm:w-64">
          <Search size={14} className="absolute left-3 top-2.5 text-slate-400" />
          <input
            type="text"
            placeholder="Search invoice number..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-3 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-indigo-500 transition-colors"
          />
        </div>
      </div>

      {/* Invoices List Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-bold uppercase text-[10px] tracking-wider">
                <th className="py-3 px-4 w-10 text-center">
                  <button onClick={toggleSelectAll} className="cursor-pointer">
                    {selectedIds.size > 0 && selectedIds.size === displayedInvoices.length ? (
                      <CheckSquare size={16} className="text-indigo-600" />
                    ) : (
                      <Square size={16} className="text-slate-400" />
                    )}
                  </button>
                </th>
                <th className="py-3 px-4">Invoice / Type</th>
                <th className="py-3 px-4">Period</th>
                <th className="py-3 px-4">Due Date</th>
                <th className="py-3 px-4 text-right">Gross Total</th>
                <th className="py-3 px-4 text-right">Outstanding</th>
                <th className="py-3 px-4 text-center">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium">
              {loading && displayedInvoices.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-14 px-6 text-center">
                    <div className="inline-flex flex-col items-center gap-2 text-slate-500">
                      <div className="w-6 h-6 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin" />
                      <span className="text-xs font-bold">Loading your invoices...</span>
                    </div>
                  </td>
                </tr>
              ) : displayedInvoices.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 px-6 text-center">
                    {fitoutInfo?.is_fitout_active && filterTab !== "paid" ? (
                      <div className="max-w-md mx-auto space-y-1.5">
                        <p className="text-sm font-black text-indigo-700">
                          Rent-Free Fit-out Period Active
                        </p>
                        <p className="text-xs font-medium text-slate-500">
                          Fit-out window: {fitoutInfo.fitout_start_date || "Commencement"} to {fitoutInfo.fitout_end_date || "RCD"} · Rent billing starts{" "}
                          <strong className="text-slate-700">{fitoutInfo.rcd_date || "on Rent Commencement"}</strong>
                          {fitoutInfo.cam_payable_during_fitout ? " (CAM billed separately if applicable)." : "."}
                        </p>
                      </div>
                    ) : (
                      <span className="text-slate-400 font-bold">No invoices match the selected filter.</span>
                    )}
                  </td>
                </tr>
              ) : (
                displayedInvoices.map((inv) => {
                  const isSelected = selectedIds.has(inv.id);
                  const bal = Number(inv.balance_due) || 0;
                  const isPaid = bal <= 0 || inv.status === "paid";
                  const isDisputed = inv.dispute_status === "under_dispute";

                  return (
                    <tr
                      key={inv.id}
                      className={`hover:bg-slate-50/80 transition-colors ${
                        isSelected ? "bg-indigo-50/40" : ""
                      }`}
                    >
                      <td className="py-3.5 px-4 text-center">
                        <button
                          disabled={isPaid}
                          onClick={() => toggleSelect(inv.id)}
                          className={`cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed`}
                        >
                          {isSelected ? (
                            <CheckSquare size={16} className="text-indigo-600" />
                          ) : (
                            <Square size={16} className="text-slate-400" />
                          )}
                        </button>
                      </td>

                      <td className="py-3.5 px-4">
                        <span className="font-bold text-slate-900 block">{inv.invoice_number}</span>
                        <span className="text-[10px] text-slate-400 block">
                          {inv.space_name || "Commercial Space"}
                        </span>
                      </td>

                      <td className="py-3.5 px-4 text-slate-700 font-semibold">
                        {inv.period_start ? new Date(inv.period_start).toLocaleDateString("en-IN", { month: "short", year: "numeric" }) : "—"}
                      </td>

                      <td className="py-3.5 px-4 text-slate-700 font-semibold">
                        {inv.due_date ? new Date(inv.due_date).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—"}
                      </td>

                      <td className="py-3.5 px-4 text-right font-bold text-slate-800">
                        ₹{Number(inv.gross_total || 0).toLocaleString("en-IN")}
                      </td>

                      <td className="py-3.5 px-4 text-right font-black text-slate-900">
                        ₹{bal.toLocaleString("en-IN")}
                      </td>

                      <td className="py-3.5 px-4 text-center">
                        {isDisputed ? (
                          <span className="px-2 py-0.5 rounded-md bg-purple-50 text-purple-700 border border-purple-200 text-[10px] font-bold">
                            Disputed
                          </span>
                        ) : isPaid ? (
                          <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                            Paid
                          </span>
                        ) : Number(inv.amount_paid) > 0 ? (
                          <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-bold">
                            Part-paid
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-md bg-red-50 text-red-700 border border-red-200 text-[10px] font-bold">
                            Unpaid
                          </span>
                        )}
                      </td>

                      <td className="py-3.5 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {!isPaid && Number(inv.balance_due || 0) > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedIds(new Set([inv.id]));
                                setPayMode("full");
                                setCustomAmount("");
                                fetchLandlordBankDetails();
                                setNetBankingModalOpen(true);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-[#0F8B7D] hover:bg-[#0c7267] text-white text-[11px] font-bold transition-colors inline-flex items-center gap-1 cursor-pointer shadow-2xs"
                              title="Pay this invoice via Net Banking"
                            >
                              <Landmark size={12} />
                              <span>Pay</span>
                            </button>
                          )}

                          <button
                            onClick={() => setSelectedInvoice(inv)}
                            className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-colors cursor-pointer"
                            title="Preview Tax Invoice"
                          >
                            <Eye size={13} />
                          </button>

                          <a
                            href={`/api/invoices/${inv.id}/pdf?back=${encodeURIComponent("/portal/invoices")}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-2 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200/80 text-[11px] font-bold transition-colors inline-flex items-center gap-1"
                            title="Open Rule 46 Legal Tax Invoice (PDF)"
                          >
                            <Printer size={12} />
                            <span>PDF</span>
                          </a>

                          {!isPaid && !isDisputed && (
                            <button
                              onClick={() => {
                                setDisputeInvoice(inv);
                                setDisputedAmount(inv.balance_due);
                                setDisputeModalOpen(true);
                              }}
                              className="px-2 py-1 rounded-lg bg-purple-50 hover:bg-purple-100 text-purple-700 text-[11px] font-bold transition-colors cursor-pointer"
                              title="Raise Dispute"
                            >
                              Dispute
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Sticky Bottom Settlement Bar (§T-02 Wireframe) */}
      {selectedIds.size > 0 && (
        <div className="fixed bottom-0 left-0 md:left-64 right-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200 shadow-2xl p-4 sm:p-5 transition-all animate-in slide-in-from-bottom duration-200">
          <div className="max-w-6xl mx-auto flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-baseline gap-2">
                <span className="text-xs font-bold text-slate-500">Selected {selectedIds.size} invoice(s):</span>
                <span className="text-xl font-black text-slate-900">
                  ₹{selectedSum.toLocaleString("en-IN")}
                </span>
              </div>

              {/* Pay Mode Radio */}
              <div className="flex items-center gap-4 text-xs font-medium text-slate-700">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="payMode"
                    checked={payMode === "full"}
                    onChange={() => setPayMode("full")}
                  />
                  <span>Full Amount (₹{selectedSum.toLocaleString("en-IN")})</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="payMode"
                    checked={payMode === "custom"}
                    onChange={() => setPayMode("custom")}
                  />
                  <span>Custom Partial Amount</span>
                </label>
                {payMode === "custom" && (
                  <div className="flex items-center gap-1">
                    <span className="text-xs text-slate-400 font-bold">₹</span>
                    <input
                      type="number"
                      placeholder="Min 1,000"
                      value={customAmount}
                      onChange={(e) => setCustomAmount(e.target.value)}
                      className="w-28 px-2 py-1 text-xs font-bold bg-slate-50 border border-slate-300 rounded-lg outline-none"
                    />
                  </div>
                )}
              </div>
              <p className="text-[10px] text-slate-400">
                Allocation Rule: Applies sequentially to oldest due date first.
              </p>
            </div>

              <div className="flex flex-col sm:flex-row items-center gap-2.5">
                {finalPayAmount > 0 && finalPayAmount <= 500000 && (
                  <button
                    disabled={isProcessingPayment}
                    onClick={handleProceedPayment}
                    className="w-full sm:w-auto px-4 py-3 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition disabled:opacity-50"
                    title="Pay online via Razorpay UPI / Cards"
                  >
                    <CreditCard size={14} />
                    {isProcessingPayment ? "Launching..." : "Pay Online (Card / UPI)"}
                  </button>
                )}
                <button
                  disabled={finalPayAmount <= 0 || isProcessingPayment}
                  onClick={() => {
                    fetchLandlordBankDetails();
                    setNetBankingModalOpen(true);
                  }}
                  className="w-full sm:w-auto px-6 py-3.5 rounded-2xl bg-[#0F8B7D] hover:bg-[#0c7267] text-white font-black text-sm tracking-wide shadow-lg shadow-teal-700/25 flex items-center justify-center gap-2 cursor-pointer transition-transform active:scale-95 disabled:opacity-50"
                  title="Transfer via Corporate Net Banking (NEFT / RTGS / IMPS) & submit UTR"
                >
                  <Landmark size={16} /> Pay ₹{finalPayAmount.toLocaleString("en-IN")} via Net Banking
                </button>
              </div>
            </div>
          </div>
      )}

      {/* Statutory Tax Invoice Modal with Brand Logo & Rule 46 CGST Compliance */}
      {selectedInvoice && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          {/* Print Isolation Stylesheet */}
          <style dangerouslySetInnerHTML={{ __html: `
            @media print {
              body * {
                visibility: hidden !important;
              }
              #statutory-tax-invoice-printable, #statutory-tax-invoice-printable * {
                visibility: visible !important;
              }
              #statutory-tax-invoice-printable {
                position: fixed !important;
                left: 0 !important;
                top: 0 !important;
                width: 100% !important;
                margin: 0 !important;
                padding: 24px !important;
                background: white !important;
                color: #0f172a !important;
                box-shadow: none !important;
                border: none !important;
                border-radius: 0 !important;
                z-index: 999999 !important;
              }
              .no-print {
                display: none !important;
              }
            }
          `}} />

          <div
            id="statutory-tax-invoice-printable"
            className="bg-white rounded-3xl max-w-2xl w-full p-6 sm:p-8 shadow-2xl space-y-5 animate-in zoom-in-95 duration-150 max-h-[92vh] overflow-y-auto border border-slate-200"
          >
            {/* Modal Header & Quick Actions */}
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 no-print">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
                <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                  Statutory Tax Invoice Preview
                </span>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={`/api/invoices/${selectedInvoice.id}/pdf?print=true&back=${encodeURIComponent("/portal/invoices")}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
                >
                  <Printer size={13} /> Print / Download Legal PDF
                </a>
                <button
                  onClick={() => setSelectedInvoice(null)}
                  className="p-1 rounded-xl text-slate-400 hover:bg-slate-100 cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            {/* Tax Invoice Letterhead with Company Logo */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-2xl bg-slate-50/70 border border-slate-200/80">
              <div className="flex items-center gap-3.5">
                {brandLogo ? (
                  <div className="w-16 h-16 rounded-2xl border border-slate-200 bg-white p-1.5 flex items-center justify-center shrink-0 shadow-2xs">
                    <img src={brandLogo} alt="Company Logo" className="max-h-full max-w-full object-contain" />
                  </div>
                ) : (
                  <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-indigo-700 to-teal-600 text-white flex items-center justify-center font-black text-xl shrink-0 shadow-xs">
                    {(selectedInvoice.landlord_name || brandName || companyName || "Commercial Property Asset SPV").charAt(0).toUpperCase()}
                  </div>
                )}
                <div>
                  <h3 className="text-lg font-black text-slate-900 tracking-tight">
                    {selectedInvoice.landlord_name || brandName || companyName || "Commercial Property Asset SPV"}
                  </h3>
                  <p className="text-xs text-slate-500 font-medium">
                    {selectedInvoice.property_name ? `Commercial Asset: ${selectedInvoice.property_name}` : "Commercial Property Operations"}
                  </p>
                  {selectedInvoice.landlord_gstin ? (
                    <p className="text-[11px] font-mono text-slate-600 mt-0.5">
                      GSTIN: <strong>{selectedInvoice.landlord_gstin}</strong>
                    </p>
                  ) : null}
                </div>
              </div>

              <div className="sm:text-right">
                <span className="px-2.5 py-1 rounded-md text-[10px] font-black uppercase tracking-wider bg-indigo-100 text-indigo-800 border border-indigo-200 block sm:inline-block">
                  Original Tax Invoice · Rule 46
                </span>
                <div className="text-sm font-mono font-black text-slate-900 mt-1">
                  {selectedInvoice.invoice_number}
                </div>
                <div className="text-[11px] text-slate-600 font-medium">
                  Issue Date: <strong className="text-slate-900">{selectedInvoice.invoice_date ? String(selectedInvoice.invoice_date).split("T")[0] : "—"}</strong>
                </div>
                <div className="text-[11px] text-indigo-700 font-bold">
                  Due Date: <strong>{selectedInvoice.due_date ? String(selectedInvoice.due_date).split("T")[0] : "—"}</strong>
                </div>
              </div>
            </div>

            {/* Both Parties Legal Section */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="p-4 rounded-xl bg-white border border-slate-200 space-y-1">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 block">
                  Supplier / Lessor (Billed By):
                </span>
                <p className="font-bold text-slate-900 text-sm">{selectedInvoice.landlord_name || brandName || companyName || "Commercial Property Asset SPV"}</p>
                <p className="text-slate-500 leading-relaxed text-[11px]">
                  {selectedInvoice.landlord_address || (selectedInvoice.property_name ? `${selectedInvoice.property_name} Premises` : "Commercial Property Asset")}
                </p>
                <p className="text-[11px] text-slate-600 font-medium">
                  GSTIN: <strong>{selectedInvoice.landlord_gstin || "Unregistered / Pending"}</strong> · PAN: <strong>{selectedInvoice.landlord_pan || "—"}</strong>
                </p>
                <p className="text-[11px] text-slate-600 font-medium">
                  Place of Supply: <strong>{selectedInvoice.property_state || selectedInvoice.property_city || "As per Lease Jurisdiction"}</strong>
                </p>
                {selectedInvoice.landlord_email && (
                  <p className="text-[11px] text-slate-500">Email: {selectedInvoice.landlord_email}</p>
                )}
              </div>

              <div className="p-4 rounded-xl bg-white border border-slate-200 space-y-1">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 block">
                  Recipient / Lessee (Billed To):
                </span>
                <p className="font-bold text-slate-900 text-sm">{selectedInvoice.occupant_name || tenantDisplayName || "Commercial Tenant"}</p>
                <p className="text-slate-500 leading-relaxed text-[11px]">
                  {selectedInvoice.occupant_address || `${selectedInvoice.space_name || "Demised Premises"}${selectedInvoice.property_name ? `, ${selectedInvoice.property_name}` : ""}`}
                </p>
                <p className="text-[11px] text-slate-600 font-medium">
                  GSTIN: <strong>{selectedInvoice.occupant_gstin || "Unregistered / B2C"}</strong> · PAN: <strong>{selectedInvoice.occupant_pan || "—"}</strong>
                </p>
                <p className="text-[11px] text-slate-600 font-medium">
                  Contract: <strong>{selectedInvoice.contract_code || "—"}</strong> · Period: <strong>{selectedInvoice.period_start || "—"} to {selectedInvoice.period_end || "—"}</strong>
                </p>
                {selectedInvoice.occupant_email && (
                  <p className="text-[11px] text-slate-500">Email: {selectedInvoice.occupant_email}</p>
                )}
              </div>
            </div>

            {/* Itemized Real Line Items Table */}
            <div className="border border-slate-200 rounded-2xl overflow-hidden">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-700 font-bold text-[11px]">
                  <tr>
                    <th className="py-2.5 px-3.5">#</th>
                    <th className="py-2.5 px-3.5">Description of Supply</th>
                    <th className="py-2.5 px-3.5">SAC Code</th>
                    <th className="py-2.5 px-3.5">Qty / Rate</th>
                    <th className="py-2.5 px-3.5 text-right">Taxable Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-800">
                  {selectedInvoice.line_items && selectedInvoice.line_items.length > 0 ? (
                    selectedInvoice.line_items.map((line: any, idx: number) => {
                      const descStr = String(line.description || "Commercial Lease Charge");
                      const sacMatch = descStr.match(/SAC[:\s]*(\d{4,6})/i);
                      const sac = sacMatch
                        ? sacMatch[1]
                        : descStr.toUpperCase().includes("CAM")
                        ? "998599"
                        : descStr.toUpperCase().includes("UTILIT")
                        ? "9969"
                        : "997212";
                      const qty = Number(line.quantity || 1);
                      const rate = Number(line.rate || 0);
                      const amt = Number(line.amount_inr || 0);
                      return (
                        <tr key={line.id || idx}>
                          <td className="py-3 px-3.5 text-slate-400 font-mono">{String(idx + 1).padStart(2, "0")}</td>
                          <td className="py-3 px-3.5 font-bold">
                            {descStr}
                            <span className="block text-[10px] text-slate-400 font-normal">
                              Period: {selectedInvoice.period_start || "—"} to {selectedInvoice.period_end || "—"}
                            </span>
                          </td>
                          <td className="py-3 px-3.5 font-mono text-slate-600">{sac}</td>
                          <td className="py-3 px-3.5 text-slate-600">
                            {qty > 1
                              ? `${qty.toLocaleString("en-IN")} × ₹${rate.toLocaleString("en-IN", { minimumFractionDigits: 2 })}`
                              : `₹${rate.toLocaleString("en-IN", { minimumFractionDigits: 2 })}`}
                          </td>
                          <td className="py-3 px-3.5 font-bold text-right">
                            ₹{amt.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr>
                      <td className="py-3 px-3.5 text-slate-400 font-mono">01</td>
                      <td className="py-3 px-3.5 font-bold">
                        Commercial Lease Rent &amp; Facility Charges
                        <span className="block text-[10px] text-slate-400 font-normal">
                          Period: {selectedInvoice.period_start || "—"} to {selectedInvoice.period_end || "—"}
                        </span>
                      </td>
                      <td className="py-3 px-3.5 font-mono text-slate-600">997212</td>
                      <td className="py-3 px-3.5 text-slate-600">Monthly Contract</td>
                      <td className="py-3 px-3.5 font-bold text-right">
                        ₹{Number(selectedInvoice.subtotal || 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>

              <div className="bg-slate-50/70 p-4 border-t border-slate-200 space-y-1.5 text-xs">
                <div className="flex justify-between text-slate-600">
                  <span>Total Taxable Value:</span>
                  <span className="font-bold text-slate-900">₹{Number(selectedInvoice.subtotal || 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Central GST (CGST @ 9%):</span>
                  <span className="font-mono font-bold text-slate-800">₹{(Number(selectedInvoice.gst_amount || 0) / 2).toLocaleString("en-IN", { minimumFractionDigits: 2 })}</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>State GST (SGST @ 9%):</span>
                  <span className="font-mono font-bold text-slate-800">₹{(Number(selectedInvoice.gst_amount || 0) / 2).toLocaleString("en-IN", { minimumFractionDigits: 2 })}</span>
                </div>
                <div className="flex justify-between text-slate-900 font-black text-sm pt-2 border-t border-slate-200">
                  <span>Gross Invoice Total (INR):</span>
                  <span className="text-indigo-700 text-base">₹{Number(selectedInvoice.gross_total || 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}</span>
                </div>
                <div className="flex justify-between text-amber-800 font-black text-xs pt-1">
                  <span>Current Outstanding Balance:</span>
                  <span className="text-amber-800">₹{Number(selectedInvoice.balance_due || 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}</span>
                </div>
              </div>
            </div>

            {/* Bank Remittance Details Box */}
            <div className="p-4 rounded-xl bg-teal-50/70 border border-teal-200 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <span className="text-[10px] font-black uppercase text-teal-800 block">Bank Wire Remittance Instructions:</span>
                <p className="font-bold text-teal-950 mt-0.5">
                  {landlordBank?.bank_name || "Commercial Bank"} · Current A/c {landlordBank?.account_number || "••••••••"} · IFSC {landlordBank?.ifsc_code || "••••••••"}
                </p>
                <p className="text-[11px] text-teal-700 font-medium">
                  Beneficiary: {landlordBank?.spv_name || selectedInvoice.landlord_name || brandName || companyName || "Commercial Landlord SPV"} · Remit via Corporate RTGS / NEFT
                </p>
              </div>
              <div className="sm:text-right shrink-0">
                <span className="px-2.5 py-1 rounded-md text-[10px] font-bold bg-white text-teal-800 border border-teal-200 font-mono">
                  {selectedInvoice.tds_policy?.sectionNote || "SAC 997212 (TDS Sec 194-I)"}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-3 pt-2 no-print">
              <a
                href={`/api/invoices/${selectedInvoice.id}/pdf?print=true&back=${encodeURIComponent("/portal/invoices")}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <Printer size={14} /> Open / Download Legal PDF
              </a>
              <button
                type="button"
                onClick={() => setSelectedInvoice(null)}
                className="flex-1 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Screen T-05: Raise Dispute Modal */}
      {disputeModalOpen && disputeInvoice && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl space-y-4 animate-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-base font-black text-slate-900">Raise Dispute on Invoice</h3>
                <p className="text-[11px] text-slate-400">
                  {disputeInvoice.invoice_number} · Outstanding: ₹{disputeInvoice.balance_due}
                </p>
              </div>
              <button
                onClick={() => setDisputeModalOpen(false)}
                className="p-1 rounded-xl text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {disputeSuccessMsg ? (
              <div className="p-6 text-center space-y-2">
                <CheckCircle2 size={36} className="text-emerald-500 mx-auto" />
                <h4 className="font-bold text-slate-900">Dispute Ticket Logged</h4>
                <p className="text-xs text-slate-500">{disputeSuccessMsg}</p>
              </div>
            ) : (
              <div className="space-y-3 text-xs">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Dispute Reason *</label>
                  <select
                    value={disputeReason}
                    onChange={(e) => setDisputeReason(e.target.value)}
                    className="w-full p-2.5 rounded-xl bg-slate-50 border border-slate-200 font-bold text-slate-800 outline-none"
                  >
                    <option value="wrong_rate">Wrong rate charged</option>
                    <option value="wrong_area">Wrong quantity / chargeable area</option>
                    <option value="meter_reading">Discrepancy in utility sub-meter reading</option>
                    <option value="already_paid">Already paid via bank RTGS/NEFT</option>
                    <option value="service_issue">Service defect / facility maintenance SLA breach</option>
                    <option value="other">Other billing discrepancy</option>
                  </select>
                </div>

                <div>
                  <label className="font-bold text-slate-700 block mb-1">Disputed Amount (₹)</label>
                  <input
                    type="number"
                    value={disputedAmount}
                    onChange={(e) => setDisputedAmount(e.target.value)}
                    className="w-full p-2.5 rounded-xl bg-slate-50 border border-slate-200 font-bold text-slate-800 outline-none"
                    placeholder="Enter disputed sum"
                  />
                </div>

                <div>
                  <label className="font-bold text-slate-700 block mb-1">
                    Detailed Explanation * <span className="text-slate-400 font-normal">(min 20 characters)</span>
                  </label>
                  <textarea
                    rows={4}
                    value={disputeDescription}
                    onChange={(e) => setDisputeDescription(e.target.value)}
                    placeholder="Explain the discrepancy in detail so our Finance team can review..."
                    className="w-full p-2.5 rounded-xl bg-slate-50 border border-slate-200 font-medium text-slate-800 outline-none leading-relaxed"
                  />
                  <span className="text-[10px] text-slate-400">
                    Characters: {disputeDescription.length}/20 minimum
                  </span>
                </div>

                <div className="p-3 rounded-xl bg-indigo-50/70 border border-indigo-200/60 text-[11px] text-indigo-900 space-y-1">
                  <p className="font-bold flex items-center gap-1.5">
                    <ShieldCheck size={14} className="text-indigo-600" /> 7-Day SLA Guarantee
                  </p>
                  <p className="text-indigo-800 leading-tight">
                    Disputed invoice balance will be marked under review and exempted from late payment penalty.
                  </p>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    onClick={() => setDisputeModalOpen(false)}
                    className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    disabled={submittingDispute}
                    onClick={handleSubmitDispute}
                    className="px-6 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <Send size={14} /> Submit Dispute
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Screen T-03: Payment Result Confirmation Screen */}
      {paymentResult && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full p-8 shadow-2xl text-center space-y-4 animate-in zoom-in-95 duration-150">
            <div className="w-16 h-16 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto shadow-xs">
              <CheckCircle2 size={36} />
            </div>

            <div>
              <h3 className="text-2xl font-black text-slate-900">Payment Successful!</h3>
              <p className="text-xs text-slate-500 mt-1">
                Ref: {paymentResult.payment_ref} · {paymentResult.date}
              </p>
            </div>

            <div className="text-4xl font-black text-slate-900">
              ₹{Number(paymentResult.amount_paid).toLocaleString("en-IN")}
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 text-left space-y-2 text-xs">
              <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 block">
                Applied Allocations
              </span>
              {paymentResult.allocations.map((alloc: any) => (
                <div key={alloc.allocation_id} className="flex justify-between items-center py-1">
                  <span className="font-bold text-slate-800">{alloc.invoice_number}</span>
                  <div className="text-right">
                    <span className="font-black text-emerald-600">
                      ₹{Number(alloc.amount_allocated_inr).toLocaleString("en-IN")}
                    </span>
                    <span className="text-[10px] text-slate-400 block">
                      Bal: ₹{Number(alloc.new_balance_due).toLocaleString("en-IN")}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            <p className="text-xs text-slate-400 font-medium">
              A digital receipt and Form 26AS acknowledgment will be sent to your billing email.
            </p>

            <div className="flex items-center gap-3 pt-2">
              <Link
                href="/portal/payments"
                className="flex-1 py-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs transition-colors"
              >
                View Receipts
              </Link>
              <button
                onClick={() => setPaymentResult(null)}
                className="flex-1 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs transition-colors cursor-pointer"
              >
                Back to Invoices
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Gateway Not Connected Informational Modal */}
      {gatewayNotConnectedModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 sm:p-7 shadow-2xl space-y-4 animate-in zoom-in-95 duration-150 text-center">
            <div className="w-14 h-14 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center mx-auto shadow-xs">
              <CreditCard size={28} />
            </div>
            <div className="space-y-1.5">
              <span className="inline-block text-[10px] font-black uppercase tracking-wider text-amber-800 bg-amber-100 border border-amber-200 px-2.5 py-0.5 rounded-full">
                Payment Gateway Not Configured
              </span>
              <h3 className="text-lg font-black text-slate-900">
                Online Gateway Inactive
              </h3>
              <p className="text-xs text-slate-500 leading-relaxed pt-1">
                The Property Owner has not enabled an online credit card or payment gateway for this commercial asset. For high-value commercial leases, payments must be remitted directly to the landlord&apos;s verified bank account via NEFT / RTGS wire transfer.
              </p>
            </div>

            <div className="pt-2 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => {
                  setGatewayNotConnectedModalOpen(false);
                  fetchLandlordBankDetails();
                  setNetBankingModalOpen(true);
                }}
                className="w-full py-3 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7267] text-white font-bold text-xs flex items-center justify-center gap-2 shadow-md cursor-pointer transition"
              >
                <Landmark size={15} /> Pay via Direct Bank Wire (NEFT / RTGS)
              </button>
              <button
                type="button"
                onClick={() => setGatewayNotConnectedModalOpen(false)}
                className="w-full py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold text-xs transition cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Screen T-02 / T-03: Direct Net Banking Modal */}
      {netBankingModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-xl w-full p-6 sm:p-7 shadow-2xl space-y-5 animate-in zoom-in-95 duration-150 max-h-[92vh] overflow-y-auto">
            {/* Header */}
            <div className="flex items-start justify-between pb-3 border-b border-slate-100">
              <div>
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider bg-teal-50 text-teal-800 border border-teal-200">
                    Direct Settlement
                  </span>
                  <span className="text-xs font-bold text-slate-400">Owner Bank Transfer</span>
                </div>
                <h3 className="text-lg font-black text-slate-900 mt-1">
                  Pay via Net Banking (NEFT / RTGS / IMPS)
                </h3>
                <p className="text-xs text-slate-500">
                  Transfer rent directly to the Property Owner&apos;s verified bank account and record your UTR number for automated reconciliation.
                </p>
              </div>
              <button
                onClick={() => setNetBankingModalOpen(false)}
                className="p-1 rounded-xl text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {/* Landlord Verified Bank Details Box */}
            <div className="bg-gradient-to-br from-teal-50/70 to-emerald-50/40 border border-teal-200/80 rounded-2xl p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-black uppercase tracking-wider text-teal-900 flex items-center gap-1.5">
                  <Landmark size={14} className="text-[#0F8B7D]" />
                  Beneficiary (Landlord) Bank Account
                </span>
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${landlordBankDetails?.bankAccountNumber ? "text-teal-700 bg-teal-100/70" : "text-amber-800 bg-amber-100"}`}>
                  {landlordBankDetails?.bankAccountNumber ? "Verified SPV Account" : "Pending Owner Setup"}
                </span>
              </div>

              {landlordBankDetails?.bankAccountNumber ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="bg-white/80 p-2.5 rounded-xl border border-teal-100">
                    <span className="text-[10px] font-bold text-slate-400 block">Account Name / Beneficiary</span>
                    <div className="flex items-center justify-between gap-1 mt-0.5">
                      <span className="font-bold text-slate-900 truncate">
                        {landlordBankDetails?.name || landlordBankDetails?.spv_name || landlordBankDetails?.legal_name || "Beneficiary SPV"}
                      </span>
                      {(landlordBankDetails?.name || landlordBankDetails?.spv_name || landlordBankDetails?.legal_name) && (
                        <button
                          type="button"
                          onClick={() => handleCopy(landlordBankDetails.name || landlordBankDetails.spv_name || landlordBankDetails.legal_name, "name")}
                          className="p-1 text-slate-400 hover:text-teal-700"
                          title="Copy"
                        >
                          {copiedField === "name" ? <Check size={12} className="text-teal-700" /> : <Copy size={12} />}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="bg-white/80 p-2.5 rounded-xl border border-teal-100">
                    <span className="text-[10px] font-bold text-slate-400 block">Bank Name</span>
                    <div className="flex items-center justify-between gap-1 mt-0.5">
                      <span className="font-bold text-slate-900 truncate">
                        {landlordBankDetails?.bankName || landlordBankDetails?.bank_name || "—"}
                      </span>
                      {(landlordBankDetails?.bankName || landlordBankDetails?.bank_name) && (
                        <button
                          type="button"
                          onClick={() => handleCopy(landlordBankDetails.bankName || landlordBankDetails.bank_name, "bankName")}
                          className="p-1 text-slate-400 hover:text-teal-700"
                          title="Copy"
                        >
                          {copiedField === "bankName" ? <Check size={12} className="text-teal-700" /> : <Copy size={12} />}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="bg-white/80 p-2.5 rounded-xl border border-teal-100">
                    <span className="text-[10px] font-bold text-slate-400 block">Account Number</span>
                    <div className="flex items-center justify-between gap-1 mt-0.5">
                      <span className="font-mono font-black text-slate-900 text-sm tracking-wider">
                        {landlordBankDetails?.bankAccountNumber || landlordBankDetails?.account_number}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy(landlordBankDetails.bankAccountNumber || landlordBankDetails.account_number, "account")}
                        className="p-1 text-slate-400 hover:text-teal-700"
                        title="Copy"
                      >
                        {copiedField === "account" ? <Check size={12} className="text-teal-700" /> : <Copy size={12} />}
                      </button>
                    </div>
                  </div>

                  <div className="bg-white/80 p-2.5 rounded-xl border border-teal-100">
                    <span className="text-[10px] font-bold text-slate-400 block">IFSC Code</span>
                    <div className="flex items-center justify-between gap-1 mt-0.5">
                      <span className="font-mono font-black text-teal-800 text-sm tracking-wider">
                        {landlordBankDetails?.bankIfscCode || landlordBankDetails?.ifsc_code || "—"}
                      </span>
                      {(landlordBankDetails?.bankIfscCode || landlordBankDetails?.ifsc_code) && (
                        <button
                          type="button"
                          onClick={() => handleCopy(landlordBankDetails.bankIfscCode || landlordBankDetails.ifsc_code, "ifsc")}
                          className="p-1 text-slate-400 hover:text-teal-700"
                          title="Copy"
                        >
                          {copiedField === "ifsc" ? <Check size={12} className="text-teal-700" /> : <Copy size={12} />}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 text-xs font-medium space-y-2.5">
                  <div>
                    <p className="font-bold">Property Owner has not added bank details yet</p>
                    <p className="text-[11px] text-amber-800 mt-0.5">
                      Ask the Property Owner to configure their beneficiary account &amp; IFSC so you can transfer rent directly via Net Banking (NEFT / RTGS / IMPS).
                    </p>
                  </div>
                  {bankRequestNotice ? (
                    <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold">
                      {bankRequestNotice}
                    </div>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={requestingBankDetails}
                      onClick={async () => {
                        try {
                          setRequestingBankDetails(true);
                          setBankRequestNotice(null);
                          const occId = getActiveOccupantId();
                          const res = await fetch("/api/portal/payments/request-bank-details", {
                            method: "POST",
                            headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
                            body: JSON.stringify({
                              ...(occId ? { occupant_id: occId } : {}),
                              invoice_ids: Array.from(selectedIds),
                              amount_inr: finalPayAmount,
                            }),
                          });
                          const j = await res.json().catch(() => ({}));
                          if (!res.ok) throw new Error(j.error || "Failed to send request");
                          if (j.already_configured && j.bank_details?.bankAccountNumber) {
                            await fetchLandlordBankDetails();
                            setBankRequestNotice("Owner bank details are now loaded!");
                          } else {
                            setBankRequestNotice(j.message || "Request sent to Property Owner!");
                          }
                        } catch (err: any) {
                          alert(err?.message || "Could not send bank details request");
                        } finally {
                          setRequestingBankDetails(false);
                        }
                      }}
                      className="px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11px] transition cursor-pointer disabled:opacity-50"
                    >
                      {requestingBankDetails ? "Sending Request..." : "Request Bank Details from Owner"}
                    </button>
                    <button
                      type="button"
                      onClick={() => fetchLandlordBankDetails()}
                      className="px-3 py-2 rounded-lg bg-white hover:bg-slate-50 border border-amber-300 text-amber-900 font-bold text-[11px] transition cursor-pointer"
                    >
                      Refresh Bank Details
                    </button>
                  </div>
                </div>
              )}

              {landlordBankDetails?.upiId && (
                <div className="flex items-center justify-between bg-white/90 px-3 py-2 rounded-xl border border-teal-100 text-xs">
                  <span className="text-slate-500 font-semibold">Or via Corporate UPI / VPA:</span>
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono font-bold text-slate-800">{landlordBankDetails.upiId}</span>
                    <button
                      type="button"
                      onClick={() => handleCopy(landlordBankDetails.upiId, "upi")}
                      className="p-1 text-slate-400 hover:text-teal-700"
                    >
                      {copiedField === "upi" ? <Check size={12} className="text-teal-700" /> : <Copy size={12} />}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Transfer Submission Form */}
            <div className="space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Transfer Amount (INR)</label>
                  <input
                    type="text"
                    disabled
                    value={`₹${finalPayAmount.toLocaleString("en-IN")}`}
                    className="w-full p-2.5 rounded-xl bg-slate-100 border border-slate-200 font-black text-slate-900 text-sm outline-none cursor-not-allowed"
                  />
                </div>

                <div>
                  <label className="font-bold text-slate-700 block mb-1">Payment Channel *</label>
                  <select
                    value={transferMethod}
                    onChange={(e) => setTransferMethod(e.target.value)}
                    className="w-full p-2.5 rounded-xl bg-slate-50 border border-slate-200 font-bold text-slate-800 outline-none"
                  >
                    <option value="NEFT">NEFT (National Electronic Fund)</option>
                    <option value="RTGS">RTGS (Real-Time Gross Settlement)</option>
                    <option value="IMPS">IMPS (Immediate Payment)</option>
                    <option value="UPI">Corporate UPI</option>
                    <option value="BANK_TRANSFER">Direct Account Transfer</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">
                    Bank UTR / Transaction Ref *
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. UTR / Bank Reference Number"
                    value={utrNumber}
                    onChange={(e) => setUtrNumber(e.target.value)}
                    className="w-full p-2.5 rounded-xl bg-white border border-slate-300 font-mono font-bold text-slate-900 outline-none focus:border-teal-600 focus:ring-1 focus:ring-teal-600"
                  />
                  <span className="text-[10px] text-slate-400 mt-0.5 block">
                    Found on your bank debit receipt or SMS confirmation.
                  </span>
                </div>

                <div>
                  <label className="font-bold text-slate-700 block mb-1">
                    Your Remitting Bank Name
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. ICICI Bank, SBI, Axis"
                    value={remittingBank}
                    onChange={(e) => setRemittingBank(e.target.value)}
                    className="w-full p-2.5 rounded-xl bg-white border border-slate-300 font-bold text-slate-800 outline-none focus:border-teal-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Payment Date</label>
                  <input
                    type="date"
                    value={transferDate}
                    onChange={(e) => setTransferDate(e.target.value)}
                    className="w-full p-2.5 rounded-xl bg-white border border-slate-300 font-bold text-slate-800 outline-none focus:border-teal-600"
                  />
                </div>

                <div>
                  <label className="font-bold text-slate-700 block mb-1">Remarks / Note (Optional)</label>
                  <input
                    type="text"
                    placeholder="e.g. Monthly lease rent & CAM transfer"
                    value={transferNotes}
                    onChange={(e) => setTransferNotes(e.target.value)}
                    className="w-full p-2.5 rounded-xl bg-white border border-slate-300 font-bold text-slate-800 outline-none focus:border-teal-600"
                  />
                </div>
              </div>
            </div>

            {/* Modal Actions */}
            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setNetBankingModalOpen(false)}
                className="px-5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submittingTransfer || !utrNumber.trim()}
                onClick={handleSubmitNetBankingTransfer}
                className="px-6 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7267] text-white font-bold text-xs flex items-center gap-2 cursor-pointer transition-colors shadow-md disabled:opacity-50"
              >
                <Check size={14} />
                {submittingTransfer ? "Recording Transfer..." : "Submit Bank Transfer & UTR"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Screen T-03: Executive Certified Net Banking Receipt Modal with Brand Logo */}
      {netBankingSuccessResult && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-xl w-full p-6 sm:p-8 shadow-2xl space-y-5 animate-in zoom-in-95 duration-150 max-h-[92vh] overflow-y-auto border border-slate-200">
            {/* Receipt Letterhead with Brand Logo */}
            <div className="flex items-center justify-between pb-4 border-b border-slate-100">
              <div className="flex items-center gap-3">
                {brandLogo ? (
                  <div className="w-14 h-14 rounded-2xl border border-slate-200 bg-white p-1 flex items-center justify-center shrink-0 shadow-2xs">
                    <img src={brandLogo} alt="Company Logo" className="max-h-full max-w-full object-contain" />
                  </div>
                ) : (
                  <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-emerald-600 to-teal-500 text-white flex items-center justify-center font-black text-lg shrink-0 shadow-2xs">
                    {(brandName || companyName || "Commercial Property Asset SPV").charAt(0).toUpperCase()}
                  </div>
                )}
                <div>
                  <h3 className="text-base font-black text-slate-900 tracking-tight leading-tight">
                    {brandName || companyName || "Commercial Property Asset SPV"}
                  </h3>
                  <p className="text-xs text-slate-500 font-medium">
                    Commercial Property Asset SPV · Operations
                  </p>
                  {(selectedInvoice as any)?.landlord_gstin ? (
                    <p className="text-[10px] font-mono text-slate-400">
                      GSTIN: {(selectedInvoice as any).landlord_gstin}
                    </p>
                  ) : null}
                </div>
              </div>

              <div className="text-right">
                <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider bg-amber-50 text-amber-900 border border-amber-300 block">
                  Pending Verification
                </span>
                <span className="text-[10px] font-mono font-bold text-slate-400 block mt-1">
                  {netBankingSuccessResult.payment_id || `UTR-${netBankingSuccessResult.utr?.slice(-6) || "SUBMIT"}`}
                </span>
              </div>
            </div>

            {/* Receipt Summary Card */}
            <div className="bg-amber-50/70 border border-amber-200 rounded-2xl p-5 text-center space-y-1">
              <span className="text-[11px] font-bold uppercase tracking-wider text-amber-900">
                Bank Wire UTR Proof Submitted
              </span>
              <div className="text-3xl font-black text-amber-950">
                ₹{Number(netBankingSuccessResult.amount).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
              </div>
              <p className="text-xs text-amber-800 font-medium">
                Pending Property Owner / Finance bank statement reconciliation
              </p>
            </div>

            {/* Detailed Transaction Ledger Table */}
            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 text-xs space-y-2.5">
              <div className="flex justify-between items-center py-1 border-b border-slate-200/60">
                <span className="text-slate-500 font-semibold">Tenant / Payee:</span>
                <span className="font-bold text-slate-900">{tenantDisplayName || "Commercial Tenant"}</span>
              </div>

              <div className="flex justify-between items-center py-1 border-b border-slate-200/60">
                <span className="text-slate-500 font-semibold">Demised Premises:</span>
                <span className="font-bold text-slate-800">{selectedInvoice ? `${selectedInvoice.space_name || "Demised Premises"}${selectedInvoice.property_name ? `, ${selectedInvoice.property_name}` : ""}` : "Demised Commercial Workspace"}</span>
              </div>

              <div className="flex justify-between items-center py-1 border-b border-slate-200/60">
                <span className="text-slate-500 font-semibold">Transaction / UTR Reference:</span>
                <span className="font-mono font-bold text-slate-900 bg-white px-2 py-0.5 rounded border border-slate-200">
                  {netBankingSuccessResult.utr}
                </span>
              </div>

              <div className="flex justify-between items-center py-1 border-b border-slate-200/60">
                <span className="text-slate-500 font-semibold">Payment Channel:</span>
                <span className="font-bold text-slate-800 uppercase">{netBankingSuccessResult.method}</span>
              </div>

              <div className="flex justify-between items-center py-1 border-b border-slate-200/60">
                <span className="text-slate-500 font-semibold">Remitted Into Account:</span>
                <span className="font-mono font-bold text-slate-900">
                  {landlordBank?.bank_name || "Commercial Bank"} · A/c {landlordBank?.account_number || "••••••••"}
                </span>
              </div>

              <div className="flex justify-between items-center py-1 border-b border-slate-200/60">
                <span className="text-slate-500 font-semibold">Transfer Date:</span>
                <span className="font-bold text-slate-800">{netBankingSuccessResult.date}</span>
              </div>

              <div className="flex justify-between items-center py-1">
                <span className="text-slate-500 font-semibold">Reconciliation Status:</span>
                <span className="px-2 py-0.5 rounded text-[10px] font-black bg-amber-100 text-amber-900 border border-amber-300">
                  Pending Owner Verification
                </span>
              </div>
            </div>

            {/* Statutory Compliance Footer Strip */}
            <div className="p-3 bg-white rounded-xl border border-slate-200 flex items-center justify-between text-[11px] text-slate-500">
              <span className="flex items-center gap-1.5 font-semibold text-slate-700">
                <Clock size={14} className="text-amber-600" />
                Invoice marks PAID after Owner confirms bank credit
              </span>
              <span className="font-mono text-[10px] text-slate-400">Rule 46 CGST Compliant</span>
            </div>

            {/* Actions */}
            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => window.print()}
                className="flex-1 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <Printer size={14} /> Print Receipt
              </button>
              <Link
                href="/portal/payments"
                className="flex-1 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs flex items-center justify-center transition-colors"
              >
                View in Ledger
              </Link>
              <button
                type="button"
                onClick={() => setNetBankingSuccessResult(null)}
                className="flex-1 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7267] text-white font-bold text-xs transition-colors cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function TenantInvoicesPage() {
  return (
    <Suspense
      fallback={
        <div className="flex flex-col items-center justify-center min-h-[50vh] gap-3">
          <div className="w-8 h-8 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin" />
          <p className="text-xs font-bold text-slate-500">Loading Invoices & Settlements...</p>
        </div>
      }
    >
      <TenantInvoicesContent />
    </Suspense>
  );
}

