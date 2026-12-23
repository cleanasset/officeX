import { NextResponse } from 'next/server';
import { validateCsrf } from '@/lib/csrf';
import { checkRateLimit, getClientIp } from '@/lib/rate-limiter';
import { normalizeIdentifier } from '@/lib/auth-utils';
import { applyAuthenticatedSessionCookies, MASTER_ADMIN_EMAILS } from '@/lib/auth-server';
import { verifyAdminOtp } from '@/lib/admin-otp-store';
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

    const ip = getClientIp(request);
    const rl = checkRateLimit(`admin_otp_ver_ip_${ip}`, 12, 60);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: `Too many verification attempts. Please wait ${rl.retryAfterSeconds} seconds.` },
        { status: 429 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const rawEmail = String(body?.email || '').trim().toLowerCase();
    const cleanCode = String(body?.code || '').trim();
    const norm = normalizeIdentifier(rawEmail);

    if (!norm || !norm.includes('@') || !/^\d{6}$/.test(cleanCode)) {
      return NextResponse.json(
        { error: 'Enter a valid email and 6-digit verification code.' },
        { status: 400 }
      );
    }

    if (!MASTER_ADMIN_EMAILS.has(norm)) {
      return NextResponse.json(
        { error: 'Your admin credentials or verification code are incorrect.' },
        { status: 401 }
      );
    }

    const result = await verifyAdminOtp(norm, cleanCode);
    if (!result.valid) {
      return NextResponse.json(
        { error: result.error || 'Invalid or expired verification code.' },
        { status: 401 }
      );
    }

    let userName = norm === 'admin@gmail.com' ? 'OfficeX Super Administrator' : 'Medistn Tech (Master Admin)';
    let userId = getDeterministicUserId(norm);
    try {
      const [existing] = await db.select().from(users).where(eq(users.email, norm)).limit(1);
      if (existing) {
        userId = existing.id;
        userName = existing.fullName || userName;
      }
    } catch {}

    const response = NextResponse.json({
      success: true,
      user: {
        id: userId,
        fullName: userName,
        name: userName,
        identifier: norm,
        role: 'Super Administrator',
        role_key: 'super_admin',
        isAdmin: true,
      },
    });

    applyAuthenticatedSessionCookies(response, {
      email: norm,
      userRole: 'Super Administrator',
      roleKey: 'super_admin',
      isSuperAdmin: true,
      occupantId: null,
    });

    return response;
  } catch (err) {
    console.error('Error in /api/auth/admin-otp/verify:', err);
    return NextResponse.json({ error: 'Verification failed. Please try again.' }, { status: 500 });
  }
}
