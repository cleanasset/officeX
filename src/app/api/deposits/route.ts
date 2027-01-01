import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  contract,
  contractCharge,
  occupant,
  space,
  building,
  property,
  depositTransactions,
} from "@/db/schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_FINANCIAL_READ_ROLES } from "@/lib/rent-roll/permissions";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { getTodayYmdIst, signedDiffDaysYmd } from "@/lib/rent-roll/billing/lease-financial-engine";
import { eq, and, inArray, sql, desc } from "drizzle-orm";

/**
 * S-47 Security Deposits & Bank Guarantees API
 * Formulas: F-13 (partial payment / deposit shortfall), AL-11 (BG expiry), AL-12 (shortfall alert)
 */
export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!hasAllowedRole(auth, RR_FINANCIAL_READ_ROLES)) {
      return NextResponse.json({ error: "Forbidden: Role cannot access security deposit register" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const { searchParams } = new URL(req.url);
    const propertyId = searchParams.get("property_id");
    const contractId = searchParams.get("contract_id");
    const allOrgs = searchParams.get("all_orgs") === "1";

    const whereClauses = [
      sql`${contract.deleted_at} IS NULL`,
      // RR-72 + RR-70: Exclude unapproved ('submitted'/'rejected') leases and head-lease payables from deposit ledger
      sql`COALESCE(${contract.approval_status}::text, 'approved') NOT IN ('submitted', 'rejected')`,
      sql`COALESCE(${contract.direction}::text, 'receivable') != 'payable'`,
      sql`COALESCE(${contract.contract_type}::text, 'lease') != 'head_lease'`,
      sql`COALESCE(${contract.contract_status}::text, 'active') IN ('active', 'notice_served', 'holding_over')`,
    ];
    if (!(auth.isSuperAdmin && allOrgs)) {
      if (scope.authorizedOrgIds.length > 0) {
        whereClauses.push(inArray(contract.org_id, scope.authorizedOrgIds));
      } else if (auth.orgId) {
        whereClauses.push(eq(contract.org_id, auth.orgId));
      } else {
        whereClauses.push(sql`FALSE`);
      }
    }
    if (contractId) {
      whereClauses.push(eq(contract.id, contractId));
    }
    if (propertyId && propertyId !== "all") {
      whereClauses.push(eq(building.property_id, propertyId));
    }

    // 1. Fetch contracts joined with space, building, property & occupant
    const rawContractsList = await db
      .select({
        id: contract.id,
        contract_code: contract.contract_code,
        org_id: contract.org_id,
        property_id: building.property_id,
        property_name: property.property_name,
        floor_name: space.floor_name,
        space_name: space.space_name,
        occupant_id: contract.occupant_id,
        occupant_name: occupant.occupant_name,
        deposit_amount_inr: contract.deposit_amount_inr,
        deposit_months: contract.deposit_months,
        contract_status: contract.contract_status,
        remarks: contract.remarks,
        space_area: space.chargeable_area_sqft,
      })
      .from(contract)
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .leftJoin(occupant, eq(contract.occupant_id, occupant.id))
      .where(and(...whereClauses))
      .orderBy(desc(contract.created_at));

    const contractsList = rawContractsList.filter((c) =>
      auth.isSuperAdmin
        ? true
        : scope.canAccessPropertyRecord({
            recordOrgId: c.org_id,
            propertyId: c.property_id,
            occupantName: c.occupant_name,
            floorName: c.floor_name,
            spaceName: c.space_name,
          })
    );

    const contractIds = contractsList.map((c) => c.id);
    const allCharges = contractIds.length > 0
      ? await db
          .select()
          .from(contractCharge)
          .where(inArray(contractCharge.contract_id, contractIds))
      : [];

    const monthlyRentByContract = new Map<string, number>();
    for (const c of contractsList) {
      const cCharges = allCharges.filter((ch) => ch.contract_id === c.id && !ch.is_included);
      const area = parseFloat(c.space_area || "0") || 0;
      let rent = 0;
      for (const ch of cCharges) {
        const comp = (ch.component || "").toLowerCase();
        const basis = (ch.calc_basis || "").toLowerCase();
        // RR-69: Skip turnover_rent / pct_of_turnover from monthly base rent summing
        if (comp === "turnover_rent" || basis === "pct_of_turnover") continue;
        if ((ch.invoice_group || "rent").toLowerCase() !== "rent" && comp !== "base_rent") {
          continue;
        }
        const rawRate = parseFloat(ch.rate || "0") || 0;
        const rate = String((ch as any).rate_period || "").toLowerCase() === "year" ? rawRate / 12 : rawRate;
        if (basis === "per_sqft" || basis === "per_area") {
          const rawQty = ch.quantity_basis !== null && ch.quantity_basis !== undefined && ch.quantity_basis !== "" ? parseFloat(ch.quantity_basis) : area;
          rent += rate * (Number.isFinite(rawQty) ? rawQty : area);
        } else if (basis === "per_seat") {
          const rawQty = ch.quantity_basis !== null && ch.quantity_basis !== undefined && ch.quantity_basis !== "" ? parseFloat(ch.quantity_basis) : 1;
          rent += rate * (Number.isFinite(rawQty) ? rawQty : 1);
        } else {
          const rawQty = ch.quantity_basis !== null && ch.quantity_basis !== undefined && ch.quantity_basis !== "" ? parseFloat(ch.quantity_basis) : 1;
          rent += rate * (basis === "fixed" ? 1 : (Number.isFinite(rawQty) ? rawQty : 1));
        }
      }
      monthlyRentByContract.set(c.id, Math.round(rent * 100) / 100);
    }

    // 2. Fetch all deposit transactions strictly for the authorized visible contracts
    const allTx = contractIds.length > 0
      ? await db
          .select()
          .from(depositTransactions)
          .where(inArray(depositTransactions.contractId, contractIds))
          .orderBy(desc(depositTransactions.createdAt))
      : [];

    // Group transactions by contract
    const txByContract = new Map<string, typeof allTx>();
    allTx.forEach((tx) => {
      const cId = tx.contractId;
      if (!txByContract.has(cId)) txByContract.set(cId, []);
      txByContract.get(cId)!.push(tx);
    });

    const today = new Date();

    // 3. Process each contract's deposit calculations
    let totalRequired = 0;
    let totalHeld = 0;
    let totalShortfall = 0;
    let expiringBgCount = 0;
    let pendingRefunds = 0;

    const items = contractsList.map((c) => {
      const txs = txByContract.get(c.id) || [];

      // Calculate held deposit from transactions + base contract field
      let cashHeld = 0;
      let bgHeld = 0;
      let activeBgNumber: string | null = null;
      let activeBgBank: string | null = null;
      let activeBgExpiry: string | null = null;

      // Replay transactions chronologically (oldest -> newest; tie-break receipts before refunds)
      const isReceiptTx = (t: string) => t === "received" || t === "receipt";
      const chronoTxs = [...txs].sort((a, b) => {
        const dt = new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime();
        if (dt !== 0) return dt;
        const aR = isReceiptTx(a.transactionType) ? 0 : 1;
        const bR = isReceiptTx(b.transactionType) ? 0 : 1;
        return aR - bR;
      });
      const hasAnyReceiptTx = chronoTxs.some(
        (tx) =>
          (tx.status === "active" || tx.status === "approved") &&
          (tx.transactionType === "received" || tx.transactionType === "receipt")
      );
      // Preserve base contract deposit if no explicit receipt tx has been logged yet
      if (!hasAnyReceiptTx) {
        cashHeld = Number(c.deposit_amount_inr) || 0;
      }

      chronoTxs.forEach((tx) => {
        const amt = Number(tx.amount) || 0;
        if (tx.status === "active" || tx.status === "approved") {
          if (tx.transactionType === "received" || tx.transactionType === "receipt") {
            if (tx.instrumentType === "bank_guarantee") {
              bgHeld += amt;
              activeBgNumber = tx.bgNumber || tx.instrumentReference;
              activeBgBank = tx.bankName;
              activeBgExpiry = tx.validityDate;
            } else {
              cashHeld += amt;
            }
          } else if (
            tx.transactionType === "refund" ||
            tx.transactionType === "forfeiture" ||
            tx.transactionType === "adjustment_against_dues"
          ) {
            cashHeld = Math.max(0, cashHeld - amt);
          }
          // Note: unpaid 'top_up_demand' is NOT counted as cash held until received!
        }
        if (tx.transactionType === "refund" && tx.status === "pending_approval") {
          pendingRefunds++;
        }
      });

      const totalHeldForContract = Math.round((cashHeld + bgHeld) * 100) / 100;
      const contractMonthlyRent = monthlyRentByContract.get(c.id) || 0;
      const contractualRequired = Number(c.deposit_amount_inr) || 0;
      const schemaMonths = Number((c as any).deposit_months || 0);
      let parsedMonths = Number.isFinite(schemaMonths) && schemaMonths > 0 ? schemaMonths : 0;
      if (parsedMonths <= 0 && c.remarks && typeof c.remarks === "string" && c.remarks.trim().startsWith("{")) {
        try {
          const meta = JSON.parse(c.remarks);
          const m = Number(meta.deposit_months ?? meta.security_deposit_months ?? 0);
          if (Number.isFinite(m) && m > 0) parsedMonths = m;
        } catch {}
      }
      const depositMonths =
        parsedMonths > 0
          ? parsedMonths
          : contractualRequired > 0 && contractMonthlyRent > 0
            ? Number((contractualRequired / contractMonthlyRent).toFixed(1))
            : 0;
      const monthlyRent = contractMonthlyRent > 0
        ? contractMonthlyRent
        : (contractualRequired > 0 && depositMonths > 0 ? Math.round((contractualRequired / depositMonths) * 100) / 100 : 0);
      const requiredAmount = contractualRequired > 0
        ? contractualRequired
        : depositMonths > 0 && contractMonthlyRent > 0
          ? Math.round(depositMonths * contractMonthlyRent * 100) / 100
          : 0;
      const shortfallAmount = Math.max(0, Math.round((requiredAmount - totalHeldForContract) * 100) / 100);
      const coverMonths = monthlyRent > 0 ? Number((totalHeldForContract / monthlyRent).toFixed(1)) : 0;

      // BG Expiry alert (AL-11) in IST calendar days
      let daysToBgExpiry: number | null = null;
      let bgExpiringSoon = false;
      const todayYmd = getTodayYmdIst();
      if (activeBgExpiry) {
        const diffDays = signedDiffDaysYmd(todayYmd, String(activeBgExpiry).slice(0, 10));
        if (diffDays !== null) {
          daysToBgExpiry = diffDays;
          if (daysToBgExpiry <= 30 && daysToBgExpiry >= 0) {
            expiringBgCount++;
            bgExpiringSoon = true;
          }
        }
      }

      totalRequired = Math.round((totalRequired + requiredAmount) * 100) / 100;
      totalHeld = Math.round((totalHeld + totalHeldForContract) * 100) / 100;
      totalShortfall = Math.round((totalShortfall + shortfallAmount) * 100) / 100;

      return {
        contract_id: c.id,
        contract_code: c.contract_code,
        property_id: c.property_id || null,
        property_name: c.property_name || "Commercial Centre",
        occupant_id: c.occupant_id,
        occupant_name: c.occupant_name || "Commercial Tenant",
        security_deposit_type: bgHeld > 0 ? "bank_guarantee" : "cash",
        deposit_months: depositMonths,
        monthly_rent: monthlyRent,
        required_amount: requiredAmount,
        held_amount: totalHeldForContract,
        cash_held: cashHeld,
        bg_held: bgHeld,
        shortfall_amount: shortfallAmount,
        cover_months: coverMonths,
        bg_number: activeBgNumber,
        bg_bank: activeBgBank,
        bg_expiry_date: activeBgExpiry,
        claim_date: null,
        days_to_bg_expiry: daysToBgExpiry,
        bg_expiring_soon: bgExpiringSoon,
        has_shortfall: shortfallAmount > 0, // Alert AL-12
        transactions: txs,
      };
    });

    const visibleContractIds = new Set(items.map((i) => i.contract_id));
    const filteredRecentTx =
      propertyId && propertyId !== "all"
        ? allTx.filter((tx) => visibleContractIds.has(tx.contractId))
        : allTx;

    return NextResponse.json({
      summary: {
        total_required: totalRequired,
        total_held: totalHeld,
        total_shortfall: totalShortfall,
        expiring_bg_count: expiringBgCount,
        pending_refunds: pendingRefunds,
      },
      deposits: items,
      recent_transactions: filteredRecentTx.slice(0, 50),
    });
  } catch (error: any) {
    console.error("GET /api/deposits error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to load deposits register" },
      { status: 500 }
    );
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
    const ALLOWED_DEPOSIT_WRITE_ROLES = new Set([
      "owner", "org_admin", "owner_principal", "finance_manager", "finance_checker", "finance_controller", "finance", "super_admin",
    ]);
    if (!auth.isSuperAdmin && !ALLOWED_DEPOSIT_WRITE_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Role cannot modify security deposits" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const body = await req.json();

    const {
      contract_id,
      deposit_amount_inr,
      security_deposit_type,
      bg_bank,
      bg_number,
      bg_expiry_date,
    } = body;

    if (!contract_id) {
      return NextResponse.json({ error: "contract_id is required" }, { status: 400 });
    }

    const [existingContract] = await db
      .select({ id: contract.id, org_id: contract.org_id })
      .from(contract)
      .where(and(eq(contract.id, contract_id), sql`${contract.deleted_at} IS NULL`))
      .limit(1);

    if (
      !existingContract ||
      (!auth.isSuperAdmin &&
        existingContract.org_id !== auth.orgId &&
        !scope.authorizedOrgIds.includes(existingContract.org_id))
    ) {
      return NextResponse.json({ error: "Forbidden: Contract access denied" }, { status: 403 });
    }

    // Update contract deposit configuration
    const [updated] = await db
      .update(contract)
      .set({
        deposit_amount_inr: deposit_amount_inr !== undefined ? String(deposit_amount_inr) : undefined,
        updated_at: new Date(),
        updated_by: auth.userId,
      })
      .where(and(eq(contract.id, contract_id), eq(contract.org_id, existingContract.org_id)))
      .returning();

    // If BG details provided, record in deposit_transactions
    if (bg_number) {
      await db.insert(depositTransactions).values({
        contractId: contract_id,
        orgId: existingContract.org_id,
        transactionType: "receipt",
        instrumentType: "bank_guarantee",
        amount: String(deposit_amount_inr || 0),
        bankName: bg_bank || null,
        bgNumber: bg_number,
        instrumentReference: bg_number,
        validityDate: bg_expiry_date || null,
        status: "active",
      });
    }

    return NextResponse.json({
      success: true,
      message: "Security deposit terms updated successfully",
      contract: updated,
    });
  } catch (error: any) {
    console.error("POST /api/deposits error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to update deposit terms" },
      { status: 500 }
    );
  }
}
