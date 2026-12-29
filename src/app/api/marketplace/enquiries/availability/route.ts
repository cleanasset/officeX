import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { marketplaceSiteVisits } from "@/db/marketplace-schema";
import { and, eq, inArray } from "drizzle-orm";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Public read endpoint: returns ONLY already-reserved time slot labels (no visitor PII)
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const listingId = String(searchParams.get("listingId") || "").trim();
    const date = String(searchParams.get("date") || "").trim();

    if (!listingId || !UUID_RE.test(listingId) || !date) {
      return NextResponse.json({ bookedSlots: [] });
    }

    const rows = await db
      .select({ scheduledTime: marketplaceSiteVisits.scheduledTime })
      .from(marketplaceSiteVisits)
      .where(
        and(
          eq(marketplaceSiteVisits.listingId, listingId),
          eq(marketplaceSiteVisits.scheduledDate, date),
          inArray(marketplaceSiteVisits.status, ["requested", "scheduled", "confirmed"])
        )
      );

    const bookedSlots = Array.from(new Set(rows.map((r) => String(r.scheduledTime || "").trim()).filter(Boolean)));
    return NextResponse.json({ bookedSlots });
  } catch (error) {
    console.error("Visit availability GET error:", error);
    return NextResponse.json({ bookedSlots: [] });
  }
}
