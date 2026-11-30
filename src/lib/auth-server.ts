import crypto from 'node:crypto';
import type { NextResponse } from 'next/server';
import { db } from '@/db';
import { users } from '@/db/schema';
import {
  occupant,
  contract,
  space,
  building,
  property,
} from '@/db/rent-roll-schema';
import { supabaseAdmin } from '@/lib/supabase';
import { WorkspaceMembership } from '@/lib/auth-utils';
import { getDeterministicOrgId } from '@/lib/rent-roll/ensure-org';
import { isSentinelPasswordHash, timingSafeEqualStr } from '@/lib/password-utils';
import { and, desc, eq, ilike, ne, sql } from 'drizzle-orm';

export const MASTER_ADMIN_EMAILS = new Set([
  'admin@gmail.com',
  'medistationlifecare@gmail.com',
]);

export interface TenantPortalOccupantInfo {
  id: string;
  org_id: string;
  occupant_name: string;
  email: string | null;
  property_name: string | null;
  unit_name: string | null;
  contract_status: string | null;
}

export interface TenantPortalAccess {
  isTenant: boolean;
  isPureTenant: boolean;
  hasBusinessAccess: boolean;
  occupants: TenantPortalOccupantInfo[];
  primaryOccupant: TenantPortalOccupantInfo | null;
  dbUserRole: string | null;
}

export interface VerifiedSessionPayload {
  email: string;
  roleKey: string;
  isSuperAdmin: boolean;
  exp: number;
}

function getSessionSecret(): string {
  return (
    process.env.AUTH_SESSION_SECRET ||
    process.env.NEXTAUTH_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.DATABASE_URL ||
    'officex-auth-session-dev-secret-v1'
  );
}

/**
 * Signs an HMAC-SHA256 HttpOnly session token carrying the authenticated email & role.
 */
export function signSessionToken(payload: {
  email: string;
  roleKey: string;
  isSuperAdmin: boolean;
  ttlSeconds?: number;
}): string {
  const data: VerifiedSessionPayload = {
    email: payload.email.trim().toLowerCase(),
    roleKey: payload.roleKey,
    isSuperAdmin: Boolean(payload.isSuperAdmin),
    exp: Math.floor(Date.now() / 1000) + (payload.ttlSeconds || 86400 * 7),
  };
  const encoded = Buffer.from(JSON.stringify(data), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

/**
 * Verifies an HMAC-SHA256 signed `officex_session_token` cookie.
 */
export function verifySessionToken(token?: string | null): VerifiedSessionPayload | null {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');

  if (!timingSafeEqualStr(sig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as VerifiedSessionPayload;
    if (!parsed?.email || typeof parsed.exp !== 'number') return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return {
      email: parsed.email.trim().toLowerCase(),
      roleKey: parsed.roleKey || 'owner',
      isSuperAdmin: Boolean(parsed.isSuperAdmin),
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export function parseCookiesHeader(cookieHeader: string | null): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key) cookies[key] = val;
  }
  return cookies;
}

/**
 * Extracts verified authenticated session email/role from request cookies.
 * Requires either a valid HMAC `officex_session_token` or an HttpOnly `officex_auth=1` cookie paired with a real email.
 */
export function extractVerifiedSession(req: Request): {
  authenticated: boolean;
  email: string | null;
  roleKey: string | null;
  isSuperAdmin: boolean;
  signed: boolean;
} {
  const cookies = parseCookiesHeader(req.headers.get('cookie'));
  const token = cookies['officex_session_token'];
  if (token) {
    const verified = verifySessionToken(decodeURIComponent(token));
    if (verified) {
      return {
        authenticated: true,
        email: verified.email,
        roleKey: verified.roleKey,
        isSuperAdmin: verified.isSuperAdmin,
        signed: true,
      };
    }
  }

  const hasHttpOnlyAuth = cookies['officex_auth'] === '1';
  const rawEmail = cookies['officex_user_email']
    ? decodeURIComponent(cookies['officex_user_email']).trim().toLowerCase()
    : '';
  const validEmail =
    rawEmail && rawEmail.includes('@') && !rawEmail.endsWith('@officex.pro') ? rawEmail : null;

  if (hasHttpOnlyAuth && validEmail) {
    return {
      authenticated: true,
      email: validEmail,
      roleKey: cookies['officex_role_key'] ? decodeURIComponent(cookies['officex_role_key']) : null,
      isSuperAdmin: cookies['officex_admin'] === '1' && MASTER_ADMIN_EMAILS.has(validEmail),
      signed: false,
    };
  }

  return { authenticated: false, email: null, roleKey: null, isSuperAdmin: false, signed: false };
}

/**
 * Timing-safe verification against explicitly configured environment admin password.
 * Never falls back to hardcoded demo passwords in code.
 */
export function verifyConfiguredMasterAdminPassword(email: string, password: string): boolean {
  const cleanEmail = email.trim().toLowerCase();
  if (!MASTER_ADMIN_EMAILS.has(cleanEmail)) return false;
  const envPass = (process.env.ADMIN_PASSWORD || process.env.SUPER_ADMIN_PASSWORD || '').trim();
  if (!envPass) return false;
  return timingSafeEqualStr(password, envPass);
}

/**
 * Finds a user in Supabase Auth by email across paginated results.
 */
export async function findSupabaseAuthUserByEmail(email: string) {
  if (!supabaseAdmin) return null;
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail) return null;

  try {
    let page = 1;
    const perPage = 1000;
    while (page <= 10) {
      const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage });
      if (error || !data?.users) break;
      const match = data.users.find((u) => u.email?.toLowerCase().trim() === cleanEmail);
      if (match) return match;
      if (data.users.length < perPage) break;
      page++;
    }
  } catch (err) {
    console.warn('[AUTH_SERVER] Supabase user lookup notice:', err);
  }
  return null;
}

