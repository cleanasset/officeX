"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import {
  Building2,
  Building,
  Users,
  Calendar,
  DollarSign,
  TrendingUp,
  MapPin,
  Search,
  Filter,
  Plus,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Bell,
  Eye,
  CheckCircle2,
  Clock,
  Phone,
  Mail,
  ArrowRight,
  ExternalLink,
  ShieldCheck,
  Sparkles,
  AlertCircle,
  AlertTriangle,
  RefreshCw,
  UploadCloud,
  X,
  Check,
  FileText,
  Image as ImageIcon,
  LayoutDashboard,
  Pencil,
  LogOut,
  Handshake,
  Receipt
} from "lucide-react";
import { performClientLogout } from "@/lib/auth-client";

type OwnerTab =
  | "overview"
  | "listings"
  | "enquiries"
  | "visits"
  | "pipeline"
  | "lois"
  | "brokerage"
  | "bookings";

export default function MarketplaceOwnerDashboard() {
  const [activeTab, setActiveTab] = useState<OwnerTab>("overview");
  const [ownerUser, setOwnerUser] = useState<{ fullName: string; email: string } | null>(null);
  const [visitViewMode, setVisitViewMode] = useState<"calendar" | "list">("calendar");
  const [calMonth, setCalMonth] = useState<Date>(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [selectedCalDate, setSelectedCalDate] = useState<string>("");
  const [ownerAlerts, setOwnerAlerts] = useState<any[]>([]);
  const [bellOpen, setBellOpen] = useState(false);
  const [dismissedFollowups, setDismissedFollowups] = useState<string[]>([]);

  async function loadOwnerAlerts() {
    try {
      const res = await fetch("/api/notifications?module=visits", { cache: "no-store" });
      if (res.ok) {
        const d = await res.json();
        setOwnerAlerts(Array.isArray(d.notifications) ? d.notifications : []);
      }
    } catch {}
  }
  const [editingListing, setEditingListing] = useState<any | null>(null);
  const [editForm, setEditForm] = useState({
    name: "",
    startingPrice: "",
    totalAreaSqft: "",
    totalSeats: "",
    furnishingStatus: "Warm Shell",
    description: "",
    allowBrokers: true,
    images: [] as string[],
  });
  const [editSaving, setEditSaving] = useState(false);
  const [listings, setListings] = useState<any[]>([]);
  const [enquiries, setEnquiries] = useState<any[]>([]);
  const [visits, setVisits] = useState<any[]>([]);
  const [deals, setDeals] = useState<any[]>([]);
  const [bookings, setBookings] = useState<any[]>([]);
  const [authRequired, setAuthRequired] = useState(false);
  const [loading, setLoading] = useState(true);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [convertingDealId, setConvertingDealId] = useState<string | null>(null);

  // Standalone Pillar 1 LOI & Lease modal state
  const [loiModalDeal, setLoiModalDeal] = useState<any | null>(null);
  const [loiForm, setLoiForm] = useState({
    monthlyRent: "",
    areaSqft: "",
    seats: "",
    depositMonths: "3",
    lockInMonths: "12",
    leaseTermMonths: "36",
    escalationPct: "5",
    commissionRate: "",
    possessionDate: new Date(Date.now() + 330 * 60 * 1000 + 7 * 86400000).toISOString().split("T")[0],
    specialTerms: "",
  });
  const [loiSubmitting, setLoiSubmitting] = useState(false);

  // Site Visit Feedback Modal (S02-05)
  const [visitModalItem, setVisitModalItem] = useState<any | null>(null);
  const [visitFeedback, setVisitFeedback] = useState("");
  const [visitRating, setVisitRating] = useState("5");

  // Compliance Checkpoint Modal before Lease Finalization (S02-06)
  const [leaseModalDeal, setLeaseModalDeal] = useState<any | null>(null);
  const [ocVerified, setOcVerified] = useState(false);
  const [insuranceVerified, setInsuranceVerified] = useState(false);
  const [complianceNotes, setComplianceNotes] = useState("");

  // Moderation & Batch Resubmission state
  const [resubmittingListing, setResubmittingListing] = useState<any | null>(null);
  const [resubmitPhotos, setResubmitPhotos] = useState<string[]>([]);
  const [resubmitRemarks, setResubmitRemarks] = useState<string>("");
  const [resubmitLoading, setResubmitLoading] = useState<boolean>(false);
  const [previewListing, setPreviewListing] = useState<any | null>(null);
  const [photoUrlInput, setPhotoUrlInput] = useState<string>("");
  const [toast, setToast] = useState<{ text: string; type: "success" | "error" } | null>(null);

  function showToast(text: string, type: "success" | "error" = "success") {
    setToast({ text, type });
    setTimeout(() => setToast(null), 3500);
  }

  const toggleListingStatus = async (item: any) => {
    const targetStatus = item.status === "active" ? "paused" : "active";
    setUpdatingId(item.id || item.slug);
    try {
      const res = await fetch(`/api/marketplace/listings/${item.slug || item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: targetStatus })
      });
      if (res.ok) {
        setListings((prev) =>
          prev.map((l) => (l.id === item.id ? { ...l, status: targetStatus } : l))
        );
        showToast(`Listing status updated to ${targetStatus}`);
      }
    } catch (err) {
      console.error("Failed to toggle listing status:", err);
      showToast("Failed to toggle status", "error");
    } finally {
      setUpdatingId(null);
    }
  };

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    Array.from(files).forEach((file) => {
      const reader = new FileReader();
      reader.onload = (ev) => {
        const res = ev.target?.result as string;
        if (res) {
          setResubmitPhotos((prev) => [...prev, res]);
        }
      };
      reader.readAsDataURL(file);
    });
  };

  const handleAddPhotoUrl = () => {
    if (!photoUrlInput.trim()) return;
    setResubmitPhotos((prev) => [...prev, photoUrlInput.trim()]);
    setPhotoUrlInput("");
  };

  const handleRemovePhoto = (idx: number) => {
    setResubmitPhotos((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleHostResubmit = async () => {
    if (!resubmittingListing) return;
    setResubmitLoading(true);
    try {
      const currentBatch = Number(resubmittingListing.pricingPlans?.moderation?.batchVersion) || 1;
      const nextBatch = currentBatch + 1;

      const res = await fetch(`/api/marketplace/listings/${resubmittingListing.slug || resubmittingListing.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "resubmit",
          status: "resubmitted",
          images: resubmitPhotos.length > 0 ? resubmitPhotos : resubmittingListing.images,
          hostRemarks: resubmitRemarks || `Batch v${nextBatch} with updated files uploaded by host`
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast(`✓ Batch v${nextBatch} resubmitted! Admin has been notified for re-audit.`);
        setListings((prev) =>
          prev.map((l) => (l.id === resubmittingListing.id ? (data.listing || { ...l, status: "resubmitted" }) : l))
        );
        setResubmittingListing(null);
        setResubmitPhotos([]);
        setResubmitRemarks("");
      } else {
        showToast(data.error || "Failed to resubmit batch", "error");
      }
    } catch {
      showToast("Network error resubmitting batch", "error");
    } finally {
      setResubmitLoading(false);
    }
  };

  async function loadData() {
    setLoading(true);
    setAuthRequired(false);
    try {
      const [listRes, enqRes] = await Promise.all([
        fetch("/api/marketplace/listings?scope=mine&status=all&limit=50"),
        fetch("/api/marketplace/enquiries")
      ]);

      if (listRes.status === 401 || enqRes.status === 401) {
        setAuthRequired(true);
        setListings([]);
        setEnquiries([]);
        setVisits([]);
        setDeals([]);
        setBookings([]);
        return;
      }

      if (listRes.ok) {
        const lData = await listRes.json();
        setListings(lData.listings || []);
      }

      if (enqRes.ok) {
        const eData = await enqRes.json();
        setEnquiries(eData.enquiries || []);
        setVisits(eData.visits || []);
        setDeals(eData.deals || []);
        setBookings(eData.bookings || []);
      }
      await loadOwnerAlerts();
    } catch (err) {
      console.error("Failed to load marketplace dashboard data:", err);
    } finally {
      setLoading(false);
    }
  }

  function daysSince(dateStr?: string | null): number {
    if (!dateStr) return 0;
    const ms = Date.now() - new Date(dateStr).getTime();
    return Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 86400000) : 0;
  }

  async function patchCrmRecord(
    type: "enquiry" | "visit" | "deal",
    id: string,
    status: string,
    extra?: { feedback?: string; rating?: number }
  ) {
    setUpdatingId(id);
    try {
      const res = await fetch("/api/marketplace/enquiries", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type, id, status, ...(extra || {}) })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        showToast(
          type === "visit" && status === "completed"
            ? "Site visit completed & feedback saved! Deal moved to Visit Completed."
            : `Updated ${type} status to ${status.replace(/_/g, " ")}.`
        );
        await loadData();
      } else {
        showToast(data.error || `Failed to update ${type}.`, "error");
      }
    } catch {
      showToast("Network error updating record.", "error");
    } finally {
      setUpdatingId(null);
    }
  }

  async function handleSubmitVisitCompletion(e: React.FormEvent) {
    e.preventDefault();
    if (!visitModalItem) return;
    await patchCrmRecord("visit", visitModalItem.id, "completed", {
      feedback: visitFeedback.trim(),
      rating: Number(visitRating) || 5,
    });
    setVisitModalItem(null);
    setVisitFeedback("");
    setVisitRating("5");
  }

  function openLoiModal(deal: any) {
    const existing = deal.loiData;
    const defaultMonthly = existing?.monthlyRent
      ? String(existing.monthlyRent)
      : deal.dealValue
        ? String(Math.round(Number(deal.dealValue) / 12))
        : "";
    setLoiForm({
      monthlyRent: defaultMonthly,
      areaSqft: existing?.areaSqft ? String(existing.areaSqft) : "",
      seats: existing?.seats ? String(existing.seats) : "",
      depositMonths: String(existing?.depositMonths ?? 3),
      lockInMonths: String(existing?.lockInMonths ?? 12),
      leaseTermMonths: String(existing?.leaseTermMonths ?? 36),
      escalationPct: String(existing?.escalationPct ?? 5),
      commissionRate: deal.brokerEmail ? String(deal.commissionRate ?? 10) : "0",
      possessionDate:
        existing?.possessionDate ||
        new Date(Date.now() + 330 * 60 * 1000 + 7 * 86400000).toISOString().split("T")[0],
      specialTerms: existing?.specialTerms || "",
    });
    setLoiModalDeal(deal);
  }

  async function handleIssueLoi(e: React.FormEvent) {
    e.preventDefault();
    if (!loiModalDeal) return;
    if (!loiForm.monthlyRent || Number(loiForm.monthlyRent) <= 0) {
      showToast("Enter a valid monthly rent amount.", "error");
      return;
    }
    setLoiSubmitting(true);
    try {
      const res = await fetch(`/api/marketplace/deals/${encodeURIComponent(loiModalDeal.id)}/loi`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "issue_loi",
          monthlyRent: Number(loiForm.monthlyRent),
          areaSqft: loiForm.areaSqft ? Number(loiForm.areaSqft) : null,
          seats: loiForm.seats ? Number(loiForm.seats) : null,
          depositMonths: Number(loiForm.depositMonths || 3),
          lockInMonths: Number(loiForm.lockInMonths || 12),
          leaseTermMonths: Number(loiForm.leaseTermMonths || 36),
          escalationPct: Number(loiForm.escalationPct || 5),
          commissionRate: loiModalDeal.brokerEmail && loiForm.commissionRate !== "" ? Number(loiForm.commissionRate) : undefined,
          possessionDate: loiForm.possessionDate,
          specialTerms: loiForm.specialTerms,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        showToast(`LOI ${data.loi?.loiRef || ""} issued to seeker for acceptance.`);
        setLoiModalDeal(null);
        await loadData();
      } else {
        showToast(data.error || "Failed to issue LOI.", "error");
      }
    } catch {
      showToast("Network error issuing LOI.", "error");
    } finally {
      setLoiSubmitting(false);
    }
  }

  async function handleFinalizeMarketplaceLease(e?: React.FormEvent) {
    if (e) e.preventDefault();
    if (!leaseModalDeal) return;
    const dealId = leaseModalDeal.id;
    setUpdatingId(dealId);
    try {
      const res = await fetch(`/api/marketplace/deals/${encodeURIComponent(dealId)}/loi`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "finalize_lease",
          ocVerified,
          insuranceVerified,
          complianceNotes: complianceNotes.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        showToast(`Marketplace Lease ${data.lease?.leaseRef || ""} finalized!`);
        setLeaseModalDeal(null);
        setOcVerified(false);
        setInsuranceVerified(false);
        setComplianceNotes("");
        await loadData();
      } else {
        showToast(data.error || "Unable to finalize lease.", "error");
      }
    } catch {
      showToast("Network error finalizing lease.", "error");
    } finally {
      setUpdatingId(null);
    }
  }

  async function convertDealToRentRoll(dealId: string) {
    setConvertingDealId(dealId);
    try {
      const res = await fetch(`/api/marketplace/deals/${encodeURIComponent(dealId)}/convert-to-lease`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({})
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        showToast(`Converted to Rent Roll contract ${data.contractCode}!`);
        await loadData();
      } else {
        showToast(data.error || "Conversion failed.", "error");
      }
    } catch {
      showToast("Network error converting deal to Rent Roll.", "error");
    } finally {
      setConvertingDealId(null);
    }
  }

  async function handleSaveListingEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingListing) return;
    setEditSaving(true);
    try {
      const res = await fetch(`/api/marketplace/listings/${encodeURIComponent(editingListing.slug || editingListing.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: editForm.name.trim(),
          startingPrice: editForm.startingPrice ? Number(editForm.startingPrice) : undefined,
          totalAreaSqft: editForm.totalAreaSqft ? Number(editForm.totalAreaSqft) : undefined,
          totalSeats: editForm.totalSeats ? Number(editForm.totalSeats) : undefined,
          furnishingStatus: editForm.furnishingStatus,
          description: editForm.description.trim(),
          allowBrokers: editForm.allowBrokers,
          images: editForm.images,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        showToast("Property updated cleanly.");
        setListings((prev) =>
          prev.map((l) => (l.id === editingListing.id ? (data.listing || { ...l, ...editForm }) : l))
        );
        setEditingListing(null);
      } else {
        showToast(data.error || "Failed to update property.", "error");
      }
    } catch {
      showToast("Network error updating property.", "error");
    } finally {
      setEditSaving(false);
    }
  }

  useEffect(() => {
    loadData();
    fetch("/api/users/me", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((me) => {
        if (me?.user?.email) {
          setOwnerUser({
            fullName: me.user.fullName || me.user.email.split("@")[0],
            email: me.user.email,
          });
        }
      })
      .catch(() => {});
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get("submitted") === "1") {
        setActiveTab("listings");
        showToast("Listing submitted! It is pending Admin approval and will go live once verified.");
      }
    }
  }, []);

  const activeCount = listings.filter((l) => l.status === "active").length;
  const pendingCount = listings.filter((l) => ["pending_review", "pending", "resubmitted"].includes(l.status)).length;
  const revisionsCount = listings.filter((l) => l.status === "changes_requested").length;
  const loiLeaseDeals = deals.filter((d) => Boolean(d.loiData || d.leaseData || ["loi_issued", "closed_won", "contract_signed"].includes(String(d.dealStage || ""))));
  const brokerDeals = deals.filter((d) => Boolean(d.brokerEmail));
  const totalBrokerageOwed = brokerDeals.reduce((sum, d) => sum + Number(d.commissionAmount || 0), 0);

  const navItems: Array<{ id: OwnerTab; label: string; icon: React.ElementType; count?: number }> = [
    { id: "overview", label: "Overview", icon: LayoutDashboard },
    { id: "listings", label: "My Properties", icon: Building2, count: listings.length },
    { id: "enquiries", label: "Inbound Leads", icon: Users, count: enquiries.length },
    { id: "visits", label: "Site Visits", icon: Calendar, count: visits.length },
    { id: "pipeline", label: "Deals Pipeline", icon: TrendingUp, count: deals.length },
    { id: "lois", label: "LOIs & Leases", icon: FileText, count: loiLeaseDeals.length },
    { id: "brokerage", label: "Brokerage & Fees", icon: Handshake, count: brokerDeals.length },
    { id: "bookings", label: "Instant Bookings", icon: Receipt, count: bookings.length },
  ];

  return (
    <div className="min-h-screen bg-slate-50 font-sans flex">
      {/* Left Sidebar (Fixed to viewport — never scrolls away) */}
      <aside className="hidden md:flex md:fixed md:inset-y-0 md:left-0 z-30 w-64 shrink-0 bg-slate-900 text-white flex-col border-r border-slate-800 h-screen">
        <div className="px-5 py-5 border-b border-slate-800">
          <Link href="/marketplace" className="flex items-center gap-2.5 font-black text-base text-white tracking-tight">
            <img
              src="/logo-removebg-preview.png"
              alt="OfficeX Logo"
              className="h-8 w-auto object-contain shrink-0"
            />
            <span className="leading-tight">
              <span className="block text-sm font-black">OfficeX</span>
              <span className="block text-[10px] font-bold text-teal-400 uppercase tracking-wider">Property Owner Portal</span>
            </span>
          </Link>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto text-xs font-bold">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl transition cursor-pointer ${
                  isActive
                    ? "bg-[#0F8B7D] text-white shadow-sm"
                    : "text-slate-300 hover:bg-slate-800 hover:text-white"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon size={15} />
                  <span>{item.label}</span>
                </span>
                {typeof item.count === "number" && (
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                    isActive ? "bg-white/20 text-white" : "bg-slate-800 text-slate-300"
                  }`}>
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800 space-y-3 text-xs">
          {ownerUser && (
            <div className="p-3 rounded-xl bg-slate-800/80 border border-slate-700">
              <p className="font-bold text-white truncate">{ownerUser.fullName}</p>
              <p className="text-[11px] text-slate-400 truncate">{ownerUser.email}</p>
            </div>
          )}
          <Link
            href="/marketplace/search"
            className="flex items-center justify-between px-3 py-2 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white font-semibold"
          >
            <span>Browse Marketplace</span>
            <ExternalLink size={13} />
          </Link>
          <Link
            href="/marketplace"
            className="flex items-center justify-between px-3 py-2 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white font-semibold"
          >
            <span>Exit Dashboard</span>
            <ArrowRight size={13} />
          </Link>
          <button
            type="button"
            onClick={() => performClientLogout("/marketplace")}
            className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-rose-300 hover:bg-rose-950/50 hover:text-rose-200 font-bold cursor-pointer"
          >
            <LogOut size={14} />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col md:pl-64">
        {/* Clean Single Top Bar */}
        <header className="bg-white border-b border-gray-200 px-4 sm:px-8 py-3.5 flex flex-wrap items-center justify-between gap-3 sticky top-0 z-20">
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-black text-slate-900 truncate">
              {navItems.find((n) => n.id === activeTab)?.label || "Property Owner Dashboard"}
            </h1>
            <p className="text-[11px] text-slate-500 truncate">
              {ownerUser ? `Account: ${ownerUser.email}` : "Property Marketplace · Standalone Owner Console"}
            </p>
          </div>

          <div className="flex items-center gap-2 relative">
            {/* Owner 1-Day-Before Visit Reminder Bell */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  const next = !bellOpen;
                  setBellOpen(next);
                  if (next) loadOwnerAlerts();
                }}
                title="Upcoming Visit Reminders"
                className="relative p-2 rounded-xl border border-gray-200 bg-white hover:bg-slate-50 text-slate-700 cursor-pointer"
              >
                <Bell size={15} />
                {ownerAlerts.length > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-rose-600 text-white text-[9px] font-black flex items-center justify-center">
                    {ownerAlerts.length > 9 ? "9+" : ownerAlerts.length}
                  </span>
                )}
              </button>
              {bellOpen && (
                <div className="absolute right-0 mt-2 w-80 bg-white rounded-2xl border border-gray-200 shadow-2xl z-40 overflow-hidden">
                  <div className="px-4 py-2.5 bg-slate-50 border-b border-gray-100 flex items-center justify-between">
                    <span className="text-xs font-black text-slate-900">Visit Reminders</span>
                    <button onClick={() => setBellOpen(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                      <X size={14} />
                    </button>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-gray-100">
                    {ownerAlerts.length === 0 ? (
                      <div className="p-5 text-center text-xs text-slate-400">No visits scheduled for today or tomorrow.</div>
                    ) : (
                      ownerAlerts.map((a) => (
                        <button
                          key={a.id}
                          type="button"
                          onClick={() => {
                            setBellOpen(false);
                            setActiveTab("visits");
                          }}
                          className="w-full text-left px-4 py-3 hover:bg-teal-50/50 transition cursor-pointer"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase ${a.tag === "VISIT TODAY" ? "bg-rose-100 text-rose-700" : "bg-amber-100 text-amber-800"}`}>
                              {a.tag}
                            </span>
                            <span className="text-[10px] text-slate-400">{a.time}</span>
                          </div>
                          <p className="text-xs font-bold text-slate-900 mt-1">{a.title}</p>
                          <p className="text-[11px] text-slate-500 mt-0.5">{a.message}</p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={loadData}
              className="px-3 py-1.5 rounded-xl border border-gray-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            <Link
              href="/marketplace/list-space"
              className="px-4 py-2 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white text-xs font-bold flex items-center gap-1.5 shadow-sm transition"
            >
              <Plus size={14} />
              <span>List New Property</span>
            </Link>
          </div>
        </header>

        {/* Mobile Tab Strip */}
        <div className="md:hidden flex overflow-x-auto gap-1.5 px-4 py-2 bg-white border-b border-gray-200 text-xs font-bold">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 shrink-0 cursor-pointer ${
                  isActive ? "bg-[#0F8B7D] text-white" : "bg-slate-100 text-slate-700"
                }`}
              >
                <Icon size={13} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-8 py-6 space-y-6">
        {/* Moderation Alert Banners for Operator */}
        {listings.some((l) => l.status === "changes_requested") && (
          <div className="bg-rose-500/10 border border-rose-500/30 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-in fade-in">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                <AlertTriangle size={20} />
              </div>
              <div>
                <h4 className="text-sm font-black text-rose-950">Action Required: Document Revisions Requested</h4>
                <p className="text-xs text-rose-800 mt-0.5">
                  OfficeX Admin has requested legal compliance documents, Fire NOC, or updated photos for your listing. Please update and resubmit.
                </p>
              </div>
            </div>
            <button
              onClick={() => {
                const target = listings.find((l) => l.status === "changes_requested");
                if (target) {
                  setResubmittingListing(target);
                  setResubmitPhotos(target.images || []);
                  setResubmitRemarks("");
                }
              }}
              className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shrink-0 shadow-xs cursor-pointer flex items-center justify-center gap-1.5 transition"
            >
              <UploadCloud size={14} />
              <span>Update Documents &amp; Resubmit</span>
            </button>
          </div>
        )}

        {listings.some((l) => l.status === "pending_review" || l.status === "pending" || l.status === "resubmitted") && (
          <div className="bg-amber-500/10 border border-amber-500/20 rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-900">
            <div className="flex items-center gap-2.5">
              <Clock size={16} className="text-amber-600 shrink-0" />
              <span>
                <b>Verification In Queue:</b> Spaces marked "Pending Verification" are undergoing compliance and photo review. Public discovery will activate automatically upon Admin approval.
              </span>
            </div>
            <span className="text-[11px] font-bold text-amber-800 bg-amber-100/80 border border-amber-200/80 px-2.5 py-0.5 rounded-full self-start sm:self-auto shrink-0">
              Admin Review: 2-4 Business Hours
            </span>
          </div>
        )}

        {/* KPI Bento Grid (shown on Overview only so sub-tabs sit cleanly at the top) */}
        {activeTab === "overview" && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white rounded-2xl border border-gray-200 p-4 shadow-2xs">
            <div className="flex items-center justify-between text-slate-500 mb-2">
              <span className="text-xs font-bold">Active Public Listings</span>
              <div className="w-7 h-7 rounded-lg bg-teal-50 text-[#0F8B7D] flex items-center justify-center">
                <Building2 size={15} />
              </div>
            </div>
            <p className="text-2xl font-black text-slate-900">
              {listings.filter((l) => l.status === "active").length}
            </p>
            <span className="text-[11px] text-emerald-600 font-bold flex items-center gap-1 mt-1">
              <TrendingUp size={12} /> Live on Marketplace
            </span>
          </div>

          <div className="bg-white rounded-2xl border border-gray-200 p-4 shadow-2xs">
            <div className="flex items-center justify-between text-slate-500 mb-2">
              <span className="text-xs font-bold">Under Admin Audit</span>
              <div className="w-7 h-7 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
                <Clock size={15} />
              </div>
            </div>
            <p className="text-2xl font-black text-slate-900">
              {listings.filter((l) => l.status === "pending_review" || l.status === "pending" || l.status === "resubmitted").length}
            </p>
            <span className="text-[11px] text-amber-700 font-medium">Pending verification</span>
          </div>

          <div className="bg-white rounded-2xl border border-gray-200 p-4 shadow-2xs">
            <div className="flex items-center justify-between text-slate-500 mb-2">
              <span className="text-xs font-bold">Revisions Requested</span>
              <div className="w-7 h-7 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center">
                <AlertTriangle size={15} />
              </div>
            </div>
            <p className="text-2xl font-black text-slate-900">
              {listings.filter((l) => l.status === "changes_requested").length}
            </p>
            <span className="text-[11px] text-rose-600 font-bold">Action required</span>
          </div>

          <div className="bg-white rounded-2xl border border-gray-200 p-4 shadow-2xs">
            <div className="flex items-center justify-between text-slate-500 mb-2">
              <span className="text-xs font-bold">Inbound Seeker Leads</span>
              <div className="w-7 h-7 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
                <Users size={15} />
              </div>
            </div>
            <p className="text-2xl font-black text-slate-900">{enquiries.length}</p>
            <span className="text-[11px] text-slate-500 font-medium">Corporate inquiries</span>
          </div>
        </div>
        )}

        {authRequired && (
          <div className="bg-amber-50 border border-amber-200 rounded-2xl p-6 text-center space-y-2">
            <h3 className="text-sm font-bold text-amber-900">Sign in to manage your Marketplace Partner portfolio</h3>
            <p className="text-xs text-amber-800">Host listings, seeker leads, scheduled tours, and Day Pass payouts are strictly scoped to your authenticated account.</p>
            <Link
              href="/login?redirect=/marketplace/dashboard"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-900 text-white text-xs font-bold"
            >
              Sign In to Property Owner Portal <ArrowRight size={13} />
            </Link>
          </div>
        )}

        {/* Overview Tab */}
        {activeTab === "overview" && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="lg:col-span-2 bg-white rounded-2xl border border-gray-200 p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-black text-slate-900">Quick Actions</h2>
                    <p className="text-xs text-slate-500">Manage your properties, enquiries, visits, LOIs, and leases in one place.</p>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <Link
                    href="/marketplace/list-space"
                    className="p-4 rounded-xl border border-teal-200 bg-teal-50/60 hover:bg-teal-100/60 transition space-y-1"
                  >
                    <Plus size={18} className="text-[#0F8B7D]" />
                    <p className="font-bold text-slate-900">List a Property</p>
                    <p className="text-[11px] text-slate-600">Submit specs, pricing &amp; proof for Admin review</p>
                  </Link>
                  <button
                    type="button"
                    onClick={() => setActiveTab("enquiries")}
                    className="p-4 rounded-xl border border-gray-200 hover:bg-slate-50 text-left transition space-y-1 cursor-pointer"
                  >
                    <Users size={18} className="text-blue-600" />
                    <p className="font-bold text-slate-900">Review Leads ({enquiries.length})</p>
                    <p className="text-[11px] text-slate-600">Direct (0% fee) &amp; broker enquiries</p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab("lois")}
                    className="p-4 rounded-xl border border-gray-200 hover:bg-slate-50 text-left transition space-y-1 cursor-pointer"
                  >
                    <FileText size={18} className="text-indigo-600" />
                    <p className="font-bold text-slate-900">LOIs &amp; Leases ({loiLeaseDeals.length})</p>
                    <p className="text-[11px] text-slate-600">Issue LOIs &amp; finalize leases</p>
                  </button>
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-gray-200 p-6 space-y-3 text-xs">
                <h2 className="text-sm font-black text-slate-900">Portfolio Summary</h2>
                <div className="flex justify-between py-1.5 border-b border-gray-100">
                  <span className="text-slate-500">Live Properties</span>
                  <span className="font-bold text-emerald-700">{activeCount}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-gray-100">
                  <span className="text-slate-500">Pending Admin Review</span>
                  <span className="font-bold text-amber-700">{pendingCount}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-gray-100">
                  <span className="text-slate-500">Revisions Needed</span>
                  <span className="font-bold text-rose-700">{revisionsCount}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-gray-100">
                  <span className="text-slate-500">Active Site Visits</span>
                  <span className="font-bold text-slate-900">
                    {visits.filter((v) => ["requested", "scheduled", "confirmed"].includes(String(v.status || "").toLowerCase())).length}
                  </span>
                </div>
                <div className="flex justify-between py-1.5">
                  <span className="text-slate-500">Est. Broker Commission</span>
                  <span className="font-bold text-indigo-700">₹{Math.round(totalBrokerageOwed).toLocaleString("en-IN")}</span>
                </div>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-gray-200 p-5 text-xs">
              <h2 className="text-sm font-black text-slate-900 mb-3">How Office Leasing Works (4 Steps)</h2>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                {[
                  { n: "1", title: "Lead / Visit Request", desc: "Direct (0% fee) or broker-assisted enquiry lands in your dashboard." },
                  { n: "2", title: "Confirm & Tour", desc: "Confirm the slot in Site Visits, host the tour, then Log Feedback & Complete." },
                  { n: "3", title: "Issue LOI", desc: "Open LOIs & Leases → set rent, deposit, lock-in & term for seeker review." },
                  { n: "4", title: "Finalize Lease", desc: "Once seeker accepts LOI, click Finalize Lease to mark Closed Won." },
                ].map((s) => (
                  <div key={s.n} className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                    <span className="inline-flex w-5 h-5 rounded-full bg-[#0F8B7D] text-white text-[10px] font-black items-center justify-center">
                      {s.n}
                    </span>
                    <p className="font-bold text-slate-900">{s.title}</p>
                    <p className="text-[11px] text-slate-500">{s.desc}</p>
                  </div>
                ))}
              </div>
            </div>

            {listings.length === 0 && !loading && (
              <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-10 text-center space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-teal-50 text-[#0F8B7D] flex items-center justify-center mx-auto">
                  <Building2 size={24} />
                </div>
                <h3 className="text-base font-black text-slate-900">No properties listed under your account yet</h3>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  {ownerUser
                    ? `Signed in as ${ownerUser.email}. Submit your first commercial property and it will appear here right away as Pending Admin Verification.`
                    : "Submit your first commercial property to start receiving direct corporate enquiries and site visits."}
                </p>
                <Link
                  href="/marketplace/list-space"
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white text-xs font-bold shadow-sm"
                >
                  <Plus size={14} /> List Your First Property
                </Link>
              </div>
            )}
          </div>
        )}

        {/* Tab 1: My Listings */}
        {activeTab === "listings" && (
          <div className="space-y-4">
            {listings.length === 0 && !loading ? (
              <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-12 text-center space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-teal-50 text-[#0F8B7D] flex items-center justify-center mx-auto">
                  <Building2 size={24} />
                </div>
                <h3 className="text-base font-black text-slate-900">You haven&apos;t listed any property yet</h3>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  {ownerUser ? `Account: ${ownerUser.email}. ` : ""}Once submitted, your listing appears here as <b>Pending Admin Verification</b> until approved for public search.
                </p>
                <Link
                  href="/marketplace/list-space"
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white text-xs font-bold shadow-sm"
                >
                  <Plus size={14} /> List Your First Property
                </Link>
              </div>
            ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {listings.map((item) => {
                const mod = item.pricingPlans?.moderation;
                const batchVer = Number(mod?.batchVersion) || 1;
                const isPending = item.status === "pending_review" || item.status === "pending";
                const isResubmitted = item.status === "resubmitted";
                const isChangesReq = item.status === "changes_requested";
                const isActive = item.status === "active";

                return (
                  <div
                    key={item.id}
                    className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-2xs hover:shadow-md transition flex flex-col justify-between"
                  >
                    <div>
                      {/* Image Header with dynamic badges */}
                      <div className="h-44 relative bg-slate-900">
                        <img
                          src={item.featuredImage || (item.images && item.images[0]) || "/images/workspace_managed_suite.jpg"}
                          alt={item.name}
                          className="w-full h-full object-cover"
                          onError={(e) => { e.currentTarget.src = "/images/showcase_commercial_warmshell.jpg"; }}
                        />
                        <div className="absolute top-3 left-3 flex flex-wrap gap-1.5 items-center">
                          {isActive && (
                            <button
                              type="button"
                              onClick={() => toggleListingStatus(item)}
                              disabled={updatingId === (item.id || item.slug)}
                              className="px-2.5 py-0.5 rounded-md text-[10px] font-bold shadow-xs transition flex items-center gap-1 cursor-pointer bg-emerald-600 hover:bg-emerald-700 text-white"
                              title="Click to toggle status"
                            >
                              <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                              <span>LIVE (ACTIVE)</span>
                            </button>
                          )}

                          {isPending && (
                            <span className="px-2.5 py-0.5 rounded-md text-[10px] font-bold shadow-xs bg-amber-500 text-white flex items-center gap-1">
                              <Clock size={11} />
                              <span>PENDING AUDIT (Batch v{batchVer})</span>
                            </span>
                          )}

                          {isResubmitted && (
                            <span className="px-2.5 py-0.5 rounded-md text-[10px] font-bold shadow-xs bg-blue-600 text-white flex items-center gap-1">
                              <RefreshCw size={11} className="animate-spin" />
                              <span>RESUBMITTED (Batch v{batchVer})</span>
                            </span>
                          )}

                          {isChangesReq && (
                            <span className="px-2.5 py-0.5 rounded-md text-[10px] font-bold shadow-xs bg-rose-600 text-white flex items-center gap-1">
                              <AlertTriangle size={11} />
                              <span>REVISION REQUIRED</span>
                            </span>
                          )}

                          <span className="px-2 py-0.5 rounded-md bg-black/60 text-white text-[10px] font-bold backdrop-blur-md capitalize">
                            {item.vertical?.replace("_", " ") || "Coworking"}
                          </span>
                        </div>

                        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent pointer-events-none" />
                        <div className="absolute bottom-3 left-3 right-3 text-white">
                          <h4 className="text-sm font-black truncate">{item.name}</h4>
                          <p className="text-[11px] text-gray-200 flex items-center gap-1 mt-0.5">
                            <MapPin size={11} className="text-teal-400 shrink-0" /> {item.locality || item.city}, {item.city}
                          </p>
                        </div>
                      </div>

                      {/* Card Content based on Status */}
                      {/* CASE A: PENDING / RESUBMITTED (Hide active stats, show verification queue) */}
                      {(isPending || isResubmitted) && (
                        <div className="p-4 space-y-3 text-xs">
                          <div className={`p-3 rounded-xl border ${isResubmitted ? "bg-blue-50/70 border-blue-200" : "bg-amber-50/70 border-amber-200"}`}>
                            <div className="flex items-center gap-1.5 font-bold mb-1">
                              {isResubmitted ? (
                                <>
                                  <RefreshCw size={13} className="text-blue-600 animate-spin" />
                                  <span className="text-blue-900 font-extrabold">Batch v{batchVer} In Re-Audit</span>
                                </>
                              ) : (
                                <>
                                  <Clock size={13} className="text-amber-600" />
                                  <span className="text-amber-900 font-extrabold">Admin Approval Pending</span>
                                </>
                              )}
                            </div>
                            <p className={`text-[11px] leading-relaxed ${isResubmitted ? "text-blue-800" : "text-amber-800"}`}>
                              {isResubmitted
                                ? "Your updated documents & replacement photos have been received by the Admin Console. Live marketplace search will activate upon approval."
                                : "Space submitted for quality check. Public discovery & bookings remain held until Admin verifies fire compliance, specifications, and media."}
                            </p>
                          </div>

                          <div className="flex justify-between text-slate-500 pt-1">
                            <span>Target Rate:</span>
                            <span className="font-bold text-slate-800">
                              {item.startingPrice && Number(item.startingPrice) > 0 ? (
                                <>
                                  ₹{Number(item.startingPrice).toLocaleString("en-IN")}
                                  {item.startingPriceUnit === "per_sqft_month" || ["commercial", "full_building", "retail", "warehouse"].includes(String(item.vertical || "").toLowerCase())
                                    ? " / sq.ft. / mo"
                                    : item.startingPriceUnit === "per_day" || item.vertical === "day_pass"
                                    ? " / day"
                                    : item.startingPriceUnit === "per_hour" || item.vertical === "meeting_room"
                                    ? " / hr"
                                    : item.startingPriceUnit === "per_seat_month" || ["coworking", "managed_office"].includes(String(item.vertical || "").toLowerCase())
                                    ? " / seat / mo"
                                    : " / mo"}
                                </>
                              ) : (
                                "On Request"
                              )}
                            </span>
                          </div>
                          <div className="flex justify-between text-slate-500">
                            <span>Capacity:</span>
                            <span className="font-bold text-slate-800">{item.totalSeats ? `${item.totalSeats} Workstations` : "Flexible"}</span>
                          </div>
                          <div className="flex justify-between text-slate-500">
                            <span>Compliance Status:</span>
                            <span className="font-bold text-amber-600">Under Admin Verification</span>
                          </div>
                        </div>
                      )}

                      {/* CASE B: CHANGES REQUESTED (Show Admin remarks & requested docs with direct resubmit CTA) */}
                      {isChangesReq && (
                        <div className="p-4 space-y-3 text-xs">
                          <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl space-y-2.5">
                            <div className="flex items-center justify-between text-rose-900 font-black">
                              <span className="flex items-center gap-1.5">
                                <AlertTriangle size={14} className="text-rose-600" />
                                <span>Admin Revert Remarks:</span>
                              </span>
                              <span className="text-[10px] bg-rose-200 text-rose-900 px-2 py-0.5 rounded-full font-bold">
                                Action Needed
                              </span>
                            </div>

                            <p className="text-xs text-rose-800 bg-white p-2.5 rounded-lg border border-rose-100 font-medium italic">
                              "{mod?.adminRemarks || "Please upload Fire Safety NOC, layout blueprints, or updated photos."}"
                            </p>

                            {Array.isArray(mod?.requestedDocs) && mod.requestedDocs.length > 0 && (
                              <div>
                                <span className="text-[10px] font-bold text-rose-700 uppercase block mb-1">
                                  Requested Documents:
                                </span>
                                <div className="flex flex-wrap gap-1">
                                  {mod.requestedDocs.map((d: string, di: number) => (
                                    <span key={di} className="px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 text-[10px] font-bold border border-rose-200">
                                      • {d}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            )}

                            <button
                              onClick={() => {
                                setResubmittingListing(item);
                                setResubmitPhotos(item.images || []);
                                setResubmitRemarks("");
                              }}
                              className="w-full mt-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-xs transition flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <UploadCloud size={14} />
                              <span>Update Documents &amp; Resubmit Batch</span>
                            </button>
                          </div>
                        </div>
                      )}

                      {/* CASE C: ACTIVE LISTING (Show live metrics and normal dashboard stats) */}
                      {isActive && (
                        <div className="p-4 space-y-2.5 text-xs">
                          <div className="flex justify-between items-center text-slate-600 border-b border-gray-100 pb-2">
                            <span>Starting Price</span>
                            <span className="font-extrabold text-[#0F8B7D] text-sm">
                              {item.startingPrice
                                ? `₹${Math.round(Number(item.startingPrice)).toLocaleString("en-IN")}${
                                    item.startingPriceUnit === "per_sqft_month" || item.vertical === "commercial"
                                      ? "/sq.ft./mo"
                                      : item.startingPriceUnit === "per_day" || item.vertical === "day_pass"
                                      ? "/day"
                                      : item.startingPriceUnit === "per_hour" || item.vertical === "meeting_room"
                                      ? "/hr"
                                      : item.startingPriceUnit === "per_month" && item.vertical === "virtual_office"
                                      ? "/mo"
                                      : "/seat/mo"
                                  }`
                                : "On Request"}
                            </span>
                          </div>
                          <div className="flex justify-between items-center text-slate-500">
                            <span>Broker Policy:</span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                item.pricingPlans?.allowBrokers === false
                                  ? "bg-slate-100 text-slate-700 border border-slate-200"
                                  : "bg-teal-50 text-[#0F8B7D] border border-teal-200"
                              }`}
                            >
                              {item.pricingPlans?.allowBrokers === false ? "Direct Only (0% Fee)" : "Brokers Welcome"}
                            </span>
                          </div>
                          <div className="flex justify-between text-slate-500">
                            <span>Capacity:</span>
                            <span className="font-bold text-slate-800">{item.totalSeats ? `${item.totalSeats} Workstations` : "Flexible"}</span>
                          </div>
                          <div className="flex justify-between text-slate-500">
                            <span>Photos:</span>
                            <span className="font-bold text-slate-800">{item.images?.length || 1} Images</span>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Card Footer based on status */}
                    <div className="p-3 bg-slate-50 border-t border-gray-100 flex items-center justify-between">
                      {isActive ? (
                        <>
                          <span className="text-[10px] font-bold text-slate-500">
                            {Number(item.avgRating || 0) > 0 ? `Rating: ${item.avgRating} ★` : "New Listing"}
                          </span>
                          <div className="flex items-center gap-2.5">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingListing(item);
                                setEditForm({
                                  name: item.name || "",
                                  startingPrice: String(item.startingPrice || ""),
                                  totalAreaSqft: String(item.totalAreaSqft || ""),
                                  totalSeats: String(item.totalSeats || ""),
                                  furnishingStatus: item.furnishingStatus || "Warm Shell",
                                  description: item.description || "",
                                  allowBrokers: item.pricingPlans?.allowBrokers !== false,
                                  images: Array.isArray(item.images) ? [...item.images] : (item.featuredImage ? [item.featuredImage] : []),
                                });
                              }}
                              className="inline-flex items-center gap-1 text-xs font-bold text-slate-600 hover:text-slate-900 hover:underline cursor-pointer"
                            >
                              <Pencil size={12} /> Edit
                            </button>
                            <Link
                              href={`/marketplace/${item.slug || item.id}`}
                              className="inline-flex items-center gap-1 text-xs font-bold text-[#0F8B7D] hover:underline"
                            >
                              View Live <ArrowUpRight size={13} />
                            </Link>
                          </div>
                        </>
                      ) : isChangesReq ? (
                        <>
                          <span className="text-[10px] font-bold text-rose-700 flex items-center gap-1">
                            <Mail size={12} /> Notice sent to email
                          </span>
                          <button
                            onClick={() => {
                              setResubmittingListing(item);
                              setResubmitPhotos(item.images || []);
                              setResubmitRemarks("");
                            }}
                            className="text-xs font-bold text-rose-700 hover:underline cursor-pointer"
                          >
                            Resubmit Batch v{batchVer + 1} →
                          </button>
                        </>
                      ) : (
                        <>
                          <span className="text-[10px] font-bold text-amber-700 flex items-center gap-1">
                            <ShieldCheck size={12} className="text-amber-500" /> Awaiting Clearance
                          </span>
                          <div className="flex items-center gap-2.5">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingListing(item);
                                setEditForm({
                                  name: item.name || "",
                                  startingPrice: String(item.startingPrice || ""),
                                  totalAreaSqft: String(item.totalAreaSqft || ""),
                                  totalSeats: String(item.totalSeats || ""),
                                  furnishingStatus: item.furnishingStatus || "Warm Shell",
                                  description: item.description || "",
                                  allowBrokers: item.pricingPlans?.allowBrokers !== false,
                                  images: Array.isArray(item.images) ? [...item.images] : (item.featuredImage ? [item.featuredImage] : []),
                                });
                              }}
                              className="inline-flex items-center gap-1 text-xs font-bold text-[#0F8B7D] hover:underline cursor-pointer"
                            >
                              <Pencil size={12} /> Edit
                            </button>
                            <button
                              onClick={() => setPreviewListing(item)}
                              className="inline-flex items-center gap-1 text-xs font-bold text-slate-600 hover:text-slate-900 hover:underline cursor-pointer"
                            >
                              <span>Preview</span>
                              <Eye size={12} />
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            )}
          </div>
        )}

        {/* Tab 2: Inbound Inquiries */}
        {activeTab === "enquiries" && (
          <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-2xs">
            <div className="p-4 border-b border-gray-100 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Inbound Seeker Inquiries &amp; Leads</h3>
              <span className="text-xs text-slate-500">{enquiries.length} Inquiries Logged</span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[10px] uppercase font-bold text-slate-400 border-b border-gray-200">
                  <tr>
                    <th className="p-3.5 pl-5">Seeker / Company</th>
                    <th className="p-3.5">Center Listing</th>
                    <th className="p-3.5">Requirement</th>
                    <th className="p-3.5">Move-in</th>
                    <th className="p-3.5">Status</th>
                    <th className="p-3.5 pr-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {enquiries.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-8 text-center text-slate-500">
                        No corporate inquiries logged yet for your active listings.
                      </td>
                    </tr>
                  ) : enquiries.map((lead: any) => {
                    const staleDays = daysSince(lead.updatedAt || lead.createdAt);
                    const isStale = ["new", "contacted", "visit_scheduled"].includes(String(lead.status || "new").toLowerCase()) && staleDays >= 7;
                    return (
                    <tr key={lead.id} className="hover:bg-slate-50/60 transition">
                      <td className="p-3.5 pl-5">
                        <p className="font-bold text-slate-900">{lead.companyName || lead.seekerName}</p>
                        <p className="text-[11px] text-slate-500">{lead.seekerName} · {lead.seekerPhone}</p>
                        {lead.brokerEmail ? (
                          <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 text-[9px] font-bold">
                            Broker: {lead.brokerName || lead.brokerEmail}
                          </span>
                        ) : (
                          <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-teal-50 text-[#0F8B7D] text-[9px] font-bold">
                            Direct (0% Fee)
                          </span>
                        )}
                        {isStale && (
                          <span className="inline-block ml-1 mt-0.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[9px] font-black uppercase">
                            Stale · {staleDays}d
                          </span>
                        )}
                      </td>
                      <td className="p-3.5 font-semibold text-slate-800">{lead.listingName || "Commercial Space"}</td>
                      <td className="p-3.5">
                        <span className="font-bold text-slate-900">
                          {lead.seatsRequired ? `${lead.seatsRequired} Seats` : "Area / Custom Req."}
                        </span>
                        {lead.notes && (
                          <p className="text-[11px] text-slate-500 mt-0.5 max-w-[220px]">{lead.notes}</p>
                        )}
                      </td>
                      <td className="p-3.5 text-slate-600">{lead.moveInDate || "Immediate"}</td>
                      <td className="p-3.5">
                        <select
                          value={lead.status || "new"}
                          disabled={updatingId === lead.id}
                          onChange={(e) => patchCrmRecord("enquiry", lead.id, e.target.value)}
                          className="px-2 py-1 rounded-lg border border-gray-200 bg-teal-50 text-[#0F8B7D] font-bold text-[11px] uppercase"
                        >
                          <option value="new">NEW</option>
                          <option value="contacted">CONTACTED</option>
                          <option value="visit_scheduled">VISIT SCHEDULED</option>
                          <option value="visit_completed">VISIT COMPLETED</option>
                          <option value="converted">CONVERTED</option>
                          <option value="archived">ARCHIVED</option>
                        </select>
                      </td>
                      <td className="p-3.5 pr-5 text-right space-x-2">
                        <a
                          href={`tel:${lead.seekerPhone}`}
                          className="px-2.5 py-1 rounded-lg border border-gray-200 text-slate-700 hover:bg-white text-[11px] font-bold inline-flex items-center gap-1"
                        >
                          <Phone size={11} /> Call
                        </a>
                        <a
                          href={`mailto:${lead.seekerEmail}`}
                          className="px-2.5 py-1 rounded-lg bg-[#0F8B7D] text-white hover:bg-[#0D7A6E] text-[11px] font-bold inline-flex items-center gap-1"
                        >
                          <Mail size={11} /> Reply
                        </a>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Tab 3: Site Visits (Monthly Calendar Grid + List Toggle + 1-Day-Before Reminder Banner) */}
        {activeTab === "visits" && (() => {
          const nowIstMs = Date.now() + 330 * 60 * 1000;
          const todayIst = new Date(nowIstMs).toISOString().split("T")[0];
          const tomorrowIst = new Date(nowIstMs + 86400000).toISOString().split("T")[0];

          const pendingVisits = visits.filter((v: any) =>
            ["requested", "scheduled"].includes(String(v.status || "").toLowerCase())
          );
          const calendarVisits = visits.filter(
            (v: any) => !["requested", "scheduled"].includes(String(v.status || "").toLowerCase())
          );
          const activeVisitsList = visitViewMode === "list" ? pendingVisits : calendarVisits;

          const groupedByDate = activeVisitsList.reduce((acc: Record<string, any[]>, v: any) => {
            const key = String(v.scheduledDate || v.visitDate || "TBD");
            if (!acc[key]) acc[key] = [];
            acc[key].push(v);
            return acc;
          }, {});
          const sortedDates = Object.keys(groupedByDate).sort();
          const upcomingSoon = calendarVisits.filter((v: any) =>
            [todayIst, tomorrowIst].includes(String(v.scheduledDate || "")) &&
            String(v.status || "").toLowerCase() === "confirmed"
          );

          const yr = calMonth.getFullYear();
          const mo = calMonth.getMonth();
          const firstDayIdx = (new Date(yr, mo, 1).getDay() + 6) % 7; // Mon=0..Sun=6
          const daysInMonth = new Date(yr, mo + 1, 0).getDate();
          const monthLabel = calMonth.toLocaleDateString("en-IN", { month: "long", year: "numeric" });
          const calCells: Array<{ day: number | null; iso: string }> = [];
          for (let i = 0; i < firstDayIdx; i++) calCells.push({ day: null, iso: "" });
          for (let d = 1; d <= daysInMonth; d++) {
            const iso = `${yr}-${String(mo + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
            calCells.push({ day: d, iso });
          }

          const visibleDates =
            visitViewMode === "calendar" && selectedCalDate
              ? sortedDates.filter((dt) => dt === selectedCalDate)
              : sortedDates;

          return (
            <div className="bg-white rounded-2xl border border-gray-200 p-6 shadow-2xs space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 pb-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Site Visits — Requests &amp; Calendar</h3>
                  <p className="text-xs text-slate-500">
                    Approve new requests in <b>Visit Requests</b>; confirmed tours appear in your <b>Calendar</b> with automatic 1-day-before alerts.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <div className="flex rounded-xl border border-gray-200 bg-slate-50 p-0.5 text-[11px] font-bold">
                    <button
                      type="button"
                      onClick={() => { setVisitViewMode("list"); setSelectedCalDate(""); }}
                      className={`px-3 py-1.5 rounded-lg cursor-pointer flex items-center gap-1.5 ${visitViewMode === "list" ? "bg-[#0F8B7D] text-white" : "text-slate-600"}`}
                    >
                      <span>Visit Requests</span>
                      <span className={`px-1.5 py-0.5 rounded-full text-[9px] font-black ${visitViewMode === "list" ? "bg-white/20 text-white" : "bg-amber-100 text-amber-800"}`}>
                        {pendingVisits.length}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setVisitViewMode("calendar")}
                      className={`px-3 py-1.5 rounded-lg cursor-pointer flex items-center gap-1.5 ${visitViewMode === "calendar" ? "bg-[#0F8B7D] text-white" : "text-slate-600"}`}
                    >
                      <span>Calendar</span>
                      <span className={`px-1.5 py-0.5 rounded-full text-[9px] font-black ${visitViewMode === "calendar" ? "bg-white/20 text-white" : "bg-emerald-100 text-emerald-800"}`}>
                        {calendarVisits.length}
                      </span>
                    </button>
                  </div>
                </div>
              </div>

              {upcomingSoon.length > 0 && (
                <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
                  <div className="flex items-center gap-2">
                    <Bell size={15} className="text-amber-600 shrink-0" />
                    <span>
                      <b>Reminder:</b> You have <b>{upcomingSoon.length}</b> site visit{upcomingSoon.length > 1 ? "s" : ""} scheduled for <b>Today / Tomorrow</b>.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedCalDate(String(upcomingSoon[0].scheduledDate))}
                    className="px-2.5 py-1 rounded-lg bg-amber-200/70 hover:bg-amber-200 font-bold text-[11px] cursor-pointer"
                  >
                    View Next Visit
                  </button>
                </div>
              )}

              {visitViewMode === "calendar" ? (
                <div className="grid grid-cols-1 lg:grid-cols-[330px_1fr] gap-5 items-start">
                  {/* Compact Mini-Calendar (fits completely above the fold) */}
                  <div className="bg-slate-50/70 border border-slate-200 rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-black text-slate-900">{monthLabel}</span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            const now = new Date();
                            setCalMonth(new Date(now.getFullYear(), now.getMonth(), 1));
                            setSelectedCalDate(todayIst);
                          }}
                          className="px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-[10px] font-bold text-slate-700 cursor-pointer"
                        >
                          Today
                        </button>
                        <button
                          type="button"
                          onClick={() => setCalMonth(new Date(yr, mo - 1, 1))}
                          className="p-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 cursor-pointer"
                          title="Previous Month"
                        >
                          <ChevronLeft size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setCalMonth(new Date(yr, mo + 1, 1))}
                          className="p-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 cursor-pointer"
                          title="Next Month"
                        >
                          <ChevronRight size={14} />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold uppercase text-slate-400">
                      {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => (
                        <div key={`${d}-${i}`} className="py-1">{d}</div>
                      ))}
                    </div>

                    <div className="grid grid-cols-7 gap-1">
                      {calCells.map((cell, idx) => {
                        if (!cell.day) return <div key={`e-${idx}`} className="h-9" />;
                        const dayVisits = groupedByDate[cell.iso] || [];
                        const isToday = cell.iso === todayIst;
                        const isSelected = cell.iso === selectedCalDate;
                        const hasConfirmed = dayVisits.some((dv: any) => String(dv.status).toLowerCase() === "confirmed");
                        const hasCompleted = dayVisits.some((dv: any) => String(dv.status).toLowerCase() === "completed");
                        const dotColor = hasConfirmed
                          ? "bg-emerald-500"
                          : hasCompleted
                          ? "bg-teal-600"
                          : "bg-rose-400";
                        return (
                          <button
                            key={cell.iso}
                            type="button"
                            onClick={() => setSelectedCalDate(isSelected ? "" : cell.iso)}
                            className={`h-9 rounded-xl flex flex-col items-center justify-center relative text-xs font-bold transition cursor-pointer ${
                              isSelected
                                ? "bg-[#0F8B7D] text-white shadow-xs"
                                : dayVisits.length > 0
                                ? "bg-teal-50 text-[#064E46] border border-teal-200 hover:bg-teal-100"
                                : isToday
                                ? "bg-white border-2 border-[#0F8B7D] text-[#0F8B7D]"
                                : "text-slate-700 hover:bg-white"
                            }`}
                          >
                            <span className="leading-none">{cell.day}</span>
                            {dayVisits.length > 0 && (
                              <span
                                className={`w-1.5 h-1.5 rounded-full mt-0.5 ${isSelected ? "bg-white" : dotColor}`}
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>

                    <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[10px] font-semibold text-slate-500">
                      <div className="flex flex-wrap gap-2.5">
                        <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-500" /> Confirmed</span>
                        <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-teal-600" /> Completed</span>
                        <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-rose-400" /> Cancelled</span>
                      </div>
                      {selectedCalDate && (
                        <button
                          type="button"
                          onClick={() => setSelectedCalDate("")}
                          className="text-[#0F8B7D] font-bold hover:underline cursor-pointer"
                        >
                          All Dates
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Right Side: Live Agenda / Selected Day Schedule */}
                  <div className="space-y-3 min-w-0">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-black uppercase tracking-wider text-slate-500">
                        {selectedCalDate ? `Schedule for ${selectedCalDate}` : `All Confirmed Visits (${calendarVisits.length})`}
                      </h4>
                      {selectedCalDate && (
                        <button
                          type="button"
                          onClick={() => setSelectedCalDate("")}
                          className="text-[11px] font-bold text-[#0F8B7D] hover:underline cursor-pointer"
                        >
                          Show all
                        </button>
                      )}
                    </div>

                    {calendarVisits.length === 0 ? (
                      <div className="p-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-2xl">
                        No confirmed site visits on the calendar yet. Confirm a request from <b>Visit Requests</b>.
                      </div>
                    ) : visibleDates.length === 0 ? (
                      <div className="p-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-2xl">
                        No visits on <b>{selectedCalDate}</b>.
                      </div>
                    ) : (
                      <div className="space-y-4">
                        {visibleDates.map((dateKey) => (
                          <div key={dateKey} className="space-y-2">
                            <div className="flex items-center gap-2 text-xs font-black text-slate-800">
                              <Calendar size={13} className="text-[#0F8B7D]" />
                              <span>{dateKey}</span>
                              {dateKey === tomorrowIst && groupedByDate[dateKey].some((gv: any) => String(gv.status).toLowerCase() === "confirmed") && (
                                <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[9px] font-black uppercase">Tomorrow</span>
                              )}
                              {dateKey === todayIst && groupedByDate[dateKey].some((gv: any) => String(gv.status).toLowerCase() === "confirmed") && (
                                <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 text-[9px] font-black uppercase">Today</span>
                              )}
                            </div>
                            {groupedByDate[dateKey].map((v: any) => {
                              const st = String(v.status || "confirmed").toLowerCase();
                              const isConfirmed = st === "confirmed";
                              const isReleased = ["completed", "cancelled", "no_show"].includes(st);
                              const completedEarly = st === "completed" && v.scheduledDate && String(v.scheduledDate) > todayIst;
                              return (
                                <div key={v.id} className="p-4 rounded-2xl bg-white border border-slate-200 shadow-2xs space-y-2.5 text-xs">
                                  <div className="flex flex-wrap justify-between items-center gap-2">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="px-2.5 py-0.5 rounded-full bg-slate-900 text-white font-bold text-[10px]">
                                        {v.scheduledTime || "11:00 AM"}
                                      </span>
                                      {isReleased && String(v.scheduledDate || "") >= todayIst && (
                                        <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 font-bold text-[10px]">
                                          Slot Open Again
                                        </span>
                                      )}
                                      {completedEarly && (
                                        <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 font-bold text-[10px]">
                                          Completed Early
                                        </span>
                                      )}
                                    </div>
                                    <span className={`px-2 py-0.5 rounded-full font-bold uppercase text-[10px] border ${
                                      isConfirmed
                                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                        : st === "completed"
                                        ? "bg-teal-50 text-teal-800 border-teal-200"
                                        : "bg-rose-50 text-rose-700 border-rose-200"
                                    }`}>
                                      {st.replace(/_/g, " ")}
                                    </span>
                                  </div>
                                  <div>
                                    <h4 className="font-bold text-slate-900 text-sm">{v.visitorName || "Visitor"}</h4>
                                    <p className="text-slate-600 flex items-center gap-1 mt-0.5">
                                      <MapPin size={12} className="text-[#0F8B7D]" /> {v.hostName || "Workspace Tour"}
                                    </p>
                                    <p className="text-slate-500 text-[11px] mt-0.5">
                                      {v.visitorPhone || "—"} {v.visitorEmail ? `· ${v.visitorEmail}` : ""}
                                      {v.brokerEmail ? ` · Broker: ${v.brokerEmail}` : ""}
                                    </p>
                                  </div>
                                  {(v.rating || v.feedback) && (
                                    <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-700">
                                      {v.rating ? <span className="font-bold text-amber-600 mr-1.5">{"★".repeat(v.rating)} ({v.rating}/5)</span> : null}
                                      {v.feedback ? <span>{v.feedback}</span> : null}
                                    </div>
                                  )}
                                  <div className="flex flex-wrap gap-2 pt-0.5">
                                    {v.status !== "completed" && v.status !== "cancelled" && v.status !== "no_show" && (
                                      <button
                                        type="button"
                                        disabled={updatingId === v.id}
                                        onClick={() => {
                                          setVisitModalItem(v);
                                          setVisitFeedback(v.feedback || "");
                                          setVisitRating(String(v.rating || 5));
                                        }}
                                        className="px-3 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-bold hover:bg-emerald-700 cursor-pointer"
                                      >
                                        Visited / Log Feedback
                                      </button>
                                    )}
                                    {v.status === "confirmed" && (
                                      <button
                                        type="button"
                                        disabled={updatingId === v.id}
                                        onClick={() => patchCrmRecord("visit", v.id, "no_show")}
                                        className="px-3 py-1 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-[11px] font-bold hover:bg-amber-100 cursor-pointer"
                                      >
                                        Did Not Visit
                                      </button>
                                    )}
                                    {v.status !== "cancelled" && v.status !== "completed" && v.status !== "no_show" && (
                                      <button
                                        type="button"
                                        disabled={updatingId === v.id}
                                        onClick={() => patchCrmRecord("visit", v.id, "cancelled")}
                                        className="px-3 py-1 rounded-lg border border-gray-300 text-slate-700 text-[11px] font-bold hover:bg-slate-50 cursor-pointer"
                                      >
                                        Cancel
                                      </button>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ) : activeVisitsList.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
                  No pending site visit requests waiting for approval.
                </div>
              ) : (
                <div className="space-y-5">
                  {visibleDates.map((dateKey) => (
                    <div key={dateKey} className="space-y-2.5">
                      <div className="flex items-center gap-2 text-xs font-black text-slate-800">
                        <Calendar size={14} className="text-[#0F8B7D]" />
                        <span>{dateKey}</span>
                        {dateKey === tomorrowIst && (
                          <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-black uppercase">Tomorrow</span>
                        )}
                        {dateKey === todayIst && (
                          <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 text-[10px] font-black uppercase">Today</span>
                        )}
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-bold">
                          {groupedByDate[dateKey].length} request{groupedByDate[dateKey].length > 1 ? "s" : ""}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {groupedByDate[dateKey].map((v: any) => (
                          <div key={v.id} className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5 text-xs">
                            <div className="flex justify-between items-center gap-2">
                              <span className="px-2 py-0.5 rounded-full bg-slate-900 text-white font-bold text-[10px]">
                                {v.scheduledTime || "11:00 AM"}
                              </span>
                              <span className="px-2 py-0.5 rounded-full font-bold uppercase text-[10px] border bg-amber-50 text-amber-800 border-amber-200">
                                Pending Confirmation
                              </span>
                            </div>
                            <h4 className="font-bold text-slate-900 text-sm">{v.visitorName || "Visitor"}</h4>
                            <p className="text-slate-600 flex items-center gap-1">
                              <MapPin size={12} className="text-[#0F8B7D]" /> {v.hostName || "Workspace Tour"}
                            </p>
                            <p className="text-slate-500 text-[11px]">
                              Contact: {v.visitorPhone || "—"} {v.visitorEmail ? `· ${v.visitorEmail}` : ""}
                            </p>
                            <div className="flex flex-wrap gap-2 pt-1">
                              <button
                                type="button"
                                disabled={updatingId === v.id}
                                onClick={() => patchCrmRecord("visit", v.id, "confirmed")}
                                className="px-3.5 py-1.5 rounded-lg bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white text-[11px] font-bold cursor-pointer"
                              >
                                Confirm Visit
                              </button>
                              <button
                                type="button"
                                disabled={updatingId === v.id}
                                onClick={() => patchCrmRecord("visit", v.id, "cancelled")}
                                className="px-3 py-1.5 rounded-lg border border-gray-300 text-slate-700 text-[11px] font-bold hover:bg-white cursor-pointer"
                              >
                                Decline / Cancel
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })()}

        {/* Tab 4: Standalone Pillar 1 Pipeline (Deal -> LOI -> Lease) */}
        {activeTab === "pipeline" && (
          <div className="grid grid-cols-1 md:grid-cols-5 gap-3 text-xs">
            {[
              { key: "inquiry", label: "1. Leads", matchStages: ["inquiry", "new_lead", "lead"] },
              { key: "visit_scheduled", label: "2. Site Visit", matchStages: ["visit_scheduled", "visit_completed", "site_visit"] },
              { key: "negotiation", label: "3. Deal", matchStages: ["negotiation", "proposal"] },
              { key: "loi_issued", label: "4. LOI", matchStages: ["loi_issued", "loi"] },
              { key: "closed_won", label: "5. Lease", matchStages: ["closed_won", "contract_signed", "won"] },
            ].map((col) => {
              const colDeals = deals.filter((d: any) =>
                col.matchStages.includes(String(d.dealStage || "inquiry").toLowerCase())
              );
              return (
                <div key={col.key} className="bg-slate-100/70 rounded-2xl p-3 space-y-3">
                  <div className="flex justify-between items-center px-1">
                    <span className="font-bold text-slate-700">{col.label}</span>
                    <span className={`w-5 h-5 rounded-full flex items-center justify-center font-bold text-[10px] ${
                      col.key === "closed_won" ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-700"
                    }`}>
                      {colDeals.length}
                    </span>
                  </div>
                  {colDeals.length === 0 ? (
                    <div className="p-3 bg-white/60 rounded-xl border border-dashed border-slate-300 text-slate-400 text-center text-[11px]">
                      No deals here
                    </div>
                  ) : colDeals.map((d: any) => {
                    const loi = d.loiData;
                    const lease = d.leaseData;
                    return (
                      <div key={d.id} className="p-3 bg-white rounded-xl border border-gray-200 shadow-2xs space-y-2">
                        <span className="text-[10px] font-bold text-teal-700 block truncate">
                          {d.listingName || d.notes || "Marketplace Property"}
                        </span>
                        <p className="font-bold text-slate-900">{d.clientName}</p>
                        <p className="text-slate-500 text-[11px]">
                          {d.dealValue ? `₹${Number(d.dealValue).toLocaleString("en-IN")}/yr` : "Value pending"}
                          {d.intentType ? ` · ${String(d.intentType).toUpperCase()}` : ""}
                        </p>
                        {(() => {
                          const age = daysSince(d.updatedAt || d.createdAt);
                          const isNegotiatingSla = ["negotiation", "loi_issued"].includes(String(d.dealStage || "")) && age >= 14;
                          const isLeadStale = ["inquiry", "visit_scheduled"].includes(String(d.dealStage || "")) && age >= 7;
                          return (
                            <div className="flex flex-wrap items-center gap-1 text-[10px]">
                              {d.brokerEmail ? (
                                <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 font-bold border border-indigo-200">
                                  Broker: {d.commissionRate ?? 10}%
                                </span>
                              ) : (
                                <span className="px-1.5 py-0.5 rounded bg-teal-50 text-[#0F8B7D] font-bold">
                                  Direct · 0%
                                </span>
                              )}
                              {isNegotiatingSla && (
                                <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 font-black uppercase">
                                  SLA &gt;14d ({age}d)
                                </span>
                              )}
                              {isLeadStale && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 font-black uppercase">
                                  Stale ({age}d)
                                </span>
                              )}
                            </div>
                          );
                        })()}

                        {loi && (
                          <div className={`px-2 py-1 rounded-lg text-[10px] font-bold border ${
                            loi.status === "accepted"
                              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                              : loi.status === "revision_requested"
                                ? "bg-rose-50 border-rose-200 text-rose-800"
                                : "bg-amber-50 border-amber-200 text-amber-800"
                          }`}>
                            <div>{loi.loiRef} · {loi.status.replace(/_/g, " ").toUpperCase()}</div>
                            {loi.revisionNote && (
                              <div className="font-normal mt-0.5 italic">&ldquo;{loi.revisionNote}&rdquo;</div>
                            )}
                          </div>
                        )}

                        {lease && (
                          <div className="px-2 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-[10px] font-bold">
                            Lease: <span className="font-mono">{lease.leaseRef}</span>
                            <div className="font-normal text-emerald-700">
                              {lease.commencementDate} → {lease.endDate}
                            </div>
                          </div>
                        )}

                        {d.dealStage !== "closed_won" && d.dealStage !== "contract_signed" && (
                          <select
                            value={d.dealStage || "inquiry"}
                            disabled={updatingId === d.id}
                            onChange={(e) => patchCrmRecord("deal", d.id, e.target.value)}
                            className="w-full px-2 py-1 rounded-lg border border-gray-200 text-[11px] font-semibold bg-slate-50"
                          >
                            <option value="inquiry">1. Inbound Lead</option>
                            <option value="visit_scheduled">2. Site Visit Scheduled</option>
                            <option value="visit_completed">2. Site Visit Completed</option>
                            <option value="negotiation">3. Deal Negotiation</option>
                            <option value="loi_issued">4. LOI Issued</option>
                            <option value="closed_lost">Closed Lost</option>
                          </select>
                        )}

                        {d.dealStage !== "closed_won" && d.dealStage !== "contract_signed" ? (
                          <div className="space-y-1.5">
                            <button
                              type="button"
                              onClick={() => openLoiModal(d)}
                              className="w-full py-1.5 rounded-lg bg-[#192A56] hover:bg-[#122044] text-white font-bold text-[11px] cursor-pointer"
                            >
                              {loi ? (loi.status === "revision_requested" ? "Revise & Re-Issue LOI" : "Edit LOI Terms") : "Draft & Issue LOI"}
                            </button>
                            {loi?.status === "accepted" && (
                              <button
                                type="button"
                                disabled={updatingId === d.id}
                                onClick={() => {
                                  setLeaseModalDeal(d);
                                  setOcVerified(false);
                                  setInsuranceVerified(false);
                                  setComplianceNotes("");
                                }}
                                className="w-full py-1.5 rounded-lg bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white font-bold text-[11px] cursor-pointer disabled:opacity-60"
                              >
                                {updatingId === d.id ? "Finalizing..." : "Finalize Marketplace Lease"}
                              </button>
                            )}
                          </div>
                        ) : lease?.rentRollContractCode ? (
                          <span className="block text-center py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold text-[10px]">
                            ✓ Active Lease ({lease.leaseRef})
                          </span>
                        ) : (
                          <span className="block text-center py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold text-[10px]">
                            ✓ Lease Finalized
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        )}

        {/* Tab: LOIs & Leases */}
        {activeTab === "lois" && (
          <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-2xs text-xs">
            <div className="p-4 border-b border-gray-100 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Letters of Intent (LOI) &amp; Finalized Leases</h3>
                <p className="text-[11px] text-slate-500">Issue LOIs, review seeker revisions, verify OC/Insurance, and finalize standalone Marketplace Leases.</p>
              </div>
              <span className="text-xs text-slate-500">{loiLeaseDeals.length} Records</span>
            </div>
            {loiLeaseDeals.length === 0 ? (
              <div className="p-10 text-center text-slate-500">
                No LOIs or finalized leases yet. Advance an enquiry in <b>Deals Pipeline</b> to issue your first LOI.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead className="bg-slate-50 text-[10px] uppercase font-bold text-slate-400 border-b border-gray-200">
                    <tr>
                      <th className="p-3.5 pl-5">Client / Property</th>
                      <th className="p-3.5">LOI Ref &amp; Status</th>
                      <th className="p-3.5">Monthly Rent</th>
                      <th className="p-3.5">Lease Ref &amp; Compliance</th>
                      <th className="p-3.5 pr-5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {loiLeaseDeals.map((d: any) => {
                      const loi = d.loiData;
                      const lease = d.leaseData;
                      return (
                        <tr key={d.id}>
                          <td className="p-3.5 pl-5">
                            <p className="font-bold text-slate-900">{d.clientName}</p>
                            <p className="text-[11px] text-slate-500">{d.listingName || "Marketplace Property"}</p>
                          </td>
                          <td className="p-3.5">
                            {loi ? (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-indigo-50 text-indigo-700 border border-indigo-200">
                                {loi.loiRef} · {String(loi.status).replace(/_/g, " ")}
                              </span>
                            ) : "—"}
                          </td>
                          <td className="p-3.5 font-bold text-slate-900">
                            {loi?.monthlyRent ? `₹${Number(loi.monthlyRent).toLocaleString("en-IN")}/mo` : "—"}
                          </td>
                          <td className="p-3.5">
                            {lease ? (
                              <div className="space-y-0.5">
                                <span className="font-mono font-bold text-emerald-700">{lease.leaseRef}</span>
                                <p className="text-[10px] text-slate-500">
                                  {lease.ocVerified ? "OC ✓" : "OC Pending"} · {lease.insuranceVerified ? "Insurance ✓" : "Ins. Pending"}
                                </p>
                              </div>
                            ) : <span className="text-slate-400">Pending acceptance</span>}
                          </td>
                          <td className="p-3.5 pr-5 text-right">
                            {!lease ? (
                              <div className="inline-flex gap-2">
                                <button
                                  type="button"
                                  onClick={() => openLoiModal(d)}
                                  className="px-3 py-1 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 font-bold text-[11px] cursor-pointer"
                                >
                                  {loi ? "Revise LOI" : "Issue LOI"}
                                </button>
                                {loi?.status === "accepted" && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setLeaseModalDeal(d);
                                      setOcVerified(false);
                                      setInsuranceVerified(false);
                                      setComplianceNotes("");
                                    }}
                                    className="px-3 py-1 rounded-lg bg-[#0F8B7D] text-white font-bold text-[11px] cursor-pointer"
                                  >
                                    Finalize Lease
                                  </button>
                                )}
                              </div>
                            ) : (
                              <span className="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold text-[10px]">
                                ✓ Lease Finalized
                              </span>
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
        )}

        {/* Tab: Brokerage & Fees */}
        {activeTab === "brokerage" && (
          <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-2xs text-xs">
            <div className="p-4 border-b border-gray-100 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Broker Attribution &amp; Commission Ledger</h3>
                <p className="text-[11px] text-slate-500">Direct no-broker enquiries carry 0% brokerage. Broker-attributed deals appear below.</p>
              </div>
              <span className="px-3 py-1 rounded-full bg-indigo-50 text-indigo-800 font-bold text-[11px] border border-indigo-200">
                Total Est. Brokerage: ₹{Math.round(totalBrokerageOwed).toLocaleString("en-IN")}
              </span>
            </div>
            {deals.length === 0 ? (
              <div className="p-10 text-center text-slate-500">
                No deals recorded yet. Direct enquiries will show as <b>0% Brokerage</b>; verified broker leads will list the agreed rate.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead className="bg-slate-50 text-[10px] uppercase font-bold text-slate-400 border-b border-gray-200">
                    <tr>
                      <th className="p-3.5 pl-5">Client / Property</th>
                      <th className="p-3.5">Channel / Broker</th>
                      <th className="p-3.5">Annual Deal Value</th>
                      <th className="p-3.5">Commission Rate</th>
                      <th className="p-3.5">Fee Amount</th>
                      <th className="p-3.5 pr-5">Payout Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {deals.map((d: any) => (
                      <tr key={d.id}>
                        <td className="p-3.5 pl-5">
                          <p className="font-bold text-slate-900">{d.clientName}</p>
                          <p className="text-[11px] text-slate-500">{d.listingName || "Marketplace Property"}</p>
                        </td>
                        <td className="p-3.5">
                          {d.brokerEmail ? (
                            <div>
                              <p className="font-bold text-indigo-700">{d.brokerName || "Verified Broker"}</p>
                              <p className="text-[11px] text-slate-500">{d.brokerEmail}</p>
                            </div>
                          ) : (
                            <span className="px-2 py-0.5 rounded bg-teal-50 text-[#0F8B7D] font-bold text-[10px]">
                              Direct Owner (0% Fee)
                            </span>
                          )}
                        </td>
                        <td className="p-3.5 font-semibold text-slate-800">
                          {d.dealValue ? `₹${Number(d.dealValue).toLocaleString("en-IN")}` : "—"}
                        </td>
                        <td className="p-3.5 font-bold">{Number(d.commissionRate || 0)}%</td>
                        <td className="p-3.5 font-bold text-slate-900">
                          ₹{Math.round(Number(d.commissionAmount || 0)).toLocaleString("en-IN")}
                        </td>
                        <td className="p-3.5 pr-5 uppercase font-bold text-[10px] text-slate-600">
                          {d.brokerEmail ? (d.commissionPayoutStatus || "pending") : "n/a"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Tab 5: Instant Bookings (Day Pass / Meeting Room / Virtual Office) */}
        {activeTab === "bookings" && (
          <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-2xs">
            <div className="p-4 border-b border-gray-100 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Instant Day Passes, Meeting Rooms &amp; Virtual Office Bookings</h3>
              <span className="text-xs text-slate-500">{bookings.length} Bookings</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[10px] uppercase font-bold text-slate-400 border-b border-gray-200">
                  <tr>
                    <th className="p-3.5 pl-5">Booking / Pass</th>
                    <th className="p-3.5">Workspace</th>
                    <th className="p-3.5">Member</th>
                    <th className="p-3.5">Date &amp; Qty</th>
                    <th className="p-3.5">Total (Net Payout)</th>
                    <th className="p-3.5">Status</th>
                    <th className="p-3.5 pr-5 text-right">Pass Receipt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {bookings.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-slate-500">
                        No instant passes or room bookings recorded yet.
                      </td>
                    </tr>
                  ) : bookings.map((b: any) => (
                    <tr key={b.id} className="hover:bg-slate-50/60">
                      <td className="p-3.5 pl-5">
                        <p className="font-bold text-slate-900">{b.bookingCode}</p>
                        <p className="text-[11px] font-mono text-[#0F8B7D]">{b.passCode || "PENDING"}</p>
                      </td>
                      <td className="p-3.5">
                        <p className="font-semibold text-slate-800">{b.listingName}</p>
                        <p className="text-[10px] uppercase text-slate-400">{String(b.bookingType || "").replace(/_/g, " ")}</p>
                      </td>
                      <td className="p-3.5">
                        <p className="font-semibold text-slate-800">{b.seekerName}</p>
                        <p className="text-[11px] text-slate-500">{b.seekerEmail}</p>
                      </td>
                      <td className="p-3.5 text-slate-700">{b.bookingDate} · Qty {b.quantity}</td>
                      <td className="p-3.5">
                        <p className="font-bold text-slate-900">₹{Number(b.totalInr || 0).toLocaleString("en-IN")}</p>
                        <p className="text-[10px] text-emerald-700">Host Net: ₹{Number(b.hostPayoutInr || 0).toLocaleString("en-IN")}</p>
                      </td>
                      <td className="p-3.5">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          b.paymentStatus === "paid" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"
                        }`}>
                          {b.bookingStatus} ({b.paymentStatus})
                        </span>
                      </td>
                      <td className="p-3.5 pr-5 text-right">
                        <a
                          href={`/api/marketplace/bookings/${b.id}/pass`}
                          target="_blank"
                          rel="noreferrer"
                          className="px-3 py-1 rounded-lg bg-[#0F8B7D] text-white text-[11px] font-bold hover:bg-[#0D7A6E]"
                        >
                          Open Pass
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </main>
      </div>

      {/* Edit Property Modal */}
      {editingListing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <form onSubmit={handleSaveListingEdit} className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <div>
                <h3 className="text-sm font-black text-slate-900">Edit Property Listing</h3>
                <p className="text-[11px] text-slate-500">{editingListing.city}</p>
              </div>
              <button type="button" onClick={() => setEditingListing(null)} className="p-1 text-slate-500 cursor-pointer"><X size={16} /></button>
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">Property Name *</label>
              <input
                type="text"
                required
                value={editForm.name}
                onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-slate-50"
              />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Starting Price (₹)</label>
                <input
                  type="number"
                  value={editForm.startingPrice}
                  onChange={(e) => setEditForm({ ...editForm, startingPrice: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-slate-50"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Area (sq.ft.)</label>
                <input
                  type="number"
                  value={editForm.totalAreaSqft}
                  onChange={(e) => setEditForm({ ...editForm, totalAreaSqft: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-slate-50"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Seats</label>
                <input
                  type="number"
                  value={editForm.totalSeats}
                  onChange={(e) => setEditForm({ ...editForm, totalSeats: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-slate-50"
                />
              </div>
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">Furnishing Status</label>
              <select
                value={editForm.furnishingStatus}
                onChange={(e) => setEditForm({ ...editForm, furnishingStatus: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-slate-50"
              >
                <option value="Bare Shell">Bare Shell</option>
                <option value="Warm Shell">Warm Shell</option>
                <option value="Semi-Furnished">Semi-Furnished</option>
                <option value="Fully Furnished">Fully Furnished</option>
              </select>
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">Description</label>
              <textarea
                rows={3}
                value={editForm.description}
                onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-slate-50"
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block font-bold text-slate-700">Property Photos ({editForm.images.length}/10)</label>
                <label className="px-2.5 py-1 rounded-lg bg-teal-50 hover:bg-teal-100 border border-teal-200 text-[#0F8B7D] text-[11px] font-bold cursor-pointer">
                  + Add Photos
                  <input
                    type="file"
                    multiple
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const files = e.target.files;
                      if (!files?.length) return;
                      const slots = Math.max(0, 10 - editForm.images.length);
                      Array.from(files).slice(0, slots).forEach((file) => {
                        if (!file.type.startsWith("image/") || file.size > 3 * 1024 * 1024) return;
                        const reader = new FileReader();
                        reader.onload = () => {
                          const dataUrl = String(reader.result || "");
                          if (dataUrl) {
                            setEditForm((prev) => ({ ...prev, images: [...prev.images, dataUrl].slice(0, 10) }));
                          }
                        };
                        reader.readAsDataURL(file);
                      });
                      e.target.value = "";
                    }}
                  />
                </label>
              </div>
              {editForm.images.length > 0 ? (
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                  {editForm.images.map((url, idx) => (
                    <div key={idx} className="relative aspect-video rounded-lg overflow-hidden border border-gray-200 bg-slate-900">
                      <img src={url} alt={`Photo ${idx + 1}`} className="w-full h-full object-contain" />
                      {idx === 0 ? (
                        <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-[#0F8B7D] text-white text-[8px] font-bold">Cover</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            const copy = [...editForm.images];
                            const [picked] = copy.splice(idx, 1);
                            copy.unshift(picked);
                            setEditForm({ ...editForm, images: copy });
                          }}
                          className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-black/70 text-white text-[8px] font-bold cursor-pointer"
                        >
                          Cover
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setEditForm({ ...editForm, images: editForm.images.filter((_, i) => i !== idx) })}
                        className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/70 hover:bg-rose-600 text-white flex items-center justify-center cursor-pointer"
                      >
                        <X size={10} />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-slate-400">No photos uploaded yet. Click &ldquo;+ Add Photos&rdquo; to upload multiple images.</p>
              )}
            </div>
            <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={editForm.allowBrokers}
                onChange={(e) => setEditForm({ ...editForm, allowBrokers: e.target.checked })}
                className="w-4 h-4 accent-[#0F8B7D] mt-0.5"
              />
              <span>
                <span className="font-bold text-slate-800 block">Allow Verified Brokers</span>
                <span className="text-[11px] text-slate-500">
                  {editForm.allowBrokers
                    ? "Approved brokers can pitch this property & bring attributed leads."
                    : "Direct Only (0% brokerage) — brokers are hidden/blocked from this property."}
                </span>
              </span>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditingListing(null)} className="px-4 py-2 rounded-xl border border-gray-200 font-bold cursor-pointer">Cancel</button>
              <button type="submit" disabled={editSaving} className="px-5 py-2 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white font-bold cursor-pointer disabled:opacity-60">
                {editSaving ? "Saving..." : "Save Changes"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Host Document Re-upload & Batch Resubmission Modal */}
      {resubmittingListing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-3 sm:p-6 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-2xl w-full max-h-[92vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden animate-scaleUp">
            {/* Modal Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-900 text-white shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-rose-500/20 text-rose-300 border border-rose-500/30 flex items-center justify-center font-bold">
                  <UploadCloud size={20} />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-black text-white">
                      Update Files &amp; Resubmit Batch
                    </h3>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-purple-500/20 text-purple-300 border border-purple-500/30">
                      Batch v{(Number(resubmittingListing.pricingPlans?.moderation?.batchVersion) || 1) + 1}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {resubmittingListing.name} · {resubmittingListing.city}
                  </p>
                </div>
              </div>

              <button
                onClick={() => setResubmittingListing(null)}
                className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {/* Modal Form */}
            <div className="p-6 overflow-y-auto flex-1 space-y-5 text-xs text-slate-700">
              {/* Admin Feedback Box */}
              <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 space-y-2">
                <div className="flex items-center gap-1.5 text-amber-900 font-black">
                  <AlertTriangle size={14} className="text-amber-600" />
                  <span>Admin Revert Remarks &amp; Required Documents:</span>
                </div>
                <p className="text-xs text-amber-900 font-medium bg-white p-2.5 rounded-xl border border-amber-200 italic">
                  "{resubmittingListing.pricingPlans?.moderation?.adminRemarks || "Please upload Fire Safety NOC or updated workstation media."}"
                </p>

                {Array.isArray(resubmittingListing.pricingPlans?.moderation?.requestedDocs) &&
                resubmittingListing.pricingPlans.moderation.requestedDocs.length > 0 && (
                  <div>
                    <span className="text-[10px] font-bold text-amber-800 uppercase block mb-1">
                      Checklist of Requested Items:
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {resubmittingListing.pricingPlans.moderation.requestedDocs.map((doc: string, di: number) => (
                        <span key={di} className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 font-bold text-[11px] border border-amber-200 flex items-center gap-1">
                          <Check size={11} className="text-amber-700" /> {doc}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Photo & File Upload Area */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <label className="font-extrabold text-slate-900 text-xs uppercase tracking-wider flex items-center gap-1.5">
                    <ImageIcon size={14} className="text-teal-600" />
                    <span>Upload Updated Files &amp; Media ({resubmitPhotos.length})</span>
                  </label>
                  <span className="text-[10px] text-slate-400">Replaces previous batch files</span>
                </div>

                {/* Drag and Drop Zone */}
                <label className="border-2 border-dashed border-slate-300 hover:border-teal-500 rounded-2xl p-5 flex flex-col items-center justify-center text-center cursor-pointer transition bg-slate-50 hover:bg-teal-50/30 group">
                  <div className="w-10 h-10 rounded-xl bg-white shadow-2xs border border-slate-200 flex items-center justify-center text-slate-500 group-hover:text-teal-600 group-hover:scale-105 transition mb-2">
                    <UploadCloud size={20} />
                  </div>
                  <span className="text-xs font-bold text-slate-800">
                    Click to select updated documents or photos
                  </span>
                  <span className="text-[10px] text-slate-500 mt-0.5">
                    PNG, JPG, WebP supported (multiple files allowed)
                  </span>
                  <input
                    type="file"
                    multiple
                    accept="image/*"
                    onChange={handlePhotoUpload}
                    className="hidden"
                  />
                </label>

                {/* Direct Image URL Paste Input */}
                <div className="flex gap-2">
                  <input
                    type="url"
                    placeholder="Or paste direct image URL (e.g. Cloudinary, Imgur, S3)..."
                    value={photoUrlInput}
                    onChange={(e) => setPhotoUrlInput(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleAddPhotoUrl()}
                    className="flex-1 px-3 py-2 rounded-xl border border-slate-300 text-xs text-slate-800 outline-none focus:border-teal-500 bg-white"
                  />
                  <button
                    type="button"
                    onClick={handleAddPhotoUrl}
                    className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold transition cursor-pointer"
                  >
                    Add
                  </button>
                </div>

                {/* Photos Preview Grid */}
                {resubmitPhotos.length > 0 && (
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 pt-2">
                    {resubmitPhotos.map((img, idx) => (
                      <div
                        key={idx}
                        className="relative group rounded-xl overflow-hidden border border-slate-200 aspect-video bg-slate-100 shadow-2xs"
                      >
                        <img
                          src={img}
                          alt={`Batch preview ${idx + 1}`}
                          className="w-full h-full object-cover"
                          onError={(e) => { e.currentTarget.src = "/images/showcase_commercial_warmshell.jpg"; }}
                        />
                        <button
                          type="button"
                          onClick={() => handleRemovePhoto(idx)}
                          className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/70 hover:bg-rose-600 text-white flex items-center justify-center transition cursor-pointer"
                          title="Remove photo"
                        >
                          <X size={10} />
                        </button>
                        {idx === 0 && (
                          <span className="absolute bottom-1 left-1 px-1.5 py-0.2 rounded bg-teal-600 text-white text-[9px] font-bold">
                            Cover Photo
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Host Remarks to Admin */}
              <div className="space-y-1.5">
                <label className="font-extrabold text-slate-900 text-xs uppercase tracking-wider block">
                  Remarks for Admin Review Team
                </label>
                <textarea
                  rows={3}
                  placeholder="e.g. Attached Fire Safety NOC certificate and updated high-res photos as requested."
                  value={resubmitRemarks}
                  onChange={(e) => setResubmitRemarks(e.target.value)}
                  className="w-full p-3 rounded-xl border border-slate-300 text-xs text-slate-800 outline-none focus:border-teal-500 bg-white"
                />
              </div>
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-end gap-2.5 px-6 py-4 border-t border-slate-200 bg-slate-50 shrink-0">
              <button
                type="button"
                onClick={() => setResubmittingListing(null)}
                className="px-4 py-2.5 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-bold transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleHostResubmit}
                disabled={resubmitLoading}
                className="px-5 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white text-xs font-bold shadow-xs transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <UploadCloud size={14} />
                <span>
                  {resubmitLoading
                    ? "Submitting..."
                    : `Submit Batch v${(Number(resubmittingListing.pricingPlans?.moderation?.batchVersion) || 1) + 1} to Admin`}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Preview Submission Modal for Pending / Resubmitted Listings */}
      {previewListing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-3 sm:p-6 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 space-y-4 shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center font-bold">
                  <Clock size={16} />
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 text-sm">Listing Submission Preview</h3>
                  <span className="text-[10px] text-amber-600 font-bold">Status: Pending Admin Clearance</span>
                </div>
              </div>
              <button onClick={() => setPreviewListing(null)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X size={16} />
              </button>
            </div>

            <div className="h-44 rounded-2xl overflow-hidden bg-slate-900 relative">
              <img
                src={previewListing.featuredImage || (previewListing.images && previewListing.images[0]) || "/images/workspace_managed_suite.jpg"}
                alt={previewListing.name}
                className="w-full h-full object-cover"
                onError={(e) => { e.currentTarget.src = "/images/showcase_commercial_warmshell.jpg"; }}
              />
              <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-black/60 text-white text-[10px] font-bold">
                Batch v{previewListing.pricingPlans?.moderation?.batchVersion || 1}
              </span>
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex justify-between border-b border-slate-100 pb-1.5">
                <span className="text-slate-500">Space Name:</span>
                <span className="font-bold text-slate-900">{previewListing.name}</span>
              </div>
              <div className="flex justify-between border-b border-slate-100 pb-1.5">
                <span className="text-slate-500">City / Location:</span>
                <span className="font-bold text-slate-900">{previewListing.locality || previewListing.city}, {previewListing.city}</span>
              </div>
              <div className="flex justify-between border-b border-slate-100 pb-1.5">
                <span className="text-slate-500">Starting Price:</span>
                <span className="font-bold text-teal-700">
                  {previewListing.startingPrice && Number(previewListing.startingPrice) > 0
                    ? `₹${Number(previewListing.startingPrice).toLocaleString("en-IN")}${
                        previewListing.startingPriceUnit === "per_sqft_month" || ["commercial", "full_building", "retail", "warehouse"].includes(String(previewListing.vertical || "").toLowerCase())
                          ? " / sq.ft. / mo"
                          : previewListing.startingPriceUnit === "per_day" || previewListing.vertical === "day_pass"
                          ? " / day"
                          : previewListing.startingPriceUnit === "per_hour" || previewListing.vertical === "meeting_room"
                          ? " / hr"
                          : previewListing.startingPriceUnit === "per_seat_month" || ["coworking", "managed_office"].includes(String(previewListing.vertical || "").toLowerCase())
                          ? " / seat / mo"
                          : " / mo"
                      }`
                    : "On Request"}
                </span>
              </div>
              <div className="flex justify-between border-b border-slate-100 pb-1.5">
                <span className="text-slate-500">Capacity:</span>
                <span className="font-bold text-slate-900">{previewListing.totalSeats ? `${previewListing.totalSeats} Workstations` : "Flexible"}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Photos Uploaded:</span>
                <span className="font-bold text-slate-900">{previewListing.images?.length || 1} Images</span>
              </div>
            </div>

            <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 text-[11px] text-amber-900 leading-relaxed">
              <b>Notice:</b> This space will only become visible to seekers on the public marketplace once the Super Admin approves the submission.
            </div>

            <div className="flex justify-end pt-2">
              <button
                onClick={() => setPreviewListing(null)}
                className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer"
              >
                Close Preview
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Issue LOI Modal (Standalone Pillar 1) */}
      {loiModalDeal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleIssueLoi}
            className="bg-white rounded-3xl border border-gray-200 shadow-2xl max-w-lg w-full p-6 space-y-4 text-xs"
          >
            <div className="flex items-start justify-between">
              <div>
                <span className="text-[10px] font-black uppercase tracking-wider text-[#0F8B7D]">
                  Pillar 1 · Letter of Intent (LOI)
                </span>
                <h3 className="text-base font-black text-slate-900 mt-0.5">
                  Issue LOI for {loiModalDeal.clientName}
                </h3>
                <p className="text-[11px] text-slate-500">{loiModalDeal.listingName || "Marketplace Property"}</p>
              </div>
              <button
                type="button"
                onClick={() => setLoiModalDeal(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Monthly Rent (INR) *</label>
                <input
                  type="number"
                  required
                  min={1}
                  value={loiForm.monthlyRent}
                  onChange={(e) => setLoiForm({ ...loiForm, monthlyRent: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-slate-50 font-semibold"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Possession Date *</label>
                <input
                  type="date"
                  required
                  value={loiForm.possessionDate}
                  onChange={(e) => setLoiForm({ ...loiForm, possessionDate: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-slate-50 font-semibold"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Seats</label>
                <input
                  type="number"
                  min={0}
                  value={loiForm.seats}
                  onChange={(e) => setLoiForm({ ...loiForm, seats: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-slate-50"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Area (sq.ft.)</label>
                <input
                  type="number"
                  min={0}
                  value={loiForm.areaSqft}
                  onChange={(e) => setLoiForm({ ...loiForm, areaSqft: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-slate-50"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Deposit (months)</label>
                <input
                  type="number"
                  min={0}
                  value={loiForm.depositMonths}
                  onChange={(e) => setLoiForm({ ...loiForm, depositMonths: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-slate-50"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Lock-in (months)</label>
                <input
                  type="number"
                  min={0}
                  value={loiForm.lockInMonths}
                  onChange={(e) => setLoiForm({ ...loiForm, lockInMonths: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-slate-50"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Lease Term (months)</label>
                <input
                  type="number"
                  min={1}
                  value={loiForm.leaseTermMonths}
                  onChange={(e) => setLoiForm({ ...loiForm, leaseTermMonths: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-slate-50"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Escalation (% / yr)</label>
                <input
                  type="number"
                  min={0}
                  step="0.5"
                  value={loiForm.escalationPct}
                  onChange={(e) => setLoiForm({ ...loiForm, escalationPct: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-slate-50"
                />
              </div>
              {loiModalDeal.brokerEmail && (
                <div className="col-span-2">
                  <label className="block font-bold text-slate-700 mb-1">
                    Broker Commission Rate (% of Annual Rent) — Attributed to {loiModalDeal.brokerEmail}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    step="0.25"
                    value={loiForm.commissionRate}
                    onChange={(e) => setLoiForm({ ...loiForm, commissionRate: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-slate-50 font-semibold"
                  />
                </div>
              )}
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">Special Terms / Fit-Out Notes</label>
              <textarea
                rows={2}
                value={loiForm.specialTerms}
                onChange={(e) => setLoiForm({ ...loiForm, specialTerms: e.target.value })}
                placeholder="e.g. 30-day rent-free fit-out period, 4 reserved parking bays included"
                className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-slate-50"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setLoiModalDeal(null)}
                className="px-4 py-2 rounded-xl border border-gray-200 text-slate-700 font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={loiSubmitting}
                className="px-5 py-2 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white font-bold cursor-pointer disabled:opacity-60"
              >
                {loiSubmitting ? "Issuing LOI..." : "Issue LOI to Seeker"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Site Visit Feedback Modal (S02-05) */}
      {visitModalItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitVisitCompletion}
            className="bg-white rounded-3xl border border-gray-200 shadow-2xl max-w-md w-full p-6 space-y-4 text-xs"
          >
            <div className="flex items-start justify-between">
              <div>
                <span className="text-[10px] font-black uppercase tracking-wider text-[#0F8B7D]">S02-05 · Site Visit Feedback</span>
                <h3 className="text-base font-black text-slate-900 mt-0.5">Complete Visit &amp; Log Feedback</h3>
              </div>
              <button type="button" onClick={() => setVisitModalItem(null)} className="p-1 text-slate-500 cursor-pointer"><X size={16} /></button>
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">Client Interest Rating (1–5)</label>
              <select
                value={visitRating}
                onChange={(e) => setVisitRating(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-slate-50 font-bold"
              >
                <option value="5">5 ★ — Very Interested / Hot Lead</option>
                <option value="4">4 ★ — Positive / Shortlisted</option>
                <option value="3">3 ★ — Neutral / Needs Follow-up</option>
                <option value="2">2 ★ — Unlikely</option>
                <option value="1">1 ★ — Not a Fit</option>
              </select>
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">Feedback &amp; Follow-up Notes</label>
              <textarea
                rows={3}
                value={visitFeedback}
                onChange={(e) => setVisitFeedback(e.target.value)}
                placeholder="e.g. Client liked Floor 4 layout, requested 30-day fit-out LOI."
                className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-slate-50"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setVisitModalItem(null)} className="px-4 py-2 rounded-xl border border-gray-200 font-bold cursor-pointer">Cancel</button>
              <button type="submit" disabled={updatingId === visitModalItem.id} className="px-5 py-2 rounded-xl bg-emerald-600 text-white font-bold cursor-pointer">
                {updatingId === visitModalItem.id ? "Saving..." : "Mark Visit Completed"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Lease Compliance Checkpoint Modal (S02-06) */}
      {leaseModalDeal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleFinalizeMarketplaceLease}
            className="bg-white rounded-3xl border border-gray-200 shadow-2xl max-w-md w-full p-6 space-y-4 text-xs"
          >
            <div className="flex items-start justify-between">
              <div>
                <span className="text-[10px] font-black uppercase tracking-wider text-[#0F8B7D]">S02-06 · Compliance Checkpoint</span>
                <h3 className="text-base font-black text-slate-900 mt-0.5">Finalize Lease for {leaseModalDeal.clientName}</h3>
              </div>
              <button type="button" onClick={() => setLeaseModalDeal(null)} className="p-1 text-slate-500 cursor-pointer"><X size={16} /></button>
            </div>
            <p className="text-[11px] text-slate-600">
              Confirm statutory compliance readiness before issuing the standalone Marketplace Lease (<code>OXL-...</code>):
            </p>
            <label className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
              <input type="checkbox" checked={ocVerified} onChange={(e) => setOcVerified(e.target.checked)} className="w-4 h-4 accent-[#0F8B7D]" />
              <span className="font-bold text-slate-800">Occupancy Certificate (OC) / Fire NOC verified</span>
            </label>
            <label className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
              <input type="checkbox" checked={insuranceVerified} onChange={(e) => setInsuranceVerified(e.target.checked)} className="w-4 h-4 accent-[#0F8B7D]" />
              <span className="font-bold text-slate-800">Building Insurance Policy verified</span>
            </label>
            <div>
              <label className="block font-bold text-slate-700 mb-1">Compliance Reference Notes (Optional)</label>
              <input
                type="text"
                value={complianceNotes}
                onChange={(e) => setComplianceNotes(e.target.value)}
                placeholder="e.g. OC Ref #OC-2026-441, Policy valid till 2028"
                className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-slate-50"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setLeaseModalDeal(null)} className="px-4 py-2 rounded-xl border border-gray-200 font-bold cursor-pointer">Cancel</button>
              <button
                type="submit"
                disabled={updatingId === leaseModalDeal.id}
                className="px-5 py-2 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white font-bold cursor-pointer disabled:opacity-60"
              >
                {updatingId === leaseModalDeal.id ? "Finalizing..." : "Confirm & Finalize Lease"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Closable Side Popup: Post-Visit Attendance Check (for past confirmed/scheduled visits) */}
      {(() => {
        const todayIst = new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0];
        const dueVisit = visits.find(
          (v: any) =>
            ["confirmed", "scheduled"].includes(String(v.status || "").toLowerCase()) &&
            v.scheduledDate &&
            String(v.scheduledDate) < todayIst &&
            !dismissedFollowups.includes(String(v.id))
        );
        if (!dueVisit) return null;
        return (
          <div className={`fixed right-6 z-40 w-80 bg-white rounded-2xl border border-amber-300 shadow-2xl p-4 space-y-3 text-xs ${toast ? "bottom-20" : "bottom-6"}`}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[9px] font-black uppercase">
                  Visit Follow-Up
                </span>
                <h4 className="font-black text-slate-900 text-sm mt-1">Did the visitor attend?</h4>
              </div>
              <button
                type="button"
                onClick={() => setDismissedFollowups((prev) => [...prev, String(dueVisit.id)])}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
                title="Close reminder"
              >
                <X size={15} />
              </button>
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              <b>{dueVisit.visitorName || "Visitor"}</b> had a visit at <b>{dueVisit.hostName || "your property"}</b> on{" "}
              <b>{dueVisit.scheduledDate}</b> ({dueVisit.scheduledTime}). Marking sends an automatic email to them.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={updatingId === dueVisit.id}
                onClick={async () => {
                  await patchCrmRecord("visit", dueVisit.id, "completed");
                  setDismissedFollowups((prev) => [...prev, String(dueVisit.id)]);
                }}
                className="flex-1 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer"
              >
                ✓ Visited
              </button>
              <button
                type="button"
                disabled={updatingId === dueVisit.id}
                onClick={async () => {
                  await patchCrmRecord("visit", dueVisit.id, "no_show");
                  setDismissedFollowups((prev) => [...prev, String(dueVisit.id)]);
                }}
                className="flex-1 py-2 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold cursor-pointer"
              >
                ✗ Not Visited
              </button>
            </div>
          </div>
        );
      })()}

      {/* Toast Notification */}
      {toast && (
        <div className={`fixed bottom-6 right-6 z-50 border text-white text-xs font-bold px-4 py-3 rounded-2xl shadow-2xl flex items-center gap-2 animate-fadeIn ${
          toast.type === "error" ? "bg-rose-900 border-rose-700" : "bg-slate-900 border-slate-700"
        }`}>
          {toast.type === "error" ? (
            <AlertTriangle size={16} className="text-rose-400 shrink-0" />
          ) : (
            <CheckCircle2 size={16} className="text-teal-400 shrink-0" />
          )}
          <span>{toast.text}</span>
        </div>
      )}
    </div>
  );
}
