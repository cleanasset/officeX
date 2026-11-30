import { db } from "@/db";
import { organization, client_account, property } from "@/db/rent-roll-schema";
import { eq, sql } from "drizzle-orm";
import { createHash } from "crypto";

export function getDeterministicOrgId(email: string): string {
  const clean = email.trim().toLowerCase();
  const hash = createHash("sha256").update(`officex-org:${clean}`).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

export function getDeterministicClientAccountId(email: string): string {
  const clean = email.trim().toLowerCase();
  const hash = createHash("sha256").update(`officex-client:${clean}`).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

export function getDeterministicUserId(email: string): string {
  const clean = email.trim().toLowerCase();
  const hash = createHash("sha256").update(`officex-user:${clean}`).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

/**
 * Ensures that an organization and primary client_account exist in PostgreSQL
 * for the given orgId and clientAccountId.
 */
export async function ensureTenantOrgRecord(
  orgId: string,
  clientAccountId?: string | null,
  userEmail?: string | null
): Promise<{ orgId: string; clientAccountId: string }> {
  const finalClientAccountId = clientAccountId || getDeterministicClientAccountId(userEmail || orgId);

  try {
    const existingOrg = await db
      .select({ id: organization.id })
      .from(organization)
      .where(eq(organization.id, orgId))
      .limit(1);

    const emailPrefix = userEmail ? userEmail.split("@")[0].replace(/[^a-zA-Z0-9]/g, "") : "portfolio";
    const orgName = userEmail ? `${userEmail.split("@")[0]}'s Commercial Entity` : "Commercial Property Workspace";
    const orgSlug = `${emailPrefix || "org"}-${orgId.slice(0, 8)}`;

    if (existingOrg.length === 0) {
      await db
        .insert(organization)
        .values({
          id: orgId,
          name: orgName,
          slug: orgSlug,
          subscription_status: "active",
        })
        .onConflictDoNothing();
    }

    // Ensure organizations (plural) table also has the record for legacy/canonical FK compatibility
    try {
      await db.execute(sql`
        INSERT INTO organizations (id, name, slug, subscription_status)
        VALUES (${orgId}, ${orgName}, ${orgSlug}, 'active')
        ON CONFLICT (id) DO NOTHING
      `);
    } catch {
      // ignore
    }

    const existingClient = await db
      .select({ id: client_account.id })
      .from(client_account)
      .where(eq(client_account.id, finalClientAccountId))
      .limit(1);

    if (existingClient.length === 0) {
      await db
        .insert(client_account)
        .values({
          id: finalClientAccountId,
          org_id: orgId,
          client_name: "Primary Commercial Portfolio",
          client_code: `CLI-${orgId.slice(0, 6).toUpperCase()}`,
          is_self: true,
        })
        .onConflictDoNothing();
    }
  } catch (err: unknown) {
    // If concurrent insert occurred or constraint already satisfied, ignore
    console.warn("ensureTenantOrgRecord notice:", err instanceof Error ? err.message : err);
  }

  return { orgId, clientAccountId: finalClientAccountId };
}

/**
 * Ensures a canonical Rent Roll `property` row also has a matching mirror row in legacy
 * `properties` (with the same UUID) so PostgreSQL FKs such as `invoices_property_id_properties_id_fk`
 * succeed seamlessly across manual billing runs and autonomous invoice generation.
 */
export async function ensureLegacyPropertyRecord(propertyId?: string | null): Promise<void> {
  if (!propertyId) return;
  try {
    const [prop] = await db
      .select({
        id: property.id,
        org_id: property.org_id,
        client_account_id: property.client_account_id,
        property_name: property.property_name,
        property_type: property.property_type,
        address: property.address,
        city: property.city,
        state: property.state,
        postal_code: property.postal_code,
        total_leasable_area_sqft: property.total_leasable_area_sqft,
      })
      .from(property)
      .where(eq(property.id, propertyId))
      .limit(1);

    if (!prop) return;

    await ensureTenantOrgRecord(prop.org_id, prop.client_account_id);

    const safeName = (prop.property_name || "Commercial Property").trim().slice(0, 255) || "Commercial Property";
    const safeType = (prop.property_type || "office").trim().slice(0, 100) || "office";
    const safeCity = (prop.city || "Mumbai").trim().slice(0, 100) || "Mumbai";
    const safeState = prop.state ? prop.state.trim().slice(0, 100) : null;
    const safeAddress =
      (prop.address || [prop.city, prop.state].filter(Boolean).join(", ") || "India").trim() || "India";
    const safePincode = (prop.postal_code || "400001").trim().slice(0, 10) || "400001";
    const areaNum = Math.max(0, Number(prop.total_leasable_area_sqft) || 1000);
    const safeArea = Math.min(areaNum, 9999999999).toFixed(2);

    await db.execute(sql`
      INSERT INTO properties (id, org_id, name, type, address, city, state, pincode, total_area)
      VALUES (
        ${prop.id},
        ${prop.org_id},
        ${safeName},
        ${safeType},
        ${safeAddress},
        ${safeCity},
        ${safeState},
        ${safePincode},
        ${safeArea}
      )
      ON CONFLICT (id) DO NOTHING
    `);
  } catch (err: unknown) {
    console.warn("ensureLegacyPropertyRecord notice:", err instanceof Error ? err.message : err);
  }
}
