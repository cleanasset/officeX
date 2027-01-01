export type SpecRoleKey =
  | "super_admin"
  | "org_admin"
  | "owner"
  | "owner_principal"
  | "client_principal"
  | "property_manager"
  | "finance"
  | "finance_manager"
  | "finance_maker"
  | "finance_checker"
  | "finance_controller"
  | "approver"
  | "facility_manager"
  | "security_manager"
  | "receptionist"
  | "leasing_manager"
  | "asset_manager"
  | "occupant"
  | "tenant"
  | "auditor"
  | "admin_ops"
  | "platform_support"
  | "legal_counsel"
  | "broker"
  | "vendor";

// §5.14 Permissions Matrix Mapping
export const ROLE_CAPABILITIES: Record<string, string[]> = {
  super_admin: ["*"],
  org_admin: ["*"],
  owner: [
    "view_portfolio",
    "view_owner_statement",
    "approve_contract",
    "view_financials",
    "view_invoices",
    "view_aging",
    "download_mis",
  ],
  client_principal: [
    "view_portfolio",
    "view_owner_statement",
    "view_financials",
    "view_invoices",
    "view_aging",
    "download_mis",
  ],
  property_manager: [
    "view_portfolio",
    "create_contract",
    "edit_contract",
    "submit_contract",
    "view_spaces",
    "record_exit",
    "view_today_queue",
    "snooze_task",
    "view_tenants",
  ],
  finance_manager: [
    "view_portfolio",
    "approve_contract",
    "reject_contract",
    "approve_invoice",
    "reject_invoice",
    "record_payment",
    "allocate_payment",
    "approve_writeoff",
    "create_billing_run",
    "view_financials",
    "view_aging",
    "view_owner_statement",
  ],
  finance: [
    "view_portfolio",
    "approve_contract",
    "reject_contract",
    "approve_invoice",
    "reject_invoice",
    "record_payment",
    "allocate_payment",
    "approve_writeoff",
    "create_billing_run",
    "view_financials",
    "view_aging",
  ],
  approver: [
    "approve_contract",
    "reject_contract",
    "approve_invoice",
    "reject_invoice",
    "approve_writeoff",
  ],
  leasing_manager: [
    "view_portfolio",
    "view_vacancies",
    "create_deal",
    "edit_deal",
    "advance_deal",
    "view_expiry_pipeline",
    "view_arrears_flag",
  ],
  broker: [
    "view_marketplace",
    "register_client_lead",
    "schedule_site_visit",
    "advance_broker_deal",
    "view_brokerage",
  ],
  facility_manager: [
    "view_fm_tasks",
    "enter_meter_readings",
    "manage_cam_pools",
    "submit_service_dispute",
    "view_technical_compliance",
  ],
  security_manager: [
    "manage_visitors",
    "approve_visitors",
    "manage_watchlist",
    "manage_emergency",
    "export_visitor_reports",
  ],
  receptionist: [
    "create_visitors",
    "checkin_checkout_visitors",
    "view_watchlist",
    "issue_badges",
  ],
  occupant: [
    "view_own_invoices",
    "make_payment",
    "raise_dispute",
    "download_receipts",
    "view_statement_of_account",
  ],
  tenant: [
    "view_own_invoices",
    "make_payment",
    "raise_dispute",
    "download_receipts",
    "view_statement_of_account",
  ],
  asset_manager: [
    "view_portfolio",
    "view_financials",
    "view_forecast",
    "view_pnl",
    "view_wale",
    "download_mis",
  ],
  auditor: [
    "view_portfolio",
    "view_financials",
    "view_audit_logs",
    "view_snapshots",
    "verify_tds",
    "download_mis",
  ],
  admin_ops: [
    "import_data",
    "map_schema",
    "fix_exceptions",
    "manage_templates",
  ],
  platform_support: [
    "view_diagnostics",
    "break_glass_read",
  ],
  legal_counsel: [
    "view_contracts",
    "review_clauses",
    "verify_stamp_duty",
  ],
};

