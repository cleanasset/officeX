"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import {
  X,
  FileText,
  Plus,
  Trash2,
  CheckCircle2,
  Clock,
  AlertTriangle,
  ExternalLink,
  ShieldCheck,
  Send,
  Calendar,
  Sparkles,
  Lock,
} from "lucide-react";
import { getClientAuthHeaders, isClientSuperAdminSync } from "@/lib/auth-storage";
import {
  addDaysYmd,
  addMonthsYmd,
  computeContractFinancialSummary,
  diffDaysInclusiveYmd,
  getCycleMonthsFromFrequency,
  parseLocalYmd,
  syncContractLockIn,
  type TdsPolicyConfig,
} from "@/lib/rent-roll/billing/lease-financial-engine";

interface AgreementCustomClause {
  id?: string;
  clauseTitle: string;
  clauseText: string;
}

interface AgreementEditorModalProps {
  contractId: string | null;
  contractCode?: string;
  tenantName?: string;
  propertyName?: string;
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  isAdmin?: boolean;
}

interface CurrentContractTerms {
  start_date: string;
  end_date: string;
  commencement_date: string;
  fitout_days: number;
  cam_payable_during_fitout: boolean;
  lock_in_months: number;
  lock_in_commencement: "handover" | "rcd";
  notice_period_days: number;
  escalation_pct: number;
  escalation_frequency: string;
  escalation_anchor: "start" | "rcd";
  payment_terms?: string;
  stamp_duty_sharing?: string;
  car_parking_slots?: number;
  two_wheeler_slots?: number;
}

interface ContractFinancialContext {
  monthly_base_rent?: number;
  monthly_cam?: number;
  monthly_parking?: number;
  monthly_utility?: number;
  security_deposit?: number;
  tds_policy?: Partial<TdsPolicyConfig> | null;
}

const PRESET_CLAUSES: Array<{ title: string; text: string }> = [
  {
    title: "Corporate Facade & Signage Rights",
    text: "The Lessee shall be entitled to install its corporate branding name board and directory signage at the designated facade location, main entrance directory, and unit entry door at its own expense, strictly complying with building architectural norms.",
  },
  {
    title: "100% DG Power Backup & SLA",
    text: "The Lessor covenants to maintain continuous 100% DG power backup to the Demised Premises through dual-source automated changeover within 60 seconds of any grid failure. Maintenance of generators shall be governed by comprehensive annual AMCs.",
  },
  {
    title: "Permitted Affiliate & Group Entity Occupancy",
    text: "The Lessee is permitted to allow its bona-fide subsidiaries, parent corporation, or 100% affiliate operating companies to utilize workstations within the Demised Premises without treating the same as an unauthorized sub-lease.",
  },
  {
    title: "Right of First Refusal (ROFR) for Additional Space",
    text: "In the event any contiguous office unit or floor on the same building becomes vacant during the subsistence of this lease, the Lessor shall first offer the same in writing to the Lessee on prevailing market commercial terms before offering to third parties.",
  },
  {
    title: "Handover Reinstatement Condition",
    text: "Upon vacation or expiration of this lease, the Lessee shall hand over the Demised Premises in broom-clean condition with all built-in air-conditioning ducts and standard civil walls intact, normal wear and tear excepted.",
  },
];

