import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { users } from "@/db/schema";
import {
  occupant,
  contract,
  space,
  building,
  property,
  organization,
  billing_entity,
  contract_charge,
} from "@/db/rent-roll-schema";
import {
  parseTenantInviteToken,
  isOwnerSubscriptionActiveServer,
} from "@/lib/rent-roll/invite-token";
import {
  findSupabaseAuthUserByEmail,
  isSentinelPasswordHash,
} from "@/lib/auth-server";
import { eq, and, sql, desc } from "drizzle-orm";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const token = searchParams.get("token") || searchParams.get("t") || "";

    const parsed = parseTenantInviteToken(token);
    if (!parsed) {
      return NextResponse.json(
        { success: false, error: "Invalid or expired invitation link." },
        { status: 400 }
      );
    }

    const { occupantId, ownerSubscribed: tokenOwnerSub } = parsed;

    const [occ] = await db
      .select()
      .from(occupant)
      .where(and(eq(occupant.id, occupantId), sql`${occupant.deleted_at} IS NULL`))
      .limit(1);

    if (!occ || occ.occupant_status === "inactive") {
      return NextResponse.json(
        {
          success: false,
          error: "This tenant workspace invitation is no longer active.",
        },
        { status: 404 }
      );
    }

    let occMeta: any = {};
    if (occ.source_row_id && occ.source_row_id.startsWith("{")) {
      try {
        occMeta = JSON.parse(occ.source_row_id);
      } catch {}
    }

    // Fetch latest active/non-terminated contract for this occupant
    const contractRows = await db
      .select({
        contract: contract,
        space: space,
        building: building,
        property: property,
      })
      .from(contract)
      .leftJoin(space, and(eq(contract.space_id, space.id), sql`${space.deleted_at} IS NULL`))
      .leftJoin(building, and(eq(space.building_id, building.id), sql`${building.deleted_at} IS NULL`))
      .leftJoin(property, and(eq(building.property_id, property.id), sql`${property.deleted_at} IS NULL`))
      .where(
        and(
          eq(contract.occupant_id, occ.id),
          sql`${contract.deleted_at} IS NULL`,
          sql`${contract.contract_status} != 'terminated'`
        )
      )
      .orderBy(desc(contract.created_at))
      .limit(1);

    const activeRow = contractRows[0] || null;
    let resolvedProp = activeRow?.property || null;

    // Fallback to property stored on occupant record or org's primary property
    if (!resolvedProp && occMeta.property_id) {
      const [metaProp] = await db
        .select()
        .from(property)
        .where(and(eq(property.id, occMeta.property_id), sql`${property.deleted_at} IS NULL`))
        .limit(1);
      if (metaProp) resolvedProp = metaProp;
    }

    if (!resolvedProp && occ.source_row_id && !occ.source_row_id.startsWith("{")) {
      const [directProp] = await db
        .select()
        .from(property)
        .where(and(eq(property.id, occ.source_row_id), sql`${property.deleted_at} IS NULL`))
        .limit(1);
      if (directProp) resolvedProp = directProp;
    }

    if (!resolvedProp) {
      const [orgProp] = await db
        .select()
        .from(property)
        .where(and(eq(property.org_id, occ.org_id), sql`${property.deleted_at} IS NULL`))
        .limit(1);
      if (orgProp) resolvedProp = orgProp;
    }

    // Resolve property owner / SPV brand name
    const [orgRow] = await db
      .select({ name: organization.name })
      .from(organization)
      .where(eq(organization.id, occ.org_id))
      .limit(1);

    const [beRow] = await db
      .select({ entity_name: billing_entity.entity_name })
      .from(billing_entity)
      .where(and(eq(billing_entity.org_id, occ.org_id), sql`${billing_entity.deleted_at} IS NULL`))
      .limit(1);

    let propMeta: any = {};
    if (resolvedProp?.source_row_id && resolvedProp.source_row_id.startsWith("{")) {
      try {
        propMeta = JSON.parse(resolvedProp.source_row_id);
      } catch {}
    }

    const ownerName =
      propMeta.spv_name ||
      beRow?.entity_name ||
      orgRow?.name ||
      "Commercial Asset Owner";

    const spArea = Number(
      (activeRow?.space as any)?.usable_area_sqft ||
        (activeRow?.space as any)?.chargeable_area_sqft ||
        (activeRow?.space as any)?.carpet_area_sqft ||
        resolvedProp?.total_leasable_area_sqft ||
        0
    );

    let monthlyRent = Number((activeRow?.contract as any)?.base_rent_rate || 0);
    if (activeRow?.contract?.id && monthlyRent <= 0) {
      const charges = await db
        .select({
          rate: contract_charge.rate,
          component: contract_charge.component,
          calc_basis: contract_charge.calc_basis,
          quantity_basis: contract_charge.quantity_basis,
          rate_period: contract_charge.rate_period,
        })
        .from(contract_charge)
        .where(
          and(
            eq(contract_charge.contract_id, activeRow.contract.id),
            sql`${contract_charge.deleted_at} IS NULL`
          )
        );
      monthlyRent = charges
        .filter((c) => c.component === "base_rent" || c.component === "rent")
        .reduce((sum, c) => {
          const rawR = Number(c.rate || 0);
          const r = c.rate_period === "year" ? rawR / 12 : rawR;
          const basis = String(c.calc_basis || "").toLowerCase();
          const qtyBasis = Number(c.quantity_basis || 0);
          if (basis === "fixed" || basis === "lump_sum") return sum + r;
          if (basis === "per_seat" || basis === "per_slot") return sum + r * (qtyBasis > 0 ? qtyBasis : 1);
          if (basis === "per_area" || basis === "per_sqft") return sum + r * (qtyBasis > 0 ? qtyBasis : spArea > 0 ? spArea : 1);
          return sum + r;
        }, 0);
    }

    const liveOwnerSub = await isOwnerSubscriptionActiveServer(undefined, occ.org_id);
    const ownerSubscribed = Boolean(tokenOwnerSub || liveOwnerSub);

    const locationParts = [resolvedProp?.city, resolvedProp?.state].filter(Boolean);
    const tenantDisplayName = occMeta.legal_name || occ.occupant_name || "Corporate Occupant";
    const contactName = occMeta.signatory_name || tenantDisplayName;
    const unitLabel = activeRow?.space?.space_name || activeRow?.space?.space_code || "Demarcated Premises";

    let alreadyRegistered = false;
    let hasPassword = false;
    let isGoogleAccount = false;
    const occEmail = (occ.email || "").trim().toLowerCase();
    if (occEmail && occEmail.includes("@")) {
      const [dbUser] = await db
        .select({ passwordHash: users.passwordHash })
        .from(users)
        .where(eq(users.email, occEmail))
        .limit(1);
      if (dbUser) {
        if (!isSentinelPasswordHash(dbUser.passwordHash)) {
          alreadyRegistered = true;
          hasPassword = true;
        } else if (dbUser.passwordHash === "GOOGLE_OAUTH_MANAGED") {
          alreadyRegistered = true;
          isGoogleAccount = true;
        }
      }
      const supaUser = await findSupabaseAuthUserByEmail(occEmail);
      if (supaUser) {
        alreadyRegistered = true;
        const providers = supaUser.app_metadata?.providers || (supaUser.app_metadata?.provider ? [supaUser.app_metadata.provider] : []);
        const identities = supaUser.identities || [];
        if (providers.includes("google") || identities.some((id: any) => id.provider === "google")) {
          isGoogleAccount = true;
        }
        if (providers.includes("email") || identities.some((id: any) => id.provider === "email")) {
          hasPassword = true;
        }
      }
    }

    return NextResponse.json({
      success: true,
      invite: {
        role: "tenant",
        occupant_id: occ.id,
        tenant_name: tenantDisplayName,
        contact_name: contactName,
        email: occ.email || "",
        property_id: resolvedProp?.id || "",
        property_name: resolvedProp?.property_name || "Commercial Centre",
        property_location: locationParts.join(", "),
        area_sqft: spArea,
        unit_label: unitLabel,
        owner_name: ownerName,
        owner_subscribed: ownerSubscribed,
        has_active_contract: Boolean(activeRow?.contract),
        contract_code: activeRow?.contract?.contract_code || null,
        end_date: activeRow?.contract?.end_date || null,
        monthly_rent_inr: monthlyRent,
        already_registered: alreadyRegistered,
        has_password: hasPassword,
        is_google_account: isGoogleAccount,
        invite_activated: Boolean(occMeta.invite_activated_at),
      },
    });
  } catch (err: any) {
    console.error("GET /api/invite/resolve error:", err);
    return NextResponse.json(
      { success: false, error: "Failed to verify invitation token" },
      { status: 500 }
    );
  }
}