export function hasCapability(role: string, action: string): boolean {
  const normRole = normalizeRoleKey(role);
  const caps = ROLE_CAPABILITIES[normRole] || [];
  if (caps.includes("*")) return true;
  return caps.includes(action);
}

export function normalizeRoleKey(rawRole?: string | null): SpecRoleKey {
  const norm = String(rawRole || "").trim().toLowerCase().replace(/\s+/g, "_");
  if (!norm || norm === "properties") return "owner";
  if (norm === "super_admin" || norm === "super_administrator" || norm === "admin") return "super_admin";
  if (norm === "org_admin") return "org_admin";
  if (norm === "client_principal") return "client_principal";
  if (norm === "asset_manager") return "asset_manager";
  if (
    norm === "property_manager" ||
    norm === "pm" ||
    norm === "pm_company" ||
    norm === "pm_agency" ||
    norm === "msp" ||
    norm.includes("property_manager") ||
    norm.includes("centre_manager")
  ) {
    return "property_manager";
  }
  if (
    norm === "facility_manager" ||
    norm === "fm" ||
    norm === "fm_company" ||
    norm === "fm_operator" ||
    norm === "ops" ||
    norm === "ops_staff" ||
    norm.includes("facility_manager")
  ) {
    return "facility_manager";
  }
  // RBAC: Match specific finance sub-roles BEFORE broad .includes("finance") so finance_maker NEVER escalates to finance_manager!
  if (norm === "finance_maker") return "finance_maker";
  if (norm === "finance_checker") return "finance_checker";
  if (norm === "finance_controller") return "finance_controller";
  if (norm === "approver") return "approver";
  if (norm === "legal_counsel") return "legal_counsel";
  if (norm === "admin_ops") return "admin_ops";
  if (norm === "platform_support") return "platform_support";
  if (norm === "owner_principal") return "owner_principal";
  if (norm === "finance_manager" || norm === "finance" || norm.includes("finance")) {
    return "finance_manager";
  }
  if (norm === "broker" || norm === "channel_partner" || norm.includes("broker")) {
    return "broker";
  }
  if (
    norm === "leasing_manager" ||
    norm === "leasing" ||
    norm.includes("leasing")
  ) {
    return "leasing_manager";
  }
  if (norm === "auditor" || norm.includes("auditor")) return "auditor";
  if (
    norm === "security_manager" ||
    norm === "security" ||
    norm === "cso" ||
    norm.includes("security")
  ) {
    return "security_manager";
  }
  if (
    norm === "receptionist" ||
    norm === "front_desk" ||
    norm === "concierge" ||
    norm === "guard" ||
    norm.includes("reception")
  ) {
    return "receptionist";
  }
  if (norm.includes("compliance") || norm === "ehs_manager" || norm === "ehs") return "facility_manager";
  if (norm === "vendor" || norm === "vendor_admin" || norm.includes("vendor")) return "vendor";
  if (norm === "tenant" || norm === "occupant" || norm === "tenant_admin" || norm.includes("tenant")) {
    return "tenant";
  }
  if (norm === "owner" || norm.includes("owner") || norm.includes("landlord")) return "owner";
  return (norm as SpecRoleKey) || "owner";
}

export function getRoleHomeDashboard(rawRole?: string | null): string {
  const key = normalizeRoleKey(rawRole);
  switch (key) {
    case "super_admin":
      return "/admin";
    case "property_manager":
      return "/dashboard/pm";
    case "facility_manager":
      return "/dashboard/fm";
    case "security_manager":
    case "receptionist":
      return "/vc/dashboard";
    case "finance_manager":
    case "finance":
      return "/dashboard/finance";
    case "leasing_manager":
      return "/dashboard/leasing";
    case "auditor":
      return "/reporting/mis";
    case "tenant":
    case "occupant":
      return "/portal";
    case "vendor":
      return "/vendor";
    case "broker":
      return "/broker";
    case "owner":
    case "org_admin":
    case "client_principal":
    case "asset_manager":
    default:
      return "/dashboard/owner";
  }
}

