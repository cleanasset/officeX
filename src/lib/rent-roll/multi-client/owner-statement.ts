import { db } from "@/db";
import { expenses } from "@/db/schema";
import {
  client_account,
  management_mandate,
  billing_entity,
  invoice,
  occupant,
} from "@/db/rent-roll-schema";
import { getTodayYmdIst } from "@/lib/rent-roll/billing/lease-financial-engine";
import { eq, and, sql, desc } from "drizzle-orm";

export interface OwnerStatementResult {
  client_account_id: string;
  client_name: string;
  client_code: string;
  billing_entity: {
    entity_name: string;
    entity_code: string;
    gst_number?: string | null;
    pan_number?: string | null;
  } | null;
  period_start: string;
  period_end: string;
  statement_date: string;
  gross_invoiced_inr: number;
  gross_collections_inr: number;
  management_fee: {
    fee_structure: string;
    rate_or_fixed: string;
    fee_amount_inr: number;
  };
  mgmt_fee_percent: number;
  gst_on_fee_inr: number;
  operating_expenses_inr: number;
  net_payable_to_owner_inr: number;
  invoices_summary: Array<{
    invoice_number: string;
    invoice_date: string;
    occupant_name: string;
    gross_total: number;
    amount_paid: number;
    balance_due: number;
    status: string;
  }>;
}

export async function generateOwnerStatement(
  orgId: string,
  clientAccountId: string,
  periodStart?: string,
  periodEnd?: string
): Promise<OwnerStatementResult> {
  // 1. Get client account
  const [client] = await db
    .select()
    .from(client_account)
    .where(eq(client_account.id, clientAccountId));

  if (!client) throw new Error("Client account not found");

  // 2. Get billing entity if attached
  let billingEntityInfo = null;
  if (client.billing_entity_id) {
    const [be] = await db
      .select()
      .from(billing_entity)
      .where(eq(billing_entity.id, client.billing_entity_id));
    if (be) {
      billingEntityInfo = {
        entity_name: be.entity_name,
        entity_code: be.entity_code,
        gst_number: be.gst_number,
        pan_number: be.pan_number,
      };
    }
  }

  // 3. Get active management mandate
  const [mandate] = await db
    .select()
    .from(management_mandate)
    .where(
      and(
        eq(management_mandate.client_account_id, clientAccountId),
        eq(management_mandate.is_active, true)
      )
    )
    .orderBy(desc(management_mandate.created_at));

  // 4. Query invoices in this client account (include disputed so partially paid collections aren't hidden)
  const invoiceConditions = [
    eq(invoice.client_account_id, clientAccountId),
    sql`${invoice.status} IN ('issued', 'partially_paid', 'paid', 'overdue', 'disputed')`,
  ];
  if (orgId) {
    invoiceConditions.push(eq(invoice.org_id, orgId));
  }
  if (periodStart) {
    invoiceConditions.push(sql`${invoice.period_start} >= ${periodStart}`);
  }
  if (periodEnd) {
    invoiceConditions.push(sql`${invoice.period_end} <= ${periodEnd}`);
  }

  const invoicesList = await db
    .select({
      id: invoice.id,
      invoice_number: invoice.invoice_number,
      invoice_date: invoice.invoice_date,
      occupant_id: invoice.occupant_id,
      gross_total: invoice.gross_total,
      amount_paid: invoice.amount_paid,
      balance_due: invoice.balance_due,
      status: invoice.status,
      occupant_name: occupant.occupant_name,
    })
    .from(invoice)
    .leftJoin(occupant, eq(invoice.occupant_id, occupant.id))
    .where(and(...invoiceConditions));

  const grossInvoiced = invoicesList.reduce(
    (sum, inv) => sum + (parseFloat(inv.gross_total || "0") || 0),
    0
  );

  const grossCollections = invoicesList.reduce(
    (sum, inv) => sum + (parseFloat(inv.amount_paid || "0") || 0),
    0
  );

  // 5. Calculate management fee + 18% GST + live operating expenses
  let feeStructure = "none";
  let feePct = 0;
  let feeRateStr = "0% (No active mandate)";
  let feeAmount = 0;

  if (mandate) {
    feeStructure = mandate.fee_structure;
    const pct = parseFloat(mandate.fee_percent || "0");
    const fixed = parseFloat(mandate.fee_fixed_inr || "0");
    feePct = pct;

    if (feeStructure === "percentage") {
      feeRateStr = `${pct}% of collections`;
      feeAmount = Math.round((grossCollections * pct) / 100);
    } else if (feeStructure === "fixed") {
      feeRateStr = `₹${fixed.toLocaleString("en-IN")} fixed`;
      feeAmount = Math.round(fixed);
      feePct = grossCollections > 0 ? Math.round((fixed / grossCollections) * 10000) / 100 : 0;
    } else if (feeStructure === "hybrid") {
      feeRateStr = `₹${fixed.toLocaleString("en-IN")} fixed + ${pct}% of collections`;
      feeAmount = Math.round(fixed + (grossCollections * pct) / 100);
    }
  } else if (!client.is_self) {
    // Only apply default management fee when managing a third-party client account without explicit override
    feeStructure = "none";
    feeAmount = 0;
  }

  const gstOnFee = feeAmount > 0 ? Math.round(feeAmount * 0.18 * 100) / 100 : 0;

  // Query real operating expenses only for self-managed owner accounts (avoid deducting Owner B's org-wide expenses from Owner A)
  let operatingExpenses = 0;
  if (client.is_self) {
    try {
      const expConds = [eq(expenses.orgId, orgId || client.org_id)];
      if (periodStart) expConds.push(sql`${expenses.expenseDate} >= ${periodStart}`);
      if (periodEnd) expConds.push(sql`${expenses.expenseDate} <= ${periodEnd}`);
      const expRows = await db
        .select({ totalAmount: expenses.totalAmount, amount: expenses.amount })
        .from(expenses)
        .where(and(...expConds));
      operatingExpenses = Math.round(
        expRows.reduce((s, e) => s + (parseFloat(String(e.totalAmount || e.amount || "0")) || 0), 0) * 100
      ) / 100;
    } catch {}
  }

  const todayIst = getTodayYmdIst();
  const netPayable = Math.round((grossCollections - feeAmount - gstOnFee - operatingExpenses) * 100) / 100;

  return {
    client_account_id: client.id,
    client_name: client.client_name,
    client_code: client.client_code,
    billing_entity: billingEntityInfo,
    period_start: periodStart || `${todayIst.slice(0, 7)}-01`,
    period_end: periodEnd || todayIst,
    statement_date: todayIst,
    gross_invoiced_inr: Math.round(grossInvoiced * 100) / 100,
    gross_collections_inr: Math.round(grossCollections * 100) / 100,
    management_fee: {
      fee_structure: feeStructure,
      rate_or_fixed: feeRateStr,
      fee_amount_inr: Math.round(feeAmount * 100) / 100,
    },
    mgmt_fee_percent: feePct,
    gst_on_fee_inr: gstOnFee,
    operating_expenses_inr: operatingExpenses,
    net_payable_to_owner_inr: netPayable,
    invoices_summary: invoicesList.map((inv) => ({
      invoice_number: inv.invoice_number,
      invoice_date: inv.invoice_date,
      occupant_name: inv.occupant_name || "Occupant",
      gross_total: parseFloat(inv.gross_total || "0") || 0,
      amount_paid: parseFloat(inv.amount_paid || "0") || 0,
      balance_due: parseFloat(inv.balance_due || "0") || 0,
      status: inv.status,
    })),
  };
}
