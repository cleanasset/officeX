import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import {
  canRoleAccessPath,
  getRoleHomeDashboard,
  isRestrictedDelegatedRole,
  normalizeRoleKey,
} from '@/lib/rent-roll/permissions';

/**
 * OfficeX Next.js 16 Unified Proxy (formerly Middleware)
 * Handles canonical domain routing, legacy redirects, security headers,
 * and server-side route & API authentication at the network edge.
 */

// ─── Public pages (no auth required) ────────────────────────────────────────
const PUBLIC_EXACT_PATHS = new Set([
  '/',
  '/login',
  '/signup',
  '/about',
  '/careers',
  '/contact',
  '/demo',
  '/faq',
  '/pricing',
  '/privacy',
  '/terms',
  '/security',
  '/support',
  '/thank-you',
  '/platform',
  '/invite',
  '/onboarding',
  '/discover',
  '/manage',
  '/resources',
  '/list-space',
  '/fm-marketplace',
  '/calq',
  '/admin/login',
  // Public Marketing & Solution Pillars:
  '/operate',
  '/operate/pricing',
  '/operate/rent-roll',
  '/operate/rent-roll/pricing',
  '/operate/helpdesk',
  '/operate/ppm',
  '/operate/compliance',
  '/operate/visitors',
  '/managed-services',
  '/intelligence',
  '/operations',
  '/visitor-compliance',
  '/visitor-compliance/pricing',
]);

const PUBLIC_PATH_PREFIXES = [
  '/public/',
  '/marketplace',
  '/coworking-space',
  '/managed-office',
  '/virtual-office',
  '/day-pass',
  '/audiences/',
  '/resources/',
  '/vendor/register',
  '/vendor/quote',
  '/operate/pricing',
  '/operate/rent-roll/pricing',
];

// ─── Public API routes ──────────────────────────────────────────────────────
const PUBLIC_API_PREFIXES = [
  '/api/auth/',
  '/api/marketplace/listings',
  '/api/marketplace/detect-location',
  '/api/marketplace/enquiries',
  '/api/marketplace/list-space',
  '/api/geocode',
  '/api/verify-gst',
  '/api/pricing',
  '/api/v1/auth/',
  '/api/session',
  '/api/subscription/coupons/validate',
  '/api/subscription/owner-check',
  '/api/subscription/status',
  '/api/vc/coupon',
  '/api/vc/subscription',
  '/api/portal/',
  '/api/invite/',
  '/api/cron/',
];

function isPublicPath(pathname: string): boolean {
  const clean = pathname.replace(/\/$/, '') || '/';
  if (PUBLIC_EXACT_PATHS.has(clean) || PUBLIC_EXACT_PATHS.has(pathname)) return true;
  for (const prefix of PUBLIC_PATH_PREFIXES) {
    if (pathname.startsWith(prefix) || clean.startsWith(prefix)) return true;
  }
  return false;
}

function isPublicApiPath(pathname: string): boolean {
  for (const prefix of PUBLIC_API_PREFIXES) {
    if (pathname.startsWith(prefix)) return true;
  }
  return false;
}

function isStaticAsset(pathname: string): boolean {
  return (
    pathname.startsWith('/_next/') ||
    pathname.startsWith('/images/') ||
    pathname.startsWith('/templates/') ||
    pathname.startsWith('/favicon') ||
    pathname.endsWith('.ico') ||
    pathname.endsWith('.png') ||
    pathname.endsWith('.jpg') ||
    pathname.endsWith('.jpeg') ||
    pathname.endsWith('.svg') ||
    pathname.endsWith('.webp') ||
    pathname.endsWith('.woff') ||
    pathname.endsWith('.woff2') ||
    pathname.endsWith('.css') ||
    pathname.endsWith('.js') ||
    pathname.endsWith('.map') ||
    pathname === '/robots.txt' ||
    pathname === '/sitemap.xml'
  );
}

function getProxySessionSecret(): string {
  return (
    process.env.AUTH_SESSION_SECRET ||
    process.env.NEXTAUTH_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.DATABASE_URL ||
    'officex-auth-session-dev-secret-v1'
  );
}

