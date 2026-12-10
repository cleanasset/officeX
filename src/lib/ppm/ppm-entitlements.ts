import { getAdminPool } from "@/lib/admin-db";

export type PpmTier = "none" | "essentials" | "pro" | "cafm";

export interface PpmEntitlements {
  tier: PpmTier;
  tierName: string;
  monthlyPricePerBuilding: number;
  maxAssetsPerBuilding: number; // -1 for unlimited
  canAccessSchedule: boolean;
  canManageAssets: boolean;
  canUseQrPassports: boolean;
  canExportReports: boolean;
}

export const PPM_PRICE_PER_BUILDING_INR = 6999;

export const PPM_TIERS: Record<PpmTier, PpmEntitlements> = {
  none: {
    tier: "none",
    tierName: "Unsubscribed",
    monthlyPricePerBuilding: 0,
    maxAssetsPerBuilding: 0,
    canAccessSchedule: false,
    canManageAssets: false,
    canUseQrPassports: false,
    canExportReports: false,
  },
  essentials: {
    tier: "essentials",
    tierName: "52-Week PPM & Asset QR",
    monthlyPricePerBuilding: PPM_PRICE_PER_BUILDING_INR,
    maxAssetsPerBuilding: -1,
    canAccessSchedule: true,
    canManageAssets: true,
    canUseQrPassports: true,
    canExportReports: true,
  },
  pro: {
    tier: "pro",
    tierName: "52-Week PPM Pro",
    monthlyPricePerBuilding: PPM_PRICE_PER_BUILDING_INR,
    maxAssetsPerBuilding: -1,
    canAccessSchedule: true,
    canManageAssets: true,
    canUseQrPassports: true,
    canExportReports: true,
  },
  cafm: {
    tier: "cafm",
    tierName: "CAFM Enterprise Suite",
    monthlyPricePerBuilding: 19999,
    maxAssetsPerBuilding: -1,
    canAccessSchedule: true,
    canManageAssets: true,
    canUseQrPassports: true,
    canExportReports: true,
  },
};

export function getPpmEntitlements(planName?: string | null): PpmEntitlements {
  const lower = String(planName || "").toLowerCase();
  if (!lower || lower === "none" || lower === "free") return PPM_TIERS.none;
  if (lower.includes("cafm") || lower.includes("suite") || lower.includes("reit") || lower.includes("enterprise")) {
    return PPM_TIERS.cafm;
  }
  if (lower.includes("ppm") || lower.includes("maintenance")) {
    return lower.includes("pro") ? PPM_TIERS.pro : PPM_TIERS.essentials;
  }
  return PPM_TIERS.none;
}

export interface GlobalSaasPricing {
  cafmEssentialsMonthly: number;
  cafmProMonthly: number;
  cafmEnterpriseMonthly: number;
  cafmProRatePerSqft: number;
  cafmEnterpriseRatePerSqft: number;
  rentRollRatePerSqft: number;
  ppmModuleMonthly: number;
  visitorMonthly: number;
  complianceMonthly: number;
  leaseCrmMonthly: number;
  helpdeskMonthly: number;
}

export async function getAuthoritativePricingConfig(): Promise<GlobalSaasPricing> {
  const defaults: GlobalSaasPricing = {
    cafmEssentialsMonthly: 19999,
    cafmProMonthly: 39999,
    cafmEnterpriseMonthly: 79999,
    cafmProRatePerSqft: 2.0,
    cafmEnterpriseRatePerSqft: 3.5,
    rentRollRatePerSqft: 1.0,
    ppmModuleMonthly: PPM_PRICE_PER_BUILDING_INR,
    visitorMonthly: 1499,
    complianceMonthly: 1500,
    leaseCrmMonthly: 5999,
    helpdeskMonthly: 3499,
  };

  try {
    const pool = getAdminPool();
    const res = await pool
      .query(`SELECT data FROM system_kv_store WHERE key = 'officex_global_pricing' LIMIT 1`)
      .catch(() => ({ rows: [] }));
    const saas = res.rows?.[0]?.data?.saasModules;
    if (saas) {
      return {
        cafmEssentialsMonthly: Number(saas.cafmEssentialsMonthly) || defaults.cafmEssentialsMonthly,
        cafmProMonthly: Number(saas.cafmProMonthly) || defaults.cafmProMonthly,
        cafmEnterpriseMonthly: Number(saas.cafmEnterpriseMonthly) || defaults.cafmEnterpriseMonthly,
        cafmProRatePerSqft: Number(saas.cafmProRatePerSqft) || defaults.cafmProRatePerSqft,
        cafmEnterpriseRatePerSqft: Number(saas.cafmEnterpriseRatePerSqft) || defaults.cafmEnterpriseRatePerSqft,
        rentRollRatePerSqft: Number(saas.rentRollRatePerSqft) || defaults.rentRollRatePerSqft,
        ppmModuleMonthly: Number(saas.ppmModuleMonthly) || defaults.ppmModuleMonthly,
        visitorMonthly: Number(saas.visitorModuleMonthly) || defaults.visitorMonthly,
        complianceMonthly: Number(saas.complianceModuleMonthly) || defaults.complianceMonthly,
        leaseCrmMonthly: Number(saas.leaseCrmMonthly) || defaults.leaseCrmMonthly,
        helpdeskMonthly: Number(saas.helpdeskModuleMonthly) || defaults.helpdeskMonthly,
      };
    }
  } catch {}
  return defaults;
}

