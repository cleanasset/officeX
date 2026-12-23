"use client";

import React, { useEffect, useState } from "react";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import { Users, RefreshCw } from "lucide-react";

interface FlexPayload {
  period: string;
  resources: Array<{ id: string; name: string; resource_type: string; capacity: number; hourly_rate: string; daily_rate: string; monthly_rate: string }>;
  memberships: Array<{ id: string; member_name: string; plan_name: string; billing_basis: string; contracted_seats: number; minimum_seats: number; inclusions_bundled: boolean }>;
  bookings: Array<{ id: string; guest_or_member_name: string; booking_type: string; booking_date: string; quantity: string; unit_rate: string; billable_amount: string }>;
  billing_preview: Array<{ membership_id: string; member_name: string; plan_name: string; billing_basis: string; billable_seats: number; occupied_seats: number; meeting_room_overage_hours: number; total_amount: number }>;
  centre_pnl: {
    total_member_revenue: number;
    standalone_booking_revenue: number;
    head_lease_rent_payable: number;
    cam_payable: number;
    centre_opex: number;
    total_costs: number;
    centre_contribution: number;
    contribution_margin_pct: number;
    seat_capacity: number;
    occupied_seats: number;
    seat_occupancy_pct: number;
    rev_per_occupied_seat_inr: number;
    break_even_occupancy_pct: number;
  };
}

