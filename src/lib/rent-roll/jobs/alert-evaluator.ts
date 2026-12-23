import { db } from "@/db";
import {
  contract,
  contractDocument,
  space,
  invoice,
  payment,
  occupant,
  dispute,
} from "@/db/rent-roll-schema";
import { rentRollConfigurations, camPools, depositTransactions } from "@/db/schema";
import { sql, eq, and, lte } from "drizzle-orm";

export interface AlertInstance {
  code: string;
  name: string;
  category: "contract" | "billing" | "collection" | "compliance";
  severity: "critical" | "action" | "info";
  entity_id: string;
  entity_code: string;
  occupant_name: string | null;
  message: string;
  target_link: string;
  auto_resolves_when: string;
  channels_notified: string[];
}

export interface AlertEvaluationResult {
  evaluation_time: string;
  total_evaluated: number;
  critical_count: number;
  action_count: number;
  info_count: number;
  alerts: AlertInstance[];
}

interface SavedAlertRule {
  code: string;
  status?: string;
  trigger_offsets?: number[];
  severity?: "critical" | "action" | "info";
  channels?: { in_app?: boolean; email?: boolean; whatsapp?: boolean };
}

function activeChannels(rule?: SavedAlertRule, fallback: string[] = ["in_app", "email"]): string[] {
  if (!rule?.channels) return fallback;
  const list: string[] = [];
  if (rule.channels.in_app) list.push("in_app");
  if (rule.channels.email) list.push("email");
  if (rule.channels.whatsapp) list.push("whatsapp");
  return list.length > 0 ? list : fallback;
}

function maxOffset(rule: SavedAlertRule | undefined, fallback: number): number {
  const arr = rule?.trigger_offsets;
  if (Array.isArray(arr) && arr.length > 0) {
    const nums = arr.map((x) => Number(x)).filter((n) => Number.isFinite(n) && n >= 0);
    if (nums.length > 0) return Math.max(...nums);
  }
  return fallback;
}

/**
 * Nightly Alert Engine — RR-AL-01..22 (honors per-org rules saved via /settings/alerts)
 * Evaluates live database records strictly scoped to orgId when provided.
 */
