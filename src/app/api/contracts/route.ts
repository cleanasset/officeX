import { NextResponse } from "next/server";
import crypto from "crypto";
import { db } from "@/db";
import {
  contract,
  contractSpace,
  contractCharge,
  rentStep,
  contractClause,
  concession,
  occupant,
  space,
  building,
  property,
  task,
  users,
} from "@/db/schema";
import { writeRentRollAuditLog } from "@/lib/rent-roll/audit-helper";
import {
  validateRequiredFields,
  validateContractDates,
  validateSpaceOverlap,
  validateDepositBounds,
  validateChargeDates,
} from "@/db/validation";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { sanitizeApiError } from "@/lib/rent-roll/sanitize-error";
import { ensureTenantOrgRecord } from "@/lib/rent-roll/ensure-org";
import {
  resolveWorkspaceDelegationScope,
  resolvePropertyRightsForScope,
} from "@/lib/rent-roll/delegation-access";
import {
  addDaysYmd,
  addMonthsYmd,
  normalizeTdsPolicy,
  parseLocalYmd,
  roundInr,
} from "@/lib/rent-roll/billing/lease-financial-engine";
import { eq, and, sql, desc, or, ilike, ne, inArray } from "drizzle-orm";

/**
 * RR-CONT-01: Create Contract (Wizard Steps 1–7)
 */
