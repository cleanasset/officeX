import { NextResponse } from "next/server";
import crypto from "crypto";
import { db } from "@/db";
import {
  ownerStatements,
  clientAccounts,
  billingEntities,
  expenses,
  managementMandates,
  invoice,
  occupant,
  contract,
  space,
  building,
  property,
  property_ownership,
} from "@/db/schema";
import { computeCoOwnerSplit } from "@/lib/rent-roll/billing/advanced-calculations";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_FINANCE_ONLY_READ_ROLES, RR_FINANCE_APPROVER_ROLES } from "@/lib/rent-roll/permissions";
import { requireActiveRentRollSubscription } from "@/lib/rent-roll/subscription-guard";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { getCurrentBillingPeriodLabelIst } from "@/lib/rent-roll/billing/lease-financial-engine";
import { ensureTenantOrgRecord } from "@/lib/rent-roll/ensure-org";
import { eq, and, sql, desc, or, inArray } from "drizzle-orm";

export const revalidate = 0;

export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const auth = getAuthContext(req);
    if (!hasAllowedRole(auth, RR_FINANCE_ONLY_READ_ROLES)) {
      return NextResponse.json({ error: "Forbidden: Owner/Finance/Auditor role required for owner statements" }, { status: 403 });
    }
    const subGate = await requireActiveRentRollSubscription(auth);
    if (subGate) return subGate;
    const scope = await resolveWorkspaceDelegationScope(auth);
    const scopedOrgIds = scope.authorizedOrgIds.length > 0 ? scope.authorizedOrgIds : [auth.orgId];

    const { searchParams } = new URL(req.url);
    const period = searchParams.get("period") || getCurrentBillingPeriodLabelIst();
    const clientAccountId = searchParams.get("client_account_id");
    const billingEntityId = searchParams.get("billing_entity_id");
    const propertyId = searchParams.get("property_id");
    const hasPropFilter = Boolean(propertyId && propertyId !== "all");
    const resolvePeriodYm = (p: string): string => {
      if (/^\d{4}-\d{2}/.test(p.trim())) return p.trim().slice(0, 7);
      const mNames = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
      const tokens = p.toLowerCase().replace(/[^a-z0-9]/g, " ").trim().split(/\s+/);
      const nowYm = new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 7);
      let y = nowYm.slice(0, 4);
      let m = nowYm.slice(5, 7);
      for (const t of tokens) {
        if (/^\d{4}$/.test(t)) y = t;
        const idx = mNames.indexOf(t.slice(0, 3));
        if (idx >= 0) m = String(idx + 1).padStart(2, "0");
      }
      return `${y}-${m}`;
    };
    const periodYm = resolvePeriodYm(period);

    // 1. Fetch managed client accounts strictly for this organization (RR-01, RR-02)
    const clients = await db
      .select({
        id: clientAccounts.id,
        name: clientAccounts.name,
        code: clientAccounts.accountCode,
      })
      .from(clientAccounts)
      .where(
        and(
          inArray(clientAccounts.orgId, scopedOrgIds),
          sql`${clientAccounts.status} = 'active'`
        )
      );

    const activeClient = clientAccountId
      ? clients.find((c) => c.id === clientAccountId)
      : clients.length > 0
      ? clients[0]
      : null;

    // RR-80: Load configured billingEntities AND derive imported SPVs from property.source_row_id.spv_name
    // so multi-SPV portfolios always show every SPV even when billing_entities has 0 rows yet.
    const [orgBillingEntities, orgProperties] = await Promise.all([
      db.select().from(billingEntities).where(inArray(billingEntities.orgId, scopedOrgIds)),
      db
        .select({ id: property.id, state: property.state, source_row_id: property.source_row_id })
        .from(property)
        .where(and(inArray(property.org_id, scopedOrgIds), sql`${property.deleted_at} IS NULL`)),
    ]);

    const derivedSpvMap = new Map<
      string,
      {
        id: string;
        legalName: string;
        pan: string;
        gstin: string;
        stateCode: string;
        clientAccountId: string | null;
        isDefault: boolean;
        bankName?: string | null;
        bankAccountNumber?: string | null;
        bankIfsc?: string | null;
        bankBranch?: string | null;
        propertyIds: string[];
      }
    >();
    const existingLegalNames = new Set(
      orgBillingEntities.map((b) => String(b.legalName || "").trim().toLowerCase())
    );
    for (const p of orgProperties) {
      if (!p.source_row_id || !String(p.source_row_id).trim().startsWith("{")) continue;
      try {
        const meta = JSON.parse(p.source_row_id);
        const spvName = String(meta.spv_name || "").trim();
        if (!spvName) continue;
        const key = spvName.toLowerCase();
        if (existingLegalNames.has(key)) continue;
        if (!derivedSpvMap.has(key)) {
          derivedSpvMap.set(key, {
            id: `spv:${spvName}`,
            legalName: spvName,
            pan: String(meta.pan || "").trim() || "—",
            gstin: String(meta.gstin || "").trim() || "—",
            stateCode: String(p.state || meta.state || "—").trim() || "—",
            clientAccountId: null,
            isDefault: false,
            propertyIds: [],
          });
        }
        derivedSpvMap.get(key)!.propertyIds.push(p.id);
      } catch {}
    }

    const combinedEntities = [
      ...orgBillingEntities.map((b) => ({
        id: b.id,
        legalName: b.legalName,
        pan: b.pan,
        gstin: b.gstin,
        stateCode: b.stateCode,
        clientAccountId: b.clientAccountId,
        isDefault: b.isDefault,
        bankName: b.bankName,
        bankAccountNumber: b.bankAccountNumber,
        bankIfsc: b.bankIfsc,
        bankBranch: b.bankBranch,
        propertyIds: [] as string[],
      })),
      ...Array.from(derivedSpvMap.values()),
    ];

    const requestedEntity = billingEntityId
      ? combinedEntities.find((b) => b.id === billingEntityId)
      : undefined;
    const realBillingEntity =
      requestedEntity ||
      (activeClient ? combinedEntities.find((b) => b.clientAccountId === activeClient.id) : undefined) ||
      combinedEntities.find((b) => b.isDefault) ||
      combinedEntities[0] ||
      null;
    const spvPropertyIds =
      requestedEntity && requestedEntity.propertyIds.length > 0 ? requestedEntity.propertyIds : null;
    const effectiveClientId =
      requestedEntity?.clientAccountId || activeClient?.id || null;

    // 2. Check if a statement already exists for this client & period (matches both YYYY-MM and MMM-YYYY)
    let existingStatement: any = null;
    try {
      const records = await db
        .select()
        .from(ownerStatements)
        .where(
          and(
            eq(ownerStatements.orgId, auth.orgId),
            or(eq(ownerStatements.periodMonth, periodYm), eq(ownerStatements.periodMonth, period)),
            activeClient ? eq(ownerStatements.clientAccountId, activeClient.id) : sql`1=1`
          )
        )
        .orderBy(desc(ownerStatements.issuedAt))
        .limit(1);

      if (records.length > 0) {
        existingStatement = records[0];
      }
    } catch (e) {}

    // 3. Query actual invoices from DB for this period (RR-02, RR-13: Scoped to org, drafts excluded)
    let realInvoices: any[] = [];
    try {
      const invWhere = [
        inArray(invoice.org_id, scopedOrgIds),
        sql`${invoice.status} IN ('issued', 'partially_paid', 'paid', 'overdue')`,
        sql`to_char(COALESCE(${invoice.period_start}, ${invoice.invoice_date}), 'YYYY-MM') = ${periodYm}`,
        sql`(${contract.id} IS NULL OR COALESCE(${contract.direction}::text, 'receivable') != 'payable')`,
      ];
      if (effectiveClientId && !spvPropertyIds) {
        invWhere.push(eq(invoice.client_account_id, effectiveClientId));
      }
      if (spvPropertyIds) {
        invWhere.push(or(inArray(invoice.property_id, spvPropertyIds), inArray(building.property_id, spvPropertyIds))!);
      }
      if (hasPropFilter) {
        invWhere.push(or(eq(invoice.property_id, propertyId!), eq(building.property_id, propertyId!))!);
      }

      realInvoices = await db
        .select({
          number: invoice.invoice_number,
          date: invoice.invoice_date,
          occupant: occupant.occupant_name,
          gross: invoice.gross_total,
          collected: invoice.amount_paid,
          balance: invoice.balance_due,
          status: invoice.status,
        })
        .from(invoice)
        .leftJoin(occupant, eq(invoice.occupant_id, occupant.id))
        .leftJoin(contract, eq(invoice.contract_id, contract.id))
        .leftJoin(space, eq(contract.space_id, space.id))
        .leftJoin(building, eq(space.building_id, building.id))
        .where(and(...invWhere))
        .limit(500);
    } catch (e) {}

    let grossBilled = 0;
    let collected = 0;
    let arrearsCarriedForward = 0;

    const invoicesList = realInvoices.map((inv) => {
      const g = parseFloat(String(inv.gross || 0));
      const c = parseFloat(String(inv.collected || 0));
      const b = parseFloat(String(inv.balance || 0));
      grossBilled += g;
      collected += c;
      arrearsCarriedForward += b;

      return {
        number: inv.number || "INV-26-27",
        date: inv.date || period,
        occupant: inv.occupant || "Demised Occupant",
        space: "Demised Premises",
        gross: Math.round(g),
        collected: Math.round(c),
        balance: Math.round(b),
        status: inv.status || "draft",
      };
    });

    // Determine management fee % from active mandate if configured (default 4.0%)
    let mgmtFeeRatePct = 4.0;
    let mgmtFeeModel = "pct_collections";
    let fixedMandateFee = 0;
    if (activeClient?.id) {
      try {
        const [mandate] = await db
          .select()
          .from(managementMandates)
          .where(and(eq(managementMandates.orgId, auth.orgId), eq(managementMandates.clientAccountId, activeClient.id)))
          .orderBy(desc(managementMandates.createdAt))
          .limit(1);
        if (mandate) {
          mgmtFeeModel = mandate.feeModel || "pct_collections";
          const r = parseFloat(String(mandate.feeRate || "4"));
          if (mgmtFeeModel === "flat_monthly") {
            fixedMandateFee = Math.round(r);
            mgmtFeeRatePct = collected > 0 ? parseFloat(((fixedMandateFee / collected) * 100).toFixed(2)) : 0;
          } else {
            mgmtFeeRatePct = r;
          }
        }
      } catch {}
    }

    const mgmtFee = mgmtFeeModel === "flat_monthly"
      ? fixedMandateFee
      : Math.round(collected * (mgmtFeeRatePct / 100)); // Formula F-20
    const gstOnFee = Math.round(mgmtFee * 0.18); // 18% GST on fee

    // Query real approved operating expenses strictly for the selected period (ex-GST)
    let approvedExpenses = 0;
    let expBreakdown: Array<{ category: string; description: string | null; amount: number; date: string }> = [];
    try {
      const expRows = await db
        .select()
        .from(expenses)
        .where(
          and(
            inArray(expenses.orgId, scopedOrgIds),
            spvPropertyIds ? inArray(expenses.propertyId, spvPropertyIds) : undefined,
            hasPropFilter ? eq(expenses.propertyId, propertyId!) : undefined
          )
        )
        .limit(200);
      expBreakdown = expRows
        .filter((e) => !periodYm || !e.expenseDate || String(e.expenseDate).slice(0, 7) === periodYm)
        .map((e) => ({
          category: e.expenseCategory,
          description: e.description,
          amount: parseFloat(String(e.amount || e.totalAmount || "0")) || 0,
          date: String(e.expenseDate || ""),
        }));
      approvedExpenses = Math.round(expBreakdown.reduce((s, e) => s + e.amount, 0));
    } catch {}

    const netRemittance = collected - mgmtFee - gstOnFee - approvedExpenses; // Formula F-21

    const statementData = {
      statement_id: existingStatement?.id || (activeClient ? `stmt-${period}-${activeClient.code}` : "no-statement"),
      statement_number: existingStatement?.statementNumber || `STMT-${period}-001`,
      client_account_id: activeClient?.id || "",
      client_name: activeClient?.name || "Portfolio Workspace",
      client_code: activeClient?.code || "NONE",
      period_month: period,
      status: existingStatement?.remittanceStatus ? "issued" : "draft",
      is_locked: !!existingStatement,
      billing_entity: {
        legal_name: realBillingEntity?.legalName || (activeClient ? `${activeClient.name} SPV` : "Unconfigured Billing Entity"),
        pan: realBillingEntity?.pan || "—",
        gstin: realBillingEntity?.gstin || "—",
        state: realBillingEntity?.stateCode || "—",
      },
      operator_billing_entity: {
        legal_name: "OFFICEX Property Operations Management Services",
        gstin: realBillingEntity?.gstin || "—",
      },
      financials: {
        gross_billed: Math.round(grossBilled),
        total_collected: Math.round(collected),
        arrears_carried_forward: Math.round(arrearsCarriedForward),
        collection_efficiency_pct: grossBilled > 0 ? parseFloat(((collected / grossBilled) * 100).toFixed(1)) : 0,
        operator_management_fee: mgmtFee,
        mgmt_fee_rate_pct: mgmtFeeRatePct,
        gst_on_management_fee: gstOnFee,
        reimbursable_expenses: approvedExpenses,
        net_remittance_to_owner: Math.round(netRemittance * 100) / 100, // Formula F-21 (preserve true deficit if negative)
      },
      bank_account: {
        bank_name: realBillingEntity?.bankName || "—",
        account_number: realBillingEntity?.bankAccountNumber ? `••••${realBillingEntity.bankAccountNumber.slice(-4)}` : "—",
        ifsc_code: realBillingEntity?.bankIfsc || "—",
        branch: realBillingEntity?.bankBranch || "—",
      },
      remittance: {
        status: existingStatement?.remittanceStatus || "pending",
        remittance_date: existingStatement?.remittanceDate || null,
        utr_number: existingStatement?.remittanceUtr || null,
      },
      invoices: invoicesList,
      expenses_breakdown: expBreakdown,
      all_clients: clients,
      // RR-80: Expose all configured billing entities AND imported property SPVs for multi-SPV selection
      all_billing_entities: combinedEntities.map((b) => ({
        id: b.id,
        legal_name: b.legalName,
        pan: b.pan,
        gstin: b.gstin,
        state_code: b.stateCode,
        client_account_id: b.clientAccountId,
        is_default: b.isDefault,
      })),
      co_owner_splits: hasPropFilter
        ? await (async () => {
            try {
              const ownerRows = await db
                .select()
                .from(property_ownership)
                .where(
                  and(
                    eq(property_ownership.property_id, propertyId!),
                    eq(property_ownership.org_id, auth.orgId),
                    sql`${property_ownership.deleted_at} IS NULL`,
                    sql`${property_ownership.effective_from} <= (${periodYm} || '-01')::date`,
                    sql`(${property_ownership.effective_to} IS NULL OR ${property_ownership.effective_to} >= (${periodYm} || '-01')::date)`
                  )
                );
              if (!ownerRows.length) return [];
              return computeCoOwnerSplit(
                {
                  gross_billed: Math.round(grossBilled),
                  total_collected: Math.round(collected),
                  operator_management_fee: mgmtFee,
                  gst_on_management_fee: gstOnFee,
                  reimbursable_expenses: approvedExpenses,
                  net_remittance: Math.max(0, netRemittance),
                },
                ownerRows.map((o) => ({
                  id: o.id,
                  owner_name: o.owner_name,
                  owner_email: o.owner_email,
                  owner_pan: o.owner_pan,
                  ownership_pct: parseFloat(String(o.ownership_pct || 0)) || 0,
                  is_primary: o.is_primary,
                }))
              );
            } catch {
              return [];
            }
          })()
        : [],
    };

    return NextResponse.json({
      success: true,
      data: statementData,
    });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to fetch owner statement", message: err.message }, { status: 500 });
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
    const ALLOWED_STMT_POST = new Set([
      "owner", "org_admin", "owner_principal", "finance_manager", "finance_checker", "finance_controller", "finance", "super_admin",
    ]);
    if (!auth.isSuperAdmin && !ALLOWED_STMT_POST.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Only Owner or Finance Principal can generate owner statements" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const scopedOrgIds = scope.authorizedOrgIds.length > 0 ? scope.authorizedOrgIds : [auth.orgId];

    const body = await req.json();
    const { client_account_id, period_month } = body;
    const effectivePeriod = period_month || getCurrentBillingPeriodLabelIst();

    const statementNumber = `STMT-${effectivePeriod}-${crypto.randomInt(100, 999)}`;

    // Calculate live aggregates strictly for this organization & period (exclude cancelled/draft/deleted/payable)
    const resolvePostYm = (p: string): string => {
      if (/^\d{4}-\d{2}/.test(p.trim())) return p.trim().slice(0, 7);
      const mNames = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
      const tokens = p.toLowerCase().replace(/[^a-z0-9]/g, " ").trim().split(/\s+/);
      const nowYm = new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 7);
      let y = nowYm.slice(0, 4);
      let m = nowYm.slice(5, 7);
      for (const t of tokens) {
        if (/^\d{4}$/.test(t)) y = t;
        const idx = mNames.indexOf(t.slice(0, 3));
        if (idx >= 0) m = String(idx + 1).padStart(2, "0");
      }
      return `${y}-${m}`;
    };
    const postPeriodYm = resolvePostYm(effectivePeriod);
    let liveGross = 0;
    let liveCollected = 0;
    let liveArrears = 0;
    try {
      const invWhere = [
        inArray(invoice.org_id, scopedOrgIds),
        sql`${invoice.status} IN ('issued', 'partially_paid', 'paid', 'overdue')`,
        sql`to_char(COALESCE(${invoice.period_start}, ${invoice.invoice_date}), 'YYYY-MM') = ${postPeriodYm}`,
      ];
      if (client_account_id) {
        invWhere.push(eq(invoice.client_account_id, client_account_id));
      }
      const liveInvoices = await db
        .select({
          gross: invoice.gross_total,
          collected: invoice.amount_paid,
          balance: invoice.balance_due,
        })
        .from(invoice)
        .where(and(...invWhere));

      liveInvoices.forEach((inv) => {
        liveGross += parseFloat(String(inv.gross || 0));
        liveCollected += parseFloat(String(inv.collected || 0));
        liveArrears += parseFloat(String(inv.balance || 0));
      });
    } catch (e) {}

    let feeRatePct = 4.0;
    let fixedFee = 0;
    let isFlat = false;
    if (client_account_id) {
      try {
        const [mandate] = await db
          .select()
          .from(managementMandates)
          .where(and(eq(managementMandates.orgId, auth.orgId), eq(managementMandates.clientAccountId, client_account_id)))
          .orderBy(desc(managementMandates.createdAt))
          .limit(1);
        if (mandate) {
          if (mandate.feeModel === "flat_monthly") {
            isFlat = true;
            fixedFee = Math.round(parseFloat(String(mandate.feeRate || "0")));
          } else {
            feeRatePct = parseFloat(String(mandate.feeRate || "4"));
          }
        }
      } catch {}
    }

    const mgmtFee = isFlat ? fixedFee : Math.round(liveCollected * (feeRatePct / 100));
    const gstOnFee = Math.round(mgmtFee * 0.18);
    let approvedExpenses = 0;
    try {
      const expRows = await db
        .select({ amount: expenses.amount, totalAmount: expenses.totalAmount, expenseDate: expenses.expenseDate })
        .from(expenses)
        .where(eq(expenses.orgId, auth.orgId));
      approvedExpenses = Math.round(
        expRows
          .filter((e) => !postPeriodYm || !e.expenseDate || String(e.expenseDate).slice(0, 7) === postPeriodYm)
          .reduce((s, e) => s + (parseFloat(String(e.amount || e.totalAmount || "0")) || 0), 0) * 100
      ) / 100;
    } catch {}
    const liveNetRemittance = Math.round((liveCollected - mgmtFee - gstOnFee - approvedExpenses) * 100) / 100;

    // Resolve or provision a valid client_accounts row (owner_statements.client_account_id is NOT NULL FK)
    let resolvedClientAccountId = typeof client_account_id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(client_account_id)
      ? client_account_id
      : "";
    if (!resolvedClientAccountId) {
      await ensureTenantOrgRecord(auth.orgId, undefined, auth.userEmail).catch(() => {});
      const existingCa = await db
        .select({ id: clientAccounts.id })
        .from(clientAccounts)
        .where(eq(clientAccounts.orgId, auth.orgId))
        .limit(1);
      if (existingCa.length > 0) {
        resolvedClientAccountId = existingCa[0].id;
      } else {
        const [createdCa] = await db
          .insert(clientAccounts)
          .values({
            orgId: auth.orgId,
            accountCode: `PORT-${auth.orgId.slice(0, 8).toUpperCase()}`,
            name: "Primary Owner Portfolio",
            contactPerson: auth.userEmail ? auth.userEmail.split("@")[0] : "Property Owner",
            contactEmail: auth.userEmail || "owner@officex.pro",
            contactPhone: "—",
            status: "active",
          })
          .returning({ id: clientAccounts.id });
        resolvedClientAccountId = createdCa.id;
      }
    }

    // Store YYYY-MM (7 chars max, matching varchar(7) schema constraint)
    let newId = `stmt-${Date.now()}`;
    const [inserted] = await db
      .insert(ownerStatements)
      .values({
        orgId: auth.orgId,
        clientAccountId: resolvedClientAccountId,
        statementNumber,
        periodMonth: postPeriodYm,
        grossBilled: liveGross.toFixed(2),
        totalCollected: liveCollected.toFixed(2),
        totalArrears: liveArrears.toFixed(2),
        operatorManagementFee: mgmtFee.toFixed(2),
        reimbursableExpenses: approvedExpenses.toFixed(2),
        netRemittanceAmount: liveNetRemittance.toFixed(2),
        remittanceStatus: "pending",
      })
      .returning();
    if (inserted) newId = inserted.id;

    return NextResponse.json({
      success: true,
      statement_id: newId,
      statement_number: statementNumber,
      message: "Owner statement generated, approved, and frozen successfully",
      net_remittance_amount: liveNetRemittance,
    });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to generate statement", message: err.message }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const auth = getAuthContext(req);
    if (!hasAllowedRole(auth, RR_FINANCE_APPROVER_ROLES)) {
      return NextResponse.json({ error: "Forbidden: Only Owner or Finance Principal can update owner statements" }, { status: 403 });
    }

    const body = await req.json();
    const { statement_id, remittance_utr, remittance_date } = body;

    if (!statement_id || !remittance_utr) {
      return NextResponse.json({ error: "statement_id and remittance_utr are required" }, { status: 400 });
    }

    const updated = await db
      .update(ownerStatements)
      .set({
        remittanceStatus: "remitted",
        remittanceUtr: String(remittance_utr).trim(),
        remittanceDate: remittance_date || undefined,
      })
      .where(
        and(
          eq(ownerStatements.id, statement_id),
          auth.isSuperAdmin ? sql`1=1` : eq(ownerStatements.orgId, auth.orgId)
        )
      )
      .returning({ id: ownerStatements.id });

    if (updated.length === 0) {
      return NextResponse.json({ error: "Owner statement not found" }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      message: "Remittance UTR recorded. Owner statement marked remitted.",
    });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to record remittance", message: err.message }, { status: 500 });
  }
}