export default function FlexWorkspacePage() {
  const [period, setPeriod] = useState(new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 7));
  const [data, setData] = useState<FlexPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [quickModal, setQuickModal] = useState<"resource" | "membership" | "booking" | null>(null);
  const [propId, setPropId] = useState("");
  const [formName, setFormName] = useState("");
  const [formSub, setFormSub] = useState("");
  const [formType, setFormType] = useState("hot_desk");
  const [formRate, setFormRate] = useState("0");
  const [formQty, setFormQty] = useState("1");
  const [savingQuick, setSavingQuick] = useState(false);

  const handleQuickSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickModal || !propId.trim() || !formName.trim()) {
      setError("Property ID and Name are required.");
      return;
    }
    setSavingQuick(true);
    setError(null);
    setNotice(null);
    try {
      const payload =
        quickModal === "resource"
          ? { action: "create_resource", property_id: propId.trim(), resource_type: formType, name: formName.trim(), capacity: Number(formQty) || 1, hourly_rate: Number(formRate) || 0, daily_rate: Number(formRate) || 0, monthly_rate: Number(formRate) || 0 }
          : quickModal === "membership"
            ? { action: "create_membership", property_id: propId.trim(), member_name: formName.trim(), plan_name: formSub.trim() || "Flex Plan", billing_basis: "contracted", contracted_seats: Number(formQty) || 1, seat_rate: Number(formRate) || 0 }
            : { action: "log_booking", property_id: propId.trim(), booking_type: formType, guest_or_member_name: formName.trim(), quantity: Number(formQty) || 1, unit_rate: Number(formRate) || 0, booking_date: new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10) };
      const res = await fetch("/api/flex/workspace", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Action failed.");
        return;
      }
      setNotice(`Saved ${quickModal} successfully.`);
      setQuickModal(null);
      setFormName("");
      setFormSub("");
      load();
    } catch {
      setError("Network error.");
    } finally {
      setSavingQuick(false);
    }
  };

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/flex/workspace?period=${encodeURIComponent(period)}`, {
        headers: getClientAuthHeaders(),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Failed to load co-working workspace data.");
        setData(null);
      } else {
        setData(json);
      }
    } catch {
      setError("Network error while loading co-working data.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [period]);

  const pnl = data?.centre_pnl;

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Users size={20} className="text-[#0D7B6C]" /> Flex &amp; Co-Working Operations
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Internal Rent Roll operator view: seat inventory, memberships, day passes, meeting-room overages, and live Centre P&amp;L.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={() => { setQuickModal("resource"); setFormType("hot_desk"); }} className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold cursor-pointer">+ Resource</button>
          <button onClick={() => setQuickModal("membership")} className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold cursor-pointer">+ Membership</button>
          <button onClick={() => { setQuickModal("booking"); setFormType("day_pass"); }} className="px-2.5 py-1.5 text-xs rounded-lg bg-[#0D7B6C] text-white hover:bg-[#0A6357] font-semibold cursor-pointer">+ Booking / Pass</button>
          <input
            type="month"
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
            className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 bg-white font-medium"
          />
          <button
            onClick={load}
            className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold flex items-center gap-1"
          >
            <RefreshCw size={13} /> Refresh
          </button>
        </div>
      </div>

      {notice && <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs">{notice}</div>}
      {quickModal && (
        <form onSubmit={handleQuickSubmit} className="bg-white rounded-2xl border border-slate-200 p-4 grid grid-cols-1 sm:grid-cols-6 gap-2.5 text-xs items-end">
          <div><label className="font-bold block mb-1">Property ID *</label><input value={propId} onChange={(e) => setPropId(e.target.value)} placeholder="Property UUID" className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300" /></div>
          <div><label className="font-bold block mb-1">{quickModal === "resource" ? "Resource Name *" : quickModal === "membership" ? "Member Name *" : "Guest / Member *"}</label><input value={formName} onChange={(e) => setFormName(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300" /></div>
          {quickModal === "membership" ? (
            <div><label className="font-bold block mb-1">Plan Name</label><input value={formSub} onChange={(e) => setFormSub(e.target.value)} placeholder="Dedicated Desk" className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300" /></div>
          ) : (
            <div><label className="font-bold block mb-1">Type</label><select value={formType} onChange={(e) => setFormType(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white">{quickModal === "resource" ? (<><option value="hot_desk">Hot Desk</option><option value="dedicated_desk">Dedicated Desk</option><option value="private_cabin">Private Cabin</option><option value="meeting_room">Meeting Room</option></>) : (<><option value="day_pass">Day Pass</option><option value="meeting_room">Meeting Room</option><option value="printing">Printing</option><option value="extra_parking">Extra Parking</option></>)}</select></div>
          )}
          <div><label className="font-bold block mb-1">{quickModal === "resource" ? "Capacity" : quickModal === "membership" ? "Seats" : "Qty"}</label><input type="number" min="1" value={formQty} onChange={(e) => setFormQty(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300" /></div>
          <div><label className="font-bold block mb-1">Rate (₹)</label><input type="number" min="0" step="any" value={formRate} onChange={(e) => setFormRate(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300" /></div>
          <div className="flex gap-1.5"><button type="submit" disabled={savingQuick} className="flex-1 px-3 py-1.5 rounded-lg bg-[#0D7B6C] text-white font-bold cursor-pointer disabled:opacity-50">{savingQuick ? "…" : "Save"}</button><button type="button" onClick={() => setQuickModal(null)} className="px-2.5 py-1.5 rounded-lg border border-slate-300 cursor-pointer">Cancel</button></div>
        </form>
      )}

      {error && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs">{error}</div>}

      {loading ? (
        <div className="p-10 text-center text-xs text-slate-500 bg-white rounded-2xl border border-slate-200">Loading workspace metrics…</div>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="bg-white p-4 rounded-xl border border-slate-200">
              <div className="text-[10px] font-semibold text-slate-500 uppercase">Member Revenue</div>
              <div className="text-lg font-bold text-slate-900 mt-1">₹{(pnl?.total_member_revenue || 0).toLocaleString("en-IN")}</div>
            </div>
            <div className="bg-white p-4 rounded-xl border border-slate-200">
              <div className="text-[10px] font-semibold text-slate-500 uppercase">Total Costs</div>
              <div className="text-lg font-bold text-rose-700 mt-1">₹{(pnl?.total_costs || 0).toLocaleString("en-IN")}</div>
              <div className="text-[10px] text-slate-400">Opex: ₹{(pnl?.centre_opex || 0).toLocaleString("en-IN")}</div>
            </div>
            <div className="bg-white p-4 rounded-xl border border-slate-200">
              <div className="text-[10px] font-semibold text-slate-500 uppercase">Contribution</div>
              <div className="text-lg font-bold text-[#0D7B6C] mt-1">₹{(pnl?.centre_contribution || 0).toLocaleString("en-IN")}</div>
              <div className="text-[10px] text-slate-500">{pnl?.contribution_margin_pct || 0}% margin</div>
            </div>
            <div className="bg-white p-4 rounded-xl border border-slate-200">
              <div className="text-[10px] font-semibold text-slate-500 uppercase">Seat Occupancy</div>
              <div className="text-lg font-bold text-slate-900 mt-1">{pnl?.seat_occupancy_pct || 0}%</div>
              <div className="text-[10px] text-slate-500">{pnl?.occupied_seats || 0} / {pnl?.seat_capacity || 0} seats</div>
            </div>
            <div className="bg-white p-4 rounded-xl border border-slate-200">
              <div className="text-[10px] font-semibold text-slate-500 uppercase">Break-Even</div>
              <div className="text-lg font-bold text-slate-900 mt-1">{pnl?.break_even_occupancy_pct || 0}%</div>
              <div className="text-[10px] text-slate-500">₹{(pnl?.rev_per_occupied_seat_inr || 0).toLocaleString("en-IN")} / occ. seat</div>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
            <div className="px-4 py-3 border-b border-slate-100 text-xs font-bold text-slate-800">
              Memberships Billing Preview ({data?.billing_preview?.length || 0})
            </div>
            {!data?.billing_preview?.length ? (
              <div className="p-8 text-center text-xs text-slate-500">No active co-working memberships configured yet.</div>
            ) : (
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 uppercase text-[10px]">
                  <tr>
                    <th className="px-4 py-2.5">Member</th>
                    <th className="px-4 py-2.5">Plan</th>
                    <th className="px-4 py-2.5">Basis</th>
                    <th className="px-4 py-2.5 text-right">Billable Seats</th>
                    <th className="px-4 py-2.5 text-right">Mtg Overage (hrs)</th>
                    <th className="px-4 py-2.5 text-right">Monthly Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.billing_preview.map((m) => (
                    <tr key={m.membership_id}>
                      <td className="px-4 py-2.5 font-semibold text-slate-800">{m.member_name}</td>
                      <td className="px-4 py-2.5 text-slate-600">{m.plan_name}</td>
                      <td className="px-4 py-2.5 capitalize">{m.billing_basis}</td>
                      <td className="px-4 py-2.5 text-right font-mono">{m.billable_seats}</td>
                      <td className="px-4 py-2.5 text-right font-mono">{m.meeting_room_overage_hours}</td>
                      <td className="px-4 py-2.5 text-right font-mono font-bold text-[#0D7B6C]">₹{Number(m.total_amount).toLocaleString("en-IN")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </div>
  );
}
