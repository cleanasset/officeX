import { NextResponse } from "next/server";
import { db } from "@/db";
import { occupant, contract, space, building } from "@/db/schema";
import { validateRequiredFields } from "@/db/validation";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { resolveWorkspaceDelegationScope, resolveScopedAccessTargets } from "@/lib/rent-roll/delegation-access";
import { eq, and, sql, desc, or, ilike, inArray } from "drizzle-orm";

/**
 * RR-CONT-12, §S-14: Occupants CRUD
 * - Multi-client: client_account_id is optional (tenants can span multiple properties)
 */
export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const auth = getAuthContext(req);
    const scope = await resolveWorkspaceDelegationScope(auth);
    const { searchParams } = new URL(req.url);
    const status = searchParams.get("status");
    const query = searchParams.get("query");
    const propertyId = searchParams.get("property_id");

    const conditions = [
      auth.isSuperAdmin
        ? sql`1=1`
        : scope.authorizedOrgIds.length > 0
          ? inArray(occupant.org_id, scope.authorizedOrgIds)
          : eq(occupant.org_id, auth.orgId),
      sql`${occupant.deleted_at} IS NULL`,
    ];

    // Strict occupant isolation: occupants can only view their own profile
    if (auth.role === "occupant" || auth.role === "tenant") {
      conditions.push(
        or(
          eq(occupant.id, auth.userId),
          auth.userEmail ? ilike(occupant.email, auth.userEmail) : sql`FALSE`
        )!
      );
    }
    if (status) conditions.push(eq(occupant.occupant_status, status as any));
    if (query) {
      conditions.push(
        or(
          ilike(occupant.occupant_name, `%${query}%`),
          ilike(occupant.occupant_code, `%${query}%`),
          ilike(occupant.pan_number, `%${query}%`),
          ilike(occupant.gst_number, `%${query}%`)
        )!
      );
    }

    const rawList = await db
      .select()
      .from(occupant)
      .where(and(...conditions))
      .orderBy(desc(occupant.created_at));

    let list = rawList;
    if (!auth.isSuperAdmin && scope.hasDelegatedAccess && auth.role !== "occupant" && auth.role !== "tenant") {
      const accessible = await resolveScopedAccessTargets(scope, false);
      list = rawList.filter((o) => {
        if (scope.ownOrgId && o.org_id === scope.ownOrgId) return true;
        return accessible.occupantIds.has(o.id);
      });
    }

    if (propertyId && propertyId !== "all") {
      const propContracts = await db
        .select({ occupant_id: contract.occupant_id })
        .from(contract)
        .innerJoin(space, eq(contract.space_id, space.id))
        .innerJoin(building, eq(space.building_id, building.id))
        .where(and(eq(building.property_id, propertyId), sql`${contract.deleted_at} IS NULL`));
      const propOccIds = new Set(propContracts.map((c) => c.occupant_id));
      list = list.filter((o) => {
        if (propOccIds.has(o.id)) return true;
        if (o.source_row_id && o.source_row_id.trim().startsWith("{")) {
          try {
            const meta = JSON.parse(o.source_row_id);
            if (meta.property_id === propertyId) return true;
          } catch {}
        }
        return false;
      });
    }

    return NextResponse.json({ success: true, data: list, occupants: list });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to fetch occupants", message: err.message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const auth = getAuthContext(req);
    if (auth.role === "occupant" || auth.role === "tenant" || auth.role === "auditor") {
      return NextResponse.json({ error: "Forbidden: Insufficient permissions to create occupant records" }, { status: 403 });
    }

    const scope = await resolveWorkspaceDelegationScope(auth);
    const body = await req.json();
    const requestedOrgId = typeof body.org_id === "string" && body.org_id.trim() ? body.org_id.trim() : auth.orgId;
    if (!auth.isSuperAdmin && requestedOrgId !== auth.orgId && !scope.authorizedOrgIds.includes(requestedOrgId)) {
      return NextResponse.json({ error: "Forbidden: Cross-organization occupant creation denied" }, { status: 403 });
    }

    const payload = {
      ...body,
      org_id: requestedOrgId,
      occupant_code: body.occupant_code,
      occupant_name: body.occupant_name,
      occupant_type: body.occupant_type || "company",
      is_critical_occupant: body.is_critical_occupant ?? false,
      occupant_status: body.occupant_status || "pending_acceptance",
    };

    const reqVal = validateRequiredFields("occupant", payload);
    if (!reqVal.isValid) {
      return NextResponse.json({ error: "Validation failed", details: reqVal.errors }, { status: 422 });
    }

    const panToTest = (body.pan_number || body.pan || "").trim().toUpperCase();
    const gstToTest = (body.gst_number || body.gstin || "").trim().toUpperCase();
    const phoneToTest = (body.phone || body.contact_phone || "").trim();
    const cleanPhone = phoneToTest ? phoneToTest.replace(/\D/g, "").slice(-10) : "";

    // Enforce Corporate Tax Identifier & Mobile Phone Uniqueness
    if (panToTest || gstToTest || (cleanPhone && cleanPhone.length === 10)) {
      const dupConditions: any[] = [];
      if (panToTest) dupConditions.push(sql`UPPER(pan_number) = ${panToTest}`);
      if (gstToTest) dupConditions.push(sql`UPPER(gst_number) = ${gstToTest}`);
      if (cleanPhone && cleanPhone.length === 10) {
        dupConditions.push(
          sql`RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '[^0-9]', 'g'), 10) = ${cleanPhone}`
        );
      }

      try {
        const existingDups = await db.execute(sql`
          SELECT id, occupant_name, occupant_code, phone, pan_number, gst_number FROM occupant
          WHERE org_id = ${payload.org_id}
            AND deleted_at IS NULL
            AND (${sql.join(dupConditions, sql` OR `)})
          LIMIT 1
        `);
        if (existingDups.rows && existingDups.rows.length > 0) {
          const match = existingDups.rows[0] as any;
          const matchPhone = (match.phone || "").replace(/\D/g, "").slice(-10);
          const collidedPhone = cleanPhone && matchPhone === cleanPhone;
          if (collidedPhone) {
            return NextResponse.json(
              {
                error: `A tenant with mobile number '${phoneToTest}' is already registered: '${match.occupant_name}' (${match.occupant_code}). Duplicate mobile numbers are not permitted across tenants.`,
              },
              { status: 409 }
            );
          }
          return NextResponse.json(
            {
              error: `A tenant with the same ${panToTest ? `PAN (${panToTest})` : `GSTIN (${gstToTest})`} already exists: '${match.occupant_name}' (${match.occupant_code}). Duplicate tax identifiers are not permitted.`,
            },
            { status: 409 }
          );
        }
      } catch (e) {}
    }

    const [inserted] = await db
      .insert(occupant)
      .values({
        org_id: payload.org_id,
        client_account_id: body.client_account_id || null, // Optional per RR-CONT-12
        occupant_code: payload.occupant_code,
        occupant_name: payload.occupant_name,
        occupant_type: payload.occupant_type,
        pan_number: body.pan_number || body.pan || null,
        gst_number: body.gst_number || body.gstin || null,
        address: body.address || null,
        city: body.city || null,
        state: body.state || null,
        postal_code: body.postal_code || null,
        email: body.email || body.contact_email || null,
        phone: body.phone || body.contact_phone || null,
        industry_sector: body.industry_sector || body.industry || null,
        is_critical_occupant: payload.is_critical_occupant,
        occupant_status: payload.occupant_status,
        created_by: auth.userId,
        updated_by: auth.userId,
      })
      .returning();

    return NextResponse.json({ success: true, data: inserted }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to create occupant", message: err.message }, { status: 500 });
  }
}
