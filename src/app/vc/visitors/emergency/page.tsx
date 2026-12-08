"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import { VisitorPropertyPicker, useVisitorCoreContext } from "@/components/visitor/VisitorCoreContext";
import {
  Flame,
  CheckCircle2,
  Printer,
  Download,
  Phone,
  RefreshCw,
  Loader2,
  ShieldAlert,
} from "lucide-react";

interface Evacuee {
  visitId: string;
  name: string;
  company: string;
  mobile: string;
  hostName: string;
  propertyId: string;
  propertyName: string;
  floor: string;
  zoneId: string;
  checkinAt: string;
  visitorType: string;
  status: "inside" | "safe" | "missing";
  evacuationMarkedBy?: string | null;
  evacuationUpdatedAt?: string | null;
}

export default function EmergencyRollCallPage() {
  const { context: coreCtx, reload: reloadCore } = useVisitorCoreContext();
  const [selectedPropertyId, setSelectedPropertyId] = useState("ALL");
  const [alarmActive, setAlarmActive] = useState(false);
  const [loading, setLoading] = useState(true);
  const [selectedFloor, setSelectedFloor] = useState("all");
  const [selectedZone, setSelectedZone] = useState("all");
  const [incidentNote, setIncidentNote] = useState("");
  const [incidentSavedMsg, setIncidentSavedMsg] = useState("");
  const [evacuees, setEvacuees] = useState<Evacuee[]>([]);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const fetchLiveEvacuees = async (propFilter = selectedPropertyId) => {
    setLoading(true);
    try {
      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
      const params = new URLSearchParams();
      if (org) params.set("orgId", org);
      if (propFilter && propFilter !== "ALL") params.set("propertyId", propFilter);
      const res = await fetch(
        `/api/vc/visitors/emergency${params.toString() ? `?${params.toString()}` : ""}`,
        { headers: getClientAuthHeaders() }
      );
      const json = await res.json();
      if (json.success) {
        setAlarmActive(Boolean(json.emergencyActive));
        if (Array.isArray(json.occupants)) {
          setEvacuees(
            json.occupants.map((occ: any) => ({
              visitId: occ.visitId,
              name: occ.name,
              company: occ.company || "Individual",
              mobile: occ.mobile,
              hostName: occ.hostName || "Reception",
              propertyId: occ.propertyId || "",
              propertyName: occ.propertyName || "OfficeX Facility",
              floor: occ.floor || "Lobby",
              zoneId: occ.zoneId || "Main Building",
              checkinAt: occ.checkinAt,
              visitorType: occ.visitorType,
              status: (occ.evacuationStatus as "safe" | "missing" | "inside") || "inside",
              evacuationMarkedBy: occ.evacuationMarkedBy || null,
              evacuationUpdatedAt: occ.evacuationUpdatedAt || null,
            }))
          );
        }
      }
    } catch (err) {
      console.error("Error fetching emergency list:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchLiveEvacuees(selectedPropertyId);
  }, [selectedPropertyId]);

  const toggleAlarm = async () => {
    const next = !alarmActive;
    setAlarmActive(next);
    try {
      await fetch("/api/vc/visitors/emergency", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({ active: next }),
      });
    } catch (err) {
      console.error("Failed to toggle emergency mode:", err);
    }
  };

  const markStatus = async (visitId: string, status: "safe" | "missing" | "inside") => {
    setUpdatingId(visitId);
    setEvacuees((prev) =>
      prev.map((e) => (e.visitId === visitId ? { ...e, status } : e))
    );
    try {
      await fetch("/api/vc/visitors/emergency", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({ visitId, evacuationStatus: status }),
      });
      await fetchLiveEvacuees(selectedPropertyId);
    } catch (err) {
      console.error("Failed to persist evacuation status:", err);
    } finally {
      setUpdatingId(null);
    }
  };

  const handleLogIncidentNote = async () => {
    if (!incidentNote.trim()) return;
    try {
      const res = await fetch("/api/vc/visitors/emergency", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({ incidentNote: incidentNote.trim() }),
      });
      if (res.ok) {
        setIncidentSavedMsg("Emergency incident log recorded (WF-V04).");
        setIncidentNote("");
        setTimeout(() => setIncidentSavedMsg(""), 4000);
      }
    } catch {}
  };

  const total = evacuees.length;
  const safeCount = evacuees.filter((e) => e.status === "safe").length;
  const missingCount = evacuees.filter((e) => e.status === "missing").length;
  const unverifiedCount = evacuees.filter((e) => e.status === "inside").length;

  const handlePrint = () => {
    window.print();
  };

  const handleExport = () => {
    const rows = [
      "Name,Company,Mobile,Building,Host,Floor,Zone,Evacuation Status,Marked By,Marked At",
      ...evacuees.map(
        (e) =>
          `"${e.name}","${e.company}","${e.mobile}","${e.propertyName}","${e.hostName}","${e.floor}","${e.zoneId}","${e.status.toUpperCase()}","${e.evacuationMarkedBy || ""}","${e.evacuationUpdatedAt || ""}"`
      ),
    ].join("\n");
    const blob = new Blob([rows], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", `officex_evacuation_manifest_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const floors = Array.from(new Set(evacuees.map((e) => e.floor).filter(Boolean)));
  const zones = Array.from(new Set(evacuees.map((e) => e.zoneId).filter(Boolean)));
  const filtered = evacuees.filter((e) => {
    const matchFloor = selectedFloor === "all" || (e.floor || "").includes(selectedFloor);
    const matchZone = selectedZone === "all" || (e.zoneId || "").includes(selectedZone);
    return matchFloor && matchZone;
  });

  return (
    <div className="space-y-6 animate-fadeIn pb-12">
      {/* Alarm Banner */}
      <div
        className={`p-4 sm:p-5 rounded-3xl border-2 shadow-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
          alarmActive ? "bg-rose-50 border-rose-500" : "bg-white border-slate-200"
        }`}
      >
        <div className="flex items-center gap-3">
          <div
            className={`w-12 h-12 rounded-2xl flex items-center justify-center ${
              alarmActive ? "bg-rose-500/20 text-rose-600 animate-pulse" : "bg-slate-100 text-rose-600"
            }`}
          >
            <Flame className="w-7 h-7" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span
                className={`text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded ${
                  alarmActive ? "bg-rose-600 text-white" : "bg-slate-100 text-slate-700"
                }`}
              >
                {alarmActive ? "CODE RED EVACUATION ACTIVE" : "STANDBY ROLL CALL"}
              </span>
            </div>
            <h1 className="text-xl font-black text-slate-900 mt-0.5">Emergency Roll Call &amp; Accountability</h1>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={toggleAlarm}
            className={`px-3.5 py-2 rounded-xl text-xs font-black flex items-center gap-1.5 ${
              alarmActive
                ? "bg-emerald-600 hover:bg-emerald-500 text-white"
                : "bg-rose-600 hover:bg-rose-500 text-white"
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>{alarmActive ? "Stand Down Emergency" : "Declare Emergency"}</span>
          </button>
          <button
            type="button"
            onClick={() => fetchLiveEvacuees()}
            disabled={loading}
            className="px-3.5 py-2 rounded-xl bg-white border border-slate-300 text-slate-800 text-xs font-bold hover:bg-slate-100 flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Sync Headcount</span>
          </button>
          <button
            type="button"
            onClick={handleExport}
            className="px-3.5 py-2 rounded-xl bg-white border border-slate-300 text-slate-800 text-xs font-bold hover:bg-slate-100 flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-black shadow-lg shadow-xs flex items-center gap-1.5"
          >
            <Printer className="w-4 h-4" />
            <span>Print Manifest</span>
          </button>
        </div>
      </div>

      {/* KPI Tally Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
        <div className="p-4 rounded-2xl bg-white border border-slate-200">
          <div className="text-xs text-slate-500 font-medium">Total On-Site</div>
          <div className="text-2xl font-black text-slate-900 font-mono mt-1">{total}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">Active checked-in visitors</div>
        </div>

        <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-500/30">
          <div className="text-xs text-[#0D7B6C] font-bold">Marked Safe</div>
          <div className="text-2xl font-black text-emerald-700 font-mono mt-1">{safeCount}</div>
          <div className="text-[11px] text-[#0D7B6C]/70 mt-0.5">Verified at assembly point</div>
        </div>

        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-500/30">
          <div className="text-xs text-rose-600 font-bold">Unaccounted / Missing</div>
          <div className="text-2xl font-black text-rose-700 font-mono mt-1">{missingCount}</div>
          <div className="text-[11px] text-rose-600/70 mt-0.5">Action team dispatched</div>
        </div>

        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-500/30">
          <div className="text-xs text-amber-600 font-bold">Pending Status</div>
          <div className="text-2xl font-black text-amber-800 font-mono mt-1">{unverifiedCount}</div>
          <div className="text-[11px] text-amber-600/70 mt-0.5">Awaiting floor warden check</div>
        </div>
      </div>

      {alarmActive && (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
          <input
            type="text"
            value={incidentNote}
            onChange={(e) => setIncidentNote(e.target.value)}
            placeholder="Record Emergency Incident / Evacuation Summary (WF-V04)..."
            className="flex-1 bg-white border border-rose-200 rounded-xl px-3 py-2 text-slate-900"
          />
          <button
            type="button"
            onClick={handleLogIncidentNote}
            className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold"
          >
            Log Incident Note
          </button>
          {incidentSavedMsg && <span className="text-emerald-700 font-bold">{incidentSavedMsg}</span>}
        </div>
      )}

      {/* Property / Building, Floor & Zone Filters (VC-13 / V-030) */}
      <div className="p-3.5 rounded-2xl bg-white border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <VisitorPropertyPicker
            properties={coreCtx.properties}
            value={selectedPropertyId}
            onChange={(id) => setSelectedPropertyId(id)}
            onPropertyAdded={() => reloadCore()}
            allowAll
            compact
          />
          <select
            value={selectedFloor}
            onChange={(e) => setSelectedFloor(e.target.value)}
            className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 text-slate-900"
          >
            <option value="all">All Floors</option>
            {floors.map((f) => (
              <option key={f} value={f}>{f}</option>
            ))}
          </select>
          <select
            value={selectedZone}
            onChange={(e) => setSelectedZone(e.target.value)}
            className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 text-slate-900"
          >
            <option value="all">All Zones</option>
            {zones.map((z) => (
              <option key={z} value={z}>{z}</option>
            ))}
          </select>
        </div>

        <div className="text-slate-500">
          Showing: <span className="text-slate-900 font-mono font-bold">{filtered.length}</span> occupants
        </div>
      </div>

      {/* Manifest Table */}
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-xl">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 text-slate-500 font-bold border-b border-slate-200 uppercase tracking-wider">
            <tr>
              <th className="py-3 px-4">Visitor &amp; Entity</th>
              <th className="py-3 px-4">Phone / Contact</th>
              <th className="py-3 px-4">Host Person</th>
              <th className="py-3 px-4">Floor / Zone</th>
              <th className="py-3 px-4">Tally Status</th>
              <th className="py-3 px-4 text-right">Floor Warden Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-slate-700">
            {loading && evacuees.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-12 text-center text-slate-500">
                  <Loader2 className="w-6 h-6 animate-spin mx-auto text-rose-600 mb-2" />
                  <div>Loading live occupants for evacuation roll call...</div>
                </td>
              </tr>
            ) : filtered.length > 0 ? (
              filtered.map((person) => (
                <tr key={person.visitId} className="hover:bg-slate-100 transition-colors">
                  <td className="py-3.5 px-4">
                    <div className="font-bold text-slate-900 text-sm">{person.name}</div>
                    <div className="text-slate-500 text-[11px]">
                      {person.company} • {person.visitorType?.toUpperCase()}
                    </div>
                  </td>

                  <td className="py-3.5 px-4 font-mono text-slate-700">
                    <a href={`tel:${person.mobile}`} className="hover:text-[#0D7B6C] flex items-center gap-1">
                      <Phone className="w-3 h-3 text-slate-500" />
                      <span>{person.mobile}</span>
                    </a>
                  </td>

                  <td className="py-3.5 px-4">
                    <div className="font-semibold text-slate-900">{person.hostName}</div>
                  </td>

                  <td className="py-3.5 px-4">
                    <div className="text-slate-900 font-medium">{person.propertyName}</div>
                    <div className="text-slate-500 text-[11px]">{person.floor} • {person.zoneId}</div>
                  </td>

                  <td className="py-3.5 px-4">
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-black uppercase ${
                        person.status === "safe"
                          ? "bg-emerald-500/20 text-[#0D7B6C] border border-emerald-500/30"
                          : person.status === "missing"
                          ? "bg-rose-500/20 text-rose-600 border border-rose-500/30"
                          : "bg-amber-500/20 text-amber-600 border border-amber-500/30"
                      }`}
                    >
                      {person.status}
                    </span>
                    {person.evacuationUpdatedAt && (
                      <div className="text-[10px] text-slate-500 mt-1">
                        {new Date(person.evacuationUpdatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                        {person.evacuationMarkedBy ? ` · ${person.evacuationMarkedBy}` : ""}
                      </div>
                    )}
                  </td>

                  <td className="py-3.5 px-4 text-right space-x-1.5">
                    <button
                      type="button"
                      disabled={updatingId === person.visitId}
                      onClick={() => markStatus(person.visitId, "safe")}
                      className={`px-3 py-1 rounded-lg text-xs font-bold transition-all ${
                        person.status === "safe"
                          ? "bg-emerald-600 text-white font-black shadow-sm"
                          : "bg-slate-100 hover:bg-emerald-50 hover:text-emerald-700 text-slate-700 border border-slate-300"
                      }`}
                    >
                      Safe
                    </button>
                    <button
                      type="button"
                      disabled={updatingId === person.visitId}
                      onClick={() => markStatus(person.visitId, "missing")}
                      className={`px-3 py-1 rounded-lg text-xs font-bold transition-all ${
                        person.status === "missing"
                          ? "bg-rose-600 text-white font-black shadow-sm"
                          : "bg-slate-100 hover:bg-rose-50 hover:text-rose-700 text-slate-700 border border-slate-300"
                      }`}
                    >
                      Missing
                    </button>
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={6} className="py-12 text-center text-slate-500">
                  <CheckCircle2 className="w-8 h-8 mx-auto text-emerald-500 mb-2 opacity-60" />
                  <div>All clear! No visitors or contractors currently inside this building zone.</div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
