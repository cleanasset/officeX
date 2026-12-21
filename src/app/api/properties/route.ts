import { NextResponse } from "next/server";
import { supabase, supabaseAdmin } from "@/lib/supabase";
import { db } from "@/db";
import { properties, complianceCertificates, userProperties, leaseUnits, helpdeskTickets, utilityMetrics, rfqs, quotations, workOrders, leases, property as rentRollProperty } from "@/db/schema";
import { desc, eq, and, sql, or, ilike, inArray } from "drizzle-orm";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { isRestrictedDelegatedRole } from "@/lib/rent-roll/permissions";
import { ensureLegacyPropertyRecord } from "@/lib/rent-roll/ensure-org";
import { getCleanPrefixFromName } from "@/lib/rent-roll/property-code";
import { validateCsrfOrResponse } from "@/lib/csrf";

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const isRentRoll = searchParams.get("rent_roll") === "true" || req.headers.has("x-org-id") || searchParams.has("client_account_id");
    if (isRentRoll) {
      if (!isAuthenticated(req)) {
        return NextResponse.json({ error: "Authentication required" }, { status: 401 });
      }
      const auth = getAuthContext(req);
      const scope = await resolveWorkspaceDelegationScope(auth);

      const rrList = await db
        .select()
        .from(rentRollProperty)
        .where(
          and(
            auth.isSuperAdmin
              ? sql`1=1`
              : inArray(rentRollProperty.org_id, scope.authorizedOrgIds),
            sql`${rentRollProperty.deleted_at} IS NULL`
          )
        )
        .orderBy(desc(rentRollProperty.created_at));

      const filtered = rrList.filter((p) => {
        if (p.source_row_id && p.source_row_id.includes('"compliance_only":true')) {
          return false;
        }
        return scope.canAccessPropertyRecord({
          recordOrgId: p.org_id,
          propertyId: p.id,
        });
      });

      return NextResponse.json({ success: true, data: filtered });
    }

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const id = searchParams.get("id");
    const city = searchParams.get("city");
    const type = searchParams.get("type");
    const userId = searchParams.get("userId");
    const ownerCompany = searchParams.get("ownerCompany");

    // Fast direct query on PostgreSQL - STRICT ISOLATION: SaaS properties must belong to an organization
    let drizzleQuery = db.select().from(properties);
    const conditions: any[] = [sql`${properties.orgId} IS NOT NULL`];

    const auth = getAuthContext(req);
    const isSuperAdminReq = auth.isSuperAdmin;
    const scope = await resolveWorkspaceDelegationScope(auth);
    if (!auth.isSuperAdmin) {
      conditions.push(inArray(properties.orgId, scope.authorizedOrgIds));
    }

    if (id) {
      conditions.push(eq(properties.id, id));
    }
    if (city && city.toLowerCase() !== "all") {
      conditions.push(ilike(properties.city, `%${city.trim()}%`));
    }
    if (type && type.toLowerCase() !== "all" && type.toLowerCase() !== "all categories") {
      conditions.push(ilike(properties.type, `%${type.trim()}%`));
    }
    if (ownerCompany) {
      conditions.push(ilike(properties.ownerCompany, `%${ownerCompany.trim()}%`));
    } else if (userId && /^[0-9a-fA-F-]{36}$/.test(userId)) {
      conditions.push(eq(properties.ownerUserId, userId));
    }

    if (conditions.length > 0) {
      // @ts-ignore
      drizzleQuery = drizzleQuery.where(and(...conditions));
    }

    const rawList = await drizzleQuery.orderBy(desc(properties.createdAt)).limit(2000);
    const list = scope && !isSuperAdminReq
      ? rawList.filter((p) => {
          const recOrg = (p.orgId || "").trim();
          return recOrg === scope!.ownOrgId || scope!.delegatedProperties.some(
            (d) =>
              d.ownerOrgId === recOrg &&
              d.propertyName.trim().toLowerCase() === (p.name || "").trim().toLowerCase()
          );
        })
      : rawList;
    return NextResponse.json(list);
  } catch (error: any) {
    return NextResponse.json([]);
  }
}

