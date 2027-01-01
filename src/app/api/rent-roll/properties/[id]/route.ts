import { isValidUuid } from "@/lib/rent-roll/uuid";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { property, building, space, contract, occupant, properties, invoice, contractCharge } from "@/db/schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_PROPERTY_WRITE_ROLES, RR_OWNER_ADMIN_ROLES } from "@/lib/rent-roll/permissions";
import { writeRentRollAuditLog } from "@/lib/rent-roll/audit-helper";
import { sanitizeApiError } from "@/lib/rent-roll/sanitize-error";
import {
  mergePropertyDelegationMeta,
  parsePropertyDelegationMeta,
  resolveWorkspaceDelegationScope,
} from "@/lib/rent-roll/delegation-access";
import { deactivateOrphanedPropertyOccupants } from "@/lib/rent-roll/deactivate-property-occupants";
import { eq, and, sql, inArray, ne, or } from "drizzle-orm";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const scope = await resolveWorkspaceDelegationScope(auth);
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const url = new URL(req.url);
    const isImpactCheck = url.searchParams.get("action") === "impact";

    const [p] = await db
      .select()
      .from(property)
      .where(and(eq(property.id, id), sql`${property.deleted_at} IS NULL`));

    if (
      !p ||
      !scope.canAccessPropertyRecord({ recordOrgId: p.org_id, propertyId: p.id })
    ) {
      return NextResponse.json({ error: "Property not found" }, { status: 404 });
    }

    if (isImpactCheck) {
      // Find all buildings and spaces under this property
      const bldgs = await db
        .select({ id: building.id, name: building.building_name })
        .from(building)
        .where(and(eq(building.property_id, id), sql`${building.deleted_at} IS NULL`));

      const bldgIds = bldgs.map((b) => b.id);
      let sps: any[] = [];
      let activeContracts: any[] = [];

      if (bldgIds.length > 0) {
        sps = await db
          .select({ id: space.id, space_name: space.space_name })
          .from(space)
          .where(and(inArray(space.building_id, bldgIds), sql`${space.deleted_at} IS NULL`));

        const spIds = sps.map((s) => s.id);
        if (spIds.length > 0) {
          activeContracts = await db
            .select({
              id: contract.id,
              contract_code: contract.contract_code,
              status: contract.contract_status,
              space_id: contract.space_id,
              occupant_id: contract.occupant_id,
              occupant_name: occupant.occupant_name,
              occupant_email: occupant.email,
            })
            .from(contract)
            .leftJoin(occupant, eq(contract.occupant_id, occupant.id))
            .where(
              and(
                inArray(contract.space_id, spIds),
                sql`${contract.deleted_at} IS NULL`,
                ne(contract.contract_status, "terminated")
              )
            );
        }
      }

      return NextResponse.json({
        success: true,
        impact: {
          has_impact: activeContracts.length > 0,
          active_contracts_count: activeContracts.length,
          buildings_count: bldgs.length,
          spaces_count: sps.length,
          contracts: activeContracts.map((c) => ({
            id: c.id,
            code: c.contract_code,
            tenant_name: c.occupant_name || "Commercial Occupant",
            tenant_email: c.occupant_email || "",
            status: c.status,
          })),
        },
      });
    }

    return NextResponse.json({ success: true, data: p });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to fetch property", message: sanitizeApiError(err, "Failed to fetch property") }, { status: 500 });
  }
}

