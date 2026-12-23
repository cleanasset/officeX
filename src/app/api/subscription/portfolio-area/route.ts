import { NextResponse } from "next/server";
import { db } from "@/db";
import { property, properties, building, space } from "@/db/schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { eq, and, sql } from "drizzle-orm";

export const dynamic = "force-dynamic";

/**
 * Universal Portfolio Area API
 * Calculates the exact cumulative leasable square footage across all active properties
 * for the authenticated organization to enforce mandatory minimum subscription floors.
 */
export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const userEmail = (auth.userEmail || "").toLowerCase().trim();
    const isMasterAdmin = auth.isSuperAdmin;

    if (!userEmail && !isMasterAdmin) {
      return NextResponse.json({
        success: true,
        orgId: null,
        totalPortfolioSqft: 0,
        propertyCount: 0,
        properties: [],
      });
    }

    const targetOrgId = auth.orgId;

    let totalArea = 0;
    const propertyItems: Array<{ id: string; name: string; areaSqft: number; source: string }> = [];
    const seenIds = new Set<string>();

    if (targetOrgId && /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(targetOrgId)) {
      // 1. Fetch from rent-roll `property` table
      try {
        const rrProps = await db
          .select({
            id: property.id,
            name: property.property_name,
            code: property.property_code,
            area: property.total_leasable_area_sqft,
          })
          .from(property)
          .where(
            and(
              eq(property.org_id, targetOrgId),
              sql`${property.deleted_at} IS NULL`
            )
          );

        // Sum non-deleted space chargeable area per property so Subscription reconciles with Register/MIS
        const spaceAreaByProp = new Map<string, number>();
        try {
          const spRows = await db
            .select({
              propertyId: building.property_id,
              area: space.chargeable_area_sqft,
            })
            .from(space)
            .innerJoin(building, eq(space.building_id, building.id))
            .where(
              and(
                eq(building.org_id, targetOrgId),
                sql`${space.deleted_at} IS NULL`,
                sql`${building.deleted_at} IS NULL`
              )
            );
          for (const sr of spRows) {
            if (!sr.propertyId) continue;
            spaceAreaByProp.set(sr.propertyId, (spaceAreaByProp.get(sr.propertyId) || 0) + (Number(sr.area) || 0));
          }
        } catch {}

        for (const p of rrProps) {
          const spSum = spaceAreaByProp.get(p.id) || 0;
          const area = Math.round(spSum > 0 ? spSum : Number(p.area) || 0);
          if (!seenIds.has(p.id)) {
            seenIds.add(p.id);
            totalArea += area;
            propertyItems.push({
              id: p.id,
              name: p.name || p.code || "Commercial Property",
              areaSqft: area,
              source: "rent_roll",
            });
          }
        }
      } catch (err) {
        console.warn("[Portfolio-Area] Error querying rent-roll property table:", err);
      }

      const deletedPropertyIds = new Set<string>();
      const deletedPropertyNames = new Set<string>();
      try {
        const deletedRr = await db
          .select({ id: property.id, name: property.property_name })
          .from(property)
          .where(and(eq(property.org_id, targetOrgId), sql`${property.deleted_at} IS NOT NULL`));
        for (const dp of deletedRr) {
          deletedPropertyIds.add(dp.id);
          if (dp.name) deletedPropertyNames.add(dp.name.trim().toLowerCase());
        }
      } catch {}

      // 2. Fetch from SaaS `properties` table (only if not soft-deleted in rent-roll `property`)
      try {
        const saasProps = await db
          .select({
            id: properties.id,
            name: properties.name,
            area: properties.totalArea,
          })
          .from(properties)
          .where(eq(properties.orgId, targetOrgId));

        for (const sp of saasProps) {
          const normName = String(sp.name || "").trim().toLowerCase();
          if (deletedPropertyIds.has(sp.id) || (normName && deletedPropertyNames.has(normName))) {
            continue;
          }
          if (!seenIds.has(sp.id)) {
            seenIds.add(sp.id);
            const area = Math.round(Number(sp.area) || 0);
            totalArea += area;
            propertyItems.push({
              id: sp.id,
              name: sp.name || "Property",
              areaSqft: area,
              source: "saas_properties",
            });
          }
        }
      } catch (err) {
        console.warn("[Portfolio-Area] Error querying saas properties table:", err);
      }
    }

    return NextResponse.json({
      success: true,
      orgId: targetOrgId || null,
      totalPortfolioSqft: totalArea,
      propertyCount: propertyItems.length,
      properties: propertyItems,
    });
  } catch (error: any) {
    console.error("[Portfolio-Area] Unexpected error:", error);
    return NextResponse.json(
      {
        success: false,
        error: "Failed to calculate portfolio area",
        totalPortfolioSqft: 0,
        propertyCount: 0,
        properties: [],
      },
      { status: 500 }
    );
  }
}

