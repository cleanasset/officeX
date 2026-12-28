"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Building, Check, X, ShieldCheck, ArrowRight, Heart } from "lucide-react";

interface CompareProperty {
  id: string;
  slug: string;
  name: string;
  brandName: string;
  city: string;
  type: string;
  grade: string;
  furnishing: string;
  area: string;
  seats: string;
  rent: string;
  deposit: string;
  lockIn: string;
  metro: string;
  rating: string;
  powerBackup: string;
  hvac: string;
  parking: string;
  wifi: string;
  meetingRooms: string;
  fireSafety: boolean;
  ocVerified: boolean;
  imageUrl: string;
}

export default function PropertyCompareClient({ initialProperties }: { initialProperties: CompareProperty[] }) {
  const [properties, setProperties] = useState<CompareProperty[]>(initialProperties);
  const [toastMsg, setToastMsg] = useState("");

  const handleRemove = (id: string) => {
    const next = properties.filter((p) => p.id !== id);
    setProperties(next);
    try {
      const saved = JSON.parse(localStorage.getItem("officex_mp_compare") || "[]");
      if (Array.isArray(saved)) {
        localStorage.setItem(
          "officex_mp_compare",
          JSON.stringify(saved.filter((item: any) => String(item.slug || item.id) !== id))
        );
      }
    } catch {}
  };

  const handleShortlist = (id: string, name: string) => {
    try {
      const saved = JSON.parse(localStorage.getItem("officex_mp_shortlist") || "[]");
      const list = Array.isArray(saved) ? saved : [];
      if (!list.includes(id)) {
        localStorage.setItem("officex_mp_shortlist", JSON.stringify([...list, id]));
      }
    } catch {}
    setToastMsg(`"${name}" added to your shortlist!`);
    setTimeout(() => setToastMsg(""), 3000);
  };

  const rows: Array<{ label: string; section?: boolean; render?: (p: CompareProperty) => React.ReactNode }> = [
    { label: "Commercial Pricing & Terms", section: true },
    { label: "Starting Price", render: (p) => <span className="font-black text-[#0F8B7D]">{p.rent}</span> },
    { label: "Format / Type", render: (p) => <span className="capitalize">{p.type}</span> },
    { label: "Operator / Brand", render: (p) => p.brandName },
    { label: "Security Deposit", render: (p) => p.deposit },
    { label: "Lock-in Period", render: (p) => p.lockIn },
    { label: "Space & Connectivity", section: true },
    { label: "Seating Capacity", render: (p) => <span className="font-bold">{p.seats}</span> },
    { label: "Total Area", render: (p) => p.area },
    { label: "Furnishing", render: (p) => p.furnishing },
    { label: "Nearest Metro", render: (p) => p.metro },
    { label: "Rating", render: (p) => p.rating },
    { label: "Listed Amenities", section: true },
    { label: "High-Speed WiFi", render: (p) => p.wifi },
    { label: "Power Backup", render: (p) => p.powerBackup },
    { label: "AC / HVAC", render: (p) => p.hvac },
    { label: "Parking", render: (p) => p.parking },
    { label: "Meeting Rooms", render: (p) => p.meetingRooms },
    { label: "Declared Compliance", section: true },
    {
      label: "Fire Safety / NOC",
      render: (p) =>
        p.fireSafety ? <Check size={16} className="text-emerald-600 mx-auto" /> : <span className="text-slate-400">Not listed</span>,
    },
    {
      label: "Occupancy Certificate (OC)",
      render: (p) =>
        p.ocVerified ? <Check size={16} className="text-emerald-600 mx-auto" /> : <span className="text-slate-400">Not verified</span>,
    },
  ];

  return (
    <div className="relative">
      {toastMsg && (
        <div className="fixed bottom-6 right-6 z-50 bg-slate-900 text-white text-xs font-bold px-4 py-3 rounded-xl shadow-2xl flex items-center gap-2 border border-slate-800">
          <Check size={16} className="text-emerald-400" />
          <span>{toastMsg}</span>
        </div>
      )}

      {properties.length === 0 ? (
        <div className="text-center py-16 bg-white rounded-3xl border border-gray-200">
          <Building size={48} className="text-gray-300 mx-auto mb-4" />
          <h3 className="font-bold text-gray-900 text-sm">No spaces selected for comparison</h3>
          <p className="text-xs text-gray-500 mt-1">Go back to search and check Compare on up to 4 workspaces.</p>
          <Link href="/marketplace/search" className="mt-4 px-4 py-2 bg-[#0F8B7D] hover:bg-[#0d7569] text-white rounded-lg text-xs font-bold inline-block shadow-sm">
            Search Workspaces
          </Link>
        </div>
      ) : (
        <div className="p-4 sm:p-6 rounded-3xl border border-gray-200 bg-white shadow-sm overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[700px]">
            <thead>
              <tr className="border-b border-gray-200">
                <th className="py-4 pr-4 w-48 text-xs font-bold text-gray-400 uppercase tracking-wider">Specifications</th>
                {properties.map((p) => (
                  <th key={p.id} className="py-4 px-4 text-center relative group align-top">
                    <button
                      onClick={() => handleRemove(p.id)}
                      className="absolute top-2 right-2 p-1 rounded-full bg-rose-50 text-rose-600 hover:bg-rose-100 cursor-pointer"
                      title="Remove from comparison"
                    >
                      <X size={12} />
                    </button>
                    <div className="flex flex-col items-center gap-2.5">
                      <div className="w-32 h-20 rounded-xl overflow-hidden bg-gray-100 border border-gray-200">
                        <img
                          src={p.imageUrl}
                          alt={p.name}
                          className="w-full h-full object-cover"
                          onError={(e) => { e.currentTarget.src = "/images/showcase_commercial_warmshell.jpg"; }}
                        />
                      </div>
                      <div>
                        <span className="px-2 py-0.5 rounded bg-teal-50 text-[#0F8B7D] text-[9px] font-black uppercase">
                          {p.grade}
                        </span>
                        <h4 className="font-black text-gray-900 text-xs mt-1 leading-snug">{p.name}</h4>
                        <p className="text-[10px] text-gray-400 font-semibold mt-0.5">{p.city}</p>
                      </div>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, idx) =>
                r.section ? (
                  <tr key={idx} className="bg-slate-50/80 border-y border-slate-100">
                    <td colSpan={properties.length + 1} className="py-2.5 px-3 font-black text-gray-800 text-[10px] uppercase tracking-wider">
                      <span className="inline-flex items-center gap-1.5">
                        {r.label.includes("Compliance") && <ShieldCheck size={13} className="text-[#0F8B7D]" />}
                        {r.label}
                      </span>
                    </td>
                  </tr>
                ) : (
                  <tr key={idx} className="border-b border-gray-100 text-xs font-semibold">
                    <td className="py-3 pr-4 pl-2 text-gray-500">{r.label}</td>
                    {properties.map((p) => (
                      <td key={p.id} className="py-3 px-4 text-center text-gray-900">
                        {r.render ? r.render(p) : "—"}
                      </td>
                    ))}
                  </tr>
                )
              )}
              <tr>
                <td className="py-5 pr-4 font-bold text-gray-900 text-xs">Next Step</td>
                {properties.map((p) => (
                  <td key={p.id} className="py-5 px-4 text-center">
                    <div className="flex flex-col gap-2 max-w-[160px] mx-auto">
                      <button
                        onClick={() => handleShortlist(p.id, p.name)}
                        className="w-full py-2 rounded-xl border border-gray-200 hover:bg-slate-50 text-[#0F8B7D] font-extrabold text-[10px] flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Heart size={12} /> Shortlist
                      </button>
                      <Link
                        href={`/marketplace/${encodeURIComponent(p.slug)}`}
                        className="w-full py-2 rounded-xl bg-[#0F8B7D] hover:bg-[#0d7569] text-white font-extrabold text-[10px] flex items-center justify-center gap-1 shadow-sm"
                      >
                        View Space <ArrowRight size={10} />
                      </Link>
                    </div>
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
