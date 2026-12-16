"use client";

import React, { useState, useEffect } from "react";
import { getCanonicalAppUrl } from "@/lib/app-url";
import {
  X,
  Building2,
  Building,
  Layers,
  User,
  FileText,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Plus,
  UserPlus,
  ArrowRight,
  Sparkles,
  Calendar,
  DollarSign,
  ShieldCheck,
  Loader2,
  Copy,
  Check,
  UploadCloud,
  Calculator,
  Percent,
  Car,
  FileCheck2,
  FileUp,
  Zap,
  Armchair,
  Clock,
  UserCheck,
  ExternalLink,
  ChevronDown,
  Shield,
  HelpCircle,
  FileSpreadsheet,
  Lock,
  Share2,
  MessageCircle,
  Mail,
  RefreshCw,
  Trash2,
  MapPin,
  Scissors,
  RotateCcw,
} from "lucide-react";
import GoogleAddressAutocomplete, {
  AddressAutofillResult,
} from "@/components/common/GoogleAddressAutocomplete";
import { uploadAndParseAgreement } from "@/lib/rent-roll/client-document-extractor";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import {
  getWizardDraft,
  saveWizardDraft,
  clearWizardDraft,
  setWizardDraftOpen,
} from "@/lib/rent-roll/wizard-draft";
import AgreementVarianceModal, {
  AgreementDiffItem,
} from "./AgreementVarianceModal";
import RentRollExcelImporterModal from "./RentRollExcelImporterModal";
import {
  INDIAN_STATES_CITIES,
  ALL_INDIAN_STATES,
  COMMERCIAL_ASSET_TYPES,
  LEGAL_OWNERSHIP_STRUCTURES,
  getOwnershipStructureRule,
  matchCanonicalIndianState,
  matchCanonicalIndianCity,
  parseLocationFromAddress,
} from "@/lib/india-locations";
import {
  DELEGATED_ENTITY_TYPES,
  getDelegatedEntityLabel,
} from "./RentRollOnboardingWizard";
import { downloadLeaseContractPdf, LeaseContractPdfData } from "@/lib/pdf/lease-contract-pdf";
import {
  addDaysYmd,
  addMonthsYmd,
  buildEscalationSchedule,
  calculateLeaseTenure,
  computeContractFinancialSummary,
  computeInclusivePeriodEndYmd,
  diffDaysInclusiveYmd,
  formatDisplayDateInr,
  getCycleMonthsFromFrequency,
  normalizeTdsPolicy,
  parseLocalYmd,
  roundInr,
  syncContractLockIn,
  TdsPresetMode,
} from "@/lib/rent-roll/billing/lease-financial-engine";
import { checkOwnerTenantIdentityOverlap } from "@/lib/rent-roll/counterparty-guard";

const getTodayLocalYmd = (): string => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};

const isReplaceableFullFloorPlaceholder = (
  sp: { area: number; unitType?: string; name?: string; occupancyStatus?: string } | undefined,
  plannedFloorArea: number
): boolean => {
  if (!sp || sp.occupancyStatus === "occupied") return false;
  const name = (sp.name || "").trim();
  const uType = (sp.unitType || "").toLowerCase();
  const looksPlaceholder =
    uType === "entire_building" ||
    /^entire\s+(building|floor|facility)$/i.test(name) ||
    /\s-\s*(entire\s+(building|facility)|full\s+floor|ground\s+floor|floor\s+\d+)$/i.test(name) ||
    /^floor\s+\d+(\s*-\s*full\s+floor)?$/i.test(name);
  return looksPlaceholder && sp.area >= plannedFloorArea;
};

const normalizeDisplayPropertyType = (rawType?: string): string => {
  if (!rawType) return "Commercial Office Tower";
  const cleaned = rawType.toLowerCase().replace(/[\s_-]+/g, "");
  const matched = COMMERCIAL_ASSET_TYPES.find(
    (t) =>
      t.id.toLowerCase().replace(/[\s_-]+/g, "") === cleaned ||
      t.label.toLowerCase().replace(/[\s_-]+/g, "") === cleaned
  );
  return matched ? matched.label : "Commercial Office Tower";
};

export const checkIsOwnerSubscribed = (): boolean => {
  if (typeof window !== "undefined") {
    const sub = localStorage.getItem("officex_subscription") || sessionStorage.getItem("officex_subscription");
    const subStatus = localStorage.getItem("officex_subscription_status") || sessionStorage.getItem("officex_subscription_status");
    const ownerSub = localStorage.getItem("officex_owner_subscribed") || localStorage.getItem("officex_rentroll_subscribed");
    return sub === "active" || subStatus === "active" || ownerSub === "true";
  }
  return false;
};

export const generateUniquePropertyCode = (propertyName = "", existingCodes: string[] = []): string => {
  const clean = (propertyName || "").trim();
  if (!clean) return "";

  const words = clean.split(/[^a-zA-Z0-9]+/).filter(Boolean);
  let prefix = "";
  if (words.length >= 2) {
    const initials = words.map((w) => w[0].toUpperCase()).join("");
    if (initials.length >= 2 && initials.length <= 4) {
      prefix = initials;
    }
  }
  if (!prefix) {
    const firstWord = words[0] || "";
    prefix = firstWord.replace(/[^a-zA-Z]/g, "").slice(0, 3).toUpperCase();
  }
  if (!prefix || prefix.length < 2) {
    prefix = (clean.replace(/[^a-zA-Z0-9]/g, "").slice(0, 3) || "PROP").toUpperCase();
  }

  let code = `${prefix}-${Math.floor(1000 + Math.random() * 9000)}`;
  let attempts = 0;
  while (existingCodes.includes(code) && attempts < 30) {
    code = `${prefix}-${Math.floor(1000 + Math.random() * 9000)}`;
    attempts++;
  }
  return code;
};

export const isSingleLevelAssetType = (propertyType: string): boolean => {
  const t = (propertyType || "").toLowerCase();
  return (
    t.includes("warehouse") ||
    t.includes("industrial") ||
    t.includes("cold storage") ||
    t.includes("logistics") ||
    t.includes("plot")
  );
};

export const formatFloorName = (floorNumber: number): string => {
  if (floorNumber === 0) return "Ground Floor";
  const j = floorNumber % 10;
  const k = floorNumber % 100;
  let suffix = "th";
  if (j === 1 && k !== 11) suffix = "st";
  else if (j === 2 && k !== 12) suffix = "nd";
  else if (j === 3 && k !== 13) suffix = "rd";
  return `${floorNumber}${suffix} Floor`;
};

export const formatFloorBadge = (floorNumber: number): string => {
  if (floorNumber === 0) return "G";
  return `F${floorNumber}`;
};

export function extractFloorNumberFromSpace(s: any): number {
  if (s == null) return 0;
  if (s.floorNumber !== undefined && s.floorNumber !== null && s.floorNumber !== "" && !isNaN(Number(s.floorNumber))) {
    return Number(s.floorNumber);
  }
  const flStr = String(s.floorName || s.name || s.space_name || "").trim().toLowerCase();
  if (/ground|bay|shed|\bg\b/i.test(flStr) || flStr === "floor 0" || flStr === "0") {
    return 0;
  }
  // 1. Ordinal match: "1st floor", "2nd floor", "3rd floor", "5th floor", "1st", "2nd"
  const ordinalMatch = flStr.match(/(\d+)(?:st|nd|rd|th)?\s*floor/i) || flStr.match(/^(\d+)(?:st|nd|rd|th)$/i);
  if (ordinalMatch && ordinalMatch[1]) return parseInt(ordinalMatch[1], 10);

  // 2. Prefix match: "floor 1", "level 1", "fl 1"
  const prefixMatch = flStr.match(/(?:floor|level|fl)\s*(\d+)/i);
  if (prefixMatch && prefixMatch[1]) return parseInt(prefixMatch[1], 10);

  // 3. Short code match: "f1", "f01", "l1", "f-1"
  const codeMatch = flStr.match(/\b[fl]-?(\d+)\b/i);
  if (codeMatch && codeMatch[1]) return parseInt(codeMatch[1], 10);

  // 4. Standalone number
  const numMatch = flStr.match(/^\d+$/);
  if (numMatch) return parseInt(numMatch[0], 10);

  return 0;
}

export function formatPhoneForWhatsApp(rawPhone?: string): string {
  if (!rawPhone) return "";
  const clean = rawPhone.replace(/\D/g, "");
  if (clean.length === 10) return `91${clean}`;
  return clean;
}

function formatInr(amount: number): string {
  if (!Number.isFinite(amount)) return "0";
  const rounded = Math.round(amount * 100) / 100;
  if (Number.isInteger(rounded)) {
    return rounded.toLocaleString("en-IN");
  }
  return rounded.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function createEmptyTenantForm() {
  return {
    companyType: "pvt_ltd" as "pvt_ltd" | "public_ltd" | "llp" | "partnership" | "sole_proprietorship" | "trust_society",
    companyName: "",
    tradeName: "",
    industryType: "IT & Software",
    cinNumber: "",
    gst: "",
    pan: "",
    billingAddress: "",
    city: "",
    state: "",
    pincode: "",
    occupantName: "",
    email: "",
    phone: "",
    altContactName: "",
    altContactPhone: "",
    signatoryName: "",
    signatoryDesignation: "",
  };
}

function createEmptyContractForm() {
  return {
    occupantId: "",
    contractDirection: "receivable" as "receivable" | "payable",
    masterLandlordName: "",
    propertyId: "",
    buildingId: "",
    spaceId: "",
    startDate: "",
    endDate: "",
    areaSqft: "",
    billingModel: "Area-based",
    ratePerSqft: "",
    ratePerSeat: "",
    seatCount: "",
    bareShellRate: "",
    fitoutRate: "",
    monthlyRent: "",
    camType: "Per Sq.Ft",
    camRate: "",
    camMonthly: "",
    electricityBillingType: "sub_metered",
    gridRatePerKwh: "",
    dgBackupRatePerKwh: "",
    freeUtilityDays: "",
    fixedMonthlyUtility: "",
    hvacOperatingHours: "8:00 AM - 8:00 PM (Included in CAM)",
    hvacStartTime: "08:00",
    hvacEndTime: "20:00",
    hasOvertimeHvac: false,
    overtimeHvacRatePerHour: "",
    carParkingFreeSlots: "",
    carParkingPaidSlots: "",
    carParkingRate: "",
    twoWheelerFreeSlots: "",
    twoWheelerPaidSlots: "",
    twoWheelerRate: "",
    carParkingSlots: "",
    twoWheelerSlots: "",
    securityDeposit: "",
    depositMonths: "",
    fitoutDays: "",
    camPayableDuringFitout: false,
    lockInMonths: "",
    lockInCommencement: "handover" as "handover" | "rcd",
    lockInEndDate: "",
    lockInZeroExplicit: false,
    noticeDays: "",
    escalationPct: "",
    escalationStartDate: "",
    escalationAnchor: "start" as "start" | "rcd",
    escalationFrequency: "Annual",
    tdsEnabled: true,
    tdsPreset: "rent_only_194i" as TdsPresetMode,
    tdsRentPct: "10",
    tdsCamPct: "0",
    tdsParkingPct: "0",
    tdsUtilityPct: "0",
    billingEntity: "",
    paymentTerms: "Due on 5th of month",
    stampDutySharing: "50:50 Shared",
    notes: "",
  };
}

function recalculateAreaRent(
  billingModel: string,
  ratePerSqft: string,
  nextAreaStr: string,
  fallbackRent: string
): string {
  const areaNum = Number(nextAreaStr) || 0;
  const rateNum = Number(ratePerSqft) || 0;
  if (billingModel === "Area-based" && rateNum > 0 && areaNum > 0) {
    return String(roundInr(rateNum * areaNum));
  }
  return fallbackRent;
}

export type HierarchyTab = "property" | "building" | "space" | "tenant" | "contract" | "delegation";

interface PropertyHierarchyModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: HierarchyTab;
  initialSpaceId?: string;
  initialPropertyId?: string;
  initialOccupantId?: string;
  onSuccess?: () => void;
}

export default function PropertyHierarchyModal({
  isOpen,
  onClose,
  initialTab = "property",
  initialSpaceId,
  initialPropertyId,
  initialOccupantId,
  onSuccess,
}: PropertyHierarchyModalProps) {
  const [activeTab, setActiveTabState] = useState<HierarchyTab>(initialTab);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [stepError, setStepError] = useState<{ tab: HierarchyTab; text: string } | null>(null);
  const [excelImporterOpen, setExcelImporterOpen] = useState(false);
  const [hasSavedOnboarding, setHasSavedOnboarding] = useState(false);
  const [isDraftRestored, setIsDraftRestored] = useState(false);
  const [isDraftBannerDismissed, setIsDraftBannerDismissed] = useState(false);

  const showToast = (text: string, type: "success" | "error" = "success") => {
    setFeedback({ type, text });
    if (type === "success") {
      setStepError(null);
    }
    setTimeout(() => setFeedback(null), 4000);
  };

  // Subscribed Capacity (Sq.Ft ceiling from active plan if subscribed)
  const [subscribedCapacity, setSubscribedCapacity] = useState<number>(0);

  // Rent Roll Subscription Form State (Cannot subscribe below totalPortfolioSqft)
  const [subscribeSqftInput, setSubscribeSqftInput] = useState<number>(0);
  const [subscribeBillingCycle, setSubscribeBillingCycle] = useState<"monthly" | "annual">("annual");
  const [subscribeBillingMonths, setSubscribeBillingMonths] = useState<number>(1);
  const [subscribeLoading, setSubscribeLoading] = useState(false);

  // Tracking last saved property and occupant in current workflow session
  const [lastSavedPropName, setLastSavedPropName] = useState<string>("");
  const [lastSavedOccupantName, setLastSavedOccupantName] = useState<string>("");

  // Generated Tenant Invite Link
  const [latestTenantInvite, setLatestTenantInvite] = useState<{
    name: string;
    email: string;
    phone?: string;
    link: string;
  } | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [isOwnerSubscribed, setIsOwnerSubscribed] = useState<boolean>(() => checkIsOwnerSubscribed());

  // Active Floor selected in Step 2 Floor Studio
  const [activeStudioFloor, setActiveStudioFloor] = useState<string>("0");

  // Subscription Gate Modal state (§20)
  const [subscriptionGateModalOpen, setSubscriptionGateModalOpen] = useState(false);
  const [subscriptionGateReason, setSubscriptionGateReason] = useState("");

  // Post-Contract Decision state (§20)
  const [postContractChoice, setPostContractChoice] = useState<"undecided" | "assign" | "self_managed">("undecided");

  // Warehouse Area Selection: Entire Facility vs Partial Sq.Ft (§10)
  const [warehouseLeaseChoice, setWarehouseLeaseChoice] = useState<"entire" | "partial">("entire");

  // Step 4: Existing vs New Tenant Mode & Document Auto-Fill State
  const [tenantOnboardingMode, setTenantOnboardingMode] = useState<"existing" | "new">("new");
  const [tenantDocCategory, setTenantDocCategory] = useState<"rent" | "maintenance" | "both">("both");
  const [uploadedTenantFileList, setUploadedTenantFileList] = useState<Array<{ name: string; size: number; category: string }>>([]);
  const [isUploadingTenantAgreement, setIsUploadingTenantAgreement] = useState(false);
  const [parsedTenantDocMeta, setParsedTenantDocMeta] = useState<{
    fileName: string;
    confidence: number;
    extractedFieldsCount: number;
    summaryHighlights: string[];
    category: string;
  } | null>(null);

  // Floor-wise space & area breakdown state for Step 1 (Single Building)
  const [floorBreakdown, setFloorBreakdown] = useState<Array<{ floorNumber: number; spaceName: string; areaSqft: string }>>([]);

  // Tower / Building breakdown state for Step 1 (Campus / Multiple Towers)
  const [towersBreakdown, setTowersBreakdown] = useState<Array<{
    id: string;
    name: string;
    floorsCount: string;
    areaSqft: string;
    gateOrAddress?: string;
  }>>([
    { id: "1", name: "Tower A", floorsCount: "5", areaSqft: "", gateOrAddress: "" },
    { id: "2", name: "Tower B", floorsCount: "5", areaSqft: "", gateOrAddress: "" },
  ]);

  // Step 6: Third-Party Management Delegation state (RR-40: Default to least privilege)
  const [delegationForm, setDelegationForm] = useState({
    propertyId: "",
    propertyName: "",
    managerType: "pm_company",
    managerName: "",
    managerEmail: "",
    managerPhone: "",
    managerUserRole: "property_manager" as "property_manager" | "org_admin",
    managerRights: {
      canEnrollTenants: true,
      canDraftContracts: true,
      contractExecution: false,
      canTerminateLeases: false,
      billingRuns: false,
      concessions: false,
      canRecordOfflinePayments: false,
      depositRefunds: false,
      canDemarcateSpaces: false,
      canLogCAM: true,
      canManageTickets: true,
      canExportRentRoll: false,
      canViewBankAccounts: false,
      maxMaintenanceSpend: 25000,
    },
  });
  const [latestManagerInvite, setLatestManagerInvite] = useState<{
    name: string;
    email: string;
    phone: string;
    role: string;
    propertyName: string;
    link: string;
  } | null>(null);
  const [copiedManagerInvite, setCopiedManagerInvite] = useState(false);
  const [selectedTenantBuilding, setSelectedTenantBuilding] = useState<string>("");
  const [selectedTenantFloor, setSelectedTenantFloor] = useState<string>("");
  const [selectedTenantFloors, setSelectedTenantFloors] = useState<string[]>([]);
  const [selectedTenantSuites, setSelectedTenantSuites] = useState<string[]>([]);
  const [selectedContractFloor, setSelectedContractFloor] = useState<string>("");

  // Billing SPV Entities
  const [billingEntities, setBillingEntities] = useState<string[]>([]);
  const [showPremisesEditor, setShowPremisesEditor] = useState(false);

  // Dropdown Master Collections
  const [propertiesList, setPropertiesList] = useState<Array<{ id: string; name: string; area?: number }>>([]);
  const [buildingsList, setBuildingsList] = useState<
    Array<{ id: string; name: string; propertyId?: string; floors?: number; totalAreaSqft?: number }>
  >([]);
  const [spacesList, setSpacesList] = useState<
    Array<{
      id: string;
      name: string;
      area: number;
      buildingId?: string;
      floorName?: string;
      unitType?: string;
      occupancyStatus?: string;
      fitoutCondition?: string;
      workstationsCount?: number | null;
      cabinsCount?: number | null;
      meetingRoomsCount?: number | null;
    }>
  >([]);
  const [tenantsList, setTenantsList] = useState<
    Array<{
      id: string;
      name: string;
      company?: string;
      companyType?: string;
      pan?: string;
      gstin?: string;
      cin?: string;
      billingAddress?: string;
      city?: string;
      state?: string;
      pincode?: string;
      signatoryName?: string;
      signatoryDesignation?: string;
      industrySector?: string;
      email?: string;
      phone?: string;
    }>
  >([]);
  const [orgTenantsList, setOrgTenantsList] = useState<
    Array<{
      id: string;
      name: string;
      company?: string;
      companyType?: string;
      pan?: string;
      gstin?: string;
      cin?: string;
      billingAddress?: string;
      city?: string;
      state?: string;
      pincode?: string;
      signatoryName?: string;
      signatoryDesignation?: string;
      industrySector?: string;
      email?: string;
      phone?: string;
      propertyId?: string;
      propertyName?: string;
    }>
  >([]);
  const [selectedExistingTenantGst, setSelectedExistingTenantGst] = useState<string>("");

  // Agreement Variance Review Modal State & Temporary Highlight
  const [varianceModalOpen, setVarianceModalOpen] = useState(false);
  const [agreementDifferences, setAgreementDifferences] = useState<AgreementDiffItem[]>([]);
  const [pendingAgreementData, setPendingAgreementData] = useState<any>(null);
  const [pendingAgreementFile, setPendingAgreementFile] = useState<string>("");
  const [changedFieldKeys, setChangedFieldKeys] = useState<Set<string>>(new Set());

  // Wrapper for setActiveTab to automatically clear temporary highlight on tab/stage change
  const setActiveTab = (tab: HierarchyTab) => {
    setChangedFieldKeys(new Set());
    setStepError(null);
    if (tab === "contract") {
      setContractForm((prev) => {
        const nextArea = prev.areaSqft || propForm.areaSqft || "";
        return {
          ...prev,
          fitoutDays: prev.fitoutDays || propForm.defaultFitoutDays || "",
          areaSqft: nextArea,
          monthlyRent: recalculateAreaRent(prev.billingModel, prev.ratePerSqft, nextArea, prev.monthlyRent),
        };
      });
    }
    setActiveTabState(tab);
  };

  // Helper to clear highlight for an individual field once clicked or focused
  const clearFieldHighlight = (key: string) => {
    if (changedFieldKeys.has(key)) {
      setChangedFieldKeys((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  };

  // Helper for dynamic temporary yellow highlight
  const getHighlightClass = (key: string, baseClass = "") => {
    if (changedFieldKeys.has(key)) {
      return `${baseClass} bg-amber-100/90 border-amber-500 ring-2 ring-amber-400 text-amber-950 font-bold transition-all duration-300`;
    }
    return baseClass;
  };

  // ──── 1. PROPERTY FORM (Enhanced Commercial Master & Delegation) ────
  const [propForm, setPropForm] = useState({
    existingPropId: "",
    propertyName: "",
    propertyCode: "",
    address: "",
    city: "",
    state: "",
    pincode: "",
    microMarket: "",
    areaSqft: "",
    totalSeats: "",
    propertyType: "Office",
    leasingModel: "single_tenant" as "single_tenant" | "multi_tenant",
    hasMultipleBuildings: false,
    buildingsCount: "1",
    floorsCount: "",
    wingsCount: "1",
    ownershipStructure: "pvt_ltd",
    spvName: "",
    panNumber: "",
    cinNumber: "",
    gstin: "",
    reraNumber: "",
    contactName: "",
    contactPhone: "",
    fitoutCondition: "Fully Furnished", // "Fully Furnished" | "Warm Shell" | "Bare Shell" | "Semi-Furnished"
    workstationsCount: "",
    cabinsCount: "",
    meetingRoomsCount: "",
    defaultFitoutDays: "",
    // Warehouse & Industrial Specifications
    warehouseClearHeight: "",
    warehouseDocksCount: "",
    warehouseFlooringType: "Laser Screed FM2 (5T/m²)",
    warehousePowerLoad: "",
    // Management Delegation ("if i want to assign it to some other or anything")
    hasDelegatedManager: false,
    managerType: "pm_company",
    managerName: "",
    managerEmail: "",
    managerUserRole: "property_manager" as "property_manager" | "org_admin",
    managerRights: {
      contractExecution: false,
      concessions: false,
      billingRuns: true,
      depositRefunds: false,
      maxMaintenanceSpend: 25000,
    },
  });

  const [availableCities, setAvailableCities] = useState<string[]>([]);
  const [copiedManagerLink, setCopiedManagerLink] = useState(false);
  const [propLat, setPropLat] = useState<number | null>(null);
  const [propLng, setPropLng] = useState<number | null>(null);

  // ──── 2. BUILDING FORM (3 Fields) ────
  const [bldgForm, setBldgForm] = useState({
    propertyId: "",
    buildingName: "",
    floorCount: "",
    buildingAddress: "",
  });

  // ──── 3. SPACE FORM (Enhanced Handover Specs) ────
  const [spaceForm, setSpaceForm] = useState({
    buildingId: "",
    spaceName: "",
    areaSqft: "",
    floorNumber: "",
    unitType: "Office",
    occupancyStatus: "vacant" as "vacant" | "occupied" | "occupied_self",
    fitoutDays: "",
    powerLoadKva: "",
    retailFrontageFt: "",
    clearHeightFt: "",
    fitoutCondition: "Fully Furnished",
    workstationsCount: "",
    cabinsCount: "",
    meetingRoomsCount: "",
  });
  const [showAddSpaceForm, setShowAddSpaceForm] = useState(false);
  const [addingUnitToFloor, setAddingUnitToFloor] = useState<number | null>(null);
  const [newUnitForm, setNewUnitForm] = useState({
    spaceName: "",
    areaSqft: "",
    unitType: "Office",
    occupancyStatus: "vacant" as "vacant" | "occupied",
    fitoutCondition: "Fully Furnished",
    workstationsCount: "",
    cabinsCount: "",
    meetingRoomsCount: "",
  });

  // ──── 4. TENANT FORM (Corporate & Signatory Master) ────
  const [tenantForm, setTenantForm] = useState({
    companyType: "pvt_ltd" as "pvt_ltd" | "public_ltd" | "llp" | "partnership" | "sole_proprietorship" | "trust_society",
    companyName: "",
    tradeName: "",
    industryType: "IT & Software",
    cinNumber: "",
    gst: "",
    pan: "",
    billingAddress: "",
    city: "",
    state: "",
    pincode: "",
    occupantName: "",
    email: "",
    phone: "",
    altContactName: "",
    altContactPhone: "",
    signatoryName: "",
    signatoryDesignation: "",
  });
  const [sameSignatoryContact, setSameSignatoryContact] = useState(true);

  // ──── 5. CONTRACT FORM (Comprehensive Commercial Terms) ────
  const [contractForm, setContractForm] = useState({
    occupantId: "",
    contractDirection: "receivable" as "receivable" | "payable",
    masterLandlordName: "",
    propertyId: "",
    buildingId: "",
    spaceId: "",
    startDate: "",
    endDate: "",
    areaSqft: "",
    // Pricing Model & Rates
    billingModel: "Area-based", // "Area-based" | "Seat-based" | "Fixed"
    ratePerSqft: "",
    ratePerSeat: "",
    seatCount: "",
    bareShellRate: "",
    fitoutRate: "",
    monthlyRent: "",
    // CAM Charges
    camType: "Per Sq.Ft", // "Per Sq.Ft" | "Fixed Monthly" | "Included" | "Actuals"
    camRate: "",
    camMonthly: "",
    // Electricity & Utilities Billing (Point 10)
    electricityBillingType: "sub_metered", // "sub_metered" | "free_24_7" | "free_days_fitout" | "direct_discom" | "fixed_monthly"
    gridRatePerKwh: "",
    dgBackupRatePerKwh: "",
    freeUtilityDays: "",
    fixedMonthlyUtility: "",
    hvacOperatingHours: "8:00 AM - 8:00 PM (Included in CAM)",
    hvacStartTime: "08:00",
    hvacEndTime: "20:00",
    hasOvertimeHvac: false,
    overtimeHvacRatePerHour: "",
    // Parking Allocations (Free vs Paid) - Left blank until detected or filled by user
    carParkingFreeSlots: "",
    carParkingPaidSlots: "",
    carParkingRate: "",
    twoWheelerFreeSlots: "",
    twoWheelerPaidSlots: "",
    twoWheelerRate: "",
    carParkingSlots: "",
    twoWheelerSlots: "",
    // Security Deposit & Period
    securityDeposit: "",
    depositMonths: "",
    fitoutDays: "",
    camPayableDuringFitout: false,
    lockInMonths: "",
    lockInCommencement: "handover" as "handover" | "rcd",
    lockInEndDate: "",
    lockInZeroExplicit: false,
    noticeDays: "",
    // Escalation
    escalationPct: "",
    escalationStartDate: "",
    escalationAnchor: "start" as "start" | "rcd",
    escalationFrequency: "Annual", // "Annual" | "Biannual" | "Triennial" | "Quarterly"
    // Statutory TDS Rules (Owner-Configurable Per Component)
    tdsEnabled: true,
    tdsPreset: "rent_only_194i" as TdsPresetMode,
    tdsRentPct: "10",
    tdsCamPct: "0",
    tdsParkingPct: "0",
    tdsUtilityPct: "0",
    // Legal & Statutory
    billingEntity: "",
    paymentTerms: "Due on 5th of month",
    stampDutySharing: "50:50 Shared",
    notes: "",
  });

  // Agreement Document Upload & Auto-Fill State
  const [isUploadingAgreement, setIsUploadingAgreement] = useState(false);
  const [parsedAgreementMeta, setParsedAgreementMeta] = useState<{
    fileName: string;
    confidence: number;
    extractedFieldsCount: number;
    summaryHighlights: string[];
  } | null>(null);

  // Helper to reset property form completely to a blank state for registering a new property
  const resetPropertyForm = () => {
    setPropForm({
      existingPropId: "",
      propertyName: "",
      propertyCode: "",
      address: "",
      city: "",
      state: "",
      pincode: "",
      microMarket: "",
      areaSqft: "",
      totalSeats: "",
      propertyType: "Office",
      leasingModel: "single_tenant" as "single_tenant" | "multi_tenant",
      hasMultipleBuildings: false,
      buildingsCount: "1",
      floorsCount: "",
      wingsCount: "1",
      ownershipStructure: "pvt_ltd",
      spvName: "",
      panNumber: "",
      cinNumber: "",
      gstin: "",
      reraNumber: "",
      contactName: "",
      contactPhone: "",
      fitoutCondition: "Fully Furnished",
      workstationsCount: "",
      cabinsCount: "",
      meetingRoomsCount: "",
      defaultFitoutDays: "",
      warehouseClearHeight: "",
      warehouseDocksCount: "",
      warehouseFlooringType: "Laser Screed FM2 (5T/m²)",
      warehousePowerLoad: "",
      hasDelegatedManager: false,
      managerType: "pm_company",
      managerName: "",
      managerEmail: "",
      managerUserRole: "property_manager" as "property_manager" | "org_admin",
      managerRights: {
        contractExecution: false,
        concessions: false,
        billingRuns: true,
        depositRefunds: false,
        maxMaintenanceSpend: 25000,
      },
    });
    setFloorBreakdown([]);
    setTowersBreakdown([
      { id: "1", name: "Tower A", floorsCount: "5", areaSqft: "", gateOrAddress: "" },
      { id: "2", name: "Tower B", floorsCount: "5", areaSqft: "", gateOrAddress: "" },
    ]);
    // RR-19 & RR-22: Reset downstream tenant, contract, and space selections so previous owner/property state never leaks
    setTenantOnboardingMode("new");
    setTenantForm(createEmptyTenantForm());
    setContractForm(createEmptyContractForm());
    setTenantsList([]);
    setOrgTenantsList([]);
    setSelectedExistingTenantGst("");
    setSelectedTenantSuites([]);
    setSelectedTenantFloor("");
    setSelectedContractFloor("");
    setSelectedTenantFloors([]);
    setSelectedTenantBuilding("");
    setLatestTenantInvite(null);
    setLatestManagerInvite(null);
    setStepError(null);
  };

  // Helper to optionally load details from onboarding if the user desires
  const handleLoadFromOnboarding = () => {
    if (typeof window === "undefined") return;
    const rawOb = localStorage.getItem("officex_onboarded_property_details");
    if (!rawOb) {
      showToast("No saved onboarding details found in this browser", "error");
      return;
    }
    try {
      const ob = JSON.parse(rawOb);
      const stateMatched = matchCanonicalIndianState(ob.state) || ob.state || "Karnataka";
      const citiesList = INDIAN_STATES_CITIES[stateMatched] || [];
      if (citiesList.length > 0) {
        setAvailableCities(citiesList);
      }
      setPropForm((prev) => ({
        ...prev,
        propertyName: ob.propertyName || "",
        propertyCode: ob.propertyCode || prev.propertyCode,
        propertyType: ob.propertyType || "Office",
        address: ob.address || "",
        city: ob.city || (citiesList.length > 0 ? citiesList[0] : "Bengaluru"),
        state: stateMatched,
        pincode: ob.pincode || "",
        microMarket: ob.microMarket || "",
        areaSqft: ob.areaSqft ? String(ob.areaSqft) : "",
        totalSeats: ob.totalSeats ? String(ob.totalSeats) : "",
        buildingsCount: ob.buildingsCount || ob.wingsCount ? String(ob.buildingsCount || ob.wingsCount) : "1",
        floorsCount: ob.floorsCount ? String(ob.floorsCount) : "1",
        wingsCount: ob.wingsCount ? String(ob.wingsCount) : "1",
        ownershipStructure: ob.ownershipStructure || "pvt_ltd",
        spvName: ob.spvName || ob.companyName || "",
        panNumber: ob.panNumber || "",
        cinNumber: ob.cinNumber || "",
        gstin: ob.gstin || "",
        reraNumber: ob.reraNumber || "",
        fitoutCondition: ob.fitoutCondition || "Fully Furnished",
        workstationsCount: ob.workstationsCount ? String(ob.workstationsCount) : "",
        cabinsCount: ob.cabinsCount ? String(ob.cabinsCount) : "",
        meetingRoomsCount: ob.meetingRoomsCount ? String(ob.meetingRoomsCount) : "",
        defaultFitoutDays: ob.defaultFitoutDays ? String(ob.defaultFitoutDays) : "",
        contactName: ob.contactName || "",
        contactPhone: ob.contactPhone || "",
      }));
      showToast("✓ Loaded details from onboarding");
    } catch {
      showToast("Failed to parse onboarding details", "error");
    }
  };

  // Sync, restore draft, and load dropdowns when modal opens
  useEffect(() => {
    if (isOpen) {
      setFeedback(null);
      setShowPremisesEditor(false);

      const isOpeningBlankPropertyTab =
        initialTab === "property" && !initialPropertyId && !initialSpaceId && !initialOccupantId;

      // Check if there is an active wizard draft saved in localStorage matching this property/context
      const draft = getWizardDraft();
      const draftMatchesTarget = isOpeningBlankPropertyTab
        ? Boolean(
            draft &&
              !draft.propForm?.existingPropId &&
              draft.activeTab === "property" &&
              draft.propForm?.propertyName?.trim()
          )
        : Boolean(
            draft &&
              ((!initialPropertyId && !initialSpaceId && !initialOccupantId) ||
                (initialPropertyId &&
                  (draft.initialPropertyId === initialPropertyId ||
                    draft.propForm?.existingPropId === initialPropertyId ||
                    draft.contractForm?.propertyId === initialPropertyId)) ||
                (initialSpaceId && draft.preloadSpaceId === initialSpaceId) ||
                (initialOccupantId && draft.contractForm?.occupantId === initialOccupantId))
          );
      const hasDraftData = Boolean(
        draft &&
          draftMatchesTarget &&
          (draft.activeTab !== "property" ||
            draft.propForm?.propertyName?.trim() ||
            draft.tenantForm?.companyName?.trim() ||
            draft.tenantForm?.occupantName?.trim())
      );

      if (hasDraftData && draft) {
        if (!initialTab || initialTab === "property") {
          if (draft.activeTab) setActiveTabState(draft.activeTab);
        } else {
          setActiveTabState(initialTab);
        }
        if (draft.propForm) setPropForm((prev) => ({ ...prev, ...draft.propForm }));
        if (draft.floorBreakdown && draft.floorBreakdown.length > 0) setFloorBreakdown(draft.floorBreakdown);
        if (draft.towersBreakdown && draft.towersBreakdown.length > 0) setTowersBreakdown(draft.towersBreakdown);
        if (draft.bldgForm) setBldgForm((prev) => ({ ...prev, ...draft.bldgForm }));
        if (draft.spaceForm) setSpaceForm((prev) => ({ ...prev, ...draft.spaceForm }));
        if (draft.tenantForm) setTenantForm((prev) => ({ ...prev, ...draft.tenantForm }));
        if (draft.contractForm) {
          setContractForm((prev) => {
            const merged = { ...prev, ...draft.contractForm };
            if (merged.startDate && merged.endDate && !merged.lockInZeroExplicit) {
              const synced = syncContractLockIn({
                startDate: merged.startDate,
                endDate: merged.endDate,
                fitoutDays: merged.fitoutDays,
                lockInCommencement: merged.lockInCommencement,
                currentLockInMonths: merged.lockInMonths,
                explicitZero: false,
              });
              merged.lockInMonths =
                synced.lockInMonths > 0 || merged.lockInZeroExplicit
                  ? String(synced.lockInMonths)
                  : "";
              merged.lockInEndDate = synced.lockInEndDate;
            }
            return merged;
          });
        }
        if (draft.selectedTenantSuites && draft.selectedTenantSuites.length > 0) setSelectedTenantSuites(draft.selectedTenantSuites);
        if (draft.selectedTenantFloor) setSelectedTenantFloor(draft.selectedTenantFloor);
        if (draft.selectedContractFloor) setSelectedContractFloor(draft.selectedContractFloor);
        if (draft.selectedTenantBuilding) setSelectedTenantBuilding(draft.selectedTenantBuilding);
        if (draft.activeStudioFloor) setActiveStudioFloor(draft.activeStudioFloor);
        if (draft.tenantOnboardingMode) setTenantOnboardingMode(draft.tenantOnboardingMode);
        if (draft.lastSavedPropName) setLastSavedPropName(draft.lastSavedPropName);
        if (draft.lastSavedOccupantName) setLastSavedOccupantName(draft.lastSavedOccupantName);
        setIsDraftRestored(true);
        loadHierarchyDropdowns({ skipPropFormHydration: isOpeningBlankPropertyTab });
      } else {
        if (isOpeningBlankPropertyTab && draft) {
          clearWizardDraft();
        }
        setActiveTabState(initialTab);
        setLatestTenantInvite(null);
        setLatestManagerInvite(null);
        setSelectedTenantFloor("");
        setSelectedContractFloor("");
        setSelectedTenantFloors([]);
        setSelectedTenantSuites([]);
        if (isOpeningBlankPropertyTab) {
          resetPropertyForm();
          setLastSavedPropName("");
          setLastSavedOccupantName("");
        } else if (initialPropertyId && contractForm.propertyId && initialPropertyId !== contractForm.propertyId) {
          setTenantForm(createEmptyTenantForm());
          setContractForm({ ...createEmptyContractForm(), propertyId: initialPropertyId });
          setTenantsList([]);
    setOrgTenantsList([]);
    setSelectedExistingTenantGst("");
          setStepError(null);
        }
        setIsDraftRestored(false);
        loadHierarchyDropdowns({ skipPropFormHydration: isOpeningBlankPropertyTab });
      }

      if (typeof window !== "undefined") {
        // Check if saved onboarding details exist for optional 1-click import
        const rawOb = localStorage.getItem("officex_onboarded_property_details");
        setHasSavedOnboarding(Boolean(rawOb));

        // Update Subscription Status
        const isSub = checkIsOwnerSubscribed();
        setIsOwnerSubscribed(isSub);

        // Subscribed Capacity (strictly 0 if not subscribed)
        const storedCap = Number(localStorage.getItem("officex_subscribed_sqft"));
        const storedPlan = (localStorage.getItem("officex_subscription_plan") || localStorage.getItem("officex_selected_plan") || "").toLowerCase();
        let planCap = 0;
        if (isSub) {
          if (storedCap && !isNaN(storedCap) && storedCap > 0) {
            planCap = storedCap;
          } else if (storedPlan === "commercial-suite") {
            planCap = storedCap > 0 ? storedCap : 500000;
          } else if (storedPlan === "starter") {
            planCap = 50000;
          } else if (storedPlan === "techpark" || storedPlan === "growth" || storedPlan === "campus") {
            planCap = 250000;
          } else if (storedPlan === "reit-mega" || storedPlan === "enterprise") {
            planCap = 500000000;
          } else {
            planCap = 500000;
          }
        } else {
          planCap = 0;
        }
        setSubscribedCapacity(planCap);

        // Async fetch exact quota from DB
        const userEmail = (localStorage.getItem("officex_user_email") || "").toLowerCase().trim();
        if (userEmail) {
          fetch('/api/subscription/status', { headers: { 'x-user-email': userEmail } })
            .then((r) => r.json())
            .then((d) => {
              if (d?.subscribed && Number(d.subscribed_sqft) > 0) {
                setSubscribedCapacity(Number(d.subscribed_sqft));
                localStorage.setItem("officex_subscribed_sqft", String(d.subscribed_sqft));
                setIsOwnerSubscribed(true);
              } else if (!d?.subscribed) {
                setSubscribedCapacity(0);
                setIsOwnerSubscribed(false);
                localStorage.removeItem("officex_subscription");
                localStorage.removeItem("officex_subscription_status");
                localStorage.removeItem("officex_owner_subscribed");
                localStorage.removeItem("officex_rentroll_subscribed");
              }
            })
            .catch(() => {});
        }
      }
    } else {
      setIsDraftRestored(false);
    }
  }, [isOpen, initialTab, initialSpaceId, initialPropertyId, initialOccupantId]);

  useEffect(() => {
    const updateSubStatus = () => {
      setIsOwnerSubscribed(checkIsOwnerSubscribed());
    };
    updateSubStatus();
    if (typeof window !== "undefined") {
      window.addEventListener("focus", updateSubStatus);
      window.addEventListener("storage", updateSubStatus);
      return () => {
        window.removeEventListener("focus", updateSubStatus);
        window.removeEventListener("storage", updateSubStatus);
      };
    }
  }, []);

  // Auto-save draft on form changes
  useEffect(() => {
    if (!isOpen) return;

    // Check if there is anything to save
    const hasAnyContent = Boolean(
      propForm.propertyName?.trim() ||
      tenantForm.companyName?.trim() ||
      tenantForm.occupantName?.trim() ||
      activeTab !== "property"
    );

    if (!hasAnyContent) return;

    const timer = setTimeout(() => {
      saveWizardDraft({
        isOpen: true,
        activeTab,
        initialTab,
        preloadSpaceId: initialSpaceId,
        initialPropertyId,
        propForm,
        floorBreakdown,
        towersBreakdown,
        bldgForm,
        spaceForm,
        tenantForm,
        contractForm,
        selectedTenantSuites,
        selectedTenantFloor,
        selectedContractFloor,
        selectedTenantBuilding,
        activeStudioFloor,
        tenantOnboardingMode,
        lastSavedPropName,
        lastSavedOccupantName,
      });
    }, 350);

    return () => clearTimeout(timer);
  }, [
    isOpen,
    activeTab,
    initialTab,
    initialSpaceId,
    initialPropertyId,
    propForm,
    floorBreakdown,
    towersBreakdown,
    bldgForm,
    spaceForm,
    tenantForm,
    contractForm,
    selectedTenantSuites,
    selectedTenantFloor,
    selectedContractFloor,
    selectedTenantBuilding,
    activeStudioFloor,
    tenantOnboardingMode,
    lastSavedPropName,
    lastSavedOccupantName,
  ]);

  // Ensure unmounting (module switch, tab navigation) marks draft as closed
  useEffect(() => {
    return () => {
      setWizardDraftOpen(false);
    };
  }, []);

  const handleModalClose = () => {
    setWizardDraftOpen(false);
    onClose();
  };

  // Escape key listener to close cleanly and clear draft open state (RR-13)
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        handleModalClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen]);

  const handleDiscardDraft = () => {
    clearWizardDraft();
    resetPropertyForm();
    setFloorBreakdown([]);
    setTowersBreakdown([]);
    setSpaceForm({
      buildingId: "",
      spaceName: "",
      areaSqft: "",
      floorNumber: "",
      unitType: "Office",
      occupancyStatus: "vacant",
      fitoutDays: "",
      powerLoadKva: "",
      retailFrontageFt: "",
      clearHeightFt: "",
      fitoutCondition: "Fully Furnished",
      workstationsCount: "",
      cabinsCount: "",
      meetingRoomsCount: "",
    });
    setTenantOnboardingMode("new");
    setTenantForm(createEmptyTenantForm());
    setContractForm(createEmptyContractForm());
    setTenantsList([]);
    setOrgTenantsList([]);
    setSelectedExistingTenantGst("");
    setSelectedTenantSuites([]);
    setSelectedTenantFloor("");
    setSelectedContractFloor("");
    setSelectedTenantBuilding("");
    setActiveTabState("property");
    setIsDraftRestored(false);
    setStepError(null);
    showToast("✓ Draft cleared. Starting fresh from Step 1.");
  };

  const loadHierarchyDropdowns = async (opts?: { skipPropFormHydration?: boolean; propertyIdOverride?: string; preserveStep1Config?: boolean }) => {
    try {
      const authHeaders = getClientAuthHeaders();

      // 1. Fetch properties, buildings, and spaces together to resolve property + full Step 1 hydration
      const [pRes, bRes, sRes] = await Promise.all([
        fetch("/api/rent-roll/properties", { headers: authHeaders }),
        fetch("/api/buildings", { headers: authHeaders }),
        fetch("/api/spaces", { headers: authHeaders }),
      ]);

      let rawProps: any[] = [];
      let pArr: Array<{ id: string; name: string; area: number }> = [];
      if (pRes.ok) {
        const pData = await pRes.json();
        rawProps = Array.isArray(pData.data) ? pData.data : [];
        pArr = rawProps.map((p: any) => ({
          id: p.id,
          name: p.property_name,
          area: Number(p.total_leasable_area_sqft || p.area_sqft || 0),
        }));
        setPropertiesList(pArr);
      }

      let bArr: Array<{ id: string; name: string; propertyId?: string; floors?: number; totalAreaSqft?: number }> = [];
      if (bRes.ok) {
        const bData = await bRes.json();
        bArr = (Array.isArray(bData.data) ? bData.data : []).map((b: any) => ({
          id: b.id,
          name: b.building_name,
          propertyId: b.property_id,
          floors: b.floors ? Number(b.floors) : 1,
          totalAreaSqft: b.total_area_sqft ? Number(b.total_area_sqft) : 0,
        }));
        setBuildingsList(bArr);
      }

      let sArr: any[] = [];
      if (sRes.ok) {
        const sData = await sRes.json();
        sArr = (Array.isArray(sData.data) ? sData.data : []).map((s: any) => ({
          id: s.id,
          name: s.space_name || s.space_code,
          area: Number(s.chargeable_area_sqft || s.area_sqft || 0),
          buildingId: s.building_id,
          floorName: s.floor_name || s.floor_label || "",
          unitType: s.space_type || "office",
          occupancyStatus: s.occupancy_status || "vacant",
          fitoutCondition: s.fitout_condition || "Fully Furnished",
          workstationsCount: s.workstations_count !== undefined && s.workstations_count !== null ? Number(s.workstations_count) : null,
          cabinsCount: s.cabins_count !== undefined && s.cabins_count !== null ? Number(s.cabins_count) : null,
          meetingRoomsCount: s.meeting_rooms_count !== undefined && s.meeting_rooms_count !== null ? Number(s.meeting_rooms_count) : null,
        }));
        setSpacesList(sArr);
      }

      const matchedSpace = initialSpaceId ? sArr.find((s) => s.id === initialSpaceId) : null;
      const matchedSpaceBldg = matchedSpace ? bArr.find((b) => b.id === matchedSpace.buildingId) : null;
      const skipPropHydration = Boolean(opts?.skipPropFormHydration);
      const targetPropId = skipPropHydration
        ? ""
        : opts?.propertyIdOverride ||
          initialPropertyId ||
          matchedSpaceBldg?.propertyId ||
          propForm.existingPropId ||
          (pArr.length === 1 ? pArr[0].id : "");

      const matchedRawProp = targetPropId ? rawProps.find((p: any) => p.id === targetPropId) : null;
      const shouldHydrateStep1PropForm = Boolean(
        !skipPropHydration &&
          !opts?.preserveStep1Config &&
          matchedRawProp &&
          (initialPropertyId || matchedSpaceBldg?.propertyId || propForm.existingPropId)
      );
      if (matchedRawProp) {
        const propBldgs = bArr.filter((b) => b.propertyId === matchedRawProp.id);
        const propBldgIds = new Set(propBldgs.map((b) => b.id));
        const propSpaces = sArr.filter((s) => s.buildingId && propBldgIds.has(s.buildingId));

        const inferredFloors = propBldgs.length > 0
          ? Math.max(...propBldgs.map((b) => Number(b.floors) || 1))
          : 1;
        const propTotalAreaNum = Number(matchedRawProp.total_leasable_area_sqft || matchedRawProp.area_sqft || 0);
        const totalSpacesAllocated = propSpaces.reduce((acc, s) => acc + (s.area || 0), 0);

        const hasEntireSpace = propSpaces.some(
          (s) =>
            s.unitType === "entire_building" ||
            /entire|all\s*floors|whole/i.test(s.floorName || "") ||
            /entire\s*(building|facility)/i.test(s.name || "")
        );
        const inferredLeasingModel: "single_tenant" | "multi_tenant" = hasEntireSpace
          ? "single_tenant"
          : propSpaces.length > 1 ||
            propBldgs.length > 1 ||
            inferredFloors > 1 ||
            (propSpaces.length === 1 && propTotalAreaNum > 0 && totalSpacesAllocated < propTotalAreaNum * 0.95)
          ? "multi_tenant"
          : "single_tenant";

        const hydratedCity = matchedRawProp.city || "";
        const hydratedState = matchCanonicalIndianState(matchedRawProp.state) || matchedRawProp.state || "";
        if (hydratedState && INDIAN_STATES_CITIES[hydratedState]) {
          setAvailableCities(INDIAN_STATES_CITIES[hydratedState]);
        }

        const spvVal = matchedRawProp.spv_name || "";
        if (spvVal) {
          setBillingEntities((prev) => Array.from(new Set([spvVal, ...prev])));
        }

        if (shouldHydrateStep1PropForm) {
          setPropForm((prev) => ({
            ...prev,
            existingPropId: matchedRawProp.id,
            propertyName: matchedRawProp.property_name || prev.propertyName,
            propertyCode: matchedRawProp.property_code || prev.propertyCode,
            address: matchedRawProp.address || matchedRawProp.address_line1 || prev.address,
            city: hydratedCity || prev.city,
            state: hydratedState || prev.state,
            pincode: matchedRawProp.postal_code || matchedRawProp.pincode || prev.pincode,
            areaSqft: String(Number(matchedRawProp.total_leasable_area_sqft || matchedRawProp.area_sqft || 0) || prev.areaSqft || ""),
            totalSeats: matchedRawProp.total_leasable_seats ? String(matchedRawProp.total_leasable_seats) : prev.totalSeats,
            propertyType: normalizeDisplayPropertyType(matchedRawProp.property_type) || prev.propertyType,
            leasingModel:
              propForm.existingPropId === matchedRawProp.id && prev.leasingModel === "multi_tenant" && !hasEntireSpace
                ? "multi_tenant"
                : inferredLeasingModel,
            hasMultipleBuildings: propBldgs.length > 1,
            buildingsCount: String(Math.max(1, propBldgs.length)),
            floorsCount: String(inferredFloors),
            ownershipStructure: matchedRawProp.ownership_type || prev.ownershipStructure,
            spvName: spvVal || prev.spvName,
            panNumber: matchedRawProp.pan || prev.panNumber,
            cinNumber: matchedRawProp.cin || prev.cinNumber,
            gstin: matchedRawProp.gstin || prev.gstin,
            contactName: matchedRawProp.primary_contact_name || matchedRawProp.contact_name || prev.contactName,
            contactPhone: matchedRawProp.primary_contact_phone || matchedRawProp.contact_phone || prev.contactPhone,
            fitoutCondition: matchedRawProp.fitout_condition || prev.fitoutCondition,
            defaultFitoutDays: matchedRawProp.default_fitout_days ? String(matchedRawProp.default_fitout_days) : prev.defaultFitoutDays,
            workstationsCount: matchedRawProp.workstations_count !== undefined && matchedRawProp.workstations_count !== null ? String(matchedRawProp.workstations_count) : prev.workstationsCount,
            cabinsCount: matchedRawProp.cabins_count !== undefined && matchedRawProp.cabins_count !== null ? String(matchedRawProp.cabins_count) : prev.cabinsCount,
          }));

          if (propBldgs.length > 1) {
            setTowersBreakdown(
              propBldgs.map((b, idx) => ({
                id: b.id || String(idx + 1),
                name: b.name,
                floorsCount: String(b.floors || 1),
                areaSqft: String(b.totalAreaSqft || ""),
                gateOrAddress: "",
              }))
            );
          }

          if (
            propSpaces.length > 0 &&
            !hasEntireSpace &&
            propForm.existingPropId !== matchedRawProp.id
          ) {
            const flMap = new Map<number, { floorNumber: number; spaceName: string; areaSqft: string }>();
            const equalFloorShare =
              propTotalAreaNum > 0 && inferredFloors > 0 ? Math.floor(propTotalAreaNum / inferredFloors) : 0;
            for (const sp of propSpaces) {
              const flNum = extractFloorNumberFromSpace(sp);
              if (!flMap.has(flNum)) {
                flMap.set(flNum, {
                  floorNumber: flNum,
                  spaceName: sp.floorName || formatFloorName(flNum),
                  areaSqft: String(sp.area || 0),
                });
              } else {
                const cur = flMap.get(flNum)!;
                cur.areaSqft = String((Number(cur.areaSqft) || 0) + (sp.area || 0));
              }
            }
            if (equalFloorShare > 0) {
              flMap.forEach((entry) => {
                if (Number(entry.areaSqft) < equalFloorShare && totalSpacesAllocated <= propTotalAreaNum) {
                  entry.areaSqft = String(equalFloorShare);
                }
              });
            }
            setFloorBreakdown(Array.from(flMap.values()).sort((a, b) => a.floorNumber - b.floorNumber));
          }
        }

        const primaryBldgId = matchedSpace?.buildingId || propBldgs[0]?.id || "";
        const propBldgIdSet = new Set(propBldgs.map((b) => b.id));
        const belongsToActiveProp = (bId?: string) => Boolean(bId && propBldgIdSet.has(bId));
        setSpaceForm((prev) => ({
          ...prev,
          buildingId: belongsToActiveProp(prev.buildingId) ? prev.buildingId : primaryBldgId,
        }));
        setSelectedTenantBuilding((prev) => (belongsToActiveProp(prev) ? prev : primaryBldgId));
        setBldgForm((prev) => ({ ...prev, propertyId: matchedRawProp.id }));
        setContractForm((prev) => ({
          ...prev,
          propertyId: matchedRawProp.id,
          buildingId: belongsToActiveProp(prev.buildingId) ? prev.buildingId : primaryBldgId,
          billingEntity: prev.billingEntity || spvVal || matchedRawProp.primary_contact_name || "",
          fitoutDays:
            prev.fitoutDays ||
            (matchedRawProp.default_fitout_days ? String(matchedRawProp.default_fitout_days) : ""),
        }));
      } else {
        setSpaceForm((prev) => ({ ...prev, buildingId: "" }));
        setSelectedTenantBuilding("");
        setContractForm((prev) => ({ ...prev, propertyId: "", buildingId: "", spaceId: "" }));
      }

      if (matchedSpace) {
        const nextAreaStr = String(matchedSpace.area || "");
        setContractForm((prev) => ({
          ...prev,
          spaceId: matchedSpace.id,
          areaSqft: nextAreaStr,
          monthlyRent: recalculateAreaRent(prev.billingModel, prev.ratePerSqft, nextAreaStr, prev.monthlyRent),
          buildingId: matchedSpace.buildingId || prev.buildingId,
        }));
        setSelectedTenantSuites([matchedSpace.id]);
        const flRaw = (matchedSpace.floorName || "").trim();
        const spNameRaw = (matchedSpace.name || "").trim();
        const isEntireBuilding =
          matchedSpace.unitType === "entire_building" ||
          /entire|all\s*floors|whole/i.test(flRaw) ||
          /entire\s*(building|facility)/i.test(spNameRaw);

        if (isEntireBuilding) {
          setSelectedTenantFloor("all");
          setSelectedContractFloor("all");
          setSelectedTenantFloors([]);
        } else if (flRaw) {
          const flNum = flRaw.match(/\d+/);
          const fl = flNum ? flNum[0] : (/\bground\b|\bbay\b|\bshed\b|^g$/i.test(flRaw) ? "0" : "");
          if (fl) {
            setSelectedTenantFloor(fl);
            setSelectedContractFloor(fl);
            setSelectedTenantFloors([fl]);
          }
        }
        if (matchedSpace.buildingId) {
          setSelectedTenantBuilding(matchedSpace.buildingId);
        }
      } else if (targetPropId && sArr.length > 0 && !contractForm.spaceId && !skipPropHydration) {
        const propScopedSpaces = sArr.filter(
          (s) => bArr.find((b) => b.id === s.buildingId)?.propertyId === targetPropId
        );
        if (propScopedSpaces.length > 0) {
          const nextAreaStr = String(propScopedSpaces[0].area || "");
          setContractForm((prev) => ({
            ...prev,
            spaceId: propScopedSpaces[0].id,
            buildingId: propScopedSpaces[0].buildingId || prev.buildingId,
            areaSqft: nextAreaStr,
            monthlyRent: recalculateAreaRent(prev.billingModel, prev.ratePerSqft, nextAreaStr, prev.monthlyRent),
          }));
        }
      }

      // 4. Fetch tenants strictly scoped to targetPropId AND owner-portfolio directory for cross-building linking (RR-19 & RR-35)
      const tenantQueryParam = targetPropId
        ? `?property_id=${encodeURIComponent(targetPropId)}`
        : "?property_id=none";
      const mapTenantRow = (t: any) => ({
        id: t.id,
        name: t.tenant_name || t.trade_name,
        company: t.trade_name,
        companyType: t.company_type || (t.occupant_type === "individual" ? "sole_proprietorship" : "pvt_ltd"),
        pan: t.pan || "",
        gstin: t.gstin || "",
        cin: t.cin_number || "",
        billingAddress: t.billing_address || t.address || "",
        city: t.city || "",
        state: t.state || "",
        pincode: t.pincode || t.postal_code || "",
        signatoryName: t.signatory_name || "",
        signatoryDesignation: t.signatory_designation || "",
        industrySector: t.industry_sector || "IT & Software",
        email: t.email || "",
        phone: t.phone || "",
        altContactName: t.alt_contact_name || "",
        altContactPhone: t.alt_contact_phone || "",
        propertyId: t.property_id || "",
        propertyName: t.property_name || "",
      });

      const [tRes, dirRes] = await Promise.all([
        fetch(`/api/rent-roll/tenants${tenantQueryParam}`, { headers: authHeaders }),
        targetPropId
          ? fetch(`/api/rent-roll/tenants?property_id=${encodeURIComponent(targetPropId)}&include_org_directory=1`, { headers: authHeaders })
          : Promise.resolve(null),
      ]);

      if (dirRes && dirRes.ok) {
        const dirData = await dirRes.json();
        const dirArr = (Array.isArray(dirData.data) ? dirData.data : []).map(mapTenantRow);
        setOrgTenantsList(dirArr);
      } else {
        setOrgTenantsList([]);
      }

      if (tRes.ok) {
        const tData = await tRes.json();
        const tArr = (Array.isArray(tData.data) ? tData.data : []).map(mapTenantRow);
        setTenantsList(tArr);
        if (tArr.length > 0 && targetPropId) {
          const matchedInitTenant = initialOccupantId
            ? tArr.find((t: any) => t.id === initialOccupantId)
            : null;
          setContractForm((prev) => {
            const keepExisting = prev.occupantId && tArr.some((t: any) => t.id === prev.occupantId);
            return {
              ...prev,
              occupantId: matchedInitTenant
                ? matchedInitTenant.id
                : keepExisting
                ? prev.occupantId
                : tArr[0].id,
            };
          });
        } else if (!contractForm.occupantId) {
          setContractForm((prev) => ({ ...prev, occupantId: "" }));
        }
      }
    } catch {
      // Non-blocking fallback
    }
  };

  // Dynamic floor count change handler for Step 1 — asset-type aware!
  const handleFloorsCountChange = (countStr: string) => {
    setPropForm((prev) => ({ ...prev, floorsCount: countStr }));
    const count = parseInt(countStr, 10);
    const isSingle = isSingleLevelAssetType(propForm.propertyType);

    // Negative numbers or invalid text
    if (isNaN(count) || count < 0 || (!isSingle && count === 0)) {
      setFloorBreakdown([]);
      return;
    }

    const totalArea = Number(propForm.areaSqft) || 0;

    // Single-level warehouse / industrial Ground level (0 upper floors or 1 ground level)
    if (isSingle && (count === 0 || count === 1)) {
      setFloorBreakdown([
        {
          floorNumber: 0,
          spaceName: propForm.propertyName.trim() ? `${propForm.propertyName.trim()} Main Bay` : "Main Warehouse Bay",
          areaSqft: totalArea > 0 ? String(totalArea) : "",
        },
      ]);
      return;
    }

    const maxFloors = Math.min(count, 50);
    const perFloor = totalArea > 0 ? Math.floor(totalArea / maxFloors) : 0;
    const remainder = totalArea > 0 ? totalArea - perFloor * maxFloors : 0;

    setFloorBreakdown((prev) => {
      const next = [];
      for (let i = 0; i < maxFloors; i++) {
        const existing = prev.find((f) => f.floorNumber === i);
        let defaultName = isSingle
          ? (i === 0 ? "Ground Level - Main Bay" : i === 1 ? "Mezzanine Storage Level" : `Warehouse Level ${i}`)
          : formatFloorName(i);
        next.push(
          existing && existing.areaSqft && Number(existing.areaSqft) > 0
            ? existing
            : {
                floorNumber: i,
                spaceName: defaultName,
                areaSqft: totalArea > 0 ? String(i === 0 ? perFloor + remainder : perFloor) : "",
              }
        );
      }
      return next;
    });
  };

  // Helper to handle asset type switch and auto-adjust levels and terminology
  const handlePropertyTypeChange = (newType: string) => {
    const isNowSingle = isSingleLevelAssetType(newType);
    const totalArea = Number(propForm.areaSqft) || 0;

    let updatedFloors = propForm.floorsCount;
    if (isNowSingle) {
      if (!updatedFloors || updatedFloors === "1") {
        updatedFloors = "0";
      }
      setPropForm((prev) => ({
        ...prev,
        propertyType: newType,
        floorsCount: updatedFloors,
        fitoutCondition: prev.fitoutCondition === "Fully Furnished" ? "Bare Shell" : prev.fitoutCondition,
      }));

      // Immediately allocate the full area to the Ground Warehouse Bay
      setFloorBreakdown([
        {
          floorNumber: 0,
          spaceName: propForm.propertyName.trim() ? `${propForm.propertyName.trim()} Main Bay` : "Main Warehouse Bay",
          areaSqft: totalArea > 0 ? String(totalArea) : "",
        },
      ]);
    } else {
      if (!updatedFloors || updatedFloors === "0") {
        updatedFloors = "1";
      }
      setPropForm((prev) => ({
        ...prev,
        propertyType: newType,
        floorsCount: updatedFloors,
      }));

      const count = parseInt(updatedFloors, 10) || 1;
      const perFloor = totalArea > 0 ? Math.floor(totalArea / count) : 0;
      const remainder = totalArea > 0 ? totalArea - perFloor * count : 0;

      const next = [];
      for (let i = 0; i < count; i++) {
        next.push({
          floorNumber: i,
          spaceName: formatFloorName(i),
          areaSqft: totalArea > 0 ? String(i === 0 ? perFloor + remainder : perFloor) : "",
        });
      }
      setFloorBreakdown(next);
    }
  };

  // Helper to update total area and automatically sync across floors/levels (unrestricted entry per user rule)
  const handleAreaSqftChange = (newAreaStr: string) => {
    setPropForm((prev) => ({ ...prev, areaSqft: newAreaStr }));

    const isSingle = isSingleLevelAssetType(propForm.propertyType);
    const count = parseInt(propForm.floorsCount, 10);
    const totalArea = Number(newAreaStr) || 0;

    // Single-level warehouse / industrial Ground level allocation
    if (isSingle && (count === 0 || count === 1 || isNaN(count)) && totalArea > 0) {
      setFloorBreakdown([
        {
          floorNumber: 0,
          spaceName: propForm.propertyName.trim() ? `${propForm.propertyName.trim()} Main Bay` : "Main Warehouse Bay",
          areaSqft: String(totalArea),
        },
      ]);
      return;
    }

    if (count > 0 && totalArea > 0) {
      const maxFloors = Math.min(count, 50);
      const perFloor = Math.floor(totalArea / maxFloors);
      const remainder = totalArea - perFloor * maxFloors;
      setFloorBreakdown((prev) => {
        if (prev.length === 0) {
          const next = [];
          for (let i = 0; i < maxFloors; i++) {
            let defaultName = isSingle
              ? (i === 0 ? "Ground Level - Main Bay" : i === 1 ? "Mezzanine Storage Level" : `Warehouse Level ${i}`)
              : formatFloorName(i);
            next.push({
              floorNumber: i,
              spaceName: defaultName,
              areaSqft: String(i === 0 ? perFloor + remainder : perFloor),
            });
          }
          return next;
        }
        return prev.map((f, idx) => ({
          ...f,
          areaSqft: String(idx === 0 ? perFloor + remainder : perFloor),
        }));
      });
    }
  };

  // Helper to auto-distribute total leasable area equally across floors in Step 1
  const autoDistributeFloorArea = () => {
    const totalArea = Number(propForm.areaSqft);
    if (!totalArea || totalArea <= 0 || floorBreakdown.length === 0) {
      showToast("Please enter Total Leasable Area first", "error");
      return;
    }
    const count = floorBreakdown.length;
    const perFloor = Math.floor(totalArea / count);
    const remainder = totalArea - perFloor * count;
    setFloorBreakdown((prev) =>
      prev.map((f, idx) => ({
        ...f,
        areaSqft: String(idx === 0 ? perFloor + remainder : perFloor),
      }))
    );
    showToast(`✓ Distributed ${totalArea.toLocaleString("en-IN")} Sq.Ft equally across ${count} floors!`);
  };

  // Helper to handle change in number of towers for campus
  const handleBuildingsCountChange = (countStr: string) => {
    setPropForm((prev) => ({ ...prev, buildingsCount: countStr }));
    const count = parseInt(countStr, 10);
    if (isNaN(count) || count <= 0) return;
    const targetCount = Math.min(Math.max(count, 1), 20);
    const totalArea = Number(propForm.areaSqft) || 0;
    const perTower = totalArea > 0 ? Math.floor(totalArea / targetCount) : 0;
    const remainder = totalArea > 0 ? totalArea - perTower * targetCount : 0;
    const defaultFloors = propForm.floorsCount || "5";

    setTowersBreakdown((prev) => {
      const next = [];
      const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
      for (let i = 0; i < targetCount; i++) {
        const letter = alphabet[i] || `${i + 1}`;
        const defaultName = `Tower ${letter}`;
        const existing = prev[i];
        next.push({
          id: existing?.id || String(i + 1),
          name: existing?.name || defaultName,
          floorsCount: existing?.floorsCount || defaultFloors,
          areaSqft: totalArea > 0 ? String(i === 0 ? perTower + remainder : perTower) : existing?.areaSqft || "",
          gateOrAddress: existing?.gateOrAddress || "",
        });
      }
      return next;
    });
  };

  // Helper to add a tower to the campus
  const handleAddTower = () => {
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    const nextIdx = towersBreakdown.length;
    const letter = alphabet[nextIdx] || `${nextIdx + 1}`;
    const totalArea = Number(propForm.areaSqft) || 0;
    const newTower = {
      id: Date.now().toString(),
      name: `Tower ${letter}`,
      floorsCount: propForm.floorsCount || "5",
      areaSqft: "",
      gateOrAddress: "",
    };
    const nextTowers = [...towersBreakdown, newTower];
    setTowersBreakdown(nextTowers);
    setPropForm((prev) => ({ ...prev, buildingsCount: String(nextTowers.length) }));
    if (totalArea > 0) {
      const perTower = Math.floor(totalArea / nextTowers.length);
      const remainder = totalArea - perTower * nextTowers.length;
      setTowersBreakdown(
        nextTowers.map((t, i) => ({
          ...t,
          areaSqft: String(i === 0 ? perTower + remainder : perTower),
        }))
      );
    }
  };

  // Helper to remove a tower from the campus
  const handleRemoveTower = (idxToRemove: number) => {
    if (towersBreakdown.length <= 1) {
      showToast("A campus property must have at least 1 tower/building.", "error");
      return;
    }
    const nextTowers = towersBreakdown.filter((_, i) => i !== idxToRemove);
    setTowersBreakdown(nextTowers);
    setPropForm((prev) => ({ ...prev, buildingsCount: String(nextTowers.length) }));
    const totalArea = Number(propForm.areaSqft) || 0;
    if (totalArea > 0) {
      const perTower = Math.floor(totalArea / nextTowers.length);
      const remainder = totalArea - perTower * nextTowers.length;
      setTowersBreakdown(
        nextTowers.map((t, i) => ({
          ...t,
          areaSqft: String(i === 0 ? perTower + remainder : perTower),
        }))
      );
    }
  };

  // Helper to auto-distribute total leasable area equally across towers in Step 1
  const autoDistributeTowerArea = () => {
    const totalArea = Number(propForm.areaSqft);
    if (!totalArea || totalArea <= 0 || towersBreakdown.length === 0) {
      showToast("Please enter Total Leasable Area first", "error");
      return;
    }
    const count = towersBreakdown.length;
    const perTower = Math.floor(totalArea / count);
    const remainder = totalArea - perTower * count;
    setTowersBreakdown((prev) =>
      prev.map((t, idx) => ({
        ...t,
        areaSqft: String(idx === 0 ? perTower + remainder : perTower),
      }))
    );
    showToast(`✓ Distributed ${totalArea.toLocaleString("en-IN")} Sq.Ft equally across ${count} towers!`);
  };

  // Handler for Step 6 Third-Party Delegation
  const handleSaveDelegation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkIsOwnerSubscribed()) {
      setSubscriptionGateReason("Assign Property Management to External Agency");
      setSubscriptionGateModalOpen(true);
      return;
    }
    if (!delegationForm.managerName.trim()) {
      showToast("Please enter Assignee / Manager Name", "error");
      return;
    }
    if (!delegationForm.managerEmail.trim()) {
      showToast("Please enter Manager Email Address", "error");
      return;
    }
    if (!delegationForm.managerPhone.trim()) {
      showToast("Please enter Manager WhatsApp / Contact Phone Number", "error");
      return;
    }
    const targetPropId =
      contractForm.propertyId ||
      propForm.existingPropId ||
      delegationForm.propertyId ||
      propertiesList[0]?.id ||
      "";
    const targetPropName =
      (propertiesList.find((p) => p.id === targetPropId)?.name) ||
      delegationForm.propertyName ||
      propForm.propertyName ||
      lastSavedPropName ||
      "Commercial Property";

    const origin = getCanonicalAppUrl();
    const ownerBrand =
      (typeof window !== "undefined" &&
        (localStorage.getItem("officex_company_name") || localStorage.getItem("officex_brand_name"))) ||
      "Commercial Asset Owner";
    const subActive = checkIsOwnerSubscribed();

    // RR-12, RR-27, RR-40: Persist authoritative delegation & rights_config to DB property record, then issue invite link
    const authHeaders = getClientAuthHeaders();
    if (targetPropId) {
      const mr = delegationForm.managerRights;
      const mappedRightsConfig = {
        leaseIssuance: mr.contractExecution ? "full_authority" : "requires_approval",
        concessionLimit: mr.concessions ? 20 : 0,
        monthlyInvoicing: mr.billingRuns ? "full_authority" : "restricted",
        depositRefunds: mr.depositRefunds ? "full_authority" : "requires_approval",
        spendingThreshold: Number(mr.maxMaintenanceSpend) || 25000,
        utilitySubmetering: mr.canLogCAM ? "allowed" : "restricted",
        evictionNotice: mr.canTerminateLeases ? "delegated" : "owner_only",
      };
      try {
        const patchRes = await fetch(`/api/rent-roll/properties/${targetPropId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", ...authHeaders },
          body: JSON.stringify({
            has_delegated_manager: true,
            manager_name: delegationForm.managerName.trim(),
            manager_email: delegationForm.managerEmail.trim().toLowerCase(),
            manager_phone: delegationForm.managerPhone.trim(),
            manager_type: delegationForm.managerType,
            manager_rights: JSON.stringify(mr),
            delegation_scope: "whole_property",
            rights_config: mappedRightsConfig,
          }),
        });
        if (!patchRes.ok) {
          const errJson = await patchRes.json().catch(() => ({}));
          showToast(errJson.error || "Failed to save property delegation.", "error");
          return;
        }
      } catch (patchErr) {
        console.warn("Property delegation PATCH notice:", patchErr);
      }
    }

    let link = "";
    try {
      const inviteRes = await fetch("/api/invitations", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
          name: delegationForm.managerName.trim(),
          email: delegationForm.managerEmail.trim(),
          role: delegationForm.managerUserRole,
          entityType: delegationForm.managerType,
          rights: delegationForm.managerRights,
          propertyName: targetPropName,
          propertyId: targetPropId,
          ownerSubscribed: subActive,
          ownerName: ownerBrand,
          area: propForm.areaSqft || "",
        }),
      });
      const inviteJson = await inviteRes.json();
      if (inviteJson.data?.inviteLink) {
        link = inviteJson.data.inviteLink;
      }
    } catch (e) {
      console.warn("Server delegation API notice:", e);
    }

    if (!link) {
      link = `${origin}/invite?role=${encodeURIComponent(delegationForm.managerType)}&mgr=${encodeURIComponent(delegationForm.managerName.trim())}&prop=${encodeURIComponent(targetPropName)}&owner=${encodeURIComponent(ownerBrand)}&owner_sub=${subActive ? "1" : "0"}`;
    }

    // Store in localStorage
    if (typeof window !== "undefined") {
      const currentAssigns = JSON.parse(localStorage.getItem("officex_property_assignments") || "{}");
      const assignObj = {
        name: delegationForm.managerName.trim(),
        email: delegationForm.managerEmail.trim(),
        phone: delegationForm.managerPhone.trim(),
        type: delegationForm.managerType,
        userRole: delegationForm.managerUserRole,
        rights: delegationForm.managerRights,
        assignedAt: new Date().toISOString(),
      };
      currentAssigns[targetPropName] = assignObj;
      if (targetPropId) currentAssigns[targetPropId] = assignObj;
      localStorage.setItem("officex_property_assignments", JSON.stringify(currentAssigns));
      localStorage.setItem("officex_has_manager", "true");
      localStorage.setItem("officex_manage_mode", "delegated");
      localStorage.setItem("officex_manager_name", delegationForm.managerName.trim());
      localStorage.setItem("officex_manager_email", delegationForm.managerEmail.trim());
      localStorage.setItem("officex_manager_type", delegationForm.managerType);
      localStorage.setItem("officex_manager_activation_link", link);
    }

    setLatestManagerInvite({
      name: delegationForm.managerName.trim(),
      email: delegationForm.managerEmail.trim(),
      phone: delegationForm.managerPhone.trim(),
      role: delegationForm.managerType,
      propertyName: targetPropName,
      link,
    });

    showToast(`✓ Management assigned to ${delegationForm.managerName}! Portal invite link generated.`);
  };

  // Geographic state change handler
  const handleStateChange = (newState: string) => {
    const matched = matchCanonicalIndianState(newState) || newState;
    const cities = INDIAN_STATES_CITIES[matched] || [];
    setAvailableCities(cities);
    setPropForm((prev) => ({
      ...prev,
      state: matched,
      city: cities[0] || prev.city,
    }));
  };

  // Google Maps Address Selection with automatic city/state/pincode mapping
  const handleAddressSelect = (res: AddressAutofillResult) => {
    const fullText = res.streetAddress || res.fullAddress || propForm.address;
    const parsed = parseLocationFromAddress(fullText);

    const rawState = res.state || parsed.state || "";
    const matchedState = matchCanonicalIndianState(rawState) || rawState;
    let finalState = matchedState || "";

    let finalCity = res.city || parsed.city || "";
    if (finalCity && finalState) {
      finalCity = matchCanonicalIndianCity(finalState, finalCity) || finalCity;
    }

    // Cross-inference if one is known
    if (finalState && !finalCity) {
      const stateCities = INDIAN_STATES_CITIES[finalState] || [];
      if (stateCities.length > 0) finalCity = stateCities[0];
    } else if (finalCity && !finalState) {
      for (const [st, cList] of Object.entries(INDIAN_STATES_CITIES)) {
        if (cList.some((c) => c.toLowerCase() === finalCity.toLowerCase())) {
          finalState = st;
          break;
        }
      }
    }

    const cities = finalState ? (INDIAN_STATES_CITIES[finalState] || []) : [];

    if (finalCity && !cities.includes(finalCity)) {
      setAvailableCities([finalCity, ...cities]);
    } else {
      setAvailableCities(cities);
    }

    if (res.latitude && res.longitude) {
      setPropLat(res.latitude);
      setPropLng(res.longitude);
    }

    setPropForm((prev) => ({
      ...prev,
      address: fullText,
      state: finalState || prev.state,
      city: finalCity || prev.city,
      pincode: res.pincode || parsed.pincode || prev.pincode,
      microMarket: res.microMarket || parsed.microMarket || prev.microMarket,
    }));
  };

  const getManagerActivationLink = () => {
    const origin = getCanonicalAppUrl();
    const propName = propForm.propertyName.trim() || "Commercial Property";
    const ownerName =
      (typeof window !== "undefined" &&
        (localStorage.getItem("officex_company_name") || localStorage.getItem("officex_brand_name"))) ||
      "Commercial Property Owner";
    const subActive = checkIsOwnerSubscribed();
    return `${origin}/invite?role=${encodeURIComponent(propForm.managerType || "pm_company")}&mgr=${encodeURIComponent(propForm.managerName.trim())}&prop=${encodeURIComponent(propName)}&owner=${encodeURIComponent(ownerName)}&owner_sub=${subActive ? "1" : "0"}&invite=act_${Date.now()}`;
  };

  // ──── SUBMIT 1: PROPERTY MASTER ────
  const handleSaveProperty = async (e: React.FormEvent, isVacantOnly = false) => {
    e.preventDefault();
    setStepError(null);
    if (!propForm.propertyName.trim()) {
      const msg = "Property Name is required";
      setStepError({ tab: "property", text: msg });
      showToast(msg, "error");
      return;
    }

    const uniqueCodeToUse =
      propForm.propertyCode.trim() ||
      generateUniquePropertyCode(propForm.propertyName.trim(), propertiesList.map((p) => p.name));

    const enteredArea = Number(propForm.areaSqft) || 0;
    if (enteredArea <= 0) {
      const msg = "Please enter a valid Total Leasable Area for the property";
      setStepError({ tab: "property", text: msg });
      showToast(msg, "error");
      return;
    }

    // Auto-balance single-tenant floors
    if (propForm.leasingModel === "single_tenant" && enteredArea > 0 && floorBreakdown.length > 0) {
      const flCount = floorBreakdown.length;
      const each = Math.floor(enteredArea / flCount);
      const rem = enteredArea - each * flCount;
      floorBreakdown.forEach((fl, idx) => {
        fl.areaSqft = String(each + (idx === 0 ? rem : 0));
      });
    }

    // Capacity Sanity: Floor schedule cannot exceed total property leasable area
    if (propForm.leasingModel !== "single_tenant" && floorBreakdown.length > 0) {
      const sumFloorArea = floorBreakdown.reduce((sum, fl) => sum + (Number(fl.areaSqft) || 0), 0);
      if (sumFloorArea > enteredArea) {
        const msg = `Area mismatch: Sum of floor spaces (${sumFloorArea.toLocaleString("en-IN")} Sq.Ft) exceeds Total Property Area (${enteredArea.toLocaleString("en-IN")} Sq.Ft). Please adjust floor breakdown.`;
        setStepError({ tab: "property", text: msg });
        showToast(msg, "error");
        return;
      }
    }

    // Portfolio Area Quota Check for subscribed accounts with an active licensed capacity ceiling
    const isSub = checkIsOwnerSubscribed();
    if (isSub && subscribedCapacity > 0) {
      const currentPortfolioArea = propertiesList
        .filter((p) => p.id !== propForm.existingPropId)
        .reduce((acc, p) => acc + (Number(p.area) || 0), 0);
      const projectedTotalArea = currentPortfolioArea + enteredArea;
      if (projectedTotalArea > subscribedCapacity) {
        const excess = projectedTotalArea - subscribedCapacity;
        showToast(
          `Hard Stop: Portfolio Quota Exceeded! Your active plan allows up to ${subscribedCapacity.toLocaleString("en-IN")} Sq.Ft. Currently managing ${currentPortfolioArea.toLocaleString("en-IN")} Sq.Ft. Adding this property (${enteredArea.toLocaleString("en-IN")} Sq.Ft) exceeds capacity by ${excess.toLocaleString("en-IN")} Sq.Ft. Saving this property is blocked until quota is upgraded.`,
          "error"
        );
        setSubscriptionGateReason("Portfolio Area Quota Exceeded");
        setSubscriptionGateModalOpen(true);
        return;
      }
    }
    setLoading(true);
    try {
      const authHeaders = getClientAuthHeaders();

      // Pre-validate legal tax identifiers (PAN, GSTIN, CIN)
      if (propForm.panNumber.trim() || propForm.gstin.trim() || propForm.cinNumber.trim()) {
        try {
          const valRes = await fetch("/api/auth/validate-tax-id", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...authHeaders,
            },
            body: JSON.stringify({
              pan: propForm.panNumber.trim(),
              gstin: propForm.gstin.trim(),
              cin: propForm.cinNumber.trim(),
              ownershipType: propForm.ownershipStructure,
              targetType: "organization",
              orgId: authHeaders["x-org-id"] || undefined,
            }),
          });
          const valData = await valRes.json();
          if (!valRes.ok || !valData.valid) {
            const msg = valData.error || "Tax identifier validation failed";
            setStepError({ tab: "property", text: msg });
            showToast(msg, "error");
            setLoading(false);
            return;
          }
        } catch {
          // If network issue, allow route handler to perform primary check
        }
      }

      const res = await fetch("/api/rent-roll/properties", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders,
        },
        body: JSON.stringify({
          id: propForm.existingPropId || undefined,
          property_name: propForm.propertyName.trim(),
          property_code: uniqueCodeToUse,
          address_line1: propForm.address.trim(),
          city: (propForm.city.trim() || parseLocationFromAddress(propForm.address).city || ""),
          state: (propForm.state.trim() || parseLocationFromAddress(propForm.address).state || ""),
          postal_code: propForm.pincode.trim() || parseLocationFromAddress(propForm.address).pincode || undefined,
          property_type: propForm.propertyType.toLowerCase().replace(/\s+/g, "_"),
          total_leasable_area_sqft: enteredArea,
          floors_count: Number(propForm.floorsCount) || 1,
          buildings_count: propForm.hasMultipleBuildings
            ? Math.max(Number(propForm.buildingsCount) || 0, towersBreakdown.length || 2)
            : Number(propForm.buildingsCount) || 1,
          has_multiple_buildings: propForm.hasMultipleBuildings,
          skip_auto_building: propForm.hasMultipleBuildings,
          towers: propForm.hasMultipleBuildings ? towersBreakdown : undefined,
          primary_contact_name: propForm.contactName.trim(),
          primary_contact_phone: propForm.contactPhone.trim(),
          ownership_type: propForm.ownershipStructure,
          spv_name: propForm.spvName.trim(),
          pan: propForm.panNumber.trim().toUpperCase(),
          cin: propForm.cinNumber.trim().toUpperCase(),
          gstin: propForm.gstin.trim().toUpperCase(),
          fitout_condition: propForm.fitoutCondition,
          default_fitout_days: propForm.defaultFitoutDays,
          workstations_count: propForm.workstationsCount ? Number(propForm.workstationsCount) : null,
          cabins_count: propForm.cabinsCount ? Number(propForm.cabinsCount) : null,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        clearWizardDraft();
        const effectivePropId: string = data.data?.id || propForm.existingPropId;
        setLastSavedPropName(propForm.propertyName.trim());
        setPropForm((prev) => ({ ...prev, propertyCode: uniqueCodeToUse, existingPropId: effectivePropId }));
        showToast(`✓ Property "${propForm.propertyName}" (${uniqueCodeToUse}) registered successfully!`);
        
        // Sync local storage active property & registered lists
        if (typeof window !== "undefined") {
          localStorage.setItem("officex_active_property", propForm.propertyName);
          window.dispatchEvent(new Event("officex-rent-roll-updated"));

          if (propForm.contactName && propForm.contactName.trim() && /[a-zA-Z]/.test(propForm.contactName)) {
            const enteredContact = propForm.contactName.trim();
            localStorage.setItem("officex_user_name", enteredContact);
            sessionStorage.setItem("officex_user_name", enteredContact);
            window.dispatchEvent(new CustomEvent("officex_auth_change", { detail: { user: { name: enteredContact } } }));
          }
          const reg = JSON.parse(localStorage.getItem("officex_registered_property_names") || "[]");
          if (!reg.includes(propForm.propertyName)) {
            reg.push(propForm.propertyName);
            localStorage.setItem("officex_registered_property_names", JSON.stringify(reg));
          }

          if (effectivePropId) {
            const regIds = JSON.parse(localStorage.getItem("officex_registered_property_ids") || "[]");
            if (!regIds.includes(effectivePropId)) {
              regIds.push(effectivePropId);
              localStorage.setItem("officex_registered_property_ids", JSON.stringify(regIds));
            }
            setBldgForm((prev) => ({ ...prev, propertyId: effectivePropId }));
            setContractForm((prev) => {
              const switchingProperty = prev.propertyId !== effectivePropId;
              const base = switchingProperty ? createEmptyContractForm() : prev;
              const nextAreaStr = switchingProperty ? propForm.areaSqft : (prev.areaSqft || propForm.areaSqft);
              return {
                ...base,
                propertyId: effectivePropId,
                areaSqft: nextAreaStr,
                monthlyRent: recalculateAreaRent(base.billingModel, base.ratePerSqft, nextAreaStr, base.monthlyRent),
              };
            });
            if (contractForm.propertyId !== effectivePropId) {
              setTenantForm(createEmptyTenantForm());
              setTenantsList([]);
    setOrgTenantsList([]);
    setSelectedExistingTenantGst("");
              setSelectedTenantSuites([]);
              setSelectedTenantFloor("");
              setSelectedContractFloor("");
              setSelectedTenantFloors([]);
              setSelectedTenantBuilding("");
              setActiveStudioFloor("0");
              setSpaceForm((prev) => ({
                ...prev,
                buildingId: "",
                floorNumber: "0",
                spaceName: "",
                areaSqft: "",
                unitType: "Office",
                occupancyStatus: "vacant",
                fitoutCondition: propForm.fitoutCondition || "Fully Furnished",
                workstationsCount: "",
                cabinsCount: "",
                meetingRoomsCount: "",
              }));
            }
            setDelegationForm((prev) => ({ ...prev, propertyId: effectivePropId, propertyName: propForm.propertyName.trim() }));
          }

          // Auto-provision building(s) & floor spaces based on architecture
          if (effectivePropId) {
            try {
              const bRes = await fetch("/api/buildings", { headers: authHeaders });
              const bData = bRes.ok ? await bRes.json() : { data: [] };
              const existingBldgs = Array.isArray(bData.data) ? bData.data.filter((b: any) => b.property_id === effectivePropId) : [];

              if (propForm.hasMultipleBuildings && towersBreakdown.length > 0) {
                // Track existing building_codes to avoid unique [property_id, building_code] collisions on edit
                const usedBldgCodes = new Set(
                  existingBldgs
                    .map((b: any) => String(b.building_code || "").trim().toUpperCase())
                    .filter(Boolean)
                );
                let nextSuffix = 1;
                const allocateUniqueBldgCode = () => {
                  let candidate = `BLD-${uniqueCodeToUse}-${nextSuffix}`;
                  while (usedBldgCodes.has(candidate.toUpperCase())) {
                    nextSuffix++;
                    candidate = `BLD-${uniqueCodeToUse}-${nextSuffix}`;
                  }
                  usedBldgCodes.add(candidate.toUpperCase());
                  nextSuffix++;
                  return candidate;
                };

                let firstTowerBldgId = "";
                // Provision each tower in campus
                for (let i = 0; i < towersBreakdown.length; i++) {
                  const tower = towersBreakdown[i];
                  const towerName = tower.name.trim() || `Tower ${String.fromCharCode(65 + i)}`;
                  const towerFloors = Number(tower.floorsCount) || 1;
                  const towerArea = Number(tower.areaSqft) || 0;
                  const towerAddress = tower.gateOrAddress?.trim() || propForm.address.trim();

                  let targetBldgId = existingBldgs.find((b: any) => b.building_name?.toLowerCase() === towerName.toLowerCase())?.id;
                  if (!targetBldgId) {
                    const newBldRes = await fetch("/api/buildings", {
                      method: "POST",
                      headers: { "Content-Type": "application/json", ...authHeaders },
                      body: JSON.stringify({
                        building_name: towerName,
                        building_code: allocateUniqueBldgCode(),
                        property_id: effectivePropId,
                        floors: towerFloors,
                        total_area_sqft: towerArea,
                        building_address: towerAddress,
                      }),
                    });
                    if (newBldRes.ok) {
                      const nbData = await newBldRes.json();
                      targetBldgId = nbData.data?.id;
                    }
                  }
                  if (i === 0 && targetBldgId) {
                    firstTowerBldgId = targetBldgId;
                  }

                  // Only auto-create space if skipping the space step completely (e.g. single-level asset)
                  const shouldSkipForTower = Boolean(
                    propForm.floorsCount === "0" &&
                    towerFloors <= 1
                  );
                  if (targetBldgId && towerFloors > 0 && shouldSkipForTower) {
                    const perFloorArea = towerArea > 0 ? Math.floor(towerArea / towerFloors) : 0;
                    for (let f = 0; f < towerFloors; f++) {
                      const isG = f === 0;
                      const flName = isG ? "Ground Floor" : formatFloorName(f);
                      const codeSuffix = isG ? "G" : `F${f}`;
                      await fetch("/api/spaces", {
                        method: "POST",
                        headers: { "Content-Type": "application/json", ...authHeaders },
                        body: JSON.stringify({
                          space_name: `${towerName} - ${flName}`,
                          space_code: `SP-${uniqueCodeToUse}-T${i + 1}-${codeSuffix}`,
                          building_id: targetBldgId,
                          chargeable_area_sqft: perFloorArea || 1000,
                          floor_name: flName,
                          space_type: "suite",
                          occupancy_status: "vacant",
                          fitout_condition: propForm.fitoutCondition || "Warm Shell",
                          default_fitout_days: propForm.defaultFitoutDays || "",
                        }),
                      }).catch(() => {});
                    }
                  }
                }
                const resolvedPrimaryTowerId = firstTowerBldgId || existingBldgs[0]?.id || "";
                if (resolvedPrimaryTowerId) {
                  setSpaceForm((prev) => ({ ...prev, buildingId: resolvedPrimaryTowerId, floorNumber: "0" }));
                  setContractForm((prev) => ({ ...prev, buildingId: resolvedPrimaryTowerId }));
                  setSelectedTenantBuilding(resolvedPrimaryTowerId);
                  setActiveStudioFloor("0");
                }
              } else if (floorBreakdown.length > 0) {
                // Single Standalone Building / Facility auto-provisioning
                let targetBldgId = existingBldgs[0]?.id;
                const isSingle = isSingleLevelAssetType(propForm.propertyType);
                if (!targetBldgId) {
                  const newBldRes = await fetch("/api/buildings", {
                    method: "POST",
                    headers: { "Content-Type": "application/json", ...authHeaders },
                    body: JSON.stringify({
                      building_name: isSingle
                        ? `${propForm.propertyName.trim()} Main Facility`
                        : `${propForm.propertyName.trim()} Main Tower`,
                      building_code: `BLD-${uniqueCodeToUse}-01`,
                      property_id: effectivePropId,
                      floors: Math.max(1, Number(propForm.floorsCount) || floorBreakdown.length || 1),
                      total_area_sqft: Number(propForm.areaSqft) || 0,
                    }),
                  });
                  if (newBldRes.ok) {
                    const nbData = await newBldRes.json();
                    targetBldgId = nbData.data?.id;
                  }
                }

                if (targetBldgId) {
                  setSpaceForm((prev) => ({ ...prev, buildingId: targetBldgId }));
                  setContractForm((prev) => ({ ...prev, buildingId: targetBldgId }));
                  // Only auto-create space if skipping the space step completely (e.g. single-level asset).
                  // For multi-floor properties, Step 2 is where the user custom configures units.
                  const shouldAutoCreateSpaces = Boolean(
                    propForm.floorsCount === "0" &&
                    !propForm.hasMultipleBuildings &&
                    floorBreakdown.length <= 1
                  );
                  if (shouldAutoCreateSpaces) {
                    for (const fl of floorBreakdown) {
                      const flArea = Number(fl.areaSqft) || 0;
                      if (flArea > 0) {
                        const isGround = fl.floorNumber === 0;
                        const floorName = isGround ? "Ground Floor" : formatFloorName(fl.floorNumber);
                        const defaultName = isSingle
                          ? (isGround ? "Main Warehouse Bay" : `Warehouse Level ${fl.floorNumber}`)
                          : (isGround ? "Ground Floor" : formatFloorName(fl.floorNumber));
                        const codeSuffix = isGround ? "G" : `F${fl.floorNumber}`;

                        await fetch("/api/spaces", {
                          method: "POST",
                          headers: { "Content-Type": "application/json", ...authHeaders },
                          body: JSON.stringify({
                            space_name: fl.spaceName.trim() || defaultName,
                            space_code: `SP-${uniqueCodeToUse}-${codeSuffix}`,
                            building_id: targetBldgId,
                            chargeable_area_sqft: flArea,
                            floor_name: floorName,
                            space_type: isSingle ? "entire_building" : "suite",
                            occupancy_status: "vacant",
                            fitout_condition: propForm.fitoutCondition || "Warm Shell",
                            default_fitout_days: propForm.defaultFitoutDays || "",
                          }),
                        }).catch(() => {});
                      }
                    }
                  }
                }
              }
            } catch {
              // Non-blocking auto-provisioning
            }
          }

          // Handle Manager Delegation / Assignment
          if (propForm.hasDelegatedManager && propForm.managerName.trim()) {
            const currentAssigns = JSON.parse(localStorage.getItem("officex_property_assignments") || "{}");
            const assignObj = {
              name: propForm.managerName.trim(),
              email: propForm.managerEmail.trim(),
              type: propForm.managerType || "pm_company",
              userRole: propForm.managerUserRole || "property_manager",
              rights: propForm.managerRights,
              assignedAt: new Date().toISOString(),
            };
            currentAssigns[propForm.propertyName.trim()] = assignObj;
            if (effectivePropId) {
              currentAssigns[effectivePropId] = assignObj;
            }
            localStorage.setItem("officex_property_assignments", JSON.stringify(currentAssigns));
            localStorage.setItem("officex_has_manager", "true");
            localStorage.setItem("officex_manage_mode", "delegated");
            localStorage.setItem("officex_manager_name", propForm.managerName.trim());
            localStorage.setItem("officex_manager_email", propForm.managerEmail.trim());
            localStorage.setItem("officex_manager_type", propForm.managerType || "pm_company");
            if (propForm.managerUserRole) {
              localStorage.setItem("officex_manager_user_role", propForm.managerUserRole);
            }
            const link = getManagerActivationLink();
            localStorage.setItem("officex_manager_activation_link", link);
          } else if (!propForm.hasDelegatedManager) {
            const currentAssigns = JSON.parse(localStorage.getItem("officex_property_assignments") || "{}");
            delete currentAssigns[propForm.propertyName.trim()];
            if (effectivePropId) {
              delete currentAssigns[effectivePropId];
            }
            localStorage.setItem("officex_property_assignments", JSON.stringify(currentAssigns));
            if (Object.keys(currentAssigns).length === 0) {
              localStorage.setItem("officex_manage_mode", "self");
            }
          }

          // Persist complete property details snapshot
          const snapshot = {
            propertyName: propForm.propertyName.trim(),
            propertyCode: propForm.propertyCode.trim(),
            propertyType: propForm.propertyType,
            areaSqft: enteredArea,
            floorsCount: Number(propForm.floorsCount) || 1,
            wingsCount: Number(propForm.wingsCount) || 1,
            totalSeats: Number(propForm.totalSeats) || 0,
            address: propForm.address.trim(),
            city: propForm.city.trim(),
            state: propForm.state.trim(),
            pincode: propForm.pincode.trim(),
            microMarket: propForm.microMarket.trim(),
            ownershipStructure: propForm.ownershipStructure,
            spvName: propForm.spvName.trim(),
            panNumber: propForm.panNumber.trim(),
            cinNumber: propForm.cinNumber.trim(),
            gstin: propForm.gstin.trim(),
            reraNumber: propForm.reraNumber.trim(),
            fitoutCondition: propForm.fitoutCondition,
            workstationsCount: propForm.workstationsCount,
            cabinsCount: propForm.cabinsCount,
            meetingRoomsCount: propForm.meetingRoomsCount,
            defaultFitoutDays: propForm.defaultFitoutDays,
            warehouseClearHeight: propForm.warehouseClearHeight.trim(),
            warehouseDocksCount: propForm.warehouseDocksCount.trim(),
            warehouseFlooringType: propForm.warehouseFlooringType.trim(),
            warehousePowerLoad: propForm.warehousePowerLoad.trim(),
            contactName: propForm.contactName.trim(),
            contactPhone: propForm.contactPhone.trim(),
            hasDelegatedManager: propForm.hasDelegatedManager,
            managerType: propForm.managerType,
            managerName: propForm.managerName.trim(),
            managerEmail: propForm.managerEmail.trim(),
            managerUserRole: propForm.managerUserRole,
            managerRights: propForm.managerRights,
          };
          localStorage.setItem("officex_onboarded_property_details", JSON.stringify(snapshot));
          localStorage.setItem("officex_rentroll_onboarded", "true");
          localStorage.setItem("officex_onboarding_completed", "1");
          sessionStorage.setItem("officex_onboarding_completed", "1");
          document.cookie = "officex_onboarding_completed=1; path=/; max-age=2592000; SameSite=Lax";
        }

        // Auto-fill SPV in Step 5 & tenant billing address with property address
        if (propForm.spvName.trim()) {
          setBillingEntities((prev) => Array.from(new Set([...prev, propForm.spvName.trim()])));
          setContractForm((prev) => ({
            ...prev,
            billingEntity: prev.billingEntity || propForm.spvName.trim(),
          }));
        }

        // If single_tenant, auto-provision entire building space(s) and jump directly to Tenant tab
        if (propForm.leasingModel === "single_tenant" && effectivePropId) {
          try {
            const bRes = await fetch("/api/buildings", { headers: authHeaders });
            const bData = bRes.ok ? await bRes.json() : { data: [] };
            const existingBldgs = Array.isArray(bData.data) ? bData.data.filter((b: any) => b.property_id === effectivePropId) : [];

            if (existingBldgs.length > 0) {
              const targetTowers = existingBldgs.length > 1 ? existingBldgs : [existingBldgs[0]];
              for (let ti = 0; ti < targetTowers.length; ti++) {
                const bRow = targetTowers[ti];
                const bldgId = bRow.id;
                const alreadyHasEntire = spacesList.some(
                  (s) =>
                    s.buildingId === bldgId &&
                    (s.unitType === "entire_building" || /entire\s*(building|facility)/i.test(s.name || ""))
                );
                if (alreadyHasEntire) continue;

                const towerAreaNum =
                  targetTowers.length > 1
                    ? (Number(bRow.total_area_sqft) > 0
                        ? Number(bRow.total_area_sqft)
                        : Math.round(enteredArea / targetTowers.length))
                    : enteredArea;
                const labelPrefix =
                  targetTowers.length > 1
                    ? (bRow.building_name || `Tower ${ti + 1}`)
                    : propForm.propertyName.trim();
                const spCode =
                  targetTowers.length > 1
                    ? `SP-${uniqueCodeToUse}-T${ti + 1}-ALL`
                    : `SP-${uniqueCodeToUse}-ALL`;

                const entireSpaceRes = await fetch("/api/spaces", {
                  method: "POST",
                  headers: { "Content-Type": "application/json", ...authHeaders },
                  body: JSON.stringify({
                    space_name: `${labelPrefix} - Entire Building`,
                    space_code: spCode,
                    building_id: bldgId,
                    chargeable_area_sqft: towerAreaNum,
                    floor_name: "Entire Facility",
                    space_type: "entire_building",
                    occupancy_status: "vacant",
                    fitout_condition: propForm.fitoutCondition || "Fully Furnished",
                    default_fitout_days: propForm.defaultFitoutDays || "",
                  }),
                });
                if (entireSpaceRes.ok && ti === 0) {
                  const spData = await entireSpaceRes.json();
                  if (spData?.data?.id) {
                    setContractForm((prev) => ({
                      ...prev,
                      propertyId: effectivePropId,
                      buildingId: bldgId,
                      spaceId: spData.data.id,
                      areaSqft: String(enteredArea),
                    }));
                  }
                }
              }
            }
          } catch (e) {
            console.error("Error creating single-tenant space:", e);
          }
          if (isVacantOnly) {
            clearWizardDraft();
            resetPropertyForm();
            showToast(`✓ Property "${propForm.propertyName.trim()}" registered successfully as Vacant Asset!`);
            await loadHierarchyDropdowns();
            onSuccess?.();
            onClose();
            return;
          }
          await loadHierarchyDropdowns({ propertyIdOverride: effectivePropId });
          setActiveTab("tenant");
          return;
        }

        if (isVacantOnly) {
          clearWizardDraft();
          resetPropertyForm();
          showToast(`✓ Property "${propForm.propertyName.trim()}" registered successfully as Vacant Asset!`);
          await loadHierarchyDropdowns();
          onSuccess?.();
          onClose();
          return;
        }

        await loadHierarchyDropdowns({ propertyIdOverride: effectivePropId });
        const skipSpace = Boolean(
          propForm.floorsCount === "0" &&
          !propForm.hasMultipleBuildings &&
          floorBreakdown.length <= 1
        );
        if (skipSpace) {
          setSelectedTenantFloor("0");
          setSelectedContractFloor("0");
          setActiveTab("tenant");
        } else {
          setActiveTab("space");
        }
        onSuccess?.();
      } else {
        const msg = data.message || data.error || "Failed to create property";
        setStepError({ tab: "property", text: msg });
        showToast(msg, "error");
      }
    } catch (err: any) {
      const msg = err.message || "Network error";
      setStepError({ tab: "property", text: msg });
      showToast(msg, "error");
    } finally {
      setLoading(false);
    }
  };

  // ──── SUBMIT 2: BUILDING MASTER ────
  const handleSaveBuilding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bldgForm.buildingName.trim()) {
      showToast("Building Name is required", "error");
      return;
    }
    const propId = bldgForm.propertyId || propertiesList[0]?.id;
    if (!propId) {
      showToast("Please select or add a property first", "error");
      return;
    }
    setLoading(true);
    try {
      const authHeaders = getClientAuthHeaders();
      const res = await fetch("/api/buildings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders,
        },
        body: JSON.stringify({
          building_name: bldgForm.buildingName.trim(),
          building_code: `BLDG-${Date.now().toString().slice(-4)}`,
          property_id: propId,
          floors: Number(bldgForm.floorCount) || 1,
          building_address: bldgForm.buildingAddress.trim(),
        }),
      });
      const data = await res.json();
      if (res.ok) {
        showToast(`✓ Building "${bldgForm.buildingName}" added successfully!`);
        await loadHierarchyDropdowns();
        setBldgForm({
          propertyId: propId,
          buildingName: "",
          floorCount: "",
          buildingAddress: "",
        });
        setActiveTab("space");
        onSuccess?.();
      } else {
        showToast(data.message || data.error || "Failed to create building", "error");
      }
    } catch (err: any) {
      showToast(err.message || "Network error", "error");
    } finally {
      setLoading(false);
    }
  };

  // ──── SUBMIT 3: SPACE / UNIT MASTER ────
  const handleSaveSpace = async (
    e?: React.FormEvent,
    proceedAction: boolean | "keep_adding" | "next_floor" | "finish" = "next_floor"
  ) => {
    if (e) e.preventDefault();
    if (!spaceForm.spaceName.trim()) {
      showToast("Space / Unit Name is required", "error");
      return;
    }
    const selectedBldg =
      buildingsList.find((b) => b.id === (spaceForm.buildingId || displayBuildings[0]?.id || buildingsList[0]?.id)) || null;
    const selectedProp = propertiesList.find((p) => p.id === selectedBldg?.propertyId) || activePropertyObj;
    const isCampusMode = displayBuildings.length > 1 || (propForm.hasMultipleBuildings && Boolean(selectedBldg));
    const scopedSpaces = selectedBldg
      ? displaySpaces.filter((s) => s.buildingId === selectedBldg.id)
      : displaySpaces;
    const scopedFloors = isCampusMode ? buildingFloorNumbersForSpace : allFloorNumbers;
    const propTotalArea =
      isCampusMode && Number(selectedBldg?.totalAreaSqft) > 0
        ? Number(selectedBldg!.totalAreaSqft)
        : Number(propForm.areaSqft) || Number(selectedProp?.area) || Number(selectedBldg?.totalAreaSqft) || 0;
    const enteredArea = Number(spaceForm.areaSqft) || 0;
    if (enteredArea <= 0) {
      showToast("Please enter a valid area in Sq.Ft", "error");
      return;
    }

    // Floor and Building Area Capacity Check (scoped strictly to the active building/tower)
    const rawFloorNum = Number(spaceForm.floorNumber || "0");
    const targetFloorPlanned =
      Number(floorBreakdown.find((f) => f.floorNumber === rawFloorNum)?.areaSqft) ||
      (scopedFloors.length > 0 ? Math.floor(propTotalArea / scopedFloors.length) : propTotalArea);

    // Check if there is an unleased sole auto-generated full-floor placeholder in this tower
    const floorSpaces = scopedSpaces.filter((s) => extractFloorNumberFromSpace(s) === rawFloorNum);
    const isSolePlaceholder =
      floorSpaces.length === 1 && isReplaceableFullFloorPlaceholder(floorSpaces[0], targetFloorPlanned);

    if (targetFloorPlanned > 0) {
      const alreadyAllocatedOnFloor = isSolePlaceholder ? 0 : floorSpaces.reduce((acc, s) => acc + (s.area || 0), 0);
      const remainingOnFloor = Math.max(0, targetFloorPlanned - alreadyAllocatedOnFloor);
      if (enteredArea > remainingOnFloor) {
        showToast(
          `Cannot add unit: ${enteredArea.toLocaleString("en-IN")} Sq.Ft exceeds remaining floor space (${remainingOnFloor.toLocaleString("en-IN")} Sq.Ft available on this floor).`,
          "error"
        );
        return;
      }
    }
    if (propTotalArea > 0) {
      const alreadyAllocatedBuilding = scopedSpaces
        .filter((s) => !(isSolePlaceholder && s.id === floorSpaces[0]?.id))
        .reduce((acc, s) => acc + (s.area || 0), 0);
      const remainingBuilding = Math.max(0, propTotalArea - alreadyAllocatedBuilding);
      if (enteredArea > remainingBuilding) {
        showToast(
          `Cannot add unit: ${enteredArea.toLocaleString("en-IN")} Sq.Ft exceeds remaining building area (${remainingBuilding.toLocaleString("en-IN")} Sq.Ft available out of ${propTotalArea.toLocaleString("en-IN")} Sq.Ft total).`,
          "error"
        );
        return;
      }
    }
    const bldgId = selectedBldg?.id || spaceForm.buildingId || buildingsList[0]?.id;
    if (!bldgId) {
      showToast("Please select or add a building first", "error");
      return;
    }
    setLoading(true);
    try {
      const authHeaders = getClientAuthHeaders();
      const rawFloor = spaceForm.floorNumber || (scopedFloors[0] !== undefined ? String(scopedFloors[0]) : "0");
      const isG = Number(rawFloor) === 0;
      const floorStr = isG ? "Ground Floor" : formatFloorName(Number(rawFloor));

      // If replacing an unleased full-floor placeholder, remove it so user's subdivided unit takes over cleanly
      if (isSolePlaceholder && floorSpaces[0]) {
        await fetch(`/api/spaces/${floorSpaces[0].id}`, {
          method: "DELETE",
          headers: authHeaders,
        }).catch(() => {});
        setSpacesList((prev) => prev.filter((s) => s.id !== floorSpaces[0].id));
      }

      const res = await fetch("/api/spaces", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders,
        },
        body: JSON.stringify({
          space_name: spaceForm.spaceName.trim(),
          space_code: `SP-${Date.now().toString().slice(-4)}`,
          building_id: bldgId,
          chargeable_area_sqft: enteredArea,
          floor_name: floorStr,
          space_type: spaceForm.unitType.toLowerCase() === "office" ? "suite" : spaceForm.unitType.toLowerCase(),
          occupancy_status: spaceForm.occupancyStatus || "vacant",
          fitout_condition: spaceForm.fitoutCondition,
          workstations_count: spaceForm.workstationsCount ? Number(spaceForm.workstationsCount) : null,
          cabins_count: spaceForm.cabinsCount ? Number(spaceForm.cabinsCount) : null,
          meeting_rooms_count: spaceForm.meetingRoomsCount ? Number(spaceForm.meetingRoomsCount) : null,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        showToast(`✓ Space "${spaceForm.spaceName}" created on ${floorStr}!`);
        if (data.data?.id) {
          setContractForm((prev) => ({
            ...prev,
            propertyId: selectedProp?.id || prev.propertyId,
            buildingId: bldgId,
            spaceId: data.data.id,
            areaSqft: spaceForm.areaSqft || prev.areaSqft,
          }));
        }
        await loadHierarchyDropdowns({ preserveStep1Config: true, propertyIdOverride: selectedProp?.id || undefined });

        if (proceedAction === false || proceedAction === "keep_adding") {
          // Keep current floor, reset unit name & area
          setSpaceForm((prev) => ({
            ...prev,
            spaceName: "",
            areaSqft: "",
            occupancyStatus: "vacant",
            cabinsCount: "",
            meetingRoomsCount: "",
          }));
        } else if (proceedAction === "finish") {
          setActiveTab("tenant");
        } else {
          // Linear advancement to next floor in selected building/tower
          const currentIdx = scopedFloors.indexOf(rawFloorNum);
          const nextFloors = scopedFloors.slice(currentIdx + 1);
          if (nextFloors.length > 0) {
            const nextFl = nextFloors[0];
            const nextFlLabel = nextFl === 0 ? "Ground Floor" : formatFloorName(nextFl);
            const nextFlPlanned =
              Number(floorBreakdown.find((f) => f.floorNumber === nextFl)?.areaSqft) ||
              (scopedFloors.length > 0 ? Math.floor(propTotalArea / scopedFloors.length) : 0);

            setActiveStudioFloor(String(nextFl));
            setSpaceForm((prev) => ({
              ...prev,
              floorNumber: String(nextFl),
              spaceName: `${nextFlLabel} - Full Floor`,
              areaSqft: nextFlPlanned > 0 ? String(nextFlPlanned) : "",
              occupancyStatus: "vacant",
              fitoutCondition: propForm.fitoutCondition || "Fully Furnished",
              cabinsCount: "",
              meetingRoomsCount: "",
            }));
            showToast(`✓ Saved! Now configuring ${nextFlLabel}.`);
          } else {
            showToast("✓ All floors configured! Proceeding to Step 3 (Tenants).");
            setActiveTab("tenant");
          }
        }
        onSuccess?.();
      } else {
        showToast(data.message || data.error || "Failed to create space", "error");
      }
    } catch (err: any) {
      showToast(err.message || "Network error", "error");
    } finally {
      setLoading(false);
    }
  };

  // Active property object currently in the wizard (strictly no cross-property fallback)
  const activePropertyObj = React.useMemo(() => {
    const targetId = propForm.existingPropId || contractForm.propertyId || bldgForm.propertyId;
    if (targetId) {
      const found = propertiesList.find((p) => p.id === targetId);
      if (found) return found;
    }
    if (propForm.propertyName.trim()) {
      return { id: propForm.existingPropId || "", name: propForm.propertyName.trim(), area: Number(propForm.areaSqft) || 0 };
    }
    return null;
  }, [propForm.existingPropId, propForm.propertyName, propForm.areaSqft, contractForm.propertyId, bldgForm.propertyId, propertiesList]);

  // Buildings filtered strictly for current active property
  const displayBuildings = React.useMemo(() => {
    const activePropId = propForm.existingPropId || contractForm.propertyId || bldgForm.propertyId;
    if (activePropId) {
      return buildingsList.filter((b) => b.propertyId === activePropId);
    }
    return [];
  }, [buildingsList, propForm.existingPropId, bldgForm.propertyId, contractForm.propertyId]);

  // Spaces filtered strictly for current property's buildings
  const displaySpaces = React.useMemo(() => {
    if (displayBuildings.length > 0) {
      const bldgIdSet = new Set(displayBuildings.map((b) => b.id));
      return spacesList.filter((s) => s.buildingId && bldgIdSet.has(s.buildingId));
    }
    return [];
  }, [spacesList, displayBuildings]);

  // Switch active property inside Step 2 Tenants / Step 3 Contracts without cross-property leaks
  const handleSelectWizardProperty = (newPropId: string) => {
    setContractForm((prev) => ({
      ...createEmptyContractForm(),
      propertyId: newPropId,
    }));
    setPropForm((prev) => ({
      ...prev,
      existingPropId: newPropId,
    }));
    setBldgForm((prev) => ({ ...prev, propertyId: newPropId }));
    setSpaceForm((prev) => ({ ...prev, buildingId: "", floorNumber: "0", spaceName: "", areaSqft: "" }));
    setSelectedTenantBuilding("");
    setSelectedTenantFloor("");
    setSelectedContractFloor("");
    setSelectedTenantFloors([]);
    setSelectedTenantSuites([]);
    setTenantsList([]);
    setOrgTenantsList([]);
    setSelectedExistingTenantGst("");
    setLatestTenantInvite(null);
    setStepError(null);
    if (newPropId) {
      loadHierarchyDropdowns({ propertyIdOverride: newPropId });
    }
  };

  // Total leasable area across all registered properties in portfolio
  // Rule: When subscribing for rent roll, user cannot subscribe below totalPortfolioSqft
  const totalPortfolioSqft = React.useMemo(() => {
    const fromList = propertiesList.reduce((acc, p) => acc + (p.area || 0), 0);
    const curFormArea = Number(propForm.areaSqft) || 0;
    const fromSpaces = spacesList.reduce((acc, s) => acc + (s.area || 0), 0);
    const fromContracts = Number(contractForm.areaSqft) || 0;
    let stored = 0;
    if (typeof window !== "undefined") {
      stored = Number(localStorage.getItem("officex_total_portfolio_sqft") || localStorage.getItem("officex_property_area") || 0);
    }
    const isExistingInList = propertiesList.some((p) => p.id === propForm.existingPropId);
    const baseTotal = isExistingInList ? Math.max(fromList, curFormArea) : fromList + curFormArea;
    const finalTotal = Math.max(baseTotal, fromSpaces, fromContracts, stored);
    return finalTotal > 0 ? finalTotal : 0;
  }, [propertiesList, propForm.areaSqft, propForm.existingPropId, spacesList, contractForm.areaSqft]);

  useEffect(() => {
    if (typeof window !== "undefined" && totalPortfolioSqft > 0) {
      localStorage.setItem("officex_total_portfolio_sqft", String(totalPortfolioSqft));
    }
  }, [totalPortfolioSqft]);

  // Skip Step 2 (Spaces & Units) if leasingModel is single_tenant OR if no floors/units
  const shouldSkipSpaceStep = React.useMemo(() => {
    if (propForm.leasingModel === "single_tenant") return true;
    const rawFloors = propForm.floorsCount === "0" ? 0 : Number(propForm.floorsCount);
    const hasNoFloors = rawFloors === 0;
    const hasNoMultipleUnits = !propForm.hasMultipleBuildings && floorBreakdown.length <= 1 && displaySpaces.length <= 1;
    return hasNoFloors && hasNoMultipleUnits;
  }, [propForm.leasingModel, propForm.floorsCount, propForm.hasMultipleBuildings, floorBreakdown.length, displaySpaces.length]);

  // Derive all active floors strictly for the current active property
  const allFloorNumbers: number[] = React.useMemo(() => {
    const nums = new Set<number>();
    floorBreakdown.forEach((f) => nums.add(f.floorNumber));
    const isSingle = isSingleLevelAssetType(propForm.propertyType);
    nums.add(0); // Ground Floor is always available
    const rawFloors = propForm.floorsCount === "0" ? 0 : Number(propForm.floorsCount);
    const count = isSingle && rawFloors === 0 ? 0 : (rawFloors || 0);
    for (let i = 1; i < count; i++) nums.add(i);
    displaySpaces.forEach((s) => {
      nums.add(extractFloorNumberFromSpace(s));
    });
    if (nums.size === 0) nums.add(0);
    return Array.from(nums).sort((a, b) => a - b);
  }, [floorBreakdown, propForm.floorsCount, propForm.propertyType, displaySpaces]);

  // Floor numbers available strictly for the active building in Step 2 (Space Master)
  const buildingFloorNumbersForSpace: number[] = React.useMemo(() => {
    const targetBldgId =
      displayBuildings.find((b) => b.id === spaceForm.buildingId)?.id || displayBuildings[0]?.id;
    const curBldg = displayBuildings.find((b) => b.id === targetBldgId);
    const nums = new Set<number>();
    const isSingle = isSingleLevelAssetType(propForm.propertyType);
    nums.add(0); // Always include Ground Floor
    const rawFloors = propForm.floorsCount === "0" ? 0 : Number(propForm.floorsCount);
    const count = isSingle && rawFloors === 0 ? 0 : (curBldg?.floors || (propForm.hasMultipleBuildings ? 5 : rawFloors || 1));
    for (let i = 1; i < count; i++) nums.add(i);

    displaySpaces
      .filter((s) => !targetBldgId || s.buildingId === targetBldgId)
      .forEach((s) => {
        nums.add(extractFloorNumberFromSpace(s));
      });
    return Array.from(nums).sort((a, b) => a - b);
  }, [spaceForm.buildingId, displayBuildings, propForm.hasMultipleBuildings, propForm.floorsCount, propForm.propertyType, displaySpaces]);

  // Floor numbers available strictly for the selected building/tower in Step 3 (Tenant Demised Premises)
  const buildingFloorNumbersForTenant: number[] = React.useMemo(() => {
    const targetBldgId =
      displayBuildings.find((b) => b.id === selectedTenantBuilding)?.id || displayBuildings[0]?.id;
    const curBldg = displayBuildings.find((b) => b.id === targetBldgId);
    const nums = new Set<number>();
    const isSingle = isSingleLevelAssetType(propForm.propertyType);
    nums.add(0); // Always include Ground Floor
    const rawFloors = propForm.floorsCount === "0" ? 0 : Number(propForm.floorsCount);
    const count = isSingle && rawFloors === 0 ? 0 : (curBldg?.floors || (propForm.hasMultipleBuildings ? 5 : rawFloors || 1));
    for (let i = 1; i < count; i++) nums.add(i);

    displaySpaces
      .filter((s) => !targetBldgId || s.buildingId === targetBldgId)
      .forEach((s) => {
        nums.add(extractFloorNumberFromSpace(s));
      });
    return Array.from(nums).sort((a, b) => a - b);
  }, [selectedTenantBuilding, displayBuildings, propForm.hasMultipleBuildings, propForm.floorsCount, propForm.propertyType, displaySpaces]);

  // Floor numbers available strictly for the selected building in Step 4 (Lease Contract)
  const buildingFloorNumbersForContract: number[] = React.useMemo(() => {
    const targetBldgId =
      displayBuildings.find((b) => b.id === contractForm.buildingId)?.id || displayBuildings[0]?.id;
    const curBldg = displayBuildings.find((b) => b.id === targetBldgId);
    const nums = new Set<number>();
    const isSingle = isSingleLevelAssetType(propForm.propertyType);
    nums.add(0); // Always include Ground Floor
    const rawFloors = propForm.floorsCount === "0" ? 0 : Number(propForm.floorsCount);
    const count = isSingle && rawFloors === 0 ? 0 : (curBldg?.floors || (propForm.hasMultipleBuildings ? 5 : rawFloors || 1));
    for (let i = 1; i < count; i++) nums.add(i);

    displaySpaces
      .filter((s) => !targetBldgId || s.buildingId === targetBldgId)
      .forEach((s) => {
        nums.add(extractFloorNumberFromSpace(s));
      });
    return Array.from(nums).sort((a, b) => a - b);
  }, [contractForm.buildingId, displayBuildings, propForm.hasMultipleBuildings, propForm.floorsCount, propForm.propertyType, displaySpaces]);

  // Filter spaces that belong strictly to active property's specific floor
  const getSpacesForFloor = (flNum: number) => {
    return displaySpaces.filter((s) => extractFloorNumberFromSpace(s) === flNum);
  };

  // Handler to add a unit to a specific floor
  const handleSaveUnitForFloor = async (e: React.FormEvent, floorNumber: number) => {
    e.preventDefault();
    if (!newUnitForm.spaceName.trim()) {
      showToast("Unit / Space Name is required", "error");
      return;
    }
    const enteredArea = Number(newUnitForm.areaSqft) || 0;
    if (enteredArea <= 0) {
      showToast("Please enter a valid area in Sq.Ft", "error");
      return;
    }
    const bldgId = spaceForm.buildingId || buildingsList[0]?.id;
    if (!bldgId) {
      showToast("Please select or add a building first", "error");
      return;
    }
    setLoading(true);
    try {
      const authHeaders = getClientAuthHeaders();
      const isG = floorNumber === 0;
      const flName = isG ? "Ground Floor" : formatFloorName(floorNumber);
      const codeSuffix = isG ? "G" : `F${floorNumber}`;
      const res = await fetch("/api/spaces", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders,
        },
        body: JSON.stringify({
          space_name: newUnitForm.spaceName.trim(),
          space_code: `SP-${codeSuffix}-${Date.now().toString().slice(-4)}`,
          building_id: bldgId,
          chargeable_area_sqft: enteredArea,
          floor_name: flName,
          space_type: newUnitForm.unitType.toLowerCase() === "office" ? "suite" : newUnitForm.unitType.toLowerCase(),
          occupancy_status: newUnitForm.occupancyStatus || "vacant",
          fitout_condition: newUnitForm.fitoutCondition,
          workstations_count: newUnitForm.workstationsCount ? Number(newUnitForm.workstationsCount) : null,
          cabins_count: newUnitForm.cabinsCount ? Number(newUnitForm.cabinsCount) : null,
          meeting_rooms_count: newUnitForm.meetingRoomsCount ? Number(newUnitForm.meetingRoomsCount) : null,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        showToast(`✓ Unit "${newUnitForm.spaceName}" added to ${flName}!`);
        await loadHierarchyDropdowns({ preserveStep1Config: true });
        setAddingUnitToFloor(null);
        setNewUnitForm({
          spaceName: "",
          areaSqft: "",
          unitType: "Office",
          occupancyStatus: "vacant",
          fitoutCondition: "Fully Furnished",
          workstationsCount: "",
          cabinsCount: "",
          meetingRoomsCount: "",
        });
      } else {
        showToast(data.message || data.error || "Failed to create unit", "error");
      }
    } catch (err: any) {
      showToast(err.message || "Network error", "error");
    } finally {
      setLoading(false);
    }
  };

  // Handler to toggle space occupancy status between vacant and occupied
  const handleToggleOccupancy = async (spaceId: string, currentStatus?: string) => {
    const nextStatus = currentStatus === "occupied" ? "vacant" : "occupied";
    try {
      const authHeaders = getClientAuthHeaders();
      const res = await fetch(`/api/spaces/${spaceId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({ occupancy_status: nextStatus }),
      });
      if (res.ok) {
        showToast(
          `✓ Unit marked as ${nextStatus === "occupied" ? "Occupied (Tenant Present)" : "Vacant (Available)"}!`
        );
        await loadHierarchyDropdowns({ preserveStep1Config: true });
      } else {
        const d = await res.json().catch(() => ({}));
        showToast(d.message || "Failed to update occupancy status", "error");
      }
    } catch {
      showToast("Network error updating occupancy status", "error");
    }
  };

  // Helper memo: Spaces on the selected floor(s) strictly within active property & tower
  const floorSpacesForTenant = React.useMemo(() => {
    const isAll = selectedTenantFloor === "all" || selectedTenantFloor === "all_floors";
    const curBldgId =
      displayBuildings.find((b) => b.id === selectedTenantBuilding)?.id || displayBuildings[0]?.id;

    if (!selectedTenantFloor && selectedTenantFloors.length === 0) return [];

    const activeFloors: string[] = isAll
      ? buildingFloorNumbersForTenant.map(String)
      : selectedTenantFloors.length > 0
      ? selectedTenantFloors
      : selectedTenantFloor ? [selectedTenantFloor] : [];

    return displaySpaces.filter((s) => {
      if (curBldgId && s.buildingId !== curBldgId) {
        return false;
      }
      if (isAll) return true;
      const sFlNum = extractFloorNumberFromSpace(s);
      return activeFloors.some((targetFl) => Number(targetFl) === sFlNum);
    });
  }, [selectedTenantFloor, selectedTenantFloors, selectedTenantBuilding, displayBuildings, displaySpaces, buildingFloorNumbersForTenant]);

  // Auto-select Entire Building ("all") for single-tenant leases or Ground Floor ONLY when floorsCount === "0" explicitly
  React.useEffect(() => {
    if (activeTab !== "tenant" || selectedTenantFloor) return;
    if (propForm.leasingModel === "single_tenant") {
      setSelectedTenantFloor("all");
      setSelectedContractFloor("all");
      return;
    }
    if (propForm.floorsCount === "0") {
      setSelectedTenantFloor("0");
      setSelectedContractFloor("0");
    }
  }, [propForm.floorsCount, propForm.leasingModel, activeTab, selectedTenantFloor]);

  // Auto-select unit when only 1 unit exists for the floor
  React.useEffect(() => {
    if (floorSpacesForTenant.length === 1 && selectedTenantSuites.length === 0) {
      setSelectedTenantSuites([floorSpacesForTenant[0].id]);
    }
  }, [floorSpacesForTenant, selectedTenantSuites]);

  // Helper memo: Total demised area selected across suites for tenant in Step 4
  const totalTenantSelectedArea = React.useMemo(() => {
    return floorSpacesForTenant
      .filter((s) => selectedTenantSuites.includes(s.id))
      .reduce((acc, s) => acc + (s.area || 0), 0);
  }, [floorSpacesForTenant, selectedTenantSuites]);

  // Handler to delete a space/unit
  const handleDeleteSpace = async (spaceId: string, spaceName: string) => {
    if (!confirm(`Are you sure you want to remove unit "${spaceName}"?`)) return;
    setSpacesList((prev) => prev.filter((s) => s.id !== spaceId && s.name !== spaceName));
    try {
      const authHeaders = getClientAuthHeaders();
      const res = await fetch(`/api/spaces/${spaceId}`, {
        method: "DELETE",
        headers: authHeaders,
      });
      if (res.ok) {
        showToast(`✓ Removed unit "${spaceName}"`);
      } else {
        const d = await res.json().catch(() => ({}));
        showToast(d.message || "Failed to delete space", "error");
      }
      await loadHierarchyDropdowns({ preserveStep1Config: true });
    } catch {
      showToast("Network error deleting space", "error");
      await loadHierarchyDropdowns({ preserveStep1Config: true });
    }
  };

  // ──── SUBMIT 4: TENANT MASTER ────
  const handleSaveTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    setStepError(null);
    const effectiveContactName = (tenantForm.signatoryName || tenantForm.occupantName).trim();
    if (!effectiveContactName) {
      const msg = "Authorized Signatory / Primary Contact Name is required";
      setStepError({ tab: "tenant", text: msg });
      showToast(msg, "error");
      return;
    }
    if (!tenantForm.email.trim()) {
      const msg = "Email is required";
      setStepError({ tab: "tenant", text: msg });
      showToast(msg, "error");
      return;
    }
    if (!tenantForm.phone.trim()) {
      const msg = "Phone is required";
      setStepError({ tab: "tenant", text: msg });
      showToast(msg, "error");
      return;
    }

    // Strict Client-Side Counterparty Isolation Check: Owner/SPV vs Tenant Email, Phone, PAN, GSTIN
    const ownerAccountEmail =
      typeof window !== "undefined" ? localStorage.getItem("officex_user_email") || "" : "";
    const identityCheck = checkOwnerTenantIdentityOverlap(
      {
        emails: [ownerAccountEmail],
        phones: [propForm.contactPhone],
        pans: [propForm.panNumber],
        gstins: [propForm.gstin],
      },
      {
        email: tenantForm.email,
        phone: tenantForm.phone,
        altPhone: tenantForm.altContactPhone,
        pan: tenantForm.pan,
        gstin: tenantForm.gst,
      }
    );
    if (identityCheck.hasConflict) {
      const msg = identityCheck.message || "Tenant details cannot match property owner / SPV";
      setStepError({ tab: "tenant", text: msg });
      showToast(msg, "error");
      return;
    }
    setLoading(true);
    try {
      const authHeaders = getClientAuthHeaders();

      const cleanEnteredGst = tenantForm.gst.trim().toUpperCase();
      const isBranchWithNewGstin = Boolean(
        contractForm.occupantId &&
          selectedExistingTenantGst &&
          cleanEnteredGst &&
          cleanEnteredGst !== selectedExistingTenantGst.trim().toUpperCase()
      );
      const effectiveTargetOccupantId = isBranchWithNewGstin ? undefined : (contractForm.occupantId || undefined);

      // Pre-validate Tenant Identifiers (Org-scoped PAN, GSTIN & Mobile uniqueness)
      if (tenantForm.pan.trim() || tenantForm.gst.trim() || tenantForm.cinNumber.trim() || tenantForm.phone.trim()) {
        try {
          const valRes = await fetch("/api/auth/validate-tax-id", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...authHeaders,
            },
            body: JSON.stringify({
              pan: tenantForm.pan.trim(),
              gstin: tenantForm.gst.trim(),
              cin: tenantForm.cinNumber.trim(),
              ownershipType: tenantForm.companyType,
              phone: tenantForm.phone.trim(),
              targetType: "tenant",
              orgId: authHeaders["x-org-id"] || undefined,
              occupantId: effectiveTargetOccupantId,
            }),
          });
          const valData = await valRes.json();
          if (!valRes.ok || !valData.valid) {
            const msg = valData.error || "Tenant validation failed";
            setStepError({ tab: "tenant", text: msg });
            showToast(msg, "error");
            setLoading(false);
            return;
          }
        } catch {
          // Fallback to route handler
        }
      }

      const targetPropertyId =
        propForm.existingPropId ||
        contractForm.propertyId ||
        (propertiesList.length === 1 ? propertiesList[0]?.id : "");
      if (!targetPropertyId) {
        const msg = "Please select which Commercial Property & Unit this tenant belongs to before saving.";
        setStepError({ tab: "tenant", text: msg });
        showToast(msg, "error");
        setLoading(false);
        return;
      }
      const parsedTenantLoc = parseLocationFromAddress(tenantForm.billingAddress);
      const resolvedTenantCity = tenantForm.city.trim() || parsedTenantLoc.city || "";
      const resolvedTenantStateRaw = tenantForm.state.trim() || parsedTenantLoc.state || "";
      const resolvedTenantState = matchCanonicalIndianState(resolvedTenantStateRaw) || resolvedTenantStateRaw;
      const resolvedTenantPin = tenantForm.pincode.trim() || parsedTenantLoc.pincode || "";

      const res = await fetch("/api/rent-roll/tenants", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders,
        },
        body: JSON.stringify({
          id: effectiveTargetOccupantId,
          tenant_name: tenantForm.companyName.trim() || effectiveContactName,
          trade_name: tenantForm.tradeName.trim() || tenantForm.companyName.trim() || effectiveContactName,
          company_type: tenantForm.companyType,
          occupant_type: tenantForm.companyType === "sole_proprietorship" ? "individual" : "company",
          email: tenantForm.email.trim(),
          phone: tenantForm.phone.trim(),
          gstin: tenantForm.gst.trim().toUpperCase(),
          pan: tenantForm.pan.trim().toUpperCase(),
          cin: tenantForm.companyType === "sole_proprietorship" ? "" : tenantForm.cinNumber.trim().toUpperCase(),
          cin_number: tenantForm.companyType === "sole_proprietorship" ? "" : tenantForm.cinNumber.trim().toUpperCase(),
          signatory_name: effectiveContactName,
          signatory_designation: tenantForm.signatoryDesignation.trim() || "Director / Authorized Signatory",
          billing_address: tenantForm.billingAddress.trim(),
          address: tenantForm.billingAddress.trim(),
          city: resolvedTenantCity,
          state: resolvedTenantState,
          pincode: resolvedTenantPin,
          postal_code: resolvedTenantPin,
          industry_sector: tenantForm.industryType,
          industry: tenantForm.industryType,
          alt_contact_name: tenantForm.altContactName.trim(),
          alt_contact_phone: tenantForm.altContactPhone.trim(),
          property_id: targetPropertyId,
          remarks: JSON.stringify({
            company_type: tenantForm.companyType,
            trade_name: tenantForm.tradeName.trim(),
            signatory_name: effectiveContactName,
            signatory_designation: tenantForm.signatoryDesignation.trim() || "Director / Authorized Signatory",
            industry_type: tenantForm.industryType,
            cin_number: tenantForm.companyType === "sole_proprietorship" ? "" : tenantForm.cinNumber.trim().toUpperCase(),
            city: resolvedTenantCity,
            state: resolvedTenantState,
            pincode: resolvedTenantPin,
          }),
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setLastSavedOccupantName((tenantForm.companyName || effectiveContactName).trim());
        // Generate Tenant Portal Invite Link
        const origin = getCanonicalAppUrl();
        const activePropName =
          (propForm.propertyName || "").trim() ||
          propertiesList.find((p) => p.id === (contractForm.propertyId || propForm.existingPropId))?.name ||
          lastSavedPropName ||
          (typeof window !== "undefined" && localStorage.getItem("officex_active_property")) ||
          "";
        const ownerBrand =
          (typeof window !== "undefined" && (localStorage.getItem("officex_company_name") || localStorage.getItem("officex_brand_name"))) ||
          "Commercial Asset Owner";
        const isOwnerSub = checkIsOwnerSubscribed();
        const inviteToken = data.data?.id ? `t_${String(data.data.id).slice(0, 8)}` : `ten_${Date.now()}`;
        const inviteParams = [
          "role=tenant",
          `mgr=${encodeURIComponent(effectiveContactName)}`,
          `tenant=${encodeURIComponent((tenantForm.companyName || effectiveContactName).trim())}`,
          `prop=${encodeURIComponent(activePropName)}`,
          `owner=${encodeURIComponent(ownerBrand)}`,
          `owner_sub=${isOwnerSub ? "1" : "0"}`,
          `invite=${encodeURIComponent(inviteToken)}`,
        ];
        if (data.data?.id) inviteParams.push(`occupant_id=${encodeURIComponent(data.data.id)}`);
        if (tenantForm.email?.trim()) inviteParams.push(`email=${encodeURIComponent(tenantForm.email.trim())}`);
        const targetPropId = contractForm.propertyId || propForm.existingPropId;
        if (targetPropId) inviteParams.push(`prop_id=${encodeURIComponent(targetPropId)}`);
        const inviteUrl = data.data?.invite_token
          ? `${origin}/invite?token=${encodeURIComponent(data.data.invite_token)}`
          : `${origin}/invite?${inviteParams.join("&")}`;

        setLatestTenantInvite({
          name: (tenantForm.companyName || effectiveContactName).trim(),
          email: tenantForm.email.trim(),
          phone: tenantForm.phone?.trim() || "",
          link: inviteUrl,
        });

        // Points 9 & 14: Do NOT auto-create a hidden contract here.
        // Spaces remain available so the user can define their actual contract terms in Step 5 without false occupancy warnings or conflicts.
        showToast(`✓ Tenant "${tenantForm.companyName || effectiveContactName}" enrolled successfully! Proceed to define contract terms.`);
        await loadHierarchyDropdowns();

        // RR-22: Do NOT mark space occupied here. Spaces only become occupied upon active contract creation.

        // Auto-select newly created tenant and demised suites cleanly in Contract tab
        if (data.data?.id) {
          const primarySpace = displaySpaces.find((s) => s.id === (selectedTenantSuites[0] || contractForm.spaceId));
          const resolvedBldgId =
            primarySpace?.buildingId ||
            selectedTenantBuilding ||
            displayBuildings[0]?.id ||
            contractForm.buildingId;
          const bldgFallbackArea = displaySpaces
            .filter((s) => !resolvedBldgId || s.buildingId === resolvedBldgId)
            .reduce((acc, s) => acc + (s.area || 0), 0);
          const effectiveArea =
            propForm.leasingModel === "single_tenant"
              ? (Number(propForm.areaSqft) || Number(activePropertyObj?.area) || bldgFallbackArea)
              : totalTenantSelectedArea > 0
              ? totalTenantSelectedArea
              : primarySpace?.area
              ? primarySpace.area
              : selectedTenantFloor === "all"
              ? (bldgFallbackArea || Number(propForm.areaSqft) || Number(activePropertyObj?.area) || 0)
              : 0;

          setContractForm((prev) => {
            const nextAreaStr =
              effectiveArea > 0 ? String(effectiveArea) : (prev.areaSqft || propForm.areaSqft || "");
            const isProprietorEntity = tenantForm.companyType === "sole_proprietorship";
            return {
              ...prev,
              occupantId: data.data.id,
              propertyId: targetPropertyId,
              buildingId: resolvedBldgId,
              spaceId: selectedTenantSuites[0] || primarySpace?.id || prev.spaceId,
              areaSqft: nextAreaStr,
              monthlyRent: recalculateAreaRent(prev.billingModel, prev.ratePerSqft, nextAreaStr, prev.monthlyRent),
              fitoutDays: prev.fitoutDays || propForm.defaultFitoutDays || "",
              billingEntity: propForm.spvName || billingEntities[0] || propForm.contactName || prev.billingEntity,
              tdsEnabled: isProprietorEntity ? false : prev.tdsEnabled,
              tdsPreset: isProprietorEntity ? ("no_tds_exempt" as TdsPresetMode) : prev.tdsPreset,
              tdsRentPct: isProprietorEntity ? "0" : prev.tdsRentPct,
            };
          });
          setSelectedExistingTenantGst(cleanEnteredGst || "");
          setTenantsList((prev) => {
            if (prev.some((t) => t.id === data.data.id)) return prev;
            return [
              {
                id: data.data.id,
                name: (tenantForm.companyName || effectiveContactName).trim(),
                company: tenantForm.tradeName.trim() || tenantForm.companyName.trim(),
                companyType: tenantForm.companyType,
                pan: tenantForm.pan.trim().toUpperCase(),
                gstin: cleanEnteredGst,
                cin: tenantForm.cinNumber.trim().toUpperCase(),
                billingAddress: tenantForm.billingAddress.trim(),
                city: resolvedTenantCity,
                state: resolvedTenantState,
                pincode: resolvedTenantPin,
                signatoryName: effectiveContactName,
                signatoryDesignation: tenantForm.signatoryDesignation.trim(),
                industrySector: tenantForm.industryType,
                email: tenantForm.email.trim(),
                phone: tenantForm.phone.trim(),
              },
              ...prev,
            ];
          });
        }

        if (selectedTenantFloor) {
          setSelectedContractFloor(selectedTenantFloor === "all" || selectedTenantFloor === "multiple" ? "" : selectedTenantFloor);
        } else if (selectedTenantSuites[0]) {
          const matchedSp = displaySpaces.find((s) => s.id === selectedTenantSuites[0]);
          if (matchedSp) {
            setSelectedContractFloor(String(extractFloorNumberFromSpace(matchedSp)));
          }
        }

        // Preserve saved tenantForm values so navigating back to Step 2 shows all saved details for review/editing (matching Step 1).
        // Clicking "Add New Tenant" clears the form explicitly for a fresh tenant entry.

        // Switch to contract creation
        setActiveTab("contract");
        onSuccess?.();
      } else {
        const msg = data.message || data.error || "Failed to register tenant";
        setStepError({ tab: "tenant", text: msg });
        showToast(msg, "error");
      }
    } catch (err: any) {
      const msg = err.message || "Network error";
      setStepError({ tab: "tenant", text: msg });
      showToast(msg, "error");
    } finally {
      setLoading(false);
    }
  };

  // ──── STEP 4: EXISTING TENANT DOCUMENT UPLOADER & AUTO-FILL ────
  const handleUploadTenantAgreement = async (filesToParse: FileList | File[] | File) => {
    if (!filesToParse) return;
    const fileList: File[] =
      filesToParse instanceof File
        ? [filesToParse]
        : Array.from(filesToParse as FileList);
    if (fileList.length === 0) return;

    setIsUploadingTenantAgreement(true);
    setFeedback(null);
    try {
      const allHighlights: string[] = [];
      let totalFields = 0;
      let maxConfidence = 85;
      const parsedNames: string[] = [];

      setUploadedTenantFileList(fileList.map((f) => ({ name: f.name, size: f.size, category: tenantDocCategory })));

      for (const file of fileList) {
        parsedNames.push(file.name);
        const json = await uploadAndParseAgreement(file);
        if (json && json.success && json.data) {
          const d = json.data;
          totalFields += d.extractedFieldsCount || 8;
          maxConfidence = Math.max(maxConfidence, d.confidence || 85);
          if (Array.isArray(d.summaryHighlights)) {
            allHighlights.push(...d.summaryHighlights);
          }

          // Compute comprehensive variance differences against currently entered values
          const currentSelectedTenant = tenantsList.find((t) => t.id === contractForm.occupantId);
          const currentOccupantName =
            tenantForm.companyName ||
            tenantForm.occupantName ||
            currentSelectedTenant?.name ||
            lastSavedOccupantName ||
            (tenantsList.length > 0 ? tenantsList[0].name : "");

          const currentSelectedProp = propertiesList.find((p) => p.id === contractForm.propertyId || p.id === propForm.existingPropId);
          const currentPropName =
            propForm.propertyName ||
            activePropertyObj?.name ||
            currentSelectedProp?.name ||
            lastSavedPropName ||
            (typeof window !== "undefined" ? localStorage.getItem("officex_active_property") || "" : "");

          const diffs: AgreementDiffItem[] = [];

          // 1. Commercial Property / Lessor Entity
          if (d.lessorName || d.propertyName) {
            const docProp = d.lessorName && d.propertyName && !d.lessorName.includes(d.propertyName)
              ? `${d.lessorName} (${d.propertyName})`
              : (d.lessorName || d.propertyName);
            const normCurrent = currentPropName.toLowerCase().replace(/[^a-z0-9]/g, "");
            const normDoc = docProp.toLowerCase().replace(/[^a-z0-9]/g, "");
            const hasVariance =
              !currentPropName ||
              (normCurrent !== normDoc && !normCurrent.includes(normDoc) && !normDoc.includes(normCurrent));
            diffs.push({
              fieldKey: "propertyName",
              label: "Commercial Property / Lessor",
              currentValue: currentPropName || "(Not entered)",
              agreementValue: docProp,
              hasVariance,
            });
          }

          // 2. Tenant / Occupant Legal Name
          const docTenantName = d.companyName || d.occupantName;
          if (docTenantName) {
            const normCurrent = currentOccupantName.toLowerCase().replace(/[^a-z0-9]/g, "");
            const normDoc = docTenantName.toLowerCase().replace(/[^a-z0-9]/g, "");
            const hasVariance = !currentOccupantName || (normCurrent !== normDoc && !normCurrent.includes(normDoc));
            diffs.push({
              fieldKey: "occupantName",
              label: "Tenant / Corporate Occupant",
              currentValue: currentOccupantName || "(Not entered)",
              agreementValue: docTenantName,
              hasVariance,
            });
          }

          // 3. Tenant PAN Number
          if (d.tenantPan) {
            const curPan = (tenantForm.pan || "").toUpperCase().trim();
            const docPan = d.tenantPan.toUpperCase().trim();
            diffs.push({
              fieldKey: "pan",
              label: "Tenant PAN Number",
              currentValue: curPan || "(Not entered)",
              agreementValue: docPan,
              hasVariance: !curPan || curPan !== docPan,
            });
          }

          // 4. Demised Floor
          if (d.floor !== undefined && d.floor !== null && d.floor !== "") {
            const curFloorLabel = selectedTenantFloor !== ""
              ? (selectedTenantFloor === "0" ? "Ground Floor" : formatFloorName(Number(selectedTenantFloor)))
              : "(Not selected)";
            const docFloorNum = Number(d.floor);
            const docFloorLabel = !isNaN(docFloorNum)
              ? (docFloorNum === 0 ? "Ground Floor" : formatFloorName(docFloorNum))
              : `Floor ${d.floor}`;
            const curFloorStr = String(selectedTenantFloor || "");
            const docFloorStr = String(d.floor);
            diffs.push({
              fieldKey: "floor",
              label: "Demised Floor",
              currentValue: curFloorLabel,
              agreementValue: docFloorLabel,
              hasVariance: curFloorStr === "" || curFloorStr !== docFloorStr,
            });
          }

          // 5. Demised / Leasable Area
          if (d.areaSqft > 0) {
            const curArea = Number(contractForm.areaSqft) || totalTenantSelectedArea || Number(spaceForm.areaSqft) || Number(propForm.areaSqft) || 0;
            diffs.push({
              fieldKey: "areaSqft",
              label: "Demised / Leasable Area",
              currentValue: curArea > 0 ? `${curArea.toLocaleString("en-IN")} Sq.Ft` : "(Not entered)",
              agreementValue: `${d.areaSqft.toLocaleString("en-IN")} Sq.Ft`,
              hasVariance: !curArea || curArea !== d.areaSqft,
            });
          }

          // 6. Monthly Base Rent
          if (d.monthlyRent > 0) {
            const curRent = Number(contractForm.monthlyRent) || 0;
            diffs.push({
              fieldKey: "monthlyRent",
              label: "Monthly Base Rent",
              currentValue: curRent > 0 ? `₹${curRent.toLocaleString("en-IN")}` : "(Not entered)",
              agreementValue: `₹${d.monthlyRent.toLocaleString("en-IN")}`,
              hasVariance: !curRent || curRent !== d.monthlyRent,
            });
          }

          // 7. Security Deposit
          if (d.securityDeposit > 0) {
            const curDep = Number(contractForm.securityDeposit) || 0;
            diffs.push({
              fieldKey: "securityDeposit",
              label: "Security Deposit",
              currentValue: curDep > 0 ? `₹${curDep.toLocaleString("en-IN")}` : "(Not entered)",
              agreementValue: `₹${d.securityDeposit.toLocaleString("en-IN")} (${d.depositMonths || 3} months)`,
              hasVariance: !curDep || curDep !== d.securityDeposit,
            });
          }

          // 8. Lease Start Date
          if (d.startDate) {
            const curStart = contractForm.startDate;
            diffs.push({
              fieldKey: "startDate",
              label: "Lease Start Date",
              currentValue: curStart || "(Not entered)",
              agreementValue: d.startDate,
              hasVariance: !curStart || curStart !== d.startDate,
            });
          }

          // 9. Lease End Date
          if (d.endDate) {
            const curEnd = contractForm.endDate;
            diffs.push({
              fieldKey: "endDate",
              label: "Lease End Date",
              currentValue: curEnd || "(Not entered)",
              agreementValue: d.endDate,
              hasVariance: !curEnd || curEnd !== d.endDate,
            });
          }

          // 10. Lock-in Period
          if (d.lockInMonths !== undefined && d.lockInMonths > 0) {
            const curLock = Number(contractForm.lockInMonths) || 0;
            diffs.push({
              fieldKey: "lockInMonths",
              label: "Lock-in Period",
              currentValue: curLock > 0 ? `${curLock} Months` : "(Not entered)",
              agreementValue: `${d.lockInMonths} Months`,
              hasVariance: !curLock || curLock !== d.lockInMonths,
            });
          }

          // 11. Escalation Rate
          if (d.escalationPct !== undefined && d.escalationPct > 0) {
            const curEsc = Number(contractForm.escalationPct) || 0;
            diffs.push({
              fieldKey: "escalationPct",
              label: "Escalation Rate",
              currentValue: curEsc > 0 ? `${curEsc}% (${contractForm.escalationFrequency})` : "(Not entered)",
              agreementValue: `${d.escalationPct}% (${d.escalationFrequency || "Annual"})`,
              hasVariance: !curEsc || curEsc !== d.escalationPct || contractForm.escalationFrequency !== d.escalationFrequency,
            });
          }

          // Save pending agreement data and variance differences
          setPendingAgreementData(d);
          setPendingAgreementFile(file.name);
          setAgreementDifferences(diffs);

          // Auto-populate all form fields so user can review and edit missing particulars immediately
          applyAgreementTerms(d, diffs);

          // Open variance modal so user can inspect differences side-by-side
          setVarianceModalOpen(true);
        }
      }

      setParsedTenantDocMeta({
        fileName: parsedNames.join(", "),
        confidence: maxConfidence || 92,
        extractedFieldsCount: totalFields || 8,
        summaryHighlights: Array.from(new Set(allHighlights)),
        category: tenantDocCategory,
      });

      showToast(`✓ Document terms parsed! Review differences and edit any missing fields below.`);
    } catch (err: any) {
      showToast(err.message || "Failed to extract terms from agreement file", "error");
    } finally {
      setIsUploadingTenantAgreement(false);
    }
  };

  const handleRemoveUploadedTenantFile = (fileIndex: number) => {
    const updated = uploadedTenantFileList.filter((_, idx) => idx !== fileIndex);
    setUploadedTenantFileList(updated);
    if (updated.length === 0) {
      handleClearAllAgreements();
    } else {
      showToast("Document removed.");
    }
  };

  const handleClearAllAgreements = () => {
    setUploadedTenantFileList([]);
    setParsedTenantDocMeta(null);
    setPendingAgreementData(null);
    setPendingAgreementFile("");
    setAgreementDifferences([]);
    setParsedAgreementMeta(null);
    setChangedFieldKeys(new Set());

    // Automatically remove data fetched from agreement
    setTenantForm((prev) => ({
      ...prev,
      companyName: "",
      tradeName: "",
      occupantName: "",
      cinNumber: "",
      gst: "",
      pan: "",
      billingAddress: "",
      email: "",
      phone: "",
      signatoryName: "",
      signatoryDesignation: "",
    }));

    setContractForm((prev) => ({
      ...prev,
      monthlyRent: "",
      ratePerSqft: "",
      securityDeposit: "",
      depositMonths: "",
      startDate: "",
      endDate: "",
      lockInMonths: "",
      lockInEndDate: "",
      lockInZeroExplicit: false,
      noticeDays: "",
      escalationPct: "",
      escalationStartDate: "",
      camRate: "",
      camMonthly: "",
      carParkingFreeSlots: "",
      carParkingPaidSlots: "",
      carParkingRate: "",
      twoWheelerFreeSlots: "",
      twoWheelerPaidSlots: "",
      twoWheelerRate: "",
      carParkingSlots: "",
      twoWheelerSlots: "",
      notes: "",
    }));

    showToast("Document removed & fetched data cleared.");
  };

  // ──── LEASE AGREEMENT PARSING & AUTO-POPULATION WITH DIFFERENCE REVIEW ────
  const handleUploadRentAgreement = async (file: File) => {
    if (!file) return;
    setIsUploadingAgreement(true);
    setFeedback(null);
    try {
      const json = await uploadAndParseAgreement(file);
      if (json && json.success && json.data) {
        const d = json.data;
        setParsedAgreementMeta({
          fileName: json.fileName,
          confidence: d.confidence || 90,
          extractedFieldsCount: d.extractedFieldsCount || 12,
          summaryHighlights: d.summaryHighlights || [],
        });

        // Compute differences between currently entered data and extracted agreement data
        const currentSelectedTenant = tenantsList.find((t) => t.id === contractForm.occupantId);
        const currentOccupantName =
          tenantForm.occupantName ||
          currentSelectedTenant?.name ||
          lastSavedOccupantName ||
          (tenantsList.length > 0 ? tenantsList[0].name : "");

        const currentSelectedProp = propertiesList.find((p) => p.id === contractForm.propertyId || p.id === propForm.existingPropId);
        const currentPropName =
          propForm.propertyName ||
          currentSelectedProp?.name ||
          lastSavedPropName ||
          (typeof window !== "undefined" ? localStorage.getItem("officex_active_property") || "" : "");

        const diffs: AgreementDiffItem[] = [];

        // 1. Occupant / Tenant Name
        if (d.occupantName) {
          const hasVariance =
            currentOccupantName !== "" &&
            currentOccupantName.toLowerCase().trim() !== d.occupantName.toLowerCase().trim();
          diffs.push({
            fieldKey: "occupantName",
            label: "Tenant / Occupant Name",
            currentValue: currentOccupantName || "(Not entered)",
            agreementValue: d.occupantName,
            hasVariance: hasVariance || (!currentOccupantName && !!d.occupantName),
          });
        }

        // 2. Commercial Property / Lessor Entity
        if (d.lessorName || d.propertyName) {
          const docProp = d.lessorName || d.propertyName;
          const normCurrent = currentPropName.toLowerCase().replace(/[^a-z0-9]/g, "");
          const normDoc = docProp.toLowerCase().replace(/[^a-z0-9]/g, "");
          const hasVariance =
            currentPropName !== "" &&
            normCurrent !== normDoc &&
            (!normCurrent || !normDoc || (!normCurrent.includes(normDoc) && !normDoc.includes(normCurrent)));
          diffs.push({
            fieldKey: "propertyName",
            label: "Commercial Property / Lessor",
            currentValue: currentPropName || "(Not entered)",
            agreementValue: docProp,
            hasVariance: hasVariance || (!currentPropName && !!docProp),
          });
        }

        // 3. Leasable Area (Sq.Ft)
        if (d.areaSqft > 0) {
          const curArea = Number(contractForm.areaSqft) || Number(spaceForm.areaSqft) || Number(propForm.areaSqft) || 0;
          const hasVariance = curArea > 0 && curArea !== d.areaSqft;
          diffs.push({
            fieldKey: "areaSqft",
            label: "Leasable Area",
            currentValue: curArea > 0 ? `${curArea.toLocaleString("en-IN")} Sq.Ft` : "(Not entered)",
            agreementValue: `${d.areaSqft.toLocaleString("en-IN")} Sq.Ft`,
            hasVariance: hasVariance || (!curArea && d.areaSqft > 0),
          });
        }

        // 3. Monthly Rent
        if (d.monthlyRent > 0) {
          const curRent = Number(contractForm.monthlyRent) || 0;
          const hasVariance = curRent > 0 && curRent !== d.monthlyRent;
          diffs.push({
            fieldKey: "monthlyRent",
            label: "Monthly Base Rent",
            currentValue: curRent > 0 ? `₹${curRent.toLocaleString("en-IN")}` : "(Not entered)",
            agreementValue: `₹${d.monthlyRent.toLocaleString("en-IN")}`,
            hasVariance: hasVariance || (!curRent && d.monthlyRent > 0),
          });
        }

        // 4. Rate per Sq.Ft
        if (d.ratePerSqft > 0) {
          const curRate = Number(contractForm.ratePerSqft) || 0;
          const hasVariance = curRate > 0 && curRate !== d.ratePerSqft;
          diffs.push({
            fieldKey: "ratePerSqft",
            label: "Rate PSF",
            currentValue: curRate > 0 ? `₹${curRate}/sqft` : "(Not entered)",
            agreementValue: `₹${d.ratePerSqft}/sqft`,
            hasVariance: hasVariance || (!curRate && d.ratePerSqft > 0),
          });
        }

        // 5. Security Deposit
        if (d.securityDeposit > 0) {
          const curDep = Number(contractForm.securityDeposit) || 0;
          const hasVariance = curDep > 0 && curDep !== d.securityDeposit;
          diffs.push({
            fieldKey: "securityDeposit",
            label: "Security Deposit",
            currentValue: curDep > 0 ? `₹${curDep.toLocaleString("en-IN")}` : "(Not entered)",
            agreementValue: `₹${d.securityDeposit.toLocaleString("en-IN")}`,
            hasVariance: hasVariance || (!curDep && d.securityDeposit > 0),
          });
        }

        // 6. Start Date
        if (d.startDate) {
          const curStart = contractForm.startDate;
          const hasVariance = curStart !== "" && curStart !== d.startDate;
          diffs.push({
            fieldKey: "startDate",
            label: "Lease Start Date",
            currentValue: curStart || "(Not entered)",
            agreementValue: d.startDate,
            hasVariance: hasVariance || (!curStart && !!d.startDate),
          });
        }

        // 7. End Date
        if (d.endDate) {
          const curEnd = contractForm.endDate;
          const hasVariance = curEnd !== "" && curEnd !== d.endDate;
          diffs.push({
            fieldKey: "endDate",
            label: "Lease End Date",
            currentValue: curEnd || "(Not entered)",
            agreementValue: d.endDate,
            hasVariance: hasVariance || (!curEnd && !!d.endDate),
          });
        }

        // 8. Escalation %
        if (d.escalationPct !== undefined) {
          const curEsc = Number(contractForm.escalationPct) || 0;
          const hasVariance = curEsc > 0 && curEsc !== d.escalationPct;
          diffs.push({
            fieldKey: "escalationPct",
            label: "Escalation Rate",
            currentValue: `${contractForm.escalationPct}% (${contractForm.escalationFrequency})`,
            agreementValue: `${d.escalationPct}% (${d.escalationFrequency})`,
            hasVariance: hasVariance || contractForm.escalationFrequency !== d.escalationFrequency,
          });
        }

        // 9. Lock-in Period
        if (d.lockInMonths !== undefined && d.lockInMonths > 0) {
          const curLock = Number(contractForm.lockInMonths) || 0;
          const hasVariance = curLock > 0 && curLock !== d.lockInMonths;
          diffs.push({
            fieldKey: "lockInMonths",
            label: "Lock-in Period",
            currentValue: curLock > 0 ? `${curLock} Months` : "(Not entered)",
            agreementValue: `${d.lockInMonths} Months`,
            hasVariance: hasVariance || (!curLock && d.lockInMonths > 0),
          });
        }

        // Save pending data & differences
        setPendingAgreementData(d);
        setPendingAgreementFile(json.fileName);
        setAgreementDifferences(diffs);

        // Check if there are real variances (mismatches)
        const realDiscrepancies = diffs.filter((x) => x.hasVariance);
        if (realDiscrepancies.length > 0) {
          setVarianceModalOpen(true);
        } else {
          // If no conflicts, apply automatically
          applyAgreementTerms(d, diffs);
        }
      } else {
        showToast(json?.error || "Failed to extract text from agreement file", "error");
      }
    } catch (err: any) {
      showToast(`Upload error: ${err.message}`, "error");
    } finally {
      setIsUploadingAgreement(false);
    }
  };

  // ──── APPLY AGREEMENT PARTICULARS WITH TEMPORARY YELLOW HIGHLIGHT ────
  const applyAgreementTerms = (d: any, diffsList?: AgreementDiffItem[], allowedFieldKeys?: string[]) => {
    if (!d) return;

    const shouldApply = (fieldKey: string) => {
      if (!allowedFieldKeys) return true;
      return allowedFieldKeys.includes(fieldKey);
    };

    const authHeaders = getClientAuthHeaders();

    // 1. Auto-match or detect occupant
    let targetOccupantId = contractForm.occupantId || (tenantsList.length > 0 ? tenantsList[0].id : "");
    const targetTenantName = (shouldApply("occupantName") || shouldApply("companyName")) ? (d.companyName || d.occupantName) : null;

    if (targetTenantName) {
      const matchedTenant = tenantsList.find(
        (t) =>
          t.name.toLowerCase().includes(targetTenantName.toLowerCase()) ||
          targetTenantName.toLowerCase().includes(t.name.toLowerCase()) ||
          (t.company && d.companyName && t.company.toLowerCase().includes(d.companyName.toLowerCase()))
      );

      if (matchedTenant) {
        targetOccupantId = matchedTenant.id;
        setTenantsList((prev) =>
          prev.map((t) =>
            t.id === targetOccupantId
              ? { ...t, name: targetTenantName, company: d.companyName || targetTenantName }
              : t
          )
        );
      } else if (targetOccupantId) {
        setTenantsList((prev) =>
          prev.map((t) =>
            t.id === targetOccupantId
              ? { ...t, name: targetTenantName, company: d.companyName || targetTenantName }
              : t
          )
        );
      } else {
        const newTenantId = `ten_${Date.now()}`;
        setTenantsList((prev) => [
          ...prev,
          { id: newTenantId, name: targetTenantName, company: d.companyName || targetTenantName },
        ]);
        targetOccupantId = newTenantId;
      }
    }

    // 2. Comprehensive Auto-fill of Tenant Form
    setTenantForm((prev) => {
      const nextCompanyType = d.companyType || prev.companyType || "pvt_ltd";
      const nextOccupant = d.occupantName || d.companyName || prev.occupantName;
      const nextCompany = d.companyName || d.occupantName || prev.companyName;
      const nextPan = (d.tenantPan || prev.pan).toUpperCase().slice(0, 10);
      const nextCin = nextCompanyType === "sole_proprietorship" ? "" : (d.tenantCin || prev.cinNumber).toUpperCase().slice(0, 21);
      const nextGst = (d.tenantGst || prev.gst).toUpperCase().slice(0, 15);
      const nextPhone = d.tenantPhone || prev.phone;
      const nextEmail = d.tenantEmail || prev.email || "";
      const nextAddress = d.tenantAddress || prev.billingAddress;
      const nextSignatory = d.signatoryName || prev.signatoryName;

      return {
        ...prev,
        companyType: nextCompanyType,
        occupantName: nextOccupant,
        companyName: nextCompany,
        tradeName: nextCompany,
        pan: nextPan,
        cinNumber: nextCin,
        gst: nextGst,
        phone: nextPhone,
        email: nextEmail,
        billingAddress: nextAddress,
        signatoryName: nextSignatory,
      };
    });

    // 3. Demised Floor & Unit Selection
    let targetSpaceId = contractForm.spaceId;
    if (d.floor !== undefined && d.floor !== null && d.floor !== "") {
      const flStr = String(d.floor);
      setSelectedTenantFloor(flStr);
      setSelectedContractFloor(flStr);

      const floorSpaces = spacesList.filter((s) => {
        const sFl = (s.floorName || "").toLowerCase().trim();
        return (
          sFl === `floor ${flStr}` ||
          sFl === `f${flStr}` ||
          sFl === flStr ||
          sFl === formatFloorName(Number(flStr)).toLowerCase() ||
          (flStr === "0" && (sFl.includes("ground") || sFl === "g"))
        );
      });
      const matchedSpace = floorSpaces.find((s) => Math.abs((s.area || 0) - (d.areaSqft || 0)) < 100);
      if (matchedSpace) {
        setSelectedTenantSuites([matchedSpace.id]);
        targetSpaceId = matchedSpace.id;
      }
    } else if (d.areaSqft > 0) {
      const matchedSpace = spacesList.find((s) => Math.abs((s.area || 0) - d.areaSqft) < 100);
      if (matchedSpace) {
        targetSpaceId = matchedSpace.id;
        setSelectedTenantSuites([matchedSpace.id]);
      }
    }

    // 4. Commercial Property / Lessor match or update
    let targetPropertyId = contractForm.propertyId || propForm.existingPropId;
    if (d.propertyName || d.lessorName) {
      const docPropName = d.propertyName || d.lessorName;
      setPropForm((prev) => {
        const finalPropName = prev.propertyName || docPropName;
        const codeForDoc = prev.propertyCode || (finalPropName.trim() ? generateUniquePropertyCode(finalPropName.trim(), propertiesList.map((p) => p.name)) : "");
        return {
          ...prev,
          propertyName: finalPropName,
          propertyCode: codeForDoc,
          address: prev.address || d.tenantAddress || prev.address,
        };
      });
      const normDoc = docPropName.toLowerCase().replace(/[^a-z0-9]/g, "");
      const matchedProp = propertiesList.find((p) => {
        const normP = p.name.toLowerCase().replace(/[^a-z0-9]/g, "");
        return normP === normDoc || (normDoc.length >= 8 && normP.includes(normDoc)) || (normP.length >= 8 && normDoc.includes(normP));
      });
      if (matchedProp) {
        targetPropertyId = matchedProp.id;
      }
    }

    // 5. Billing SPV match or add
    if (d.billingEntity) {
      setBillingEntities((prev) => Array.from(new Set([...prev, d.billingEntity])));
    }

    // 6. Contract Form Auto-fill
    const calculatedRatePsf = d.ratePerSqft > 0
      ? d.ratePerSqft
      : (d.monthlyRent > 0 && d.areaSqft > 0 ? Math.round((d.monthlyRent / d.areaSqft) * 100) / 100 : 0);
    const calculatedDepositMonths = d.depositMonths > 0
      ? d.depositMonths
      : (d.securityDeposit > 0 && d.monthlyRent > 0 ? Math.round(d.securityDeposit / d.monthlyRent) : 0);

    setContractForm((prev) => ({
      ...prev,
      occupantId: targetOccupantId || prev.occupantId,
      propertyId: targetPropertyId || prev.propertyId,
      spaceId: targetSpaceId || prev.spaceId,
      areaSqft: d.areaSqft > 0 ? String(d.areaSqft) : prev.areaSqft,
      billingModel: d.billingModel || prev.billingModel || "Area-based",
      ratePerSqft: calculatedRatePsf > 0 ? String(calculatedRatePsf) : prev.ratePerSqft,
      ratePerSeat: d.ratePerSeat ? String(d.ratePerSeat) : prev.ratePerSeat,
      seatCount: d.seatCount ? String(d.seatCount) : prev.seatCount,
      bareShellRate: d.bareShellRate ? String(d.bareShellRate) : prev.bareShellRate,
      fitoutRate: d.fitoutRate ? String(d.fitoutRate) : prev.fitoutRate,
      monthlyRent: d.monthlyRent > 0 ? String(d.monthlyRent) : prev.monthlyRent,
      camType: d.camType || prev.camType,
      camRate: d.camRate > 0 ? String(d.camRate) : prev.camRate,
      camMonthly: d.camMonthly > 0 ? String(d.camMonthly) : prev.camMonthly,
      carParkingSlots: d.carParkingSlots !== undefined ? String(d.carParkingSlots) : "",
      carParkingFreeSlots: d.carParkingFreeSlots !== undefined ? String(d.carParkingFreeSlots) : "",
      carParkingPaidSlots: d.carParkingPaidSlots !== undefined ? String(d.carParkingPaidSlots) : "",
      carParkingRate: d.carParkingRate !== undefined ? String(d.carParkingRate) : "",
      twoWheelerSlots: d.twoWheelerSlots !== undefined ? String(d.twoWheelerSlots) : "",
      twoWheelerFreeSlots: d.twoWheelerFreeSlots !== undefined ? String(d.twoWheelerFreeSlots) : "",
      twoWheelerPaidSlots: d.twoWheelerPaidSlots !== undefined ? String(d.twoWheelerPaidSlots) : "",
      twoWheelerRate: d.twoWheelerRate !== undefined ? String(d.twoWheelerRate) : "",
      securityDeposit: d.securityDeposit > 0 ? String(d.securityDeposit) : prev.securityDeposit,
      depositMonths: calculatedDepositMonths > 0 ? String(calculatedDepositMonths) : prev.depositMonths,
      fitoutDays: d.fitoutDays !== undefined ? String(d.fitoutDays) : prev.fitoutDays,
      lockInMonths: d.lockInMonths !== undefined ? String(d.lockInMonths) : prev.lockInMonths,
      lockInZeroExplicit: d.lockInMonths === 0,
      lockInEndDate: (() => {
        const nextS = d.startDate || prev.startDate;
        const nextE = d.endDate || prev.endDate;
        const nextF = d.fitoutDays !== undefined ? d.fitoutDays : prev.fitoutDays;
        const nextL = d.lockInMonths !== undefined ? d.lockInMonths : prev.lockInMonths;
        return syncContractLockIn({
          startDate: nextS,
          endDate: nextE,
          fitoutDays: nextF,
          lockInCommencement: prev.lockInCommencement,
          currentLockInMonths: nextL,
          explicitZero: d.lockInMonths === 0,
        }).lockInEndDate;
      })(),
      noticeDays: d.noticeDays !== undefined ? String(d.noticeDays) : prev.noticeDays,
      startDate: d.startDate || prev.startDate,
      endDate: d.endDate || prev.endDate,
      escalationPct: d.escalationPct !== undefined ? String(d.escalationPct) : prev.escalationPct,
      escalationFrequency: d.escalationFrequency === "Triennial" ? "Biannual" : (d.escalationFrequency || prev.escalationFrequency),
      escalationStartDate: d.escalationStartDate || prev.escalationStartDate,
      billingEntity: d.billingEntity || d.lessorName || prev.billingEntity,
      paymentTerms: d.paymentTerms || prev.paymentTerms,
      stampDutySharing: d.stampDutySharing || prev.stampDutySharing,
      notes: d.notes || prev.notes,
    }));

    // Record changed keys for yellow highlight
    const list = diffsList || agreementDifferences;
    const changed = new Set([
      "occupantName",
      "companyName",
      "pan",
      "cinNumber",
      "gst",
      "phone",
      "email",
      "billingAddress",
      "areaSqft",
      "monthlyRent",
      "ratePerSqft",
      "securityDeposit",
      "startDate",
      "endDate",
      "lockInMonths",
      "escalationPct",
      ...list.filter((x) => x.hasVariance).map((x) => x.fieldKey),
    ]);
    setChangedFieldKeys(changed);

    showToast(
      `✓ Agreement terms applied! All tenant particulars & lease parameters filled.`
    );
  };

  // ──── SUBMIT 5: CONTRACT / LEASE ────
  const handleSaveContract = async (e: React.FormEvent, targetAction: "finish" | "delegate" = "finish") => {
    e.preventDefault();
    const isPayableHeadLease = contractForm.contractDirection === "payable";
    const effectiveOccupantId = contractForm.occupantId || tenantsList[0]?.id;
    if (!isPayableHeadLease && !effectiveOccupantId) {
      showToast("Please select an occupant / tenant", "error");
      return;
    }
    if (isPayableHeadLease && !contractForm.masterLandlordName.trim()) {
      showToast("Please enter Master Landlord / Lessor Legal Name for Head Lease", "error");
      return;
    }

    // Auto-resolve or validate demised space
    let targetSpaceId = contractForm.spaceId;
    if (!targetSpaceId && (displaySpaces.length > 0 || spacesList.length > 0)) {
      targetSpaceId = displaySpaces[0]?.id || spacesList[0]?.id;
    }

    if (!contractForm.startDate || !contractForm.endDate) {
      showToast("Start and End dates are compulsory", "error");
      return;
    }
    const enteredRent = Number(contractForm.monthlyRent) || 0;
    if (enteredRent <= 0) {
      showToast("Please provide or calculate Monthly Rent Amount", "error");
      return;
    }

    // Security Deposit: Keep 0 unless explicitly entered or selected by user
    const effectiveSecurityDeposit = contractForm.securityDeposit !== ""
      ? contractForm.securityDeposit
      : "0";

    // Parking terms: default to 0 slots if not specified
    const carFree = contractForm.carParkingFreeSlots !== "" ? Number(contractForm.carParkingFreeSlots) : 0;
    const carPaid = contractForm.carParkingPaidSlots !== "" ? Number(contractForm.carParkingPaidSlots) : 0;
    const carRate = Number(contractForm.carParkingRate) || 0;
    const bikeFree = contractForm.twoWheelerFreeSlots !== "" ? Number(contractForm.twoWheelerFreeSlots) : 0;
    const bikePaid = contractForm.twoWheelerPaidSlots !== "" ? Number(contractForm.twoWheelerPaidSlots) : 0;
    const bikeRate = Number(contractForm.twoWheelerRate) || 0;

    if (carPaid > 0 && carRate <= 0) {
      showToast("Please enter monthly rate per paid car parking slot", "error");
      return;
    }
    if (bikePaid > 0 && bikeRate <= 0) {
      showToast("Please enter monthly rate per paid two-wheeler slot", "error");
      return;
    }

    // Capacity Sanity: Leased area cannot exceed property/unit capacity
    const isWholeBuildingOrMulti =
      propForm.leasingModel === "single_tenant" ||
      selectedTenantFloor === "all" ||
      selectedTenantSuites.length > 1;

    const activeSpaceObj = displaySpaces.find((s) => s.id === (targetSpaceId || contractForm.spaceId));
    const contractedArea = Number(contractForm.areaSqft) || 0;
    const maxAllowedArea = isWholeBuildingOrMulti
      ? (Number(propForm.areaSqft) || Number(activePropertyObj?.area) || 1000000)
      : (Number(activeSpaceObj?.area) || Number(propForm.areaSqft) || 0);

    if (maxAllowedArea > 0 && contractedArea > maxAllowedArea * 1.05) {
      showToast(
        `Area error: Contracted area (${contractedArea.toLocaleString("en-IN")} Sq.Ft) exceeds leasable capacity (${maxAllowedArea.toLocaleString("en-IN")} Sq.Ft).`,
        "error"
      );
      return;
    }

    if (
      contractForm.billingModel === "Seat-based" &&
      activeSpaceObj?.workstationsCount &&
      activeSpaceObj.workstationsCount > 0 &&
      (Number(contractForm.seatCount) || 0) > activeSpaceObj.workstationsCount
    ) {
      showToast(
        `Seat cap exceeded: ${Number(contractForm.seatCount)} seats exceeds workstation capacity (${activeSpaceObj.workstationsCount} desks) on ${activeSpaceObj.name}.`,
        "error"
      );
      return;
    }

    setLoading(true);
    try {
      const authHeaders = getClientAuthHeaders();

      // If targetSpaceId is still missing (e.g. single-tenant asset that skipped space creation), provision it on-the-fly
      if (!targetSpaceId) {
        try {
          const curBId = contractForm.buildingId || displayBuildings[0]?.id;
          const spRes = await fetch("/api/spaces", {
            method: "POST",
            headers: { "Content-Type": "application/json", ...authHeaders },
            body: JSON.stringify({
              space_name: `${propForm.propertyName.trim() || "Commercial Asset"} - Entire Facility`,
              space_code: `SP-${propForm.propertyCode || "DG"}-ALL`,
              building_id: curBId || undefined,
              property_id: contractForm.propertyId || propForm.existingPropId || undefined,
              chargeable_area_sqft: contractedArea || Number(propForm.areaSqft) || Number(activePropertyObj?.area) || 0,
              floor_name: "All Floors",
              space_type: propForm.leasingModel === "single_tenant" ? "entire_building" : "suite",
              occupancy_status: "vacant",
              fitout_condition: propForm.fitoutCondition || "Warm Shell",
            }),
          });
          if (spRes.ok) {
            const spJson = await spRes.json();
            targetSpaceId = spJson.data?.id;
          }
        } catch {}
      }

      if (!targetSpaceId) {
        showToast("Please select or assign a demised unit / space", "error");
        setLoading(false);
        return;
      }
      const dbBillingModel =
        contractForm.billingModel === "Seat-based"
          ? "seats"
          : contractForm.billingModel === "Fixed"
          ? "fixed"
          : "area";

      const camAmount =
        contractForm.camType === "Included"
          ? 0
          : contractForm.camType === "Per Sq.Ft"
          ? Math.round((Number(contractForm.camRate) || 0) * (Number(contractForm.areaSqft) || 0))
          : Number(contractForm.camMonthly) || 0;

      const carPaid = Number(contractForm.carParkingPaidSlots) || 0;
      const carFree = Number(contractForm.carParkingFreeSlots) || 0;
      const carRate = Number(contractForm.carParkingRate) || 0;
      const bikePaid = Number(contractForm.twoWheelerPaidSlots) || 0;
      const bikeFree = Number(contractForm.twoWheelerFreeSlots) || 0;
      const bikeRate = Number(contractForm.twoWheelerRate) || 0;
      const parkingAmount = (carPaid * carRate) + (bikePaid * bikeRate);

      const notesSummary = [
        contractForm.notes,
        contractForm.billingModel ? `Model: ${contractForm.billingModel}` : null,
        contractForm.ratePerSqft ? `Rate PSF: ₹${contractForm.ratePerSqft}/sqft` : null,
        contractForm.ratePerSeat ? `Rate Seat: ₹${contractForm.ratePerSeat}/seat (${contractForm.seatCount} seats)` : null,
        contractForm.camType === "Included" ? "CAM: Included in Base Rent" : (camAmount > 0 ? `CAM: ₹${camAmount.toLocaleString("en-IN")}/mo (${contractForm.camType})` : null),
        contractForm.electricityBillingType === "sub_metered"
          ? `Electricity: Sub-Metered${contractForm.gridRatePerKwh || contractForm.dgBackupRatePerKwh ? ` (${[contractForm.gridRatePerKwh ? `Grid: ₹${contractForm.gridRatePerKwh}/unit` : null, contractForm.dgBackupRatePerKwh ? `DG: ₹${contractForm.dgBackupRatePerKwh}/unit` : null].filter(Boolean).join(", ")})` : ""}`
          : contractForm.electricityBillingType === "fixed_monthly"
          ? `Electricity: Fixed ₹${contractForm.fixedMonthlyUtility}/month`
          : `Electricity: ${contractForm.electricityBillingType === "included_in_cam" ? "Included in CAM" : "Direct Discom"}`,
        contractForm.hvacOperatingHours ? `HVAC: ${contractForm.hvacOperatingHours}` : null,
        contractForm.overtimeHvacRatePerHour ? `Overtime HVAC: ₹${contractForm.overtimeHvacRatePerHour}/hr` : null,
        parkingAmount > 0 ? `Parking: ₹${parkingAmount.toLocaleString("en-IN")}/mo (${carFree + carPaid} Cars [${carFree} Free, ${carPaid} Paid], ${bikeFree + bikePaid} Bikes [${bikeFree} Free, ${bikePaid} Paid])` : null,
        contractForm.fitoutDays ? `Fit-out Period: ${contractForm.fitoutDays} days` : null,
        contractForm.stampDutySharing ? `Stamp Duty: ${contractForm.stampDutySharing}` : null,
      ]
        .filter(Boolean)
        .join(" | ");

      // RR-04: Calculate Rent Commencement Date (Fitout days rent-free offset) using local calendar math
      const fitoutDaysNum = Math.max(0, Math.trunc(Number(contractForm.fitoutDays) || 0));
      const commencementDate: string | null =
        fitoutDaysNum > 0 && contractForm.startDate && parseLocalYmd(contractForm.startDate)
          ? addDaysYmd(contractForm.startDate, fitoutDaysNum)
          : null;

      // RR-37: Calculate Lock-in End Date & enforce Lock-in <= Tenure (inclusive calendar end date)
      const lockInMonthsNum = Math.max(0, Number(contractForm.lockInMonths) || 0);
      const tenureInfo = calculateLeaseTenure(contractForm.startDate, contractForm.endDate);
      let lockInEndDate: string | null = null;
      if (lockInMonthsNum > 0 && contractForm.startDate && parseLocalYmd(contractForm.startDate)) {
        const lockBase =
          contractForm.lockInCommencement === "rcd" && commencementDate
            ? commencementDate
            : contractForm.startDate;
        lockInEndDate =
          contractForm.lockInEndDate ||
          computeInclusivePeriodEndYmd(lockBase, lockInMonthsNum, contractForm.endDate || undefined);
      }

      if (tenureInfo.valid && lockInEndDate && contractForm.endDate && lockInEndDate > contractForm.endDate) {
        showToast(
          `Lock-in period (${formatDisplayDateInr(lockInEndDate)}) cannot extend beyond Contract End Date (${formatDisplayDateInr(contractForm.endDate)}).`,
          "error"
        );
        setLoading(false);
        return;
      }

      const escalationAnchor: "start" | "rcd" = contractForm.escalationAnchor === "rcd" ? "rcd" : "start";
      const tdsPolicy = normalizeTdsPolicy({
        enabled: contractForm.tdsEnabled,
        presetMode: contractForm.tdsPreset,
        rentRatePercent: Number(contractForm.tdsRentPct) || 0,
        camRatePercent: Number(contractForm.tdsCamPct) || 0,
        parkingRatePercent: Number(contractForm.tdsParkingPct) || 0,
        utilityRatePercent: Number(contractForm.tdsUtilityPct) || 0,
      });

      // RR-05, RR-06 & RR-29: Structured Charges Payload (Keep Fixed lump-sum exact without /sqft rounding)
      const isFixedModel = contractForm.billingModel === "Fixed";
      const initialChargeRate = contractForm.billingModel === "Seat-based"
        ? (contractForm.ratePerSeat || enteredRent)
        : isFixedModel
        ? enteredRent
        : (contractForm.ratePerSqft || Math.round(enteredRent / (Number(contractForm.areaSqft) || 1)));

      const structuredCharges: any[] = [
        {
          component: "base_rent",
          invoice_group: "rent",
          calc_basis:
            contractForm.billingModel === "Seat-based"
              ? "per_seat"
              : isFixedModel
              ? "fixed"
              : "per_area",
          rate: initialChargeRate,
          quantity_basis:
            contractForm.billingModel === "Seat-based"
              ? contractForm.seatCount
              : isFixedModel
              ? "1"
              : contractForm.areaSqft,
          rate_period: "month",
          start_date: contractForm.startDate,
          end_date: contractForm.endDate,
          hsn_sac: "997212",
        },
      ];

      // RR-01: Calculate complete rent_steps schedule if escalation enabled (local calendar math)
      const escPctNum = Number(contractForm.escalationPct) || 0;
      if (escPctNum > 0) {
        const numRate = Number(initialChargeRate) || 0;
        const cycleMonths = getCycleMonthsFromFrequency(contractForm.escalationFrequency);
        const stepsArr: any[] = [];
        let sNo = 1;
        const cStart = contractForm.startDate;
        const escAnchorBase = escalationAnchor === "rcd" && commencementDate ? commencementDate : contractForm.startDate;
        const cEnd = contractForm.endDate;
        const todayStr = getTodayLocalYmd();

        stepsArr.push({
          step_no: sNo++,
          effective_date: cStart,
          escalation_type: "percentage",
          rate: String(numRate),
          escalation_value: "0",
          cycle_months: cycleMonths,
          status: cStart <= todayStr ? "applied" : "scheduled",
        });

        let nextDateStr =
          contractForm.escalationStartDate && parseLocalYmd(contractForm.escalationStartDate)
            ? contractForm.escalationStartDate.slice(0, 10)
            : addMonthsYmd(escAnchorBase, cycleMonths);
        let currR = numRate;

        while (nextDateStr && nextDateStr <= cEnd && sNo <= 20) {
          currR = roundInr(currR * (1 + escPctNum / 100));
          stepsArr.push({
            step_no: sNo++,
            effective_date: nextDateStr,
            escalation_type: "percentage",
            rate: String(currR),
            escalation_value: String(escPctNum),
            cycle_months: cycleMonths,
            status: nextDateStr <= todayStr ? "due" : "scheduled",
          });
          nextDateStr = addMonthsYmd(nextDateStr, cycleMonths);
        }

        structuredCharges[0].rent_steps = stepsArr;
      }

      const fitoutChargeStart =
        fitoutDaysNum > 0 && !contractForm.camPayableDuringFitout && commencementDate && commencementDate <= contractForm.endDate
          ? commencementDate
          : contractForm.startDate;

      if (camAmount > 0) {
        structuredCharges.push({
          component: "cam",
          invoice_group: "cam",
          calc_basis: contractForm.camType === "Per Sq.Ft" ? "per_area" : "fixed",
          rate: contractForm.camType === "Per Sq.Ft" ? contractForm.camRate : camAmount,
          quantity_basis: contractForm.camType === "Per Sq.Ft" ? contractForm.areaSqft : "1",
          rate_period: "month",
          start_date: fitoutChargeStart,
          end_date: contractForm.endDate,
          hsn_sac: "997221",
        });
      }

      if (parkingAmount > 0) {
        structuredCharges.push({
          component: "parking",
          invoice_group: "utility",
          calc_basis: "fixed",
          rate: String(parkingAmount),
          quantity_basis: "1",
          rate_period: "month",
          start_date: fitoutChargeStart,
          end_date: contractForm.endDate,
          hsn_sac: "9967",
        });
      }

      const res = await fetch("/api/contracts", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders,
        },
        body: JSON.stringify({
          occupant_id: isPayableHeadLease ? undefined : effectiveOccupantId,
          master_landlord_name: isPayableHeadLease ? contractForm.masterLandlordName.trim() : undefined,
          direction: isPayableHeadLease ? "payable" : "receivable",
          space_id: targetSpaceId,
          space_ids: selectedTenantSuites.length > 0 ? selectedTenantSuites : [targetSpaceId].filter(Boolean),
          contract_code: `${isPayableHeadLease ? "HL" : "LEAS"}-${Date.now().toString().slice(-5)}`,
          start_date: contractForm.startDate,
          end_date: contractForm.endDate,
          commencement_date: commencementDate || contractForm.startDate,
          lock_in_end_date: lockInEndDate,
          fitout_days: fitoutDaysNum,
          cam_payable_during_fitout: contractForm.camPayableDuringFitout,
          escalation_anchor: escalationAnchor,
          tds_applicable: tdsPolicy.enabled,
          tds_policy: tdsPolicy,
          contract_type: isPayableHeadLease ? "head_lease" : "lease",
          base_rent_rate: enteredRent,
          billing_model: dbBillingModel,
          escalation_type: "percentage",
          escalation_value: Number(contractForm.escalationPct) || 0,
          escalation_frequency: contractForm.escalationFrequency,
          escalation_start_date: contractForm.escalationStartDate || undefined,
          has_escalation: Boolean(Number(contractForm.escalationPct) > 0),
          seat_count: contractForm.billingModel === "Seat-based" ? Number(contractForm.seatCount) || 0 : undefined,
          deposit_amount_inr: Number(effectiveSecurityDeposit) || 0,
          lock_in_period_days: lockInMonthsNum * 30,
          lock_in_months: lockInMonthsNum,
          notice_period_days: Number(contractForm.noticeDays) || 0,
          billing_entity: contractForm.billingEntity.trim(),
          payment_terms: contractForm.paymentTerms.trim(),
          stamp_duty_sharing: contractForm.stampDutySharing,
          charges: structuredCharges,
          remarks: notesSummary,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        if (typeof window !== "undefined") {
          window.dispatchEvent(new Event("rent_roll_updated"));
        }
        onSuccess?.();
        if (targetAction === "delegate") {
          showToast("✓ Commercial Lease Contract registered! Proceeding to Management Assignment.");
          setDelegationForm((prev) => ({
            ...prev,
            propertyId: contractForm.propertyId || propForm.existingPropId || prev.propertyId,
            propertyName:
              propertiesList.find((p) => p.id === (contractForm.propertyId || propForm.existingPropId))?.name ||
              propForm.propertyName ||
              prev.propertyName,
          }));
          setActiveTab("delegation");
        } else {
          showToast("✓ Commercial Lease Contract registered successfully! Setup complete.");
          setPostContractChoice("self_managed");
          setTimeout(() => {
            clearWizardDraft();
            resetPropertyForm();
            onClose();
          }, 1200);
        }
      } else {
        const errorDetail = data.details
          ? (Array.isArray(data.details) ? data.details.map((d: any) => d.message || d.error || JSON.stringify(d)).join(". ") : JSON.stringify(data.details))
          : (data.message || data.error || "Failed to create lease contract");
        showToast(errorDetail, "error");
      }
    } catch (err: any) {
      showToast(err.message || "Network error", "error");
    } finally {
      setLoading(false);
    }
  };

  // Space select auto-fills area & recalculates monthly rent
  const handleSpaceSelect = (spaceId: string) => {
    const selected = spacesList.find((s) => s.id === spaceId);
    setContractForm((prev) => {
      const nextArea = selected ? String(selected.area || "") : prev.areaSqft;
      return {
        ...prev,
        spaceId,
        buildingId: selected?.buildingId || prev.buildingId,
        areaSqft: nextArea,
        monthlyRent: recalculateAreaRent(prev.billingModel, prev.ratePerSqft, nextArea, prev.monthlyRent),
      };
    });
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-4 overflow-hidden">
      <div className="relative w-full max-w-3xl max-h-[90vh] flex flex-col rounded-3xl bg-white border border-slate-200 shadow-2xl text-left animate-in fade-in zoom-in-95 duration-150">
        {/* Top Decorative Gradient */}
        <div className="h-2 bg-gradient-to-r from-[#0F8B7D] via-teal-400 to-[#071324] shrink-0 rounded-t-3xl" />

        {/* Header */}
        <div className="px-5 sm:px-7 py-4 border-b border-slate-100 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-teal-50 border border-teal-200 flex items-center justify-center text-[#0F8B7D] shrink-0">
              <Layers size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-black uppercase tracking-wider text-teal-800 bg-teal-50 px-2 py-0.5 rounded border border-teal-200">
                  Asset &amp; Lease Setup
                </span>
                <span className="text-xs text-slate-400 font-semibold">Live Operational Setup</span>
              </div>
              <h2 className="text-base sm:text-lg font-black text-slate-900 mt-0.5">
                Commercial Hierarchy &amp; Lease Setup
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {activeTab !== "delegation" && (
              <button
                type="button"
                onClick={() => setExcelImporterOpen(true)}
                className="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-emerald-800 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-2xs"
                title="Bulk import properties, units, and tenants via spreadsheet"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                <span>Upload in Bulk</span>
              </button>
            )}

            <button
              onClick={handleModalClose}
              className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Feedback Alert Toast */}
        {feedback && (
          <div
            className={`mx-5 sm:mx-7 mt-3 p-3 rounded-xl border text-xs font-bold flex items-center gap-2 shrink-0 animate-in slide-in-from-top-1 ${
              feedback.type === "success"
                ? "bg-emerald-50 text-emerald-900 border-emerald-200"
                : "bg-rose-50 text-rose-900 border-rose-200"
            }`}
          >
            {feedback.type === "success" ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
            <span>{feedback.text}</span>
          </div>
        )}

        {/* Draft Auto-Saved Indicator Banner */}
        {isDraftRestored && !isDraftBannerDismissed && (
          <div className="mx-5 sm:mx-7 mt-3 p-2.5 sm:p-3 rounded-2xl bg-teal-50/95 border border-teal-200 text-teal-950 text-xs font-medium flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 animate-in fade-in shadow-2xs">
            <div className="flex items-center gap-2 min-w-0">
              <Sparkles size={15} className="text-[#0F8B7D] shrink-0" />
              <span className="truncate sm:whitespace-normal">
                <strong>Draft Restored:</strong> Resumed at {
                  activeTab === "property"
                    ? "Step 1: Property & Facility"
                    : activeTab === "space" || activeTab === "tenant"
                    ? "Step 2: Tenant & Demised Premises"
                    : activeTab === "contract"
                    ? "Step 3: Commercial Lease Contract"
                    : "Step 4: Assign Management"
                }{propForm.propertyName ? ` for "${propForm.propertyName}"` : ""}. All your previously entered details have been preserved.
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0 ml-auto sm:ml-0">
              <button
                type="button"
                onClick={handleDiscardDraft}
                className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-[11px] font-bold text-rose-700 hover:text-rose-900 transition cursor-pointer flex items-center gap-1 shadow-2xs"
              >
                <RotateCcw size={12} />
                <span>Discard &amp; Start Over</span>
              </button>
              <button
                type="button"
                onClick={() => setIsDraftBannerDismissed(true)}
                className="w-6 h-6 rounded-full bg-white hover:bg-slate-100 border border-slate-300 text-slate-600 hover:text-slate-900 transition cursor-pointer flex items-center justify-center shrink-0 shadow-2xs"
                title="Dismiss Banner"
                aria-label="Dismiss Banner"
              >
                <X size={13} />
              </button>
            </div>
          </div>
        )}

        {/* Temporary Highlight Indicator Banner */}
        {changedFieldKeys.size > 0 && (
          <div className="mx-5 sm:mx-7 mt-3 p-3 rounded-2xl bg-amber-50 border border-amber-300 text-amber-950 text-xs font-medium flex items-center justify-between gap-3 animate-in fade-in">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-500 animate-pulse shrink-0" />
              <span>
                <strong>{changedFieldKeys.size} field{changedFieldKeys.size > 1 ? "s" : ""} updated</strong> according to Rent Agreement (highlighted in yellow below). Click anywhere or edit to dismiss.
              </span>
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setChangedFieldKeys(new Set());
              }}
              className="text-[11px] font-bold text-amber-800 hover:text-amber-950 underline shrink-0 cursor-pointer"
            >
              Dismiss Highlight
            </button>
          </div>
        )}

        {/* Navigation Tabs (5 Steps or 4 Steps when skipping Space step) */}
        <div className="px-5 sm:px-7 pt-3 border-b border-slate-100 flex items-center gap-1 overflow-x-auto shrink-0 bg-slate-50/70">
          <button
            type="button"
            onClick={() => setActiveTab("property")}
            className={`px-3 py-2 text-xs font-bold rounded-t-xl transition-all border-b-2 flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              activeTab === "property"
                ? "border-[#0F8B7D] text-[#0F8B7D] bg-white font-black"
                : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            <Building2 size={14} />
            <span>{shouldSkipSpaceStep ? "1. Property & Facility" : "1. Property & Towers"}</span>
          </button>

          {!shouldSkipSpaceStep && (
            <button
              type="button"
              onClick={() => setActiveTab("space")}
              className={`px-3 py-2 text-xs font-bold rounded-t-xl transition-all border-b-2 flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                activeTab === "space"
                  ? "border-[#0F8B7D] text-[#0F8B7D] bg-white font-black"
                  : "border-transparent text-slate-500 hover:text-slate-800"
              }`}
            >
              <Layers size={14} />
              <span>2. Spaces &amp; Units ({displaySpaces.length})</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              if (!tenantForm.companyName.trim() && tenantsList.length > 0) {
                const activeTenant =
                  tenantsList.find((item) => item.id === contractForm.occupantId) || tenantsList[0];
                if (activeTenant) {
                  setTenantForm((prev) => ({
                    ...prev,
                    companyType: (activeTenant.companyType as any) || prev.companyType,
                    companyName: activeTenant.name || "",
                    tradeName: activeTenant.company || activeTenant.name || "",
                    pan: activeTenant.pan || "",
                    gst: activeTenant.gstin || "",
                    cinNumber: activeTenant.cin || "",
                    billingAddress: activeTenant.billingAddress || "",
                    city: activeTenant.city || "",
                    state: activeTenant.state || "",
                    pincode: activeTenant.pincode || "",
                    signatoryName: activeTenant.signatoryName || "",
                    occupantName: activeTenant.signatoryName || "",
                    signatoryDesignation: activeTenant.signatoryDesignation || "",
                    industryType: activeTenant.industrySector || prev.industryType,
                    email: activeTenant.email || "",
                    phone: activeTenant.phone || "",
                    altContactName: (activeTenant as any).altContactName || "",
                    altContactPhone: (activeTenant as any).altContactPhone || "",
                  }));
                  if (uploadedTenantFileList.length === 0) {
                    setTenantOnboardingMode("new");
                  }
                }
              }
              setActiveTab("tenant");
            }}
            className={`px-3 py-2 text-xs font-bold rounded-t-xl transition-all border-b-2 flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              activeTab === "tenant"
                ? "border-[#0F8B7D] text-[#0F8B7D] bg-white font-black"
                : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            <User size={14} />
            <span>
              {shouldSkipSpaceStep
                ? tenantsList.length > 0 ? `2. Tenants (${tenantsList.length})` : "2. Tenants"
                : tenantsList.length > 0 ? `3. Tenants (${tenantsList.length})` : "3. Tenants"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("contract")}
            className={`px-3 py-2 text-xs font-bold rounded-t-xl transition-all border-b-2 flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              activeTab === "contract"
                ? "border-[#0F8B7D] text-[#0F8B7D] bg-white font-black"
                : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            <FileText size={14} />
            <span>{shouldSkipSpaceStep ? "3. Lease Contract" : "4. Lease Contract"}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("delegation")}
            className={`px-3 py-2 text-xs font-bold rounded-t-xl transition-all border-b-2 flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              activeTab === "delegation"
                ? "border-[#0F8B7D] text-[#0F8B7D] bg-white font-black"
                : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            <UserCheck size={14} />
            <span>{shouldSkipSpaceStep ? "4. Assign Management" : "5. Assign Management"}</span>
          </button>
        </div>

        {/* Modal Scrollable Body */}
        <div className="overflow-y-auto px-5 sm:px-8 py-5 flex-1">
          {/* ════════════════ TAB 1: PROPERTY MASTER & LEGAL ENTITY ════════════════ */}
          {activeTab === "property" && (
            <form onSubmit={handleSaveProperty} className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm sm:text-base font-bold text-slate-900 tracking-tight">
                      Property &amp; Towers Setup
                    </h3>
                    <span className="inline-flex items-center text-[10px] font-semibold text-teal-800 bg-teal-50 px-2 py-0.5 rounded-md border border-teal-200/70">
                      Step 1 of {shouldSkipSpaceStep ? 4 : 5}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Basic information, campus architecture, and legal entity details.
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      resetPropertyForm();
                      showToast("✓ Property form cleared");
                    }}
                    title="Clear all fields to start a blank property"
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 hover:text-slate-900 text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer shadow-2xs"
                  >
                    <RefreshCw size={12} />
                    <span>Clear</span>
                  </button>
                </div>
              </div>

              {/* Capacity Exhausted Banner (Point 5 & 12) */}
              {(() => {
                if (!checkIsOwnerSubscribed() || subscribedCapacity <= 0) return null;
                const effCap = subscribedCapacity;
                const currArea = propertiesList
                  .filter((p) => p.id !== propForm.existingPropId)
                  .reduce((acc, p) => acc + (Number(p.area) || 0), 0);
                const isExhausted = currArea >= effCap;
                if (!isExhausted) return null;
                return (
                  <div className="p-4 rounded-2xl bg-gradient-to-r from-rose-50 to-amber-50 border border-rose-300 text-rose-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs animate-in fade-in duration-200">
                    <div className="flex items-start gap-3">
                      <div className="w-8 h-8 rounded-xl bg-rose-100 border border-rose-200 flex items-center justify-center shrink-0 text-rose-700 mt-0.5 sm:mt-0">
                        <AlertCircle size={18} />
                      </div>
                      <div>
                        <h4 className="text-xs sm:text-sm font-bold text-rose-950">
                          Portfolio Capacity Limit Reached (100% Used)
                        </h4>
                        <p className="text-[11px] sm:text-xs text-rose-800 mt-0.5 leading-relaxed">
                          You have utilized <strong>{currArea.toLocaleString("en-IN")} Sq.Ft</strong> out of your <strong>{effCap.toLocaleString("en-IN")} Sq.Ft</strong> licensed capacity. Note: Deleting previous properties does not refund or replenish licensed square footage. Please upgrade your capacity to add new properties.
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                      <a
                        href="/operate/subscription"
                        className="px-3.5 py-1.5 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-xl shadow-sm transition flex items-center gap-1.5"
                      >
                        <Zap size={13} />
                        <span>Upgrade Capacity</span>
                      </a>
                    </div>
                  </div>
                );
              })()}

              {/* ──── SECTION 1: PRIMARY BUILDING & COMMERCIAL ASSET SPECS ──── */}
              <div className="space-y-3.5">
                <div className="text-xs font-bold text-slate-700 flex items-center gap-2">
                  <Building2 size={14} className="text-teal-700" />
                  <span>Asset Profile &amp; Dimensions</span>
                </div>

                {/* Leasing Model: Single Tenant vs Multi-Tenant */}
                <div className="p-3.5 bg-slate-50 border border-slate-200/90 rounded-2xl space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="font-bold text-slate-800 text-xs flex items-center gap-1.5">
                      <Building2 size={14} className="text-[#0F8B7D]" />
                      <span>Property Leasing Structure *</span>
                    </label>
                    <span className="text-[10px] font-bold text-teal-800 bg-teal-100/70 border border-teal-200 px-2 py-0.5 rounded-full uppercase">
                      {propForm.leasingModel === "single_tenant" ? "Single Occupier (Skips Unit Breakdown)" : "Multi-Tenant (Unit Breakdown)"}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setPropForm((prev) => ({ ...prev, leasingModel: "single_tenant" }))}
                      className={`p-3 rounded-xl border text-left transition cursor-pointer flex items-start gap-2.5 ${
                        propForm.leasingModel === "single_tenant"
                          ? "border-[#0F8B7D] bg-teal-50/70 ring-1 ring-[#0F8B7D]/30 shadow-xs"
                          : "border-slate-200 bg-white hover:border-slate-300"
                      }`}
                    >
                      <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                        propForm.leasingModel === "single_tenant" ? "bg-[#0F8B7D] text-white" : "bg-slate-100 text-slate-600"
                      }`}>
                        <Building2 size={16} />
                      </div>
                      <div>
                        <div className="font-bold text-slate-900 text-xs flex items-center gap-1.5">
                          <span>Single Tenant (Entire Building)</span>
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Whole building is leased to 1 single company. Skips floor and unit breakdowns.
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setPropForm((prev) => ({ ...prev, leasingModel: "multi_tenant" }))}
                      className={`p-3 rounded-xl border text-left transition cursor-pointer flex items-start gap-2.5 ${
                        propForm.leasingModel === "multi_tenant"
                          ? "border-[#0F8B7D] bg-teal-50/70 ring-1 ring-[#0F8B7D]/30 shadow-xs"
                          : "border-slate-200 bg-white hover:border-slate-300"
                      }`}
                    >
                      <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                        propForm.leasingModel === "multi_tenant" ? "bg-[#0F8B7D] text-white" : "bg-slate-100 text-slate-600"
                      }`}>
                        <Layers size={16} />
                      </div>
                      <div>
                        <div className="font-bold text-slate-900 text-xs">
                          <span>Multi-Tenant (Separate Units)</span>
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Multiple demarcated floors &amp; units for different corporate tenants.
                        </p>
                      </div>
                    </button>
                  </div>
                </div>



                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
                  {/* Property Name */}
                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">Property Name *</label>
                    <input
                      type="text"
                      required
                      placeholder="Enter commercial property name"
                      value={propForm.propertyName}
                      onChange={(e) => {
                        const name = e.target.value;
                        if (!name.trim()) {
                          setPropForm((prev) => ({ ...prev, propertyName: name, propertyCode: "" }));
                          return;
                        }
                        const immediateCode = generateUniquePropertyCode(name.trim(), propertiesList.map((p) => p.name));
                        setPropForm((prev) => ({ ...prev, propertyName: name, propertyCode: immediateCode }));

                        // Query backend for guaranteed global uniqueness across all properties & users
                        fetch(`/api/rent-roll/properties/generate-code?name=${encodeURIComponent(name.trim())}`)
                          .then((r) => r.json())
                          .then((data) => {
                            if (data && data.success && data.code) {
                              setPropForm((prev) => {
                                if (prev.propertyName.trim() === name.trim()) {
                                  return { ...prev, propertyCode: data.code };
                                }
                                return prev;
                              });
                            }
                          })
                          .catch(() => {});
                      }}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium text-slate-900 focus:border-[#0F8B7D] outline-none"
                    />
                  </div>

                  {/* Property Code */}
                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">
                      Property Code
                    </label>
                    <div className="relative">
                      <input
                        type="text"
                        readOnly
                        placeholder="Auto-generated once name is entered"
                        value={propForm.propertyCode}
                        className="w-full pl-3 pr-9 py-2 rounded-xl border border-slate-200 bg-slate-50 font-mono font-bold text-slate-800 outline-none uppercase select-all placeholder:font-sans placeholder:font-normal placeholder:text-slate-400"
                      />
                      <button
                        type="button"
                        title="Regenerate property code"
                        onClick={async () => {
                          if (!propForm.propertyName.trim()) {
                            showToast("Please enter a property name first", "error");
                            return;
                          }
                          try {
                            const res = await fetch(`/api/rent-roll/properties/generate-code?name=${encodeURIComponent(propForm.propertyName.trim())}`);
                            const data = await res.json();
                            if (data && data.success && data.code) {
                              setPropForm((prev) => ({ ...prev, propertyCode: data.code }));
                              showToast(`✓ Generated unique property code: ${data.code}`);
                              return;
                            }
                          } catch {}
                          const newCode = generateUniquePropertyCode(
                            propForm.propertyName.trim(),
                            propertiesList.map((p) => p.name)
                          );
                          setPropForm((prev) => ({ ...prev, propertyCode: newCode }));
                          showToast("✓ Generated new property code");
                        }}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-[#0F8B7D] rounded-lg hover:bg-slate-200/60 transition cursor-pointer"
                      >
                        <RefreshCw size={13} />
                      </button>
                    </div>
                  </div>

                  {/* Asset Type Selector */}
                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">Commercial Asset Type *</label>
                    <select
                      value={propForm.propertyType}
                      onChange={(e) => handlePropertyTypeChange(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium text-slate-900 focus:border-[#0F8B7D] outline-none cursor-pointer"
                    >
                      {COMMERCIAL_ASSET_TYPES.map((type) => (
                        <option key={type.id} value={type.label}>
                          {type.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Total Leasable Area (With Real-Time Hard Quota Stop) */}
                  <div>
                    {(() => {
                      const enteredAreaNum = Number(propForm.areaSqft) || 0;
                      const currentPortfolioArea = propertiesList
        .filter((p) => p.id !== propForm.existingPropId)
        .reduce((acc, p) => acc + (Number(p.area) || 0), 0);
                      const projectedPortfolioArea = currentPortfolioArea + enteredAreaNum;
                      const isExceedingCapacity = isOwnerSubscribed && subscribedCapacity > 0 && projectedPortfolioArea > subscribedCapacity;
                      const excessSqft = isExceedingCapacity ? projectedPortfolioArea - subscribedCapacity : 0;

                      return (
                        <>
                          <div className="flex items-center justify-between mb-1">
                            <label className="font-semibold text-slate-700 block">
                              Total Leasable Area (Sq.Ft) *
                            </label>
                            {subscribedCapacity > 0 && (
                              <span className={`text-[10px] font-bold ${isExceedingCapacity ? "text-rose-600 font-extrabold" : "text-teal-700"}`}>
                                Licensed Limit: {subscribedCapacity.toLocaleString("en-IN")} Sq.Ft
                              </span>
                            )}
                          </div>
                          <input
                            type="number"
                            min="1"
                            required
                            placeholder="Enter total area (e.g. 1500, 10000, 50000)"
                            value={propForm.areaSqft}
                            onChange={(e) => handleAreaSqftChange(e.target.value)}
                            className={`w-full px-3 py-2 rounded-xl border font-mono font-bold outline-none transition ${
                              isExceedingCapacity
                                ? "border-rose-500 bg-rose-50 text-rose-950 focus:border-rose-600 ring-2 ring-rose-400/30"
                                : "border-slate-300 text-slate-900 focus:border-[#0F8B7D]"
                            }`}
                          />
                          {isExceedingCapacity && (
                            <div className="mt-2 p-2.5 rounded-xl bg-rose-50 border-2 border-rose-400 text-rose-950 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 shadow-xs animate-in fade-in">
                              <div className="flex items-start sm:items-center gap-1.5">
                                <AlertCircle size={16} className="text-rose-600 shrink-0 mt-0.5 sm:mt-0" />
                                <div>
                                  <span className="font-black text-rose-950 block">Hard Stop: Exceeds Licensed Capacity!</span>
                                  <span className="text-[11px] text-rose-800">
                                    Projected total ({projectedPortfolioArea.toLocaleString("en-IN")} Sq.Ft) exceeds your {subscribedCapacity.toLocaleString("en-IN")} Sq.Ft limit by <strong>{excessSqft.toLocaleString("en-IN")} Sq.Ft</strong>. Note: Previously registered assets consumed your quota and deletion does not refund square footage. Please upgrade your quota to add this property.
                                  </span>
                                </div>
                              </div>
                              <a
                                href="/operate/subscription"
                                target="_blank"
                                rel="noopener noreferrer"
                                className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white font-black text-[11px] rounded-lg shrink-0 text-center transition flex items-center justify-center gap-1 shadow-2xs"
                              >
                                <Zap size={11} />
                                <span>Upgrade Quota</span>
                              </a>
                            </div>
                          )}
                        </>
                      );
                    })()}
                  </div>

                  {/* Tower / Building Architecture - Asset-type aware Segmented Toggle */}
                  <div className="sm:col-span-2 space-y-2">
                    <label className="font-semibold text-slate-700 block text-xs">
                      {isSingleLevelAssetType(propForm.propertyType) ? "Facility Architecture" : "Property Architecture"}
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl border border-slate-200/80">
                      <button
                        type="button"
                        onClick={() => setPropForm({ ...propForm, hasMultipleBuildings: false, buildingsCount: "1" })}
                        className={`py-2 px-3 rounded-lg text-xs font-semibold transition flex items-center justify-center gap-2 cursor-pointer ${
                          !propForm.hasMultipleBuildings
                            ? "bg-white text-slate-900 shadow-xs font-bold border border-slate-200/70"
                            : "text-slate-500 hover:text-slate-800"
                        }`}
                      >
                        <Building size={14} className={!propForm.hasMultipleBuildings ? "text-[#0F8B7D]" : "text-slate-400"} />
                        <span>
                          {isSingleLevelAssetType(propForm.propertyType)
                            ? "Single Facility (1 Shed / Warehouse)"
                            : "Single Building (1 Tower)"}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setFloorBreakdown([]);
                          const nextCount = propForm.buildingsCount && propForm.buildingsCount !== "1" ? propForm.buildingsCount : "2";
                          if (towersBreakdown.length === 0) {
                            const countNum = Math.min(Math.max(parseInt(nextCount, 10) || 2, 2), 20);
                            const totalArea = Number(propForm.areaSqft) || 0;
                            const perTower = totalArea > 0 ? Math.floor(totalArea / countNum) : 0;
                            const remainder = totalArea > 0 ? totalArea - perTower * countNum : 0;
                            const defaultFloors = propForm.floorsCount || "5";
                            const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
                            setTowersBreakdown(
                              Array.from({ length: countNum }, (_, idx) => ({
                                id: String(idx + 1),
                                name: `Tower ${alphabet[idx] || idx + 1}`,
                                floorsCount: defaultFloors,
                                areaSqft: totalArea > 0 ? String(idx === 0 ? perTower + remainder : perTower) : "",
                                gateOrAddress: "",
                              }))
                            );
                          }
                          setPropForm({
                            ...propForm,
                            hasMultipleBuildings: true,
                            buildingsCount: nextCount,
                          });
                        }}
                        className={`py-2 px-3 rounded-lg text-xs font-semibold transition flex items-center justify-center gap-2 cursor-pointer ${
                          propForm.hasMultipleBuildings
                            ? "bg-white text-slate-900 shadow-xs font-bold border border-slate-200/70"
                            : "text-slate-500 hover:text-slate-800"
                        }`}
                      >
                        <Layers size={14} className={propForm.hasMultipleBuildings ? "text-[#0F8B7D]" : "text-slate-400"} />
                        <span>
                          {isSingleLevelAssetType(propForm.propertyType)
                            ? "Campus (Multiple Sheds / Units)"
                            : "Campus / Multiple Towers"}
                        </span>
                      </button>
                    </div>

                    {propForm.hasMultipleBuildings && (
                      <div className="mt-2 flex flex-wrap items-center gap-2.5 text-xs animate-in fade-in">
                        <span className="font-semibold text-slate-700">
                          {isSingleLevelAssetType(propForm.propertyType) ? "Total Sheds in Campus:" : "Total Towers in Campus:"}
                        </span>
                        <input
                          type="number"
                          min="1"
                          max="20"
                          placeholder="2"
                          value={propForm.buildingsCount || "2"}
                          onChange={(e) => handleBuildingsCountChange(e.target.value)}
                          className="w-16 px-2.5 py-1 rounded-xl border border-slate-300 font-mono text-xs font-bold text-slate-900 focus:border-[#0F8B7D] outline-none"
                        />
                      </div>
                    )}
                  </div>

                  {/* ──── CONDITIONAL: MULTIPLE TOWERS BREAKDOWN vs SINGLE BUILDING FLOOR BREAKDOWN ──── */}
                  {propForm.hasMultipleBuildings ? (
                    /* ──── MULTIPLE TOWERS / CAMPUS CONFIGURATION ──── */
                    <div className="sm:col-span-2 p-3.5 bg-teal-50/70 border border-teal-200 rounded-2xl space-y-3 animate-in fade-in">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-teal-100 pb-2">
                        <div>
                          <span className="text-xs font-black uppercase text-teal-950 block">
                            Campus Towers &amp; Buildings Configuration ({towersBreakdown.length} Towers)
                          </span>
                          <span className="text-[11px] text-teal-700 font-medium">
                            Configure each tower with its name, floor count, and leasable area.
                          </span>
                        </div>
                        <div className="flex items-center gap-2 self-start sm:self-auto">
                          <button
                            type="button"
                            onClick={autoDistributeTowerArea}
                            className="px-3 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold transition flex items-center gap-1.5 shrink-0 cursor-pointer shadow-2xs"
                          >
                            <Calculator size={13} />
                            <span>Distribute Area Equally</span>
                          </button>
                          <button
                            type="button"
                            onClick={handleAddTower}
                            className="px-3 py-1.5 rounded-xl border border-teal-300 bg-white hover:bg-teal-100 text-teal-900 text-xs font-bold transition flex items-center gap-1.5 shrink-0 cursor-pointer shadow-2xs"
                          >
                            <Plus size={13} />
                            <span>Add Tower</span>
                          </button>
                        </div>
                      </div>

                      {/* List of Towers */}
                      <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                        {towersBreakdown.map((tower, idx) => (
                          <div
                            key={tower.id}
                            className="p-3 rounded-xl bg-white border border-slate-200 space-y-2 text-xs shadow-2xs"
                          >
                            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                              {/* Tower Badge */}
                              <div className="sm:col-span-1 flex items-center justify-center">
                                <span className="w-6 h-6 rounded-lg bg-teal-100 text-teal-800 font-black flex items-center justify-center text-xs shrink-0">
                                  T{idx + 1}
                                </span>
                              </div>

                              {/* Tower Name */}
                              <div className="sm:col-span-4">
                                <label className="text-[10px] font-bold text-slate-500 uppercase block mb-0.5">
                                  Tower / Building Name *
                                </label>
                                <input
                                  type="text"
                                  required
                                  placeholder={`e.g. Tower ${String.fromCharCode(65 + idx)}`}
                                  value={tower.name}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setTowersBreakdown((prev) =>
                                      prev.map((t, i) => (i === idx ? { ...t, name: val } : t))
                                    );
                                  }}
                                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-bold text-slate-800 focus:border-[#0F8B7D] outline-none"
                                />
                              </div>

                              {/* Floors Count */}
                              <div className="sm:col-span-3">
                                <label className="text-[10px] font-bold text-slate-500 uppercase block mb-0.5">
                                  Floors in this Tower *
                                </label>
                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="number"
                                    min="1"
                                    max="100"
                                    required
                                    placeholder="e.g. 5"
                                    value={tower.floorsCount}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setTowersBreakdown((prev) =>
                                        prev.map((t, i) => (i === idx ? { ...t, floorsCount: val } : t))
                                      );
                                    }}
                                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono font-bold text-slate-800 focus:border-[#0F8B7D] outline-none"
                                  />
                                  <span className="text-[11px] font-medium text-slate-400 shrink-0">Floors</span>
                                </div>
                              </div>

                              {/* Leasable Area */}
                              <div className="sm:col-span-3">
                                <label className="text-[10px] font-bold text-slate-500 uppercase block mb-0.5">
                                  Leasable Area (Sq.Ft) *
                                </label>
                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="number"
                                    min="0"
                                    placeholder="e.g. 15000"
                                    value={tower.areaSqft}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setTowersBreakdown((prev) =>
                                        prev.map((t, i) => (i === idx ? { ...t, areaSqft: val } : t))
                                      );
                                    }}
                                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono font-bold text-slate-800 focus:border-[#0F8B7D] outline-none"
                                  />
                                  <span className="text-[11px] font-medium text-slate-400 shrink-0">Sq.Ft</span>
                                </div>
                              </div>

                              {/* Remove Tower Button */}
                              <div className="sm:col-span-1 flex items-center justify-end">
                                {towersBreakdown.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveTower(idx)}
                                    title="Remove this tower"
                                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                )}
                              </div>
                            </div>

                            {/* Tower Gate / Wing Landmark or Address */}
                            <div className="pt-1.5 border-t border-slate-100 flex items-center gap-2">
                              <span className="text-[10px] font-bold text-slate-400 uppercase shrink-0">
                                Tower Gate / Wing Location:
                              </span>
                              <input
                                type="text"
                                placeholder="e.g. North Boulevard Entrance / Wing B Gate"
                                value={tower.gateOrAddress || ""}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setTowersBreakdown((prev) =>
                                    prev.map((t, i) => (i === idx ? { ...t, gateOrAddress: val } : t))
                                  );
                                }}
                                className="flex-1 px-2.5 py-1 rounded-md border border-slate-200 text-xs font-medium text-slate-700 focus:border-[#0F8B7D] outline-none bg-slate-50/50"
                              />
                            </div>
                          </div>
                        ))}
                      </div>

                      {/* Towers Area & Floors Summary */}
                      {(() => {
                        const totalAllocated = towersBreakdown.reduce((sum, t) => sum + (Number(t.areaSqft) || 0), 0);
                        const totalFloors = towersBreakdown.reduce((sum, t) => sum + (Number(t.floorsCount) || 0), 0);
                        const totalPropArea = Number(propForm.areaSqft) || 0;
                        const diff = totalPropArea - totalAllocated;
                        return (
                          <div className="pt-2 border-t border-teal-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs font-bold">
                            <div className="flex items-center gap-2.5 text-slate-700">
                              <span>Total Towers: <strong className="text-teal-900 font-black">{towersBreakdown.length}</strong></span>
                              <span>•</span>
                              <span>Total Floors: <strong className="text-slate-900">{totalFloors} Floors</strong></span>
                              <span>•</span>
                              <span>Allocated Area: <strong className="font-mono text-slate-900">{totalAllocated.toLocaleString("en-IN")} Sq.Ft</strong></span>
                            </div>
                            {totalPropArea > 0 && (
                              <span
                                className={`text-[11px] px-2.5 py-0.5 rounded-md font-bold self-start sm:self-auto ${
                                  diff === 0
                                    ? "bg-emerald-100 text-emerald-800"
                                    : diff > 0
                                    ? "bg-amber-100 text-amber-900"
                                    : "bg-rose-100 text-rose-900"
                                }`}
                              >
                                {diff === 0
                                  ? "✓ Matches Total Property Leasable Area"
                                  : diff > 0
                                  ? `${diff.toLocaleString("en-IN")} Sq.Ft Unallocated`
                                  : `Exceeds Property Area by ${Math.abs(diff).toLocaleString("en-IN")} Sq.Ft`}
                              </span>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  ) : (
                    /* ──── SINGLE BUILDING / SHED LEVEL CONFIGURATION ──── */
                    <>
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="font-semibold text-slate-700 block">
                            {isSingleLevelAssetType(propForm.propertyType)
                              ? "Facility Levels / Upper Floors *"
                              : "Total Floors (Ground + Upper Floors, min 1) *"}
                          </label>
                          <span className="text-[11px] text-teal-700 font-semibold">
                            {isSingleLevelAssetType(propForm.propertyType)
                              ? "0 = Single Ground Shed · 1 = Ground + Mezzanine"
                              : "1 = Ground Floor only · 2 = Ground + 1st Floor"}
                          </span>
                        </div>
                        <input
                          type="number"
                          min={isSingleLevelAssetType(propForm.propertyType) ? 0 : 1}
                          max={50}
                          required
                          placeholder={isSingleLevelAssetType(propForm.propertyType) ? "0 (Ground Level)" : "e.g. 5 (Ground + 4 Upper Floors)"}
                          value={propForm.floorsCount}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (!isSingleLevelAssetType(propForm.propertyType) && val === "0") {
                              handleFloorsCountChange("1");
                            } else {
                              handleFloorsCountChange(val);
                            }
                          }}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold text-slate-900 focus:border-[#0F8B7D] outline-none"
                        />
                      </div>

                      {/* Dynamic Space / Floor / Bay Breakdown Table */}
                      {propForm.leasingModel === "single_tenant" ? (
                        <div className="sm:col-span-2 p-3.5 bg-teal-50/80 rounded-2xl border border-teal-200 text-teal-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-in fade-in">
                          <div className="flex items-center gap-3">
                            <div className="w-8 h-8 rounded-xl bg-teal-100 text-teal-700 flex items-center justify-center shrink-0">
                              <Building2 size={16} />
                            </div>
                            <div>
                              <span className="font-bold text-xs text-teal-950 block">Single Occupier Asset (100% Leased)</span>
                              <span className="text-[11px] text-teal-800 leading-snug">
                                Entire building ({propForm.floorsCount} floors, {Number(propForm.areaSqft || 0).toLocaleString("en-IN")} Sq.Ft) is leased to 1 single corporate tenant. Demarcated floor and suite breakdown is skipped.
                              </span>
                            </div>
                          </div>
                          <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider bg-teal-600 text-white shadow-2xs shrink-0 self-start sm:self-auto">
                            Unified Building
                          </span>
                        </div>
                      ) : floorBreakdown.length > 0 && (
                        <div className="sm:col-span-2 p-3.5 bg-slate-50/90 rounded-2xl border border-teal-200 space-y-3 animate-in fade-in">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200/80 pb-2">
                            <div>
                              <span className="text-xs font-bold text-teal-950 block">
                                {isSingleLevelAssetType(propForm.propertyType)
                                  ? `Space & Bay Allocation (${floorBreakdown.length === 1 ? "Single Ground Level" : `${floorBreakdown.length} Levels / Bays`})`
                                  : `Floor Space & Area Allocation (${floorBreakdown.length} Floor${floorBreakdown.length > 1 ? "s" : ""}: Ground ${floorBreakdown.length > 1 ? `+ ${floorBreakdown.length - 1} Upper Floor${floorBreakdown.length - 1 > 1 ? "s" : ""}` : "Only"})`}
                              </span>
                              <span className="text-[11px] text-slate-500 font-medium">
                                {isSingleLevelAssetType(propForm.propertyType)
                                  ? "Warehouse spaces and bays are automatically provisioned upon saving."
                                  : "Ground and upper floor spaces are automatically created upon saving."}
                              </span>
                            </div>
                            {floorBreakdown.length > 1 && (
                              <button
                                type="button"
                                onClick={autoDistributeFloorArea}
                                className="px-3 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold transition flex items-center gap-1.5 shrink-0 cursor-pointer shadow-2xs self-start sm:self-auto"
                              >
                                <Calculator size={13} />
                                <span>Distribute Area Equally</span>
                              </button>
                            )}
                          </div>

                          <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                            {floorBreakdown.map((floor, idx) => {
                              const isSingle = isSingleLevelAssetType(propForm.propertyType);
                              const isGround = floor.floorNumber === 0 || (isSingle && floorBreakdown.length === 1);
                              const isMezz = isSingle && floor.floorNumber === 1 && floorBreakdown.length > 1;
                              const badgeText = isGround ? "G" : isMezz ? "M" : `F${floor.floorNumber}`;
                              const labelText = isGround
                                ? (isSingle ? "Ground Level" : "Ground Floor")
                                : isMezz
                                ? "Mezzanine Level"
                                : formatFloorName(floor.floorNumber);
                              const placeholderText = isSingle
                                ? (isGround ? "e.g. Main Warehouse Bay / Shed A" : "e.g. Mezzanine Storage / Office")
                                : `e.g. ${formatFloorName(floor.floorNumber)} Suite / Unit`;

                              return (
                                <div
                                  key={floor.floorNumber}
                                  className="p-2.5 rounded-xl bg-white border border-slate-200 grid grid-cols-1 sm:grid-cols-12 gap-2 items-center text-xs"
                                >
                                  <div className="sm:col-span-3 flex items-center gap-2">
                                    <span className="w-6 h-6 rounded-lg bg-teal-100 text-teal-800 font-bold flex items-center justify-center text-[11px] shrink-0">
                                      {badgeText}
                                    </span>
                                    <span className="font-bold text-slate-800">
                                      {labelText}
                                    </span>
                                  </div>
                                  <div className="sm:col-span-5">
                                    <input
                                      type="text"
                                      placeholder={placeholderText}
                                      value={floor.spaceName}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setFloorBreakdown((prev) =>
                                          prev.map((f, i) => (i === idx ? { ...f, spaceName: val } : f))
                                        );
                                      }}
                                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-medium text-slate-800 focus:border-[#0F8B7D] outline-none"
                                    />
                                  </div>
                                  <div className="sm:col-span-4 flex items-center gap-1.5">
                                    <input
                                      type="number"
                                      min="0"
                                      placeholder="Area (Sq.Ft)"
                                      value={floor.areaSqft}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setFloorBreakdown((prev) =>
                                          prev.map((f, i) => (i === idx ? { ...f, areaSqft: val } : f))
                                        );
                                      }}
                                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono font-bold text-slate-800 focus:border-[#0F8B7D] outline-none"
                                    />
                                    <span className="text-[11px] font-semibold text-slate-400 shrink-0">
                                      Sq.Ft
                                    </span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>

                          {/* Summary calculation */}
                          {(() => {
                            const totalAllocated = floorBreakdown.reduce(
                              (sum, f) => sum + (Number(f.areaSqft) || 0),
                              0
                            );
                            const totalPropArea = Number(propForm.areaSqft) || 0;
                            const diff = totalPropArea - totalAllocated;
                            return (
                              <div className="pt-2 border-t border-slate-200/80 flex items-center justify-between text-xs font-bold">
                                <span className="text-slate-600">
                                  Total Allocated:{" "}
                                  <span className="font-mono text-slate-900">
                                    {totalAllocated.toLocaleString("en-IN")} Sq.Ft
                                  </span>
                                </span>
                                {totalPropArea > 0 && (
                                  <span
                                    className={`text-[11px] px-2 py-0.5 rounded-md font-bold ${
                                      diff === 0
                                        ? "bg-emerald-100 text-emerald-800"
                                        : diff > 0
                                        ? "bg-amber-100 text-amber-900"
                                        : "bg-rose-100 text-rose-900"
                                    }`}
                                  >
                                    {diff === 0
                                      ? "✓ Matches Total Leasable Area"
                                      : diff > 0
                                      ? `${diff.toLocaleString("en-IN")} Sq.Ft Unallocated`
                                      : `Exceeds Total Property Area by ${Math.abs(diff).toLocaleString("en-IN")} Sq.Ft`}
                                  </span>
                                )}
                              </div>
                            );
                          })()}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>

              {/* ──── SECTION 2: GEOGRAPHIC LOCATION & ADDRESS ──── */}
              <div className="space-y-3 pt-3 border-t border-slate-100">
                <div className="text-xs font-bold text-slate-700 flex items-center gap-2">
                  <Building size={14} className="text-teal-700" />
                  <span>Geographic Location &amp; Address</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
                  {/* Google Maps Autocomplete (Searches across all India freely) */}
                  <div className="sm:col-span-2 space-y-2">
                    <GoogleAddressAutocomplete
                      value={propForm.address}
                      onChange={(val) => {
                        const parsed = parseLocationFromAddress(val);
                        if (parsed.state || parsed.city) {
                          const rawState = parsed.state || "";
                          const matchedState = matchCanonicalIndianState(rawState) || rawState;
                          let finalState = matchedState || "";
                          let resolvedCity = parsed.city || "";
                          if (resolvedCity && finalState) {
                            resolvedCity = matchCanonicalIndianCity(finalState, resolvedCity) || resolvedCity;
                          }
                          if (finalState && !resolvedCity) {
                            const cList = INDIAN_STATES_CITIES[finalState] || [];
                            if (cList.length > 0) resolvedCity = cList[0];
                          } else if (resolvedCity && !finalState) {
                            for (const [st, cList] of Object.entries(INDIAN_STATES_CITIES)) {
                              if (cList.some((c) => c.toLowerCase() === resolvedCity.toLowerCase())) {
                                finalState = st;
                                break;
                              }
                            }
                          }
                          const cities = finalState ? (INDIAN_STATES_CITIES[finalState] || []) : [];
                          if (resolvedCity && !cities.includes(resolvedCity)) {
                            setAvailableCities([resolvedCity, ...cities]);
                          } else if (cities.length > 0) {
                            setAvailableCities(cities);
                          }
                          setPropForm((prev) => ({
                            ...prev,
                            address: val,
                            state: finalState || prev.state,
                            city: resolvedCity || prev.city,
                            pincode: parsed.pincode || prev.pincode,
                            microMarket: parsed.microMarket || prev.microMarket,
                          }));
                        } else {
                          setPropForm((prev) => ({ ...prev, address: val }));
                        }
                      }}
                      onAddressSelect={handleAddressSelect}
                      label="Property Full Street Address"
                      placeholder="Search tech park, landmark, commercial building, or street address on Google Maps..."
                      required
                      hint="Selecting an address autofills City, State, and Pincode automatically."
                    />
                  </div>

                  {/* State Dropdown */}
                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">State / Union Territory *</label>
                    <select
                      value={propForm.state}
                      onChange={(e) => handleStateChange(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium text-slate-900 focus:border-[#0F8B7D] outline-none cursor-pointer"
                    >
                      <option value="">-- Select State (Autofilled from Address) --</option>
                      {(propForm.state && !ALL_INDIAN_STATES.includes(propForm.state)
                        ? [propForm.state, ...ALL_INDIAN_STATES]
                        : ALL_INDIAN_STATES
                      ).map((state) => (
                        <option key={state} value={state}>
                          {state}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* City Dropdown */}
                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">City *</label>
                    <select
                      value={propForm.city}
                      onChange={(e) => setPropForm({ ...propForm, city: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium text-slate-900 focus:border-[#0F8B7D] outline-none cursor-pointer"
                    >
                      <option value="">-- Select City (Autofilled from Address) --</option>
                      {(propForm.city && !availableCities.includes(propForm.city)
                        ? [propForm.city, ...availableCities]
                        : availableCities
                      ).map((city) => (
                        <option key={city} value={city}>
                          {city}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Postal Pincode */}
                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">Postal Pincode</label>
                    <input
                      type="text"
                      placeholder="Enter 6-digit PIN code"
                      maxLength={10}
                      value={propForm.pincode}
                      onChange={(e) => setPropForm({ ...propForm, pincode: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-slate-900 focus:border-[#0F8B7D] outline-none"
                    />
                  </div>

                  {/* Micro-market */}
                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">Micro-Market / Sub-Market</label>
                    <input
                      type="text"
                      placeholder="Enter micro-market / locality"
                      value={propForm.microMarket}
                      onChange={(e) => setPropForm({ ...propForm, microMarket: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium text-slate-900 focus:border-[#0F8B7D] outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* ──── SECTION 3: OWNERSHIP STRUCTURE & STATUTORY TAX COMPLIANCE (§S-11) ──── */}
              {(() => {
                const structureRule = getOwnershipStructureRule(propForm.ownershipStructure);
                return (
                  <div className="space-y-3 pt-3 border-t border-slate-100">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                      <div className="text-xs font-bold text-slate-700 flex items-center gap-2">
                        <ShieldCheck size={14} className="text-teal-700" />
                        <span>Ownership &amp; Statutory Tax Compliance</span>
                      </div>
                      <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-teal-100 text-[#0F8B7D] border border-teal-200 self-start sm:self-auto">
                        {structureRule.shortLabel}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
                      {/* Legal Structure */}
                      <div className="sm:col-span-2">
                        <label className="font-semibold text-slate-700 block mb-1">
                          Ownership Structure *
                        </label>
                        <select
                          value={propForm.ownershipStructure}
                          onChange={(e) => {
                            const newStruct = e.target.value;
                            const r = getOwnershipStructureRule(newStruct);
                            setPropForm((prev) => ({
                              ...prev,
                              ownershipStructure: newStruct,
                              cinNumber: r.cinApplicable ? prev.cinNumber : "",
                            }));
                          }}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium text-slate-900 focus:border-[#0F8B7D] outline-none cursor-pointer"
                        >
                          {LEGAL_OWNERSHIP_STRUCTURES.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* Landlord / SPV Entity Legal Name */}
                      <div className="sm:col-span-2">
                        <label className="font-semibold text-slate-700 block mb-1">
                          Asset Holding Entity / SPV Legal Name *
                        </label>
                        <input
                          type="text"
                          required
                          placeholder={
                            propForm.ownershipStructure === "sole_proprietorship"
                              ? "e.g. Ramesh Kumar (Proprietor)"
                              : "e.g. Cyber Estates SPV Pvt Ltd"
                          }
                          value={propForm.spvName}
                          onChange={(e) => setPropForm({ ...propForm, spvName: e.target.value })}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold text-slate-900 focus:border-[#0F8B7D] outline-none"
                        />
                      </div>

                      {/* PAN Number (Exactly 10 Characters) */}
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="font-semibold text-slate-700">
                            PAN Number {structureRule.panRequired ? "*" : ""}
                          </label>
                          <span className="text-[10px] font-mono text-slate-400">
                            ({propForm.panNumber.length}/10)
                          </span>
                        </div>
                        <input
                          type="text"
                          required={structureRule.panRequired}
                          placeholder={structureRule.panPlaceholder}
                          maxLength={10}
                          value={propForm.panNumber}
                          onChange={(e) => setPropForm({ ...propForm, panNumber: e.target.value.toUpperCase() })}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold text-slate-900 focus:border-[#0F8B7D] outline-none uppercase"
                        />
                        <p className="text-[11px] text-slate-400 font-mono mt-1">
                          Format: 5 letters, 4 digits, 1 letter (e.g. ABCDE1234F)
                        </p>
                      </div>

                      {/* Corporate Identity (CIN) / LLPIN — Only shown for Pvt Ltd, Public Ltd, LLP */}
                      {structureRule.cinApplicable && (
                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="font-semibold text-slate-700">
                              {structureRule.cinLabel || "Corporate Identity (CIN)"} {structureRule.cinRequired ? "*" : ""}
                            </label>
                            <span className="text-[10px] font-mono text-slate-400">
                              ({propForm.cinNumber.length}/{structureRule.id === "llp" ? 7 : 21})
                            </span>
                          </div>
                          <input
                            type="text"
                            required={Boolean(structureRule.cinRequired)}
                            placeholder={structureRule.cinPlaceholder || "e.g. U70100KA2021PTC123456"}
                            maxLength={structureRule.id === "llp" ? 8 : 21}
                            value={propForm.cinNumber}
                            onChange={(e) => setPropForm({ ...propForm, cinNumber: e.target.value.toUpperCase() })}
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold text-slate-900 focus:border-[#0F8B7D] outline-none uppercase"
                          />
                          <p className="text-[11px] text-slate-400 font-mono mt-1">
                            {structureRule.id === "llp"
                              ? "Format: 7-8 alphanumeric LLPIN (e.g. AAA-1234)"
                              : "Format: U/L + 5 digits + 2 letters (state) + 4 digits (year) + 3 letters + 6 digits (e.g. U72200MH2020PTC123456)"}
                          </p>
                        </div>
                      )}

                      {/* GSTIN (Fixed 15 Characters) */}
                      <div className={!structureRule.cinApplicable ? "sm:col-span-2" : ""}>
                        <div className="flex items-center justify-between mb-1">
                          <label className="font-semibold text-slate-700">Lessor GSTIN</label>
                          <span className="text-[10px] font-mono text-slate-400">
                            ({propForm.gstin.length}/15)
                          </span>
                        </div>
                        <input
                          type="text"
                          placeholder="29AAAAA0000A1Z5"
                          maxLength={15}
                          value={propForm.gstin}
                          onChange={(e) => setPropForm({ ...propForm, gstin: e.target.value.toUpperCase() })}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold text-slate-900 focus:border-[#0F8B7D] outline-none uppercase"
                        />
                        <p className="text-[11px] text-slate-400 font-mono mt-1">
                          Format: 2-digit state code + 10-char PAN + 1 digit + &apos;Z&apos; + 1 char (e.g. 27ABCDE1234F1Z5)
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* ──── SECTION 4: HANDOVER & FIT-OUT SPECIFICATIONS ──── */}
              <div className="space-y-3 pt-3 border-t border-slate-100">
                <div className="text-xs font-bold text-slate-700 flex items-center gap-2">
                  <Armchair size={14} className="text-teal-700" />
                  <span>Handover Condition &amp; Fit-out Specs</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
                  {/* Fitout Condition */}
                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">Fit-out Condition *</label>
                    <select
                      value={propForm.fitoutCondition}
                      onChange={(e) => setPropForm({ ...propForm, fitoutCondition: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium text-slate-900 focus:border-[#0F8B7D] outline-none cursor-pointer"
                    >
                      <option value="Fully Furnished">Fully Furnished (Plug &amp; Play / Turnkey)</option>
                      <option value="Warm Shell">Warm Shell (HVAC, Ceilings, Lighting)</option>
                      <option value="Bare Shell">Bare Shell (Core &amp; Shell / Slab)</option>
                      <option value="Semi-Furnished">Semi-Furnished (Partially Fitted)</option>
                    </select>
                  </div>

                  {/* Fitout Days */}
                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">Default Fit-out Period (Days)</label>
                    <input
                      type="number"
                      placeholder="e.g. 60 or 90 Days"
                      value={propForm.defaultFitoutDays}
                      onChange={(e) => setPropForm({ ...propForm, defaultFitoutDays: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-slate-900 focus:border-[#0F8B7D] outline-none"
                    />
                  </div>

                  {(propForm.fitoutCondition === "Fully Furnished" || propForm.fitoutCondition === "Semi-Furnished") && (
                    <>
                      <div>
                        <label className="font-bold text-slate-700 block mb-1">Workstations Count</label>
                        <input
                          type="number"
                          placeholder="e.g. 100 Seats"
                          value={propForm.workstationsCount}
                          onChange={(e) => setPropForm({ ...propForm, workstationsCount: e.target.value })}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-slate-900 focus:border-[#0F8B7D] outline-none"
                        />
                      </div>
                      <div>
                        <label className="font-bold text-slate-700 block mb-1">Manager Cabins</label>
                        <input
                          type="number"
                          placeholder="e.g. 4 Cabins"
                          value={propForm.cabinsCount}
                          onChange={(e) => setPropForm({ ...propForm, cabinsCount: e.target.value })}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-slate-900 focus:border-[#0F8B7D] outline-none"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="font-bold text-slate-700 block mb-1">Meeting Rooms Count</label>
                        <input
                          type="number"
                          placeholder="e.g. 2 Conference Rooms"
                          value={propForm.meetingRoomsCount}
                          onChange={(e) => setPropForm({ ...propForm, meetingRoomsCount: e.target.value })}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-slate-900 focus:border-[#0F8B7D] outline-none"
                        />
                      </div>
                    </>
                  )}

                  {/* Warehouse & Industrial Operational Specifications */}
                  {isSingleLevelAssetType(propForm.propertyType) && (
                    <div className="sm:col-span-2 p-3.5 bg-teal-50/70 rounded-2xl border border-teal-200 space-y-3 animate-in fade-in">
                      <div className="flex items-center justify-between border-b border-teal-200/80 pb-2">
                        <span className="text-xs font-bold text-teal-950 block">
                          Warehouse &amp; Logistics Operational Specifications
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                        <div>
                          <label className="font-bold text-slate-700 block mb-1">Clear Height (ft / meters)</label>
                          <input
                            type="text"
                            placeholder="e.g. 30 ft (9.1 meters)"
                            value={propForm.warehouseClearHeight}
                            onChange={(e) => setPropForm({ ...propForm, warehouseClearHeight: e.target.value })}
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium text-slate-900 focus:border-[#0F8B7D] outline-none bg-white"
                          />
                        </div>
                        <div>
                          <label className="font-bold text-slate-700 block mb-1">Loading Docks / Shutters</label>
                          <input
                            type="text"
                            placeholder="e.g. 4 Docks with Dock Levelers"
                            value={propForm.warehouseDocksCount}
                            onChange={(e) => setPropForm({ ...propForm, warehouseDocksCount: e.target.value })}
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium text-slate-900 focus:border-[#0F8B7D] outline-none bg-white"
                          />
                        </div>
                        <div>
                          <label className="font-bold text-slate-700 block mb-1">Flooring Type &amp; Load Capacity</label>
                          <select
                            value={propForm.warehouseFlooringType || "Standard Heavy-Duty Industrial Concrete (5 Ton/sq.m)"}
                            onChange={(e) => setPropForm({ ...propForm, warehouseFlooringType: e.target.value })}
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium text-slate-900 focus:border-[#0F8B7D] outline-none bg-white cursor-pointer"
                          >
                            <option value="Standard Heavy-Duty Industrial Concrete (5 Ton/sq.m)">Standard Heavy-Duty Industrial Concrete (5 Ton/sq.m)</option>
                            <option value="Laser Screed FM2 Superflat Floor (Heavy Load)">Laser Screed FM2 Superflat Floor (Heavy Load)</option>
                            <option value="Epoxy Coated Anti-Dust Industrial Floor">Epoxy Coated Anti-Dust Industrial Floor</option>
                            <option value="Reinforced Cement Concrete (RCC)">Reinforced Cement Concrete (RCC)</option>
                            <option value="Basic Polished Trimix Flooring">Basic Polished Trimix Flooring</option>
                            <option value="Standard Commercial Concrete">Standard Commercial Concrete</option>
                          </select>
                        </div>
                        <div>
                          <label className="font-bold text-slate-700 block mb-1">Power Load Sanctioned</label>
                          <input
                            type="text"
                            placeholder="e.g. 150 kVA / 3-Phase"
                            value={propForm.warehousePowerLoad}
                            onChange={(e) => setPropForm({ ...propForm, warehousePowerLoad: e.target.value })}
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium text-slate-900 focus:border-[#0F8B7D] outline-none bg-white"
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Primary Contact Name */}
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Property Owner / Primary Contact Name *</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Rajesh Sharma (Owner / Director)"
                      value={propForm.contactName}
                      onChange={(e) => setPropForm({ ...propForm, contactName: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium text-slate-900 focus:border-[#0F8B7D] outline-none"
                    />
                  </div>

                  {/* Primary Contact Phone */}
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Primary Contact Phone</label>
                    <input
                      type="tel"
                      placeholder="+91 98765 43210"
                      value={propForm.contactPhone}
                      onChange={(e) => setPropForm({ ...propForm, contactPhone: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium text-slate-900 focus:border-[#0F8B7D] outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* Inline Step Error Alert (RR-04) */}
              {stepError?.tab === "property" && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
                  <AlertCircle size={15} className="shrink-0 text-rose-600" />
                  <span>{stepError.text}</span>
                </div>
              )}

              {/* Form Submission Button */}
              <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2.5">
                {(() => {
                  const enteredAreaNum = Number(propForm.areaSqft) || 0;
                  const currentPortfolioArea = propertiesList
        .filter((p) => p.id !== propForm.existingPropId)
        .reduce((acc, p) => acc + (Number(p.area) || 0), 0);
                  const projectedPortfolioArea = currentPortfolioArea + enteredAreaNum;
                  const isExceedingCapacity = isOwnerSubscribed && subscribedCapacity > 0 && projectedPortfolioArea > subscribedCapacity;
                  const excessSqft = isExceedingCapacity ? projectedPortfolioArea - subscribedCapacity : 0;

                  return (
                    <div className="flex flex-wrap items-center justify-end gap-2.5">
                      <button
                        type="button"
                        disabled={loading || isExceedingCapacity}
                        onClick={(e) => handleSaveProperty(e, true)}
                        className="px-4 py-2.5 rounded-xl border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        title="Register this property and demarcated spaces as vacant without tenants"
                      >
                        <CheckCircle2 size={14} className="text-teal-600" />
                        <span>Save as Vacant Property</span>
                      </button>
                      <button
                        type="submit"
                        disabled={loading || isExceedingCapacity}
                        className={`px-6 py-2.5 rounded-xl text-white text-xs font-black uppercase tracking-wider transition shadow-sm flex items-center gap-1.5 ${
                          isExceedingCapacity
                            ? "bg-rose-400 text-white cursor-not-allowed opacity-80"
                            : "bg-[#0F8B7D] hover:bg-[#0c7367] cursor-pointer disabled:opacity-60"
                        }`}
                      >
                        {isExceedingCapacity ? <Lock size={13} /> : loading ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
                        <span>
                          {isExceedingCapacity
                            ? `Locked: Exceeds Quota by ${excessSqft.toLocaleString("en-IN")} Sq.Ft`
                            : "Save & Onboard Tenant →"}
                        </span>
                      </button>
                    </div>
                  );
                })()}
              </div>
            </form>
          )}

          {/* ════════════════ TAB 2: BUILDING MASTER (Towers) ════════════════ */}
          {activeTab === "building" && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-100">
                <div>
                  <span className="text-xs font-extrabold text-slate-700 uppercase tracking-wider block">
                    Step 2: Campus Towers &amp; Buildings ({displayBuildings.length} Configured)
                  </span>
                  <span className="text-[11px] font-medium text-slate-400">
                    {displayBuildings.length > 1
                      ? "Campus architecture: Each tower has its own floors and leasable spaces."
                      : "Single tower property configuration."}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab("space")}
                  className="px-4 py-2 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7367] text-white text-xs font-bold transition flex items-center gap-1.5 shadow-sm cursor-pointer self-start sm:self-auto shrink-0"
                >
                  <span>Proceed to Spaces &amp; Units (Step 3)</span>
                  <ArrowRight size={13} />
                </button>
              </div>

              {!propForm.hasMultipleBuildings && displayBuildings.length <= 1 && (
                <div className="p-3 bg-teal-50 border border-teal-200 rounded-xl flex items-center justify-between gap-3 text-xs">
                  <div>
                    <span className="font-bold text-teal-900 block">Single Standalone Building</span>
                    <span className="text-teal-700 text-[11px]">
                      Your property is configured as a single tower. The primary building is automatically provisioned, so you can configure units or proceed directly to tenants.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab("space")}
                    className="px-3 py-1.5 rounded-lg bg-teal-700 text-white font-bold text-[11px] shrink-0 hover:bg-teal-800 transition cursor-pointer"
                  >
                    Skip to Units (Step 3) →
                  </button>
                </div>
              )}

              {/* Configured Towers List */}
              {displayBuildings.length > 0 && (
                <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-slate-800 uppercase tracking-wider">
                      Configured Towers in Campus ({displayBuildings.length})
                    </span>
                    <span className="text-[11px] text-slate-500 font-medium">
                      Select a tower to configure leasable units or spaces
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {displayBuildings.map((bldg, idx) => {
                      const bldgSpaces = spacesList.filter((s) => s.buildingId === bldg.id);
                      const vacantCount = bldgSpaces.filter((s) => s.occupancyStatus !== "occupied").length;
                      const occupiedCount = bldgSpaces.filter((s) => s.occupancyStatus === "occupied").length;

                      return (
                        <div
                          key={bldg.id}
                          className="p-3.5 rounded-xl bg-white border border-slate-200 hover:border-teal-400 shadow-2xs transition space-y-2.5"
                        >
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                              <span className="w-7 h-7 rounded-lg bg-teal-100 text-teal-800 font-black flex items-center justify-center text-xs shrink-0">
                                T{idx + 1}
                              </span>
                              <div>
                                <h4 className="font-extrabold text-slate-900 text-xs">{bldg.name}</h4>
                                <span className="text-[10px] font-bold text-slate-400 uppercase">
                                  {bldg.floors || 1} Floors • {bldg.totalAreaSqft ? `${bldg.totalAreaSqft.toLocaleString("en-IN")} Sq.Ft` : "Standard"}
                                </span>
                              </div>
                            </div>
                            <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 text-[10px] font-bold border border-emerald-200">
                              Active Tower
                            </span>
                          </div>

                          <div className="grid grid-cols-2 gap-2 text-center text-[11px] pt-1 border-t border-slate-100">
                            <div className="p-1.5 rounded-lg bg-slate-50">
                              <span className="text-[10px] font-bold text-slate-400 block">Floors</span>
                              <span className="font-black text-slate-800">{bldg.floors || 1} Floors</span>
                            </div>
                            <div className="p-1.5 rounded-lg bg-slate-50">
                              <span className="text-[10px] font-bold text-slate-400 block">Units Configured</span>
                              <span className="font-black text-teal-700">{bldgSpaces.length} Units</span>
                            </div>
                          </div>

                          <div className="pt-1 flex items-center justify-between gap-2">
                            <span className="text-[10px] font-medium text-slate-500">
                              {vacantCount} Vacant • {occupiedCount} Occupied
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setSpaceForm((prev) => ({ ...prev, buildingId: bldg.id, floorNumber: "0" }));
                                setSelectedTenantBuilding(bldg.id);
                                setActiveTab("space");
                              }}
                              className="px-2.5 py-1 rounded-lg bg-teal-50 hover:bg-teal-100 text-teal-800 font-bold text-[11px] transition flex items-center gap-1 cursor-pointer"
                            >
                              <span>Configure Units</span>
                              <ArrowRight size={11} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Add Additional Tower Form */}
              <form onSubmit={handleSaveBuilding} className="p-4 bg-white border border-slate-200 rounded-2xl shadow-xs space-y-3.5">
                <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                  <div className="flex items-center gap-2">
                    <span className="w-6 h-6 rounded-lg bg-teal-100 text-teal-800 font-bold text-xs flex items-center justify-center">
                      +
                    </span>
                    <span className="font-extrabold text-slate-800 text-xs">
                      {displayBuildings.length > 0 ? "Add Another Tower / Wing to Campus" : "Add Building / Tower"}
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-400 font-medium">Step 2 Form</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  {/* Associated Property */}
                  {/* Associated Property (Locked to active wizard property) */}
                  <div className="sm:col-span-2 p-2.5 rounded-xl bg-teal-50 border border-teal-200 flex items-center justify-between">
                    <div>
                      <span className="text-[10px] font-bold text-teal-700 uppercase block">Property in Wizard</span>
                      <span className="font-extrabold text-teal-950 text-xs">{activePropertyObj?.name || propForm.propertyName || "Commercial Property"}</span>
                    </div>
                    <span className="text-[10px] font-bold text-teal-800 bg-white px-2 py-0.5 rounded-md border border-teal-200">
                      Auto-Linked
                    </span>
                  </div>

                  {/* 1. Building Name */}
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Tower / Building Name *</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Tower C / Wing North"
                      value={bldgForm.buildingName}
                      onChange={(e) => setBldgForm({ ...bldgForm, buildingName: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold focus:border-[#0F8B7D] outline-none"
                    />
                  </div>

                  {/* 2. Floor Count */}
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Floor Count in this Tower *</label>
                    <input
                      type="number"
                      min="1"
                      required
                      placeholder="e.g. 10"
                      value={bldgForm.floorCount}
                      onChange={(e) => setBldgForm({ ...bldgForm, floorCount: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold focus:border-[#0F8B7D] outline-none"
                    />
                  </div>

                  {/* 3. Building Address (optional) */}
                  <div className="sm:col-span-2">
                    <GoogleAddressAutocomplete
                      value={bldgForm.buildingAddress}
                      onChange={(val) => setBldgForm((prev) => ({ ...prev, buildingAddress: val }))}
                      onAddressSelect={(res: AddressAutofillResult) => {
                        setBldgForm((prev) => ({
                          ...prev,
                          buildingAddress: res.streetAddress || res.fullAddress,
                        }));
                      }}
                      label="Tower / Gate Address"
                      placeholder="Search building landmark or campus gate on Google Maps..."
                      required={false}
                      hint="Pinpoint specific wing or campus gate."
                    />
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => setActiveTab("space")}
                    className="text-xs font-bold text-slate-500 hover:text-slate-800 underline cursor-pointer"
                  >
                    Skip to Spaces (Step 3) →
                  </button>
                  <button
                    type="submit"
                    disabled={loading}
                    className="px-5 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7367] text-white text-xs font-black uppercase tracking-wider transition shadow-sm flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    {loading ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
                    <span>Save Tower &amp; Next (Add Spaces) →</span>
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* ════════════════ TAB 2: SPACES / UNITS (Full Master Form & Space Registry) ════════════════ */}
          {activeTab === "space" && (() => {
            const selectedBldg = buildingsList.find((b) => b.id === (spaceForm.buildingId || displayBuildings[0]?.id));
            const selectedProp = propertiesList.find((p) => p.id === selectedBldg?.propertyId) || activePropertyObj;
            const isCampusMode = displayBuildings.length > 1 || (propForm.hasMultipleBuildings && Boolean(selectedBldg));
            const activeFloorList = isCampusMode ? buildingFloorNumbersForSpace : allFloorNumbers;
            const scopedSpaceRows = selectedBldg
              ? displaySpaces.filter((s) => s.buildingId === selectedBldg.id)
              : displaySpaces;
            const buildingTotalArea =
              isCampusMode && Number(selectedBldg?.totalAreaSqft) > 0
                ? Number(selectedBldg!.totalAreaSqft)
                : Number(propForm.areaSqft) || Number(selectedProp?.area) || Number(selectedBldg?.totalAreaSqft) || 0;
            const allocatedUnitsArea = scopedSpaceRows.reduce((acc, s) => acc + (s.area || 0), 0);
            const remainingBuildingArea = Math.max(0, buildingTotalArea - allocatedUnitsArea);
            const isExceededBuilding = buildingTotalArea > 0 && allocatedUnitsArea > buildingTotalArea;
            const pctBuildingAllocated = buildingTotalArea > 0 ? Math.min(100, Math.round((allocatedUnitsArea / buildingTotalArea) * 100)) : 0;

            const getFloorNum = (s: any) => extractFloorNumberFromSpace(s);

            const selectedFloorNum = Number(spaceForm.floorNumber || "0");
            const currentFloorPlanned = Number(floorBreakdown.find((f) => f.floorNumber === selectedFloorNum)?.areaSqft) || (activeFloorList.length > 0 ? Math.floor(buildingTotalArea / activeFloorList.length) : buildingTotalArea);
            const currentFloorSpaces = scopedSpaceRows.filter((s) => getFloorNum(s) === selectedFloorNum);
            const isSolePlaceholderOnCurrentFloor =
              currentFloorSpaces.length === 1 &&
              isReplaceableFullFloorPlaceholder(currentFloorSpaces[0], currentFloorPlanned);
            const currentFloorAllocated = isSolePlaceholderOnCurrentFloor ? 0 : currentFloorSpaces.reduce((acc, s) => acc + (s.area || 0), 0);
            const currentFloorRemaining = Math.max(0, currentFloorPlanned - currentFloorAllocated);
            const remainingBldgAdjusted = isSolePlaceholderOnCurrentFloor ? remainingBuildingArea + (currentFloorSpaces[0]?.area || 0) : remainingBuildingArea;
            const effectiveRemaining = currentFloorPlanned > 0 ? Math.min(currentFloorRemaining, remainingBldgAdjusted) : remainingBldgAdjusted;

            const totalPlannedCabins = Number(propForm.cabinsCount) || 0;
            const totalPlannedRooms = Number(propForm.meetingRoomsCount) || 0;
            const totalPlannedDesks = Number(propForm.workstationsCount) || 0;

            const allocatedCabins = scopedSpaceRows.reduce((acc, s) => acc + (Number(s.cabinsCount) || 0), 0);
            const allocatedRooms = scopedSpaceRows.reduce((acc, s) => acc + (Number(s.meetingRoomsCount) || 0), 0);
            const allocatedDesks = scopedSpaceRows.reduce((acc, s) => acc + (Number(s.workstationsCount) || 0), 0);

            const remainingCabins = Math.max(0, totalPlannedCabins - allocatedCabins);
            const remainingRooms = Math.max(0, totalPlannedRooms - allocatedRooms);
            const remainingDesks = Math.max(0, totalPlannedDesks - allocatedDesks);

            const hasAnyPlannedFitout = totalPlannedCabins > 0 || totalPlannedRooms > 0 || totalPlannedDesks > 0;

            const currentFloorIdx = activeFloorList.indexOf(selectedFloorNum);
            const nextFloorNum = activeFloorList[currentFloorIdx + 1];
            const nextFloorLabel = nextFloorNum !== undefined ? (nextFloorNum === 0 ? "Ground Floor" : formatFloorName(nextFloorNum)) : null;

            const inputArea = Number(spaceForm.areaSqft) || 0;
            const inputDesks = Number(spaceForm.workstationsCount) || 0;
            const inputCabins = Number(spaceForm.cabinsCount) || 0;
            const inputRooms = Number(spaceForm.meetingRoomsCount) || 0;

            const floorRemainingAfterInput = effectiveRemaining - inputArea;
            const desksLeftAfterInput = remainingDesks - inputDesks;
            const cabinsLeftAfterInput = remainingCabins - inputCabins;
            const roomsLeftAfterInput = remainingRooms - inputRooms;

            return (
              <div className="space-y-4">
                {/* Header */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-100">
                  <div>
                    <span className="text-xs font-extrabold text-slate-700 uppercase tracking-wider block">
                      Step 2: Space &amp; Unit Master
                    </span>
                    <span className="text-[11px] text-slate-500 font-medium">
                      Configure leasable units (offices, suites, retail, or entire floors) and occupancy status.
                    </span>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setActiveTab("tenant")}
                      className="px-4 py-2 rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 font-bold text-xs shrink-0 transition shadow-2xs flex items-center justify-center gap-1.5 cursor-pointer self-start sm:self-auto"
                    >
                      <span>Proceed to Tenants (Step 3)</span>
                      <ArrowRight size={13} />
                    </button>
                  </div>
                </div>

                {/* Clean Compact Header Bar */}
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-bold text-slate-800">
                      {isCampusMode && selectedBldg ? `${selectedBldg.name}: ` : "Total: "}
                      <strong className="font-mono text-teal-800">{buildingTotalArea.toLocaleString("en-IN")} Sq.Ft</strong> ({activeFloorList.length} Floors)
                    </span>
                    <span className="text-slate-300">•</span>
                    <span className="text-xs text-slate-600">
                      Demarcated: <strong className="font-mono text-slate-800">{allocatedUnitsArea.toLocaleString("en-IN")} Sq.Ft</strong> ({pctBuildingAllocated}%)
                    </span>
                    {hasAnyPlannedFitout && (
                      <>
                        <span className="text-slate-300 hidden sm:inline">•</span>
                        <span className="text-xs text-blue-700 font-medium hidden sm:inline">
                          {allocatedDesks}/{totalPlannedDesks} Desks • {allocatedCabins}/{totalPlannedCabins} Cabins • {allocatedRooms}/{totalPlannedRooms} Rooms
                        </span>
                      </>
                    )}
                  </div>
                  {buildingTotalArea > 0 && (
                    <div className="w-full sm:w-48 h-2 bg-slate-200 rounded-full overflow-hidden shrink-0">
                      <div
                        className={`h-full transition-all duration-300 ${
                          isExceededBuilding ? "bg-rose-500" : pctBuildingAllocated === 100 ? "bg-emerald-500" : "bg-[#0F8B7D]"
                        }`}
                        style={{ width: `${Math.min(100, pctBuildingAllocated)}%` }}
                      />
                    </div>
                  )}
                </div>

                {/* Floor Tabs */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">Select Floor:</span>
                    <span className="text-[11px] text-slate-400">Click a floor to configure its units</span>
                  </div>
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar border-b border-slate-200">
                    {activeFloorList.map((fl) => {
                      const flLabel = fl === 0 ? "Ground Floor" : formatFloorName(fl);
                      const unitsOnFloor = scopedSpaceRows.filter((s) => getFloorNum(s) === fl);
                      const flPlanned = Number(floorBreakdown.find((f) => f.floorNumber === fl)?.areaSqft) || (activeFloorList.length > 0 ? Math.floor(buildingTotalArea / activeFloorList.length) : 0);
                      const flAllocated = unitsOnFloor.reduce((acc, s) => acc + (s.area || 0), 0);
                      const isSelected = activeStudioFloor === String(fl);
                      const isComplete = flPlanned > 0 && flAllocated >= flPlanned;

                      return (
                        <button
                          key={fl}
                          type="button"
                          onClick={() => {
                            setActiveStudioFloor(String(fl));
                            setSpaceForm((prev) => ({
                              ...prev,
                              floorNumber: String(fl),
                              spaceName: prev.spaceName || (flAllocated === 0 ? `${flLabel} - Full Floor` : ""),
                              areaSqft: flPlanned > flAllocated ? String(flPlanned - flAllocated) : prev.areaSqft,
                            }));
                          }}
                          className={`px-3.5 py-2 rounded-t-xl text-xs font-bold transition shrink-0 cursor-pointer flex items-center gap-1.5 border-b-2 ${
                            isSelected
                              ? "border-[#0F8B7D] text-[#0F8B7D] bg-teal-50/60 font-black shadow-2xs"
                              : "border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50"
                          }`}
                        >
                          <span>{flLabel}</span>
                          {flPlanned > 0 && (
                            <span className="text-[10px] font-mono opacity-70">
                              ({flPlanned.toLocaleString("en-IN")} Sq.Ft)
                            </span>
                          )}
                          {unitsOnFloor.length > 0 && (
                            <span className={`w-2 h-2 rounded-full ${isComplete ? "bg-emerald-500" : "bg-teal-500"}`} />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Existing Units on Selected Floor (if any) */}
                {currentFloorSpaces.length > 0 && (
                  <div className="p-3 bg-slate-50/80 rounded-xl border border-slate-200 space-y-2">
                    <span className="text-xs font-bold text-slate-700 block">
                      Configured Units on {selectedFloorNum === 0 ? "Ground Floor" : formatFloorName(selectedFloorNum)} ({currentFloorSpaces.length}):
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {currentFloorSpaces.map((sp) => (
                        <div key={sp.id} className="p-2.5 bg-white border border-slate-200 rounded-xl flex items-center justify-between shadow-2xs">
                          <div className="truncate">
                            <span className="font-bold text-xs text-slate-800 block truncate">{sp.name}</span>
                            <span className="text-[11px] text-slate-500 font-mono">
                              {sp.area.toLocaleString("en-IN")} Sq.Ft • {sp.unitType}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleToggleOccupancy(sp.id, sp.occupancyStatus)}
                              className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                                sp.occupancyStatus === "occupied" ? "bg-blue-50 text-blue-800 border-blue-200" : "bg-emerald-50 text-emerald-800 border-emerald-200"
                              }`}
                            >
                              {sp.occupancyStatus === "occupied" ? "Occupied" : "Vacant"}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteSpace(sp.id, sp.name)}
                              className="p-1 text-slate-400 hover:text-rose-600 rounded transition cursor-pointer"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Unit Creation Form */}
                <form onSubmit={(e) => handleSaveSpace(e, "next_floor")} className="space-y-4">
                  <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-xs space-y-3.5">
                    <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                      <div className="flex items-center gap-2">
                        <span className="w-6 h-6 rounded-lg bg-teal-100 text-teal-800 font-bold text-xs flex items-center justify-center">
                          +
                        </span>
                        <span className="font-extrabold text-slate-800 text-xs">
                          Configure Unit for {selectedFloorNum === 0 ? "Ground Floor" : formatFloorName(selectedFloorNum)}
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-500 font-medium">
                        Floor Capacity: {currentFloorAllocated.toLocaleString("en-IN")} / {currentFloorPlanned.toLocaleString("en-IN")} Sq.Ft ({effectiveRemaining.toLocaleString("en-IN")} Sq.Ft Available)
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                      {/* 1. Building */}
                      <div>
                        <label className="font-bold text-slate-700 block mb-1">
                          Building / Tower <span className="text-rose-500">*</span>
                        </label>
                        <select
                          value={spaceForm.buildingId || displayBuildings[0]?.id || buildingsList[0]?.id || ""}
                          onChange={(e) => {
                            const newBldgId = e.target.value;
                            setActiveStudioFloor("0");
                            setSpaceForm({ ...spaceForm, buildingId: newBldgId, floorNumber: "0", spaceName: "", areaSqft: "" });
                          }}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold focus:border-[#0F8B7D] outline-none cursor-pointer bg-white"
                        >
                          {displayBuildings.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.name} ({b.floors || 1} Floors{b.totalAreaSqft ? ` • ${b.totalAreaSqft.toLocaleString("en-IN")} Sq.Ft` : ""})
                            </option>
                          ))}
                          {displayBuildings.length === 0 && <option value="">No buildings registered</option>}
                        </select>
                      </div>

                      {/* 2. Floor */}
                      <div>
                        <label className="font-bold text-slate-700 block mb-1">
                          Floor in Selected Tower <span className="text-rose-500">*</span>
                        </label>
                        <select
                          value={spaceForm.floorNumber || "0"}
                          onChange={(e) => {
                            const flVal = e.target.value;
                            setSpaceForm({ ...spaceForm, floorNumber: flVal });
                            setActiveStudioFloor(flVal);
                          }}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold focus:border-[#0F8B7D] outline-none bg-white cursor-pointer"
                        >
                          {buildingFloorNumbersForSpace.map((flNum) => {
                            const curB = buildingsList.find((b) => b.id === (spaceForm.buildingId || displayBuildings[0]?.id));
                            const flLabel = flNum === 0 ? "Ground Floor" : formatFloorName(flNum);
                            return (
                              <option key={flNum} value={String(flNum)}>
                                {displayBuildings.length > 1 && curB ? `${curB.name} • ` : ""}{flLabel}
                              </option>
                            );
                          })}
                        </select>
                      </div>

                      {/* 3. Space / Unit Name */}
                      <div>
                        <label className="font-bold text-slate-700 block mb-1">Space / Unit Name *</label>
                        <input
                          type="text"
                          required
                          placeholder="e.g. Suite 201, Floor 2 East Wing, Unit A"
                          value={spaceForm.spaceName}
                          onChange={(e) => setSpaceForm({ ...spaceForm, spaceName: e.target.value })}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold focus:border-[#0F8B7D] outline-none bg-white"
                        />
                      </div>

                      {/* 4. Area (Sq.Ft) with Floor-Level Restriction */}
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="font-bold text-slate-700">
                            Unit Leasable Area (Sq.Ft) <span className="text-rose-500">*</span>
                          </label>
                          {currentFloorPlanned > 0 && (
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded border font-mono ${
                              floorRemainingAfterInput < 0
                                ? "bg-rose-50 text-rose-700 border-rose-300"
                                : inputArea > 0
                                ? "bg-emerald-50 text-emerald-700 border-emerald-300"
                                : "bg-teal-50 text-teal-700 border-teal-200"
                            }`}>
                              {floorRemainingAfterInput < 0
                                ? `⛔ Exceeds by ${Math.abs(floorRemainingAfterInput).toLocaleString("en-IN")} Sq.Ft`
                                : inputArea > 0
                                ? `${floorRemainingAfterInput.toLocaleString("en-IN")} Sq.Ft left on floor`
                                : `${effectiveRemaining.toLocaleString("en-IN")} Sq.Ft floor capacity`}
                            </span>
                          )}
                        </div>
                        <input
                          type="number"
                          min="1"
                          required
                          placeholder="e.g. 10000"
                          value={spaceForm.areaSqft}
                          onChange={(e) => setSpaceForm({ ...spaceForm, areaSqft: e.target.value })}
                          className={`w-full px-3 py-2 rounded-xl border font-mono font-bold focus:border-[#0F8B7D] outline-none bg-white text-slate-900 ${
                            floorRemainingAfterInput < 0
                              ? "border-rose-400 bg-rose-50/40 text-rose-900"
                              : "border-slate-300"
                          }`}
                        />
                        {floorRemainingAfterInput < 0 ? (
                          <span className="text-[11px] text-rose-600 font-bold block mt-1">
                            ⛔ Unit size exceeds available floor space ({effectiveRemaining.toLocaleString("en-IN")} Sq.Ft available).
                          </span>
                        ) : inputArea > 0 ? (
                          <span className="text-[11px] text-emerald-700 font-medium block mt-1 font-mono">
                            ✓ {inputArea.toLocaleString("en-IN")} Sq.Ft allocated • {floorRemainingAfterInput.toLocaleString("en-IN")} Sq.Ft remaining on this floor
                          </span>
                        ) : (
                          <span className="text-[11px] text-slate-500 font-medium block mt-1">
                            Floor capacity: <strong className="font-mono text-slate-800">{effectiveRemaining.toLocaleString("en-IN")} Sq.Ft</strong> available
                          </span>
                        )}
                      </div>

                      {/* 5. Unit Type */}
                      <div>
                        <label className="font-bold text-slate-700 block mb-1">Unit Type *</label>
                        <select
                          value={spaceForm.unitType}
                          onChange={(e) => setSpaceForm({ ...spaceForm, unitType: e.target.value })}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold focus:border-[#0F8B7D] outline-none bg-white cursor-pointer"
                        >
                          <option value="Office">Office / Suite</option>
                          <option value="Desk">Dedicated Desks / Coworking</option>
                          <option value="Retail">Retail Store / Showroom</option>
                        </select>
                      </div>

                      {/* 6. Occupancy Status (3-Way Real World Classification) */}
                      <div className="sm:col-span-2">
                        <label className="font-bold text-slate-700 block mb-1">Occupancy Status *</label>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-1.5 bg-slate-100 rounded-xl border border-slate-200">
                          <button
                            type="button"
                            onClick={() => setSpaceForm({ ...spaceForm, occupancyStatus: "vacant" })}
                            className={`py-2 px-2.5 rounded-lg text-xs font-bold transition flex flex-col items-center justify-center text-center gap-0.5 cursor-pointer ${
                              spaceForm.occupancyStatus === "vacant"
                                ? "bg-white text-emerald-800 shadow-2xs border border-emerald-300"
                                : "text-slate-500 hover:text-slate-800"
                            }`}
                          >
                            <span className="flex items-center gap-1.5">
                              <span className="w-2 h-2 rounded-full bg-emerald-500" />
                              <span>Vacant (Available)</span>
                            </span>
                            <span className="text-[9px] font-normal text-slate-400">Available inventory (₹0 on Rent Roll)</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setSpaceForm({ ...spaceForm, occupancyStatus: "occupied" })}
                            className={`py-2 px-2.5 rounded-lg text-xs font-bold transition flex flex-col items-center justify-center text-center gap-0.5 cursor-pointer ${
                              spaceForm.occupancyStatus === "occupied"
                                ? "bg-white text-blue-800 shadow-2xs border border-blue-300"
                                : "text-slate-500 hover:text-slate-800"
                            }`}
                          >
                            <span className="flex items-center gap-1.5">
                              <span className="w-2 h-2 rounded-full bg-blue-500" />
                              <span>Occupied</span>
                            </span>
                            <span className="text-[9px] font-normal text-slate-400">Maintain on OfficeX Rent Roll</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setSpaceForm({ ...spaceForm, occupancyStatus: "occupied_self" })}
                            className={`py-2 px-2.5 rounded-lg text-xs font-bold transition flex flex-col items-center justify-center text-center gap-0.5 cursor-pointer ${
                              spaceForm.occupancyStatus === "occupied_self"
                                ? "bg-white text-amber-800 shadow-2xs border border-amber-300"
                                : "text-slate-500 hover:text-slate-800"
                            }`}
                          >
                            <span className="flex items-center gap-1.5">
                              <span className="w-2 h-2 rounded-full bg-amber-500" />
                              <span>Occupied</span>
                            </span>
                            <span className="text-[9px] font-normal text-amber-600 font-bold">No Need on OfficeX</span>
                          </button>
                        </div>

                        {spaceForm.occupancyStatus === "occupied_self" && (
                          <p className="text-[11px] text-amber-800 bg-amber-50 p-2.5 rounded-xl border border-amber-200 mt-2">
                            ℹ️ <strong>Self-Occupied / Off-Platform Leased:</strong> Marked as occupied on your building floor plan (counts towards occupancy %). <strong>Does NOT require adding tenant or lease contract on OfficeX.</strong>
                          </p>
                        )}
                        {spaceForm.occupancyStatus === "vacant" && (
                          <p className="text-[11px] text-slate-500 mt-1">
                            Available space. Sits in inventory and produces ₹0 until leased in Step 3/4.
                          </p>
                        )}
                      </div>

                      {/* 7. Fitout / Furnishing Condition */}
                      <div>
                        <label className="font-bold text-slate-700 block mb-1">Furnishing Condition</label>
                        <select
                          value={spaceForm.fitoutCondition}
                          onChange={(e) => setSpaceForm({ ...spaceForm, fitoutCondition: e.target.value })}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold focus:border-[#0F8B7D] outline-none bg-white cursor-pointer"
                        >
                          <option value="Fully Furnished">Fully Furnished (Plug &amp; Play)</option>
                          <option value="Warm Shell">Warm Shell</option>
                          <option value="Bare Shell">Bare Shell</option>
                          <option value="Semi-Furnished">Semi-Furnished</option>
                        </select>
                      </div>

                      {/* DYNAMIC FIELDS TAILORED TO FURNISHING CONDITION & UNIT TYPE */}
                      {spaceForm.unitType === "Retail" ? (
                        <>
                          <div>
                            <label className="font-bold text-slate-700 block mb-1">Store Frontage (Linear Feet)</label>
                            <input
                              type="number"
                              min="0"
                              placeholder="e.g. 25 ft"
                              value={spaceForm.retailFrontageFt || ""}
                              onChange={(e) => setSpaceForm({ ...spaceForm, retailFrontageFt: e.target.value })}
                              className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono focus:border-[#0F8B7D] outline-none bg-white"
                            />
                          </div>
                          <div>
                            <label className="font-bold text-slate-700 block mb-1">Clear Height (Feet)</label>
                            <input
                              type="number"
                              min="0"
                              placeholder="e.g. 14 ft"
                              value={spaceForm.clearHeightFt || ""}
                              onChange={(e) => setSpaceForm({ ...spaceForm, clearHeightFt: e.target.value })}
                              className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono focus:border-[#0F8B7D] outline-none bg-white"
                            />
                          </div>
                        </>
                      ) : spaceForm.fitoutCondition === "Bare Shell" ? (
                        <>
                          <div>
                            <label className="font-bold text-slate-700 block mb-1">Rent-Free Fitout Period (Days)</label>
                            <input
                              type="number"
                              min="0"
                              placeholder="e.g. 90 or 120"
                              value={spaceForm.fitoutDays || ""}
                              onChange={(e) => setSpaceForm({ ...spaceForm, fitoutDays: e.target.value })}
                              className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono focus:border-[#0F8B7D] outline-none bg-white"
                            />
                            <span className="text-[10px] text-slate-400 mt-0.5 block">Tenant civil construction timeline</span>
                          </div>
                          <div>
                            <label className="font-bold text-slate-700 block mb-1">Sanctioned Power Load (kVA)</label>
                            <input
                              type="number"
                              min="0"
                              placeholder="e.g. 50"
                              value={spaceForm.powerLoadKva || ""}
                              onChange={(e) => setSpaceForm({ ...spaceForm, powerLoadKva: e.target.value })}
                              className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono focus:border-[#0F8B7D] outline-none bg-white"
                            />
                          </div>
                          <div className="sm:col-span-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600">
                            🏗️ <strong>Bare Shell Setup:</strong> Unfurnished raw concrete structure. Workstations and cabins are not fitted (0 desks).
                          </div>
                        </>
                      ) : spaceForm.fitoutCondition === "Warm Shell" ? (
                        <>
                          <div>
                            <label className="font-bold text-slate-700 block mb-1">Rent-Free Fitout Period (Days)</label>
                            <input
                              type="number"
                              min="0"
                              placeholder="e.g. 30 or 60"
                              value={spaceForm.fitoutDays || ""}
                              onChange={(e) => setSpaceForm({ ...spaceForm, fitoutDays: e.target.value })}
                              className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono focus:border-[#0F8B7D] outline-none bg-white"
                            />
                            <span className="text-[10px] text-slate-400 mt-0.5 block">Tenant interior furnishing timeline</span>
                          </div>
                          <div>
                            <label className="font-bold text-slate-700 block mb-1">Sanctioned Power Load (kVA)</label>
                            <input
                              type="number"
                              min="0"
                              placeholder="e.g. 40"
                              value={spaceForm.powerLoadKva || ""}
                              onChange={(e) => setSpaceForm({ ...spaceForm, powerLoadKva: e.target.value })}
                              className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono focus:border-[#0F8B7D] outline-none bg-white"
                            />
                          </div>
                          <div className="sm:col-span-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600">
                            ❄️ <strong>Warm Shell Setup:</strong> Flooring, main HVAC ducting, and fire safety ready. Workstations and loose furniture are not fitted.
                          </div>
                        </>
                      ) : (
                        <>
                          {spaceForm.unitType !== "Desk" ? (
                            <>
                              <div>
                                <div className="flex items-center justify-between mb-1">
                                  <label className="font-bold text-slate-700">Workstations / Desks</label>
                                  {totalPlannedDesks > 0 && (
                                    <span className={`text-[10px] font-mono font-bold ${
                                      desksLeftAfterInput < 0 ? "text-rose-600" : inputDesks > 0 ? "text-emerald-700" : "text-slate-500"
                                    }`}>
                                      {desksLeftAfterInput < 0
                                        ? `Exceeds by ${Math.abs(desksLeftAfterInput)}`
                                        : inputDesks > 0
                                        ? `(${desksLeftAfterInput} left)`
                                        : `(${remainingDesks} avail)`}
                                    </span>
                                  )}
                                </div>
                                <input
                                  type="number"
                                  min="0"
                                  placeholder="e.g. 50"
                                  value={spaceForm.workstationsCount}
                                  onChange={(e) => setSpaceForm({ ...spaceForm, workstationsCount: e.target.value })}
                                  className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono focus:border-[#0F8B7D] outline-none bg-white"
                                />
                              </div>

                              <div>
                                <div className="flex items-center justify-between mb-1">
                                  <label className="font-bold text-slate-700">Private Cabins</label>
                                  {totalPlannedCabins > 0 && (
                                    <span className={`text-[10px] font-mono font-bold ${
                                      cabinsLeftAfterInput < 0 ? "text-rose-600" : inputCabins > 0 ? "text-emerald-700" : "text-slate-500"
                                    }`}>
                                      {cabinsLeftAfterInput < 0
                                        ? `Exceeds by ${Math.abs(cabinsLeftAfterInput)}`
                                        : inputCabins > 0
                                        ? `(${cabinsLeftAfterInput} left)`
                                        : `(${remainingCabins} avail)`}
                                    </span>
                                  )}
                                </div>
                                <input
                                  type="number"
                                  min="0"
                                  placeholder="e.g. 5"
                                  value={spaceForm.cabinsCount}
                                  onChange={(e) => setSpaceForm({ ...spaceForm, cabinsCount: e.target.value })}
                                  className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono focus:border-[#0F8B7D] outline-none bg-white"
                                />
                              </div>

                              <div>
                                <div className="flex items-center justify-between mb-1">
                                  <label className="font-bold text-slate-700">Meeting Rooms</label>
                                  {totalPlannedRooms > 0 && (
                                    <span className={`text-[10px] font-mono font-bold ${
                                      roomsLeftAfterInput < 0 ? "text-rose-600" : inputRooms > 0 ? "text-emerald-700" : "text-slate-500"
                                    }`}>
                                      {roomsLeftAfterInput < 0
                                        ? `Exceeds by ${Math.abs(roomsLeftAfterInput)}`
                                        : inputRooms > 0
                                        ? `(${roomsLeftAfterInput} left)`
                                        : `(${remainingRooms} avail)`}
                                    </span>
                                  )}
                                </div>
                                <input
                                  type="number"
                                  min="0"
                                  placeholder="e.g. 2"
                                  value={spaceForm.meetingRoomsCount}
                                  onChange={(e) => setSpaceForm({ ...spaceForm, meetingRoomsCount: e.target.value })}
                                  className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono focus:border-[#0F8B7D] outline-none bg-white"
                                />
                              </div>
                            </>
                          ) : (
                            <div className="sm:col-span-2">
                              <label className="font-bold text-slate-700 block mb-1">Total Dedicated Desks / Seats Available</label>
                              <input
                                type="number"
                                min="1"
                                placeholder="e.g. 24"
                                value={spaceForm.workstationsCount}
                                onChange={(e) => setSpaceForm({ ...spaceForm, workstationsCount: e.target.value })}
                                className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono focus:border-[#0F8B7D] outline-none bg-white"
                              />
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  {/* Form Navigation / Submit Actions */}
                  <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => setActiveTab("tenant")}
                      className="text-xs font-bold text-slate-500 hover:text-slate-800 underline cursor-pointer order-2 sm:order-1"
                    >
                      Skip to Tenants (Step 3) →
                    </button>
                    <div className="flex items-center gap-2.5 w-full sm:w-auto order-1 sm:order-2 flex-wrap">
                      <button
                        type="button"
                        onClick={(e) => handleSaveSpace(e, "keep_adding")}
                        disabled={loading || (effectiveRemaining > 0 && Number(spaceForm.areaSqft) > effectiveRemaining) || (effectiveRemaining === 0 && Number(spaceForm.areaSqft) > 0)}
                        className="flex-1 sm:flex-initial px-4 py-2.5 rounded-xl border border-teal-300 bg-teal-50 hover:bg-teal-100 text-teal-800 text-xs font-bold transition shadow-2xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <Plus size={13} />
                        <span>+ Add Another Unit on {selectedFloorNum === 0 ? "Ground Floor" : formatFloorName(selectedFloorNum)}</span>
                      </button>
                      {nextFloorLabel ? (
                        <button
                          type="submit"
                          disabled={loading || (effectiveRemaining > 0 && Number(spaceForm.areaSqft) > effectiveRemaining) || (effectiveRemaining === 0 && Number(spaceForm.areaSqft) > 0)}
                          className="flex-1 sm:flex-initial px-5 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7367] text-white text-xs font-black uppercase tracking-wider transition shadow-sm flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {loading ? <Loader2 size={13} className="animate-spin" /> : <ArrowRight size={13} />}
                          <span>Save &amp; Proceed to {nextFloorLabel} →</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={(e) => handleSaveSpace(e, "finish")}
                          disabled={loading || (effectiveRemaining > 0 && Number(spaceForm.areaSqft) > effectiveRemaining) || (effectiveRemaining === 0 && Number(spaceForm.areaSqft) > 0)}
                          className="flex-1 sm:flex-initial px-5 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7367] text-white text-xs font-black uppercase tracking-wider transition shadow-sm flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {loading ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
                          <span>Save &amp; Proceed to Step 3: Tenants →</span>
                        </button>
                      )}
                    </div>
                  </div>
                </form>
              </div>
            );
          })()}

          {/* ════════════════ TAB 3: TENANT / OCCUPANT (9 Fields) ════════════════ */}
          {activeTab === "tenant" && (
            <form onSubmit={handleSaveTenant} className="space-y-4">
              <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                <span className="text-xs font-extrabold text-slate-700 uppercase tracking-wider">
                  {shouldSkipSpaceStep
                    ? "Step 2: Tenant / Occupant Master (9 Fields)"
                    : "Step 3: Tenant / Occupant Master (9 Fields)"}
                </span>
                <span className="text-[11px] font-semibold text-teal-700 bg-teal-50 px-2 py-0.5 rounded border border-teal-200">
                  Enrolls Tenant &amp; Generates Portal Invite Link
                </span>
              </div>

              {/* Latest Generated Tenant Invite Banner (§20 Subscription Gated) */}
              {latestTenantInvite && (
                <div className="p-3.5 rounded-2xl bg-teal-50 border border-teal-200 text-xs animate-in fade-in space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 size={16} className="text-[#0F8B7D] shrink-0" />
                      <div>
                        <span className="font-bold text-teal-950">Active Portal Invite: {latestTenantInvite.name}</span>
                        <span className="text-slate-500 ml-1.5 font-medium">({latestTenantInvite.email})</span>
                      </div>
                    </div>
                  </div>

                  {isOwnerSubscribed || checkIsOwnerSubscribed() ? (
                    <div className="p-2 rounded-xl bg-white border border-teal-200 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2">
                      <input
                        type="text"
                        readOnly
                        value={latestTenantInvite.link}
                        className="text-[11px] font-mono text-slate-700 bg-slate-50 px-2 py-1 rounded border border-slate-200 flex-1 truncate"
                      />
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(latestTenantInvite.link);
                            setCopiedInvite(true);
                            showToast("✓ Tenant invitation link copied to clipboard!");
                            setTimeout(() => setCopiedInvite(false), 2500);
                          }}
                          className="px-3 py-1.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7367] text-white font-bold text-[11px] shadow-sm flex items-center gap-1.5 shrink-0 cursor-pointer transition"
                        >
                          {copiedInvite ? <Check size={12} /> : <Copy size={12} />}
                          <span>{copiedInvite ? "Copied!" : "Copy Link"}</span>
                        </button>
                        <a
                          href={(() => {
                            const cleanPhone = formatPhoneForWhatsApp(latestTenantInvite.phone);
                            const msg = `Hi ${latestTenantInvite.name}, here is your corporate tenant portal invitation link: ${latestTenantInvite.link}`;
                            return `https://api.whatsapp.com/send?${cleanPhone ? `phone=${cleanPhone}&` : ""}text=${encodeURIComponent(msg)}`;
                          })()}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] shadow-sm flex items-center gap-1 shrink-0 cursor-pointer transition"
                        >
                          <MessageCircle size={12} />
                          <span>WhatsApp</span>
                        </a>
                        <a
                          href={`mailto:${latestTenantInvite.email}?subject=${encodeURIComponent(
                            "Corporate Tenant Portal Access - OfficeX"
                          )}&body=${encodeURIComponent(
                            `Hi ${latestTenantInvite.name},\n\nPlease access your tenant portal using the secure link below:\n\n${latestTenantInvite.link}\n\nBest regards,\nOfficeX Commercial Asset Management`
                          )}`}
                          className="px-2.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-[11px] shadow-sm flex items-center gap-1 shrink-0 cursor-pointer transition"
                        >
                          <Mail size={12} />
                          <span>Email</span>
                        </a>
                      </div>
                    </div>
                  ) : (
                    <div className="relative p-2.5 rounded-xl bg-slate-100 border border-slate-300 overflow-hidden">
                      <div className="filter blur-xs select-none opacity-40">
                        <span className="font-mono text-xs text-slate-800">https://officex.ai/portal/tenant?id=act_••••••••••••</span>
                      </div>
                      <div className="absolute inset-0 bg-slate-900/65 backdrop-blur-[1px] flex items-center justify-between px-3 py-1.5">
                        <div className="flex items-center gap-1.5 text-white">
                          <Lock size={13} className="text-amber-400 shrink-0" />
                          <span className="text-[11px] font-bold">Pro Subscription required to share tenant links</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setSubscriptionGateReason("Share Corporate Tenant Portal Link");
                            setSubscriptionGateModalOpen(true);
                          }}
                          className="px-2.5 py-1 rounded bg-amber-400 hover:bg-amber-300 text-slate-900 text-[11px] font-bold shadow cursor-pointer transition"
                        >
                          Subscribe Now
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* ──── TENANT ONBOARDING MODE SELECTOR (2 OPTIONS) ──── */}
              <div className="space-y-3">
                <span className="text-[11px] font-black uppercase tracking-wider text-slate-500 block">
                  Select Onboarding Method
                </span>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 p-1.5 bg-slate-100 rounded-2xl border border-slate-200/80">
                  <button
                    type="button"
                    onClick={() => setTenantOnboardingMode("existing")}
                    className={`p-3 rounded-xl text-left transition flex items-start gap-3 cursor-pointer ${
                      tenantOnboardingMode === "existing"
                        ? "bg-white shadow-xs border border-teal-600 text-teal-950 font-bold"
                        : "hover:bg-slate-200/60 text-slate-600 font-medium"
                    }`}
                  >
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                        tenantOnboardingMode === "existing"
                          ? "bg-[#0F8B7D] text-white shadow-2xs"
                          : "bg-slate-200/80 text-slate-600"
                      }`}
                    >
                      <FileUp size={17} />
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-bold">1. Add Existing Tenant</span>
                        <span className="text-[10px] bg-teal-50 text-teal-800 border border-teal-200 px-1.5 py-0.2 rounded font-semibold uppercase">
                          Upload Doc
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 font-normal mt-0.5 leading-snug">
                        Upload Rent Agreement or Maintenance Deed for instant auto-fill
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setTenantOnboardingMode("new");
                      setContractForm((prev) => ({ ...prev, occupantId: "" }));
                      // Reset tenant form and clear any parsed doc state for a fresh manual entry
                      setTenantForm({
                        companyType: "pvt_ltd",
                        companyName: "",
                        tradeName: "",
                        occupantName: "",
                        cinNumber: "",
                        gst: "",
                        pan: "",
                        billingAddress: "",
                        city: "",
                        state: "",
                        pincode: "",
                        email: "",
                        phone: "",
                        signatoryName: "",
                        signatoryDesignation: "",
                        altContactName: "",
                        altContactPhone: "",
                        industryType: "IT / SaaS / Tech",
                      });
                      setUploadedTenantFileList([]);
                      setParsedTenantDocMeta(null);
                    }}
                    className={`p-3 rounded-xl text-left transition flex items-start gap-3 cursor-pointer ${
                      tenantOnboardingMode === "new"
                        ? "bg-white shadow-xs border border-teal-600 text-teal-950 font-bold"
                        : "hover:bg-slate-200/60 text-slate-600 font-medium"
                    }`}
                  >
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                        tenantOnboardingMode === "new"
                          ? "bg-[#0F8B7D] text-white shadow-2xs"
                          : "bg-slate-200/80 text-slate-600"
                      }`}
                    >
                      <UserPlus size={17} />
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-bold">2. Add New Tenant</span>
                        <span className="text-[10px] bg-slate-200/70 text-slate-600 px-1.5 py-0.2 rounded font-semibold uppercase">
                          Manual Form
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 font-normal mt-0.5 leading-snug">
                        Register prospective corporate occupant via manual entry fields
                      </p>
                    </div>
                  </button>
                </div>

                {/* EXISTING TENANT: DOCUMENT UPLOAD & AUTO-FILL ZONE */}
                {tenantOnboardingMode === "existing" && (
                  <div className="p-4 rounded-2xl bg-slate-50/80 border border-slate-200 hover:border-teal-400 transition-all space-y-3">
                    <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <div className="w-10 h-10 rounded-xl bg-teal-50 border border-teal-200 text-[#0F8B7D] flex items-center justify-center shrink-0 mt-0.5">
                          <UploadCloud size={20} />
                        </div>
                        <div>
                          <h4 className="text-xs font-bold text-slate-900">
                            Upload Existing Lease Document (PDF / Scanned)
                          </h4>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            Upload signed rent agreement or maintenance deed. Terms and tenant details will be mapped directly to the form below.
                          </p>
                        </div>
                      </div>

                      <label className="cursor-pointer shrink-0">
                        <input
                          type="file"
                          accept=".pdf,.docx,.doc,.txt,.rtf"
                          multiple
                          disabled={isUploadingTenantAgreement}
                          className="hidden"
                          onChange={(e) => {
                            const files = e.target.files;
                            if (files && files.length > 0) {
                              handleUploadTenantAgreement(files);
                            }
                            e.target.value = "";
                          }}
                        />
                        <div
                          className={`px-4 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider transition flex items-center gap-1.5 shadow-xs ${
                            isUploadingTenantAgreement
                              ? "bg-slate-200 text-slate-500 cursor-not-allowed"
                              : "bg-[#0F8B7D] hover:bg-[#0c7367] text-white cursor-pointer"
                          }`}
                        >
                          {isUploadingTenantAgreement ? (
                            <>
                              <Loader2 size={14} className="animate-spin" />
                              <span>Auto-Extracting Terms...</span>
                            </>
                          ) : (
                            <>
                              <FileUp size={15} />
                              <span>Browse Agreement File(s)</span>
                            </>
                          )}
                        </div>
                      </label>
                    </div>

                    {/* Document Category Filters / Indicators */}
                    <div className="flex items-center gap-2 pt-2 border-t border-slate-200/70 flex-wrap">
                      <span className="text-[10px] font-bold text-slate-600 uppercase">Select Uploaded Document Type:</span>
                      {(
                        [
                          { id: "rent", label: "Rent Agreement" },
                          { id: "maintenance", label: "Maintenance Agreement" },
                          { id: "both", label: "Both into One Document" },
                        ] as const
                      ).map((cat) => (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => setTenantDocCategory(cat.id)}
                          className={`text-xs font-bold px-3 py-1.5 rounded-xl transition flex items-center gap-1.5 cursor-pointer ${
                            tenantDocCategory === cat.id
                              ? "bg-[#0F8B7D] text-white shadow-xs ring-1 ring-[#0F8B7D]"
                              : "bg-white text-slate-700 border border-slate-300 hover:bg-slate-50"
                          }`}
                        >
                          <span
                            className={`w-2 h-2 rounded-full ${
                              tenantDocCategory === cat.id ? "bg-white" : "bg-slate-300"
                            }`}
                          />
                          <span>{cat.label}</span>
                        </button>
                      ))}
                    </div>

                    {/* Uploaded File List Badges (Multi-upload display) */}
                    {uploadedTenantFileList.length > 0 && (
                      <div className="pt-2 border-t border-slate-200/60 space-y-1.5">
                        <span className="text-[10px] font-bold text-slate-500 uppercase block">
                          Uploaded Agreement Documents ({uploadedTenantFileList.length}):
                        </span>
                        <div className="flex flex-wrap gap-2">
                          {uploadedTenantFileList.map((f, i) => (
                            <div
                              key={i}
                              className="px-2.5 py-1 rounded-lg bg-white border border-teal-200 flex items-center gap-2 text-xs text-slate-800 shadow-2xs group"
                            >
                              <FileText size={13} className="text-teal-700 shrink-0" />
                              <span className="font-semibold truncate max-w-[200px]">{f.name}</span>
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-teal-100 text-teal-800 uppercase">
                                {f.category === "rent" ? "Rent Agreement" : f.category === "maintenance" ? "Maintenance Agreement" : "Both in One"}
                              </span>
                              <span className="text-[10px] text-slate-400 font-mono">
                                {(f.size / 1024).toFixed(0)} KB
                              </span>
                              <button
                                type="button"
                                onClick={() => handleRemoveUploadedTenantFile(i)}
                                className="p-0.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded transition cursor-pointer"
                                title="Remove file & clear data"
                              >
                                <X size={14} />
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Parsed Highlights Banner */}
                    {parsedTenantDocMeta && (
                      <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-950 animate-in fade-in space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 font-bold">
                            <FileCheck2 size={15} className="text-emerald-700 shrink-0" />
                            <span>Auto-Filled from: {parsedTenantDocMeta.fileName}</span>
                            <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-emerald-200 text-emerald-900 ml-1.5">
                              {parsedTenantDocMeta.confidence}% Confidence • {parsedTenantDocMeta.extractedFieldsCount} Terms
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={handleClearAllAgreements}
                            className="p-1 text-emerald-800 hover:text-rose-600 hover:bg-emerald-100/80 rounded-lg transition cursor-pointer"
                            title="Remove file and clear auto-fetched data"
                          >
                            <X size={16} />
                          </button>
                        </div>

                        {parsedTenantDocMeta.summaryHighlights.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-0.5">
                            {parsedTenantDocMeta.summaryHighlights.map((hl, idx) => (
                              <span
                                key={idx}
                                className="text-[10px] font-semibold bg-white px-2 py-0.5 rounded-md border border-emerald-300 text-emerald-900 shadow-xs"
                              >
                                ✓ {hl}
                              </span>
                            ))}
                          </div>
                        )}
                        <p className="text-[10px] text-emerald-800 italic pt-0.5">
                          ✓ Tenant details, demised area, floor, and rent/maintenance terms were auto-populated into the form fields below and the lease contract. Review and modify any value if required.
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
                {/* ──── UPPER SIDE: CORPORATE ENTITY & STATUTORY PARTICULARS ──── */}
                <div className="sm:col-span-2 p-4 bg-slate-50/90 border border-slate-200 rounded-2xl space-y-3.5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-200/80 pb-2 gap-2">
                    <div className="flex items-center gap-2">
                      <Building2 size={16} className="text-[#0F8B7D]" />
                      <span className="font-extrabold text-slate-900 text-xs uppercase tracking-wider">
                        Corporate Entity &amp; Statutory Particulars
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[10px] font-bold text-slate-500 bg-white px-2.5 py-1 rounded-xl border border-slate-200">
                        Independent Lessee Required (Owner phone/email/PAN blocked)
                      </span>

                      {/* Existing Registered Tenant Auto-Fill across same owner's properties (RR-35) */}
                      {(orgTenantsList.length > 0 || tenantsList.length > 0) && (
                      <div className="flex items-center gap-1.5 text-xs">
                        <span className="text-[11px] font-semibold text-slate-600">Link Existing Tenant:</span>
                        <select
                          onChange={(e) => {
                            const selectedId = e.target.value;
                            if (!selectedId) return;
                            const pool = orgTenantsList.length > 0 ? orgTenantsList : tenantsList;
                            const t = pool.find((item) => item.id === selectedId);
                            if (t) {
                              setSelectedExistingTenantGst(t.gstin || "");
                              setTenantForm((prev) => ({
                                ...prev,
                                companyType: (t.companyType as any) || prev.companyType,
                                companyName: t.name || "",
                                tradeName: t.company || t.name || "",
                                pan: t.pan || prev.pan,
                                gst: t.gstin || prev.gst,
                                cinNumber: t.cin || (t.companyType === "sole_proprietorship" ? "" : prev.cinNumber),
                                billingAddress: t.billingAddress || prev.billingAddress,
                                city: t.city || prev.city,
                                state: t.state || prev.state,
                                pincode: t.pincode || prev.pincode,
                                signatoryName: t.signatoryName || prev.signatoryName,
                                occupantName: t.signatoryName || prev.occupantName,
                                signatoryDesignation: t.signatoryDesignation || prev.signatoryDesignation,
                                industryType: t.industrySector || prev.industryType,
                                email: t.email || prev.email,
                                phone: t.phone || prev.phone,
                              }));
                              setContractForm((prev) => ({
                                ...prev,
                                occupantId: t.id,
                              }));
                              showToast(`✓ Linked ${t.name}. Update GSTIN if this lease is in a different state.`);
                            }
                          }}
                          className="px-2 py-1 rounded-lg border border-teal-300 bg-white font-medium text-slate-800 text-xs outline-none cursor-pointer focus:ring-1 focus:ring-teal-500 max-w-[260px]"
                          defaultValue=""
                        >
                          <option value="">-- Auto-Fill from Owner&apos;s Registered Tenants --</option>
                          {(orgTenantsList.length > 0 ? orgTenantsList : tenantsList).map((t: any) => (
                            <option key={t.id} value={t.id}>
                              {t.name}{t.gstin ? ` • ${t.gstin}` : ""}{t.propertyName ? ` (${t.propertyName})` : ""}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    {/* 3. Company Legal Registered Name */}
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="font-bold text-slate-700">
                          Company Legal Name <span className="text-rose-500">*</span>
                        </label>
                        {changedFieldKeys.has("companyName") && (
                          <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-1.5 py-0.2 rounded border border-amber-300">
                            Updated
                          </span>
                        )}
                      </div>
                      <input
                        type="text"
                        required
                        placeholder={
                          tenantForm.companyType === "sole_proprietorship"
                            ? "e.g. JEE Engineers"
                            : tenantForm.companyType === "llp"
                            ? "e.g. Vriksha Estates LLP"
                            : "e.g. Acme Tech Solutions Pvt Ltd"
                        }
                        value={tenantForm.companyName}
                        onClick={() => clearFieldHighlight("companyName")}
                        onFocus={() => clearFieldHighlight("companyName")}
                        onChange={(e) => {
                          clearFieldHighlight("companyName");
                          setTenantForm({
                            ...tenantForm,
                            companyName: e.target.value,
                          });
                        }}
                        className={getHighlightClass(
                          "companyName",
                          "w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold focus:border-[#0F8B7D] outline-none bg-white"
                        )}
                      />
                    </div>

                    {/* 2. Industry Type / Vertical */}
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">
                        Industry / Sector Vertical <span className="text-rose-500">*</span>
                      </label>
                      <select
                        value={tenantForm.industryType}
                        onChange={(e) => setTenantForm({ ...tenantForm, industryType: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold text-slate-900 bg-white focus:border-[#0F8B7D] outline-none cursor-pointer"
                      >
                        <option value="IT & Software">IT / SaaS / Tech</option>
                        <option value="BFSI">BFSI / FinTech / Investment</option>
                        <option value="Consulting & Legal">Consulting &amp; Legal</option>
                        <option value="Healthcare & Pharma">Healthcare &amp; Pharma</option>
                        <option value="E-Commerce & Retail">E-Commerce &amp; Retail</option>
                        <option value="Manufacturing & Logistics">Manufacturing &amp; Logistics</option>
                        <option value="Coworking & Managed Office">Coworking &amp; Managed Office</option>
                        <option value="Education">Education &amp; EdTech</option>
                        <option value="Hospitality">Hospitality &amp; F&amp;B</option>
                        <option value="Media & Entertainment">Media &amp; Entertainment</option>
                        <option value="Other">Other Commercial Enterprise</option>
                      </select>
                    </div>

                    {/* 1. Legal Entity Structure / Company Type */}
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">
                        Company Legal Structure <span className="text-rose-500">*</span>
                      </label>
                      <select
                        value={tenantForm.companyType}
                        onChange={(e) => {
                          const ct = e.target.value as any;
                          setTenantForm((prev) => ({
                            ...prev,
                            companyType: ct,
                            // If sole proprietorship, clear CIN as CIN does not exist for proprietorships
                            cinNumber: ct === "sole_proprietorship" ? "" : prev.cinNumber,
                          }));
                        }}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold text-slate-900 bg-white focus:border-[#0F8B7D] outline-none cursor-pointer"
                      >
                        <option value="pvt_ltd">Private Limited Company (Pvt Ltd)</option>
                        <option value="public_ltd">Public Limited Company (Ltd)</option>
                        <option value="llp">Limited Liability Partnership (LLP)</option>
                        <option value="partnership">Partnership Firm</option>
                        <option value="sole_proprietorship">Sole Proprietorship (Proprietor / Individual)</option>
                        <option value="trust_society">Trust / Society / Association</option>
                      </select>
                    </div>

                    {/* 4. Trade / Brand Name */}
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">Trade / Brand Name</label>
                      <input
                        type="text"
                        placeholder="e.g. Acme Cloud"
                        value={tenantForm.tradeName}
                        onChange={(e) => setTenantForm({ ...tenantForm, tradeName: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold focus:border-[#0F8B7D] outline-none bg-white"
                      />
                    </div>

                    {/* 5. CIN / LLPIN / Registration Number (Dynamic by Entity) */}
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="font-bold text-slate-700">
                          {tenantForm.companyType === "pvt_ltd" || tenantForm.companyType === "public_ltd"
                            ? "Corporate Identification Number (CIN) *"
                            : tenantForm.companyType === "llp"
                            ? "LLP Identification Number (LLPIN) *"
                            : tenantForm.companyType === "partnership"
                            ? "Partnership Reg / Deed Number"
                            : tenantForm.companyType === "sole_proprietorship"
                            ? "CIN (Not Applicable)"
                            : "Registration / Trust Number"}
                        </label>
                        {tenantForm.companyType !== "sole_proprietorship" && (
                          <span className="text-[10px] font-mono font-bold text-slate-500">
                            ({tenantForm.cinNumber.length}/
                            {tenantForm.companyType === "llp" ? "8" : "21"})
                          </span>
                        )}
                      </div>

                      {tenantForm.companyType === "sole_proprietorship" ? (
                        <div className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-100 text-slate-400 font-medium text-[11px] flex items-center justify-between">
                          <span>Not Applicable for Sole Proprietorship</span>
                          <span className="text-[10px] bg-slate-200 text-slate-600 px-1.5 py-0.5 rounded font-bold">
                            MCA CIN N/A
                          </span>
                        </div>
                      ) : (
                        <input
                          type="text"
                          required={tenantForm.companyType === "pvt_ltd" || tenantForm.companyType === "public_ltd" || tenantForm.companyType === "llp"}
                          placeholder={
                            tenantForm.companyType === "llp"
                              ? "e.g. AAA-1234 or AAB-5678"
                              : tenantForm.companyType === "partnership"
                              ? "e.g. REG/2021/4582"
                              : "e.g. U72200KA2021PTC145678 (21 chars)"
                          }
                          maxLength={tenantForm.companyType === "llp" ? 12 : 21}
                          value={tenantForm.cinNumber}
                          onChange={(e) => setTenantForm({ ...tenantForm, cinNumber: e.target.value.toUpperCase() })}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono focus:border-[#0F8B7D] outline-none uppercase bg-white"
                        />
                      )}
                      {tenantForm.companyType !== "sole_proprietorship" && (
                        <p className="text-[11px] text-slate-400 font-mono mt-1">
                          {tenantForm.companyType === "llp"
                            ? "Format: 7-8 alphanumeric LLPIN (e.g. AAA-1234)"
                            : "Format: U/L + 5 digits + 2 letters (state) + 4 digits (year) + 3 letters + 6 digits (e.g. U72200MH2020PTC123456)"}
                        </p>
                      )}
                    </div>

                    {/* 6. PAN Number (Entity-Check) */}
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="font-bold text-slate-700">
                          PAN Number <span className="text-rose-500">*</span>
                        </label>
                        <span className="text-[10px] font-mono font-bold text-slate-500">
                          ({tenantForm.pan.length}/10)
                        </span>
                      </div>
                      <input
                        type="text"
                        required
                        placeholder="e.g. ABCDE1234F"
                        maxLength={10}
                        value={tenantForm.pan}
                        onChange={(e) => setTenantForm({ ...tenantForm, pan: e.target.value.toUpperCase() })}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono focus:border-[#0F8B7D] outline-none uppercase bg-white"
                      />
                      <p className="text-[11px] text-slate-400 font-mono mt-1">
                        Format: 5 letters, 4 digits, 1 letter (e.g. ABCDE1234F)
                      </p>
                    </div>

                    {/* 7. GSTIN Number */}
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="font-bold text-slate-700">GSTIN Number</label>
                        <span className="text-[10px] font-mono font-bold text-slate-500">
                          ({tenantForm.gst.length}/15)
                        </span>
                      </div>
                      <input
                        type="text"
                        placeholder="e.g. 29AAAAA0000A1Z5"
                        maxLength={15}
                        value={tenantForm.gst}
                        onChange={(e) => setTenantForm({ ...tenantForm, gst: e.target.value.toUpperCase() })}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono focus:border-[#0F8B7D] outline-none uppercase bg-white"
                      />
                      <p className="text-[11px] text-slate-400 font-mono mt-1">
                        Format: 2-digit state code + 10-char PAN + 1 digit + &apos;Z&apos; + 1 char (e.g. 27ABCDE1234F1Z5)
                      </p>
                    </div>

                    {/* 8. Registered Billing Address - User Fills It (Empty by Default) */}
                    <div className="sm:col-span-2">
                      <div className="flex items-center justify-between mb-1">
                        <label className="font-bold text-slate-700">
                          Registered Office / Billing Address <span className="text-rose-500">*</span>
                        </label>
                        <span className="text-slate-400 font-normal text-[11px]">
                          (Enter tenant's official registered office)
                        </span>
                      </div>
                      <GoogleAddressAutocomplete
                        value={tenantForm.billingAddress}
                        onChange={(val) => {
                          const parsed = parseLocationFromAddress(val);
                          setTenantForm((prev) => ({
                            ...prev,
                            billingAddress: val,
                            city: prev.city || parsed.city || "",
                            state: prev.state || (parsed.state ? matchCanonicalIndianState(parsed.state) || parsed.state : ""),
                            pincode: prev.pincode || parsed.pincode || "",
                          }));
                        }}
                        onAddressSelect={(res: AddressAutofillResult) => {
                          const parsed = parseLocationFromAddress(res.fullAddress || res.streetAddress || "");
                          const nextStateRaw = res.state || parsed.state || "";
                          const nextState = matchCanonicalIndianState(nextStateRaw) || nextStateRaw;
                          const nextCityRaw = res.city || parsed.city || "";
                          const nextCity =
                            nextCityRaw && nextState
                              ? matchCanonicalIndianCity(nextState, nextCityRaw) || nextCityRaw
                              : nextCityRaw;
                          setTenantForm((prev) => ({
                            ...prev,
                            billingAddress: res.fullAddress || res.streetAddress,
                            city: nextCity || prev.city,
                            state: nextState || prev.state,
                            pincode: res.pincode || parsed.pincode || prev.pincode,
                          }));
                        }}
                        label=""
                        placeholder="Enter tenant's registered corporate office address for invoices..."
                        required={false}
                        hint="Official registered address where monthly rent invoices will be billed."
                      />
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2.5">
                        <div>
                          <label className="font-semibold text-slate-700 block mb-1">City</label>
                          <input
                            type="text"
                            placeholder="e.g. Bengaluru"
                            value={tenantForm.city}
                            onChange={(e) => setTenantForm((prev) => ({ ...prev, city: e.target.value }))}
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium text-slate-900 focus:border-[#0F8B7D] outline-none bg-white"
                          />
                        </div>
                        <div>
                          <label className="font-semibold text-slate-700 block mb-1">State</label>
                          <select
                            value={tenantForm.state}
                            onChange={(e) => {
                              const nextState = matchCanonicalIndianState(e.target.value) || e.target.value;
                              setTenantForm((prev) => ({ ...prev, state: nextState }));
                            }}
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium text-slate-900 focus:border-[#0F8B7D] outline-none bg-white cursor-pointer"
                          >
                            <option value="">-- Select State --</option>
                            {(tenantForm.state && !Object.keys(INDIAN_STATES_CITIES).includes(tenantForm.state)
                              ? [tenantForm.state, ...Object.keys(INDIAN_STATES_CITIES)]
                              : Object.keys(INDIAN_STATES_CITIES)
                            ).map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="font-semibold text-slate-700 block mb-1">Postal Pincode</label>
                          <input
                            type="text"
                            maxLength={10}
                            placeholder="e.g. 560001"
                            value={tenantForm.pincode}
                            onChange={(e) => setTenantForm((prev) => ({ ...prev, pincode: e.target.value }))}
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-slate-900 focus:border-[#0F8B7D] outline-none bg-white"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* ──── LOWER SIDE: AUTHORIZED SIGNATORY & CONTACT DETAILS ──── */}
                <div className="sm:col-span-2 p-4 bg-white border border-slate-200 rounded-2xl space-y-3.5">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                    <div className="flex items-center gap-2">
                      <UserCheck size={16} className="text-teal-700" />
                      <span className="font-extrabold text-slate-900 text-xs uppercase tracking-wider">
                        Authorized Signatory &amp; Primary Contacts
                      </span>
                    </div>
                    <span className="text-[10px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                      Step 2 of 2: Signatory &amp; Contacts
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    {/* Primary Contact / Authorized Signatory Name */}
                    <div className="sm:col-span-2">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-1 gap-1">
                        <label className="font-bold text-slate-700">
                          {sameSignatoryContact
                            ? "Authorized Signatory / Primary Contact Name *"
                            : "Authorized Signatory Name *"}
                        </label>
                        <label className="flex items-center gap-1.5 text-[11px] font-bold text-[#0F8B7D] cursor-pointer self-start sm:self-auto bg-teal-50 px-2 py-0.5 rounded border border-teal-200">
                          <input
                            type="checkbox"
                            checked={sameSignatoryContact}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setSameSignatoryContact(checked);
                              if (checked) {
                                const unifiedName = tenantForm.signatoryName || tenantForm.occupantName;
                                setTenantForm((prev) => ({
                                  ...prev,
                                  signatoryName: unifiedName,
                                  occupantName: unifiedName,
                                }));
                              }
                            }}
                            className="rounded accent-[#0F8B7D] cursor-pointer"
                          />
                          <span>Primary Contact Person is same as Signatory</span>
                        </label>
                      </div>
                      <input
                        type="text"
                        required
                        placeholder="e.g. Rahul Sharma"
                        value={tenantForm.signatoryName || tenantForm.occupantName}
                        onChange={(e) => {
                          const val = e.target.value;
                          setTenantForm((prev) => ({
                            ...prev,
                            signatoryName: val,
                            occupantName: sameSignatoryContact ? val : prev.occupantName,
                          }));
                        }}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold focus:border-[#0F8B7D] outline-none bg-white text-slate-900"
                      />
                    </div>

                    {/* Authorized Signatory Designation */}
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">
                        Signatory Designation
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. Director / Managing Partner / Proprietor"
                        value={tenantForm.signatoryDesignation}
                        onChange={(e) => setTenantForm({ ...tenantForm, signatoryDesignation: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium focus:border-[#0F8B7D] outline-none bg-white"
                      />
                    </div>

                    {/* Separate Primary Contact Person (Only if checkbox unchecked) */}
                    {!sameSignatoryContact && (
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="font-bold text-slate-700">Separate Operational Contact Person *</label>
                          {changedFieldKeys.has("occupantName") && (
                            <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded border border-amber-300">
                              Updated
                            </span>
                          )}
                        </div>
                        <input
                          type="text"
                          required={!sameSignatoryContact}
                          placeholder="e.g. Vikas Nair (Facilities / Ops Lead)"
                          value={tenantForm.occupantName}
                          onClick={() => clearFieldHighlight("occupantName")}
                          onFocus={() => clearFieldHighlight("occupantName")}
                          onChange={(e) => {
                            clearFieldHighlight("occupantName");
                            setTenantForm({ ...tenantForm, occupantName: e.target.value });
                          }}
                          className={getHighlightClass(
                            "occupantName",
                            "w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold focus:border-[#0F8B7D] outline-none bg-white"
                          )}
                        />
                      </div>
                    )}

                    {/* Primary Email */}
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">Primary Email *</label>
                      <input
                        type="email"
                        required
                        placeholder="vikas@acmetech.com"
                        value={tenantForm.email}
                        onChange={(e) => setTenantForm({ ...tenantForm, email: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium focus:border-[#0F8B7D] outline-none"
                      />
                      {(() => {
                        const ownerEmail = typeof window !== "undefined" ? (localStorage.getItem("officex_user_email") || "") : "";
                        const c = checkOwnerTenantIdentityOverlap({ emails: [ownerEmail] }, { email: tenantForm.email });
                        return c.hasConflict ? (
                          <p className="text-[10px] font-bold text-rose-600 mt-1">{c.message}</p>
                        ) : null;
                      })()}
                    </div>

                    {/* Primary Phone */}
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="font-bold text-slate-700">Primary Phone *</label>
                        {tenantForm.phone && (
                          <span className={`text-[10px] font-mono ${tenantForm.phone.replace(/\D/g, "").length === 10 ? "text-emerald-600 font-bold" : "text-amber-600 font-semibold"}`}>
                            ({tenantForm.phone.replace(/\D/g, "").length}/10)
                          </span>
                        )}
                      </div>
                      <input
                        type="tel"
                        required
                        maxLength={10}
                        placeholder="10-digit mobile (e.g. 9825358617)"
                        value={tenantForm.phone}
                        onChange={(e) => setTenantForm({ ...tenantForm, phone: e.target.value.replace(/\D/g, "").slice(0, 10) })}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium focus:border-[#0F8B7D] outline-none"
                      />
                      {(() => {
                        const c = checkOwnerTenantIdentityOverlap({ phones: [propForm.contactPhone] }, { phone: tenantForm.phone });
                        return c.hasConflict ? (
                          <p className="text-[10px] font-bold text-rose-600 mt-1">{c.message}</p>
                        ) : null;
                      })()}
                    </div>

                    {/* Alternate Contact Name */}
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">
                        Alternate Contact Name
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. Priya Sharma (Finance Lead)"
                        value={tenantForm.altContactName}
                        onChange={(e) => setTenantForm({ ...tenantForm, altContactName: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium focus:border-[#0F8B7D] outline-none"
                      />
                    </div>

                    {/* Alternate Contact Phone */}
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="font-bold text-slate-700">Alternate Contact Phone</label>
                        {tenantForm.altContactPhone && (
                          <span className={`text-[10px] font-mono ${tenantForm.altContactPhone.replace(/\D/g, "").length === 10 ? "text-emerald-600 font-bold" : "text-amber-600 font-semibold"}`}>
                            ({tenantForm.altContactPhone.replace(/\D/g, "").length}/10)
                          </span>
                        )}
                      </div>
                      <input
                        type="tel"
                        maxLength={10}
                        placeholder="10-digit mobile number"
                        value={tenantForm.altContactPhone}
                        onChange={(e) => setTenantForm({ ...tenantForm, altContactPhone: e.target.value.replace(/\D/g, "").slice(0, 10) })}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium focus:border-[#0F8B7D] outline-none"
                      />
                    </div>
                  </div>
                </div>

                {/* Associated Commercial Property Picker (Fixes RR-27 & RR-37 standalone property binding) */}
                <div className="sm:col-span-2 p-3 rounded-xl bg-teal-50/70 border border-teal-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="flex-1 min-w-0">
                    <label className="text-[10px] font-bold text-teal-800 uppercase block mb-1">
                      Property Being Leased <span className="text-rose-500">*</span>
                    </label>
                    {propertiesList.length > 0 ? (
                      <select
                        required
                        value={propForm.existingPropId || contractForm.propertyId || ""}
                        onChange={(e) => handleSelectWizardProperty(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-teal-300 bg-white font-bold text-teal-950 text-xs focus:border-[#0F8B7D] outline-none cursor-pointer shadow-2xs"
                      >
                        <option value="">-- Select Commercial Property --</option>
                        {propertiesList.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} {(p.area || 0) > 0 ? `(${(p.area || 0).toLocaleString("en-IN")} Sq.Ft)` : ""}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="font-extrabold text-teal-950 text-xs block">
                        {activePropertyObj?.name || propForm.propertyName || "Commercial Property"}
                      </span>
                    )}
                  </div>
                  <span className="text-[10px] font-bold text-teal-800 bg-white px-2.5 py-1 rounded-md border border-teal-200 self-start sm:self-end shrink-0">
                    {activePropertyObj?.id ? "Property Bound" : "Select Property"}
                  </span>
                </div>

                {/* ──── DEMISED PREMISES (FLOOR & SUITE SELECTION) ──── */}
                <div className="sm:col-span-2 p-4 bg-teal-50/60 border border-teal-200 rounded-2xl space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 border-b border-teal-100 pb-2">
                    <div>
                      <span className="font-extrabold text-teal-950 text-xs block">
                        Demised Premises Allocation (Floor &amp; Suites) *
                      </span>
                      <span className="text-[11px] text-teal-700">
                        Choose which floor and which specific office suites / units this tenant occupies.
                      </span>
                    </div>
                    <span className="text-[10px] font-bold text-teal-800 bg-white px-2 py-0.5 rounded-full border border-teal-200 self-start sm:self-auto">
                      Auto-Binds to Lease Contract
                    </span>
                  </div>

                  {/* Single Tenant Property: Automatically allocate 100% of entire building */}
                  {propForm.leasingModel === "single_tenant" ? (
                    <div className="space-y-3 pt-1">
                      <div className="p-4 rounded-2xl bg-white border-2 border-[#0F8B7D] space-y-3 shadow-2xs">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2.5">
                            <div className="w-9 h-9 rounded-xl bg-teal-50 border border-teal-200 text-[#0F8B7D] flex items-center justify-center font-bold">
                              <Building2 size={18} />
                            </div>
                            <div>
                              <h4 className="font-black text-xs text-slate-900">
                                Single Occupier Asset (100% Leased)
                              </h4>
                              <p className="text-[11px] text-slate-500">
                                Full building is designated for this single corporate tenant. Demarcated floor and suite breakdown is skipped.
                              </p>
                            </div>
                          </div>
                          <span className="text-[10px] font-black uppercase px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300">
                            Entire Building
                          </span>
                        </div>

                        <div className="p-3 rounded-xl bg-teal-50/70 border border-teal-200/80 flex items-center justify-between">
                          <div>
                            <span className="text-slate-600 font-bold text-xs block">Allocated Demised Area:</span>
                            <span className="font-semibold text-slate-500 text-[11px]">
                              Full Facility ({Number(propForm.floorsCount) || 1} Floors Total)
                            </span>
                          </div>
                          <span className="text-base sm:text-lg font-black font-mono text-[#0F8B7D]">
                            {Number(propForm.areaSqft || activePropertyObj?.area || 0).toLocaleString("en-IN")} Sq.Ft
                          </span>
                        </div>
                      </div>
                    </div>
                  ) : isSingleLevelAssetType(propForm.propertyType) ? (
                    <div className="space-y-3 pt-1">
                      <div className="flex items-center justify-between">
                        <label className="font-bold text-slate-800 text-xs">
                          Warehouse Leased Space Allocation <span className="text-rose-500">*</span>
                        </label>
                        <span className="text-[10px] font-bold text-teal-700 bg-teal-50 px-2 py-0.5 rounded border border-teal-200">
                          Total Facility: {Number(propForm.areaSqft || 0).toLocaleString("en-IN")} Sq.Ft
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            setWarehouseLeaseChoice("entire");
                            const totalArea = propForm.areaSqft || "0";
                            setContractForm((prev) => ({ ...prev, areaSqft: totalArea }));
                          }}
                          className={`p-3 rounded-xl border text-left cursor-pointer transition ${
                            warehouseLeaseChoice === "entire"
                              ? "border-[#0F8B7D] bg-teal-50/80 text-teal-950 font-bold shadow-2xs"
                              : "border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium"
                          }`}
                        >
                          <div className="flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full bg-[#0F8B7D]" />
                            <span className="text-xs font-black">Entire Warehouse (100%)</span>
                          </div>
                          <span className="text-[11px] text-slate-500 font-normal block mt-1">
                            Tenant occupies the full {Number(propForm.areaSqft || 0).toLocaleString("en-IN")} Sq.Ft facility
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setWarehouseLeaseChoice("partial");
                          }}
                          className={`p-3 rounded-xl border text-left cursor-pointer transition ${
                            warehouseLeaseChoice === "partial"
                              ? "border-[#0F8B7D] bg-teal-50/80 text-teal-950 font-bold shadow-2xs"
                              : "border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium"
                          }`}
                        >
                          <div className="flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full bg-amber-500" />
                            <span className="text-xs font-black">Partial Warehouse Bay / Area</span>
                          </div>
                          <span className="text-[11px] text-slate-500 font-normal block mt-1">
                            Specify exact leasable square footage (e.g. Bay A or 15,000 sq.ft)
                          </span>
                        </button>
                      </div>

                      {warehouseLeaseChoice === "partial" && (
                        <div className="p-3 bg-white rounded-xl border border-teal-200 space-y-2 animate-in fade-in">
                          <div className="flex items-center justify-between">
                            <label className="font-bold text-slate-800 text-xs">
                              Demised Leased Area (Sq.Ft) <span className="text-rose-500">*</span>
                            </label>
                            <span className="text-[10px] font-bold text-teal-700 bg-teal-50 px-2 py-0.5 rounded border border-teal-200">
                              Max Limit: {Number(propForm.areaSqft || 0).toLocaleString("en-IN")} Sq.Ft
                            </span>
                          </div>
                          <input
                            type="number"
                            min="1"
                            max={Number(propForm.areaSqft) || undefined}
                            required
                            placeholder="e.g. 15000"
                            value={contractForm.areaSqft}
                            onChange={(e) => {
                              const val = e.target.value;
                              const cap = Number(propForm.areaSqft) || 0;
                              if (cap > 0 && Number(val) > cap) {
                                showToast(`Cannot exceed warehouse capacity of ${cap.toLocaleString("en-IN")} Sq.Ft`, "error");
                                return;
                              }
                              setContractForm({ ...contractForm, areaSqft: val });
                            }}
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold text-slate-900 focus:border-[#0F8B7D] outline-none"
                          />
                        </div>
                      )}
                    </div>
                  ) : (
                    <>
                    {/* 1. Which Tower / Building Dropdown (if campus / multiple towers) */}
                  {displayBuildings.length > 1 && (
                    <div>
                      <label className="font-bold text-slate-700 block mb-1 text-xs">
                        1. Which Tower / Building is this tenant leasing? <span className="text-rose-500">*</span>
                      </label>
                      <select
                        value={selectedTenantBuilding || displayBuildings[0]?.id || ""}
                        onChange={(e) => {
                          const bId = e.target.value;
                          setSelectedTenantBuilding(bId);
                          setSelectedTenantFloor("");
                          setSelectedTenantSuites([]);
                          setContractForm((prev) => ({ ...prev, buildingId: bId }));
                        }}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold text-slate-900 focus:border-[#0F8B7D] outline-none cursor-pointer text-xs bg-white"
                      >
                        {displayBuildings.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name} ({b.floors || 1}F • {Number(b.totalAreaSqft || propForm.areaSqft || 0).toLocaleString("en-IN")} Sq.Ft)
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {/* Which Floor Dropdown */}
                  <div>
                    <label className="font-bold text-slate-700 block mb-1 text-xs">
                      {displayBuildings.length > 1
                        ? `2. Which Floor in ${(buildingsList.find((b) => b.id === (selectedTenantBuilding || displayBuildings[0]?.id))?.name || "Tower")}?`
                        : "1. Which Floor is this tenant leasing?"} <span className="text-rose-500">*</span>
                    </label>
                    <select
                      value={selectedTenantFloor}
                      onChange={(e) => {
                        const fl = e.target.value;
                        if (fl === "all") {
                          setSelectedTenantFloor("all");
                          setSelectedContractFloor("all");
                          setSelectedTenantFloors(buildingFloorNumbersForTenant.map(String));
                          const curBldgId =
                            displayBuildings.find((b) => b.id === selectedTenantBuilding)?.id || displayBuildings[0]?.id;
                          const allSpaces = displaySpaces.filter((s) => {
                            if (curBldgId && s.buildingId !== curBldgId) return false;
                            return true;
                          });
                          setSelectedTenantSuites(allSpaces.map((s) => s.id));
                          return;
                        }

                        setSelectedTenantFloor(fl);
                        setSelectedContractFloor(fl);
                        setSelectedTenantFloors(fl ? [fl] : []);
                        const curBldgId =
                          displayBuildings.find((b) => b.id === selectedTenantBuilding)?.id || displayBuildings[0]?.id;
                        // Auto-select suites on this floor belonging to this specific tower
                        const matchingSpaces = displaySpaces.filter((s) => {
                          if (curBldgId && s.buildingId !== curBldgId) {
                            return false;
                          }
                          return extractFloorNumberFromSpace(s) === Number(fl);
                        });
                        if (matchingSpaces.length > 0) {
                          setSelectedTenantSuites(matchingSpaces.map((s) => s.id));
                        } else {
                          setSelectedTenantSuites([]);
                        }
                      }}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold text-slate-900 focus:border-[#0F8B7D] outline-none cursor-pointer text-xs bg-white"
                    >
                      {(() => {
                        const curBldg = displayBuildings.find((b) => b.id === (selectedTenantBuilding || displayBuildings[0]?.id));
                        const totalBuildingTenantArea = Number(curBldg?.totalAreaSqft) || Number(propForm.areaSqft) || Number(activePropertyObj?.area) || displaySpaces.reduce((acc, s) => acc + (s.area || 0), 0);
                        return (
                          <>
                            <option value="">
                              -- Select Demised Floor {displayBuildings.length > 1 ? `in ${(curBldg?.name || "Tower")}` : ""} --
                            </option>
                            <option value="all">
                              🏢 Entire Building / All Floors ({totalBuildingTenantArea.toLocaleString("en-IN")} Sq.Ft Total)
                            </option>
                            {buildingFloorNumbersForTenant.map((flNum) => {
                              const curBldgId = curBldg?.id;
                              const curBName = curBldg?.name;
                              const spacesOnThisFloor = displaySpaces.filter((s) => {
                                if (curBldgId && s.buildingId !== curBldgId) return false;
                                return extractFloorNumberFromSpace(s) === flNum;
                              });
                              const flArea = spacesOnThisFloor.reduce((sum, s) => sum + (s.area || 0), 0);
                              const flLabel = flNum === 0 ? "Ground Floor" : formatFloorName(flNum);
                              return (
                                <option key={flNum} value={String(flNum)}>
                                  {displayBuildings.length > 1 && curBName ? `${curBName} • ` : ""}{flLabel} {flArea > 0 ? `(${flArea.toLocaleString("en-IN")} Sq.Ft)` : ""}
                                </option>
                              );
                            })}
                          </>
                        );
                      })()}
                    </select>

                    {/* Multi-Floor & Entire Building Quick Selectors */}
                    <div className="pt-2 space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] text-slate-500 font-medium">
                        <span>Select Demised Premises (Choose Entire Building or Click Multiple Floors):</span>
                        {(selectedTenantFloors.length > 0 || selectedTenantFloor) && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedTenantFloor("");
                              setSelectedTenantFloors([]);
                              setSelectedTenantSuites([]);
                            }}
                            className="text-[10px] text-rose-600 hover:text-rose-800 underline font-bold cursor-pointer"
                          >
                            Clear
                          </button>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => {
                            const isAllActive = selectedTenantFloor === "all";
                            if (isAllActive) {
                              setSelectedTenantFloor("");
                              setSelectedTenantFloors([]);
                              setSelectedTenantSuites([]);
                            } else {
                              setSelectedTenantFloor("all");
                              setSelectedContractFloor("all");
                              setSelectedTenantFloors(buildingFloorNumbersForTenant.map(String));
                              const curBldgId =
                                displayBuildings.find((b) => b.id === selectedTenantBuilding)?.id || displayBuildings[0]?.id;
                              const allSpaces = displaySpaces.filter((s) => {
                                if (curBldgId && s.buildingId !== curBldgId) return false;
                                return true;
                              });
                              setSelectedTenantSuites(allSpaces.map((s) => s.id));
                            }
                          }}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                            selectedTenantFloor === "all"
                              ? "bg-[#0F8B7D] text-white shadow-xs"
                              : "bg-white text-slate-700 hover:bg-slate-100 border border-slate-200"
                          }`}
                        >
                          <div
                            className={`w-3.5 h-3.5 rounded flex items-center justify-center text-[9px] font-bold ${
                              selectedTenantFloor === "all" ? "bg-white text-teal-800" : "border border-slate-300"
                            }`}
                          >
                            {selectedTenantFloor === "all" ? "✓" : ""}
                          </div>
                          <span>🏢 Entire Building (All Floors)</span>
                        </button>

                        {buildingFloorNumbersForTenant.map((flNum) => {
                          const flStr = String(flNum);
                          const isChecked = selectedTenantFloor === "all" || selectedTenantFloors.includes(flStr) || selectedTenantFloor === flStr;
                          const flLabel = flNum === 0 ? "Ground Floor" : formatFloorName(flNum);
                          const flSpaces = displaySpaces.filter((s) => {
                            const curBId =
                              displayBuildings.find((b) => b.id === selectedTenantBuilding)?.id || displayBuildings[0]?.id;
                            if (curBId && s.buildingId !== curBId) return false;
                            return extractFloorNumberFromSpace(s) === flNum;
                          });
                          const flArea = flSpaces.reduce((acc, s) => acc + (s.area || 0), 0);

                          return (
                            <button
                              key={flNum}
                              type="button"
                              onClick={() => {
                                let nextFloors: string[];
                                if (selectedTenantFloor === "all") {
                                  nextFloors = buildingFloorNumbersForTenant.map(String).filter((f) => f !== flStr);
                                } else if (selectedTenantFloors.includes(flStr) || selectedTenantFloor === flStr) {
                                  nextFloors = selectedTenantFloors.filter((f) => f !== flStr);
                                  if (selectedTenantFloor === flStr && nextFloors.length === 0) {
                                    nextFloors = [];
                                  }
                                } else {
                                  nextFloors = [...selectedTenantFloors.filter((f) => f !== "all"), flStr];
                                }

                                if (nextFloors.length === buildingFloorNumbersForTenant.length) {
                                  setSelectedTenantFloor("all");
                                } else if (nextFloors.length === 1) {
                                  setSelectedTenantFloor(nextFloors[0]);
                                } else if (nextFloors.length > 1) {
                                  setSelectedTenantFloor("multiple");
                                } else {
                                  setSelectedTenantFloor("");
                                }
                                setSelectedTenantFloors(nextFloors);

                                // Select suites for these floors
                                const curBId =
                                  displayBuildings.find((b) => b.id === selectedTenantBuilding)?.id || displayBuildings[0]?.id;
                                const matching = displaySpaces.filter((s) => {
                                  if (curBId && s.buildingId !== curBId) return false;
                                  const sFlNum = extractFloorNumberFromSpace(s);
                                  return nextFloors.some((nf) => Number(nf) === sFlNum);
                                });
                                setSelectedTenantSuites(matching.map((s) => s.id));
                              }}
                              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                                isChecked
                                  ? "bg-teal-700 text-white shadow-2xs"
                                  : "bg-white text-slate-700 hover:bg-slate-100 border border-slate-200"
                              }`}
                            >
                              <div
                                className={`w-3.5 h-3.5 rounded flex items-center justify-center text-[9px] font-bold ${
                                  isChecked ? "bg-white text-teal-800" : "border border-slate-300"
                                }`}
                              >
                                {isChecked ? "✓" : ""}
                              </div>
                              <span>{flLabel}</span>
                              {flArea > 0 && <span className="text-[10px] font-mono opacity-80">({flArea.toLocaleString("en-IN")} Sq.Ft)</span>}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* 2. Which Suites / Units Selection */}
                  {(selectedTenantFloor || selectedTenantFloors.length > 0) && (
                    <div className="space-y-2 pt-1 animate-in fade-in">
                      <div className="flex items-center justify-between text-xs">
                        <label className="font-bold text-slate-700">
                          {displayBuildings.length > 1 ? "3. Which Suite(s) / Unit(s)" : "2. Which Suite(s) / Unit(s)"} does the tenant occupy
                          {selectedTenantFloor === "all"
                            ? " (Entire Building - All Floors)"
                            : selectedTenantFloor === "multiple"
                            ? " across Selected Floors"
                            : ` on Floor ${selectedTenantFloor}`}? *
                        </label>
                        {floorSpacesForTenant.length > 1 && (
                          <button
                            type="button"
                            onClick={() => {
                              if (selectedTenantSuites.length === floorSpacesForTenant.length) {
                                setSelectedTenantSuites([]);
                              } else {
                                setSelectedTenantSuites(floorSpacesForTenant.map((s) => s.id));
                              }
                            }}
                            className="text-[11px] font-bold text-teal-700 hover:text-teal-900 underline cursor-pointer"
                          >
                            {selectedTenantSuites.length === floorSpacesForTenant.length
                              ? "Deselect All"
                              : selectedTenantFloor === "all"
                              ? "Select Entire Building (All Units)"
                              : selectedTenantFloor === "multiple"
                              ? "Select All Units (Selected Floors)"
                              : "Select Entire Floor (All Units)"}
                          </button>
                        )}
                      </div>

                      {floorSpacesForTenant.length > 0 ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-0.5">
                          {floorSpacesForTenant.map((sp) => {
                            const isSelected = selectedTenantSuites.includes(sp.id);
                            return (
                              <button
                                key={sp.id}
                                type="button"
                                onClick={() => {
                                  setSelectedTenantSuites((prev) =>
                                    isSelected ? prev.filter((id) => id !== sp.id) : [...prev, sp.id]
                                  );
                                }}
                                className={`p-2.5 rounded-xl border text-left transition flex items-center justify-between gap-2 cursor-pointer ${
                                  isSelected
                                    ? "bg-teal-700 text-white border-teal-800 shadow-2xs font-bold"
                                    : "bg-white text-slate-700 border-slate-200 hover:border-teal-300"
                                }`}
                              >
                                <div className="flex items-center gap-2 truncate">
                                  <div
                                    className={`w-4 h-4 rounded-md flex items-center justify-center shrink-0 text-[10px] font-bold ${
                                      isSelected
                                        ? "bg-white text-teal-800"
                                        : "border border-slate-300 bg-slate-50 text-transparent"
                                    }`}
                                  >
                                    ✓
                                  </div>
                                  <div className="truncate">
                                    <div className="flex items-center gap-1.5 truncate">
                                      <span className="block truncate text-xs">{sp.name}</span>
                                      {sp.floorName && (
                                        <span
                                          className={`text-[9px] px-1.5 py-0.2 rounded font-bold shrink-0 ${
                                            isSelected ? "bg-white/20 text-white" : "bg-teal-50 text-teal-800 border border-teal-200"
                                          }`}
                                        >
                                          {sp.floorName}
                                        </span>
                                      )}
                                    </div>
                                    <span
                                      className={`text-[10px] block font-normal ${
                                        isSelected ? "text-teal-100" : "text-slate-400"
                                      }`}
                                    >
                                      {sp.unitType || "Office"} • {sp.occupancyStatus === "occupied" ? "Currently Occupied" : "Vacant"}
                                    </span>
                                  </div>
                                </div>
                                <span
                                  className={`text-xs shrink-0 font-mono font-bold ${
                                    isSelected ? "text-white" : "text-slate-700"
                                  }`}
                                >
                                  {sp.area > 0 ? `${sp.area.toLocaleString("en-IN")} Sq.Ft` : "Whole Floor"}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="p-3 bg-white/90 rounded-xl border border-dashed border-slate-300 text-xs text-slate-500">
                          {selectedTenantFloor === "all"
                            ? "All floors in the building will be assigned to this tenant."
                            : `No individual units subdivided on Floor ${selectedTenantFloor} yet. The tenant will be assigned to Floor ${selectedTenantFloor} (Full Floor).`}
                        </div>
                      )}

                      {/* Total Demised Area Calculation Banner */}
                      <div className="p-2.5 bg-white rounded-xl border border-teal-200 flex items-center justify-between text-xs shadow-2xs">
                        <span className="font-bold text-slate-700">
                          Total Demised Area for this Tenant:
                        </span>
                        <span className="font-black text-[#0F8B7D] font-mono text-sm">
                          {totalTenantSelectedArea > 0
                            ? `${totalTenantSelectedArea.toLocaleString("en-IN")} Sq.Ft`
                            : selectedTenantFloor === "all"
                            ? `${(Number(propForm.areaSqft) || Number(activePropertyObj?.area) || displaySpaces.reduce((acc, s) => acc + (s.area || 0), 0)).toLocaleString("en-IN")} Sq.Ft (Entire Building)`
                            : (floorBreakdown.find((f) => String(f.floorNumber) === selectedTenantFloor)?.areaSqft
                              ? `${Number(floorBreakdown.find((f) => String(f.floorNumber) === selectedTenantFloor)?.areaSqft).toLocaleString("en-IN")} Sq.Ft`
                              : "Whole Floor")}
                        </span>
                      </div>
                    </div>
                  )}
                    </>
                  )}
                </div>
              </div>

              {/* Inline Step Error Alert (RR-04) */}
              {stepError?.tab === "tenant" && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
                  <AlertCircle size={15} className="shrink-0 text-rose-600" />
                  <span>{stepError.text}</span>
                </div>
              )}

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setActiveTab("contract")}
                  className="text-xs font-bold text-slate-500 hover:text-slate-800 underline cursor-pointer"
                >
                  Skip to Lease Contract →
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="px-5 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7367] text-white text-xs font-black uppercase tracking-wider transition shadow-sm flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {loading ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : tenantOnboardingMode === "existing" ? (
                    <CheckCircle2 size={13} />
                  ) : (
                    <Plus size={13} />
                  )}
                  <span>
                    {tenantOnboardingMode === "existing"
                      ? "Save Tenant & Continue to Lease Contract (Step 3) →"
                      : "Save Tenant & Continue to Lease Contract (Step 3) →"}
                  </span>
                </button>
              </div>
            </form>
          )}

          {/* ════════════════ TAB 4: LEASE CONTRACT (COMPULSORY LINKING) ════════════════ */}
          {activeTab === "contract" && (
            <form onSubmit={handleSaveContract} className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-2 border-b border-slate-100 gap-1">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-black text-slate-800 uppercase tracking-wider">
                      {shouldSkipSpaceStep
                        ? "Step 3: Commercial Lease Contract"
                        : "Step 4: Commercial Lease Contract"}
                    </span>
                    <span className="text-[10px] font-black text-rose-700 bg-rose-50 px-2 py-0.5 rounded border border-rose-200 uppercase tracking-wider">
                      Compulsory to Activate on Rent Roll *
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Save the lease contract terms (start date, end date, and monthly rent) to link this tenant to the space and replace &quot;(Vacant Space)&quot; on the Rent Roll table.
                  </p>
                </div>
              </div>

              {/* Tenant Portal Invite Link Banner (Subscription Gated) */}
              {latestTenantInvite && (
                <div className="p-3.5 rounded-2xl bg-gradient-to-r from-teal-50 to-emerald-50 border border-teal-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs animate-in fade-in">
                  <div className="flex items-start gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-[#0F8B7D] text-white flex items-center justify-center shrink-0 mt-0.5">
                      <User size={16} />
                    </div>
                    <div>
                      <div className="font-bold text-teal-950 flex items-center gap-1.5">
                        <span>Tenant Enrolled: {latestTenantInvite.name}</span>
                        <span className="text-[10px] font-bold text-teal-700 bg-white/90 px-1.5 py-0.5 rounded border border-teal-200">
                          {latestTenantInvite.email}
                        </span>
                      </div>
                      <p className="text-[11px] text-teal-800 mt-0.5">
                        Verified tenant invitation link generated for institutional tenant portal (<span className="font-mono font-bold">/portal</span>).
                      </p>
                    </div>
                  </div>

                  {isOwnerSubscribed ? (
                    <div className="flex items-center gap-2 flex-wrap shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(latestTenantInvite.link);
                          setCopiedInvite(true);
                          showToast("✓ Tenant Portal invitation link copied to clipboard!");
                          setTimeout(() => setCopiedInvite(false), 2500);
                        }}
                        className="px-3 py-1.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7367] text-white font-bold text-xs shadow-xs flex items-center gap-1.5 shrink-0 cursor-pointer transition"
                      >
                        {copiedInvite ? <Check size={13} /> : <Copy size={13} />}
                        <span>{copiedInvite ? "Copied!" : "Copy Link"}</span>
                      </button>
                      <a
                        href={(() => {
                          const cleanPhone = formatPhoneForWhatsApp(latestTenantInvite.phone);
                          const msg = `Hi ${latestTenantInvite.name}, here is your corporate tenant portal invitation link: ${latestTenantInvite.link}`;
                          return `https://api.whatsapp.com/send?${cleanPhone ? `phone=${cleanPhone}&` : ""}text=${encodeURIComponent(msg)}`;
                        })()}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-xs flex items-center gap-1.5 shrink-0 cursor-pointer transition"
                      >
                        <MessageCircle size={13} />
                        <span>WhatsApp</span>
                      </a>
                      <a
                        href={`mailto:${latestTenantInvite.email}?subject=${encodeURIComponent(
                          "Corporate Tenant Portal Access - OfficeX"
                        )}&body=${encodeURIComponent(
                          `Hi ${latestTenantInvite.name},\n\nPlease access your tenant portal using the secure link below:\n\n${latestTenantInvite.link}\n\nBest regards,\nOfficeX Commercial Asset Management`
                        )}`}
                        className="px-2.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-xs flex items-center gap-1.5 shrink-0 cursor-pointer transition"
                      >
                        <Mail size={13} />
                        <span>Email</span>
                      </a>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2.5 p-2 rounded-xl bg-slate-900 text-white shadow-xs shrink-0 border border-slate-700">
                      <div className="flex items-center gap-1.5 text-amber-300 font-bold text-xs">
                        <Lock size={13} />
                        <span>Pro Subscription Required</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSubscriptionGateReason("Share Corporate Tenant Portal Link");
                          setSubscriptionGateModalOpen(true);
                        }}
                        className="px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs transition cursor-pointer shadow-xs"
                      >
                        Subscribe to Copy &amp; Share
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* ──── LINKED LEASE AGREEMENT BANNER (IF UPLOADED IN PREVIOUS STEP) ──── */}
              {(uploadedTenantFileList.length > 0 || parsedTenantDocMeta || parsedAgreementMeta) && (
                <div className="p-3.5 rounded-2xl bg-teal-50 border border-teal-200 text-xs text-teal-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-in fade-in">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-white text-[#0F8B7D] border border-teal-200 flex items-center justify-center shrink-0">
                      <FileCheck2 size={16} />
                    </div>
                    <div>
                      <span className="font-bold block text-slate-900">
                        Terms Loaded from Lease Agreement ({parsedTenantDocMeta?.fileName || uploadedTenantFileList[0]?.name})
                      </span>
                      <span className="text-[11px] text-teal-800">
                        Tenant and contract details are unified. Review and verify financial rates, demised area, and dates below.
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[10px] font-black uppercase tracking-wider bg-white px-2.5 py-1 rounded-full border border-teal-300 text-teal-900">
                      Agreement Linked ✓
                    </span>
                    <button
                      type="button"
                      onClick={handleClearAllAgreements}
                      className="p-1.5 text-slate-500 hover:text-rose-600 hover:bg-rose-50 rounded-xl border border-teal-200 transition cursor-pointer shadow-2xs"
                      title="Remove agreement and clear fetched data"
                    >
                      <X size={15} />
                    </button>
                  </div>
                </div>
              )}

              {/* ──── SECTION 1: COMPACT PREMISES & TENANT SUMMARY (DECLUTTERED) ──── */}
              {(() => {
                const selectedSp = displaySpaces.find((s) => s.id === contractForm.spaceId);
                const selectedBldg =
                  displayBuildings.find((b) => b.id === (selectedSp?.buildingId || contractForm.buildingId)) ||
                  displayBuildings[0];
                const selectedOcc = tenantsList.find((t) => t.id === contractForm.occupantId);
                const isExplicitEntire =
                  selectedContractFloor === "all" ||
                  (!selectedSp && selectedContractFloor === "" && propForm.leasingModel === "single_tenant");
                const floorSummary = isExplicitEntire
                  ? "Entire Building (All Floors)"
                  : selectedSp?.floorName
                  ? selectedSp.floorName
                  : selectedContractFloor && selectedContractFloor !== "multiple"
                  ? selectedContractFloor === "0"
                    ? "Ground Floor"
                    : formatFloorName(Number(selectedContractFloor))
                  : "Assigned Premises";
                const headerArea =
                  selectedTenantSuites.length > 1
                    ? totalTenantSelectedArea || Number(contractForm.areaSqft || 0)
                    : Number(selectedSp?.area || contractForm.areaSqft || propForm.areaSqft || 0);
                const canCollapseSummary = Boolean(activePropertyObj && selectedOcc && (selectedSp || selectedTenantSuites.length > 0));

                if (canCollapseSummary && !showPremisesEditor) {
                  return (
                    <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
                      <div className="space-y-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[10px] font-black uppercase tracking-wider text-teal-800 bg-teal-50 px-2 py-0.5 rounded border border-teal-200">
                            Demised Lease Context
                          </span>
                          <span className="font-bold text-slate-900">
                            {activePropertyObj?.name || propForm.propertyName}
                          </span>
                          {selectedBldg && (
                            <span className="text-slate-500">• {selectedBldg.name}</span>
                          )}
                          <span className="text-slate-500">• {floorSummary}</span>
                        </div>
                        <div className="flex items-center gap-2 flex-wrap text-slate-700">
                          <span>
                            <strong>Unit:</strong>{" "}
                            {selectedTenantSuites.length > 1
                              ? `${selectedTenantSuites.length} Suites Selected`
                              : selectedSp?.name || "Entire Premises"}{" "}
                            <span className="font-mono text-teal-700 font-bold">
                              ({headerArea.toLocaleString("en-IN")} Sq.Ft)
                            </span>
                          </span>
                          <span className="text-slate-300">|</span>
                          <span>
                            <strong>Tenant:</strong> {selectedOcc?.name}
                            {selectedOcc?.company && selectedOcc.company !== selectedOcc.name ? ` (${selectedOcc.company})` : ""}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowPremisesEditor(true)}
                        className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-bold text-[11px] transition cursor-pointer shrink-0 self-start sm:self-center"
                      >
                        Change Premises / Tenant
                      </button>
                    </div>
                  );
                }

                return (
              <div className="space-y-3.5">
                {canCollapseSummary && (
                  <div className="flex items-center justify-between px-1">
                    <span className="text-[11px] font-bold text-teal-800">Editing Premises &amp; Tenant Selection</span>
                    <button
                      type="button"
                      onClick={() => setShowPremisesEditor(false)}
                      className="text-[11px] font-bold text-[#0F8B7D] hover:underline cursor-pointer"
                    >
                      ✓ Collapse Summary
                    </button>
                  </div>
                )}
                {/* ──── CONTRACT DIRECTION: TENANT SUB-LEASE vs MASTER HEAD-LEASE (RR-40) ──── */}
              <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-bold text-slate-900 block">Lease Side / Cashflow Direction</span>
                  <span className="text-[10px] text-slate-500">
                    Record tenant receivables or a Managed Office / Co-Working Master Head-Lease payable to landlord.
                  </span>
                </div>
                <div className="flex items-center gap-1 bg-white p-1 rounded-xl border border-slate-200 shrink-0">
                  <button
                    type="button"
                    onClick={() => setContractForm((prev) => ({ ...prev, contractDirection: "receivable" }))}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                      contractForm.contractDirection !== "payable"
                        ? "bg-[#0F8B7D] text-white shadow-2xs"
                        : "text-slate-600 hover:bg-slate-100"
                    }`}
                  >
                    Tenant Lease (Receivable)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setContractForm((prev) => ({
                        ...prev,
                        contractDirection: "payable",
                        billingModel: prev.billingModel === "Area-based" || prev.billingModel === "Fixed" ? prev.billingModel : "Fixed",
                      }))
                    }
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                      contractForm.contractDirection === "payable"
                        ? "bg-indigo-700 text-white shadow-2xs"
                        : "text-slate-600 hover:bg-slate-100"
                    }`}
                  >
                    Master Head-Lease (Payable)
                  </button>
                </div>
              </div>

              {/* Tier 1: Property, Building & Floor Location */}
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3 text-xs">
                  <div className="flex items-center justify-between border-b border-slate-200/70 pb-2">
                    <div className="flex items-center gap-1.5 font-bold text-slate-800">
                      <Building2 size={14} className="text-teal-700" />
                      <span>Property Location &amp; Floor Filter</span>
                    </div>
                    <span className="text-[10px] text-teal-700 font-bold bg-teal-50 px-2 py-0.5 rounded-md border border-teal-200">
                      Asset Demised Hierarchy
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {/* 1. Commercial Property (Interactive in standalone / contract switching) */}
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">
                        Commercial Property <span className="text-rose-500">*</span>
                      </label>
                      {propertiesList.length > 0 ? (
                        <select
                          value={propForm.existingPropId || contractForm.propertyId || ""}
                          onChange={(e) => handleSelectWizardProperty(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-bold text-slate-900 text-xs focus:border-[#0F8B7D] outline-none cursor-pointer shadow-2xs"
                        >
                          <option value="">-- Select Commercial Property --</option>
                          {propertiesList.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} {(p.area || 0) > 0 ? `(${(p.area || 0).toLocaleString("en-IN")} Sq.Ft)` : ""}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <div className="px-3 py-2 rounded-xl border border-slate-200 bg-white font-bold text-slate-900 truncate shadow-2xs flex items-center justify-between">
                          <span className="truncate">{activePropertyObj?.name || propForm.propertyName || "Commercial Property"}</span>
                          {(activePropertyObj?.area || propForm.areaSqft) && (
                            <span className="text-[10px] text-slate-500 font-mono shrink-0 ml-1">
                              {Number(activePropertyObj?.area || propForm.areaSqft || 0).toLocaleString("en-IN")} Sq.Ft
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* 2. Building / Tower */}
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">
                        Building / Tower <span className="text-rose-500">*</span>
                      </label>
                      <select
                        value={contractForm.buildingId}
                        onChange={(e) => {
                          const newBldgId = e.target.value;
                          setContractForm({ ...contractForm, buildingId: newBldgId });
                          setSelectedContractFloor("");
                        }}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold text-slate-800 focus:border-[#0F8B7D] outline-none cursor-pointer shadow-2xs"
                      >
                        {displayBuildings.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name} ({b.floors || 1}F • {Number(b.totalAreaSqft || propForm.areaSqft || 0).toLocaleString("en-IN")} Sq.Ft)
                          </option>
                        ))}
                        {displayBuildings.length === 0 && <option value="">No buildings created</option>}
                      </select>
                    </div>

                    {/* 3. Floor Filter */}
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="font-bold text-slate-700">Demised Floor Level <span className="text-rose-500">*</span></label>
                        <span className="text-[10px] text-teal-700 font-bold bg-teal-50 px-1.5 py-0.2 rounded border border-teal-200">
                          Filters Spaces
                        </span>
                      </div>
                      <select
                        value={selectedContractFloor || "all"}
                        onChange={(e) => {
                          const fl = e.target.value;
                          setSelectedContractFloor(fl);
                          if (fl && fl !== "all") {
                            const curBId =
                              displayBuildings.find((b) => b.id === contractForm.buildingId)?.id || displayBuildings[0]?.id;
                            const isG = fl === "0";
                            const match = displaySpaces.find(
                              (s) =>
                                (!curBId || s.buildingId === curBId) &&
                                ((isG && ((s.floorName || "").toLowerCase().includes("ground") || (s.floorName || "").toLowerCase() === "g" || s.name.toLowerCase().includes("ground") || s.name.toLowerCase().includes("bay"))) ||
                                  s.name.toLowerCase().includes(`floor ${fl}`) ||
                                  s.name.toLowerCase().includes(`fl-${fl}`) ||
                                  s.name.toLowerCase().includes(`f${fl}`) ||
                                  s.floorName?.toLowerCase() === `floor ${fl}` ||
                                  s.floorName?.toLowerCase() === `f${fl}` ||
                                  s.floorName === fl ||
                                  s.floorName?.toLowerCase() === formatFloorName(Number(fl)).toLowerCase())
                            );
                            if (match) {
                              handleSpaceSelect(match.id);
                            }
                          }
                        }}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold text-slate-800 focus:border-[#0F8B7D] outline-none cursor-pointer shadow-2xs"
                      >
                        <option value="all">All Floors (Entire Building)</option>
                        {buildingFloorNumbersForContract.map((flNum) => {
                          const curBName = displayBuildings.find((b) => b.id === (contractForm.buildingId || displayBuildings[0]?.id))?.name;
                          const flLabel = flNum === 0 ? "Ground Floor" : formatFloorName(flNum);
                          return (
                            <option key={flNum} value={String(flNum)}>
                              {displayBuildings.length > 1 && curBName ? `${curBName} • ` : ""}{flLabel}
                            </option>
                          );
                        })}
                      </select>
                    </div>
                  </div>
                </div>

                {/* Tier 2: Occupant & Space Unit Binding */}
                <div className="p-3.5 rounded-2xl bg-teal-50/70 border border-teal-200 space-y-3 text-xs">
                  <div className="flex items-center justify-between border-b border-teal-100 pb-2">
                    <div className="flex items-center gap-1.5 font-bold text-teal-950">
                      <User size={14} className="text-[#0F8B7D]" />
                      <span>Tenant &amp; Demised Unit Binding</span>
                    </div>
                    <span className="text-[10px] text-teal-800 font-bold bg-white px-2 py-0.5 rounded-md border border-teal-200">
                      Contract Signatories &amp; Premises
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    {/* 1. Occupant (Tenant) OR Master Landlord for Payable Head Lease (RR-40) */}
                    {contractForm.contractDirection === "payable" ? (
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="font-bold text-indigo-950">
                            Master Landlord / Lessor Legal Name <span className="text-rose-500">*</span>
                          </label>
                          <a
                            href="/operate/head-leases"
                            target="_blank"
                            rel="noreferrer"
                            className="text-[10px] font-bold text-indigo-700 hover:underline"
                          >
                            View Operator Margin →
                          </a>
                        </div>
                        <input
                          type="text"
                          required
                          placeholder="e.g. Horizon Realty REIT Pvt Ltd"
                          value={contractForm.masterLandlordName}
                          onChange={(e) => setContractForm({ ...contractForm, masterLandlordName: e.target.value })}
                          className="w-full px-3 py-2 rounded-xl border border-indigo-300 bg-white font-semibold text-slate-900 focus:border-indigo-600 outline-none shadow-2xs"
                        />
                        <span className="text-[10px] text-indigo-800 mt-1 block">
                          Landlord head-lease payables never block member sub-leases and feed Centre P&amp;L Margin.
                        </span>
                      </div>
                    ) : (
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="font-bold text-slate-700">
                          Occupant / Tenant <span className="text-rose-500">*</span>
                        </label>
                        <div className="flex items-center gap-2">
                          {contractForm.occupantId && (
                            <span className="text-[10px] font-bold text-teal-800 bg-teal-50 px-2 py-0.5 rounded border border-teal-200">
                              Enrolled Context
                            </span>
                          )}
                          {changedFieldKeys.has("occupantName") && (
                            <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-1 py-0.2 rounded border border-amber-300">
                              Updated
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => setActiveTab("tenant")}
                            className="text-[11px] text-[#0F8B7D] hover:underline font-bold flex items-center gap-0.5 cursor-pointer"
                          >
                            <Plus size={12} /> Add New
                          </button>
                        </div>
                      </div>
                      <select
                        value={contractForm.occupantId}
                        onChange={(e) => {
                          clearFieldHighlight("occupantName");
                          setContractForm({ ...contractForm, occupantId: e.target.value });
                        }}
                        onClick={() => clearFieldHighlight("occupantName")}
                        onFocus={() => clearFieldHighlight("occupantName")}
                        className={getHighlightClass(
                          "occupantName",
                          "w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold text-slate-900 focus:border-[#0F8B7D] outline-none cursor-pointer shadow-2xs"
                        )}
                      >
                        {(() => {
                          // Sort enrolled tenant to the very top so the user always sees their active tenant
                          const sortedTenants = [...tenantsList].sort((a, b) => {
                            if (a.id === contractForm.occupantId) return -1;
                            if (b.id === contractForm.occupantId) return 1;
                            return 0;
                          });
                          return sortedTenants.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.id === contractForm.occupantId ? "⭐ [Active Enrolled Tenant] " : ""}{t.name} {t.company && t.company !== t.name ? `(${t.company})` : ""}
                            </option>
                          ));
                        })()}
                        {tenantsList.length === 0 && <option value="">No occupants registered yet</option>}
                      </select>
                    </div>
                    )}

                    {/* 2. Space / Unit */}
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="font-bold text-slate-700">
                          Demised Space / Unit <span className="text-rose-500">*</span>
                        </label>
                        {selectedTenantSuites.length > 1 ? (
                          <span className="text-[10px] text-teal-800 font-bold bg-teal-100/70 px-1.5 py-0.2 rounded border border-teal-300">
                            {selectedTenantSuites.length} Spaces Selected
                          </span>
                        ) : selectedContractFloor && selectedContractFloor !== "all" && selectedContractFloor !== "multiple" ? (
                          <span className="text-[10px] text-teal-700 font-semibold">
                            Floor {selectedContractFloor === "0" ? "Ground" : selectedContractFloor}
                          </span>
                        ) : null}
                      </div>

                      {selectedTenantSuites.length > 1 && (
                        <div className="mb-1.5 p-2 rounded-lg bg-teal-100/60 border border-teal-200 text-[11px] text-teal-950 flex items-center justify-between">
                          <span className="truncate">🏢 <strong>Leasing {selectedTenantSuites.length} Spaces:</strong> {displaySpaces.filter(s => selectedTenantSuites.includes(s.id)).map(s => s.name).join(", ")}</span>
                          <span className="font-mono font-bold text-teal-800 shrink-0 ml-1">
                            {displaySpaces.filter(s => selectedTenantSuites.includes(s.id)).reduce((a, s) => a + (s.area || 0), 0).toLocaleString("en-IN")} Sq.Ft
                          </span>
                        </div>
                      )}
                      {(() => {
                        const curBldgId =
                          displayBuildings.find((b) => b.id === contractForm.buildingId)?.id || displayBuildings[0]?.id;
                        const buildingScopedSpaces = displaySpaces.filter(
                          (s) => !curBldgId || s.buildingId === curBldgId
                        );
                        const filteredSpaces = buildingScopedSpaces.filter((s) => {
                          if (!selectedContractFloor || selectedContractFloor === "all" || selectedContractFloor === "multiple") return true;
                          const flStr = (s.floorName || "").toLowerCase().trim();
                          const nameStr = s.name.toLowerCase().trim();
                          const targetFl = selectedContractFloor.toLowerCase().trim();
                          if (targetFl === "0") {
                            return (
                              flStr === "0" ||
                              flStr.includes("ground") ||
                              flStr === "g" ||
                              nameStr.includes("ground") ||
                              nameStr.includes("bay") ||
                              nameStr.includes("shed")
                            );
                          }
                          return (
                            flStr === `floor ${targetFl}` ||
                            flStr === `f${targetFl}` ||
                            flStr === targetFl ||
                            nameStr.includes(`floor ${targetFl}`) ||
                            nameStr.includes(`f${targetFl}`)
                          );
                        });
                        const displayList = filteredSpaces.length > 0 ? filteredSpaces : buildingScopedSpaces;
                        return (
                          <>
                            <select
                              value={contractForm.spaceId}
                              onChange={(e) => handleSpaceSelect(e.target.value)}
                              className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold text-slate-900 focus:border-[#0F8B7D] outline-none cursor-pointer shadow-2xs"
                            >
                              {displayList.map((s) => {
                                const sBldg = buildingsList.find((b) => b.id === s.buildingId);
                                const isOcc = s.occupancyStatus === "occupied";
                                return (
                                  <option key={s.id} value={s.id} className={isOcc ? "text-amber-700 bg-amber-50/50" : ""}>
                                    {displayBuildings.length > 1 && sBldg ? `[${sBldg.name}] ` : ""}{s.name} ({s.area > 0 ? `${s.area.toLocaleString("en-IN")} Sq.Ft` : "Standard Area"}) • {isOcc ? "⚠️ Occupied" : "Vacant"}
                                  </option>
                                );
                              })}
                              {displayList.length === 0 && <option value="">No spaces created</option>}
                            </select>
                            {(() => {
                              const curSelected = displayList.find((s) => s.id === contractForm.spaceId);
                              if (curSelected && curSelected.occupancyStatus === "occupied") {
                                if (contractForm.billingModel === "Seat-based" && (curSelected.workstationsCount || 0) > 0) {
                                  return (
                                    <div className="mt-2 p-2.5 rounded-xl bg-teal-50 border border-teal-300 text-teal-900 text-xs flex items-center gap-2 animate-in fade-in">
                                      <CheckCircle2 size={15} className="text-teal-600 shrink-0" />
                                      <span>
                                        <strong>Shared Workstation Pool ({curSelected.workstationsCount} Desks):</strong> Multi-member seat leases are permitted on <strong>{curSelected.name}</strong> up to desk capacity.
                                      </span>
                                    </div>
                                  );
                                }
                                return (
                                  <div className="mt-2 p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs flex items-center gap-2 animate-in fade-in">
                                    <AlertTriangle size={15} className="text-amber-600 shrink-0" />
                                    <span>
                                      <strong>Occupancy Warning:</strong> Space <strong>{curSelected.name}</strong> is currently marked as <strong>Occupied</strong>. Creating an overlapping lease will conflict with existing occupancy.
                                    </span>
                                  </div>
                                );
                              }
                              return null;
                            })()}
                          </>
                        );
                      })()}
                    </div>
                  </div>

                  {/* Single level warehouse facility notice */}
                  {isSingleLevelAssetType(propForm.propertyType) && (
                    <div className="p-2.5 rounded-xl bg-white border border-teal-200 flex items-center justify-between text-[11px] text-teal-900">
                      <span className="font-medium">
                        🏢 <strong>Single-Level / Warehouse Asset:</strong> Demised premises automatically points to Ground Facility Bay ({Number(propForm.areaSqft || 0).toLocaleString("en-IN")} Sq.Ft capacity).
                      </span>
                      <span className="font-bold text-teal-700 bg-teal-50 px-2 py-0.5 rounded border border-teal-200 shrink-0 ml-2">
                        Full Facility
                      </span>
                    </div>
                  )}
                </div>
              </div>
                );
              })()}

              {/* ──── SECTION 2: RENT CALCULATION BASIS & BILLING MODEL ──── */}
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3 text-xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200/70 pb-2">
                  <div className="flex items-center gap-1.5">
                    <Calculator size={15} className="text-teal-700" />
                    <span className="font-bold text-slate-800">Rent Calculation Model &amp; Pricing Basis</span>
                  </div>
                  <span className="text-[10px] text-slate-500 font-medium">
                    Select how base rent is calculated for invoices
                  </span>
                </div>

                {/* Model Tabs / Radio Pills */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {(
                    [
                      { id: "Area-based", label: "Per Sq.Ft (Area)", desc: "₹/sqft/mo" },
                      { id: "Seat-based", label: "Per Seat (Desk)", desc: "₹/seat/mo" },
                      { id: "Fixed", label: "Fixed Lump-sum", desc: "Flat monthly" },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        const newModel = m.id;
                        setContractForm((prev) => {
                          let nextRent = prev.monthlyRent;
                          if (newModel === "Area-based" && prev.ratePerSqft && prev.areaSqft) {
                            nextRent = String(Math.round(Number(prev.ratePerSqft) * Number(prev.areaSqft)));
                          } else if (newModel === "Seat-based" && prev.ratePerSeat && prev.seatCount) {
                            nextRent = String(Math.round(Number(prev.ratePerSeat) * Number(prev.seatCount)));
                          }
                          return {
                            ...prev,
                            billingModel: newModel,
                            monthlyRent: nextRent,
                            ratePerSqft: newModel === "Fixed" ? "" : prev.ratePerSqft,
                          };
                        });
                      }}
                      className={`p-2.5 rounded-xl text-left border transition cursor-pointer ${
                        contractForm.billingModel === m.id
                          ? "bg-white border-teal-600 shadow-xs ring-1 ring-teal-500"
                          : "bg-white/60 border-slate-200 hover:bg-white text-slate-600"
                      }`}
                    >
                      <div className="font-bold text-slate-900 text-xs">{m.label}</div>
                      <div className="text-[10px] text-slate-500">{m.desc}</div>
                    </button>
                  ))}
                </div>

                {/* Dynamic Inputs Based on Selected Model */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                  {contractForm.billingModel === "Area-based" ? (
                    <>
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="font-bold text-slate-700">
                            Rate PSF (₹/sqft/mo) <span className="text-rose-500">*</span>
                          </label>
                          {changedFieldKeys.has("ratePerSqft") && (
                            <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-1 py-0.2 rounded border border-amber-300">
                              Updated
                            </span>
                          )}
                        </div>
                        <input
                          type="number"
                          step="0.5"
                          placeholder="e.g. 80"
                          value={contractForm.ratePerSqft}
                          onClick={() => clearFieldHighlight("ratePerSqft")}
                          onFocus={() => clearFieldHighlight("ratePerSqft")}
                          onChange={(e) => {
                            clearFieldHighlight("ratePerSqft");
                            const rate = e.target.value;
                            const area = Number(contractForm.areaSqft) || 0;
                            const calcRent = rate && area ? String(roundInr(Number(rate) * area)) : contractForm.monthlyRent;
                            setContractForm({
                              ...contractForm,
                              ratePerSqft: rate,
                              monthlyRent: calcRent,
                            });
                          }}
                          className={getHighlightClass(
                            "ratePerSqft",
                            "w-full px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold focus:border-[#0F8B7D] outline-none"
                          )}
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="font-bold text-slate-700">
                            Chargeable Area (Sq.Ft) <span className="text-rose-500">*</span>
                          </label>
                          {(totalTenantSelectedArea > 0 || Number(propForm.areaSqft) > 0) && (
                            <span className="text-[10px] font-bold text-teal-700 bg-teal-50 px-1.5 py-0.2 rounded border border-teal-200">
                              Cap: {(totalTenantSelectedArea || Number(propForm.areaSqft)).toLocaleString("en-IN")} Sq.Ft
                            </span>
                          )}
                          {changedFieldKeys.has("areaSqft") && (
                            <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-1 py-0.2 rounded border border-amber-300">
                              Updated
                            </span>
                          )}
                        </div>
                        <input
                          type="number"
                          placeholder="e.g. 5000"
                          max={totalTenantSelectedArea || Number(propForm.areaSqft) || undefined}
                          value={contractForm.areaSqft}
                          onClick={() => clearFieldHighlight("areaSqft")}
                          onFocus={() => clearFieldHighlight("areaSqft")}
                          onChange={(e) => {
                            clearFieldHighlight("areaSqft");
                            const area = e.target.value;
                            const maxArea = totalTenantSelectedArea || Number(propForm.areaSqft) || 0;
                            if (maxArea > 0 && Number(area) > maxArea) {
                              showToast(`Area cannot exceed leasable cap of ${maxArea.toLocaleString("en-IN")} Sq.Ft`, "error");
                              return;
                            }
                            const rate = Number(contractForm.ratePerSqft) || 0;
                            const calcRent = rate && area ? String(roundInr(rate * Number(area))) : contractForm.monthlyRent;
                            setContractForm({
                              ...contractForm,
                              areaSqft: area,
                              monthlyRent: calcRent,
                            });
                          }}
                          className={getHighlightClass(
                            "areaSqft",
                            "w-full px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold focus:border-[#0F8B7D] outline-none"
                          )}
                        />
                      </div>
                    </>
                  ) : contractForm.billingModel === "Seat-based" ? (
                    <>
                      <div>
                        <label className="font-bold text-slate-700 block mb-1">
                          Rate per Seat (₹ / seat / month) <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="number"
                          placeholder="e.g. 12000"
                          value={contractForm.ratePerSeat}
                          onChange={(e) => {
                            const rate = e.target.value;
                            const seats = Number(contractForm.seatCount) || 0;
                            const calcRent = rate && seats ? String(Math.round(Number(rate) * seats)) : contractForm.monthlyRent;
                            setContractForm({
                              ...contractForm,
                              ratePerSeat: rate,
                              monthlyRent: calcRent,
                            });
                          }}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold focus:border-[#0F8B7D] outline-none"
                        />
                      </div>

                      <div>
                        <label className="font-bold text-slate-700 block mb-1">
                          Allocated Seats / Desks <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="number"
                          placeholder="e.g. 50"
                          value={contractForm.seatCount}
                          onChange={(e) => {
                            const seats = e.target.value;
                            const rate = Number(contractForm.ratePerSeat) || 0;
                            const calcRent = seats && rate ? String(Math.round(Number(seats) * rate)) : contractForm.monthlyRent;
                            setContractForm({
                              ...contractForm,
                              seatCount: seats,
                              monthlyRent: calcRent,
                            });
                          }}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold focus:border-[#0F8B7D] outline-none"
                        />
                      </div>
                    </>
                  ) : (
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">
                        Chargeable Area (Sq.Ft)
                      </label>
                      <input
                        type="number"
                        placeholder="e.g. 5000"
                        value={contractForm.areaSqft}
                        onClick={() => clearFieldHighlight("areaSqft")}
                        onFocus={() => clearFieldHighlight("areaSqft")}
                        onChange={(e) => {
                          clearFieldHighlight("areaSqft");
                          setContractForm({ ...contractForm, areaSqft: e.target.value });
                        }}
                        className={getHighlightClass(
                          "areaSqft",
                          "w-full px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold focus:border-[#0F8B7D] outline-none"
                        )}
                      />
                    </div>
                  )}

                  {/* Monthly Base Rent (Calculated / Direct) */}
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="font-bold text-slate-700">
                        Monthly Base Rent (₹) <span className="text-rose-500">*</span>
                      </label>
                      {changedFieldKeys.has("monthlyRent") ? (
                        <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-1 py-0.2 rounded border border-amber-300">
                          Updated
                        </span>
                      ) : (
                        contractForm.billingModel === "Area-based" && contractForm.ratePerSqft && contractForm.areaSqft && (
                          <span className="text-[10px] font-bold text-teal-700">Auto-calculated</span>
                        )
                      )}
                    </div>
                    <input
                      type="number"
                      required
                      placeholder="e.g. 400000"
                      value={contractForm.monthlyRent}
                      onClick={() => clearFieldHighlight("monthlyRent")}
                      onFocus={() => clearFieldHighlight("monthlyRent")}
                      onChange={(e) => {
                        clearFieldHighlight("monthlyRent");
                        const val = e.target.value;
                        const area = Number(contractForm.areaSqft) || 0;
                        const seats = Number(contractForm.seatCount) || 0;
                        const newRatePsf = (area > 0 && Number(val) > 0) ? (Number(val) / area).toFixed(2) : contractForm.ratePerSqft;
                        const newRateSeat = (seats > 0 && Number(val) > 0) ? Math.round(Number(val) / seats).toString() : contractForm.ratePerSeat;
                        setContractForm((prev) => ({
                          ...prev,
                          monthlyRent: val,
                          ratePerSqft: prev.billingModel === "Area-based" ? newRatePsf : prev.ratePerSqft,
                          ratePerSeat: prev.billingModel === "Seat-based" ? newRateSeat : prev.ratePerSeat,
                        }));
                      }}
                      className={getHighlightClass(
                        "monthlyRent",
                        "w-full px-3 py-2 rounded-xl border border-teal-500 bg-white font-mono font-black text-slate-900 focus:border-[#0F8B7D] outline-none"
                      )}
                    />
                  </div>
                </div>

                {/* Calculation Formula Badge */}
                {contractForm.billingModel === "Area-based" && contractForm.ratePerSqft && contractForm.areaSqft && (
                  <div className="p-2 rounded-xl bg-teal-50/70 border border-teal-200 text-[11px] font-medium text-teal-900 flex items-center justify-between">
                    <span>
                      Formula: ₹{formatInr(Number(contractForm.ratePerSqft))} / sqft × {Number(contractForm.areaSqft).toLocaleString("en-IN")} sqft =
                    </span>
                    <span className="font-mono font-bold">
                      ₹{formatInr(Number(contractForm.monthlyRent))} / month base rent
                    </span>
                  </div>
                )}
                {contractForm.billingModel === "Seat-based" && contractForm.ratePerSeat && contractForm.seatCount && (
                  <div className="p-2 rounded-xl bg-teal-50/70 border border-teal-200 text-[11px] font-medium text-teal-900 flex items-center justify-between">
                    <span>
                      Formula: ₹{formatInr(Number(contractForm.ratePerSeat))} / seat × {Number(contractForm.seatCount).toLocaleString("en-IN")} seats =
                    </span>
                    <span className="font-mono font-bold">
                      ₹{formatInr(Number(contractForm.monthlyRent))} / month base rent
                    </span>
                  </div>
                )}
              </div>

              {/* ──── SECTION 3: COMMON AREA MAINTENANCE (CAM) & PARKING ──── */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                {/* CAM (Common Area Maintenance) */}
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
                  <div className="flex items-center justify-between border-b border-slate-200/70 pb-1.5">
                    <span className="font-bold text-slate-800">Common Area Maintenance (CAM)</span>
                    <span className="text-[10px] text-slate-500">Operation &amp; Upkeep</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">CAM Billing Basis</label>
                      <select
                        value={contractForm.camType}
                        onChange={(e) => {
                          const type = e.target.value;
                          let nextMonthly = contractForm.camMonthly;
                          if (type === "Included") {
                            nextMonthly = "0";
                          } else if (type === "Per Sq.Ft" && contractForm.camRate && contractForm.areaSqft) {
                            nextMonthly = String(roundInr(Number(contractForm.camRate) * Number(contractForm.areaSqft)));
                          }
                          setContractForm({ ...contractForm, camType: type, camMonthly: nextMonthly });
                        }}
                        className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 font-medium outline-none cursor-pointer"
                      >
                        <option value="Per Sq.Ft">Per Sq.Ft (₹/sqft/mo)</option>
                        <option value="Fixed Monthly">Fixed Monthly Amount</option>
                        <option value="Included">Included in Base Rent</option>
                        <option value="Actuals">Actuals / Reimbursement</option>
                      </select>
                    </div>

                    {/* Requirement 7: When CAM is Included in rent, amount/rate input is hidden */}
                    {contractForm.camType === "Included" ? (
                      <div className="flex items-center justify-center p-2 rounded-xl bg-teal-50 border border-teal-200 text-teal-800 text-[11px] font-semibold">
                        ✓ Included in Base Rent (No separate CAM charge)
                      </div>
                    ) : contractForm.camType === "Per Sq.Ft" ? (
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="font-bold text-slate-700">CAM Rate (₹/sqft)</label>
                          {changedFieldKeys.has("camRate") && (
                            <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-1 py-0.2 rounded border border-amber-300">
                              Updated
                            </span>
                          )}
                        </div>
                        <input
                          type="number"
                          step="0.5"
                          placeholder="e.g. 15"
                          value={contractForm.camRate}
                          onClick={() => clearFieldHighlight("camRate")}
                          onFocus={() => clearFieldHighlight("camRate")}
                          onChange={(e) => {
                            clearFieldHighlight("camRate");
                            const rate = e.target.value;
                            const area = Number(contractForm.areaSqft) || 0;
                            const monthly = rate && area ? String(roundInr(Number(rate) * area)) : "";
                            setContractForm({ ...contractForm, camRate: rate, camMonthly: monthly });
                          }}
                          className={getHighlightClass(
                            "camRate",
                            "w-full px-2.5 py-1.5 rounded-xl border border-slate-300 font-mono font-medium outline-none"
                          )}
                        />
                      </div>
                    ) : (
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="font-bold text-slate-700">CAM Monthly (₹)</label>
                          {changedFieldKeys.has("camRate") && (
                            <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-1 py-0.2 rounded border border-amber-300">
                              Updated
                            </span>
                          )}
                        </div>
                        <input
                          type="number"
                          placeholder="e.g. 75000"
                          value={contractForm.camMonthly}
                          onClick={() => clearFieldHighlight("camRate")}
                          onFocus={() => clearFieldHighlight("camRate")}
                          onChange={(e) => {
                            clearFieldHighlight("camRate");
                            setContractForm({ ...contractForm, camMonthly: e.target.value });
                          }}
                          className={getHighlightClass(
                            "camRate",
                            "w-full px-2.5 py-1.5 rounded-xl border border-slate-300 font-mono font-medium outline-none"
                          )}
                        />
                      </div>
                    )}
                  </div>

                  {contractForm.camType === "Per Sq.Ft" && contractForm.camRate && contractForm.areaSqft && (
                    <div className="text-[11px] text-teal-800 font-medium">
                      CAM Total: ₹{formatInr(roundInr(Number(contractForm.camRate) * Number(contractForm.areaSqft)))} / month
                    </div>
                  )}
                </div>

                {/* Electricity & Utilities Billing Card */}
                <div className="p-3.5 rounded-2xl bg-amber-50/40 border border-amber-200/80 space-y-3">
                  <div className="flex items-center justify-between border-b border-amber-200/60 pb-1.5">
                    <div className="flex items-center gap-1.5 font-bold text-slate-800 text-xs">
                      <Zap size={14} className="text-amber-600" />
                      <span>Electricity &amp; Utilities Billing</span>
                    </div>
                    <span className="text-[10px] text-amber-800 bg-amber-100/70 px-2 py-0.5 rounded font-semibold border border-amber-300/60">
                      Power &amp; HVAC Terms
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div>
                      <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                        Electricity &amp; Utilities Billing Method *
                      </label>
                      <select
                        value={contractForm.electricityBillingType}
                        onChange={(e) =>
                          setContractForm({ ...contractForm, electricityBillingType: e.target.value })
                        }
                        className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white font-medium outline-none focus:border-teal-600 cursor-pointer shadow-2xs"
                      >
                        <option value="sub_metered">⚡ Paid / Sub-Metered (Actuals: Rate per Unit)</option>
                        <option value="free_24_7">🆓 24x7 Free / Included in Lease (₹0)</option>
                        <option value="free_days_fitout">🎁 Free for Selected Days (Fitout Grace Period)</option>
                        <option value="direct_discom">🏢 Direct Discom Meter (Tenant pays Board directly)</option>
                        <option value="fixed_monthly">💵 Fixed Monthly Utility Fee</option>
                      </select>
                    </div>

                    {contractForm.electricityBillingType === "sub_metered" && (
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="text-[10px] font-semibold text-slate-600 block mb-0.5">
                            Grid Tariff (₹/kWh) <span className="text-rose-500">*</span>
                          </label>
                          <input
                            type="number"
                            step="0.1"
                            placeholder="e.g. 11.00"
                            value={contractForm.gridRatePerKwh}
                            onChange={(e) =>
                              setContractForm({ ...contractForm, gridRatePerKwh: e.target.value })
                            }
                            className="w-full px-2 py-1.5 rounded-xl border border-slate-300 font-mono text-xs outline-none focus:border-teal-600 font-bold"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] font-semibold text-slate-600 block mb-0.5">
                            DG Backup (₹/kWh) <span className="text-rose-500">*</span>
                          </label>
                          <input
                            type="number"
                            step="0.1"
                            placeholder="e.g. 22.00"
                            value={contractForm.dgBackupRatePerKwh}
                            onChange={(e) =>
                              setContractForm({ ...contractForm, dgBackupRatePerKwh: e.target.value })
                            }
                            className="w-full px-2 py-1.5 rounded-xl border border-slate-300 font-mono text-xs outline-none focus:border-teal-600 font-bold"
                          />
                        </div>
                      </div>
                    )}

                    {contractForm.electricityBillingType === "free_24_7" && (
                      <div className="flex items-center text-[11px] text-teal-900 bg-teal-50 p-2.5 rounded-xl border border-teal-200">
                        ⚡ <strong>24x7 Free Electricity:</strong> Utilities are completely inclusive (₹0 extra charge) for the tenant around the clock.
                      </div>
                    )}

                    {contractForm.electricityBillingType === "free_days_fitout" && (
                      <div>
                        <label className="text-[10px] font-semibold text-slate-600 block mb-0.5">
                          Free Utility Grace Duration (Days) <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="number"
                          min="1"
                          placeholder="e.g. 45 or 60 (Days)"
                          value={contractForm.freeUtilityDays || contractForm.fitoutDays}
                          onChange={(e) =>
                            setContractForm({ ...contractForm, freeUtilityDays: e.target.value })
                          }
                          className="w-full px-2.5 py-1.5 rounded-xl border border-teal-300 font-mono text-xs outline-none focus:border-teal-600 font-bold"
                        />
                        <span className="text-[10px] text-teal-700 block mt-0.5">
                          🎁 Utilities free for first {contractForm.freeUtilityDays || contractForm.fitoutDays || "N"} days. Standard sub-metered billing begins automatically afterwards.
                        </span>
                      </div>
                    )}

                    {contractForm.electricityBillingType === "fixed_monthly" && (
                      <div>
                        <label className="text-[10px] font-semibold text-slate-600 block mb-0.5">
                          Fixed Monthly Utility (₹)
                        </label>
                        <input
                          type="number"
                          placeholder="e.g. 15000"
                          value={contractForm.fixedMonthlyUtility}
                          onChange={(e) =>
                            setContractForm({ ...contractForm, fixedMonthlyUtility: e.target.value })
                          }
                          className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 font-mono text-xs outline-none focus:border-teal-600"
                        />
                      </div>
                    )}

                    {contractForm.electricityBillingType === "direct_discom" && (
                      <div className="flex items-center text-[11px] text-slate-600 bg-white/80 p-2 rounded-xl border border-slate-200">
                        Tenant has independent Discom connection / consumer account number. Billed directly by utility provider.
                      </div>
                    )}
                  </div>

                  {/* HVAC Operating Hours & Overtime Rate (Point 10) */}
                  <div className="pt-2.5 border-t border-amber-200/60 flex flex-col sm:flex-row flex-wrap items-start sm:items-center gap-4 text-xs">
                    <div className="shrink-0">
                      <label className="text-[10px] font-semibold text-slate-600 block mb-1">
                        Standard HVAC Operating Window
                      </label>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="time"
                          value={contractForm.hvacStartTime || "08:00"}
                          onChange={(e) =>
                            setContractForm({ ...contractForm, hvacStartTime: e.target.value })
                          }
                          className="w-28 px-2 py-1.5 rounded-lg border border-slate-300 text-xs outline-none bg-white font-mono"
                        />
                        <span className="text-slate-400 font-bold text-xs">to</span>
                        <input
                          type="time"
                          value={contractForm.hvacEndTime || "20:00"}
                          onChange={(e) =>
                            setContractForm({ ...contractForm, hvacEndTime: e.target.value })
                          }
                          className="w-28 px-2 py-1.5 rounded-lg border border-slate-300 text-xs outline-none bg-white font-mono"
                        />
                      </div>
                    </div>
                    <div className="pt-2 sm:pt-4">
                      <label className="flex items-center gap-2 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={contractForm.hasOvertimeHvac || Number(contractForm.overtimeHvacRatePerHour) > 0}
                          onChange={(e) =>
                            setContractForm({
                              ...contractForm,
                              hasOvertimeHvac: e.target.checked,
                              overtimeHvacRatePerHour: e.target.checked ? contractForm.overtimeHvacRatePerHour : "",
                            })
                          }
                          className="rounded border-slate-300 text-teal-600 focus:ring-teal-500 cursor-pointer"
                        />
                        <span className="text-xs font-semibold text-slate-700 whitespace-nowrap">Bill After-Hours Usage</span>
                      </label>
                    </div>
                    {(contractForm.hasOvertimeHvac || Number(contractForm.overtimeHvacRatePerHour) > 0) && (
                      <div className="shrink-0">
                        <label className="text-[10px] font-semibold text-slate-600 block mb-1">
                          After-Hours Rate (₹/Hour or TR-Hr)
                        </label>
                        <input
                          type="number"
                          placeholder="e.g. 1500"
                          value={contractForm.overtimeHvacRatePerHour}
                          onChange={(e) =>
                            setContractForm({ ...contractForm, overtimeHvacRatePerHour: e.target.value })
                          }
                          className="w-36 px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-mono outline-none bg-white"
                        />
                      </div>
                    )}
                  </div>
                </div>
              </div>

                {/* Requirement 8: Granular Parking Allocations (Free vs Paid for 4W & 2W) */}
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
                  <div className="flex items-center justify-between border-b border-slate-200/70 pb-1.5 flex-wrap gap-1">
                    <div className="flex items-center gap-1 font-bold text-slate-800">
                      <Car size={13} className="text-teal-700" />
                      <span>Parking Allocations</span>
                    </div>
                    {contractForm.carParkingFreeSlots === "" && contractForm.carParkingPaidSlots === "" ? (
                      <span className="text-[10px] text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200 font-bold">
                        ⚠️ Not detected in document — specify slots or enter 0
                      </span>
                    ) : (
                      <span className="text-[10px] text-teal-700 bg-teal-50 px-1.5 py-0.5 rounded border border-teal-200 font-semibold">
                        Free &amp; Paid Breakdown
                      </span>
                    )}
                  </div>

                  {/* 4-Wheeler Car Parking */}
                  <div className="p-2 rounded-xl bg-white border border-slate-200 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-bold text-slate-800">🚗 Car Parking (4-Wheeler)</span>
                      <span className="text-[10px] font-mono text-slate-500">
                        Total: {(Number(contractForm.carParkingFreeSlots) || 0) + (Number(contractForm.carParkingPaidSlots) || 0)} slots
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      <div>
                        <label className="text-[10px] font-semibold text-slate-600 block mb-0.5">Free (₹0)</label>
                        <input
                          type="number"
                          min="0"
                          placeholder="e.g. 2"
                          value={contractForm.carParkingFreeSlots}
                          onChange={(e) => {
                            const val = e.target.value;
                            const total = (Number(val) || 0) + (Number(contractForm.carParkingPaidSlots) || 0);
                            setContractForm({ ...contractForm, carParkingFreeSlots: val, carParkingSlots: String(total) });
                          }}
                          className="w-full px-2 py-1 rounded-lg border border-slate-300 font-mono text-xs outline-none focus:border-teal-600"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-semibold text-slate-600 block mb-0.5">Paid Slots</label>
                        <input
                          type="number"
                          min="0"
                          placeholder="e.g. 3"
                          value={contractForm.carParkingPaidSlots}
                          onChange={(e) => {
                            const val = e.target.value;
                            const total = (Number(contractForm.carParkingFreeSlots) || 0) + (Number(val) || 0);
                            setContractForm({ ...contractForm, carParkingPaidSlots: val, carParkingSlots: String(total) });
                          }}
                          className="w-full px-2 py-1 rounded-lg border border-slate-300 font-mono text-xs outline-none focus:border-teal-600"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-semibold text-slate-600 block mb-0.5">Rate / Paid (₹)</label>
                        <input
                          type="number"
                          min="0"
                          placeholder="e.g. 4000"
                          value={contractForm.carParkingRate}
                          onChange={(e) => setContractForm({ ...contractForm, carParkingRate: e.target.value })}
                          className="w-full px-2 py-1 rounded-lg border border-slate-300 font-mono text-xs outline-none focus:border-teal-600"
                        />
                      </div>
                    </div>
                  </div>

                  {/* 2-Wheeler Bike Parking */}
                  <div className="p-2 rounded-xl bg-white border border-slate-200 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-bold text-slate-800">🏍️ Two-Wheeler / Bike</span>
                      <span className="text-[10px] font-mono text-slate-500">
                        Total: {(Number(contractForm.twoWheelerFreeSlots) || 0) + (Number(contractForm.twoWheelerPaidSlots) || 0)} slots
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      <div>
                        <label className="text-[10px] font-semibold text-slate-600 block mb-0.5">Free (₹0)</label>
                        <input
                          type="number"
                          min="0"
                          placeholder="e.g. 5"
                          value={contractForm.twoWheelerFreeSlots}
                          onChange={(e) => {
                            const val = e.target.value;
                            const total = (Number(val) || 0) + (Number(contractForm.twoWheelerPaidSlots) || 0);
                            setContractForm({ ...contractForm, twoWheelerFreeSlots: val, twoWheelerSlots: String(total) });
                          }}
                          className="w-full px-2 py-1 rounded-lg border border-slate-300 font-mono text-xs outline-none focus:border-teal-600"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-semibold text-slate-600 block mb-0.5">Paid Slots</label>
                        <input
                          type="number"
                          min="0"
                          placeholder="e.g. 5"
                          value={contractForm.twoWheelerPaidSlots}
                          onChange={(e) => {
                            const val = e.target.value;
                            const total = (Number(contractForm.twoWheelerFreeSlots) || 0) + (Number(val) || 0);
                            setContractForm({ ...contractForm, twoWheelerPaidSlots: val, twoWheelerSlots: String(total) });
                          }}
                          className="w-full px-2 py-1 rounded-lg border border-slate-300 font-mono text-xs outline-none focus:border-teal-600"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-semibold text-slate-600 block mb-0.5">Rate / Paid (₹)</label>
                        <input
                          type="number"
                          min="0"
                          placeholder="e.g. 500"
                          value={contractForm.twoWheelerRate}
                          onChange={(e) => setContractForm({ ...contractForm, twoWheelerRate: e.target.value })}
                          className="w-full px-2 py-1 rounded-lg border border-slate-300 font-mono text-xs outline-none focus:border-teal-600"
                        />
                      </div>
                    </div>
                  </div>
                </div>

              {/* ──── SECTION 4: SECURITY DEPOSIT & FIT-OUT PERIOD ──── */}
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5 text-xs">
                <div className="flex items-center gap-1.5 font-bold text-slate-800 border-b border-slate-200/70 pb-1.5">
                  <ShieldCheck size={14} className="text-teal-700" />
                  <span>Security Deposit &amp; Fit-out Period</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <div className="flex items-center justify-between mb-1.5 flex-wrap gap-1">
                      <div className="flex items-center gap-1.5">
                        <label className="font-bold text-slate-700">Security Deposit (₹)</label>
                        {Number(contractForm.monthlyRent) > 0 && Number(contractForm.securityDeposit) > 0 && (
                          <span className="text-[10px] font-bold text-teal-800 bg-teal-50 px-2 py-0.2 rounded-md border border-teal-200 font-mono">
                            {(Number(contractForm.securityDeposit) / Number(contractForm.monthlyRent)).toFixed(1).replace(".0", "")} Months Base Rent
                          </span>
                        )}
                      </div>

                      {/* Quick Clean Multiplier Chips */}
                      {Number(contractForm.monthlyRent) > 0 && (
                        <div className="flex items-center gap-1">
                          {[1, 2, 3, 6, 9, 10].map((m) => {
                            const expectedVal = Math.round(Number(contractForm.monthlyRent) * m);
                            const isSelected = Number(contractForm.securityDeposit) === expectedVal;
                            return (
                              <button
                                key={m}
                                type="button"
                                onClick={() => {
                                  clearFieldHighlight("securityDeposit");
                                  setContractForm((prev) => ({
                                    ...prev,
                                    securityDeposit: String(expectedVal),
                                    depositMonths: String(m),
                                  }));
                                }}
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold transition cursor-pointer ${
                                  isSelected
                                    ? "bg-teal-700 text-white shadow-2xs"
                                    : "bg-white hover:bg-slate-200/70 text-slate-600 border border-slate-200"
                                }`}
                              >
                                {m}M
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                    <input
                      type="number"
                      min="0"
                      placeholder="e.g. 2400000"
                      value={contractForm.securityDeposit}
                      onClick={() => clearFieldHighlight("securityDeposit")}
                      onFocus={() => clearFieldHighlight("securityDeposit")}
                      onChange={(e) => {
                        clearFieldHighlight("securityDeposit");
                        const val = e.target.value;
                        const rent = Number(contractForm.monthlyRent) || 0;
                        const months = rent > 0 && Number(val) > 0 ? (Number(val) / rent).toFixed(1) : contractForm.depositMonths;
                        setContractForm({ ...contractForm, securityDeposit: val, depositMonths: months });
                      }}
                      className={getHighlightClass(
                        "securityDeposit",
                        "w-full px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold focus:border-[#0F8B7D] outline-none bg-white"
                      )}
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1.5 gap-2">
                      <label className="font-bold text-slate-700">
                        Rent-Free Fit-out Period (Days)
                      </label>
                      {Number(contractForm.fitoutDays) > 0 && contractForm.startDate && parseLocalYmd(contractForm.startDate) && (
                        <span className="text-[10px] font-bold text-teal-800 bg-teal-50 px-2 py-0.5 rounded border border-teal-200">
                          RCD: {formatDisplayDateInr(addDaysYmd(contractForm.startDate, Number(contractForm.fitoutDays) || 0))}
                        </span>
                      )}
                    </div>
                    <input
                      type="number"
                      min="0"
                      placeholder="e.g. 40, 60, or 80 (Days)"
                      value={contractForm.fitoutDays}
                      onChange={(e) => {
                        const nextFit = e.target.value;
                        setContractForm((prev) => {
                          const synced = syncContractLockIn({
                            startDate: prev.startDate,
                            endDate: prev.endDate,
                            fitoutDays: nextFit,
                            lockInCommencement: prev.lockInCommencement,
                            currentLockInMonths: prev.lockInMonths,
                            explicitZero: prev.lockInZeroExplicit,
                          });
                          return {
                            ...prev,
                            fitoutDays: nextFit,
                            lockInMonths: synced.lockInMonths > 0 || prev.lockInZeroExplicit ? String(synced.lockInMonths) : "",
                            lockInEndDate: synced.lockInEndDate,
                          };
                        });
                      }}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono focus:border-[#0F8B7D] outline-none font-bold bg-white"
                    />
                    {Number(contractForm.fitoutDays) > 0 && (
                      <div className="mt-2 flex items-center justify-between gap-2 bg-white px-2.5 py-1.5 rounded-xl border border-slate-200">
                        <span className="text-[10px] font-semibold text-slate-700">CAM Charges during Fit-out:</span>
                        <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg">
                          <button
                            type="button"
                            onClick={() => setContractForm({ ...contractForm, camPayableDuringFitout: false })}
                            className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer transition ${
                              !contractForm.camPayableDuringFitout
                                ? "bg-teal-700 text-white shadow-2xs"
                                : "text-slate-600 hover:text-slate-900"
                            }`}
                          >
                            Waived (₹0)
                          </button>
                          <button
                            type="button"
                            onClick={() => setContractForm({ ...contractForm, camPayableDuringFitout: true })}
                            className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer transition ${
                              contractForm.camPayableDuringFitout
                                ? "bg-teal-700 text-white shadow-2xs"
                                : "text-slate-600 hover:text-slate-900"
                            }`}
                          >
                            Bill CAM from Start
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* ──── SECTION 5: DATES & LEGAL PERIODS (LOCAL DATE ARITHMETIC, NO CLIPPING) ──── */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
                {/* Contract Start Date */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-bold text-slate-700">
                      Contract Start Date <span className="text-rose-500">*</span>
                    </label>
                    {changedFieldKeys.has("startDate") && (
                      <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-1 py-0.2 rounded border border-amber-300">
                        Updated
                      </span>
                    )}
                  </div>
                  <input
                    type="date"
                    required
                    value={contractForm.startDate}
                    onClick={() => clearFieldHighlight("startDate")}
                    onFocus={() => clearFieldHighlight("startDate")}
                    onChange={(e) => {
                      clearFieldHighlight("startDate");
                      const nextStart = e.target.value;
                      setContractForm((prev) => {
                        const updated = { ...prev, startDate: nextStart };
                        if (prev.endDate && nextStart && prev.endDate < nextStart) {
                          updated.endDate = "";
                        }
                        if (prev.escalationStartDate && nextStart && prev.escalationStartDate <= nextStart) {
                          updated.escalationStartDate = "";
                        }
                        const synced = syncContractLockIn({
                          startDate: nextStart,
                          endDate: updated.endDate,
                          fitoutDays: prev.fitoutDays,
                          lockInCommencement: prev.lockInCommencement,
                          currentLockInMonths: prev.lockInMonths,
                          explicitZero: prev.lockInZeroExplicit,
                        });
                        updated.lockInMonths = synced.lockInMonths > 0 || prev.lockInZeroExplicit ? String(synced.lockInMonths) : "";
                        updated.lockInEndDate = synced.lockInEndDate;
                        return updated;
                      });
                    }}
                    className={getHighlightClass(
                      "startDate",
                      "w-full px-2.5 py-2 rounded-xl border border-slate-300 font-medium focus:border-[#0F8B7D] outline-none bg-white"
                    )}
                  />
                </div>

                {/* Contract End Date */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-bold text-slate-700">
                      Contract End Date <span className="text-rose-500">*</span>
                    </label>
                    {contractForm.startDate && (
                      <span className="text-[10px] text-teal-700 font-semibold">Min: {contractForm.startDate}</span>
                    )}
                    {changedFieldKeys.has("endDate") && (
                      <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-1 py-0.2 rounded border border-amber-300">
                        Updated
                      </span>
                    )}
                  </div>
                  <input
                    type="date"
                    required
                    min={contractForm.startDate || undefined}
                    value={contractForm.endDate}
                    onClick={() => clearFieldHighlight("endDate")}
                    onFocus={() => clearFieldHighlight("endDate")}
                    onChange={(e) => {
                      clearFieldHighlight("endDate");
                      const nextEnd = e.target.value;
                      if (contractForm.startDate && nextEnd && nextEnd < contractForm.startDate) {
                        showToast("Contract End Date must be after Start Date (" + contractForm.startDate + ")", "error");
                        return;
                      }
                      setContractForm((prev) => {
                        const synced = syncContractLockIn({
                          startDate: prev.startDate,
                          endDate: nextEnd,
                          fitoutDays: prev.fitoutDays,
                          lockInCommencement: prev.lockInCommencement,
                          currentLockInMonths: prev.lockInMonths,
                          explicitZero: prev.lockInZeroExplicit,
                        });
                        return {
                          ...prev,
                          endDate: nextEnd,
                          lockInMonths: synced.lockInMonths > 0 || prev.lockInZeroExplicit ? String(synced.lockInMonths) : "",
                          lockInEndDate: synced.lockInEndDate,
                        };
                      });
                    }}
                    className={getHighlightClass(
                      "endDate",
                      "w-full px-2.5 py-2 rounded-xl border border-slate-300 font-medium focus:border-[#0F8B7D] outline-none bg-white"
                    )}
                  />
                  {(() => {
                    const tenure = calculateLeaseTenure(contractForm.startDate, contractForm.endDate);
                    if (!tenure.valid) return null;
                    return (
                      <div className="mt-1 space-y-1">
                        <span className="text-[10px] text-teal-700 font-bold block">
                          Tenure: {tenure.label}
                        </span>
                        {tenure.suggestedFullPeriodEndDate && tenure.shortNote && (
                          <button
                            type="button"
                            onClick={() => {
                              const snappedEnd = tenure.suggestedFullPeriodEndDate!;
                              setContractForm((prev) => {
                                const synced = syncContractLockIn({
                                  startDate: prev.startDate,
                                  endDate: snappedEnd,
                                  fitoutDays: prev.fitoutDays,
                                  lockInCommencement: prev.lockInCommencement,
                                  currentLockInMonths: prev.lockInMonths,
                                  explicitZero: prev.lockInZeroExplicit,
                                });
                                return {
                                  ...prev,
                                  endDate: snappedEnd,
                                  lockInMonths: synced.lockInMonths > 0 || prev.lockInZeroExplicit ? String(synced.lockInMonths) : "",
                                  lockInEndDate: synced.lockInEndDate,
                                };
                              });
                              showToast(`✓ Snapped End Date to exact ${tenure.suggestedFullYears}-year anniversary (${formatDisplayDateInr(snappedEnd)})`);
                            }}
                            className="text-[10px] text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-300 rounded-md px-1.5 py-0.5 font-semibold text-left cursor-pointer transition block"
                          >
                            ⚠ {tenure.shortNote} • Snap to {formatDisplayDateInr(tenure.suggestedFullPeriodEndDate)}
                          </button>
                        )}
                      </div>
                    );
                  })()}
                </div>

                {/* Lock-in Period (Wide 2-col span so Year NEVER clips) */}
                <div className="lg:col-span-2">
                  {(() => {
                    const fit = Math.max(0, Number(contractForm.fitoutDays) || 0);
                    const hasValidStart = Boolean(contractForm.startDate && parseLocalYmd(contractForm.startDate));
                    const lockBase = hasValidStart
                      ? contractForm.lockInCommencement === "rcd" && fit > 0
                        ? addDaysYmd(contractForm.startDate, fit)
                        : contractForm.startDate
                      : "";
                    const fullTenure = calculateLeaseTenure(contractForm.startDate, contractForm.endDate);
                    const baseTenure = lockBase && contractForm.endDate
                      ? calculateLeaseTenure(lockBase, contractForm.endDate)
                      : fullTenure;
                    const maxM = fullTenure.valid
                      ? (baseTenure.valid ? Math.max(1, baseTenure.approxTotalMonths) : 0)
                      : 0;
                    const curLockNum = contractForm.lockInMonths === "" ? 0 : Math.max(0, Number(contractForm.lockInMonths) || 0);
                    const resolvedLockEndDate =
                      curLockNum > 0 && hasValidStart
                        ? contractForm.lockInEndDate ||
                          computeInclusivePeriodEndYmd(lockBase, curLockNum, contractForm.endDate || undefined)
                        : "";
                    const dynamicPills = [0, 6, 12];
                    if (maxM > 0) {
                      if (!dynamicPills.includes(maxM)) dynamicPills.push(maxM);
                    } else if (!fullTenure.valid) {
                      dynamicPills.push(24, 36);
                    }
                    const pills = Array.from(new Set(dynamicPills))
                      .filter((m) => m === 0 || !fullTenure.valid || m <= maxM)
                      .sort((a, b) => a - b);

                    return (
                      <>
                        <div className="flex items-center justify-between mb-1 flex-wrap gap-1">
                          <label className="font-bold text-slate-700">Lock-in Period</label>
                          <div className="flex items-center gap-1">
                            {pills.map((m) => {
                              const isSel =
                                contractForm.lockInMonths !== "" &&
                                Number(contractForm.lockInMonths) === m;
                              return (
                                <button
                                  key={m}
                                  type="button"
                                  onClick={() => {
                                    clearFieldHighlight("lockInMonths");
                                    setContractForm((prev) => {
                                      if (m === 0) {
                                        return {
                                          ...prev,
                                          lockInZeroExplicit: true,
                                          lockInMonths: "0",
                                          lockInEndDate: "",
                                        };
                                      }
                                      const synced = syncContractLockIn({
                                        startDate: prev.startDate,
                                        endDate: prev.endDate,
                                        fitoutDays: prev.fitoutDays,
                                        lockInCommencement: prev.lockInCommencement,
                                        currentLockInMonths: m,
                                        explicitZero: false,
                                      });
                                      return {
                                        ...prev,
                                        lockInZeroExplicit: false,
                                        lockInMonths: String(synced.lockInMonths),
                                        lockInEndDate: synced.lockInEndDate,
                                      };
                                    });
                                  }}
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold transition cursor-pointer ${
                                    isSel
                                      ? "bg-teal-700 text-white shadow-2xs"
                                      : "bg-white hover:bg-slate-200/70 text-slate-600 border border-slate-200"
                                  }`}
                                >
                                  {m === 0 ? "0" : maxM > 0 && m === maxM ? `Full (${m}M)` : `${m}M`}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div className="grid grid-cols-12 gap-2">
                          <div className="col-span-4">
                            <input
                              type="number"
                              min="0"
                              max={maxM > 0 ? maxM : undefined}
                              placeholder="Months"
                              value={contractForm.lockInMonths}
                              onClick={() => clearFieldHighlight("lockInMonths")}
                              onFocus={() => clearFieldHighlight("lockInMonths")}
                              onChange={(e) => {
                                clearFieldHighlight("lockInMonths");
                                const rawStr = e.target.value;
                                if (rawStr === "") {
                                  setContractForm((prev) => ({
                                    ...prev,
                                    lockInMonths: "",
                                    lockInEndDate: "",
                                    lockInZeroExplicit: false,
                                  }));
                                  return;
                                }
                                const rawVal = Math.max(0, Math.trunc(Number(rawStr) || 0));
                                if (rawVal === 0) {
                                  setContractForm((prev) => ({
                                    ...prev,
                                    lockInZeroExplicit: true,
                                    lockInMonths: "0",
                                    lockInEndDate: "",
                                  }));
                                  return;
                                }
                                setContractForm((prev) => {
                                  const synced = syncContractLockIn({
                                    startDate: prev.startDate,
                                    endDate: prev.endDate,
                                    fitoutDays: prev.fitoutDays,
                                    lockInCommencement: prev.lockInCommencement,
                                    currentLockInMonths: rawVal,
                                    explicitZero: false,
                                  });
                                  return {
                                    ...prev,
                                    lockInZeroExplicit: false,
                                    lockInMonths: String(synced.lockInMonths),
                                    lockInEndDate: synced.lockInEndDate,
                                  };
                                });
                              }}
                              className={getHighlightClass(
                                "lockInMonths",
                                "w-full px-2.5 py-2 rounded-xl border border-slate-300 font-mono focus:border-[#0F8B7D] outline-none font-bold bg-white text-xs"
                              )}
                              title="Lock-in duration in months (auto-calculated from Start & End Date, editable)"
                            />
                          </div>

                          <div className="col-span-8">
                            <input
                              type="date"
                              min={lockBase || contractForm.startDate || undefined}
                              max={contractForm.endDate || undefined}
                              value={resolvedLockEndDate}
                              onChange={(e) => {
                                const selectedD = e.target.value;
                                if (!selectedD) {
                                  setContractForm((prev) => ({
                                    ...prev,
                                    lockInZeroExplicit: true,
                                    lockInEndDate: "",
                                    lockInMonths: "0",
                                  }));
                                  return;
                                }
                                if (!hasValidStart) {
                                  setContractForm((prev) => ({ ...prev, lockInEndDate: selectedD }));
                                  return;
                                }
                                const clampedD =
                                  contractForm.endDate && selectedD > contractForm.endDate
                                    ? contractForm.endDate
                                    : selectedD;
                                if (clampedD < lockBase) {
                                  showToast(`Lock-in date cannot be before ${formatDisplayDateInr(lockBase)}`, "error");
                                  return;
                                }
                                const lockTenure = calculateLeaseTenure(lockBase, clampedD);
                                const calculatedMonths = lockTenure.valid ? Math.max(1, lockTenure.approxTotalMonths) : 0;
                                setContractForm((prev) => ({
                                  ...prev,
                                  lockInZeroExplicit: calculatedMonths === 0,
                                  lockInEndDate: clampedD,
                                  lockInMonths: String(calculatedMonths),
                                }));
                              }}
                              className="w-full min-w-[140px] px-2.5 py-2 rounded-xl border border-slate-300 font-medium focus:border-[#0F8B7D] outline-none bg-white text-xs text-slate-800"
                              title="Lock-in End Date (Auto-calculated from Start & End Date)"
                            />
                          </div>
                        </div>

                        {/* Clean Auto-detected Lock-in Date & Anchor Toggle */}
                        <div className="mt-1 flex items-center justify-between gap-1 flex-wrap">
                          {hasValidStart && curLockNum > 0 && resolvedLockEndDate ? (
                            <span className="text-[10px] font-bold text-teal-800 bg-teal-50 px-1.5 py-0.5 rounded border border-teal-200">
                              🔒 {curLockNum}M Until {formatDisplayDateInr(resolvedLockEndDate)}
                            </span>
                          ) : curLockNum === 0 && fullTenure.valid && maxM === 0 && contractForm.lockInCommencement === "rcd" ? (
                            <span className="text-[10px] text-amber-700 font-semibold">Fit-out exceeds lease end date</span>
                          ) : (
                            <span className="text-[10px] text-slate-400">No lock-in commitment</span>
                          )}

                          <div className="flex items-center gap-0.5 text-[9px] bg-slate-100 p-0.5 rounded-md border border-slate-200">
                            <button
                              type="button"
                              onClick={() => {
                                setContractForm((prev) => {
                                  const synced = syncContractLockIn({
                                    startDate: prev.startDate,
                                    endDate: prev.endDate,
                                    fitoutDays: prev.fitoutDays,
                                    lockInCommencement: "handover",
                                    currentLockInMonths: prev.lockInMonths,
                                    explicitZero: prev.lockInZeroExplicit,
                                  });
                                  return {
                                    ...prev,
                                    lockInCommencement: "handover" as const,
                                    lockInMonths: synced.lockInMonths > 0 || prev.lockInZeroExplicit ? String(synced.lockInMonths) : "",
                                    lockInEndDate: synced.lockInEndDate,
                                  };
                                });
                              }}
                              className={`px-1.5 py-0.5 rounded font-bold cursor-pointer transition ${
                                contractForm.lockInCommencement !== "rcd"
                                  ? "bg-teal-700 text-white shadow-2xs"
                                  : "text-slate-600 hover:text-slate-900"
                              }`}
                            >
                              From Start
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setContractForm((prev) => {
                                  const synced = syncContractLockIn({
                                    startDate: prev.startDate,
                                    endDate: prev.endDate,
                                    fitoutDays: prev.fitoutDays,
                                    lockInCommencement: "rcd",
                                    currentLockInMonths: prev.lockInMonths,
                                    explicitZero: prev.lockInZeroExplicit,
                                  });
                                  return {
                                    ...prev,
                                    lockInCommencement: "rcd" as const,
                                    lockInMonths: synced.lockInMonths > 0 || prev.lockInZeroExplicit ? String(synced.lockInMonths) : "",
                                    lockInEndDate: synced.lockInEndDate,
                                  };
                                });
                              }}
                              className={`px-1.5 py-0.5 rounded font-bold cursor-pointer transition ${
                                contractForm.lockInCommencement === "rcd"
                                  ? "bg-teal-700 text-white shadow-2xs"
                                  : "text-slate-600 hover:text-slate-900"
                              }`}
                            >
                              From RCD
                            </button>
                          </div>
                        </div>
                      </>
                    );
                  })()}
                </div>

                {/* Notice Period */}
                <div>
                  <label className="font-bold text-slate-700 block mb-1">
                    Notice Period (Days)
                  </label>
                  <input
                    type="number"
                    min="0"
                    placeholder="e.g. 90 (Days)"
                    value={contractForm.noticeDays}
                    onChange={(e) => setContractForm({ ...contractForm, noticeDays: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono focus:border-[#0F8B7D] outline-none bg-white"
                  />
                </div>
              </div>

              {/* ──── SECTION 6: ESCALATION TERMS (Point 13) ──── */}
              <div className="p-3.5 rounded-2xl bg-teal-50/50 border border-teal-200/80 space-y-2.5 text-xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-teal-200 pb-1.5">
                  <span className="font-bold text-teal-950">📈 Rent Step Escalation Schedule</span>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] text-slate-600 font-semibold">Cycle Anchor:</span>
                    <div className="flex items-center gap-0.5 text-[10px] bg-white p-0.5 rounded-md border border-teal-200">
                      <button
                        type="button"
                        onClick={() => setContractForm({ ...contractForm, escalationAnchor: "start", escalationStartDate: "" })}
                        className={`px-2 py-0.5 rounded font-bold cursor-pointer transition ${
                          contractForm.escalationAnchor !== "rcd"
                            ? "bg-teal-700 text-white shadow-2xs"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        From Start
                      </button>
                      <button
                        type="button"
                        onClick={() => setContractForm({ ...contractForm, escalationAnchor: "rcd", escalationStartDate: "" })}
                        className={`px-2 py-0.5 rounded font-bold cursor-pointer transition ${
                          contractForm.escalationAnchor === "rcd"
                            ? "bg-teal-700 text-white shadow-2xs"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        From RCD
                      </button>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {/* Escalation % */}
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="font-bold text-slate-700">Escalation Rate (%)</label>
                      {changedFieldKeys.has("escalationPct") && (
                        <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-1 py-0.2 rounded border border-amber-300">
                          Updated
                        </span>
                      )}
                    </div>
                    <input
                      type="number"
                      step="0.1"
                      placeholder="e.g. 5"
                      value={contractForm.escalationPct}
                      onClick={() => clearFieldHighlight("escalationPct")}
                      onFocus={() => clearFieldHighlight("escalationPct")}
                      onChange={(e) => {
                        clearFieldHighlight("escalationPct");
                        setContractForm({ ...contractForm, escalationPct: e.target.value });
                      }}
                      className={getHighlightClass(
                        "escalationPct",
                        "w-full px-3 py-2 rounded-xl border border-slate-300 font-mono focus:border-[#0F8B7D] outline-none font-bold"
                      )}
                    />
                  </div>

                  {/* Escalation Frequency */}
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Escalation Frequency</label>
                    <select
                      value={contractForm.escalationFrequency}
                      onChange={(e) => setContractForm({ ...contractForm, escalationFrequency: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold focus:border-[#0F8B7D] outline-none cursor-pointer bg-white"
                    >
                      <option value="Annual">Annual (Every 12 Months)</option>
                      <option value="Biannual">Biannual (Every 24 Months)</option>
                      <option value="Triennial">Triennial (Every 36 Months)</option>
                      <option value="Quarterly">Quarterly (Every 3 Months)</option>
                    </select>
                  </div>

                  {/* Escalation Start Date */}
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">First Escalation Date</label>
                    <input
                      type="date"
                      value={(() => {
                        if (contractForm.escalationStartDate) return contractForm.escalationStartDate;
                        if (contractForm.startDate && parseLocalYmd(contractForm.startDate)) {
                          const fit = Math.max(0, Number(contractForm.fitoutDays) || 0);
                          const anchorDate =
                            contractForm.escalationAnchor === "rcd" && fit > 0
                              ? addDaysYmd(contractForm.startDate, fit)
                              : contractForm.startDate;
                          const stepMonths = getCycleMonthsFromFrequency(contractForm.escalationFrequency);
                          return addMonthsYmd(anchorDate, stepMonths);
                        }
                        return "";
                      })()}
                      onChange={(e) => setContractForm({ ...contractForm, escalationStartDate: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium focus:border-[#0F8B7D] outline-none bg-white"
                    />
                  </div>
                </div>

                {/* Escalation Schedule Multi-Year Preview Callout */}
                {contractForm.startDate && parseLocalYmd(contractForm.startDate) && Number(contractForm.escalationPct) > 0 && (() => {
                  const fit = Math.max(0, Number(contractForm.fitoutDays) || 0);
                  const anchorDate =
                    contractForm.escalationAnchor === "rcd" && fit > 0
                      ? addDaysYmd(contractForm.startDate, fit)
                      : contractForm.startDate;
                  const stepMonths = getCycleMonthsFromFrequency(contractForm.escalationFrequency);
                  const computedFirstDate =
                    contractForm.escalationStartDate && parseLocalYmd(contractForm.escalationStartDate)
                      ? contractForm.escalationStartDate.slice(0, 10)
                      : addMonthsYmd(anchorDate, stepMonths);
                  const curRent = Number(contractForm.monthlyRent) || 0;
                  const escPct = Number(contractForm.escalationPct) || 0;
                  const steps = contractForm.endDate
                    ? buildEscalationSchedule({
                        startDate: anchorDate,
                        endDate: contractForm.endDate,
                        baseMonthlyRent: curRent,
                        escalationPct: escPct,
                        escalationFrequency: contractForm.escalationFrequency,
                        explicitFirstEscalationDate: contractForm.escalationStartDate || undefined,
                      })
                    : [];

                  const isPostExpiry = Boolean(contractForm.endDate && computedFirstDate >= contractForm.endDate);

                  if (isPostExpiry) {
                    return (
                      <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 text-[11px] space-y-1">
                        <div className="flex items-center gap-1.5 font-bold text-amber-900">
                          <AlertCircle size={14} className="text-amber-700 shrink-0" />
                          <span>Escalation Milestone Beyond Lease Duration</span>
                        </div>
                        <p className="text-amber-800 leading-snug">
                          Calculated escalation date (<strong>{formatDisplayDateInr(computedFirstDate)}</strong>) occurs on or after lease end date ({formatDisplayDateInr(contractForm.endDate)}).
                        </p>
                      </div>
                    );
                  }

                  const nextStepRent = steps[0]?.monthlyRent || (curRent > 0 ? roundInr(curRent * (1 + escPct / 100)) : 0);

                  return (
                    <div className="p-2.5 rounded-xl bg-white border border-teal-200 text-teal-950 text-[11px] space-y-1.5">
                      <div className="flex items-center justify-between flex-wrap gap-1">
                        <span>📅 <strong>Escalation Milestones ({contractForm.escalationAnchor === "rcd" ? "Anchored to RCD" : "Anchored to Start Date"}):</strong></span>
                        <span className="font-bold text-teal-800 bg-teal-50 px-2 py-0.5 rounded border border-teal-200">
                          First Step: {formatDisplayDateInr(computedFirstDate)}
                        </span>
                      </div>
                      <p className="text-slate-600">
                        On <strong>{formatDisplayDateInr(computedFirstDate)}</strong>, base rent steps up by <strong>{escPct}%</strong>
                        {nextStepRent > 0 ? ` (₹${curRent.toLocaleString("en-IN")} → ₹${nextStepRent.toLocaleString("en-IN")}/mo)` : ""}.
                      </p>
                      {steps.length > 1 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {steps.slice(0, 6).map((st) => (
                            <span
                              key={st.stepNo}
                              className="text-[10px] font-mono bg-slate-50 border border-slate-200 rounded-md px-2 py-0.5 text-slate-700"
                            >
                              Step {st.stepNo} ({formatDisplayDateInr(st.effectiveDate)}): <strong>₹{st.monthlyRent.toLocaleString("en-IN")}</strong>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>

              {/* ──── SECTION 7: STATUTORY & INVOICING TERMS ──── */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                {/* Billing Entity (SPV) */}
                <div>
                  <label className="font-bold text-slate-700 block mb-1">
                    Billing Entity (Which SPV Bills This)
                  </label>
                  <input
                    type="text"
                    list="spv-options"
                    placeholder="e.g. Cyber Estates SPV Pvt Ltd"
                    value={contractForm.billingEntity}
                    onChange={(e) => setContractForm({ ...contractForm, billingEntity: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium focus:border-[#0F8B7D] outline-none"
                  />
                  <datalist id="spv-options">
                    {billingEntities.map((be, idx) => (
                      <option key={idx} value={be} />
                    ))}
                    {propertiesList.map((p) => (
                      <option key={`spv-prop-${p.id}`} value={`${p.name} SPV`} />
                    ))}
                  </datalist>
                </div>

                {/* Payment Terms */}
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Payment Terms</label>
                  <select
                    value={contractForm.paymentTerms}
                    onChange={(e) => setContractForm({ ...contractForm, paymentTerms: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold focus:border-[#0F8B7D] outline-none cursor-pointer"
                  >
                    <option value="Due on 1st of month">Due on 1st of month</option>
                    <option value="Due on 5th of month">Due on 5th of month</option>
                    <option value="Due on 7th of month">Due on 7th of month</option>
                    <option value="Net 0">Net 0 (Due upon receipt)</option>
                    <option value="Net 7">Net 7 (Within 7 days)</option>
                    <option value="Net 15">Net 15 (Within 15 days)</option>
                    <option value="Net 30">Net 30 (Within 30 days)</option>
                  </select>
                </div>

                {/* Stamp Duty & Registration Sharing */}
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Stamp Duty Sharing</label>
                  <select
                    value={contractForm.stampDutySharing}
                    onChange={(e) => setContractForm({ ...contractForm, stampDutySharing: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold focus:border-[#0F8B7D] outline-none cursor-pointer"
                  >
                    <option value="50:50 Shared">50:50 Shared Equally</option>
                    <option value="100% Tenant">100% Borne by Tenant</option>
                    <option value="100% Landlord">100% Borne by Landlord</option>
                  </select>
                </div>
              </div>

              {/* Notes */}
              <div>
                <label className="font-bold text-slate-700 block mb-1">
                  Covenants &amp; Special Conditions
                </label>
                <textarea
                  rows={2}
                  placeholder="Any specific covenants, signage rights, power backup limits, fitout terms, or termination clauses..."
                  value={contractForm.notes}
                  onChange={(e) => setContractForm({ ...contractForm, notes: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium focus:border-[#0F8B7D] outline-none resize-none text-xs"
                />
              </div>

              {/* ──── SECTION 8: OWNER-CONFIGURABLE TDS RULES & UNIFIED FINANCIAL SUMMARY ──── */}
              {(() => {
                const area = Number(contractForm.areaSqft) || 0;
                const rent = Number(contractForm.monthlyRent) || 0;
                const camMonthly =
                  contractForm.camType === "Included"
                    ? 0
                    : contractForm.camType === "Per Sq.Ft" && contractForm.camRate && area > 0
                      ? Math.round(Number(contractForm.camRate) * area)
                      : Number(contractForm.camMonthly) || 0;
                const carPaidCount = Number(contractForm.carParkingPaidSlots) || 0;
                const bikePaidCount = Number(contractForm.twoWheelerPaidSlots) || 0;
                const carParkMonthly = carPaidCount * (Number(contractForm.carParkingRate) || 0);
                const twoWheelParkMonthly = bikePaidCount * (Number(contractForm.twoWheelerRate) || 0);
                const fixedUtil =
                  contractForm.electricityBillingType === "fixed_monthly"
                    ? Number(contractForm.fixedMonthlyUtility) || 0
                    : 0;
                const deposit = Number(contractForm.securityDeposit) || 0;

                const selectedOccupant = tenantsList.find((t) => t.id === contractForm.occupantId);
                const currentEntity = (selectedOccupant as any)?.companyType || tenantForm.companyType || "pvt_ltd";
                const isProprietor = currentEntity === "sole_proprietorship";

                const summary = computeContractFinancialSummary({
                  startDate: contractForm.startDate,
                  endDate: contractForm.endDate,
                  fitoutDays: Number(contractForm.fitoutDays) || 0,
                  camPayableDuringFitout: contractForm.camPayableDuringFitout,
                  monthlyRent: rent,
                  camMonthly,
                  carParkingMonthly: carParkMonthly,
                  twoWheelerMonthly: twoWheelParkMonthly,
                  fixedUtilityMonthly: fixedUtil,
                  securityDeposit: deposit,
                  gstRatePercent: 18,
                  tdsPolicy: {
                    enabled: contractForm.tdsEnabled,
                    presetMode: contractForm.tdsPreset,
                    rentRatePercent: Number(contractForm.tdsRentPct) || 0,
                    camRatePercent: Number(contractForm.tdsCamPct) || 0,
                    parkingRatePercent: Number(contractForm.tdsParkingPct) || 0,
                    utilityRatePercent: Number(contractForm.tdsUtilityPct) || 0,
                  },
                  escalationPct: Number(contractForm.escalationPct) || 0,
                  escalationFrequency: contractForm.escalationFrequency,
                  escalationStartDate: contractForm.escalationStartDate || undefined,
                });

                const applyTdsPreset = (mode: TdsPresetMode) => {
                  if (mode === "no_tds_exempt") {
                    setContractForm((prev) => ({
                      ...prev,
                      tdsEnabled: false,
                      tdsPreset: mode,
                      tdsRentPct: "0",
                      tdsCamPct: "0",
                      tdsParkingPct: "0",
                      tdsUtilityPct: "0",
                    }));
                  } else if (mode === "rent_only_194i") {
                    setContractForm((prev) => ({
                      ...prev,
                      tdsEnabled: true,
                      tdsPreset: mode,
                      tdsRentPct: "10",
                      tdsCamPct: "0",
                      tdsParkingPct: "0",
                      tdsUtilityPct: "0",
                    }));
                  } else if (mode === "standard_194i_194c") {
                    setContractForm((prev) => ({
                      ...prev,
                      tdsEnabled: true,
                      tdsPreset: mode,
                      tdsRentPct: "10",
                      tdsCamPct: "2",
                      tdsParkingPct: "2",
                      tdsUtilityPct: "0",
                    }));
                  } else if (mode === "individual_194ib") {
                    const rate = rent > 50000 ? "5" : "0";
                    setContractForm((prev) => ({
                      ...prev,
                      tdsEnabled: rate !== "0",
                      tdsPreset: mode,
                      tdsRentPct: rate,
                      tdsCamPct: "0",
                      tdsParkingPct: "0",
                      tdsUtilityPct: "0",
                    }));
                  } else {
                    setContractForm((prev) => ({
                      ...prev,
                      tdsEnabled: true,
                      tdsPreset: "custom",
                    }));
                  }
                };

                const tdsHeaderBadge = !summary.tdsPolicy.enabled || summary.steadyState.tdsTotal === 0
                  ? "No TDS / Exempt (0%)"
                  : `TDS Active (Rent ${summary.tdsPolicy.rentRatePercent}%${summary.tdsPolicy.camRatePercent > 0 ? ` • CAM ${summary.tdsPolicy.camRatePercent}%` : ""}${summary.tdsPolicy.parkingRatePercent > 0 ? ` • Parking ${summary.tdsPolicy.parkingRatePercent}%` : ""})`;

                return (
                  <div className="space-y-3">
                    {/* Interactive Per-Component TDS Configuration Card */}
                    <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3 text-xs">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200/80 pb-2">
                        <div>
                          <span className="font-bold text-slate-800 block">
                            🏛️ Statutory TDS Applicability (Owner-Configured per Component)
                          </span>
                          <span className="text-[10px] text-slate-500">
                            Toggle Exempt (₹0) or select section rates (e.g. 194-I Rent 10%, 194-C CAM 2%, or Sec 197 Custom %)
                          </span>
                        </div>
                        <div className="flex items-center gap-1 bg-white p-1 rounded-xl border border-slate-200 shrink-0">
                          <button
                            type="button"
                            onClick={() => applyTdsPreset(contractForm.tdsPreset === "no_tds_exempt" ? "rent_only_194i" : contractForm.tdsPreset)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition ${
                              contractForm.tdsEnabled
                                ? "bg-teal-700 text-white shadow-2xs"
                                : "text-slate-600 hover:bg-slate-100"
                            }`}
                          >
                            TDS Applicable
                          </button>
                          <button
                            type="button"
                            onClick={() => applyTdsPreset("no_tds_exempt")}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition ${
                              !contractForm.tdsEnabled
                                ? "bg-emerald-700 text-white shadow-2xs"
                                : "text-slate-600 hover:bg-slate-100"
                            }`}
                          >
                            No TDS / Exempt (₹0)
                          </button>
                        </div>
                      </div>

                      {contractForm.tdsEnabled && (
                        <>
                          <div className="flex flex-wrap gap-1.5 items-center">
                            <span className="text-[10px] font-bold text-slate-500 uppercase mr-1">Presets:</span>
                            {(
                              [
                                { id: "rent_only_194i", label: "Rent 10% (194-I Only)" },
                                { id: "standard_194i_194c", label: "Rent 10% + CAM 2% (194-C)" },
                                { id: "individual_194ib", label: "Individual Sec 194-IB (5% / 0%)" },
                                { id: "custom", label: "Custom / Sec 197 LDC" },
                              ] as const
                            ).map((p) => (
                              <button
                                key={p.id}
                                type="button"
                                onClick={() => applyTdsPreset(p.id)}
                                className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border transition cursor-pointer ${
                                  contractForm.tdsPreset === p.id
                                    ? "bg-teal-50 border-teal-500 text-teal-900"
                                    : "bg-white border-slate-200 text-slate-600 hover:bg-slate-100"
                                }`}
                              >
                                {p.label}
                              </button>
                            ))}
                            {isProprietor && (
                              <span className="text-[10px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-lg">
                                Proprietor Lessee detected: {rent <= 50000 ? "Rent ≤ ₹50k (0% under 194-IB)" : "Sec 194-IB 5% applies"}
                              </span>
                            )}
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                            <div className="min-w-0">
                              <label className="text-[10px] font-bold text-slate-600 block mb-1 truncate">
                                Base Rent TDS Rate (%)
                              </label>
                              <div className="flex items-center gap-1.5 min-w-0">
                                <select
                                  value={["0", "5", "10"].includes(contractForm.tdsRentPct) ? contractForm.tdsRentPct : "custom"}
                                  onChange={(e) => {
                                    const v = e.target.value;
                                    if (v !== "custom") {
                                      setContractForm({ ...contractForm, tdsPreset: "custom", tdsRentPct: v });
                                    } else {
                                      setContractForm({ ...contractForm, tdsPreset: "custom" });
                                    }
                                  }}
                                  className="min-w-0 flex-1 px-2 py-1.5 rounded-lg border border-slate-300 bg-white font-semibold text-slate-800 text-xs outline-none focus:border-teal-600 truncate"
                                >
                                  <option value="10">10% (Sec 194-I)</option>
                                  <option value="5">5% (Sec 194-IB)</option>
                                  <option value="0">0% (Exempt)</option>
                                  <option value="custom">Custom %</option>
                                </select>
                                <input
                                  type="number"
                                  min="0"
                                  max="100"
                                  step="0.1"
                                  value={contractForm.tdsRentPct}
                                  onChange={(e) => setContractForm({ ...contractForm, tdsPreset: "custom", tdsRentPct: e.target.value })}
                                  className="w-14 shrink-0 px-2 py-1.5 rounded-lg border border-slate-300 bg-white font-mono font-bold text-xs text-center outline-none focus:border-teal-600"
                                />
                              </div>
                            </div>

                            <div className="min-w-0">
                              <label className="text-[10px] font-bold text-slate-600 block mb-1 truncate">
                                CAM / Maintenance TDS (%)
                              </label>
                              <div className="flex items-center gap-1.5 min-w-0">
                                <select
                                  value={["0", "2", "10"].includes(contractForm.tdsCamPct) ? contractForm.tdsCamPct : "custom"}
                                  onChange={(e) => {
                                    const v = e.target.value;
                                    if (v !== "custom") {
                                      setContractForm({ ...contractForm, tdsPreset: "custom", tdsCamPct: v });
                                    } else {
                                      setContractForm({ ...contractForm, tdsPreset: "custom" });
                                    }
                                  }}
                                  className="min-w-0 flex-1 px-2 py-1.5 rounded-lg border border-slate-300 bg-white font-semibold text-slate-800 text-xs outline-none focus:border-teal-600 truncate"
                                >
                                  <option value="0">0% (Exempt / No TDS)</option>
                                  <option value="2">2% (Sec 194-C)</option>
                                  <option value="10">10% (Sec 194-I)</option>
                                  <option value="custom">Custom %</option>
                                </select>
                                <input
                                  type="number"
                                  min="0"
                                  max="100"
                                  step="0.1"
                                  value={contractForm.tdsCamPct}
                                  onChange={(e) => setContractForm({ ...contractForm, tdsPreset: "custom", tdsCamPct: e.target.value })}
                                  className="w-14 shrink-0 px-2 py-1.5 rounded-lg border border-slate-300 bg-white font-mono font-bold text-xs text-center outline-none focus:border-teal-600"
                                />
                              </div>
                            </div>

                            <div className="min-w-0">
                              <label className="text-[10px] font-bold text-slate-600 block mb-1 truncate">
                                Parking TDS Rate (%)
                              </label>
                              <div className="flex items-center gap-1.5 min-w-0">
                                <select
                                  value={["0", "2", "10"].includes(contractForm.tdsParkingPct) ? contractForm.tdsParkingPct : "custom"}
                                  onChange={(e) => {
                                    const v = e.target.value;
                                    if (v !== "custom") {
                                      setContractForm({ ...contractForm, tdsPreset: "custom", tdsParkingPct: v });
                                    } else {
                                      setContractForm({ ...contractForm, tdsPreset: "custom" });
                                    }
                                  }}
                                  className="min-w-0 flex-1 px-2 py-1.5 rounded-lg border border-slate-300 bg-white font-semibold text-slate-800 text-xs outline-none focus:border-teal-600 truncate"
                                >
                                  <option value="0">0% (Exempt)</option>
                                  <option value="2">2% (Sec 194-C)</option>
                                  <option value="10">10% (Sec 194-I)</option>
                                  <option value="custom">Custom %</option>
                                </select>
                                <input
                                  type="number"
                                  min="0"
                                  max="100"
                                  step="0.1"
                                  value={contractForm.tdsParkingPct}
                                  onChange={(e) => setContractForm({ ...contractForm, tdsPreset: "custom", tdsParkingPct: e.target.value })}
                                  className="w-14 shrink-0 px-2 py-1.5 rounded-lg border border-slate-300 bg-white font-mono font-bold text-xs text-center outline-none focus:border-teal-600"
                                />
                              </div>
                            </div>
                          </div>
                        </>
                      )}
                    </div>

                    {/* Single Unified Real-Time Commercial Financial Summary (Fit-out + Steady-State) */}
                    <div className="p-4 rounded-2xl bg-gradient-to-br from-slate-900 to-slate-800 text-white shadow-md space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 border-b border-slate-700/80 pb-2">
                        <div className="flex items-center gap-2">
                          <Calculator size={15} className="text-teal-400" />
                          <span className="text-xs font-black uppercase tracking-wider text-teal-300">
                            Unified Real-Time Commercial Financial Summary
                          </span>
                        </div>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                          !summary.tdsPolicy.enabled || summary.steadyState.tdsTotal === 0
                            ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/30"
                            : "bg-teal-500/20 text-teal-300 border-teal-500/30"
                        }`}>
                          GST 18% • {tdsHeaderBadge}
                        </span>
                      </div>

                      {summary.fitoutPhase.active && (
                        <div className="p-2.5 rounded-xl bg-teal-950/60 border border-teal-700/60 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div>
                            <span className="text-[10px] font-black uppercase text-teal-300 block">
                              Fit-out Phase ({summary.fitoutDays} Days{summary.fitoutPhase.fitoutEndDate ? `: ${formatDisplayDateInr(contractForm.startDate)} → ${formatDisplayDateInr(summary.fitoutPhase.fitoutEndDate)}` : ""})
                            </span>
                            <span className="text-[11px] text-slate-300">
                              Base Rent: <strong>₹0 (Waived)</strong> • CAM:{" "}
                              <strong>
                                {summary.camPayableDuringFitout
                                  ? `₹${formatInr(summary.fitoutPhase.monthlyCam)}/mo (+18% GST)`
                                  : "Waived (₹0)"}
                              </strong>
                              {summary.rcdDate && ` • Rent starts (RCD): ${formatDisplayDateInr(summary.rcdDate)}`}
                            </span>
                          </div>
                          <div className="text-right shrink-0">
                            <span className="text-[10px] text-slate-400 block">Fit-out Net Payable</span>
                            <span className="text-sm font-mono font-black text-teal-300">
                              ₹{formatInr(summary.fitoutPhase.monthlyNetReceivable)}/mo
                            </span>
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                        <div className="bg-slate-800/80 p-2.5 rounded-xl border border-slate-700">
                          <span className="text-[10px] text-slate-400 font-semibold block">Monthly Base Rent</span>
                          <span className="text-sm font-mono font-black text-white">₹{formatInr(summary.steadyState.baseRent)}</span>
                        </div>
                        <div className="bg-slate-800/80 p-2.5 rounded-xl border border-slate-700">
                          <span className="text-[10px] text-slate-400 font-semibold block">
                            Monthly CAM {contractForm.camType === "Included" ? "(Included)" : ""}
                          </span>
                          <span className="text-sm font-mono font-black text-white">₹{formatInr(summary.steadyState.cam)}</span>
                        </div>
                        <div className="bg-slate-800/80 p-2.5 rounded-xl border border-slate-700">
                          <span className="text-[10px] text-slate-400 font-semibold block">Parking ({carPaidCount} Car, {bikePaidCount} Bike)</span>
                          <span className="text-sm font-mono font-black text-white">₹{formatInr(summary.steadyState.parking)}</span>
                        </div>
                        <div className="bg-slate-800/80 p-2.5 rounded-xl border border-slate-700">
                          <span className="text-[10px] text-slate-400 font-semibold block">Subtotal (Excl. GST)</span>
                          <span className="text-sm font-mono font-black text-teal-300">₹{formatInr(summary.steadyState.subtotalExclGst)}</span>
                        </div>
                      </div>

                      <div className="pt-2 border-t border-slate-700/80 grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
                        <div>
                          <span className="text-[10px] text-slate-400 block">+ GST (18%)</span>
                          <span className="text-xs font-mono font-bold text-amber-300">+₹{formatInr(summary.steadyState.gstAmount)}</span>
                        </div>
                        <div>
                          <span className="text-[10px] text-slate-400 block">Gross Invoice Total</span>
                          <span className="text-xs font-mono font-bold text-white">₹{formatInr(summary.steadyState.grossInclGst)}</span>
                        </div>
                        <div>
                          <span className="text-[10px] text-slate-400 block">- TDS Deducted</span>
                          <span className={`text-xs font-mono font-bold ${summary.steadyState.tdsTotal === 0 ? "text-emerald-300" : "text-rose-300"}`}>
                            {summary.steadyState.tdsTotal === 0 ? "₹0 (Exempt)" : `-₹${formatInr(summary.steadyState.tdsTotal)}`}
                          </span>
                          {summary.steadyState.tdsTotal > 0 && (
                            <span className="text-[9px] text-slate-400 block">
                              {[
                                summary.steadyState.tdsRent > 0 ? `Rent ₹${formatInr(summary.steadyState.tdsRent)}` : null,
                                summary.steadyState.tdsCam > 0 ? `CAM ₹${formatInr(summary.steadyState.tdsCam)}` : null,
                                summary.steadyState.tdsParking > 0 ? `Park ₹${formatInr(summary.steadyState.tdsParking)}` : null,
                              ].filter(Boolean).join(" + ")}
                            </span>
                          )}
                        </div>
                        <div>
                          <span className="text-[10px] text-teal-400 font-bold block">Net Monthly Receivable</span>
                          <span className="text-sm font-mono font-black text-emerald-400">₹{formatInr(summary.steadyState.netReceivable)}</span>
                        </div>
                        <div>
                          <span className="text-[10px] text-slate-400 block">Security Deposit (IFRSD)</span>
                          <span className="text-sm font-mono font-black text-white">₹{formatInr(summary.securityDeposit)}</span>
                        </div>
                      </div>
                    {contractForm.electricityBillingType === "sub_metered" && (
                      <div className="pt-2 border-t border-slate-700/80 flex flex-wrap items-center justify-between text-[11px] text-amber-300">
                        <span className="flex items-center gap-1 font-semibold">
                          <Zap size={12} className="text-amber-400" />
                          <span>Electricity: Sub-Metered on Actuals</span>
                        </span>
                        <span className="font-mono text-[10px] text-slate-300">
                          {contractForm.gridRatePerKwh || contractForm.dgBackupRatePerKwh
                            ? [
                                contractForm.gridRatePerKwh ? `Grid: ₹${contractForm.gridRatePerKwh}/kWh` : null,
                                contractForm.dgBackupRatePerKwh ? `DG Backup: ₹${contractForm.dgBackupRatePerKwh}/kWh` : null,
                              ]
                                .filter(Boolean)
                                .join(" • ")
                            : "Tariff rates not entered yet"}
                        </span>
                      </div>
                    )}
                    {contractForm.electricityBillingType === "fixed_monthly" && fixedUtil > 0 && (
                      <div className="pt-2 border-t border-slate-700/80 flex items-center justify-between text-[11px] text-amber-300">
                        <span className="flex items-center gap-1 font-semibold">
                          <Zap size={12} className="text-amber-400" />
                          <span>Fixed Monthly Utility</span>
                        </span>
                        <span className="font-mono text-xs text-emerald-300">₹{formatInr(fixedUtil)}/mo</span>
                      </div>
                    )}
                  </div>
                  </div>
                );
              })()}

              {/* Contract Action Buttons & PDF Download & Next Step (§17, §20) */}
              <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setActiveTab("tenant")}
                  className="px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold transition cursor-pointer flex items-center justify-center gap-1.5 shadow-2xs self-start sm:self-auto"
                >
                  <span>← Back to Tenants</span>
                </button>

                <div className="flex items-center gap-2 flex-wrap justify-end">
                  {/* Download Contract PDF Button */}
                  <button
                    type="button"
                    onClick={() => {
                      if (!isOwnerSubscribed && !checkIsOwnerSubscribed()) {
                        setSubscriptionGateReason("Download Official Formatted Lease Contract PDF");
                        setSubscriptionGateModalOpen(true);
                        return;
                      }
                      // Generate and download full commercial deed
                      const activeBldg = buildingsList.find((b) => b.id === contractForm.buildingId);
                      const activeSpc = displaySpaces.find((s) => s.id === contractForm.spaceId);
                      downloadLeaseContractPdf({
                        landlordName: propForm.spvName || propForm.contactName || "Commercial Property Owner",
                        landlordAddress: propForm.address || propForm.city || "",
                        landlordPan: propForm.panNumber || "",
                        landlordGstin: propForm.gstin || "",
                        tenantName: tenantForm.companyName || "Lessee Organization",
                        tenantTradeName: tenantForm.tradeName || "",
                        tenantCompanyType: tenantForm.companyType,
                        tenantCin: tenantForm.cinNumber || "",
                        tenantPan: tenantForm.pan || "",
                        tenantGstin: tenantForm.gst || "",
                        tenantAddress: tenantForm.billingAddress || "",
                        signatoryName: tenantForm.signatoryName || "Authorized Signatory",
                        signatoryDesignation: tenantForm.signatoryDesignation || "Director",
                        propertyName: propForm.propertyName || "Commercial Property",
                        buildingName: activeBldg?.name,
                        floorName: selectedTenantFloor === "all" ? "Entire Building (All Floors)" : selectedTenantFloor === "0" ? "Ground Floor" : formatFloorName(Number(selectedTenantFloor)),
                        spaceName: activeSpc?.name || "Demised Commercial Suite",
                        chargeableAreaSqft: Number(contractForm.areaSqft) || 0,
                        monthlyRent: Number(contractForm.monthlyRent) || 0,
                        ratePerSqft: Number(contractForm.ratePerSqft) || undefined,
                        camMonthly: Number(contractForm.camMonthly) || undefined,
                        camRatePerSqft: Number(contractForm.camRate) || undefined,
                        securityDeposit: Number(contractForm.securityDeposit) || 0,
                        securityDepositMonths: undefined,
                        startDate: contractForm.startDate || "",
                        endDate: contractForm.endDate || "",
                        lockInMonths: contractForm.lockInMonths !== "" ? Number(contractForm.lockInMonths) : undefined,
                        noticePeriodDays: contractForm.noticeDays !== "" ? Number(contractForm.noticeDays) : undefined,
                        fitoutPeriodDays: contractForm.fitoutDays !== "" ? Number(contractForm.fitoutDays) : undefined,
                        escalationPct: contractForm.escalationPct !== "" ? Number(contractForm.escalationPct) : 0,
                        escalationFrequency: contractForm.escalationFrequency,
                        billingEntity: contractForm.billingEntity || undefined,
                        paymentDueDate: contractForm.paymentTerms || undefined,
                        stampDutySharing: contractForm.stampDutySharing || undefined,
                      }, isOwnerSubscribed && checkIsOwnerSubscribed());
                      showToast("✓ Commercial Lease Deed generated & opened for printing/PDF!");
                    }}
                    className="px-4 py-2.5 rounded-xl border border-teal-300 bg-white hover:bg-teal-50 text-teal-800 text-xs font-bold transition shadow-2xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileText size={14} className="text-[#0F8B7D]" />
                    <span>Download Contract PDF</span>
                    {!isOwnerSubscribed && (
                      <span className="text-[10px] font-black bg-amber-100 text-amber-800 px-1.5 py-0.2 rounded border border-amber-300">
                        PRO
                      </span>
                    )}
                  </button>

                  {/* Option A: Assign 3rd Party Manager */}
                  <button
                    type="button"
                    onClick={(e) => handleSaveContract(e, "delegate")}
                    disabled={loading}
                    className="px-4 py-2.5 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-bold transition cursor-pointer flex items-center gap-1"
                  >
                    <span>Assign 3rd Party Manager →</span>
                  </button>

                  {/* Option B: Self-Managed / Complete Onboarding */}
                  <button
                    type="button"
                    onClick={(e) => handleSaveContract(e, "finish")}
                    disabled={loading}
                    className="px-5 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7367] text-white text-xs font-black uppercase tracking-wider transition shadow-sm flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    {loading ? <Loader2 size={13} className="animate-spin" /> : <ShieldCheck size={14} />}
                    <span>Save Contract &amp; Finish ✓</span>
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* ════════════════ TAB 5: THIRD-PARTY MANAGEMENT ASSIGNMENT ════════════════ */}
          {activeTab === "delegation" && (
            <form onSubmit={handleSaveDelegation} className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-2 border-b border-slate-100 gap-1">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-black text-slate-800 uppercase tracking-wider">
                      {shouldSkipSpaceStep
                        ? "Step 4: Assign Property Management to Third Party"
                        : "Step 5: Assign Property Management to Third Party"}
                    </span>
                    <span className="text-[10px] font-black text-teal-700 bg-teal-50 px-2 py-0.5 rounded border border-teal-200 uppercase tracking-wider">
                      Post-Contract Delegation
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Assign daily commercial operations, tenant relations, and billing oversight to an external agency or facility manager with granular controls.
                  </p>
                </div>
                <span className="text-[11px] font-semibold text-slate-600 bg-slate-100 px-2.5 py-1 rounded-lg border border-slate-200 self-start sm:self-auto">
                  Step {shouldSkipSpaceStep ? 4 : 5} of {shouldSkipSpaceStep ? 4 : 5}
                </span>
              </div>

              {/* Latest Generated Manager Invite Banner (§20 Subscription Gated) */}
              {latestManagerInvite && (
                <div className="p-4 rounded-2xl bg-gradient-to-r from-teal-50 to-emerald-50 border border-teal-200 text-xs animate-in fade-in space-y-3">
                  <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-2.5">
                      <div className="w-9 h-9 rounded-xl bg-[#0F8B7D] text-white flex items-center justify-center shrink-0 mt-0.5">
                        <UserCheck size={16} />
                      </div>
                      <div>
                        <div className="font-bold text-teal-950 flex items-center gap-1.5">
                          <span>Management Delegated: {latestManagerInvite.name}</span>
                          <span className="text-[10px] font-bold text-teal-700 bg-white/90 px-1.5 py-0.5 rounded border border-teal-200">
                            {latestManagerInvite.email}
                          </span>
                        </div>
                        <p className="text-[11px] text-teal-800 mt-0.5">
                          Assigned for <span className="font-bold">{latestManagerInvite.propertyName}</span>.
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Subscription Check for Sharable Link */}
                  {isOwnerSubscribed || checkIsOwnerSubscribed() ? (
                    <div className="p-2.5 rounded-xl bg-white border border-teal-200 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2">
                      <input
                        type="text"
                        readOnly
                        value={latestManagerInvite.link}
                        className="text-[11px] font-mono text-slate-700 bg-slate-50 px-2.5 py-1.5 rounded-lg border border-slate-200 flex-1 truncate"
                      />
                      <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(latestManagerInvite.link);
                            setCopiedManagerInvite(true);
                            showToast("✓ Management invitation link copied to clipboard!");
                            setTimeout(() => setCopiedManagerInvite(false), 2500);
                          }}
                          className="px-3 py-1.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7367] text-white font-bold text-xs shadow-sm flex items-center gap-1.5 shrink-0 cursor-pointer transition"
                        >
                          {copiedManagerInvite ? <Check size={13} /> : <Copy size={13} />}
                          <span>{copiedManagerInvite ? "Copied!" : "Copy Link"}</span>
                        </button>
                        <a
                          href={(() => {
                            const cleanPhone = formatPhoneForWhatsApp(latestManagerInvite.phone);
                            const msg = `Hi ${latestManagerInvite.name}, you have been assigned to manage ${latestManagerInvite.propertyName} on OfficeX. Access your management console here: ${latestManagerInvite.link}`;
                            return `https://api.whatsapp.com/send?${cleanPhone ? `phone=${cleanPhone}&` : ""}text=${encodeURIComponent(msg)}`;
                          })()}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-sm flex items-center gap-1.5 shrink-0 cursor-pointer transition"
                        >
                          <MessageCircle size={13} />
                          <span>WhatsApp</span>
                        </a>
                        <a
                          href={`mailto:${latestManagerInvite.email}?subject=${encodeURIComponent(
                            `Property Management Access - ${latestManagerInvite.propertyName}`
                          )}&body=${encodeURIComponent(
                            `Hi ${latestManagerInvite.name},\n\nYou have been assigned as property manager for ${latestManagerInvite.propertyName}.\n\nPlease activate your access using the link below:\n${latestManagerInvite.link}\n\nBest regards,\nOfficeX Commercial Asset Management`
                          )}`}
                          className="px-2.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-sm flex items-center gap-1.5 shrink-0 cursor-pointer transition"
                        >
                          <Mail size={13} />
                          <span>Email</span>
                        </a>
                      </div>
                    </div>
                  ) : (
                    <div className="relative p-3 rounded-xl bg-slate-100 border border-slate-300 overflow-hidden">
                      <div className="filter blur-xs select-none opacity-40">
                        <span className="font-mono text-xs text-slate-800">https://officex.ai/invite?role=pm_company&mgr=Authorized&access=••••••••••••••••</span>
                      </div>
                      <div className="absolute inset-0 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-between px-4 py-2">
                        <div className="flex items-center gap-2 text-white">
                          <Lock size={15} className="text-amber-400 shrink-0" />
                          <span className="text-xs font-bold">Pro Subscription required to share manager invite links</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setSubscriptionGateReason("Share Manager Activation Link via WhatsApp/Email");
                            setSubscriptionGateModalOpen(true);
                          }}
                          className="px-3 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-900 text-xs font-black shadow cursor-pointer transition"
                        >
                          Subscribe Now
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Form Fields Container */}
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-4 text-xs">
                {/* 1. Property to Assign */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-bold text-slate-700 block">
                      Target Commercial Asset <span className="text-rose-500">*</span>
                    </label>
                    {(contractForm.propertyId || propForm.existingPropId || propForm.propertyName) && (
                      <span className="text-[10px] font-bold text-teal-800 bg-teal-50 px-2 py-0.5 rounded border border-teal-200">
                        Scoped to Current Onboarding
                      </span>
                    )}
                  </div>
                  {(() => {
                    const activeScopedPropId = contractForm.propertyId || propForm.existingPropId || delegationForm.propertyId;
                    const matchedProp = propertiesList.find((p) => p.id === activeScopedPropId);
                    const scopedPropName = matchedProp?.name || propForm.propertyName || delegationForm.propertyName || "Current Commercial Asset";
                    
                    // If in current setup workflow, scope exclusively to the active property
                    const isScoped = Boolean(activeScopedPropId || propForm.propertyName);
                    const optionsToDisplay = isScoped
                      ? [{ id: activeScopedPropId || "current_asset", name: scopedPropName }]
                      : propertiesList;

                    return (
                      <select
                        value={activeScopedPropId || ""}
                        disabled={isScoped && optionsToDisplay.length === 1}
                        onChange={(e) => {
                          const selId = e.target.value;
                          const selProp = propertiesList.find((p) => p.id === selId);
                          setDelegationForm((prev) => ({
                            ...prev,
                            propertyId: selId,
                            propertyName: selProp?.name || (selId === propForm.existingPropId ? propForm.propertyName : prev.propertyName),
                          }));
                        }}
                        className={`w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold focus:border-[#0F8B7D] outline-none ${
                          isScoped && optionsToDisplay.length === 1 ? "bg-slate-100/90 text-slate-700 cursor-not-allowed" : "cursor-pointer"
                        }`}
                      >
                        {optionsToDisplay.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                        {!isScoped && propertiesList.length === 0 && <option value="">No properties registered</option>}
                      </select>
                    );
                  })()}
                </div>

                {/* 2. Management Model / Entity Type */}
                <div>
                  <label className="font-bold text-slate-700 block mb-1">
                    Management Model / Entity Type <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={delegationForm.managerType}
                    onChange={(e) => setDelegationForm({ ...delegationForm, managerType: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold focus:border-[#0F8B7D] outline-none cursor-pointer"
                  >
                    <option value="pm_company">Third-Party Property Management Company (Colliers / CBRE / JLL / Cushman / Local PM)</option>
                    <option value="facility_mgmt">Facilities Management Firm (Sodexo / BVG / ISS / In-house Facility Lead)</option>
                    <option value="msp">Managed Space Provider / Coworking Operator</option>
                    <option value="individual_manager">Designated Property Manager / Operations Lead</option>
                  </select>
                </div>

                {/* 3. Contact Details */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">
                      Assignee / Manager / Company Name <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Knight Frank PM Services"
                      value={delegationForm.managerName}
                      onChange={(e) => setDelegationForm({ ...delegationForm, managerName: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold focus:border-[#0F8B7D] outline-none"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">
                      Manager Work Email <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="email"
                      required
                      placeholder="operations@pmcompany.com"
                      value={delegationForm.managerEmail}
                      onChange={(e) => setDelegationForm({ ...delegationForm, managerEmail: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium focus:border-[#0F8B7D] outline-none"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">
                      Manager WhatsApp / Contact Phone <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="tel"
                      required
                      placeholder="+91 98450 11223"
                      value={delegationForm.managerPhone}
                      onChange={(e) => setDelegationForm({ ...delegationForm, managerPhone: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium focus:border-[#0F8B7D] outline-none"
                    />
                  </div>
                </div>

                {/* 4. Role Authorization Level */}
                <div className="pt-2 border-t border-slate-200">
                  <label className="font-bold text-slate-700 block mb-2">Role Authorization Level</label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <label
                      className={`p-3 rounded-xl border flex items-start gap-2.5 cursor-pointer transition ${
                        delegationForm.managerUserRole === "property_manager"
                          ? "bg-teal-50 border-[#0F8B7D]"
                          : "bg-white border-slate-200"
                      }`}
                    >
                      <input
                        type="radio"
                        name="managerUserRole"
                        value="property_manager"
                        checked={delegationForm.managerUserRole === "property_manager"}
                        onChange={() => setDelegationForm({ ...delegationForm, managerUserRole: "property_manager" })}
                        className="mt-0.5 accent-[#0F8B7D]"
                      />
                      <div>
                        <span className="font-bold text-slate-900 block">Property Operations Lead</span>
                        <span className="text-[11px] text-slate-500">Day-to-day operations, maintenance logging, tenant service requests.</span>
                      </div>
                    </label>
                    <label
                      className={`p-3 rounded-xl border flex items-start gap-2.5 cursor-pointer transition ${
                        delegationForm.managerUserRole === "org_admin"
                          ? "bg-teal-50 border-[#0F8B7D]"
                          : "bg-white border-slate-200"
                      }`}
                    >
                      <input
                        type="radio"
                        name="managerUserRole"
                        value="org_admin"
                        checked={delegationForm.managerUserRole === "org_admin"}
                        onChange={() => setDelegationForm({ ...delegationForm, managerUserRole: "org_admin" })}
                        className="mt-0.5 accent-[#0F8B7D]"
                      />
                      <div>
                        <span className="font-bold text-slate-900 block">Asset Executive / Co-Admin</span>
                        <span className="text-[11px] text-slate-500">Full commercial authority across billing, contracts, and audit runs.</span>
                      </div>
                    </label>
                  </div>
                </div>

                {/* 5. Granular Permissions & Rights Matrix */}
                <div className="pt-3 border-t border-slate-200 space-y-3">
                  <div>
                    <label className="font-black text-slate-800 text-xs uppercase tracking-wider block">
                      Enforceable Delegation Rights &amp; Operational Guardrails
                    </label>
                    <p className="text-[11px] text-slate-500">
                      Authorise specific commercial rights. Actions not checked here are strictly locked and prohibited in the manager console.
                    </p>
                  </div>

                  {/* Quick Select All / Grant Full Access Toggle */}
                  {(() => {
                    const allKeys = [
                      "canEnrollTenants",
                      "canDraftContracts",
                      "contractExecution",
                      "canTerminateLeases",
                      "billingRuns",
                      "concessions",
                      "canRecordOfflinePayments",
                      "depositRefunds",
                      "canDemarcateSpaces",
                      "canLogCAM",
                      "canManageTickets",
                      "canExportRentRoll",
                    ];
                    const isAllSelected = allKeys.every((k) => Boolean((delegationForm.managerRights as any)[k]));

                    const toggleAll = (val: boolean) => {
                      const updated: any = { ...delegationForm.managerRights };
                      for (const k of allKeys) {
                        updated[k] = val;
                      }
                      setDelegationForm({
                        ...delegationForm,
                        managerRights: updated,
                      });
                    };

                    const assigneeLabel = delegationForm.managerName.trim()
                      ? `"${delegationForm.managerName.trim()}"`
                      : "Third-Party Assignee";

                    return (
                      <div className="flex items-center justify-between p-3 rounded-xl bg-teal-50/80 border border-teal-200">
                        <label className="flex items-center gap-2.5 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={isAllSelected}
                            onChange={(e) => toggleAll(e.target.checked)}
                            className="w-4 h-4 rounded accent-[#0F8B7D]"
                          />
                          <div>
                            <span className="font-bold text-slate-900 text-xs block">
                              Grant Full Unrestricted Access to {assigneeLabel}
                            </span>
                            <span className="text-[11px] text-teal-800">
                              Enables all 12 commercial, billing, lease &amp; facility permissions in 1 click
                            </span>
                          </div>
                        </label>
                        <button
                          type="button"
                          onClick={() => toggleAll(!isAllSelected)}
                          className="text-xs font-bold text-[#0F8B7D] hover:underline px-2 py-1 rounded-lg hover:bg-teal-100/50 transition cursor-pointer shrink-0"
                        >
                          {isAllSelected ? "Deselect All" : "Select All"}
                        </button>
                      </div>
                    );
                  })()}

                  <div className="space-y-2.5">
                    {/* Category A: Lease & Tenant Authority */}
                    <div>
                      <span className="text-[10px] font-bold text-teal-800 uppercase tracking-wider block mb-1.5">
                        Lease &amp; Tenant Authority
                      </span>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                        <label className="flex items-center gap-2 p-2 rounded-lg bg-white border border-slate-200 hover:border-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean((delegationForm.managerRights as any).canEnrollTenants)}
                            onChange={(e) =>
                              setDelegationForm({
                                ...delegationForm,
                                managerRights: { ...delegationForm.managerRights, canEnrollTenants: e.target.checked } as any,
                              })
                            }
                            className="rounded accent-[#0F8B7D]"
                          />
                          <span className="text-slate-800 font-medium">Onboard &amp; Register Corporate Tenants</span>
                        </label>

                        <label className="flex items-center gap-2 p-2 rounded-lg bg-white border border-slate-200 hover:border-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean((delegationForm.managerRights as any).canDraftContracts)}
                            onChange={(e) =>
                              setDelegationForm({
                                ...delegationForm,
                                managerRights: { ...delegationForm.managerRights, canDraftContracts: e.target.checked } as any,
                              })
                            }
                            className="rounded accent-[#0F8B7D]"
                          />
                          <span className="text-slate-800 font-medium">Draft Lease Agreements &amp; Proposals</span>
                        </label>

                        <label className="flex items-center gap-2 p-2 rounded-lg bg-white border border-slate-200 hover:border-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={delegationForm.managerRights.contractExecution}
                            onChange={(e) =>
                              setDelegationForm({
                                ...delegationForm,
                                managerRights: { ...delegationForm.managerRights, contractExecution: e.target.checked },
                              })
                            }
                            className="rounded accent-[#0F8B7D]"
                          />
                          <span className="text-slate-800 font-medium">Execute &amp; Modify Binding Leases</span>
                        </label>

                        <label className="flex items-center gap-2 p-2 rounded-lg bg-white border border-slate-200 hover:border-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean((delegationForm.managerRights as any).canTerminateLeases)}
                            onChange={(e) =>
                              setDelegationForm({
                                ...delegationForm,
                                managerRights: { ...delegationForm.managerRights, canTerminateLeases: e.target.checked } as any,
                              })
                            }
                            className="rounded accent-[#0F8B7D]"
                          />
                          <span className="text-slate-800 font-medium">Issue Lease Eviction / Termination Notices</span>
                        </label>
                      </div>
                    </div>

                    {/* Category B: Commercial Billing & Financial Rights */}
                    <div>
                      <span className="text-[10px] font-bold text-teal-800 uppercase tracking-wider block mb-1.5">
                        Billing &amp; Financial Operations
                      </span>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                        <label className="flex items-center gap-2 p-2 rounded-lg bg-white border border-slate-200 hover:border-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={delegationForm.managerRights.billingRuns}
                            onChange={(e) =>
                              setDelegationForm({
                                ...delegationForm,
                                managerRights: { ...delegationForm.managerRights, billingRuns: e.target.checked },
                              })
                            }
                            className="rounded accent-[#0F8B7D]"
                          />
                          <span className="text-slate-800 font-medium">Generate Monthly Invoices &amp; Billing Runs</span>
                        </label>

                        <label className="flex items-center gap-2 p-2 rounded-lg bg-white border border-slate-200 hover:border-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={delegationForm.managerRights.concessions}
                            onChange={(e) =>
                              setDelegationForm({
                                ...delegationForm,
                                managerRights: { ...delegationForm.managerRights, concessions: e.target.checked },
                              })
                            }
                            className="rounded accent-[#0F8B7D]"
                          />
                          <span className="text-slate-800 font-medium">Grant Rent Concessions / Waivers / Credit Notes</span>
                        </label>

                        <label className="flex items-center gap-2 p-2 rounded-lg bg-white border border-slate-200 hover:border-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean((delegationForm.managerRights as any).canRecordOfflinePayments)}
                            onChange={(e) =>
                              setDelegationForm({
                                ...delegationForm,
                                managerRights: { ...delegationForm.managerRights, canRecordOfflinePayments: e.target.checked } as any,
                              })
                            }
                            className="rounded accent-[#0F8B7D]"
                          />
                          <span className="text-slate-800 font-medium">Record Manual Offline Payments (NEFT / RTGS)</span>
                        </label>

                        <label className="flex items-center gap-2 p-2 rounded-lg bg-white border border-slate-200 hover:border-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={delegationForm.managerRights.depositRefunds}
                            onChange={(e) =>
                              setDelegationForm({
                                ...delegationForm,
                                managerRights: { ...delegationForm.managerRights, depositRefunds: e.target.checked },
                              })
                            }
                            className="rounded accent-[#0F8B7D]"
                          />
                          <span className="text-slate-800 font-medium">Approve Security Deposit Refunds &amp; Deductions</span>
                        </label>
                      </div>
                    </div>

                    {/* Category C: Facility Operations & Asset Layout */}
                    <div>
                      <span className="text-[10px] font-bold text-teal-800 uppercase tracking-wider block mb-1.5">
                        Facility Operations &amp; Space Layout
                      </span>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                        <label className="flex items-center gap-2 p-2 rounded-lg bg-white border border-slate-200 hover:border-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean((delegationForm.managerRights as any).canDemarcateSpaces)}
                            onChange={(e) =>
                              setDelegationForm({
                                ...delegationForm,
                                managerRights: { ...delegationForm.managerRights, canDemarcateSpaces: e.target.checked } as any,
                              })
                            }
                            className="rounded accent-[#0F8B7D]"
                          />
                          <span className="text-slate-800 font-medium">Demarcate, Merge &amp; Split Suites</span>
                        </label>

                        <label className="flex items-center gap-2 p-2 rounded-lg bg-white border border-slate-200 hover:border-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean((delegationForm.managerRights as any).canLogCAM)}
                            onChange={(e) =>
                              setDelegationForm({
                                ...delegationForm,
                                managerRights: { ...delegationForm.managerRights, canLogCAM: e.target.checked } as any,
                              })
                            }
                            className="rounded accent-[#0F8B7D]"
                          />
                          <span className="text-slate-800 font-medium">Log CAM Meters &amp; Utility Expenses</span>
                        </label>

                        <label className="flex items-center gap-2 p-2 rounded-lg bg-white border border-slate-200 hover:border-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean((delegationForm.managerRights as any).canManageTickets)}
                            onChange={(e) =>
                              setDelegationForm({
                                ...delegationForm,
                                managerRights: { ...delegationForm.managerRights, canManageTickets: e.target.checked } as any,
                              })
                            }
                            className="rounded accent-[#0F8B7D]"
                          />
                          <span className="text-slate-800 font-medium">Resolve Tenant Helpdesk &amp; Work Orders</span>
                        </label>

                        <label className="flex items-center gap-2 p-2 rounded-lg bg-white border border-slate-200 hover:border-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean((delegationForm.managerRights as any).canExportRentRoll)}
                            onChange={(e) =>
                              setDelegationForm({
                                ...delegationForm,
                                managerRights: { ...delegationForm.managerRights, canExportRentRoll: e.target.checked } as any,
                              })
                            }
                            className="rounded accent-[#0F8B7D]"
                          />
                          <span className="text-slate-800 font-medium">Export Rent Roll &amp; Tax Registers</span>
                        </label>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              {/* Inline Step Error Alert (RR-04) */}
              {stepError?.tab === "tenant" && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
                  <AlertCircle size={15} className="shrink-0 text-rose-600" />
                  <span>{stepError.text}</span>
                </div>
              )}

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setActiveTab("contract")}
                  className="text-xs font-bold text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  ← Back to Lease Contract
                </button>

                <div className="flex items-center gap-2">
                  {!isOwnerSubscribed && !checkIsOwnerSubscribed() ? (
                    <button
                      type="button"
                      onClick={() => {
                        setSubscriptionGateReason("Assign Property Management to External Agency");
                        setSubscriptionGateModalOpen(true);
                      }}
                      className="px-5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black uppercase tracking-wider transition shadow-sm flex items-center gap-1.5 cursor-pointer"
                    >
                      <Lock size={13} />
                      <span>Subscribe to Assign Management</span>
                    </button>
                  ) : (
                    <button
                      type="submit"
                      className="px-5 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7367] text-white text-xs font-black uppercase tracking-wider transition shadow-sm flex items-center gap-1.5 cursor-pointer"
                    >
                      <UserCheck size={13} />
                      <span>Assign Management &amp; Generate Link</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      if (typeof window !== "undefined") {
                        localStorage.setItem("officex_rentroll_onboarded", "true");
                        localStorage.setItem("officex_onboarding_completed", "1");
                        sessionStorage.setItem("officex_onboarding_completed", "1");
                        document.cookie = "officex_onboarding_completed=1; path=/; max-age=2592000; SameSite=Lax";
                      }
                      clearWizardDraft();
                      resetPropertyForm();
                      onClose();
                      onSuccess?.();
                    }}
                    className="px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-black uppercase tracking-wider transition shadow-sm flex items-center gap-1.5 cursor-pointer"
                  >
                    <Check size={13} />
                    <span>Finish &amp; Complete Setup ✓</span>
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>

        {/* ──── AGREEMENT VARIANCE REVIEW MODAL (POPUP) ──── */}
        <AgreementVarianceModal
          isOpen={varianceModalOpen}
          onClose={() => setVarianceModalOpen(false)}
          fileName={pendingAgreementFile}
          differences={agreementDifferences}
          onKeepCurrent={() => {
            setVarianceModalOpen(false);
            showToast("Kept user-entered details unchanged without modifying form.");
          }}
          onApplyAgreement={(selectedKeys) => {
            setVarianceModalOpen(false);
            if (pendingAgreementData) {
              applyAgreementTerms(pendingAgreementData, agreementDifferences, selectedKeys);
            }
          }}
        />

        {/* ──── BULK EXCEL IMPORTER MODAL ──── */}
        <RentRollExcelImporterModal
          isOpen={excelImporterOpen}
          onClose={() => setExcelImporterOpen(false)}
          onSuccess={() => {
            setExcelImporterOpen(false);
            showToast("✓ Excel portfolio data imported successfully!");
            onClose(); // Close the hierarchy/property setup wizard so the user sees the Property Registry
            onSuccess?.();
          }}
        />

        {/* ──── SUBSCRIPTION REQUIRED MODAL (§20 & Portfolio Area Floor Rule) ──── */}
        {subscriptionGateModalOpen && (() => {
          const effectivePortfolioSqft = Math.max(totalPortfolioSqft, 1000);
          const userEnteredSqft = subscribeSqftInput > 0 ? subscribeSqftInput : effectivePortfolioSqft;
          const isBelowPortfolio = userEnteredSqft < effectivePortfolioSqft;
          const currentChosenSqft = Math.max(userEnteredSqft, effectivePortfolioSqft);
          const ratePerSqft = 1.0;
          const discountPct = subscribeBillingMonths === 12 ? 20 : subscribeBillingMonths === 6 ? 10 : subscribeBillingMonths === 4 ? 7 : subscribeBillingMonths === 2 ? 3 : 0;
          const minMonthlyPayable = Math.round(effectivePortfolioSqft * ratePerSqft);
          const minCyclePayable = Math.round(minMonthlyPayable * subscribeBillingMonths * (1 - discountPct / 100));
          const monthlyEst = Math.round(currentChosenSqft * ratePerSqft);
          const chosenCyclePayable = Math.round(monthlyEst * subscribeBillingMonths * (1 - discountPct / 100));

          return (
            <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
              <div className="bg-white rounded-3xl max-w-lg w-full p-6 space-y-4 shadow-2xl border border-slate-200 animate-in fade-in zoom-in-95 text-center my-8">
                <div className="w-14 h-14 rounded-2xl bg-teal-50 border border-teal-200 text-[#0F8B7D] flex items-center justify-center mx-auto shadow-xs">
                  <Lock size={26} />
                </div>
                <div className="space-y-1">
                  <h3 className="font-black text-lg text-slate-900">Commercial Pro Subscription Required</h3>
                  <p className="text-xs text-slate-600 font-medium">
                    {subscriptionGateReason || "This action requires an active Commercial Pro Subscription."}
                  </p>
                </div>

                {/* ──── HIGH-VISIBILITY MINIMUM AMOUNT PAYABLE CARD ──── */}
                <div className="p-4 rounded-2xl bg-gradient-to-br from-teal-50/90 to-emerald-50/90 border-2 border-[#0F8B7D] text-left space-y-3 shadow-xs">
                  <div className="flex items-center justify-between border-b border-teal-200/80 pb-2">
                    <div className="flex items-center gap-1.5 text-[#0F8B7D] font-black text-xs uppercase tracking-wider">
                      <Building2 size={15} />
                      <span>Minimum Payable (Based on Added Sq.Ft)</span>
                    </div>
                    <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-teal-700 text-white uppercase tracking-wider">
                      Scale Floor
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="bg-white p-2.5 rounded-xl border border-teal-200">
                      <span className="text-[10px] font-bold text-slate-500 block uppercase">Added Property Area</span>
                      <span className="text-sm font-black text-slate-900 font-mono">
                        {effectivePortfolioSqft.toLocaleString("en-IN")} Sq.Ft
                      </span>
                    </div>
                    <div className="bg-white p-2.5 rounded-xl border border-teal-200">
                      <span className="text-[10px] font-bold text-slate-500 block uppercase">Billing Rate</span>
                      <span className="text-sm font-black text-teal-800 font-mono">
                        ₹1.00 / sqft / mo
                      </span>
                    </div>
                  </div>

                  <div className="p-3 bg-white rounded-xl border border-teal-300 space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-slate-700">Minimum Monthly Equivalent:</span>
                      <span className="font-black text-slate-900 font-mono text-sm">
                        ₹{minMonthlyPayable.toLocaleString("en-IN")} / mo
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs pt-1.5 border-t border-slate-100">
                      <span className="font-black text-teal-950">
                        Minimum Total Payable ({subscribeBillingMonths === 12 ? "1 Year (365 Days)" : `${subscribeBillingMonths} Month${subscribeBillingMonths > 1 ? "s" : ""} (${subscribeBillingMonths * 30} Days)`}):
                      </span>
                      <span className="font-black text-[#0F8B7D] font-mono text-base">
                        ₹{minCyclePayable.toLocaleString("en-IN")}
                      </span>
                    </div>
                    <p className="text-[10px] text-slate-500 pt-0.5">
                      Calculation: {effectivePortfolioSqft.toLocaleString("en-IN")} Sq.Ft × ₹1.00/sq.ft × {subscribeBillingMonths} month{subscribeBillingMonths > 1 ? "s" : ""} {discountPct > 0 ? `(${discountPct}% discount applied)` : ""}
                    </p>
                  </div>
                </div>

                {/* Interactive Sq.Ft Capacity Selection */}
                <div className="p-4 rounded-2xl border border-slate-200 bg-white text-left space-y-3 text-xs">
                  <div className="flex items-center justify-between">
                    <label className="font-bold text-slate-800 block">
                      Choose Subscription Capacity (Sq.Ft) *
                    </label>
                    <span className="text-[10px] font-bold text-teal-700">
                      Min: {effectivePortfolioSqft.toLocaleString("en-IN")} Sq.Ft
                    </span>
                  </div>

                  <div className="relative">
                    <input
                      type="number"
                      min={effectivePortfolioSqft}
                      step={1000}
                      value={userEnteredSqft}
                      onChange={(e) => setSubscribeSqftInput(Number(e.target.value) || 0)}
                      className={`w-full px-3.5 py-2.5 rounded-xl border font-mono font-bold text-sm outline-none ${
                        isBelowPortfolio
                          ? "border-rose-400 bg-rose-50 text-rose-900 focus:border-rose-600"
                          : "border-slate-300 focus:border-[#0F8B7D] text-slate-900"
                      }`}
                      placeholder={`Min ${effectivePortfolioSqft.toLocaleString("en-IN")}`}
                    />
                    <span className="absolute right-3 top-2.5 font-bold text-slate-400 text-xs">
                      Sq.Ft
                    </span>
                  </div>

                  {isBelowPortfolio && (
                    <p className="text-[11px] font-bold text-rose-600 flex items-center gap-1">
                      <span>⚠️ Compulsory Minimum: You cannot subscribe below your total added property area ({effectivePortfolioSqft.toLocaleString("en-IN")} Sq.Ft).</span>
                    </p>
                  )}

                  {/* Quick Capacity Chips */}
                  <div className="flex items-center gap-1.5 flex-wrap pt-1">
                    <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider mr-1">Capacity:</span>
                    {[effectivePortfolioSqft, Math.round(effectivePortfolioSqft * 1.25), Math.round(effectivePortfolioSqft * 1.5), Math.round(effectivePortfolioSqft * 2)]
                      .filter((val, idx, arr) => arr.indexOf(val) === idx)
                      .slice(0, 4)
                      .map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setSubscribeSqftInput(preset)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                            userEnteredSqft === preset
                              ? "bg-[#0F8B7D] text-white shadow-2xs"
                              : "bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200"
                          }`}
                        >
                          {preset === effectivePortfolioSqft ? `Min: ${preset.toLocaleString("en-IN")}` : preset.toLocaleString("en-IN")} Sq.Ft
                        </button>
                      ))}
                  </div>

                  {/* Duration Selector */}
                  <div className="pt-2">
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="font-bold text-slate-800 text-[11px]">Select Subscription Duration:</span>
                      {discountPct > 0 && (
                        <span className="text-[10px] font-black bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full">
                          Save {discountPct}%
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                      {[
                        { months: 1, days: "30 Days", label: "1 Month", discount: 0 },
                        { months: 2, days: "60 Days", label: "2 Months", discount: 3 },
                        { months: 4, days: "120 Days", label: "4 Months", discount: 7 },
                        { months: 6, days: "180 Days", label: "6 Months", discount: 10 },
                        { months: 12, days: "365 Days", label: "1 Year", discount: 20 },
                      ].map((d) => (
                        <button
                          key={d.months}
                          type="button"
                          onClick={() => {
                            setSubscribeBillingMonths(d.months);
                            setSubscribeBillingCycle(d.months === 12 ? "annual" : "monthly");
                          }}
                          className={`p-2 rounded-xl border text-center transition cursor-pointer flex flex-col items-center justify-center ${
                            subscribeBillingMonths === d.months
                              ? "border-[#0F8B7D] bg-teal-50 text-slate-900 ring-1 ring-teal-500 font-black"
                              : "border-slate-200 hover:bg-slate-50 text-slate-700"
                          }`}
                        >
                          <span className="text-[11px] font-bold">{d.label}</span>
                          <span className={`text-[9px] font-bold px-1.5 py-0.2 rounded-full mt-0.5 ${
                            subscribeBillingMonths === d.months ? "bg-teal-600 text-white" : "bg-slate-100 text-slate-600"
                          }`}>
                            {d.days}
                          </span>
                          <span className={`text-[8.5px] mt-0.5 ${d.discount > 0 ? "text-emerald-700 font-extrabold" : "text-slate-400 font-medium"}`}>
                            {d.discount > 0 ? `${d.discount}% OFF` : "Standard"}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-600">Total for Selected Capacity:</span>
                    <span className="font-black text-slate-900 font-mono text-sm">
                      ₹{chosenCyclePayable.toLocaleString("en-IN")} ({subscribeBillingMonths === 12 ? "365 Days" : `${subscribeBillingMonths * 30} Days`})
                    </span>
                  </div>
                </div>

                {/* Action Buttons */}
                <div className="flex flex-col sm:flex-row items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setSubscriptionGateModalOpen(false)}
                    className="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-slate-200 text-slate-600 text-xs font-bold hover:bg-slate-50 cursor-pointer"
                  >
                    Close
                  </button>

                  <button
                    type="button"
                    disabled={isBelowPortfolio || subscribeLoading}
                    onClick={async () => {
                      setSubscribeLoading(true);
                      try {
                        const email =
                          (typeof window !== "undefined" &&
                            (localStorage.getItem("officex_user_email") || sessionStorage.getItem("officex_user_email"))) ||
                          "owner@commercial.com";

                        await fetch("/api/subscription/status", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            email,
                            plan: "pro",
                            plan_name: "Rent Roll & Financial Pro Suite",
                            billing_cycle: subscribeBillingMonths === 12 ? "annual" : subscribeBillingMonths === 6 ? "half_yearly" : subscribeBillingMonths === 4 ? "4_months" : subscribeBillingMonths === 2 ? "bimonthly" : "monthly",
                            duration_months: subscribeBillingMonths,
                            amount: chosenCyclePayable,
                          }),
                        }).catch(() => {});

                        if (typeof window !== "undefined") {
                          localStorage.setItem("officex_subscription", "active");
                          localStorage.setItem("officex_owner_subscribed", "true");
                          localStorage.setItem("officex_rentroll_subscribed", "true");
                          localStorage.setItem("officex_subscription_status", "active");
                          localStorage.setItem("officex_subscribed_sqft", String(currentChosenSqft));
                          localStorage.setItem("officex_rentroll_onboarded", "true");
                          localStorage.setItem("officex_onboarding_completed", "1");
                          sessionStorage.setItem("officex_onboarding_completed", "1");
                          document.cookie = "officex_onboarding_completed=1; path=/; max-age=2592000; SameSite=Lax";
                        }
                        setIsOwnerSubscribed(true);
                        setSubscribedCapacity(currentChosenSqft);
                        setSubscriptionGateModalOpen(false);
                        showToast(`✓ Subscribed successfully! Paid ₹${chosenCyclePayable.toLocaleString("en-IN")} (Min ₹${minCyclePayable.toLocaleString("en-IN")} on ${effectivePortfolioSqft.toLocaleString("en-IN")} Sq.Ft). Pro features unlocked.`);
                      } catch {
                        showToast("Subscription activation encountered an issue", "error");
                      } finally {
                        setSubscribeLoading(false);
                      }
                    }}
                    className="w-full sm:flex-1 py-3 rounded-xl bg-[#0F8B7D] hover:bg-[#0c7367] text-white text-xs font-black uppercase tracking-wider transition shadow cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1.5"
                  >
                    {subscribeLoading ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={14} />}
                    <span>Pay Minimum ₹{chosenCyclePayable.toLocaleString("en-IN")} ({currentChosenSqft.toLocaleString("en-IN")} Sq.Ft) →</span>
                  </button>
                </div>

                <div className="pt-1 text-center">
                  <a
                    href={`/pricing?min_sqft=${totalPortfolioSqft}`}
                    onClick={() => setSubscriptionGateModalOpen(false)}
                    className="text-[11px] font-bold text-teal-800 hover:text-teal-950 underline cursor-pointer"
                  >
                    Need enterprise procurement or multi-asset pilot? View Pricing &amp; Custom Proposals →
                  </a>
                </div>
              </div>
            </div>
          );
        })()}
      </div>
    </div>
  );
}
