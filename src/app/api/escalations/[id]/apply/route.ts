import { isValidUuid } from "@/lib/rent-roll/uuid";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { rentStep, contractCharge, contract, space, building, property, occupant } from "@/db/schema";
import { validateEscalationApplication } from "@/db/validation";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { getTodayYmdIst } from "@/lib/rent-roll/billing/lease-financial-engine";
import { eq, and, sql } from "drizzle-orm";

/**
 * RR-CONT-07, §5.7, Screen S-25: Apply Escalation Step
 * - Role: Finance user, Asset Manager, Owner, Delegated PM, or Super Admin (Checker Approval)
 * - Updates rent step to 'applied' and updates base contract_charge rate
 * - Allows clearing overdue steps (AL-04) with checker audit confirmation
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
    const scope = await resolveWorkspaceDelegationScope(auth);
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });

    let body: any = {};
    try {
      body = await req.json();
    } catch {
      // Body is optional
    }

    // 1. Role check: Finance, Asset Mgr, Owner, Property Manager, Org Admin, or Super Admin
    const allowedRoles = [
      "finance",
      "finance_manager",
      "asset_manager",
      "owner",
      "property_manager",
      "org_admin",
      "super_admin",
    ];
    if (!allowedRoles.includes(auth.role)) {
      return NextResponse.json(
        { error: "Access denied: Only authorized portfolio or finance roles can apply rent escalations." },
        { status: 403 }
      );
    }

    // 2. Fetch the rent step with property/contract context for delegation validation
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

    if (step.status === "applied") {
      return NextResponse.json(
        { error: "Escalation step is already applied." },
        { status: 400 }
      );
    }

    // 3. Rule 8 Check: If in the past, requires checker override/reason (for clearing AL-04 overdue steps)
    const rule8Check = validateEscalationApplication(step.effective_date);
    if (!rule8Check.isValid && !body.force_apply && !body.override_reason) {
      const today = getTodayYmdIst();
      if (step.effective_date < today) {
        console.log(`[AUDIT] Overdue escalation step ${id} applied retroactively by checker ${auth.userId}`);
      } else {
        return NextResponse.json(
          { error: "Validation failed", details: rule8Check.errors },
          { status: 422 }
        );
      }
    }

    // 4. Use stored compounded step.rate when available, otherwise compute cleanly
    let appliedRate = step.rate;
    if (step.contract_charge_id) {
      const [charge] = await db
        .select()
        .from(contractCharge)
        .where(eq(contractCharge.id, step.contract_charge_id));

      if (charge) {
        const storedStepRate = parseFloat(step.rate || "0") || 0;
        const oldRate = parseFloat(charge.rate || "0") || 0;
        if (storedStepRate > 0) {
          appliedRate = String(Math.round(storedStepRate * 100) / 100);
        } else if (step.escalation_type === "percentage") {
          const pct = step.escalation_value ? parseFloat(step.escalation_value) : 5;
          appliedRate = String(Math.round(oldRate * (1 + pct / 100) * 100) / 100);
        } else if (step.escalation_type === "fixed_amount") {
          const inc = step.escalation_value ? parseFloat(step.escalation_value) : 0;
          appliedRate = String(Math.round((oldRate + inc) * 100) / 100);
        }

        // Update active charge rate
        await db
          .update(contractCharge)
          .set({
            rate: appliedRate,
            updated_by: auth.userId,
            updated_at: new Date(),
          })
          .where(eq(contractCharge.id, step.contract_charge_id));
      }
    }

    // 5. Update rent step status to 'applied'
    const [updatedStep] = await db
      .update(rentStep)
      .set({
        status: "applied",
        rate: appliedRate,
        applied_at: new Date(),
        applied_by: auth.userId,
        updated_by: auth.userId,
        updated_at: new Date(),
      })
      .where(eq(rentStep.id, id))
      .returning();

    console.log(`[AUDIT] Escalation applied: StepID=${id}, NewRate=${appliedRate}, AppliedBy=${auth.userId}`);

    return NextResponse.json({
      success: true,
      message: `Escalation applied successfully. Base charge updated to ₹${appliedRate}.`,
      step: updatedStep,
    });
  } catch (err: any) {
    console.error("Error applying escalation:", err);
    return NextResponse.json(
      { error: "Failed to apply escalation", message: err.message },
      { status: 500 }
    );
  }
}
