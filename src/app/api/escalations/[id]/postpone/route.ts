import { isValidUuid } from "@/lib/rent-roll/uuid";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { rentStep, contractCharge, contract, space, building, property, occupant } from "@/db/schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_FINANCIAL_MAKER_WRITE_ROLES } from "@/lib/rent-roll/permissions";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { eq, and, sql } from "drizzle-orm";

/**
 * Screen S-25: Postpone or Waive Escalation Step
 * - Action: Postpone (defer to new date) or Waive (set 0% increase with reason)
 * - §2.4 & RR-CONT-07: Mandatory audit reason required
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!hasAllowedRole(auth, RR_FINANCIAL_MAKER_WRITE_ROLES)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const body = await req.json();

    const { action = "postpone", new_effective_date, reason } = body;

    if (!reason || reason.trim().length < 5) {
      return NextResponse.json(
        { error: "Mandatory audit reason required (minimum 5 characters)." },
        { status: 400 }
      );
    }

    const [stepRow] = await db
      .select({
        step: rentStep,
        contract: contract,
        propertyId: property.id,
        occupantName: occupant.occupant_name,
        floorName: space.floor_name,
        spaceName: space.space_name,
      })
      .from(rentStep)
      .innerJoin(contractCharge, eq(rentStep.contract_charge_id, contractCharge.id))
      .innerJoin(contract, eq(contractCharge.contract_id, contract.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .leftJoin(occupant, eq(contract.occupant_id, occupant.id))
      .where(and(eq(rentStep.id, id), sql`${rentStep.deleted_at} IS NULL`))
      .limit(1);

    if (!stepRow) {
      return NextResponse.json({ error: "Escalation step not found" }, { status: 404 });
    }

    if (
      !scope.canAccessPropertyRecord({
        recordOrgId: stepRow.contract.org_id,
        propertyId: stepRow.propertyId,
        occupantName: stepRow.occupantName,
        floorName: stepRow.floorName,
        spaceName: stepRow.spaceName,
      })
    ) {
      return NextResponse.json({ error: "Access denied to this escalation step" }, { status: 403 });
    }

    const step = stepRow.step;

    if (action === "postpone") {
      if (!new_effective_date) {
        return NextResponse.json(
          { error: "New effective date is required when postponing." },
          { status: 400 }
        );
      }

      const [updated] = await db
        .update(rentStep)
        .set({
          effective_date: new_effective_date,
          status: "scheduled",
          updated_by: auth.userId,
          updated_at: new Date(),
        })
        .where(eq(rentStep.id, id))
        .returning();

      console.log(`[AUDIT] Step ${id} postponed to ${new_effective_date} by ${auth.userId}. Reason: ${reason}`);

      return NextResponse.json({
        success: true,
        message: `Escalation postponed to ${new_effective_date}. Audit trail recorded.`,
        step: updated,
      });
    } else if (action === "waive") {
      const [updated] = await db
        .update(rentStep)
        .set({
          status: "pending_resolution",
          escalation_value: "0.00",
          updated_by: auth.userId,
          updated_at: new Date(),
        })
        .where(eq(rentStep.id, id))
        .returning();

      console.log(`[AUDIT] Step ${id} waived by ${auth.userId}. Reason: ${reason}`);

      return NextResponse.json({
        success: true,
        message: `Escalation uplift waived for current period. Audit trail recorded.`,
        step: updated,
      });
    }

    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  } catch (err: any) {
    console.error("Error postponing/waiving escalation:", err);
    return NextResponse.json(
      { error: "Failed to update escalation", message: err.message },
      { status: 500 }
    );
  }
}
