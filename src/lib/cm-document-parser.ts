/**
 * Statutory Compliance Document & Certificate Date Parser
 * Extracts Issue Date, Expiry / Renewal Date, Requirement Title, Domain Category,
 * and Issuing Authority from uploaded PDF / DOCX / text certificates.
 */

export interface ParsedComplianceDocument {
  requirement: string;
  category:
    | "fire_safety"
    | "hvac_lift"
    | "environmental"
    | "structural"
    | "labor_law"
    | "insurance"
    | "statutory";
  authority: string;
  issueDate: string;
  expiryDate: string;
  confidence: "high" | "medium" | "low";
  extractedDatesCount: number;
  hasEmbeddedText: boolean;
  notes: string;
}

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function toIsoYmd(year: number, month: number, day: number): string {
  if (year < 1995 || year > 2099 || month < 1 || month > 12 || day < 1 || day > 31) {
    return "";
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() + 1 !== month ||
    dt.getUTCDate() !== day
  ) {
    return "";
  }
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function normalizeComplianceDate(raw?: string | null): string {
  if (!raw) return "";
  const cleaned = raw
    .trim()
    .replace(/(\d+)(?:st|nd|rd|th)\b/gi, "$1")
    .replace(/,/g, " ")
    .replace(/\s+/g, " ");

  // YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = cleaned.match(/^(\d{4})[\/\-\.](\d{1,2})[\/\-\.](\d{1,2})$/);
  if (isoMatch) {
    return toIsoYmd(
      parseInt(isoMatch[1], 10),
      parseInt(isoMatch[2], 10),
      parseInt(isoMatch[3], 10)
    );
  }

  // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY (Indian commercial standard DMY first)
  const dmyMatch = cleaned.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{2,4})$/);
  if (dmyMatch) {
    let day = parseInt(dmyMatch[1], 10);
    let month = parseInt(dmyMatch[2], 10);
    let year = parseInt(dmyMatch[3], 10);
    if (year < 100) year += 2000;
    if (month > 12 && day <= 12) {
      const tmp = day;
      day = month;
      month = tmp;
    }
    return toIsoYmd(year, month, day);
  }

  // DD MMM YYYY or DD-MMM-YYYY (e.g. 15 Jan 2026)
  const dMonY = cleaned.match(/^(\d{1,2})[\s\-\/]([A-Za-z]{3,9})[\s\-\/](\d{2,4})$/);
  if (dMonY) {
    const day = parseInt(dMonY[1], 10);
    const mon = MONTH_MAP[dMonY[2].toLowerCase()];
    let year = parseInt(dMonY[3], 10);
    if (year < 100) year += 2000;
    if (mon) return toIsoYmd(year, mon, day);
  }

  // MMM DD YYYY (e.g. January 15 2026)
  const monDY = cleaned.match(/^([A-Za-z]{3,9})[\s\-]+(\d{1,2})[\s\-]+(\d{2,4})$/);
  if (monDY) {
    const mon = MONTH_MAP[monDY[1].toLowerCase()];
    const day = parseInt(monDY[2], 10);
    let year = parseInt(monDY[3], 10);
    if (year < 100) year += 2000;
    if (mon) return toIsoYmd(year, mon, day);
  }

  return "";
}

const DATE_TOKEN_REGEX =
  "(?:\\d{4}[\\/\\-\\.]\\d{1,2}[\\/\\-\\.]\\d{1,2}|\\d{1,2}[\\/\\-\\.]\\d{1,2}[\\/\\-\\.]\\d{2,4}|\\d{1,2}(?:st|nd|rd|th)?[\\s\\-\\/]+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)[,\\s\\-\\/]+\\d{2,4}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)[\\s\\-]+\\d{1,2}(?:st|nd|rd|th)?[,\\s\\-]+\\d{2,4})";

function extractFirstLabeledDate(text: string, labelPatterns: string[]): string {
  for (const label of labelPatterns) {
    const re = new RegExp(`(?:${label})[^\\n\\r:]{0,24}[:\\-\\s]*(${DATE_TOKEN_REGEX})`, "i");
    const m = text.match(re);
    if (m && m[1]) {
      const normalized = normalizeComplianceDate(m[1]);
      if (normalized) return normalized;
    }
  }
  return "";
}

