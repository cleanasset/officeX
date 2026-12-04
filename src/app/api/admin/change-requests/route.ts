import { NextResponse } from "next/server";
import { db } from "@/db";
import { property, building, space } from "@/db/schema";
import { and, eq, inArray, sql } from "drizzle-orm";
import { requireAdmin } from "@/lib/api-auth-guard";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { readPlatformKv, writePlatformKv } from "@/lib/org-kv-store";

interface StoredChangeRequest {
  id: string;
  org_id: string;
  property_id: string;
  property_name: string;
  user_email: string;
  request_type: string;
  description: string;
  floors_to_remove?: string[];
  new_area_sqft?: number;
  status: "pending" | "approved" | "rejected";
  created_at: string;
}

const CHANGE_REQUESTS_KEY = "admin_change_requests_v1";

export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const allRequests = await readPlatformKv<StoredChangeRequest[]>(CHANGE_REQUESTS_KEY, []);

    const scoped = auth.isSuperAdmin
      ? allRequests
      : allRequests.filter((r) => r.org_id === auth.orgId);

    return NextResponse.json({
      success: true,
      data: scoped,
      pendingCount: scoped.filter((r) => r.status === "pending").length,
    });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to fetch change requests", message: err.message }, { status: 500 });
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
    if (!auth.isSuperAdmin && !["owner", "org_admin", "admin", "client_admin"].includes(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Only property owner or Super Admin can submit change requests" }, { status: 403 });
    }

    const body = await req.json();
    if (!body.property_id) {
      return NextResponse.json({ error: "property_id is required" }, { status: 400 });
    }

    // Verify caller owns the target property unless Super Admin
    const [prop] = await db
      .select({ id: property.id, org_id: property.org_id, property_name: property.property_name })
      .from(property)
      .where(
        and(
          eq(property.id, body.property_id),
          auth.isSuperAdmin ? sql`1=1` : eq(property.org_id, auth.orgId),
          sql`${property.deleted_at} IS NULL`
        )
      )
      .limit(1);

    if (!prop) {
      return NextResponse.json({ error: "Property not found or access denied" }, { status: 404 });
    }

    const allRequests = await readPlatformKv<StoredChangeRequest[]>(CHANGE_REQUESTS_KEY, []);
    const newRequest: StoredChangeRequest = {
      id: `CR-${Date.now()}`,
      org_id: prop.org_id,
      property_id: prop.id,
      property_name: prop.property_name || body.property_name || "Commercial Asset",
      user_email: auth.userEmail || "owner@officex.com",
      request_type: body.request_type || "sell_floors",
      description: body.description || "De-registration / Sale of floors requested by owner",
      floors_to_remove: body.floors_to_remove || [],
      new_area_sqft: body.new_area_sqft,
      status: "pending",
      created_at: new Date().toISOString(),
    };

    allRequests.unshift(newRequest);
    await writePlatformKv(CHANGE_REQUESTS_KEY, allRequests);

    return NextResponse.json({
      success: true,
      data: newRequest,
      message: "Change request submitted to Admin for verification and approval.",
    });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to submit change request", message: err.message }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    const guard = requireAdmin(req);
    if (guard.error) return guard.error;

    const body = await req.json();
    const { id, action } = body; // action: "approve" | "reject"

    const allRequests = await readPlatformKv<StoredChangeRequest[]>(CHANGE_REQUESTS_KEY, []);
    const targetReq = allRequests.find((r) => r.id === id);
    if (!targetReq) {
      return NextResponse.json({ error: "Change request not found" }, { status: 404 });
    }

    if (action === "approve") {
      targetReq.status = "approved";

      // If floors were sold / de-registered, remove ONLY spaces belonging to targetReq.property_id
      if (targetReq.floors_to_remove && targetReq.floors_to_remove.length > 0 && targetReq.property_id) {
        const floorNames = targetReq.floors_to_remove.map((f) =>
          f === "0" ? "Ground Floor" : `Floor ${f}`
        );

        const propBuildings = await db
          .select({ id: building.id })
          .from(building)
          .where(eq(building.property_id, targetReq.property_id));
        const propBuildingIds = propBuildings.map((b) => b.id);

        if (propBuildingIds.length > 0) {
          const spacesToRemove = await db
            .select({ id: space.id })
            .from(space)
            .where(and(inArray(space.building_id, propBuildingIds), inArray(space.floor_name, floorNames)));

          if (spacesToRemove.length > 0) {
            const sIds = spacesToRemove.map((s) => s.id);
            await db
              .update(space)
              .set({ deleted_at: new Date() })
              .where(inArray(space.id, sIds));
          }
        }
      }

      // If total area changed, update property table
      if (targetReq.new_area_sqft) {
        await db
          .update(property)
          .set({ total_leasable_area_sqft: String(targetReq.new_area_sqft) })
          .where(eq(property.id, targetReq.property_id));
      }

      await writePlatformKv(CHANGE_REQUESTS_KEY, allRequests);
      return NextResponse.json({
        success: true,
        message: "Request approved and property records updated successfully.",
        data: targetReq,
      });
    } else {
      targetReq.status = "rejected";
      await writePlatformKv(CHANGE_REQUESTS_KEY, allRequests);
      return NextResponse.json({
        success: true,
        message: "Request rejected.",
        data: targetReq,
      });
    }
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to process change request", message: err.message }, { status: 500 });
  }
}

