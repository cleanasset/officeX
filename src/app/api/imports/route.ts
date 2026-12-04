import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { import_batch } from "@/db/rent-roll-schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { eq, desc } from "drizzle-orm";

export async function GET(req: NextRequest) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (["occupant", "tenant", "leasing_manager"].includes(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const batches = await db
      .select()
      .from(import_batch)
      .where(eq(import_batch.org_id, auth.orgId))
      .orderBy(desc(import_batch.imported_at))
      .limit(50);

    return NextResponse.json({ batches });
  } catch (err: any) {
    console.error("List imports failed:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
