"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { getAuthCookie } from "@/lib/auth-storage";
import { isRestrictedDelegatedRole, normalizeRoleKey } from "@/lib/rent-roll/permissions";
import { 
  Building, Layers, DollarSign, ShieldCheck, ClipboardList, 
  AlertTriangle, Calendar, Activity, MapPin, Users, HelpCircle, 
  Briefcase, Truck, Award, TrendingUp, FileText, Sparkles, 
  Menu, BarChart3, Shield, Cpu 
} from "lucide-react";

interface NavItem {
  label: string;
  href: string;
  icon: React.ComponentType<{ size: number; className?: string }>;
}

const roleBottomTabs: Record<string, NavItem[]> = {
  property_manager: [
    { label: "Console", href: "/dashboard/pm", icon: ClipboardList },
    { label: "Registry", href: "/properties/registry", icon: Building },
    { label: "Leases", href: "/contracts", icon: FileText },
    { label: "Invoices", href: "/operate/invoices", icon: DollarSign }
  ],
  facility_manager: [
    { label: "Command", href: "/dashboard/fm", icon: ClipboardList },
    { label: "Meters", href: "/operate/meters", icon: Activity },
    { label: "CAM Pools", href: "/operate/cam-pools", icon: Sparkles },
    { label: "Helpdesk", href: "/ops/helpdesk", icon: AlertTriangle }
  ],
  finance_manager: [
    { label: "Finance", href: "/dashboard/finance", icon: BarChart3 },
    { label: "Invoices", href: "/operate/invoices", icon: DollarSign },
    { label: "Collections", href: "/operate/collections", icon: AlertTriangle },
    { label: "Approvals", href: "/approvals", icon: ShieldCheck }
  ],
  leasing_manager: [
    { label: "Leasing", href: "/dashboard/leasing", icon: TrendingUp },
    { label: "Contracts", href: "/contracts", icon: FileText },
    { label: "Renewals", href: "/operate/renewals", icon: Calendar },
    { label: "Registry", href: "/properties/registry", icon: Building }
  ],
  auditor: [
    { label: "MIS", href: "/reporting/mis", icon: BarChart3 },
    { label: "Invoices", href: "/operate/invoices", icon: DollarSign },
    { label: "Collections", href: "/operate/collections", icon: AlertTriangle },
    { label: "Exceptions", href: "/operate/exceptions", icon: ShieldCheck }
  ],
  dashboard: [
    { label: "Portfolio", href: "/dashboard/owner", icon: Layers },
    { label: "Rent Roll", href: "/properties/rent-roll?tab=rentroll", icon: DollarSign },
    { label: "Approvals", href: "/approvals", icon: ShieldCheck },
    { label: "Delegation", href: "/settings/delegation", icon: Briefcase }
  ],
  approvals: [
    { label: "Portfolio", href: "/dashboard/owner", icon: Layers },
    { label: "Rent Roll", href: "/properties/rent-roll?tab=rentroll", icon: DollarSign },
    { label: "Approvals", href: "/approvals", icon: ShieldCheck },
    { label: "Delegation", href: "/settings/delegation", icon: Briefcase }
  ],
  operate: [
    { label: "Portfolio", href: "/dashboard/owner", icon: Layers },
    { label: "Rent Roll", href: "/properties/rent-roll?tab=rentroll", icon: DollarSign },
    { label: "Stacking", href: "/operate/stacking", icon: Layers },
    { label: "Statements", href: "/operate/owner-statements", icon: DollarSign }
  ],
  settings: [
    { label: "Portfolio", href: "/dashboard/owner", icon: Layers },
    { label: "Rent Roll", href: "/properties/rent-roll?tab=rentroll", icon: DollarSign },
    { label: "Delegation", href: "/settings/delegation", icon: Briefcase },
    { label: "Settings", href: "/settings", icon: Building }
  ],
  properties: [
    { label: "Portfolio", href: "/dashboard/owner", icon: Layers },
    { label: "Rent Roll", href: "/properties/rent-roll?tab=rentroll", icon: DollarSign },
    { label: "Registry", href: "/properties/registry", icon: Building },
    { label: "Tenants", href: "/properties/tenants", icon: Users }
  ],
  ops: [
    { label: "Command", href: "/ops", icon: ClipboardList },
    { label: "Helpdesk", href: "/ops/helpdesk", icon: AlertTriangle },
    { label: "52w PPM", href: "/ops/ppm", icon: Calendar },
    { label: "Outcomes", href: "/ops/outcomes", icon: Activity }
  ],
  tenant: [
    { label: "Workplace", href: "/tenant", icon: Building },
    { label: "Desks", href: "/tenant/employee", icon: MapPin },
    { label: "Visitors", href: "/tenant/visitors", icon: Users },
    { label: "Invoices", href: "/tenant/payments", icon: DollarSign }
  ],
  leasing: [
    { label: "Dashboard", href: "/leasing", icon: TrendingUp },
    { label: "Pipeline", href: "/leasing/pipeline", icon: Layers },
    { label: "Leads", href: "/leasing/leads", icon: Users },
    { label: "LOI Room", href: "/leasing/loi", icon: FileText }
  ],
  marketplace: [
    { label: "Market", href: "/marketplace", icon: Building },
    { label: "RFQs", href: "/marketplace/rfq", icon: ClipboardList },
    { label: "Compare", href: "/marketplace/compare", icon: Award },
    { label: "Escrow", href: "/marketplace/payments", icon: DollarSign }
  ],
  vendor: [
    { label: "Hub", href: "/vendor", icon: Briefcase },
    { label: "Bidding", href: "/vendor/rfqs", icon: ClipboardList },
    { label: "Orders", href: "/vendor/work-orders", icon: Truck },
    { label: "Payouts", href: "/vendor/payments", icon: DollarSign }
  ],
  admin: [
    { label: "Console", href: "/admin", icon: Shield },
    { label: "KYC", href: "/admin/kyc", icon: ShieldCheck },
    { label: "Escrow", href: "/admin/escrow", icon: DollarSign },
    { label: "Users", href: "/admin/users", icon: Users }
  ],
  reporting: [
    { label: "Analytics", href: "/reporting", icon: BarChart3 },
    { label: "MIS", href: "/reporting/mis", icon: DollarSign },
    { label: "ESG", href: "/reporting/esg", icon: Sparkles },
    { label: "AI Insights", href: "/reporting/ai", icon: Cpu }
  ],
  public: [
    { label: "Search", href: "/marketplace/search", icon: Building },
    { label: "Offices", href: "/marketplace", icon: Layers },
    { label: "FM", href: "/fm-marketplace", icon: Truck },
    { label: "Login", href: "/login", icon: Users }
  ]
};