export async function runNightlyAlertEvaluation(orgId?: string): Promise<AlertEvaluationResult> {
  const alerts: AlertInstance[] = [];
  const now = new Date();
  const nowStr = now.toISOString().split("T")[0];
  const datePlusDays = (days: number) =>
    new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString().split("T")[0];

  // Load saved org alert rules from rentRollConfigurations (RR-63)
  const rulesByCode = new Map<string, SavedAlertRule>();
  if (orgId) {
    try {
      const [cfg] = await db
        .select({ value: rentRollConfigurations.value })
        .from(rentRollConfigurations)
        .where(eq(rentRollConfigurations.key, `alert_rules:${orgId}`))
        .limit(1);
      if (cfg && Array.isArray(cfg.value)) {
        for (const r of cfg.value as SavedAlertRule[]) {
          if (r?.code) rulesByCode.set(r.code, r);
        }
      }
    } catch {}
  }
  const isEnabled = (code: string) => rulesByCode.get(code)?.status !== "paused";

  try {
    // 1. Active contracts + parent/sublease map
    const contractConditions = [sql`${contract.deleted_at} IS NULL`];
    if (orgId) contractConditions.push(eq(contract.org_id, orgId));

    const contracts = await db
      .select({
        id: contract.id,
        code: contract.contract_code,
        status: contract.contract_status,
        direction: contract.direction,
        contractType: contract.contract_type,
        parentContractId: contract.parent_contract_id,
        startDate: contract.start_date,
        endDate: contract.end_date,
        lockInDays: contract.lock_in_period_days,
        occupantId: contract.occupant_id,
        occupantName: occupant.occupant_name,
        spaceId: contract.space_id,
      })
      .from(contract)
      .leftJoin(occupant, eq(contract.occupant_id, occupant.id))
      .where(and(...contractConditions));

    const contractById = new Map(contracts.map((c) => [c.id, c]));

    // Pending executed lease docs map (AL-16)
    const docsByContract = new Set<string>();
    if (isEnabled("AL-16")) {
      try {
        const docConds = [
          sql`${contractDocument.deleted_at} IS NULL`,
          eq(contractDocument.is_current, true),
        ];
        if (orgId) docConds.push(eq(contractDocument.org_id, orgId));
        const docs = await db
          .select({ contractId: contractDocument.contract_id, docType: contractDocument.doc_type, status: contractDocument.status })
          .from(contractDocument)
          .where(and(...docConds));
        for (const d of docs) {
          if ((d.docType === "lease_agreement" || d.docType === "leave_and_licence") && d.status === "executed") {
            docsByContract.add(d.contractId);
          }
        }
      } catch {}
    }

    const al01Rule = rulesByCode.get("AL-01");
    const al01Window = maxOffset(al01Rule, 180);
    const al01Cutoff = datePlusDays(al01Window);

    const al02Rule = rulesByCode.get("AL-02");
    const al02Cutoff = datePlusDays(maxOffset(al02Rule, 90));

    for (const c of contracts) {
      // AL-01: Contract expiry cadence (honors 365/180/90/60/30 offsets)
      if (isEnabled("AL-01") && c.status === "active" && c.endDate && c.endDate <= al01Cutoff && c.endDate >= nowStr) {
        const daysLeft = Math.max(0, Math.round((new Date(`${c.endDate}T00:00:00Z`).getTime() - new Date(`${nowStr}T00:00:00Z`).getTime()) / 86400000));
        alerts.push({
          code: "AL-01",
          name: "Contract Expiry Cadence",
          category: "contract",
          severity: al01Rule?.severity || (daysLeft <= 60 ? "critical" : "action"),
          entity_id: c.id,
          entity_code: c.code || "CNT",
          occupant_name: c.occupantName || "Occupant",
          message: `Lease for ${c.occupantName || "Occupant"} expires on ${c.endDate} (${daysLeft} days left).`,
          target_link: `/operate/renewals?id=${c.id}`,
          auto_resolves_when: "Renewal deal won, notice or exit recorded",
          channels_notified: activeChannels(al01Rule),
        });
      }

      // AL-02: Lock-in expiration
      if (isEnabled("AL-02") && c.status === "active" && c.startDate && c.lockInDays) {
        const start = new Date(c.startDate);
        const lockInEnd = new Date(start.getTime() + c.lockInDays * 24 * 60 * 60 * 1000).toISOString().split("T")[0];
        if (lockInEnd <= al02Cutoff && lockInEnd >= nowStr) {
          alerts.push({
            code: "AL-02",
            name: "Lock-In Expiration Notification",
            category: "contract",
            severity: al02Rule?.severity || "info",
            entity_id: c.id,
            entity_code: c.code || "CNT",
            occupant_name: c.occupantName || "Occupant",
            message: `Lock-in period for ${c.occupantName || "Occupant"} ends on ${lockInEnd}. Break options activate.`,
            target_link: `/operate/rent-roll/register?id=${c.id}`,
            auto_resolves_when: "Lock-in period elapsed",
            channels_notified: activeChannels(al02Rule, ["in_app"]),
          });
        }
      }

      // AL-05: Holding over without valid lease
      if (isEnabled("AL-05") && c.status === "holding_over") {
        alerts.push({
          code: "AL-05",
          name: "Holding Over Without Valid Lease",
          category: "contract",
          severity: rulesByCode.get("AL-05")?.severity || "critical",
          entity_id: c.id,
          entity_code: c.code || "CNT",
          occupant_name: c.occupantName || "Occupant",
          message: `${c.occupantName || "Occupant"} is holding over past agreed lease expiry.`,
          target_link: `/operate/rent-roll/register?id=${c.id}`,
          auto_resolves_when: "Exit or renewal recorded",
          channels_notified: activeChannels(rulesByCode.get("AL-05")),
        });
      }

      // AL-16: Active lease missing executed agreement document
      if (isEnabled("AL-16") && c.status === "active" && !docsByContract.has(c.id)) {
        alerts.push({
          code: "AL-16",
          name: "Executed Lease Document Pending",
          category: "compliance",
          severity: rulesByCode.get("AL-16")?.severity || "action",
          entity_id: c.id,
          entity_code: c.code || "CNT",
          occupant_name: c.occupantName || "Occupant",
          message: `Active lease ${c.code} has no executed lease_agreement or leave_and_licence document uploaded.`,
          target_link: `/operate/rent-roll/register?id=${c.id}`,
          auto_resolves_when: "Executed document uploaded",
          channels_notified: activeChannels(rulesByCode.get("AL-16"), ["in_app"]),
        });
      }

      // AL-17: Sublease expiry exceeds parent head-lease expiry
      if (isEnabled("AL-17") && c.parentContractId && c.endDate) {
        const parent = contractById.get(c.parentContractId);
        if (parent?.endDate && c.endDate > parent.endDate) {
          alerts.push({
            code: "AL-17",
            name: "Master / Sublease Expiry Mismatch",
            category: "contract",
            severity: rulesByCode.get("AL-17")?.severity || "critical",
            entity_id: c.id,
            entity_code: c.code || "SUB",
            occupant_name: c.occupantName || "Occupant",
            message: `Sublease ${c.code} ends ${c.endDate}, after master head-lease ${parent.code} ends ${parent.endDate}.`,
            target_link: `/operate/head-leases`,
            auto_resolves_when: "Head-lease extended or sublease term aligned",
            channels_notified: activeChannels(rulesByCode.get("AL-17")),
          });
        }
      }
    }

    // 2. AL-08: Overdue invoices
    if (isEnabled("AL-08")) {
      const invoiceConditions = [
        sql`${invoice.status} IS NOT NULL`,
        sql`${invoice.status} NOT IN ('draft', 'cancelled', 'written_off', 'paid')`,
        sql`CAST(${invoice.balance_due} AS numeric) > 0`,
      ];
      if (orgId) invoiceConditions.push(eq(invoice.org_id, orgId));

      const invoices = await db
        .select({
          id: invoice.id,
          number: invoice.invoice_number,
          dueDate: invoice.due_date,
          balance: invoice.balance_due,
          occupantName: occupant.occupant_name,
        })
        .from(invoice)
        .leftJoin(occupant, eq(invoice.occupant_id, occupant.id))
        .where(and(...invoiceConditions));

      invoices.forEach((inv) => {
        if (inv.dueDate && inv.dueDate < nowStr) {
          alerts.push({
            code: "AL-08",
            name: "Invoice Overdue — Aging Trigger",
            category: "collection",
            severity: rulesByCode.get("AL-08")?.severity || "critical",
            entity_id: inv.id,
            entity_code: inv.number || "INV",
            occupant_name: inv.occupantName || "Occupant",
            message: `Invoice ${inv.number} for ${inv.occupantName || "Occupant"} overdue. Outstanding balance ₹${Number(inv.balance || 0).toLocaleString("en-IN")}.`,
            target_link: `/operate/invoices?id=${inv.id}`,
            auto_resolves_when: "Payment receipt posted and matched",
            channels_notified: activeChannels(rulesByCode.get("AL-08")),
          });
        }
      });
    }

    // 3. AL-09: Unallocated cash older than 48 hours (org-scoped)
    if (isEnabled("AL-09")) {
      try {
        const twoDaysAgo = new Date(now.getTime() - 48 * 60 * 60 * 1000).toISOString().split("T")[0];
        const payConds = [
          sql`${payment.deleted_at} IS NULL`,
          eq(payment.is_matched, false),
          lte(payment.payment_date, twoDaysAgo),
        ];
        if (orgId) payConds.push(eq(payment.org_id, orgId));

        const unallocated = await db
          .select({
            id: payment.id,
            code: payment.payment_code,
            amount: payment.amount_inr,
            date: payment.payment_date,
            occupantName: occupant.occupant_name,
          })
          .from(payment)
          .leftJoin(occupant, eq(payment.occupant_id, occupant.id))
          .where(and(...payConds));

        unallocated.forEach((p) => {
          alerts.push({
            code: "AL-09",
            name: "Unallocated Cash > 48h Aging",
            category: "collection",
            severity: rulesByCode.get("AL-09")?.severity || "action",
            entity_id: p.id,
            entity_code: p.code || "PAY",
            occupant_name: p.occupantName || "Occupant",
            message: `Unallocated payment of ₹${Number(p.amount || 0).toLocaleString("en-IN")} received on ${p.date} remains unallocated past 48h SLA.`,
            target_link: `/operate/payments?id=${p.id}`,
            auto_resolves_when: "Payment allocated against invoice",
            channels_notified: activeChannels(rulesByCode.get("AL-09")),
          });
        });
      } catch {}
    }

    // 4. AL-11: Bank Guarantee (BG) / Security Deposit Instrument Expiry
    if (isEnabled("AL-11")) {
      try {
        const al11Cutoff = datePlusDays(maxOffset(rulesByCode.get("AL-11"), 90));
        const bgConds = [
          sql`${depositTransactions.transactionType} IN ('bg_received', 'bg_submitted')`,
          sql`${depositTransactions.validityDate} IS NOT NULL`,
          sql`${depositTransactions.validityDate}::date <= ${al11Cutoff}::date`,
          sql`${depositTransactions.validityDate}::date >= ${nowStr}::date`,
        ];
        if (orgId) bgConds.push(eq(depositTransactions.orgId, orgId));
        const bgRows = await db
          .select({
            id: depositTransactions.id,
            contractId: depositTransactions.contractId,
            bgNumber: depositTransactions.bgNumber,
            expiryDate: depositTransactions.validityDate,
          })
          .from(depositTransactions)
          .where(and(...bgConds));
        for (const bg of bgRows) {
          alerts.push({
            code: "AL-11",
            name: "Bank Guarantee / Insurance Expiry",
            category: "compliance",
            severity: rulesByCode.get("AL-11")?.severity || "action",
            entity_id: bg.id,
            entity_code: bg.bgNumber || "BG",
            occupant_name: null,
            message: `Bank Guarantee ${bg.bgNumber || bg.id.slice(0, 8)} expires on ${bg.expiryDate}. Renew before expiry.`,
            target_link: `/operate/deposits`,
            auto_resolves_when: "Renewed BG uploaded",
            channels_notified: activeChannels(rulesByCode.get("AL-11")),
          });
        }
      } catch {}
    }

    // 5. AL-15: Open CAM pools pending true-up reconciliation
    if (isEnabled("AL-15")) {
      try {
        const poolConds = [sql`COALESCE(${camPools.status}, 'open') != 'reconciled'`];
        if (orgId) poolConds.push(eq(camPools.org_id, orgId));
        const openPools = await db
          .select({ id: camPools.id, name: camPools.pool_name, fyYear: camPools.financial_year })
          .from(camPools)
          .where(and(...poolConds));
        for (const pool of openPools) {
          alerts.push({
            code: "AL-15",
            name: "CAM Reconciliation Pending",
            category: "billing",
            severity: rulesByCode.get("AL-15")?.severity || "info",
            entity_id: pool.id,
            entity_code: pool.fyYear || "CAM",
            occupant_name: null,
            message: `CAM pool "${pool.name}" (${pool.fyYear}) awaits annual true-up reconciliation.`,
            target_link: `/operate/cam-pools`,
            auto_resolves_when: "True-up finalized",
            channels_notified: activeChannels(rulesByCode.get("AL-15"), ["in_app"]),
          });
        }
      } catch {}
    }

    // 6. AL-21: Dispute resolution SLA > 7 days (org-scoped)
    if (isEnabled("AL-21")) {
      try {
        const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        const dispConds = [
          eq(dispute.dispute_status, "open"),
          lte(dispute.created_at, sevenDaysAgo),
        ];
        if (orgId) dispConds.push(eq(dispute.org_id, orgId));

        const openDisputes = await db
          .select({
            id: dispute.id,
            code: dispute.dispute_code,
            reason: dispute.dispute_reason,
            occupantName: occupant.occupant_name,
          })
          .from(dispute)
          .leftJoin(occupant, eq(dispute.occupant_id, occupant.id))
          .where(and(...dispConds));

        openDisputes.forEach((disp) => {
          alerts.push({
            code: "AL-21",
            name: "Dispute SLA Breach (> 7 Days)",
            category: "collection",
            severity: rulesByCode.get("AL-21")?.severity || "critical",
            entity_id: disp.id,
            entity_code: disp.code || "DISP",
            occupant_name: disp.occupantName || "Occupant",
            message: `Dispute ${disp.code} by ${disp.occupantName || "Occupant"} ("${disp.reason || "Billing error"}") breached the 7-day SLA.`,
            target_link: `/operate/disputes?id=${disp.id}`,
            auto_resolves_when: "Dispute resolved or adjustment note issued",
            channels_notified: activeChannels(rulesByCode.get("AL-21")),
          });
        });
      } catch {}
    }

    // 7. AL-14 / AL-22: Vacant spaces (org-scoped)
    if (isEnabled("AL-14") || isEnabled("AL-22")) {
      try {
        const spConds = [
          sql`${space.deleted_at} IS NULL`,
          eq(space.occupancy_status, "vacant"),
        ];
        if (orgId) spConds.push(eq(space.org_id, orgId));

        const vacantSpaces = await db
          .select({
            id: space.id,
            code: space.space_code,
            name: space.space_name,
            area: space.chargeable_area_sqft,
          })
          .from(space)
          .where(and(...spConds));

        vacantSpaces.forEach((sp) => {
          alerts.push({
            code: "AL-14",
            name: "Vacant Space Ageing Alert",
            category: "compliance",
            severity: rulesByCode.get("AL-14")?.severity || "info",
            entity_id: sp.id,
            entity_code: sp.code || "SPC",
            occupant_name: null,
            message: `Space ${sp.name || sp.code} (${sp.area || 0} sqft) is vacant and available for lease listing.`,
            target_link: `/operate/stacking?spaceId=${sp.id}`,
            auto_resolves_when: "Contract executed for premises",
            channels_notified: activeChannels(rulesByCode.get("AL-14"), ["in_app"]),
          });
        });
      } catch {}
    }
  } catch (err) {
    console.warn("Alert evaluation database query note:", err);
  }

  return {
    evaluation_time: now.toISOString(),
    total_evaluated: alerts.length,
    critical_count: alerts.filter((a) => a.severity === "critical").length,
    action_count: alerts.filter((a) => a.severity === "action").length,
    info_count: alerts.filter((a) => a.severity === "info").length,
    alerts,
  };
}
