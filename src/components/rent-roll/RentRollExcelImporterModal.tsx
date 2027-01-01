"use client";

import React, { useState, useRef, useEffect } from "react";
import * as XLSX from "xlsx";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import {
  validatePanFormat,
  validateGstinFormat,
  validateCinFormat,
  validatePincodeFormat,
  validatePhoneFormat,
} from "@/db/validation";
import {
  FileSpreadsheet,
  Upload,
  Download,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  ArrowLeft,
  X,
  Loader2,
  Table,
  Check,
  Building2,
  Users,
  FileText,
  Sparkles,
} from "lucide-react";

interface RentRollExcelImporterModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

interface ColumnMapping {
  // Property & Landlord Details
  propertyName: string;
  propertyType: string;
  propertyAddress: string;
  city: string;
  state: string;
  pincode: string;
  landlordSpv: string;
  landlordPan: string;
  landlordGstin: string;
  // Tower, Floor & Space Hierarchy
  buildingName: string;
  buildingAreaSqft: string;
  propertyAreaSqft: string;
  floor: string;
  unitNumber: string;
  spaceType: string;
  areaSqft: string;
  carpetAreaSqft: string;
  builtUpAreaSqft: string;
  superAreaSqft: string;
  assetClass: string;
  leaseGroupKey: string;
  parentHeadLeaseCode: string;
  depositMonths: string;
  topUpOnEscalation: string;
  seats: string;
  // Tenant Master & Legal Metadata
  tenantName: string;
  tradeName: string;
  tenantPan: string;
  tenantGstin: string;
  tenantCin: string;
  tenantAddress: string;
  signatoryName: string;
  tenantEmail: string;
  tenantPhone: string;
  // Commercial Lease Terms & Financials
  leaseType: string;
  billingModel: string;
  startDate: string;
  possessionDate: string;
  rcdDate: string;
  endDate: string;
  monthlyRent: string;
  mgRent: string;
  turnoverPct: string;
  camRate: string;
  securityDeposit: string;
  rentFreeDays: string;
  lockInMonths: string;
  noticePeriodMonths: string;
  escalationPct: string;
  escalationFrequencyMonths: string;
}

const TARGET_FIELDS: Array<{
  key: keyof ColumnMapping;
  label: string;
  required: boolean;
  category: "Property & Landlord" | "Tower, Floor & Unit" | "Tenant Master" | "Commercial Lease Terms";
  hints: string[];
}> = [
  // 1. Property & Landlord
  {
    key: "propertyName",
    label: "Property / Asset Name",
    required: true,
    category: "Property & Landlord",
    hints: ["property", "asset", "building name", "property name", "project name"],
  },
  {
    key: "propertyType",
    label: "Property Type (Office/Retail/etc.)",
    required: false,
    category: "Property & Landlord",
    hints: ["property type", "asset type", "usage", "type"],
  },
  {
    key: "propertyAddress",
    label: "Property Address",
    required: false,
    category: "Property & Landlord",
    hints: ["property address", "premise address", "site address", "location address"],
  },
  {
    key: "city",
    label: "City",
    required: false,
    category: "Property & Landlord",
    hints: ["city", "location", "town"],
  },
  {
    key: "state",
    label: "State",
    required: false,
    category: "Property & Landlord",
    hints: ["state", "province"],
  },
  {
    key: "pincode",
    label: "Pincode / Postal Code",
    required: false,
    category: "Property & Landlord",
    hints: ["pincode", "pin code", "postal code", "zip", "zip code"],
  },
  {
    key: "landlordSpv",
    label: "Landlord SPV / Entity Name",
    required: false,
    category: "Property & Landlord",
    hints: ["landlord", "spv", "landlord spv", "lessor", "owning entity", "owner name", "landlord entity"],
  },
  {
    key: "landlordPan",
    label: "Landlord PAN",
    required: false,
    category: "Property & Landlord",
    hints: ["landlord pan", "lessor pan", "owner pan"],
  },
  {
    key: "landlordGstin",
    label: "Landlord GSTIN",
    required: false,
    category: "Property & Landlord",
    hints: ["landlord gstin", "lessor gstin", "owner gstin", "landlord gst"],
  },

  // 2. Tower, Floor & Space Hierarchy
  {
    key: "buildingName",
    label: "Tower / Wing / Block",
    required: false,
    category: "Tower, Floor & Unit",
    hints: ["tower", "wing", "block", "building", "tower name", "bldg"],
  },
  {
    key: "buildingAreaSqft",
    label: "Declared Building Area (Sq.Ft)",
    required: false,
    category: "Tower, Floor & Unit",
    hints: ["building area", "tower area", "total building area", "declared building area"],
  },
  {
    key: "propertyAreaSqft",
    label: "Declared Property Area (Sq.Ft)",
    required: false,
    category: "Property & Landlord",
    hints: ["property area", "total property area", "declared property area", "campus area"],
  },
  {
    key: "floor",
    label: "Floor / Level",
    required: false,
    category: "Tower, Floor & Unit",
    hints: ["floor", "level", "storey", "flr", "floor number", "floor level"],
  },
  {
    key: "unitNumber",
    label: "Unit / Suite / Space #",
    required: false,
    category: "Tower, Floor & Unit",
    hints: ["unit", "space", "suite", "office", "door", "unit number", "space id", "demised premises"],
  },
  {
    key: "spaceType",
    label: "Unit / Asset Class (Suite/Shed/Shop/Desk)",
    required: false,
    category: "Tower, Floor & Unit",
    hints: ["space type", "unit type", "asset class", "shed", "shop", "warehouse"],
  },
  {
    key: "areaSqft",
    label: "Chargeable Area (Sq.Ft)",
    required: false,
    category: "Tower, Floor & Unit",
    hints: ["area", "sqft", "sq ft", "chargeable", "chargeable area", "leasable area", "area sqft"],
  },
  {
    key: "carpetAreaSqft",
    label: "Carpet Area (Sq.Ft)",
    required: false,
    category: "Tower, Floor & Unit",
    hints: ["carpet area", "carpet sqft", "carpet"],
  },
  {
    key: "builtUpAreaSqft",
    label: "Built-up Area (Sq.Ft)",
    required: false,
    category: "Tower, Floor & Unit",
    hints: ["built up", "built-up", "builtup area", "built up area"],
  },
  {
    key: "superAreaSqft",
    label: "Super Built-up Area (Sq.Ft)",
    required: false,
    category: "Tower, Floor & Unit",
    hints: ["super built", "super area", "sba"],
  },
  {
    key: "assetClass",
    label: "Asset Class (Office/Retail/Industrial/Flex/Parking)",
    required: false,
    category: "Tower, Floor & Unit",
    hints: ["asset class", "category", "use type", "segment"],
  },
  {
    key: "leaseGroupKey",
    label: "Multi-Unit Lease Group Key",
    required: false,
    category: "Commercial Lease Terms",
    hints: ["lease group", "group key", "multi unit", "contract group"],
  },
  {
    key: "parentHeadLeaseCode",
    label: "Parent Head-Lease Code",
    required: false,
    category: "Commercial Lease Terms",
    hints: ["head lease", "parent lease", "master lease", "parent contract"],
  },
  {
    key: "depositMonths",
    label: "Security Deposit (Months)",
    required: false,
    category: "Commercial Lease Terms",
    hints: ["deposit months", "sd months", "ifrsd months"],
  },
  {
    key: "topUpOnEscalation",
    label: "Top-up Deposit on Escalation (Yes/No)",
    required: false,
    category: "Commercial Lease Terms",
    hints: ["top up", "top-up", "sd top up", "escalation top up"],
  },
  {
    key: "seats",
    label: "Workstations / Seats",
    required: false,
    category: "Tower, Floor & Unit",
    hints: ["seats", "desks", "workstations", "seat count", "capacity"],
  },

  // 3. Tenant Master & Legal Metadata
  {
    key: "tenantName",
    label: "Tenant Company Name (Blank = Vacant Unit)",
    required: false,
    category: "Tenant Master",
    hints: ["tenant", "company", "occupant", "lessee", "client", "tenant company", "tenant name", "lessee name"],
  },
  {
    key: "tradeName",
    label: "Trade Name / Brand",
    required: false,
    category: "Tenant Master",
    hints: ["trade name", "brand", "brand name", "dba"],
  },
  {
    key: "tenantPan",
    label: "Tenant PAN",
    required: false,
    category: "Tenant Master",
    hints: ["tenant pan", "lessee pan", "pan", "pan number", "pan no"],
  },
  {
    key: "tenantGstin",
    label: "Tenant GSTIN",
    required: false,
    category: "Tenant Master",
    hints: ["tenant gstin", "lessee gstin", "gstin", "gst", "gst number", "gst no"],
  },
  {
    key: "tenantCin",
    label: "Tenant CIN Number",
    required: false,
    category: "Tenant Master",
    hints: ["cin", "cin number", "corporate id", "cin no", "corporate identification"],
  },
  {
    key: "tenantAddress",
    label: "Tenant Registered Billing Address",
    required: false,
    category: "Tenant Master",
    hints: ["tenant address", "billing address", "registered address", "lessee address"],
  },
  {
    key: "signatoryName",
    label: "Authorized Signatory / Contact Person",
    required: false,
    category: "Tenant Master",
    hints: ["signatory", "signatory name", "contact person", "authorized signatory", "representative", "contact name"],
  },
  {
    key: "tenantEmail",
    label: "Contact Email",
    required: false,
    category: "Tenant Master",
    hints: ["email", "contact email", "mail", "tenant email"],
  },
  {
    key: "tenantPhone",
    label: "Contact Mobile / Phone",
    required: false,
    category: "Tenant Master",
    hints: ["phone", "mobile", "contact number", "tenant phone", "contact mobile"],
  },

  // 4. Commercial Lease Terms & Financials
  {
    key: "leaseType",
    label: "Lease Type (Lease / Leave & Licence / Managed Office)",
    required: false,
    category: "Commercial Lease Terms",
    hints: ["lease type", "contract type", "agreement type", "tenancy type", "licence type"],
  },
  {
    key: "startDate",
    label: "Lease Start Date",
    required: false,
    category: "Commercial Lease Terms",
    hints: ["lease start date", "start date", "lease start", "start_date", "from date", "valid from", "agreement date"],
  },
  {
    key: "possessionDate",
    label: "Possession / Handover Date",
    required: false,
    category: "Commercial Lease Terms",
    hints: ["possession date", "handover date", "possession", "handover"],
  },
  {
    key: "rcdDate",
    label: "Rent Commencement Date (RCD)",
    required: false,
    category: "Commercial Lease Terms",
    hints: ["rent commencement date rcd", "rent commencement date", "rent commencement", "rcd date", "rcd"],
  },
  {
    key: "endDate",
    label: "Lease End Date",
    required: false,
    category: "Commercial Lease Terms",
    hints: ["lease end date", "end date", "lease end", "end_date", "expiry date", "expiry", "valid till", "valid to", "to date"],
  },
  {
    key: "monthlyRent",
    label: "Monthly Base Rent (₹)",
    required: false,
    category: "Commercial Lease Terms",
    hints: ["monthly rent", "monthly base rent", "base rent", "total rent", "monthly amount", "rent"],
  },
  {
    key: "mgRent",
    label: "MG Rent / Minimum Guarantee (₹)",
    required: false,
    category: "Commercial Lease Terms",
    hints: ["mg rent", "minimum guarantee", "min guarantee", "minimum guaranteed rent", "mg"],
  },
  {
    key: "turnoverPct",
    label: "Turnover / Revenue Share (%)",
    required: false,
    category: "Commercial Lease Terms",
    hints: ["turnover share", "turnover pct", "turnover rent", "revenue share", "rev share", "turnover"],
  },
  {
    key: "camRate",
    label: "CAM Rate (₹/sqft)",
    required: false,
    category: "Commercial Lease Terms",
    hints: ["cam rate", "cam", "maintenance", "opex", "cam psf", "maintenance rate"],
  },
  {
    key: "securityDeposit",
    label: "Security Deposit (₹)",
    required: false,
    category: "Commercial Lease Terms",
    hints: ["security deposit", "deposit", "sd", "caution deposit"],
  },
  {
    key: "rentFreeDays",
    label: "Rent Free Days (Fitout)",
    required: false,
    category: "Commercial Lease Terms",
    hints: ["rent free days", "rent free", "fitout days", "fit-out period", "fitout period", "rent free period"],
  },
  {
    key: "lockInMonths",
    label: "Lock-in Period (Months)",
    required: false,
    category: "Commercial Lease Terms",
    hints: ["lock in period months", "lock in months", "lock in period", "lock in", "lock-in", "lockin"],
  },
  {
    key: "noticePeriodMonths",
    label: "Notice Period (Months)",
    required: false,
    category: "Commercial Lease Terms",
    hints: ["notice period months", "notice period", "notice months", "notice"],
  },
  {
    key: "escalationPct",
    label: "Annual Escalation (%)",
    required: false,
    category: "Commercial Lease Terms",
    hints: ["annual escalation", "escalation pct", "escalation %", "escalation", "hike", "step up"],
  },
  {
    key: "escalationFrequencyMonths",
    label: "Escalation Cycle (Months)",
    required: false,
    category: "Commercial Lease Terms",
    hints: ["escalation cycle months", "escalation frequency", "escalation cycle", "cycle months", "frequency months", "every months"],
  },
  {
    key: "billingModel",
    label: "Billing Basis (Fixed / Area / Seats)",
    required: false,
    category: "Commercial Lease Terms",
    hints: ["billing basis", "billing model", "rent basis", "charge basis", "pricing model"],
  },
];

