/**
 * Shared validation for OfficeX Pillar 1 active launch markets & Indian postal prefixes.
 * Pure TypeScript (safe for both Client Components and API routes).
 */

export const LAUNCH_CITY_PIN_PREFIXES: Record<string, string[]> = {
  "Delhi NCR": ["110", "121", "122", "201"],
  Delhi: ["110"],
  "New Delhi": ["110"],
  Gurgaon: ["122"],
  Gurugram: ["122"],
  Faridabad: ["121"],
  Noida: ["201"],
  "Greater Noida": ["201"],
};

export function normalizeToLaunchCity(rawCity?: string | null): string | null {
  const lower = String(rawCity || "").trim().toLowerCase();
  if (!lower) return null;
  if (lower.includes("gurugram") || lower.includes("gurgaon")) return "Gurgaon";
  if (lower.includes("faridabad")) return "Faridabad";
  if (lower.includes("noida")) return "Noida";
  if (lower.includes("delhi") || lower.includes("ncr")) return "Delhi NCR";
  return null;
}

export function validateLaunchCityPincode(
  city: string,
  pincode: string
): { valid: boolean; error?: string } {
  const cleanPin = String(pincode || "").trim();
  if (!/^\d{6}$/.test(cleanPin)) {
    return { valid: false, error: "Enter a valid 6-digit Indian pincode." };
  }

  const normalizedCity = normalizeToLaunchCity(city);
  if (!normalizedCity) {
    return {
      valid: false,
      error: `OfficeX is currently live only in Delhi NCR, Noida, Gurgaon, and Faridabad (received: ${city || "unknown"}).`,
    };
  }

  const allowedPrefixes =
    LAUNCH_CITY_PIN_PREFIXES[city] ||
    LAUNCH_CITY_PIN_PREFIXES[normalizedCity] ||
    ["110", "121", "122", "201"];

  const prefix3 = cleanPin.slice(0, 3);
  if (!allowedPrefixes.includes(prefix3)) {
    const cityLabel =
      prefix3.startsWith("395") ? "Surat" :
      prefix3.startsWith("380") ? "Ahmedabad" :
      prefix3.startsWith("400") ? "Mumbai" :
      prefix3.startsWith("411") ? "Pune" :
      prefix3.startsWith("560") ? "Bengaluru" :
      prefix3.startsWith("500") ? "Hyderabad" :
      prefix3.startsWith("600") ? "Chennai" :
      prefix3.startsWith("700") ? "Kolkata" :
      `another city`;

    return {
      valid: false,
      error: `Pincode ${cleanPin} belongs to ${cityLabel}, not ${normalizedCity}. Valid prefixes for ${normalizedCity}: ${allowedPrefixes.map((p) => `${p}xxx`).join(", ")}.`,
    };
  }

  return { valid: true };
}