function base64UrlToUint8Array(b64u: string): Uint8Array {
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
  const binary = atob(b64 + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function verifySessionCookieInProxy(
  token?: string | null
): Promise<{ email: string; roleKey: string; isSuperAdmin: boolean } | null> {
  if (!token || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  try {
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
      'raw',
      encoder.encode(getProxySessionSecret()),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const sigBytes = base64UrlToUint8Array(sig);
    const sigBuffer = sigBytes.buffer.slice(sigBytes.byteOffset, sigBytes.byteOffset + sigBytes.byteLength) as ArrayBuffer;
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      sigBuffer,
      encoder.encode(encoded)
    );
    if (!valid) return null;

    const payloadBytes = base64UrlToUint8Array(encoded);
    const parsed = JSON.parse(new TextDecoder().decode(payloadBytes));
    if (!parsed?.email || typeof parsed.exp !== 'number') return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;

    return {
      email: String(parsed.email).trim().toLowerCase(),
      roleKey: String(parsed.roleKey || 'owner'),
      isSuperAdmin: Boolean(parsed.isSuperAdmin),
    };
  } catch {
    return null;
  }
}

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const host =
    request.headers.get('x-forwarded-host') ||
    request.headers.get('host') ||
    request.nextUrl.hostname ||
    '';

  // 1. Canonical domain enforcement: Redirect legacy Vercel staging domains to https://www.officex.pro
  if (host.includes('office-x-black.vercel.app') || host.includes('office-x-cleanassets-projects.vercel.app')) {
    const canonicalUrl = new URL(`https://www.officex.pro${pathname}${search}`);
    return NextResponse.redirect(canonicalUrl, 301);
  }

  // 2. Redirect legacy /rent-roll directly to the Rent Roll master page
  if (pathname === '/rent-roll' || pathname.startsWith('/rent-roll/')) {
    return NextResponse.redirect(new URL('/properties/rent-roll', request.url));
  }

  // 3. Always allow static assets & robots/sitemaps
  if (isStaticAsset(pathname)) {
    return NextResponse.next();
  }

  // 4. Always allow public pages and public API routes
  if (isPublicPath(pathname) || isPublicApiPath(pathname)) {
    return NextResponse.next();
  }

  // 5. Read server auth cookies & verify signed session token
  const authCookie = request.cookies.get('officex_auth');
  const sessionCookie = request.cookies.get('officex_session_active');
  const rawSessionToken = request.cookies.get('officex_session_token')?.value;
  const verifiedToken = await verifySessionCookieInProxy(rawSessionToken);
  const isAuth = Boolean(verifiedToken) || authCookie?.value === '1' || sessionCookie?.value === '1';

  const cookieRoleRaw =
    request.cookies.get('officex_role_key')?.value ||
    request.cookies.get('officex_user_role')?.value ||
    '';
  const signedRoleKey = verifiedToken
    ? (verifiedToken.isSuperAdmin ? 'super_admin' : normalizeRoleKey(verifiedToken.roleKey))
    : null;
  const activeRoleKey = signedRoleKey
    ? (isRestrictedDelegatedRole(signedRoleKey) || verifiedToken?.isSuperAdmin
        ? signedRoleKey
        : normalizeRoleKey(cookieRoleRaw || signedRoleKey))
    : normalizeRoleKey(cookieRoleRaw || 'owner');

  // 6. Admin pages: require auth + admin role
  if (pathname.startsWith('/admin') && pathname !== '/admin/login') {
    const roleCookie = request.cookies.get('officex_role');
    const adminCookie = request.cookies.get('officex_admin');
    const isAdmin = verifiedToken
      ? verifiedToken.isSuperAdmin
      : (roleCookie?.value === 'super_admin' || adminCookie?.value === '1');

    if (!isAuth || !isAdmin) {
      const loginUrl = new URL('/admin/login', request.url);
      loginUrl.searchParams.set('redirect', pathname);
      return NextResponse.redirect(loginUrl);
    }
    return NextResponse.next();
  }

  // 7. Admin API routes: require auth + admin role (return 401 JSON)
  if (pathname.startsWith('/api/admin')) {
    const roleCookie = request.cookies.get('officex_role');
    const adminCookie = request.cookies.get('officex_admin');
    const isAdmin = verifiedToken
      ? verifiedToken.isSuperAdmin
      : (roleCookie?.value === 'super_admin' || adminCookie?.value === '1');

    if (!isAuth || !isAdmin) {
      return NextResponse.json(
        { error: 'Unauthorized: Super Admin access required.' },
        { status: 401 }
      );
    }
    return NextResponse.next();
  }

  // 8. Protected API routes: require auth
  if (pathname.startsWith('/api/')) {
    if (!isAuth) {
      return NextResponse.json(
        { error: 'Unauthorized: Please sign in to access this resource.' },
        { status: 401 }
      );
    }
    return NextResponse.next();
  }

  // 9. Protected app pages: require auth, redirect to login
  if (!isAuth) {
    if (pathname.startsWith('/api/cron')) {
      return NextResponse.next();
    }
    const loginUrl = new URL('/login', request.url);
    loginUrl.searchParams.set('redirect', `${pathname}${search}`);
    return NextResponse.redirect(loginUrl);
  }

  // 10. Redirect PM utility meters legacy tab link cleanly before blocking /properties/rent-roll
  if (
    pathname === '/properties/rent-roll' &&
    request.nextUrl.searchParams.get('tab') === 'meter-readings' &&
    activeRoleKey === 'property_manager'
  ) {
    return NextResponse.redirect(new URL('/operate/meters', request.url));
  }

  // 11. Role-based route isolation: prevent delegated / restricted roles from navigating
  // into other roles' dashboards (e.g. Owner Rent Roll, Owner Banking, Super Admin)
  if (pathname !== '/dashboard' && !canRoleAccessPath(activeRoleKey, pathname)) {
    const homeUrl = new URL(getRoleHomeDashboard(activeRoleKey), request.url);
    return NextResponse.redirect(homeUrl);
  }

  return NextResponse.next();
}

export default proxy;

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image (image optimization)
     * - favicon.ico, sitemap.xml, robots.txt
     */
    '/((?!_next/static|_next/image|favicon.ico|sitemap.xml|robots.txt).*)',
  ],
};
