import { db } from "@/db";
import { property, contract, space, building, occupant } from "@/db/rent-roll-schema";
import { users, organizationMemberships } from "@/db/schema";
import type { RentRollAuthContext } from "@/lib/rent-roll/auth-context";
import { and, ilike, sql, eq, inArray } from "drizzle-orm";

// Next.js verified delegation access module
export type PropertyDelegationScopeMode = "whole_property" | "specific_tenants";

export interface DelegationRightsConfig {
  leaseIssuance: "requires_approval" | "full_authority" | "restricted";
  concessionLimit: number;
  monthlyInvoicing: "full_authority" | "draft_only" | "restricted";
  depositRefunds: "requires_approval" | "under_50k" | "full_authority";
  spendingThreshold: number;
  utilitySubmetering: "state_tariff_only" | "allowed" | "restricted";
  evictionNotice: "owner_only" | "delegated";
}

export const DEFAULT_DELEGATION_RIGHTS: DelegationRightsConfig = {
  leaseIssuance: "requires_approval",
  concessionLimit: 5,
  monthlyInvoicing: "full_authority",
  depositRefunds: "requires_approval",
  spendingThreshold: 25000,
  utilitySubmetering: "state_tariff_only",
  evictionNotice: "owner_only",
};

export interface PropertyDelegationMeta {
  has_delegated_manager: boolean;
  manager_name: string | null;
  manager_email: string | null;
  manager_phone: string | null;
  manager_type: string | null;
  manager_rights: string | null;
  delegation_scope: PropertyDelegationScopeMode;
  managed_tenant_names: string[];
  managed_floors: string[];
  spv_name: string | null;
  settlement_type: "direct_to_owner" | "operator_collects" | null;
  fee_rate_pct: number | null;
  rights_config: DelegationRightsConfig;
  manager_status?: string | null;
  invite_activated_at?: string | null;
}

export interface DelegatedPropertyRecord {
  propertyId: string;
  propertyName: string;
  propertyCode: string;
  ownerOrgId: string;
  clientAccountId: string | null;
  city: string | null;
  state: string | null;
  totalLeasableAreaSqft: number;
  delegationScope: PropertyDelegationScopeMode;
  managedTenantNames: string[];
  managedFloors: string[];
  managerName: string;
  managerEmail: string;
  managerPhone: string | null;
  managerType: string | null;
  managerRights: string | null;
  spvName: string | null;
  settlementType: "direct_to_owner" | "operator_collects" | null;
  feeRatePct: number | null;
  rightsConfig: DelegationRightsConfig;
}

export interface WorkspaceDelegationScope {
  ownOrgId: string;
  delegatedProperties: DelegatedPropertyRecord[];
  delegatedPropertyIds: Set<string>;
  delegatedOrgIds: Set<string>;
  authorizedOrgIds: string[];
  hasDelegatedAccess: boolean;
  canAccessPropertyRecord: (opts: {
    recordOrgId?: string | null;
    propertyId?: string | null;
    occupantName?: string | null;
    floorName?: string | null;
    spaceName?: string | null;
  }) => boolean;
}

function parseMetaObject(raw?: string | null): Record<string, unknown> {
  if (!raw || typeof raw !== "string") return {};
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{")) return {};
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function normalizeStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw
      .map((item) => String(item || "").trim().toLowerCase())
      .filter((s) => s.length > 0 && s !== "all");
  }
  if (typeof raw === "string") {
    const clean = raw.trim();
    if (!clean || clean.toLowerCase() === "all") return [];
    return clean
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
  }
  return [];
}

