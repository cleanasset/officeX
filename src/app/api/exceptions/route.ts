import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  contract,
  occupant,
  space,
  building,
  invoice,
  payment,
  meters,
  meterReadings,
  seatCounts,
  depositTransactions,
  rentStep,
  contractCharge,
} from "@/db/schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { getCurrentBillingPeriodLabelIst } from "@/lib/rent-roll/billing/lease-financial-engine";
import { eq, and, sql, or, ne, inArray } from "drizzle-orm";

export interface ExceptionItem {
  id: string;
  category: "contract" | "billing" | "collection" | "compliance";
  code: string;
  severity: "critical" | "warning" | "info";
  title: string;
  description: string;
  entity_type: string;
  entity_id?: string;
  entity_name: string;
  action_label: string;
  action_href: string;
  created_at: string;
  status: "open" | "in_progress" | "resolved";
}

export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (auth.role === "occupant" || auth.role === "tenant") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const orgId = auth.orgId;
    const { searchParams } = new URL(req.url);
    const propertyId = searchParams.get("property_id");
    const hasPropFilter = Boolean(propertyId && propertyId !== "all");
    const currentBillingPeriod = getCurrentBillingPeriodLabelIst();
    const exceptions: ExceptionItem[] = [];

    let propContractIds: string[] | null = null;
    let propOccupantIds: string[] | null = null;
    if (hasPropFilter) {
      const propContracts = await db
        .select({ id: contract.id, occupantId: contract.occupant_id })
        .from(contract)
        .leftJoin(space, eq(contract.space_id, space.id))
        .leftJoin(building, eq(space.building_id, building.id))
        .where(
          and(
            eq(contract.org_id, orgId),
            sql`${contract.deleted_at} IS NULL`,
            eq(building.property_id, propertyId!)
          )
        );
      propContractIds = propContracts.map((c) => c.id);
      propOccupantIds = Array.from(new Set(propContracts.map((c) => c.occupantId).filter(Boolean) as string[]));
    }

    // -------------------------------------------------------------------------
    // 1. CONTRACT & ESCALATION EXCEPTIONS (AL-01, AL-02, AL-03, AL-04, AL-05, AL-13)
    // -------------------------------------------------------------------------

    // A. Holding Over (AL-05)
    const holdingOverContracts = await db
      .select({
        id: contract.id,
        code: contract.contract_code,
        occupantId: contract.occupant_id,
        occupantName: occupant.occupant_name,
        expiryDate: contract.end_date,
      })
      .from(contract)
      .leftJoin(occupant, eq(contract.occupant_id, occupant.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .where(
        and(
          eq(contract.org_id, orgId),
          sql`${contract.deleted_at} IS NULL`,
          sql`COALESCE(${contract.direction}::text, 'receivable') != 'payable'`,
          sql`COALESCE(${contract.contract_type}::text, 'lease') != 'head_lease'`,
          sql`COALESCE(${contract.approval_status}::text, 'approved') NOT IN ('submitted', 'rejected')`,
          hasPropFilter ? eq(building.property_id, propertyId!) : undefined,
          or(
            eq(contract.contract_status, "holding_over"),
            and(
              eq(contract.contract_status, "active"),
              sql`${contract.end_date} < CURRENT_DATE`
            )
          )
        )
      );

    holdingOverContracts.forEach((c) => {
      exceptions.push({
        id: `EX-CON-HOLD-${c.id.slice(0, 8)}`,
        category: "contract",
        code: "AL-05",
        severity: "critical",
        title: "Occupant Holding Over without Executed Renewal",
        description: `Occupant ${c.occupantName} is holding over at space under contract ${c.code} since ${c.expiryDate || "expiry"}. Rent is accruing without renewed tenure protection.`,
        entity_type: "contract",
        entity_id: c.id,
        entity_name: c.occupantName || c.code,
        action_label: "Draft Renewal",
        action_href: `/properties/rent-roll?contractId=${c.id}`,
        created_at: new Date().toISOString(),
        status: "open",
      });
    });

    // B. Escalation Due and Not Applied (AL-04 - Critical, Table 173)
    const overdueEscalations = await db
      .select({
        stepId: rentStep.id,
        effectiveDate: rentStep.effective_date,
        escalationType: rentStep.escalation_type,
        escalationValue: rentStep.escalation_value,
        rate: rentStep.rate,
        contractId: contract.id,
        contractCode: contract.contract_code,
        occupantName: occupant.occupant_name,
        component: contractCharge.component,
      })
      .from(rentStep)
      .innerJoin(contractCharge, eq(rentStep.contract_charge_id, contractCharge.id))
      .innerJoin(contract, eq(contractCharge.contract_id, contract.id))
      .leftJoin(occupant, eq(contract.occupant_id, occupant.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .where(
        and(
          eq(rentStep.org_id, orgId),
          sql`${rentStep.deleted_at} IS NULL`,
          sql`${contractCharge.deleted_at} IS NULL`,
          sql`${contract.deleted_at} IS NULL`,
          sql`${contract.contract_status} NOT IN ('terminated', 'expired')`,
          sql`COALESCE(${contract.approval_status}::text, 'approved') NOT IN ('submitted', 'rejected')`,
          ne(rentStep.status, "applied"),
          sql`${rentStep.effective_date} <= CURRENT_DATE`,
          hasPropFilter ? eq(building.property_id, propertyId!) : undefined
        )
      );

    overdueEscalations.forEach((e) => {
      exceptions.push({
        id: `EX-AL04-${e.stepId.slice(0, 8)}`,
        category: "contract",
        code: "AL-04",
        severity: "critical",
        title: "Escalation Due & Not Applied (Billing Uses Old Rate)",
        description: `Escalation for ${e.contractCode} (${e.occupantName}) was due on ${e.effectiveDate} (${e.escalationValue || "5"}% uplift) and is not applied. Invoicing will use outdated rate until applied.`,
        entity_type: "escalation",
        entity_id: e.stepId,
        entity_name: `${e.contractCode} - ${(e.component || "base_rent").toUpperCase()}`,
        action_label: "Apply Escalation",
        action_href: `/escalations?stepId=${e.stepId}`,
        created_at: new Date().toISOString(),
        status: "open",
      });
    });

    // C. Escalation Due within 30 days (AL-03 - Action, Table 173)
    const upcomingDueEscalations = await db
      .select({
        stepId: rentStep.id,
        effectiveDate: rentStep.effective_date,
        escalationValue: rentStep.escalation_value,
        contractCode: contract.contract_code,
        occupantName: occupant.occupant_name,
        component: contractCharge.component,
      })
      .from(rentStep)
      .innerJoin(contractCharge, eq(rentStep.contract_charge_id, contractCharge.id))
      .innerJoin(contract, eq(contractCharge.contract_id, contract.id))
      .leftJoin(occupant, eq(contract.occupant_id, occupant.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .where(
        and(
          eq(rentStep.org_id, orgId),
          sql`${rentStep.deleted_at} IS NULL`,
          sql`${contractCharge.deleted_at} IS NULL`,
          sql`${contract.deleted_at} IS NULL`,
          sql`${contract.contract_status} NOT IN ('terminated', 'expired')`,
          sql`COALESCE(${contract.approval_status}::text, 'approved') NOT IN ('submitted', 'rejected')`,
          ne(rentStep.status, "applied"),
          sql`${rentStep.effective_date} > CURRENT_DATE`,
          sql`${rentStep.effective_date} <= CURRENT_DATE + INTERVAL '30 days'`,
          hasPropFilter ? eq(building.property_id, propertyId!) : undefined
        )
      );

    upcomingDueEscalations.forEach((e) => {
      exceptions.push({
        id: `EX-AL03-${e.stepId.slice(0, 8)}`,
        category: "contract",
        code: "AL-03",
        severity: "warning",
        title: "Contract Rent Step Escalation Due Soon",
        description: `${(e.component || "Base rent").toUpperCase()} for ${e.contractCode} rises ${e.escalationValue || "5"}% on ${e.effectiveDate}. Issue 30-day tenant notice and review calendar.`,
        entity_type: "escalation",
        entity_id: e.stepId,
        entity_name: `${e.contractCode} (${e.occupantName})`,
        action_label: "Review Escalations",
        action_href: `/escalations?stepId=${e.stepId}`,
        created_at: new Date().toISOString(),
        status: "open",
      });
    });

    // D. Missing Executed Agreement (AL-13)
    const unsignedContracts = await db
      .select({
        id: contract.id,
        code: contract.contract_code,
        occupantName: occupant.occupant_name,
      })
      .from(contract)
      .leftJoin(occupant, eq(contract.occupant_id, occupant.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .where(
        and(
          eq(contract.org_id, orgId),
          sql`${contract.deleted_at} IS NULL`,
          sql`COALESCE(${contract.approval_status}::text, 'approved') NOT IN ('submitted', 'rejected')`,
          eq(contract.contract_status, "active"),
          eq(contract.approval_status, "draft"),
          hasPropFilter ? eq(building.property_id, propertyId!) : undefined
        )
      );

    unsignedContracts.forEach((c) => {
      exceptions.push({
        id: `EX-CON-DOC-${c.id.slice(0, 8)}`,
        category: "contract",
        code: "AL-13",
        severity: "warning",
        title: "Missing Executed Contract Document",
        description: `Contract ${c.code} (${c.occupantName}) is active in rent roll but formal stamped agreement is unexecuted.`,
        entity_type: "contract",
        entity_id: c.id,
        entity_name: c.occupantName || c.code,
        action_label: "Upload Document",
        action_href: `/properties/rent-roll?contractId=${c.id}`,
        created_at: new Date().toISOString(),
        status: "open",
      });
    });

    // E. Contract Expiry Cadence (AL-01 - Expiring in <= 90 days)
    const expiringContracts = await db
      .select({
        id: contract.id,
        code: contract.contract_code,
        occupantName: occupant.occupant_name,
        expiryDate: contract.end_date,
      })
      .from(contract)
      .leftJoin(occupant, eq(contract.occupant_id, occupant.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .where(
        and(
          eq(contract.org_id, orgId),
          sql`${contract.deleted_at} IS NULL`,
          sql`COALESCE(${contract.approval_status}::text, 'approved') NOT IN ('submitted', 'rejected')`,
          eq(contract.contract_status, "active"),
          sql`${contract.end_date} > CURRENT_DATE`,
          sql`${contract.end_date} <= CURRENT_DATE + INTERVAL '90 days'`,
          hasPropFilter ? eq(building.property_id, propertyId!) : undefined
        )
      );

    expiringContracts.forEach((c) => {
      exceptions.push({
        id: `EX-AL01-${c.id.slice(0, 8)}`,
        category: "contract",
        code: "AL-01",
        severity: "warning",
        title: "Contract Expiring Within 90 Days",
        description: `Lease ${c.code} for ${c.occupantName} reaches tenure expiry on ${c.expiryDate}. Initiate renewal negotiation or exit protocol.`,
        entity_type: "contract",
        entity_id: c.id,
        entity_name: c.occupantName || c.code,
        action_label: "Open Renewal",
        action_href: `/properties/rent-roll?contractId=${c.id}`,
        created_at: new Date().toISOString(),
        status: "open",
      });
    });

    // -------------------------------------------------------------------------
    // 2. BILLING EXCEPTIONS (AL-14, RULE-46, AL-15)
    // -------------------------------------------------------------------------
    // A. Unapproved Seat Counts (AL-14 - Blocks Billing)
    const unapprovedSeats = await db
      .select()
      .from(seatCounts)
      .where(
        and(
          eq(seatCounts.org_id, orgId),
          sql`${seatCounts.status} != 'approved'`,
          hasPropFilter ? eq(seatCounts.property_id, propertyId!) : undefined
        )
      );

    unapprovedSeats.forEach((s) => {
      exceptions.push({
        id: `EX-BIL-SEAT-${s.id.slice(0, 8)}`,
        category: "billing",
        code: "AL-14",
        severity: "critical",
        title: "Flex Seat Counts Unapproved (Day-25 Lock)",
        description: `Monthly seat counts for period ${s.period} are pending approval, blocking billing run finalization.`,
        entity_type: "seat_count",
        entity_id: s.id,
        entity_name: `Period ${s.period}`,
        action_label: "Approve Seats",
        action_href: "/operations/seat-counts",
        created_at: new Date().toISOString(),
        status: "open",
      });
    });

    // B. Missing GSTIN for Corporate Occupants (RULE-46)
    const occupantsNoGstin =
      hasPropFilter && (!propOccupantIds || propOccupantIds.length === 0)
        ? []
        : await db
            .select({
              id: occupant.id,
              name: occupant.occupant_name,
              code: occupant.occupant_code,
            })
            .from(occupant)
            .where(
              and(
                eq(occupant.org_id, orgId),
                sql`${occupant.deleted_at} IS NULL`,
                or(sql`${occupant.gst_number} IS NULL`, sql`trim(${occupant.gst_number}) = ''`),
                hasPropFilter && propOccupantIds ? inArray(occupant.id, propOccupantIds) : undefined
              )
            );

    occupantsNoGstin.forEach((o) => {
      exceptions.push({
        id: `EX-BIL-GST-${o.id.slice(0, 8)}`,
        category: "billing",
        code: "RULE-46",
        severity: "warning",
        title: "Corporate Occupant Missing GSTIN",
        description: `Occupant ${o.name} (${o.code}) has no valid 15-character GSTIN. Tax invoices will be issued under B2C without ITC credit.`,
        entity_type: "occupant",
        entity_id: o.id,
        entity_name: o.name,
        action_label: "Update GSTIN",
        action_href: "/portal/profile",
        created_at: new Date().toISOString(),
        status: "open",
      });
    });

    // C. Active Meters Missing Readings (AL-15)
    const activeMeters = await db
      .select()
      .from(meters)
      .where(
        and(
          eq(meters.org_id, orgId),
          eq(meters.status, "active"),
          hasPropFilter ? eq(meters.property_id, propertyId!) : undefined
        )
      );
    const currentReadings = await db
      .select()
      .from(meterReadings)
      .where(
        and(
          eq(meterReadings.org_id, orgId),
          eq(meterReadings.period, currentBillingPeriod),
          hasPropFilter ? eq(meterReadings.property_id, propertyId!) : undefined
        )
      );
    const readMeterIds = new Set(currentReadings.map((r) => r.meter_id));
    const unreadMeters = activeMeters.filter((m) => !readMeterIds.has(m.id));

    unreadMeters.forEach((m) => {
      exceptions.push({
        id: `EX-BIL-MTR-${m.id.slice(0, 8)}`,
        category: "billing",
        code: "AL-15",
        severity: "warning",
        title: "Sub-Meter Missing Monthly Consumption Reading",
        description: `Meter ${m.meter_code} (${m.utility}) has no logged reading for ${currentBillingPeriod}. Utility bill will be skipped.`,
        entity_type: "meter",
        entity_id: m.id,
        entity_name: m.meter_code,
        action_label: "Log Reading",
        action_href: "/operations/meters",
        created_at: new Date().toISOString(),
        status: "open",
      });
    });

    // -------------------------------------------------------------------------
    // 3. COLLECTION EXCEPTIONS (AL-08, AL-09)
    // -------------------------------------------------------------------------
    const overdueInvoices = await db
      .select({
        id: invoice.id,
        invoiceNumber: invoice.invoice_number,
        balanceDue: invoice.balance_due,
        dueDate: invoice.due_date,
        occupantId: invoice.occupant_id,
        occupantName: occupant.occupant_name,
      })
      .from(invoice)
      .leftJoin(occupant, eq(invoice.occupant_id, occupant.id))
      .leftJoin(contract, eq(invoice.contract_id, contract.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .where(
        and(
          eq(invoice.org_id, orgId),
          sql`CAST(${invoice.balance_due} AS NUMERIC) > 0`,
          sql`${invoice.due_date} < CURRENT_DATE - INTERVAL '30 days'`,
          sql`${invoice.status} != 'draft'`,
          hasPropFilter ? or(eq(invoice.property_id, propertyId!), eq(building.property_id, propertyId!)) : undefined
        )
      );

    overdueInvoices.forEach((inv) => {
      const bal = parseFloat(inv.balanceDue || "0");
      exceptions.push({
        id: `EX-COL-OVD-${inv.id.slice(0, 8)}`,
        category: "collection",
        code: "AL-08",
        severity: "critical",
        title: "Arrears Ageing > 30 Days Outstanding (Dunning Notice Required)",
        description: `Invoice ${inv.invoiceNumber} for ${inv.occupantName} has outstanding balance of ₹${bal.toLocaleString("en-IN")}, overdue since ${inv.dueDate}.`,
        entity_type: "invoice",
        entity_id: inv.id,
        entity_name: inv.occupantName || inv.invoiceNumber,
        action_label: "Send Dunning Notice",
        action_href: `/operate/invoices?search=${inv.invoiceNumber}`,
        created_at: new Date().toISOString(),
        status: "open",
      });
    });

    // B. Unallocated Cash > 7 Days (AL-09)
    const unallocatedPayments = await db
      .select({
        id: payment.id,
        amount_inr: payment.amount_inr,
        payment_code: payment.payment_code,
        payment_date: payment.payment_date,
      })
      .from(payment)
      .leftJoin(contract, eq(payment.contract_id, contract.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .where(
        and(
          eq(payment.org_id, orgId),
          sql`${payment.deleted_at} IS NULL`,
          eq(payment.is_matched, false),
          sql`${payment.payment_date} < CURRENT_DATE - INTERVAL '7 days'`,
          hasPropFilter ? eq(building.property_id, propertyId!) : undefined
        )
      );

    unallocatedPayments.forEach((p) => {
      const amt = parseFloat(p.amount_inr || "0");
      exceptions.push({
        id: `EX-COL-UNAL-${p.id.slice(0, 8)}`,
        category: "collection",
        code: "AL-09",
        severity: "warning",
        title: "Unallocated Cash Deposit > 7 Days",
        description: `Payment ${p.payment_code} of ₹${amt.toLocaleString("en-IN")} received on ${p.payment_date} remains unallocated to invoices.`,
        entity_type: "payment",
        entity_id: p.id,
        entity_name: p.payment_code,
        action_label: "Allocate Payment",
        action_href: "/properties/rent-roll?tab=collections",
        created_at: new Date().toISOString(),
        status: "open",
      });
    });

    // -------------------------------------------------------------------------
    // 4. COMPLIANCE & DEPOSIT EXCEPTIONS (AL-11, AL-12)
    // -------------------------------------------------------------------------
    const bgTransactions =
      hasPropFilter && (!propContractIds || propContractIds.length === 0)
        ? []
        : await db
            .select()
            .from(depositTransactions)
            .where(
              and(
                eq(depositTransactions.orgId, orgId),
                eq(depositTransactions.instrumentType, "bank_guarantee"),
                sql`${depositTransactions.validityDate} < CURRENT_DATE + INTERVAL '30 days'`,
                hasPropFilter && propContractIds ? inArray(depositTransactions.contractId, propContractIds) : undefined
              )
            );

    bgTransactions.forEach((bg) => {
      exceptions.push({
        id: `EX-CMP-BG-${bg.id.slice(0, 8)}`,
        category: "compliance",
        code: "AL-11",
        severity: "critical",
        title: "Bank Guarantee (BG) Expiring Within 30 Days",
        description: `Bank Guarantee ${bg.bgNumber || bg.instrumentReference || "BG-REF"} of ₹${parseFloat(bg.amount || "0").toLocaleString("en-IN")} expires on ${bg.validityDate}. Invoke notice or renewal required.`,
        entity_type: "deposit",
        entity_id: bg.id,
        entity_name: bg.bgNumber || "Bank Guarantee",
        action_label: "Demand Renewal",
        action_href: "/deposits",
        created_at: new Date().toISOString(),
        status: "open",
      });
    });

    // -------------------------------------------------------------------------
    // 5. DATA INTEGRITY & AUDIT EXCEPTIONS (DQ-01..DQ-04: RR-44, RR-45, RR-46)
    // -------------------------------------------------------------------------
    try {
      // DQ-01: Duplicate active non-seat leases on the exact same space_id
      const spaceLeaseCounts = new Map<string, { spaceCode: string; contractCodes: string[]; count: number }>();
      const activeNonSeatRows = await db
        .select({
          contractId: contract.id,
          contractCode: contract.contract_code,
          billingModel: contract.billing_model,
          spaceId: contract.space_id,
          spaceCode: space.space_code,
        })
        .from(contract)
        .leftJoin(space, eq(contract.space_id, space.id))
        .leftJoin(building, eq(space.building_id, building.id))
        .where(
          and(
            eq(contract.org_id, orgId),
            sql`${contract.deleted_at} IS NULL`,
            // RR-70 + RR-72: Exclude payable head_lease (intentionally shared with subleases) & unapproved leases
            sql`COALESCE(${contract.direction}::text, 'receivable') != 'payable'`,
            sql`COALESCE(${contract.contract_type}::text, 'lease') != 'head_lease'`,
            sql`COALESCE(${contract.approval_status}::text, 'approved') NOT IN ('submitted', 'rejected')`,
            sql`${contract.contract_status} IN ('active', 'holding_over', 'notice_served')`,
            hasPropFilter ? eq(building.property_id, propertyId!) : undefined
          )
        );

      for (const r of activeNonSeatRows) {
        if (!r.spaceId || String(r.billingModel || "").toLowerCase() === "seats") continue;
        const entry = spaceLeaseCounts.get(r.spaceId) || {
          spaceCode: r.spaceCode || r.spaceId.slice(0, 8),
          contractCodes: [],
          count: 0,
        };
        entry.count += 1;
        entry.contractCodes.push(r.contractCode);
        spaceLeaseCounts.set(r.spaceId, entry);
      }

      spaceLeaseCounts.forEach((info, spId) => {
        if (info.count > 1) {
          exceptions.push({
            id: `EX-DQ-DUP-${spId.slice(0, 8)}`,
            category: "contract",
            code: "DQ-01",
            severity: "critical",
            title: "Duplicate Active Leases on Same Space",
            description: `Space ${info.spaceCode} has ${info.count} concurrent active leases (${info.contractCodes.join(", ")}). Resolve overlap to prevent double-counted occupied area.`,
            entity_type: "space",
            entity_id: spId,
            entity_name: info.spaceCode,
            action_label: "Inspect Register",
            action_href: "/operate/rent-roll/register",
            created_at: new Date().toISOString(),
            status: "open",
          });
        }
      });

      // DQ-02: Duplicate building names under same property
      const orgBldgs = await db
        .select({
          id: building.id,
          name: building.building_name,
          propertyId: building.property_id,
        })
        .from(building)
        .where(
          and(
            eq(building.org_id, orgId),
            sql`${building.deleted_at} IS NULL`,
            hasPropFilter ? eq(building.property_id, propertyId!) : undefined
          )
        );
      const bldgKeyCounts = new Map<string, { name: string; count: number; id: string }>();
      for (const b of orgBldgs) {
        const key = `${b.propertyId}::${String(b.name || "").trim().toLowerCase()}`;
        const existing = bldgKeyCounts.get(key) || { name: b.name, count: 0, id: b.id };
        existing.count += 1;
        bldgKeyCounts.set(key, existing);
      }
      bldgKeyCounts.forEach((info, key) => {
        if (info.count > 1) {
          exceptions.push({
            id: `EX-DQ-BLDG-${info.id.slice(0, 8)}`,
            category: "contract",
            code: "DQ-02",
            severity: "warning",
            title: "Duplicate Building Record Detected",
            description: `Building "${info.name}" appears ${info.count} times under the same property (${key.split("::")[0].slice(0, 8)}). Consolidate units into one building record.`,
            entity_type: "building",
            entity_id: info.id,
            entity_name: info.name,
            action_label: "Open Stacking",
            action_href: "/operate/stacking",
            created_at: new Date().toISOString(),
            status: "open",
          });
        }
      });

      // DQ-03: Active contracts with ₹0/missing base_rent charge
      const activeIdsForRent = activeNonSeatRows.map((r) => r.contractId);
      if (activeIdsForRent.length > 0) {
        const rentCharges = await db
          .select({
            contractId: contractCharge.contract_id,
            rate: contractCharge.rate,
            component: contractCharge.component,
          })
          .from(contractCharge)
          .where(
            and(
              inArray(contractCharge.contract_id, activeIdsForRent),
              sql`${contractCharge.deleted_at} IS NULL`
            )
          );
        const positiveRentContracts = new Set<string>();
        for (const ch of rentCharges) {
          if ((ch.component === "base_rent" || !ch.component) && parseFloat(String(ch.rate || "0")) > 0) {
            positiveRentContracts.add(ch.contractId);
          }
        }
        for (const r of activeNonSeatRows) {
          if (!positiveRentContracts.has(r.contractId)) {
            exceptions.push({
              id: `EX-DQ-RENT-${r.contractId.slice(0, 8)}`,
              category: "billing",
              code: "DQ-03",
              severity: "critical",
              title: "Active Lease Missing Positive Base Rent",
              description: `Contract ${r.contractCode} (${r.spaceCode || "Unit"}) is active with ₹0 or missing base rent rate.`,
              entity_type: "contract",
              entity_id: r.contractId,
              entity_name: r.contractCode,
              action_label: "Review Lease",
              action_href: "/operate/rent-roll/register",
              created_at: new Date().toISOString(),
              status: "open",
            });
          }
        }
      }

      // DQ-04: Orphan occupants with zero non-deleted contracts
      if (!hasPropFilter) {
        const orgOccs = await db
          .select({ id: occupant.id, name: occupant.occupant_name })
          .from(occupant)
          .where(and(eq(occupant.org_id, orgId), sql`${occupant.deleted_at} IS NULL`));
        const allOrgContractOccIds = new Set(
          (
            await db
              .select({ occupantId: contract.occupant_id })
              .from(contract)
              .where(and(eq(contract.org_id, orgId), sql`${contract.deleted_at} IS NULL`))
          )
            .map((c) => c.occupantId)
            .filter(Boolean)
        );
        for (const occ of orgOccs) {
          if (!allOrgContractOccIds.has(occ.id)) {
            exceptions.push({
              id: `EX-DQ-OCC-${occ.id.slice(0, 8)}`,
              category: "contract",
              code: "DQ-04",
              severity: "warning",
              title: "Orphan Tenant Without Any Contract",
              description: `Tenant "${occ.name}" has no active or draft lease attached.`,
              entity_type: "occupant",
              entity_id: occ.id,
              entity_name: occ.name,
              action_label: "Open Directory",
              action_href: "/properties/tenants",
              created_at: new Date().toISOString(),
              status: "open",
            });
          }
        }
      }

      // DQ-05 & DQ-06 (Phase 2): Sub-lease expiry & area mismatch against parent Head-Lease
      const orgSubAndHead = await db
        .select({
          id: contract.id,
          contractCode: contract.contract_code,
          contractType: contract.contract_type,
          endDate: contract.end_date,
          parentId: contract.parent_contract_id,
          spaceArea: space.chargeable_area_sqft,
          spaceName: space.space_name,
        })
        .from(contract)
        .leftJoin(space, eq(contract.space_id, space.id))
        .where(
          and(
            eq(contract.org_id, orgId),
            sql`${contract.deleted_at} IS NULL`,
            sql`${contract.contract_status} IN ('active', 'future', 'notice_served', 'holding_over')`
          )
        );
      const headById = new Map(
        orgSubAndHead
          .filter((r) => r.contractType === "head_lease")
          .map((r) => [r.id, r])
      );
      const subAreaByParent = new Map<string, number>();
      for (const r of orgSubAndHead) {
        if (!r.parentId) continue;
        const parent = headById.get(r.parentId);
        if (!parent) continue;
        const subArea = parseFloat(String(r.spaceArea || "0")) || 0;
        subAreaByParent.set(parent.id, (subAreaByParent.get(parent.id) || 0) + subArea);
        if (r.endDate && parent.endDate && r.endDate > parent.endDate) {
          exceptions.push({
            id: `EX-DQ-SUBEXP-${r.id.slice(0, 8)}`,
            category: "contract",
            code: "DQ-05",
            severity: "critical",
            title: "Sub-Lease Expiry Exceeds Head-Lease",
            description: `Sub-lease ${r.contractCode} (${r.spaceName || "Unit"}) expires ${r.endDate}, which is after Master Head-Lease ${parent.contractCode} (${parent.endDate}).`,
            entity_type: "contract",
            entity_id: r.id,
            entity_name: r.contractCode,
            action_label: "Open Head Leases",
            action_href: "/operate/head-leases",
            created_at: new Date().toISOString(),
            status: "open",
          });
        }
      }
      for (const [parentId, subAreaTotal] of subAreaByParent.entries()) {
        const parent = headById.get(parentId);
        const parentArea = parseFloat(String(parent?.spaceArea || "0")) || 0;
        if (parent && parentArea > 0 && subAreaTotal > parentArea * 1.001) {
          exceptions.push({
            id: `EX-DQ-SUBAREA-${parentId.slice(0, 8)}`,
            category: "contract",
            code: "DQ-06",
            severity: "warning",
            title: "Sub-Leased Area Exceeds Head-Lease",
            description: `Linked sub-leases under ${parent.contractCode} total ${Math.round(subAreaTotal).toLocaleString("en-IN")} sq ft, exceeding head-lease area (${Math.round(parentArea).toLocaleString("en-IN")} sq ft).`,
            entity_type: "contract",
            entity_id: parentId,
            entity_name: parent.contractCode,
            action_label: "Open Head Leases",
            action_href: "/operate/head-leases",
            created_at: new Date().toISOString(),
            status: "open",
          });
        }
      }
    } catch (dqErr) {
      console.warn("[Exceptions DQ Check warning]:", dqErr);
    }

    // -------------------------------------------------------------------------
    // K-23 DATA QUALITY SCORE CALCULATION
    // Formula: Records with data_quality_status passed ÷ all records × 100%
    // -------------------------------------------------------------------------
    const totalContractsCount = hasPropFilter
      ? (propContractIds?.length || 0)
      : await db.$count(contract, and(eq(contract.org_id, orgId), sql`${contract.deleted_at} IS NULL`));
    const totalOccupantsCount = hasPropFilter
      ? (propOccupantIds?.length || 0)
      : await db.$count(occupant, and(eq(occupant.org_id, orgId), sql`${occupant.deleted_at} IS NULL`));
    const [invCountRow] = await db
      .select({ count: sql<number>`count(*)` })
      .from(invoice)
      .leftJoin(contract, eq(invoice.contract_id, contract.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .where(
        and(
          eq(invoice.org_id, orgId),
          hasPropFilter ? or(eq(invoice.property_id, propertyId!), eq(building.property_id, propertyId!)) : undefined
        )
      );
    const totalInvoicesCount = Number(invCountRow?.count || 0);
    const actualTotalRecords = totalContractsCount + totalOccupantsCount + totalInvoicesCount + activeMeters.length;

    const activeCriticalExceptions = exceptions.filter((e) => e.severity === "critical").length;
    const activeWarningExceptions = exceptions.filter((e) => e.severity === "warning").length;
    const totalExceptionCount = exceptions.length;

    let k23Score = 0;
    if (actualTotalRecords > 0) {
      const passedRecords = Math.max(0, actualTotalRecords - (activeCriticalExceptions * 1.5 + activeWarningExceptions));
      k23Score = Math.min(100, Math.max(0, Math.round((passedRecords / actualTotalRecords) * 1000) / 10));
    }

    const counts = {
      total: totalExceptionCount,
      contract: exceptions.filter((e) => e.category === "contract").length,
      billing: exceptions.filter((e) => e.category === "billing").length,
      collection: exceptions.filter((e) => e.category === "collection").length,
      compliance: exceptions.filter((e) => e.category === "compliance").length,
      critical: activeCriticalExceptions,
      warning: activeWarningExceptions,
      info: exceptions.filter((e) => e.severity === "info").length,
    };

    return NextResponse.json({
      success: true,
      k23_data_quality_score: k23Score,
      k23_status: k23Score >= 98 ? "green" : k23Score >= 90 ? "amber" : "red",
      counts,
      exceptions,
    });
  } catch (err: any) {
    console.error("GET /api/exceptions error:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to load audit exceptions" },
      { status: 500 }
    );
  }
}
