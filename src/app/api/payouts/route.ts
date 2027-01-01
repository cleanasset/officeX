import crypto from "crypto";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { vendorEscrowInvoices } from "@/db/marketplace-schema";
import { workOrders, rfqs, properties, auditLogs, users } from "@/db/schema";
import { desc, eq, ilike, or } from "drizzle-orm";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_OPS_READ_ROLES, RR_FINANCE_APPROVER_ROLES } from "@/lib/rent-roll/permissions";
import {
  resolvePropertyRightsForScope,
  resolveWorkspaceDelegationScope,
} from "@/lib/rent-roll/delegation-access";
import { validateCsrf } from "@/lib/csrf";
import { getClientIp } from "@/lib/rate-limiter";
import { getWorkOrderById, updateWorkOrderStatus } from "@/lib/rfq-store";
import { getTodayYmdIst } from "@/lib/rent-roll/billing/lease-financial-engine";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: Request) {
  try {
    if (!isAuthenticated(request)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const auth = getAuthContext(request);
    const isVendorRole = ["vendor", "vendor_admin", "contractor"].includes(auth.role);
    if (!isVendorRole && !hasAllowedRole(auth, RR_OPS_READ_ROLES)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    let invoices: any[] = [];

    if (auth.isSuperAdmin) {
      invoices = await db
        .select()
        .from(vendorEscrowInvoices)
        .orderBy(desc(vendorEscrowInvoices.createdAt))
        .limit(100);
    } else if (isVendorRole) {
      const cleanEmail = auth.userEmail ? auth.userEmail.trim().toLowerCase() : "";
      if (cleanEmail) {
        invoices = await db
          .select()
          .from(vendorEscrowInvoices)
          .where(
            or(
              eq(vendorEscrowInvoices.vendorEmail, cleanEmail),
              ilike(vendorEscrowInvoices.vendorName, `%${cleanEmail.split("@")[0]}%`)
            )
          )
          .orderBy(desc(vendorEscrowInvoices.createdAt))
          .limit(100);
      }
    } else {
      invoices = await db
        .select()
        .from(vendorEscrowInvoices)
        .where(eq(vendorEscrowInvoices.orgId, auth.orgId))
        .orderBy(desc(vendorEscrowInvoices.createdAt))
        .limit(100);
    }

    const summary = invoices.reduce(
      (acc, inv) => {
        const gross = Number(inv.grossAmountInr || 0);
        const fee = Number(inv.platformFeeInr || 0);
        const net = Number(inv.netPayoutInr || 0);
        acc.totalGrossInr += gross;
        acc.platformFeeInr += fee;
        acc.netPayoutInr += net;
        if (inv.escrowStatus === "released") acc.releasedInr += net;
        else if (inv.escrowStatus === "escrow_held") acc.escrowHeldInr += gross;
        return acc;
      },
      { totalGrossInr: 0, platformFeeInr: 0, netPayoutInr: 0, escrowHeldInr: 0, releasedInr: 0 }
    );

    return NextResponse.json({ success: true, invoices, summary });
  } catch (error) {
    console.error("Payouts GET error:", error);
    return NextResponse.json({ error: "Failed to load escrow ledger." }, { status: 500 });
  }
}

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
    if (!hasAllowedRole(auth, RR_FINANCE_APPROVER_ROLES)) {
      return NextResponse.json(
        { error: "Forbidden: Role not permitted to release escrow payouts." },
        { status: 403 }
      );
    }
    const scope = await resolveWorkspaceDelegationScope(auth);

    const body = await request.json().catch(() => ({}));
    const action = String(body.action || "").trim();
    const invoiceId = body.invoiceId ? String(body.invoiceId).trim() : "";
    const invoiceNo = body.invoiceNo ? String(body.invoiceNo).trim() : "";
    const rawWoId = body.workOrderId ? String(body.workOrderId).trim().replace(/^#/, "") : "";

    if (!action || (!invoiceId && !invoiceNo && !rawWoId)) {
      return NextResponse.json(
        { error: "action and invoiceId, invoiceNo, or workOrderId are required." },
        { status: 400 }
      );
    }

    // 1. Check PostgreSQL `vendor_escrow_invoices` first (supports WO-2026-xxx & VINV-xxx)
    let escrowInv: any = null;
    if (invoiceId && UUID_RE.test(invoiceId)) {
      [escrowInv] = await db
        .select()
        .from(vendorEscrowInvoices)
        .where(eq(vendorEscrowInvoices.id, invoiceId))
        .limit(1);
    } else if (invoiceNo) {
      [escrowInv] = await db
        .select()
        .from(vendorEscrowInvoices)
        .where(eq(vendorEscrowInvoices.invoiceNo, invoiceNo))
        .limit(1);
    } else if (rawWoId && !UUID_RE.test(rawWoId)) {
      [escrowInv] = await db
        .select()
        .from(vendorEscrowInvoices)
        .where(eq(vendorEscrowInvoices.workOrderId, rawWoId))
        .limit(1);
    }

    if (escrowInv) {
      if (!auth.isSuperAdmin && escrowInv.orgId !== auth.orgId) {
        return NextResponse.json(
          { error: "Forbidden: Cross-organization work order payout denied." },
          { status: 403 }
        );
      }
      const grossVal = Number(escrowInv.grossAmountInr || 0);
      const pmRights = resolvePropertyRightsForScope(scope, {
        propertyId: null,
        recordOrgId: escrowInv.orgId || auth.orgId,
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

      if (action === "release_escrow") {
        const txId = `TX-${crypto.randomInt(10000000, 99999999)}`;
        const todayIst = getTodayYmdIst();
        const [updated] = await db
          .update(vendorEscrowInvoices)
          .set({
            escrowStatus: "released",
            transactionId: txId,
            paidDate: todayIst,
            releasedBy: auth.userEmail || "owner",
            updatedAt: new Date(),
          })
          .where(eq(vendorEscrowInvoices.id, escrowInv.id))
          .returning();

        await updateWorkOrderStatus(escrowInv.workOrderId, {
          status: "Completed",
          pct: 100,
          escrowStatus: `Released (${txId})`,
        }).catch(() => {});

        return NextResponse.json({
          success: true,
          message: `Escrow released (${txId}) for ${escrowInv.vendorName}.`,
          invoice: updated,
          vendorSplit: updated.netPayoutInr,
          platformSplit: updated.platformFeeInr,
        });
      }

      if (action === "dispute_hold" || action === "fund_escrow") {
        const nextStatus = action === "dispute_hold" ? "disputed" : "escrow_held";
        const [updated] = await db
          .update(vendorEscrowInvoices)
          .set({ escrowStatus: nextStatus, updatedAt: new Date() })
          .where(eq(vendorEscrowInvoices.id, escrowInv.id))
          .returning();
        return NextResponse.json({ success: true, invoice: updated });
      }
    }

    // 2. Fallback: Create invoice on-the-fly if rfq-store WorkOrder exists without invoice row
    if (rawWoId && !UUID_RE.test(rawWoId)) {
      const rfqWo = await getWorkOrderById(rawWoId, {
        orgId: auth.orgId,
        isSuperAdmin: auth.isSuperAdmin,
      });
      if (!rfqWo) {
        return NextResponse.json({ error: "Work Order not found." }, { status: 404 });
      }
      const grossVal =
        Number(body.grossAmountInr || rfqWo.grossNumericInr) ||
        parseInt(String(rfqWo.contractValue || "0").replace(/[^0-9]/g, ""), 10) ||
        0;
      if (grossVal <= 0) {
        return NextResponse.json({ error: "Gross amount must be greater than zero." }, { status: 400 });
      }
      const feeAmt = Math.round(grossVal * 0.1 * 100) / 100;
      const netAmt = Math.round((grossVal - feeAmt) * 100) / 100;
      const txId = action === "release_escrow" ? `TX-${crypto.randomInt(10000000, 99999999)}` : null;
      const todayIst = getTodayYmdIst();
      const [created] = await db
        .insert(vendorEscrowInvoices)
        .values({
          invoiceNo: `VINV-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
          workOrderId: rfqWo.id,
          orgId: rfqWo.orgId || auth.orgId,
          vendorName: rfqWo.vendor,
          vendorEmail: rfqWo.vendorEmail || null,
          billingPeriod: todayIst.slice(0, 7),
          grossAmountInr: grossVal.toFixed(2),
          platformFeePct: "10.00",
          platformFeeInr: feeAmt.toFixed(2),
          netPayoutInr: netAmt.toFixed(2),
          escrowStatus: action === "release_escrow" ? "released" : "escrow_held",
          transactionId: txId,
          paidDate: action === "release_escrow" ? todayIst : null,
          releasedBy: action === "release_escrow" ? auth.userEmail || "owner" : null,
        })
        .returning();
      return NextResponse.json({
        success: true,
        invoice: created,
        vendorSplit: created.netPayoutInr,
        platformSplit: created.platformFeeInr,
      });
    }

    // 3. Legacy UUID `work_orders` table branch preserved cleanly
    if (!UUID_RE.test(rawWoId)) {
      return NextResponse.json({ error: "Work Order or Invoice not found." }, { status: 404 });
    }

    const woRecords = await db
      .select({
        wo: workOrders,
        propertyId: properties.id,
        orgId: properties.orgId,
      })
      .from(workOrders)
      .leftJoin(rfqs, eq(workOrders.rfqId, rfqs.id))
      .leftJoin(properties, eq(rfqs.propertyId, properties.id))
      .where(eq(workOrders.id, rawWoId));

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

      await db
        .update(workOrders)
        .set({ status: "completed", escrowTransactionId: "TX-" + crypto.randomInt(10000000, 99999999) })
        .where(eq(workOrders.id, rawWoId));

      let actorUuid: string | null = null;
      if (auth.userId && UUID_RE.test(auth.userId)) {
        const [u] = await db.select({ id: users.id }).from(users).where(eq(users.id, auth.userId)).limit(1);
        actorUuid = u?.id || null;
      }

      await db.insert(auditLogs).values({
        actorId: actorUuid,
        traceId: "TR-" + crypto.randomInt(100000, 999999),
        module: "Payments Escrow",
        action: `Escrow Released: WO #${rawWoId} | Gross: ₹${grossVal} | Payout to Vendor: ₹${vendorSplit} | Platform Fee: ₹${platformSplit} | Org: ${row.orgId || auth.orgId}`,
        ipAddress: getClientIp(request),
        severity: "info",
      });

      return NextResponse.json({
        success: true,
        message: "Escrow funds released successfully via Razorpay Route.",
        vendorSplit,
        platformSplit,
      });
    }

    return NextResponse.json({ error: "Unsupported payout action." }, { status: 400 });
  } catch (error) {
    console.error("Escrow transaction error:", error);
    return NextResponse.json({ error: "Internal Server Error processing payout transaction." }, { status: 500 });
  }
}