function parseOptionalFeePct(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const num = Number(raw);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

export function normalizeDelegationRightsConfig(raw: unknown): DelegationRightsConfig {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};

  const leaseIssuance =
    src.leaseIssuance === "full_authority" ||
    src.leaseIssuance === "restricted" ||
    src.leaseIssuance === "requires_approval"
      ? src.leaseIssuance
      : src.leaseIssuance === true
      ? "full_authority"
      : src.leaseIssuance === false
      ? "restricted"
      : DEFAULT_DELEGATION_RIGHTS.leaseIssuance;

  const monthlyInvoicing =
    src.monthlyInvoicing === "full_authority" ||
    src.monthlyInvoicing === "draft_only" ||
    src.monthlyInvoicing === "restricted"
      ? src.monthlyInvoicing
      : src.monthlyInvoicing === true
      ? "full_authority"
      : src.monthlyInvoicing === false
      ? "restricted"
      : DEFAULT_DELEGATION_RIGHTS.monthlyInvoicing;

  const depositRefunds =
    src.depositRefunds === "requires_approval" ||
    src.depositRefunds === "under_50k" ||
    src.depositRefunds === "full_authority"
      ? src.depositRefunds
      : src.depositRefunds === true
      ? "full_authority"
      : src.depositRefunds === false
      ? "requires_approval"
      : DEFAULT_DELEGATION_RIGHTS.depositRefunds;

  const utilitySubmetering =
    src.utilitySubmetering === "state_tariff_only" ||
    src.utilitySubmetering === "allowed" ||
    src.utilitySubmetering === "restricted"
      ? src.utilitySubmetering
      : src.utilitySubmetering === true
      ? "allowed"
      : src.utilitySubmetering === false
      ? "restricted"
      : DEFAULT_DELEGATION_RIGHTS.utilitySubmetering;

  const evictionNotice =
    src.evictionNotice === "delegated" || src.evictionNotice === "owner_only"
      ? src.evictionNotice
      : src.evictionNotice === true
      ? "delegated"
      : src.evictionNotice === false
      ? "owner_only"
      : DEFAULT_DELEGATION_RIGHTS.evictionNotice;

  const rawConcession = Number(src.concessionLimit);
  const concessionLimit =
    Number.isFinite(rawConcession) && rawConcession >= 0 && rawConcession <= 100
      ? rawConcession
      : DEFAULT_DELEGATION_RIGHTS.concessionLimit;

  const rawSpending = Number(src.spendingThreshold);
  const spendingThreshold =
    Number.isFinite(rawSpending) && rawSpending >= 0
      ? rawSpending
      : DEFAULT_DELEGATION_RIGHTS.spendingThreshold;

  return {
    leaseIssuance,
    concessionLimit,
    monthlyInvoicing,
    depositRefunds,
    spendingThreshold,
    utilitySubmetering,
    evictionNotice,
  };
}

/**
 * Extracts structured third-party property delegation fields from `property.source_row_id`.
 */
export function parsePropertyDelegationMeta(raw?: string | null): PropertyDelegationMeta {
  const meta = parseMetaObject(raw);
  const managerEmail =
    typeof meta.manager_email === "string" && meta.manager_email.trim()
      ? meta.manager_email.trim().toLowerCase()
      : null;
  const managerName =
    typeof meta.manager_name === "string" && meta.manager_name.trim()
      ? meta.manager_name.trim()
      : null;
  const managerPhone =
    typeof meta.manager_phone === "string" && meta.manager_phone.trim()
      ? meta.manager_phone.trim()
      : null;

  const explicitlyDisabled = meta.has_delegated_manager === false;
  const hasDelegatedManager = !explicitlyDisabled && Boolean(meta.has_delegated_manager || managerEmail || managerName);
  const rawScope = String(meta.delegation_scope || "").trim().toLowerCase();
  const settlementType =
    meta.settlement_type === "operator_collects"
      ? "operator_collects"
      : meta.settlement_type === "direct_to_owner"
        ? "direct_to_owner"
        : null;

  return {
    has_delegated_manager: hasDelegatedManager,
    manager_name: hasDelegatedManager ? managerName : null,
    manager_email: hasDelegatedManager ? managerEmail : null,
    manager_phone: hasDelegatedManager ? managerPhone : null,
    manager_type:
      hasDelegatedManager && typeof meta.manager_type === "string" && meta.manager_type.trim()
        ? meta.manager_type.trim()
        : null,
    manager_rights:
      hasDelegatedManager && typeof meta.manager_rights === "string" && meta.manager_rights.trim()
        ? meta.manager_rights.trim()
        : null,
    delegation_scope: rawScope === "specific_tenants" ? "specific_tenants" : "whole_property",
    managed_tenant_names: normalizeStringArray(meta.managed_tenant_names),
    managed_floors: normalizeStringArray(meta.managed_floors),
    spv_name: typeof meta.spv_name === "string" && meta.spv_name.trim() ? meta.spv_name.trim() : null,
    settlement_type: hasDelegatedManager ? settlementType : null,
    fee_rate_pct: hasDelegatedManager ? parseOptionalFeePct(meta.fee_rate_pct) : null,
    rights_config: normalizeDelegationRightsConfig(meta.rights_config),
    manager_status: typeof meta.manager_status === "string" ? meta.manager_status : null,
    invite_activated_at: typeof meta.invite_activated_at === "string" ? meta.invite_activated_at : null,
  };
}