export function isRestrictedDelegatedRole(rawRole?: string | null): boolean {
  const key = normalizeRoleKey(rawRole);
  return [
    "property_manager",
    "facility_manager",
    "security_manager",
    "receptionist",
    "finance_manager",
    "finance_maker",
    "finance_checker",
    "finance_controller",
    "finance",
    "approver",
    "leasing_manager",
    "auditor",
    "legal_counsel",
    "admin_ops",
    "platform_support",
    "client_principal",
    "asset_manager",
    "tenant",
    "occupant",
    "vendor",
    "broker",
  ].includes(key);
}

function matchesPrefix(pathname: string, prefixes: string[]): boolean {
  const clean = pathname.replace(/\/$/, "") || "/";
  for (const p of prefixes) {
    if (p.endsWith("*")) {
      const base = p.slice(0, -1);
      if (clean === base.replace(/\/$/, "") || clean.startsWith(base)) return true;
    } else if (clean === p) {
      return true;
    }
  }
  return false;
}

/**
 * Enforces strict page-level route isolation per active role.
 * Ensures third-party invited users (PM, FM, Broker, Auditor, Tenant, Vendor)
 * cannot navigate into Owner dashboards or unauthorized company consoles.
 */
export function canRoleAccessPath(rawRole: string | null | undefined, pathname: string): boolean {
  const clean = (pathname || "/").split("?")[0].replace(/\/$/, "") || "/";
  const key = normalizeRoleKey(rawRole);

  // Common utility / neutral routes
  const neutralPrefixes = [
    "/",
    "/login",
    "/signup",
    "/invite",
    "/profile/*",
    "/support",
    "/marketplace/*",
    "/fm-marketplace",
    "/broker/register",
    "/vendor/register",
    "/public/*",
    "/dashboard",
  ];
  if (matchesPrefix(clean, neutralPrefixes)) {
    return true;
  }

  if (key === "super_admin") {
    return true;
  }

  if (clean === "/admin" || clean.startsWith("/admin/")) {
    return false;
  }

  if (
    key === "owner" ||
    key === "owner_principal" ||
    key === "org_admin" ||
    key === "client_principal" ||
    key === "asset_manager"
  ) {
    // Owner & Asset roles control portfolio, rent roll, approvals, settings, reporting
    return !clean.startsWith("/portal") && !clean.startsWith("/vendor");
  }

  if (key === "property_manager") {
    return matchesPrefix(clean, [
      "/dashboard/pm",
      "/dashboard/pm/*",
      "/properties/registry",
      "/contracts",
      "/contracts/*",
      "/operate/renewals",
      "/operate/escalations",
      "/operate/forecast",
      "/operate/invoices",
      "/operate/collections",
      "/operate/meters",
      "/operate/cam-pools",
      "/operate/stacking",
      "/operate/billing-runs",
      "/operate/credit-notes",
      "/operate/deposits",
      "/operate/disputes",
      "/operate/payments",
      "/operate/sync/bank-reconcile",
      "/operate/lease-crm",
      "/operate/seat-counts",
      "/operate/seats",
      "/operate/compliance",
      "/operate/visitors",
      "/vc/compliance",
      "/vc/compliance/*",
      "/vc/visitors",
      "/vc/visitors/*",
      "/vc/dashboard",
      "/vc/badges",
      "/vc/billing",
      "/operations/meters",
      "/operations/seat-counts",
      "/settings/meters",
      "/billing",
      "/billing/*",
      "/collections",
      "/escalations",
      "/renewals",
      "/stacking",
      "/credit-notes",
      "/deposits",
      "/disputes",
      "/deals",
      "/payments",
      "/payments/*",
      "/spaces",
      "/spaces/*",
    ]);
  }

  if (key === "facility_manager") {
    return matchesPrefix(clean, [
      "/dashboard/fm",
      "/dashboard/fm/*",
      "/operate/meters",
      "/operate/cam-pools",
      "/operate/disputes",
      "/operate/helpdesk",
      "/operate/ppm",
      "/operate/compliance",
      "/operate/visitors",
      "/operations/meters",
      "/settings/meters",
      "/ops",
      "/ops/*",
      "/properties/registry",
      "/vc/*",
    ]);
  }

  if (
    key === "finance_manager" ||
    key === "finance_maker" ||
    key === "finance_checker" ||
    key === "finance_controller" ||
    key === "approver" ||
    key === "finance"
  ) {
    return matchesPrefix(clean, [
      "/dashboard/finance",
      "/dashboard/finance/*",
      "/operate/invoices",
      "/operate/collections",
      "/operate/payments",
      "/operate/credit-notes",
      "/operate/billing-runs",
      "/operate/deposits",
      "/operate/sync/*",
      "/operate/snapshots",
      "/operate/disputes",
      "/approvals",
      "/reporting/mis",
      "/billing",
      "/billing/*",
      "/collections",
      "/payments",
      "/payments/*",
      "/credit-notes",
      "/deposits",
      "/snapshots",
      "/sync/*",
    ]);
  }

  if (key === "leasing_manager") {
    return matchesPrefix(clean, [
      "/dashboard/leasing",
      "/dashboard/leasing/*",
      "/leasing",
      "/leasing/*",
      "/operate/lease-crm",
      "/operate/stacking",
      "/operate/renewals",
      "/deals",
      "/properties/registry",
      "/contracts",
      "/contracts/*",
      "/renewals",
      "/stacking",
      "/spaces",
      "/spaces/*",
    ]);
  }

  if (key === "security_manager") {
    return matchesPrefix(clean, [
      "/vc/dashboard",
      "/vc/visitors",
      "/vc/visitors/*",
      "/vc/badges",
      "/vc/settings",
      "/operate/visitors",
    ]);
  }

  if (key === "receptionist") {
    return matchesPrefix(clean, [
      "/vc/dashboard",
      "/vc/visitors",
      "/vc/visitors/check-in",
      "/vc/visitors/walk-in",
      "/vc/visitors/checkout",
      "/vc/visitors/pre-register",
      "/vc/visitors/live",
      "/vc/visitors/contractor",
      "/vc/visitors/delivery",
      "/vc/visitors/emergency",
      "/vc/visitors/watchlist",
      "/vc/badges",
      "/operate/visitors",
    ]);
  }

  if (key === "auditor") {
    return matchesPrefix(clean, [
      "/reporting",
      "/reporting/*",
      "/reports",
      "/reports/*",
      "/operate/rent-roll/register",
      "/operate/forecast",
      "/operate/invoices",
      "/operate/payments",
      "/operate/snapshots",
      "/operate/compliance",
      "/settings/audit",
      "/vc/dashboard",
      "/vc/compliance",
      "/vc/compliance/audit",
      "/vc/compliance/evidence",
      "/vc/compliance/reports",
      "/vc/compliance/inspections",
      "/vc/compliance/calendar",
      "/snapshots",
    ]);
  }

  if (key === "tenant" || key === "occupant") {
    return matchesPrefix(clean, [
      "/portal",
      "/portal/*",
      "/tenant",
      "/tenant/*",
      "/operate/visitors",
      "/vc/visitors/pre-register",
      "/vc/visitors/approvals",
      "/vc/badges",
    ]);
  }

  if (key === "vendor") {
    return matchesPrefix(clean, [
      "/vendor",
      "/vendor/*",
      "/vc/compliance/vendor",
      "/vc/compliance/permits",
      "/vc/compliance/evidence",
    ]);
  }

  if (key === "broker") {
    return matchesPrefix(clean, [
      "/broker",
      "/broker/*",
      "/marketplace",
      "/marketplace/*",
      "/public/*",
    ]);
  }

  return false;
}

