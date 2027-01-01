import { NextResponse } from "next/server";
import crypto from "node:crypto";
import { db } from "@/db";
import {
  property,
  building,
  space,
  occupant,
  contract,
  contractSpace,
  contractCharge,
  concession,
  rentStep,
} from "@/db/schema";
import { writeRentRollAuditLog } from "@/lib/rent-roll/audit-helper";
import { readOrgKv, writeOrgKv } from "@/lib/org-kv-store";
import { client_account } from "@/db/rent-roll-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { ensureTenantOrgRecord } from "@/lib/rent-roll/ensure-org";
import {
  validatePanFormat,
  validateGstinFormat,
  validateCinFormat,
  validatePincodeFormat,
  validatePhoneFormat,
} from "@/db/validation";
import { checkOwnerTenantIdentityOverlap } from "@/lib/rent-roll/counterparty-guard";
import { addDaysYmd } from "@/lib/rent-roll/billing/lease-financial-engine";
import { eq, and, sql, inArray } from "drizzle-orm";

interface ImportRow {
  propertyName: string;
  propertyType?: string;
  propertyAddress?: string;
  address?: string;
  city?: string;
  state?: string;
  pincode?: string;
  landlordSpv?: string;
  landlordPan?: string;
  landlordGstin?: string;
  buildingName?: string;
  buildingAreaSqft?: number | string;
  propertyAreaSqft?: number | string;
  floor?: string | number;
  unitNumber?: string;
  spaceType?: string;
  areaSqft?: number | string;
  carpetAreaSqft?: number | string;
  builtUpAreaSqft?: number | string;
  superAreaSqft?: number | string;
  assetClass?: string;
  leaseGroupKey?: string;
  parentHeadLeaseCode?: string;
  depositMonths?: number | string;
  topUpOnEscalation?: boolean | string;
  seats?: number | string;
  tenantName?: string;
  tradeName?: string;
  tenantPan?: string;
  tenantGstin?: string;
  tenantCin?: string;
  tenantAddress?: string;
  signatoryName?: string;
  tenantEmail?: string;
  tenantPhone?: string;
  leaseType?: string;
  billingModel?: string;
  monthlyRent?: number | string;
  mgRent?: number | string;
  turnoverPct?: number | string;
  camRate?: number | string;
  securityDeposit?: number | string;
  startDate?: string;
  possessionDate?: string;
  rcdDate?: string;
  endDate?: string;
  rentFreeDays?: number | string;
  lockInMonths?: number | string;
  noticePeriodMonths?: number | string;
  escalationPct?: number | string;
  escalationFrequencyMonths?: number | string;
}

export const maxDuration = 300;

const inFlightBatchLocks = new Set<string>();
const completedIdempotencyCache = new Map<string, { ts: number; payload: any }>();

function sanitizeImportError(err: any, fallback = "Failed to process row due to validation or constraint mismatch."): string {
  const raw = String(err?.message || "");
  // Never expose raw PostgreSQL SQL queries, table definitions, or row params (RR-61)
  if (
    raw.includes("Failed query:") ||
    raw.includes("insert into") ||
    raw.includes("update \"") ||
    raw.includes("params:") ||
    raw.includes("duplicate key value") ||
    raw.includes("violates")
  ) {
    if (raw.toLowerCase().includes("duplicate key")) {
      return "Duplicate record conflict detected for property, unit, tenant, or contract code.";
    }
    if (raw.toLowerCase().includes("invalid input syntax for type")) {
      return "Invalid field format in row data (check dates, numbers, and type selections).";
    }
    return fallback;
  }
  return raw ? raw.slice(0, 200) : fallback;
}

function normalizeFloorName(val: any): string | null {
  if (val === undefined || val === null || val === "") return null;
  const str = String(val).trim();
  if (/^(0|ground|g|gf)$/i.test(str)) return "Ground Floor";
  const num = parseInt(str.replace(/[^0-9]/g, ""), 10);
  if (!isNaN(num)) {
    const j = num % 10;
    const k = num % 100;
    let suffix = "th";
    if (j === 1 && k !== 11) suffix = "st";
    else if (j === 2 && k !== 12) suffix = "nd";
    else if (j === 3 && k !== 13) suffix = "rd";
    return `${num}${suffix} Floor`;
  }
  return str;
}

function cleanPan(val?: string): string | null {
  if (!val) return null;
  const clean = val.trim().toUpperCase();
  return clean.length >= 5 ? clean : null;
}

function cleanGstin(val?: string): string | null {
  if (!val) return null;
  const clean = val.trim().toUpperCase();
  return clean.length >= 10 ? clean : null;
}

function cleanContractType(
  val?: string
): "lease" | "leave_and_licence" | "managed_office_agreement" | "co_working_membership" | "service_charge_agreement" | "head_lease" {
  const s = String(val || "").trim().toLowerCase();
  if (!s) return "lease";
  if (s.includes("leave") || s.includes("licen")) return "leave_and_licence";
  if (s.includes("managed")) return "managed_office_agreement";
  if (s.includes("co-work") || s.includes("cowork") || s.includes("membership")) return "co_working_membership";
  if (s.includes("service")) return "service_charge_agreement";
  if (s.includes("head") || s.includes("master")) return "head_lease";
  return "lease";
}

function cleanPropertyType(val?: string): "office" | "residential" | "retail" | "flex_workspace" | "mixed" | "industrial" {
  if (!val) return "office";
  const t = val.trim().toLowerCase();
  if (t.includes("industrial") || t.includes("warehouse") || t.includes("logistics") || t.includes("factory")) return "industrial";
  if (t.includes("retail") || t.includes("mall") || t.includes("shop")) return "retail";
  if (t.includes("residential")) return "residential";
  if (t.includes("flex") || t.includes("co-work") || t.includes("cowork")) return "flex_workspace";
  if (t.includes("mixed")) return "mixed";
  return "office";
}

function cleanSpaceType(
  rawSpaceType?: string,
  unitNumber?: string,
  propType?: string,
  billingModel?: string
): "entire_building" | "floor" | "wing" | "suite" | "cabin" | "desk" | "parking" | "shed" | "shop" | "warehouse" | "kiosk" | "atm" | "ad_space" | "anchor" | "meeting_room" | "open_land" | "food_court" {
  const s = String(rawSpaceType || "").trim().toLowerCase();
  const u = String(unitNumber || "").trim().toLowerCase();
  // RR-60: Specific space types MUST match before broad propType fallbacks
  if (s.includes("meeting") || s.includes("conference") || s.includes("boardroom") || u.includes("meeting")) return "meeting_room";
  if (s.includes("open land") || s.includes("open_land") || s.includes("plot") || s.includes("yard") || u.includes("open land")) return "open_land";
  if (s.includes("food court") || s.includes("food_court") || s.includes("foodcourt") || u.includes("food court")) return "food_court";
  if (s.includes("kiosk") || u.includes("kiosk")) return "kiosk";
  if (s.includes("atm") || u.includes("atm")) return "atm";
  if (s.includes("ad_space") || s.includes("ad space") || s.includes("signage") || s.includes("billboard")) return "ad_space";
  if (s.includes("anchor") || u.includes("anchor")) return "anchor";
  if (s.includes("shed") || u.includes("shed")) return "shed";
  if (s.includes("warehouse") || u.includes("warehouse")) return "warehouse";
  if (s.includes("parking")) return "parking";
  if (s.includes("cabin")) return "cabin";
  if (s.includes("desk")) return "desk";
  if (s.includes("entire")) return "entire_building";
  if (s.includes("wing")) return "wing";
  if (s.includes("floor")) return "floor";
  if (s.includes("shop") || u.includes("shop") || propType === "retail") return "shop";
  if (billingModel === "seats") return "desk";
  if (propType === "industrial") return "warehouse";
  if (propType === "flex_workspace") return "desk";
  return "suite";
}

function deriveAssetClass(
  rawAssetClass: string | undefined,
  spaceType: string,
  propType: string
): "office" | "retail" | "industrial" | "flex" | "parking" | "common" {
  const raw = String(rawAssetClass || "").trim().toLowerCase();
  if (raw.includes("retail") || raw.includes("mall") || raw.includes("shop")) return "retail";
  if (raw.includes("industrial") || raw.includes("warehouse") || raw.includes("shed")) return "industrial";
  if (raw.includes("flex") || raw.includes("cowork") || raw.includes("co-work")) return "flex";
  if (raw.includes("park")) return "parking";
  if (raw.includes("common")) return "common";
  if (raw.includes("office")) return "office";
  if (["shop", "kiosk", "atm", "ad_space", "anchor", "food_court"].includes(spaceType)) return "retail";
  if (["shed", "warehouse", "open_land"].includes(spaceType)) return "industrial";
  if (["cabin", "desk", "meeting_room"].includes(spaceType)) return "flex";
  if (spaceType === "parking") return "parking";
  if (propType === "retail") return "retail";
  if (propType === "industrial") return "industrial";
  if (propType === "flex_workspace") return "flex";
  return "office";
}

function parseOptionalNumber(val: any): { provided: boolean; value: number; valid: boolean } {
  if (val === undefined || val === null || String(val).trim() === "") {
    return { provided: false, value: 0, valid: true };
  }
  const cleaned = String(val).replace(/[₹,\s]/g, "").trim();
  if (!cleaned) return { provided: false, value: 0, valid: true };
  const num = Number(cleaned);
  return { provided: true, value: num, valid: Number.isFinite(num) };
}

