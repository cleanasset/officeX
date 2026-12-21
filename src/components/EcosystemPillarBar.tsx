"use client";

import React from "react";
import Link from "next/link";
import { Building2, Wrench, LayoutGrid } from "lucide-react";

type PillarKey = "property" | "fm" | "pro";

interface EcosystemPillarBarProps {
  active: PillarKey;
  subtitle?: string;
}

const PILLARS: {
  key: PillarKey;
  label: string;
  flow: string;
  href: string;
  icon: React.ElementType;
  badgeColor: string;
}[] = [
  {
    key: "property",
    label: "1 · Property Marketplace",
    flow: "Discover → Lease / Buy → Site Visit → Deal → LOI → Lease",
    href: "/marketplace",
    icon: Building2,
    badgeColor: "bg-[#0F8B7D] text-white border-[#0F8B7D]",
  },
  {
    key: "fm",
    label: "2 · FM Marketplace",
    flow: "Discover Service → RFQ → Quotes → Award → Contract",
    href: "/fm-marketplace",
    icon: Wrench,
    badgeColor: "bg-indigo-600 text-white border-indigo-600",
  },
  {
    key: "pro",
    label: "3 · OfficeX.PRO (SaaS)",
    flow: "Operate → Workspace → Assets → SLA → Analytics",
    href: "/operate/rent-roll",
    icon: LayoutGrid,
    badgeColor: "bg-slate-800 text-white border-slate-800",
  },
];

export default function EcosystemPillarBar({ active, subtitle }: EcosystemPillarBarProps) {
  return (
    <div className="bg-slate-950 border-b border-slate-800 px-4 sm:px-8 py-2 text-[11px] text-slate-300">
      <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 mr-1.5">
            OfficeX Ecosystem:
          </span>
          {PILLARS.map((p) => {
            const Icon = p.icon;
            const isActive = p.key === active;
            return (
              <Link
                key={p.key}
                href={p.href}
                title={p.flow}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-bold transition ${
                  isActive
                    ? p.badgeColor
                    : "border-slate-700/80 bg-slate-900/60 text-slate-300 hover:bg-slate-800 hover:text-white"
                }`}
              >
                <Icon size={12} />
                <span>{p.label}</span>
              </Link>
            );
          })}
        </div>
        {subtitle && (
          <span className="text-[10px] font-medium text-slate-400 hidden lg:inline truncate max-w-md">
            {subtitle}
          </span>
        )}
      </div>
    </div>
  );
}