/**
 * Canonical strict allowlists for Rent Roll API routes.
 * Every check MUST fail closed for unlisted roles (broker, vendor, receptionist, security_manager, etc.).
 */
export const RR_OWNER_ADMIN_ROLES = new Set<string>([
  "owner",
  "org_admin",
  "owner_principal",
  "client_principal",
  "super_admin",
]);

export const RR_FINANCE_APPROVER_ROLES = new Set<string>([
  "owner",
  "org_admin",
  "owner_principal",
  "client_principal",
  "asset_manager",
  "finance_manager",
  "finance_checker",
  "finance_controller",
  "finance",
  "approver",
  "super_admin",
]);

export const RR_FINANCE_ONLY_READ_ROLES = new Set<string>([
  "owner",
  "org_admin",
  "owner_principal",
  "client_principal",
  "asset_manager",
  "finance_manager",
  "finance_maker",
  "finance_checker",
  "finance_controller",
  "finance",
  "approver",
  "auditor",
  "super_admin",
]);

export const RR_FINANCIAL_READ_ROLES = new Set<string>([
  "owner",
  "org_admin",
  "owner_principal",
  "client_principal",
  "asset_manager",
  "property_manager",
  "finance_manager",
  "finance_maker",
  "finance_checker",
  "finance_controller",
  "finance",
  "approver",
  "auditor",
  "super_admin",
]);