/**
 * Checks whether an email owns/manages commercial assets or is strictly an invited Tenant.
 */
export async function resolveTenantPortalAccess(email?: string | null): Promise<TenantPortalAccess> {
  const cleanEmail = (email || '').trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@') || cleanEmail.endsWith('@officex.pro')) {
    return {
      isTenant: false,
      isPureTenant: false,
      hasBusinessAccess: true,
      occupants: [],
      primaryOccupant: null,
      dbUserRole: null,
    };
  }

  let dbUserRole: string | null = null;
  try {
    const [dbUser] = await db
      .select({ role: users.role })
      .from(users)
      .where(eq(users.email, cleanEmail))
      .limit(1);
    dbUserRole = dbUser?.role || null;
  } catch {
    dbUserRole = null;
  }

  let occRows: Array<{
    id: string;
    org_id: string;
    occupant_name: string;
    email: string | null;
    property_name: string | null;
    unit_name: string | null;
    contract_status: string | null;
    contract_id: string | null;
  }> = [];

  try {
    occRows = await db
      .select({
        id: occupant.id,
        org_id: occupant.org_id,
        occupant_name: occupant.occupant_name,
        email: occupant.email,
        property_name: property.property_name,
        unit_name: space.space_name,
        contract_status: contract.contract_status,
        contract_id: contract.id,
      })
      .from(occupant)
      .leftJoin(
        contract,
        and(
          eq(contract.occupant_id, occupant.id),
          sql`${contract.deleted_at} IS NULL`,
          ne(contract.contract_status, 'terminated')
        )
      )
      .leftJoin(space, and(eq(contract.space_id, space.id), sql`${space.deleted_at} IS NULL`))
      .leftJoin(building, and(eq(space.building_id, building.id), sql`${building.deleted_at} IS NULL`))
      .leftJoin(property, and(eq(building.property_id, property.id), sql`${property.deleted_at} IS NULL`))
      .where(
        and(
          ilike(occupant.email, cleanEmail),
          sql`${occupant.deleted_at} IS NULL`,
          ne(occupant.occupant_status, 'inactive')
        )
      )
      .orderBy(desc(occupant.updated_at));
  } catch (err) {
    console.warn('[AUTH_SERVER] Tenant occupant lookup notice:', err);
  }

  // Deduplicate occupant IDs, prioritizing active contracts
  const occMap = new Map<string, TenantPortalOccupantInfo & { weight: number }>();
  for (const row of occRows) {
    const weight = row.contract_status === 'active' ? 3 : row.contract_id ? 2 : row.property_name ? 1 : 0;
    const existing = occMap.get(row.id);
    if (!existing || weight > existing.weight) {
      occMap.set(row.id, {
        id: row.id,
        org_id: row.org_id,
        occupant_name: row.occupant_name,
        email: row.email,
        property_name: row.property_name,
        unit_name: row.unit_name,
        contract_status: row.contract_status,
        weight,
      });
    }
  }

  const occupants: TenantPortalOccupantInfo[] = Array.from(occMap.values())
    .sort((a, b) => b.weight - a.weight)
    .map((item) => ({
      id: item.id,
      org_id: item.org_id,
      occupant_name: item.occupant_name,
      email: item.email,
      property_name: item.property_name,
      unit_name: item.unit_name,
      contract_status: item.contract_status,
    }));

  const isTenant = occupants.length > 0;

  let ownsProperties = false;
  if (isTenant) {
    try {
      const userOrgId = getDeterministicOrgId(cleanEmail);
      const ownedProps = await db
        .select({ id: property.id })
        .from(property)
        .where(and(eq(property.org_id, userOrgId), sql`${property.deleted_at} IS NULL`))
        .limit(1);
      ownsProperties = ownedProps.length > 0;
    } catch {
      ownsProperties = false;
    }
  }

  // Pure tenant: DB role is tenant_admin (or absent when only an occupant exists) and owns no properties
  const isNonTenantRole =
    Boolean(dbUserRole) &&
    dbUserRole !== 'tenant_admin';
  const hasBusinessAccess = !isTenant || ownsProperties || isNonTenantRole;
  const isPureTenant = isTenant && !hasBusinessAccess;

  return {
    isTenant,
    isPureTenant,
    hasBusinessAccess,
    occupants,
    primaryOccupant: occupants[0] || null,
    dbUserRole,
  };
}

