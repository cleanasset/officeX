"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import QRCode from "qrcode";
import {
  AlertTriangle,
  Building,
  CalendarDays,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Lock,
  MapPin,
  Megaphone,
  Plus,
  QrCode,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Timer,
  Trash2,
  UserPlus,
  Wrench,
  X,
} from "lucide-react";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import HelpdeskSubscriptionGateModal from "@/components/ops/HelpdeskSubscriptionGateModal";

type TicketPriority = "Critical" | "High" | "Medium" | "Low";
type TicketStatus = "open" | "assigned" | "in-progress" | "resolved" | "closed";

interface TicketItem {
  id: string;
  ticketCode: string;
  corePropertyId?: string | null;
  propertyName?: string;
  unit?: string;
  title: string;
  category: string;
  priority: TicketPriority;
  status: TicketStatus;
  assignee: string;
  assigneeEmail?: string;
  location: string;
  assetId?: string | null;
  asset?: string;
  slaDeadline: string;
  slaRemaining: string;
  slaState: "Normal" | "At Risk" | "Breached";
  created: string;
  requester: string;
  requesterEmail?: string;
  description?: string;
  resolutionNotes?: string;
  rating?: number | null;
  events?: Array<{
    id: string;
    actorName?: string | null;
    eventType: string;
    message: string;
    createdAt: string;
  }>;
}

const statusColumns: { key: TicketStatus; label: string; color: string }[] = [
  { key: "open", label: "Open (Unassigned)", color: "bg-red-500" },
  { key: "assigned", label: "Assigned", color: "bg-amber-500" },
  { key: "in-progress", label: "In Progress", color: "bg-blue-500" },
  { key: "resolved", label: "Resolved", color: "bg-emerald-500" },
];

