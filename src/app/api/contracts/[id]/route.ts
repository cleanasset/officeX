import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  contract,
  contractSpace,
  contractCharge,
  rentStep,
  contractClause,
  concession,
  contractDocument,
  occupant,
  space,
  building,
  property,
  task,
} from "@/db/schema";
import { validateDepositBounds } from "@/db/validation";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_CONTRACT_WRITE_ROLES } from "@/lib/rent-roll/permissions";
import { writeRentRollAuditLog } from "@/lib/rent-roll/audit-helper";
import { sanitizeApiError } from "@/lib/rent-roll/sanitize-error";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { verifyApiAuth } from "@/lib/api-auth-guard";
import { applyContractAmendmentWithRecalculation } from "@/lib/rent-roll/contract-recalculation";
import { eq, and, sql, inArray } from "drizzle-orm";

/**
 * RR-CONT-01 & §S-22: Contract Detail
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json(
        { error: "Authentication required to access lease contract details" },
        { status: 401 }
      );
    }

    const auth = getAuthContext(req);
    const { id } = await params;

    const isValidUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id || "");
    if (!isValidUuid) {
      return NextResponse.json(
        {
          success: false,
          error: "Contract not yet added",
          message: "No active lease contract has been created for this space yet.",
        },
        { status: 404 }
      );
    }

    const [existing] = await db
      .select({
        contract: contract,
        occupant: occupant,
        space: space,
        building: building,
        property: property,
      })
      .from(contract)
      .leftJoin(occupant, eq(contract.occupant_id, occupant.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .where(
        and(
          eq(contract.id, id),
          sql`${contract.deleted_at} IS NULL`
        )
      );

    if (!existing) {
      return NextResponse.json(
        {
          success: false,
          error: "Contract not yet added",
          message: "No active lease contract has been created for this space yet.",
        },
        { status: 404 }
      );
    }

    // Verify organization or third-party DB delegation ownership
    const scope = await resolveWorkspaceDelegationScope(auth);
    const isOwnerOrAdmin = scope.canAccessPropertyRecord({
      recordOrgId: existing.contract.org_id,
      propertyId: existing.property?.id,
      occupantName: existing.occupant?.occupant_name,
      floorName: existing.space?.floor_name,
      spaceName: existing.space?.space_name,
    });

    if (!isOwnerOrAdmin) {
      return NextResponse.json({ error: "Access denied to this contract" }, { status: 403 });
    }

    // Strict occupant/tenant role isolation (§3.3 & §7.3)
    if (auth.role === "occupant" || auth.role === "tenant") {
      const isTheirContract =
        existing.contract.occupant_id === auth.userId ||
        Boolean(auth.userEmail && existing.occupant?.email && existing.occupant.email.toLowerCase() === auth.userEmail.toLowerCase());
      if (!isTheirContract) {
        return NextResponse.json({ error: "Access denied: You can only view your own contract" }, { status: 403 });
      }
    }

    // Scoped role check
    if (!scope.hasDelegatedAccess && !auth.isPortfolioRole && auth.clientAccountId && existing.contract.client_account_id !== auth.clientAccountId) {
      return NextResponse.json({ error: "Access denied to this client account" }, { status: 403 });
    }

    // Fetch related charges and rent steps
    const charges = await db
      .select()
      .from(contractCharge)
      .where(
        and(
          eq(contractCharge.contract_id, id),
          sql`${contractCharge.deleted_at} IS NULL`
        )
      );

    const chargeIds = charges.map(ch => ch.id);
    let steps: any[] = [];
    if (chargeIds.length > 0) {
      steps = await db
        .select()
        .from(rentStep)
        .where(
          and(
            inArray(rentStep.contract_charge_id, chargeIds),
            sql`${rentStep.deleted_at} IS NULL`
          )
        )
        .orderBy(rentStep.step_no);
    }

    // Fetch concessions
    const concessions = await db
      .select()
      .from(concession)
      .where(
        and(
          eq(concession.contract_id, id),
          sql`${concession.deleted_at} IS NULL`
        )
      );

    // Fetch clauses
    const clauses = await db
      .select()
      .from(contractClause)
      .where(
        and(
          eq(contractClause.contract_id, id),
          sql`${contractClause.deleted_at} IS NULL`
        )
      );

    // Fetch documents
    const documents = await db
      .select()
      .from(contractDocument)
      .where(
        and(
          eq(contractDocument.contract_id, id),
          sql`${contractDocument.deleted_at} IS NULL`
        )
      );

    // Fetch tasks/approvals
    const tasks = await db
      .select()
      .from(task)
      .where(
        and(
          eq(task.contract_id, id),
          sql`${task.deleted_at} IS NULL`
        )
      );

    // RR-06: Unpack structured landlord & tenant fields from metadata
    let occMeta: any = {};
    if (existing.occupant?.source_row_id && typeof existing.occupant.source_row_id === "string" && existing.occupant.source_row_id.startsWith("{")) {
      try { occMeta = JSON.parse(existing.occupant.source_row_id); } catch {}
    }

    let propMeta: any = {};
    if (existing.property?.source_row_id && typeof existing.property.source_row_id === "string" && existing.property.source_row_id.startsWith("{")) {
      try { propMeta = JSON.parse(existing.property.source_row_id); } catch {}
    }

    const structuredOccupant = existing.occupant ? {
      ...existing.occupant,
      cin: occMeta.cin_number || occMeta.cin || null,
      cin_number: occMeta.cin_number || occMeta.cin || null,
      signatory_name: occMeta.signatory_name || occMeta.signatory || null,
      signatory_designation: occMeta.signatory_designation || null,
      city: existing.occupant.city || occMeta.city || null,
      state: existing.occupant.state || occMeta.state || null,
      postal_code: existing.occupant.postal_code || occMeta.postal_code || occMeta.pincode || null,
      pincode: existing.occupant.postal_code || occMeta.postal_code || occMeta.pincode || null,
      industry_sector: existing.occupant.industry_sector || occMeta.industry_type || null,
      industry: existing.occupant.industry_sector || occMeta.industry_type || null,
    } : null;

    const structuredProperty = existing.property ? {
      ...existing.property,
      spv_name: propMeta.spv_name || null,
      pan: propMeta.pan || null,
      cin: propMeta.cin || null,
      gstin: propMeta.gstin || null,
      ownership_type: propMeta.ownership_type || null,
      primary_contact_name: propMeta.contact_name || null,
      primary_contact_phone: propMeta.contact_phone || null,
    } : null;

    return NextResponse.json({
      success: true,
      data: {
        ...existing.contract,
        occupant: structuredOccupant,
        space: existing.space,
        building: existing.building,
        property: structuredProperty,
        charges: charges.map(ch => ({
          ...ch,
          rent_steps: steps.filter(s => s.contract_charge_id === ch.id),
        })),
        concessions,
        clauses,
        documents,
        tasks,
      },
    });
  } catch (err: any) {
    console.error("Error fetching contract detail:", err);
    return NextResponse.json(
      { error: "Failed to fetch contract", message: sanitizeApiError(err, "Failed to fetch contract") },
      { status: 500 }
    );
  }
}

/**
 * RR-CONT-02: Edit Contract
 * - Only maker or approver can edit (§5.14 roles)
 * - Editing creates new version (version counter increments)
 * - On edit: approval_status resets to draft
 */
