import { NextResponse } from 'next/server';
import { validateCsrf } from '@/lib/csrf';
import { extractVerifiedSession, findSupabaseAuthUserByEmail, MASTER_ADMIN_EMAILS } from '@/lib/auth-server';
import { hashPassword, validatePasswordStrength } from '@/lib/password-utils';
import { supabaseAdmin } from '@/lib/supabase';
import { db } from '@/db';
import { users } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { getDeterministicUserId } from '@/lib/rent-roll/ensure-org';

export const revalidate = 0;

export async function POST(request: Request) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || 'CSRF validation failed.' }, { status: 403 });
    }

    const session = extractVerifiedSession(request);
    if (!session.authenticated || !session.isSuperAdmin || !session.email || !MASTER_ADMIN_EMAILS.has(session.email)) {
      return NextResponse.json({ error: 'Unauthorized: Super Admin access required.' }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const newPassword = String(body?.new_password || '');
    const confirmPassword = String(body?.confirm_password || '');

    if (newPassword.length < 10) {
      return NextResponse.json(
        { error: 'New password must be at least 10 characters long.' },
        { status: 400 }
      );
    }

    if (newPassword !== confirmPassword) {
      return NextResponse.json(
        { error: 'New password and confirmation do not match.' },
        { status: 400 }
      );
    }

    const strength = validatePasswordStrength(newPassword);
    if (!strength.valid) {
      return NextResponse.json({ error: strength.message }, { status: 400 });
    }

    const hashed = await hashPassword(newPassword);
    const adminEmail = session.email;

    const [existing] = await db.select().from(users).where(eq(users.email, adminEmail)).limit(1);
    if (existing) {
      await db
        .update(users)
        .set({ passwordHash: hashed, role: 'super_admin', updatedAt: new Date() })
        .where(eq(users.id, existing.id));
    } else {
      await db.insert(users).values({
        id: getDeterministicUserId(adminEmail),
        email: adminEmail,
        fullName: adminEmail === 'admin@gmail.com' ? 'OfficeX Super Administrator' : 'Medistn Tech (Master Admin)',
        passwordHash: hashed,
        role: 'super_admin',
      });
    }

    if (supabaseAdmin) {
      try {
        const supaUser = await findSupabaseAuthUserByEmail(adminEmail);
        if (supaUser) {
          await supabaseAdmin.auth.admin.updateUserById(supaUser.id, {
            password: newPassword,
            email_confirm: true,
          });
        }
      } catch (err) {
        console.warn('[ADMIN_PASSWORD] Supabase sync notice:', err);
      }
    }

    return NextResponse.json({
      success: true,
      message: 'Super Admin password updated successfully.',
    });
  } catch (err) {
    console.error('Error in /api/admin/security/password:', err);
    return NextResponse.json({ error: 'Failed to update admin password.' }, { status: 500 });
  }
}
