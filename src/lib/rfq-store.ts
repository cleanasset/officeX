import crypto from "crypto";
import { readPlatformKv, writePlatformKv } from "./org-kv-store";
import { getTodayYmdIst } from "@/lib/rent-roll/billing/lease-financial-engine";
import { db } from "@/db";
import { vendorEscrowInvoices } from "@/db/marketplace-schema";

export interface BOQLineItem {
  name: string;
  qty: number;
  rate: number;
}

export interface RFQQuote {
  id: string;
  rfqId: string;
  orgId?: string;
  vendorName: string;
  vendorEmail?: string;
  boqItems?: BOQLineItem[];
  verified: boolean;
  score: number; // 0-100
  badge: string; // "Recommended Winner" | "Higher SLA" | "Competitive Price"
  tagColor: string;
  bidAmount: string; // e.g. "₹3,80,000"
  monthlyAmount: string; // e.g. "₹1,85,000"
  gstAmount: string; // e.g. "₹33,300"
  grossAmount: string; // e.g. "₹2,18,300"
  timeline: string;
  warranty: string;
  manpower: string;
  materials: string;
  emergencySla: string;
  statutoryCompliance: string;
  tco12Month: string;
  notes: string;
  submittedAt: string;
  status: "submitted" | "shortlisted" | "awarded" | "declined" | "draft";
  scoreBreakdown: {
    priceScore: string;
    slaScore: string;
    technicalScore: string;
    qualityScore: string;
    complianceScore: string;
    experienceScore: string;
    esgScore: string;
  };
}

export interface RFQItem {
  id: string;
  orgId?: string;
  propertyId?: string;
  title: string;
  category: string;
  subCategory?: string;
  match: string;
  property: string;
  desc: string;
  scopeOfWork?: string;
  manpowerRequired?: number;
  frequency?: string;
  contractDuration?: string;
  deadline: string;
  timeRemaining: string;
  status: "open" | "evaluating" | "awarded" | "closed";
  quotesCount: number;
  createdAt: string;
  createdAtTimestamp: number;
  quotes: RFQQuote[];
  awardedTo?: string;
  awardedWorkOrderId?: string;
  awardedAt?: string;
}

export interface WorkOrderItem {
  id: string;
  orgId?: string;
  propertyId?: string;
  rfqId?: string;
  title?: string;
  client: string;
  vendor: string;
  vendorEmail?: string;
  property: string;
  startDate: string;
  progress: string;
  pct: number;
  status: "Active" | "Mobilising" | "Completed" | "Closed";
  statusClass: string;
  contractValue: string;
  grossNumericInr?: number;
  escrowStatus: string;
  milestoneRule: string;
  manpowerCount?: number;
  leadTechnician?: string;
}

const RFQS_KEY = "marketplace_rfqs_v2";
const WORK_ORDERS_KEY = "marketplace_work_orders_v2";

async function loadRfqs(): Promise<RFQItem[]> {
  return readPlatformKv<RFQItem[]>(RFQS_KEY, []);
}

async function saveRfqs(list: RFQItem[]): Promise<void> {
  await writePlatformKv(RFQS_KEY, list);
}

async function loadWorkOrders(): Promise<WorkOrderItem[]> {
  return readPlatformKv<WorkOrderItem[]>(WORK_ORDERS_KEY, []);
}

async function saveWorkOrders(list: WorkOrderItem[]): Promise<void> {
  await writePlatformKv(WORK_ORDERS_KEY, list);
}

export async function getAllRfqs(filters?: {
  category?: string;
  city?: string;
  id?: string;
  orgId?: string;
  includeOpenForVendor?: boolean;
  isSuperAdmin?: boolean;
}): Promise<RFQItem[]> {
  let list = await loadRfqs();

  if (!filters?.isSuperAdmin) {
    list = list.filter((r) => {
      if (filters?.orgId && r.orgId === filters.orgId) return true;
      if (filters?.includeOpenForVendor && (r.status === "open" || r.status === "evaluating")) return true;
      return false;
    });
  }

  if (filters?.id) {
    const found = list.find((r) => r.id === filters.id);
    return found ? [found] : [];
  }
  if (filters?.category && filters.category !== "all" && filters.category !== "All Categories") {
    list = list.filter((r) => r.category.toLowerCase().includes(filters.category!.toLowerCase()));
  }
  if (filters?.city && filters.city !== "all" && filters.city !== "All Cities") {
    list = list.filter((r) => r.property.toLowerCase().includes(filters.city!.toLowerCase()));
  }

  list.sort((a, b) => b.createdAtTimestamp - a.createdAtTimestamp);
  return list;
}

