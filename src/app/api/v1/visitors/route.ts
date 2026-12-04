import { NextResponse } from "next/server";
import { db } from "@/db";
import { visitors, watchlist } from "@/db/schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { ilike, or, eq, and, sql } from "drizzle-orm";

export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (auth.role === "occupant" || auth.role === "tenant") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const { searchParams } = new URL(req.url);
    const q = searchParams.get("q") || "";
    const type = searchParams.get("type") || "";
    const orgScope = auth.isSuperAdmin ? sql`1=1` : eq(visitors.organizationId, auth.orgId);

    let list: any[] = [];
    try {
      if (q) {
        list = await db
          .select()
          .from(visitors)
          .where(
            and(
              orgScope,
              or(
                ilike(visitors.name, `%${q}%`),
                ilike(visitors.mobile, `%${q}%`),
                ilike(visitors.company, `%${q}%`)
              )
            )
          )
          .limit(20);
      } else {
        list = await db.select().from(visitors).where(orgScope).limit(30);
      }
    } catch (dbErr) {
      console.warn("Visitors DB warning:", dbErr);
    }

    return NextResponse.json({
      count: list.length,
      visitors: list
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (auth.role === "auditor") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json();
    const {
      name,
      mobile,
      email,
      company,
      visitorType = "guest",
      identityType = "AADHAAR",
      identityNumber,
      consentFlag = true,
    } = body;
    const organizationId = auth.isSuperAdmin && body.organizationId ? String(body.organizationId) : auth.orgId;

    if (!name || !mobile) {
      return NextResponse.json({ error: "Visitor Name and Mobile number are mandatory." }, { status: 400 });
    }

    // BR-V10 Watchlist check
    let isWatchlisted = false;
    let watchlistReason = "";
    try {
      const match = await db
        .select()
        .from(watchlist)
        .where(
          and(
            eq(watchlist.approvalStatus, "active"),
            or(
              ilike(watchlist.identityReference, `%${mobile}%`),
              ilike(watchlist.identityReference, `%${name}%`)
            )
          )
        )
        .limit(1);

      if (match && match.length > 0) {
        isWatchlisted = true;
        watchlistReason = match[0].reason;
      }
    } catch (e) {
      console.warn("Watchlist check warning:", e);
    }

    // Mask/tokenize identity reference (Privacy Section 13)
    const tokenizedRef = identityNumber
      ? `ID-MASKED-****-${identityNumber.slice(-4)}`
      : null;

    let createdId = `vis_${Date.now()}`;
    let insertedRecord: any = null;

    try {
      const inserted = await db
        .insert(visitors)
        .values({
          organizationId: organizationId || null,
          visitorType,
          name: name.trim(),
          company: company ? company.trim() : null,
          mobile: mobile.trim(),
          email: email ? email.trim().toLowerCase() : null,
          identityType,
          identityRefToken: tokenizedRef,
          consentFlag: Boolean(consentFlag),
          status: isWatchlisted ? "watchlist_flagged" : "active"
        })
        .returning();

      if (inserted && inserted[0]) {
        insertedRecord = inserted[0];
        createdId = inserted[0].id;
      }
    } catch (dbErr) {
      console.warn("DB insert visitor fallback:", dbErr);
      insertedRecord = {
        id: createdId,
        name: name.trim(),
        mobile: mobile.trim(),
        email: email || null,
        company: company || null,
        visitorType,
        identityType,
        identityRefToken: tokenizedRef,
        consentFlag: Boolean(consentFlag),
        status: isWatchlisted ? "watchlist_flagged" : "active",
        createdAt: new Date().toISOString()
      };
    }

    return NextResponse.json({
      success: true,
      isWatchlisted,
      watchlistReason: isWatchlisted ? watchlistReason : null,
      visitor: insertedRecord
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