function parseStrictDate(val: any, fieldName: string): { date: string | null; error?: string } {
  if (val === undefined || val === null || String(val).trim() === "") {
    return { date: null, error: `${fieldName} is required` };
  }
  if (val instanceof Date && !isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, "0");
    const d = String(val.getDate()).padStart(2, "0");
    return { date: `${y}-${m}-${d}` };
  }
  const str = String(val).trim();
  if (str.length < 4 || /^[a-zA-Z\s]+$/.test(str)) {
    return { date: null, error: `Invalid date '${str}' for ${fieldName}` };
  }

  function isValidCalendar(y: number, m: number, d: number): boolean {
    if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1900 || y > 2200) return false;
    const testDate = new Date(Date.UTC(y, m - 1, d));
    return testDate.getUTCFullYear() === y && testDate.getUTCMonth() === m - 1 && testDate.getUTCDate() === d;
  }

  const isoMatch = str.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (isoMatch) {
    const y = parseInt(isoMatch[1], 10);
    const m = parseInt(isoMatch[2], 10);
    const d = parseInt(isoMatch[3], 10);
    if (isValidCalendar(y, m, d)) {
      return { date: `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` };
    }
    return { date: null, error: `Invalid calendar date '${str}' for ${fieldName}` };
  }

  const dmyMatch = str.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (dmyMatch) {
    const d = parseInt(dmyMatch[1], 10);
    const m = parseInt(dmyMatch[2], 10);
    const y = parseInt(dmyMatch[3], 10);
    if (isValidCalendar(y, m, d)) {
      return { date: `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` };
    }
    return { date: null, error: `Invalid calendar date '${str}' for ${fieldName}` };
  }

  const monthNames: Record<string, number> = {
    jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
    jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
  };
  const dmmmyMatch = str.match(/^(\d{1,2})[-/.\s]([A-Za-z]{3,9})[-/.\s](\d{4})$/);
  if (dmmmyMatch) {
    const d = parseInt(dmmmyMatch[1], 10);
    const mStr = dmmmyMatch[2].slice(0, 3).toLowerCase();
    const y = parseInt(dmmmyMatch[3], 10);
    const m = monthNames[mStr];
    if (m && isValidCalendar(y, m, d)) {
      return { date: `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` };
    }
    return { date: null, error: `Invalid calendar date '${str}' for ${fieldName}` };
  }

  return {
    date: null,
    error: `Unrecognized date format '${str}' for ${fieldName}. Use YYYY-MM-DD or DD/MM/YYYY.`,
  };
}

function chunkArray<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

