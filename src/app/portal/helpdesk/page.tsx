"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Calendar,
  CheckCircle2,
  Clock,
  Megaphone,
  Plus,
  Send,
  Star,
  Wrench,
} from "lucide-react";
import { getClientAuthHeaders } from "@/lib/auth-storage";

export default function TenantPortalHelpdeskPage() {
  const [tickets, setTickets] = useState<any[]>([]);
  const [rooms, setRooms] = useState<any[]>([]);
  const [bookings, setBookings] = useState<any[]>([]);
  const [broadcasts, setBroadcasts] = useState<any[]>([]);
  const [inactiveNotice, setInactiveNotice] = useState(false);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<string | null>(null);

  const [ticketForm, setTicketForm] = useState({
    title: "",
    category: "HVAC",
    priority: "Medium",
    unit: "",
    description: "",
  });

  const [bookForm, setBookForm] = useState({
    roomId: "",
    bookingTitle: "",
    bookingDate: new Date().toISOString().slice(0, 10),
    startTime: "10:00",
    endTime: "11:00",
    attendeeCount: "4",
  });

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const headers = getClientAuthHeaders();
      const [tRes, rRes, bRes] = await Promise.all([
        fetch("/api/tickets", { headers, cache: "no-store" }),
        fetch("/api/ops/helpdesk/rooms", { headers, cache: "no-store" }),
        fetch("/api/ops/helpdesk/broadcasts", { headers, cache: "no-store" }),
      ]);
      if (tRes.status === 402 || rRes.status === 402) {
        setInactiveNotice(true);
        return;
      }
      setInactiveNotice(false);
      if (tRes.ok) {
        const tj = await tRes.json();
        setTickets(tj.tickets || []);
      }
      if (rRes.ok) {
        const rj = await rRes.json();
        setRooms(rj.rooms || []);
        setBookings(rj.bookings || []);
        if (!bookForm.roomId && rj.rooms?.[0]?.id) {
          setBookForm((p) => ({ ...p, roomId: rj.rooms[0].id }));
        }
      }
      if (bRes.ok) {
        const bj = await bRes.json();
        setBroadcasts(bj.broadcasts || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleSubmitTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
      body: JSON.stringify(ticketForm),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      showToast(json.error || "Could not submit ticket");
      return;
    }
    setTicketForm((p) => ({ ...p, title: "", description: "" }));
    showToast(`Ticket ${json.ticket.ticketCode} submitted`);
    await loadAll();
  };

  const handleRateTicket = async (id: string, rating: number) => {
    const res = await fetch("/api/tickets", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
      body: JSON.stringify({ id, rating }),
    });
    if (res.ok) {
      showToast(`Rated service ${rating}/5`);
      await loadAll();
    }
  };

  const handleBookRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/ops/helpdesk/rooms", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
      body: JSON.stringify({ action: "book", ...bookForm }),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      showToast(json.error || "Room booking failed");
      return;
    }
    setBookForm((p) => ({ ...p, bookingTitle: "" }));
    showToast("Room reservation confirmed");
    await loadAll();
  };

  if (!loading && inactiveNotice) {
    return (
      <div className="max-w-2xl mx-auto py-12 text-center space-y-4">
        <div className="bg-white rounded-3xl border border-gray-200 p-8 space-y-3">
          <Wrench size={26} className="mx-auto text-[#0F8B7D]" />
          <h1 className="text-lg font-black text-gray-900">
            Building Helpdesk Not Yet Enabled
          </h1>
          <p className="text-xs text-gray-500">
            Your building operator has not activated the Tenant Helpdesk &amp; Rooms module yet.
          </p>
          <Link
            href="/portal"
            className="inline-block px-5 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-bold"
          >
            Back to Tenant Workplace
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto pb-12 space-y-6 font-sans text-xs">
      {toast && (
        <div className="fixed bottom-6 right-6 z-50 bg-gray-900 text-white text-xs font-bold px-4 py-3 rounded-xl shadow-2xl flex items-center gap-2">
          <CheckCircle2 size={15} className="text-emerald-400" />
          <span>{toast}</span>
        </div>
      )}

      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-black text-gray-900">
            Tenant Helpdesk &amp; Meeting Rooms
          </h1>
          <p className="text-xs text-gray-500 mt-0.5">
            Log facility issues, track live SLA response, book meeting rooms, and view circulars.
          </p>
        </div>
        <Link
          href="/portal"
          className="px-4 py-2 rounded-xl bg-white border border-gray-200 font-bold text-gray-700"
        >
          ← Tenant Workplace
        </Link>
      </div>

      {/* Building Broadcasts */}
      {broadcasts.length > 0 && (
        <div className="bg-teal-50/70 border border-teal-200 rounded-2xl p-4 space-y-2">
          <div className="font-black text-[#0F8B7D] flex items-center gap-1.5 uppercase text-[10px]">
            <Megaphone size={13} /> Latest Building Circulars
          </div>
          {broadcasts.slice(0, 3).map((b) => (
            <div key={b.id} className="bg-white rounded-xl border border-teal-100 p-3">
              <div className="font-bold text-gray-900">{b.title}</div>
              <p className="text-[11px] text-gray-600 mt-0.5">{b.message}</p>
            </div>
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Raise Ticket */}
        <form
          onSubmit={handleSubmitTicket}
          className="bg-white rounded-2xl border border-gray-200 p-5 space-y-3"
        >
          <h2 className="text-sm font-black text-gray-900 flex items-center gap-1.5">
            <Plus size={15} className="text-[#0F8B7D]" /> Log Facility Request
          </h2>
          <input
            type="text"
            required
            placeholder="Issue title (e.g. Conference Room AC fault)"
            value={ticketForm.title}
            onChange={(e) => setTicketForm((p) => ({ ...p, title: e.target.value }))}
            className="w-full px-3 py-2 rounded-xl border border-gray-200"
          />
          <div className="grid grid-cols-3 gap-2">
            <select
              value={ticketForm.category}
              onChange={(e) => setTicketForm((p) => ({ ...p, category: e.target.value }))}
              className="px-3 py-2 rounded-xl border border-gray-200 font-semibold"
            >
              <option value="HVAC">HVAC</option>
              <option value="Electrical">Electrical</option>
              <option value="Plumbing">Plumbing</option>
              <option value="IT & AV">IT &amp; AV</option>
              <option value="Security">Security</option>
              <option value="Housekeeping">Housekeeping</option>
            </select>
            <select
              value={ticketForm.priority}
              onChange={(e) => setTicketForm((p) => ({ ...p, priority: e.target.value }))}
              className="px-3 py-2 rounded-xl border border-gray-200 font-semibold"
            >
              <option value="Critical">Critical</option>
              <option value="High">High</option>
              <option value="Medium">Medium</option>
              <option value="Low">Low</option>
            </select>
            <input
              type="text"
              placeholder="Suite / Unit"
              value={ticketForm.unit}
              onChange={(e) => setTicketForm((p) => ({ ...p, unit: e.target.value }))}
              className="px-3 py-2 rounded-xl border border-gray-200"
            />
          </div>
          <textarea
            rows={2}
            placeholder="Additional details..."
            value={ticketForm.description}
            onChange={(e) => setTicketForm((p) => ({ ...p, description: e.target.value }))}
            className="w-full px-3 py-2 rounded-xl border border-gray-200"
          />
          <button
            type="submit"
            className="px-5 py-2.5 rounded-xl bg-[#0F8B7D] text-white font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Send size={13} /> Submit Ticket
          </button>
        </form>

        {/* Book Room */}
        <form
          onSubmit={handleBookRoom}
          className="bg-white rounded-2xl border border-gray-200 p-5 space-y-3"
        >
          <h2 className="text-sm font-black text-gray-900 flex items-center gap-1.5">
            <Calendar size={15} className="text-[#0F8B7D]" /> Reserve Meeting Room
          </h2>
          {rooms.length === 0 ? (
            <p className="text-gray-400 py-6 text-center">
              No shared boardrooms or amenities published yet by your operator.
            </p>
          ) : (
            <>
              <select
                required
                value={bookForm.roomId}
                onChange={(e) => setBookForm((p) => ({ ...p, roomId: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-gray-200 font-semibold"
              >
                {rooms.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.roomName} ({r.capacity} seats · {r.propertyName})
                  </option>
                ))}
              </select>
              <input
                type="text"
                required
                placeholder="Meeting Title"
                value={bookForm.bookingTitle}
                onChange={(e) => setBookForm((p) => ({ ...p, bookingTitle: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-gray-200"
              />
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="date"
                  required
                  value={bookForm.bookingDate}
                  onChange={(e) => setBookForm((p) => ({ ...p, bookingDate: e.target.value }))}
                  className="px-2.5 py-2 rounded-xl border border-gray-200"
                />
                <input
                  type="time"
                  required
                  value={bookForm.startTime}
                  onChange={(e) => setBookForm((p) => ({ ...p, startTime: e.target.value }))}
                  className="px-2.5 py-2 rounded-xl border border-gray-200"
                />
                <input
                  type="time"
                  required
                  value={bookForm.endTime}
                  onChange={(e) => setBookForm((p) => ({ ...p, endTime: e.target.value }))}
                  className="px-2.5 py-2 rounded-xl border border-gray-200"
                />
              </div>
              <button
                type="submit"
                className="px-5 py-2.5 rounded-xl bg-slate-900 text-white font-bold cursor-pointer"
              >
                Confirm Slot
              </button>
            </>
          )}
        </form>
      </div>

      {/* My Tickets */}
      <div className="bg-white rounded-2xl border border-gray-200 p-5 space-y-3">
        <h2 className="text-sm font-black text-gray-900 flex items-center gap-1.5">
          <Clock size={15} className="text-[#0F8B7D]" /> My Organization Tickets ({tickets.length})
        </h2>
        {tickets.length === 0 ? (
          <p className="text-gray-400 py-4 text-center">No tickets raised yet.</p>
        ) : (
          <div className="space-y-2">
            {tickets.map((t) => (
              <div
                key={t.id}
                className="p-3.5 rounded-xl border border-gray-200 flex flex-wrap items-center justify-between gap-2"
              >
                <div>
                  <span className="font-black text-[#0F8B7D] mr-2">{t.ticketCode}</span>
                  <span className="font-bold text-gray-900">{t.title}</span>
                  <div className="text-[11px] text-gray-500 mt-0.5">
                    {t.category} · {t.priority} · {t.slaRemaining}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-1 rounded-full bg-slate-100 font-bold uppercase text-[10px]">
                    {t.status}
                  </span>
                  {(t.status === "resolved" || t.status === "closed") && !t.rating && (
                    <div className="flex items-center gap-1">
                      {[1, 2, 3, 4, 5].map((star) => (
                        <button
                          key={star}
                          onClick={() => handleRateTicket(t.id, star)}
                          className="p-1 text-amber-500 hover:scale-110 cursor-pointer"
                          title={`Rate ${star} stars`}
                        >
                          <Star size={13} />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* My Bookings */}
      {bookings.length > 0 && (
        <div className="bg-white rounded-2xl border border-gray-200 p-5 space-y-2">
          <h2 className="text-sm font-black text-gray-900">Room Schedule ({bookings.length})</h2>
          {bookings.map((b) => (
            <div key={b.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex justify-between">
              <span className="font-bold text-gray-900">
                {b.bookingTitle} · {b.bookingDate} ({b.startTime}–{b.endTime})
              </span>
              <span className="uppercase font-bold text-[10px] text-[#0F8B7D]">{b.status}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