/**
 * Merges incoming third-party delegation updates into existing `property.source_row_id` JSON.
 */
export function mergePropertyDelegationMeta(
  existingRaw: string | null | undefined,
  input: {
    has_delegated_manager?: boolean | null;
    manager_name?: string | null;
    manager_email?: string | null;
    manager_phone?: string | null;
    manager_type?: string | null;
    manager_rights?: string | null;
    delegation_scope?: string | null;
    managed_tenant_names?: unknown;
    managed_floors?: unknown;
    clear_delegation?: boolean;
    settlement_type?: string | null;
    fee_rate_pct?: number | string | null;
    rights_config?: Partial<DelegationRightsConfig> | null;
    manager_status?: string | null;
    invite_activated_at?: string | null;
  }
): Record<string, unknown> {
  const meta = parseMetaObject(existingRaw);

  if (input.clear_delegation || input.has_delegated_manager === false) {
    meta.has_delegated_manager = false;
    meta.manager_name = null;
    meta.manager_email = null;
    meta.manager_phone = null;
    meta.manager_type = null;
    meta.manager_rights = null;
    meta.delegation_scope = "whole_property";
    meta.managed_tenant_names = [];
    meta.managed_floors = [];
    meta.settlement_type = null;
    meta.fee_rate_pct = null;
    meta.rights_config = null;
    meta.manager_status = null;
    meta.invite_activated_at = null;
    return meta;
  }

  const prevEmail =
    typeof meta.manager_email === "string" ? meta.manager_email.trim().toLowerCase() || null : null;

  const nextName =
    input.manager_name !== undefined
      ? (input.manager_name || "").trim() || null
      : (typeof meta.manager_name === "string" ? meta.manager_name : null);
  const nextEmail =
    input.manager_email !== undefined
      ? (input.manager_email || "").trim().toLowerCase() || null
      : prevEmail;

  if (input.has_delegated_manager || nextName || nextEmail) {
    meta.has_delegated_manager = true;
    meta.manager_name = nextName;
    meta.manager_email = nextEmail;
    if (input.manager_email !== undefined && nextEmail && prevEmail && nextEmail !== prevEmail) {
      meta.manager_status = null;
      meta.invite_activated_at = null;
    }
    if (input.manager_phone !== undefined) {
      meta.manager_phone = (input.manager_phone || "").trim() || null;
    }
    if (input.manager_type !== undefined) {
      meta.manager_type = input.manager_type || "pm_company";
    }
    if (input.manager_rights !== undefined) {
      meta.manager_rights = input.manager_rights || "Full Operating & Leasing Authority";
    }
    if (input.delegation_scope !== undefined) {
      meta.delegation_scope =
        input.delegation_scope === "specific_tenants" ? "specific_tenants" : "whole_property";
    }
    if (input.managed_tenant_names !== undefined) {
      meta.managed_tenant_names = normalizeStringArray(input.managed_tenant_names);
    }
    if (input.managed_floors !== undefined) {
      meta.managed_floors = normalizeStringArray(input.managed_floors);
    }
    if (input.settlement_type !== undefined) {
      meta.settlement_type =
        input.settlement_type === "operator_collects"
          ? "operator_collects"
          : input.settlement_type === "direct_to_owner"
            ? "direct_to_owner"
            : null;
    }
    if (input.fee_rate_pct !== undefined) {
      meta.fee_rate_pct = parseOptionalFeePct(input.fee_rate_pct);
    }
    if (input.rights_config !== undefined) {
      const existingRights = normalizeDelegationRightsConfig(meta.rights_config);
      meta.rights_config =
        input.rights_config === null
          ? null
          : normalizeDelegationRightsConfig({ ...existingRights, ...input.rights_config });
    }
    if (input.manager_status !== undefined) {
      meta.manager_status = input.manager_status;
    }
    if (input.invite_activated_at !== undefined) {
      meta.invite_activated_at = input.invite_activated_at;
    }
  }

  return meta;
}