export async function POST(req: Request) {
  let lockKey = "";
  let lockOrgId = "";
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const auth = getAuthContext(req);
    const ALLOWED_IMPORT_ROLES = new Set([
      "owner", "org_admin", "owner_principal", "admin_ops", "finance_manager", "super_admin",
    ]);
    if (!auth.isSuperAdmin && !ALLOWED_IMPORT_ROLES.has(auth.role)) {
      return NextResponse.json(
        { error: "Forbidden: Insufficient permissions to bulk import rent roll records" },
        { status: 403 }
      );
    }

    const body = await req.json();
    const rows: ImportRow[] = Array.isArray(body.rows) ? body.rows : [];
    const strictAtomic = body.strictAtomic === true;
    const idempotencyKey =
      typeof body.idempotencyKey === "string" && body.idempotencyKey.trim()
        ? `${auth.orgId}:${body.idempotencyKey.trim()}`
        : "";

    if (rows.length === 0) {
      return NextResponse.json({ error: "No rows provided for import" }, { status: 400 });
    }

    if (idempotencyKey) {
      const memCached = completedIdempotencyCache.get(idempotencyKey);
      if (memCached && Date.now() - memCached.ts < 5 * 60 * 1000) {
        return NextResponse.json(memCached.payload);
      }
      // Persistent DB-backed idempotency cache (survives serverless restarts / multi-instance)
      const dbCached = await readOrgKv<{ ts: number; payload: any } | null>(
        `bulk_import_done:${idempotencyKey}`,
        auth.orgId,
        null
      ).catch(() => null);
      if (dbCached && Date.now() - Number(dbCached.ts || 0) < 10 * 60 * 1000 && dbCached.payload) {
        completedIdempotencyCache.set(idempotencyKey, dbCached);
        return NextResponse.json(dbCached.payload);
      }
    }

    lockKey = idempotencyKey || `org:${auth.orgId}`;
    if (inFlightBatchLocks.has(lockKey)) {
      return NextResponse.json(
        { error: "An import batch is already running for this portfolio. Please wait for it to finish." },
        { status: 409 }
      );
    }
    const dbLock = await readOrgKv<{ lockedAt: number } | null>(
      `bulk_import_lock:${lockKey}`,
      auth.orgId,
      null
    ).catch(() => null);
    if (dbLock && Date.now() - Number(dbLock.lockedAt || 0) < 5 * 60 * 1000) {
      return NextResponse.json(
        { error: "An import batch is already running for this portfolio. Please wait for it to finish." },
        { status: 409 }
      );
    }
    inFlightBatchLocks.add(lockKey);
    lockOrgId = auth.orgId;
    await writeOrgKv(`bulk_import_lock:${lockKey}`, auth.orgId, { lockedAt: Date.now() }).catch(() => {});

    const ensured = await ensureTenantOrgRecord(auth.orgId, auth.clientAccountId, auth.userEmail);
    const clientAccountId = ensured.clientAccountId || auth.clientAccountId || auth.orgId;

    await db
      .insert(client_account)
      .values({
        id: clientAccountId,
        org_id: auth.orgId,
        client_name: "Primary Commercial Portfolio",
        client_code: `CLI-${auth.orgId.slice(0, 6).toUpperCase()}`,
        is_self: true,
      })
      .onConflictDoNothing();

    // 1. Batch pre-load all existing org entities upfront (5 fast SELECTs instead of N*10 queries)
    const [existingProps, existingBldgs, existingSpaces, existingOccs, existingActiveContracts] = await Promise.all([
      db
        .select({
          id: property.id,
          name: property.property_name,
          area: property.total_leasable_area_sqft,
          type: property.property_type,
        })
        .from(property)
        .where(and(eq(property.org_id, auth.orgId), sql`${property.deleted_at} IS NULL`)),
      db
        .select({
          id: building.id,
          property_id: building.property_id,
          name: building.building_name,
          area: building.total_area_sqft,
        })
        .from(building)
        .where(and(eq(building.org_id, auth.orgId), sql`${building.deleted_at} IS NULL`)),
      db
        .select({
          id: space.id,
          building_id: space.building_id,
          space_name: space.space_name,
          floor_name: space.floor_name,
          area: space.chargeable_area_sqft,
          occupancy_status: space.occupancy_status,
        })
        .from(space)
        .where(and(eq(space.org_id, auth.orgId), sql`${space.deleted_at} IS NULL`)),
      db
        .select({
          id: occupant.id,
          name: occupant.occupant_name,
          pan: occupant.pan_number,
          gstin: occupant.gst_number,
          source_row_id: occupant.source_row_id,
        })
        .from(occupant)
        .where(and(eq(occupant.org_id, auth.orgId), sql`${occupant.deleted_at} IS NULL`)),
      db
        .select({
          id: contract.id,
          space_id: contract.space_id,
          occupant_id: contract.occupant_id,
          contract_code: contract.contract_code,
          start_date: contract.start_date,
          end_date: contract.end_date,
          contract_status: contract.contract_status,
        })
        .from(contract)
        .where(
          and(
            eq(contract.org_id, auth.orgId),
            sql`${contract.deleted_at} IS NULL`,
            sql`${contract.contract_status} IN ('active', 'future', 'notice_served', 'holding_over')`
          )
        ),
    ]);

    const existingPropByName = new Map<string, (typeof existingProps)[0]>();
    for (const p of existingProps) {
      existingPropByName.set(p.name.trim().toLowerCase(), p);
    }
    const existingBldgByKey = new Map<string, (typeof existingBldgs)[0]>();
    for (const b of existingBldgs) {
      existingBldgByKey.set(`${b.property_id}:${b.name.trim().toLowerCase()}`, b);
    }
    const existingSpaceByKey = new Map<string, (typeof existingSpaces)[0]>();
    const existingAreaByBuilding = new Map<string, number>();
    for (const s of existingSpaces) {
      existingSpaceByKey.set(`${s.building_id}:${s.space_name.trim().toLowerCase()}`, s);
      existingAreaByBuilding.set(
        s.building_id,
        (existingAreaByBuilding.get(s.building_id) || 0) + (parseFloat(s.area || "0") || 0)
      );
    }
    const existingOccByName = new Map<string, (typeof existingOccs)[0]>();
    const existingOccByPanGstin = new Map<string, (typeof existingOccs)[0]>();
    for (const o of existingOccs) {
      existingOccByName.set(o.name.trim().toLowerCase(), o);
      if (o.pan) {
        existingOccByPanGstin.set(`${o.pan.toUpperCase()}:${(o.gstin || "").toUpperCase()}`, o);
      }
    }

    const dbContractsBySpace = new Map<string, Array<{ code: string; start: string; end: string; occupantId: string }>>();
    for (const c of existingActiveContracts) {
      if (!c.space_id) continue;
      const list = dbContractsBySpace.get(c.space_id) || [];
      list.push({
        code: c.contract_code,
        start: c.start_date,
        end: c.end_date,
        occupantId: c.occupant_id,
      });
      dbContractsBySpace.set(c.space_id, list);
    }

    // 2. STRICT UPFRONT VALIDATION PASS (Zero DB writes for any rejected row -> zero orphans!)
    interface ValidatedRow {
      rowIndex: number;
      propKey: string;
      propName: string;
      pType: ReturnType<typeof cleanPropertyType>;
      bldgName: string;
      bldgKey: string;
      unitNum: string;
      spaceKey: string;
      floorName: string;
      areaNum: number;
      carpetAreaNum: number | null;
      builtUpAreaNum: number | null;
      superAreaNum: number | null;
      assetClass: ReturnType<typeof deriveAssetClass>;
      leaseGroupKey: string | null;
      parentHeadLeaseCode: string | null;
      depositMonthsNum: number | null;
      topUpOnEscalation: boolean;
      declaredBldgCap: number;
      declaredPropCap: number;
      spaceType: ReturnType<typeof cleanSpaceType>;
      hasTenant: boolean;
      tenantName: string;
      tradeName: string;
      tenantKey: string;
      tenantPan: string | null;
      tenantGstin: string | null;
      tenantCin: string;
      tenantEmail: string | null;
      tenantPhone: string | null;
      tenantAddress: string | null;
      signatoryName: string;
      city: string | null;
      state: string | null;
      propertyAddress: string | null;
      pincode: string | null;
      landlordSpv: string;
      landlordPan: string | null;
      landlordGstin: string | null;
      leaseType: ReturnType<typeof cleanContractType>;
      billingModel: "area" | "seats" | "fixed";
      seatsCount: number;
      rentAmt: number;
      mgRentNum: number | null;
      turnoverPctNum: number | null;
      camRate: number;
      depositAmt: number;
      startDate: string;
      possessionDate: string | null;
      rcdDate: string | null;
      endDate: string;
      fitoutDays: number;
      lockInMonths: number;
      noticeMonths: number;
      escPct: number;
      escFreqMonths: number;
    }

    const rowErrors: string[] = [];
    const validRows: ValidatedRow[] = [];
    const batchRangesBySpace = new Map<string, Array<{ start: string; end: string; tenantName: string; unitNum: string }>>();
    const batchDeclaredPropCap = new Map<string, number>();
    const batchDeclaredBldgCap = new Map<string, number>();
    const batchCumulativeAreaByProp = new Map<string, number>();
    const batchCumulativeAreaByBldg = new Map<string, number>();
    const seenSpaceKeysForAreaCap = new Set<string>();

    for (let idx = 0; idx < rows.length; idx++) {
      const row = rows[idx];
      const rowLabel = `Row ${idx + 1} (${(row.tenantName || row.unitNumber || row.propertyName || "Entry").toString().trim()})`;

      const propName = String(row.propertyName || "").trim();
      if (!propName) {
        rowErrors.push(`${rowLabel} rejected: Property Name is required.`);
        continue;
      }

      const tenantName = String(row.tenantName || "").trim();
      const hasTenant = Boolean(tenantName);
      const unitNum = String(row.unitNumber || (hasTenant ? "Suite 101" : "")).trim();
      if (!hasTenant && !unitNum && !String(row.floor || "").trim()) {
        rowErrors.push(`${rowLabel} rejected: Unit / Space # or Floor is required for vacant space rows.`);
        continue;
      }

      const effectiveUnitNum = unitNum || `Unit-${idx + 1}`;
      const bldgName = String(row.buildingName || "Tower A").trim();
      const propKey = propName.toLowerCase();
      const bldgKey = `${propKey}::${bldgName.toLowerCase()}`;
      const spaceKey = `${bldgKey}::${effectiveUnitNum.toLowerCase()}`;

      // Area validation
      const areaParsed = parseOptionalNumber(row.areaSqft);
      if (!areaParsed.provided || !areaParsed.valid || areaParsed.value <= 0 || areaParsed.value > 50000000) {
        rowErrors.push(`${rowLabel} rejected: Area (${row.areaSqft ?? "blank"} sqft) must be a positive number.`);
        continue;
      }
      const areaNum = areaParsed.value;
      const carpetParsed = parseOptionalNumber(row.carpetAreaSqft);
      const builtUpParsed = parseOptionalNumber(row.builtUpAreaSqft);
      const superParsed = parseOptionalNumber(row.superAreaSqft);
      if (
        (carpetParsed.provided && (!carpetParsed.valid || carpetParsed.value < 0)) ||
        (builtUpParsed.provided && (!builtUpParsed.valid || builtUpParsed.value < 0)) ||
        (superParsed.provided && (!superParsed.valid || superParsed.value < 0))
      ) {
        rowErrors.push(`${rowLabel} rejected: Carpet / Built-up / Super area values must be non-negative numbers.`);
        continue;
      }
      const carpetAreaNum = carpetParsed.provided && carpetParsed.value > 0 ? carpetParsed.value : null;
      const builtUpAreaNum = builtUpParsed.provided && builtUpParsed.value > 0 ? builtUpParsed.value : null;
      const superAreaNum = superParsed.provided && superParsed.value > 0 ? superParsed.value : null;
      if (carpetAreaNum !== null && builtUpAreaNum !== null && carpetAreaNum > builtUpAreaNum * 1.001) {
        rowErrors.push(`${rowLabel} rejected: Carpet area (${carpetAreaNum}) cannot exceed Built-up area (${builtUpAreaNum}).`);
        continue;
      }
      if (builtUpAreaNum !== null && (superAreaNum ?? areaNum) > 0 && builtUpAreaNum > (superAreaNum ?? areaNum) * 1.001) {
        rowErrors.push(`${rowLabel} rejected: Built-up area (${builtUpAreaNum}) cannot exceed Super/Chargeable area (${superAreaNum ?? areaNum}).`);
        continue;
      }
      if (carpetAreaNum !== null && superAreaNum !== null && carpetAreaNum > superAreaNum * 1.001) {
        rowErrors.push(`${rowLabel} rejected: Carpet area (${carpetAreaNum}) cannot exceed Super Built-up area (${superAreaNum}).`);
        continue;
      }

      const bldgCapParsed = parseOptionalNumber(row.buildingAreaSqft);
      const propCapParsed = parseOptionalNumber(row.propertyAreaSqft);
      const bldgCapVal = bldgCapParsed.provided && bldgCapParsed.valid && bldgCapParsed.value > 0 ? bldgCapParsed.value : 0;
      const propCapVal = propCapParsed.provided && propCapParsed.valid && propCapParsed.value > 0 ? propCapParsed.value : 0;

      const isHeadLeaseRow = cleanContractType(row.leaseType) === "head_lease";
      const isSubleaseRow = Boolean(String(row.parentHeadLeaseCode || "").trim());

      // RR-76: Key building area cap by bldgKey (Tower A ≠ Tower B), property area cap by propKey
      if (bldgCapVal > 0) {
        batchDeclaredBldgCap.set(bldgKey, Math.max(batchDeclaredBldgCap.get(bldgKey) || 0, bldgCapVal));
      }
      if (propCapVal > 0) {
        batchDeclaredPropCap.set(propKey, Math.max(batchDeclaredPropCap.get(propKey) || 0, propCapVal));
      }

      const preExistingProp = existingPropByName.get(propKey);
      const preExistingPropArea = preExistingProp ? parseFloat(preExistingProp.area || "0") || 0 : 0;
      const activeBldgCap = batchDeclaredBldgCap.get(bldgKey) || 0;
      const activePropCap =
        batchDeclaredPropCap.get(propKey) ||
        (preExistingProp && preExistingPropArea > 0 && !seenSpaceKeysForAreaCap.has(`_from_batch_${propKey}`) ? preExistingPropArea : 0);

      // RR-70: Do not double-count subleases inside a head lease or full-building head lease against physical area cap
      if (!isSubleaseRow) {
        if (activeBldgCap > 0) {
          const projectedBldg = (batchCumulativeAreaByBldg.get(bldgKey) || 0) + (seenSpaceKeysForAreaCap.has(spaceKey) ? 0 : areaNum);
          if (areaNum > activeBldgCap || projectedBldg > activeBldgCap * 1.001) {
            rowErrors.push(
              `${rowLabel} rejected: Unit area (${areaNum.toLocaleString("en-IN")} sq ft) exceeds declared building area (${activeBldgCap.toLocaleString("en-IN")} sq ft) for ${bldgName}.`
            );
            continue;
          }
        }
        if (activePropCap > 0) {
          const projectedProp = (batchCumulativeAreaByProp.get(propKey) || 0) + (seenSpaceKeysForAreaCap.has(spaceKey) ? 0 : areaNum);
          if (areaNum > activePropCap || projectedProp > activePropCap * 1.001) {
            rowErrors.push(
              `${rowLabel} rejected: Unit area (${areaNum.toLocaleString("en-IN")} sq ft) exceeds declared property area (${activePropCap.toLocaleString("en-IN")} sq ft).`
            );
            continue;
          }
        }
      }

      // Statutory validations
      if (row.landlordPan) {
        const lpRes = validatePanFormat(String(row.landlordPan).trim().toUpperCase());
        if (!lpRes.isValid) {
          rowErrors.push(`${rowLabel} rejected: Landlord ${lpRes.message || "Invalid PAN format."}`);
          continue;
        }
      }
      if (row.landlordGstin) {
        const lgRes = validateGstinFormat(
          String(row.landlordGstin).trim().toUpperCase(),
          row.landlordPan ? String(row.landlordPan).trim().toUpperCase() : undefined
        );
        if (!lgRes.isValid) {
          rowErrors.push(`${rowLabel} rejected: Landlord ${lgRes.message || "Invalid GSTIN format."}`);
          continue;
        }
      }
      if (row.pincode) {
        const pinRes = validatePincodeFormat(String(row.pincode).trim());
        if (!pinRes.isValid) {
          rowErrors.push(`${rowLabel} rejected: ${pinRes.message || "Invalid pincode."}`);
          continue;
        }
      }

      let startDate = "";
      let possessionDate: string | null = null;
      let rcdDate: string | null = null;
      let endDate = "";
      let rentAmt = 0;
      let mgRentNum: number | null = null;
      let turnoverPctNum: number | null = null;
      let camRate = 0;
      let depositAmt = 0;
      let escPct = 0;
      let escFreqMonths = 12;
      let fitoutDays = 0;
      let lockInMonths = 0;
      let noticeMonths = 3;
      let seatsCount = 0;

      const seatParsed = parseOptionalNumber(row.seats);
      if (seatParsed.provided && seatParsed.valid && seatParsed.value > 0) {
        seatsCount = Math.round(seatParsed.value);
      }

      const rawBm = String(row.billingModel || "").trim().toLowerCase();
      const billingModel: "area" | "seats" | "fixed" =
        rawBm.includes("seat") || seatsCount > 0 ? "seats" : rawBm.includes("area") || rawBm.includes("sqft") ? "area" : "fixed";

      if (hasTenant) {
        if (row.tenantPan) {
          const tpRes = validatePanFormat(String(row.tenantPan).trim().toUpperCase());
          if (!tpRes.isValid) {
            rowErrors.push(`${rowLabel} rejected: Tenant ${tpRes.message || "Invalid PAN format."}`);
            continue;
          }
        }
        if (row.tenantCin) {
          const tcRes = validateCinFormat(String(row.tenantCin).trim().toUpperCase(), {
            ownershipType: String((row as any).companyType || (row as any).ownershipType || ""),
          });
          if (!tcRes.isValid) {
            rowErrors.push(`${rowLabel} rejected: Tenant ${tcRes.message || "Invalid CIN / LLPIN format."}`);
            continue;
          }
        }
        if (row.tenantGstin) {
          const tgRes = validateGstinFormat(
            String(row.tenantGstin).trim().toUpperCase(),
            row.tenantPan ? String(row.tenantPan).trim().toUpperCase() : undefined
          );
          if (!tgRes.isValid) {
            rowErrors.push(`${rowLabel} rejected: Tenant ${tgRes.message || "Invalid GSTIN format."}`);
            continue;
          }
        }
        if (row.tenantPhone) {
          const phRes = validatePhoneFormat(String(row.tenantPhone).trim());
          if (!phRes.isValid) {
            rowErrors.push(`${rowLabel} rejected: ${phRes.message || "Invalid phone number."}`);
            continue;
          }
        }
        if (row.tenantEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(row.tenantEmail).trim())) {
          rowErrors.push(`${rowLabel} rejected: Invalid tenant email format.`);
          continue;
        }

        const mgParsed = parseOptionalNumber(row.mgRent);
        if (mgParsed.provided && (!mgParsed.valid || mgParsed.value < 0)) {
          rowErrors.push(`${rowLabel} rejected: MG Rent cannot be negative.`);
          continue;
        }
        mgRentNum = mgParsed.provided && mgParsed.value > 0 ? mgParsed.value : null;

        const turnoverParsed = parseOptionalNumber(row.turnoverPct);
        if (turnoverParsed.provided && (!turnoverParsed.valid || turnoverParsed.value < 0 || turnoverParsed.value > 100)) {
          rowErrors.push(`${rowLabel} rejected: Turnover / Revenue Share % must be between 0 and 100.`);
          continue;
        }
        turnoverPctNum = turnoverParsed.provided && turnoverParsed.value > 0 ? turnoverParsed.value : null;

        const rentParsed = parseOptionalNumber(row.monthlyRent);
        if (rentParsed.provided && rentParsed.valid && rentParsed.value > 0) {
          rentAmt = rentParsed.value;
        } else if (mgRentNum !== null && mgRentNum > 0) {
          rentAmt = mgRentNum;
        } else {
          rowErrors.push(`${rowLabel} rejected: Monthly rent (or MG Rent) is required and must be greater than ₹0 (received '${row.monthlyRent ?? ""}').`);
          continue;
        }

        const camParsed = parseOptionalNumber(row.camRate);
        if (!camParsed.valid || camParsed.value < 0) {
          rowErrors.push(`${rowLabel} rejected: CAM rate cannot be negative.`);
          continue;
        }
        camRate = camParsed.value;

        const depParsed = parseOptionalNumber(row.securityDeposit);
        if (!depParsed.valid || depParsed.value < 0) {
          rowErrors.push(`${rowLabel} rejected: Security deposit cannot be negative.`);
          continue;
        }
        depositAmt = depParsed.value;

        const escParsed = parseOptionalNumber(row.escalationPct);
        if (!escParsed.valid || escParsed.value < 0 || escParsed.value > 50) {
          rowErrors.push(`${rowLabel} rejected: Escalation rate must be between 0% and 50%.`);
          continue;
        }
        escPct = escParsed.value;

        const escFreqParsed = parseOptionalNumber(row.escalationFrequencyMonths);
        if (escFreqParsed.provided && escFreqParsed.valid && escFreqParsed.value > 0) {
          escFreqMonths = Math.max(1, Math.min(120, Math.round(escFreqParsed.value)));
        }

        const fitParsed = parseOptionalNumber(row.rentFreeDays);
        fitoutDays = fitParsed.provided && fitParsed.valid && fitParsed.value > 0 ? Math.round(fitParsed.value) : 0;

        const lockParsed = parseOptionalNumber(row.lockInMonths);
        lockInMonths = lockParsed.provided && lockParsed.valid && lockParsed.value > 0 ? Math.round(lockParsed.value) : 0;

        const noticeParsed = parseOptionalNumber(row.noticePeriodMonths);
        noticeMonths = noticeParsed.provided && noticeParsed.valid && noticeParsed.value >= 0 ? Math.round(noticeParsed.value) : 3;

        const identityOverlap = checkOwnerTenantIdentityOverlap(
          {
            emails: [auth.userEmail],
            pans: [row.landlordPan],
            gstins: [row.landlordGstin],
          },
          {
            email: row.tenantEmail,
            phone: row.tenantPhone,
            pan: row.tenantPan,
            gstin: row.tenantGstin,
          }
        );
        if (identityOverlap.hasConflict) {
          rowErrors.push(`${rowLabel} rejected: ${identityOverlap.message}`);
          continue;
        }

        const startRes = parseStrictDate(row.startDate, "start_date");
        if (startRes.error || !startRes.date) {
          rowErrors.push(`${rowLabel} rejected: ${startRes.error}`);
          continue;
        }
        const endRes = parseStrictDate(row.endDate, "end_date");
        if (endRes.error || !endRes.date) {
          rowErrors.push(`${rowLabel} rejected: ${endRes.error}`);
          continue;
        }
        if (endRes.date <= startRes.date) {
          rowErrors.push(`${rowLabel} rejected: End date (${endRes.date}) must be strictly after start date (${startRes.date}).`);
          continue;
        }
        startDate = startRes.date;
        endDate = endRes.date;

        if (row.possessionDate && String(row.possessionDate).trim()) {
          const possRes = parseStrictDate(row.possessionDate, "possession_date");
          if (possRes.error || !possRes.date) {
            rowErrors.push(`${rowLabel} rejected: ${possRes.error}`);
            continue;
          }
          possessionDate = possRes.date;
        }

        if (row.rcdDate && String(row.rcdDate).trim()) {
          const rcdRes = parseStrictDate(row.rcdDate, "rcd_date");
          if (rcdRes.error || !rcdRes.date) {
            rowErrors.push(`${rowLabel} rejected: ${rcdRes.error}`);
            continue;
          }
          if (rcdRes.date < startDate || rcdRes.date > endDate) {
            rowErrors.push(`${rowLabel} rejected: Rent Commencement Date (${rcdRes.date}) must be between lease start (${startDate}) and end (${endDate}).`);
            continue;
          }
          rcdDate = rcdRes.date;
        }

        // Check overlap against existing DB contracts on this unit (if unit already exists)
        if (preExistingProp) {
          const exBldg = existingBldgByKey.get(`${preExistingProp.id}:${bldgName.toLowerCase()}`);
          const exSpace = exBldg ? existingSpaceByKey.get(`${exBldg.id}:${effectiveUnitNum.toLowerCase()}`) : undefined;
          if (exSpace) {
            const candidatePan = cleanPan(row.tenantPan);
            const candidateGstin = cleanGstin(row.tenantGstin);
            const exOcc =
              (candidatePan ? existingOccByPanGstin.get(`${candidatePan}:${candidateGstin || ""}`) : undefined) ||
              existingOccByName.get(tenantName.toLowerCase());
            const dbOverlaps = (dbContractsBySpace.get(exSpace.id) || []).filter((c) => {
              if (!(c.start <= endDate && c.end >= startDate)) return false;
              // RR-70: Head-lease / sublease pairs intentionally share a demised space
              if (isHeadLeaseRow || isSubleaseRow) return false;
              // Co-working / seat-based spaces allow DIFFERENT tenants concurrently,
              // but NEVER duplicate overlapping leases for the SAME tenant.
              if (billingModel === "seats") {
                return Boolean(exOcc && c.occupantId === exOcc.id);
              }
              return true;
            });
            if (dbOverlaps.length > 0) {
              rowErrors.push(
                `${rowLabel} rejected: Unit '${effectiveUnitNum}' ${billingModel === "seats" ? "already has an overlapping lease for this tenant" : "overlaps with existing lease"} (${dbOverlaps[0].code}: ${dbOverlaps[0].start} to ${dbOverlaps[0].end}).`
              );
              continue;
            }
          }
        }

        // Check intra-batch overlap on the same space key (RR-44)
        {
          const sameUnitRanges = batchRangesBySpace.get(spaceKey) || [];
          const batchDup = sameUnitRanges.find((r) => {
            if (!(r.start <= endDate && r.end >= startDate)) return false;
            // RR-70: Head-lease / sublease pairs intentionally share a demised space
            if (isHeadLeaseRow || isSubleaseRow) return false;
            if (billingModel === "seats") {
              return r.tenantName.trim().toLowerCase() === tenantName.toLowerCase();
            }
            return true;
          });
          if (batchDup) {
            rowErrors.push(
              `${rowLabel} rejected: Overlaps with earlier row in this batch for unit '${effectiveUnitNum}' (${batchDup.tenantName}: ${batchDup.start} to ${batchDup.end}).`
            );
            continue;
          }
          sameUnitRanges.push({ start: startDate, end: endDate, tenantName, unitNum: effectiveUnitNum });
          batchRangesBySpace.set(spaceKey, sameUnitRanges);
        }
      }

      if (!seenSpaceKeysForAreaCap.has(spaceKey) && !isHeadLeaseRow && !isSubleaseRow) {
        seenSpaceKeysForAreaCap.add(spaceKey);
        batchCumulativeAreaByProp.set(propKey, (batchCumulativeAreaByProp.get(propKey) || 0) + areaNum);
        batchCumulativeAreaByBldg.set(bldgKey, (batchCumulativeAreaByBldg.get(bldgKey) || 0) + areaNum);
      }

      const pType = cleanPropertyType(row.propertyType);
      const sType = cleanSpaceType(row.spaceType, effectiveUnitNum, pType, billingModel);
      const assetClass = deriveAssetClass(row.assetClass, sType, pType);
      const depMonthsParsed = parseOptionalNumber(row.depositMonths);
      const depositMonthsNum = depMonthsParsed.provided && depMonthsParsed.valid && depMonthsParsed.value >= 0 ? depMonthsParsed.value : null;
      // RR-71: When Security Deposit amount is blank but Security Deposit (Months) is provided, compute deposit = months × monthly rent
      if (hasTenant && depositAmt <= 0 && depositMonthsNum !== null && depositMonthsNum > 0 && rentAmt > 0) {
        depositAmt = Math.round(depositMonthsNum * rentAmt * 100) / 100;
      }
      const topUpRaw = row.topUpOnEscalation;
      const topUpOnEscalation = topUpRaw === true || /^(true|yes|1|y)$/i.test(String(topUpRaw || "").trim());
      const leaseGroupKey = String(row.leaseGroupKey || "").trim() || null;
      const parentHeadLeaseCode = String(row.parentHeadLeaseCode || "").trim() || null;
      const tPan = cleanPan(row.tenantPan);
      const tGstin = cleanGstin(row.tenantGstin);
      const tenantKey = tPan
        ? `pan:${tPan}:${tGstin || ""}`
        : `name:${tenantName.toLowerCase()}`;

      validRows.push({
        rowIndex: idx + 1,
        propKey,
        propName,
        pType,
        bldgName,
        bldgKey,
        unitNum: effectiveUnitNum,
        spaceKey,
        floorName: normalizeFloorName(row.floor) || "Ground Floor",
        areaNum,
        carpetAreaNum,
        builtUpAreaNum,
        superAreaNum,
        assetClass,
        leaseGroupKey,
        parentHeadLeaseCode,
        depositMonthsNum,
        topUpOnEscalation,
        declaredBldgCap: bldgCapParsed.provided && bldgCapParsed.valid ? bldgCapParsed.value : 0,
        declaredPropCap: propCapParsed.provided && propCapParsed.valid ? propCapParsed.value : 0,
        spaceType: sType,
        hasTenant,
        tenantName,
        tradeName: String(row.tradeName || "").trim() || tenantName,
        tenantKey,
        tenantPan: tPan,
        tenantGstin: tGstin,
        tenantCin: String(row.tenantCin || "").trim().toUpperCase(),
        tenantEmail: row.tenantEmail ? String(row.tenantEmail).trim() : null,
        tenantPhone: row.tenantPhone ? String(row.tenantPhone).trim() : null,
        tenantAddress: row.tenantAddress ? String(row.tenantAddress).trim() : null,
        signatoryName: String(row.signatoryName || "Authorized Signatory").trim(),
        city: row.city ? String(row.city).trim() : null,
        state: row.state ? String(row.state).trim() : null,
        propertyAddress: (row.propertyAddress || row.address || "").trim() || null,
        pincode: row.pincode ? String(row.pincode).trim() : null,
        landlordSpv: String(row.landlordSpv || "").trim(),
        landlordPan: cleanPan(row.landlordPan),
        landlordGstin: cleanGstin(row.landlordGstin),
        leaseType: cleanContractType(row.leaseType),
        billingModel,
        seatsCount,
        rentAmt,
        mgRentNum,
        turnoverPctNum,
        camRate,
        depositAmt,
        startDate,
        possessionDate,
        rcdDate,
        endDate,
        fitoutDays,
        lockInMonths,
        noticeMonths,
        escPct,
        escFreqMonths,
      });
    }

    if (strictAtomic && rowErrors.length > 0) {
      return NextResponse.json(
        {
          success: false,
          error: "Import aborted (strict atomic mode): fix flagged rows and re-try.",
          rowErrors,
        },
        { status: 422 }
      );
    }

    if (validRows.length === 0) {
      return NextResponse.json(
        {
          success: false,
          error: "No valid rows to import. Every row was flagged during validation.",
          stats: {
            propertiesCreated: 0,
            unitsCreated: 0,
            vacantUnitsCreated: 0,
            tenantsCreated: 0,
            contractsCreated: 0,
            totalRowsProcessed: rows.length,
            rejectedCount: rowErrors.length,
            warnings: rowErrors,
          },
        },
        { status: 422 }
      );
    }

    // 3. Compute exact deduplicated totals per property & building upfront (RR-47)
    const propSpaceAreaTotals = new Map<string, number>();
    const bldgSpaceAreaTotals = new Map<string, number>();
    const bldgFloorsSet = new Map<string, Set<string>>();
    const propBldgsSet = new Map<string, Set<string>>();
    const seenSpaceTotals = new Set<string>();

    for (const r of validRows) {
      if (!propBldgsSet.has(r.propKey)) propBldgsSet.set(r.propKey, new Set());
      propBldgsSet.get(r.propKey)!.add(r.bldgName.toLowerCase());

      if (!bldgFloorsSet.has(r.bldgKey)) bldgFloorsSet.set(r.bldgKey, new Set());
      bldgFloorsSet.get(r.bldgKey)!.add(r.floorName);

      if (!seenSpaceTotals.has(r.spaceKey)) {
        seenSpaceTotals.add(r.spaceKey);
        propSpaceAreaTotals.set(r.propKey, (propSpaceAreaTotals.get(r.propKey) || 0) + r.areaNum);
        bldgSpaceAreaTotals.set(r.bldgKey, (bldgSpaceAreaTotals.get(r.bldgKey) || 0) + r.areaNum);
      }
    }

    const todayStr = new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0];

    // 4. Execute ALL inserts inside a single atomic PostgreSQL transaction with batched multi-row INSERTs (RR-43)
    const resultStats = await db.transaction(async (tx) => {
      let propertiesCreated = 0;
      let unitsCreated = 0;
      let vacantUnitsCreated = 0;
      let tenantsCreated = 0;
      let contractsCreated = 0;

      // 4A. Properties
      const propIdByKey = new Map<string, string>();
      const newPropsToInsert: Array<{ key: string; row: typeof property.$inferInsert }> = [];
      let propSeq = 0;
      for (const r of validRows) {
        if (propIdByKey.has(r.propKey)) continue;
        const ex = existingPropByName.get(r.propKey);
        if (ex) {
          propIdByKey.set(r.propKey, ex.id);
        } else if (!newPropsToInsert.some((x) => x.key === r.propKey)) {
          const calcArea = Math.max(r.declaredPropCap, propSpaceAreaTotals.get(r.propKey) || r.areaNum);
          const floorsCount = Array.from(bldgFloorsSet.entries())
            .filter(([k]) => k.startsWith(`${r.propKey}::`))
            .reduce((max, [, set]) => Math.max(max, set.size), 1);
          const bldgsCount = propBldgsSet.get(r.propKey)?.size || 1;
          propSeq++;
          const propCode = `P-${r.propName.replace(/[^A-Za-z0-9]/g, "").slice(0, 4).toUpperCase() || "PROP"}-${propSeq}${crypto
            .randomBytes(3)
            .toString("hex")
            .toUpperCase()}`;

          newPropsToInsert.push({
            key: r.propKey,
            row: {
              org_id: auth.orgId,
              client_account_id: clientAccountId,
              property_name: r.propName,
              property_code: propCode,
              property_type: r.pType as any,
              city: r.city,
              state: r.state,
              address: r.propertyAddress,
              postal_code: r.pincode,
              total_leasable_area_sqft: String(calcArea),
              source_row_id: JSON.stringify({
                spv_name: r.landlordSpv,
                pan: r.landlordPan || "",
                cin: "",
                gstin: r.landlordGstin || "",
                ownership_type: "pvt_ltd",
                fitout_condition: "Warm Shell",
                default_fitout_days: String(r.fitoutDays),
                floors_count: floorsCount,
                buildings_count: bldgsCount,
                imported_via: "bulk_import",
              }),
              created_by: auth.userId,
              updated_by: auth.userId,
            },
          });
        }
      }

      if (newPropsToInsert.length > 0) {
        for (const batch of chunkArray(newPropsToInsert, 50)) {
          const inserted = await tx
            .insert(property)
            .values(batch.map((b) => b.row))
            .returning({ id: property.id, name: property.property_name });
          for (let i = 0; i < batch.length; i++) {
            propIdByKey.set(batch[i].key, inserted[i].id);
            propertiesCreated++;
          }
        }
      }

      // 4B. Buildings (deduplicated strictly by property_id + lower(building_name) — zero duplicate Tower 2)
      const bldgIdByKey = new Map<string, string>();
      const newBldgsToInsert: Array<{ key: string; row: typeof building.$inferInsert }> = [];
      let bldgSeq = 0;
      for (const r of validRows) {
        if (bldgIdByKey.has(r.bldgKey)) continue;
        const propId = propIdByKey.get(r.propKey)!;
        const exB = existingBldgByKey.get(`${propId}:${r.bldgName.toLowerCase()}`);
        if (exB) {
          bldgIdByKey.set(r.bldgKey, exB.id);
        } else if (!newBldgsToInsert.some((x) => x.key === r.bldgKey)) {
          const bArea = Math.max(r.declaredBldgCap, bldgSpaceAreaTotals.get(r.bldgKey) || r.areaNum);
          const floorsCount = bldgFloorsSet.get(r.bldgKey)?.size || 1;
          bldgSeq++;
          const bCode = `B-${r.bldgName.replace(/[^A-Za-z0-9]/g, "").slice(0, 4).toUpperCase() || "BLDG"}-${bldgSeq}${crypto
            .randomBytes(3)
            .toString("hex")
            .toUpperCase()}`;

          newBldgsToInsert.push({
            key: r.bldgKey,
            row: {
              org_id: auth.orgId,
              client_account_id: clientAccountId,
              property_id: propId,
              building_name: r.bldgName,
              building_code: bCode,
              floors: floorsCount,
              total_area_sqft: String(bArea),
              created_by: auth.userId,
              updated_by: auth.userId,
            },
          });
        }
      }

      if (newBldgsToInsert.length > 0) {
        for (const batch of chunkArray(newBldgsToInsert, 80)) {
          const inserted = await tx
            .insert(building)
            .values(batch.map((b) => b.row))
            .returning({ id: building.id });
          for (let i = 0; i < batch.length; i++) {
            bldgIdByKey.set(batch[i].key, inserted[i].id);
          }
        }
      }

      // 4C. Spaces (both occupied and vacant rows without tenants — RR-48)
      const spaceIdByKey = new Map<string, string>();
      const newSpacesToInsert: Array<{ key: string; isVacantRow: boolean; row: typeof space.$inferInsert }> = [];
      const spaceHasActiveTenantInBatch = new Map<string, boolean>();
      for (const r of validRows) {
        if (r.hasTenant && r.startDate <= todayStr) {
          spaceHasActiveTenantInBatch.set(r.spaceKey, true);
        }
      }

      let spaceSeq = 0;
      for (const r of validRows) {
        if (spaceIdByKey.has(r.spaceKey)) continue;
        const bldgId = bldgIdByKey.get(r.bldgKey)!;
        const exS = existingSpaceByKey.get(`${bldgId}:${r.unitNum.toLowerCase()}`);
        if (exS) {
          spaceIdByKey.set(r.spaceKey, exS.id);
        } else if (!newSpacesToInsert.some((x) => x.key === r.spaceKey)) {
          spaceSeq++;
          const sCode = `S-${r.unitNum.replace(/[^A-Za-z0-9]/g, "").slice(0, 6).toUpperCase() || "UNIT"}-${spaceSeq}${crypto
            .randomBytes(3)
            .toString("hex")
            .toUpperCase()}`;
          const isOccupiedNow = spaceHasActiveTenantInBatch.get(r.spaceKey) === true;
          newSpacesToInsert.push({
            key: r.spaceKey,
            isVacantRow: !r.hasTenant,
            row: {
              org_id: auth.orgId,
              client_account_id: clientAccountId,
              building_id: bldgId,
              space_code: sCode,
              space_name: r.unitNum,
              floor_name: r.floorName,
              chargeable_area_sqft: String(r.areaNum),
              carpet_area_sqft: r.carpetAreaNum !== null ? String(r.carpetAreaNum) : null,
              built_up_area_sqft: r.builtUpAreaNum !== null ? String(r.builtUpAreaNum) : null,
              super_area_sqft: r.superAreaNum !== null ? String(r.superAreaNum) : null,
              asset_class: r.assetClass,
              space_type: r.spaceType as any,
              is_leasable: true,
              occupancy_status: isOccupiedNow ? "occupied" : "vacant",
              source_row_id: r.seatsCount > 0 ? JSON.stringify({ workstations_count: r.seatsCount }) : undefined,
              created_by: auth.userId,
              updated_by: auth.userId,
            },
          });
        }
      }

      if (newSpacesToInsert.length > 0) {
        for (const batch of chunkArray(newSpacesToInsert, 100)) {
          const inserted = await tx
            .insert(space)
            .values(batch.map((b) => b.row))
            .returning({ id: space.id });
          for (let i = 0; i < batch.length; i++) {
            spaceIdByKey.set(batch[i].key, inserted[i].id);
            unitsCreated++;
            if (batch[i].isVacantRow) vacantUnitsCreated++;
          }
        }
      }

      // Mark any pre-existing vacant spaces that now have an active lease
      const preExistingSpaceIdsToOccupy: string[] = [];
      for (const r of validRows) {
        if (!r.hasTenant || r.startDate > todayStr) continue;
        const bldgId = bldgIdByKey.get(r.bldgKey)!;
        const exS = existingSpaceByKey.get(`${bldgId}:${r.unitNum.toLowerCase()}`);
        if (exS && exS.occupancy_status !== "occupied") {
          preExistingSpaceIdsToOccupy.push(exS.id);
        }
      }
      if (preExistingSpaceIdsToOccupy.length > 0) {
        await tx
          .update(space)
          .set({ occupancy_status: "occupied", updated_by: auth.userId, updated_at: new Date() })
          .where(inArray(space.id, Array.from(new Set(preExistingSpaceIdsToOccupy))));
      }

      // RR-79: Persist workstations_count onto pre-existing vacant spaces if re-imported with seat count > 0
      for (const r of validRows) {
        if (r.hasTenant || r.seatsCount <= 0) continue;
        const bldgId = bldgIdByKey.get(r.bldgKey);
        if (!bldgId) continue;
        const exS = existingSpaceByKey.get(`${bldgId}:${r.unitNum.toLowerCase()}`);
        if (exS) {
          let meta: Record<string, any> = {};
          if (typeof (exS as any).source_row_id === "string" && (exS as any).source_row_id.trim().startsWith("{")) {
            try { meta = JSON.parse((exS as any).source_row_id); } catch {}
          }
          meta.workstations_count = r.seatsCount;
          await tx
            .update(space)
            .set({ source_row_id: JSON.stringify(meta), updated_by: auth.userId, updated_at: new Date() })
            .where(eq(space.id, exS.id));
        }
      }

      // Update building & property total areas cleanly when appending to existing structures (RR-47, RR-76)
      // NEVER overwrite a larger declared building/property area with the smaller sum of imported units.
      const affectedBuildingIds = Array.from(new Set(Array.from(bldgIdByKey.values()).filter(Boolean)));
      for (const bId of affectedBuildingIds) {
        try {
          const [bRow] = await tx
            .select({ total_area_sqft: building.total_area_sqft })
            .from(building)
            .where(eq(building.id, bId))
            .limit(1);
          const prevBldgArea = parseFloat(bRow?.total_area_sqft || "0") || 0;
          const [bAreaRow] = await tx
            .select({ total: sql<string>`COALESCE(SUM(${space.chargeable_area_sqft}::numeric), 0)::text` })
            .from(space)
            .where(and(eq(space.building_id, bId), sql`${space.deleted_at} IS NULL`));
          const bSum = parseFloat(bAreaRow?.total || "0") || 0;
          const nextBldgArea = Math.max(prevBldgArea, bSum);
          if (nextBldgArea > prevBldgArea) {
            await tx
              .update(building)
              .set({ total_area_sqft: String(nextBldgArea), updated_at: new Date() })
              .where(eq(building.id, bId));
          }
        } catch {}
      }
      for (const [propKey, propId] of propIdByKey.entries()) {
        const exProp = existingPropByName.get(propKey);
        if (exProp) {
          const [areaRow] = await tx
            .select({ total: sql<string>`COALESCE(SUM(${space.chargeable_area_sqft}::numeric), 0)::text` })
            .from(space)
            .innerJoin(building, eq(space.building_id, building.id))
            .where(
              and(
                eq(building.property_id, propId),
                sql`${space.deleted_at} IS NULL`,
                sql`${building.deleted_at} IS NULL`
              )
            );
          const actualSum = parseFloat(areaRow?.total || "0") || 0;
          const prevArea = parseFloat(exProp.area || "0") || 0;
          // RR-47: Always honor declared property area cap — never overwrite a larger declared area with the sum of imported units
          const declaredForProp = validRows
            .filter((r) => r.propKey === propKey)
            .reduce((max, r) => Math.max(max, r.declaredPropCap || 0), 0);
          const nextArea = Math.max(prevArea, declaredForProp, actualSum);
          if (nextArea > prevArea) {
            await tx
              .update(property)
              .set({ total_leasable_area_sqft: String(nextArea), updated_at: new Date() })
              .where(eq(property.id, propId));
          }
        }
      }

      // 4D. Occupants (ONLY for rows that have a valid tenant and lease — zero orphans!)
      const occIdByKey = new Map<string, string>();
      const newOccsToInsert: Array<{ key: string; row: typeof occupant.$inferInsert }> = [];
      let occSeq = 0;
      for (const r of validRows) {
        if (!r.hasTenant) continue;
        if (occIdByKey.has(r.tenantKey)) continue;
        const propId = propIdByKey.get(r.propKey)!;
        const exByPan = r.tenantPan ? existingOccByPanGstin.get(`${r.tenantPan}:${r.tenantGstin || ""}`) : undefined;
        const exByName = existingOccByName.get(r.tenantName.toLowerCase());
        const exO = exByPan || exByName;

        if (exO) {
          occIdByKey.set(r.tenantKey, exO.id);
        } else if (!newOccsToInsert.some((x) => x.key === r.tenantKey)) {
          occSeq++;
          const occCode = `T-${r.tenantName.replace(/[^A-Za-z0-9]/g, "").slice(0, 4).toUpperCase() || "TEN"}-${occSeq}${crypto
            .randomBytes(3)
            .toString("hex")
            .toUpperCase()}`;
          newOccsToInsert.push({
            key: r.tenantKey,
            row: {
              org_id: auth.orgId,
              client_account_id: clientAccountId,
              occupant_name: r.tenantName,
              occupant_code: occCode,
              email: r.tenantEmail,
              phone: r.tenantPhone,
              pan_number: r.tenantPan,
              gst_number: r.tenantGstin,
              address: r.tenantAddress,
              city: r.city,
              state: r.state,
              postal_code: r.pincode,
              occupant_status: "active",
              occupant_type: "company",
              source_row_id: JSON.stringify({
                property_id: propId,
                trade_name: r.tradeName,
                legal_name: r.tenantName,
                cin_number: r.tenantCin,
                signatory_name: r.signatoryName,
                signatory_designation: "Authorized Signatory",
                alt_contact_name: null,
                alt_contact_phone: null,
              }),
              created_by: auth.userId,
              updated_by: auth.userId,
            },
          });
        }
      }

      if (newOccsToInsert.length > 0) {
        for (const batch of chunkArray(newOccsToInsert, 100)) {
          const inserted = await tx
            .insert(occupant)
            .values(batch.map((b) => b.row))
            .returning({ id: occupant.id });
          for (let i = 0; i < batch.length; i++) {
            occIdByKey.set(batch[i].key, inserted[i].id);
            tenantsCreated++;
          }
        }
      }

      // 4E. Contracts (all bulk-imported leases land in Maker-Checker 'submitted' status -> RR-49!)
      // Support multi-unit single lease grouping via leaseGroupKey + tenantKey -> contract_space links
      const existingHeadLeases = await tx
        .select({ id: contract.id, code: contract.contract_code, end_date: contract.end_date })
        .from(contract)
        .where(and(eq(contract.org_id, auth.orgId), sql`${contract.deleted_at} IS NULL`, eq(contract.contract_type, "head_lease")));
      const headLeaseMetaByCode = new Map<string, { id: string; endDate: string | null }>(
        existingHeadLeases.map((h) => [h.code.toLowerCase().trim(), { id: h.id, endDate: h.end_date || null }])
      );

      const leasedRows = validRows.filter((r) => r.hasTenant);
      const groupedLeases: ValidatedRow[][] = [];
      const groupIdxByKey = new Map<string, number>();
      for (const r of leasedRows) {
        if (r.leaseGroupKey) {
          const gk = `${r.tenantKey}::${r.leaseGroupKey.toLowerCase()}`;
          const existingIdx = groupIdxByKey.get(gk);
          if (existingIdx !== undefined) {
            groupedLeases[existingIdx].push(r);
          } else {
            groupIdxByKey.set(gk, groupedLeases.length);
            groupedLeases.push([r]);
          }
        } else {
          groupedLeases.push([r]);
        }
      }

      // RR-70: Insert head leases FIRST so same-batch subleases can link & validate end_date against parent head lease
      groupedLeases.sort((a, b) => {
        const aHl = a[0].leaseType === "head_lease" ? 0 : 1;
        const bHl = b[0].leaseType === "head_lease" ? 0 : 1;
        return aHl - bHl;
      });

      const contractInserts: Array<{ r: ValidatedRow; group: ValidatedRow[]; row: typeof contract.$inferInsert; isSublease: boolean; parentCode: string | null }> = [];
      const pendingBatchHeadEndDates = new Map<string, string>();
      for (const group of groupedLeases) {
        const r = group[0];
        if (r.leaseType === "head_lease") {
          if (r.leaseGroupKey) pendingBatchHeadEndDates.set(r.leaseGroupKey.toLowerCase().trim(), r.endDate);
          if (r.unitNum) pendingBatchHeadEndDates.set(r.unitNum.toLowerCase().trim(), r.endDate);
        }
      }

      let conSeq = 0;
      for (const group of groupedLeases) {
        const r = group[0];
        const spaceId = spaceIdByKey.get(r.spaceKey)!;
        const occId = occIdByKey.get(r.tenantKey)!;
        const isCurrentlyActive = r.startDate <= todayStr;
        conSeq++;
        const contractCode = `LC-${Date.now().toString().slice(-6)}-${conSeq}${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
        const lockInDays = r.lockInMonths > 0 ? Math.round(r.lockInMonths * 30) : 0;
        const noticeDays = r.noticeMonths >= 0 ? Math.round(r.noticeMonths * 30) : 90;
        const commencementDate =
          r.rcdDate || (r.fitoutDays > 0 ? addDaysYmd(r.startDate, r.fitoutDays) : r.startDate);
        const parentKey = r.parentHeadLeaseCode ? r.parentHeadLeaseCode.toLowerCase().trim() : null;
        const parentHlMeta = parentKey ? headLeaseMetaByCode.get(parentKey) || null : null;
        const parentHlId = parentHlMeta?.id || null;
        const parentEndDate = parentHlMeta?.endDate || (parentKey ? pendingBatchHeadEndDates.get(parentKey) || null : null);
        if (parentEndDate && r.endDate > parentEndDate) {
          rowErrors.push(
            `Row ${r.rowIndex} (${r.tenantName || r.unitNum}) rejected: Sublease end date (${r.endDate}) exceeds parent head lease end date (${parentEndDate}).`
          );
          continue;
        }
        const totalDepositAmt = group.reduce((s, g) => s + g.depositAmt, 0);
        const totalRentAmt = group.reduce((s, g) => s + g.rentAmt, 0);
        const totalSeatsCount = group.reduce((s, g) => s + g.seatsCount, 0);
        const totalAreaSum = group.reduce((s, g) => s + g.areaNum, 0);

        const remarksParts = [
          group.length > 1 ? `Multi-unit lease (${group.length} units)` : null,
          r.possessionDate ? `Possession: ${r.possessionDate}` : null,
          r.rcdDate ? `RCD: ${r.rcdDate}` : null,
          r.mgRentNum ? `MG Rent: ₹${r.mgRentNum.toLocaleString("en-IN")}/mo` : null,
          r.turnoverPctNum ? `Turnover Share: ${r.turnoverPctNum}%` : null,
          r.fitoutDays > 0 ? `Fit-out Period: ${r.fitoutDays} days` : null,
          r.lockInMonths > 0 ? `Lock-in: ${r.lockInMonths} months` : null,
          r.noticeMonths ? `Notice: ${r.noticeMonths} months` : null,
          r.escPct ? `Escalation: ${r.escPct}% / ${r.escFreqMonths}m` : null,
          r.landlordSpv ? `Landlord SPV: ${r.landlordSpv}` : null,
        ]
          .filter(Boolean)
          .join(" | ");

        contractInserts.push({
          r: { ...r, areaNum: totalAreaSum, rentAmt: totalRentAmt, depositAmt: totalDepositAmt, seatsCount: totalSeatsCount },
          group,
          isSublease: Boolean(parentKey),
          parentCode: parentKey,
          row: {
            org_id: auth.orgId,
            client_account_id: clientAccountId,
            space_id: spaceId,
            occupant_id: occId,
            contract_code: contractCode,
            contract_type: r.leaseType,
            direction: r.leaseType === "head_lease" ? "payable" : "receivable",
            billing_model: r.billingModel,
            contract_status: isCurrentlyActive ? "active" : "future",
            approval_status: "submitted", // RR-49: Lands in Maker-Checker Approvals Inbox
            start_date: r.startDate,
            end_date: r.endDate,
            commencement_date: commencementDate,
            deposit_amount_inr: String(totalDepositAmt),
            deposit_months: r.depositMonthsNum !== null ? String(r.depositMonthsNum) : null,
            top_up_on_escalation: r.topUpOnEscalation,
            parent_contract_id: parentHlId,
            contract_relation_type: parentKey ? "sublease_of" : null,
            deposit_status: "pending",
            lock_in_period_days: lockInDays,
            notice_period_days: noticeDays,
            remarks: remarksParts || null,
            source_row_id: JSON.stringify({
              imported_via: "bulk_import",
              fitout_days: r.fitoutDays,
              rent_free_days: r.fitoutDays,
              possession_date: r.possessionDate || undefined,
              rcd_date: commencementDate,
              mg_rent_inr: r.mgRentNum ?? undefined,
              minimum_guarantee_rent: r.mgRentNum ?? undefined,
              turnover_pct: r.turnoverPctNum ?? undefined,
              revenue_share_pct: r.turnoverPctNum ?? undefined,
              lock_in_months: r.lockInMonths,
              notice_period_months: r.noticeMonths,
              escalation_pct: r.escPct,
              escalation_frequency_months: r.escFreqMonths,
              landlord_spv: r.landlordSpv,
              lease_group_key: r.leaseGroupKey || undefined,
              seats_count: totalSeatsCount > 0 ? totalSeatsCount : undefined,
              tds_policy: {
                enabled: true,
                presetMode: "standard_194i_194c",
                rentRatePercent: 10,
                camRatePercent: 2,
                parkingRatePercent: 2,
                utilityRatePercent: 0,
                sectionNote: "Sec 194-I (10% Rent) / 194-C (2% CAM)",
              },
            }),
            version: 1,
            created_by: auth.userId,
            updated_by: auth.userId,
          },
        });
      }

      if (contractInserts.length > 0) {
        for (const batch of chunkArray(contractInserts, 80)) {
          const insertedContracts = await tx
            .insert(contract)
            .values(batch.map((b) => b.row))
            .returning({ id: contract.id, contract_code: contract.contract_code });

          // RR-70: Index newly inserted head leases & link any same-batch subleases
          for (let i = 0; i < batch.length; i++) {
            const { r } = batch[i];
            const newId = insertedContracts[i].id;
            const newCode = insertedContracts[i].contract_code;
            if (r.leaseType === "head_lease") {
              headLeaseMetaByCode.set(newCode.toLowerCase().trim(), { id: newId, endDate: r.endDate });
              if (r.leaseGroupKey) headLeaseMetaByCode.set(r.leaseGroupKey.toLowerCase().trim(), { id: newId, endDate: r.endDate });
              if (r.unitNum) headLeaseMetaByCode.set(r.unitNum.toLowerCase().trim(), { id: newId, endDate: r.endDate });
            }
          }
          for (let i = 0; i < batch.length; i++) {
            const b = batch[i];
            if (b.isSublease && b.parentCode && !b.row.parent_contract_id) {
              const parentMeta = headLeaseMetaByCode.get(b.parentCode);
              if (parentMeta?.id) {
                await tx
                  .update(contract)
                  .set({ parent_contract_id: parentMeta.id, contract_relation_type: "sublease_of" })
                  .where(eq(contract.id, insertedContracts[i].id));
              }
            }
          }

          const csRows: Array<typeof contractSpace.$inferInsert> = [];
          const rentChargeRows: Array<{ batchIdx: number; row: typeof contractCharge.$inferInsert }> = [];
          const camChargeRows: Array<typeof contractCharge.$inferInsert> = [];
          const concessionRows: Array<typeof concession.$inferInsert> = [];

          for (let i = 0; i < batch.length; i++) {
            const { r, group } = batch[i];
            const newContractId = insertedContracts[i].id;
            const commencementDate =
              r.rcdDate || (r.fitoutDays > 0 ? addDaysYmd(r.startDate, r.fitoutDays) : r.startDate);

            for (const gRow of group) {
              csRows.push({
                org_id: auth.orgId,
                client_account_id: clientAccountId,
                contract_id: newContractId,
                space_id: spaceIdByKey.get(gRow.spaceKey)!,
                area_allocated_sqft: String(gRow.areaNum),
                created_by: auth.userId,
                updated_by: auth.userId,
              });
            }

            rentChargeRows.push({
              batchIdx: i,
              row: {
                org_id: auth.orgId,
                client_account_id: clientAccountId,
                contract_id: newContractId,
                component: "base_rent",
                calc_basis: r.billingModel === "seats" ? "per_seat" : "fixed",
                quantity_basis: r.billingModel === "seats" ? String(r.seatsCount || 1) : null,
                rate: String(r.billingModel === "seats" && r.seatsCount > 0 ? Math.round((r.rentAmt / r.seatsCount) * 100) / 100 : r.rentAmt),
                rate_period: "month",
                billing_mode: "advance",
                invoice_group: "rent",
                start_date: r.startDate,
                end_date: r.endDate,
                created_by: auth.userId,
                updated_by: auth.userId,
              },
            });

            if (r.fitoutDays > 0 && commencementDate > r.startDate) {
              concessionRows.push({
                org_id: auth.orgId,
                client_account_id: clientAccountId,
                contract_id: newContractId,
                concession_type: "rent_free",
                start_date: r.startDate,
                end_date: addDaysYmd(commencementDate, -1),
                concession_value: "100",
                description: `${r.fitoutDays} days rent-free fit-out period (Excel Import)`,
                created_by: auth.userId,
                updated_by: auth.userId,
              });
            }

            if (r.camRate > 0) {
              camChargeRows.push({
                org_id: auth.orgId,
                client_account_id: clientAccountId,
                contract_id: newContractId,
                component: "cam",
                calc_basis: "per_area",
                quantity_basis: String(r.areaNum),
                rate: String(r.camRate),
                rate_period: "month",
                billing_mode: "advance",
                invoice_group: "cam",
                start_date: r.startDate,
                end_date: r.endDate,
                created_by: auth.userId,
                updated_by: auth.userId,
              });
            }

            if (r.turnoverPctNum !== null && r.turnoverPctNum > 0) {
              camChargeRows.push({
                org_id: auth.orgId,
                client_account_id: clientAccountId,
                contract_id: newContractId,
                component: "turnover_rent",
                calc_basis: "pct_of_turnover",
                quantity_basis: null,
                rate: "0", // RR-69: Never store % in rate (was multiplying % × area as invented sales!)
                turnover_mode: "higher_of_mg_or_pct",
                mg_amount: String(r.mgRentNum ?? r.rentAmt),
                turnover_pct: String(r.turnoverPctNum),
                rate_period: "month",
                billing_mode: "arrears",
                invoice_group: "rent",
                start_date: commencementDate,
                end_date: r.endDate,
                created_by: auth.userId,
                updated_by: auth.userId,
              });
            }
          }

          if (csRows.length > 0) {
            await tx.insert(contractSpace).values(csRows).onConflictDoNothing();
          }

          const insertedRentCharges = await tx
            .insert(contractCharge)
            .values(rentChargeRows.map((x) => x.row))
            .returning({ id: contractCharge.id });

          if (camChargeRows.length > 0) {
            await tx.insert(contractCharge).values(camChargeRows);
          }
          if (concessionRows.length > 0) {
            await tx.insert(concession).values(concessionRows);
          }

          // Multi-year escalation rent steps honoring escalationFrequencyMonths (e.g., 12m, 24m, 36m)
          const rentStepRows: Array<typeof rentStep.$inferInsert> = [];
          for (let i = 0; i < batch.length; i++) {
            const { r } = batch[i];
            const rentChargeId = insertedRentCharges[i]?.id;
            if (!rentChargeId || r.escPct <= 0 || r.rentAmt <= 0) continue;

            const [sy, sm, sd] = r.startDate.split("-").map(Number);
            let runningRate =
              r.billingModel === "seats" && r.seatsCount > 0
                ? Math.round((r.rentAmt / r.seatsCount) * 100) / 100
                : r.rentAmt;
            const freqYears = Math.max(1, Math.round(r.escFreqMonths / 12));
            let stepNo = 2;
            for (let yr = freqYears; yr <= 25; yr += freqYears) {
              const ty = sy + yr;
              const lastDay = new Date(Date.UTC(ty, sm, 0)).getUTCDate();
              const effDate = `${ty}-${String(sm).padStart(2, "0")}-${String(Math.min(sd, lastDay)).padStart(2, "0")}`;
              if (effDate > r.endDate) break;
              runningRate = Math.round(runningRate * (1 + r.escPct / 100) * 100) / 100;
              rentStepRows.push({
                org_id: auth.orgId,
                client_account_id: clientAccountId,
                contract_charge_id: rentChargeId,
                step_no: stepNo++,
                effective_date: effDate,
                escalation_type: "percentage",
                escalation_value: String(r.escPct),
                cycle_months: r.escFreqMonths, // RR-79: Persist escalation cycle frequency
                rate: runningRate.toFixed(2),
                // RR-75: Historical escalation steps already elapsed before import date are marked 'applied'
                status: effDate <= todayStr ? "applied" : "scheduled",
                applied_at: effDate <= todayStr ? new Date() : null,
                created_by: auth.userId,
                updated_by: auth.userId,
              });
            }
          }

          if (rentStepRows.length > 0) {
            for (const stepChunk of chunkArray(rentStepRows, 200)) {
              await tx.insert(rentStep).values(stepChunk);
            }
          }

          contractsCreated += insertedContracts.length;
        }
      }

      // 4F. Write immutable Audit Trail entries into rentRollAuditLogs (RR-50)
      await writeRentRollAuditLog({
        tx,
        orgId: auth.orgId,
        actorEmail: auth.userEmail,
        actorRole: auth.role,
        entityName: `Bulk Import (${validRows.length} rows)`,
        action: "BULK_IMPORT",
        newValues: {
          propertiesCreated,
          unitsCreated,
          vacantUnitsCreated,
          tenantsCreated,
          contractsCreated,
          rejectedRows: rowErrors.length,
          source: "Bulk Excel/CSV Import",
        },
      });

      return { propertiesCreated, unitsCreated, vacantUnitsCreated, tenantsCreated, contractsCreated };
    });

    const responsePayload = {
      success: true,
      message: `Imported ${resultStats.contractsCreated} leases & ${resultStats.unitsCreated} units (${resultStats.vacantUnitsCreated} vacant).${
        rowErrors.length > 0 ? ` ${rowErrors.length} rows rejected without creating orphan records.` : ""
      }`,
      stats: {
        ...resultStats,
        totalRowsProcessed: rows.length,
        rejectedCount: rowErrors.length,
        warnings: rowErrors.length > 0 ? rowErrors : undefined,
      },
    };

    if (idempotencyKey) {
      const entry = { ts: Date.now(), payload: responsePayload };
      completedIdempotencyCache.set(idempotencyKey, entry);
      await writeOrgKv(`bulk_import_done:${idempotencyKey}`, auth.orgId, entry).catch(() => {});
    }

    return NextResponse.json(responsePayload);
  } catch (err: any) {
    console.error("Bulk rent roll import error:", err);
    return NextResponse.json(
      {
        error: "Bulk import failed and rolled back cleanly. No partial records were committed.",
        message: sanitizeImportError(err, "Database rejected batch; transaction rolled back cleanly."),
      },
      { status: 500 }
    );
  } finally {
    if (lockKey) {
      inFlightBatchLocks.delete(lockKey);
      if (lockOrgId) {
        await writeOrgKv(`bulk_import_lock:${lockKey}`, lockOrgId, { lockedAt: 0 }).catch(() => {});
      }
    }
  }
}
