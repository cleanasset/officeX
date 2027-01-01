/**
 * OFFICEX Rent Roll — AR Aging Service (§5.13, RR-PAY-03)
 * Calculates invoice aging buckets:
 * - 0–30 days overdue (Current)
 * - 31–60 days overdue
 * - 61–90 days overdue
 * - 90+ days overdue
 * Identifies occupants in arrears (>30 days overdue) and provides drill-downs.
 */

import { db } from "@/db";
import { invoice, occupant, contract, space, building, property } from "@/db/schema";
import { eq, and, isNull, sql, inArray, or } from "drizzle-orm";
import type { WorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { getTodayYmdIst, signedDiffDaysYmd } from "@/lib/rent-roll/billing/lease-financial-engine";

export interface AgingBucketItem {
  invoice_id: string;
  invoice_number: string;
  invoice_date: string;
  due_date: string;
  days_overdue: number;
  gross_total: number;
  amount_paid: number;
  balance_due: number;
  status: string;
  contract_id?: string | null;
}

export interface OccupantAgingSummary {
  occupant_id: string;
  occupant_name: string;
  occupant_code: string;
  contract_code: string;
  property_name: string;
  email?: string;
  phone?: string;
  invoice_id?: string;
  invoice_number?: string;
  oldest_due_days: number;
  disputed_amount: number;
  invoices_count: number;
  is_in_arrears: boolean;
  arrears_flag: boolean;
  total_outstanding: number;
  bucket_0_30: number;
  current_0_30: number;
  bucket_31_60: number;
  overdue_31_60: number;
  bucket_61_90: number;
  overdue_61_90: number;
  bucket_90_plus: number;
  overdue_90_plus: number;
  invoice_count: number;
  invoices: AgingBucketItem[];
}

export interface AgingReportResponse {
  as_of_date: string;
  total_outstanding?: number;
  buckets?: {
    not_yet_due: { count: number; amount: number };
    current_0_30: { count: number; amount: number };
    overdue_31_60: { count: number; amount: number };
    overdue_61_90: { count: number; amount: number };
    critical_90_plus: { count: number; amount: number };
  };
  summary: {
    total_receivables: number;
    total_receivables_inr: number;
    total_outstanding?: number;
    not_yet_due?: number;
    total_current: number;
    bucket_0_30?: number;
    current_0_30_inr: number;
    total_31_60: number;
    bucket_31_60?: number;
    overdue_31_60_inr: number;
    total_61_90: number;
    bucket_61_90?: number;
    overdue_61_90_inr: number;
    total_90_plus: number;
    bucket_90_plus?: number;
    overdue_90_plus_inr: number;
    total_occupants_in_arrears: number;
    occupants_in_arrears_count: number;
    bucket_counts: Record<string, number>;
  };
  occupants: OccupantAgingSummary[];
  invoices?: AgingBucketItem[];
}

export async function calculateAgingReport(
  orgId: string,
  clientAccountId?: string | null,
  asOfDateStr?: string,
  scope?: WorkspaceDelegationScope | null,
  isSuperAdmin?: boolean,
  propertyId?: string
): Promise<AgingReportResponse> {
  const asOf = asOfDateStr ? new Date(asOfDateStr) : new Date();

  const orgCondition = isSuperAdmin
    ? sql`1=1`
    : scope && scope.authorizedOrgIds.length > 0
    ? inArray(invoice.org_id, scope.authorizedOrgIds)
    : eq(invoice.org_id, orgId);

  // Query unpaid or partially paid issued/overdue/disputed invoices (never include drafts, cancelled, or written-off)
  const conditions = [
    orgCondition,
    sql`${invoice.balance_due} > 0`,
    sql`${invoice.status} NOT IN ('draft', 'cancelled', 'written_off')`,
  ];

  if (clientAccountId && clientAccountId !== "all" && !scope?.hasDelegatedAccess && !isSuperAdmin) {
    conditions.push(eq(invoice.client_account_id, clientAccountId));
  }
  if (propertyId && propertyId !== "all") {
    conditions.push(
      or(eq(invoice.property_id, propertyId), eq(building.property_id, propertyId))!
    );
  }

  const rawInvoices = await db
    .select({
      id: invoice.id,
      org_id: invoice.org_id,
      invoice_number: invoice.invoice_number,
      invoice_date: invoice.invoice_date,
      due_date: invoice.due_date,
      gross_total: invoice.gross_total,
      amount_paid: invoice.amount_paid,
      balance_due: invoice.balance_due,
      status: invoice.status,
      occupant_id: invoice.occupant_id,
      contract_id: invoice.contract_id,
      contract_code: contract.contract_code,
      property_id: sql<string | null>`COALESCE(${invoice.property_id}, ${property.id})`,
      property_name: property.property_name,
      floor_name: space.floor_name,
      space_name: space.space_name,
    })
    .from(invoice)
    .leftJoin(contract, eq(invoice.contract_id, contract.id))
    .leftJoin(space, eq(contract.space_id, space.id))
    .leftJoin(building, eq(space.building_id, building.id))
    .leftJoin(property, or(eq(invoice.property_id, property.id), eq(building.property_id, property.id)))
    .where(and(...conditions));

  // Query all occupants in authorized orgs
  const occupantOrgCondition = isSuperAdmin
    ? sql`1=1`
    : scope && scope.authorizedOrgIds.length > 0
    ? inArray(occupant.org_id, scope.authorizedOrgIds)
    : eq(occupant.org_id, orgId);

  const occupantsList = await db
    .select({
      id: occupant.id,
      occupant_name: occupant.occupant_name,
      occupant_code: occupant.occupant_code,
      email: occupant.email,
      phone: occupant.phone,
    })
    .from(occupant)
    .where(and(occupantOrgCondition, isNull(occupant.deleted_at)));

  const occupantMap = new Map(occupantsList.map((o) => [o.id, o]));

  const occupantBucketsMap = new Map<string, OccupantAgingSummary>();

  let totalReceivables = 0;
  let totalNotDue = 0;
  let totalCurrent = 0;
  let total31to60 = 0;
  let total61to90 = 0;
  let total90Plus = 0;

  let countNotDue = 0;
  let count0_30 = 0;
  let count31_60 = 0;
  let count61_90 = 0;
  let count90Plus = 0;

  const allInvoices: AgingBucketItem[] = [];
  const seenInvoiceIds = new Set<string>();

  for (const inv of rawInvoices) {
    if (seenInvoiceIds.has(inv.id)) continue;
    seenInvoiceIds.add(inv.id);
    const occId = inv.occupant_id || "unassigned";

    if (occId === "unassigned" || !occupantMap.has(occId)) {
      continue;
    }
    if (
      scope &&
      !scope.canAccessPropertyRecord({
        recordOrgId: inv.org_id,
        propertyId: inv.property_id,
        occupantName: occupantMap.get(occId)?.occupant_name || null,
        floorName: inv.floor_name,
        spaceName: inv.space_name,
      })
    ) {
      continue;
    }

    const asOfYmd = asOfDateStr && /^\d{4}-\d{2}-\d{2}$/.test(asOfDateStr)
      ? asOfDateStr
      : getTodayYmdIst();
    // RR-77: Preserve signed diff days (negative = not yet due, 0..30 = 0-30 overdue, >30 = arrears)
    const daysOverdue = inv.due_date ? (signedDiffDaysYmd(inv.due_date, asOfYmd) ?? 0) : 0;

    const balance = parseFloat(inv.balance_due || "0") || 0;
    const gross = parseFloat(inv.gross_total || "0") || 0;
    const paid = parseFloat(inv.amount_paid || "0") || 0;

    totalReceivables += balance;

    const bucketItem: AgingBucketItem = {
      invoice_id: inv.id,
      invoice_number: inv.invoice_number,
      invoice_date: inv.invoice_date,
      due_date: inv.due_date,
      days_overdue: daysOverdue,
      gross_total: gross,
      amount_paid: paid,
      balance_due: balance,
      status: inv.status,
      contract_id: inv.contract_id,
    };
    allInvoices.push(bucketItem);

    let occSummary = occupantBucketsMap.get(occId);
    if (!occSummary) {
      const occMeta = occupantMap.get(occId);
      occSummary = {
        occupant_id: occId,
        occupant_name: occMeta ? occMeta.occupant_name : "Unassigned Occupant",
        occupant_code: occMeta ? occMeta.occupant_code : "UNASSIGNED",
        contract_code: inv.contract_code || "—",
        property_name: inv.property_name || "—",
        email: occMeta?.email || "",
        phone: occMeta?.phone || "",
        invoice_id: inv.id,
        invoice_number: inv.invoice_number,
        oldest_due_days: daysOverdue,
        disputed_amount: 0,
        invoices_count: 0,
        is_in_arrears: false,
        arrears_flag: false,
        total_outstanding: 0,
        bucket_0_30: 0,
        current_0_30: 0,
        bucket_31_60: 0,
        overdue_31_60: 0,
        bucket_61_90: 0,
        overdue_61_90: 0,
        bucket_90_plus: 0,
        overdue_90_plus: 0,
        invoice_count: 0,
        invoices: [],
      };
      occupantBucketsMap.set(occId, occSummary);
    } else {
      occSummary.oldest_due_days = Math.max(occSummary.oldest_due_days, daysOverdue);
      if (!occSummary.contract_code || occSummary.contract_code === "—") {
        occSummary.contract_code = inv.contract_code || "—";
      }
      if (!occSummary.property_name || occSummary.property_name === "—") {
        occSummary.property_name = inv.property_name || "—";
      }
      if (!occSummary.invoice_id) {
        occSummary.invoice_id = inv.id;
        occSummary.invoice_number = inv.invoice_number;
      }
    }

    occSummary.total_outstanding += balance;
    if (inv.status === "disputed") {
      occSummary.disputed_amount = Math.round((occSummary.disputed_amount + balance) * 100) / 100;
    }
    occSummary.invoices.push(bucketItem);
    occSummary.invoice_count = occSummary.invoices.length;
    occSummary.invoices_count = occSummary.invoices.length;

    if (daysOverdue < 0) {
      // Not yet due — keep separate from overdue buckets so receivables reconcile without inflating 0-30 overdue
      (occSummary as any).not_yet_due = ((occSummary as any).not_yet_due || 0) + balance;
      totalNotDue += balance;
      countNotDue++;
    } else if (daysOverdue <= 30) {
      occSummary.current_0_30 += balance;
      occSummary.bucket_0_30 += balance;
      totalCurrent += balance;
      count0_30++;
    } else if (daysOverdue <= 60) {
      occSummary.bucket_31_60 += balance;
      occSummary.overdue_31_60 += balance;
      total31to60 += balance;
      count31_60++;
      occSummary.is_in_arrears = true; // >30 days late
      occSummary.arrears_flag = true;
    } else if (daysOverdue <= 90) {
      occSummary.bucket_61_90 += balance;
      occSummary.overdue_61_90 += balance;
      total61to90 += balance;
      count61_90++;
      occSummary.is_in_arrears = true; // >30 days late
      occSummary.arrears_flag = true;
    } else {
      occSummary.bucket_90_plus += balance;
      occSummary.overdue_90_plus += balance;
      total90Plus += balance;
      count90Plus++;
      occSummary.is_in_arrears = true; // >30 days late
      occSummary.arrears_flag = true;
    }
  }

  const occupantsResult = Array.from(occupantBucketsMap.values()).sort(
    (a, b) => b.total_outstanding - a.total_outstanding
  );

  const totalArrearsCount = occupantsResult.filter((o) => o.is_in_arrears).length;

  const r2 = (n: number) => Math.round(n * 100) / 100;
  const totalOutR = r2(totalReceivables);
  const notDueR = r2(totalNotDue);
  const curR = r2(totalCurrent);
  const b31R = r2(total31to60);
  const b61R = r2(total61to90);
  const b90R = r2(total90Plus);

  return {
    as_of_date: asOfDateStr && /^\d{4}-\d{2}-\d{2}$/.test(asOfDateStr) ? asOfDateStr : getTodayYmdIst(),
    total_outstanding: totalOutR,
    buckets: {
      not_yet_due: { count: countNotDue, amount: notDueR },
      current_0_30: { count: count0_30, amount: curR },
      overdue_31_60: { count: count31_60, amount: b31R },
      overdue_61_90: { count: count61_90, amount: b61R },
      critical_90_plus: { count: count90Plus, amount: b90R },
    },
    summary: {
      total_receivables: totalOutR,
      total_receivables_inr: totalOutR,
      total_outstanding: totalOutR,
      not_yet_due: notDueR,
      total_current: curR,
      bucket_0_30: curR,
      current_0_30_inr: curR,
      total_31_60: b31R,
      bucket_31_60: b31R,
      overdue_31_60_inr: b31R,
      total_61_90: b61R,
      bucket_61_90: b61R,
      overdue_61_90_inr: b61R,
      total_90_plus: b90R,
      bucket_90_plus: b90R,
      overdue_90_plus_inr: b90R,
      total_occupants_in_arrears: totalArrearsCount,
      occupants_in_arrears_count: totalArrearsCount,
      bucket_counts: {
        "not_due": countNotDue,
        "0-30": count0_30,
        "31-60": count31_60,
        "61-90": count61_90,
        "90+": count90Plus,
      },
    },
    occupants: occupantsResult,
    invoices: allInvoices,
  };
}
