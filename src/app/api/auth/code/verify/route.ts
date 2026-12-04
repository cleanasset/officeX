import { NextResponse } from 'next/server';
import { normalizeIdentifier } from '@/lib/auth-utils';
import { verifyStoredOtp } from '@/lib/otp-store';
import { createEphemeralSupabaseClient, supabaseAdmin } from '@/lib/supabase';
import { validateCsrf } from '@/lib/csrf';
import { checkRateLimit } from '@/lib/rate-limiter';
import { db } from '@/db';
import { users } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { getDeterministicUserId } from '@/lib/rent-roll/ensure-org';
import { markDelegatedManagerActiveByEmail } from '@/lib/rent-roll/delegation-access';
import {
  applyAuthenticatedSessionCookies,
  buildWorkspaceMemberships,
  findSupabaseAuthUserByEmail,
  formatRoleLabel,
  MASTER_ADMIN_EMAILS,
} from '@/lib/auth-server';

export const revalidate = 0;

export async function POST(request: Request) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || 'CSRF validation failed.' }, { status: 403 });
    }

    const ip = request.headers.get('x-forwarded-for')?.split(',')[0].trim() || '127.0.0.1';
    const ipLimit = checkRateLimit(`otp_verify_ip_${ip}`, 20, 60);
    if (!ipLimit.allowed) {
      return NextResponse.json(
        { error: `Too many verification attempts. Please wait ${ipLimit.retryAfterSeconds} seconds.` },
        { status: 429 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const { identifier, code } = body;

    if (!code || !/^\d{6}$/.test(code)) {
      return NextResponse.json(
        { error: 'Enter the complete 6-digit verification code.' },
        { status: 400 }
      );
    }

    if (!identifier) {
      return NextResponse.json(
        { error: 'Identifier is missing.' },
        { status: 400 }
      );
    }

    const norm = normalizeIdentifier(identifier);
    if (MASTER_ADMIN_EMAILS.has(norm.toLowerCase())) {
      return NextResponse.json(
        { error: 'Administrator accounts must sign in using verified password credentials.' },
        { status: 403 }
      );
    }
    const idLimit = checkRateLimit(`otp_verify_id_${norm}`, 8, 60);
    if (!idLimit.allowed) {
      return NextResponse.json(
        { error: `Too many verification attempts. Please wait ${idLimit.retryAfterSeconds} seconds.` },
        { status: 429 }
      );
    }

    let otpValid = false;
    let otpError = 'Invalid or expired verification code.';

    const otpResult = verifyStoredOtp(norm, code, true, 'login');
    if (otpResult.valid) {
      otpValid = true;
    } else {
      otpError = otpResult.error || otpError;
      if (norm.replace(/\D/g, '').length >= 10 && !norm.includes('@')) {
        const e164 = norm.startsWith('+') ? norm : `+91${norm}`;
        try {
          const { data: supaData, error: supaErr } = await createEphemeralSupabaseClient().auth.verifyOtp({
            phone: e164,
            token: code,
            type: 'sms',
          });
          if (!supaErr && supaData?.session) {
            otpValid = true;
          }
        } catch {}
      }
    }

    if (!otpValid) {
      return NextResponse.json(
        { error: otpError },
        { status: 401 }
      );
    }

    let supaUserId: string | undefined;
    const userEmail = (norm.includes('@') ? norm : `${norm.replace(/\D/g, '')}@officex.pro`).toLowerCase().trim();
    if (MASTER_ADMIN_EMAILS.has(userEmail)) {
      return NextResponse.json(
        { error: 'Administrator accounts must sign in using verified password credentials.' },
        { status: 403 }
      );
    }
    const emailPrefix = userEmail.split('@')[0] || '';
    let resolvedFullName = (body.fullName || body.name || '').trim();
    let existingDbUser: any = null;

    try {
      const dbUsers = await db
        .select()
        .from(users)
        .where(eq(users.email, userEmail))
        .limit(1);

      if (dbUsers.length > 0) {
        existingDbUser = dbUsers[0];
        if (dbUsers[0].fullName) {
          const storedName = dbUsers[0].fullName.trim();
          if (storedName && /[a-zA-Z]/.test(storedName)) {
            if (!resolvedFullName || resolvedFullName.toLowerCase() === emailPrefix.toLowerCase()) {
              resolvedFullName = storedName;
            }
          }
        }
      }
    } catch (dbErr) {
      console.warn('[AUTH_CODE_VERIFY] DB user lookup notice:', dbErr);
    }

    const existingAuthUser = await findSupabaseAuthUserByEmail(userEmail);
    if (supabaseAdmin) {
      try {
        if (existingAuthUser) {
          supaUserId = existingAuthUser.id;
          const metaName = (existingAuthUser.user_metadata?.full_name || existingAuthUser.user_metadata?.name || '').trim();
          if (metaName && /[a-zA-Z]/.test(metaName) && metaName.toLowerCase() !== emailPrefix.toLowerCase()) {
            if (!resolvedFullName || resolvedFullName.toLowerCase() === emailPrefix.toLowerCase()) {
              resolvedFullName = metaName;
            }
          }

          const finalName = (resolvedFullName || emailPrefix || 'Commercial Member').slice(0, 100);
          await supabaseAdmin.auth.admin.updateUserById(existingAuthUser.id, {
            email_confirm: true,
            user_metadata: {
              ...(existingAuthUser.user_metadata || {}),
              full_name: finalName
            }
          });
          resolvedFullName = finalName;
        } else {
          const finalName = (resolvedFullName || emailPrefix || 'Commercial Member').slice(0, 100);
          const { data: newAuthUser } = await supabaseAdmin.auth.admin.createUser({
            email: userEmail,
            email_confirm: true,
            user_metadata: {
              full_name: finalName
            }
          });
          if (newAuthUser?.user?.id) {
            supaUserId = newAuthUser.user.id;
          }
          resolvedFullName = finalName;
        }
      } catch (authSyncErr) {
        console.warn('[SUPABASE-SYNC] Supabase Auth admin operation exception:', authSyncErr);
      }
    }

    if (!resolvedFullName || resolvedFullName.toLowerCase() === emailPrefix.toLowerCase()) {
      resolvedFullName = emailPrefix || 'Member';
    }
    resolvedFullName = resolvedFullName.slice(0, 100);

    const isSuperAdmin = false;
    const effectiveUserId = String(existingDbUser?.id || supaUserId || getDeterministicUserId(userEmail));
    const baseRoleLabel = isSuperAdmin
      ? 'Super Administrator'
      : existingDbUser?.role
      ? formatRoleLabel(existingDbUser.role)
      : 'Property Owner & Asset Manager';

    const resolvedWorkspaces = await buildWorkspaceMemberships({
      email: userEmail,
      userId: effectiveUserId,
      userRole: baseRoleLabel,
      isSuperAdmin,
    });

    if (!isSuperAdmin && !resolvedWorkspaces.tenantAccess.isPureTenant) {
      await markDelegatedManagerActiveByEmail(userEmail);
    }

    // Ensure Postgres user row exists while strictly preserving existing role/passwordHash
    try {
      const insertRole: any = isSuperAdmin
        ? 'super_admin'
        : resolvedWorkspaces.tenantAccess.isPureTenant
        ? 'tenant_admin'
        : existingDbUser?.role || 'owner';

      if (!existingDbUser) {
        await db
          .insert(users)
          .values({
            id: supaUserId || getDeterministicUserId(userEmail),
            email: userEmail,
            fullName: resolvedFullName,
            role: insertRole,
            passwordHash: 'SUPABASE_AUTH_MANAGED'
          })
          .onConflictDoNothing();
      } else {
        await db
          .update(users)
          .set({ fullName: resolvedFullName, updatedAt: new Date() })
          .where(eq(users.id, existingDbUser.id));
      }
    } catch (dbSyncErr) {
      console.warn('[AUTH_CODE_VERIFY] DB sync notice:', dbSyncErr);
    }

    const response = NextResponse.json({
      success: true,
      user: {
        id: effectiveUserId,
        name: resolvedFullName || userEmail.split('@')[0] || 'Member',
        identifier: userEmail,
        role: resolvedWorkspaces.effectiveRole,
        role_key: resolvedWorkspaces.effectiveRoleKey,
      },
      effective_role_key: resolvedWorkspaces.effectiveRoleKey,
      memberships: resolvedWorkspaces.memberships,
      needs_context_choice: resolvedWorkspaces.needsContextChoice,
      needs_onboarding: false,
      redirect_url: resolvedWorkspaces.redirectUrl,
      tenant_access: resolvedWorkspaces.tenantAccess,
    });

    applyAuthenticatedSessionCookies(response, {
      email: userEmail,
      userRole: resolvedWorkspaces.effectiveRole,
      roleKey: resolvedWorkspaces.effectiveRoleKey,
      isSuperAdmin,
      occupantId: resolvedWorkspaces.tenantAccess.primaryOccupant?.id || null,
    });

    return response;
  } catch (error) {
    console.error('Error in /api/auth/code/verify:', error);
    return NextResponse.json(
      { error: 'Verification failed. Please try again.' },
      { status: 500 }
    );
  }
}
