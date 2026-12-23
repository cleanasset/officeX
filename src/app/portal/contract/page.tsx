"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { FileText } from "lucide-react";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import { formatDisplayDateInr } from "@/lib/rent-roll/billing/lease-financial-engine";

interface PortalContractChargeItem {
  charge_type_code?: string;
  calc_basis?: string;
  rate?: string | number | null;
  monthly_amount_inr?: number | null;
  is_included?: boolean;
}

interface PortalContractDetail {
  id: string;
  contract_code: string;
  status?: string;
  property_name?: string;
  property_city?: string;
  space_name?: string;
  building_name?: string;
  floor_name?: string;
  chargeable_area_sqft?: string | number | null;
  carpet_area_sqft?: string | number | null;
  billing_model?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  expiry_date?: string | null;
  commencement_date?: string | null;
  tenure_label?: string | null;
  tenure_months?: number;
  notice_period_days?: number;
  notice_period_months?: number;
  lock_in_months?: number;
  lock_in_end_date?: string | null;
  monthly_base_rent_inr?: number;
  monthly_cam_inr?: number;
  deposit_amount_inr?: string | number | null;
  deposit_status?: string | null;
  escalation_pct?: number;
  escalation_frequency?: string | null;
  next_escalation?: {
    effective_date?: string;
    escalation_value?: string | number;
  } | null;
  fitout?: {
    days: number;
    start_date?: string | null;
    end_date?: string | null;
    rcd_date?: string | null;
    cam_payable_during_fitout?: boolean;
    is_active?: boolean;
  } | null;
  charges?: PortalContractChargeItem[];
}

