import { NextResponse } from "next/server";
import { db } from "@/db";
import { contract, contractCharge, depositTransactions } from "@/db/schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { computeDepositInterest, computeDepositShortfall } from "@/lib/rent-roll/billing/advanced-calculations";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { and, eq, sql } from "drizzle-orm";

const READ_ROLES = new Set([
  "owner", "org_admin", "owner_principal", "client_principal", "asset_manager",
  "property_manager", "finance_manager", "finance_checker", "finance_controller", "finance", "auditor", "super_admin",
]);
const WRITE_ROLES = new Set([
  "owner", "org_admin", "owner_principal", "client_principal", "finance_manager", "finance_checker", "finance_controller", "finance", "super_admin",
]);

/**
 * GET /api/deposits/interest?contract_id=...&as_of=YYYY-MM-DD
 * Computes live Security Deposit shortfall on escalation (§13.5) and accrued interest.
 */
export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!auth.isSuperAdmin && !READ_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const { searchParams } = new URL(req.url);
    const contractId = searchParams.get("contract_id");
    const asOf = searchParams.get("as_of") || new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);

    const rows = await db
      .select()
      .from(contract)
      .where(
        and(
          auth.isSuperAdmin ? sql`1=1` : eq(contract.org_id, auth.orgId),
          sql`${contract.deleted_at} IS NULL`,
          // RR-72 + RR-70: Exclude unapproved ('submitted'/'rejected') leases & payable head leases
          sql`COALESCE(${contract.approval_status}::text, 'approved') NOT IN ('submitted', 'rejected')`,
          sql`COALESCE(${contract.direction}::text, 'receivable') != 'payable'`,
          sql`COALESCE(${contract.contract_type}::text, 'lease') != 'head_lease'`,
          contractId ? eq(contract.id, contractId) : sql`${contract.contract_status} IN ('active','notice_served','holding_over')`
        )
      );

    const results = [];
    for (const c of rows) {
      const charges = await db
        .select({ rate: contractCharge.rate, quantity_basis: contractCharge.quantity_basis, calc_basis: contractCharge.calc_basis, rate_period: contractCharge.rate_period, component: contractCharge.component, invoice_group: contractCharge.invoice_group })
        .from(contractCharge)
        .where(and(eq(contractCharge.contract_id, c.id), sql`${contractCharge.deleted_at} IS NULL`));

      let currentMonthlyRent = 0;
      for (const ch of charges) {
        const comp = String(ch.component || "").toLowerCase();
        const grp = String(ch.invoice_group || "").toLowerCase();
        const basis = String(ch.calc_basis || "").toLowerCase();
        // RR-69: Skip turnover_rent / pct_of_turnover from monthly base rent summing
        if (comp === "turnover_rent" || basis === "pct_of_turnover") continue;
        if (comp === "base_rent" || grp === "rent") {
          const r = parseFloat(String(ch.rate || 0)) || 0;
          const q = ch.calc_basis === "fixed" ? 1 : (parseFloat(String(ch.quantity_basis || 1)) || 1);
          currentMonthlyRent += ch.rate_period === "year" ? (r * q) / 12 : r * q;
        }
      }

      const held = parseFloat(String(c.deposit_amount_inr || 0)) || 0;
      const depositMonths = parseFloat(String((c as any).deposit_months || 0)) || 0;
      const shortfallCalc = depositMonths > 0
        ? computeDepositShortfall({ deposit_months: depositMonths, current_monthly_rent: currentMonthlyRent, deposit_held: held })
        : { required_deposit: held, deposit_held: held, shortfall: 0, has_shortfall: false };

      const startMs = new Date(`${c.start_date}T00:00:00Z`).getTime();
      const asOfMs = new Date(`${asOf}T00:00:00Z`).getTime();
      const elapsedDays = Number.isFinite(startMs) && Number.isFinite(asOfMs) && asOfMs > startMs ? Math.floor((asOfMs - startMs) / 86400000) : 0;
      const ratePct = parseFloat(String((c as any).deposit_interest_rate_pct || 0)) || 0;
      const compounding = String((c as any).deposit_interest_compounding || "none");
      const accruedInterest = computeDepositInterest({
        principal: held,
        annual_rate_pct: ratePct,
        days: elapsedDays,
        compounding,
      });

      results.push({
        contract_id: c.id,
        contract_code: c.contract_code,
        current_monthly_rent: Math.round(currentMonthlyRent * 100) / 100,
        deposit_months: depositMonths,
        top_up_on_escalation: Boolean((c as any).top_up_on_escalation),
        ...shortfallCalc,
        interest_rate_pct: ratePct,
        interest_compounding: compounding,
        elapsed_days: elapsedDays,
        accrued_interest_inr: accruedInterest,
      });
    }

    return NextResponse.json({ success: true, as_of: asOf, data: results });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to calculate deposit shortfall & interest", message: err?.message }, { status: 500 });
  }
}

/**
 * POST /api/deposits/interest — atomic deposit transfer between two contracts inside caller org
 */
export async function POST(req: Request) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!auth.isSuperAdmin && !WRITE_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const body = await req.json();
    const { from_contract_id, to_contract_id, amount, notes } = body;
    const transferAmt = Number(amount);
    if (!from_contract_id || !to_contract_id || from_contract_id === to_contract_id || !Number.isFinite(transferAmt) || transferAmt <= 0) {
      return NextResponse.json({ error: "Valid distinct from_contract_id, to_contract_id, and positive amount are required." }, { status: 400 });
    }

    const result = await db.transaction(async (tx) => {
      const [src] = await tx
        .select()
        .from(contract)
        .where(and(eq(contract.id, from_contract_id), eq(contract.org_id, auth.orgId), sql`${contract.deleted_at} IS NULL`))
        .limit(1);
      const [dst] = await tx
        .select()
        .from(contract)
        .where(and(eq(contract.id, to_contract_id), eq(contract.org_id, auth.orgId), sql`${contract.deleted_at} IS NULL`))
        .limit(1);
      if (!src || !dst) return { error: "Source or destination contract not found in your organization.", status: 404 as const };

      const srcHeld = parseFloat(String(src.deposit_amount_inr || 0)) || 0;
      const dstHeld = parseFloat(String(dst.deposit_amount_inr || 0)) || 0;
      if (transferAmt > srcHeld) {
        return { error: `Transfer amount (₹${transferAmt}) exceeds source deposit held (₹${srcHeld}).`, status: 422 as const };
      }

      await tx.update(contract).set({ deposit_amount_inr: String(Math.round((srcHeld - transferAmt) * 100) / 100), updated_by: auth.userId, updated_at: new Date() }).where(eq(contract.id, src.id));
      await tx.update(contract).set({ deposit_amount_inr: String(Math.round((dstHeld + transferAmt) * 100) / 100), updated_by: auth.userId, updated_at: new Date() }).where(eq(contract.id, dst.id));

      return {
        status: 200 as const,
        from_contract_code: src.contract_code,
        to_contract_code: dst.contract_code,
        transferred: Math.round(transferAmt * 100) / 100,
        source_balance_after: Math.round((srcHeld - transferAmt) * 100) / 100,
        dest_balance_after: Math.round((dstHeld + transferAmt) * 100) / 100,
        note: notes ? String(notes).slice(0, 200) : null,
      };
    });

    if ("error" in result) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json({ success: true, ...result });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to transfer deposit", message: err?.message }, { status: 500 });
  }
}