const EMPTY_MAPPING: ColumnMapping = {
  propertyName: "",
  propertyType: "",
  propertyAddress: "",
  city: "",
  state: "",
  pincode: "",
  landlordSpv: "",
  landlordPan: "",
  landlordGstin: "",
  buildingName: "",
  buildingAreaSqft: "",
  propertyAreaSqft: "",
  floor: "",
  unitNumber: "",
  spaceType: "",
  areaSqft: "",
  carpetAreaSqft: "",
  builtUpAreaSqft: "",
  superAreaSqft: "",
  assetClass: "",
  leaseGroupKey: "",
  parentHeadLeaseCode: "",
  depositMonths: "",
  topUpOnEscalation: "",
  seats: "",
  tenantName: "",
  tradeName: "",
  tenantPan: "",
  tenantGstin: "",
  tenantCin: "",
  tenantAddress: "",
  signatoryName: "",
  tenantEmail: "",
  tenantPhone: "",
  leaseType: "",
  billingModel: "",
  startDate: "",
  possessionDate: "",
  rcdDate: "",
  endDate: "",
  monthlyRent: "",
  mgRent: "",
  turnoverPct: "",
  camRate: "",
  securityDeposit: "",
  rentFreeDays: "",
  lockInMonths: "",
  noticePeriodMonths: "",
  escalationPct: "",
  escalationFrequencyMonths: "",
};

