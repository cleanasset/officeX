/**
 * OFFICEX Rent Roll — Nightly & Batch Invoice Generation Job (§4.10, §13, RR-FIN-01 to RR-FIN-06)
 * 
 * Automatically creates draft billing invoices and canonical invoice_line records
 * from approved active commercial and flex contracts.
 * 
 * Features:
 * - Strict Idempotency: prevents duplicate invoice generation for the same contract + billing month
 * - Formula Selection: executes F-01 through F-25 via billing-calculator
 * - Multi-Tenant Isolation: scopes all records by org_id and client_account_id
 * - Maker-Checker Ready: generates with status = 'draft' for finance approval
 */

import { db } from "@/db";
import {
  contract,
  occupant,
  space,
  building,
  property,
  contractSpace,
  contractCharge,
  rentStep,
  concession,
  taxProfile,
  invoice,
  invoice_line,
} from "@/db/schema";
import { eq, and, sql, desc, or, gte, lte, inArray } from "drizzle-orm";
import {
  calculateBilling,
  parseBillingMonth,
  round2,
  formatDate,
  ContractChargeInput,
  RentStepInput,
  ConcessionInput,
} from "@/lib/rent-roll/billing/billing-calculator";
import {
  addDaysYmd,
  computeInvoiceDueDateYmd,
  getTodayYmdIst,
  parseContractFinancialMeta,
} from "@/lib/rent-roll/billing/lease-financial-engine";
import { ensureLegacyPropertyRecord, ensureTenantOrgRecord } from "@/lib/rent-roll/ensure-org";

export interface GenerateInvoicesOptions {
  orgId?: string;
  clientAccountId?: string;
  contractId?: string;
  contractIds?: string[];
  billingMonth?: string; // "YYYY-MM", defaults to current month
  periodStart?: string;  // "YYYY-MM-DD"
  periodEnd?: string;    // "YYYY-MM-DD"
  overrideCharges?: Array<{
    contract_charge_id?: string;
    charge_type_id?: string;
    custom_amount: number;
    description?: string;
  }>;
  autoApprove?: boolean; // if true, sets status to 'issued' instead of 'draft'
  userId?: string;
}

export interface InvoiceGenerationResult {
  success: boolean;
  billing_month: string;
  invoices_created: number;
  invoices_skipped: number;
  skipped_rent_free?: number;
  total_amount: number;
  created_invoices: Array<{
    id: string;
    invoice_number: string;
    org_id: string;
    contract_id: string;
    occupant_id: string;
    occupant_name: string;
    occupant_email?: string | null;
    property_name?: string | null;
    space_name?: string | null;
    due_date: string;
    invoice_date: string;
    period_start: string;
    period_end: string;
    subtotal: number;
    gst_amount: number;
    gross_total: number;
    status: string;
  }>;
  errors: Array<{
    contract_id: string;
    contract_code?: string;
    error: string;
  }>;
}

/**
 * Calculates current Indian Financial Year string (e.g. "2026-27")
 */
export function getFiscalYear(dateObj = new Date()): string {
  // Use IST (Asia/Kolkata) so invoices around midnight IST on Apr 1 never land in the prior FY
  const istYmd = new Date(dateObj.getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);
  const y = parseInt(istYmd.slice(0, 4), 10);
  const m = parseInt(istYmd.slice(5, 7), 10); // 1-12
  if (m >= 4) {
    return `${y}-${String(y + 1).slice(-2)}`;
  }
  return `${y - 1}-${String(y).slice(-2)}`;
}

/**
 * Generate a unique sequential invoice number scoped per organization
 */
export async function generateInvoiceNumber(orgId?: string): Promise<string> {
  const now = new Date();
  const fy = getFiscalYear(now);
  const prefix = `INV-${fy}`;
  const fyEsc = fy.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // RR-74: Match only clean 1–6 digit sequential suffixes (ignore legacy timestamp-poisoned numbers)
  const seqRe = new RegExp(`^INV-(?:RENT-|CAM-|UTIL-)?${fyEsc}-(\\d{1,6})$`);

  try {
    // Scan globally for this FY because invoices_invoice_number_idx is globally unique across orgs
    const existing = await db
      .select({ invoice_number: invoice.invoice_number })
      .from(invoice)
      .where(sql`${invoice.invoice_number} LIKE ${`INV-%${fy}-%`}`);

    let maxSeq = 0;
    for (const row of existing) {
      const m = seqRe.exec(String(row.invoice_number || "").trim());
      if (m) {
        const val = parseInt(m[1], 10);
        if (Number.isFinite(val) && val > maxSeq) maxSeq = val;
      }
    }
    return `${prefix}-${String(maxSeq + 1).padStart(4, "0")}`;
  } catch (e) {
    // Deterministic fallback only on transient DB error
    return `${prefix}-0001`;
  }
}

