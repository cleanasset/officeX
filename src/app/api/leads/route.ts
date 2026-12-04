import crypto from "crypto";
import { db } from "@/db";
import { auditLogs, users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { NextResponse } from 'next/server';
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { validateCsrf } from "@/lib/csrf";
import { getClientIp } from "@/lib/rate-limiter";

export async function POST(request: Request) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed." }, { status: 403 });
    }
    if (!isAuthenticated(request)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const auth = getAuthContext(request);
    const data = await request.json();

    if (!data.companyName || !data.desiredSqft) {
      return NextResponse.json({ error: "Missing required companyName or desiredSqft fields." }, { status: 400 });
    }

    let actorUuid: string | null = null;
    if (auth.userId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(auth.userId)) {
      const [u] = await db.select({ id: users.id }).from(users).where(eq(users.id, auth.userId)).limit(1);
      actorUuid = u?.id || null;
    }

    // Insert audit log scoped to caller org
    const traceId = "TR-" + crypto.randomInt(100000, 999999);
    await db.insert(auditLogs).values({
      actorId: actorUuid,
      traceId: traceId,
      module: "Leasing CRM",
      action: `Lead Requirement Logged: ${data.companyName} | SqFt: ${data.desiredSqft} | Budget: ₹${data.budgetRange || "Flexible"} | Org: ${auth.orgId}`,
      ipAddress: getClientIp(request),
      severity: "info"
    });

    return NextResponse.json({
      success: true,
      traceId: traceId,
      message: "Lead requirement captured successfully in CRM pipeline."
    }, { status: 200 });

  } catch (error) {
    return NextResponse.json({ error: "Internal Server Error inserting lead record." }, { status: 500 });
  }
}
