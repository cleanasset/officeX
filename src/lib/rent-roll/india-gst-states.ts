/**
 * Official Indian GST State & Union Territory Codes (28 States + 8 Union Territories = 36).
 * Source: CBIC / GSTN official 2-digit State Code master (01–38 + 97 Other Territory).
 */
export interface IndiaGstState {
  code: string;
  name: string;
  type: "state" | "ut" | "other";
  aliases: string[];
}

export const INDIA_GST_STATES: readonly IndiaGstState[] = [
  // 28 States
  { code: "37", name: "Andhra Pradesh", type: "state", aliases: ["AP", "ANDHRA"] },
  { code: "12", name: "Arunachal Pradesh", type: "state", aliases: ["AR", "ARUNACHAL"] },
  { code: "18", name: "Assam", type: "state", aliases: ["AS"] },
  { code: "10", name: "Bihar", type: "state", aliases: ["BR"] },
  { code: "22", name: "Chhattisgarh", type: "state", aliases: ["CG", "CT", "CHATTISGARH"] },
  { code: "30", name: "Goa", type: "state", aliases: ["GA"] },
  { code: "24", name: "Gujarat", type: "state", aliases: ["GJ"] },
  { code: "06", name: "Haryana", type: "state", aliases: ["HR"] },
  { code: "02", name: "Himachal Pradesh", type: "state", aliases: ["HP", "HIMACHAL"] },
  { code: "20", name: "Jharkhand", type: "state", aliases: ["JH"] },
  { code: "29", name: "Karnataka", type: "state", aliases: ["KA"] },
  { code: "32", name: "Kerala", type: "state", aliases: ["KL"] },
  { code: "23", name: "Madhya Pradesh", type: "state", aliases: ["MP"] },
  { code: "27", name: "Maharashtra", type: "state", aliases: ["MH"] },
  { code: "14", name: "Manipur", type: "state", aliases: ["MN"] },
  { code: "17", name: "Meghalaya", type: "state", aliases: ["ML"] },
  { code: "15", name: "Mizoram", type: "state", aliases: ["MZ"] },
  { code: "13", name: "Nagaland", type: "state", aliases: ["NL"] },
  { code: "21", name: "Odisha", type: "state", aliases: ["OD", "OR", "ORISSA"] },
  { code: "03", name: "Punjab", type: "state", aliases: ["PB"] },
  { code: "08", name: "Rajasthan", type: "state", aliases: ["RJ"] },
  { code: "11", name: "Sikkim", type: "state", aliases: ["SK"] },
  { code: "33", name: "Tamil Nadu", type: "state", aliases: ["TN", "TAMILNADU"] },
  { code: "36", name: "Telangana", type: "state", aliases: ["TS", "TG"] },
  { code: "16", name: "Tripura", type: "state", aliases: ["TR"] },
  { code: "09", name: "Uttar Pradesh", type: "state", aliases: ["UP"] },
  { code: "05", name: "Uttarakhand", type: "state", aliases: ["UK", "UA", "UTTARANCHAL"] },
  { code: "19", name: "West Bengal", type: "state", aliases: ["WB", "BENGAL"] },

  // 8 Union Territories
  { code: "35", name: "Andaman and Nicobar Islands", type: "ut", aliases: ["AN", "ANDAMAN", "ANDAMAN & NICOBAR", "ANDAMAN AND NICOBAR"] },
  { code: "04", name: "Chandigarh", type: "ut", aliases: ["CH"] },
  {
    code: "26",
    name: "Dadra and Nagar Haveli and Daman and Diu",
    type: "ut",
    aliases: ["DN", "DD", "DNH", "DNHDD", "DAMAN", "DIU", "DAMAN AND DIU", "DAMAN & DIU", "DADRA AND NAGAR HAVELI", "DADRA & NAGAR HAVELI"],
  },
  { code: "07", name: "Delhi", type: "ut", aliases: ["DL", "NEW DELHI", "NCT OF DELHI", "NCT DELHI", "DELHI NCR"] },
  { code: "01", name: "Jammu and Kashmir", type: "ut", aliases: ["JK", "J&K", "JAMMU & KASHMIR", "JAMMU", "KASHMIR"] },
  { code: "38", name: "Ladakh", type: "ut", aliases: ["LA"] },
  { code: "31", name: "Lakshadweep", type: "ut", aliases: ["LD"] },
  { code: "34", name: "Puducherry", type: "ut", aliases: ["PY", "PONDICHERRY"] },

  // Special GST Territory Codes
  { code: "97", name: "Other Territory", type: "other", aliases: ["OT"] },
] as const;

const BY_KEY = new Map<string, string>();
const BY_CODE = new Map<string, IndiaGstState>();

for (const st of INDIA_GST_STATES) {
  BY_CODE.set(st.code, st);
  BY_KEY.set(st.code, st.code);
  BY_KEY.set(st.name.toUpperCase(), st.code);
  for (const a of st.aliases) {
    BY_KEY.set(a.toUpperCase(), st.code);
  }
}
// Legacy pre-merger code for Daman and Diu (25 -> 26)
BY_KEY.set("25", "26");

/**
 * Resolves any Indian state/UT name, abbreviation, or 2-digit GST code to its official 2-digit code.
 * Returns null if missing or unrecognized — NEVER silently defaults to Maharashtra (27).
 */
export function resolveIndiaGstStateCode(input?: string | null): string | null {
  if (!input) return null;
  const cleaned = input.trim().toUpperCase().replace(/\s+/g, " ");
  if (!cleaned) return null;

  // Direct match on code, full name, or alias
  const direct = BY_KEY.get(cleaned);
  if (direct) return direct;

  // Strip punctuation (e.g. "T.N.", "J & K")
  const noPunct = cleaned.replace(/[.,&]/g, " ").replace(/\s+/g, " ").trim();
  const punctHit = BY_KEY.get(noPunct);
  if (punctHit) return punctHit;

  // Handle GSTIN-prefixed inputs (e.g., "32AABCA1234F1Z5")
  const prefixDigits = /^(\d{2})[A-Z0-9]{13}$/.exec(cleaned);
  if (prefixDigits && BY_KEY.has(prefixDigits[1])) {
    return BY_KEY.get(prefixDigits[1])!;
  }

  return null;
}

export function getIndiaGstStateName(code?: string | null): string | null {
  if (!code) return null;
  return BY_CODE.get(code.trim())?.name || null;
}
