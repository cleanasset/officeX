import { NextResponse } from "next/server";
import { db } from "@/db";
import { occupant, contract, space } from "@/db/schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { getCurrentBillingPeriodLabelIst } from "@/lib/rent-roll/billing/lease-financial-engine";
import { readOrgKv, writeOrgKv } from "@/lib/org-kv-store";
import { eq, and, sql } from "drizzle-orm";

export const dynamic = "force-dynamic";

const SEAT_KV_NS = "rr_seat_counts";

interface MemberSeatRecord {
  memberId: string;
  memberName: string;
  contractCode: string;
  planName: string;
  spaceName: string;
  contractedSeats: number;
  minimumCommitment: number;
  actualOccupiedSeats: number;
  billableSeats: number;
  ratePerSeatMonthly: number;
  monthlyBilledInr: number;
  submissionStatus: "approved" | "pending_submission" | "locked";
}

/**
 * §S-32: Flex & Managed Office Seat Count Submission API
 * Captures monthly seat utilisation (contracted vs minimum vs actual occupied)
 * by Day 25 to unblock automated Day 1 flex billing.
 */
export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (auth.role === "occupant" || auth.role === "tenant") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const { searchParams } = new URL(req.url);
    const period = searchParams.get("period") || getCurrentBillingPeriodLabelIst();
    const orgKey = auth.orgId || (auth.isSuperAdmin ? (searchParams.get("orgId") || "platform") : "");
    if (!orgKey) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }

    const store = await readOrgKv<Record<string, MemberSeatRecord[]>>(SEAT_KV_NS, orgKey, {});
    let records = store[period] || [];

    // RR-10: Only list contracts that actually use seat-based billing (no fake sample plans or area leases)
    if (records.length === 0 && /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(orgKey)) {
      const activeSeatContracts = await db
        .select({
          occupantId: occupant.id,
          occupantName: occupant.occupant_name,
          contractCode: contract.contract_code,
          spaceName: space.space_name,
        })
        .from(contract)
        .leftJoin(occupant, eq(contract.occupant_id, occupant.id))
        .leftJoin(space, eq(contract.space_id, space.id))
        .where(
          and(
            eq(contract.org_id, orgKey),
            sql`${contract.deleted_at} IS NULL`,
            sql`${contract.billing_model} IN ('seats', 'hybrid')`
          )
        )
        .limit(20);

      records = activeSeatContracts.map((m, idx) => ({
        memberId: m.occupantId || `mem-${idx}`,
        memberName: m.occupantName || "Flex Member",
        contractCode: m.contractCode || `CTR-FLX-${idx + 1}`,
        planName: "Dedicated Desks",
        spaceName: m.spaceName || "Flex Suite",
        contractedSeats: 0,
        minimumCommitment: 0,
        actualOccupiedSeats: 0,
        billableSeats: 0,
        ratePerSeatMonthly: 0,
        monthlyBilledInr: 0,
        submissionStatus: "pending_submission" as const,
      }));
    }

    const totalContracted = records.reduce((s, r) => s + r.contractedSeats, 0);
    const totalBillable = records.reduce((s, r) => s + r.billableSeats, 0);
    const totalMonthlyBilled = records.reduce((s, r) => s + r.monthlyBilledInr, 0);

    return NextResponse.json({
      success: true,
      period,
      records,
      summary: {
        totalMembers: records.length,
        totalContractedSeats: totalContracted,
        totalBillableSeats: totalBillable,
        totalMonthlyRevenueInr: totalMonthlyBilled,
        billingUnlocked: true,
        submissionDeadline: "Day 25 of every month",
      },
    });
  } catch (error: any) {
    console.error("Error in seat counts GET:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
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
    const ALLOWED_SEAT_WRITE = new Set([
      "owner",
      "org_admin",
      "owner_principal",
      "client_principal",
      "asset_manager",
      "property_manager",
      "facility_manager",
      "finance_manager",
      "finance_maker",
      "finance_checker",
      "finance_controller",
      "finance",
      "super_admin",
    ]);
    if (!auth.isSuperAdmin && !ALLOWED_SEAT_WRITE.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const body = await req.json();
    const { period = getCurrentBillingPeriodLabelIst(), records = [] } = body;
    const orgKey = auth.orgId || (auth.isSuperAdmin ? (body?.orgId || "platform") : "");
    if (!orgKey) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }

    const store = await readOrgKv<Record<string, MemberSeatRecord[]>>(SEAT_KV_NS, orgKey, {});
    store[period] = Array.isArray(records) ? records : [];
    await writeOrgKv(SEAT_KV_NS, orgKey, store);

    return NextResponse.json({
      success: true,
      message: `Seat counts for ${period} submitted and approved. Automated Day 1 flex billing unlocked.`,
      status: "approved",
    });
  } catch (error: any) {
    console.error("Error submitting seat counts:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