export async function PATCH(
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
      return NextResponse.json({ error: "Authentication required to update contract" }, { status: 401 });
    }

    const auth = getAuthContext(req);
    const cookieAuth = verifyApiAuth(req);
    const isSuperAdminCaller = Boolean(
      cookieAuth.authenticated &&
      cookieAuth.isAdmin &&
      auth.isAuthenticated &&
      auth.isSuperAdmin
    );

    const { id } = await params;
    const body = await req.json();

    const scope = await resolveWorkspaceDelegationScope(auth);

    const [existingRow] = await db
      .select({
        contract: contract,
        occupantName: occupant.occupant_name,
        floorName: space.floor_name,
        spaceName: space.space_name,
        propertyId: property.id,
      })
      .from(contract)
      .leftJoin(occupant, eq(contract.occupant_id, occupant.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .where(and(eq(contract.id, id), sql`${contract.deleted_at} IS NULL`));

    if (!existingRow) {
      return NextResponse.json({ error: "Contract not found" }, { status: 404 });
    }

    const existing = existingRow.contract;
    const isAuthorized =
      isSuperAdminCaller ||
      scope.canAccessPropertyRecord({
        recordOrgId: existing.org_id,
        propertyId: existingRow.propertyId,
        occupantName: existingRow.occupantName,
        floorName: existingRow.floorName,
        spaceName: existingRow.spaceName,
      });

    if (!isAuthorized) {
      return NextResponse.json({ error: "Access denied to this contract" }, { status: 403 });
    }

    // Lock saved / executed / approved contracts against direct non-admin edits
    const isSavedLocked =
      existing.contract_status !== "draft" || existing.approval_status === "approved";

    if (isSavedLocked && !isSuperAdminCaller) {
      return NextResponse.json(
        {
          error:
            "Saved contracts are locked against direct edits. Please submit a Contract Amendment Request for OfficeX Admin approval.",
          code: "ADMIN_APPROVAL_REQUIRED",
        },
        { status: 403 }
      );
    }

    // Check delegated PM leaseIssuance & concessionLimit restrictions on draft contract edits
    if (!isSuperAdminCaller) {
      const { resolvePropertyRightsForScope } = await import("@/lib/rent-roll/delegation-access");
      const pmRights = resolvePropertyRightsForScope(scope, {
        propertyId: existingRow.propertyId,
        recordOrgId: existing.org_id,
        isSuperAdmin: auth.isSuperAdmin,
      });
      if (pmRights?.leaseIssuance === "restricted") {
        return NextResponse.json(
          { error: "Restricted: Lease Agreement Issuance is disabled by the Property Owner." },
          { status: 403 }
        );
      }
      if (pmRights && Array.isArray(body.concessions)) {
        for (const conc of body.concessions) {
          const cType = String(conc.concession_type || "rent_free").toLowerCase();
          const cVal = Number(conc.concession_value || 0);
          if (pmRights.concessionLimit <= 0) {
            return NextResponse.json(
              { error: "Restricted: Lease concessions are disabled for delegated role (limit 0%)." },
              { status: 403 }
            );
          }
          if (cType === "percentage_discount" && cVal > pmRights.concessionLimit + 0.0001) {
            return NextResponse.json(
              { error: `Concession (${cVal}%) exceeds your delegated maximum concession limit of ${pmRights.concessionLimit}%.` },
              { status: 403 }
            );
          }
        }
      }
    }

    // Role check for draft contracts
    const isMaker = existing.created_by === auth.userId;
    const canEdit =
      isSuperAdminCaller ||
      isMaker ||
      hasAllowedRole(auth, RR_CONTRACT_WRITE_ROLES);
    if (!canEdit) {
      return NextResponse.json(
        { error: "Permission denied: Only maker or authorized approver can edit this contract" },
        { status: 403 }
      );
    }

    // Deposit bounds check
    if (body.deposit_amount_inr !== undefined) {
      const depVal = validateDepositBounds(Number(body.deposit_amount_inr));
      if (!depVal.isValid) {
        return NextResponse.json({ error: "Deposit validation failed", details: depVal.errors }, { status: 422 });
      }
    }

    // Cascade recalculation across contract, source_row_id metadata, concessions, charges & rent steps
    const applied = await applyContractAmendmentWithRecalculation({
      contractId: id,
      amendment: {
        start_date: body.start_date,
        end_date: body.end_date,
        commencement_date: body.commencement_date,
        fitout_days: body.fitout_days ?? body.fitout_period_days,
        cam_payable_during_fitout: body.cam_payable_during_fitout,
        lock_in_months: body.lock_in_months,
        lock_in_commencement: body.lock_in_commencement,
        notice_period_days: body.notice_period_days,
        escalation_pct: body.escalation_pct ?? body.escalation_value,
        escalation_frequency: body.escalation_frequency,
        escalation_anchor: body.escalation_anchor,
        payment_terms: body.payment_terms,
        stamp_duty_sharing: body.stamp_duty_sharing,
        car_parking_slots: body.car_parking_slots,
        two_wheeler_slots: body.two_wheeler_slots,
        deposit_amount_inr: body.deposit_amount_inr !== undefined ? Number(body.deposit_amount_inr) : undefined,
        deposit_status: body.deposit_status,
        remarks: body.remarks,
      },
      actorUserId: auth.userId || null,
      approvedByLabel: isSuperAdminCaller ? (auth.userEmail || "OfficeX Super Admin") : (auth.userEmail || auth.role),
      ipAddress: req.headers.get("x-forwarded-for"),
    });

    if (!applied.ok) {
      return NextResponse.json(
        { error: applied.error, details: "details" in applied ? applied.details : undefined },
        { status: applied.status }
      );
    }

    // If contract was still a draft prior to this edit by non-admin, preserve draft approval workflow
    let finalContract = applied.contract;
    if (!isSuperAdminCaller && !isSavedLocked) {
      const [reDrafted] = await db
        .update(contract)
        .set({
          contract_type: body.contract_type ?? existing.contract_type,
          billing_model: body.billing_model ?? existing.billing_model,
          approval_status: "draft",
          contract_status: "draft",
          updated_at: new Date(),
        })
        .where(eq(contract.id, id))
        .returning();
      if (reDrafted) finalContract = reDrafted;
    }

    await writeRentRollAuditLog({
      orgId: finalContract.org_id,
      actorEmail: auth.userEmail,
      actorRole: auth.role,
      leaseId: finalContract.id,
      entityName: `contract:${finalContract.contract_code}`,
      action: "UPDATE_CONTRACT",
      newValues: { version: applied.next.version, contract_status: finalContract.contract_status },
    });

    return NextResponse.json({
      success: true,
      message: `Contract updated to version ${applied.next.version} with full schedule recalculation.`,
      contract: finalContract,
      previous: applied.previous,
      next: applied.next,
      cascaded: applied.cascaded,
    });
  } catch (err: any) {
    console.error("Error updating contract:", err);
    return NextResponse.json(
      { error: "Failed to update contract", message: sanitizeApiError(err, "Failed to update contract") },
      { status: 500 }
    );
  }
}