/**
 * Resolves owner org ID + any PostgreSQL-verified properties delegated to `email`.
 * Never trusts spoofed headers without matching verified `manager_email` on the DB property.
 */
export async function resolveWorkspaceDelegationScopeByEmail(params: {
  email?: string | null;
  ownOrgId?: string | null;
  isSuperAdmin?: boolean;
  role?: string | null;
}): Promise<WorkspaceDelegationScope> {
  const ownOrgId = (params.ownOrgId || "").trim();
  const cleanEmail = (params.email || "").trim().toLowerCase();
  const normRole = (params.role || "").trim().toLowerCase();
  const isTenantRole = normRole === "occupant" || normRole === "tenant" || normRole === "tenant_admin";

  const delegatedProperties: DelegatedPropertyRecord[] = [];
  if (!isTenantRole && cleanEmail && cleanEmail.includes("@") && !cleanEmail.endsWith("@officex.pro")) {
    try {
      const candidates = await db
        .select({
          id: property.id,
          property_name: property.property_name,
          property_code: property.property_code,
          org_id: property.org_id,
          client_account_id: property.client_account_id,
          city: property.city,
          state: property.state,
          total_leasable_area_sqft: property.total_leasable_area_sqft,
          source_row_id: property.source_row_id,
        })
        .from(property)
        .where(
          and(
            sql`${property.deleted_at} IS NULL`,
            ilike(property.source_row_id, `%${cleanEmail}%`)
          )
        );

      for (const row of candidates) {
        const meta = parsePropertyDelegationMeta(row.source_row_id);
        if (!meta.has_delegated_manager || !meta.manager_email) continue;
        if (meta.manager_email !== cleanEmail) continue;

        delegatedProperties.push({
          propertyId: row.id,
          propertyName: row.property_name,
          propertyCode: row.property_code,
          ownerOrgId: row.org_id,
          clientAccountId: row.client_account_id,
          city: row.city,
          state: row.state,
          totalLeasableAreaSqft: Number(row.total_leasable_area_sqft || 0),
          delegationScope: meta.delegation_scope,
          managedTenantNames: meta.managed_tenant_names,
          managedFloors: meta.managed_floors,
          managerName: meta.manager_name || "Assigned Property Manager",
          managerEmail: meta.manager_email,
          managerPhone: meta.manager_phone,
          managerType: meta.manager_type,
          managerRights: meta.manager_rights,
          spvName: meta.spv_name,
          settlementType: meta.settlement_type,
          feeRatePct: meta.fee_rate_pct,
          rightsConfig: meta.rights_config,
        });
      }

      // Also include Settings > Team & Roles organizationMemberships scoped by assigned_property_ids
      const memberships = await db
        .select({
          orgId: organizationMemberships.organizationId,
          role: organizationMemberships.role,
          designation: organizationMemberships.designation,
          fullName: users.fullName,
        })
        .from(organizationMemberships)
        .innerJoin(users, eq(organizationMemberships.userId, users.id))
        .where(
          and(
            eq(users.email, cleanEmail),
            eq(organizationMemberships.status, "active")
          )
        );

      // RBAC: Decouple visibility (WHOLE_ORG_SCOPE_ROLES) from authority (FULL_AUTHORITY_ROLES).
      // Invited property_manager gets RESTRICTED_RIGHTS_CONFIG (draft_only invoicing, 0% concession).
      // Invited auditor gets strictly read-only AUDITOR_RIGHTS_CONFIG.
      const WHOLE_ORG_SCOPE_ROLES = new Set([
        "owner",
        "org_admin",
        "owner_principal",
        "client_principal",
        "asset_manager",
        "finance_manager",
        "finance",
        "auditor",
        "property_manager",
        "finance_maker",
        "finance_checker",
        "finance_controller",
        "approver",
        "leasing_manager",
      ]);
      const FULL_AUTHORITY_ROLES = new Set([
        "owner",
        "org_admin",
        "owner_principal",
        "client_principal",
      ]);
      // Invited finance approver roles MUST be able to approve invoices (never forced to "draft_only")
      const FINANCE_APPROVAL_AUTHORITY_ROLES = new Set([
        "finance_manager",
        "finance_checker",
        "finance_controller",
        "finance",
        "approver",
        "asset_manager",
      ]);
      const FINANCE_APPROVER_RIGHTS_CONFIG: DelegationRightsConfig = {
        ...DEFAULT_DELEGATION_RIGHTS,
        leaseIssuance: "full_authority",
        monthlyInvoicing: "full_authority",
        concessionLimit: 0,
        depositRefunds: "requires_approval",
        spendingThreshold: 0,
        utilitySubmetering: "state_tariff_only",
        evictionNotice: "owner_only",
      };
      const AUDITOR_RIGHTS_CONFIG: DelegationRightsConfig = {
        ...DEFAULT_DELEGATION_RIGHTS,
        leaseIssuance: "restricted",
        monthlyInvoicing: "restricted",
        concessionLimit: 0,
        depositRefunds: "requires_approval",
        spendingThreshold: 0,
        utilitySubmetering: "restricted",
        evictionNotice: "owner_only",
      };
      const RESTRICTED_RIGHTS_CONFIG: DelegationRightsConfig = {
        ...DEFAULT_DELEGATION_RIGHTS,
        leaseIssuance: "requires_approval",
        monthlyInvoicing: "draft_only",
        concessionLimit: 0,
        depositRefunds: "requires_approval",
        spendingThreshold: 0,
        utilitySubmetering: "state_tariff_only",
        evictionNotice: "owner_only",
      };

      for (const mem of memberships) {
        let mMeta: any = {};
        if (mem.designation && mem.designation.startsWith("{")) {
          try { mMeta = JSON.parse(mem.designation); } catch {}
        }
        const normMemRole = String(mem.role || "").toLowerCase().trim();
        const isWholeOrgMember = WHOLE_ORG_SCOPE_ROLES.has(normMemRole);
        const propIds: string[] = Array.isArray(mMeta.assigned_property_ids) ? mMeta.assigned_property_ids : [];
        if (propIds.length === 0 && !isWholeOrgMember) {
          continue; // Fail closed: un-assigned restricted members do not get whole-org access
        }
        const scopeProps = await db
          .select({
            id: property.id,
            property_name: property.property_name,
            property_code: property.property_code,
            org_id: property.org_id,
            client_account_id: property.client_account_id,
            city: property.city,
            state: property.state,
            total_leasable_area_sqft: property.total_leasable_area_sqft,
          })
          .from(property)
          .where(
            and(
              eq(property.org_id, mem.orgId),
              sql`${property.deleted_at} IS NULL`,
              propIds.length > 0 ? inArray(property.id, propIds) : sql`1=1`
            )
          );
        const memberRights =
          normMemRole === "auditor"
            ? AUDITOR_RIGHTS_CONFIG
            : FULL_AUTHORITY_ROLES.has(normMemRole)
            ? DEFAULT_DELEGATION_RIGHTS
            : FINANCE_APPROVAL_AUTHORITY_ROLES.has(normMemRole)
            ? FINANCE_APPROVER_RIGHTS_CONFIG
            : RESTRICTED_RIGHTS_CONFIG;
        for (const p of scopeProps) {
          if (delegatedProperties.some((d) => d.propertyId === p.id)) continue;
          delegatedProperties.push({
            propertyId: p.id,
            propertyName: p.property_name,
            propertyCode: p.property_code,
            ownerOrgId: p.org_id,
            clientAccountId: p.client_account_id,
            city: p.city,
            state: p.state,
            totalLeasableAreaSqft: Number(p.total_leasable_area_sqft || 0),
            delegationScope: "whole_property",
            managedTenantNames: [],
            managedFloors: [],
            managerName: mem.fullName || cleanEmail,
            managerEmail: cleanEmail,
            managerPhone: null,
            managerType: mem.role,
            managerRights: mem.role,
            spvName: null,
            settlementType: "direct_to_owner",
            feeRatePct: null,
            rightsConfig: memberRights,
          });
        }
      }
    } catch (err) {
      console.warn("[delegation-access] DB delegation lookup notice:", err);
    }
  }

  const delegatedPropertyIds = new Set(delegatedProperties.map((d) => d.propertyId));
  const delegatedOrgIds = new Set(delegatedProperties.map((d) => d.ownerOrgId).filter(Boolean));
  const authorizedOrgIds = Array.from(
    new Set([ownOrgId, ...Array.from(delegatedOrgIds)].filter(Boolean))
  );

  const canAccessPropertyRecord: WorkspaceDelegationScope["canAccessPropertyRecord"] = (opts) => {
    if (params.isSuperAdmin) return true;
    const recOrg = (opts.recordOrgId || "").trim();
    if (ownOrgId && recOrg && recOrg === ownOrgId) return true;
    if (!opts.propertyId) return false;

    const del = delegatedProperties.find((d) => d.propertyId === opts.propertyId);
    if (!del) return false;
    if (del.delegationScope !== "specific_tenants") return true;

    const hasTenantList = del.managedTenantNames.length > 0;
    const hasFloorList = del.managedFloors.length > 0;
    if (!hasTenantList && !hasFloorList) return false;

    const occLower = (opts.occupantName || "").trim().toLowerCase();
    const floorToken = (opts.floorName || "").trim().toLowerCase();
    const spaceToken = (opts.spaceName || "").trim().toLowerCase();
    const matchesTenant =
      hasTenantList &&
      Boolean(occLower) &&
      del.managedTenantNames.some((t) => {
        const cleanT = t.trim().toLowerCase();
        return Boolean(cleanT) && occLower === cleanT;
      });
    const matchesFloor =
      hasFloorList &&
      (Boolean(floorToken) || Boolean(spaceToken)) &&
      del.managedFloors.some((f) => {
        const cleanF = f.trim().toLowerCase();
        if (!cleanF) return false;
        const esc = cleanF.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const re = new RegExp(`(^|[^a-z0-9])${esc}([^a-z0-9]|$)`, "i");
        return floorToken === cleanF || spaceToken === cleanF || re.test(floorToken) || re.test(spaceToken);
      });

    return matchesTenant || matchesFloor;
  };

  return {
    ownOrgId,
    delegatedProperties,
    delegatedPropertyIds,
    delegatedOrgIds,
    authorizedOrgIds,
    hasDelegatedAccess: delegatedProperties.length > 0,
    canAccessPropertyRecord,
  };
}