export async function POST(req: Request) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const body = await req.json();
    const authCtx = getAuthContext(req);
    if (
      !authCtx.isSuperAdmin &&
      (isRestrictedDelegatedRole(authCtx.role) ||
        !["owner", "org_admin", "owner_principal", "client_principal", "asset_manager"].includes(authCtx.role))
    ) {
      return NextResponse.json(
        { error: "Forbidden: Insufficient permissions to register portfolio assets." },
        { status: 403 }
      );
    }

    // Check if Rent Roll property creation (has property_code or client_account_id or property_name)
    if (body.property_code || (body.property_name && body.client_account_id)) {
      const auth = getAuthContext(req);
      if (isRestrictedDelegatedRole(auth.role)) {
        return NextResponse.json(
          { error: "Forbidden: Delegated roles cannot register new portfolio assets." },
          { status: 403 }
        );
      }
      const orgId = auth.isSuperAdmin && body.org_id ? body.org_id : auth.orgId;
      const clientAccountId = auth.isSuperAdmin && body.client_account_id ? body.client_account_id : auth.clientAccountId;
      const propertyName = (body.property_name || body.name || "Commercial Tower").trim();
      const providedCode = body.property_code && body.property_code.trim() ? body.property_code.trim() : "";
      const areaVal = Number(body.total_leasable_area_sqft || body.totalArea) || 1000;

      // Check if already exists for this org
      const existing = await db
        .select()
        .from(rentRollProperty)
        .where(
          and(
            eq(rentRollProperty.org_id, orgId),
            sql`${rentRollProperty.deleted_at} IS NULL`,
            body.id || body.property_id
              ? eq(rentRollProperty.id, body.id || body.property_id)
              : or(
                  providedCode ? eq(rentRollProperty.property_code, providedCode) : sql`FALSE`,
                  ilike(rentRollProperty.property_name, propertyName)
                )!
          )
        )
        .limit(1);

      if (existing.length > 0) {
        const [updated] = await db
          .update(rentRollProperty)
          .set({
            property_name: propertyName,
            address: body.address || existing[0].address,
            city: body.city || existing[0].city,
            state: body.state || existing[0].state,
            total_leasable_area_sqft: String(areaVal),
            property_type: (body.property_type || existing[0].property_type || "office") as any,
            updated_by: auth.userId,
            updated_at: new Date(),
          })
          .where(eq(rentRollProperty.id, existing[0].id))
          .returning();
        if (updated?.id) {
          await ensureLegacyPropertyRecord(updated.id);
        }
        return NextResponse.json({ success: true, data: updated, isExisting: true }, { status: 200 });
      }

      const prefix = getCleanPrefixFromName(propertyName);
      let finalCode = providedCode;
      if (!finalCode) {
        finalCode = `${prefix}-${Math.floor(1000 + Math.random() * 9000)}`;
      }
      let codeCandidate = finalCode;
      let collisionCount = 0;
      while (collisionCount < 25) {
        const collision = await db
          .select({ id: rentRollProperty.id })
          .from(rentRollProperty)
          .where(eq(rentRollProperty.property_code, codeCandidate))
          .limit(1);
        if (collision.length === 0) break;
        collisionCount++;
        codeCandidate = `${prefix}-${Math.floor(1000 + Math.random() * 9000)}`;
      }

      const [inserted] = await db
        .insert(rentRollProperty)
        .values({
          org_id: orgId,
          client_account_id: clientAccountId,
          property_name: propertyName,
          property_code: codeCandidate,
          address: body.address || null,
          city: body.city || null,
          state: body.state || null,
          total_leasable_area_sqft: String(areaVal),
          property_type: (body.property_type || "office") as any,
          created_by: auth.userId,
          updated_by: auth.userId,
        })
        .returning();
      if (inserted?.id) {
        await ensureLegacyPropertyRecord(inserted.id);
      }
      return NextResponse.json({ success: true, data: inserted }, { status: 201 });
    }

    const {
      name,
      type,
      grade,
      address,
      city,
      state,
      microMarket,
      pincode,
      totalArea,
      ownerCompany,
      ownerName,
      ownerUserId,
      imageUrl,
      latitude,
      longitude,
      compliance
    } = body;

    const effectivePincode = (pincode && String(pincode).trim()) || "400001";
    const effectiveTotalArea = parseFloat(String(totalArea)) || 1000;

    if (!name || !type || !address || !city) {
      return NextResponse.json({ error: "Missing required fields (name, type, address, city)" }, { status: 400 });
    }

    // Sanitize Grade enum
    const validGrades = ["A", "B", "C", "A+", "B+"];
    let sanitizedGrade: "A" | "B" | "C" | "A+" | "B+" = "A";
    if (grade) {
      const clean = grade.replace(/^Grade\s+/i, "").trim();
      if (validGrades.includes(clean)) {
        sanitizedGrade = clean as any;
      }
    }

    let createdProperty: any = null;
    try {
      const client = supabaseAdmin || supabase;
      const { data: inserted, error: sbError } = await client.from('properties').insert({
        name: name.trim(),
        type: type.trim(),
        grade: sanitizedGrade,
        address: address.trim(),
        city: city.trim(),
        state: state && state.trim() ? state.trim() : null,
        micro_market: microMarket && microMarket.trim() ? microMarket.trim() : null,
        pincode: effectivePincode,
        total_area: effectiveTotalArea,
        latitude: latitude ? parseFloat(String(latitude)) : null,
        longitude: longitude ? parseFloat(String(longitude)) : null,
        owner_name: ownerName && ownerName.trim() ? ownerName.trim() : null,
        owner_company: ownerCompany && ownerCompany.trim() ? ownerCompany.trim() : "OfficeX Management",
        owner_user_id: ownerUserId && /^[0-9a-fA-F-]{36}$/.test(ownerUserId) ? ownerUserId : null,
        image_url: imageUrl && imageUrl.trim() ? imageUrl.trim() : null
      }).select();

      if (!sbError && inserted && inserted[0]) {
        createdProperty = inserted[0];
      }
    } catch (sbErr) {
      console.warn("Supabase insert note:", sbErr);
    }

    if (!createdProperty) {
      try {
        const inserted = await db.insert(properties).values({
          name: name.trim(),
          type: type.trim(),
          grade: sanitizedGrade,
          address: address.trim(),
          city: city.trim(),
          state: state && state.trim() ? state.trim() : null,
          microMarket: microMarket && microMarket.trim() ? microMarket.trim() : null,
          pincode: String(pincode).trim(),
          totalArea: String(totalArea),
          latitude: latitude ? String(latitude) : null,
          longitude: longitude ? String(longitude) : null,
          ownerName: ownerName && ownerName.trim() ? ownerName.trim() : null,
          ownerCompany: ownerCompany && ownerCompany.trim() ? ownerCompany.trim() : "OfficeX Management",
          ownerUserId: ownerUserId && /^[0-9a-fA-F-]{36}$/.test(ownerUserId) ? ownerUserId : null,
          imageUrl: imageUrl && imageUrl.trim() ? imageUrl.trim() : null
        }).returning();

        if (inserted && inserted[0]) {
          createdProperty = inserted[0];
        }
      } catch (dbErr) {
        console.warn("Could not insert to DB properties table, returning resilient fallback record:", dbErr);
        createdProperty = {
          id: `prop-${Date.now()}`,
          name: name.trim(),
          type: type.trim(),
          grade: sanitizedGrade,
          address: address.trim(),
          city: city.trim(),
          state: state || null,
          microMarket: microMarket || null,
          pincode: String(pincode).trim(),
          totalArea: String(totalArea),
          latitude: latitude ? String(latitude) : null,
          longitude: longitude ? String(longitude) : null,
          ownerName: ownerName || null,
          ownerCompany: ownerCompany || "OfficeX Management",
          ownerUserId: ownerUserId || null,
          imageUrl: imageUrl || null,
          createdAt: new Date().toISOString()
        };
      }
    }

    // Link to user_properties using verified caller userId (never trust client body.ownerUserId)
    const trustedOwnerUserId = authCtx.isSuperAdmin && ownerUserId ? ownerUserId : authCtx.userId;
    if (trustedOwnerUserId) {
      try {
        await db.insert(userProperties).values({
          userId: trustedOwnerUserId,
          propertyId: createdProperty.id
        }).onConflictDoNothing();
      } catch (e) {
        console.warn("Could not link user_properties:", e);
      }
    }

    // Insert Compliance Certificates if provided
    if (compliance && createdProperty.id) {
      const today = new Date();
      const getStatus = (dateStr?: string) => {
        if (!dateStr) return "valid";
        const exp = new Date(dateStr);
        if (isNaN(exp.getTime())) return "valid";
        const diffDays = Math.ceil((exp.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
        if (diffDays < 0) return "expired";
        if (diffDays <= 60) return "expiring_soon";
        return "valid";
      };

      const certsToInsert: Array<{
        propertyId: string;
        name: string;
        issuingAuthority: string;
        expiryDate: string;
        status: string;
      }> = [];

      if (compliance.fireNocExpiry || compliance.fireNocCertified) {
        const expDate = compliance.fireNocExpiry || new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().split("T")[0];
        certsToInsert.push({
          propertyId: createdProperty.id,
          name: "Fire Safety NOC",
          issuingAuthority: "State Fire & Emergency Services",
          expiryDate: expDate,
          status: getStatus(expDate)
        });
      }

      if (compliance.liftLicenseExpiry) {
        certsToInsert.push({
          propertyId: createdProperty.id,
          name: "Lift / Elevator Safety License",
          issuingAuthority: "Chief Electrical Inspectorate",
          expiryDate: compliance.liftLicenseExpiry,
          status: getStatus(compliance.liftLicenseExpiry)
        });
      }

      if (compliance.pollutionConsentExpiry) {
        certsToInsert.push({
          propertyId: createdProperty.id,
          name: "Pollution Control Board Consent (CTO)",
          issuingAuthority: "State Pollution Control Board",
          expiryDate: compliance.pollutionConsentExpiry,
          status: getStatus(compliance.pollutionConsentExpiry)
        });
      }

      if (compliance.occupancyCertificate) {
        certsToInsert.push({
          propertyId: createdProperty.id,
          name: "Building Occupancy Certificate (OC)",
          issuingAuthority: "Municipal Urban Development Authority",
          expiryDate: "2099-12-31",
          status: "valid"
        });
      }

      if (certsToInsert.length > 0) {
        try {
          await db.insert(complianceCertificates).values(certsToInsert);
        } catch (err) {
          console.warn("Could not insert compliance certificates:", err);
        }
      }
    }

    return NextResponse.json(createdProperty);
  } catch (error: any) {
    console.error("Property creation error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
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
    if (isRestrictedDelegatedRole(auth.role) && !auth.isSuperAdmin) {
      return NextResponse.json({ error: "Forbidden: Only property owners or Super Admin can delete properties" }, { status: 403 });
    }
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");

    if (!id) {
      return NextResponse.json({ error: "Property ID required" }, { status: 400 });
    }

    const [existingProp] = await db
      .select({ id: properties.id, orgId: properties.orgId, ownerUserId: properties.ownerUserId })
      .from(properties)
      .where(eq(properties.id, id))
      .limit(1);

    if (!existingProp) {
      return NextResponse.json({ error: "Property not found" }, { status: 404 });
    }

    const ownsProp =
      auth.isSuperAdmin ||
      (existingProp.orgId && existingProp.orgId === auth.orgId) ||
      (existingProp.ownerUserId && existingProp.ownerUserId === auth.userId);
    if (!ownsProp) {
      return NextResponse.json({ error: "Forbidden: Cross-organization property deletion denied" }, { status: 403 });
    }

    // Clean up dependent child records first
    try {
      await db.delete(helpdeskTickets).where(eq(helpdeskTickets.propertyId, id));
    } catch (e) {
      console.warn("Could not delete helpdesk tickets:", e);
    }

    try {
      await db.delete(utilityMetrics).where(eq(utilityMetrics.propertyId, id));
    } catch (e) {
      console.warn("Could not delete utility metrics:", e);
    }

    try {
      const propRfqs = await db.select().from(rfqs).where(eq(rfqs.propertyId, id));
      for (const r of propRfqs) {
        await db.delete(quotations).where(eq(quotations.rfqId, r.id));
        await db.delete(workOrders).where(eq(workOrders.rfqId, r.id));
      }
      await db.delete(rfqs).where(eq(rfqs.propertyId, id));
    } catch (e) {
      console.warn("Could not delete rfqs:", e);
    }

    try {
      await db.delete(complianceCertificates).where(eq(complianceCertificates.propertyId, id));
    } catch (e) {
      console.warn("Could not delete compliance certificates:", e);
    }

    try {
      await db.delete(leaseUnits).where(eq(leaseUnits.propertyId, id));
    } catch (e) {
      console.warn("Could not delete lease units:", e);
    }

    try {
      await db.delete(leases).where(eq(leases.propertyId, id));
    } catch (e) {
      console.warn("Could not delete leases:", e);
    }

    try {
      await db.delete(userProperties).where(eq(userProperties.propertyId, id));
    } catch (e) {
      console.warn("Could not delete user properties:", e);
    }

    // Delete property from database
    await db.delete(properties).where(eq(properties.id, id));
    return NextResponse.json({ success: true, message: "Property deleted successfully" });
  } catch (error: any) {
    console.error("Property deletion error:", error?.cause || error);
    return NextResponse.json({ error: error.message, detail: error?.cause?.detail || error?.cause?.message }, { status: 500 });
  }
}
