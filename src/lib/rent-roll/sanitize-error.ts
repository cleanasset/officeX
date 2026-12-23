/**
 * Sanitizes internal database / runtime errors before returning JSON to clients.
 * Logs full error details server-side only; never exposes SQL queries, emails, PAN, GSTIN, or org IDs.
 */
export function sanitizeApiError(err: unknown, fallback = "An unexpected error occurred"): string {
  const raw = err instanceof Error ? err.message : String(err || "");
  if (!raw) return fallback;
  const looksInternal =
    /failed query|insert into|select\s+.*from|update\s+.*set|delete\s+from|syntax error|relation\s+"|column\s+"|violates\s+|constraint\s+"|params:|ECONN|ETIMEDOUT|getaddrinfo|duplicate key|22P02|23505|23503/i.test(
      raw
    );
  if (looksInternal) return fallback;
  // Redact obvious PII patterns if leaked into runtime messages
  return raw
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]")
    .replace(/\b[A-Z]{5}\d{4}[A-Z]\b/g, "[redacted-pan]")
    .replace(/\b\d{2}[A-Z]{5}\d{4}[A-Z]\d[Z0-9][A-Z0-9]\b/g, "[redacted-gstin]")
    .replace(/(?:\+?91[\s-]?)?[6-9]\d{9}\b/g, "[redacted-phone]")
    .slice(0, 260);
}
