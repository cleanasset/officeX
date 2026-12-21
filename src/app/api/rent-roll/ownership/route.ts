import { NextResponse } from "next/server";
import { db } from "@/db";
import { property, property_ownership } from "@/db/rent-roll-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { and, eq, sql, desc } from "drizzle-orm";

const READ_ROLES = new Set([
  "owner", "org_admin", "owner_principal", "client_principal", "asset_manager",
  "property_manager", "finance_manager", "finance_checker", "finance_controller", "finance", "auditor", "super_admin",
]);
const WRITE_ROLES = new Set([
  "owner", "org_admin", "owner_principal", "client_principal", "finance_manager", "finance_controller", "super_admin",
]);

export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!auth.isSuperAdmin && !READ_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const { searchParams } = new URL(req.url);
    const propertyId = searchParams.get("property_id");
    if (!propertyId) {
      return NextResponse.json({ error: "property_id is required" }, { status: 400 });
    }

    const rows = await db
      .select()
      .from(property_ownership)
      .where(
        and(
          eq(property_ownership.property_id, propertyId),
          auth.isSuperAdmin ? sql`1=1` : eq(property_ownership.org_id, auth.orgId),
          sql`${property_ownership.deleted_at} IS NULL`
        )
      )
      .orderBy(desc(property_ownership.is_primary), desc(property_ownership.ownership_pct));

    const totalPct = Math.round(
      rows
        .filter((r) => !r.effective_to)
        .reduce((s, r) => s + (parseFloat(String(r.ownership_pct || 0)) || 0), 0) * 1000
    ) / 1000;

    return NextResponse.json({
      success: true,
      owners: rows,
      active_total_pct: totalPct,
      is_valid_100: rows.filter((r) => !r.effective_to).length === 0 || Math.abs(totalPct - 100) < 0.01,
    });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to fetch property ownership", message: err?.message }, { status: 500 });
  }
}

/**
 * Replace the active ownership split for a property atomically.
 * Strictly enforces Σ active ownership_pct === 100.000% (prevents orphan/double ownership).
 * Supports SPV transfers by passing transfer_effective_from (closes prior active rows).
 */
export async function POST(req: Request) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!auth.isSuperAdmin && !WRITE_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Only Owner or Finance Principal can edit ownership splits" }, { status: 403 });
    }

    const body = await req.json();
    const propertyId = String(body.property_id || "").trim();
    const owners = Array.isArray(body.owners) ? body.owners : [];
    const effectiveFrom =
      String(body.effective_from || "").trim() || new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);

    if (!propertyId || owners.length === 0) {
      return NextResponse.json({ error: "property_id and non-empty owners array are required" }, { status: 400 });
    }

    const [propRow] = await db
      .select({ id: property.id, org_id: property.org_id })
      .from(property)
      .where(and(eq(property.id, propertyId), auth.isSuperAdmin ? sql`1=1` : eq(property.org_id, auth.orgId), sql`${property.deleted_at} IS NULL`))
      .limit(1);
    if (!propRow) {
      return NextResponse.json({ error: "Property not found or access denied" }, { status: 404 });
    }

    let totalPct = 0;
    const normalizedOwners: Array<{
      owner_name: string;
      owner_email: string | null;
      owner_pan: string | null;
      client_account_id: string | null;
      ownership_pct: number;
      is_primary: boolean;
      notes: string | null;
    }> = [];
    for (const o of owners) {
      const name = String(o.owner_name || "").trim();
      const pct = Number(o.ownership_pct);
      if (!name || !Number.isFinite(pct) || pct <= 0 || pct > 100) {
        return NextResponse.json({ error: "Each owner requires a name and ownership_pct between 0 and 100." }, { status: 422 });
      }
      totalPct += pct;
      normalizedOwners.push({
        owner_name: name,
        owner_email: o.owner_email ? String(o.owner_email).trim().toLowerCase() : null,
        owner_pan: o.owner_pan ? String(o.owner_pan).trim().toUpperCase() : null,
        client_account_id: o.client_account_id ? String(o.client_account_id).trim() : null,
        ownership_pct: Math.round(pct * 1000) / 1000,
        is_primary: Boolean(o.is_primary),
        notes: o.notes ? String(o.notes).trim().slice(0, 300) : null,
      });
    }

    if (Math.abs(totalPct - 100) > 0.01) {
      return NextResponse.json(
        { error: `Ownership percentages must sum to exactly 100% (currently ${totalPct.toFixed(3)}%).` },
        { status: 422 }
      );
    }

    // Ensure exactly one primary owner
    if (!normalizedOwners.some((o) => o.is_primary)) {
      normalizedOwners[0].is_primary = true;
    }

    const prevEndDate = new Date(new Date(`${effectiveFrom}T00:00:00Z`).getTime() - 86400000).toISOString().slice(0, 10);

    const inserted = await db.transaction(async (tx) => {
      // Close previously active ownership records so historical statements remain unchanged (SPV transfer!)
      await tx
        .update(property_ownership)
        .set({ effective_to: prevEndDate, updated_by: auth.userId, updated_at: new Date() })
        .where(
          and(
            eq(property_ownership.property_id, propRow.id),
            eq(property_ownership.org_id, propRow.org_id),
            sql`${property_ownership.effective_to} IS NULL`,
            sql`${property_ownership.deleted_at} IS NULL`
          )
        );

      return tx
        .insert(property_ownership)
        .values(
          normalizedOwners.map((o) => ({
            org_id: propRow.org_id,
            property_id: propRow.id,
            client_account_id: o.client_account_id,
            owner_name: o.owner_name,
            owner_email: o.owner_email,
            owner_pan: o.owner_pan,
            ownership_pct: String(o.ownership_pct),
            effective_from: effectiveFrom,
            is_primary: o.is_primary,
            notes: o.notes,
            created_by: auth.userId,
            updated_by: auth.userId,
          }))
        )
        .returning();
    });

    return NextResponse.json({
      success: true,
      active_total_pct: 100,
      owners: inserted,
    }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to save property ownership", message: err?.message }, { status: 500 });
  }
}