export default function AgreementEditorModal({
  contractId,
  contractCode,
  tenantName,
  propertyName,
  isOpen,
  onClose,
  onSuccess,
  isAdmin,
}: AgreementEditorModalProps) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<"none" | "pending_admin_approval" | "approved" | "rejected">("none");
  const [activeTab, setActiveTab] = useState<"terms" | "clauses" | "special">("terms");
  const [feedbackBanner, setFeedbackBanner] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [rejectionReason, setRejectionReason] = useState<string>("");
  const [contractVersion, setContractVersion] = useState<number>(1);
  const [contractStatus, setContractStatus] = useState<string>("active");

  // Baseline terms & financial context fetched from DB for live diff & preview
  const [currentTerms, setCurrentTerms] = useState<CurrentContractTerms | null>(null);
  const [financialContext, setFinancialContext] = useState<ContractFinancialContext | null>(null);

  // Lease Dates & Billing Schedule Form Fields
  const [startDate, setStartDate] = useState<string>("");
  const [endDate, setEndDate] = useState<string>("");
  const [commencementDate, setCommencementDate] = useState<string>("");
  const [fitoutPeriodDays, setFitoutPeriodDays] = useState<number>(0);
  const [camPayableDuringFitout, setCamPayableDuringFitout] = useState<boolean>(false);
  const [lockInMonths, setLockInMonths] = useState<number>(0);
  const [lockInCommencement, setLockInCommencement] = useState<"handover" | "rcd">("handover");
  const [noticePeriodDays, setNoticePeriodDays] = useState<number>(0);
  const [escalationPct, setEscalationPct] = useState<number>(0);
  const [escalationFrequency, setEscalationFrequency] = useState<string>("Annual");
  const [escalationAnchor, setEscalationAnchor] = useState<"start" | "rcd">("start");
  const [summaryNotes, setSummaryNotes] = useState<string>("");

  // Legal Execution & Operational Fields
  const [executionCity, setExecutionCity] = useState("Ahmedabad");
  const [executionState, setExecutionState] = useState("Gujarat");
  const [lessorBoardResolution, setLessorBoardResolution] = useState("");
  const [lesseeBoardResolution, setLesseeBoardResolution] = useState("");
  const [paymentDueDate, setPaymentDueDate] = useState("5th day of each English calendar month");
  const [penalInterestPct, setPenalInterestPct] = useState<number>(18);
  const [carParkingSlots, setCarParkingSlots] = useState<number>(0);
  const [twoWheelerSlots, setTwoWheelerSlots] = useState<number>(0);
  const [stampDutySharing, setStampDutySharing] = useState("Shared equally (50:50) between Lessor and Lessee");
  const [eStampReserveSpace, setEStampReserveSpace] = useState(false);
  const [customClauses, setCustomClauses] = useState<AgreementCustomClause[]>([]);
  const [specialConditions, setSpecialConditions] = useState("");
  const [submittedAt, setSubmittedAt] = useState<string | null>(null);
  const [submittedBy, setSubmittedBy] = useState<string | null>(null);

  const effectiveIsAdmin =
    isAdmin === true && typeof window !== "undefined" && isClientSuperAdminSync();

  const fetchRevision = useCallback(async () => {
    if (!contractId) return;
    try {
      await Promise.resolve();
      setFeedbackBanner(null);
      setLoading(true);
      const res = await fetch(`/api/contracts/${contractId}/agreement-revision`, {
        headers: getClientAuthHeaders(),
        credentials: "include",
      });
      if (res.ok) {
        const json = await res.json();
        const ct = json.currentTerms || null;
        const rev = json.revision;
        setCurrentTerms(ct);
        setFinancialContext(json.financialContext || null);
        setContractVersion(json.version || 1);
        setContractStatus(json.contractStatus || "active");

        const isPendingRev = rev && rev.status === "pending_admin_approval";

        // Populate dates & financial schedule from pending revision (if pending) or live contract snapshot
        setStartDate((isPendingRev && rev.startDate) || ct?.start_date || "");
        setEndDate((isPendingRev && rev.endDate) || ct?.end_date || "");
        setCommencementDate((isPendingRev && rev.commencementDate) || ct?.commencement_date || "");
        setFitoutPeriodDays(
          isPendingRev && rev.fitoutPeriodDays !== undefined
            ? Number(rev.fitoutPeriodDays)
            : Number(ct?.fitout_days ?? 0)
        );
        setCamPayableDuringFitout(
          isPendingRev && rev.camPayableDuringFitout !== undefined
            ? Boolean(rev.camPayableDuringFitout)
            : Boolean(ct?.cam_payable_during_fitout)
        );
        setLockInMonths(
          isPendingRev && rev.lockInMonths !== undefined
            ? Number(rev.lockInMonths)
            : Number(ct?.lock_in_months ?? 0)
        );
        setLockInCommencement(
          isPendingRev && rev.lockInCommencement
            ? rev.lockInCommencement
            : ct?.lock_in_commencement || "handover"
        );
        setNoticePeriodDays(
          isPendingRev && rev.noticePeriodDays !== undefined
            ? Number(rev.noticePeriodDays)
            : Number(ct?.notice_period_days ?? 0)
        );
        setEscalationPct(
          isPendingRev && rev.escalationPct !== undefined
            ? Number(rev.escalationPct)
            : Number(ct?.escalation_pct ?? 0)
        );
        setEscalationFrequency(
          (isPendingRev && rev.escalationFrequency) || ct?.escalation_frequency || "Annual"
        );
        setEscalationAnchor(
          (isPendingRev && rev.escalationAnchor) || ct?.escalation_anchor || "start"
        );
        setPaymentDueDate(
          (isPendingRev && rev.paymentDueDate) || ct?.payment_terms || "5th day of each English calendar month"
        );
        setStampDutySharing(
          (isPendingRev && rev.stampDutySharing) || ct?.stamp_duty_sharing || "Shared equally (50:50) between Lessor and Lessee"
        );
        setCarParkingSlots(
          isPendingRev && rev.carParkingSlots !== undefined
            ? Number(rev.carParkingSlots)
            : Number(ct?.car_parking_slots ?? 0)
        );
        setTwoWheelerSlots(
          isPendingRev && rev.twoWheelerSlots !== undefined
            ? Number(rev.twoWheelerSlots)
            : Number(ct?.two_wheeler_slots ?? 0)
        );

        if (rev && rev.status && rev.status !== "none") {
          setStatus(rev.status);
          if (rev.executionCity) setExecutionCity(rev.executionCity);
          if (rev.executionState) setExecutionState(rev.executionState);
          if (rev.lessorBoardResolution) setLessorBoardResolution(rev.lessorBoardResolution);
          if (rev.lesseeBoardResolution) setLesseeBoardResolution(rev.lesseeBoardResolution);
          if (rev.penalInterestPct !== undefined) setPenalInterestPct(rev.penalInterestPct);
          if (rev.eStampReserveSpace !== undefined) setEStampReserveSpace(rev.eStampReserveSpace);
          if (rev.customClauses && Array.isArray(rev.customClauses)) setCustomClauses(rev.customClauses);
          if (rev.specialConditions) setSpecialConditions(rev.specialConditions);
          if (rev.summaryNotes) setSummaryNotes(isPendingRev ? rev.summaryNotes : "");
          if (rev.rejectionReason) setRejectionReason(rev.rejectionReason);
          if (rev.submittedAt) setSubmittedAt(rev.submittedAt);
          if (rev.submittedBy) setSubmittedBy(rev.submittedBy);
        } else {
          setStatus("none");
          setSummaryNotes("");
          setRejectionReason("");
        }
      }
    } catch (e) {
      console.error("Error fetching revision:", e);
    } finally {
      setLoading(false);
    }
  }, [contractId]);

  // Load current contract baseline & any revision on open
  useEffect(() => {
    if (!isOpen || !contractId) return;
    let cancelled = false;
    Promise.resolve().then(() => {
      if (!cancelled) void fetchRevision();
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, contractId, fetchRevision]);

  // Synchronized date handlers so Start Date, Fit-out Days, and RCD never go out of sync
  const handleStartDateChange = (nextStart: string) => {
    setStartDate(nextStart);
    if (parseLocalYmd(nextStart)) {
      const nextRcd = fitoutPeriodDays > 0 ? addDaysYmd(nextStart, fitoutPeriodDays) : nextStart;
      setCommencementDate(nextRcd);
    }
  };

  const handleFitoutDaysChange = (rawVal: string) => {
    const days = Math.max(0, Math.trunc(Number(rawVal) || 0));
    setFitoutPeriodDays(days);
    if (parseLocalYmd(startDate)) {
      const nextRcd = days > 0 ? addDaysYmd(startDate, days) : startDate;
      setCommencementDate(nextRcd);
    }
  };

  const handleCommencementDateChange = (nextRcd: string) => {
    setCommencementDate(nextRcd);
    if (parseLocalYmd(startDate) && parseLocalYmd(nextRcd)) {
      const computedFitout =
        nextRcd > startDate ? Math.max(0, diffDaysInclusiveYmd(startDate, nextRcd) - 1) : 0;
      setFitoutPeriodDays(computedFitout);
    }
  };

  const liveLockSync = useMemo(() => {
    return syncContractLockIn({
      startDate,
      endDate,
      fitoutDays: fitoutPeriodDays,
      lockInCommencement,
      currentLockInMonths: lockInMonths,
      explicitZero: lockInMonths === 0,
    });
  }, [startDate, endDate, fitoutPeriodDays, lockInCommencement, lockInMonths]);

  const liveFinancialPreview = useMemo(() => {
    const fc = financialContext || {};
    return computeContractFinancialSummary({
      startDate,
      endDate,
      fitoutDays: fitoutPeriodDays,
      camPayableDuringFitout,
      monthlyRent: Number(fc.monthly_base_rent || 0),
      camMonthly: Number(fc.monthly_cam || 0),
      carParkingMonthly: Number(fc.monthly_parking || 0),
      twoWheelerMonthly: 0,
      fixedUtilityMonthly: Number(fc.monthly_utility || 0),
      securityDeposit: Number(fc.security_deposit || 0),
      gstRatePercent: 18,
      tdsPolicy: fc.tds_policy || undefined,
      escalationPct,
      escalationFrequency,
      escalationStartDate:
        escalationAnchor === "rcd" && parseLocalYmd(commencementDate)
          ? addMonthsYmd(commencementDate, getCycleMonthsFromFrequency(escalationFrequency))
          : undefined,
    });
  }, [
    financialContext,
    startDate,
    endDate,
    fitoutPeriodDays,
    camPayableDuringFitout,
    escalationPct,
    escalationFrequency,
    escalationAnchor,
    commencementDate,
  ]);

  const hasDateOrTermChanges = useMemo(() => {
    if (!currentTerms) return false;
    return (
      startDate !== currentTerms.start_date ||
      endDate !== currentTerms.end_date ||
      commencementDate !== currentTerms.commencement_date ||
      Number(fitoutPeriodDays) !== Number(currentTerms.fitout_days) ||
      Boolean(camPayableDuringFitout) !== Boolean(currentTerms.cam_payable_during_fitout) ||
      Number(lockInMonths) !== Number(currentTerms.lock_in_months) ||
      Number(noticePeriodDays) !== Number(currentTerms.notice_period_days) ||
      Number(escalationPct) !== Number(currentTerms.escalation_pct) ||
      escalationFrequency !== currentTerms.escalation_frequency
    );
  }, [
    currentTerms,
    startDate,
    endDate,
    commencementDate,
    fitoutPeriodDays,
    camPayableDuringFitout,
    lockInMonths,
    noticePeriodDays,
    escalationPct,
    escalationFrequency,
  ]);

  const handleAddClause = (preset?: { title: string; text: string }) => {
    setCustomClauses((prev) => [
      ...prev,
      {
        id: `clause_${Date.now()}`,
        clauseTitle: preset ? preset.title : `Additional Covenant ${prev.length + 1}`,
        clauseText: preset ? preset.text : "",
      },
    ]);
  };

  const handleUpdateClause = (index: number, field: "clauseTitle" | "clauseText", value: string) => {
    setCustomClauses((prev) => {
      const copy = [...prev];
      copy[index] = { ...copy[index], [field]: value };
      return copy;
    });
  };

  const handleRemoveClause = (index: number) => {
    setCustomClauses((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleSubmitForApproval = async () => {
    if (!contractId) return;
    setFeedbackBanner(null);

    if (!parseLocalYmd(startDate) || !parseLocalYmd(endDate)) {
      setFeedbackBanner({ type: "error", text: "Please enter valid Lease Start Date and Expiry Date." });
      return;
    }
    if (startDate >= endDate) {
      setFeedbackBanner({ type: "error", text: "Lease Start Date must be strictly before Lease Expiry Date." });
      return;
    }
    if (commencementDate && commencementDate < startDate) {
      setFeedbackBanner({ type: "error", text: "Rent Commencement Date cannot be earlier than Lease Start Date." });
      return;
    }
    if (commencementDate && commencementDate > endDate) {
      setFeedbackBanner({ type: "error", text: "Rent Commencement Date cannot be after Lease Expiry Date." });
      return;
    }

    try {
      setSaving(true);
      const payload = {
        startDate,
        endDate,
        commencementDate: commencementDate || startDate,
        fitoutPeriodDays,
        camPayableDuringFitout,
        lockInMonths,
        lockInCommencement,
        noticePeriodDays,
        escalationPct,
        escalationFrequency,
        escalationAnchor,
        executionCity,
        executionState,
        lessorBoardResolution,
        lesseeBoardResolution,
        paymentDueDate,
        penalInterestPct,
        carParkingSlots,
        twoWheelerSlots,
        stampDutySharing,
        eStampReserveSpace,
        customClauses,
        specialConditions,
        summaryNotes: summaryNotes.trim() || "Owner requested lease date / commercial term amendment",
        submittedBy:
          typeof window !== "undefined"
            ? localStorage.getItem("officex_user_email") || "Property Owner"
            : "Property Owner",
      };

      const res = await fetch(`/api/contracts/${contractId}/agreement-revision`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        credentials: "include",
        body: JSON.stringify(payload),
      });

      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success) {
        setStatus("pending_admin_approval");
        setSubmittedAt(json.revision?.submittedAt || new Date().toISOString());
        setSubmittedBy(json.revision?.submittedBy || payload.submittedBy);
        setFeedbackBanner({
          type: "success",
          text: "Amendment submitted to OfficeX Admin! Live contract dates & Rent Roll remain locked until Admin approves.",
        });
        if (onSuccess) onSuccess();
      } else {
        setFeedbackBanner({
          type: "error",
          text: json.error || "Failed to submit contract amendment request.",
        });
      }
    } catch (e: unknown) {
      setFeedbackBanner({
        type: "error",
        text: e instanceof Error ? e.message : "Network error submitting revision.",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleAdminDecision = async (action: "approve" | "reject") => {
    if (!contractId) return;
    setFeedbackBanner(null);
    try {
      setSaving(true);
      const res = await fetch(`/api/contracts/${contractId}/agreement-revision`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        credentials: "include",
        body: JSON.stringify({
          action,
          rejectionReason:
            action === "reject"
              ? rejectionReason.trim() || "Changes not approved by OfficeX Admin"
              : undefined,
        }),
      });

      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success) {
        setStatus(action === "approve" ? "approved" : "rejected");
        setFeedbackBanner({
          type: action === "approve" ? "success" : "error",
          text:
            json.message ||
            (action === "approve"
              ? "Revision approved and contract schedules recalculated."
              : "Revision rejected."),
        });
        await fetchRevision();
        if (onSuccess) onSuccess();
      } else {
        setFeedbackBanner({
          type: "error",
          text: json.error || "Failed to process Admin approval action.",
        });
      }
    } catch (e: unknown) {
      setFeedbackBanner({
        type: "error",
        text: e instanceof Error ? e.message : "Error processing Admin action.",
      });
    } finally {
      setSaving(false);
    }
  };

  const handlePreviewPdf = () => {
    if (!contractId) return;
    window.open(`/api/contracts/${contractId}/pdf?preview=true&subscribed=true`, "_blank");
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-teal-700 flex items-center justify-center text-white shadow-xs">
              <FileText size={18} />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Edit Contract Dates, Commercial Terms &amp; Clauses
              </h2>
              <p className="text-xs text-slate-500">
                Contract: <span className="font-semibold text-slate-700">{contractCode || "—"}</span> · v{contractVersion} ·{" "}
                <span className="capitalize font-semibold">{contractStatus.replace(/_/g, " ")}</span> · Tenant:{" "}
                <span className="font-semibold text-slate-700">{tenantName || "Corporate Occupant"}</span>
                {propertyName ? ` · ${propertyName}` : ""}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {status === "approved" && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                <CheckCircle2 size={13} />
                Last Revision Approved
              </span>
            )}
            {status === "pending_admin_approval" && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-900 border border-amber-300 animate-pulse">
                <Clock size={13} />
                Pending Admin Approval
              </span>
            )}
            {status === "rejected" && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-rose-100 text-rose-800 border border-rose-300">
                <AlertTriangle size={13} />
                Revision Rejected
              </span>
            )}
            {status === "none" && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-slate-200 text-slate-700">
                <Lock size={11} />
                Admin-Locked Contract
              </span>
            )}

            <button
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg transition cursor-pointer"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Governance Notice Banner */}
        <div className="px-6 py-2.5 bg-slate-900 text-white text-[11px] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck size={14} className="text-teal-400 shrink-0" />
            <span>
              <strong>Governance Lock:</strong> Saved contracts cannot be changed directly. Submitting edits sends an Amendment Request to{" "}
              <strong>OfficeX Super Admin</strong>; live Rent Roll, Billing &amp; Tenant Portal only recalculate after Admin approval.
            </span>
          </div>
        </div>

        {/* Status / Pending Approval Banner */}
        {status === "pending_admin_approval" && (
          <div className="px-6 py-3 bg-amber-50 border-b border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2 text-xs text-amber-900">
              <Clock size={16} className="text-amber-700 shrink-0 mt-0.5" />
              <div>
                <strong>Amendment Request Awaiting Admin Approval:</strong>{" "}
                {submittedBy || "Property Owner"} submitted edits on{" "}
                {submittedAt ? new Date(submittedAt).toLocaleDateString("en-IN") : "today"}.{" "}
                {!effectiveIsAdmin && (
                  <span className="block text-[11px] text-amber-800 mt-0.5">
                    Live lease dates ({currentTerms?.start_date} → {currentTerms?.end_date}, RCD {currentTerms?.commencement_date}) remain active until Admin approves.
                  </span>
                )}
              </div>
            </div>

            {effectiveIsAdmin && (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleAdminDecision("approve")}
                  disabled={saving}
                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-lg transition shadow-2xs flex items-center gap-1 cursor-pointer"
                >
                  <CheckCircle2 size={13} />
                  Approve &amp; Recalculate
                </button>
                <button
                  type="button"
                  onClick={() => handleAdminDecision("reject")}
                  disabled={saving}
                  className="px-3 py-1.5 bg-white border border-rose-300 text-rose-700 hover:bg-rose-50 font-bold text-xs rounded-lg transition shadow-2xs cursor-pointer"
                >
                  Reject
                </button>
              </div>
            )}
          </div>
        )}

        {feedbackBanner && (
          <div
            className={`px-6 py-2.5 text-xs font-semibold flex items-center justify-between border-b ${
              feedbackBanner.type === "success"
                ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                : "bg-rose-50 border-rose-200 text-rose-900"
            }`}
          >
            <span>{feedbackBanner.text}</span>
            <button
              type="button"
              onClick={() => setFeedbackBanner(null)}
              className="text-[11px] underline ml-4 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Navigation Tabs */}
        <div className="flex border-b border-slate-200 px-6 pt-2 bg-white text-xs font-bold text-slate-600">
          <button
            type="button"
            onClick={() => setActiveTab("terms")}
            className={`pb-3 px-3 border-b-2 transition cursor-pointer ${
              activeTab === "terms"
                ? "border-teal-600 text-teal-800"
                : "border-transparent hover:text-slate-900"
            }`}
          >
            1. Lease Dates, Fit-Out &amp; Terms
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("clauses")}
            className={`pb-3 px-3 border-b-2 transition flex items-center gap-1.5 cursor-pointer ${
              activeTab === "clauses"
                ? "border-teal-600 text-teal-800"
                : "border-transparent hover:text-slate-900"
            }`}
          >
            2. Custom Clauses &amp; Special Covenants
            {customClauses.length > 0 && (
              <span className="w-5 h-5 rounded-full bg-teal-100 text-teal-800 text-[10px] flex items-center justify-center font-bold">
                {customClauses.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("special")}
            className={`pb-3 px-3 border-b-2 transition cursor-pointer ${
              activeTab === "special"
                ? "border-teal-600 text-teal-800"
                : "border-transparent hover:text-slate-900"
            }`}
          >
            3. Bespoke Operational Terms
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto flex-1 space-y-5">
          {loading ? (
            <div className="py-16 text-center text-slate-500 text-sm">
              Loading current contract schedule and terms...
            </div>
          ) : (
            <>
              {activeTab === "terms" && (
                <div className="space-y-5">
                  {/* Amendment Reason */}
                  <div className="bg-amber-50/70 p-4 rounded-xl border border-amber-200">
                    <label className="block text-xs font-bold text-amber-950 mb-1">
                      Reason for Contract Edit (Audit Trail Note for Admin) *
                    </label>
                    <input
                      type="text"
                      value={summaryNotes}
                      onChange={(e) => setSummaryNotes(e.target.value)}
                      placeholder="e.g. Entered wrong lease start / fit-out days by mistake; updating to actual handover date"
                      className="w-full px-3 py-2 text-xs bg-white border border-amber-300 rounded-lg focus:ring-1 focus:ring-teal-500 focus:border-teal-500"
                    />
                  </div>

                  {/* Lease Dates & Fit-out Schedule */}
                  <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-4">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                        <Calendar size={14} className="text-teal-700" />
                        Lease Dates &amp; Rent-Free Fit-out Moratorium
                      </h3>
                      {hasDateOrTermChanges && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 text-indigo-800 border border-indigo-200">
                          Modified vs Active Contract
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3.5">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Lease Start Date (Handover) *
                        </label>
                        <input
                          type="date"
                          value={startDate}
                          onChange={(e) => handleStartDateChange(e.target.value)}
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg font-mono font-semibold focus:ring-1 focus:ring-teal-500"
                        />
                        {currentTerms?.start_date && startDate !== currentTerms.start_date && (
                          <span className="text-[10px] text-indigo-700 font-medium mt-0.5 block">
                            Was: {currentTerms.start_date}
                          </span>
                        )}
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Rent-Free Fit-out (Days)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={fitoutPeriodDays}
                          onChange={(e) => handleFitoutDaysChange(e.target.value)}
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg font-mono font-semibold focus:ring-1 focus:ring-teal-500"
                        />
                        {currentTerms && Number(fitoutPeriodDays) !== Number(currentTerms.fitout_days) && (
                          <span className="text-[10px] text-indigo-700 font-medium mt-0.5 block">
                            Was: {currentTerms.fitout_days} days
                          </span>
                        )}
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Rent Commencement (RCD) *
                        </label>
                        <input
                          type="date"
                          value={commencementDate}
                          onChange={(e) => handleCommencementDateChange(e.target.value)}
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg font-mono font-semibold focus:ring-1 focus:ring-teal-500"
                        />
                        {currentTerms?.commencement_date &&
                          commencementDate !== currentTerms.commencement_date && (
                            <span className="text-[10px] text-indigo-700 font-medium mt-0.5 block">
                              Was: {currentTerms.commencement_date}
                            </span>
                          )}
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Lease Expiry Date *
                        </label>
                        <input
                          type="date"
                          value={endDate}
                          onChange={(e) => setEndDate(e.target.value)}
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg font-mono font-semibold focus:ring-1 focus:ring-teal-500"
                        />
                        {currentTerms?.end_date && endDate !== currentTerms.end_date && (
                          <span className="text-[10px] text-indigo-700 font-medium mt-0.5 block">
                            Was: {currentTerms.end_date}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="pt-1 flex flex-wrap items-center gap-4">
                      <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={camPayableDuringFitout}
                          onChange={(e) => setCamPayableDuringFitout(e.target.checked)}
                          className="rounded border-slate-300 text-teal-600 focus:ring-teal-500 w-4 h-4"
                        />
                        <span>CAM Payable During Fit-out Period</span>
                      </label>
                      <span className="text-[11px] text-slate-500">
                        {camPayableDuringFitout
                          ? "(Tenant will be billed CAM + GST during rent-free fit-out)"
                          : "(Both Base Rent and CAM are ₹0 / waived during fit-out)"}
                      </span>
                    </div>
                  </div>

                  {/* Live Recalculation Preview Card */}
                  <div className="bg-gradient-to-br from-slate-900 via-teal-950 to-slate-900 text-white rounded-xl p-4 border border-teal-500/30 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-black uppercase tracking-wider text-teal-300 flex items-center gap-1.5">
                        <Sparkles size={13} />
                        Live Recalculated Lease Impact Preview
                      </span>
                      <span className="text-[11px] text-slate-300 font-mono">
                        Tenure: {liveFinancialPreview.tenure.valid ? liveFinancialPreview.tenure.label : "Check dates"}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                      <div className="bg-slate-800/70 p-2.5 rounded-lg border border-slate-700/70">
                        <span className="text-[10px] text-slate-400 block">Fit-out Window</span>
                        <strong className="text-white font-mono text-[11px]">
                          {fitoutPeriodDays > 0 && liveFinancialPreview.fitoutPhase.fitoutEndDate
                            ? `${startDate} → ${liveFinancialPreview.fitoutPhase.fitoutEndDate}`
                            : "None (Day 1 Billing)"}
                        </strong>
                      </div>
                      <div className="bg-slate-800/70 p-2.5 rounded-lg border border-slate-700/70">
                        <span className="text-[10px] text-slate-400 block">Billing Starts (RCD)</span>
                        <strong className="text-teal-300 font-mono text-[11px]">
                          {commencementDate || startDate || "—"}
                        </strong>
                      </div>
                      <div className="bg-slate-800/70 p-2.5 rounded-lg border border-slate-700/70">
                        <span className="text-[10px] text-slate-400 block">Lock-in End Date</span>
                        <strong className="text-white font-mono text-[11px]">
                          {liveLockSync.lockInMonths > 0 && liveLockSync.lockInEndDate
                            ? `${liveLockSync.lockInEndDate} (${liveLockSync.lockInMonths}M)`
                            : "No Lock-in"}
                        </strong>
                      </div>
                      <div className="bg-slate-800/70 p-2.5 rounded-lg border border-slate-700/70">
                        <span className="text-[10px] text-slate-400 block">Steady Monthly Gross</span>
                        <strong className="text-emerald-300 font-mono text-[11px]">
                          ₹{Math.round(liveFinancialPreview.steadyState.grossInclGst).toLocaleString("en-IN")}/mo
                        </strong>
                      </div>
                    </div>

                    {liveFinancialPreview.escalationSchedule.length > 0 && (
                      <div className="text-[11px] text-slate-300 pt-1 border-t border-slate-800 flex flex-wrap gap-x-4 gap-y-1">
                        <span>
                          First Escalation:{" "}
                          <strong className="text-white font-mono">
                            {liveFinancialPreview.escalationSchedule[0].effectiveDate}
                          </strong>{" "}
                          → ₹{Math.round(liveFinancialPreview.escalationSchedule[0].monthlyRent).toLocaleString("en-IN")}/mo
                        </span>
                        <span>
                          Total Scheduled Steps:{" "}
                          <strong className="text-white">
                            {liveFinancialPreview.escalationSchedule.length}
                          </strong>
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Lock-in, Notice & Escalation Rules */}
                  <div className="bg-slate-50 p-4 rounded-xl border border-slate-200">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 mb-3">
                      Lock-in, Escalation &amp; Payment Stipulations
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Lock-In Period (Months)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={lockInMonths}
                          onChange={(e) => setLockInMonths(Math.max(0, Number(e.target.value)))}
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:ring-1 focus:ring-teal-500"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Lock-In Anchor
                        </label>
                        <select
                          value={lockInCommencement}
                          onChange={(e) => setLockInCommencement(e.target.value as "handover" | "rcd")}
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:ring-1 focus:ring-teal-500"
                        >
                          <option value="handover">From Lease Handover Start</option>
                          <option value="rcd">From Rent Commencement (RCD)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Post Lock-In Notice (Days)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={noticePeriodDays}
                          onChange={(e) => setNoticePeriodDays(Math.max(0, Number(e.target.value)))}
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:ring-1 focus:ring-teal-500"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Escalation Rate (%)
                        </label>
                        <input
                          type="number"
                          step="0.5"
                          min={0}
                          value={escalationPct}
                          onChange={(e) => setEscalationPct(Math.max(0, Number(e.target.value)))}
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:ring-1 focus:ring-teal-500"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Escalation Frequency
                        </label>
                        <select
                          value={escalationFrequency}
                          onChange={(e) => setEscalationFrequency(e.target.value)}
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:ring-1 focus:ring-teal-500"
                        >
                          <option value="Annual">Annual (12M)</option>
                          <option value="Biannual">Semi-annual / Biannual (6M)</option>
                          <option value="Biennial">Every 2 Years (24M)</option>
                          <option value="Triennial">Every 3 Years (36M)</option>
                          <option value="Quarterly">Quarterly (3M)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Escalation Anchor
                        </label>
                        <select
                          value={escalationAnchor}
                          onChange={(e) => setEscalationAnchor(e.target.value as "start" | "rcd")}
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:ring-1 focus:ring-teal-500"
                        >
                          <option value="start">From Lease Start Date</option>
                          <option value="rcd">From Rent Commencement (RCD)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Rent Payment Due Date
                        </label>
                        <input
                          type="text"
                          value={paymentDueDate}
                          onChange={(e) => setPaymentDueDate(e.target.value)}
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:ring-1 focus:ring-teal-500"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Penal Interest Rate (% p.a.)
                        </label>
                        <input
                          type="number"
                          value={penalInterestPct}
                          onChange={(e) => setPenalInterestPct(Number(e.target.value))}
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:ring-1 focus:ring-teal-500"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Covered Car Parking Slots
                        </label>
                        <input
                          type="number"
                          value={carParkingSlots}
                          onChange={(e) => setCarParkingSlots(Number(e.target.value))}
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:ring-1 focus:ring-teal-500"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Execution & Stamp Duty */}
                  <div className="bg-slate-50 p-4 rounded-xl border border-slate-200">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 mb-3">
                      Execution Jurisdiction &amp; Stamp Duty
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Execution City
                        </label>
                        <input
                          type="text"
                          value={executionCity}
                          onChange={(e) => setExecutionCity(e.target.value)}
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          State
                        </label>
                        <input
                          type="text"
                          value={executionState}
                          onChange={(e) => setExecutionState(e.target.value)}
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Stamp Duty &amp; Registration Sharing
                        </label>
                        <select
                          value={stampDutySharing}
                          onChange={(e) => setStampDutySharing(e.target.value)}
                          className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                        >
                          <option value="Shared equally (50:50) between Lessor and Lessee">
                            Shared equally (50:50) between Lessor and Lessee (Standard)
                          </option>
                          <option value="Borne 100% solely by the Lessee">
                            Borne 100% solely by the Lessee
                          </option>
                          <option value="Borne 100% solely by the Lessor">
                            Borne 100% solely by the Lessor
                          </option>
                        </select>
                      </div>
                      <div className="flex items-center pt-5">
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={eStampReserveSpace}
                            onChange={(e) => setEStampReserveSpace(e.target.checked)}
                            className="rounded border-slate-300 text-teal-600 w-4 h-4"
                          />
                          <span className="text-xs font-medium text-slate-800">
                            Reserve 100mm Top Space for e-Stamp Paper
                          </span>
                        </label>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 2: CUSTOM CLAUSES */}
              {activeTab === "clauses" && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">Custom Agreement Clauses</h3>
                      <p className="text-xs text-slate-500">
                        Add specialized legal covenants for signage, DG power SLAs, fitout permissions, or group affiliate usage.
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleAddClause()}
                      className="px-3 py-1.5 bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs rounded-lg transition flex items-center gap-1.5 cursor-pointer shadow-2xs"
                    >
                      <Plus size={14} /> Add Blank Clause
                    </button>
                  </div>

                  <div className="p-3 bg-teal-50/60 rounded-xl border border-teal-100">
                    <span className="text-[11px] font-bold text-teal-900 block mb-1.5">
                      Institutional Presets:
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {PRESET_CLAUSES.map((p, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => handleAddClause(p)}
                          className="px-2.5 py-1 bg-white hover:bg-teal-100 text-teal-800 border border-teal-200 rounded-md text-[11px] font-medium transition cursor-pointer flex items-center gap-1 shadow-2xs"
                        >
                          <Plus size={11} /> {p.title}
                        </button>
                      ))}
                    </div>
                  </div>

                  {customClauses.length === 0 ? (
                    <div className="py-12 text-center border-2 border-dashed border-slate-200 rounded-xl">
                      <FileText size={32} className="mx-auto text-slate-300 mb-2" />
                      <p className="text-xs font-semibold text-slate-600">No custom clauses added yet</p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {customClauses.map((clause, idx) => (
                        <div
                          key={idx}
                          className="p-4 rounded-xl border border-slate-200 bg-white shadow-2xs space-y-2"
                        >
                          <div className="flex items-center justify-between gap-3">
                            <span className="text-xs font-bold text-teal-900 bg-teal-50 px-2 py-0.5 rounded border border-teal-200">
                              Clause {idx + 15}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleRemoveClause(idx)}
                              className="text-slate-400 hover:text-rose-600 p-1 transition cursor-pointer"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                          <input
                            type="text"
                            value={clause.clauseTitle}
                            onChange={(e) => handleUpdateClause(idx, "clauseTitle", e.target.value)}
                            placeholder="Clause Title"
                            className="w-full px-3 py-1.5 text-xs font-bold text-slate-800 border border-slate-300 rounded-lg"
                          />
                          <textarea
                            rows={3}
                            value={clause.clauseText}
                            onChange={(e) => handleUpdateClause(idx, "clauseText", e.target.value)}
                            placeholder="Detailed legal covenant text..."
                            className="w-full px-3 py-2 text-xs text-slate-700 border border-slate-300 rounded-lg leading-relaxed"
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* TAB 3: SPECIAL CONDITIONS */}
              {activeTab === "special" && (
                <div className="space-y-4">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">Bespoke Operational Conditions</h3>
                    <p className="text-xs text-slate-500">
                      Enter any specific landlord representations, building-specific guidelines, or handover protocols.
                    </p>
                  </div>

                  <textarea
                    rows={8}
                    value={specialConditions}
                    onChange={(e) => setSpecialConditions(e.target.value)}
                    placeholder="e.g. Landlord warrants valid Fire Safety NOC..."
                    className="w-full p-3 text-xs border border-slate-300 rounded-xl leading-relaxed text-slate-800"
                  />
                </div>
              )}
            </>
          )}
        </div>

        {/* Modal Footer Actions */}
        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2 flex-wrap">
          <button
            type="button"
            onClick={handlePreviewPdf}
            className="px-3.5 py-2 text-xs font-bold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-xl transition flex items-center gap-1.5 cursor-pointer shadow-2xs"
          >
            <ExternalLink size={13} />
            Preview Revised Deed (PDF)
          </button>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800 transition cursor-pointer"
            >
              Close
            </button>

            <button
              type="button"
              onClick={handleSubmitForApproval}
              disabled={saving || loading}
              className="px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs rounded-xl transition shadow-2xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Send size={13} />
              {saving
                ? "Submitting..."
                : status === "pending_admin_approval"
                  ? "Update Amendment Request"
                  : "Submit Change Request for Admin Approval"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