/**
 * Convenience wrapper for API handlers using `RentRollAuthContext`.
 */
export async function resolveWorkspaceDelegationScope(
  auth: Pick<RentRollAuthContext, "orgId" | "userEmail" | "isSuperAdmin" | "role">
): Promise<WorkspaceDelegationScope> {
  return resolveWorkspaceDelegationScopeByEmail({
    email: auth.userEmail,
    ownOrgId: auth.orgId,
    isSuperAdmin: auth.isSuperAdmin,
    role: auth.role,
  });
}

export interface ScopedAccessTargets {
  contractIds: Set<string>;
  occupantIds: Set<string>;
  propertyIds: Set<string>;
  contractOwnerOrgMap: Map<string, string>;
  occupantOwnerOrgMap: Map<string, string>;
}

/**
 * Resolves exact DB-verified contract, occupant, and property IDs accessible under
 * `scope` so operational sub-routes (billing, payments, collections, credit notes, CAM pools)
 * never leak un-delegated co-owned properties or occupants in the same landlord org.
 */
export async function resolveScopedAccessTargets(
  scope: WorkspaceDelegationScope,
  isSuperAdmin = false
): Promise<ScopedAccessTargets> {
  const contractIds = new Set<string>();
  const occupantIds = new Set<string>();
  const propertyIds = new Set<string>(scope.delegatedPropertyIds);
  const contractOwnerOrgMap = new Map<string, string>();
  const occupantOwnerOrgMap = new Map<string, string>();

  const rows = await db
    .select({
      contract_id: contract.id,
      org_id: contract.org_id,
      occupant_id: contract.occupant_id,
      occupant_name: occupant.occupant_name,
      floor_name: space.floor_name,
      space_name: space.space_name,
      property_id: property.id,
    })
    .from(contract)
    .leftJoin(occupant, eq(contract.occupant_id, occupant.id))
    .leftJoin(space, eq(contract.space_id, space.id))
    .leftJoin(building, eq(space.building_id, building.id))
    .leftJoin(property, eq(building.property_id, property.id))
    .where(
      and(
        isSuperAdmin
          ? sql`1=1`
          : scope.authorizedOrgIds.length > 0
            ? inArray(contract.org_id, scope.authorizedOrgIds)
            : sql`FALSE`,
        sql`${contract.deleted_at} IS NULL`,
        sql`(${property.id} IS NULL OR ${property.deleted_at} IS NULL)`
      )
    );

  for (const r of rows) {
    const allowed = scope.canAccessPropertyRecord({
      recordOrgId: r.org_id,
      propertyId: r.property_id,
      occupantName: r.occupant_name,
      floorName: r.floor_name,
      spaceName: r.space_name,
    });
    if (!allowed) continue;

    contractIds.add(r.contract_id);
    if (r.org_id) contractOwnerOrgMap.set(r.contract_id, r.org_id);
    if (r.occupant_id) {
      occupantIds.add(r.occupant_id);
      if (r.org_id) occupantOwnerOrgMap.set(r.occupant_id, r.org_id);
    }
    if (r.property_id) {
      propertyIds.add(r.property_id);
    }
  }

  return {
    contractIds,
    occupantIds,
    propertyIds,
    contractOwnerOrgMap,
    occupantOwnerOrgMap,
  };
}

