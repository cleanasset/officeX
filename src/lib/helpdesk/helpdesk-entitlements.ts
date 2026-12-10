export type HelpdeskTier = "none" | "standalone" | "cafm";

export interface HelpdeskEntitlements {
  tier: HelpdeskTier;
  tierName: string;
  monthlyPricePerBuilding: number;
  canManageTickets: boolean;
  canUseQrDispatch: boolean;
  canBookRooms: boolean;
  canSendBroadcasts: boolean;
}

export const HELPDESK_PRICE_PER_BUILDING_INR = 3499;

export const HELPDESK_TIERS: Record<HelpdeskTier, HelpdeskEntitlements> = {
  none: {
    tier: "none",
    tierName: "Unsubscribed",
    monthlyPricePerBuilding: 0,
    canManageTickets: false,
    canUseQrDispatch: false,
    canBookRooms: false,
    canSendBroadcasts: false,
  },
  standalone: {
    tier: "standalone",
    tierName: "Tenant Helpdesk & Rooms",
    monthlyPricePerBuilding: HELPDESK_PRICE_PER_BUILDING_INR,
    canManageTickets: true,
    canUseQrDispatch: true,
    canBookRooms: true,
    canSendBroadcasts: true,
  },
  cafm: {
    tier: "cafm",
    tierName: "CAFM Enterprise Suite",
    monthlyPricePerBuilding: 19999,
    canManageTickets: true,
    canUseQrDispatch: true,
    canBookRooms: true,
    canSendBroadcasts: true,
  },
};

export function getHelpdeskEntitlements(planName?: string | null): HelpdeskEntitlements {
  const lower = String(planName || "").toLowerCase();
  if (!lower || lower === "none" || lower === "free") return HELPDESK_TIERS.none;
  if (lower.includes("cafm") || lower.includes("suite") || lower.includes("reit") || lower.includes("enterprise")) {
    return HELPDESK_TIERS.cafm;
  }
  if (lower.includes("helpdesk") || lower.includes("room") || lower.includes("workplace")) {
    return HELPDESK_TIERS.standalone;
  }
  return HELPDESK_TIERS.none;
}
