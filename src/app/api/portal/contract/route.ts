import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  occupant,
  contract,
  space,
  building,
  property,
  contract_charge,
  rent_step,
  concession,
} from "@/db/rent-roll-schema";
import { getAuthContext } from "@/lib/rent-roll/auth-context";
import {
  extractContractFinancialSnapshot,
  getSiblingOccupantIds,
  resolvePortalOccupant,
} from "@/lib/rent-roll/portal-occupant";
import { eq, and, sql, desc, asc, inArray } from "drizzle-orm";

export async function GET(req: NextRequest) {
  try {
    const auth = getAuthContext(req);
    if (!auth.isAuthenticated) {
      return NextResponse.json({ error: "Unauthorized: Sign in required." }, { status: 401 });
    }
    const { searchParams } = new URL(req.url);
    const requestedOccupantId = searchParams.get("occupant_id");
    const requestedEmail = searchParams.get("email");

    const resolved = await resolvePortalOccupant(req, auth, {
      requestedOccupantId,
      requestedEmail,
    });
    if (resolved.forbidden) {
      return NextResponse.json({ error: "Access denied to requested contract" }, { status: 403 });
    }
    const occupantId = resolved.occupantId;

    if (!occupantId) {
      return NextResponse.json({ success: true, contract: null });
    }

    const allOccIds = await getSiblingOccupantIds(occupantId);

    // 1. Fetch occupant active contract
    const [activeContract] = await db
      .select({
        id: contract.id,
        contract_code: contract.contract_code,
        start_date: contract.start_date,
        end_date: contract.end_date,
        commencement_date: contract.commencement_date,
        renewal_date: contract.renewal_date,
        notice_period_days: contract.notice_period_days,
        lock_in_period_days: contract.lock_in_period_days,
        deposit_amount_inr: contract.deposit_amount_inr,
        deposit_status: contract.deposit_status,
        contract_status: contract.contract_status,
        billing_model: contract.billing_model,
        source_row_id: contract.source_row_id,
        space_name: space.space_name,
        space_code: space.space_code,
        floor_name: space.floor_name,
        chargeable_area_sqft: space.chargeable_area_sqft,
        carpet_area_sqft: space.carpet_area_sqft,
        building_name: building.building_name,
        property_name: property.property_name,
        property_address: property.address,
        property_city: property.city,
        property_state: property.state,
      })
      .from(contract)
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .where(
        and(
          inArray(contract.occupant_id, allOccIds),
          sql`${contract.deleted_at} IS NULL`,
          sql`${contract.contract_status} != 'terminated'`
        )
      )
      .orderBy(desc(contract.start_date))
      .limit(1);

    if (!activeContract) {
      return NextResponse.json({ success: true, contract: null });
    }

    // 2. Fetch charges, rent steps, and fit-out concessions for accurate calculations
    const charges = await db
      .select({
        id: contract_charge.id,
        component: contract_charge.component,
        calc_basis: contract_charge.calc_basis,
        rate: contract_charge.rate,
        rate_period: contract_charge.rate_period,
        quantity_basis: contract_charge.quantity_basis,
        is_included: contract_charge.is_included,
        invoice_group: contract_charge.invoice_group,
      })
      .from(contract_charge)
      .where(
        and(
          eq(contract_charge.contract_id, activeContract.id),
          sql`${contract_charge.deleted_at} IS NULL`
        )
      );

    const chargeIds = charges.map((c) => c.id);
    const steps = chargeIds.length
      ? await db
          .select({
            contract_charge_id: rent_step.contract_charge_id,
            step_no: rent_step.step_no,
            effective_date: rent_step.effective_date,
            escalation_value: rent_step.escalation_value,
            cycle_months: rent_step.cycle_months,
            status: rent_step.status,
          })
          .from(rent_step)
          .where(
            and(
              inArray(rent_step.contract_charge_id, chargeIds),
              sql`${rent_step.deleted_at} IS NULL`
            )
          )
          .orderBy(asc(rent_step.step_no))
      : [];

    const concessions = await db
      .select({
        concession_type: concession.concession_type,
        start_date: concession.start_date,
        end_date: concession.end_date,
      })
      .from(concession)
      .where(
        and(
          eq(concession.contract_id, activeContract.id),
          sql`${concession.deleted_at} IS NULL`
        )
      );

    const areaSqft = Number(activeContract.chargeable_area_sqft || activeContract.carpet_area_sqft || 0);
    const snapshot = extractContractFinancialSnapshot({
      contractRow: activeContract,
      spaceAreaSqft: areaSqft,
      charges,
      rentSteps: steps,
      concessions,
    });

    return NextResponse.json({
      success: true,
      contract: {
        ...activeContract,
        status: activeContract.contract_status,
        expiry_date: activeContract.end_date,
        rcd_date: snapshot.rcd_date,
        tenure_months: snapshot.tenure_months,
        tenure_label: snapshot.tenure_label,
        lock_in_months: snapshot.lock_in_months,
        lock_in_end_date: snapshot.lock_in_end_date,
        notice_period_months: snapshot.notice_period_months,
        monthly_base_rent_inr: snapshot.monthly_base_rent_inr,
        monthly_cam_inr: snapshot.monthly_cam_inr,
        charges: snapshot.normalized_charges,
        next_escalation: snapshot.next_escalation,
        escalation_pct: snapshot.escalation_pct,
        escalation_frequency: snapshot.escalation_frequency,
        fitout: {
          days: snapshot.fitout_days,
          start_date: snapshot.fitout_start_date,
          end_date: snapshot.fitout_end_date,
          rcd_date: snapshot.rcd_date,
          cam_payable_during_fitout: snapshot.cam_payable_during_fitout,
          is_active: snapshot.is_fitout_active,
        },
      },
    });
  } catch (err: any) {
    console.error("GET /api/portal/contract error:", err);
    return NextResponse.json({ error: err?.message || "Internal server error" }, { status: 500 });
  }
}
