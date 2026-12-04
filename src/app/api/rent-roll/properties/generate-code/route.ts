import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { property } from "@/db/rent-roll-schema";
import { sql, eq } from "drizzle-orm";
import { isAuthenticated } from "@/lib/rent-roll/auth-context";
import { getCleanPrefixFromName } from "@/lib/rent-roll/property-code";

export async function GET(request: NextRequest) {
  try {
    if (!isAuthenticated(request)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { searchParams } = new URL(request.url);
    const name = searchParams.get("name") || "";

    if (!name.trim()) {
      return NextResponse.json({ success: true, code: "" });
    }

    const prefix = getCleanPrefixFromName(name);

    // Query existing codes matching this prefix across ALL properties and ALL users in the entire database
    const existing = await db
      .select({ code: property.property_code })
      .from(property)
      .where(sql`${property.property_code} ILIKE ${prefix + '-%'}`);

    const existingSet = new Set(existing.map((e) => (e.code || "").toUpperCase()));

    // Generate a unique 4-digit code that does not collide globally with ANY property of ANY user
    let candidate = "";
    let attempts = 0;
    while (attempts < 50) {
      const num = Math.floor(1000 + Math.random() * 9000);
      candidate = `${prefix}-${num}`;
      if (!existingSet.has(candidate)) {
        // Double-check exact global uniqueness
        const [exact] = await db
          .select({ id: property.id })
          .from(property)
          .where(eq(property.property_code, candidate))
          .limit(1);

        if (!exact) break;
      }
      attempts++;
    }

    return NextResponse.json({ success: true, code: candidate, prefix });
  } catch (err: any) {
    console.error("Failed to generate global property code:", err);
    return NextResponse.json({ error: "Failed to generate code" }, { status: 500 });
  }
}

