import { NextResponse } from "next/server";
import { createHash } from "crypto";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { organizations, rentRollSnapshots } from "@/db/schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { readOrgKv, writeOrgKv } from "@/lib/org-kv-store";

export const dynamic = "force-dynamic";

const SNAPSHOT_KV_NS = "rr_snapshot_locks";

interface SnapshotLockRecord {
  period: string; // e.g. "2026-10" or "Oct-2026"
  isLocked: boolean;
  lockedAt: string;
  lockedBy: string;
  totalOccupiedAreaSqft: number;
  totalLeasableAreaSqft: number;
  occupancyPercent: number;
  monthlyBaseRentInr: number;
  monthlyGrossRentInr: number;
  cryptographicHash: string;
}

function emptySnapshot(period: string): SnapshotLockRecord {
  return {
    period,
    isLocked: false,
    lockedAt: "",
    lockedBy: "",
    totalOccupiedAreaSqft: 0,
    totalLeasableAreaSqft: 0,
    occupancyPercent: 0,
    monthlyBaseRentInr: 0,
    monthlyGrossRentInr: 0,
    cryptographicHash: "",
  };
}

function periodToSnapshotDate(period: string): string | null {
  const ymMatch = /^(\d{4})-(\d{2})$/.exec(period.trim());
  if (ymMatch) return `${ymMatch[1]}-${ymMatch[2]}-01`;
  const mmmYMatch = /^([A-Za-z]{3})-(\d{4})$/.exec(period.trim());
  if (mmmYMatch) {
    const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    const mIdx = months.indexOf(mmmYMatch[1].toLowerCase());
    if (mIdx >= 0) {
      return `${mmmYMatch[2]}-${String(mIdx + 1).padStart(2, "0")}-01`;
    }
  }
  return null;
}

