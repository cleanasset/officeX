import { NextResponse } from 'next/server';
import { normalizeIdentifier } from '@/lib/auth-utils';
import { createEphemeralSupabaseClient } from '@/lib/supabase';
import { validateCsrf } from '@/lib/csrf';
import { checkRateLimit } from '@/lib/rate-limiter';
import { db } from '@/db';
import { users } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { getDeterministicUserId } from '@/lib/rent-roll/ensure-org';
import { markDelegatedManagerActiveByEmail } from '@/lib/rent-roll/delegation-access';
import { hashPassword, isBcryptHash, isSentinelPasswordHash, verifyPassword } from '@/lib/password-utils';
import {
  applyAuthenticatedSessionCookies,
  buildWorkspaceMemberships,
  findSupabaseAuthUserByEmail,
  formatRoleLabel,
  MASTER_ADMIN_EMAILS,
  verifyConfiguredMasterAdminPassword,
} from '@/lib/auth-server';

export const revalidate = 0;

export async function POST(request: Request) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || 'CSRF validation failed.' }, { status: 403 });
    }

    const ip = request.headers.get('x-forwarded-for')?.split(',')[0].trim() || '127.0.0.1';
    const ipLimit = checkRateLimit(`pwd_ip_${ip}`, 20, 60);
    if (!ipLimit.allowed) {
      return NextResponse.json(
        { error: `Too many sign-in attempts. Please wait ${ipLimit.retryAfterSeconds} seconds.` },
        { status: 429 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const { identifier, password } = body;

    if (!password) {
      return NextResponse.json(
        { error: 'Enter your password to continue.' },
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

    if (!norm.includes('@')) {
      return NextResponse.json(
        { error: 'Mobile sign-in uses one-time verification codes. Please choose "Sign in with one-time code".' },
        { status: 400 }
      );
    }

    const idLimit = checkRateLimit(`pwd_id_${norm}`, 8, 60);
    if (!idLimit.allowed) {
      return NextResponse.json(
        { error: `Too many password attempts for this account. Please wait ${idLimit.retryAfterSeconds} seconds.` },
        { status: 429 }
      );
    }

    let supaUser: any = null;
    let userName = norm.split('@')[0] || 'Member';
    let userRole = 'Property Owner & Asset Manager';
    let userId = getDeterministicUserId(norm);

    const isAdminEmail = MASTER_ADMIN_EMAILS.has(norm);
    const isEnvMasterAdminLogin = verifyConfiguredMasterAdminPassword(norm, password);

    if (isEnvMasterAdminLogin) {
      userRole = 'Super Administrator';
      userName = norm === 'admin@gmail.com' ? 'OfficeX Super Administrator' : 'Medistn Tech (Master Admin)';

      try {
        const dbUsers = await db
          .select()
          .from(users)
          .where(eq(users.email, norm))
          .limit(1);

        if (dbUsers.length === 0) {
          const hashedPassword = await hashPassword(password);
          await db.insert(users).values({
            id: userId,
            email: norm,
            fullName: userName,
            passwordHash: hashedPassword,
            role: 'super_admin'
          });
        } else {
          userId = dbUsers[0].id;
          if (!isBcryptHash(dbUsers[0].passwordHash)) {
            const hashedPassword = await hashPassword(password);
            await db
              .update(users)
              .set({ passwordHash: hashedPassword, updatedAt: new Date() })
              .where(eq(users.id, dbUsers[0].id));
          }
        }
      } catch (err) {
        console.warn('Admin user sync notice:', err);
      }
    } else {
      // 1. Authenticate with Supabase Auth
      try {
        const { data: supaAuth } = await createEphemeralSupabaseClient().auth.signInWithPassword({
          email: norm,
          password
        });

        if (supaAuth?.user) {
          supaUser = supaAuth.user;
          userId = supaUser.id;
          userRole = supaUser.user_metadata?.role || userRole;
          userName = supaUser.user_metadata?.full_name || supaUser.user_metadata?.name || userName;

          try {
            const dbUsers = await db
              .select({ fullName: users.fullName, role: users.role })
              .from(users)
              .where(eq(users.email, norm))
              .limit(1);
            if (dbUsers.length > 0) {
              if (dbUsers[0].role === 'super_admin' && isAdminEmail) {
                userRole = 'Super Administrator';
              } else if (dbUsers[0].role === 'tenant_admin') {
                userRole = 'Tenant Occupant';
              } else if (dbUsers[0].role === 'property_manager') {
                userRole = 'Property Manager';
              }
              if (dbUsers[0].fullName) {
                const dbName = dbUsers[0].fullName.trim();
                if (dbName && (userName.toLowerCase() === norm.split('@')[0].toLowerCase() || (dbName.toLowerCase() !== norm.split('@')[0].toLowerCase() && /[a-zA-Z]/.test(dbName)))) {
                  userName = dbName;
                }
              }
            }
          } catch {}
        }
      } catch {}

      // 2. Authenticate against PostgreSQL bcrypt passwordHash if Supabase direct signIn did not succeed
      if (!supaUser) {
        const dbUsers = await db
          .select()
          .from(users)
          .where(eq(users.email, norm))
          .limit(1);

        if (dbUsers.length > 0) {
          const dbUser = dbUsers[0];

          if (dbUser.passwordHash === 'INVITED_DELEGATION') {
            return NextResponse.json(
              {
                error: 'No password has been created for this invited account yet. Please use your invitation link to set a password or sign in with a one-time email code.',
                requires_invite_activation: true,
              },
              { status: 401 }
            );
          }

          if (dbUser.passwordHash === 'GOOGLE_OAUTH_MANAGED') {
            return NextResponse.json(
              {
                error: 'This account was registered with Google. Please sign in using Google.',
                is_google_account: true,
                compulsory_google: true,
                provider: 'google',
              },
              { status: 400 }
            );
          }

          if (dbUser.passwordHash === 'SUPABASE_AUTH_MANAGED' || isSentinelPasswordHash(dbUser.passwordHash)) {
            return NextResponse.json(
              { error: 'Incorrect password. If you cannot remember your password, please click "Email me a one-time sign-in code instead" or "Forgot password".' },
              { status: 401 }
            );
          }

          const isMatch = await verifyPassword(password, dbUser.passwordHash);
          if (!isMatch) {
            return NextResponse.json(
              { error: 'Incorrect password. Please verify your credentials or click "Forgot password" to reset.' },
              { status: 401 }
            );
          }

          userId = dbUser.id;
          userName = dbUser.fullName || userName;
          userRole =
            dbUser.role === 'super_admin' && isAdminEmail
              ? 'Super Administrator'
              : formatRoleLabel(dbUser.role);
        } else {
          const match = await findSupabaseAuthUserByEmail(norm);
          if (match) {
            const providers = match.app_metadata?.providers || (match.app_metadata?.provider ? [match.app_metadata.provider] : []);
            const identities = match.identities || [];
            const isGoogleAccount = providers.includes('google') || identities.some((id: any) => id.provider === 'google');

            if (isGoogleAccount) {
              return NextResponse.json(
                {
                  error: 'This account was registered with Google. You must sign in using Google.',
                  is_google_account: true,
                  compulsory_google: true,
                  provider: 'google'
                },
                { status: 400 }
              );
            }

            return NextResponse.json(
              {
                error: 'Incorrect password. Please verify your credentials or click "Forgot password" to reset.',
                is_google_account: false
              },
              { status: 401 }
            );
          }

          return NextResponse.json(
            { error: 'No account found with this email. Please sign up to create an account.' },
            { status: 404 }
          );
        }
      }
    }

    const isSuperAdmin =
      isAdminEmail && (userRole === 'Super Administrator' || userRole === 'super_admin');
    const effectiveUserId = String(supaUser?.id || userId);

    const resolvedWorkspaces = await buildWorkspaceMemberships({
      email: norm,
      userId: effectiveUserId,
      userRole,
      isSuperAdmin,
    });

    if (!isSuperAdmin && !resolvedWorkspaces.tenantAccess.isPureTenant) {
      await markDelegatedManagerActiveByEmail(norm);
    }

    const response = NextResponse.json({
      success: true,
      user: {
        id: effectiveUserId,
        name: userName,
        identifier: norm,
        role: resolvedWorkspaces.effectiveRole,
        role_key: resolvedWorkspaces.effectiveRoleKey,
        isAdmin: isSuperAdmin,
      },
      effective_role_key: resolvedWorkspaces.effectiveRoleKey,
      memberships: resolvedWorkspaces.memberships,
      needs_context_choice: resolvedWorkspaces.needsContextChoice,
      redirect_url: resolvedWorkspaces.redirectUrl,
      tenant_access: resolvedWorkspaces.tenantAccess,
    });

    applyAuthenticatedSessionCookies(response, {
      email: norm,
      userRole: resolvedWorkspaces.effectiveRole,
      roleKey: resolvedWorkspaces.effectiveRoleKey,
      isSuperAdmin,
      occupantId: resolvedWorkspaces.tenantAccess.primaryOccupant?.id || null,
    });

    return response;
  } catch (error: any) {
    console.error('Error in /api/auth/password:', error);
    return NextResponse.json(
      { error: 'Authentication failed. Please try again.' },
      { status: 500 }
    );
  }
}