export type ValidPgUserRole =
  | 'super_admin'
  | 'owner'
  | 'property_manager'
  | 'facility_manager'
  | 'tenant_admin'
  | 'vendor_admin'
  | 'broker'
  | 'auditor';

export function mapInvitedRoleToPgEnum(rawRole?: string | null): ValidPgUserRole {
  const norm = String(rawRole || '').trim().toLowerCase();
  if (norm === 'tenant' || norm === 'occupant' || norm === 'tenant_admin') {
    return 'tenant_admin';
  }
  if (norm === 'facility_manager' || norm === 'fm' || norm === 'fm_company' || norm === 'ops_staff') {
    return 'facility_manager';
  }
  if (norm === 'broker' || norm === 'leasing' || norm === 'leasing_manager' || norm === 'channel_partner') {
    return 'broker';
  }
  if (norm === 'vendor' || norm === 'vendor_admin' || norm === 'service_provider') {
    return 'vendor_admin';
  }
  if (norm === 'auditor' || norm === 'compliance') {
    return 'auditor';
  }
  if (norm === 'owner' || norm === 'client_principal') {
    return 'owner';
  }
  if (norm === 'super_admin') {
    return 'super_admin';
  }
  return 'property_manager';
}

export function formatRoleLabel(pgRole?: string | null): string {
  switch ((pgRole || '').trim().toLowerCase()) {
    case 'super_admin':
      return 'Super Administrator';
    case 'property_manager':
      return 'Property Manager';
    case 'facility_manager':
      return 'Facility Manager';
    case 'broker':
      return 'Leasing & Channel Partner';
    case 'vendor_admin':
      return 'Facility / Service Vendor';
    case 'auditor':
      return 'Auditor & Compliance';
    case 'tenant_admin':
      return 'Tenant Occupant';
    case 'owner':
    default:
      return 'Property Owner & Asset Manager';
  }
}

export function roleKeyForPgRole(pgRole?: string | null): string {
  switch ((pgRole || '').trim().toLowerCase()) {
    case 'super_admin':
      return 'super_admin';
    case 'property_manager':
      return 'property_manager';
    case 'facility_manager':
      return 'facility_manager';
    case 'broker':
      return 'leasing_manager';
    case 'vendor_admin':
      return 'vendor';
    case 'auditor':
      return 'auditor';
    case 'tenant_admin':
      return 'tenant';
    case 'owner':
    default:
      return 'owner';
  }
}