export async function getRfqById(
  id: string,
  access?: { orgId?: string; includeOpenForVendor?: boolean; isSuperAdmin?: boolean }
): Promise<RFQItem | undefined> {
  const list = await getAllRfqs({ ...access, id });
  return list[0];
}

export async function createRfq(data: Partial<RFQItem> & { orgId: string }): Promise<RFQItem> {
  const rfqId = `RFQ-2026-${Math.floor(1000 + Math.random() * 9000)}`;
  const title = data.title || "Facility Management Tender";
  const property = data.property || "Commercial Property Asset";
  const category = data.category || "MEP";
  const scopeOfWork = data.scopeOfWork || data.desc || "General Facility Works";

  const newRfq: RFQItem = {
    id: rfqId,
    orgId: data.orgId,
    propertyId: data.propertyId,
    title,
    category,
    subCategory: data.subCategory || "General Maintenance",
    match: "95% Match",
    property: property || "Commercial Property Asset",
    desc: scopeOfWork.length > 150 ? scopeOfWork.slice(0, 147) + "..." : scopeOfWork,
    scopeOfWork,
    manpowerRequired: data.manpowerRequired || 3,
    frequency: data.frequency || "Monthly",
    contractDuration: data.contractDuration || "1 Year",
    deadline: data.deadline || getTodayYmdIst(),
    timeRemaining: "6d : 23h : 59m",
    status: "open",
    quotesCount: 0,
    createdAt: new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
    createdAtTimestamp: Date.now(),
    quotes: []
  };

  const list = await loadRfqs();
  list.unshift(newRfq);
  await saveRfqs(list);
  return newRfq;
}

export async function submitQuoteToRfq(
  rfqId: string,
  quoteData: {
    orgId?: string;
    vendorName?: string;
    vendorEmail?: string;
    bidAmount?: string | number;
    monthlyAmount?: string | number;
    boqItems?: BOQLineItem[];
    timeline?: string;
    warranty?: string;
    manpower?: string;
    materials?: string;
    emergencySla?: string;
    statutoryCompliance?: string;
    notes?: string;
    status?: "submitted" | "draft";
  }
): Promise<{ quote: RFQQuote; rfq: RFQItem } | null> {
  const list = await loadRfqs();
  const rfq = list.find((r) => r.id === rfqId);
  if (!rfq) return null;

  const quoteId = `QT-2026-${crypto.randomInt(1000, 9999)}`;
  const vendorName = (quoteData.vendorName || "Registered FM Vendor").trim();
  const boqSubtotal = Array.isArray(quoteData.boqItems)
    ? quoteData.boqItems.reduce((sum, item) => sum + (Number(item.qty) || 0) * (Number(item.rate) || 0), 0)
    : 0;
  const parsedBid = parseInt(String(quoteData.bidAmount || "").replace(/[^0-9]/g, ""), 10) || 0;
  const parsedMonthly = parseInt(String(quoteData.monthlyAmount || "").replace(/[^0-9]/g, ""), 10) || 0;
  const monthlyNum = boqSubtotal > 0 ? Math.round(boqSubtotal) : (parsedMonthly > 0 ? parsedMonthly : (parsedBid > 0 ? Math.round(parsedBid / 12) : 0));
  const rawBid = quoteData.bidAmount
    ? String(quoteData.bidAmount)
    : `₹${monthlyNum.toLocaleString("en-IN")}`;
  const gstNum = Math.round(monthlyNum * 0.18);
  const grossNum = monthlyNum + gstNum;
  const quoteStatus = quoteData.status === "draft" ? "draft" : "submitted";

  const newQuote: RFQQuote = {
    id: quoteId,
    rfqId,
    orgId: quoteData.orgId,
    vendorName,
    vendorEmail: quoteData.vendorEmail ? quoteData.vendorEmail.trim().toLowerCase() : undefined,
    boqItems: Array.isArray(quoteData.boqItems) ? quoteData.boqItems : undefined,
    verified: true,
    score: 90,
    badge: "Verified Bidder",
    tagColor: "bg-teal-50 text-teal-800",
    bidAmount: rawBid,
    monthlyAmount: `₹${monthlyNum.toLocaleString("en-IN")}`,
    gstAmount: `₹${gstNum.toLocaleString("en-IN")}`,
    grossAmount: `₹${grossNum.toLocaleString("en-IN")}`,
    timeline: quoteData.timeline || "15 Days Mobilization",
    warranty: quoteData.warranty || "12 Months Comprehensive",
    manpower: quoteData.manpower || `${rfq.manpowerRequired || 4} Personnel`,
    materials: quoteData.materials || "Consumables Included",
    emergencySla: quoteData.emergencySla || "2 Hours",
    statutoryCompliance: quoteData.statutoryCompliance || "PF & ESIC Verified",
    tco12Month: `₹${(grossNum * 12).toLocaleString("en-IN")}`,
    notes: quoteData.notes || "Official quotation submitted through OfficeX Vendor Hub.",
    submittedAt: getTodayYmdIst(),
    status: quoteStatus,
    scoreBreakdown: {
      priceScore: "23 / 25",
      slaScore: "18 / 20",
      technicalScore: "14 / 15",
      qualityScore: "14 / 15",
      complianceScore: "10 / 10",
      experienceScore: "8 / 10",
      esgScore: "4 / 5"
    }
  };

  rfq.quotes.unshift(newQuote);
  const submittedCount = rfq.quotes.filter((q) => q.status !== "draft").length;
  rfq.quotesCount = submittedCount;
  if (quoteStatus === "submitted") {
    rfq.status = "evaluating";
  }
  await saveRfqs(list);

  return { quote: newQuote, rfq };
}

