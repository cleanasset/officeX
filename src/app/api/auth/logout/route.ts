import { NextResponse } from 'next/server';
import { validateCsrf } from '@/lib/csrf';

export const revalidate = 0;

const COOKIES_TO_CLEAR = [
  'officex_auth',
  'officex_session_token',
  'officex_session_active',
  'officex_user_role',
  'officex_role_key',
  'officex_role',
  'officex_user_email',
  'officex_user_name',
  'officex_user_mobile',
  'officex_user_phone',
  'officex_subscription',
  'officex_owner_subscribed',
  'officex_active_portal',
  'officex_dashboard',
  'officex_trusted_device',
  'officex_admin',
  'officex_tenant_id',
  'officex_tenant_occupant_id',
  'officex_tenant_name',
  'officex_tenant_email',
  'officex_org_id',
  'officex_client_id',
  'officex_client_account_id',
  'officex_onboarding_completed'
];

export async function POST(request: Request) {
  const csrf = validateCsrf(request);
  if (!csrf.valid) {
    return NextResponse.json({ error: csrf.error || 'CSRF validation failed.' }, { status: 403 });
  }

  const response = NextResponse.json({
    success: true,
    message: 'Successfully signed out of OfficeX.'
  });

  COOKIES_TO_CLEAR.forEach((name) => {
    response.cookies.set(name, '', {
      path: '/',
      expires: new Date(0),
      sameSite: 'lax'
    });
  });

  return response;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const redirectUrl = new URL('/login', url.origin);

  const response = NextResponse.redirect(redirectUrl);

  COOKIES_TO_CLEAR.forEach((name) => {
    response.cookies.set(name, '', {
      path: '/',
      expires: new Date(0),
      sameSite: 'lax'
    });
  });

  return response;
}
