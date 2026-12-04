import { NextResponse } from 'next/server';
import { normalizeIdentifier } from '@/lib/auth-utils';
import { verifyStoredOtp } from '@/lib/otp-store';
import { createEphemeralSupabaseClient } from '@/lib/supabase';
import { validateCsrf } from '@/lib/csrf';
import { checkRateLimit } from '@/lib/rate-limiter';
import { MASTER_ADMIN_EMAILS } from '@/lib/auth-server';

export const revalidate = 0;

export async function POST(request: Request) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || 'CSRF validation failed.' }, { status: 403 });
    }

    const ip = request.headers.get('x-forwarded-for')?.split(',')[0].trim() || '127.0.0.1';
    const rl = checkRateLimit(`recover_verify_ip_${ip}`, 15, 60);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: `Too many verification attempts. Please wait ${rl.retryAfterSeconds} seconds.` },
        { status: 429 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const { identifier, code } = body;

    if (!identifier || !code) {
      return NextResponse.json(
        { error: 'Identifier and 6-digit verification code are required.' },
        { status: 400 }
      );
    }

    const cleanCode = String(code).trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      return NextResponse.json(
        { error: 'Enter the complete 6-digit verification code.' },
        { status: 400 }
      );
    }

    const norm = normalizeIdentifier(identifier);
    if (MASTER_ADMIN_EMAILS.has(norm.toLowerCase())) {
      return NextResponse.json(
        { error: 'Administrator accounts cannot use self-service recovery.' },
        { status: 403 }
      );
    }
    const idRl = checkRateLimit(`recover_verify_id_${norm}`, 8, 60);
    if (!idRl.allowed) {
      return NextResponse.json(
        { error: `Too many recovery attempts for this account. Please wait ${idRl.retryAfterSeconds} seconds.` },
        { status: 429 }
      );
    }

    try {
      if (norm.includes('@')) {
        const { data: supaData, error: supaErr } = await createEphemeralSupabaseClient().auth.verifyOtp({
          email: norm,
          token: cleanCode,
          type: 'recovery',
        });
        if (!supaErr && supaData?.session) {
          return NextResponse.json({
            success: true,
            message: 'Code verified successfully via Supabase.',
            verified: true,
            provider: 'supabase',
          });
        }
      }
    } catch (e) {
      console.warn('[RECOVER VERIFY] Supabase verifyOtp fallback:', e);
    }

    const localVerification = verifyStoredOtp(norm, cleanCode, false, 'recover');
    if (localVerification.valid) {
      return NextResponse.json({
        success: true,
        message: 'Code verified successfully.',
        verified: true,
        provider: 'local',
      });
    }

    return NextResponse.json(
      { error: localVerification.error || 'Invalid or expired recovery code. Please check your email or request a new code.' },
      { status: 400 }
    );
  } catch (error) {
    console.error('Error in /api/auth/recover/verify:', error);
    return NextResponse.json(
      { error: 'Failed to verify recovery code.' },
      { status: 500 }
    );
  }
}
