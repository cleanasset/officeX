"use client";

import { getClientAuthHeaders } from "@/lib/auth-storage";
import React, { useState, useEffect } from "react";
import {
  TrendingUp,
  Building,
  CheckCircle,
  Check,
  Plus,
  X,
} from "lucide-react";

interface CentreData {
  centre: {
    name: string;
    period: string;
    seat_capacity: number;
    occupied_seats: number;
    seat_occupancy_pct: number;
    head_lease_area_sqft: number;
    rent_rate_psf: number;
    cam_rate_psf: number;
  };
  revenue_breakdown?: {
    base_rent_and_seats: number;
    cam_recoveries: number;
    parking_and_utilities: number;
  };
  kpis: {
    total_member_revenue: number;
    head_lease_rent: number;
    cam_payable: number;
    centre_opex: number;
    centre_contribution: number;
    contribution_margin_pct: number;
    revpad_inr: number;
    rev_per_occupied_seat_inr: number;
    break_even_occupancy_pct: number;
  };
  head_lease_details: {
    master_landlord: string;
    contract_code: string;
    lock_in_end: string;
    lease_expiry: string;
    security_deposit_held: number;
    escalation_clause: string;
  } | null;
  payables_schedule: Array<{
    payable_id: string;
    period: string;
    obligation: string;
    payee: string;
    due_date: string;
    amount: number;
    status: string;
    payment_reference: string | null;
    paid_date: string | null;
  }>;
  member_plans: Array<{
    member_name: string;
    property_name?: string;
    space_name?: string;
    plan: string;
    billing_basis: string;
    contracted_seats: number | null;
    occupied_seats: number;
    rate_per_seat: number;
    billable_seats: number;
    monthly_amount: number;
  }>;
}