/**
 * Automatically flips `manager_status` to `"active"` on all delegated properties
 * matching `email` whenever that partner logs in or activates their invite.
 */
export async function markDelegatedManagerActiveByEmail(
  email?: string | null,
  targetOrgId?: string | null
): Promise<number> {
  const cleanEmail = (email || "").trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes("@") || cleanEmail.endsWith("@officex.pro")) {
    return 0;
  }

  try {
    const candidates = await db
      .select({
        id: property.id,
        source_row_id: property.source_row_id,
      })
      .from(property)
      .where(
        and(
          sql`${property.deleted_at} IS NULL`,
          ilike(property.source_row_id, `%${cleanEmail}%`)
        )
      );

    let updatedCount = 0;
    const nowIso = new Date().toISOString();

    for (const row of candidates) {
      const parsed = parsePropertyDelegationMeta(row.source_row_id);
      if (!parsed.has_delegated_manager || parsed.manager_email !== cleanEmail) continue;
      if (parsed.manager_status === "active" && parsed.invite_activated_at) continue;

      const nextMeta = mergePropertyDelegationMeta(row.source_row_id, {
        manager_status: "active",
        invite_activated_at: parsed.invite_activated_at || nowIso,
      });

      await db
        .update(property)
        .set({
          source_row_id: JSON.stringify(nextMeta),
          updated_at: new Date(),
        })
        .where(eq(property.id, row.id));
      updatedCount++;
    }

    // RBAC: Flip membership to "active" when explicitly scoped to an invited orgId
    // (covers Settings-invited Auditors & PMs with no property.source_row_id delegation),
    // or when property delegation rows were matched for this email.
    const [uRow] = await db.select({ id: users.id }).from(users).where(eq(users.email, cleanEmail)).limit(1);
    const cleanTargetOrgId = (targetOrgId || "").trim();
    if (uRow && cleanTargetOrgId) {
      await db
        .update(organizationMemberships)
        .set({ status: "active", updatedAt: new Date() })
        .where(
          and(
            eq(organizationMemberships.userId, uRow.id),
            eq(organizationMemberships.organizationId, cleanTargetOrgId),
            eq(organizationMemberships.status, "pending")
          )
        );
    } else if (uRow && updatedCount > 0) {
      await db
        .update(organizationMemberships)
        .set({ status: "active", updatedAt: new Date() })
        .where(
          and(
            eq(organizationMemberships.userId, uRow.id),
            eq(organizationMemberships.status, "pending")
          )
        );
    }

    return updatedCount;
  } catch (err) {
    console.warn("[delegation-access] Failed to mark manager active by email:", err);
    return 0;
  }
}