function isRowDateValid(val: string): boolean {
  const s = String(val || "").trim();
  if (!s) return false;
  const iso = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (iso) {
    const [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }
  const dmy = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (dmy) {
    const [d, m, y] = [Number(dmy[1]), Number(dmy[2]), Number(dmy[3])];
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }
  const dmm = s.match(/^(\d{1,2})[-/.\s]([A-Za-z]{3,9})[-/.\s](\d{4})$/);
  if (dmm) {
    const map: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
    const m = map[dmm[2].slice(0, 3).toLowerCase()];
    const d = Number(dmm[1]);
    const y = Number(dmm[3]);
    if (!m) return false;
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }
  return false;
}

function toIsoDatePreview(v: string): string {
  const s = String(v || "").trim();
  const dmy = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  return s;
}

function getRowValidationError(r: any, allRows?: any[], rowIdx?: number): string | null {
  if (!String(r.propertyName || "").trim()) return "Missing Property Name";
  const areaVal = Number(r.areaSqft);
  if (!Number.isFinite(areaVal) || areaVal <= 0) return "Area must be > 0";
  if (areaVal > 50_000_000) return "Area exceeds maximum allowed (50M sq ft)";
  const carpetVal = r.carpetAreaSqft !== "" && r.carpetAreaSqft !== undefined ? Number(r.carpetAreaSqft) : 0;
  const builtUpVal = r.builtUpAreaSqft !== "" && r.builtUpAreaSqft !== undefined ? Number(r.builtUpAreaSqft) : 0;
  const superVal = r.superAreaSqft !== "" && r.superAreaSqft !== undefined ? Number(r.superAreaSqft) : 0;
  if (carpetVal > 0 && builtUpVal > 0 && carpetVal > builtUpVal * 1.001) {
    return `Carpet area (${carpetVal}) exceeds Built-up area (${builtUpVal})`;
  }
  if (builtUpVal > 0 && (superVal || areaVal) > 0 && builtUpVal > (superVal || areaVal) * 1.001) {
    return `Built-up area (${builtUpVal}) exceeds Super/Chargeable area (${superVal || areaVal})`;
  }
  if (carpetVal > 0 && superVal > 0 && carpetVal > superVal * 1.001) {
    return `Carpet area (${carpetVal}) exceeds Super area (${superVal})`;
  }
  if (r.camRate !== "" && r.camRate !== undefined && r.camRate !== null && Number(r.camRate) < 0) {
    return "CAM rate cannot be negative";
  }
  if (r.securityDeposit !== "" && r.securityDeposit !== undefined && r.securityDeposit !== null && Number(r.securityDeposit) < 0) {
    return "Security deposit cannot be negative";
  }
  if (r.pincode) {
    const pinRes = validatePincodeFormat(String(r.pincode).trim());
    if (!pinRes.isValid) return pinRes.message || "Invalid pincode";
  }
  if (r.landlordPan) {
    const lpRes = validatePanFormat(String(r.landlordPan).trim().toUpperCase());
    if (!lpRes.isValid) return `Landlord ${lpRes.message || "Invalid PAN format"}`;
  }
  if (r.landlordGstin) {
    const lgRes = validateGstinFormat(
      String(r.landlordGstin).trim().toUpperCase(),
      r.landlordPan ? String(r.landlordPan).trim().toUpperCase() : undefined
    );
    if (!lgRes.isValid) return `Landlord ${lgRes.message || "Invalid GSTIN format"}`;
  }
  const hasTenant = Boolean(String(r.tenantName || "").trim());
  if (!hasTenant) {
    if (!String(r.unitNumber || "").trim() && !String(r.floor || "").trim()) {
      return "Missing Tenant Name (or add Unit/Floor for vacant space)";
    }
    return null;
  }
  if (r.tenantPan) {
    const tpRes = validatePanFormat(String(r.tenantPan).trim().toUpperCase());
    if (!tpRes.isValid) return `Tenant ${tpRes.message || "Invalid PAN format"}`;
  }
  if (r.tenantGstin) {
    const tgRes = validateGstinFormat(
      String(r.tenantGstin).trim().toUpperCase(),
      r.tenantPan ? String(r.tenantPan).trim().toUpperCase() : undefined
    );
    if (!tgRes.isValid) return `Tenant ${tgRes.message || "Invalid GSTIN format"}`;
  }
  if (r.tenantCin) {
    const tcRes = validateCinFormat(String(r.tenantCin).trim().toUpperCase());
    if (!tcRes.isValid) return `Tenant ${tcRes.message || "Invalid CIN / LLPIN format"}`;
  }
  if (r.tenantEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(r.tenantEmail).trim())) {
    return "Invalid tenant email format";
  }
  if (r.tenantPhone) {
    const phRes = validatePhoneFormat(String(r.tenantPhone).trim());
    if (!phRes.isValid) return phRes.message || "Invalid 10-digit Indian phone number";
  }
  if (r.escalationPct !== "" && r.escalationPct !== undefined && r.escalationPct !== null) {
    const escNum = Number(r.escalationPct);
    if (!Number.isFinite(escNum) || escNum < 0 || escNum > 50) {
      return "Escalation % must be between 0 and 50";
    }
  }
  if (r.turnoverPct !== "" && r.turnoverPct !== undefined && r.turnoverPct !== null) {
    const tNum = Number(r.turnoverPct);
    if (!Number.isFinite(tNum) || tNum < 0 || tNum > 100) {
      return "Turnover / Revenue Share % must be between 0 and 100";
    }
  }
  const rawRent = r.monthlyRent;
  const rawMgRent = r.mgRent;
  const hasRent = rawRent !== "" && rawRent !== null && rawRent !== undefined && Number(rawRent) > 0 && !isNaN(Number(rawRent));
  const hasMgRent = rawMgRent !== "" && rawMgRent !== null && rawMgRent !== undefined && Number(rawMgRent) > 0 && !isNaN(Number(rawMgRent));
  if (!hasRent && !hasMgRent) {
    return "Monthly Rent (or MG Rent) must be > ₹0";
  }
  if (!isRowDateValid(r.startDate)) return `Invalid start date (${r.startDate || "blank"})`;
  if (!isRowDateValid(r.endDate)) return `Invalid end date (${r.endDate || "blank"})`;
  if (r.possessionDate && !isRowDateValid(r.possessionDate)) return `Invalid possession date (${r.possessionDate})`;
  if (r.rcdDate && !isRowDateValid(r.rcdDate)) return `Invalid RCD date (${r.rcdDate})`;
  const startIso = toIsoDatePreview(r.startDate);
  const endIso = toIsoDatePreview(r.endDate);
  if (endIso <= startIso) return "End date must be after Start date";
  if (r.rcdDate) {
    const rcdIso = toIsoDatePreview(r.rcdDate);
    if (rcdIso < startIso || rcdIso > endIso) {
      return `RCD (${rcdIso}) must be between Start (${startIso}) and End (${endIso})`;
    }
  }
  // Intra-batch unit overlap check (mirrors server validation)
  if (allRows && typeof rowIdx === "number" && String(r.unitNumber || "").trim()) {
    const propKey = String(r.propertyName || "").trim().toLowerCase();
    const bldgKey = String(r.buildingName || "Tower A").trim().toLowerCase();
    const unitKey = String(r.unitNumber || "").trim().toLowerCase();
    const isSeats = String(r.billingModel || "").toLowerCase().includes("seat") || Number(r.seats) > 0;
    const myTenant = String(r.tenantName || "").trim().toLowerCase();
    for (let j = 0; j < rowIdx; j++) {
      const other = allRows[j];
      if (!other || !String(other.tenantName || "").trim()) continue;
      if (String(other.propertyName || "").trim().toLowerCase() !== propKey) continue;
      if (String(other.buildingName || "Tower A").trim().toLowerCase() !== bldgKey) continue;
      if (String(other.unitNumber || "").trim().toLowerCase() !== unitKey) continue;
      if (!isRowDateValid(other.startDate) || !isRowDateValid(other.endDate)) continue;
      const oStart = toIsoDatePreview(other.startDate);
      const oEnd = toIsoDatePreview(other.endDate);
      if (oStart <= endIso && oEnd >= startIso) {
        if (isSeats && String(other.tenantName || "").trim().toLowerCase() !== myTenant) continue;
        return `Overlaps with Row ${j + 1} (${other.tenantName}: ${oStart} to ${oEnd}) on unit '${r.unitNumber}'`;
      }
    }
  }
  return null;
}