export default function MobileBottomNav() {
  const pathname = usePathname() || "";
  const [selectedPortal, setSelectedPortal] = useState<string>("properties");
  const [lockedDelegatedRole, setLockedDelegatedRole] = useState<string | null>(null);

  const matched = Object.keys(roleBottomTabs).find(key =>
    pathname === `/${key}` || pathname.startsWith(`/${key}/`)
  );

  useEffect(() => {
    try {
      const rawRole =
        getAuthCookie("officex_role_key") ||
        localStorage.getItem("officex_role_key") ||
        sessionStorage.getItem("officex_role_key") ||
        localStorage.getItem("officex_active_portal") ||
        "";
      const rk = rawRole ? normalizeRoleKey(rawRole) : "";
      if (rk && isRestrictedDelegatedRole(rk) && roleBottomTabs[rk]) {
        setLockedDelegatedRole(rk);
        setSelectedPortal(rk);
        return;
      }
      setLockedDelegatedRole(null);

      if (matched) {
        setSelectedPortal(matched);
      } else {
        const saved = localStorage.getItem("officex_active_portal");
        if (saved && roleBottomTabs[saved]) {
          setSelectedPortal(saved);
        }
      }
    } catch {
      // ignore
    }
  }, [pathname, matched]);

  const activePortal =
    lockedDelegatedRole && roleBottomTabs[lockedDelegatedRole]
      ? lockedDelegatedRole
      : matched || selectedPortal || "properties";

  const tabs = roleBottomTabs[activePortal] || roleBottomTabs.properties;

  const handleToggleMenu = () => {
    window.dispatchEvent(new Event("officex-toggle-sidebar"));
  };

  return (
    <div className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-lg border-t border-gray-200/90 shadow-[0_-4px_20px_rgba(0,0,0,0.06)] px-2 py-1.5 flex items-center justify-around safe-area-pb">
      {tabs.map((tab) => {
        const isActive = pathname === tab.href;
        const Icon = tab.icon;

        return (
          <Link
            key={tab.label}
            href={tab.href}
            className={`flex flex-col items-center justify-center py-1 px-2.5 rounded-xl transition-all ${
              isActive 
                ? "text-[#0F8B7D] font-black scale-105" 
                : "text-gray-500 hover:text-gray-900 font-semibold"
            }`}
          >
            <div className={`p-1 rounded-xl transition-colors ${isActive ? "bg-teal-50" : ""}`}>
              <Icon size={18} className={isActive ? "text-[#0F8B7D]" : "text-gray-500"} />
            </div>
            <span className="text-[9.5px] mt-0.5 tracking-tight leading-none">{tab.label}</span>
          </Link>
        );
      })}

      {/* Menu / Drawer Toggle Tab */}
      <button
        onClick={handleToggleMenu}
        className="flex flex-col items-center justify-center py-1 px-2.5 rounded-xl text-gray-500 hover:text-gray-900 font-semibold cursor-pointer active:scale-95 transition-transform"
      >
        <div className="p-1 rounded-xl bg-gray-50">
          <Menu size={18} className="text-gray-600" />
        </div>
        <span className="text-[9.5px] mt-0.5 tracking-tight leading-none">Menu</span>
      </button>
    </div>
  );
}
