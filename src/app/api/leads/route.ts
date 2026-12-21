import crypto from "crypto";
import { db } from "@/db";
import { auditLogs, users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { NextResponse } from 'next/server';
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { validateCsrf } from "@/lib/csrf";
import { getClientIp } from "@/lib/rate-limiter";
import { readOrgKv, writeOrgKv } from "@/lib/org-kv-store";

export async function GET(request: Request) {
  try {
    if (!isAuthenticated(request)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const auth = getAuthContext(request);
    if (!auth.isSuperAdmin && !["owner", "org_admin", "owner_principal", "client_principal", "asset_manager", "property_manager", "leasing_manager"].includes(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    if (!auth.orgId) {
      return NextResponse.json({ success: true, leads: [] });
    }
    const leads = await readOrgKv<any[]>("crm_leads", auth.orgId, []);
    return NextResponse.json({ success: true, leads: Array.isArray(leads) ? leads : [] });
  } catch {
    return NextResponse.json({ error: "Failed to fetch leads." }, { status: 500 });
  }
}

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

    const cleanCompany = String(data.companyName).replace(/[\r\n|]+/g, " ").trim().slice(0, 120);
    const cleanSqft = String(data.desiredSqft).replace(/[\r\n|]+/g, " ").trim().slice(0, 40);
    const cleanBudget = String(data.budgetRange || "Flexible").replace(/[\r\n|]+/g, " ").trim().slice(0, 60);

    // Persist lead requirement into org-scoped CRM KV store (not only auditLogs)
    const traceId = "TR-" + crypto.randomInt(100000, 999999);
    const leadRecord = {
      id: crypto.randomUUID(),
      traceId,
      orgId: auth.orgId,
      companyName: cleanCompany,
      desiredSqft: cleanSqft,
      budgetRange: cleanBudget,
      contactEmail: data.contactEmail ? String(data.contactEmail).replace(/[\r\n|]+/g, "").trim().slice(0, 120) : null,
      contactPhone: data.contactPhone ? String(data.contactPhone).replace(/[\r\n|]+/g, "").trim().slice(0, 30) : null,
      city: data.city ? String(data.city).replace(/[\r\n|]+/g, "").trim().slice(0, 80) : null,
      createdAt: new Date().toISOString(),
    };
    if (auth.orgId) {
      const existingLeads = await readOrgKv<any[]>("crm_leads", auth.orgId, []);
      const nextLeads = [leadRecord, ...(Array.isArray(existingLeads) ? existingLeads : [])].slice(0, 500);
      await writeOrgKv("crm_leads", auth.orgId, nextLeads);
    }

    // Insert audit log scoped to caller org
    await db.insert(auditLogs).values({
      actorId: actorUuid,
      traceId: traceId,
      module: "Leasing CRM",
      action: `Lead Requirement Logged: ${cleanCompany} | SqFt: ${cleanSqft} | Budget: ₹${cleanBudget} | Org: ${auth.orgId}`,
      ipAddress: getClientIp(request),
      severity: "info"
    });

    return NextResponse.json({
      success: true,
      traceId: traceId,
      lead: leadRecord,
      message: "Lead requirement saved to CRM pipeline."
    }, { status: 200 });

  } catch (error) {
    return NextResponse.json({ error: "Internal Server Error inserting lead record." }, { status: 500 });
  }
}
