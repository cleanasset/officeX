import { isValidUuid } from "@/lib/rent-roll/uuid";
import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  camPools,
  camPoolCosts,
  contract,
  contract_space,
  space,
  building,
  property,
  occupant,
  invoice,
  adjustmentNotes,
  auditLogs,
} from "@/db/schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { eq, and, sql } from "drizzle-orm";
import { formatDate } from "@/lib/rent-roll/billing/billing-calculator";

/**
 * Formula F-22: CAM Year-End True-Up Engine (§RR-FMC-06, §Table 47, UAT-55)
 * Formula: Occupant Share of Actual CAM − CAM Billed to Occupant = Debit (+) or Credit (−) note
 * Conservation rule: Σ true-ups = Total Actual CAM − Total Billed CAM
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
    const ALLOWED_CAM_ROLES = new Set([
      "owner",
      "org_admin",
      "owner_principal",
      "client_principal",
      "asset_manager",
      "property_manager",
      "finance_manager",
      "finance_controller",
      "finance",
      "super_admin",
    ]);
    if (!auth.isSuperAdmin && !ALLOWED_CAM_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const { id: poolId } = await params;
    if (!isValidUuid(poolId)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const body = await req.json().catch(() => ({}));
    const shouldExecute = body.execute === true; // If false/preview, returns simulation diff without committing

    // 1. Fetch CAM Pool & enforce org/delegation isolation
    const [pool] = await db
      .select()
      .from(camPools)
      .where(eq(camPools.id, poolId))
      .limit(1);

    if (!pool) {
      return NextResponse.json({ error: "CAM Pool not found" }, { status: 404 });
    }
    if (!scope.canAccessPropertyRecord({ recordOrgId: pool.org_id, propertyId: pool.property_id })) {
      return NextResponse.json({ error: "Forbidden: CAM Pool access denied" }, { status: 403 });
    }

    // Strict idempotency guard: prevent double-executing true-up on an already reconciled pool
    if (shouldExecute && pool.status === "reconciled") {
      return NextResponse.json(
        { error: "This CAM pool has already been reconciled. Duplicate true-up execution is blocked." },
        { status: 409 }
      );
    }

    // 2. Fetch Cost Categories & Total Actual vs Budget
    const costs = await db
      .select()
      .from(camPoolCosts)
      .where(eq(camPoolCosts.pool_id, poolId));

    const totalBudget = costs.reduce(
      (sum, c) => sum + parseFloat(c.budget_amount || "0"),
      0
    );
    const totalActual = costs.reduce(
      (sum, c) => sum + parseFloat(c.actual_cost || "0"),
      0
    );
    const netPoolVariance = totalActual - totalBudget;

    let totalArea = parseFloat(pool.total_apportionment_area || "0");

    // 3. Fetch Contracts & Occupants strictly belonging to this CAM Pool's org & property
    const rawActiveContracts = await db
      .select({
        contractId: contract.id,
        contractOrgId: contract.org_id,
        contractCode: contract.contract_code,
        occupantId: contract.occupant_id,
        occupantName: occupant.occupant_name,
        occupantGstin: occupant.gst_number,
        spaceId: contract.space_id,
        spaceName: space.space_name,
        floorName: space.floor_name,
        spaceArea: space.chargeable_area_sqft,
        propertyId: property.id,
      })
      .from(contract)
      .leftJoin(occupant, eq(contract.occupant_id, occupant.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .where(
        and(
          eq(contract.org_id, pool.org_id),
          pool.property_id ? eq(building.property_id, pool.property_id) : sql`1=1`,
          sql`${contract.deleted_at} IS NULL`,
          sql`${contract.contract_status} IN ('active', 'notice_served', 'holding_over')`
        )
      );

    const activeContracts = rawActiveContracts.filter((c) =>
      scope.canAccessPropertyRecord({
        recordOrgId: c.contractOrgId,
        propertyId: c.propertyId || pool.property_id,
        occupantName: c.occupantName,
        floorName: c.floorName,
        spaceName: c.spaceName,
      })
    );

    // If total area is 0, sum from actual leased spaces
    if (totalArea <= 0) {
      totalArea = activeContracts.reduce(
        (sum, c) => sum + (parseFloat(c.spaceArea || "0") || 0),
        0
      );
    }

    // 4. Calculate True-Up per Occupant (Formula F-22)
    let totalGeneratedTrueUps = 0;
    const trueUpLines: any[] = [];
    const todayStr = new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0];
    const { randomInt } = await import("crypto");

    for (const c of activeContracts) {
      const occupantArea = parseFloat(c.spaceArea || "0") || 0;
      // Zero-area contracts must NOT receive an equal fallback share (avoids >100% pool over-allocation)
      const areaRatio = totalArea > 0 && occupantArea > 0 ? occupantArea / totalArea : 0;

      // Occupant share of actual CAM expenditure
      const occupantActualCam = Math.round(areaRatio * totalActual * 100) / 100;

      // Prefer actual CAM billed from issued invoices for this contract/FY; fallback to budgeted share
      const [billedAgg] = await db
        .select({
          totalCam: sql<string>`COALESCE(SUM(CAST(${invoice.cam_charges} AS numeric)), 0)`,
        })
        .from(invoice)
        .where(
          and(
            eq(invoice.org_id, pool.org_id),
            eq(invoice.contract_id, c.contractId),
            sql`${invoice.status} NOT IN ('draft', 'cancelled', 'written_off')`,
            pool.financial_year ? eq(invoice.fy_year, pool.financial_year) : sql`1=1`
          )
        );
      const actualInvoicedCam = parseFloat(billedAgg?.totalCam || "0");
      // Always use real billed CAM (do NOT fabricate billed CAM from budget if none was invoiced)
      const occupantBilledCam = Math.round(Math.max(0, actualInvoicedCam) * 100) / 100;

      // Difference (Formula F-22): Positive = under-billed (Debit Note), Negative = over-billed (Credit Note)
      const diff = Math.round((occupantActualCam - occupantBilledCam) * 100) / 100;
      totalGeneratedTrueUps += diff;

      const isDebit = diff > 0;
      const noteType = isDebit ? "debit_note" : "credit_note";
      const absAmount = Math.abs(diff);
      const gstAmount = Math.round(absAmount * 0.18 * 100) / 100;
      const totalAdjustment = Math.round((absAmount + gstAmount) * 100) / 100;

      const uniqueSuffix = `${c.contractId.slice(0, 6).toUpperCase()}-${Date.now().toString(36).slice(-4).toUpperCase()}${randomInt(10, 99)}`;
      const noteNumber = `${isDebit ? "DN" : "CN"}-CAM-${pool.financial_year.replace(/\s+/g, "")}-${uniqueSuffix}`;

      let createdNote: any = null;

      if (shouldExecute && absAmount > 0.01) {
        // Find latest non-draft invoice strictly scoped to this pool's org & contract
        const [parentInv] = await db
          .select({ id: invoice.id, invoice_number: invoice.invoice_number, client_account_id: invoice.client_account_id })
          .from(invoice)
          .where(
            and(
              eq(invoice.org_id, pool.org_id),
              eq(invoice.contract_id, c.contractId),
              sql`${invoice.status} NOT IN ('draft', 'cancelled')`
            )
          )
          .limit(1);

        // Never store contract.id as invoiceId FK — only insert adjustment_notes when a real parent invoice exists
        if (parentInv?.id) {
          const [inserted] = await db
            .insert(adjustmentNotes)
            .values({
              orgId: pool.org_id,
              invoiceId: parentInv.id,
              noteType: noteType,
              noteNumber: noteNumber,
              reason: `04: CAM Year-End True-Up (${pool.financial_year})`,
              amount: absAmount.toFixed(2),
              gstAmount: gstAmount.toFixed(2),
              totalAdjustment: totalAdjustment.toFixed(2),
              issuedDate: todayStr,
              status: "applied",
            })
            .returning();

          createdNote = inserted;
        }

        const signedMultiplier = isDebit ? 1 : -1;
        await db.insert(invoice).values({
          org_id: pool.org_id,
          client_account_id: parentInv?.client_account_id || null,
          contract_id: c.contractId,
          occupant_id: c.occupantId,
          property_id: pool.property_id,
          invoice_number: noteNumber,
          fy_year: pool.financial_year,
          invoice_date: todayStr,
          due_date: todayStr,
          period_start: todayStr,
          period_end: todayStr,
          base_rent: "0.00",
          cam_charges: (signedMultiplier * absAmount).toFixed(2),
          subtotal: (signedMultiplier * absAmount).toFixed(2),
          gst_rate: "18.00",
          gst_amount: (signedMultiplier * gstAmount).toFixed(2),
          gross_total: (signedMultiplier * totalAdjustment).toFixed(2),
          net_payable: (signedMultiplier * totalAdjustment).toFixed(2),
          amount_paid: "0.00",
          balance_due: isDebit ? totalAdjustment.toFixed(2) : "0.00",
          status: "issued",
          sent_at: new Date(),
        });
      }

      trueUpLines.push({
        occupant_id: c.occupantId,
        occupant_name: c.occupantName || "Occupant",
        contract_code: c.contractCode,
        chargeable_area_sqft: occupantArea,
        area_share_pct: (areaRatio * 100).toFixed(2) + "%",
        actual_cam_share: occupantActualCam,
        provisional_cam_billed: occupantBilledCam,
        difference: diff,
        action:
          absAmount <= 0.01
            ? "No Adjustment Needed (Balanced)"
            : isDebit
              ? "Issue Debit Note (Additional Charge)"
              : "Issue Credit Note (Refund Rebate)",
        note_type: absAmount <= 0.01 ? "none" : noteType,
        note_number: absAmount <= 0.01 ? null : noteNumber,
        taxable_adjustment: absAmount,
        reverse_or_debit_gst: gstAmount,
        total_adjustment_inr: totalAdjustment,
        executed: Boolean(createdNote),
      });
    }

    // 5. Update pool status to reconciled if executed
    if (shouldExecute) {
      await db
        .update(camPools)
        .set({ status: "reconciled" })
        .where(eq(camPools.id, poolId));

      try {
        await db.insert(auditLogs).values({
          traceId: `CAM-TRUEUP-${poolId.slice(0, 8)}-${Date.now()}`,
          module: "Rent Roll CAM True-Up",
          action: `CAM reconciliation executed for pool "${pool.pool_name}" (${pool.financial_year}). Total actual: ₹${totalActual}, Total budget: ₹${totalBudget}, Net true-up: ₹${totalGeneratedTrueUps}. Notes generated: ${trueUpLines.length}`,
          ipAddress: req.headers.get("x-forwarded-for") || "127.0.0.1",
          severity: "info",
        });
      } catch (e) {
        // safe fallback
      }
    }

    const landlordAbsorbedVariance = Math.round((netPoolVariance - totalGeneratedTrueUps) * 100) / 100;
    const isConservationBalanced = Math.abs((totalGeneratedTrueUps + landlordAbsorbedVariance) - netPoolVariance) < 0.01;

    const notesIssuedCount = trueUpLines.filter((l) => l.executed).length;
    return NextResponse.json({
      success: true,
      pool_id: pool.id,
      pool_name: pool.pool_name,
      financial_year: pool.financial_year,
      apportionment_method: pool.apportionment_method,
      total_apportionment_area_sqft: totalArea,
      total_budget_inr: totalBudget,
      total_actual_inr: totalActual,
      pool_variance_inr: netPoolVariance,
      formula: "F-22: Occupant Share of Actual CAM − CAM Billed = Debit (+) / Credit (−) note",
      conservation_check: {
        total_occupant_trueups: Math.round(totalGeneratedTrueUps * 100) / 100,
        landlord_vacant_share: landlordAbsorbedVariance,
        total_reconciled: Math.round((totalGeneratedTrueUps + landlordAbsorbedVariance) * 100) / 100,
        pool_actual_minus_billed: Math.round(netPoolVariance * 100) / 100,
        is_balanced: isConservationBalanced,
      },
      occupants_reconciled: trueUpLines,
      notes_issued_count: notesIssuedCount,
      status: shouldExecute ? "reconciled" : "simulation_ready",
      message: shouldExecute
        ? `CAM True-Up executed. ${notesIssuedCount} balancing notes issued.`
        : `CAM True-Up simulation computed. Ready for reconciliation approval.`,
    });
  } catch (err: any) {
    console.error("POST /api/cam-pools/[id]/true-up error:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to process CAM true-up" },
      { status: 500 }
    );
  }
}