/**
 * Returns true when the organization has at most 1 active team member/approver
 * (a solo Property Owner managing alone — no 2nd approver exists yet to sign off).
 * The instant a 2nd approver joins the org, strict 2-person maker-checker turns on automatically.
 */
export async function isSoloOwnerOrg(orgId?: string | null): Promise<boolean> {
  if (!orgId) return false;
  try {
    const APPROVER_MEMBERSHIP_ROLES = [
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
    ];
    const rows = await db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, orgId),
          eq(organizationMemberships.status, "active"),
          inArray(organizationMemberships.role, APPROVER_MEMBERSHIP_ROLES)
        )
      );
    const uniqueApprovers = new Set(rows.map((r) => r.userId).filter(Boolean));
    return uniqueApprovers.size <= 1;
  } catch (err) {
    console.warn("[delegation-access] isSoloOwnerOrg check warning:", err);
    return false; // Fail closed to strict maker-checker on DB error
  }
}

/**
 * Returns enforced `DelegationRightsConfig` when the acting user accesses
 * `propertyId` or `recordOrgId` via a third-party delegation mandate. Returns `null`
 * when the user directly owns the property (`ownOrgId === ownerOrgId`) or is Super Admin.
 */
export function resolvePropertyRightsForScope(
  scope: WorkspaceDelegationScope,
  opts: {
    propertyId?: string | null;
    recordOrgId?: string | null;
    isSuperAdmin?: boolean;
  }
): DelegationRightsConfig | null {
  if (opts.isSuperAdmin) return null;

  if (opts.propertyId) {
    const exact = scope.delegatedProperties.find((d) => d.propertyId === opts.propertyId);
    if (exact && (!scope.ownOrgId || exact.ownerOrgId !== scope.ownOrgId)) {
      return exact.rightsConfig;
    }
  }

  const recOrg = (opts.recordOrgId || "").trim();
  if (scope.ownOrgId && recOrg && scope.ownOrgId === recOrg) return null;

  if (recOrg) {
    const byOrg = scope.delegatedProperties.find((d) => d.ownerOrgId === recOrg);
    if (byOrg) return byOrg.rightsConfig;
  }

  return null;
}
