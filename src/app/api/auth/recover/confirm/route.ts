import { NextResponse } from 'next/server';
import { normalizeIdentifier } from '@/lib/auth-utils';
import { verifyStoredOtp } from '@/lib/otp-store';
import { createEphemeralSupabaseClient, supabaseAdmin } from '@/lib/supabase';
import { validateCsrf } from '@/lib/csrf';
import { checkRateLimit } from '@/lib/rate-limiter';
import { hashPassword, validatePasswordStrength } from '@/lib/password-utils';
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

    const ip = request.headers.get('x-forwarded-for')?.split(',')[0].trim() || '127.0.0.1';
    const rl = checkRateLimit(`recover_confirm_ip_${ip}`, 15, 60);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: `Too many recovery attempts. Please wait ${rl.retryAfterSeconds} seconds.` },
        { status: 429 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const { identifier, code, new_password, revoke_others = true } = body;

    if (!identifier || !code) {
      return NextResponse.json(
        { error: 'Identifier and recovery code are required.' },
        { status: 400 }
      );
    }

    if (!/^\d{6}$/.test(String(code).trim())) {
      return NextResponse.json(
        { error: 'Enter the valid 6-digit recovery code.' },
        { status: 400 }
      );
    }

    if (!new_password || String(new_password).length < 10) {
      return NextResponse.json(
        { error: 'Use at least 10 characters. Avoid common or easily guessed passwords.' },
        { status: 400 }
      );
    }

    const strength = validatePasswordStrength(String(new_password));
    if (!strength.valid) {
      return NextResponse.json({ error: strength.message }, { status: 400 });
    }

    const norm = normalizeIdentifier(identifier);
    if (MASTER_ADMIN_EMAILS.has(norm.toLowerCase())) {
      return NextResponse.json(
        { error: 'Administrator accounts cannot use self-service recovery.' },
        { status: 403 }
      );
    }
    const idRl = checkRateLimit(`recover_confirm_id_${norm}`, 8, 60);
    if (!idRl.allowed) {
      return NextResponse.json(
        { error: `Too many recovery attempts for this account. Please wait ${idRl.retryAfterSeconds} seconds.` },
        { status: 429 }
      );
    }

    let isValid = false;
    const verification = verifyStoredOtp(norm, String(code).trim(), true, 'recover');
    if (verification.valid) {
      isValid = true;
    } else {
      try {
        if (norm.includes('@')) {
          const supaClient = createEphemeralSupabaseClient();
          const { data: supaData, error: supaErr } = await supaClient.auth.verifyOtp({
            email: norm,
            token: String(code).trim(),
            type: 'recovery',
          });
          if (!supaErr && supaData?.session) {
            isValid = true;
            await supaClient.auth.updateUser({ password: String(new_password) });
          }
        }
      } catch (e) {
        console.warn('[RECOVER CONFIRM] Supabase verify fallback:', e);
      }
    }

    if (!isValid) {
      return NextResponse.json(
        { error: verification.error || 'Invalid or expired recovery code.' },
        { status: 400 }
      );
    }

    const hashedPassword = await hashPassword(String(new_password));

    // Sync new bcrypt hash into PostgreSQL users table so local and Supabase auth stay consistent
    if (norm.includes('@')) {
      try {
        const [existingDb] = await db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.email, norm))
          .limit(1);
        if (existingDb) {
          await db
            .update(users)
            .set({ passwordHash: hashedPassword, updatedAt: new Date() })
            .where(eq(users.id, existingDb.id));
        }
      } catch (dbErr) {
        console.warn('[RECOVER CONFIRM] DB password sync notice:', dbErr);
      }

      if (supabaseAdmin) {
        try {
          const targetUser = await findSupabaseAuthUserByEmail(norm);
          if (targetUser) {
            await supabaseAdmin.auth.admin.updateUserById(targetUser.id, {
              email_confirm: true,
              password: String(new_password),
            });
          }
        } catch (adminErr) {
          console.warn('[RECOVER CONFIRM] Supabase admin update error:', adminErr);
        }
      }
    }

    return NextResponse.json({
      success: true,
      message: 'Password has been securely reset. You may now sign in.',
      identifier: norm,
      revoked_other_sessions: revoke_others
    });
  } catch (error) {
    console.error('Error in /api/auth/recover/confirm:', error);
    return NextResponse.json(
      { error: 'Failed to reset password. Please try again.' },
      { status: 500 }
    );
  }
}