export async function awardRfq(
  rfqId: string,
  vendorName: string,
  auditNotes?: string,
  milestoneSplit?: string,
  escrowHold: boolean = true,
  callerAccess?: { orgId?: string; isSuperAdmin?: boolean }
): Promise<{ rfq: RFQItem; workOrder: WorkOrderItem } | null> {
  const list = await loadRfqs();
  const rfq = list.find((r) => r.id === rfqId);
  if (!rfq) return null;
  if (!callerAccess?.isSuperAdmin && rfq.orgId && callerAccess?.orgId && rfq.orgId !== callerAccess.orgId) {
    return null;
  }

  rfq.status = "awarded";
  rfq.awardedTo = vendorName;
  rfq.awardedAt = getTodayYmdIst();

  const matchedQuote =
    rfq.quotes.find((q) => q.vendorName.toLowerCase() === vendorName.toLowerCase()) ||
    rfq.quotes.find((q) => q.status !== "draft") ||
    rfq.quotes[0];
  if (matchedQuote) {
    matchedQuote.status = "awarded";
  }

  const woId = `WO-2026-${crypto.randomInt(1000, 9999)}`;
  rfq.awardedWorkOrderId = woId;
  await saveRfqs(list);

  const grossNumeric = matchedQuote
    ? parseInt(String(matchedQuote.grossAmount || "0").replace(/[^0-9]/g, ""), 10) || 0
    : 0;
  const targetOrgId = rfq.orgId || callerAccess?.orgId || "unscoped";

  const newWorkOrder: WorkOrderItem = {
    id: woId,
    orgId: targetOrgId,
    propertyId: rfq.propertyId,
    rfqId: rfq.id,
    title: rfq.title,
    client: rfq.property ? `${rfq.property} Management` : "Property Management",
    vendor: vendorName,
    vendorEmail: matchedQuote?.vendorEmail,
    property: rfq.property,
    startDate: getTodayYmdIst(),
    progress: "Month 1 of 12",
    pct: 10,
    status: "Active",
    statusClass: "bg-emerald-50 text-emerald-700 border border-emerald-200",
    contractValue: matchedQuote ? `${matchedQuote.grossAmount} / mo` : "₹0 / mo",
    grossNumericInr: grossNumeric,
    escrowStatus: escrowHold ? "Escrow Held (Razorpay Route)" : "Direct Billing",
    milestoneRule: milestoneSplit || "80% Monthly Base + 20% Outcome Milestone",
    manpowerCount: rfq.manpowerRequired || 4,
    leadTechnician: `${vendorName.split(" ")[0]} Lead Engineer`
  };

  const wos = await loadWorkOrders();
  wos.unshift(newWorkOrder);
  await saveWorkOrders(wos);

  // Persist initial escrow invoice ledger entry in PostgreSQL
  if (grossNumeric > 0) {
    const feePct = 10;
    const feeAmt = Math.round(grossNumeric * (feePct / 100) * 100) / 100;
    const netAmt = Math.round((grossNumeric - feeAmt) * 100) / 100;
    const invoiceNo = `VINV-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
    const todayIst = getTodayYmdIst();
    try {
      await db.insert(vendorEscrowInvoices).values({
        invoiceNo,
        workOrderId: woId,
        orgId: targetOrgId,
        vendorName,
        vendorEmail: matchedQuote?.vendorEmail || null,
        billingPeriod: todayIst.slice(0, 7),
        grossAmountInr: grossNumeric.toFixed(2),
        platformFeePct: feePct.toFixed(2),
        platformFeeInr: feeAmt.toFixed(2),
        netPayoutInr: netAmt.toFixed(2),
        paymentMode: escrowHold ? "Razorpay Escrow Route" : "Direct NEFT / RTGS",
        escrowStatus: escrowHold ? "escrow_held" : "pending",
      });
    } catch (err) {
      console.warn("Escrow invoice insert notice:", err);
    }
  }

  return { rfq, workOrder: newWorkOrder };
}

export async function getAllWorkOrders(access?: {
  orgId?: string;
  isSuperAdmin?: boolean;
  vendorEmail?: string | null;
  role?: string | null;
}): Promise<WorkOrderItem[]> {
  const wos = await loadWorkOrders();
  if (access?.isSuperAdmin) return wos;
  const cleanEmail = access?.vendorEmail ? access.vendorEmail.trim().toLowerCase() : "";
  const isVendorRole = access?.role === "vendor" || access?.role === "vendor_admin" || access?.role === "contractor";

  if (isVendorRole) {
    if (!cleanEmail) return [];
    return wos.filter(
      (w) =>
        (w.vendorEmail && w.vendorEmail.toLowerCase() === cleanEmail) ||
        w.vendor.toLowerCase().includes(cleanEmail.split("@")[0])
    );
  }

  return wos.filter((w) => {
    if (access?.orgId && w.orgId === access.orgId) return true;
    if (cleanEmail && w.vendorEmail && w.vendorEmail.toLowerCase() === cleanEmail) return true;
    return false;
  });
}

export async function getWorkOrderById(
  id: string,
  access?: { orgId?: string; isSuperAdmin?: boolean; vendorEmail?: string | null; role?: string | null }
): Promise<WorkOrderItem | undefined> {
  const normalizedTarget = id.replace(/^#/, "");
  const wos = await getAllWorkOrders(access);
  return wos.find((w) => w.id.replace(/^#/, "") === normalizedTarget);
}

export async function updateWorkOrderStatus(
  id: string,
  updates: { status?: WorkOrderItem["status"]; pct?: number; progress?: string; escrowStatus?: string }
): Promise<WorkOrderItem | null> {
  const normalizedTarget = id.replace(/^#/, "");
  const wos = await loadWorkOrders();
  const idx = wos.findIndex((w) => w.id.replace(/^#/, "") === normalizedTarget);
  if (idx === -1) return null;
  wos[idx] = {
    ...wos[idx],
    ...updates,
    statusClass:
      (updates.status || wos[idx].status) === "Completed" || (updates.status || wos[idx].status) === "Closed"
        ? "bg-teal-50 text-teal-800 border border-teal-200"
        : wos[idx].statusClass,
  };
  await saveWorkOrders(wos);
  return wos[idx];
}

export async function createWorkOrder(wo: Partial<WorkOrderItem> & { orgId: string }): Promise<WorkOrderItem> {
  const newWo: WorkOrderItem = {
    id: wo.id || `#WO-2026-${Math.floor(100 + Math.random() * 900)}`,
    orgId: wo.orgId,
    propertyId: wo.propertyId,
    rfqId: wo.rfqId,
    title: wo.title || "Facility Maintenance Contract",
    client: wo.client || "Commercial Client",
    vendor: wo.vendor || "Verified Vendor",
    property: wo.property || "Commercial Hub",
    startDate: wo.startDate || getTodayYmdIst(),
    progress: wo.progress || "Month 1 of 12",
    pct: wo.pct || 8,
    status: wo.status || "Active",
    statusClass: wo.statusClass || "bg-emerald-50 text-emerald-700 border border-emerald-200",
    contractValue: wo.contractValue || "₹0 / mo",
    escrowStatus: wo.escrowStatus || "Pending",
    milestoneRule: wo.milestoneRule || "80% Monthly Base + 20% Outcome Milestone",
    manpowerCount: wo.manpowerCount || 4,
    leadTechnician: wo.leadTechnician || "Lead Site Engineer"
  };

  const wos = await loadWorkOrders();
  wos.unshift(newWo);
  await saveWorkOrders(wos);
  return newWo;
}
