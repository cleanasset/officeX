import { NextResponse } from "next/server";
import { db } from "@/db";
import { building, contract, occupant, property, space } from "@/db/schema";
import { and, eq, inArray, sql } from "drizzle-orm";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import {
  createTenantInviteToken,
  isOwnerSubscriptionActiveServer,
} from "@/lib/rent-roll/invite-token";

export const dynamic = "force-dynamic";

// POST /api/rent-roll/tenants/invite — Generate tenant portal invite token strictly on demand (RR-24)
export async function POST(req: Request) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const auth = getAuthContext(req);
    const ALLOWED_INVITE_ROLES = new Set([
      "owner",
      "org_admin",
      "owner_principal",
      "client_principal",
      "asset_manager",
      "property_manager",
      "super_admin",
    ]);
    if (!auth.isSuperAdmin && !ALLOWED_INVITE_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json().catch(() => ({}));
    const tenantId = String(body.tenant_id || body.occupant_id || "").trim();
    if (!tenantId) {
      return NextResponse.json({ error: "tenant_id is required" }, { status: 400 });
    }

    const scope = await resolveWorkspaceDelegationScope(auth);
    const orgCondition = auth.isSuperAdmin
      ? sql`1=1`
      : scope.authorizedOrgIds.length > 0
        ? inArray(occupant.org_id, scope.authorizedOrgIds)
        : eq(occupant.org_id, auth.orgId);

    const rows = await db
      .select({
        occupant: occupant,
        propertyId: property.id,
        floorName: space.floor_name,
        spaceName: space.space_name,
      })
      .from(occupant)
      .leftJoin(
        contract,
        and(eq(contract.occupant_id, occupant.id), sql`${contract.deleted_at} IS NULL`)
      )
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .where(
        and(
          eq(occupant.id, tenantId),
          orgCondition,
          sql`${occupant.deleted_at} IS NULL`
        )
      )
      .limit(1);

    if (rows.length === 0) {
      return NextResponse.json({ error: "Tenant not found" }, { status: 404 });
    }

    const rec = rows[0];
    let metaPropId: string | null = rec.propertyId || null;
    if (!metaPropId && rec.occupant.source_row_id?.startsWith("{")) {
      try {
        const meta = JSON.parse(rec.occupant.source_row_id);
        metaPropId = meta.property_id || null;
      } catch {}
    }

    if (
      !scope.canAccessPropertyRecord({
        recordOrgId: rec.occupant.org_id,
        propertyId: metaPropId,
        occupantName: rec.occupant.occupant_name,
        floorName: rec.floorName,
        spaceName: rec.spaceName,
      })
    ) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const ownerSubActive = auth.isSuperAdmin || (await isOwnerSubscriptionActiveServer(req, rec.occupant.org_id));
    const inviteToken = createTenantInviteToken(rec.occupant.id, ownerSubActive);
    const origin =
      process.env.NEXT_PUBLIC_APP_URL ||
      (req.headers.get("origin") && !req.headers.get("origin")!.includes("null")
        ? req.headers.get("origin")!
        : "");

    return NextResponse.json({
      success: true,
      invite_token: inviteToken,
      invite_url: origin
        ? `${origin}/invite?token=${encodeURIComponent(inviteToken)}`
        : `/invite?token=${encodeURIComponent(inviteToken)}`,
    });
  } catch (err: any) {
    console.error("POST /api/rent-roll/tenants/invite error:", err);
    return NextResponse.json(
      { error: "Failed to generate tenant invite", message: err?.message },
      { status: 500 }
    );
  }
}
