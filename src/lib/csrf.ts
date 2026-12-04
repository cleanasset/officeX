import { NextResponse } from 'next/server';

/**
 * CSRF and Origin Protection Utility for API routes
 * Protects state-changing endpoints from Cross-Site Request Forgery (CSRF)
 * by verifying standard Sec-Fetch-Site, Origin, and Referer headers against the host.
 */

export function validateCsrf(request: Request): { valid: boolean; error?: string } {
  const method = request.method.toUpperCase();
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    return { valid: true };
  }

  // Modern browsers send Sec-Fetch-Site
  const secFetchSite = request.headers.get('sec-fetch-site');
  if (secFetchSite === 'cross-site') {
    return { valid: false, error: 'Cross-origin request blocked by CSRF policy.' };
  }

  const origin = request.headers.get('origin');
  const referer = request.headers.get('referer');
  const host = (request.headers.get('host') || '').trim().toLowerCase();
  const forwardedHost = (request.headers.get('x-forwarded-host') || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const activeHost = forwardedHost || host;
  const activeHostname = activeHost.split(':')[0];

  const allowedHostnames = new Set([
    'localhost',
    '127.0.0.1',
    'officex.pro',
    'www.officex.pro',
    'office-x-black.vercel.app',
    'office-x-cleanassets-projects.vercel.app',
  ]);

  const envUrls = [
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.APP_URL,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
    process.env.VERCEL_BRANCH_URL ? `https://${process.env.VERCEL_BRANCH_URL}` : undefined,
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : undefined,
  ];
  for (const envUrl of envUrls) {
    if (!envUrl) continue;
    try {
      allowedHostnames.add(new URL(envUrl).hostname.toLowerCase());
    } catch {}
  }

  const isAllowedUrlHost = (urlStr: string): boolean => {
    const parsed = new URL(urlStr);
    const parsedHost = parsed.host.toLowerCase();
    const parsedHostname = parsed.hostname.toLowerCase();

    if (
      allowedHostnames.has(parsedHostname) ||
      parsedHostname.startsWith('localhost') ||
      parsedHostname === '127.0.0.1'
    ) {
      return true;
    }

    // Allow same-origin requests on any deployed domain/preview (e.g. Vercel preview or custom domain)
    if (
      activeHost &&
      (parsedHost === activeHost || parsedHost === host || parsedHostname === activeHostname)
    ) {
      return true;
    }

    return false;
  };

  if (origin) {
    try {
      if (isAllowedUrlHost(origin)) {
        return { valid: true };
      }
      return { valid: false, error: 'Origin does not match allowed host.' };
    } catch {
      return { valid: false, error: 'Malformed Origin header.' };
    }
  }

  if (referer) {
    try {
      if (isAllowedUrlHost(referer)) {
        return { valid: true };
      }
      return { valid: false, error: 'Referer does not match allowed host.' };
    } catch {
      return { valid: false, error: 'Malformed Referer header.' };
    }
  }

  // If neither Origin nor Referer is provided, require non-navigate JSON / explicit same-app header
  const secFetchMode = request.headers.get('sec-fetch-mode');
  if (secFetchMode === 'navigate' || secFetchMode === 'cors' || secFetchMode === 'no-cors') {
    return { valid: false, error: 'Direct browser request without Origin/Referer blocked.' };
  }

  const contentType = request.headers.get('content-type') || '';
  const hasAuthHeader = Boolean(request.headers.get('authorization'));
  const hasRequestedWith = Boolean(request.headers.get('x-requested-with'));

  if (!contentType.includes('application/json') && !hasAuthHeader && !hasRequestedWith) {
    return { valid: false, error: 'Missing Origin and Referer headers on state-changing request.' };
  }

  return { valid: true };
}

export function validateCsrfOrResponse(request: Request): NextResponse | null {
  const res = validateCsrf(request);
  if (!res.valid) {
    return NextResponse.json(
      { error: res.error || "CSRF validation failed" },
      { status: 403 }
    );
  }
  return null;
}