export async function PATCH(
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
    if (!hasAllowedRole(auth, RR_PROPERTY_WRITE_ROLES)) {
      return NextResponse.json({ error: "Forbidden: Insufficient permissions to update property" }, { status: 403 });
    }
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const body = await req.json();

    const [existing] = await db
      .select()
      .from(property)
      .where(
        and(
          eq(property.id, id),
          auth.isSuperAdmin ? sql`1=1` : eq(property.org_id, auth.orgId),
          sql`${property.deleted_at} IS NULL`
        )
      )
      .limit(1);

    if (!existing) {
      return NextResponse.json({ error: "Property not found or owner authorization required" }, { status: 404 });
    }

    const hasDelegationPayload =
      body.has_delegated_manager !== undefined ||
      body.manager_name !== undefined ||
      body.manager_email !== undefined ||
      body.manager_phone !== undefined ||
      body.manager_type !== undefined ||
      body.manager_rights !== undefined ||
      body.delegation_scope !== undefined ||
      body.managed_tenant_names !== undefined ||
      body.managed_floors !== undefined ||
      body.settlement_type !== undefined ||
      body.fee_rate_pct !== undefined ||
      body.rights_config !== undefined ||
      body.clear_delegation === true;

    if (
      hasDelegationPayload &&
      !auth.isSuperAdmin &&
      !hasAllowedRole(auth, RR_OWNER_ADMIN_ROLES) &&
      !["admin", "client_admin"].includes(auth.role)
    ) {
      return NextResponse.json(
        { error: "Forbidden: Only the property owner or Super Admin can modify property delegation settings" },
        { status: 403 }
      );
    }

    const mergedMeta = hasDelegationPayload
      ? mergePropertyDelegationMeta(existing.source_row_id, {
          has_delegated_manager: body.has_delegated_manager,
          manager_name: body.manager_name,
          manager_email: body.manager_email,
          manager_phone: body.manager_phone,
          manager_type: body.manager_type,
          manager_rights: body.manager_rights,
          delegation_scope: body.delegation_scope,
          managed_tenant_names: body.managed_tenant_names,
          managed_floors: body.managed_floors,
          settlement_type: body.settlement_type,
          fee_rate_pct: body.fee_rate_pct,
          rights_config: body.rights_config,
          clear_delegation: body.clear_delegation,
        })
      : null;

    const [updated] = await db
      .update(property)
      .set({
        property_name: body.property_name,
        address: body.address,
        city: body.city,
        state: body.state,
        postal_code: body.postal_code || body.pincode,
        total_leasable_area_sqft: body.total_leasable_area_sqft ? String(body.total_leasable_area_sqft) : undefined,
        total_leasable_seats: body.total_leasable_seats !== undefined ? Number(body.total_leasable_seats) : undefined,
        property_type: body.property_type,
        ...(mergedMeta ? { source_row_id: JSON.stringify(mergedMeta) } : {}),
        updated_by: auth.userId,
        updated_at: new Date(),
      })
      .where(eq(property.id, existing.id))
      .returning();

    const parsedUpdatedMeta = parsePropertyDelegationMeta(updated?.source_row_id);

    await writeRentRollAuditLog({
      orgId: updated.org_id,
      actorEmail: auth.userEmail,
      actorRole: auth.role,
      entityName: `property:${updated.property_code || updated.property_name}`,
      action: "UPDATE_PROPERTY",
      newValues: { id: updated.id, property_name: updated.property_name, city: updated.city, state: updated.state },
    });

    return NextResponse.json({
      success: true,
      data: {
        ...updated,
        ...parsedUpdatedMeta,
      },
    });
  } catch (err: any) {
    console.error("PATCH /api/rent-roll/properties/[id] error:", err);
    return NextResponse.json({ error: "Failed to update property", message: sanitizeApiError(err, "Failed to update property") }, { status: 500 });
  }
}

