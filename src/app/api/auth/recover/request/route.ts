import { NextResponse } from 'next/server';
import { detectIdentifierType, maskIdentifier, normalizeIdentifier } from '@/lib/auth-utils';
import { generateAndStoreOtp } from '@/lib/otp-store';
import { sendOtpEmail } from '@/lib/email-service';
import { createEphemeralSupabaseClient } from '@/lib/supabase';
import { validateCsrf } from '@/lib/csrf';
import { checkRateLimit, getClientIp } from '@/lib/rate-limiter';
import { db } from '@/db';
import { users } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { findSupabaseAuthUserByEmail, MASTER_ADMIN_EMAILS } from '@/lib/auth-server';

export const revalidate = 0;

export async function POST(request: Request) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || 'CSRF validation failed.' }, { status: 403 });
    }

    const ip = getClientIp(request);
    const rl = checkRateLimit(`recover_req_ip_${ip}`, 15, 60);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: `Too many recovery requests. Please wait ${rl.retryAfterSeconds} seconds.` },
        { status: 429 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const { identifier } = body;

    if (!identifier) {
      return NextResponse.json(
        { error: 'Please enter your registered email address.' },
        { status: 400 }
      );
    }

    const type = detectIdentifierType(identifier);
    if (type !== 'email') {
      return NextResponse.json(
        { error: 'Please enter a valid registered email address. Phone recovery is unavailable.' },
        { status: 400 }
      );
    }

    const normalized = normalizeIdentifier(identifier);
    const masked = maskIdentifier(normalized);

    if (MASTER_ADMIN_EMAILS.has(normalized.toLowerCase())) {
      return NextResponse.json({
        success: true,
        message: 'If this email is eligible for self-service recovery, verification instructions have been sent.',
      });
    }

    let userExists = false;
    try {
      const [dbUser] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, normalized))
        .limit(1);
      if (dbUser) userExists = true;
    } catch {}

    if (!userExists) {
      const existingUser = await findSupabaseAuthUserByEmail(normalized);
      if (existingUser) {
        userExists = true;
      }
    }

    // Never confirm email ownership or expose account existence before OTP verification
    if (userExists) {
      const { code: otp, error: otpError } = generateAndStoreOtp(normalized, 'recover');
      if (otpError) {
        return NextResponse.json({ error: otpError }, { status: 429 });
      }

      try {
        await createEphemeralSupabaseClient().auth.resetPasswordForEmail(normalized, {
          redirectTo: `${process.env.NEXT_PUBLIC_APP_URL || 'https://www.officex.pro'}/login?reset=true`,
        });
      } catch (e) {
        console.warn('[RECOVER] Supabase reset exception:', e);
      }

      const emailRes = await sendOtpEmail({
        to: normalized,
        otp,
        purpose: 'recovery',
      });
      if (!emailRes.success) {
        console.warn(`[RECOVER] Email dispatch notice for ${masked}: ${emailRes.error}`);
      }
    }

    return NextResponse.json({
      success: true,
      message: `If an account exists for ${masked}, a 6-digit recovery code has been dispatched.`,
      masked
    });
  } catch (error) {
    console.error('Error in /api/auth/recover/request:', error);
    return NextResponse.json(
      { error: 'Failed to process recovery request.' },
      { status: 500 }
    );
  }
}
