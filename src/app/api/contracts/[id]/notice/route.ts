import { isValidUuid } from "@/lib/rent-roll/uuid";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { contract, space, building, property, occupant } from "@/db/schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  resolveWorkspaceDelegationScope,
  resolvePropertyRightsForScope,
} from "@/lib/rent-roll/delegation-access";
import { eq, and, sql, inArray } from "drizzle-orm";

/**
 * POST /api/contracts/[id]/notice
 * Action: Serve Notice (Screen S-22 & §4.13)
 * Transitions contract_status to 'notice_served' and sets proposed vacate date.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { validateCsrf } = await import("@/lib/csrf");
    const csrf = validateCsrf(req);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed" }, { status: 403 });
    }
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const ALLOWED_NOTICE_ROLES = new Set([
      "owner", "org_admin", "owner_principal", "property_manager", "tenant", "occupant", "super_admin",
    ]);
    if (!auth.isSuperAdmin && !ALLOWED_NOTICE_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Insufficient permissions to serve contract notice" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const body = await req.json().catch(() => ({}));

    const { getTodayYmdIst } = await import("@/lib/rent-roll/billing/lease-financial-engine");
    const {
      notice_date = getTodayYmdIst(),
      vacate_date,
      notice_reason = "lease_expiry",
      initiated_by = "tenant",
      penalty_amount = "0.00",
      remarks = "",
    } = body;

    // Fetch existing contract within authorized orgs + delegated properties
    const [existingRow] = await db
      .select({
        contract: contract,
        property_id: property.id,
        floor_name: space.floor_name,
        space_name: space.space_name,
        occupant_name: occupant.occupant_name,
      })
      .from(contract)
      .leftJoin(occupant, eq(contract.occupant_id, occupant.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .where(
        and(
          eq(contract.id, id),
          auth.isSuperAdmin
            ? sql`1=1`
            : scope.authorizedOrgIds.length > 0
              ? inArray(contract.org_id, scope.authorizedOrgIds)
              : eq(contract.org_id, auth.orgId),
          sql`${contract.deleted_at} IS NULL`
        )
      )
      .limit(1);

    if (!existingRow) {
      return NextResponse.json({ error: "Contract not found" }, { status: 404 });
    }

    const existing = existingRow.contract;
    // RBAC: If caller is tenant/occupant, strictly verify they own this contract's occupant_id
    if (auth.role === "tenant" || auth.role === "occupant") {
      const { resolvePortalOccupant } = await import("@/lib/rent-roll/portal-occupant");
      const portalOcc = await resolvePortalOccupant(req as any, auth);
      if (!portalOcc?.occupant || portalOcc.occupant.id !== existing.occupant_id) {
        return NextResponse.json({ error: "Forbidden: You can only serve notice on your own lease." }, { status: 403 });
      }
    }
    if (
      !auth.isSuperAdmin &&
      !scope.canAccessPropertyRecord({
        recordOrgId: existing.org_id,
        propertyId: existingRow.property_id,
        occupantName: existingRow.occupant_name,
        floorName: existingRow.floor_name,
        spaceName: existingRow.space_name,
      })
    ) {
      return NextResponse.json({ error: "Forbidden: Contract access denied" }, { status: 403 });
    }

    const pmRights = resolvePropertyRightsForScope(scope, {
      propertyId: existingRow.property_id,
      recordOrgId: existing.org_id,
      isSuperAdmin: auth.isSuperAdmin,
    });

    const isActualTenantInitiator =
      (auth.role === "tenant" || auth.role === "occupant") && initiated_by === "tenant";
    if (pmRights?.evictionNotice === "owner_only" && !isActualTenantInitiator) {
      return NextResponse.json(
        {
          error:
            "Owner Reserved Only: Issuing default warnings, eviction, or landlord termination notices is reserved for the Property Owner.",
        },
        { status: 403 }
      );
    }

    if (existing.contract_status !== "active" && existing.contract_status !== "holding_over") {
      return NextResponse.json(
        { error: `Cannot serve notice on contract with status: ${existing.contract_status}` },
        { status: 400 }
      );
    }

    // Default vacate date based on notice_period_days if not specified
    const parsedNoticeDate = new Date(notice_date);
    if (Number.isNaN(parsedNoticeDate.getTime())) {
      return NextResponse.json({ error: "Invalid notice_date format. Use YYYY-MM-DD." }, { status: 400 });
    }
    const targetVacateDate =
      vacate_date ||
      (() => {
        const d = new Date(parsedNoticeDate.getTime());
        const days = existing.notice_period_days || 90;
        d.setDate(d.getDate() + days);
        return d.toISOString().split("T")[0];
      })();

    // Update contract status to notice_served
    const noticeRemarks = `[Notice Served on ${notice_date}] Initiated by: ${initiated_by}. Reason: ${notice_reason}. Vacate target: ${targetVacateDate}.${
      remarks ? ` Note: ${remarks}` : ""
    }`;

    const [updated] = await db
      .update(contract)
      .set({
        contract_status: "notice_served",
        end_date: targetVacateDate,
        remarks: existing.remarks
          ? `${existing.remarks}\n${noticeRemarks}`
          : noticeRemarks,
        updated_by: auth.userId,
        updated_at: new Date(),
      })
      .where(eq(contract.id, id))
      .returning();

    return NextResponse.json({
      success: true,
      message: `Notice successfully served. Contract ${existing.contract_code} status transitioned to 'notice_served'. Proposed vacate date: ${targetVacateDate}.`,
      contract: updated,
    });
  } catch (error: any) {
    console.error("POST /api/contracts/[id]/notice error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to serve notice" },
      { status: 500 }
    );
  }
}