/**
 * Delete draft contract only
 */
export async function DELETE(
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
      return NextResponse.json({ error: "Authentication required to delete contract" }, { status: 401 });
    }

    const auth = getAuthContext(req);
    if (!hasAllowedRole(auth, RR_CONTRACT_WRITE_ROLES)) {
      return NextResponse.json({ error: "Forbidden: Insufficient permissions to delete draft contracts" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const { id } = await params;

    const [existing] = await db
      .select()
      .from(contract)
      .where(
        and(
          eq(contract.id, id),
          sql`${contract.deleted_at} IS NULL`
        )
      );

    let propIdForScope: string | null = null;
    if (existing?.space_id) {
      const { space: spTbl, building: bTbl } = await import("@/db/schema");
      const [sRow] = await db
        .select({ propertyId: bTbl.property_id })
        .from(spTbl)
        .leftJoin(bTbl, eq(spTbl.building_id, bTbl.id))
        .where(eq(spTbl.id, existing.space_id))
        .limit(1);
      propIdForScope = sRow?.propertyId || null;
    }

    if (!existing || (!auth.isSuperAdmin && !scope.canAccessPropertyRecord({ recordOrgId: existing.org_id, propertyId: propIdForScope }))) {
      return NextResponse.json({ error: "Contract not found" }, { status: 404 });
    }

    const { resolvePropertyRightsForScope } = await import("@/lib/rent-roll/delegation-access");
    const pmRights = resolvePropertyRightsForScope(scope, {
      propertyId: propIdForScope,
      recordOrgId: existing.org_id,
      isSuperAdmin: auth.isSuperAdmin,
    });
    if (pmRights?.leaseIssuance === "restricted") {
      return NextResponse.json(
        { error: "Restricted: Lease Agreement management is disabled by the Property Owner." },
        { status: 403 }
      );
    }

    if (existing.contract_status !== "draft") {
      return NextResponse.json(
        { error: "Only draft contracts can be deleted." },
        { status: 400 }
      );
    }

    await db
      .update(contract)
      .set({
        deleted_at: new Date(),
        updated_by: auth.userId,
      })
      .where(eq(contract.id, id));

    await writeRentRollAuditLog({
      orgId: existing.org_id,
      actorEmail: auth.userEmail,
      actorRole: auth.role,
      leaseId: existing.id,
      entityName: `contract:${existing.contract_code}`,
      action: "DELETE_CONTRACT",
      oldValues: { contract_status: existing.contract_status },
    });

    return NextResponse.json({
      success: true,
      message: "Draft contract deleted successfully",
    });
  } catch (err: any) {
    console.error("Error deleting contract:", err);
    return NextResponse.json(
      { error: "Failed to delete contract", message: sanitizeApiError(err, "Failed to delete contract") },
      { status: 500 }
    );
  }
}