function detectDocumentMetadata(
  combinedLower: string,
  fileName?: string
): {
  requirement: string;
  category: ParsedComplianceDocument["category"];
  authority: string;
} {
  if (/fire|noc|form\s*b|hydrant|sprinkler/.test(combinedLower)) {
    return {
      requirement: "Fire Safety NOC Renewal",
      category: "fire_safety",
      authority: "State Fire & Emergency Services",
    };
  }
  if (/lift|elevator|escalator|form\s*a/.test(combinedLower)) {
    return {
      requirement: "Lift / Elevator Operating License",
      category: "hvac_lift",
      authority: "Electrical / Lift Inspectorate",
    };
  }
  if (/pollution|pcb|spcb|consent\s*to\s*operate|cto|cte|stp|emission|dg\s*set/.test(combinedLower)) {
    return {
      requirement: "Pollution Control Consent (CTE / CTO)",
      category: "environmental",
      authority: "State Pollution Control Board",
    };
  }
  if (/ceig|electrical|transformer|ht\s*line|earthing|stability|structural/.test(combinedLower)) {
    return {
      requirement: /stability|structural/.test(combinedLower)
        ? "Structural Stability Certificate"
        : "CEIG Electrical Safety Certificate",
      category: "structural",
      authority: /stability|structural/.test(combinedLower)
        ? "Licensed Structural Engineer"
        : "Chief Electrical Inspector (CEIG)",
    };
  }
  if (/insurance|policy|indemnity|fire\s*policy/.test(combinedLower)) {
    return {
      requirement: "Property & Liability Insurance Policy",
      category: "insurance",
      authority: "Authorized Insurer",
    };
  }
  if (/clra|labour|esi|epf|pf\b|contract\s*labour/.test(combinedLower)) {
    return {
      requirement: "Labour & Contractor Compliance License",
      category: "labor_law",
      authority: "Labour Commissioner / EPFO / ESIC",
    };
  }

  const baseName = (fileName || "")
    .replace(/\.[^.]+$/, "")
    .replace(/[_-]+/g, " ")
    .trim();

  return {
    requirement: baseName || "Statutory Compliance Certificate",
    category: "statutory",
    authority: "Statutory Authority",
  };
}

export function parseComplianceDocumentText(
  rawText: string,
  fileName?: string
): ParsedComplianceDocument {
  const text = (rawText || "").replace(/\r\n/g, "\n");
  const hasEmbeddedText = text.trim().length >= 12;
  const combinedLower = `${fileName || ""} ${text}`.toLowerCase();

  const meta = detectDocumentMetadata(combinedLower, fileName);

  // 1. Range patterns (e.g. "valid from 01/04/2025 to 31/03/2026")
  let issueDate = "";
  let expiryDate = "";

  const rangeRe = new RegExp(
    `(?:valid|validity|period|effective)\\s*(?:from)?\\s*[:\\-\\s]*(${DATE_TOKEN_REGEX})\\s*(?:to|till|upto|up\\s*to|\\-)\\s*(${DATE_TOKEN_REGEX})`,
    "i"
  );
  const rangeMatch = text.match(rangeRe);
  if (rangeMatch) {
    issueDate = normalizeComplianceDate(rangeMatch[1]);
    expiryDate = normalizeComplianceDate(rangeMatch[2]);
  }

  // 2. Specific labeled date patterns
  if (!issueDate) {
    issueDate = extractFirstLabeledDate(text, [
      "date\\s*of\\s*issue",
      "issued\\s*on",
      "issue\\s*date",
      "valid\\s*from",
      "effective\\s*from",
      "w\\.?e\\.?f\\.?",
      "dated",
    ]);
  }

  if (!expiryDate) {
    expiryDate = extractFirstLabeledDate(text, [
      "valid\\s*up\\s*to",
      "valid\\s*upto",
      "valid\\s*until",
      "valid\\s*till",
      "validity\\s*up\\s*to",
      "validity\\s*upto",
      "expiry\\s*date",
      "date\\s*of\\s*expiry",
      "expires\\s*on",
      "valid\\s*through",
      "next\\s*due\\s*date",
      "renewal\\s*date",
      "due\\s*date",
    ]);
  }

  // 3. Fallback across all detected dates in the document
  const globalDateRe = new RegExp(DATE_TOKEN_REGEX, "gi");
  const allMatches = text.match(globalDateRe) || [];
  const normalizedAll = Array.from(
    new Set(allMatches.map((m) => normalizeComplianceDate(m)).filter(Boolean))
  ).sort();

  if (normalizedAll.length >= 2) {
    if (!issueDate) issueDate = normalizedAll[0];
    if (!expiryDate) expiryDate = normalizedAll[normalizedAll.length - 1];
  } else if (normalizedAll.length === 1 && !expiryDate && !issueDate) {
    // Single date in a renewal certificate or filename: check if future -> likely expiry, else issue
    const only = normalizedAll[0];
    const today = new Date().toISOString().split("T")[0];
    if (only > today) expiryDate = only;
    else issueDate = only;
  }

  // Ensure expiryDate >= issueDate when both came from fallback
  if (issueDate && expiryDate && expiryDate < issueDate) {
    const tmp = issueDate;
    issueDate = expiryDate;
    expiryDate = tmp;
  }

  const confidence: ParsedComplianceDocument["confidence"] =
    issueDate && expiryDate
      ? "high"
      : expiryDate || issueDate
        ? "medium"
        : "low";

  const notes = !hasEmbeddedText
    ? "No embedded text found (image or scanned copy). Review the document preview and enter/confirm dates manually."
    : expiryDate && issueDate
      ? "Extracted Issue and Expiry dates from your document. Review the preview and adjust if needed."
      : expiryDate || issueDate
        ? "Extracted partial date details from your document. Please verify the remaining date."
        : "Document preview ready — no explicit date lines matched automatically. Please confirm dates manually.";

  return {
    ...meta,
    issueDate,
    expiryDate,
    confidence,
    extractedDatesCount: normalizedAll.length,
    hasEmbeddedText,
    notes,
  };
}