export default function HeadLeasesPage() {
  const [data, setData] = useState<CentreData | null>(null);
  const [properties, setProperties] = useState<Array<{ id: string; name: string; area_sqft: number }>>([]);
  const [hasHeadLeases, setHasHeadLeases] = useState(false);
  const [selectedPropertyId, setSelectedPropertyId] = useState<string>("all");
  const [loading, setLoading] = useState(true);
  const nowIstMonth = new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 7);
  const [selectedPeriod, setSelectedPeriod] = useState(nowIstMonth);
  const [paidIds, setPaidIds] = useState<string[]>([]);
  const [notification, setNotification] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [hlForm, setHlForm] = useState({
    property_id: "",
    master_landlord_name: "",
    contract_code: "",
    area_sqft: "",
    monthly_rent: "",
    monthly_cam: "",
    security_deposit: "",
    escalation_pct: "5",
    start_date: new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10),
    end_date: `${new Date().getFullYear() + 3}-${new Date().toISOString().slice(5, 10)}`,
  });

  useEffect(() => {
    fetchHeadLeases();
  }, [selectedPeriod, selectedPropertyId]);

  const fetchHeadLeases = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ period: selectedPeriod });
      if (selectedPropertyId && selectedPropertyId !== "all") {
        qs.set("property_id", selectedPropertyId);
      }
      const res = await fetch(`/api/head-leases?${qs.toString()}`, { headers: getClientAuthHeaders() });
      const json = await res.json();
      if (json.success && json.data) {
        setData(json.data);
        setHasHeadLeases(Boolean(json.has_head_leases));
        const props = Array.isArray(json.properties) ? json.properties : [];
        setProperties(props);
        if (!hlForm.property_id && props.length > 0) {
          setHlForm((prev) => ({
            ...prev,
            property_id: props[0].id,
            area_sqft: props[0].area_sqft > 0 ? String(props[0].area_sqft) : prev.area_sqft,
          }));
        }
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  const handleMarkPaid = async (payableId: string) => {
    const refInput = typeof window !== "undefined"
      ? window.prompt("Enter the actual bank UTR / RTGS payment reference for this head lease settlement:")
      : null;
    if (!refInput || !refInput.trim()) return;
    if (typeof window !== "undefined" && !window.confirm(`Confirm marking this head lease payable as PAID with reference "${refInput.trim()}"?`)) {
      return;
    }
    try {
      const res = await fetch("/api/head-leases", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          payable_id: payableId,
          payment_reference: refInput.trim(),
          paid_date: new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0],
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success) {
        setPaidIds((prev) => [...prev, payableId]);
        setNotification(`Payable obligation settled (Ref: ${refInput.trim()}).`);
        fetchHeadLeases();
      } else {
        alert(json.error || "Failed to settle payable obligation.");
      }
    } catch (e) {
      alert("Network error while settling payable obligation.");
    }
  };

  const handleCreateHeadLease = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await fetch("/api/head-leases", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          action: "create_head_lease",
          ...hlForm,
        }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        setNotification("✓ Master Head-Lease (Landlord Payable) recorded and linked to Operator Margin.");
        setShowAddForm(false);
        fetchHeadLeases();
      } else {
        setNotification(json.error || "Failed to record head lease.");
      }
    } catch (e: any) {
      setNotification(e.message || "Error creating head lease.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <div className="p-3.5 sm:p-6 lg:p-8 max-w-7xl mx-auto space-y-4 sm:space-y-6 pb-28 md:pb-16">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-6 border-b border-slate-200">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="px-2 py-0.5 text-xs font-semibold uppercase tracking-wider bg-emerald-100 text-emerald-800 rounded">
                Master Lease Contracts
              </span>
              <span className="text-xs text-slate-500 font-mono">Managed Office &amp; Flex Landlord Payables</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight flex items-center gap-2.5">
              <TrendingUp className="text-[#0D7B6C] shrink-0" size={24} />
              Head Leases &amp; Operator Margin
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 mt-1">
              Live sub-lease member revenue vs. operator rent &amp; CAM obligations payable to master landlords.
            </p>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
            {properties.length > 0 && (
              <select
                value={selectedPropertyId}
                onChange={(e) => setSelectedPropertyId(e.target.value)}
                className="px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white shadow-sm font-medium text-slate-700"
              >
                <option value="all">All Properties</option>
                {properties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
            <input
              type="month"
              value={selectedPeriod}
              onChange={(e) => setSelectedPeriod(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white shadow-sm font-medium text-slate-700"
            />
            <button
              onClick={() => setShowAddForm((prev) => !prev)}
              className="px-4 py-2 text-sm font-bold text-white bg-[#0D7B6C] hover:bg-[#09574C] rounded-lg shadow-sm flex items-center gap-1.5 cursor-pointer"
            >
              {showAddForm ? <X size={15} /> : <Plus size={15} />}
              <span>{showAddForm ? "Close Form" : "Record Head Lease"}</span>
            </button>
          </div>
        </div>

        {notification && (
          <div className="p-4 bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl text-sm flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CheckCircle size={18} className="text-emerald-600" />
              <span>{notification}</span>
            </div>
            <button onClick={() => setNotification(null)} className="text-emerald-700 font-bold hover:underline">
              Dismiss
            </button>
          </div>
        )}

        {showAddForm && (
          <form
            onSubmit={handleCreateHeadLease}
            className="bg-white rounded-2xl border border-teal-200 shadow-sm p-6 space-y-4 text-xs"
          >
            <h3 className="text-sm font-bold text-slate-900">Record Master Landlord Head-Lease Obligation (Payable)</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="font-bold text-slate-700 block mb-1">Property / Centre *</label>
                <select
                  required
                  value={hlForm.property_id}
                  onChange={(e) => {
                    const p = properties.find((x) => x.id === e.target.value);
                    setHlForm((prev) => ({
                      ...prev,
                      property_id: e.target.value,
                      area_sqft: p && p.area_sqft > 0 ? String(p.area_sqft) : prev.area_sqft,
                    }));
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
                >
                  <option value="">-- Select Property --</option>
                  {properties.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.area_sqft.toLocaleString("en-IN")} sq ft)
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Master Landlord / Lessor Legal Name *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Horizon Infra Reit Pvt Ltd"
                  value={hlForm.master_landlord_name}
                  onChange={(e) => setHlForm({ ...hlForm, master_landlord_name: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-semibold"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Head-Lease Code (Optional)</label>
                <input
                  type="text"
                  placeholder="Auto-generated HL-..."
                  value={hlForm.contract_code}
                  onChange={(e) => setHlForm({ ...hlForm, contract_code: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Monthly Rent Payable to Landlord (₹) *</label>
                <input
                  type="number"
                  min="1"
                  required
                  placeholder="e.g. 850000"
                  value={hlForm.monthly_rent}
                  onChange={(e) => setHlForm({ ...hlForm, monthly_rent: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono font-bold"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Monthly Landlord CAM Payable (₹)</label>
                <input
                  type="number"
                  min="0"
                  placeholder="e.g. 120000"
                  value={hlForm.monthly_cam}
                  onChange={(e) => setHlForm({ ...hlForm, monthly_cam: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Security Deposit Paid (₹)</label>
                <input
                  type="number"
                  min="0"
                  placeholder="e.g. 5100000"
                  value={hlForm.security_deposit}
                  onChange={(e) => setHlForm({ ...hlForm, security_deposit: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Start Date *</label>
                <input
                  type="date"
                  required
                  value={hlForm.start_date}
                  onChange={(e) => setHlForm({ ...hlForm, start_date: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">End Date *</label>
                <input
                  type="date"
                  required
                  value={hlForm.end_date}
                  onChange={(e) => setHlForm({ ...hlForm, end_date: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Annual Escalation (%)</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  value={hlForm.escalation_pct}
                  onChange={(e) => setHlForm({ ...hlForm, escalation_pct: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2.5 rounded-lg bg-[#0D7B6C] text-white font-bold uppercase tracking-wider cursor-pointer disabled:opacity-50"
              >
                {submitting ? "Saving..." : "Save Head Lease"}
              </button>
            </div>
          </form>
        )}

        {loading ? (
          <div className="py-24 text-center">
            <div className="w-10 h-10 border-4 border-[#0D7B6C] border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
            <p className="text-slate-600 font-medium">Computing flex centre P&amp;L &amp; head lease obligations...</p>
          </div>
        ) : data ? (
          <>
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
              <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-sm">
                <div className="text-[11px] font-semibold text-slate-500 uppercase">Member Revenue</div>
                <div className="text-lg font-bold text-slate-900 mt-1">
                  ₹{data.kpis.total_member_revenue.toLocaleString("en-IN")}
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5">Active sub-leases / members</div>
              </div>

              <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-sm">
                <div className="text-[11px] font-semibold text-slate-500 uppercase">Head-Lease Rent</div>
                <div className="text-lg font-bold text-red-600 mt-1">
                  ₹{data.kpis.head_lease_rent.toLocaleString("en-IN")}
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5">Payable to landlord</div>
              </div>

              <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-sm">
                <div className="text-[11px] font-semibold text-slate-500 uppercase">CAM Payable</div>
                <div className="text-lg font-bold text-red-600 mt-1">
                  ₹{data.kpis.cam_payable.toLocaleString("en-IN")}
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5">Landlord CAM obligation</div>
              </div>

              <div className="bg-emerald-50 p-3.5 rounded-xl border border-emerald-300 shadow-sm">
                <div className="text-[11px] font-bold text-emerald-800 uppercase">Net Margin</div>
                <div className="text-lg font-extrabold text-[#0D7B6C] mt-1">
                  ₹{data.kpis.centre_contribution.toLocaleString("en-IN")}
                </div>
                <div className="text-[10px] text-emerald-700 font-bold mt-0.5">
                  {data.kpis.contribution_margin_pct}% margin
                </div>
              </div>

              <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-sm">
                <div className="text-[11px] font-semibold text-slate-500 uppercase">Seat Occupancy</div>
                <div className="text-lg font-bold text-slate-900 mt-1">{data.centre.seat_occupancy_pct}%</div>
                <div className="text-[10px] text-slate-500 mt-0.5">{data.centre.occupied_seats} / {data.centre.seat_capacity} seats</div>
              </div>

              <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-sm">
                <div className="text-[11px] font-semibold text-slate-500 uppercase">RevPAD / Break-Even</div>
                <div className="text-lg font-bold text-[#0D7B6C] mt-1">
                  ₹{data.kpis.revpad_inr.toLocaleString("en-IN")}
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5">
                  Opex: ₹{(data.kpis.centre_opex || 0).toLocaleString("en-IN")} · BE: {data.kpis.break_even_occupancy_pct}%
                </div>
              </div>
            </div>

            {hasHeadLeases && data.head_lease_details ? (
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
                <div className="flex flex-col md:flex-row md:items-center justify-between pb-4 border-b border-slate-100 gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-teal-50 text-[#0D7B6C] flex items-center justify-center font-bold">
                      <Building size={20} />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-base font-bold text-slate-900">{data.centre.name}</h3>
                        <span className="font-mono text-xs px-2 py-0.5 bg-slate-100 rounded text-slate-700 font-bold">
                          {data.head_lease_details.contract_code}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Master Landlord: <strong>{data.head_lease_details.master_landlord}</strong>
                      </p>
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-md bg-emerald-100 text-emerald-800 font-bold uppercase text-xs self-start">
                    Direction: Payable Contract
                  </span>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-xs">
                  <div className="bg-slate-50 p-3 rounded-lg border border-slate-100">
                    <span className="text-slate-500 block">Demised Floorplate:</span>
                    <span className="font-bold text-slate-900 text-sm mt-0.5 block">
                      {data.centre.head_lease_area_sqft.toLocaleString("en-IN")} sq ft
                    </span>
                    <span className="text-[10px] text-slate-400">
                      ₹{data.centre.rent_rate_psf} rent + ₹{data.centre.cam_rate_psf} CAM psf
                    </span>
                  </div>
                  <div className="bg-slate-50 p-3 rounded-lg border border-slate-100">
                    <span className="text-slate-500 block">Linked Subleases:</span>
                    <span className="font-bold text-slate-900 text-sm mt-0.5 block">
                      {Number((data as any).linked_sublease_count ?? data.member_plans?.length ?? 0)}
                    </span>
                    <span className="text-[10px] text-slate-400">
                      Margin: ₹{Number((data as any).operator_margin_inr ?? data.kpis.centre_contribution ?? 0).toLocaleString("en-IN")}/mo
                    </span>
                  </div>
                  {((data as any).expiry_conflicts?.length > 0 || (data as any).area_conflict) && (
                    <div className="col-span-2 bg-rose-50 p-3 rounded-lg border border-rose-200 text-rose-800">
                      <span className="font-bold block">Sublease Conflict Alert</span>
                      {(data as any).expiry_conflicts?.length > 0 && (
                        <span className="block text-[11px] mt-0.5">{(data as any).expiry_conflicts.length} sublease(s) expire after the master head-lease end date.</span>
                      )}
                      {(data as any).area_conflict && (
                        <span className="block text-[11px] mt-0.5">Total subleased area exceeds master head-lease demised area.</span>
                      )}
                    </div>
                  )}

                  <div className="bg-slate-50 p-3 rounded-lg border border-slate-100">
                    <span className="text-slate-500 block">Lock-in / Expiry:</span>
                    <span className="font-bold text-slate-900 text-sm mt-0.5 block">
                      {data.head_lease_details.lock_in_end}
                    </span>
                    <span className="text-[10px] text-emerald-600 font-medium">
                      Expiry: {data.head_lease_details.lease_expiry}
                    </span>
                  </div>

                  <div className="bg-slate-50 p-3 rounded-lg border border-slate-100">
                    <span className="text-slate-500 block">Security Deposit Paid:</span>
                    <span className="font-bold text-slate-900 text-sm mt-0.5 block">
                      ₹{data.head_lease_details.security_deposit_held.toLocaleString("en-IN")}
                    </span>
                  </div>

                  <div className="bg-slate-50 p-3 rounded-lg border border-slate-100">
                    <span className="text-slate-500 block">Escalation Term:</span>
                    <span className="font-bold text-slate-900 text-sm mt-0.5 block">
                      {data.head_lease_details.escalation_clause}
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-8 text-center space-y-2">
                <p className="font-bold text-slate-800 text-sm">No Master Head-Lease Recorded Yet</p>
                <p className="text-xs text-slate-500 max-w-lg mx-auto">
                  Record your landlord payable rent and CAM above (or choose Master Head-Lease inside the New Contract wizard) to compute live operator net margin.
                </p>
              </div>
            )}

            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Head Lease Monthly Payables Schedule — {selectedPeriod}</h3>
                  <p className="text-xs text-slate-500 mt-0.5">Landlord payable obligations recorded from live contracts</p>
                </div>
              </div>

              {data.payables_schedule.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-500">No landlord payable obligations for this period.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 uppercase border-y border-slate-200 font-semibold">
                      <tr>
                        <th className="py-2.5 px-3">Obligation</th>
                        <th className="py-2.5 px-3">Master Landlord</th>
                        <th className="py-2.5 px-3">Due Date</th>
                        <th className="py-2.5 px-3 text-right">Amount (INR)</th>
                        <th className="py-2.5 px-3">Status</th>
                        <th className="py-2.5 px-3">Reference</th>
                        <th className="py-2.5 px-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.payables_schedule.map((p) => {
                        const isPaid = p.status === "paid" || paidIds.includes(p.payable_id);
                        return (
                          <tr key={p.payable_id} className="hover:bg-slate-50/60">
                            <td className="py-3 px-3 font-semibold text-slate-900">{p.obligation}</td>
                            <td className="py-3 px-3 text-slate-600">{p.payee}</td>
                            <td className="py-3 px-3 text-slate-600">{p.due_date}</td>
                            <td className="py-3 px-3 text-right font-bold text-slate-900">₹{p.amount.toLocaleString("en-IN")}</td>
                            <td className="py-3 px-3">
                              <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${isPaid ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>
                                {isPaid ? "Paid" : "Due"}
                              </span>
                            </td>
                            <td className="py-3 px-3 font-mono text-[11px] text-slate-500">
                              {isPaid ? (p.payment_reference || "RTGS-CONFIRMED") : "Pending Clearance"}
                            </td>
                            <td className="py-3 px-3 text-right">
                              {isPaid ? (
                                <span className="text-emerald-700 font-bold flex items-center justify-end gap-1">
                                  <Check size={14} /> Settled
                                </span>
                              ) : (
                                <button
                                  onClick={() => handleMarkPaid(p.payable_id)}
                                  className="px-3 py-1 bg-[#0D7B6C] hover:bg-[#09574C] text-white rounded font-bold text-[11px] shadow-sm cursor-pointer"
                                >
                                  Mark Paid
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Centre Monthly Margin Summary</h3>
                  <p className="text-xs text-slate-500 mt-0.5">Live contracted tenant/member revenue vs. master landlord obligations</p>
                </div>
              </div>

              <div className="divide-y divide-slate-100 text-xs">
                <div className="py-2.5 flex justify-between">
                  <span className="text-slate-600 font-medium">Base rent &amp; seat membership revenue</span>
                  <span className="font-semibold text-slate-900">₹{(data.revenue_breakdown?.base_rent_and_seats ?? 0).toLocaleString("en-IN")}</span>
                </div>
                <div className="py-2.5 flex justify-between">
                  <span className="text-slate-600 font-medium">CAM recoveries from members</span>
                  <span className="font-semibold text-slate-900">₹{(data.revenue_breakdown?.cam_recoveries ?? 0).toLocaleString("en-IN")}</span>
                </div>
                <div className="py-2.5 flex justify-between">
                  <span className="text-slate-600 font-medium">Parking &amp; utility charges</span>
                  <span className="font-semibold text-slate-900">₹{(data.revenue_breakdown?.parking_and_utilities ?? 0).toLocaleString("en-IN")}</span>
                </div>
                <div className="py-3 flex justify-between bg-slate-50/80 px-2 rounded font-bold">
                  <span className="text-slate-900">Total Member / Tenant Revenue</span>
                  <span className="text-slate-900">₹{data.kpis.total_member_revenue.toLocaleString("en-IN")}</span>
                </div>
                <div className="py-2.5 flex justify-between text-red-600">
                  <span className="font-medium">Head-lease rent payable to master landlord</span>
                  <span className="font-semibold">-₹{data.kpis.head_lease_rent.toLocaleString("en-IN")}</span>
                </div>
                <div className="py-2.5 flex justify-between text-red-600">
                  <span className="font-medium">CAM payable to landlord</span>
                  <span className="font-semibold">-₹{data.kpis.cam_payable.toLocaleString("en-IN")}</span>
                </div>
                <div className="py-3.5 flex justify-between bg-emerald-50 px-3 rounded-lg border border-emerald-200 font-extrabold text-sm text-emerald-950">
                  <span>Net Operator Margin</span>
                  <span className="text-[#0D7B6C]">
                    ₹{data.kpis.centre_contribution.toLocaleString("en-IN")} ({data.kpis.contribution_margin_pct}% margin)
                  </span>
                </div>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
              <h3 className="text-sm font-bold text-slate-900">Member / Sub-Lease Contracts Breakdown ({data.member_plans.length})</h3>
              {data.member_plans.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-500">No active tenant / member sub-leases recorded yet.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 uppercase border-y border-slate-200 font-semibold">
                      <tr>
                        <th className="py-2.5 px-3">Tenant / Member</th>
                        <th className="py-2.5 px-3">Property / Unit</th>
                        <th className="py-2.5 px-3">Plan</th>
                        <th className="py-2.5 px-3">Billing Basis</th>
                        <th className="py-2.5 px-3 text-center">Seats</th>
                        <th className="py-2.5 px-3 text-right">Monthly Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.member_plans.map((m, idx) => (
                        <tr key={idx} className="hover:bg-slate-50/60">
                          <td className="py-2.5 px-3 font-semibold text-slate-900">{m.member_name}</td>
                          <td className="py-2.5 px-3 text-slate-600">{m.property_name} • {m.space_name}</td>
                          <td className="py-2.5 px-3 text-slate-600">{m.plan}</td>
                          <td className="py-2.5 px-3 text-slate-500 text-[11px]">{m.billing_basis}</td>
                          <td className="py-2.5 px-3 text-center font-bold text-slate-900">{m.contracted_seats ?? "—"}</td>
                          <td className="py-2.5 px-3 text-right font-bold text-[#0D7B6C]">₹{m.monthly_amount.toLocaleString("en-IN")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