export default function HelpdeskCommandCentre() {
  const [tab, setTab] = useState<"queue" | "qr" | "broadcasts">("queue");
  const [view, setView] = useState<"kanban" | "list">("kanban");
  const [searchTerm, setSearchTerm] = useState("");
  const [propertyFilter, setPropertyFilter] = useState("ALL");
  const [priorityFilter, setPriorityFilter] = useState("all");

  const [tickets, setTickets] = useState<TicketItem[]>([]);
  const [metrics, setMetrics] = useState<any>(null);
  const [properties, setProperties] = useState<any[]>([]);
  const [quota, setQuota] = useState<any>(null);
  const [teamAssignees, setTeamAssignees] = useState<
    Array<{ name: string; email: string; role: string }>
  >([]);
  const [assets, setAssets] = useState<any[]>([]);
  const [qrZones, setQrZones] = useState<any[]>([]);
  const [qrPreviews, setQrPreviews] = useState<Record<string, string>>({});
  const [broadcasts, setBroadcasts] = useState<any[]>([]);

  const [subscribed, setSubscribed] = useState<boolean>(true);
  const [unitPriceInr, setUnitPriceInr] = useState<number>(3499);
  const [gateOpen, setGateOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<string | null>(null);

  const [selectedTicket, setSelectedTicket] = useState<TicketItem | null>(null);
  const [customAssignee, setCustomAssignee] = useState("");
  const [commentText, setCommentText] = useState("");
  const [resolutionDraft, setResolutionDraft] = useState("");

  // Create Ticket modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newTicket, setNewTicket] = useState({
    corePropertyId: "",
    unit: "",
    assetId: "",
    title: "",
    category: "HVAC",
    priority: "Medium" as TicketPriority,
    description: "",
  });

  // Add Building modal
  const [addBldgOpen, setAddBldgOpen] = useState(false);
  const [bldgForm, setBldgForm] = useState({ propertyName: "", city: "", address: "" });
  const [bldgError, setBldgError] = useState("");

  // Create QR Zone modal
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [qrForm, setQrForm] = useState({
    corePropertyId: "",
    floorOrZone: "",
    zoneName: "",
    defaultCategory: "HVAC",
    linkedAssetId: "",
  });

  // Create Broadcast form
  const [broadcastForm, setBroadcastForm] = useState({
    corePropertyId: "ALL",
    title: "",
    message: "",
    severity: "info",
    audience: "All Occupants",
  });

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3800);
  };

  const getOrgQuery = () => {
    const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
    return org && org !== "default_org" ? `orgId=${encodeURIComponent(org)}` : "";
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const headers = getClientAuthHeaders();
      const orgQ = getOrgQuery();

      const [statusRes, ctxRes, tickRes, qrRes, bcRes] = await Promise.all([
        fetch(`/api/ops/helpdesk/subscription/status${orgQ ? `?${orgQ}` : ""}`, {
          headers,
          cache: "no-store",
        }),
        fetch(`/api/ops/core-context?module=helpdesk${orgQ ? `&${orgQ}` : ""}`, {
          headers,
          cache: "no-store",
        }),
        fetch(
          `/api/tickets?includeEvents=1${
            propertyFilter !== "ALL" ? `&propertyId=${encodeURIComponent(propertyFilter)}` : ""
          }${orgQ ? `&${orgQ}` : ""}`,
          { headers, cache: "no-store" }
        ),
        fetch(
          `/api/ops/helpdesk/qr-zones${
            propertyFilter !== "ALL" ? `?propertyId=${encodeURIComponent(propertyFilter)}` : ""
          }`,
          { headers, cache: "no-store" }
        ),
        fetch(
          `/api/ops/helpdesk/broadcasts${
            propertyFilter !== "ALL" ? `?propertyId=${encodeURIComponent(propertyFilter)}` : ""
          }`,
          { headers, cache: "no-store" }
        ),
      ]);

      if (statusRes.ok) {
        const sj = await statusRes.json();
        if (sj.unitPriceInr) setUnitPriceInr(Number(sj.unitPriceInr));
        if (!sj.subscribed) {
          setSubscribed(false);
          setLoading(false);
          return;
        }
        setSubscribed(true);
      }

      if (tickRes.status === 402 || ctxRes.status === 402) {
        setSubscribed(false);
        setLoading(false);
        return;
      }

      if (ctxRes.ok) {
        const cj = await ctxRes.json();
        if (cj.success && cj.data) {
          setProperties(cj.data.properties || []);
          setQuota(cj.data.helpdeskQuota || null);
          setTeamAssignees(cj.data.teamAssignees || []);
          setAssets(cj.data.assets || []);
          if (!newTicket.corePropertyId && cj.data.properties?.[0]?.id) {
            setNewTicket((p) => ({ ...p, corePropertyId: cj.data.properties[0].id }));
          }
          if (!qrForm.corePropertyId && cj.data.properties?.[0]?.id) {
            setQrForm((p) => ({ ...p, corePropertyId: cj.data.properties[0].id }));
          }
        }
      }

      if (tickRes.ok) {
        const tj = await tickRes.json();
        if (tj.success) {
          setTickets(tj.tickets || []);
          setMetrics(tj.metrics || null);
        }
      }

      if (qrRes.ok) {
        const qj = await qrRes.json();
        const list = qj.zones || [];
        setQrZones(list);
        const origin = typeof window !== "undefined" ? window.location.origin : "";
        const previews: Record<string, string> = {};
        for (const z of list) {
          try {
            previews[z.id] = await QRCode.toDataURL(
              `${origin}/ticket/${encodeURIComponent(z.qrToken)}`,
              { width: 220, margin: 1 }
            );
          } catch {}
        }
        setQrPreviews(previews);
      }

      if (bcRes.ok) {
        const bj = await bcRes.json();
        setBroadcasts(bj.broadcasts || []);
      }
    } catch (err) {
      console.error("Error loading Helpdesk console:", err);
    } finally {
      setLoading(false);
    }
  }, [propertyFilter]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch("/api/tickets", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify(newTicket),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        showToast(json.error || "Failed to create ticket");
        return;
      }
      setCreateOpen(false);
      setNewTicket((p) => ({ ...p, title: "", description: "", unit: "", assetId: "" }));
      showToast(`Created ${json.ticket.ticketCode} cleanly`);
      await loadAll();
    } catch {
      showToast("Error creating ticket");
    }
  };

  const handlePatchTicket = async (payload: Record<string, any>, toastMsg?: string) => {
    try {
      const res = await fetch("/api/tickets", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        showToast(json.error || "Update failed");
        return;
      }
      if (toastMsg) showToast(toastMsg);
      setSelectedTicket(json.ticket);
      setTickets((prev) => prev.map((t) => (t.id === json.ticket.id ? json.ticket : t)));
    } catch {
      showToast("Failed to update ticket");
    }
  };

  const handleAddBuilding = async (e: React.FormEvent) => {
    e.preventDefault();
    setBldgError("");
    const res = await fetch("/api/ops/core-context", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
      body: JSON.stringify({ ...bldgForm, module: "helpdesk" }),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      setBldgError(json.message || "Could not add building");
      return;
    }
    setAddBldgOpen(false);
    setBldgForm({ propertyName: "", city: "", address: "" });
    showToast(`Added building "${json.data.propertyName}"`);
    await loadAll();
  };

  const handleCreateQrZone = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/ops/helpdesk/qr-zones", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
      body: JSON.stringify(qrForm),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      showToast(json.error || "Failed to generate QR sticker");
      return;
    }
    setQrModalOpen(false);
    setQrForm((p) => ({ ...p, floorOrZone: "", zoneName: "", linkedAssetId: "" }));
    showToast(`QR Dispatch Sticker ${json.zone.qrToken} ready`);
    await loadAll();
  };

  const handleDeleteQrZone = async (id: string) => {
    const res = await fetch(`/api/ops/helpdesk/qr-zones?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: getClientAuthHeaders(),
    });
    if (res.ok) {
      showToast("QR sticker deleted");
      await loadAll();
    }
  };

  const handlePublishBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/ops/helpdesk/broadcasts", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
      body: JSON.stringify(broadcastForm),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      showToast(json.error || "Failed to publish circular");
      return;
    }
    setBroadcastForm((p) => ({ ...p, title: "", message: "" }));
    showToast("Tenant broadcast published");
    await loadAll();
  };

  const filtered = tickets.filter((t) => {
    if (priorityFilter !== "all" && t.priority !== priorityFilter) return false;
    if (!searchTerm.trim()) return true;
    const q = searchTerm.toLowerCase();
    return (
      t.title.toLowerCase().includes(q) ||
      t.ticketCode.toLowerCase().includes(q) ||
      t.location.toLowerCase().includes(q) ||
      t.assignee.toLowerCase().includes(q)
    );
  });

  const slaColor = (state: string) =>
    state === "Breached"
      ? "bg-red-100 text-red-700 border-red-300"
      : state === "At Risk"
      ? "bg-amber-100 text-amber-800 border-amber-300"
      : "bg-emerald-100 text-emerald-700 border-emerald-300";

  const priorityColor = (p: string) =>
    p === "Critical"
      ? "bg-red-600"
      : p === "High"
      ? "bg-orange-500"
      : p === "Medium"
      ? "bg-blue-500"
      : "bg-slate-500";

  if (!loading && !subscribed) {
    return (
      <div className="max-w-3xl mx-auto py-12 px-4">
        <div className="bg-white rounded-3xl border border-slate-200 p-8 text-center shadow-sm space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-cyan-50 border border-cyan-200 text-[#0D7B6C] flex items-center justify-center mx-auto">
            <Lock size={24} />
          </div>
          <h1 className="text-2xl font-black text-slate-900">
            Activate Tenant Helpdesk &amp; Rooms SaaS
          </h1>
          <p className="text-sm text-slate-600 max-w-lg mx-auto">
            Subscribe starting at ₹{unitPriceInr.toLocaleString("en-IN")}/building/month to unlock 10-second QR ticket capture, live SLA escalation timers, boardroom reservations, and building broadcasts.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              onClick={() => setGateOpen(true)}
              className="px-6 py-3 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white text-xs font-bold cursor-pointer"
            >
              Activate via Razorpay / Voucher
            </button>
            <Link
              href="/operate/pricing?mode=standalone&module=helpdesk"
              className="px-6 py-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold"
            >
              Compare Plans
            </Link>
          </div>
        </div>
        <HelpdeskSubscriptionGateModal
          isOpen={gateOpen}
          onClose={() => setGateOpen(false)}
          onSuccess={() => loadAll()}
          unitPriceInr={unitPriceInr}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6 font-sans text-slate-900 pb-12 max-w-7xl mx-auto">
      {toast && (
        <div className="fixed bottom-6 right-6 z-50 bg-gray-900 text-white text-xs font-bold px-4 py-3 rounded-xl shadow-2xl flex items-center gap-2">
          <CheckCircle2 size={16} className="text-emerald-400" />
          <span>{toast}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-gray-900">
            Helpdesk Command Centre
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Live PostgreSQL ticket queue, 10-second QR dispatch points, real SLA tracking, and tenant broadcasts.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <select
            value={propertyFilter}
            onChange={(e) => setPropertyFilter(e.target.value)}
            className="px-3 py-2 rounded-xl border border-gray-200 bg-white text-xs font-bold text-gray-700"
          >
            <option value="ALL">All Licensed Buildings ({properties.length})</option>
            {properties.map((p) => (
              <option key={p.id} value={p.id}>
                {p.propertyName}
              </option>
            ))}
          </select>

          {quota && (
            <span className="px-3 py-2 rounded-xl bg-slate-100 border border-slate-200 text-[11px] font-bold text-slate-700">
              Buildings: {quota.usedBuildings}/{quota.unlimited ? "∞" : quota.licensedBuildings}
            </span>
          )}

          <button
            onClick={() => setAddBldgOpen(true)}
            className="px-3 py-2 rounded-xl bg-white border border-gray-200 hover:bg-gray-50 text-xs font-bold text-gray-700 flex items-center gap-1 cursor-pointer"
          >
            <Building size={13} className="text-[#0F8B7D]" /> + Building
          </button>

          <Link
            href="/ops/rooms"
            className="px-3 py-2 rounded-xl bg-white border border-gray-200 hover:bg-gray-50 text-xs font-bold text-gray-700 flex items-center gap-1.5"
          >
            <CalendarDays size={13} className="text-[#0F8B7D]" /> Rooms Booking
          </Link>

          <Link
            href="/ops/sla"
            className="px-3 py-2 rounded-xl bg-white border border-gray-200 hover:bg-gray-50 text-xs font-bold text-gray-700 flex items-center gap-1.5"
          >
            <Sparkles size={13} className="text-[#0F8B7D]" /> Live SLA
          </Link>

          <button
            onClick={() => setCreateOpen(true)}
            className="px-4 py-2 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white text-xs font-bold shadow-xs flex items-center gap-1.5 cursor-pointer"
          >
            <Plus size={14} /> New Ticket
          </button>
        </div>
      </div>

      {/* Live KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          {
            label: "Open Tickets",
            value: metrics?.openTickets ?? filtered.filter((t) => t.status === "open").length,
            icon: AlertTriangle,
            color: "text-red-600",
          },
          {
            label: "Assigned / Active",
            value:
              metrics?.inProgressTickets ??
              filtered.filter((t) => t.status === "in-progress" || t.status === "assigned").length,
            icon: Timer,
            color: "text-blue-600",
          },
          {
            label: "SLA Breached (Live)",
            value:
              metrics?.breachedOpenCount ??
              filtered.filter((t) => t.status !== "resolved" && t.status !== "closed" && t.slaState === "Breached").length,
            icon: Clock,
            color: "text-rose-600",
          },
          {
            label: "SLA Compliance",
            value: `${metrics?.slaCompliancePct ?? 100}%`,
            icon: CheckCircle2,
            color: "text-emerald-600",
          },
        ].map((kpi) => (
          <div
            key={kpi.label}
            className="p-4.5 rounded-2xl bg-white border border-gray-200 shadow-2xs flex items-center gap-3.5"
          >
            <kpi.icon size={22} className={kpi.color} />
            <div>
              <div className="text-2xl font-black text-gray-900">{kpi.value}</div>
              <span className="text-[9px] font-bold text-slate-400 uppercase tracking-widest">
                {kpi.label}
              </span>
            </div>
          </div>
        ))}
      </div>

      {/* Section Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex bg-gray-100 rounded-xl p-1 border border-gray-200">
          {[
            { id: "queue", label: `Work Order Queue (${tickets.length})` },
            { id: "qr", label: `10-Sec QR Stickers (${qrZones.length})` },
            { id: "broadcasts", label: `Tenant Broadcasts (${broadcasts.length})` },
          ].map((item) => (
            <button
              key={item.id}
              onClick={() => setTab(item.id as any)}
              className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                tab === item.id ? "bg-white text-slate-900 shadow-xs" : "text-slate-500"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {tab === "queue" && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-white border border-gray-200 w-64 shadow-2xs">
              <Search size={14} className="text-slate-400" />
              <input
                type="text"
                placeholder="Search TK code, title, location..."
                className="text-xs bg-transparent border-none outline-none flex-1"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
            </div>
            <select
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value)}
              className="px-3 py-2 rounded-xl border border-gray-200 bg-white text-xs font-bold text-gray-700"
            >
              <option value="all">All Priorities</option>
              <option value="Critical">Critical (1h)</option>
              <option value="High">High (2h)</option>
              <option value="Medium">Medium (4h)</option>
              <option value="Low">Low (24h)</option>
            </select>
            <div className="flex bg-gray-100 rounded-xl p-1 border border-gray-200">
              <button
                onClick={() => setView("kanban")}
                className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                  view === "kanban" ? "bg-white text-slate-900 shadow-xs" : "text-slate-500"
                }`}
              >
                Kanban
              </button>
              <button
                onClick={() => setView("list")}
                className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                  view === "list" ? "bg-white text-slate-900 shadow-xs" : "text-slate-500"
                }`}
              >
                List
              </button>
            </div>
          </div>
        )}
      </div>

      {/* TAB 1: WORK ORDER QUEUE */}
      {tab === "queue" && view === "kanban" && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 min-h-[380px] items-start">
          {statusColumns.map((col) => {
            const colTickets = filtered.filter((t) => t.status === col.key);
            return (
              <div
                key={col.key}
                className="flex flex-col gap-3 bg-gray-50/70 p-3 rounded-2xl border border-gray-200/90 shadow-2xs"
              >
                <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-white border border-gray-200 shadow-2xs">
                  <span className={`w-2.5 h-2.5 rounded-full ${col.color}`} />
                  <span className="text-xs font-black text-gray-900 uppercase tracking-wider">
                    {col.label}
                  </span>
                  <span className="ml-auto text-[10px] font-black text-slate-700 bg-gray-100 px-2 py-0.5 rounded-full">
                    {colTickets.length}
                  </span>
                </div>

                <div className="space-y-3 min-h-[140px]">
                  {colTickets.length === 0 ? (
                    <div className="text-center py-8 text-[11px] text-slate-400 font-medium">
                      No tickets in {col.label}
                    </div>
                  ) : (
                    colTickets.map((t) => (
                      <div
                        key={t.id}
                        onClick={() => {
                          setSelectedTicket(t);
                          setResolutionDraft(t.resolutionNotes || "");
                          setCustomAssignee("");
                        }}
                        className="bg-white rounded-xl border border-gray-200 p-4 shadow-2xs hover:shadow-md hover:border-[#0F8B7D]/40 transition-all space-y-2.5 cursor-pointer group"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-black text-[#0F8B7D] group-hover:underline">
                            {t.ticketCode}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md text-[9px] font-black text-white ${priorityColor(
                              t.priority
                            )}`}
                          >
                            {t.priority}
                          </span>
                        </div>
                        <h4 className="text-xs font-bold text-gray-900 leading-snug group-hover:text-[#0F8B7D]">
                          {t.title}
                        </h4>
                        <p className="text-[10px] text-gray-500 flex items-center gap-1">
                          <MapPin size={11} className="text-gray-400 shrink-0" /> {t.location}
                        </p>
                        <div className="pt-2 border-t border-gray-100 flex items-center justify-between text-[10px]">
                          <span className="text-gray-600 font-semibold truncate max-w-[120px]">
                            {t.assignee}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md text-[9px] font-bold border ${slaColor(
                              t.slaState
                            )}`}
                          >
                            {t.slaRemaining}
                          </span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {tab === "queue" && view === "list" && (
        <div className="bg-white rounded-2xl border border-gray-200 overflow-x-auto shadow-2xs">
          <table className="w-full text-left border-collapse text-xs min-w-[780px]">
            <thead>
              <tr className="border-b border-gray-200 bg-gray-50/70 text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                <th className="py-3.5 px-4">CODE</th>
                <th className="py-3.5 px-4">ISSUE TITLE</th>
                <th className="py-3.5 px-4">LOCATION</th>
                <th className="py-3.5 px-4">PRIORITY</th>
                <th className="py-3.5 px-4">ASSIGNEE</th>
                <th className="py-3.5 px-4">LIVE SLA</th>
                <th className="py-3.5 px-4 text-right">ACTION</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-gray-400">
                    No helpdesk tickets found. Create a ticket or deploy a 10-second QR zone.
                  </td>
                </tr>
              ) : (
                filtered.map((t) => (
                  <tr
                    key={t.id}
                    onClick={() => {
                      setSelectedTicket(t);
                      setResolutionDraft(t.resolutionNotes || "");
                    }}
                    className="border-b border-gray-100 hover:bg-teal-50/20 cursor-pointer"
                  >
                    <td className="py-3 px-4 font-bold text-[#0F8B7D]">{t.ticketCode}</td>
                    <td className="py-3 px-4 font-bold text-gray-900">{t.title}</td>
                    <td className="py-3 px-4 text-gray-500">{t.location}</td>
                    <td className="py-3 px-4">
                      <span
                        className={`px-2 py-0.5 rounded-md text-[9px] font-bold text-white ${priorityColor(
                          t.priority
                        )}`}
                      >
                        {t.priority}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-semibold text-gray-800">{t.assignee}</td>
                    <td className="py-3 px-4">
                      <span
                        className={`px-2 py-0.5 rounded-md text-[9px] font-bold border ${slaColor(
                          t.slaState
                        )}`}
                      >
                        {t.slaRemaining}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button className="px-3 py-1 rounded-lg bg-teal-50 text-[#0F8B7D] font-bold text-[10px]">
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB 2: 10-SECOND QR DISPATCH STICKERS */}
      {tab === "qr" && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-gray-200 p-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-black text-gray-900">
                10-Second QR Ticket Zones &amp; Asset Stickers
              </h2>
              <p className="text-xs text-gray-500">
                Print and place QR codes in lobbies, restrooms, boardrooms, or on HVAC/DG equipment. Occupants scan to log issues without login.
              </p>
            </div>
            <button
              onClick={() => setQrModalOpen(true)}
              className="px-4 py-2 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <QrCode size={14} /> Generate QR Zone
            </button>
          </div>

          {qrZones.length === 0 ? (
            <div className="bg-white rounded-2xl border border-dashed border-gray-300 p-10 text-center text-xs text-gray-500">
              No QR dispatch zones created yet. Click &quot;Generate QR Zone&quot; to issue your first sticker.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {qrZones.map((z) => {
                const publicPath = `/ticket/${encodeURIComponent(z.qrToken)}`;
                return (
                  <div
                    key={z.id}
                    className="bg-white rounded-2xl border border-gray-200 p-5 shadow-2xs flex flex-col justify-between gap-4"
                  >
                    <div className="flex gap-4">
                      {qrPreviews[z.id] ? (
                        <img
                          src={qrPreviews[z.id]}
                          alt={z.zoneName}
                          className="w-24 h-24 rounded-xl border border-gray-200 shrink-0"
                        />
                      ) : (
                        <div className="w-24 h-24 rounded-xl bg-slate-100 flex items-center justify-center shrink-0">
                          <QrCode size={28} className="text-slate-400" />
                        </div>
                      )}
                      <div className="space-y-1 min-w-0">
                        <span className="text-[10px] font-mono font-bold text-[#0F8B7D]">
                          {z.qrToken}
                        </span>
                        <h3 className="text-sm font-black text-gray-900 truncate">{z.zoneName}</h3>
                        <p className="text-[11px] text-gray-500">
                          {z.propertyName} · {z.floorOrZone}
                        </p>
                        <span className="inline-block px-2 py-0.5 rounded bg-slate-100 text-[10px] font-bold text-slate-700">
                          Default: {z.defaultCategory}
                        </span>
                        {z.linkedAssetName && (
                          <p className="text-[10px] font-semibold text-teal-700 truncate">
                            Asset: {z.linkedAssetName}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-3 border-t border-gray-100 text-[11px]">
                      <div className="flex items-center gap-2">
                        <Link
                          href={publicPath}
                          target="_blank"
                          className="px-2.5 py-1.5 rounded-lg bg-teal-50 text-[#0F8B7D] font-bold flex items-center gap-1"
                        >
                          <ExternalLink size={12} /> Open Portal
                        </Link>
                        <button
                          onClick={() => {
                            navigator.clipboard?.writeText(`${window.location.origin}${publicPath}`);
                            showToast("Copied QR link");
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-700 font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <Copy size={12} /> Copy
                        </button>
                      </div>
                      <button
                        onClick={() => handleDeleteQrZone(z.id)}
                        className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                        aria-label="Delete QR zone"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: TENANT BROADCASTS */}
      {tab === "broadcasts" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <form
            onSubmit={handlePublishBroadcast}
            className="bg-white rounded-2xl border border-gray-200 p-5 space-y-3 h-fit"
          >
            <h3 className="text-sm font-black text-gray-900 flex items-center gap-1.5">
              <Megaphone size={15} className="text-[#0F8B7D]" /> Publish Building Circular
            </h3>
            <select
              value={broadcastForm.corePropertyId}
              onChange={(e) => setBroadcastForm((p) => ({ ...p, corePropertyId: e.target.value }))}
              className="w-full px-3 py-2 rounded-xl border border-gray-200 text-xs font-semibold"
            >
              <option value="ALL">All Licensed Buildings</option>
              {properties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.propertyName}
                </option>
              ))}
            </select>
            <select
              value={broadcastForm.severity}
              onChange={(e) => setBroadcastForm((p) => ({ ...p, severity: e.target.value }))}
              className="w-full px-3 py-2 rounded-xl border border-gray-200 text-xs font-semibold"
            >
              <option value="info">General Notice</option>
              <option value="maintenance">Scheduled Maintenance Window</option>
              <option value="urgent">Urgent Advisory</option>
            </select>
            <input
              type="text"
              required
              placeholder="Notice subject (e.g. Weekend DG Load Bank Test)"
              value={broadcastForm.title}
              onChange={(e) => setBroadcastForm((p) => ({ ...p, title: e.target.value }))}
              className="w-full px-3 py-2 rounded-xl border border-gray-200 text-xs"
            />
            <textarea
              required
              rows={4}
              placeholder="Full circular message for tenant admins and occupants..."
              value={broadcastForm.message}
              onChange={(e) => setBroadcastForm((p) => ({ ...p, message: e.target.value }))}
              className="w-full px-3 py-2 rounded-xl border border-gray-200 text-xs"
            />
            <button
              type="submit"
              className="w-full py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Send size={13} /> Publish Broadcast
            </button>
          </form>

          <div className="lg:col-span-2 space-y-3">
            {broadcasts.length === 0 ? (
              <div className="bg-white rounded-2xl border border-dashed border-gray-300 p-10 text-center text-xs text-gray-500">
                No circulars published yet.
              </div>
            ) : (
              broadcasts.map((b) => (
                <div key={b.id} className="bg-white rounded-2xl border border-gray-200 p-5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-teal-50 text-[#0F8B7D] border border-teal-200">
                      {b.propertyName || "All Buildings"} · {b.severity}
                    </span>
                    <span className="text-[10px] text-gray-400">
                      {new Date(b.createdAt).toLocaleString("en-IN")}
                    </span>
                  </div>
                  <h4 className="text-sm font-black text-gray-900">{b.title}</h4>
                  <p className="text-xs text-gray-600 leading-relaxed">{b.message}</p>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* CREATE TICKET MODAL */}
      {createOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateTicket}
            className="bg-white rounded-3xl border border-gray-200 max-w-lg w-full p-6 shadow-2xl space-y-4 text-xs"
          >
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <h3 className="text-base font-black text-gray-900">Create Work Order / Ticket</h3>
              <button type="button" onClick={() => setCreateOpen(false)} className="text-gray-400">
                <X size={18} />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-[10px] font-bold text-gray-500 uppercase">Building</label>
                <select
                  value={newTicket.corePropertyId}
                  onChange={(e) => setNewTicket((p) => ({ ...p, corePropertyId: e.target.value }))}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-gray-200 font-semibold"
                >
                  <option value="">General Portfolio</option>
                  {properties.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.propertyName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[10px] font-bold text-gray-500 uppercase">Floor / Suite</label>
                <input
                  type="text"
                  placeholder="e.g. Floor 4 · Suite 402"
                  value={newTicket.unit}
                  onChange={(e) => setNewTicket((p) => ({ ...p, unit: e.target.value }))}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-gray-200"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-[10px] font-bold text-gray-500 uppercase">Category</label>
                <select
                  value={newTicket.category}
                  onChange={(e) => setNewTicket((p) => ({ ...p, category: e.target.value }))}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-gray-200 font-semibold"
                >
                  <option value="HVAC">HVAC &amp; Cooling</option>
                  <option value="Electrical">Electrical &amp; Power</option>
                  <option value="Plumbing">Plumbing &amp; Water</option>
                  <option value="Security">Security &amp; Turnstiles</option>
                  <option value="IT & AV">IT &amp; Boardroom AV</option>
                  <option value="Housekeeping">Housekeeping</option>
                  <option value="Facility">General Facility</option>
                </select>
              </div>
              <div>
                <label className="text-[10px] font-bold text-gray-500 uppercase">SLA Priority</label>
                <select
                  value={newTicket.priority}
                  onChange={(e) =>
                    setNewTicket((p) => ({ ...p, priority: e.target.value as TicketPriority }))
                  }
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-gray-200 font-semibold"
                >
                  <option value="Critical">Critical (1h SLA)</option>
                  <option value="High">High (2h SLA)</option>
                  <option value="Medium">Medium (4h SLA)</option>
                  <option value="Low">Low (24h SLA)</option>
                </select>
              </div>
            </div>

            {assets.length > 0 && (
              <div>
                <label className="text-[10px] font-bold text-gray-500 uppercase">
                  Link Registered PPM Asset (Optional)
                </label>
                <select
                  value={newTicket.assetId}
                  onChange={(e) => setNewTicket((p) => ({ ...p, assetId: e.target.value }))}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-gray-200 font-semibold"
                >
                  <option value="">None / General Area</option>
                  {assets.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.assetCode})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="text-[10px] font-bold text-gray-500 uppercase">Issue Title</label>
              <input
                type="text"
                required
                placeholder="Concise summary of the fault or request"
                value={newTicket.title}
                onChange={(e) => setNewTicket((p) => ({ ...p, title: e.target.value }))}
                className="w-full mt-1 px-3 py-2 rounded-xl border border-gray-200"
              />
            </div>

            <div>
              <label className="text-[10px] font-bold text-gray-500 uppercase">Description</label>
              <textarea
                rows={3}
                placeholder="Additional context for the dispatched engineer..."
                value={newTicket.description}
                onChange={(e) => setNewTicket((p) => ({ ...p, description: e.target.value }))}
                className="w-full mt-1 px-3 py-2 rounded-xl border border-gray-200"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="px-4 py-2 rounded-xl bg-gray-100 font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-xl bg-[#0F8B7D] text-white font-bold cursor-pointer"
              >
                Create Ticket
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ADD BUILDING MODAL */}
      {addBldgOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleAddBuilding}
            className="bg-white rounded-3xl border border-gray-200 max-w-md w-full p-6 shadow-2xl space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black text-gray-900">Add Shared Core Building</h3>
              <button type="button" onClick={() => setAddBldgOpen(false)} className="text-gray-400">
                <X size={18} />
              </button>
            </div>
            {bldgError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-semibold">
                {bldgError}
              </div>
            )}
            <input
              type="text"
              required
              placeholder="Building Name"
              value={bldgForm.propertyName}
              onChange={(e) => setBldgForm((p) => ({ ...p, propertyName: e.target.value }))}
              className="w-full px-3 py-2 rounded-xl border border-gray-200"
            />
            <input
              type="text"
              placeholder="City"
              value={bldgForm.city}
              onChange={(e) => setBldgForm((p) => ({ ...p, city: e.target.value }))}
              className="w-full px-3 py-2 rounded-xl border border-gray-200"
            />
            <div className="flex justify-end gap-2">
              <button
                type="submit"
                className="px-5 py-2 rounded-xl bg-[#0F8B7D] text-white font-bold cursor-pointer"
              >
                Save Building
              </button>
            </div>
          </form>
        </div>
      )}

      {/* CREATE QR STICKER MODAL */}
      {qrModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateQrZone}
            className="bg-white rounded-3xl border border-gray-200 max-w-md w-full p-6 shadow-2xl space-y-3 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black text-gray-900">Generate 10-Second QR Sticker</h3>
              <button type="button" onClick={() => setQrModalOpen(false)} className="text-gray-400">
                <X size={18} />
              </button>
            </div>
            <select
              required
              value={qrForm.corePropertyId}
              onChange={(e) => setQrForm((p) => ({ ...p, corePropertyId: e.target.value }))}
              className="w-full px-3 py-2 rounded-xl border border-gray-200 font-semibold"
            >
              <option value="">Select Building...</option>
              {properties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.propertyName}
                </option>
              ))}
            </select>
            <input
              type="text"
              required
              placeholder="Floor / Wing (e.g. Floor 6 · West Wing)"
              value={qrForm.floorOrZone}
              onChange={(e) => setQrForm((p) => ({ ...p, floorOrZone: e.target.value }))}
              className="w-full px-3 py-2 rounded-xl border border-gray-200"
            />
            <input
              type="text"
              required
              placeholder="Sticker Label (e.g. Executive Boardroom A)"
              value={qrForm.zoneName}
              onChange={(e) => setQrForm((p) => ({ ...p, zoneName: e.target.value }))}
              className="w-full px-3 py-2 rounded-xl border border-gray-200"
            />
            <select
              value={qrForm.defaultCategory}
              onChange={(e) => setQrForm((p) => ({ ...p, defaultCategory: e.target.value }))}
              className="w-full px-3 py-2 rounded-xl border border-gray-200 font-semibold"
            >
              <option value="HVAC">HVAC</option>
              <option value="Electrical">Electrical</option>
              <option value="Plumbing">Plumbing</option>
              <option value="IT & AV">IT &amp; AV</option>
              <option value="Security">Security</option>
              <option value="Housekeeping">Housekeeping</option>
              <option value="Facility">Facility</option>
            </select>
            {assets.length > 0 && (
              <select
                value={qrForm.linkedAssetId}
                onChange={(e) => setQrForm((p) => ({ ...p, linkedAssetId: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-gray-200 font-semibold"
              >
                <option value="">Link PPM Equipment (Optional)</option>
                {assets.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.assetCode})
                  </option>
                ))}
              </select>
            )}
            <button
              type="submit"
              className="w-full py-2.5 rounded-xl bg-[#0F8B7D] text-white font-bold cursor-pointer"
            >
              Generate QR Token
            </button>
          </form>
        </div>
      )}

      {/* TICKET DETAIL & TIMELINE MODAL */}
      {selectedTicket && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl border border-gray-200 max-w-2xl w-full p-6 shadow-2xl space-y-5 text-xs">
            <div className="flex items-start justify-between border-b border-gray-100 pb-4">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-black text-[#0F8B7D]">
                    {selectedTicket.ticketCode}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-md text-[9px] font-black text-white ${priorityColor(
                      selectedTicket.priority
                    )}`}
                  >
                    {selectedTicket.priority}
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-gray-100 text-[9px] font-bold text-gray-700">
                    {selectedTicket.category}
                  </span>
                </div>
                <h3 className="text-base font-black text-gray-900 mt-1">{selectedTicket.title}</h3>
              </div>
              <button
                onClick={() => setSelectedTicket(null)}
                className="p-1 rounded-full text-gray-400 hover:bg-gray-100"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-4 rounded-2xl bg-gray-50 border border-gray-200 space-y-2">
              <p className="text-[11px] text-gray-700 leading-relaxed">
                {selectedTicket.description}
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-gray-200 text-[10px]">
                <div>
                  <span className="text-gray-400 block font-bold uppercase">LOCATION</span>
                  <span className="font-bold text-gray-900">{selectedTicket.location}</span>
                </div>
                <div>
                  <span className="text-gray-400 block font-bold uppercase">ASSET</span>
                  <span className="font-bold text-teal-700">{selectedTicket.asset}</span>
                </div>
                <div>
                  <span className="text-gray-400 block font-bold uppercase">REQUESTER</span>
                  <span className="font-bold text-gray-900">{selectedTicket.requester}</span>
                </div>
                <div>
                  <span className="text-gray-400 block font-bold uppercase">LIVE SLA</span>
                  <span className="font-bold text-rose-600">{selectedTicket.slaRemaining}</span>
                </div>
              </div>
            </div>

            {/* Real Org Assignees */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1">
                  ASSIGN TEAM MEMBER / VENDOR
                </label>
                <select
                  value={selectedTicket.assignee}
                  onChange={(e) => {
                    const match = teamAssignees.find((a) => a.name === e.target.value);
                    handlePatchTicket(
                      {
                        id: selectedTicket.id,
                        assignee: e.target.value,
                        assigneeEmail: match?.email || "",
                      },
                      `Assigned to ${e.target.value}`
                    );
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 font-semibold"
                >
                  <option value="Unassigned">Unassigned</option>
                  {teamAssignees.map((a) => (
                    <option key={`${a.name}-${a.email}`} value={a.name}>
                      {a.name} ({a.role})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1">
                  OR ASSIGN CUSTOM TECHNICIAN
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    placeholder="Technician name..."
                    value={customAssignee}
                    onChange={(e) => setCustomAssignee(e.target.value)}
                    className="flex-1 px-3 py-2 rounded-xl border border-gray-200"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!customAssignee.trim()) return;
                      handlePatchTicket(
                        { id: selectedTicket.id, assignee: customAssignee.trim() },
                        `Assigned to ${customAssignee.trim()}`
                      );
                      setCustomAssignee("");
                    }}
                    className="px-3 py-2 rounded-xl bg-slate-900 text-white font-bold cursor-pointer"
                  >
                    Assign
                  </button>
                </div>
              </div>
            </div>

            {/* Status Buttons */}
            <div>
              <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1">
                RESOLUTION STAGE
              </label>
              <div className="grid grid-cols-4 gap-2">
                {(["open", "assigned", "in-progress", "resolved"] as TicketStatus[]).map((st) => (
                  <button
                    key={st}
                    onClick={() =>
                      handlePatchTicket(
                        {
                          id: selectedTicket.id,
                          status: st,
                          resolutionNotes: resolutionDraft,
                        },
                        `Moved ${selectedTicket.ticketCode} to ${st.toUpperCase()}`
                      )
                    }
                    className={`py-2 rounded-xl font-bold capitalize cursor-pointer ${
                      selectedTicket.status === st
                        ? "bg-[#0F8B7D] text-white"
                        : "bg-gray-100 text-gray-600 hover:bg-gray-200"
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            {/* Comment / Resolution Note */}
            <div className="flex gap-2">
              <input
                type="text"
                placeholder="Add activity note or resolution summary..."
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                className="flex-1 px-3 py-2 rounded-xl border border-gray-200"
              />
              <button
                type="button"
                onClick={() => {
                  if (!commentText.trim()) return;
                  handlePatchTicket(
                    { id: selectedTicket.id, comment: commentText.trim(), resolutionNotes: commentText.trim() },
                    "Comment logged"
                  );
                  setCommentText("");
                }}
                className="px-4 py-2 rounded-xl bg-[#0F8B7D] text-white font-bold cursor-pointer"
              >
                Post Note
              </button>
            </div>

            {/* PostgreSQL Event Timeline */}
            {Array.isArray(selectedTicket.events) && selectedTicket.events.length > 0 && (
              <div className="max-h-36 overflow-y-auto border-t border-gray-100 pt-3 space-y-1.5">
                <span className="text-[10px] font-bold text-gray-400 uppercase">
                  AUDIT TIMELINE
                </span>
                {selectedTicket.events.map((ev) => (
                  <div key={ev.id} className="text-[11px] text-gray-600 flex justify-between gap-2">
                    <span>
                      <strong className="text-gray-800">{ev.actorName || "System"}:</strong>{" "}
                      {ev.message}
                    </span>
                    <span className="text-[10px] text-gray-400 shrink-0">
                      {new Date(ev.createdAt).toLocaleTimeString("en-IN", {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <div className="flex items-center justify-between pt-2 border-t border-gray-100">
              <Link
                href="/fm-marketplace/create-rfq"
                className="text-xs font-bold text-[#0F8B7D] hover:underline flex items-center gap-1"
              >
                <Wrench size={13} /> Post External Vendor RFQ
              </Link>
              <button
                onClick={() => setSelectedTicket(null)}
                className="px-5 py-2 rounded-xl bg-gray-900 text-white font-bold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
