"use client";

import React from "react";
import Link from "next/link";
import {
  Users,
  ShieldCheck,
  QrCode,
  FileCheck2,
  ArrowRight,
  CheckCircle2,
  Flame,
  HardHat,
} from "lucide-react";
import MarketingHeader from "@/components/marketing/MarketingHeader";
import Footer from "@/components/Footer";

export default function VisitorComplianceOverviewPage() {
  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 font-sans antialiased">
      <MarketingHeader activePath="/visitor-compliance" />

      <section className="pt-16 pb-14 px-4 sm:px-6 text-center">
        <div className="max-w-4xl mx-auto space-y-5">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-teal-50 border border-teal-200 text-[#0D7B6C] text-xs font-bold uppercase tracking-wider">
            Standalone Commercial SaaS Modules
          </div>
          <h1 className="text-3xl sm:text-5xl font-black text-slate-900 tracking-tight leading-tight">
            Independent Workspaces for Visitor Operations &amp; Statutory Compliance
          </h1>
          <p className="text-sm sm:text-base text-slate-600 max-w-2xl mx-auto leading-relaxed">
            Visitor Management and Statutory Compliance are completely separate OfficeX SaaS products with independent dashboards, routes, and billing plans.
          </p>
        </div>
      </section>

      <section className="pb-20 px-4 sm:px-6">
        <div className="max-w-5xl mx-auto grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Card 1: Visitor Management */}
          <div className="p-8 rounded-3xl bg-white border border-slate-200 shadow-sm flex flex-col justify-between space-y-6">
            <div className="space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-teal-50 border border-teal-200 flex items-center justify-center text-[#0D7B6C]">
                <Users className="w-6 h-6" />
              </div>
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-[#0D7B6C]">
                  ₹1,499 / Building / Month
                </div>
                <h2 className="text-2xl font-black text-slate-900 mt-1">Visitor Management</h2>
                <p className="text-xs sm:text-sm text-slate-600 mt-2 leading-relaxed">
                  Touchless QR speed-gates, pre-registration, walk-in kiosks, host approvals, watchlists, and building evacuation roll-call.
                </p>
              </div>
              <div className="space-y-2 text-xs text-slate-700 pt-2">
                <div className="flex items-center gap-2">
                  <QrCode className="w-4 h-4 text-[#0D7B6C]" />
                  <span>Digital Pass &amp; Optical Turnstile Check-In</span>
                </div>
                <div className="flex items-center gap-2">
                  <Flame className="w-4 h-4 text-[#0D7B6C]" />
                  <span>Live Occupancy &amp; 1-Click Evacuation Roll-Call</span>
                </div>
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#0D7B6C]" />
                  <span>Security Watchlist &amp; Overstay Alerts</span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-3 pt-2">
              <Link
                href="/operate/visitors"
                className="px-5 py-2.5 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white text-xs font-bold flex items-center gap-1.5"
              >
                <span>Open Visitor Product</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                href="/operate/pricing?mode=standalone&module=visitor"
                className="px-5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 text-xs font-bold"
              >
                Visitor Pricing
              </Link>
            </div>
          </div>

          {/* Card 2: Statutory Compliance */}
          <div className="p-8 rounded-3xl bg-white border border-slate-200 shadow-sm flex flex-col justify-between space-y-6">
            <div className="space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-teal-50 border border-teal-200 flex items-center justify-center text-[#0D7B6C]">
                <ShieldCheck className="w-6 h-6" />
              </div>
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-[#0D7B6C]">
                  ₹1,500 / Property / Month
                </div>
                <h2 className="text-2xl font-black text-slate-900 mt-1">Statutory Compliance &amp; EHS</h2>
                <p className="text-xs sm:text-sm text-slate-600 mt-2 leading-relaxed">
                  48 statutory NOCs, Fire &amp; Lift renewal calendars, Evidence Vault, CAPA workflows, Permits to Work (PTW), and audit MIS.
                </p>
              </div>
              <div className="space-y-2 text-xs text-slate-700 pt-2">
                <div className="flex items-center gap-2">
                  <FileCheck2 className="w-4 h-4 text-[#0D7B6C]" />
                  <span>Weighted Property Compliance Score &amp; Expiry Alerts</span>
                </div>
                <div className="flex items-center gap-2">
                  <HardHat className="w-4 h-4 text-[#0D7B6C]" />
                  <span>Digital Permit-to-Work (PTW) &amp; Vendor Compliance</span>
                </div>
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#0D7B6C]" />
                  <span>CAPA Tracking &amp; 5×5 Risk Heatmap</span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-3 pt-2">
              <Link
                href="/operate/compliance"
                className="px-5 py-2.5 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white text-xs font-bold flex items-center gap-1.5"
              >
                <span>Open Compliance Product</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                href="/operate/pricing?mode=standalone&module=compliance"
                className="px-5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 text-xs font-bold"
              >
                Compliance Pricing
              </Link>
            </div>
          </div>
        </div>
      </section>

      <Footer />
    </div>
  );
}
