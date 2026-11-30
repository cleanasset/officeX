import { NextResponse } from 'next/server';
import { validateCsrf } from '@/lib/csrf';
import {
  extractVerifiedSession,
  resolveTenantPortalAccess,
  applyAuthenticatedSessionCookies,
  roleKeyForPgRole,
  MASTER_ADMIN_EMAILS,
} from '@/lib/auth-server';
import {
  canRoleAccessPath,
  getRoleHomeDashboard,
  isRestrictedDelegatedRole,
  normalizeRoleKey,
} from '@/lib/rent-roll/permissions';

export const revalidate = 0;

export async function POST(request: Request) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || 'CSRF validation failed.' }, { status: 403 });
    }

    const body = await request.json().catch(() => ({}));
    const { membership_id, workspace_url = '/properties', role = 'Commercial Member', org_name } = body;

    const session = extractVerifiedSession(request);
    const wantsTenantPortal =
      workspace_url.startsWith('/portal') || String(role).toLowerCase().includes('tenant');

    let safeRole = role;
    let safeRoleKey = wantsTenantPortal ? 'tenant' : 'owner';
    let safeWorkspace = workspace_url;
    let occupantIdToSet: string | null = null;
    let isSuperAdmin = Boolean(session.isSuperAdmin);

    if (wantsTenantPortal) {
      if (!session.authenticated || !session.email) {
        return NextResponse.json(
          { error: 'Tenant portal access requires a signed-in tenant account.' },
          { status: 403 }
        );
      }
      const access = await resolveTenantPortalAccess(session.email);
      if (!access.isTenant) {
        return NextResponse.json(
          { error: 'This account has no active tenant portal invitations.' },
          { status: 403 }
        );
      }
      safeRole = 'Tenant Occupant';
      safeRoleKey = 'tenant';
      try {
        const parsedUrl = new URL(workspace_url, 'http://localhost');
        const occParam = parsedUrl.searchParams.get('occupant_id');
        if (occParam && access.occupants.some((o) => o.id === occParam)) {
          occupantIdToSet = occParam;
        } else {
          occupantIdToSet = access.primaryOccupant?.id || null;
        }
      } catch {
        occupantIdToSet = access.primaryOccupant?.id || null;
      }
    } else if (session.authenticated && session.email) {
      const access = await resolveTenantPortalAccess(session.email);
      const cleanEmail = session.email.trim().toLowerCase();
      isSuperAdmin = Boolean(session.isSuperAdmin || MASTER_ADMIN_EMAILS.has(cleanEmail));

      const normalizedDbRole =
        access.dbUserRole === 'tenant_admin' && !access.isPureTenant ? 'owner' : access.dbUserRole;
      const dbRoleKey = access.isPureTenant
        ? 'tenant'
        : normalizedDbRole
        ? roleKeyForPgRole(normalizedDbRole)
        : normalizeRoleKey(session.roleKey || 'owner');

      const reqPath = String(workspace_url || '').split('?')[0];
      const reqRoleLower = String(role || '').toLowerCase();

      let requestedRoleKey = dbRoleKey;
      if (reqPath.startsWith('/admin') && isSuperAdmin) {
        requestedRoleKey = 'super_admin';
        safeRole = 'Super Administrator';
      } else if (reqPath.startsWith('/dashboard/pm') || reqRoleLower.includes('property manager')) {
        requestedRoleKey = 'property_manager';
        safeRole = 'Property Manager / Centre Manager';
      } else if (reqPath.startsWith('/dashboard/fm') || reqRoleLower.includes('facility')) {
        requestedRoleKey = 'facility_manager';
        safeRole = 'Facility Manager';
      } else if (reqPath.startsWith('/dashboard/leasing') || reqRoleLower.includes('leasing') || reqRoleLower.includes('broker')) {
        requestedRoleKey = 'leasing_manager';
        safeRole = 'Leasing & Channel Partner';
      } else if (reqPath.startsWith('/reporting/mis') || reqRoleLower.includes('auditor')) {
        requestedRoleKey = 'auditor';
        safeRole = 'Auditor & Compliance';
      } else if (reqPath.startsWith('/dashboard/finance') || reqRoleLower.includes('finance')) {
        requestedRoleKey = 'finance_manager';
        safeRole = 'Finance & AR/AP Controller';
      }

      // Security lock: a purely delegated role or tenant cannot escalate into Owner or Super Admin
      if (isRestrictedDelegatedRole(dbRoleKey) && !isSuperAdmin) {
        safeRoleKey = dbRoleKey;
        if (!canRoleAccessPath(safeRoleKey, reqPath)) {
          safeWorkspace = getRoleHomeDashboard(safeRoleKey);
        }
      } else if (reqPath.startsWith('/admin') && !isSuperAdmin) {
        safeRoleKey = dbRoleKey === 'super_admin' ? 'owner' : dbRoleKey;
        safeWorkspace = getRoleHomeDashboard(safeRoleKey);
      } else {
        safeRoleKey = requestedRoleKey;
      }
    }

    const response = NextResponse.json({
      success: true,
      active_membership_id: membership_id,
      active_workspace: safeWorkspace,
      active_role: safeRole,
      active_role_key: safeRoleKey,
      active_org: org_name,
      occupant_id: occupantIdToSet,
    });

    if (session.authenticated && session.email) {
      applyAuthenticatedSessionCookies(response, {
        email: session.email,
        userRole: safeRole,
        roleKey: safeRoleKey,
        isSuperAdmin,
        occupantId: occupantIdToSet,
      });
    } else {
      const isProd = process.env.NODE_ENV === 'production';

      response.cookies.set('officex_user_role', safeRole, {
        path: '/',
        httpOnly: false,
        secure: isProd,
        sameSite: 'lax',
        maxAge: 86400 * 7
      });

      response.cookies.set('officex_role_key', safeRoleKey, {
        path: '/',
        httpOnly: false,
        secure: isProd,
        sameSite: 'lax',
        maxAge: 86400 * 7
      });

      if (occupantIdToSet) {
        response.cookies.set('officex_tenant_occupant_id', encodeURIComponent(occupantIdToSet), {
          path: '/',
          httpOnly: false,
          secure: isProd,
          sameSite: 'lax',
          maxAge: 86400 * 7
        });
      }
    }

    const isProd = process.env.NODE_ENV === 'production';
    response.cookies.set('officex_dashboard', safeWorkspace, {
      path: '/',
      httpOnly: false,
      secure: isProd,
      sameSite: 'lax',
      maxAge: 86400 * 7
    });

    return response;
  } catch (error) {
    console.error('Error in /api/session/context:', error);
    return NextResponse.json(
      { error: 'Failed to update active workspace context.' },
      { status: 500 }
    );
  }
}