export default function TenantContractPage() {
  const [contractData, setContractData] = useState<PortalContractDetail | null>(null);
  const [loading, setLoading] = useState(true);

  const loadContract = useCallback(async () => {
    try {
      setLoading(true);
      let query = "";
      if (typeof window !== "undefined") {
        const sp = new URLSearchParams(window.location.search);
        const occId = sp.get("occupant_id") || localStorage.getItem("officex_tenant_occupant_id") || "";
        const email = sp.get("email") || localStorage.getItem("officex_user_email") || "";
        const prop = sp.get("prop") || localStorage.getItem("officex_active_property") || "";
        const params = new URLSearchParams();
        if (occId) params.set("occupant_id", occId);
        if (email) params.set("email", email);
        if (prop) params.set("prop", prop);
        if (params.toString()) query = `?${params.toString()}`;
      }
      const res = await fetch(`/api/portal/contract${query}`, { headers: getClientAuthHeaders() });
      const json = await res.json().catch(() => ({}));
      if (json.success) {
        setContractData(json.contract);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(() => loadContract());

    const handleOccChange = () => {
      void loadContract();
    };
    window.addEventListener("occupantChanged", handleOccChange);
    return () => window.removeEventListener("occupantChanged", handleOccChange);
  }, [loadContract]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[50vh] gap-3">
        <div className="w-8 h-8 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin" />
        <p className="text-xs font-bold text-slate-500">Loading Lease Agreement Terms...</p>
      </div>
    );
  }

  if (!contractData) {
    return (
      <div className="bg-white rounded-3xl border border-slate-200 p-12 text-center max-w-2xl mx-auto space-y-3">
        <FileText size={40} className="text-slate-300 mx-auto" />
        <h3 className="text-base font-black text-slate-900">No Active Lease Contract Found</h3>
        <p className="text-xs text-slate-500">
          Your organization does not currently have an active signed lease agreement registered in the portal.
        </p>
      </div>
    );
  }

  const c = contractData;

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-black text-slate-900 tracking-tight">Commercial Lease Summary</h1>
            <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-black uppercase">
              {c.status || "Active"}
            </span>
          </div>
          <p className="text-xs font-medium text-slate-500 mt-1">
            Contract Code: <span className="font-bold text-slate-700">{c.contract_code}</span> · Reference Agreement
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => {
              window.open(`/api/contracts/${c.id}/pdf`, "_blank");
            }}
            className="px-4 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs flex items-center gap-2 transition-colors cursor-pointer shadow-2xs"
          >
            <FileText size={14} /> View Formatted Lease Deed (PDF)
          </button>
          <Link
            href="/portal/documents"
            className="px-4 py-2.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold text-xs flex items-center gap-2 transition-colors"
          >
            <FileText size={14} /> Stored Documents
          </Link>
        </div>
      </div>

      {/* Primary Key Terms Card (§T-06 Wireframe) */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-2xs p-6 sm:p-8 space-y-6">
        <h2 className="text-sm font-black uppercase tracking-wider text-slate-400">
          Demised Premises & Spatial Specifications
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Property</span>
            <span className="text-sm font-black text-slate-900 block mt-1">{c.property_name}</span>
            <span className="text-[11px] text-slate-500">{c.property_city || "—"}</span>
          </div>

          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Premises Unit</span>
            <span className="text-sm font-black text-slate-900 block mt-1">{c.space_name}</span>
            <span className="text-[11px] text-slate-500">{c.building_name} · {c.floor_name || "Floor"}</span>
          </div>

          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Chargeable Area</span>
            <span className="text-sm font-black text-slate-900 block mt-1">
              {Number(c.chargeable_area_sqft || 0).toLocaleString("en-IN")} sq.ft.
            </span>
            <span className="text-[11px] text-slate-500">Basis: Chargeable Area</span>
          </div>

          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Carpet Usable Area</span>
            <span className="text-sm font-black text-slate-900 block mt-1">
              {Number(c.carpet_area_sqft || 0) > 0
                ? `${Number(c.carpet_area_sqft).toLocaleString("en-IN")} sq.ft.`
                : "Not specified"}
            </span>
            <span className="text-[11px] text-slate-500">
              {Number(c.carpet_area_sqft || 0) > 0 && Number(c.chargeable_area_sqft || 0) > 0
                ? `Efficiency: ~${Math.round((Number(c.carpet_area_sqft) / Number(c.chargeable_area_sqft)) * 100)}%`
                : `Model: ${c.billing_model || "Area-based"}`}
            </span>
          </div>
        </div>

        {/* Tenure & Milestones */}
        <h2 className="text-sm font-black uppercase tracking-wider text-slate-400 pt-4 border-t border-slate-100">
          Tenure & Notice Covenants
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Lease Start &amp; RCD</span>
            <span className="text-sm font-black text-slate-900 block mt-1">
              {c.start_date ? formatDisplayDateInr(c.start_date) : "—"}
            </span>
            <span className="text-[11px] text-slate-500">
              {c.tenure_label
                ? `Tenure: ${c.tenure_label}`
                : c.tenure_months
                ? `Tenure: ${c.tenure_months} Months`
                : "Active Term"}
              {c.commencement_date && c.commencement_date !== c.start_date
                ? ` · RCD: ${formatDisplayDateInr(c.commencement_date)}`
                : ""}
            </span>
          </div>

          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Lease Expiry Date</span>
            <span className="text-sm font-black text-slate-900 block mt-1">
              {(c.expiry_date || c.end_date)
                ? formatDisplayDateInr(c.expiry_date || c.end_date)
                : "Evergreen"}
            </span>
            <span className="text-[11px] text-slate-500">
              Notice window: {c.notice_period_days || 0} days before exit
            </span>
          </div>

          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Lock-In Period</span>
            <span className="text-sm font-black text-slate-900 block mt-1">
              {c.lock_in_months ? `${c.lock_in_months} Months` : "No Lock-in"}
            </span>
            <span className="text-[11px] text-slate-500">
              {c.lock_in_months
                ? c.lock_in_end_date
                  ? `Ends: ${formatDisplayDateInr(c.lock_in_end_date)}`
                  : "Active commitment"
                : "Standard notice period applies"}
            </span>
          </div>

          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Notice Period</span>
            <span className="text-sm font-black text-slate-900 block mt-1">
              {c.notice_period_days
                ? `${c.notice_period_days} Days`
                : c.notice_period_months
                ? `${c.notice_period_months} Months`
                : "Standard"}
            </span>
            <span className="text-[11px] text-slate-500">
              {c.notice_period_months ? `Approx. ${c.notice_period_months} Months exit notice` : "Exit notice requirement"}
            </span>
          </div>
        </div>

        {c.fitout && c.fitout.days > 0 && (
          <div className="p-4 rounded-2xl bg-emerald-50/80 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <div>
              <span className="text-[10px] font-black uppercase tracking-wider text-emerald-700 block">
                {c.fitout.is_active ? "Active Rent-Free Fit-out Period" : "Configured Fit-out Period"}
              </span>
              <p className="font-bold text-emerald-950 mt-0.5">
                {c.fitout.days} Days ({c.fitout.start_date ? formatDisplayDateInr(c.fitout.start_date) : "Start"} → {c.fitout.end_date ? formatDisplayDateInr(c.fitout.end_date) : "End"})
              </p>
            </div>
            <div className="text-[11px] text-emerald-800 font-semibold sm:text-right">
              <span>Base Rent: Waived (₹0) · CAM: {c.fitout.cam_payable_during_fitout ? "Billed from Start" : "Waived (₹0)"}</span>
              {c.fitout.rcd_date && (
                <span className="block font-bold">Rent Starts (RCD): {formatDisplayDateInr(c.fitout.rcd_date)}</span>
              )}
            </div>
          </div>
        )}

        {/* Financial Terms & Escalation */}
        <h2 className="text-sm font-black uppercase tracking-wider text-slate-400 pt-4 border-t border-slate-100">
          Financial Obligations &amp; Rate Escalation
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="p-5 rounded-2xl bg-indigo-50/70 border border-indigo-200/70 space-y-1">
            <span className="text-[10px] font-black uppercase tracking-wider text-indigo-500">
              Monthly Base Rent
            </span>
            <div className="text-2xl font-black text-indigo-950">
              ₹{Number(c.monthly_base_rent_inr || 0).toLocaleString("en-IN")}
            </div>
            <p className="text-[11px] text-indigo-700 font-medium">
              {(c.monthly_cam_inr ?? 0) > 0
                ? `+ ₹${Number(c.monthly_cam_inr).toLocaleString("en-IN")} monthly CAM`
                : "Billed advance per billing schedule"}
            </p>
          </div>

          <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200 space-y-1">
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
              Security Deposit (IFRSD)
            </span>
            <div className="text-2xl font-black text-slate-900">
              ₹{Number(c.deposit_amount_inr || 0).toLocaleString("en-IN")}
            </div>
            <p className="text-[11px] text-slate-500 font-medium capitalize">
              Status: {c.deposit_status ? String(c.deposit_status).replace(/_/g, " ") : "Pending"}
            </p>
          </div>

          <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200 space-y-1">
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
              Next Scheduled Escalation
            </span>
            <div className="text-2xl font-black text-slate-900">
              {c.next_escalation
                ? `+${c.next_escalation.escalation_value}%`
                : (c.escalation_pct ?? 0) > 0
                ? `+${c.escalation_pct}%`
                : "Fixed (0%)"}
            </div>
            <p className="text-[11px] text-slate-500 font-medium">
              {c.next_escalation?.effective_date
                ? `Effective: ${formatDisplayDateInr(c.next_escalation.effective_date)}${c.escalation_frequency ? ` (${c.escalation_frequency})` : ""}`
                : "No escalation scheduled"}
            </p>
          </div>
        </div>

        {/* Charges Breakdown with "Included" Tags */}
        <div className="space-y-3 pt-4 border-t border-slate-100">
          <span className="text-xs font-black uppercase tracking-wider text-slate-500 block">
            Contracted Charge Schedule
          </span>

          <div className="border border-slate-200 rounded-2xl overflow-hidden text-xs">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-bold uppercase text-[10px] tracking-wider">
                  <th className="py-2.5 px-4">Charge Category</th>
                  <th className="py-2.5 px-4">Calculation Basis</th>
                  <th className="py-2.5 px-4">Unit Rate</th>
                  <th className="py-2.5 px-4 text-right">Monthly Total</th>
                  <th className="py-2.5 px-4 text-center">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {(!c.charges || c.charges.length === 0) ? (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-slate-400">
                      No itemized charges configured on this contract.
                    </td>
                  </tr>
                ) : (
                  c.charges.map((ch: PortalContractChargeItem, idx: number) => (
                    <tr key={idx} className="hover:bg-slate-50/50">
                      <td className="py-3 px-4 font-bold text-slate-800 capitalize">
                        {String(ch.charge_type_code || "charge").replace(/_/g, " ")}
                      </td>
                      <td className="py-3 px-4 text-slate-600">
                        {ch.calc_basis === "per_area" || ch.calc_basis === "per_sqft"
                          ? "₹ / sq.ft. / month"
                          : ch.calc_basis === "per_seat"
                          ? "₹ / seat / month"
                          : ch.calc_basis === "fixed"
                          ? "Fixed Monthly Sum"
                          : ch.calc_basis}
                      </td>
                      <td className="py-3 px-4 font-bold text-slate-700">
                        {ch.is_included
                          ? "Included in Base"
                          : `₹${Number(ch.rate || 0).toLocaleString("en-IN")}${
                              ch.calc_basis === "per_area" || ch.calc_basis === "per_sqft"
                                ? " / sq.ft."
                                : ch.calc_basis === "per_seat"
                                ? " / seat"
                                : ""
                            }`}
                      </td>
                      <td className="py-3 px-4 text-right font-black text-slate-900">
                        {ch.is_included
                          ? "₹0"
                          : `₹${Number(ch.monthly_amount_inr ?? ch.rate ?? 0).toLocaleString("en-IN")}`}
                      </td>
                      <td className="py-3 px-4 text-center">
                        {ch.is_included ? (
                          <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                            Included
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-bold">
                            Billed Monthly
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
