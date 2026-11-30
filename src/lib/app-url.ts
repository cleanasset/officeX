export const CANONICAL_APP_URL = "https://www.officex.pro";

/**
 * Resolves the canonical public application origin (`https://www.officex.pro`)
 * for all invite links, emails, and portal URLs. Never returns localhost or preview URLs.
 */
export function getCanonicalAppUrl(): string {
  const raw = (process.env.NEXT_PUBLIC_APP_URL || CANONICAL_APP_URL).trim().replace(/\/+$/, "");
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host.endsWith(".vercel.app")
    ) {
      return CANONICAL_APP_URL;
    }
    if (host === "officex.pro") {
      return CANONICAL_APP_URL;
    }
    return parsed.origin;
  } catch {
    return CANONICAL_APP_URL;
  }
}

export function buildCanonicalAppUrl(pathWithLeadingSlash: string): string {
  const base = getCanonicalAppUrl();
  const normalizedPath = pathWithLeadingSlash.startsWith("/")
    ? pathWithLeadingSlash
    : `/${pathWithLeadingSlash}`;
  return `${base}${normalizedPath}`;
}
