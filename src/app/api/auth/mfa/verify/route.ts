import { NextResponse } from 'next/server';
import { normalizeIdentifier } from '@/lib/auth-utils';
import { createEphemeralSupabaseClient } from '@/lib/supabase';
import { validateCsrf } from '@/lib/csrf';
import { checkRateLimit, getClientIp } from '@/lib/rate-limiter';
import { db } from '@/db';
import { users } from '@/db/schema';
import { eq } from 'drizzle-orm';
import {
  applyAuthenticatedSessionCookies,
  buildWorkspaceMemberships,
  extractVerifiedSession,
  MASTER_ADMIN_EMAILS,
  resolveTenantPortalAccess,
} from '@/lib/auth-server';

export const revalidate = 0;

export async function POST(request: Request) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || 'CSRF validation failed.' }, { status: 403 });
    }

    const ip = getClientIp(request);
    const ipLimit = checkRateLimit(`mfa_verify_ip_${ip}`, 15, 60);
    if (!ipLimit.allowed) {
      return NextResponse.json(
        { error: `Too many MFA verification attempts. Please wait ${ipLimit.retryAfterSeconds} seconds.` },
        { status: 429 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const { identifier, code, trust_device = false, refresh_token } = body;
    const authHeader = request.headers.get('authorization') || '';
    const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : '';
    const accessToken = String(body.access_token || bearerToken || '').trim();

    if (!code || !/^\d{6}$/.test(String(code))) {
      return NextResponse.json(
        { error: 'Enter the complete 6-digit numeric code from your authenticator app.' },
        { status: 400 }
      );
    }

    if (!accessToken) {
      return NextResponse.json(
        { error: 'Unauthorized: Verified pre-authentication session token is required for MFA.' },
        { status: 401 }
      );
    }

    const supaClient = createEphemeralSupabaseClient();
    const { data: userRes, error: userErr } = await supaClient.auth.getUser(accessToken);
    if (userErr || !userRes?.user?.email) {
      return NextResponse.json(
        { error: 'Unauthorized: Invalid or expired Supabase authentication token.' },
        { status: 401 }
      );
    }

    const verifiedEmail = userRes.user.email.trim().toLowerCase();
    if (identifier && normalizeIdentifier(identifier).toLowerCase() !== verifiedEmail) {
      return NextResponse.json(
        { error: 'Forbidden: Identifier mismatch against authenticated session.' },
        { status: 403 }
      );
    }

    // Bind ephemeral Supabase session strictly to caller's verified JWT before TOTP verification
    if (refresh_token) {
      await supaClient.auth.setSession({
        access_token: accessToken,
        refresh_token: String(refresh_token),
      });
    }

    const { data: factors, error: factorsErr } = await supaClient.auth.mfa.listFactors();
    const totpFactor = factors?.totp?.[0];
    if (factorsErr || !totpFactor) {
      return NextResponse.json(
        { error: 'MFA authenticator is not enrolled for this account.' },
        { status: 400 }
      );
    }

    const { error: challengeError } = await supaClient.auth.mfa.challengeAndVerify({
      factorId: totpFactor.id,
      code: String(code),
    });
    if (challengeError) {
      return NextResponse.json(
        { error: 'Invalid or expired authenticator code. Please check your authenticator app and try again.' },
        { status: 401 }
      );
    }

    let dbUser: any = null;
    try {
      const [found] = await db
        .select({ id: users.id, fullName: users.fullName, role: users.role })
        .from(users)
        .where(eq(users.email, verifiedEmail))
        .limit(1);
      if (found) dbUser = found;
    } catch {}

    const existingSession = extractVerifiedSession(request);
    const isSuperAdmin = Boolean(
      existingSession.authenticated &&
      existingSession.signed &&
      existingSession.isSuperAdmin &&
      existingSession.email === verifiedEmail &&
      MASTER_ADMIN_EMAILS.has(verifiedEmail)
    );

    const displayName =
      dbUser?.fullName ||
      userRes.user.user_metadata?.full_name ||
      verifiedEmail.split('@')[0] ||
      'Member';

    const workspaceData = await buildWorkspaceMemberships({
      email: verifiedEmail,
      userId: dbUser?.id || userRes.user.id,
      userRole: isSuperAdmin ? 'Super Administrator' : dbUser?.role || 'owner',
      isSuperAdmin,
    });
    const portalAccess = await resolveTenantPortalAccess(verifiedEmail);

    const response = NextResponse.json({
      success: true,
      assurance_level: 'aal2',
      user: {
        id: dbUser?.id || userRes.user.id,
        name: displayName,
        identifier: verifiedEmail,
        role: workspaceData.effectiveRole,
        role_key: workspaceData.effectiveRoleKey,
        isAdmin: isSuperAdmin,
      },
      memberships: workspaceData.memberships,
      needs_context_choice: workspaceData.memberships.length > 1,
      redirect_url: workspaceData.redirectUrl,
    });

    applyAuthenticatedSessionCookies(response, {
      email: verifiedEmail,
      userRole: workspaceData.effectiveRole,
      roleKey: workspaceData.effectiveRoleKey,
      isSuperAdmin,
      occupantId: portalAccess.primaryOccupant?.id || null,
    });

    if (trust_device) {
      response.cookies.set('officex_trusted_device', '1', {
        path: '/',
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: 86400 * 30
      });
    }

    return response;
  } catch (error) {
    console.error('Error in /api/auth/mfa/verify:', error);
    return NextResponse.json(
      { error: 'MFA verification failed. Please try again.' },
      { status: 500 }
    );
  }
}
