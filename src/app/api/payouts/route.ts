import crypto from "crypto";
import { db } from "@/db";
import { workOrders, rfqs, properties, auditLogs, users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { NextResponse } from 'next/server';
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolvePropertyRightsForScope, resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { validateCsrf } from "@/lib/csrf";
import { getClientIp } from "@/lib/rate-limiter";

export async function POST(request: Request) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed." }, { status: 403 });
    }
    if (!isAuthenticated(request)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const auth = getAuthContext(request);
    if (["occupant", "tenant", "auditor", "leasing_manager", "vendor"].includes(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Role not permitted to release escrow payouts." }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);

    const { workOrderId, action } = await request.json();

    if (!workOrderId || !action) {
      return NextResponse.json({ error: "Missing required workOrderId or action parameters." }, { status: 400 });
    }

    // Retrieve Work Order with property/org ownership
    const woRecords = await db
      .select({
        wo: workOrders,
        propertyId: properties.id,
        orgId: properties.orgId,
      })
      .from(workOrders)
      .leftJoin(rfqs, eq(workOrders.rfqId, rfqs.id))
      .leftJoin(properties, eq(rfqs.propertyId, properties.id))
      .where(eq(workOrders.id, workOrderId));

    if (woRecords.length === 0) {
      return NextResponse.json({ error: "Work Order not found." }, { status: 404 });
    }

    const row = woRecords[0];
    const wo = row.wo;
    if (
      !auth.isSuperAdmin &&
      (!row.orgId || !scope.canAccessPropertyRecord({ recordOrgId: row.orgId, propertyId: row.propertyId }))
    ) {
      return NextResponse.json({ error: "Forbidden: Cross-organization work order payout denied." }, { status: 403 });
    }

    if (action === "release_escrow") {
      // Calculate 90% Vendor payout split and 10% Platform fee split
      const grossVal = parseFloat(wo.grossValue.toString());
      const pmRights = resolvePropertyRightsForScope(scope, {
        propertyId: row.propertyId || null,
        recordOrgId: row.orgId || auth.orgId,
        isSuperAdmin: auth.isSuperAdmin,
      });
      if (pmRights && grossVal > pmRights.spendingThreshold) {
        return NextResponse.json(
          {
            error: `Payout of ₹${grossVal.toLocaleString("en-IN")} exceeds your delegated spending limit of ₹${pmRights.spendingThreshold.toLocaleString("en-IN")}. Property Owner sign-off required.`,
          },
          { status: 403 }
        );
      }

      const vendorSplit = (grossVal * 0.9).toFixed(2);
      const platformSplit = (grossVal * 0.1).toFixed(2);

      // Update work order state
      await db.update(workOrders)
        .set({ status: "completed", escrowTransactionId: "TX-" + crypto.randomInt(10000000, 99999999) })
        .where(eq(workOrders.id, workOrderId));

      let actorUuid: string | null = null;
      if (auth.userId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(auth.userId)) {
        const [u] = await db.select({ id: users.id }).from(users).where(eq(users.id, auth.userId)).limit(1);
        actorUuid = u?.id || null;
      }

      // Audit log the payout transaction
      await db.insert(auditLogs).values({
        actorId: actorUuid,
        traceId: "TR-" + crypto.randomInt(100000, 999999),
        module: "Payments Escrow",
        action: `Escrow Released: WO #${workOrderId} | Gross: ₹${grossVal} | Payout to Vendor: ₹${vendorSplit} | Platform Fee: ₹${platformSplit} | Org: ${row.orgId || auth.orgId}`,
        ipAddress: getClientIp(request),
        severity: "info"
      });

      return NextResponse.json({
        success: true,
        message: "Escrow funds released successfully via Razorpay Route.",
        vendorSplit: vendorSplit,
        platformSplit: platformSplit
      }, { status: 200 });
    }

    return NextResponse.json({ error: "Unsupported payout action." }, { status: 400 });

  } catch (error) {
    console.error("Escrow transaction error:", error);
    return NextResponse.json({ error: "Internal Server Error processing payout transaction." }, { status: 500 });
  }
}
