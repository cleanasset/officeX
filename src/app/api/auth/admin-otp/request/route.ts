import { NextResponse } from 'next/server';
import { validateCsrf } from '@/lib/csrf';
import { checkRateLimit, getClientIp } from '@/lib/rate-limiter';
import { maskIdentifier, normalizeIdentifier } from '@/lib/auth-utils';
import { MASTER_ADMIN_EMAILS } from '@/lib/auth-server';
import { generateAdminOtp } from '@/lib/admin-otp-store';
import { sendOtpEmail } from '@/lib/email-service';

export const revalidate = 0;

export async function POST(request: Request) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || 'CSRF validation failed.' }, { status: 403 });
    }

    const ip = getClientIp(request);
    const rl = checkRateLimit(`admin_otp_req_ip_${ip}`, 10, 60);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: `Too many verification requests. Please wait ${rl.retryAfterSeconds} seconds.` },
        { status: 429 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const rawEmail = String(body?.email || '').trim().toLowerCase();
    const norm = normalizeIdentifier(rawEmail);

    if (!norm || !norm.includes('@')) {
      return NextResponse.json(
        { error: 'Please enter a valid admin email address.' },
        { status: 400 }
      );
    }

    const masked = maskIdentifier(norm);

    // Strictly block non-admin emails upfront without dispatching any code
    if (!MASTER_ADMIN_EMAILS.has(norm)) {
      return NextResponse.json(
        { error: 'This email is not authorized for Super Admin access.' },
        { status: 403 }
      );
    }

    const { code, error: otpErr } = await generateAdminOtp(norm);
    if (otpErr) {
      return NextResponse.json({ error: otpErr }, { status: 429 });
    }

    const mailRes = await sendOtpEmail({
      to: norm,
      otp: code,
      name: 'Super Administrator',
      purpose: 'login',
    });

    if (!mailRes.success) {
      console.warn(`[ADMIN_OTP] Email dispatch notice for ${masked}: ${mailRes.error}`);
    }

    return NextResponse.json({
      success: true,
      masked,
      message: `A 6-digit verification code has been sent to ${masked}.`,
    });
  } catch (err) {
    console.error('Error in /api/auth/admin-otp/request:', err);
    return NextResponse.json({ error: 'Unable to dispatch verification code.' }, { status: 500 });
  }
}
