import { isValidUuid } from "@/lib/rent-roll/uuid";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { deal } from "@/db/schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { validateCsrf } from "@/lib/csrf";
import { eq, and, sql } from "drizzle-orm";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!auth.isSuperAdmin && !["owner", "org_admin", "owner_principal", "client_principal", "asset_manager", "property_manager", "leasing_manager", "finance_manager", "auditor"].includes(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const [d] = await db
      .select()
      .from(deal)
      .where(and(eq(deal.id, id), eq(deal.org_id, auth.orgId), sql`${deal.deleted_at} IS NULL`));

    if (!d) return NextResponse.json({ error: "Deal not found" }, { status: 404 });
    return NextResponse.json({ success: true, data: d });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to fetch deal", message: err.message }, { status: 500 });
  }
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const csrf = validateCsrf(req);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed" }, { status: 403 });
    }
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!auth.isSuperAdmin && !["owner", "org_admin", "owner_principal", "client_principal", "asset_manager", "property_manager", "leasing_manager"].includes(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Insufficient permissions to update deals" }, { status: 403 });
    }
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const body = await req.json();

    const [updated] = await db
      .update(deal)
      .set({
        deal_name: body.deal_name,
        deal_stage: body.deal_stage,
        probability_percent: body.probability_percent,
        estimated_rent_inr: body.estimated_rent_inr || body.target_rent ? String(body.estimated_rent_inr || body.target_rent) : undefined,
        estimated_area_sqft: body.estimated_area_sqft || body.target_area_sqft ? String(body.estimated_area_sqft || body.target_area_sqft) : undefined,
        estimated_start_date: body.estimated_start_date,
        estimated_end_date: body.estimated_end_date,
        updated_by: auth.userId,
        updated_at: new Date(),
      })
      .where(and(eq(deal.id, id), eq(deal.org_id, auth.orgId)))
      .returning();

    if (!updated) return NextResponse.json({ error: "Deal not found" }, { status: 404 });
    return NextResponse.json({ success: true, data: updated });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to update deal", message: err.message }, { status: 500 });
  }
}

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const csrf = validateCsrf(req);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed" }, { status: 403 });
    }
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!auth.isSuperAdmin && !["owner", "org_admin", "owner_principal", "client_principal", "asset_manager", "property_manager", "leasing_manager"].includes(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Insufficient permissions to delete deals" }, { status: 403 });
    }
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const [deleted] = await db
      .update(deal)
      .set({ deleted_at: new Date(), updated_by: auth.userId })
      .where(and(eq(deal.id, id), eq(deal.org_id, auth.orgId), sql`${deal.deleted_at} IS NULL`))
      .returning({ id: deal.id });

    if (!deleted) return NextResponse.json({ error: "Deal not found" }, { status: 404 });
    return NextResponse.json({ success: true, message: "Deal deleted successfully" });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to delete deal", message: err.message }, { status: 500 });
  }
}