export const RR_FINANCIAL_MAKER_WRITE_ROLES = new Set<string>([
  "owner",
  "org_admin",
  "owner_principal",
  "client_principal",
  "asset_manager",
  "property_manager",
  "finance_manager",
  "finance_maker",
  "finance_checker",
  "finance_controller",
  "finance",
  "approver",
  "super_admin",
]);

export const RR_OPS_READ_ROLES = new Set<string>([
  "owner",
  "org_admin",
  "owner_principal",
  "client_principal",
  "asset_manager",
  "property_manager",
  "facility_manager",
  "finance_manager",
  "finance_maker",
  "finance_checker",
  "finance_controller",
  "finance",
  "approver",
  "auditor",
  "super_admin",
]);

export const RR_OPS_WRITE_ROLES = new Set<string>([
  "owner",
  "org_admin",
  "owner_principal",
  "client_principal",
  "asset_manager",
  "property_manager",
  "facility_manager",
  "finance_manager",
  "finance_controller",
  "finance",
  "super_admin",
]);

export const RR_PROPERTY_WRITE_ROLES = new Set<string>([
  "owner",
  "org_admin",
  "owner_principal",
  "client_principal",
  "asset_manager",
  "property_manager",
  "super_admin",
]);

export const RR_CONTRACT_WRITE_ROLES = new Set<string>([
  "owner",
  "org_admin",
  "owner_principal",
  "client_principal",
  "asset_manager",
  "property_manager",
  "leasing_manager",
  "finance_manager",
  "finance_maker",
  "finance_checker",
  "finance_controller",
  "finance",
  "super_admin",
]);

export const RR_REGISTER_READ_ROLES = new Set<string>([
  "owner",
  "org_admin",
  "owner_principal",
  "client_principal",
  "asset_manager",
  "property_manager",
  "leasing_manager",
  "finance_manager",
  "finance_maker",
  "finance_checker",
  "finance_controller",
  "finance",
  "approver",
  "auditor",
  "super_admin",
]);

export function hasAllowedRole(
  auth: { role?: string | null; isSuperAdmin?: boolean },
  allowed: ReadonlySet<string>
): boolean {
  if (auth.isSuperAdmin) return true;
  return Boolean(auth.role && allowed.has(auth.role));
}
