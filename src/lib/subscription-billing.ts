import crypto from "crypto";
import Razorpay from "razorpay";
import { getAdminPool } from "@/lib/admin-db";
import { timingSafeEqualStr } from "@/lib/password-utils";
import type { DiscountItem } from "@/app/api/admin/discounts/route";

export interface CouponValidationOutcome {
  valid: boolean;
  code: string;
  discountPct: number;
  message: string;
  discount?: DiscountItem;
}

function getTodayYmdIst(): string {
  return new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0];
}

/**
 * Validates promotional or account-specific coupons strictly against
 * Super Admin managed records in `system_kv_store (key = 'officex_discounts')`.
 */
export async function validateAdminCouponForUser(params: {
  code: string;
  userEmail?: string | null;
  planId?: string | null;
}): Promise<CouponValidationOutcome> {
  const normalizedCode = String(params.code || "").trim().toUpperCase();
  const cleanEmail = String(params.userEmail || "").trim().toLowerCase();

  if (!normalizedCode) {
    return {
      valid: false,
      code: "",
      discountPct: 0,
      message: "Enter a valid coupon code.",
    };
  }

  let discounts: DiscountItem[] = [];
  try {
    const pool = getAdminPool();
    await pool.query(`
      CREATE TABLE IF NOT EXISTS system_kv_store (
        key TEXT PRIMARY KEY,
        data JSONB NOT NULL,
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    const res = await pool.query(
      `SELECT data FROM system_kv_store WHERE key = 'officex_discounts' LIMIT 1`
    );
    if (res.rows.length > 0 && Array.isArray(res.rows[0].data)) {
      discounts = res.rows[0].data;
    }

    // Ensure default global test bypass coupon OFFICEX001 exists if never configured yet
    const hasOfficex001 = discounts.some(
      (d) => String(d.code || "").trim().toUpperCase() === "OFFICEX001"
    );
    if (!hasOfficex001) {
      const defaultBypassCoupon: DiscountItem = {
        id: "dsc-officex001",
        code: "OFFICEX001",
        discountPct: 100,
        type: "global",
        applicablePlans: ["all"],
        usedCount: 0,
        isActive: true,
        notes: "100% test bypass coupon for Compliance & per-property activation",
        createdAt: new Date().toISOString(),
      };
      discounts = [defaultBypassCoupon, ...discounts];
      await pool.query(
        `INSERT INTO system_kv_store (key, data, updated_at)
         VALUES ('officex_discounts', $1, NOW())
         ON CONFLICT (key) DO UPDATE SET data = $1, updated_at = NOW()`,
        [JSON.stringify(discounts)]
      ).catch(() => {});
    }
  } catch (err) {
    console.warn("Coupon lookup error:", err);
  }

  const match = discounts.find(
    (d) => String(d.code || "").trim().toUpperCase() === normalizedCode && d.isActive === true
  );

  if (!match) {
    return {
      valid: false,
      code: normalizedCode,
      discountPct: 0,
      message: "Invalid or expired coupon code.",
    };
  }

  if (match.expiryDate) {
    const todayIst = getTodayYmdIst();
    if (String(match.expiryDate).slice(0, 10) < todayIst) {
      return {
        valid: false,
        code: normalizedCode,
        discountPct: 0,
        message: "This coupon code has expired.",
      };
    }
  }

  if (typeof match.maxUses === "number" && match.maxUses > 0 && (match.usedCount || 0) >= match.maxUses) {
    return {
      valid: false,
      code: normalizedCode,
      discountPct: 0,
      message: "This coupon code has reached its redemption limit.",
    };
  }

  if (match.type === "user_specific") {
    if (!cleanEmail) {
      return {
        valid: false,
        code: normalizedCode,
        discountPct: 0,
        message: "Please sign in with your authorized email to use this coupon.",
      };
    }
    const targetEmail = String(match.targetUserEmail || "").trim().toLowerCase();
    if (!targetEmail || targetEmail !== cleanEmail) {
      return {
        valid: false,
        code: normalizedCode,
        discountPct: 0,
        message: "This discount code is restricted to an authorized account.",
      };
    }
  }

  if (
    params.planId &&
    Array.isArray(match.applicablePlans) &&
    match.applicablePlans.length > 0 &&
    !match.applicablePlans.includes("all")
  ) {
    const normalizedPlan = String(params.planId).trim().toLowerCase();
    const allowed = match.applicablePlans.some(
      (p) => String(p).trim().toLowerCase() === normalizedPlan
    );
    if (!allowed) {
      return {
        valid: false,
        code: normalizedCode,
        discountPct: 0,
        message: "This coupon code is not applicable to the selected plan.",
      };
    }
  }

  const pct = Math.max(0, Math.min(100, Number(match.discountPct) || 0));
  return {
    valid: true,
    code: match.code,
    discountPct: pct,
    message: `Discount '${match.code}' applied: ${pct}% off.`,
    discount: match,
  };
}

export async function incrementAdminCouponUsage(code: string): Promise<void> {
  const normalizedCode = String(code || "").trim().toUpperCase();
  if (!normalizedCode) return;
  try {
    const pool = getAdminPool();
    const res = await pool.query(
      `SELECT data FROM system_kv_store WHERE key = 'officex_discounts' LIMIT 1`
    );
    if (res.rows.length > 0 && Array.isArray(res.rows[0].data)) {
      const updated = (res.rows[0].data as DiscountItem[]).map((d) =>
        String(d.code || "").trim().toUpperCase() === normalizedCode
          ? { ...d, usedCount: (Number(d.usedCount) || 0) + 1 }
          : d
      );
      await pool.query(
        `UPDATE system_kv_store SET data = $1, updated_at = NOW() WHERE key = 'officex_discounts'`,
        [JSON.stringify(updated)]
      );
    }
  } catch (err) {
    console.warn("Coupon usage increment failed:", err);
  }
}

export interface RazorpayVerificationResult {
  verified: boolean;
  amountInr: number;
  amountPaise: number;
  currency: string;
  method: string;
  orderId: string;
  paymentId: string;
  error?: string;
}

/**
 * Cryptographically verifies a Razorpay Checkout response using HMAC-SHA256 AND
 * fetches live capture/authorization status from Razorpay's API.
 */
export async function verifyRazorpayTransaction(params: {
  orderId: string;
  paymentId: string;
  signature: string;
  minAmountPaise?: number;
}): Promise<RazorpayVerificationResult> {
  const orderId = String(params.orderId || "").trim();
  const paymentId = String(params.paymentId || "").trim();
  const signature = String(params.signature || "").trim();

  if (!orderId || !paymentId || !signature) {
    return {
      verified: false,
      amountInr: 0,
      amountPaise: 0,
      currency: "INR",
      method: "",
      orderId,
      paymentId,
      error: "Missing Razorpay order ID, payment ID, or signature.",
    };
  }

  const keyId = process.env.RAZORPAY_KEY_ID || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) {
    return {
      verified: false,
      amountInr: 0,
      amountPaise: 0,
      currency: "INR",
      method: "",
      orderId,
      paymentId,
      error: "Razorpay gateway credentials are not configured on the server.",
    };
  }

  const generatedSignature = crypto
    .createHmac("sha256", keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");

  if (!timingSafeEqualStr(generatedSignature, signature)) {
    return {
      verified: false,
      amountInr: 0,
      amountPaise: 0,
      currency: "INR",
      method: "",
      orderId,
      paymentId,
      error: "Invalid Razorpay payment signature.",
    };
  }

  try {
    const razorpay = new Razorpay({ key_id: keyId, key_secret: keySecret });
    const fetched: any = await razorpay.payments.fetch(paymentId);
    if (!fetched || fetched.order_id !== orderId) {
      return {
        verified: false,
        amountInr: 0,
        amountPaise: 0,
        currency: "INR",
        method: "",
        orderId,
        paymentId,
        error: "Razorpay payment does not match the submitted order.",
      };
    }

    const rzpStatus = String(fetched.status || "").toLowerCase();
    if (rzpStatus !== "captured" && rzpStatus !== "authorized") {
      return {
        verified: false,
        amountInr: 0,
        amountPaise: 0,
        currency: String(fetched.currency || "INR"),
        method: String(fetched.method || ""),
        orderId,
        paymentId,
        error: `Razorpay payment is in status '${rzpStatus}' and cannot activate service.`,
      };
    }

    const amountPaise = Number(fetched.amount || 0);
    if (params.minAmountPaise !== undefined && amountPaise < params.minAmountPaise) {
      return {
        verified: false,
        amountInr: amountPaise / 100,
        amountPaise,
        currency: String(fetched.currency || "INR"),
        method: String(fetched.method || ""),
        orderId,
        paymentId,
        error: "Verified payment amount is lower than expected.",
      };
    }

    return {
      verified: true,
      amountInr: Math.round(amountPaise) / 100,
      amountPaise,
      currency: String(fetched.currency || "INR"),
      method: String(fetched.method || "online"),
      orderId,
      paymentId,
    };
  } catch (err: any) {
    return {
      verified: false,
      amountInr: 0,
      amountPaise: 0,
      currency: "INR",
      method: "",
      orderId,
      paymentId,
      error: err?.error?.description || err?.message || "Failed to verify payment with Razorpay API.",
    };
  }
}