/**
 * Main batch invoice generation engine
 */
export async function generateInvoicesBatch(
  options: GenerateInvoicesOptions = {}
): Promise<InvoiceGenerationResult> {
  const todayYmdIst = getTodayYmdIst();
  const currentMonthStr = todayYmdIst.slice(0, 7);
  const billingMonth = options.billingMonth || currentMonthStr;

  const { year, month, daysInMonth } = parseBillingMonth(billingMonth);
  const periodStart = options.periodStart || `${year}-${String(month).padStart(2, "0")}-01`;
  const periodEnd = options.periodEnd || `${year}-${String(month).padStart(2, "0")}-${String(daysInMonth).padStart(2, "0")}`;
  const fyYear = getFiscalYear(new Date(periodStart));

  const result: InvoiceGenerationResult = {
    success: true,
    billing_month: billingMonth,
    invoices_created: 0,
    invoices_skipped: 0,
    total_amount: 0,
    created_invoices: [],
    errors: [],
  };

  // 1. Fetch eligible active approved receivable contracts (never invoice head-lease payables)
  const contractConditions = [
    sql`${contract.deleted_at} IS NULL`,
    sql`COALESCE(${contract.direction}::text, 'receivable') != 'payable'`,
    sql`COALESCE(${contract.contract_type}::text, 'lease') != 'head_lease'`,
    sql`${contract.contract_status} IN ('active', 'notice_served', 'holding_over')`,
    eq(contract.approval_status, "approved"),
    // Must be effective during this period
    sql`${contract.start_date} <= ${periodEnd}`,
    sql`${contract.end_date} >= ${periodStart}`,
  ];

  if (options.orgId) {
    contractConditions.push(eq(contract.org_id, options.orgId));
  }
  if (options.clientAccountId) {
    contractConditions.push(eq(contract.client_account_id, options.clientAccountId));
  }
  if (options.contractId) {
    contractConditions.push(eq(contract.id, options.contractId));
  }
  if (options.contractIds && options.contractIds.length > 0) {
    contractConditions.push(inArray(contract.id, options.contractIds));
  }

  const contracts = await db
    .select({
      contract: contract,
      occupant: occupant,
      space: space,
      building: building,
      property: property,
    })
    .from(contract)
    .leftJoin(occupant, eq(contract.occupant_id, occupant.id))
    .leftJoin(space, eq(contract.space_id, space.id))
    .leftJoin(building, eq(space.building_id, building.id))
    .leftJoin(property, eq(building.property_id, property.id))
    .where(and(...contractConditions));

  if (contracts.length === 0) {
    return result;
  }

  // 2. Process each contract
  for (const item of contracts) {
    const c = item.contract;
    const occ = item.occupant;
    let sp = item.space;
    try {
      const linkedSpaces = await db
        .select({ area_sqft: space.chargeable_area_sqft })
        .from(contractSpace)
        .innerJoin(space, eq(contractSpace.space_id, space.id))
        .where(and(eq(contractSpace.contract_id, c.id), sql`${contractSpace.deleted_at} IS NULL`));
      if (linkedSpaces.length > 0 && sp) {
        const summedArea = linkedSpaces.reduce((s, r) => s + (parseFloat(String(r.area_sqft || "0")) || 0), 0);
        if (summedArea > 0) sp = { ...sp, chargeable_area_sqft: summedArea.toFixed(2) };
      }
    } catch {}

    try {
      // Idempotency check: does an invoice already exist for this contract in this billing month?
      const existingInvoices = await db
        .select({ id: invoice.id, invoice_number: invoice.invoice_number, status: invoice.status })
        .from(invoice)
        .where(
          and(
            eq(invoice.contract_id, c.id),
            sql`${invoice.status} != 'cancelled'`,
            sql`${invoice.period_start} <= ${periodEnd}`,
            sql`${invoice.period_end} >= ${periodStart}`
          )
        );

      if (existingInvoices.length > 0 && !options.overrideCharges) {
        // Already invoiced for this period, skip for idempotency
        result.invoices_skipped++;
        continue;
      }

      // Fetch contract charges
      const charges = await db
        .select()
        .from(contractCharge)
        .where(
          and(
            eq(contractCharge.contract_id, c.id),
            sql`${contractCharge.deleted_at} IS NULL`
          )
        );

      if (charges.length === 0) {
        // No charge rules defined
        result.invoices_skipped++;
        continue;
      }

      const chargeIds = charges.map((ch) => ch.id);

      // Fetch rent steps for active escalations
      let steps: any[] = [];
      if (chargeIds.length > 0) {
        steps = await db
          .select()
          .from(rentStep)
          .where(
            and(
              inArray(rentStep.contract_charge_id, chargeIds),
              sql`${rentStep.deleted_at} IS NULL`
            )
          );
      }

      // Fetch active concessions
      const concessions = await db
        .select()
        .from(concession)
        .where(
          and(
            eq(concession.contract_id, c.id),
            sql`${concession.deleted_at} IS NULL`
          )
        );

      // Map charges to calculator input format
      const chargeInputs: ContractChargeInput[] = charges.map((ch) => ({
        id: ch.id,
        component: ch.component,
        calc_basis: ch.calc_basis as any,
        rate: parseFloat(ch.rate || "0"),
        rate_period: ch.rate_period || "month",
        quantity_basis: ch.quantity_basis ? parseFloat(ch.quantity_basis) : undefined,
        is_included: ch.is_included || false,
        is_recoverable: ch.is_recoverable || false,
        invoice_group: ch.invoice_group || "rent",
        billing_mode: ch.billing_mode || "advance",
        charge_type_id: (ch as any).charge_type_id || undefined,
        start_date: ch.start_date,
        end_date: ch.end_date,
      }));

      const stepInputs: RentStepInput[] = steps.map((s) => ({
        id: s.id,
        contract_charge_id: s.contract_charge_id,
        step_no: s.step_no,
        effective_date: s.effective_date,
        escalation_type: s.escalation_type,
        rate: parseFloat(s.rate || "0"),
        escalation_value: s.escalation_value ? parseFloat(s.escalation_value) : undefined,
        compounding: s.compounding ?? true,
      }));

      const concessionInputs: ConcessionInput[] = concessions.map((cn) => ({
        id: cn.id,
        concession_type: cn.concession_type,
        start_date: cn.start_date,
        end_date: cn.end_date,
        concession_value: parseFloat(cn.concession_value || "0"),
        description: cn.description || undefined,
      }));

      const contractMeta = parseContractFinancialMeta(c.source_row_id);

      // Ensure fit-out / commencement_date gap is always represented in concessions (even on imported leases without explicit concession rows)
      const hasExplicitFitout = concessionInputs.some(
        (cn) => cn.concession_type === "rent_free" || cn.concession_type === "fitout_period" || cn.concession_type === "fitout"
      );
      if (!hasExplicitFitout && c.start_date) {
        const metaFitoutDays = Number(contractMeta.fitout_days || 0);
        const effectiveRcd =
          c.commencement_date ||
          contractMeta.rcd_date ||
          (metaFitoutDays > 0 ? addDaysYmd(c.start_date, metaFitoutDays) : "");
        if (effectiveRcd && effectiveRcd > c.start_date) {
          concessionInputs.push({
            id: `virtual-fitout-${c.id}`,
            concession_type: "fitout_period",
            start_date: c.start_date,
            end_date: addDaysYmd(effectiveRcd, -1),
            concession_value: 100,
            description: "Rent-free Fit-out Period",
          });
        }
      }

      // Never invent a hardcoded 10 seats — require explicit seat count on seat-based contracts
      const metaSeats = Number((contractMeta as any).seats_count || (contractMeta as any).number_of_seats || 0);
      if (c.billing_model === "seats") {
        const hasSeatQty = chargeInputs.some(
          (ch) => (ch.calc_basis || "").toLowerCase() === "per_seat" && Number(ch.quantity_basis || 0) > 0
        );
        if (!hasSeatQty && metaSeats <= 0) {
          result.errors.push({
            contract_id: c.id,
            contract_code: c.contract_code,
            error: "Seat-based contract is missing seat count (quantity_basis). Refusing to bill with guessed seat count.",
          });
          result.invoices_skipped++;
          continue;
        }
      }

      // Calculate Billing using Formulas F-01 to F-25 with persisted per-component TDS policy
      const calcResult = calculateBilling({
        billing_month: billingMonth,
        period_start: periodStart,
        period_end: periodEnd,
        billing_model: (c.billing_model as any) || "area",
        leased_area_sqft: sp?.chargeable_area_sqft ? parseFloat(sp.chargeable_area_sqft) : undefined,
        number_of_seats: metaSeats > 0 ? metaSeats : undefined,
        cam_payable_during_fitout: contractMeta.cam_payable_during_fitout,
        charges: chargeInputs,
        rent_steps: stepInputs,
        concessions: concessionInputs,
        override_charges: options.overrideCharges,
        tds_policy: contractMeta.tds_policy,
        default_tax_rate_percent: 18.00,
      });

      // Do not issue ₹0.00 invoices during 100% waived rent-free fit-out months (when CAM is also waived/₹0)
      if (
        calcResult.subtotal <= 0 &&
        calcResult.gross_total <= 0 &&
        calcResult.net_receivable <= 0 &&
        (!options.overrideCharges || options.overrideCharges.length === 0)
      ) {
        result.invoices_skipped++;
        result.skipped_rent_free = (result.skipped_rent_free || 0) + 1;
        continue;
      }

      const netRentBilled = Math.max(
        0,
        round2(
          calcResult.breakdown
            .filter((b) => (b.invoice_group || "rent").toLowerCase() === "rent")
            .reduce((sum, b) => sum + Math.max(0, round2(b.amount_inr - b.concession_amount_inr)), 0)
        )
      );
      const netCamBilled = Math.max(
        0,
        round2(
          calcResult.breakdown
            .filter((b) => (b.invoice_group || "").toLowerCase() === "cam")
            .reduce((sum, b) => sum + Math.max(0, round2(b.amount_inr - b.concession_amount_inr)), 0)
        )
      );
      const netUtilBilled = Math.max(
        0,
        round2(
          calcResult.breakdown
            .filter((b) => (b.invoice_group || "").toLowerCase() === "utility")
            .reduce((sum, b) => sum + Math.max(0, round2(b.amount_inr - b.concession_amount_inr)), 0)
        )
      );
      const netOtherBilled = Math.max(
        0,
        round2(calcResult.subtotal - netRentBilled - netCamBilled - netUtilBilled)
      );

      // Calculate due date from persisted Payment Terms (e.g. "Due on 5th of month") or fallback days
      const fitoutEndMax = concessionInputs
        .filter((cn) => ["rent_free", "fitout_period", "fitout"].includes(String(cn.concession_type || "")) && cn.end_date)
        .reduce((acc, cn) => (cn.end_date > acc ? cn.end_date : acc), "");
      const rcdFloor = fitoutEndMax
        ? addDaysYmd(fitoutEndMax, 1)
        : c.commencement_date || contractMeta.rcd_date || "";
      const effectiveBillStart =
        !contractMeta.cam_payable_during_fitout && rcdFloor && rcdFloor > periodStart
          ? rcdFloor
          : c.start_date && c.start_date > periodStart
            ? c.start_date
            : periodStart;
      const dueDateStr = computeInvoiceDueDateYmd(
        periodStart,
        contractMeta.payment_terms,
        c.notice_period_days,
        effectiveBillStart
      );

      // Generate Invoice Number
      const invoiceNumber = await generateInvoiceNumber(c.org_id);

      // Ensure organization & legacy properties mirror records exist in DB for FK safety
      await ensureTenantOrgRecord(c.org_id, c.client_account_id);
      if (item.property?.id) {
        await ensureLegacyPropertyRecord(item.property.id);
      }

      // Initial Status: draft (awaiting finance approval) or issued if autoApprove
      const initialStatus = options.autoApprove ? "issued" : "draft";

      // Insert Invoice + Line Items atomically inside a DB transaction
      const [newInvoice] = await db.transaction(async (tx) => {
        const insertedInv = await tx
          .insert(invoice)
          .values({
            org_id: c.org_id,
            client_account_id: c.client_account_id,
            contract_id: c.id,
            occupant_id: c.occupant_id,
            property_id: item.property?.id || null,
            invoice_number: invoiceNumber,
            fy_year: fyYear,
            invoice_date: todayYmdIst,
            due_date: dueDateStr,
            period_start: periodStart,
            period_end: periodEnd,
            base_rent: netRentBilled.toFixed(2),
            cam_charges: netCamBilled.toFixed(2),
            utility_charges: netUtilBilled.toFixed(2),
            other_charges: netOtherBilled.toFixed(2),
            subtotal: calcResult.subtotal.toFixed(2),
            gst_rate: calcResult.gst_rate_effective.toFixed(2),
            gst_amount: calcResult.gst_amount.toFixed(2),
            gross_total: calcResult.gross_total.toFixed(2),
            tds_deducted: calcResult.tds_deducted.toFixed(2),
            net_payable: calcResult.net_receivable.toFixed(2),
            amount_paid: "0.00",
            balance_due: calcResult.net_receivable.toFixed(2),
            status: initialStatus,
            sent_at: options.autoApprove ? new Date() : null,
          })
          .returning();

        if (calcResult.breakdown.length > 0 && insertedInv[0]) {
          const lineItemInserts = calcResult.breakdown.map((bItem) => ({
            org_id: c.org_id,
            client_account_id: c.client_account_id,
            invoice_id: insertedInv[0].id,
            contract_charge_id: bItem.contract_charge_id || null,
            charge_type_id: bItem.charge_type_id || null,
            description: bItem.description,
            quantity: bItem.quantity.toFixed(2),
            rate: bItem.rate.toFixed(2),
            amount_inr: bItem.amount_inr.toFixed(2),
            tax_rate_percent: bItem.tax_rate_percent.toFixed(2),
            tax_amount_inr: bItem.tax_amount_inr.toFixed(2),
            escalation_amount_inr: bItem.escalation_amount_inr.toFixed(2),
            concession_amount_inr: bItem.concession_amount_inr.toFixed(2),
            version: 1,
            created_by: options.userId || null,
            updated_by: options.userId || null,
          }));
          await tx.insert(invoice_line).values(lineItemInserts);
        }
        return insertedInv;
      });

      result.invoices_created++;
      result.total_amount += calcResult.gross_total;

      // Auto-push newly issued invoice to HostBooks when org enabled live auto_sync (non-blocking)
      if (initialStatus === "issued" && c.org_id) {
        try {
          const { getOrgHostBooksConfig, markHostBooksSynced, pushHostBooksEvent, deriveSacCode } = await import("@/lib/rent-roll/hostbooks-sync");
          const hbCfg = await getOrgHostBooksConfig(c.org_id);
          if (hbCfg.enabled && hbCfg.auto_sync && hbCfg.api_base_url) {
            const hbRes = await pushHostBooksEvent({
              orgId: c.org_id,
              eventType: "invoice.issued",
              idempotencyKey: `officex:${c.org_id}:invoice.issued:${newInvoice.id}`,
              forceCfg: hbCfg,
              payload: {
                invoice_id: newInvoice.id,
                invoice_number: invoiceNumber,
                invoice_date: todayYmdIst,
                due_date: dueDateStr,
                party_name: occ?.occupant_name || "Unknown Occupant",
                party_gstin: occ?.gst_number || null,
                sac_code: deriveSacCode({ base_rent: calcResult.base_rent, cam_charges: calcResult.cam_charges, utility_charges: calcResult.utility_charges }),
                subtotal: calcResult.subtotal,
                gst_amount: calcResult.gst_amount,
                gross_total: calcResult.gross_total,
                tds_deducted: calcResult.tds_deducted,
                net_payable: calcResult.net_receivable,
                status: "issued",
              },
            });
            if (hbRes.sent) {
              await markHostBooksSynced(c.org_id, "invoiceIds", [newInvoice.id]);
            }
          }
        } catch {}
      }

      result.created_invoices.push({
        id: newInvoice.id,
        invoice_number: invoiceNumber,
        org_id: c.org_id,
        contract_id: c.id,
        occupant_id: c.occupant_id,
        occupant_name: occ?.occupant_name || "Unknown Occupant",
        occupant_email: occ?.email || null,
        property_name: item.property?.property_name || null,
        space_name: sp?.space_name || null,
        due_date: dueDateStr,
        invoice_date: todayYmdIst,
        period_start: periodStart,
        period_end: periodEnd,
        subtotal: calcResult.subtotal,
        gst_amount: calcResult.gst_amount,
        gross_total: calcResult.gross_total,
        status: initialStatus,
      });
    } catch (err: any) {
      console.error("DEBUG INVOICE INSERT ERROR:", err?.cause || err);
      result.errors.push({
        contract_id: c.id,
        contract_code: c.contract_code,
        error: err?.cause?.message || err?.message || "Failed to generate invoice",
      });
    }
  }

  return result;
}