export async function DELETE(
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
    if (
      !auth.isSuperAdmin &&
      !hasAllowedRole(auth, RR_OWNER_ADMIN_ROLES) &&
      !["admin", "client_admin"].includes(auth.role)
    ) {
      return NextResponse.json(
        { error: "Forbidden: Only the property owner or Platform Super Admin can initiate property deletion" },
        { status: 403 }
      );
    }

    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const url = new URL(req.url);
    const action = url.searchParams.get("action");
    const cascadeConfirmed = url.searchParams.get("cascade_confirmed") === "true";
    const forceDelete = url.searchParams.get("force") === "true";

    const isPlatformAdmin = auth.isSuperAdmin;

    if (action === "approve_permanent" && !isPlatformAdmin) {
      return NextResponse.json(
        { error: "Forbidden: Only Platform Super Admin can approve permanent property deletion" },
        { status: 403 }
      );
    }

    // Action 1: Cancel pending deletion request
    if (action === "cancel") {
      const propRecord = await db
        .select({ id: property.id, org_id: property.org_id, source_row_id: property.source_row_id })
        .from(property)
        .where(
          and(
            eq(property.id, id),
            isPlatformAdmin ? sql`1=1` : eq(property.org_id, auth.orgId),
            sql`${property.deleted_at} IS NULL`
          )
        )
        .limit(1);

      if (propRecord.length === 0) {
        return NextResponse.json({ error: "Property not found" }, { status: 404 });
      }

      let meta: any = {};
      if (propRecord[0].source_row_id && typeof propRecord[0].source_row_id === "string" && propRecord[0].source_row_id.startsWith("{")) {
        try { meta = JSON.parse(propRecord[0].source_row_id); } catch {}
      }
      delete meta.pending_deletion;
      delete meta.requested_by;
      delete meta.requested_at;
      delete meta.reason;
      delete meta.active_contracts_count;

      await db
        .update(property)
        .set({
          source_row_id: JSON.stringify(meta),
          updated_at: new Date(),
          updated_by: auth.userId,
        })
        .where(and(eq(property.id, id), eq(property.org_id, propRecord[0].org_id)));

      return NextResponse.json({
        success: true,
        message: "Deletion request cancelled. Property restored to active status.",
      });
    }

    // Inspect property record (scoped to caller's org unless Platform Super Admin)
    const propRecord = await db
      .select({ id: property.id, org_id: property.org_id, name: property.property_name, source_row_id: property.source_row_id })
      .from(property)
      .where(
        and(
          eq(property.id, id),
          isPlatformAdmin ? sql`1=1` : eq(property.org_id, auth.orgId),
          sql`${property.deleted_at} IS NULL`
        )
      )
      .limit(1);

    if (propRecord.length === 0) {
      return NextResponse.json({ error: "Property not found" }, { status: 404 });
    }
    const targetOrgId = propRecord[0].org_id;

    // 1. Gather buildings and spaces
    const bldgs = await db
      .select({ id: building.id })
      .from(building)
      .where(eq(building.property_id, id));

    const bldgIds = bldgs.map((b) => b.id);
    let activeContracts: any[] = [];
    let spIds: string[] = [];

    if (bldgIds.length > 0) {
      const sps = await db
        .select({ id: space.id })
        .from(space)
        .where(inArray(space.building_id, bldgIds));
      spIds = sps.map((s) => s.id);

      if (spIds.length > 0) {
        activeContracts = await db
          .select({
            id: contract.id,
            contract_code: contract.contract_code,
            occupant_id: contract.occupant_id,
            occupant_name: occupant.occupant_name,
          })
          .from(contract)
          .leftJoin(occupant, eq(contract.occupant_id, occupant.id))
          .where(
            and(
              inArray(contract.space_id, spIds),
              sql`${contract.deleted_at} IS NULL`,
              ne(contract.contract_status, "terminated")
            )
          );
      }
    }

    // Commercial Property Governance Protocol:
    // Permanent deletion requires Platform Super Admin permission.
    // Non-super-admin owners submit to the "Pending Deletions & Approvals" Admin governance queue.
    const allowPermanentDelete =
      isPlatformAdmin && (action === "approve_permanent" || forceDelete || cascadeConfirmed);

    if (!allowPermanentDelete) {
      let meta: any = {};
      if (propRecord[0].source_row_id && typeof propRecord[0].source_row_id === "string" && propRecord[0].source_row_id.startsWith("{")) {
        try { meta = JSON.parse(propRecord[0].source_row_id); } catch {}
      }
      meta.pending_deletion = true;
      meta.requested_by = auth.userEmail || auth.userId || "User";
      meta.requested_at = new Date().toISOString();
      meta.reason = activeContracts.length > 0
        ? `Deletion requested with ${activeContracts.length} active lease contract(s)`
        : "User requested property deletion (Held in governance queue for Admin approval)";
      meta.active_contracts_count = activeContracts.length;

      await db
        .update(property)
        .set({
          source_row_id: JSON.stringify(meta),
          updated_at: new Date(),
          updated_by: auth.userId,
        })
        .where(and(eq(property.id, id), eq(property.org_id, targetOrgId)));

      return NextResponse.json({
        success: true,
        pending_approval: true,
        message: `Deletion request submitted. Property "${propRecord[0].name}" has been moved to the "Pending Deletions & Approvals" tab for Admin governance review.`,
      });
    }

    // 3. Deactivate all active tenant contracts associated with this property and cancel invoices
    const activeContractIds = activeContracts.map((c) => c.id);
    const invoiceConditions = [eq(invoice.property_id, id)];
    if (activeContractIds.length > 0) {
      invoiceConditions.push(inArray(invoice.contract_id, activeContractIds));
    }
    await db
      .update(invoice)
      .set({
        status: "cancelled",
        balance_due: "0.00",
        updated_at: new Date(),
      })
      .where(and(or(...invoiceConditions), sql`${invoice.status} IN ('draft', 'issued', 'overdue')`));

    if (spIds.length > 0 && activeContracts.length > 0) {
      await db
        .update(contract)
        .set({
          contract_status: "terminated",
          deleted_at: new Date(),
          updated_by: auth.userId,
          updated_at: new Date(),
        })
        .where(inArray(contract.space_id, spIds));

      await db
        .update(contractCharge)
        .set({
          deleted_at: new Date(),
          updated_at: new Date(),
        })
        .where(inArray(contractCharge.contract_id, activeContractIds));
    }

    // 3b. Cascade soft-delete occupants whose only leases/registrations belonged to this deleted property
    await deactivateOrphanedPropertyOccupants({
      propertyId: id,
      orgId: targetOrgId,
      affectedOccupantIds: activeContracts.map((c) => c.occupant_id),
    });

    // 4. Cascade delete spaces and buildings
    if (bldgIds.length > 0) {
      if (spIds.length > 0) {
        await db
          .update(space)
          .set({ deleted_at: new Date(), updated_by: auth.userId })
          .where(inArray(space.id, spIds));
      }

      await db
        .update(building)
        .set({ deleted_at: new Date(), updated_by: auth.userId })
        .where(inArray(building.id, bldgIds));
    }

    // 5. Soft-delete property in Rent Roll master
    await db
      .update(property)
      .set({ deleted_at: new Date(), updated_by: auth.userId })
      .where(and(eq(property.id, id), eq(property.org_id, targetOrgId)));

    // 6. Also delete from marketplace / SaaS properties table if present
    try {
      await db.delete(properties).where(eq(properties.id, id));
    } catch {}

    await writeRentRollAuditLog({
      orgId: targetOrgId,
      actorEmail: auth.userEmail,
      actorRole: auth.role,
      entityName: `property:${id}`,
      action: "DELETE_PROPERTY",
      oldValues: { id, terminated_contracts_count: activeContracts.length },
    });

    return NextResponse.json({
      success: true,
      message: `Property and ${activeContracts.length} associated tenant contract(s) have been deleted and deactivated successfully.`,
      terminated_contracts_count: activeContracts.length,
    });
  } catch (err: any) {
    console.error("DELETE /api/rent-roll/properties/[id] error:", err);
    return NextResponse.json({ error: "Failed to delete property", message: sanitizeApiError(err, "Failed to delete property") }, { status: 500 });
  }
}
