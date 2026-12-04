import { NextResponse } from 'next/server';
import { detectIdentifierType, maskIdentifier, normalizeIdentifier } from '@/lib/auth-utils';
import { generateAndStoreOtp } from '@/lib/otp-store';
import { sendOtpEmail } from '@/lib/email-service';
import { supabaseAdmin } from '@/lib/supabase';
import { validateCsrf } from '@/lib/csrf';
import { checkRateLimit, getClientIp } from '@/lib/rate-limiter';
import { MASTER_ADMIN_EMAILS } from '@/lib/auth-server';

export const revalidate = 0;

export async function POST(request: Request) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || 'CSRF validation failed.' }, { status: 403 });
    }

    const ip = getClientIp(request);
    const ipLimit = checkRateLimit(`otp_send_ip_${ip}`, 15, 60);
    if (!ipLimit.allowed) {
      return NextResponse.json(
        { error: `Too many verification requests. Please wait ${ipLimit.retryAfterSeconds} seconds.` },
        { status: 429 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const { identifier } = body;

    if (!identifier) {
      return NextResponse.json(
        { error: 'Identifier is required to send verification code.' },
        { status: 400 }
      );
    }

    const type = detectIdentifierType(identifier);
    if (type === 'invalid') {
      return NextResponse.json(
        { error: 'Please enter a valid work email or mobile number.' },
        { status: 400 }
      );
    }

    const normalized = normalizeIdentifier(identifier);
    if (MASTER_ADMIN_EMAILS.has(normalized.toLowerCase())) {
      return NextResponse.json(
        { error: 'Administrator accounts must sign in using verified password credentials.' },
        { status: 403 }
      );
    }
    const idLimit = checkRateLimit(`otp_send_id_${normalized.toLowerCase()}`, 5, 60);
    if (!idLimit.allowed) {
      return NextResponse.json(
        { error: `Too many requests for this account. Please wait ${idLimit.retryAfterSeconds} seconds.` },
        { status: 429 }
      );
    }
    const masked = maskIdentifier(normalized);

    // If account was registered with Google, they must compulsory sign in with Google
    if (type === 'email' && supabaseAdmin) {
      try {
        const { data: usersData } = await supabaseAdmin.auth.admin.listUsers();
        const match = usersData?.users?.find(
          (u) => u.email?.toLowerCase().trim() === normalized.toLowerCase().trim()
        );
        if (match) {
          const providers = match.app_metadata?.providers || (match.app_metadata?.provider ? [match.app_metadata.provider] : []);
          const identities = match.identities || [];
          const isGoogle = providers.includes('google') || identities.some((id: any) => id.provider === 'google');
          if (isGoogle) {
            return NextResponse.json(
              {
                error: 'This account was registered with Google. You must sign in using Google.',
                compulsory_google: true,
                is_google_account: true
              },
              { status: 400 }
            );
          }
        }
      } catch (err) {
        console.warn('[CODE_SEND] Supabase check notice:', err);
      }
    }

    const { code, error: otpError } = generateAndStoreOtp(normalized, 'login');
    if (otpError) {
      return NextResponse.json({ error: otpError }, { status: 429 });
    }

    if (type === 'email') {
      const emailRes = await sendOtpEmail({
        to: normalized,
        otp: code,
        purpose: 'login',
      });

      if (!emailRes.success) {
        return NextResponse.json(
          { error: emailRes.error || 'Failed to dispatch verification email.' },
          { status: 500 }
        );
      }

      return NextResponse.json({
        success: true,
        message: `Verification code sent to ${masked}.`,
        channel: 'email',
        masked,
        cooldown: 30,
      });
    }

    if (type === 'phone') {
      return NextResponse.json(
        {
          error: 'Mobile phone verification is currently offline. Please sign in using your registered email address or Google.',
          fallback_required: 'email'
        },
        { status: 400 }
      );
    }

    return NextResponse.json(
      { error: 'Unsupported identifier type.' },
      { status: 400 }
    );
  } catch (error) {
    console.error('Error in /api/auth/code/send:', error);
    return NextResponse.json(
      { error: 'Failed to send verification code.' },
      { status: 500 }
    );
  }
}