/**
 * Authoritative server-side price computation matching OperatePricingSection & Gate modals.
 * Prevents tampered client amounts (e.g. paying ₹1 for an enterprise plan).
 */
export async function computeAuthoritativeSubscriptionAmountInr(params: {
  productCode: string;
  edition?: string;
  billingCycle?: string;
  propertyCount?: number;
  subscribedSqft?: number | null;
  discountPct?: number;
}): Promise<{
  baseMonthlyInr: number;
  billedTotalBeforeDiscountInr: number;
  discountAmountInr: number;
  finalAmountInr: number;
  unitPriceInr: number;
}> {
  const pricing = await getAuthoritativePricingConfig();
  const code = String(params.productCode || "CAFM").trim().toUpperCase();
  const ed = String(params.edition || "pro").trim().toLowerCase();
  const isAnnual = params.billingCycle === "annual";
  const annualMult = isAnnual ? 0.85 : 1.0;
  const count = Math.max(1, Math.floor(Number(params.propertyCount) || 1));
  const safeSqft = Math.max(1000, Number(params.subscribedSqft) || 50000);

  let baseMonthlyInr = 0;
  let unitPriceInr = 0;

  if (code === "CAFM") {
    if (ed === "essentials") {
      unitPriceInr = pricing.cafmEssentialsMonthly;
      baseMonthlyInr = Math.round(unitPriceInr * annualMult);
    } else if (ed === "enterprise") {
      unitPriceInr = pricing.cafmEnterpriseMonthly;
      const extra = safeSqft > 100000 ? (safeSqft - 100000) * pricing.cafmEnterpriseRatePerSqft * 0.08 : 0;
      baseMonthlyInr = Math.round((unitPriceInr + extra) * annualMult);
    } else {
      unitPriceInr = pricing.cafmProMonthly;
      const extra = safeSqft > 50000 ? (safeSqft - 50000) * pricing.cafmProRatePerSqft * 0.1 : 0;
      baseMonthlyInr = Math.round((unitPriceInr + extra) * annualMult);
    }
  } else if (code === "RR" || code === "RENTROLL") {
    unitPriceInr = Math.round(safeSqft * pricing.rentRollRatePerSqft);
    baseMonthlyInr = Math.round(unitPriceInr * annualMult);
  } else if (code === "PPM") {
    unitPriceInr = pricing.ppmModuleMonthly;
    baseMonthlyInr = Math.round(unitPriceInr * count * annualMult);
  } else if (code === "VISITOR" || code === "VC") {
    unitPriceInr = ed === "pro" ? 2999 : pricing.visitorMonthly;
    baseMonthlyInr = Math.round(unitPriceInr * count * annualMult);
  } else if (code === "COMPLIANCE") {
    unitPriceInr = pricing.complianceMonthly;
    baseMonthlyInr = Math.round(unitPriceInr * count * annualMult);
  } else if (code === "CRM") {
    unitPriceInr = pricing.leaseCrmMonthly;
    baseMonthlyInr = Math.round(unitPriceInr * annualMult);
  } else if (code === "HELPDESK") {
    unitPriceInr = pricing.helpdeskMonthly;
    baseMonthlyInr = Math.round(unitPriceInr * count * annualMult);
  } else {
    unitPriceInr = pricing.cafmProMonthly;
    baseMonthlyInr = Math.round(unitPriceInr * annualMult);
  }

  const billedTotalBeforeDiscountInr = isAnnual ? baseMonthlyInr * 12 : baseMonthlyInr;
  const pct = Math.max(0, Math.min(100, Number(params.discountPct) || 0));
  const discountAmountInr = Math.round(((billedTotalBeforeDiscountInr * pct) / 100) * 100) / 100;
  const finalAmountInr = Math.max(0, Math.round((billedTotalBeforeDiscountInr - discountAmountInr) * 100) / 100);

  return {
    baseMonthlyInr,
    billedTotalBeforeDiscountInr,
    discountAmountInr,
    finalAmountInr,
    unitPriceInr,
  };
}
