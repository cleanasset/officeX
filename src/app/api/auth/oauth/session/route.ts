import { NextResponse } from 'next/server';
import { db } from '@/db';
import { users } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { validateCsrf } from '@/lib/csrf';
import { createEphemeralSupabaseClient } from '@/lib/supabase';
import { markDelegatedManagerActiveByEmail } from '@/lib/rent-roll/delegation-access';
import {
  applyAuthenticatedSessionCookies,
  buildWorkspaceMemberships,
  formatRoleLabel,
  MASTER_ADMIN_EMAILS,
} from '@/lib/auth-server';

export const revalidate = 0;

/**
 * Establishes authoritative HttpOnly session cookies and workspace memberships
 * for users signing in via Google OAuth (verifying their Supabase JWT on the server).
 */
export async function POST(request: Request) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || 'CSRF validation failed.' }, { status: 403 });
    }

    const body = await request.json().catch(() => ({}));
    const authHeader = request.headers.get('authorization') || '';
    const accessToken = authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : String(body.access_token || '').trim();

    if (!accessToken) {
      return NextResponse.json(
        { error: 'OAuth access token is required.' },
        { status: 401 }
      );
    }

    const { data: supaData, error: supaErr } = await createEphemeralSupabaseClient().auth.getUser(accessToken);
    const supaUser = supaData?.user;
    const cleanEmail = supaUser?.email?.trim().toLowerCase() || '';

    if (supaErr || !supaUser || !cleanEmail) {
      return NextResponse.json(
        { error: 'Unable to verify Google OAuth session.' },
        { status: 401 }
      );
    }

    const fullName = (
      supaUser.user_metadata?.full_name ||
      supaUser.user_metadata?.name ||
      cleanEmail.split('@')[0] ||
      'Member'
    )
      .trim()
      .slice(0, 100);

    const [existingDbUser] = await db
      .select()
      .from(users)
      .where(eq(users.email, cleanEmail))
      .limit(1);

    // Super Admin access strictly requires /admin/login verified credentials
    const isSuperAdmin = false;
    const baseUserRole = isSuperAdmin
      ? 'Super Administrator'
      : existingDbUser?.role
      ? formatRoleLabel(existingDbUser.role)
      : 'Property Owner & Asset Manager';

    const resolvedWorkspaces = await buildWorkspaceMemberships({
      email: cleanEmail,
      userId: supaUser.id,
      userRole: baseUserRole,
      isSuperAdmin,
    });

    const pgRole: NonNullable<(typeof users.$inferInsert)['role']> = isSuperAdmin
      ? 'super_admin'
      : resolvedWorkspaces.tenantAccess.isPureTenant
      ? 'tenant_admin'
      : existingDbUser?.role || 'owner';

    try {
      if (!existingDbUser) {
        await db
          .insert(users)
          .values({
            id: supaUser.id,
            email: cleanEmail,
            fullName,
            passwordHash: 'GOOGLE_OAUTH_MANAGED',
            role: pgRole,
          })
          .onConflictDoNothing();
      } else if (existingDbUser.passwordHash === 'INVITED_DELEGATION') {
        await db
          .update(users)
          .set({
            fullName: existingDbUser.fullName || fullName,
            passwordHash: 'GOOGLE_OAUTH_MANAGED',
            role: existingDbUser.role || pgRole,
            updatedAt: new Date(),
          })
          .where(eq(users.id, existingDbUser.id));
      }
    } catch (dbErr) {
      console.warn('[OAUTH_SESSION] DB sync notice:', dbErr);
    }

    if (!isSuperAdmin && !resolvedWorkspaces.tenantAccess.isPureTenant) {
      await markDelegatedManagerActiveByEmail(cleanEmail);
    }

    const response = NextResponse.json({
      success: true,
      user: {
        id: supaUser.id,
        name: existingDbUser?.fullName || fullName,
        identifier: cleanEmail,
        role: resolvedWorkspaces.effectiveRole,
        role_key: resolvedWorkspaces.effectiveRoleKey,
      },
      effective_role_key: resolvedWorkspaces.effectiveRoleKey,
      memberships: resolvedWorkspaces.memberships,
      needs_context_choice: resolvedWorkspaces.needsContextChoice,
      redirect_url: resolvedWorkspaces.redirectUrl,
      tenant_access: resolvedWorkspaces.tenantAccess,
    });

    applyAuthenticatedSessionCookies(response, {
      email: cleanEmail,
      userRole: resolvedWorkspaces.effectiveRole,
      roleKey: resolvedWorkspaces.effectiveRoleKey,
      isSuperAdmin,
      occupantId: resolvedWorkspaces.tenantAccess.primaryOccupant?.id || null,
    });

    return response;
  } catch (err: unknown) {
    console.error('Error in /api/auth/oauth/session:', err);
    const message = err instanceof Error ? err.message : 'Failed to establish OAuth session.';
    return NextResponse.json(
      { error: message },
      { status: 500 }
    );
  }
}
