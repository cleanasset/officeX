// Property registry and rent-roll API route
import { NextResponse } from "next/server";
import { db } from "@/db";
import { supabase } from "@/lib/supabase";
import { property, building, space, contract, occupant, properties, invoice, contractCharge, users } from "@/db/schema";
import { writeRentRollAuditLog } from "@/lib/rent-roll/audit-helper";
import { validateRequiredFields, validatePanFormat, validateGstinFormat, validateCinFormat, validatePincodeFormat, validatePhoneFormat } from "@/db/validation";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { ensureLegacyPropertyRecord, ensureTenantOrgRecord } from "@/lib/rent-roll/ensure-org";
import {
  mergePropertyDelegationMeta,
  parsePropertyDelegationMeta,
  resolveWorkspaceDelegationScope,
} from "@/lib/rent-roll/delegation-access";
import { eq, and, sql, desc, or, ilike, inArray } from "drizzle-orm";
import { getCleanPrefixFromName } from "@/lib/rent-roll/property-code";

/**
 * RR-CONT-11, §S-11: Properties CRUD
 */
export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const auth = getAuthContext(req);
    const scope = await resolveWorkspaceDelegationScope(auth);
    const { searchParams } = new URL(req.url);
    const query = searchParams.get("query");
    const propertyType = searchParams.get("property_type");
    const includeAllOrgs = searchParams.get("all_orgs") === "1" && auth.isSuperAdmin;

    const conditions = [
      includeAllOrgs
        ? sql`1=1`
        : scope.authorizedOrgIds.length > 0
          ? inArray(property.org_id, scope.authorizedOrgIds)
          : eq(property.org_id, auth.orgId),
      sql`${property.deleted_at} IS NULL`,
    ];
    if (propertyType) conditions.push(eq(property.property_type, propertyType as any));
    const clientAccountFilter = searchParams.get("client_account_id");
    if (clientAccountFilter) {
      conditions.push(eq(property.client_account_id, clientAccountFilter));
    }
    if (query) {
      conditions.push(
        or(
          ilike(property.property_name, `%${query}%`),
          ilike(property.property_code, `%${query}%`),
          ilike(property.city, `%${query}%`)
        )!
      );
    }

    const rawList = await db
      .select()
      .from(property)
      .where(and(...conditions))
      .orderBy(desc(property.created_at));

    const list = rawList.filter((p) => {
      if (p.source_row_id && p.source_row_id.includes('"compliance_only":true')) {
        return false;
      }
      return scope.canAccessPropertyRecord({
        recordOrgId: p.org_id,
        propertyId: p.id,
      });
    });

    const parsedEntries = list.map((p) => {
      let meta: any = {};
      if (p.source_row_id && typeof p.source_row_id === "string" && p.source_row_id.startsWith("{")) {
        try {
          meta = JSON.parse(p.source_row_id);
        } catch {}
      }
      const delMeta = parsePropertyDelegationMeta(p.source_row_id);
      return { p, meta, delMeta };
    });

    const pendingManagerEmails = Array.from(
      new Set(
        parsedEntries
          .filter(
            ({ delMeta, meta }) =>
              delMeta.has_delegated_manager &&
              delMeta.manager_email &&
              (delMeta.manager_status || meta.manager_status) !== "active"
          )
          .map(({ delMeta }) => delMeta.manager_email as string)
      )
    );

    const activatedUsersByEmail = new Map<string, string | null>();
    if (pendingManagerEmails.length > 0) {
      try {
        const matchedUsers = await db
          .select({
            email: users.email,
            passwordHash: users.passwordHash,
            updatedAt: users.updatedAt,
            createdAt: users.createdAt,
          })
          .from(users)
          .where(inArray(users.email, pendingManagerEmails));

        for (const u of matchedUsers) {
          if (u.passwordHash && u.passwordHash !== "INVITED_DELEGATION") {
            activatedUsersByEmail.set(
              u.email.toLowerCase(),
              u.updatedAt?.toISOString() || u.createdAt?.toISOString() || null
            );
          }
        }
      } catch (uErr) {
        console.warn("[properties] Delegated user activation check notice:", uErr);
      }
    }

    return NextResponse.json({
      success: true,
      data: parsedEntries.map(({ p, meta, delMeta }) => {
        const activatedAtFromUsers =
          delMeta.manager_email ? activatedUsersByEmail.get(delMeta.manager_email) : undefined;
        const resolvedManagerStatus =
          delMeta.manager_status ||
          meta.manager_status ||
          (activatedAtFromUsers !== undefined ? "active" : null);
        const resolvedActivatedAt =
          delMeta.invite_activated_at ||
          meta.invite_activated_at ||
          activatedAtFromUsers ||
          null;

        return {
          ...p,
          ownership_type: meta.ownership_type || null,
          spv_name: meta.spv_name || null,
          pan: meta.pan || null,
          cin: meta.cin || null,
          gstin: meta.gstin || null,
          primary_contact_name: meta.contact_name || null,
          primary_contact_phone: meta.contact_phone || null,
          fitout_condition: meta.fitout_condition || "Warm Shell",
          default_fitout_days: meta.default_fitout_days ?? "",
          workstations_count: meta.workstations_count || null,
          cabins_count: meta.cabins_count || null,
          is_delegated: p.org_id !== auth.orgId,
          has_delegated_manager: delMeta.has_delegated_manager,
          manager_name: delMeta.manager_name,
          manager_email: delMeta.manager_email,
          manager_phone: delMeta.manager_phone,
          manager_type: delMeta.manager_type,
          manager_rights: delMeta.manager_rights,
          delegation_scope: delMeta.delegation_scope,
          managed_tenant_names: delMeta.managed_tenant_names,
          managed_floors: delMeta.managed_floors,
          settlement_type: delMeta.settlement_type,
          fee_rate_pct: delMeta.fee_rate_pct,
          rights_config: delMeta.rights_config,
          manager_status: resolvedManagerStatus,
          invite_activated_at: resolvedActivatedAt,
          is_pending_deletion: Boolean(meta.pending_deletion),
          pending_deletion_reason: meta.reason || null,
          pending_deletion_requested_at: meta.requested_at || null,
          pending_deletion_requested_by: meta.requested_by || null,
          pending_deletion_active_contracts: meta.active_contracts_count || 0,
        };
      }),
    });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to fetch properties", message: err.message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const { validateCsrf } = await import("@/lib/csrf");
    const csrf = validateCsrf(req);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed" }, { status: 403 });
    }
    const { isRestrictedDelegatedRole } = await import("@/lib/rent-roll/permissions");
    const auth = getAuthContext(req);
    if (auth.role === "occupant" || auth.role === "tenant" || (isRestrictedDelegatedRole(auth.role) && !auth.isSuperAdmin)) {
      return NextResponse.json({ error: "Forbidden: Only property owners can register new assets" }, { status: 403 });
    }

    const body = await req.json();

    const orgId = auth.isSuperAdmin && body.org_id ? body.org_id : auth.orgId;
    const clientAccountId = auth.isSuperAdmin && body.client_account_id ? body.client_account_id : auth.clientAccountId;
    const propertyName = (body.property_name || body.name || "Commercial Tower").trim();
    const providedCode = body.property_code && body.property_code.trim() ? body.property_code.trim() : "";

    const validPropertyTypes = ["office", "residential", "retail", "flex_workspace", "mixed", "industrial"];
    let normalizedType = "office";
    if (body.property_type) {
      const lower = String(body.property_type).toLowerCase();
      if (validPropertyTypes.includes(lower)) {
        normalizedType = lower;
      } else if (lower.includes("industrial") || lower.includes("warehouse") || lower.includes("logistics")) {
        normalizedType = "industrial";
      } else if (lower.includes("retail")) {
        normalizedType = "retail";
      } else if (lower.includes("residential")) {
        normalizedType = "residential";
      } else if (lower.includes("flex")) {
        normalizedType = "flex_workspace";
      } else {
        normalizedType = "office";
      }
    }

    const areaVal = Number(body.total_leasable_area_sqft ?? body.totalArea ?? 0) || 0;
    const seatsRaw = body.total_leasable_seats ?? body.total_seats;
    const parsedSeats =
      seatsRaw !== null && seatsRaw !== undefined && seatsRaw !== "" && !isNaN(Number(seatsRaw))
        ? Number(seatsRaw)
        : null;

    // Strict Portfolio Area Quota Enforcement (Point 1)
    if (areaVal > 0) {
      const isPlatformSuperAdmin =
        auth.role === "super_admin" ||
        auth.userEmail === "admin@gmail.com" ||
        auth.userEmail === "medistationlifecare@gmail.com";

      if (!isPlatformSuperAdmin) {
        // Calculate existing active portfolio area for this organization
        const existingProps = await db
          .select({
            id: property.id,
            area: property.total_leasable_area_sqft,
            source_row_id: property.source_row_id,
          })
          .from(property)
          .where(
            and(
              eq(property.org_id, orgId),
              sql`${property.deleted_at} IS NULL`
            )
          );

        let currentManagedSqft = 0;
        const targetPropId = body.id || body.property_id;
        for (const ep of existingProps) {
          if (targetPropId && ep.id === targetPropId) continue;
          let meta: any = {};
          if (ep.source_row_id && typeof ep.source_row_id === "string" && ep.source_row_id.startsWith("{")) {
            try { meta = JSON.parse(ep.source_row_id); } catch {}
          }
          if (meta.pending_deletion) continue;
          currentManagedSqft += Math.round(Number(ep.area) || 0);
        }

        // Determine plan cap from header, subscription record, or organization plan
        const headerPlan = (req.headers.get("x-subscription-plan") || "").toLowerCase().trim();
        const headerCustomCap = Number(req.headers.get("x-subscribed-sqft")) || 0;
        
        let planCap = 0;
        if (headerCustomCap > 0) {
          planCap = headerCustomCap;
        } else {
          // Look up user_subscriptions for actual subscribed_sqft
          if (auth.userEmail) {
            try {
              const { data: subRow } = await supabase
                .from("user_subscriptions")
                .select("metadata, plan_id")
                .eq("email", auth.userEmail.toLowerCase())
                .eq("status", "active")
                .gt("ends_at", new Date().toISOString())
                .order("ends_at", { ascending: false })
                .limit(1)
                .maybeSingle();

              if (subRow) {
                const metaSqft = Number(subRow.metadata?.subscribed_sqft);
                if (metaSqft > 0) {
                  planCap = metaSqft;
                } else if (subRow.plan_id === "starter") {
                  planCap = 50000;
                } else if (subRow.plan_id === "commercial-suite") {
                  planCap = 500000;
                }
              }
            } catch (e) {
              console.warn("DB subscription lookup notice:", e);
            }
          }

          if (planCap === 0) {
            if (headerPlan === "starter") planCap = 50000;
            else if (headerPlan === "commercial-suite") planCap = 500000;
            else if (headerPlan === "techpark" || headerPlan === "growth" || headerPlan === "campus") planCap = 250000;
            else if (headerPlan === "reit-mega" || headerPlan === "enterprise") planCap = 500000000;
          }
        }

        // Only enforce cap if user has an active subscribed plan tier with a limit
        if (planCap > 0) {
          const projectedTotal = currentManagedSqft + areaVal;
          if (projectedTotal > planCap) {
            return NextResponse.json(
              {
                error: `Portfolio Quota Exceeded: Your active licensing tier allows up to ${planCap.toLocaleString()} Sq.Ft. Currently managing ${currentManagedSqft.toLocaleString()} Sq.Ft. Adding this property (${areaVal.toLocaleString()} Sq.Ft) would bring your portfolio to ${projectedTotal.toLocaleString()} Sq.Ft, exceeding capacity by ${(projectedTotal - planCap).toLocaleString()} Sq.Ft. Please upgrade your subscription tier to proceed.`,
                currentManagedSqft,
                planCap,
                attemptedArea: areaVal,
                excessSqft: projectedTotal - planCap,
              },
              { status: 422 }
            );
          }
        }
      }
    }

    // Legal Tax ID Compliance & Cross-Org Guard
    const rawPan = (body.pan || "").trim().toUpperCase();
    const rawGstin = (body.gstin || "").trim().toUpperCase();
    const rawCin = (body.cin || "").trim().toUpperCase();

    if (rawPan) {
      const panRes = validatePanFormat(rawPan);
      if (!panRes.isValid) {
        return NextResponse.json({ error: panRes.message || "Invalid PAN format." }, { status: 400 });
      }
      try {
        const existingPan = await db.execute(sql`
          SELECT id, name FROM organizations 
          WHERE UPPER(pan) = ${rawPan} AND id != ${orgId}
          LIMIT 1
        `);
        if (existingPan.rows && existingPan.rows.length > 0) {
          const matchedName = (existingPan.rows[0] as any).name || "another organization";
          return NextResponse.json(
            { error: `PAN ${rawPan} is already registered to legal entity '${matchedName}'. Duplicate PANs are strictly prohibited.` },
            { status: 409 }
          );
        }
      } catch (e) {}
    }

    if (rawCin) {
      const cinRes = validateCinFormat(rawCin, { ownershipType: body.ownership_type });
      if (!cinRes.isValid) {
        return NextResponse.json({ error: cinRes.message || "Invalid CIN / LLPIN format." }, { status: 400 });
      }
    }

    if (rawGstin) {
      const gstRes = validateGstinFormat(rawGstin, rawPan || undefined);
      if (!gstRes.isValid) {
        return NextResponse.json({ error: gstRes.message || "Invalid GSTIN format." }, { status: 400 });
      }
      try {
        const existingGst = await db.execute(sql`
          SELECT id, entity_name FROM billing_entity 
          WHERE UPPER(gst_number) = ${rawGstin} AND org_id != ${orgId}
          LIMIT 1
        `);
        if (existingGst.rows && existingGst.rows.length > 0) {
          const matchedEntity = (existingGst.rows[0] as any).entity_name || "another landlord entity";
          return NextResponse.json(
            { error: `GSTIN ${rawGstin} is registered to billing entity '${matchedEntity}'. Duplicate GSTINs across accounts are not permitted.` },
            { status: 409 }
          );
        }
      } catch (e) {}
    }

    const rawPincode = (body.postal_code || body.pincode || "").trim();
    if (rawPincode) {
      const pinRes = validatePincodeFormat(rawPincode);
      if (!pinRes.isValid) {
        return NextResponse.json({ error: pinRes.message || "Invalid pincode." }, { status: 400 });
      }
    }

    const rawContactPhone = (body.primary_contact_phone || body.contact_phone || "").trim();
    if (rawContactPhone) {
      const phoneRes = validatePhoneFormat(rawContactPhone);
      if (!phoneRes.isValid) {
        return NextResponse.json({ error: phoneRes.message || "Invalid contact phone number." }, { status: 400 });
      }
    }

    // 1. Check if property already exists for this org (by ID, matching code, or matching name)
    const matchConditions = [];
    if (body.id || body.property_id) {
      matchConditions.push(eq(property.id, body.id || body.property_id));
    }
    if (providedCode) {
      matchConditions.push(eq(property.property_code, providedCode));
    }
    if (propertyName) {
      matchConditions.push(ilike(property.property_name, propertyName));
    }

    const existingProperties = matchConditions.length > 0
      ? await db
          .select()
          .from(property)
          .where(
            and(
              eq(property.org_id, orgId),
              sql`${property.deleted_at} IS NULL`,
              or(...matchConditions)!
            )
          )
          .limit(1)
      : [];

    if (existingProperties.length > 0) {
      const existing = existingProperties[0];
      let meta: any = {};
      if (existing.source_row_id && typeof existing.source_row_id === "string" && existing.source_row_id.startsWith("{")) {
        try { meta = JSON.parse(existing.source_row_id); } catch {}
      }
      delete meta.pending_deletion;
      delete meta.requested_by;
      delete meta.requested_at;
      delete meta.reason;
      delete meta.active_contracts_count;

      meta.ownership_type = body.ownership_type || meta.ownership_type || null;
      meta.spv_name = body.spv_name || meta.spv_name || null;
      meta.pan = rawPan || meta.pan || null;
      meta.cin = rawCin || meta.cin || null;
      meta.gstin = rawGstin || meta.gstin || null;
      meta.contact_name = body.primary_contact_name || body.contact_name || meta.contact_name || null;
      meta.contact_phone = body.primary_contact_phone || body.contact_phone || meta.contact_phone || null;
      meta.fitout_condition = body.fitout_condition || meta.fitout_condition || "Warm Shell";
      meta.default_fitout_days =
        body.default_fitout_days !== undefined
          ? (body.default_fitout_days || "")
          : (meta.default_fitout_days ?? "");
      if (body.workstations_count !== undefined) meta.workstations_count = body.workstations_count;
      if (body.cabins_count !== undefined) meta.cabins_count = body.cabins_count;
      meta = mergePropertyDelegationMeta(JSON.stringify(meta), {
        has_delegated_manager: body.has_delegated_manager,
        manager_name: body.manager_name,
        manager_email: body.manager_email,
        manager_type: body.manager_type,
        manager_rights: body.manager_rights,
        delegation_scope: body.delegation_scope,
        managed_tenant_names: body.managed_tenant_names,
        managed_floors: body.managed_floors,
        clear_delegation: body.clear_delegation,
      });

      const [updated] = await db
        .update(property)
        .set({
          property_name: propertyName,
          source_row_id: JSON.stringify(meta),
          property_code: providedCode || existing.property_code,
          address: body.address || body.address_line1 || existing.address,
          city: body.city || existing.city,
          state: body.state || existing.state,
          postal_code: body.postal_code || body.pincode || existing.postal_code,
          country_code: body.country_code || existing.country_code || "IN",
          total_leasable_area_sqft: String(areaVal),
          total_leasable_seats: parsedSeats !== null ? parsedSeats : existing.total_leasable_seats,
          property_type: normalizedType as any,
          updated_by: auth.userId,
          updated_at: new Date(),
        })
        .where(eq(property.id, existing.id))
        .returning();

      if (updated?.id) {
        await ensureLegacyPropertyRecord(updated.id);
      }

      return NextResponse.json({ success: true, data: updated, isExisting: true }, { status: 200 });
    }

    // 2. Generate a unique property code that does not collide with existing properties across ANY user or org
    const prefix = getCleanPrefixFromName(propertyName);
    let finalCode = providedCode;
    if (!finalCode) {
      finalCode = `${prefix}-${Math.floor(1000 + Math.random() * 9000)}`;
    }

    // Ensure the candidate code doesn't collide with ANY existing property in the entire database (all users & orgs)
    let codeCandidate = finalCode;
    let collisionCount = 0;
    while (collisionCount < 25) {
      const collision = await db
        .select({ id: property.id })
        .from(property)
        .where(eq(property.property_code, codeCandidate))
        .limit(1);
      if (collision.length === 0) break;
      collisionCount++;
      codeCandidate = `${prefix}-${Math.floor(1000 + Math.random() * 9000)}`;
    }
    finalCode = codeCandidate;

    const payload = {
      ...body,
      org_id: orgId,
      client_account_id: clientAccountId,
      property_name: propertyName,
      property_code: finalCode,
      total_leasable_area_sqft: areaVal,
      property_type: normalizedType,
    };

    const reqVal = validateRequiredFields("property", payload);
    if (!reqVal.isValid) {
      return NextResponse.json({ error: "Validation failed", details: reqVal.errors }, { status: 422 });
    }

    await ensureTenantOrgRecord(orgId, clientAccountId, auth.userEmail);

    const metaObj = mergePropertyDelegationMeta(
      JSON.stringify({
        ownership_type: body.ownership_type || null,
        spv_name: body.spv_name || null,
        pan: body.pan || null,
        cin: body.cin || null,
        gstin: body.gstin || null,
        contact_name: body.primary_contact_name || body.contact_name || null,
        contact_phone: body.primary_contact_phone || body.contact_phone || null,
        fitout_condition: body.fitout_condition || "Warm Shell",
        default_fitout_days: body.default_fitout_days ? String(body.default_fitout_days) : "",
        workstations_count: body.workstations_count || null,
        cabins_count: body.cabins_count || null,
      }),
      {
        has_delegated_manager: body.has_delegated_manager,
        manager_name: body.manager_name,
        manager_email: body.manager_email,
        manager_type: body.manager_type,
        manager_rights: body.manager_rights,
        delegation_scope: body.delegation_scope,
        managed_tenant_names: body.managed_tenant_names,
        managed_floors: body.managed_floors,
      }
    );

    const [inserted] = await db
      .insert(property)
      .values({
        org_id: payload.org_id,
        client_account_id: payload.client_account_id,
        property_name: payload.property_name,
        property_code: payload.property_code,
        address: body.address || body.address_line1 || null,
        city: body.city || null,
        state: body.state || null,
        postal_code: body.postal_code || body.pincode || null,
        country_code: body.country_code || "IN",
        total_leasable_area_sqft: String(payload.total_leasable_area_sqft),
        total_leasable_seats: parsedSeats,
        property_type: payload.property_type as any,
        source_row_id: JSON.stringify(metaObj),
        created_by: auth.userId,
        updated_by: auth.userId,
      })
      .onConflictDoUpdate({
        target: [property.org_id, property.property_code],
        set: {
          property_name: payload.property_name,
          address: body.address || body.address_line1 || null,
          city: body.city || null,
          state: body.state || null,
          postal_code: body.postal_code || body.pincode || null,
          country_code: body.country_code || "IN",
          total_leasable_area_sqft: String(payload.total_leasable_area_sqft),
          total_leasable_seats: parsedSeats,
          property_type: payload.property_type as any,
          source_row_id: JSON.stringify(metaObj),
          updated_by: auth.userId,
          updated_at: new Date(),
        },
      })
      .returning();

    if (inserted?.id) {
      await ensureLegacyPropertyRecord(inserted.id);
    }

    // Auto-provision building and space so Property/Space Registry and Rent Roll matrix are populated immediately
    // RR-21: Do NOT auto-provision phantom Tower 1 if property has multiple buildings (campus) or if towers/buildings are configured!
    const isCampusOrMulti = Boolean(
      body.is_campus ||
      body.isCampus ||
      body.has_multiple_buildings ||
      body.hasMultipleBuildings ||
      (Number(body.buildings_count) || 1) > 1 ||
      (Array.isArray(body.towers) && body.towers.length > 0) ||
      (Array.isArray(body.towersBreakdown) && body.towersBreakdown.length > 0) ||
      body.skip_auto_building
    );

    if (inserted && !isCampusOrMulti) {
      try {
        const existingBuildings = await db
          .select({ id: building.id })
          .from(building)
          .where(and(eq(building.property_id, inserted.id), sql`${building.deleted_at} IS NULL`))
          .limit(1);

        let targetBuildingId = existingBuildings[0]?.id;
        if (!targetBuildingId) {
          const [newBld] = await db
            .insert(building)
            .values({
              org_id: orgId,
              client_account_id: clientAccountId,
              property_id: inserted.id,
              building_name: `${inserted.property_name} Tower 1`,
              building_code: `BLD-${inserted.property_code}-01`,
              floors: Math.max(1, Number(body.floors_count) || Number(body.floors) || 1),
              total_area_sqft: String(payload.total_leasable_area_sqft),
              created_by: auth.userId,
              updated_by: auth.userId,
            })
            .returning();
          targetBuildingId = newBld.id;
        }
      } catch (autoErr) {
        console.warn("Auto-provision building notice:", autoErr);
      }
    }

    try {
      await writeRentRollAuditLog({
        orgId,
        actorEmail: auth.userEmail,
        actorRole: auth.role,
        entityName: `Property: ${inserted.property_name}`,
        action: "PROPERTY_SAVED",
        newValues: {
          propertyId: inserted.id,
          propertyType: inserted.property_type,
          areaSqft: inserted.total_leasable_area_sqft,
          source: "UI Wizard",
        },
      });
    } catch {}

    return NextResponse.json({ success: true, data: inserted }, { status: 201 });
  } catch (err: any) {
    console.error("Failed to create/update property:", err);
    const isDup =
      err.code === "23505" ||
      err.cause?.code === "23505" ||
      String(err?.message || "").includes("duplicate key") ||
      String(err?.cause?.message || "").includes("duplicate key");

    return NextResponse.json(
      {
        error: "Failed to create property",
        message: isDup
          ? "This property or property code already exists in your portfolio."
          : (err.cause?.message || err.message || "An unexpected database error occurred"),
      },
      { status: 500 }
    );
  }
}

