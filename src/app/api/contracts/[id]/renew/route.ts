import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  contract,
  contractSpace,
  contractCharge,
  rentStep,
  occupant,
  space,
  building,
  property,
  auditLogs,
} from "@/db/schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_CONTRACT_WRITE_ROLES } from "@/lib/rent-roll/permissions";
import {
  resolveWorkspaceDelegationScope,
  resolvePropertyRightsForScope,
} from "@/lib/rent-roll/delegation-access";
import { addDaysYmd, addMonthsYmd } from "@/lib/rent-roll/billing/lease-financial-engine";
import { eq, and, asc, inArray, sql } from "drizzle-orm";

/**
 * POST /api/contracts/[id]/renew
 * Creates a renewal contract draft derived from an existing active/expiring contract,
 * copying spaces, charges, and escalation terms while honoring owner/PM delegation rights.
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
    if (!hasAllowedRole(auth, RR_CONTRACT_WRITE_ROLES)) {
      return NextResponse.json({ error: "Forbidden: Insufficient permissions to initiate renewal" }, { status: 403 });
    }

    const { id } = await params;
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id || "");
    if (!isUuid) {
      return NextResponse.json({ error: "Invalid contract ID" }, { status: 400 });
    }

    const scope = await resolveWorkspaceDelegationScope(auth);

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
      return NextResponse.json({ error: "Source contract not found" }, { status: 404 });
    }

    const src = existingRow.contract;
    if (
      !auth.isSuperAdmin &&
      !scope.canAccessPropertyRecord({
        recordOrgId: src.org_id,
        propertyId: existingRow.property_id,
        occupantName: existingRow.occupant_name,
        floorName: existingRow.floor_name,
        spaceName: existingRow.space_name,
      })
    ) {
      return NextResponse.json({ error: "Forbidden: Cross-property renewal access denied" }, { status: 403 });
    }

    const pmRights = resolvePropertyRightsForScope(scope, {
      propertyId: existingRow.property_id,
      recordOrgId: src.org_id,
      isSuperAdmin: auth.isSuperAdmin,
    });
    if (pmRights?.leaseIssuance === "restricted") {
      return NextResponse.json(
        { error: "Owner Reserved Only: Lease renewal issuance is restricted by the Property Owner." },
        { status: 403 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const termMonths = Math.max(1, Math.min(120, Number(body.term_months) || 12));
    const escalationPct =
      body.escalation_pct !== undefined && body.escalation_pct !== null && !isNaN(Number(body.escalation_pct))
        ? Number(body.escalation_pct)
        : 0;

    const newStartDate =
      typeof body.start_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.start_date)
        ? body.start_date
        : addDaysYmd(String(src.end_date), 1);
    const newEndDate =
      typeof body.end_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.end_date)
        ? body.end_date
        : addDaysYmd(addMonthsYmd(newStartDate, termMonths), -1);

    const renewalPrefix = `${src.contract_code}-RNW`;
    const existingRenewals = await db
      .select({ id: contract.id, contract_status: contract.contract_status })
      .from(contract)
      .where(
        and(
          eq(contract.org_id, src.org_id),
          eq(contract.occupant_id, src.occupant_id),
          eq(contract.space_id, src.space_id),
          sql`${contract.deleted_at} IS NULL`,
          sql`${contract.contract_code} LIKE ${renewalPrefix + "%"}`,
          sql`${contract.contract_status} IN ('draft', 'active')`
        )
      );

    if (existingRenewals.length > 0 && body.force !== true) {
      return NextResponse.json(
        {
          error: `An active or draft renewal contract already exists for ${src.contract_code}.`,
          existing_contract_id: existingRenewals[0].id,
        },
        { status: 409 }
      );
    }

    const existingSuffix = existingRenewals.length > 0 ? `-${existingRenewals.length + 1}` : "";
    const newContractCode = `${renewalPrefix}${existingSuffix}`;
    const approvalStatus = pmRights?.leaseIssuance === "requires_approval" ? "submitted" : "draft";

    const [renewed] = await db
      .insert(contract)
      .values({
        org_id: src.org_id,
        client_account_id: src.client_account_id,
        space_id: src.space_id,
        occupant_id: src.occupant_id,
        contract_code: newContractCode,
        contract_type: src.contract_type,
        direction: src.direction,
        billing_model: src.billing_model,
        contract_status: "draft",
        approval_status: approvalStatus,
        start_date: newStartDate,
        end_date: newEndDate,
        commencement_date: newStartDate,
        notice_period_days: src.notice_period_days,
        deposit_amount_inr: src.deposit_amount_inr,
        deposit_status: src.deposit_status,
        lock_in_period_days: null,
        is_evergreen: src.is_evergreen,
        alternate_address: src.alternate_address,
        remarks: JSON.stringify({
          renewed_from_contract_id: src.id,
          renewed_from_contract_code: src.contract_code,
          escalation_applied_pct: escalationPct,
        }),
        created_by: auth.userId,
        updated_by: auth.userId,
      })
      .returning();

    // Clone spaces
    const srcSpaces = await db
      .select()
      .from(contractSpace)
      .where(and(eq(contractSpace.contract_id, src.id), sql`${contractSpace.deleted_at} IS NULL`));
    if (srcSpaces.length > 0) {
      await db.insert(contractSpace).values(
        srcSpaces.map((sp) => ({
          org_id: src.org_id,
          client_account_id: src.client_account_id,
          contract_id: renewed.id,
          space_id: sp.space_id,
          area_allocated_sqft: sp.area_allocated_sqft,
          seats_allocated: sp.seats_allocated,
          index_order: sp.index_order,
          created_by: auth.userId,
          updated_by: auth.userId,
        }))
      );
    }

    // Clone charges with optional renewal escalation
    const srcCharges = await db
      .select()
      .from(contractCharge)
      .where(and(eq(contractCharge.contract_id, src.id), sql`${contractCharge.deleted_at} IS NULL`));

    const chargeIdMap = new Map<string, string>();
    for (const ch of srcCharges) {
      const oldRate = parseFloat(String(ch.rate || "0")) || 0;
      const isRentLine =
        (ch.invoice_group || "rent").toLowerCase() === "rent" ||
        (ch.component || "").toLowerCase() === "base_rent";
      const adjustedRate =
        isRentLine && escalationPct > 0
          ? (oldRate * (1 + escalationPct / 100)).toFixed(4)
          : ch.rate;

      const [newCh] = await db
        .insert(contractCharge)
        .values({
          org_id: src.org_id,
          client_account_id: src.client_account_id,
          contract_id: renewed.id,
          component: ch.component,
          calc_basis: ch.calc_basis,
          rate: adjustedRate,
          rate_period: ch.rate_period,
          quantity_basis: ch.quantity_basis,
          is_included: ch.is_included,
          is_recoverable: ch.is_recoverable,
          invoice_group: ch.invoice_group,
          billing_entity_id: ch.billing_entity_id,
          tax_profile_id: ch.tax_profile_id,
          hsn_sac: ch.hsn_sac,
          billing_mode: ch.billing_mode,
          start_date: newStartDate,
          end_date: newEndDate,
          cam_pool_id: ch.cam_pool_id,
          meter_id: ch.meter_id,
          created_by: auth.userId,
          updated_by: auth.userId,
        })
        .returning();
      if (newCh) {
        chargeIdMap.set(ch.id, newCh.id);
      }
    }

    // Clone scheduled rent steps adjusted into new tenure when charge was mapped
    if (chargeIdMap.size > 0) {
      const oldChargeIds = Array.from(chargeIdMap.keys());
      const srcSteps = await db
        .select()
        .from(rentStep)
        .where(and(inArray(rentStep.contract_charge_id, oldChargeIds), sql`${rentStep.deleted_at} IS NULL`))
        .orderBy(asc(rentStep.step_no));
      if (srcSteps.length > 0) {
        await db.insert(rentStep).values(
          srcSteps
            .filter((st) => chargeIdMap.has(st.contract_charge_id))
            .map((st) => ({
              org_id: src.org_id,
              client_account_id: src.client_account_id,
              contract_charge_id: chargeIdMap.get(st.contract_charge_id)!,
              step_no: st.step_no,
              effective_date: addMonthsYmd(newStartDate, st.cycle_months || 12),
              escalation_type: st.escalation_type,
              escalation_value: st.escalation_value,
              cycle_months: st.cycle_months,
              compounding: st.compounding,
              cpi_index: st.cpi_index,
              cap_pct: st.cap_pct,
              floor_pct: st.floor_pct,
              rate: st.rate,
              status: "scheduled" as const,
              created_by: auth.userId,
              updated_by: auth.userId,
            }))
        );
      }
    }

    // Record renewal date reference on source contract
    await db
      .update(contract)
      .set({
        renewal_date: newStartDate,
        updated_at: new Date(),
        updated_by: auth.userId,
      })
      .where(eq(contract.id, src.id));

    try {
      await db.insert(auditLogs).values({
        traceId: `RNW-${src.id.slice(0, 8)}-${Date.now()}`,
        module: "Rent Roll Renewals",
        action: `Created renewal contract ${newContractCode} from ${src.contract_code} (${newStartDate} to ${newEndDate}) by User ${auth.userId} (${auth.role}).`,
        ipAddress: req.headers.get("x-forwarded-for") || "127.0.0.1",
        severity: "info",
      });
    } catch {}

    return NextResponse.json(
      {
        success: true,
        message: `Draft renewal contract ${newContractCode} created (${newStartDate} to ${newEndDate}).`,
        contract: renewed,
      },
      { status: 201 }
    );
  } catch (err: any) {
    console.error("POST /api/contracts/[id]/renew error:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to initiate contract renewal" },
      { status: 500 }
    );
  }
}
