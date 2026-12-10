"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Building,
  Calendar,
  CheckCircle2,
  Clock,
  Lock,
  Plus,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import HelpdeskSubscriptionGateModal from "@/components/ops/HelpdeskSubscriptionGateModal";

export default function AmenityRoomsPage() {
  const [rooms, setRooms] = useState<any[]>([]);
  const [bookings, setBookings] = useState<any[]>([]);
  const [properties, setProperties] = useState<any[]>([]);
  const [subscribed, setSubscribed] = useState(true);
  const [loading, setLoading] = useState(true);
  const [gateOpen, setGateOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState("");

  const [addRoomOpen, setAddRoomOpen] = useState(false);
  const [roomForm, setRoomForm] = useState({
    corePropertyId: "",
    roomName: "",
    roomType: "boardroom",
    floorOrZone: "",
    capacity: "12",
    amenities: "4K Display, Video Conferencing, Whiteboard",
    hourlyRateInr: "0",
  });

  const [bookModalRoom, setBookModalRoom] = useState<any | null>(null);
  const [bookForm, setBookForm] = useState({
    bookingTitle: "",
    tenantCompany: "",
    bookingDate: new Date().toISOString().slice(0, 10),
    startTime: "10:00",
    endTime: "11:00",
    attendeeCount: "4",
    cateringNotes: "",
  });

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const headers = getClientAuthHeaders();
      const [ctxRes, roomRes] = await Promise.all([
        fetch("/api/ops/core-context?module=helpdesk", { headers, cache: "no-store" }),
        fetch("/api/ops/helpdesk/rooms", { headers, cache: "no-store" }),
      ]);
      if (ctxRes.status === 402 || roomRes.status === 402) {
        setSubscribed(false);
        return;
      }
      setSubscribed(true);
      if (ctxRes.ok) {
        const cj = await ctxRes.json();
        const props = cj.data?.properties || [];
        setProperties(props);
        if (!roomForm.corePropertyId && props[0]?.id) {
          setRoomForm((p) => ({ ...p, corePropertyId: props[0].id }));
        }
      }
      if (roomRes.ok) {
        const rj = await roomRes.json();
        setRooms(rj.rooms || []);
        setBookings(rj.bookings || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleAddRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");
    const res = await fetch("/api/ops/helpdesk/rooms", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
      body: JSON.stringify({ action: "create_room", ...roomForm }),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      setErrorMsg(json.error || "Failed to add room");
      return;
    }
    setAddRoomOpen(false);
    setRoomForm((p) => ({ ...p, roomName: "", floorOrZone: "" }));
    showToast(`Added room "${json.room.roomName}"`);
    await loadData();
  };

  const handleBookRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bookModalRoom) return;
    setErrorMsg("");
    const res = await fetch("/api/ops/helpdesk/rooms", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
      body: JSON.stringify({
        action: "book",
        roomId: bookModalRoom.id,
        ...bookForm,
      }),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      setErrorMsg(json.error || "Booking failed");
      return;
    }
    setBookModalRoom(null);
    setBookForm((p) => ({ ...p, bookingTitle: "", tenantCompany: "", cateringNotes: "" }));
    showToast("Room reservation confirmed");
    await loadData();
  };

  const handleCancelBooking = async (bookingId: string) => {
    const res = await fetch("/api/ops/helpdesk/rooms", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
      body: JSON.stringify({ bookingId, status: "cancelled" }),
    });
    if (res.ok) {
      showToast("Booking cancelled");
      await loadData();
    }
  };

  const handleDeleteRoom = async (id: string) => {
    const res = await fetch(`/api/ops/helpdesk/rooms?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: getClientAuthHeaders(),
    });
    if (res.ok) {
      showToast("Room removed");
      await loadData();
    }
  };

  if (!loading && !subscribed) {
    return (
      <div className="max-w-2xl mx-auto py-12 text-center">
        <div className="bg-white rounded-3xl border border-gray-200 p-8 shadow-sm space-y-4">
          <Lock size={28} className="mx-auto text-[#0F8B7D]" />
          <h1 className="text-xl font-black text-gray-900">
            Activate Helpdesk &amp; Rooms SaaS
          </h1>
          <p className="text-xs text-gray-500">
            Subscribe to manage meeting rooms, boardrooms, and shared commercial amenities.
          </p>
          <button
            onClick={() => setGateOpen(true)}
            className="px-6 py-2.5 rounded-xl bg-[#0F8B7D] text-white text-xs font-bold cursor-pointer"
          >
            Unlock Rooms &amp; Helpdesk
          </button>
        </div>
        <HelpdeskSubscriptionGateModal
          isOpen={gateOpen}
          onClose={() => setGateOpen(false)}
          onSuccess={() => loadData()}
        />
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto pb-12 space-y-6 font-sans">
      {toast && (
        <div className="fixed bottom-6 right-6 z-50 bg-gray-900 text-white text-xs font-bold px-4 py-3 rounded-xl shadow-2xl flex items-center gap-2">
          <CheckCircle2 size={15} className="text-emerald-400" />
          <span>{toast}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-gray-900">
            Meeting Rooms &amp; Common Amenities
          </h1>
          <p className="text-xs text-gray-500 mt-0.5">
            Live Shared Core room inventory with atomic overlap conflict protection.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href="/ops/helpdesk"
            className="px-4 py-2 rounded-xl bg-white border border-gray-200 text-xs font-bold text-gray-700"
          >
            ← Helpdesk Queue
          </Link>
          <button
            onClick={() => {
              setErrorMsg("");
              setAddRoomOpen(true);
            }}
            className="px-4 py-2 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Plus size={14} /> Add Amenity Room
          </button>
        </div>
      </div>

      {/* Rooms Grid */}
      {rooms.length === 0 ? (
        <div className="bg-white rounded-2xl border border-dashed border-gray-300 p-10 text-center text-xs text-gray-500">
          No boardrooms or amenities configured yet. Add your first room above.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {rooms.map((room) => (
            <div
              key={room.id}
              className="bg-white rounded-2xl border border-gray-200 p-5 shadow-2xs flex flex-col justify-between gap-4"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="px-2.5 py-0.5 rounded-full bg-teal-50 border border-teal-200 text-[#0F8B7D] text-[10px] font-bold uppercase">
                    {room.roomType}
                  </span>
                  <button
                    onClick={() => handleDeleteRoom(room.id)}
                    className="p-1 text-gray-400 hover:text-rose-600 cursor-pointer"
                    aria-label="Delete room"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
                <h3 className="text-base font-black text-gray-900">{room.roomName}</h3>
                <p className="text-xs text-gray-500 flex items-center gap-1">
                  <Building size={12} /> {room.propertyName}
                  {room.floorOrZone ? ` · ${room.floorOrZone}` : ""}
                </p>
                <p className="text-xs font-bold text-slate-700 flex items-center gap-1">
                  <Users size={12} /> Capacity: {room.capacity} seats{" "}
                  {room.hourlyRateInr > 0 ? `· ₹${room.hourlyRateInr}/hr` : "· Included in CAM"}
                </p>
                {Array.isArray(room.amenities) && room.amenities.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-1">
                    {room.amenities.map((a: string) => (
                      <span
                        key={a}
                        className="px-2 py-0.5 rounded bg-slate-100 text-[10px] font-semibold text-slate-600"
                      >
                        {a}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <button
                onClick={() => {
                  setErrorMsg("");
                  setBookModalRoom(room);
                }}
                className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-black text-white text-xs font-bold cursor-pointer"
              >
                Reserve Time Slot
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Reservations Table */}
      <div className="bg-white rounded-2xl border border-gray-200 p-6 overflow-x-auto">
        <h2 className="text-base font-bold text-gray-900 mb-4 flex items-center gap-2">
          <Calendar size={16} className="text-[#0F8B7D]" /> Live Room Reservations (
          {bookings.filter((b) => b.status === "confirmed").length} Confirmed)
        </h2>
        <table className="w-full text-left border-collapse text-xs min-w-[680px]">
          <thead>
            <tr className="border-b border-gray-200 text-[10px] font-bold text-gray-400 uppercase tracking-wider">
              <th className="py-3 pr-3">Event / Meeting</th>
              <th className="py-3 pr-3">Room</th>
              <th className="py-3 pr-3">Date &amp; Slot</th>
              <th className="py-3 pr-3">Host / Company</th>
              <th className="py-3 pr-3">Status</th>
              <th className="py-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody>
            {bookings.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-8 text-center text-gray-400">
                  No reservations recorded yet.
                </td>
              </tr>
            ) : (
              bookings.map((b) => {
                const room = rooms.find((r) => r.id === b.roomId);
                return (
                  <tr key={b.id} className="border-b border-gray-100">
                    <td className="py-3 pr-3 font-bold text-gray-900">{b.bookingTitle}</td>
                    <td className="py-3 pr-3 font-semibold text-[#0F8B7D]">
                      {room?.roomName || "Shared Room"}
                    </td>
                    <td className="py-3 pr-3 font-mono text-gray-700">
                      {b.bookingDate} · {b.startTime}–{b.endTime}
                    </td>
                    <td className="py-3 pr-3 text-gray-600">
                      {b.bookedByName}
                      {b.tenantCompany ? ` (${b.tenantCompany})` : ""}
                    </td>
                    <td className="py-3 pr-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          b.status === "confirmed"
                            ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                            : "bg-gray-100 text-gray-500"
                        }`}
                      >
                        {b.status}
                      </span>
                    </td>
                    <td className="py-3 text-right">
                      {b.status === "confirmed" && (
                        <button
                          onClick={() => handleCancelBooking(b.id)}
                          className="px-3 py-1 rounded-lg bg-rose-50 text-rose-700 font-bold text-[10px] cursor-pointer"
                        >
                          Cancel
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Add Room Modal */}
      {addRoomOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleAddRoom}
            className="bg-white rounded-3xl border border-gray-200 max-w-md w-full p-6 shadow-2xl space-y-3 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black text-gray-900">Register Amenity / Room</h3>
              <button type="button" onClick={() => setAddRoomOpen(false)} className="text-gray-400">
                <X size={18} />
              </button>
            </div>
            {errorMsg && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-semibold">
                {errorMsg}
              </div>
            )}
            <select
              required
              value={roomForm.corePropertyId}
              onChange={(e) => setRoomForm((p) => ({ ...p, corePropertyId: e.target.value }))}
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
              placeholder="Room Name (e.g. Executive Boardroom Alpha)"
              value={roomForm.roomName}
              onChange={(e) => setRoomForm((p) => ({ ...p, roomName: e.target.value }))}
              className="w-full px-3 py-2 rounded-xl border border-gray-200"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={roomForm.roomType}
                onChange={(e) => setRoomForm((p) => ({ ...p, roomType: e.target.value }))}
                className="px-3 py-2 rounded-xl border border-gray-200 font-semibold"
              >
                <option value="boardroom">Boardroom</option>
                <option value="conference">Conference Room</option>
                <option value="auditorium">Auditorium</option>
                <option value="pod">Focus Pod</option>
                <option value="pantry">Pantry / Lounge</option>
              </select>
              <input
                type="number"
                min={1}
                placeholder="Capacity"
                value={roomForm.capacity}
                onChange={(e) => setRoomForm((p) => ({ ...p, capacity: e.target.value }))}
                className="px-3 py-2 rounded-xl border border-gray-200"
              />
            </div>
            <input
              type="text"
              placeholder="Floor / Wing"
              value={roomForm.floorOrZone}
              onChange={(e) => setRoomForm((p) => ({ ...p, floorOrZone: e.target.value }))}
              className="w-full px-3 py-2 rounded-xl border border-gray-200"
            />
            <input
              type="text"
              placeholder="Amenities (comma-separated)"
              value={roomForm.amenities}
              onChange={(e) => setRoomForm((p) => ({ ...p, amenities: e.target.value }))}
              className="w-full px-3 py-2 rounded-xl border border-gray-200"
            />
            <button
              type="submit"
              className="w-full py-2.5 rounded-xl bg-[#0F8B7D] text-white font-bold cursor-pointer"
            >
              Save Room
            </button>
          </form>
        </div>
      )}

      {/* Book Room Modal */}
      {bookModalRoom && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleBookRoom}
            className="bg-white rounded-3xl border border-gray-200 max-w-md w-full p-6 shadow-2xl space-y-3 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black text-gray-900">
                Book {bookModalRoom.roomName}
              </h3>
              <button
                type="button"
                onClick={() => setBookModalRoom(null)}
                className="text-gray-400"
              >
                <X size={18} />
              </button>
            </div>
            {errorMsg && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-semibold">
                {errorMsg}
              </div>
            )}
            <input
              type="text"
              required
              placeholder="Meeting Title"
              value={bookForm.bookingTitle}
              onChange={(e) => setBookForm((p) => ({ ...p, bookingTitle: e.target.value }))}
              className="w-full px-3 py-2 rounded-xl border border-gray-200"
            />
            <input
              type="text"
              placeholder="Tenant / Department Name"
              value={bookForm.tenantCompany}
              onChange={(e) => setBookForm((p) => ({ ...p, tenantCompany: e.target.value }))}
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
            <input
              type="number"
              min={1}
              max={bookModalRoom.capacity}
              placeholder={`Attendees (max ${bookModalRoom.capacity})`}
              value={bookForm.attendeeCount}
              onChange={(e) => setBookForm((p) => ({ ...p, attendeeCount: e.target.value }))}
              className="w-full px-3 py-2 rounded-xl border border-gray-200"
            />
            <button
              type="submit"
              className="w-full py-2.5 rounded-xl bg-[#0F8B7D] text-white font-bold cursor-pointer"
            >
              Confirm Booking
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
