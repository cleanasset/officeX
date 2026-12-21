import { readPlatformKv } from "@/lib/org-kv-store";
import { isCityLive } from "@/data/marketplace-cities";

interface LaunchCityEntry {
  city?: string;
  active?: boolean;
}

const DEFAULT_ACTIVE_LAUNCH_CITIES = ["Delhi", "Delhi NCR", "Noida", "Gurgaon", "Faridabad"];

let cachedLaunchCities: { cities: string[]; expiresAt: number } | null = null;

/**
 * Resolve active launch city names from Admin marketplace_settings_v1 KV store,
 * falling back safely to the 4 NCR launch cities. Cached briefly for fast search queries.
 */
export async function getActiveLaunchCities(): Promise<string[]> {
  if (cachedLaunchCities && cachedLaunchCities.expiresAt > Date.now()) {
    return cachedLaunchCities.cities;
  }
  try {
    const settings = await readPlatformKv<{ launchCities?: LaunchCityEntry[] }>(
      "marketplace_settings_v1",
      {}
    );
    if (Array.isArray(settings?.launchCities) && settings.launchCities.length > 0) {
      const active = settings.launchCities
        .filter((item) => item && item.active === true && typeof item.city === "string" && item.city.trim())
        .map((item) => item.city!.trim());
      if (active.length > 0) {
        cachedLaunchCities = { cities: active, expiresAt: Date.now() + 10_000 };
        return active;
      }
    }
  } catch {
    // Fallback to default 4 active launch cities
  }
  cachedLaunchCities = { cities: DEFAULT_ACTIVE_LAUNCH_CITIES, expiresAt: Date.now() + 10_000 };
  return DEFAULT_ACTIVE_LAUNCH_CITIES;
}

/**
 * Check whether a requested city belongs to currently active launch cities.
 * Handles NCR aliases (New Delhi, Gurugram, Greater Noida, Delhi NCR).
 */
export function isLaunchCityActive(cityName: string | null | undefined, activeCities: string[]): boolean {
  if (!cityName) return false;
  const c = cityName.trim().toLowerCase();
  if (!c) return false;

  const lowerActive = activeCities.map((a) => a.toLowerCase());
  const isNcrActive = lowerActive.some((a) =>
    ["delhi", "delhi ncr", "ncr", "noida", "gurgaon", "gurugram", "faridabad"].includes(a)
  );

  if (isNcrActive && isCityLive(cityName)) {
    // If specific NCR sub-cities were toggled individually in Admin, respect individual toggles
    if (c.includes("faridabad")) return lowerActive.some((a) => a.includes("faridabad"));
    if (c.includes("noida")) return lowerActive.some((a) => a.includes("noida"));
    if (c.includes("gurgaon") || c.includes("gurugram")) {
      return lowerActive.some((a) => a.includes("gurgaon") || a.includes("gurugram"));
    }
    if (c === "delhi ncr" || c === "ncr") return isNcrActive;
    if (c.includes("delhi")) return lowerActive.some((a) => a.includes("delhi"));
  }

  return lowerActive.some((a) => a === c || c.includes(a) || a.includes(c));
}

/**
 * Expand a list of active launch cities into matching city substrings for DB/master filtering.
 */
export function getActiveCityMatchTerms(activeCities: string[]): string[] {
  const terms = new Set<string>();
  for (const city of activeCities) {
    const c = city.trim().toLowerCase();
    if (!c) continue;
    terms.add(c);
    if (c.includes("gurgaon") || c.includes("gurugram")) {
      terms.add("gurgaon");
      terms.add("gurugram");
    } else if (c.includes("delhi")) {
      terms.add("delhi");
      terms.add("new delhi");
      terms.add("ghaziabad");
    } else if (c.includes("bangalore") || c.includes("bengaluru")) {
      terms.add("bangalore");
      terms.add("bengaluru");
    }
  }
  return Array.from(terms);
}