export default function RentRollExcelImporterModal({
  isOpen,
  onClose,
  onSuccess,
}: RentRollExcelImporterModalProps) {
  const [step, setStep] = useState<"upload" | "map" | "preview" | "importing" | "success">("upload");
  const [file, setFile] = useState<File | null>(null);
  const [rawRows, setRawRows] = useState<any[]>([]);
  const [availableColumns, setAvailableColumns] = useState<string[]>([]);
  const [mapping, setMapping] = useState<ColumnMapping>(EMPTY_MAPPING);
  const [importStats, setImportStats] = useState<any>(null);
  const [editableRows, setEditableRows] = useState<any[]>([]);
  const [previewSearch, setPreviewSearch] = useState<string>("");
  const [errorMsg, setErrorMsg] = useState<string>("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const submittingRef = useRef(false);
  const batchKeyRef = useRef<string>("");

  const resetImporter = () => {
    setStep("upload");
    setFile(null);
    setRawRows([]);
    setAvailableColumns([]);
    setMapping(EMPTY_MAPPING);
    setImportStats(null);
    setEditableRows([]);
    setPreviewSearch("");
    setErrorMsg("");
    submittingRef.current = false;
    batchKeyRef.current = "";
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  useEffect(() => {
    if (!isOpen) {
      resetImporter();
    }
  }, [isOpen]);

  if (!isOpen) return null;

  // Auto-detect best column matches (exact label/hint pass first to avoid substring collisions)
  const autoDetectMapping = (cols: string[]) => {
    const newMapping: any = {};
    const usedCols = new Set<string>();
    const normalizeExact = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, " ").replace(/\s+/g, " ").trim();

    // Pass 1: exact match against label or any hint
    for (const field of TARGET_FIELDS) {
      const exactMatch = cols.find((c) => {
        if (usedCols.has(c)) return false;
        const normCol = normalizeExact(c);
        const normLabel = normalizeExact(field.label);
        if (normCol === normLabel) return true;
        return field.hints.some((h) => normalizeExact(h) === normCol);
      });
      if (exactMatch) {
        newMapping[field.key] = exactMatch;
        usedCols.add(exactMatch);
      }
    }

    // Pass 2: fuzzy substring hints for remaining unmapped fields
    for (const field of TARGET_FIELDS) {
      if (newMapping[field.key]) continue;
      const match = cols.find((c) => {
        if (usedCols.has(c)) return false;
        const cleanCol = normalizeExact(c);
        if (
          (field.key === "startDate" || field.key === "endDate") &&
          (cleanCol.includes("tower") || cleanCol.includes("wing") || cleanCol.includes("block"))
        ) {
          return false;
        }
        if (field.key === "startDate" && (cleanCol.includes("commencement") || cleanCol.includes("rcd") || cleanCol.includes("possession"))) {
          return false;
        }
        if (field.key === "monthlyRent" && (cleanCol.includes("mg") || cleanCol.includes("guarantee") || cleanCol.includes("turnover"))) {
          return false;
        }
        if (field.key === "securityDeposit" && cleanCol.includes("month")) {
          return false;
        }
        if (field.key === "escalationPct" && (cleanCol.includes("cycle") || cleanCol.includes("freq") || cleanCol.includes("month"))) {
          return false;
        }
        if (field.key === "areaSqft" && (cleanCol.includes("carpet") || cleanCol.includes("built") || cleanCol.includes("super") || cleanCol.includes("building"))) {
          return false;
        }
        return field.hints.some((hint) => {
          const normHint = normalizeExact(hint);
          if (normHint.length <= 3) {
            return cleanCol.split(/\s+/).includes(normHint);
          }
          return cleanCol.includes(normHint) || (cleanCol.length >= 4 && normHint.includes(cleanCol));
        });
      });
      if (match) {
        newMapping[field.key] = match;
        usedCols.add(match);
      } else {
        newMapping[field.key] = "";
      }
    }
    setMapping(newMapping as ColumnMapping);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    setErrorMsg("");
    const selectedFile = e.target.files?.[0];
    if (!selectedFile) return;

    setFile(selectedFile);
    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const buffer = evt.target?.result as ArrayBuffer;
        const isCsv = selectedFile.name.toLowerCase().endsWith(".csv");
        let wb: XLSX.WorkBook;
        if (isCsv) {
          // Keep raw string cells on CSV so DD/MM/YYYY Indian dates are never silently swapped to US MM/DD/YYYY
          const text = new TextDecoder("utf-8").decode(new Uint8Array(buffer)).replace(/^\uFEFF/, "");
          wb = XLSX.read(text, { type: "string", raw: true });
        } else {
          wb = XLSX.read(buffer, { type: "array", cellDates: true });
        }
        const firstSheetName = wb.SheetNames[0];
        const ws = wb.Sheets[firstSheetName];
        const data: any[] = XLSX.utils.sheet_to_json(ws, { defval: "" });

        if (data.length === 0) {
          setErrorMsg("The selected Excel/CSV file is empty. Please upload a file with data rows.");
          return;
        }

        const cols = Object.keys(data[0] || {});
        setAvailableColumns(cols);
        setRawRows(data);
        autoDetectMapping(cols);
        batchKeyRef.current = `imp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        setStep("map");
      } catch (err: any) {
        setErrorMsg("Failed to read file: " + (err?.message || "Invalid spreadsheet"));
      }
    };
    reader.readAsArrayBuffer(selectedFile);
  };

  const handleDownloadTemplate = () => {
    const templateData = [
      {
        "Property Name": "Apex Tech Park",
        "Property Type": "Office",
        "Property Address": "Plot 101, SG Highway, Bodakdev",
        "City": "Ahmedabad",
        "State": "Gujarat",
        "Pincode": "380054",
        "Landlord SPV Name": "Apex Real Estate Developers LLP",
        "Landlord PAN": "AABCA1234F",
        "Landlord GSTIN": "24AABCA1234F1Z8",
        "Tower / Wing": "Tower A",
        "Declared Building Area (Sq.Ft)": 150000,
        "Floor": "4",
        "Unit / Space": "Suite 401",
        "Space Type": "Suite",
        "Asset Class": "Office",
        "Chargeable Area (Sq.Ft)": 15000,
        "Carpet Area (Sq.Ft)": 10500,
        "Built-up Area (Sq.Ft)": 12500,
        "Super Built-up Area (Sq.Ft)": 15000,
        "Seats / Workstations": 180,
        "Tenant Company Name": "Cognitive Cloud Technologies Pvt Ltd",
        "Trade Name": "Cognitive Cloud",
        "Tenant PAN": "AAACC1234F",
        "Tenant GSTIN": "24AAACC1234F1Z5",
        "Tenant CIN": "U72200GJ2020PTC112345",
        "Tenant Billing Address": "Suite 401, Apex Tech Park, SG Highway, Ahmedabad",
        "Contact Person": "Rajesh Sharma",
        "Contact Email": "facilities@cognitivecloud.com",
        "Contact Mobile": "9825012345",
        "Lease Type": "Lease",
        "Billing Basis": "Area",
        "Monthly Rent (₹)": 975000,
        "MG Rent (₹)": "",
        "Turnover Share (%)": "",
        "CAM Rate (₹/sqft)": 8.5,
        "Security Deposit (₹)": 5850000,
        "Security Deposit (Months)": 6,
        "Top-up on Escalation (Yes/No)": "Yes",
        "Lease Start Date": "2026-04-01",
        "Possession Date": "2026-04-01",
        "Rent Commencement Date (RCD)": "2026-05-31",
        "Lease End Date": "2031-03-31",
        "Rent Free Days": 60,
        "Lock-in Period (Months)": 24,
        "Notice Period (Months)": 3,
        "Annual Escalation (%)": 5,
        "Escalation Cycle (Months)": 12,
        "Lease Group Key": "",
        "Parent Head-Lease Code": "",
      },
      {
        "Property Name": "Apex Tech Park",
        "Property Type": "Retail",
        "Property Address": "Plot 101, SG Highway, Bodakdev",
        "City": "Ahmedabad",
        "State": "Gujarat",
        "Pincode": "380054",
        "Landlord SPV Name": "Apex Real Estate Developers LLP",
        "Landlord PAN": "AABCA1234F",
        "Landlord GSTIN": "24AABCA1234F1Z8",
        "Tower / Wing": "Retail Plaza",
        "Declared Building Area (Sq.Ft)": 150000,
        "Floor": "0",
        "Unit / Space": "Shop G-04",
        "Space Type": "Shop",
        "Asset Class": "Retail",
        "Chargeable Area (Sq.Ft)": 2500,
        "Carpet Area (Sq.Ft)": 1850,
        "Built-up Area (Sq.Ft)": 2100,
        "Super Built-up Area (Sq.Ft)": 2500,
        "Seats / Workstations": "",
        "Tenant Company Name": "Metro Lifestyle Retail India LLP",
        "Trade Name": "Metro Lifestyle",
        "Tenant PAN": "AABBM9876K",
        "Tenant GSTIN": "24AABBM9876K1Z3",
        "Tenant CIN": "AAA-1234",
        "Tenant Billing Address": "Shop G-04, Apex Tech Park, SG Highway, Ahmedabad",
        "Contact Person": "Priya Patel",
        "Contact Email": "admin@metrolifestyle.in",
        "Contact Mobile": "9898098765",
        "Lease Type": "Leave & Licence",
        "Billing Basis": "Fixed",
        "Monthly Rent (₹)": 350000,
        "MG Rent (₹)": 350000,
        "Turnover Share (%)": 8,
        "CAM Rate (₹/sqft)": 12,
        "Security Deposit (₹)": 2100000,
        "Security Deposit (Months)": 6,
        "Top-up on Escalation (Yes/No)": "No",
        "Lease Start Date": "2026-05-01",
        "Possession Date": "2026-05-01",
        "Rent Commencement Date (RCD)": "2026-05-31",
        "Lease End Date": "2031-04-30",
        "Rent Free Days": 30,
        "Lock-in Period (Months)": 36,
        "Notice Period (Months)": 3,
        "Annual Escalation (%)": 5,
        "Escalation Cycle (Months)": 12,
        "Lease Group Key": "",
        "Parent Head-Lease Code": "",
      },
    ];

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(templateData);
    ws["!cols"] = [
      { wch: 24 }, // Property Name
      { wch: 15 }, // Property Type
      { wch: 32 }, // Property Address
      { wch: 14 }, // City
      { wch: 14 }, // State
      { wch: 10 }, // Pincode
      { wch: 30 }, // Landlord SPV Name
      { wch: 15 }, // Landlord PAN
      { wch: 18 }, // Landlord GSTIN
      { wch: 14 }, // Tower / Wing
      { wch: 26 }, // Declared Building Area (Sq.Ft)
      { wch: 8 },  // Floor
      { wch: 15 }, // Unit / Space
      { wch: 13 }, // Space Type
      { wch: 13 }, // Asset Class
      { wch: 22 }, // Chargeable Area (Sq.Ft)
      { wch: 19 }, // Carpet Area (Sq.Ft)
      { wch: 20 }, // Built-up Area (Sq.Ft)
      { wch: 24 }, // Super Built-up Area (Sq.Ft)
      { wch: 20 }, // Seats / Workstations
      { wch: 36 }, // Tenant Company Name
      { wch: 20 }, // Trade Name
      { wch: 15 }, // Tenant PAN
      { wch: 19 }, // Tenant GSTIN
      { wch: 24 }, // Tenant CIN
      { wch: 36 }, // Tenant Billing Address
      { wch: 18 }, // Contact Person
      { wch: 28 }, // Contact Email
      { wch: 16 }, // Contact Mobile
      { wch: 18 }, // Lease Type
      { wch: 14 }, // Billing Basis
      { wch: 18 }, // Monthly Rent (₹)
      { wch: 14 }, // MG Rent (₹)
      { wch: 18 }, // Turnover Share (%)
      { wch: 18 }, // CAM Rate (₹/sqft)
      { wch: 20 }, // Security Deposit (₹)
      { wch: 24 }, // Security Deposit (Months)
      { wch: 26 }, // Top-up on Escalation (Yes/No)
      { wch: 16 }, // Lease Start Date
      { wch: 16 }, // Possession Date
      { wch: 28 }, // Rent Commencement Date (RCD)
      { wch: 16 }, // Lease End Date
      { wch: 15 }, // Rent Free Days
      { wch: 22 }, // Lock-in Period (Months)
      { wch: 20 }, // Notice Period (Months)
      { wch: 20 }, // Annual Escalation (%)
      { wch: 24 }, // Escalation Cycle (Months)
      { wch: 18 }, // Lease Group Key
      { wch: 22 }, // Parent Head-Lease Code
    ];
    XLSX.utils.book_append_sheet(wb, ws, "Rent Roll Template");
    XLSX.writeFile(wb, "OfficeX_RentRoll_Import_Template.xlsx");
  };

  const getMappedRows = () => {
    return rawRows.map((row) => {
      const getVal = (fieldKey: keyof ColumnMapping) => {
        const col = mapping[fieldKey];
        if (!col || row[col] === undefined) return "";
        const val = row[col];
        if (val instanceof Date && !isNaN(val.getTime())) {
          // Format using local calendar parts so IST midnight from SheetJS never shifts backward 1 day
          const y = val.getFullYear();
          const m = String(val.getMonth() + 1).padStart(2, "0");
          const d = String(val.getDate()).padStart(2, "0");
          return `${y}-${m}-${d}`;
        }
        const s = String(val).trim();
        // Parse explicit Indian DD/MM/YYYY or DD-MM-YYYY cleanly into YYYY-MM-DD
        const dmyMatch = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
        if (dmyMatch) {
          const dd = Number(dmyMatch[1]);
          const mm = Number(dmyMatch[2]);
          const yy = Number(dmyMatch[3]);
          if (dd >= 1 && dd <= 31 && mm >= 1 && mm <= 12) {
            return `${yy}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
          }
        }
        return s;
      };

      const getNum = (fieldKey: keyof ColumnMapping) => {
        const raw = getVal(fieldKey);
        if (!raw) return "";
        const str = raw.replace(/[^0-9.-]/g, "");
        const num = parseFloat(str);
        return isNaN(num) ? "" : num;
      };

      const getNumOrZero = (fieldKey: keyof ColumnMapping) => {
        const v = getNum(fieldKey);
        return typeof v === "number" ? v : 0;
      };

      return {
        propertyName: getVal("propertyName") || "",
        propertyType: getVal("propertyType") || "Office",
        propertyAddress: getVal("propertyAddress"),
        city: getVal("city") || "",
        state: getVal("state") || "",
        pincode: getVal("pincode"),
        landlordSpv: getVal("landlordSpv"),
        landlordPan: getVal("landlordPan"),
        landlordGstin: getVal("landlordGstin"),
        buildingName: getVal("buildingName") || "Tower A",
        buildingAreaSqft: getNum("buildingAreaSqft"),
        propertyAreaSqft: getNum("propertyAreaSqft"),
        floor: getVal("floor"),
        unitNumber: getVal("unitNumber") || "",
        spaceType: getVal("spaceType") || "",
        areaSqft: getNumOrZero("areaSqft"),
        carpetAreaSqft: getNum("carpetAreaSqft"),
        builtUpAreaSqft: getNum("builtUpAreaSqft"),
        superAreaSqft: getNum("superAreaSqft"),
        assetClass: getVal("assetClass"),
        leaseGroupKey: getVal("leaseGroupKey"),
        parentHeadLeaseCode: getVal("parentHeadLeaseCode"),
        depositMonths: getNum("depositMonths"),
        topUpOnEscalation: getVal("topUpOnEscalation"),
        seats: getNumOrZero("seats"),
        tenantName: getVal("tenantName"),
        tradeName: getVal("tradeName"),
        tenantPan: getVal("tenantPan"),
        tenantGstin: getVal("tenantGstin"),
        tenantCin: getVal("tenantCin"),
        tenantAddress: getVal("tenantAddress"),
        signatoryName: getVal("signatoryName"),
        tenantEmail: getVal("tenantEmail"),
        tenantPhone: getVal("tenantPhone"),
        leaseType: getVal("leaseType"),
        billingModel: getVal("billingModel"),
        monthlyRent: getNum("monthlyRent"),
        mgRent: getNum("mgRent"),
        turnoverPct: getNum("turnoverPct"),
        camRate: getNumOrZero("camRate"),
        securityDeposit: getNumOrZero("securityDeposit"),
        startDate: getVal("startDate"),
        possessionDate: getVal("possessionDate"),
        rcdDate: getVal("rcdDate"),
        endDate: getVal("endDate"),
        rentFreeDays: getNumOrZero("rentFreeDays"),
        lockInMonths: getNumOrZero("lockInMonths"),
        noticePeriodMonths: getNumOrZero("noticePeriodMonths"),
        escalationPct: getNumOrZero("escalationPct"),
        escalationFrequencyMonths: getNumOrZero("escalationFrequencyMonths") || 12,
      };
    });
  };

  const updatePreviewRow = (idx: number, field: string, value: string | number) => {
    setEditableRows((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, [field]: value } : row))
    );
  };

  const removePreviewRow = (idx: number) => {
    setEditableRows((prev) => prev.filter((_, i) => i !== idx));
  };

  const addBlankPreviewRow = () => {
    const first = editableRows[0];
    setEditableRows((prev) => [
      ...prev,
      {
        propertyName: first?.propertyName || "",
        propertyType: first?.propertyType || "Office",
        propertyAddress: first?.propertyAddress || "",
        city: first?.city || "",
        state: first?.state || "",
        pincode: first?.pincode || "",
        landlordSpv: first?.landlordSpv || "",
        landlordPan: "",
        landlordGstin: "",
        buildingName: first?.buildingName || "Tower A",
        floor: "",
        unitNumber: "",
        areaSqft: 0,
        tenantName: "",
        tradeName: "",
        tenantPan: "",
        tenantGstin: "",
        tenantCin: "",
        tenantAddress: "",
        signatoryName: "",
        tenantEmail: "",
        tenantPhone: "",
        monthlyRent: 0,
        camRate: 0,
        securityDeposit: 0,
        startDate: "",
        endDate: "",
        rentFreeDays: 0,
        lockInMonths: 12,
        noticePeriodMonths: 3,
        escalationPct: 5,
      },
    ]);
  };

  const handleStartImport = async () => {
    if (submittingRef.current) return;
    setErrorMsg("");
    const sourceRows = editableRows.length > 0 ? editableRows : getMappedRows();
    // Preserve both leased rows AND vacant space rows without a tenant (RR-48)
    const validRows = sourceRows.filter(
      (r) =>
        String(r.propertyName || "").trim() &&
        (String(r.tenantName || "").trim() || String(r.unitNumber || "").trim() || String(r.floor || "").trim())
    );
    if (validRows.length === 0) {
      setErrorMsg("No rows found. Please ensure Property Name and either Tenant Name or Unit/Floor are entered.");
      return;
    }

    submittingRef.current = true;
    setStep("importing");

    try {
      const res = await fetch("/api/rent-roll/bulk-import", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          rows: validRows,
          idempotencyKey: batchKeyRef.current || undefined,
        }),
      });

      const rawText = await res.text();
      let data: any = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        throw new Error(
          res.status >= 500
            ? `Server timed out or returned HTTP ${res.status}. No partial changes were committed.`
            : `Unexpected server response (HTTP ${res.status}).`
        );
      }

      if (!res.ok) {
        if (data?.stats?.warnings?.length) {
          throw new Error(data.stats.warnings.slice(0, 3).join(" | "));
        }
        throw new Error(data.message || data.error || "Bulk import failed");
      }

      setImportStats(data.stats);
      setStep("success");
    } catch (err: any) {
      setErrorMsg(err.message || "Failed to process import");
      setStep("preview");
    } finally {
      submittingRef.current = false;
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in">
      <div className="bg-white rounded-3xl border border-slate-200 w-full max-w-4xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Modal Header */}
        <div className="p-5 border-b border-slate-100 flex items-center justify-between bg-gradient-to-r from-teal-50/70 to-white">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-[#0D7B6C] text-white flex items-center justify-center shadow-xs">
              <FileSpreadsheet className="w-5 h-5 text-white" />
            </div>
            <div>
              <h3 className="text-base font-black text-slate-900">
                Rent Roll Smart Excel / CSV Bulk Importer
              </h3>
              <p className="text-xs text-slate-500">
                Upload existing portfolio spreadsheet, map columns visually, and import properties, spaces &amp; tenants in one click.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto flex-1 space-y-6">
          {errorMsg && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* STEP 1: UPLOAD */}
          {step === "upload" && (
            <div className="space-y-6">
              <div
                onClick={() => fileInputRef.current?.click()}
                className="p-8 border-2 border-dashed border-teal-300 hover:border-[#0D7B6C] rounded-3xl bg-teal-50/40 hover:bg-teal-50/80 transition text-center cursor-pointer space-y-3"
              >
                <div className="w-14 h-14 rounded-2xl bg-teal-100 text-[#0D7B6C] flex items-center justify-center mx-auto shadow-xs">
                  <Upload className="w-7 h-7" />
                </div>
                <div>
                  <h4 className="text-sm font-black text-slate-900">
                    Click to select or drag &amp; drop your Excel or CSV file
                  </h4>
                  <p className="text-xs text-slate-500 mt-1">
                    Supports .xlsx, .xls, and .csv files from Excel, Google Sheets, or Yardi/MRI exports.
                  </p>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </div>

              {/* Template Download Box */}
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <FileSpreadsheet className="w-6 h-6 text-[#0D7B6C] shrink-0" />
                  <div>
                    <h5 className="text-xs font-bold text-slate-900">
                      Need a pre-formatted Excel template?
                    </h5>
                    <p className="text-[11px] text-slate-500">
                      Download our ready-made template with all standard commercial Rent Roll columns and sample data.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadTemplate}
                  className="px-4 py-2 rounded-xl bg-white border border-teal-200 text-[#0D7B6C] hover:bg-teal-50 text-xs font-bold transition flex items-center gap-1.5 shadow-2xs shrink-0 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Sample Template</span>
                </button>
              </div>
            </div>
          )}

          {/* STEP 2: COLUMN MAPPING */}
          {step === "map" && (
            <div className="space-y-5">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-sm font-black text-slate-900">
                    Step 2: Map Columns from {file?.name}
                  </h4>
                  <p className="text-xs text-slate-500">
                    Match the column headers from your spreadsheet to OfficeX database fields. Standard columns are auto-detected.
                  </p>
                </div>
                <span className="text-xs font-bold text-teal-800 bg-teal-50 px-2.5 py-1 rounded-lg border border-teal-200">
                  {rawRows.length} rows detected
                </span>
              </div>

              {/* Grouped mapping by category */}
              <div className="space-y-5 max-h-[50vh] overflow-y-auto pr-1">
                {(
                  [
                    "Property & Landlord",
                    "Tower, Floor & Unit",
                    "Tenant Master",
                    "Commercial Lease Terms",
                  ] as const
                ).map((categoryName) => {
                  const categoryFields = TARGET_FIELDS.filter((f) => f.category === categoryName);
                  const mappedInCat = categoryFields.filter((f) => mapping[f.key]).length;

                  return (
                    <div key={categoryName} className="rounded-2xl border border-slate-200/80 bg-slate-50/50 p-3.5 space-y-3">
                      <div className="flex items-center justify-between pb-1.5 border-b border-slate-200/60">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-black uppercase tracking-wider text-slate-800">
                            {categoryName}
                          </span>
                          <span className="text-[10px] font-bold text-slate-500 bg-white px-2 py-0.5 rounded-full border border-slate-200">
                            {mappedInCat} of {categoryFields.length} mapped
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {categoryFields.map((field) => (
                          <div
                            key={field.key}
                            className="p-2.5 rounded-xl border border-slate-200 bg-white space-y-1 shadow-2xs"
                          >
                            <div className="flex items-center justify-between text-xs">
                              <label className="font-bold text-slate-800 truncate" title={field.label}>
                                {field.label} {field.required && <span className="text-rose-600">*</span>}
                              </label>
                              {mapping[field.key] ? (
                                <span className="text-[9px] text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded font-bold border border-emerald-200 shrink-0">
                                  Mapped
                                </span>
                              ) : field.required ? (
                                <span className="text-[9px] text-rose-700 bg-rose-50 px-1.5 py-0.5 rounded font-bold border border-rose-200 shrink-0">
                                  Required
                                </span>
                              ) : (
                                <span className="text-[9px] text-slate-400 shrink-0">Optional</span>
                              )}
                            </div>
                            <select
                              value={mapping[field.key] || ""}
                              onChange={(e) => setMapping({ ...mapping, [field.key]: e.target.value })}
                              className="w-full px-2 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-900 focus:border-[#0D7B6C] outline-none cursor-pointer bg-white"
                            >
                              <option value="">-- Do Not Import / Not in Sheet --</option>
                              {availableColumns.map((col) => (
                                <option key={col} value={col}>
                                  {col}
                                </option>
                              ))}
                            </select>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* STEP 3: EDITABLE PREVIEW */}
          {step === "preview" && (() => {
            const visibleRows = editableRows
              .map((r, idx) => ({ r, idx }))
              .filter(({ r }) => {
                if (!previewSearch.trim()) return true;
                const q = previewSearch.toLowerCase();
                return (
                  String(r.tenantName || "").toLowerCase().includes(q) ||
                  String(r.propertyName || "").toLowerCase().includes(q) ||
                  String(r.unitNumber || "").toLowerCase().includes(q)
                );
              });

            const totalMonthlyPortfolio = editableRows.reduce((sum, r) => {
              const rent = Number(r.monthlyRent) || Number(r.mgRent) || 0;
              const cam = (Number(r.camRate) || 0) * (Number(r.areaSqft) || 0);
              return sum + rent + cam;
            }, 0);

            const flaggedPreviewIssues = editableRows
              .map((r, idx) => ({
                idx,
                label: r.tenantName || r.unitNumber || r.propertyName || `Row ${idx + 1}`,
                error: getRowValidationError(r, editableRows, idx),
              }))
              .filter((x): x is { idx: number; label: string; error: string } => Boolean(x.error));

            return (
              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-black text-slate-900">
                      Step 3: Review &amp; Edit Imported Contracts ({editableRows.length} rows)
                    </h4>
                    <p className="text-xs text-slate-500">
                      Edit any cell inline before saving. Est. Monthly Portfolio Subtotal: <strong className="text-slate-900">₹{Math.round(totalMonthlyPortfolio).toLocaleString("en-IN")}</strong> + 18% GST
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={previewSearch}
                      onChange={(e) => setPreviewSearch(e.target.value)}
                      placeholder="Filter rows..."
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs outline-none focus:border-[#0D7B6C]"
                    />
                    <button
                      type="button"
                      onClick={addBlankPreviewRow}
                      className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer shrink-0"
                    >
                      + Add Row
                    </button>
                  </div>
                </div>

                {flaggedPreviewIssues.length > 0 && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 space-y-1">
                    <div className="font-bold flex items-center gap-1.5 text-rose-800">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>{flaggedPreviewIssues.length} row(s) have validation issues — fix inline or remove before importing (otherwise they will be skipped):</span>
                    </div>
                    <ul className="list-disc pl-5 text-[11px] text-rose-800/90 space-y-0.5 max-h-24 overflow-y-auto">
                      {flaggedPreviewIssues.map((issue) => (
                        <li key={issue.idx}>
                          <strong>Row {issue.idx + 1} ({issue.label}):</strong> {issue.error}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="border border-slate-200 rounded-2xl overflow-x-auto max-h-[52vh]">
                  <table className="w-full text-left text-[11px] border-collapse min-w-[1180px]">
                    <thead className="bg-slate-50 text-slate-700 font-bold border-b border-slate-200 sticky top-0 z-10">
                      <tr>
                        <th className="p-2 w-8">#</th>
                        <th className="p-2 min-w-[150px]">Property &amp; Unit</th>
                        <th className="p-2 min-w-[160px]">Tenant Company</th>
                        <th className="p-2 min-w-[115px]">PAN / GSTIN</th>
                        <th className="p-2 w-24">Area (sqft)</th>
                        <th className="p-2 w-28">Base Rent (₹)</th>
                        <th className="p-2 w-24">CAM (₹/sqft)</th>
                        <th className="p-2 w-28">Deposit (₹)</th>
                        <th className="p-2 min-w-[125px]">Start / End Date</th>
                        <th className="p-2 w-36">Fitout / Esc% / Lock</th>
                        <th className="p-2 w-32 text-right">Est. Monthly + GST</th>
                        <th className="p-2 w-10"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-medium text-slate-800">
                      {visibleRows.map(({ r, idx }) => {
                        const camTotal = Math.round((Number(r.camRate) || 0) * (Number(r.areaSqft) || 0) * 100) / 100;
                        const subTotal = (Number(r.monthlyRent) || Number(r.mgRent) || 0) + camTotal;
                        const grossEst = Math.round(subTotal * 1.18);
                        const rowError = getRowValidationError(r, editableRows, idx);

                        return (
                          <tr key={idx} className={rowError ? "bg-rose-50/70" : "hover:bg-teal-50/30"}>
                            <td className="p-2 font-mono text-slate-400">
                              <div>{idx + 1}</div>
                              {rowError && (
                                <span className="inline-block mt-1 px-1 py-0.5 rounded bg-rose-100 text-rose-800 text-[9px] font-bold leading-tight" title={rowError}>
                                  Err
                                </span>
                              )}
                            </td>
                            <td className="p-2 space-y-1">
                              <input
                                type="text"
                                value={r.propertyName}
                                onChange={(e) => updatePreviewRow(idx, "propertyName", e.target.value)}
                                placeholder="Property *"
                                className="w-full px-1.5 py-1 rounded border border-slate-200 font-bold text-slate-900 bg-white"
                              />
                              <div className="flex gap-1">
                                <input
                                  type="text"
                                  value={r.buildingName}
                                  onChange={(e) => updatePreviewRow(idx, "buildingName", e.target.value)}
                                  placeholder="Tower"
                                  className="w-1/2 px-1.5 py-0.5 rounded border border-slate-200 text-[10px] bg-white"
                                />
                                <input
                                  type="text"
                                  value={r.unitNumber}
                                  onChange={(e) => updatePreviewRow(idx, "unitNumber", e.target.value)}
                                  placeholder="Unit"
                                  className="w-1/2 px-1.5 py-0.5 rounded border border-slate-200 text-[10px] bg-white"
                                />
                              </div>
                            </td>
                            <td className="p-2 space-y-1">
                              <input
                                type="text"
                                value={r.tenantName}
                                onChange={(e) => updatePreviewRow(idx, "tenantName", e.target.value)}
                                placeholder="Tenant Name *"
                                className="w-full px-1.5 py-1 rounded border border-slate-200 font-bold text-teal-900 bg-white"
                              />
                              <input
                                type="email"
                                value={r.tenantEmail}
                                onChange={(e) => updatePreviewRow(idx, "tenantEmail", e.target.value)}
                                placeholder="tenant@company.com"
                                className="w-full px-1.5 py-0.5 rounded border border-slate-200 text-[10px] bg-white"
                              />
                            </td>
                            <td className="p-2 space-y-1">
                              <input
                                type="text"
                                value={r.tenantPan}
                                onChange={(e) => updatePreviewRow(idx, "tenantPan", e.target.value.toUpperCase())}
                                placeholder="PAN"
                                className="w-full px-1.5 py-0.5 rounded border border-slate-200 font-mono text-[10px] bg-white"
                              />
                              <input
                                type="text"
                                value={r.tenantGstin}
                                onChange={(e) => updatePreviewRow(idx, "tenantGstin", e.target.value.toUpperCase())}
                                placeholder="GSTIN"
                                className="w-full px-1.5 py-0.5 rounded border border-slate-200 font-mono text-[10px] bg-white"
                              />
                            </td>
                            <td className="p-2">
                              <input
                                type="number"
                                value={r.areaSqft}
                                onChange={(e) => updatePreviewRow(idx, "areaSqft", parseFloat(e.target.value) || 0)}
                                className="w-full px-1.5 py-1 rounded border border-slate-200 font-mono bg-white"
                              />
                            </td>
                            <td className="p-2">
                              <input
                                type="number"
                                value={r.monthlyRent === "" ? "" : r.monthlyRent}
                                placeholder="Req > 0"
                                onChange={(e) => updatePreviewRow(idx, "monthlyRent", e.target.value === "" ? "" : parseFloat(e.target.value) || 0)}
                                className="w-full px-1.5 py-1 rounded border border-slate-200 font-mono font-bold bg-white"
                              />
                            </td>
                            <td className="p-2">
                              <input
                                type="number"
                                step="0.5"
                                value={r.camRate}
                                onChange={(e) => updatePreviewRow(idx, "camRate", parseFloat(e.target.value) || 0)}
                                className="w-full px-1.5 py-1 rounded border border-slate-200 font-mono bg-white"
                              />
                            </td>
                            <td className="p-2">
                              <input
                                type="number"
                                value={r.securityDeposit}
                                onChange={(e) => updatePreviewRow(idx, "securityDeposit", parseFloat(e.target.value) || 0)}
                                className="w-full px-1.5 py-1 rounded border border-slate-200 font-mono bg-white"
                              />
                            </td>
                            <td className="p-2 space-y-1">
                              <input
                                type="text"
                                placeholder="YYYY-MM-DD"
                                value={r.startDate}
                                onChange={(e) => updatePreviewRow(idx, "startDate", e.target.value)}
                                className={`w-full px-1.5 py-0.5 rounded border font-mono text-[10px] bg-white ${
                                  r.tenantName && !isRowDateValid(r.startDate) ? "border-rose-400 text-rose-800 bg-rose-50" : "border-slate-200"
                                }`}
                              />
                              <input
                                type="text"
                                placeholder="YYYY-MM-DD"
                                value={r.endDate}
                                onChange={(e) => updatePreviewRow(idx, "endDate", e.target.value)}
                                className={`w-full px-1.5 py-0.5 rounded border font-mono text-[10px] bg-white ${
                                  r.tenantName && !isRowDateValid(r.endDate) ? "border-rose-400 text-rose-800 bg-rose-50" : "border-slate-200"
                                }`}
                              />
                            </td>
                            <td className="p-2 space-y-1">
                              <div className="flex gap-1">
                                <input
                                  type="number"
                                  title="Fitout Days"
                                  placeholder="Fitout"
                                  value={r.rentFreeDays}
                                  onChange={(e) => updatePreviewRow(idx, "rentFreeDays", parseInt(e.target.value || "0", 10) || 0)}
                                  className="w-1/3 px-1 py-0.5 rounded border border-slate-200 font-mono text-[10px] bg-white"
                                />
                                <input
                                  type="number"
                                  step="0.5"
                                  title="Annual Escalation %"
                                  placeholder="Esc%"
                                  value={r.escalationPct}
                                  onChange={(e) => updatePreviewRow(idx, "escalationPct", parseFloat(e.target.value || "0") || 0)}
                                  className="w-1/3 px-1 py-0.5 rounded border border-slate-200 font-mono text-[10px] bg-white"
                                />
                                <input
                                  type="number"
                                  title="Lock-in Months"
                                  placeholder="Lock"
                                  value={r.lockInMonths}
                                  onChange={(e) => updatePreviewRow(idx, "lockInMonths", parseInt(e.target.value || "0", 10) || 0)}
                                  className="w-1/3 px-1 py-0.5 rounded border border-slate-200 font-mono text-[10px] bg-white"
                                />
                              </div>
                              <span className="text-[9px] text-slate-400 block">
                                Fitout d | Esc % | Lock mo
                              </span>
                            </td>
                            <td className="p-2 text-right font-mono">
                              <span className="font-bold text-slate-900 block">₹{grossEst.toLocaleString("en-IN")}</span>
                              <span className="text-[9px] text-slate-500">Base + CAM + 18% GST</span>
                            </td>
                            <td className="p-2 text-center">
                              <button
                                type="button"
                                onClick={() => removePreviewRow(idx)}
                                className="p-1 rounded text-rose-500 hover:bg-rose-100 cursor-pointer"
                                title="Remove row"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()}

          {/* STEP 4: IMPORTING */}
          {step === "importing" && (
            <div className="py-12 text-center space-y-4">
              <Loader2 className="w-12 h-12 text-[#0D7B6C] animate-spin mx-auto" />
              <h4 className="text-base font-black text-slate-900">
                Bulk Ingesting Rent Roll Records...
              </h4>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                Creating commercial properties, buildings, demised units, tenant profiles, and active lease contracts in Supabase.
              </p>
            </div>
          )}

          {/* STEP 5: SUCCESS */}
          {step === "success" && (
            <div className="py-8 text-center space-y-6">
              <div className="w-16 h-16 rounded-3xl bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto shadow-md">
                <CheckCircle2 className="w-9 h-9" />
              </div>
              <div>
                <h4 className="text-lg font-black text-slate-900">
                  Rent Roll Imported Successfully!
                </h4>
                <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                  Your Excel spreadsheet has been fully parsed and structured into the live commercial database.
                </p>
              </div>

              {/* Stats Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 max-w-lg mx-auto">
                <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 text-center">
                  <span className="text-2xl font-black text-[#0D7B6C] block">
                    {importStats?.propertiesCreated || 0}
                  </span>
                  <span className="text-[11px] font-bold text-slate-500">Properties</span>
                </div>
                <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 text-center">
                  <span className="text-2xl font-black text-[#0D7B6C] block">
                    {importStats?.unitsCreated || 0}
                  </span>
                  <span className="text-[11px] font-bold text-slate-500">Units / Spaces</span>
                </div>
                <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 text-center">
                  <span className="text-2xl font-black text-[#0D7B6C] block">
                    {importStats?.tenantsCreated || 0}
                  </span>
                  <span className="text-[11px] font-bold text-slate-500">Tenants</span>
                </div>
                <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 text-center">
                  <span className="text-2xl font-black text-[#0D7B6C] block">
                    {importStats?.contractsCreated || 0}
                  </span>
                  <span className="text-[11px] font-bold text-slate-500">Contracts</span>
                </div>
              </div>

              {importStats?.warnings && importStats.warnings.length > 0 && (
                <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 max-w-lg mx-auto text-left space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold flex items-center gap-1.5 text-amber-800">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                      <span>Import Notes ({importStats.warnings.length} items flagged):</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const rowsCsv = ["\uFEFFRow Note"].concat(
                          (importStats.warnings as string[]).map((w) => `"${String(w).replace(/"/g, '""')}"`)
                        ).join("\n");
                        const blob = new Blob([rowsCsv], { type: "text/csv;charset=utf-8;" });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement("a");
                        a.href = url;
                        a.download = `Rent_Roll_Import_Issues_${new Date().toISOString().slice(0, 10)}.csv`;
                        document.body.appendChild(a);
                        a.click();
                        document.body.removeChild(a);
                        setTimeout(() => URL.revokeObjectURL(url), 1000);
                      }}
                      className="text-[10px] font-bold px-2.5 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 cursor-pointer shrink-0"
                    >
                      Download Issues CSV
                    </button>
                  </div>
                  <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-amber-800/90 max-h-24 overflow-y-auto">
                    {importStats.warnings.map((w: string, i: number) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="pt-4 flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={resetImporter}
                  className="px-6 py-3 rounded-2xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold uppercase tracking-wider transition cursor-pointer"
                >
                  Import Another File
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    if (onSuccess) onSuccess();
                  }}
                  className="px-8 py-3 rounded-2xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white text-xs font-black uppercase tracking-wider transition shadow-md cursor-pointer"
                >
                  View Property Registry
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        {step !== "importing" && step !== "success" && (
          <div className="p-4 border-t border-slate-100 bg-slate-50/80 flex items-center justify-between">
            {step === "upload" ? (
              <span className="text-xs text-slate-400">Select an Excel file to begin mapping</span>
            ) : (
              <button
                type="button"
                onClick={() => setStep(step === "preview" ? "map" : "upload")}
                className="px-4 py-2 rounded-xl text-slate-600 hover:text-slate-900 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back</span>
              </button>
            )}

            {step === "map" && (
              <button
                type="button"
                disabled={!mapping.propertyName}
                onClick={() => {
                  setEditableRows(getMappedRows());
                  setPreviewSearch("");
                  setErrorMsg("");
                  setStep("preview");
                }}
                className="px-5 py-2.5 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white text-xs font-bold transition flex items-center gap-1.5 shadow-sm disabled:opacity-50 cursor-pointer"
              >
                <span>Continue to Editable Preview →</span>
              </button>
            )}

            {step === "preview" && (
              <button
                type="button"
                onClick={handleStartImport}
                className="px-6 py-2.5 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white text-xs font-black uppercase tracking-wider transition flex items-center gap-2 shadow-md cursor-pointer"
              >
                <Sparkles className="w-4 h-4 text-yellow-300" />
                <span>Confirm &amp; Import {editableRows.length} Contracts</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
