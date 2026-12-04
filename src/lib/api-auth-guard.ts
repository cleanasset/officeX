/**
 * Server-Side API Authentication Guard
 * Verifies auth cookies on the server side — cannot be spoofed from client JS.
 * Use this in API routes to enforce authentication before processing requests.
 */
import { NextResponse } from 'next/server';
import { extractVerifiedSession, MASTER_ADMIN_EMAILS } from '@/lib/auth-server';

interface AuthGuardResult {
  authenticated: boolean;
  isAdmin: boolean;
  userEmail: string | null;
  error?: NextResponse;
}

/**
 * Verifies authentication strictly from the HMAC-signed HttpOnly session cookie.
 * Never trusts unsigned cookies (officex_auth, officex_admin, officex_role) or request headers.
 */
export function verifyApiAuth(request: Request): AuthGuardResult {
  const verified = extractVerifiedSession(request);

  if (!verified.authenticated || !verified.signed || !verified.email) {
    return {
      authenticated: false,
      isAdmin: false,
      userEmail: null,
      error: NextResponse.json(
        { error: 'Unauthorized: Please sign in to access this resource.' },
        { status: 401 }
      ),
    };
  }

  const normalizedEmail = verified.email.toLowerCase().trim();
  const isAdmin = Boolean(verified.isSuperAdmin && MASTER_ADMIN_EMAILS.has(normalizedEmail));

  return {
    authenticated: true,
    isAdmin,
    userEmail: normalizedEmail,
  };
}

/**
 * Convenience: require authentication or return 401.
 * Usage: const guard = requireAuth(request); if (guard.error) return guard.error;
 */
export function requireAuth(request: Request): AuthGuardResult {
  return verifyApiAuth(request);
}

/**
 * Convenience: require admin authentication or return 401/403.
 */
export function requireAdmin(request: Request): AuthGuardResult {
  const result = verifyApiAuth(request);
  if (result.error) return result;

  if (!result.isAdmin) {
    return {
      ...result,
      error: NextResponse.json(
        { error: 'Forbidden: Super Admin access required.' },
        { status: 403 }
      ),
    };
  }

  return result;
}

