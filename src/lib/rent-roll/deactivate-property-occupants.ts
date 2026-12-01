import { db } from "@/db";
import { building, contract, occupant, property, space } from "@/db/schema";
import { and, eq, ne, sql } from "drizzle-orm";

/**
 * Soft-deletes / deactivates occupants tied to a deleted property (either via leases
 * or uncontracted metadata association) whenever they hold no remaining active leases
 * on any other non-deleted property. Frees up their email & identifiers for reuse.
 */
export async function deactivateOrphanedPropertyOccupants(params: {
  propertyId: string;
  orgId?: string | null;
  affectedOccupantIds?: Array<string | null | undefined>;
}): Promise<number> {
  const { propertyId, orgId, affectedOccupantIds = [] } = params;
  const candidateIds = new Set<string>(
    affectedOccupantIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
  );

  // Also capture uncontracted occupants registered directly under this property via metadata
  if (orgId) {
    try {
      const orgOccupants = await db
        .select({ id: occupant.id, source_row_id: occupant.source_row_id })
        .from(occupant)
        .where(and(eq(occupant.org_id, orgId), sql`${occupant.deleted_at} IS NULL`));

      for (const occ of orgOccupants) {
        if (occ.source_row_id && typeof occ.source_row_id === "string" && occ.source_row_id.startsWith("{")) {
          try {
            const meta = JSON.parse(occ.source_row_id);
            if (meta.property_id === propertyId) {
              candidateIds.add(occ.id);
            }
          } catch {}
        }
      }
    } catch (e) {
      console.warn("Orphaned occupant cascade metadata lookup:", e);
    }
  }

  let deactivatedCount = 0;
  for (const occId of candidateIds) {
    const surviving = await db
      .select({ id: contract.id })
      .from(contract)
      .innerJoin(space, eq(contract.space_id, space.id))
      .innerJoin(building, eq(space.building_id, building.id))
      .innerJoin(property, eq(building.property_id, property.id))
      .where(
        and(
          eq(contract.occupant_id, occId),
          sql`${contract.deleted_at} IS NULL`,
          ne(contract.contract_status, "terminated"),
          sql`${space.deleted_at} IS NULL`,
          sql`${building.deleted_at} IS NULL`,
          sql`${property.deleted_at} IS NULL`,
          ne(property.id, propertyId)
        )
      )
      .limit(1);

    if (surviving.length === 0) {
      await db
        .update(occupant)
        .set({
          occupant_status: "inactive",
          deleted_at: new Date(),
          updated_at: new Date(),
        })
        .where(eq(occupant.id, occId));
      deactivatedCount++;
    }
  }

  return deactivatedCount;
}