/**
 * Builds authoritative workspace memberships strictly from verified DB roles and tenant links.
 * Non-tenants NEVER receive a Tenant Portal card; tenants keep access to all standard OfficeX
 * workspaces (FM Marketplace, Office Marketplace, SaaS modules) alongside their Tenant Dashboard.
 */
export async function buildWorkspaceMemberships(params: {
  email: string;
  userId: string;
  userRole: string;
  isSuperAdmin: boolean;
}): Promise<{
  memberships: WorkspaceMembership[];
  needsContextChoice: boolean;
  redirectUrl: string | null;
  tenantAccess: TenantPortalAccess;
  effectiveRole: string;
  effectiveRoleKey: string;
}> {
  const cleanEmail = params.email.trim().toLowerCase();
  const shortId = params.userId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'active';

  if (params.isSuperAdmin) {
    const adminMembership: WorkspaceMembership = {
      id: 'mem_admin',
      orgId: 'org_admin',
      orgName: 'OfficeX Platform Governance',
      role: 'Super Administrator',
      roleCode: 'ADMIN',
      workspaceTitle: 'Master Control Center',
      workspaceUrl: '/admin',
      propertyScope: 'All Global Portfolios',
      badge: 'Super Admin',
      badgeColor: 'bg-amber-500/20 text-amber-300 border-amber-400/30',
      isLastUsed: true,
    };
    return {
      memberships: [adminMembership],
      needsContextChoice: false,
      redirectUrl: '/admin',
      tenantAccess: {
        isTenant: false,
        isPureTenant: false,
        hasBusinessAccess: true,
        occupants: [],
        primaryOccupant: null,
        dbUserRole: 'super_admin',
      },
      effectiveRole: 'Super Administrator',
      effectiveRoleKey: 'super_admin',
    };
  }

  const tenantAccess = await resolveTenantPortalAccess(cleanEmail);
  const { resolveWorkspaceDelegationScopeByEmail } = await import('@/lib/rent-roll/delegation-access');
  const delegationScope = await resolveWorkspaceDelegationScopeByEmail({
    email: cleanEmail,
    isSuperAdmin: params.isSuperAdmin,
    role: tenantAccess.dbUserRole || params.userRole,
  });

  const tenantMemberships: WorkspaceMembership[] = tenantAccess.occupants.map((occ, idx) => ({
    id: `mem_tenant_${occ.id.slice(0, 8)}`,
    orgId: occ.org_id,
    orgName: occ.occupant_name,
    role: 'Tenant Occupant',
    roleCode: 'TENANT',
    workspaceTitle: occ.property_name
      ? `Tenant Dashboard · ${occ.property_name}`
      : 'Tenant Self-Service Dashboard',
    workspaceUrl: `/portal?occupant_id=${encodeURIComponent(occ.id)}`,
    propertyScope: `${occ.occupant_name}${occ.unit_name ? ` · ${occ.unit_name}` : ''}`,
    badge: 'Tenant Portal',
    badgeColor: 'bg-indigo-500/20 text-indigo-700 border-indigo-400/30',
    isLastUsed: idx === 0,
  }));

  const primaryDelegation = delegationScope.delegatedProperties[0] || null;
  const delegatedScopeLabel =
    delegationScope.delegatedProperties.length > 0
      ? `Delegated: ${delegationScope.delegatedProperties.map((d) => d.propertyName).join(', ')}`
      : 'Delegated Building Operations & Tenant Notices';

  const delegatedRoleCards: WorkspaceMembership[] = [];
  if (tenantAccess.dbUserRole === 'property_manager' || delegationScope.hasDelegatedAccess) {
    delegatedRoleCards.push({
      id: `mem_pm_${shortId}`,
      orgId: primaryDelegation?.ownerOrgId || 'org_officex',
      orgName: primaryDelegation?.spvName || 'Property Management Operations',
      role: 'Property Manager',
      roleCode: 'PM',
      workspaceTitle: primaryDelegation
        ? `Property Manager · ${primaryDelegation.propertyName}`
        : 'Property Manager Operations Console',
      workspaceUrl: primaryDelegation
        ? `/dashboard/pm?prop=${encodeURIComponent(primaryDelegation.propertyName)}`
        : '/dashboard/pm',
      propertyScope: delegatedScopeLabel,
      badge: 'Property Manager',
      badgeColor: 'bg-cyan-500/20 text-cyan-800 border-cyan-400/30',
      isLastUsed: !tenantAccess.isTenant,
    });
  } else if (tenantAccess.dbUserRole === 'facility_manager') {
    delegatedRoleCards.push({
      id: `mem_fm_console_${shortId}`,
      orgId: 'org_officex',
      orgName: 'Facility Engineering Operations',
      role: 'Facility Manager',
      roleCode: 'FM',
      workspaceTitle: 'Facility Manager & CAM Console',
      workspaceUrl: '/dashboard/fm',
      propertyScope: 'CAM Pools, Maintenance & Vendor Dispatch',
      badge: 'Facility Manager',
      badgeColor: 'bg-blue-500/20 text-blue-700 border-blue-400/30',
      isLastUsed: !tenantAccess.isTenant,
    });
  } else if (tenantAccess.dbUserRole === 'broker') {
    delegatedRoleCards.push({
      id: `mem_leasing_${shortId}`,
      orgId: 'org_officex',
      orgName: 'Commercial Leasing Desk',
      role: 'Leasing & Channel Partner',
      roleCode: 'LEASING',
      workspaceTitle: 'Commercial Leasing & Deal Pipeline',
      workspaceUrl: '/dashboard/leasing',
      propertyScope: 'Vacancies, Stacking Plans & LOIs',
      badge: 'Leasing CRM',
      badgeColor: 'bg-rose-500/20 text-rose-700 border-rose-400/30',
      isLastUsed: !tenantAccess.isTenant,
    });
  } else if (tenantAccess.dbUserRole === 'auditor') {
    delegatedRoleCards.push({
      id: `mem_auditor_${shortId}`,
      orgId: 'org_officex',
      orgName: 'Compliance & Audit Governance',
      role: 'Auditor & Compliance',
      roleCode: 'AUDITOR',
      workspaceTitle: 'MIS Reports & Immutable Audit Logs',
      workspaceUrl: '/reporting/mis',
      propertyScope: 'Snapshots, GST Audit & TDS Verification',
      badge: 'Auditor',
      badgeColor: 'bg-purple-500/20 text-purple-700 border-purple-400/30',
      isLastUsed: !tenantAccess.isTenant,
    });
  }

  const standardMemberships: WorkspaceMembership[] = [
    ...delegatedRoleCards,
    {
      id: `mem_rent_roll_${shortId}`,
      orgId: 'org_officex',
      orgName: 'Commercial Asset Management',
      role: params.userRole || 'Property Owner & Asset Manager',
      roleCode: 'OWNER',
      workspaceTitle: 'Commercial Rent Roll & SaaS Desk',
      workspaceUrl: '/properties/rent-roll',
      propertyScope: 'Manage Your Own Properties, Leases & Billing',
      badge: 'Rent Roll',
      badgeColor: 'bg-emerald-500/20 text-emerald-700 border-emerald-400/30',
      isLastUsed: !tenantAccess.isTenant && delegatedRoleCards.length === 0,
    },
    {
      id: `mem_marketplace_${shortId}`,
      orgId: 'org_officex',
      orgName: 'Office Marketplace',
      role: 'Marketplace Explorer / Lister',
      roleCode: 'MARKETPLACE',
      workspaceTitle: 'Office Marketplace & Listings',
      workspaceUrl: '/marketplace',
      propertyScope: 'Browse Commercial Offices or List Vacant Spaces',
      badge: 'Office Marketplace',
      badgeColor: 'bg-teal-500/20 text-teal-700 border-teal-400/30',
      isLastUsed: false,
    },
    {
      id: `mem_fm_mkt_${shortId}`,
      orgId: 'org_officex',
      orgName: 'FM Marketplace Procurement',
      role: 'Facility Service Buyer / Vendor',
      roleCode: 'FM_MARKETPLACE',
      workspaceTitle: 'FM Marketplace · Services & RFPs',
      workspaceUrl: '/fm-marketplace',
      propertyScope: 'Hire Verified HVAC, Security & Facility Vendors',
      badge: 'FM Marketplace',
      badgeColor: 'bg-amber-500/20 text-amber-800 border-amber-400/30',
      isLastUsed: false,
    },
    {
      id: `mem_cafm_${shortId}`,
      orgId: 'org_officex',
      orgName: 'OfficeX Operate Hub',
      role: 'SaaS Operations Suite',
      roleCode: 'OPERATE',
      workspaceTitle: 'All 6 Operate SaaS Modules',
      workspaceUrl: '/dashboard',
      propertyScope: 'Visitor Kiosk, 52-Week PPM, Compliance & Helpdesk',
      badge: 'All Workspaces',
      badgeColor: 'bg-slate-500/20 text-slate-700 border-slate-400/30',
      isLastUsed: false,
    },
  ];

  // Add Tenant Portal cards strictly when email is an active invited tenant;
  // every user keeps standard OfficeX SaaS + Marketplaces visible as-is.
  const memberships = tenantAccess.isTenant
    ? [...tenantMemberships, ...standardMemberships]
    : standardMemberships;

  const effectivePgRole = tenantAccess.isPureTenant
    ? 'tenant_admin'
    : tenantAccess.dbUserRole === 'tenant_admin'
    ? 'owner'
    : tenantAccess.dbUserRole;

  const resolvedRoleLabel = tenantAccess.isPureTenant
    ? 'Tenant Occupant'
    : effectivePgRole
    ? formatRoleLabel(effectivePgRole)
    : params.userRole && !params.userRole.toLowerCase().includes('tenant')
    ? params.userRole
    : 'Property Owner & Asset Manager';

  const resolvedRoleKey = tenantAccess.isPureTenant
    ? 'tenant'
    : roleKeyForPgRole(effectivePgRole || 'owner');

  return {
    memberships,
    needsContextChoice: true,
    redirectUrl: null,
    tenantAccess,
    effectiveRole: resolvedRoleLabel,
    effectiveRoleKey: resolvedRoleKey,
  };
}