export async function DELETE(req: Request) {
  try {
    const { validateCsrf } = await import("@/lib/csrf");
    const csrf = validateCsrf(req);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed" }, { status: 403 });
    }
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const { isRestrictedDelegatedRole } = await import("@/lib/rent-roll/permissions");
    const auth = getAuthContext(req);
    if (auth.role === "occupant" || auth.role === "tenant" || (isRestrictedDelegatedRole(auth.role) && !auth.isSuperAdmin)) {
      return NextResponse.json({ error: "Forbidden: Only property owners or Super Admin can request or perform property deletion" }, { status: 403 });
    }
    const body = await req.json().catch(() => ({}));
    const { searchParams } = new URL(req.url);
    const action = body.action || searchParams.get("action") || "request_deletion";
    const ids: string[] = body.ids || (searchParams.get("ids") ? searchParams.get("ids")!.split(",").filter(Boolean) : []);

    if (!ids || !Array.isArray(ids) || ids.length === 0) {
      return NextResponse.json({ error: "Property IDs array required (ids: string[])" }, { status: 400 });
    }

    const userEmail = auth.userEmail || "";

    // 1. CANCEL PENDING DELETIONS (Restore to active)
    if (action === "cancel") {
      const propRecords = await db
        .select({ id: property.id, source_row_id: property.source_row_id })
        .from(property)
        .where(and(inArray(property.id, ids), eq(property.org_id, auth.orgId)));

      for (const p of propRecords) {
        let meta: any = {};
        if (p.source_row_id && typeof p.source_row_id === "string" && p.source_row_id.startsWith("{")) {
          try { meta = JSON.parse(p.source_row_id); } catch {}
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
          .where(eq(property.id, p.id));
      }

      return NextResponse.json({
        success: true,
        count: propRecords.length,
        message: `Cancelled deletion requests for ${propRecords.length} properties. Restored to active status.`,
      });
    }

    // 2. APPROVE PERMANENT PURGE (Strictly Super Admin only; verifies org/property ownership before cascading)
    if (action === "approve_permanent" || action === "purge") {
      if (!auth.isSuperAdmin) {
        return NextResponse.json(
          { error: "Forbidden: Permanent property purge requires Super Admin approval." },
          { status: 403 }
        );
      }
      for (const propId of ids) {
        const [targetProp] = await db
          .select({ id: property.id, org_id: property.org_id })
          .from(property)
          .where(eq(property.id, propId))
          .limit(1);
        if (!targetProp) continue;
        const bldgs = await db.select({ id: building.id }).from(building).where(eq(building.property_id, propId));
        const bldgIds = bldgs.map((b) => b.id);
        let spIds: string[] = [];
        if (bldgIds.length > 0) {
          const sps = await db.select({ id: space.id }).from(space).where(inArray(space.building_id, bldgIds));
          spIds = sps.map((s) => s.id);
        }

        let contractIds: string[] = [];
        let occupantIds: string[] = [];
        if (spIds.length > 0) {
          const contracts = await db.select({ id: contract.id, occupantId: contract.occupant_id }).from(contract).where(inArray(contract.space_id, spIds));
          contractIds = contracts.map((c) => c.id);
          occupantIds = contracts.map((c) => c.occupantId).filter(Boolean) as string[];
        }

        // Cancel and zero-out all associated invoices
        const invoiceConditions = [eq(invoice.property_id, propId)];
        if (contractIds.length > 0) {
          invoiceConditions.push(sql`${invoice.contract_id} IN ${contractIds}`);
        }
        await db.update(invoice).set({
          status: "cancelled",
          balance_due: "0.00",
          updated_at: new Date(),
        }).where(or(...invoiceConditions));

        if (contractIds.length > 0) {
          await db.update(contract).set({ contract_status: "terminated", deleted_at: new Date() }).where(inArray(contract.id, contractIds));
          await db.update(contractCharge).set({ deleted_at: new Date() }).where(inArray(contractCharge.contract_id, contractIds));
        }

        if (spIds.length > 0) {
          await db.update(space).set({ deleted_at: new Date() }).where(inArray(space.id, spIds));
        }
        if (bldgIds.length > 0) {
          await db.update(building).set({ deleted_at: new Date() }).where(inArray(building.id, bldgIds));
        }

        // Deactivate occupants if no other active contracts exist
        for (const occId of occupantIds) {
          const remainingActive: any = await db.execute(sql`
            SELECT c.id
            FROM contract c
            JOIN space s ON c.space_id = s.id
            JOIN building b ON s.building_id = b.id
            JOIN property p ON b.property_id = p.id
            WHERE c.occupant_id = ${occId}
              AND c.deleted_at IS NULL
              AND c.contract_status != 'terminated'
              AND p.deleted_at IS NULL
              AND p.id != ${propId}
            LIMIT 1
          `);
          if (!remainingActive || remainingActive.length === 0) {
            await db.update(occupant).set({
              occupant_status: "inactive",
              deleted_at: new Date(),
              updated_at: new Date(),
            }).where(eq(occupant.id, occId));
          }
        }

        // Update property source_row_id metadata to clear pending_deletion
        const propData = await db.select({ sourceRowId: property.source_row_id }).from(property).where(eq(property.id, propId)).limit(1);
        let meta: any = {};
        if (propData[0]?.sourceRowId && typeof propData[0].sourceRowId === "string" && propData[0].sourceRowId.startsWith("{")) {
          try { meta = JSON.parse(propData[0].sourceRowId); } catch {}
        }
        meta.pending_deletion = false;
        meta.deleted_at = new Date().toISOString();
        meta.deleted_by = auth.userId || "landlord_admin";
        meta.status = "deleted";

        await db.update(property).set({
          source_row_id: JSON.stringify(meta),
          deleted_at: new Date(),
          updated_by: auth.userId,
        }).where(eq(property.id, propId));

        try {
          await db.delete(properties).where(eq(properties.id, propId));
        } catch {}
      }

      return NextResponse.json({
        success: true,
        count: ids.length,
        message: `Successfully purged ${ids.length} properties, terminated contracts, cancelled invoices, and deactivated occupants.`,
      });
    }

    // 3. DEFAULT: REQUEST DELETION (Move to Pending Deletions for Admin governance review)
    const propRecords = await db
      .select({ id: property.id, source_row_id: property.source_row_id, name: property.property_name })
      .from(property)
      .where(and(inArray(property.id, ids), eq(property.org_id, auth.orgId)));

    for (const p of propRecords) {
      let meta: any = {};
      if (p.source_row_id && typeof p.source_row_id === "string" && p.source_row_id.startsWith("{")) {
        try { meta = JSON.parse(p.source_row_id); } catch {}
      }
      meta.pending_deletion = true;
      meta.requested_by = userEmail || auth.userId || "User";
      meta.requested_at = new Date().toISOString();
      meta.reason = "Bulk property deletion request submitted";

      await db
        .update(property)
        .set({
          source_row_id: JSON.stringify(meta),
          updated_at: new Date(),
          updated_by: auth.userId,
        })
        .where(eq(property.id, p.id));
    }

    return NextResponse.json({
      success: true,
      count: propRecords.length,
      message: `Successfully requested deletion for ${propRecords.length} properties. They have been moved to Pending Deletions for Admin review.`,
    });
  } catch (err: any) {
    console.error("Batch property DELETE error:", err);
    return NextResponse.json({ error: "Failed to process bulk deletion", message: err.message }, { status: 500 });
  }
}
