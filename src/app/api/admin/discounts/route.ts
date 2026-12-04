import { NextRequest, NextResponse } from "next/server";
import { getAdminPool } from "@/lib/admin-db";
import { requireAdmin } from "@/lib/api-auth-guard";
import { validateCsrf } from "@/lib/csrf";

export interface DiscountItem {
  id: string;
  code: string;
  discountPct: number;
  type: "global" | "user_specific";
  targetUserEmail?: string;
  applicablePlans: string[];
  maxUses?: number;
  usedCount: number;
  expiryDate?: string;
  isActive: boolean;
  notes?: string;
  createdAt: string;
}

const DEFAULT_DISCOUNTS: DiscountItem[] = [
  {
    id: "dsc-officex001",
    code: "OFFICEX001",
    discountPct: 100,
    type: "global",
    applicablePlans: ["all"],
    usedCount: 0,
    isActive: true,
    notes: "100% test bypass coupon for Compliance & per-property activation",
    createdAt: "2026-01-01T00:00:00.000Z",
  },
];

export async function GET(req: NextRequest) {
  try {
    const guard = requireAdmin(req);
    if (guard.error) return guard.error;

    const pool = getAdminPool();
    await pool.query(`
      CREATE TABLE IF NOT EXISTS system_kv_store (
        key VARCHAR(100) PRIMARY KEY,
        data JSONB NOT NULL,
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);

    const res = await pool.query(
      `SELECT data FROM system_kv_store WHERE key = 'officex_discounts' LIMIT 1`
    );

    let discounts: DiscountItem[] = [];

    if (res.rows.length === 0 || !res.rows[0].data) {
      discounts = DEFAULT_DISCOUNTS;
      await pool.query(
        `INSERT INTO system_kv_store (key, data, updated_at) VALUES ('officex_discounts', $1, NOW())
         ON CONFLICT (key) DO UPDATE SET data = $1, updated_at = NOW()`,
        [JSON.stringify(discounts)]
      );
    } else {
      discounts = Array.isArray(res.rows[0].data) ? res.rows[0].data : DEFAULT_DISCOUNTS;
    }

    return NextResponse.json({
      success: true,
      discounts,
    });
  } catch (err: any) {
    console.error("Discounts GET error:", err);
    return NextResponse.json({ success: true, discounts: DEFAULT_DISCOUNTS });
  }
}

export async function POST(req: NextRequest) {
  try {
    const csrf = validateCsrf(req);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed." }, { status: 403 });
    }
    const guard = requireAdmin(req);
    if (guard.error) return guard.error;

    const body = await req.json();
    const { action, discount, id, discounts: updatedList } = body;
    const pool = getAdminPool();

    await pool.query(`
      CREATE TABLE IF NOT EXISTS system_kv_store (
        key VARCHAR(100) PRIMARY KEY,
        data JSONB NOT NULL,
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);

    const res = await pool.query(
      `SELECT data FROM system_kv_store WHERE key = 'officex_discounts' LIMIT 1`
    );

    let currentList: DiscountItem[] = res.rows.length > 0 && Array.isArray(res.rows[0].data)
      ? res.rows[0].data
      : DEFAULT_DISCOUNTS;

    if (action === "create" && discount) {
      const parsedPct = Number(discount.discountPct);
      if (!Number.isFinite(parsedPct) || parsedPct <= 0 || parsedPct > 100) {
        return NextResponse.json({ error: "Discount percentage must be between 1 and 100." }, { status: 400 });
      }
      const codeUpper = (discount.code || "").trim().toUpperCase();
      if (!codeUpper) {
        return NextResponse.json({ error: "Coupon code is required." }, { status: 400 });
      }
      const maxUsesNum = discount.maxUses !== undefined && discount.maxUses !== "" && discount.maxUses !== null
        ? Math.max(1, Math.floor(Number(discount.maxUses)))
        : undefined;
      const newDsc: DiscountItem = {
        id: `dsc-${Date.now()}`,
        code: codeUpper,
        discountPct: Math.round(parsedPct * 100) / 100,
        type: discount.type === "user_specific" ? "user_specific" : "global",
        targetUserEmail: discount.targetUserEmail ? discount.targetUserEmail.trim().toLowerCase() : undefined,
        applicablePlans: Array.isArray(discount.applicablePlans) && discount.applicablePlans.length > 0 ? discount.applicablePlans : ["all"],
        maxUses: maxUsesNum,
        expiryDate: discount.expiryDate ? String(discount.expiryDate).trim() : undefined,
        usedCount: 0,
        isActive: discount.isActive !== false,
        notes: discount.notes || "",
        createdAt: new Date().toISOString(),
      };

      currentList = [newDsc, ...currentList.filter(d => d.code !== newDsc.code)];
    } else if (action === "toggle" && id) {
      currentList = currentList.map(d => d.id === id ? { ...d, isActive: !d.isActive } : d);
    } else if (action === "delete" && id) {
      currentList = currentList.filter(d => d.id !== id);
    } else if (Array.isArray(updatedList)) {
      currentList = updatedList;
    }

    await pool.query(
      `INSERT INTO system_kv_store (key, data, updated_at) VALUES ('officex_discounts', $1, NOW())
       ON CONFLICT (key) DO UPDATE SET data = $1, updated_at = NOW()`,
      [JSON.stringify(currentList)]
    );

    return NextResponse.json({
      success: true,
      message: "Discounts and special pricing updated successfully.",
      discounts: currentList,
    });
  } catch (err: any) {
    console.error("Discounts POST error:", err);
    return NextResponse.json(
      { error: "Failed to update discounts", details: err.message },
      { status: 500 }
    );
  }
}

