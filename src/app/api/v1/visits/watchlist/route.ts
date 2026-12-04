import { NextResponse } from "next/server";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { getVisitorComplianceDb, saveVisitorComplianceDb, WatchlistEntity } from "@/lib/visitor-compliance-store";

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
    const orgId = auth.orgId || (auth.isSuperAdmin ? (searchParams.get("orgId") || "platform") : "");
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }
    const db = await getVisitorComplianceDb(orgId);
    return NextResponse.json({
      watchlist: db.watchlist || []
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
    if (["occupant", "tenant", "auditor", "leasing_manager"].includes(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const body = await req.json();
    const { name, identifier, reason, riskLevel = "HIGH", flaggedBy = "Security Manager" } = body;

    if (!name || !identifier || !reason) {
      return NextResponse.json({ error: "Name, Identifier (Phone/Org), and Reason are required." }, { status: 400 });
    }

    const { searchParams } = new URL(req.url);
    const orgId = auth.orgId || (auth.isSuperAdmin ? (searchParams.get("orgId") || "platform") : "");
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }
    const db = await getVisitorComplianceDb(orgId);
    const newEntry: WatchlistEntity = {
      id: `WL-${Date.now()}`,
      name: name.trim(),
      identifier: identifier.trim(),
      reason: reason.trim(),
      riskLevel,
      activeFrom: new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0],
      status: "active",
      flaggedBy
    };

    db.watchlist.unshift(newEntry);
    await saveVisitorComplianceDb(orgId, db);

    return NextResponse.json({
      success: true,
      message: "Entry added to active security watchlist.",
      entry: newEntry
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (["occupant", "tenant", "auditor", "leasing_manager"].includes(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "Watchlist entry ID is required." }, { status: 400 });
    }

    const orgId = auth.orgId || (auth.isSuperAdmin ? (searchParams.get("orgId") || "platform") : "");
    if (!orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }
    const db = await getVisitorComplianceDb(orgId);
    const initialLen = db.watchlist.length;
    db.watchlist = db.watchlist.filter(w => w.id !== id);

    if (db.watchlist.length === initialLen) {
      return NextResponse.json({ error: "Entry not found." }, { status: 404 });
    }

    await saveVisitorComplianceDb(orgId, db);
    return NextResponse.json({ success: true, message: "Watchlist entry removed." });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

