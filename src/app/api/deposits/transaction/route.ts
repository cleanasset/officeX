import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  contract,
  contractCharge,
  depositTransactions,
  invoice,
  space,
  building,
  property,
  occupant,
} from "@/db/schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  resolveWorkspaceDelegationScope,
  resolvePropertyRightsForScope,
} from "@/lib/rent-roll/delegation-access";
import { getTodayYmdIst } from "@/lib/rent-roll/billing/lease-financial-engine";
import { eq, and, sql, inArray } from "drizzle-orm";

/**
 * S-47 Deposit Transactions API
 * Handles: receipt, top_up_demand, adjustment_against_dues, refund, forfeiture
 */
export async function POST(req: Request) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const ALLOWED_DEPOSIT_TX_WRITE_ROLES = new Set([
      "owner", "org_admin", "owner_principal", "finance_manager", "finance_checker", "finance_controller", "finance", "super_admin",
    ]);
    if (!auth.isSuperAdmin && !ALLOWED_DEPOSIT_TX_WRITE_ROLES.has(auth.role)) {
      return NextResponse.json({ error: `Forbidden: Role '${auth.role}' cannot record deposit transactions.` }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const body = await req.json();

    const {
      contract_id,
      transaction_type, // receipt | top_up_demand | adjustment_against_dues | refund | forfeiture
      instrument_type = "bank_transfer", // bank_guarantee | bank_transfer | cheque | demand_draft
      amount,
      date: txDate = getTodayYmdIst(),
      reference,
      bank_name,
      validity_date,
      invoice_ids = [],
      notes,
    } = body;

    if (!contract_id || !transaction_type || !amount) {
      return NextResponse.json(
        { error: "contract_id, transaction_type, and amount are mandatory" },
        { status: 400 }
      );
    }

    const txAmount = Number(amount);
    if (isNaN(txAmount) || txAmount <= 0) {
      return NextResponse.json(
        { error: "Amount must be a valid positive number" },
        { status: 400 }
      );
    }

    // 1. Fetch current contract details with property & tenant scope
    const [cRow] = await db
      .select({
        contract: contract,
        property_id: property.id,
        floor_name: space.floor_name,
        space_name: space.space_name,
        occupant_name: occupant.occupant_name,
      })
      .from(contract)
      .leftJoin(occupant, eq(contract.occupant_id, occupant.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .where(
        and(
          eq(contract.id, contract_id),
          auth.isSuperAdmin
            ? sql`1=1`
            : scope.authorizedOrgIds.length > 0
              ? inArray(contract.org_id, scope.authorizedOrgIds)
              : eq(contract.org_id, auth.orgId),
          sql`${contract.deleted_at} IS NULL`
        )
      )
      .limit(1);

    if (!cRow) {
      return NextResponse.json({ error: "Contract not found" }, { status: 404 });
    }

    const c = cRow.contract;
    if (
      !auth.isSuperAdmin &&
      !scope.canAccessPropertyRecord({
        recordOrgId: c.org_id,
        propertyId: cRow.property_id,
        occupantName: cRow.occupant_name,
        floorName: cRow.floor_name,
        spaceName: cRow.space_name,
      })
    ) {
      return NextResponse.json({ error: "Forbidden: Contract access denied" }, { status: 403 });
    }

    const currentHeld = Number(c.deposit_amount_inr) || 0;

    // Derive actual contractual required deposit from contract charges (6 months rent baseline)
    const chRows = await db
      .select()
      .from(contractCharge)
      .where(eq(contractCharge.contract_id, contract_id));
    const spAreaRows = c.space_id
      ? await db.select({ area: space.chargeable_area_sqft }).from(space).where(eq(space.id, c.space_id)).limit(1)
      : [];
    const areaVal = parseFloat(spAreaRows[0]?.area || "0") || 0;
    let monthlyContractRent = 0;
    for (const ch of chRows) {
      if (ch.is_included) continue;
      if ((ch.invoice_group || "rent").toLowerCase() !== "rent" && (ch.component || "").toLowerCase() !== "base_rent") continue;
      const r = parseFloat(ch.rate || "0") || 0;
      const b = (ch.calc_basis || "").toLowerCase();
      if (b === "per_sqft" || b === "per_area") monthlyContractRent += r * (parseFloat(ch.quantity_basis || String(areaVal)) || 0);
      else if (b === "per_seat") monthlyContractRent += r * (parseFloat(ch.quantity_basis || "1") || 1);
      else monthlyContractRent += r * (b === "fixed" ? 1 : parseFloat(ch.quantity_basis || "1") || 1);
    }
    const computedRequiredDeposit =
      monthlyContractRent > 0 ? Math.max(currentHeld, Math.round(monthlyContractRent * 6 * 100) / 100) : currentHeld;
    const projectedHeld =
      transaction_type === "receipt" || transaction_type === "received"
        ? currentHeld + txAmount
        : transaction_type === "adjustment_against_dues"
          ? Math.max(0, currentHeld - txAmount)
          : currentHeld;
    const computedShortfall = Math.max(0, Math.round((computedRequiredDeposit - projectedHeld) * 100) / 100);

    // 2. Business Validations per Spec S-47
    if (
      (transaction_type === "refund" ||
        transaction_type === "forfeiture" ||
        transaction_type === "adjustment_against_dues") &&
      txAmount > currentHeld + 0.01
    ) {
      return NextResponse.json(
        {
          error: `${transaction_type.replace(/_/g, " ")} amount (₹${txAmount.toLocaleString("en-IN")}) exceeds total held deposit (₹${currentHeld.toLocaleString("en-IN")})`,
        },
        { status: 400 }
      );
    }

    // Determine initial status based on approval requirements
    let initialStatus = "active";
    if (transaction_type === "refund" || transaction_type === "forfeiture") {
      initialStatus = "pending_approval";
    }

    // 3. Insert transaction
    const [inserted] = await db
      .insert(depositTransactions)
      .values({
        contractId: contract_id,
        orgId: c.org_id || auth.orgId,
        occupantId: c.occupant_id,
        transactionType: transaction_type,
        instrumentType: instrument_type,
        amount: txAmount.toFixed(2),
        bankName: bank_name,
        instrumentReference: reference,
        validityDate: validity_date || null,
        requiredDepositAmount: computedRequiredDeposit.toFixed(2),
        shortfallAmount: computedShortfall.toFixed(2),
        status: initialStatus,
        invoiceIds: invoice_ids.length > 0 ? invoice_ids : null,
        notes: notes || null,
      })
      .returning();

    // 4. Update contract held deposit for receipts or immediate adjustments
    if (transaction_type === "receipt" || transaction_type === "received") {
      const newHeld = Math.round((currentHeld + txAmount) * 100) / 100;
      await db
        .update(contract)
        .set({
          deposit_amount_inr: newHeld.toFixed(2),
          updated_at: new Date(),
          updated_by: auth.userId,
        })
        .where(eq(contract.id, contract_id));
    } else if (transaction_type === "adjustment_against_dues") {
      const newHeld = Math.max(0, Math.round((currentHeld - txAmount) * 100) / 100);
      await db
        .update(contract)
        .set({
          deposit_amount_inr: newHeld.toFixed(2),
          updated_at: new Date(),
          updated_by: auth.userId,
        })
        .where(eq(contract.id, contract_id));

      // If invoice_ids provided, strictly verify ownership and update BOTH amount_paid and balance_due
      if (Array.isArray(invoice_ids) && invoice_ids.length > 0) {
        let remainingToAllocate = txAmount;
        for (const invId of invoice_ids) {
          if (remainingToAllocate <= 0.005) break;
          const [inv] = await db
            .select()
            .from(invoice)
            .where(
              and(
                eq(invoice.id, invId),
                eq(invoice.org_id, c.org_id),
                eq(invoice.occupant_id, c.occupant_id)
              )
            )
            .limit(1);
          if (inv) {
            const currentBal = Number(inv.balance_due) || 0;
            const currentPaid = Number(inv.amount_paid) || 0;
            const allocAmt = Math.round(Math.min(currentBal, remainingToAllocate) * 100) / 100;
            if (allocAmt > 0) {
              const newPaid = Math.round((currentPaid + allocAmt) * 100) / 100;
              const newBal = Math.max(0, Math.round((currentBal - allocAmt) * 100) / 100);
              await db
                .update(invoice)
                .set({
                  amount_paid: newPaid.toFixed(2),
                  balance_due: newBal.toFixed(2),
                  status: newBal <= 0.01 ? "paid" : "partially_paid",
                  updated_at: new Date(),
                })
                .where(eq(invoice.id, invId));
              remainingToAllocate = Math.round((remainingToAllocate - allocAmt) * 100) / 100;
            }
          }
        }
      }
    }

    return NextResponse.json({
      success: true,
      message:
        initialStatus === "pending_approval"
          ? "Deposit transaction submitted for approval"
          : "Deposit transaction recorded successfully",
      transaction: inserted,
    });
  } catch (error: any) {
    console.error("POST /api/deposits/transaction error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to record deposit transaction" },
      { status: 500 }
    );
  }
}

/**
 * Approve or reject deposit transactions (e.g. refund / forfeiture)
 */
export async function PUT(req: Request) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const ALLOWED_DEPOSIT_TX_APPROVE_ROLES = new Set([
      "owner", "org_admin", "owner_principal", "finance_manager", "finance_checker", "finance_controller", "finance", "approver", "super_admin",
    ]);
    if (!auth.isSuperAdmin && !ALLOWED_DEPOSIT_TX_APPROVE_ROLES.has(auth.role)) {
      return NextResponse.json({ error: `Forbidden: Role '${auth.role}' cannot approve/reject deposit refunds or forfeitures.` }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const body = await req.json();
    const { transaction_id, action, notes } = body;

    if (!transaction_id || !action) {
      return NextResponse.json(
        { error: "transaction_id and action ('approve' | 'reject') are required" },
        { status: 400 }
      );
    }

    const [txRow] = await db
      .select({
        tx: depositTransactions,
        property_id: property.id,
        contract_org_id: contract.org_id,
        floor_name: space.floor_name,
        space_name: space.space_name,
        occupant_name: occupant.occupant_name,
      })
      .from(depositTransactions)
      .leftJoin(contract, eq(depositTransactions.contractId, contract.id))
      .leftJoin(occupant, eq(contract.occupant_id, occupant.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .where(
        and(
          eq(depositTransactions.id, transaction_id),
          auth.isSuperAdmin
            ? sql`1=1`
            : scope.authorizedOrgIds.length > 0
              ? inArray(depositTransactions.orgId, scope.authorizedOrgIds)
              : eq(depositTransactions.orgId, auth.orgId)
        )
      )
      .limit(1);

    if (!txRow) {
      return NextResponse.json({ error: "Transaction not found" }, { status: 404 });
    }

    const tx = txRow.tx;
    if (
      !auth.isSuperAdmin &&
      !scope.canAccessPropertyRecord({
        recordOrgId: txRow.contract_org_id || tx.orgId,
        propertyId: txRow.property_id,
        occupantName: txRow.occupant_name,
        floorName: txRow.floor_name,
        spaceName: txRow.space_name,
      })
    ) {
      return NextResponse.json({ error: "Forbidden: Transaction access denied" }, { status: 403 });
    }

    if (
      action === "approve" &&
      (tx.transactionType === "refund" || tx.transactionType === "forfeiture")
    ) {
      const pmRights = resolvePropertyRightsForScope(scope, {
        propertyId: txRow.property_id,
        recordOrgId: txRow.contract_org_id || tx.orgId,
        isSuperAdmin: auth.isSuperAdmin,
      });

      if (pmRights) {
        if (pmRights.depositRefunds === "requires_approval") {
          return NextResponse.json(
            { error: "Requires Owner Sign-off: Security deposit refunds must be approved by the Property Owner." },
            { status: 403 }
          );
        }
        const txAmount = Number(tx.amount) || 0;
        if (pmRights.depositRefunds === "under_50k" && txAmount >= 50000) {
          return NextResponse.json(
            {
              error: `Refund of ₹${txAmount.toLocaleString("en-IN")} exceeds your ₹50,000 delegated limit. Property Owner sign-off required.`,
            },
            { status: 403 }
          );
        }
      }
    }

    // Strict state guard: prevent double-deduction on replayed approve/reject calls
    if (tx.status !== "pending_approval") {
      return NextResponse.json(
        { error: `Transaction has already been processed (current status: '${tx.status}').` },
        { status: 400 }
      );
    }

    const newStatus = action === "approve" ? "approved" : "rejected";

    const [updated] = await db
      .update(depositTransactions)
      .set({
        status: newStatus,
        approvedBy: auth.userId,
        notes: notes ? `${tx.notes || ""}\n[${action.toUpperCase()}] ${notes}` : tx.notes,
      })
      .where(and(eq(depositTransactions.id, transaction_id), eq(depositTransactions.status, "pending_approval")))
      .returning();

    if (!updated) {
      return NextResponse.json({ error: "Transaction was already processed concurrently." }, { status: 409 });
    }

    // If approved refund or forfeiture, deduct from contract deposit balance
    if (action === "approve" && ["refund", "forfeiture", "adjustment_against_dues"].includes(String(tx.transactionType || "").toLowerCase())) {
      const [c] = await db.select().from(contract).where(eq(contract.id, tx.contractId)).limit(1);
      if (c) {
        const currentHeld = Number(c.deposit_amount_inr) || 0;
        const newHeld = Math.max(0, currentHeld - Number(tx.amount));
        await db
          .update(contract)
          .set({
            deposit_amount_inr: String(newHeld),
            updated_at: new Date(),
            updated_by: auth.userId,
          })
          .where(eq(contract.id, tx.contractId));
      }
    }

    return NextResponse.json({
      success: true,
      message: `Deposit transaction ${action}d successfully`,
      transaction: updated,
    });
  } catch (error: any) {
    console.error("PUT /api/deposits/transaction error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to update transaction status" },
      { status: 500 }
    );
  }
}
