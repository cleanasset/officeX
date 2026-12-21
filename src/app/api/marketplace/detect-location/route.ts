import { NextRequest, NextResponse } from "next/server";
import { clampToLiveCity } from "@/data/marketplace-cities";
import { getActiveLaunchCities, isLaunchCityActive } from "@/lib/marketplace-cities-server";

function buildLocationResponse(params: {
  source: string;
  rawCity: string;
  region: string | null;
  country: string;
  matchedCity: string;
  activeCities: string[];
}) {
  const isLive = isLaunchCityActive(params.matchedCity, params.activeCities);
  return NextResponse.json({
    success: true,
    source: params.source,
    rawCity: params.rawCity,
    region: params.region,
    country: params.country,
    detectedCity: params.matchedCity,
    // Always clamp visitor default city to an active launch market unless live
    city: isLive ? clampToLiveCity(params.matchedCity) : "Delhi NCR",
    isLive,
  });
}

// Maps detected location to standardized OfficeX city name
function mapToOfficeXCity(rawCity: string, rawRegion: string = ""): string {
  if (!rawCity && !rawRegion) return "Delhi NCR";
  const c = (rawCity || "").toLowerCase().trim();
  const r = (rawRegion || "").toLowerCase().trim();

  // 1. Faridabad
  if (c.includes("faridabad")) {
    return "Faridabad";
  }

  // 2. Noida & Greater Noida
  if (c.includes("noida") || c.includes("greater noida")) {
    return "Noida";
  }

  // 3. Gurgaon & Gurugram
  if (
    c.includes("gurgaon") ||
    c.includes("gurugram") ||
    c.includes("manesar") ||
    c.includes("sohna")
  ) {
    return "Gurgaon";
  }

  // 4. Delhi NCR
  if (
    c.includes("delhi") ||
    c.includes("ghaziabad") ||
    c.includes("kundli") ||
    r === "dl" ||
    r.includes("delhi")
  ) {
    return "Delhi NCR";
  }

  // 5. Mumbai MMR
  if (
    c.includes("mumbai") ||
    c.includes("bombay") ||
    c.includes("thane") ||
    c.includes("navi mumbai") ||
    c.includes("andheri") ||
    c.includes("bkc")
  ) {
    return "Mumbai";
  }

  // 6. Bengaluru
  if (
    c.includes("bengaluru") ||
    c.includes("bangalore") ||
    c.includes("whitefield") ||
    c.includes("koramangala") ||
    c.includes("electronic city")
  ) {
    return "Bengaluru";
  }

  // 7. Pune
  if (c.includes("pune") || c.includes("poona") || c.includes("hinjewadi") || c.includes("baner")) {
    return "Pune";
  }

  // 8. Hyderabad
  if (c.includes("hyderabad") || c.includes("secunderabad") || c.includes("cyberabad") || c.includes("hitec")) {
    return "Hyderabad";
  }

  // 9. Ahmedabad & GIFT City
  if (
    c.includes("ahmedabad") ||
    c.includes("gandhinagar") ||
    c.includes("gift") ||
    c.includes("sanand") ||
    c.includes("vadodara") ||
    c.includes("surat") ||
    r === "gj" ||
    r.includes("gujarat")
  ) {
    return "Ahmedabad";
  }

  // 10. Chennai
  if (c.includes("chennai") || c.includes("madras")) {
    return "Chennai";
  }

  // 11. Kolkata
  if (c.includes("kolkata") || c.includes("calcutta")) {
    return "Kolkata";
  }

  return rawCity ? rawCity.trim() : "Delhi NCR";
}

export async function GET(request: NextRequest) {
  try {
    const activeCities = await getActiveLaunchCities();

    // 1. Try Vercel Server Edge Geolocation Headers (Zero network latency, 100% server-side)
    const vercelCity = request.headers.get("x-vercel-ip-city");
    const vercelRegion = request.headers.get("x-vercel-ip-country-region");
    const vercelCountry = request.headers.get("x-vercel-ip-country");

    if (vercelCity) {
      const decodedCity = decodeURIComponent(vercelCity);
      const matchedCity = mapToOfficeXCity(decodedCity, vercelRegion || "");
      return buildLocationResponse({
        source: "vercel_edge",
        rawCity: decodedCity,
        region: vercelRegion || null,
        country: vercelCountry || "IN",
        matchedCity,
        activeCities,
      });
    }

    // 2. Try Cloudflare Geo Headers (if deployed behind CF)
    const cfCity = request.headers.get("cf-ipcity");
    const cfRegion = request.headers.get("cf-region");
    const cfCountry = request.headers.get("cf-ipcountry");

    if (cfCity) {
      const matchedCity = mapToOfficeXCity(cfCity, cfRegion || "");
      return buildLocationResponse({
        source: "cloudflare_edge",
        rawCity: cfCity,
        region: cfRegion || null,
        country: cfCountry || "IN",
        matchedCity,
        activeCities,
      });
    }

    // 3. Fallback: Extract Client IP from Headers
    const forwardedFor = request.headers.get("x-forwarded-for");
    const realIp = request.headers.get("x-real-ip");
    let clientIp = "";

    if (forwardedFor) {
      clientIp = forwardedFor.split(",")[0].trim();
    } else if (realIp) {
      clientIp = realIp.trim();
    }

    // If running in development (localhost / private IPs 127.0.0.1, ::1, 192.168.x.x, 10.x.x.x)
    const isPrivateIp =
      !clientIp ||
      clientIp === "::1" ||
      clientIp === "127.0.0.1" ||
      clientIp.startsWith("192.168.") ||
      clientIp.startsWith("10.") ||
      clientIp.startsWith("172.16.");

    if (isPrivateIp) {
      // In local dev, query public IP service with 1000ms strict timeout
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 1000);
        const geoRes = await fetch("https://get.geojs.io/v1/ip/geo.json", {
          signal: controller.signal,
          headers: { "User-Agent": "OfficeX-Geo-Detector/1.0" },
        });
        clearTimeout(timeout);

        if (geoRes.ok) {
          const geoData = await geoRes.json();
          const rawCity = geoData.city || "";
          const rawRegion = geoData.region || "";
          const matchedCity = mapToOfficeXCity(rawCity, rawRegion);
          return buildLocationResponse({
            source: "geojs_lookup",
            rawCity,
            region: rawRegion,
            country: geoData.country || "IN",
            matchedCity,
            activeCities,
          });
        }
      } catch {
        // Fallback silently if offline or request aborted
      }
    } else {
      // External IP lookup for the client's public IP
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 1000);
        const geoRes = await fetch(`https://ipwho.is/${clientIp}`, {
          signal: controller.signal,
        });
        clearTimeout(timeout);

        if (geoRes.ok) {
          const geoData = await geoRes.json();
          if (geoData.success) {
            const rawCity = geoData.city || "";
            const rawRegion = geoData.region || geoData.region_code || "";
            const matchedCity = mapToOfficeXCity(rawCity, rawRegion);
            return buildLocationResponse({
              source: "ipwhois_lookup",
              rawCity,
              region: rawRegion,
              country: geoData.country || "IN",
              matchedCity,
              activeCities,
            });
          }
        }
      } catch {
        // Fallback silently
      }
    }

    // Default safe fallback - Lead with Delhi NCR
    return NextResponse.json({
      success: true,
      source: "default",
      city: "Delhi NCR",
      rawCity: "Delhi NCR",
      country: "IN",
      isLive: true,
    });
  } catch (err: any) {
    return NextResponse.json({
      success: false,
      error: err?.message || "Location detection failed",
      city: "Delhi NCR",
      isLive: true,
    });
  }
}