/**
 * Writes standard HttpOnly + client-readable session cookies after authentication.
 */
export function applyAuthenticatedSessionCookies(
  response: NextResponse,
  opts: {
    email: string;
    userRole: string;
    roleKey: string;
    isSuperAdmin?: boolean;
    occupantId?: string | null;
  }
) {
  const cleanEmail = opts.email.trim().toLowerCase();
  const isProd = process.env.NODE_ENV === 'production';
  const maxAge = 86400 * 7;

  const signedToken = signSessionToken({
    email: cleanEmail,
    roleKey: opts.roleKey,
    isSuperAdmin: Boolean(opts.isSuperAdmin),
  });

  response.cookies.set('officex_auth', '1', {
    path: '/',
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax',
    maxAge,
  });

  response.cookies.set('officex_session_token', signedToken, {
    path: '/',
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax',
    maxAge,
  });

  response.cookies.set('officex_session_active', '1', {
    path: '/',
    httpOnly: false,
    secure: isProd,
    sameSite: 'lax',
    maxAge,
  });

  response.cookies.set('officex_user_email', encodeURIComponent(cleanEmail), {
    path: '/',
    httpOnly: false,
    secure: isProd,
    sameSite: 'lax',
    maxAge,
  });

  response.cookies.set('officex_user_role', opts.userRole, {
    path: '/',
    httpOnly: false,
    secure: isProd,
    sameSite: 'lax',
    maxAge,
  });

  response.cookies.set('officex_role_key', opts.roleKey, {
    path: '/',
    httpOnly: false,
    secure: isProd,
    sameSite: 'lax',
    maxAge,
  });

  if (opts.occupantId) {
    response.cookies.set('officex_tenant_occupant_id', encodeURIComponent(opts.occupantId), {
      path: '/',
      httpOnly: false,
      secure: isProd,
      sameSite: 'lax',
      maxAge,
    });
  }

  if (opts.isSuperAdmin) {
    response.cookies.set('officex_admin', '1', {
      path: '/',
      httpOnly: false,
      secure: isProd,
      sameSite: 'lax',
      maxAge,
    });
    response.cookies.set('officex_role', 'super_admin', {
      path: '/',
      httpOnly: false,
      secure: isProd,
      sameSite: 'lax',
      maxAge,
    });
  }
}

export { isSentinelPasswordHash };