export async function POST(req: Request) {
  try {
    const { validateCsrf } = await import("@/lib/csrf");
    const csrf = validateCsrf(req);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed" }, { status: 403 });
    }
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required to create a lease contract" }, { status: 401 });
    }

    const auth = getAuthContext(req);
    const ALLOWED_CONTRACT_CREATE_ROLES = new Set([
      "owner",
      "org_admin",
      "owner_principal",
      "client_principal",
      "asset_manager",
      "property_manager",
      "leasing_manager",
      "finance_manager",
      "finance_checker",
      "finance_controller",
      "finance",
      "super_admin",
    ]);
    if (!auth.isSuperAdmin && !ALLOWED_CONTRACT_CREATE_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Role cannot create lease contracts" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const body = await req.json();

    const matchedDelegatedProp = body.property_id
      ? scope.delegatedProperties.find((d) => d.propertyId === body.property_id)
      : undefined;
    const orgId =
      auth.isSuperAdmin && body.org_id
        ? body.org_id
        : matchedDelegatedProp?.ownerOrgId || auth.orgId;
    let clientAccountId =
      (auth.isSuperAdmin ? body.client_account_id : null) ||
      matchedDelegatedProp?.clientAccountId ||
      auth.clientAccountId;

    const ensured = await ensureTenantOrgRecord(orgId, clientAccountId, auth.userEmail);
    clientAccountId = ensured.clientAccountId;

    // Auto-resolve or provision space_id for multi-tenant and multi-floor contracts
    let targetSpaceId = body.space_id;
    if (!targetSpaceId && (body.property_id || body.building_id)) {
      const spaceConditions = [
        eq(space.org_id, orgId),
        sql`${space.deleted_at} IS NULL`,
      ];
      if (body.building_id) {
        spaceConditions.push(eq(space.building_id, body.building_id));
      }

      const existingSpaces = await db
        .select({
          spaceId: space.id,
          buildingId: space.building_id,
          spaceName: space.space_name,
          spaceCode: space.space_code,
          floorName: space.floor_name,
        })
        .from(space)
        .innerJoin(building, eq(space.building_id, building.id))
        .where(
          and(
            ...spaceConditions,
            body.property_id ? eq(building.property_id, body.property_id) : sql`1=1`
          )
        );

      const targetUnitName = (body.space_name || body.space_unit || "").trim();
      const targetFloorName = (body.floor_name || body.floor || "").trim();

      // Check for an existing space that matches requested unit name or is completely vacant
      let candidateSpaceId: string | null = null;
      for (const spc of existingSpaces) {
        const nameMatches = targetUnitName && spc.spaceName.toLowerCase() === targetUnitName.toLowerCase();

        // Check if this space already has an active overlapping contract
        const activeContractsOnSpace = await db
          .select({
            id: contract.id,
            start_date: contract.start_date,
            end_date: contract.end_date,
            contract_status: contract.contract_status,
          })
          .from(contract)
          .where(
            and(
              eq(contract.space_id, spc.spaceId),
              sql`${contract.contract_status} IN ('active', 'draft', 'future', 'notice_served', 'holding_over')`,
              sql`COALESCE(${contract.direction}::text, 'receivable') != 'payable'`,
              sql`COALESCE(${contract.contract_type}::text, 'lease') != 'head_lease'`,
              sql`${contract.deleted_at} IS NULL`
            )
          );

        const hasOverlap = activeContractsOnSpace.some((ac) => {
          const reqStart = new Date(body.start_date || new Date().toISOString());
          const reqEnd = new Date(body.end_date || new Date(Date.now() + 365 * 24 * 3600 * 1000).toISOString());
          const exStart = new Date(ac.start_date);
          const exEnd = new Date(ac.end_date);
          return reqStart <= exEnd && exStart <= reqEnd;
        });

        if (nameMatches && !hasOverlap) {
          candidateSpaceId = spc.spaceId;
          break;
        } else if (!targetUnitName && !hasOverlap && !candidateSpaceId) {
          candidateSpaceId = spc.spaceId;
        }
      }

      // If no space matched by name, check if there's an unused space in the building with 0 active contracts
      // (e.g. auto-provisioned placeholder like "Suite 101") to prevent duplicating square footage
      if (!candidateSpaceId && existingSpaces.length > 0) {
        for (const spc of existingSpaces) {
          const contractsCount = await db
            .select({ count: sql<number>`count(*)` })
            .from(contract)
            .where(
              and(
                eq(contract.space_id, spc.spaceId),
                sql`${contract.deleted_at} IS NULL`,
                sql`COALESCE(${contract.direction}::text, 'receivable') != 'payable'`,
                sql`COALESCE(${contract.contract_type}::text, 'lease') != 'head_lease'`,
                sql`${contract.contract_status} IN ('active', 'draft', 'future', 'notice_served', 'holding_over')`
              )
            );

          if (Number(contractsCount[0]?.count || 0) === 0) {
            candidateSpaceId = spc.spaceId;
            if (targetUnitName) {
              await db
                .update(space)
                .set({
                  space_name: targetUnitName,
                  floor_name: targetFloorName || null,
                  chargeable_area_sqft: body.area_sqft ? String(body.area_sqft) : undefined,
                  space_type: targetFloorName ? "floor" : "suite",
                  occupancy_status: "occupied",
                })
                .where(eq(space.id, spc.spaceId));
            }
            break;
          }
        }
      }

      if (candidateSpaceId) {
        targetSpaceId = candidateSpaceId;
      } else if (body.property_id || body.building_id) {
        // Find or provision building for this property
        let bldId = body.building_id;
        let propertyCode = "PR";
        let defaultArea = "5000";

        if (body.property_id) {
          const propRows = await db
            .select()
            .from(property)
            .where(eq(property.id, body.property_id))
            .limit(1);

          if (propRows.length > 0) {
            const p = propRows[0];
            // Authorize target property BEFORE creating any child building/space records
            if (
              !auth.isSuperAdmin &&
              !scope.canAccessPropertyRecord({ recordOrgId: p.org_id, propertyId: p.id })
            ) {
              return NextResponse.json(
                { error: "Forbidden: Target property is outside your authorized scope." },
                { status: 403 }
              );
            }
            propertyCode = p.property_code || "PR";
            defaultArea = String(p.total_leasable_area_sqft || 5000);

            if (!bldId) {
              const [existingBld] = await db
                .select({ id: building.id })
                .from(building)
                .where(and(eq(building.property_id, p.id), sql`${building.deleted_at} IS NULL`))
                .limit(1);

              if (existingBld) {
                bldId = existingBld.id;
              } else {
                const [newBld] = await db
                  .insert(building)
                  .values({
                    org_id: orgId,
                    client_account_id: clientAccountId,
                    property_id: p.id,
                    building_name: `${p.property_name} Tower 1`,
                    building_code: `BLD-${propertyCode}-01`,
                    total_area_sqft: p.total_leasable_area_sqft,
                  })
                  .returning();
                bldId = newBld.id;
              }
            }
          }
        }

        if (bldId) {
          // Verify target building belongs to an authorized property BEFORE inserting a space
          const [targetBld] = await db
            .select({ id: building.id, org_id: building.org_id, property_id: building.property_id })
            .from(building)
            .where(and(eq(building.id, bldId), sql`${building.deleted_at} IS NULL`))
            .limit(1);
          if (!targetBld) {
            return NextResponse.json({ error: "Target building not found." }, { status: 404 });
          }
          if (
            !auth.isSuperAdmin &&
            !scope.canAccessPropertyRecord({ recordOrgId: targetBld.org_id, propertyId: targetBld.property_id })
          ) {
            return NextResponse.json(
              { error: "Forbidden: Target building is outside your authorized scope." },
              { status: 403 }
            );
          }
          const assignedUnitName = targetUnitName || (targetFloorName ? `${targetFloorName} Suite` : `Suite ${Math.floor(100 + Math.random() * 900)}`);
          const spaceArea = body.area_sqft ? String(body.area_sqft) : defaultArea;

          const [newSpc] = await db
            .insert(space)
            .values({
              org_id: targetBld.org_id || orgId,
              client_account_id: clientAccountId,
              building_id: targetBld.id,
              space_name: assignedUnitName,
              space_code: `SPC-${propertyCode}-${Math.floor(100 + Math.random() * 900)}`,
              floor_name: targetFloorName || null,
              chargeable_area_sqft: spaceArea,
              occupancy_status: "occupied",
              is_leasable: true,
              space_type: targetFloorName ? "floor" : "suite",
            })
            .returning();

          targetSpaceId = newSpc.id;
        }
      }
    }

    // Normalize billing_model enum (must be area | seats | fixed | hybrid)
    const rawBillingModel = String(body.billing_model || "").toLowerCase();
    const normalizedBillingModel = rawBillingModel.includes("seat")
      ? "seats"
      : rawBillingModel.includes("fixed")
        ? "fixed"
        : rawBillingModel.includes("hybrid")
          ? "hybrid"
          : "area";

    const finalSpaceId = targetSpaceId || body.space_id;
    if (!finalSpaceId) {
      return NextResponse.json(
        { error: "Validation failed: A valid space (unit) must be selected for this lease contract." },
        { status: 422 }
      );
    }

    const isHeadLeasePayable =
      String(body.contract_type || "").toLowerCase() === "head_lease" ||
      String(body.direction || "").toLowerCase() === "payable";
    const masterLandlordName = String(body.master_landlord_name || "").trim();

    let finalOccupantId = body.occupant_id;
    if (!finalOccupantId && isHeadLeasePayable && masterLandlordName) {
      const targetOrgForLl = auth.isSuperAdmin && body.org_id ? String(body.org_id) : orgId;
      const hlOccCode = `LL-${crypto
        .createHash("sha1")
        .update(`${targetOrgForLl}|${masterLandlordName.toLowerCase()}`)
        .digest("hex")
        .slice(0, 8)
        .toUpperCase()}`;
      const [existingLl] = await db
        .select({ id: occupant.id })
        .from(occupant)
        .where(and(eq(occupant.org_id, targetOrgForLl), eq(occupant.occupant_code, hlOccCode)))
        .limit(1);
      if (existingLl) {
        finalOccupantId = existingLl.id;
      } else {
        const [newLl] = await db
          .insert(occupant)
          .values({
            org_id: targetOrgForLl,
            client_account_id: clientAccountId,
            occupant_code: hlOccCode,
            occupant_name: masterLandlordName,
            occupant_type: "company",
            occupant_status: "inactive",
            source_row_id: JSON.stringify({
              is_head_lease_landlord: true,
              property_id: body.property_id || null,
            }),
            created_by: auth.userId,
            updated_by: auth.userId,
          })
          .returning({ id: occupant.id });
        finalOccupantId = newLl.id;
      }
    }
    if (!finalOccupantId) {
      return NextResponse.json(
        {
          error: isHeadLeasePayable
            ? "Validation failed: Please enter the Master Landlord / Lessor name for this head lease."
            : "Validation failed: A valid tenant occupant must be selected for this lease contract.",
        },
        { status: 422 }
      );
    }

    const [spaceContext] = await db
      .select({
        property_id: property.id,
        property_org_id: property.org_id,
        floor_name: space.floor_name,
        space_name: space.space_name,
      })
      .from(space)
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .where(eq(space.id, finalSpaceId))
      .limit(1);

    const resolvedPropertyId = spaceContext?.property_id || body.property_id || null;
    const resolvedPropertyOrgId = spaceContext?.property_org_id || orgId;

    // Verify occupant belongs to the resolved property's org (prevent cross-tenant contract linking)
    const [occScopeCheck] = await db
      .select({ id: occupant.id, org_id: occupant.org_id })
      .from(occupant)
      .where(eq(occupant.id, finalOccupantId))
      .limit(1);
    if (!occScopeCheck || (!auth.isSuperAdmin && occScopeCheck.org_id !== resolvedPropertyOrgId && occScopeCheck.org_id !== orgId)) {
      return NextResponse.json(
        { error: "Forbidden: Selected occupant does not belong to target property organization." },
        { status: 403 }
      );
    }

    if (
      !auth.isSuperAdmin &&
      !scope.canAccessPropertyRecord({
        recordOrgId: resolvedPropertyOrgId,
        propertyId: resolvedPropertyId,
        floorName: spaceContext?.floor_name,
        spaceName: spaceContext?.space_name,
      })
    ) {
      return NextResponse.json(
        { error: "Forbidden: Target property or space is outside your authorized scope." },
        { status: 403 }
      );
    }

    const pmRights = resolvePropertyRightsForScope(scope, {
      propertyId: resolvedPropertyId,
      recordOrgId: resolvedPropertyOrgId,
      isSuperAdmin: auth.isSuperAdmin,
    });

    if (pmRights?.leaseIssuance === "restricted") {
      return NextResponse.json(
        { error: "Restricted: Lease Agreement Issuance is disabled by the Property Owner." },
        { status: 403 }
      );
    }

    // Enforce delegated PM concessionLimit on rent-free / percentage discount concessions
    if (pmRights) {
      const concList = Array.isArray(body.concessions) ? body.concessions : [];
      const bodyFitoutDays = Number(body.fitout_days || body.fitoutDays || 0);
      if (pmRights.concessionLimit <= 0 && (concList.length > 0 || bodyFitoutDays > 0)) {
        return NextResponse.json(
          { error: "Restricted: Lease concessions / rent-free fit-out waivers are disabled for delegated role (limit 0%)." },
          { status: 403 }
        );
      }
      for (const conc of concList) {
        const cType = String(conc.concession_type || "rent_free").toLowerCase();
        const cVal = Number(conc.concession_value || 0);
        if (
          (cType === "percentage_discount" || cType === "discount_percentage" || cType === "discount_pct") &&
          cVal > pmRights.concessionLimit + 0.0001
        ) {
          return NextResponse.json(
            { error: `Concession (${cVal}%) exceeds your delegated maximum concession limit of ${pmRights.concessionLimit}%.` },
            { status: 403 }
          );
        }
        if (
          ["rent_free", "fitout_period", "fitout", "fixed_deduction", "discount_amount"].includes(cType) &&
          pmRights.concessionLimit < 100
        ) {
          return NextResponse.json(
            { error: `Restricted: '${cType}' concession requires 100% concession authority or Owner approval (your limit is ${pmRights.concessionLimit}%).` },
            { status: 403 }
          );
        }
      }
    }

    const effectiveContractStatus =
      pmRights?.leaseIssuance === "requires_approval"
        ? "draft"
        : body.contract_status || "active";
    const effectiveApprovalStatus =
      pmRights?.leaseIssuance === "requires_approval"
        ? "submitted"
        : body.approval_status || (effectiveContractStatus === "draft" ? "draft" : "approved");

    const payload = {
      ...body,
      org_id: resolvedPropertyOrgId,
      client_account_id: clientAccountId,
      space_id: finalSpaceId,
      occupant_id: finalOccupantId,
      contract_code: body.contract_code || `LEAS-${Date.now().toString().slice(-6)}`,
      contract_type: body.contract_type || "lease",
      direction: body.direction || "receivable",
      billing_model: normalizedBillingModel,
      contract_status: effectiveContractStatus,
      approval_status: effectiveApprovalStatus,
      is_evergreen: body.is_evergreen ?? false,
      is_template: body.is_template ?? false,
      start_date: body.start_date || new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0],
      end_date: body.end_date || new Date(Date.now() + 365 * 24 * 3600 * 1000 * 3).toISOString().split("T")[0],
      version: 1,
      created_by: auth.userId,
      updated_by: auth.userId,
    };

    // Area Capacity Sanity Check: Leased area cannot exceed property leasable capacity
    if (finalSpaceId && body.area_sqft) {
      const [spcRow] = await db
        .select({
          spaceArea: space.chargeable_area_sqft,
          bldArea: building.total_area_sqft,
          propArea: property.total_leasable_area_sqft,
          propName: property.property_name,
        })
        .from(space)
        .leftJoin(building, eq(space.building_id, building.id))
        .leftJoin(property, eq(building.property_id, property.id))
        .where(eq(space.id, finalSpaceId))
        .limit(1);

      if (spcRow) {
        const propCap = Number(spcRow.propArea) || Number(spcRow.bldArea) || 0;
        const reqArea = Number(body.area_sqft) || 0;
        if (propCap > 0 && reqArea > propCap * 1.1) {
          return NextResponse.json(
            {
              error: `Contract area (${reqArea.toLocaleString()} Sq.Ft) cannot exceed total property capacity (${propCap.toLocaleString()} Sq.Ft).`,
            },
            { status: 422 }
          );
        }
      }
    }

    // 1. Validate required fields
    const reqValidation = validateRequiredFields("contract", payload);
    if (!reqValidation.isValid) {
      console.error("Contract validation failed:", reqValidation.errors, payload);
      return NextResponse.json(
        { error: "Validation failed", details: reqValidation.errors },
        { status: 422 }
      );
    }

    // 2. Validate dates (§5.5a Rule 1 & Rule 2)
    const dateValidation = validateContractDates({
      start_date: payload.start_date,
      end_date: payload.end_date,
      commencement_date: payload.commencement_date,
    });
    if (!dateValidation.isValid) {
      return NextResponse.json(
        { error: "Date validation failed", details: dateValidation.errors },
        { status: 422 }
      );
    }

    // 3. Validate deposit (§5.5a Rule 5)
    if (payload.deposit_amount_inr !== undefined && payload.deposit_amount_inr !== null) {
      const depValidation = validateDepositBounds(Number(payload.deposit_amount_inr));
      if (!depValidation.isValid) {
        return NextResponse.json(
          { error: "Deposit validation failed", details: depValidation.errors },
          { status: 422 }
        );
      }
    }

    // 4. Overlap & Seat Capacity Check on Space (RR-CONT-24, RR-33, RR-38)
    // Master Head-Leases (direction=payable) sit above member sub-leases and never block sub-leasing
    let spaceWorkstationsCap = 0;
    let existingAllocatedSeatsOnSpace = 0;
    let requestedSeatsCount = 0;

    if (payload.space_id && !isHeadLeasePayable) {
      const [targetSpaceRow] = await db
        .select({
          id: space.id,
          space_name: space.space_name,
          space_type: space.space_type,
          source_row_id: space.source_row_id,
        })
        .from(space)
        .where(eq(space.id, payload.space_id))
        .limit(1);

      if (targetSpaceRow?.source_row_id && targetSpaceRow.source_row_id.startsWith("{")) {
        try {
          const spMeta = JSON.parse(targetSpaceRow.source_row_id);
          spaceWorkstationsCap = Number(spMeta.workstations_count || spMeta.total_seats || 0) || 0;
        } catch {}
      }

      const requestedSeatCharge = Array.isArray(body.charges)
        ? body.charges.find(
            (ch: any) =>
              String(ch.calc_basis || "").toLowerCase() === "per_seat" ||
              ch.component === "base_rent"
          )
        : null;
      requestedSeatsCount =
        normalizedBillingModel === "seats"
          ? Number(
              requestedSeatCharge?.quantity_basis ||
                body.seat_count ||
                body.seats ||
                body.allocated_seats ||
                0
            ) || 0
          : 0;

      if (normalizedBillingModel === "seats") {
        if (requestedSeatsCount <= 0) {
          return NextResponse.json(
            {
              error: "Validation failed",
              details: [
                {
                  field: "seat_count",
                  message: "Seat-based lease requires a positive seat allocation (> 0).",
                },
              ],
            },
            { status: 422 }
          );
        }
        if (spaceWorkstationsCap > 0 && requestedSeatsCount > spaceWorkstationsCap) {
          return NextResponse.json(
            {
              error: `Seat capacity exceeded: Requested ${requestedSeatsCount} seats exceeds workstation capacity of ${spaceWorkstationsCap} desks on '${targetSpaceRow?.space_name || "Space"}'.`,
              details: [
                {
                  field: "seat_count",
                  message: `Seat allocation (${requestedSeatsCount}) cannot exceed max workstation capacity (${spaceWorkstationsCap}).`,
                },
              ],
            },
            { status: 422 }
          );
        }
      }

      const existingContracts = await db
        .select({
          id: contract.id,
          contract_code: contract.contract_code,
          start_date: contract.start_date,
          end_date: contract.end_date,
          contract_status: contract.contract_status,
          billing_model: contract.billing_model,
        })
        .from(contract)
        .where(
          and(
            eq(contract.org_id, orgId),
            eq(contract.space_id, payload.space_id),
            sql`${contract.deleted_at} IS NULL`,
            sql`COALESCE(${contract.direction}::text, 'receivable') != 'payable'`,
            sql`COALESCE(${contract.contract_type}::text, 'lease') != 'head_lease'`,
            ne(contract.contract_status, "terminated")
          )
        );

      const newStartDate = new Date(payload.start_date);
      const newEndDate = new Date(payload.end_date);
      const overlappingContracts = existingContracts.filter((ex) => {
        if (["terminated", "expired"].includes(ex.contract_status)) return false;
        const exStart = new Date(ex.start_date);
        const exEnd = new Date(ex.end_date);
        return newStartDate <= exEnd && exStart <= newEndDate;
      });

      const allExistingAreSeats =
        overlappingContracts.length > 0 &&
        overlappingContracts.every((ex) => String(ex.billing_model || "").toLowerCase() === "seats");

      if (normalizedBillingModel === "seats" && (overlappingContracts.length === 0 || allExistingAreSeats)) {
        if (overlappingContracts.length > 0) {
          if (spaceWorkstationsCap <= 0) {
            const overlapCheck = validateSpaceOverlap(existingContracts, {
              start_date: payload.start_date,
              end_date: payload.end_date,
            });
            return NextResponse.json(
              { error: "Space conflict", details: overlapCheck.errors },
              { status: 409 }
            );
          }

          const overlapIds = overlappingContracts.map((ex) => ex.id);
          const existingSeatCharges = await db
            .select({
              contract_id: contractCharge.contract_id,
              quantity_basis: contractCharge.quantity_basis,
              calc_basis: contractCharge.calc_basis,
            })
            .from(contractCharge)
            .where(
              and(
                inArray(contractCharge.contract_id, overlapIds),
                eq(contractCharge.calc_basis, "per_seat"),
                sql`${contractCharge.deleted_at} IS NULL`
              )
            );

          for (const sc of existingSeatCharges) {
            existingAllocatedSeatsOnSpace += Number(sc.quantity_basis || 0) || 0;
          }

          if (existingAllocatedSeatsOnSpace + requestedSeatsCount > spaceWorkstationsCap) {
            const availableSeats = Math.max(0, spaceWorkstationsCap - existingAllocatedSeatsOnSpace);
            return NextResponse.json(
              {
                error: `Desk capacity exceeded on '${targetSpaceRow?.space_name || "Desk Zone"}': Requesting ${requestedSeatsCount} seats, ${existingAllocatedSeatsOnSpace} already allocated (${availableSeats} of ${spaceWorkstationsCap} available).`,
                details: [
                  {
                    field: "seat_count",
                    message: `Requested ${requestedSeatsCount} seats exceeds ${availableSeats} available desks out of ${spaceWorkstationsCap}.`,
                  },
                ],
              },
              { status: 422 }
            );
          }
        }
      } else {
        const overlapCheck = validateSpaceOverlap(existingContracts, {
          start_date: payload.start_date,
          end_date: payload.end_date,
        });

        if (!overlapCheck.isValid) {
          return NextResponse.json(
            { error: "Space conflict", details: overlapCheck.errors },
            { status: 409 }
          );
        }
      }
    }

    // 5. Validate charges dates (§5.5a Rule 6)
    if (Array.isArray(body.charges)) {
      for (const ch of body.charges) {
        if (ch.start_date) {
          const chDateCheck = validateChargeDates(payload.start_date, ch.start_date);
          if (!chDateCheck.isValid) {
            return NextResponse.json(
              { error: "Charge date validation failed", details: chDateCheck.errors },
              { status: 422 }
            );
          }
        }
      }
    }

    // Normalize statutory TDS, fit-out, escalation anchor, and billing metadata
    const normalizedTdsPolicy = body.tds_policy
      ? normalizeTdsPolicy(body.tds_policy)
      : body.tds_applicable === false
        ? normalizeTdsPolicy({ enabled: false })
        : normalizeTdsPolicy({ enabled: true });

    const fitoutDays = Math.max(0, Math.trunc(Number(body.fitout_days) || 0));
    const camPayableDuringFitout = body.cam_payable_during_fitout === true;
    const escalationAnchor: "start" | "rcd" = body.escalation_anchor === "rcd" ? "rcd" : "start";
    const rcdDate =
      body.commencement_date ||
      (fitoutDays > 0 && parseLocalYmd(payload.start_date)
        ? addDaysYmd(payload.start_date, fitoutDays)
        : payload.start_date);

    const financialMeta = {
      tds_policy: normalizedTdsPolicy,
      fitout_days: fitoutDays,
      cam_payable_during_fitout: camPayableDuringFitout,
      rcd_date: rcdDate,
      billing_entity: body.billing_entity || null,
      payment_terms: body.payment_terms || null,
      stamp_duty_sharing: body.stamp_duty_sharing || null,
      escalation_anchor: escalationAnchor,
      escalation_pct: Number(body.escalation_value || payload.escalation_value || 0) || 0,
      escalation_frequency: body.escalation_frequency || "Annual",
      lock_in_months: body.lock_in_months ?? null,
      lock_in_end_date: body.lock_in_end_date || null,
      master_landlord_name: masterLandlordName || null,
      head_lease_area_sqft: isHeadLeasePayable ? Number(body.area_sqft || body.head_lease_area_sqft || 0) || null : null,
      base_rent_rate: body.base_rent_rate !== undefined ? Number(body.base_rent_rate) || 0 : undefined,
    };

    // Build statutory metadata remarks if provided
    const tdsLabel = normalizedTdsPolicy.enabled
      ? normalizedTdsPolicy.sectionNote ||
      `Applicable (Rent ${normalizedTdsPolicy.rentRatePercent}%, CAM ${normalizedTdsPolicy.camRatePercent}%)`
      : "No TDS / Exempt (0%)";
    const statutoryNotes = [
      body.registration_status ? `Registration: ${body.registration_status}` : null,
      body.stamp_duty_amount ? `Stamp Duty: ₹${body.stamp_duty_amount} (Borne by: ${body.stamp_duty_borne_by || "Shared"})` : null,
      `TDS: ${tdsLabel}`,
      fitoutDays > 0 ? `Fit-out: ${fitoutDays}d (CAM during fit-out: ${camPayableDuringFitout ? "Billed" : "Waived"})` : null,
    ].filter(Boolean).join(" | ");

    const combinedRemarks = [
      payload.remarks || payload.notes,
      statutoryNotes ? `[Statutory: ${statutoryNotes}]` : null,
    ].filter(Boolean).join("\n");

    // Optional Phase 2 parent head-lease validation
    let validatedParentContractId: string | null = null;
    let validatedRelationType: string | null = body.contract_relation_type ? String(body.contract_relation_type) : null;
    if (body.parent_contract_id && typeof body.parent_contract_id === "string") {
      const [parentRow] = await db
        .select({ id: contract.id, org_id: contract.org_id, contract_type: contract.contract_type, end_date: contract.end_date })
        .from(contract)
        .where(and(eq(contract.id, body.parent_contract_id), eq(contract.org_id, orgId), sql`${contract.deleted_at} IS NULL`))
        .limit(1);
      if (!parentRow) {
        return NextResponse.json({ error: "Parent head-lease contract not found in your organization." }, { status: 404 });
      }
      // RR-70: Sublease end date cannot exceed parent head-lease end date
      if (parentRow.end_date && payload.end_date && String(payload.end_date) > String(parentRow.end_date)) {
        return NextResponse.json(
          {
            error: `Sublease end date (${payload.end_date}) cannot exceed parent head-lease end date (${parentRow.end_date}).`,
          },
          { status: 400 }
        );
      }
      validatedParentContractId = parentRow.id;
      if (!validatedRelationType && parentRow.contract_type === "head_lease") {
        validatedRelationType = "sublease_of";
      }
    }

    // Insert Contract
    const [insertedContract] = await db
      .insert(contract)
      .values({
        org_id: orgId,
        client_account_id: clientAccountId,
        contract_code: payload.contract_code,
        contract_type: payload.contract_type,
        direction: payload.direction || "receivable",
        billing_model: payload.billing_model,
        contract_status: payload.contract_status,
        approval_status: payload.approval_status,
        occupant_id: payload.occupant_id,
        space_id: payload.space_id,
        start_date: payload.start_date,
        end_date: payload.end_date,
        commencement_date: rcdDate || payload.commencement_date || null,
        lock_in_period_days: payload.lock_in_period_days || (payload.lock_in_months ? payload.lock_in_months * 30 : 0),
        notice_period_days: payload.notice_period_days || 0,
        is_evergreen: payload.is_evergreen,
        is_template: payload.is_template,
        deposit_amount_inr: payload.deposit_amount_inr ? String(payload.deposit_amount_inr) : null,
        deposit_months: body.deposit_months !== undefined && body.deposit_months !== "" ? String(Number(body.deposit_months)) : null,
        top_up_on_escalation: Boolean(body.top_up_on_escalation),
        deposit_interest_rate_pct: body.deposit_interest_rate_pct !== undefined && body.deposit_interest_rate_pct !== "" ? String(Number(body.deposit_interest_rate_pct) || 0) : "0",
        deposit_interest_compounding: ["simple_annual", "compound_annual"].includes(String(body.deposit_interest_compounding || "")) ? String(body.deposit_interest_compounding) : "none",
        parent_contract_id: validatedParentContractId,
        contract_relation_type: validatedRelationType,
        deposit_status: payload.deposit_status || "pending",
        remarks: combinedRemarks || null,
        source_row_id: JSON.stringify(financialMeta),
        created_by: auth.userId,
        updated_by: auth.userId,
        version: 1,
      })
      .returning();

    // Link Space(s) in contract_space
    const allLinkedSpaceIds = new Set<string>();
    if (payload.space_id) allLinkedSpaceIds.add(payload.space_id);
    if (Array.isArray(body.space_ids) && body.space_ids.length > 0) {
      const requestedExtraIds = body.space_ids.map((s: any) => String(s || "").trim()).filter(Boolean);
      if (requestedExtraIds.length > 0) {
        const verifiedSpaces = await db
          .select({ id: space.id, org_id: space.org_id })
          .from(space)
          .where(inArray(space.id, requestedExtraIds));
        const allowedSpaceSet = new Set(
          verifiedSpaces
            .filter((vs) => auth.isSuperAdmin || vs.org_id === resolvedPropertyOrgId || vs.org_id === orgId)
            .map((vs) => vs.id)
        );
        for (const spId of requestedExtraIds) {
          if (allowedSpaceSet.has(spId)) allLinkedSpaceIds.add(spId);
        }
      }
    }

    for (const spId of allLinkedSpaceIds) {
      try {
        await db.insert(contractSpace).values({
          org_id: orgId,
          client_account_id: clientAccountId,
          contract_id: insertedContract.id,
          space_id: spId,
          created_by: auth.userId,
          updated_by: auth.userId,
        });
      } catch (linkErr) {
        console.warn(`[contract_space] Could not link space ${spId}:`, linkErr);
      }

      const todayStr = new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0];
      const totalSeatsAllocatedAfterThis = existingAllocatedSeatsOnSpace + requestedSeatsCount;
      const shouldKeepSharedDeskAvailable =
        normalizedBillingModel === "seats" &&
        spId === payload.space_id &&
        spaceWorkstationsCap > 0 &&
        totalSeatsAllocatedAfterThis < spaceWorkstationsCap;

      if (!isHeadLeasePayable && payload.start_date <= todayStr && !shouldKeepSharedDeskAvailable) {
        await db
          .update(space)
          .set({ occupancy_status: "occupied" })
          .where(eq(space.id, spId))
          .catch(() => { });
      }
    }

    // Insert Charges & Rent Steps
    if (Array.isArray(body.charges) && body.charges.length > 0) {
      for (const ch of body.charges) {
        const defaultSac =
          ch.hsn_sac ||
          (ch.invoice_group === "cam" || ch.component === "cam"
            ? "997221"
            : ch.component === "parking" || ch.component === "parking_slot"
              ? "9967"
              : "997212");

        const [insertedCharge] = await db
          .insert(contractCharge)
          .values({
            org_id: orgId,
            client_account_id: clientAccountId,
            contract_id: insertedContract.id,
            component: ch.component || "base_rent",
            calc_basis: ch.calc_basis || "per_area",
            rate: ch.rate ? String(ch.rate) : "0",
            rate_period: ch.rate_period || "month",
            quantity_basis: ch.quantity_basis ? String(ch.quantity_basis) : null,
            is_included: ch.is_included ?? false,
            is_recoverable: ch.is_recoverable ?? false,
            invoice_group: ch.invoice_group || "rent",
            hsn_sac: defaultSac,
            billing_mode: ch.billing_mode || "advance",
            start_date: ch.start_date || payload.start_date,
            end_date: ch.end_date || payload.end_date,
            created_by: auth.userId,
            updated_by: auth.userId,
          })
          .returning();

        let stepNo = 1;
        const chargeSteps =
          Array.isArray(ch.rent_steps) && ch.rent_steps.length > 0
            ? ch.rent_steps
            : (ch.component === "base_rent" || ch.invoice_group === "rent") &&
                Array.isArray(body.rent_steps) &&
                body.rent_steps.length > 0
              ? body.rent_steps
              : null;
        if (chargeSteps) {
          for (const st of chargeSteps) {
            await db.insert(rentStep).values({
              org_id: orgId,
              client_account_id: clientAccountId,
              contract_charge_id: insertedCharge.id,
              step_no: st.step_no || stepNo++,
              effective_date: st.effective_date,
              escalation_type: st.escalation_type || "percentage",
              rate: String(st.rate),
              escalation_value: st.escalation_value ? String(st.escalation_value) : null,
              cycle_months: st.cycle_months || 12,
              status: st.status || "scheduled",
              created_by: auth.userId,
              updated_by: auth.userId,
            });
          }
        } else if (
          (ch.component === "base_rent" || ch.invoice_group === "rent") &&
          (Number(body.escalation_value || payload.escalation_value || body.escalation_pct || 0) > 0 || body.has_escalation)
        ) {
          // RR-01: Auto-generate full rentStep schedule across the entire lease term
          const escPct = Number(body.escalation_value || payload.escalation_value || body.escalation_pct || 5);
          const initialRate = parseFloat(ch.rate || "0");
          const cycleMonths =
            body.escalation_frequency === "Quarterly" ? 3 :
              body.escalation_frequency === "Biannual" ? 24 :
                body.escalation_frequency === "Triennial" ? 36 : 12;

          const contractStart = payload.start_date;
          const contractEnd = payload.end_date;
          const todayStr = new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0];

          // Step 1: Base initial rate at lease start
          await db.insert(rentStep).values({
            org_id: orgId,
            client_account_id: clientAccountId,
            contract_charge_id: insertedCharge.id,
            step_no: stepNo++,
            effective_date: contractStart,
            escalation_type: "percentage",
            rate: String(initialRate),
            escalation_value: "0",
            cycle_months: cycleMonths,
            status: contractStart <= todayStr ? "applied" : "scheduled",
            created_by: auth.userId,
            updated_by: auth.userId,
          });

          // Subsequent stepped escalations (local YYYY-MM-DD arithmetic, anchor-aware)
          const escAnchorBase = escalationAnchor === "rcd" ? rcdDate : contractStart;
          let nextDateStr = body.escalation_start_date
            ? String(body.escalation_start_date).slice(0, 10)
            : addMonthsYmd(escAnchorBase, cycleMonths);

          let currentRate = initialRate;

          while (nextDateStr && nextDateStr <= contractEnd && stepNo <= 20) {
            currentRate = roundInr(currentRate * (1 + escPct / 100));
            const isDueOrPast = nextDateStr <= todayStr;

            await db.insert(rentStep).values({
              org_id: orgId,
              client_account_id: clientAccountId,
              contract_charge_id: insertedCharge.id,
              step_no: stepNo++,
              effective_date: nextDateStr,
              escalation_type: "percentage",
              rate: String(currentRate),
              escalation_value: String(escPct),
              cycle_months: cycleMonths,
              status: isDueOrPast ? "due" : "scheduled",
              created_by: auth.userId,
              updated_by: auth.userId,
            });

            nextDateStr = addMonthsYmd(nextDateStr, cycleMonths);
          }
        }
      }
    } else if (Number(payload.base_rent_rate || body.base_rent_rate || 0) > 0) {
      // Auto-provision canonical base rent contractCharge for billing & rent roll engines
      const rentRate = Number(payload.base_rent_rate || body.base_rent_rate);
      const [insertedCharge] = await db
        .insert(contractCharge)
        .values({
          org_id: orgId,
          client_account_id: clientAccountId,
          contract_id: insertedContract.id,
          component: "base_rent",
          calc_basis: "fixed",
          rate: String(rentRate),
          rate_period: "month",
          quantity_basis: "1",
          is_included: false,
          is_recoverable: false,
          invoice_group: "rent",
          billing_mode: "advance",
          start_date: payload.start_date,
          end_date: payload.end_date,
          created_by: auth.userId,
          updated_by: auth.userId,
        })
        .returning();

      // If escalation specified, provision full rentStep schedule for Escalation Calendar & Billing engines
      const escPct = Number(body.escalation_value || payload.escalation_value || body.escalation_pct || 0);
      if (escPct > 0) {
        let stepNo = 1;
        const cycleMonths =
          body.escalation_frequency === "Quarterly" ? 3 :
            body.escalation_frequency === "Biannual" ? 24 :
              body.escalation_frequency === "Triennial" ? 36 : 12;

        const contractStart = payload.start_date;
        const contractEnd = payload.end_date;
        const todayStr = new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0];

        // Step 1: Base initial rate at lease start
        await db.insert(rentStep).values({
          org_id: orgId,
          client_account_id: clientAccountId,
          contract_charge_id: insertedCharge.id,
          step_no: stepNo++,
          effective_date: contractStart,
          escalation_type: "percentage",
          rate: String(rentRate),
          escalation_value: "0",
          cycle_months: cycleMonths,
          status: contractStart <= todayStr ? "applied" : "scheduled",
          created_by: auth.userId,
          updated_by: auth.userId,
        });

        // Subsequent stepped escalations (local YYYY-MM-DD arithmetic, anchor-aware)
        const escAnchorBase = escalationAnchor === "rcd" ? rcdDate : contractStart;
        let nextDateStr = body.escalation_start_date
          ? String(body.escalation_start_date).slice(0, 10)
          : addMonthsYmd(escAnchorBase, cycleMonths);

        let currentRate = rentRate;

        while (nextDateStr && nextDateStr <= contractEnd && stepNo <= 20) {
          currentRate = roundInr(currentRate * (1 + escPct / 100));
          const isDueOrPast = nextDateStr <= todayStr;

          await db.insert(rentStep).values({
            org_id: orgId,
            client_account_id: clientAccountId,
            contract_charge_id: insertedCharge.id,
            step_no: stepNo++,
            effective_date: nextDateStr,
            escalation_type: "percentage",
            rate: String(currentRate),
            escalation_value: String(escPct),
            cycle_months: cycleMonths,
            status: isDueOrPast ? "due" : "scheduled",
            created_by: auth.userId,
            updated_by: auth.userId,
          });

          nextDateStr = addMonthsYmd(nextDateStr, cycleMonths);
        }
      }
    }

    // Insert Concessions (and auto-provision Rent-Free Fit-out concession when fitout_days > 0)
    if (Array.isArray(body.concessions) && body.concessions.length > 0) {
      for (const conc of body.concessions) {
        await db.insert(concession).values({
          org_id: orgId,
          client_account_id: clientAccountId,
          contract_id: insertedContract.id,
          concession_type: conc.concession_type || "rent_free",
          start_date: conc.start_date || payload.start_date,
          end_date: conc.end_date || payload.end_date,
          concession_value: String(conc.concession_value || 0),
          description: conc.description || null,
          created_by: auth.userId,
          updated_by: auth.userId,
        });
      }
    } else if (fitoutDays > 0 && parseLocalYmd(payload.start_date)) {
      const fitEndRaw = addDaysYmd(payload.start_date, fitoutDays - 1);
      const fitEndClamped = fitEndRaw > payload.end_date ? payload.end_date : fitEndRaw;
      await db.insert(concession).values({
        org_id: orgId,
        client_account_id: clientAccountId,
        contract_id: insertedContract.id,
        concession_type: "rent_free",
        start_date: payload.start_date,
        end_date: fitEndClamped,
        concession_value: "100",
        description: `Rent-free Fit-out Period (${fitoutDays} days)`,
        created_by: auth.userId,
        updated_by: auth.userId,
      });
    }

    // Insert Clauses
    if (Array.isArray(body.clauses)) {
      for (const cl of body.clauses) {
        await db.insert(contractClause).values({
          org_id: orgId,
          client_account_id: clientAccountId,
          contract_id: insertedContract.id,
          clause_type: cl.clause_type || "lock_in",
          clause_title: cl.clause_title || "Terms Clause",
          clause_text: cl.clause_text || "Standard contract clause",
          status: cl.status || "open",
          created_by: auth.userId,
          updated_by: auth.userId,
        });
      }
    }

    try {
      await writeRentRollAuditLog({
        orgId,
        actorEmail: auth.userEmail,
        actorRole: auth.role,
        leaseId: insertedContract.id,
        entityName: `Contract ${insertedContract.contract_code}`,
        action: "CONTRACT_CREATED",
        newValues: {
          contractId: insertedContract.id,
          billingModel: payload.billing_model,
          approvalStatus: payload.approval_status,
          source: "Contract Wizard",
        },
      });
    } catch {}

    return NextResponse.json({
      success: true,
      message: "Contract created successfully",
      contract: insertedContract,
    }, { status: 201 });
  } catch (err: any) {
    console.error("Error creating contract:", err);
    return NextResponse.json(
      { error: "Failed to create contract", message: sanitizeApiError(err, "Failed to create contract") },
      { status: 500 }
    );
  }
}

