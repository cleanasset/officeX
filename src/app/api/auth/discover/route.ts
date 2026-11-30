import { NextResponse } from 'next/server';
import {
  detectIdentifierType,
  normalizeIdentifier,
  maskIdentifier,
  ENTERPRISE_SSO_CONFIG
} from '@/lib/auth-utils';
import { checkRateLimit } from '@/lib/rate-limiter';
import { validateCsrf } from '@/lib/csrf';
import { db } from '@/db';
import { users } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { findSupabaseAuthUserByEmail, isSentinelPasswordHash } from '@/lib/auth-server';

export const revalidate = 0;

export async function POST(request: Request) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || 'CSRF validation failed.' }, { status: 403 });
    }

    const ip = request.headers.get('x-forwarded-for')?.split(',')[0].trim() || '127.0.0.1';

    const rateLimit = checkRateLimit(`discover_ip_${ip}`, 25, 60);
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: `Too many sign-in attempts. Please wait ${rateLimit.retryAfterSeconds} seconds before trying again.` },
        { status: 429 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const rawIdentifier = body.identifier;

    if (!rawIdentifier || typeof rawIdentifier !== 'string') {
      return NextResponse.json(
        { error: 'Please enter a valid work or personal email address.' },
        { status: 400 }
      );
    }

    const type = detectIdentifierType(rawIdentifier);
    if (type === 'invalid') {
      return NextResponse.json(
        { error: 'Please enter a valid work or personal email address.' },
        { status: 400 }
      );
    }

    const normalized = normalizeIdentifier(rawIdentifier);
    const masked = maskIdentifier(normalized);

    const idLimit = checkRateLimit(`discover_id_${normalized}`, 10, 60);
    if (!idLimit.allowed) {
      return NextResponse.json(
        { error: `Too many attempts for this account. Please wait ${idLimit.retryAfterSeconds} seconds.` },
        { status: 429 }
      );
    }

    if (type === 'email') {
      const cleanEmail = normalized.toLowerCase().trim();
      const domain = cleanEmail.split('@')[1]?.toLowerCase() || '';
      const ssoConfig = ENTERPRISE_SSO_CONFIG[domain];

      if (ssoConfig) {
        return NextResponse.json({
          success: true,
          type: 'email',
          next: 'sso',
          domain,
          org_name: ssoConfig.orgName,
          sso_provider: ssoConfig.provider,
          sso_url: ssoConfig.ssoUrl,
          masked,
          message: `Single Sign-On (SSO) required for @${domain}`
        });
      }

      let userFound = false;
      let userName = '';
      let isGoogleUser = false;
      let hasPassword = false;
      let isUnactivatedInvite = false;

      try {
        const dbUsers = await db
          .select({ id: users.id, email: users.email, fullName: users.fullName, passwordHash: users.passwordHash })
          .from(users)
          .where(eq(users.email, cleanEmail))
          .limit(1);

        if (dbUsers.length > 0) {
          userFound = true;
          userName = dbUsers[0].fullName || '';
          if (!isSentinelPasswordHash(dbUsers[0].passwordHash)) {
            hasPassword = true;
          } else if (dbUsers[0].passwordHash === 'INVITED_DELEGATION') {
            isUnactivatedInvite = true;
          } else if (dbUsers[0].passwordHash === 'GOOGLE_OAUTH_MANAGED') {
            isGoogleUser = true;
          }
        }
      } catch (dbErr) {
        console.warn('[AUTH_DISCOVER] DB check notice:', dbErr);
      }

      const match = await findSupabaseAuthUserByEmail(cleanEmail);
      if (match) {
        userFound = true;
        if (!userName) userName = match.user_metadata?.full_name || match.user_metadata?.name || '';

        const providers = match.app_metadata?.providers || (match.app_metadata?.provider ? [match.app_metadata.provider] : []);
        const identities = match.identities || [];
        if (providers.includes('google') || identities.some((id: any) => id.provider === 'google')) {
          isGoogleUser = true;
        }
        if (providers.includes('email') || identities.some((id: any) => id.provider === 'email')) {
          hasPassword = true;
          isUnactivatedInvite = false;
        }
      }

      if (!userFound) {
        return NextResponse.json(
          {
            error: 'No account found with this email. You must have a registered email ID to log in. Please sign up first.',
            user_exists: false,
            not_registered: true
          },
          { status: 404 }
        );
      }

      if (isGoogleUser && !hasPassword) {
        return NextResponse.json({
          success: true,
          type: 'email',
          next: 'google',
          provider: 'google',
          is_google_only: true,
          compulsory_google: true,
          masked,
          user_name: userName,
          has_password: false,
          message: 'This account was registered with Google. You must sign in using Google.'
        });
      }

      // Unactivated invited accounts without a password use one-time email OTP rather than forcing a nonexistent password
      const nextStep = hasPassword ? 'password' : 'code';

      return NextResponse.json({
        success: true,
        type: 'email',
        next: nextStep,
        channel: 'email',
        masked,
        user_name: userName,
        has_password: hasPassword,
        is_google_user: isGoogleUser,
        is_unactivated_invite: isUnactivatedInvite,
        mfa_required: false,
        allow_code_fallback: true
      });
    }

    return NextResponse.json(
      {
        error: 'Mobile phone OTP is currently unavailable. Please sign in using your registered email address or Google.',
      },
      { status: 400 }
    );
  } catch (error) {
    console.error('Error in /api/auth/discover:', error);
    return NextResponse.json(
      { error: 'An unexpected error occurred. Please try again.' },
      { status: 500 }
    );
  }
}