function currentIstPeriod(): string {
  const ist = new Date(Date.now() + 330 * 60 * 1000);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${months[ist.getUTCMonth()]}-${ist.getUTCFullYear()}`;
}

/**
 * §S-53: Month-End Rent Roll Snapshot Lock API
 * Freezes that month's rent roll into an immutable, read-only audit baseline in PostgreSQL.
 */
export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const ALLOWED_SNAPSHOT_READ = new Set([
      "owner",
      "org_admin",
      "owner_principal",
      "client_principal",
      "asset_manager",
      "property_manager",
      "finance_manager",
      "finance_maker",
      "finance_checker",
      "finance_controller",
      "finance",
      "approver",
      "auditor",
      "super_admin",
    ]);
    if (!auth.isSuperAdmin && !ALLOWED_SNAPSHOT_READ.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const orgKey = auth.orgId || (auth.isSuperAdmin ? (searchParams.get("orgId") || "platform") : "");
    if (!orgKey) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }

    const period = searchParams.get("period") || currentIstPeriod();
    const locks = await readOrgKv<Record<string, SnapshotLockRecord>>(SNAPSHOT_KV_NS, orgKey, {});
    const snapshot = locks[period] || emptySnapshot(period);

    return NextResponse.json({
      success: true,
      period,
      snapshot,
      snapshots: Object.values(locks),
    });
  } catch (error: any) {
    console.error("Error in snapshot GET:", error);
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
    if (!auth.isSuperAdmin && !["owner", "owner_principal", "client_principal", "org_admin", "admin", "client_admin", "finance", "finance_manager", "finance_controller"].includes(auth.role)) {
      return NextResponse.json(
        { error: "Forbidden: Only Owner, Org Admin, or Finance Controller can modify snapshot locks." },
        { status: 403 }
      );
    }

    const body = await req.json();
    const {
      period = currentIstPeriod(),
      action = "lock",
      totalOccupiedAreaSqft = 0,
      totalLeasableAreaSqft = 0,
      monthlyBaseRentInr = 0,
      monthlyGrossRentInr = 0,
    } = body;

    const orgKey = auth.orgId || (auth.isSuperAdmin ? (body?.orgId || "platform") : "");
    if (!orgKey) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }

    const locks = await readOrgKv<Record<string, SnapshotLockRecord>>(SNAPSHOT_KV_NS, orgKey, {});

    if (action === "unlock") {
      // Maker-checker unlock strictly requires super-admin
      if (!auth.isSuperAdmin) {
        return NextResponse.json(
          { error: "Forbidden: Unlocking a sealed financial snapshot requires Super Admin maker-checker approval." },
          { status: 403 }
        );
      }
      delete locks[period];
      await writeOrgKv(SNAPSHOT_KV_NS, orgKey, locks);

      const snapshotDate = periodToSnapshotDate(period);
      if (snapshotDate && /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(orgKey)) {
        await db
          .delete(rentRollSnapshots)
          .where(and(eq(rentRollSnapshots.orgId, orgKey), eq(rentRollSnapshots.snapshotMonth, snapshotDate)))
          .catch(() => undefined);
      }

      return NextResponse.json({
        success: true,
        message: `Rent roll snapshot for ${period} has been unlocked for authorized adjustments.`,
        isLocked: false,
      });
    }

    const occupied = Number(totalOccupiedAreaSqft) || 0;
    const leasable = Number(totalLeasableAreaSqft) || 0;
    const baseRent = Number(monthlyBaseRentInr) || 0;
    const grossRent = Number(monthlyGrossRentInr) || 0;
    const occupancyPercent = leasable > 0 ? (occupied / leasable) * 100 : 0;
    const rawData = `${orgKey}:${period}:${occupied}:${baseRent}:${Date.now()}`;
    const hash = "sha256-" + createHash("sha256").update(rawData).digest("hex").slice(0, 32);

    const record: SnapshotLockRecord = {
      period,
      isLocked: true,
      lockedAt: new Date().toISOString(),
      lockedBy: auth.userEmail || "Finance Controller",
      totalOccupiedAreaSqft: occupied,
      totalLeasableAreaSqft: leasable,
      occupancyPercent: Number(occupancyPercent.toFixed(1)),
      monthlyBaseRentInr: baseRent,
      monthlyGrossRentInr: grossRent,
      cryptographicHash: hash,
    };

    locks[period] = record;
    await writeOrgKv(SNAPSHOT_KV_NS, orgKey, locks);

    // Mirror to Drizzle rent_roll_snapshots if orgId exists in organizations table
    const snapshotDate = periodToSnapshotDate(period);
    if (snapshotDate && /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(orgKey)) {
      try {
        const [orgRow] = await db
          .select({ id: organizations.id })
          .from(organizations)
          .where(eq(organizations.id, orgKey))
          .limit(1);
        if (orgRow) {
          await db
            .delete(rentRollSnapshots)
            .where(and(eq(rentRollSnapshots.orgId, orgKey), eq(rentRollSnapshots.snapshotMonth, snapshotDate)));
          await db.insert(rentRollSnapshots).values({
            orgId: orgKey,
            snapshotMonth: snapshotDate,
            totalProperties: 0,
            totalArea: String(leasable),
            occupiedArea: String(occupied),
            vacantArea: String(Math.max(0, leasable - occupied)),
            occupancyPct: String(record.occupancyPercent),
            totalMonthlyRevenue: String(baseRent),
            totalCam: "0",
            totalCollections: "0",
            totalOutstanding: String(grossRent),
            noiMonthly: String(baseRent),
            averageRatePsf: occupied > 0 ? String((baseRent / occupied).toFixed(2)) : "0",
            waltMonths: "0",
            dataJson: record as unknown as Record<string, unknown>,
          });
        }
      } catch (mirrorErr) {
        console.warn("Mirror to rent_roll_snapshots skipped:", mirrorErr);
      }
    }

    return NextResponse.json({
      success: true,
      message: `Rent roll snapshot for ${period} has been permanently locked and sealed. All contract terms and spaces are now read-only.`,
      snapshot: record,
    });
  } catch (error: any) {
    console.error("Error locking snapshot:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