/**
 * RR-CONT-04 / §S-10: List Contracts with Filters & Multi-client Isolation
 */
export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required to view contracts" }, { status: 401 });
    }

    const auth = getAuthContext(req);
    const scope = await resolveWorkspaceDelegationScope(auth);
    const { searchParams } = new URL(req.url);

    const status = searchParams.get("status");
    const occupantId = searchParams.get("occupant_id");
    const propertyId = searchParams.get("property_id");
    const buildingId = searchParams.get("building_id");
    const spaceId = searchParams.get("space_id");
    const query = searchParams.get("query");
    const page = Math.max(1, parseInt(searchParams.get("page") || "1"));
    const limit = Math.min(1000, Math.max(1, parseInt(searchParams.get("limit") || "25")));
    const offset = (page - 1) * limit;
    const includeAllOrgs = searchParams.get("all_orgs") === "1" && auth.isSuperAdmin;

    const conditions = [
      includeAllOrgs
        ? sql`1=1`
        : scope.authorizedOrgIds.length > 0
          ? inArray(contract.org_id, scope.authorizedOrgIds)
          : eq(contract.org_id, auth.orgId),
      sql`${contract.deleted_at} IS NULL`,
    ];

    // Strict occupant/tenant role isolation (§3.3 & §7.3)
    if (auth.role === "occupant" || auth.role === "tenant") {
      const tenantMatch = await db
        .select({ id: occupant.id, org_id: occupant.org_id })
        .from(occupant)
        .where(
          and(
            sql`${occupant.deleted_at} IS NULL`,
            or(
              /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(auth.userId || "") ? eq(occupant.id, auth.userId) : sql`FALSE`,
              auth.userEmail ? ilike(occupant.email, auth.userEmail) : sql`FALSE`
            )!
          )
        );
      const tenantIds = tenantMatch.map((t) => t.id);
      if (tenantIds.length === 0) {
        return NextResponse.json({
          contracts: [],
          total: 0,
          page,
          limit,
        });
      }
      // Replace org_id condition with landlord orgs matched to this tenant's email/id
      const tenantOrgIds = Array.from(new Set(tenantMatch.map((t) => t.org_id).filter(Boolean)));
      conditions.splice(0, conditions.length, inArray(contract.occupant_id, tenantIds), sql`${contract.deleted_at} IS NULL`);
      if (tenantOrgIds.length > 0) {
        conditions.push(inArray(contract.org_id, tenantOrgIds));
      }
    }

    if (auth.role !== "occupant" && auth.role !== "tenant" && !scope.hasDelegatedAccess && !auth.isPortfolioRole && auth.clientAccountId) {
      conditions.push(eq(contract.client_account_id, auth.clientAccountId));
    } else if (auth.role !== "occupant" && auth.role !== "tenant" && searchParams.get("client_account_id")) {
      conditions.push(eq(contract.client_account_id, searchParams.get("client_account_id")!));
    }

    if (status && status !== "all") {
      conditions.push(eq(contract.contract_status, status as any));
    } else {
      conditions.push(sql`${contract.contract_status} != 'terminated'`);
    }
    const approvalStatus = searchParams.get("approval_status");
    if (approvalStatus && approvalStatus !== "all") {
      conditions.push(eq(contract.approval_status, approvalStatus as any));
    }
    if (occupantId) {
      conditions.push(eq(contract.occupant_id, occupantId));
    }
    if (spaceId) {
      conditions.push(eq(contract.space_id, spaceId));
    }
    if (query) {
      conditions.push(
        ilike(contract.contract_code, `%${query}%`)
      );
    }

    const contractsList = await db
      .select({
        contract: contract,
        occupant_name: occupant.occupant_name,
        occupant_code: occupant.occupant_code,
        occupant_type: occupant.occupant_type,
        occupant_email: occupant.email,
        space_name: space.space_name,
        space_code: space.space_code,
        floor_name: space.floor_name,
        chargeable_area_sqft: space.chargeable_area_sqft,
        total_seats: building.total_seats,
        building_name: building.building_name,
        property_id: property.id,
        property_name: property.property_name,
      })
      .from(contract)
      .leftJoin(occupant, eq(contract.occupant_id, occupant.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .where(
        and(
          ...conditions,
          sql`(${building.id} IS NULL OR ${building.deleted_at} IS NULL)`,
          sql`(${property.id} IS NULL OR ${property.deleted_at} IS NULL)`
        )
      )
      .orderBy(desc(contract.created_at))
      .limit(limit)
      .offset(offset);

    const scopedContractsList = contractsList.filter((item: any) => {
      if (propertyId && item.property_id && item.property_id !== propertyId) return false;
      if (buildingId && item.space_id && item.contract?.space_id && buildingId && item.contract?.space_id !== spaceId && !item.building_name) return true;
      // Tenants are already strictly filtered by occupant_id match above (their derived auth.orgId differs from landlord's org_id)
      if (auth.role === "occupant" || auth.role === "tenant") return true;
      return scope.canAccessPropertyRecord({
        recordOrgId: item.contract?.org_id,
        propertyId: item.property_id,
        occupantName: item.occupant_name,
        floorName: item.floor_name,
        spaceName: item.space_name,
      });
    });

    const scopedIds = scopedContractsList.map((item: any) => item.contract?.id).filter(Boolean) as string[];
    const rentByContract = new Map<string, number>();
    const camByContract = new Map<string, number>();
    const psfByContract = new Map<string, number>();

    if (scopedIds.length > 0) {
      const chargeRows = await db
        .select()
        .from(contractCharge)
        .where(and(inArray(contractCharge.contract_id, scopedIds), sql`${contractCharge.deleted_at} IS NULL`));

      const areaByContract = new Map<string, number>();
      for (const item of scopedContractsList) {
        areaByContract.set(item.contract.id, parseFloat(String(item.chargeable_area_sqft || "0")) || 0);
      }

      for (const ch of chargeRows) {
        if (ch.is_included) continue;
        const rate = parseFloat(String(ch.rate || "0")) || 0;
        const rawQty = parseFloat(String(ch.quantity_basis || "0")) || 0;
        const area = areaByContract.get(ch.contract_id) || 0;
        const basis = (ch.calc_basis || "").toLowerCase();
        const qty =
          basis === "per_area" || basis === "per_sqft"
            ? rawQty > 0 ? rawQty : area > 0 ? area : 1
            : basis === "fixed" || basis === "lump_sum" || basis === "per_seat" || basis === "per_slot"
              ? rawQty > 0 ? rawQty : 1
              : rawQty > 0 ? rawQty : 1;
        const monthly = ch.rate_period === "year" ? (rate * qty) / 12 : rate * qty;

        const comp = (ch.component || "").toLowerCase();
        const grp = (ch.invoice_group || "").toLowerCase();
        // RR-69: Skip turnover_rent / pct_of_turnover from base rent summing
        if (comp === "turnover_rent" || basis === "pct_of_turnover") continue;
        if (comp === "base_rent" || grp === "rent") {
          rentByContract.set(ch.contract_id, (rentByContract.get(ch.contract_id) || 0) + monthly);
          if (basis === "per_area" || basis === "per_sqft") {
            psfByContract.set(ch.contract_id, rate);
          }
        } else if (comp === "cam" || grp === "cam") {
          camByContract.set(ch.contract_id, (camByContract.get(ch.contract_id) || 0) + monthly);
        }
      }
    }

    // Get total count with matched table joins
    const [countResult] = await db
      .select({ count: sql<number>`count(*)` })
      .from(contract)
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .where(
        and(
          ...conditions,
          sql`(${building.id} IS NULL OR ${building.deleted_at} IS NULL)`,
          sql`(${property.id} IS NULL OR ${property.deleted_at} IS NULL)`
        )
      );

    // RR-81: Resolve real creator name/email from users table instead of raw UUID slices
    const creatorIds = Array.from(
      new Set(
        scopedContractsList
          .map((item: any) => item.contract?.created_by)
          .filter((id: unknown): id is string => typeof id === "string" && id.length > 0)
      )
    );
    const creatorMap = new Map<string, { name: string | null; email: string | null }>();
    if (creatorIds.length > 0) {
      try {
        const userRows = await db
          .select({ id: users.id, fullName: users.fullName, email: users.email })
          .from(users)
          .where(inArray(users.id, creatorIds));
        for (const u of userRows) {
          creatorMap.set(u.id, { name: u.fullName || null, email: u.email || null });
        }
      } catch {}
    }

    const formattedContracts = scopedContractsList.map((item: any) => {
      const creatorInfo = item.contract?.created_by ? creatorMap.get(item.contract.created_by) : undefined;
      let metaObj: Record<string, unknown> = {};
      if (item.contract?.source_row_id && typeof item.contract.source_row_id === "string" && item.contract.source_row_id.trim().startsWith("{")) {
        try { metaObj = JSON.parse(item.contract.source_row_id); } catch {}
      }
      let resolvedRent = Math.round(rentByContract.get(item.contract.id) || Number((item.contract as any)?.base_rent_rate || 0));
      if (resolvedRent === 0 && item.contract?.remarks) {
        const m = item.contract.remarks.match(/Base Rent:\s*₹?([0-9,]+)/i) || item.contract.remarks.match(/Rent:\s*₹?([0-9,]+)/i);
        if (m && m[1]) {
          resolvedRent = Number(m[1].replace(/,/g, "")) || 0;
        }
      }
      const resolvedCam = Math.round(camByContract.get(item.contract.id) || 0);
      return {
        ...item.contract,
        ...item,
        contract: {
          ...item.contract,
          contract_rent_inr: resolvedRent,
          security_deposit_inr: Number(item.contract?.deposit_amount_inr || 0),
        },
        base_rent_psf: psfByContract.get(item.contract.id) || undefined,
        monthly_base_rent: resolvedRent,
        monthly_cam: resolvedCam,
        base_rent_rate: resolvedRent,
        created_by_name: creatorInfo?.name || null,
        created_by_email: creatorInfo?.email || null,
        monthly_rent: resolvedRent,
        escalation_value: Number(metaObj.escalation_pct || 0) || undefined,
        rcd_date: (typeof metaObj.rcd_date === "string" && metaObj.rcd_date) || item.contract?.commencement_date || item.contract?.start_date,
        fitout_days: Number(metaObj.fitout_days || 0) || 0,
      };
    });

    const effectiveTotal = scope.hasDelegatedAccess ? formattedContracts.length : Number(countResult?.count || 0);

    return NextResponse.json({
      success: true,
      data: formattedContracts,
      pagination: {
        total: effectiveTotal,
        page,
        limit,
        totalPages: Math.ceil(effectiveTotal / limit),
      },
    });
  } catch (err: any) {
    console.error("Error fetching contracts:", err);
    return NextResponse.json(
      { error: "Failed to fetch contracts" },
      { status: 500 }
    );
  }
}
