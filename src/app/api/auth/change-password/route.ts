import { NextResponse } from 'next/server';
import { validateCsrf } from '@/lib/csrf';
import { checkRateLimit } from '@/lib/rate-limiter';
import { db } from '@/db';
import { users } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { createEphemeralSupabaseClient, supabaseAdmin } from '@/lib/supabase';
import {
  hashPassword,
  isSentinelPasswordHash,
  validatePasswordStrength,
  verifyPassword,
} from '@/lib/password-utils';
import {
  extractVerifiedSession,
  findSupabaseAuthUserByEmail,
  MASTER_ADMIN_EMAILS,
  verifyConfiguredMasterAdminPassword,
} from '@/lib/auth-server';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || 'CSRF validation failed.' }, { status: 403 });
    }

    const ip = request.headers.get('x-forwarded-for')?.split(',')[0].trim() || '127.0.0.1';
    const rl = checkRateLimit(`chg_pwd_ip_${ip}`, 10, 60);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: `Too many password update attempts. Please wait ${rl.retryAfterSeconds} seconds.` },
        { status: 429 }
      );
    }

    const session = extractVerifiedSession(request);
    if (!session.authenticated || !session.signed || !session.email) {
      return NextResponse.json(
        { error: 'Authenticated session required. Please sign in again to change your password.' },
        { status: 401 }
      );
    }

    if (MASTER_ADMIN_EMAILS.has(session.email.toLowerCase())) {
      return NextResponse.json(
        { error: 'Super Administrator credentials are managed via server configuration.' },
        { status: 403 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const { currentPassword, newPassword, email: bodyEmail } = body;

    if (bodyEmail && String(bodyEmail).trim().toLowerCase() !== session.email) {
      return NextResponse.json(
        { error: 'Cannot change password for another user account.' },
        { status: 403 }
      );
    }

    const normEmail = session.email;

    if (!currentPassword || typeof currentPassword !== 'string' || currentPassword.trim().length === 0) {
      return NextResponse.json(
        { error: 'Please enter your current password to authorize this update.' },
        { status: 400 }
      );
    }

    if (!newPassword || typeof newPassword !== 'string') {
      return NextResponse.json(
        { error: 'New password is required.' },
        { status: 400 }
      );
    }

    const strength = validatePasswordStrength(newPassword);
    if (!strength.valid) {
      return NextResponse.json(
        { error: strength.message },
        { status: 400 }
      );
    }

    if (currentPassword === newPassword) {
      return NextResponse.json(
        { error: 'New password must be different from your current password.' },
        { status: 400 }
      );
    }

    let currentPasswordVerified = false;
    const isMasterAdminEmail = MASTER_ADMIN_EMAILS.has(normEmail);

    if (verifyConfiguredMasterAdminPassword(normEmail, currentPassword)) {
      currentPasswordVerified = true;
    }

    let dbUser: any = null;
    try {
      const dbUsers = await db
        .select()
        .from(users)
        .where(eq(users.email, normEmail))
        .limit(1);

      if (dbUsers.length > 0) {
        dbUser = dbUsers[0];
        if (!currentPasswordVerified && !isSentinelPasswordHash(dbUser.passwordHash)) {
          const match = await verifyPassword(currentPassword, dbUser.passwordHash);
          if (match) {
            currentPasswordVerified = true;
          }
        }
      }
    } catch (err) {
      console.warn('[CHANGE_PASSWORD] DB lookup notice:', err);
    }

    if (!currentPasswordVerified) {
      try {
        const { data: supaAuth, error: supaErr } = await createEphemeralSupabaseClient().auth.signInWithPassword({
          email: normEmail,
          password: currentPassword,
        });

        if (supaAuth?.user && !supaErr) {
          currentPasswordVerified = true;
        }
      } catch (err) {
        console.warn('[CHANGE_PASSWORD] Supabase verification error:', err);
      }
    }

    if (!currentPasswordVerified) {
      return NextResponse.json(
        { error: 'Incorrect current password. Password was not changed.' },
        { status: 401 }
      );
    }

    const newHash = await hashPassword(newPassword);

    try {
      if (dbUser) {
        await db
          .update(users)
          .set({ passwordHash: newHash, updatedAt: new Date() })
          .where(eq(users.id, dbUser.id));
      } else {
        await db.insert(users).values({
          email: normEmail,
          fullName: normEmail.split('@')[0].slice(0, 100),
          passwordHash: newHash,
          role: isMasterAdminEmail ? 'super_admin' : 'owner',
        });
      }
    } catch (err) {
      console.error('[CHANGE_PASSWORD] Failed to update PostgreSQL user:', err);
    }

    const supaUserMatch = await findSupabaseAuthUserByEmail(normEmail);
    if (supaUserMatch && supabaseAdmin) {
      try {
        await supabaseAdmin.auth.admin.updateUserById(supaUserMatch.id, {
          password: newPassword,
        });
      } catch (err) {
        console.warn('[CHANGE_PASSWORD] Supabase Admin update notice:', err);
      }
    }

    return NextResponse.json({
      success: true,
      message: 'Password successfully updated and encrypted with bcrypt.',
    });
  } catch (err: any) {
    console.error('[CHANGE_PASSWORD] Unexpected error:', err);
    return NextResponse.json(
      { error: 'Failed to update password. Please try again.' },
      { status: 500 }
    );
  }
}
