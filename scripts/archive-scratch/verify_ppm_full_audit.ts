import crypto from "node:crypto";
import { Pool } from "pg";
import { signSessionToken } from "../src/lib/auth-server";
import {
  ensureTenantOrgRecord,
  getDeterministicClientAccountId,
  getDeterministicOrgId,
  getDeterministicUserId,
} from "../src/lib/rent-roll/ensure-org";

const BASE = process.env.VERIFY_BASE_URL || "http://127.0.0.1:3099";
const RUN_ID = `pqa_${Date.now()}`;
const EMAIL_OWNER_A = `${RUN_ID}_ownera@qa-ppm.test`;
const EMAIL_OWNER_B = `${RUN_ID}_ownerb@qa-ppm.test`;
const EMAIL_VIS_ONLY = `${RUN_ID}_visonly@qa-ppm.test`;
const EMAIL_MEM_FM = `${RUN_ID}_memfm@qa-ppm.test`;
const EMAIL_UNSUB = `${RUN_ID}_unsub@qa-ppm.test`;

const ORG_A = getDeterministicOrgId(EMAIL_OWNER_A);
const ORG_B = getDeterministicOrgId(EMAIL_OWNER_B);
const ORG_VIS = getDeterministicOrgId(EMAIL_VIS_ONLY);
const ORG_UNSUB = getDeterministicOrgId(EMAIL_UNSUB);

const USER_A = getDeterministicUserId(EMAIL_OWNER_A);
const USER_B = getDeterministicUserId(EMAIL_OWNER_B);
const USER_VIS = getDeterministicUserId(EMAIL_VIS_ONLY);
const USER_FM = getDeterministicUserId(EMAIL_MEM_FM);

const PROP_A_1 = crypto.randomUUID();
const PROP_B_1 = crypto.randomUUID();

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail?: string) {
  if (ok) {
    passed++;
    console.log(`  [PASS] ${name}${detail ? ` (${detail})` : ""}`);
  } else {
    failed++;
    console.error(`  [FAIL] ${name} -> ${detail || "assertion failed"}`);
  }
}

function cookieFor(email: string, roleKey: string, orgId?: string) {
  const token = signSessionToken({ email, roleKey, isSuperAdmin: false });
  const parts = [`officex_session_token=${encodeURIComponent(token)}`];
  if (orgId) parts.push(`officex_org_id=${encodeURIComponent(orgId)}`);
  return parts.join("; ");
}

async function api(
  path: string,
  opts: {
    method?: string;
    cookie?: string;
    body?: any;
    headers?: Record<string, string>;
    origin?: string | null;
  } = {}
) {
  const headers: Record<string, string> = { ...(opts.headers || {}) };
  if (opts.cookie) headers["cookie"] = opts.cookie;
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  if (opts.origin !== null && ["POST", "PATCH", "DELETE"].includes(opts.method || "")) {
    headers["origin"] = opts.origin || BASE;
  }
  const res = await fetch(`${BASE}${path}`, {
    method: opts.method || "GET",
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

async function waitForServer() {
  for (let i = 0; i < 30; i++) {
    try {
      const r = await fetch(`${BASE}/api/pricing`);
      if (r.status === 200) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error("Server at 127.0.0.1:3000 did not start");
}

async function main() {
  await waitForServer();
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const cA = getDeterministicClientAccountId(EMAIL_OWNER_A);
  const cB = getDeterministicClientAccountId(EMAIL_OWNER_B);
  const testCouponCode = `PPMTEST100_${RUN_ID.slice(-5)}`.toUpperCase();

  try {
    console.log("1. Seeding isolated PPM test orgs, properties, Visitor-only org & test voucher...");
    await ensureTenantOrgRecord(ORG_A, cA, EMAIL_OWNER_A);
    await ensureTenantOrgRecord(ORG_B, cB, EMAIL_OWNER_B);
    await ensureTenantOrgRecord(ORG_VIS, getDeterministicClientAccountId(EMAIL_VIS_ONLY), EMAIL_VIS_ONLY);
    await ensureTenantOrgRecord(ORG_UNSUB, getDeterministicClientAccountId(EMAIL_UNSUB), EMAIL_UNSUB);

    await pool.query(
      `INSERT INTO users (id, email, password_hash, full_name, role)
       VALUES ($1, $2, '$2b$10$qaDummyHashPlaceholder00000000000000000000000000000', 'PPM Owner A', 'owner'),
              ($3, $4, '$2b$10$qaDummyHashPlaceholder00000000000000000000000000000', 'PPM Owner B', 'owner'),
              ($5, $6, '$2b$10$qaDummyHashPlaceholder00000000000000000000000000000', 'Visitor Only User', 'owner'),
              ($7, $8, '$2b$10$qaDummyHashPlaceholder00000000000000000000000000000', 'FM Member QA', 'facility_manager')
       ON CONFLICT (id) DO NOTHING`,
      [USER_A, EMAIL_OWNER_A, USER_B, EMAIL_OWNER_B, USER_VIS, EMAIL_VIS_ONLY, USER_FM, EMAIL_MEM_FM]
    );

    await pool.query(
      `INSERT INTO organization_memberships (organization_id, user_id, role, status)
       VALUES ($1, $2, 'facility_manager', 'active') ON CONFLICT DO NOTHING`,
      [ORG_A, USER_FM]
    );

    // Give ORG_B an active PPM plan, ORG_VIS only a Visitor plan (must NOT unlock PPM!), ORG_A starts unsubscribed so we test Razorpay/Coupon activation!
    await pool.query(
      `INSERT INTO vc_subscriptions (org_id, org_name, plan_name, status, amount, ends_at, razorpay_payment_id)
       VALUES ($1, $2, '52-Week PPM & Asset QR (1 Building)', 'active', 6999, NOW() + interval '30 days', $5),
              ($3, $4, 'Visitor Flow & Speed-Gates (1 Building)', 'active', 1499, NOW() + interval '30 days', $6)`,
      [ORG_B, `${RUN_ID} Org B`, ORG_VIS, `${RUN_ID} Vis Only`, `pay_replay_${RUN_ID}`, `pay_vis_${RUN_ID}`]
    );

    await pool.query(
      `INSERT INTO property (id, org_id, client_account_id, property_code, property_name, property_type, city, address, total_leasable_area_sqft)
       VALUES ($1, $2, $5, $3, 'Apex Corporate Tower A', 'office', 'Mumbai', 'BKC', 50000),
              ($4, $6, $7, $8, 'Beta Confidential Tower B', 'office', 'Pune', 'Hinjewadi', 40000)`,
      [PROP_A_1, ORG_A, `PA-${RUN_ID.slice(-4)}`, PROP_B_1, cA, ORG_B, cB, `PB-${RUN_ID.slice(-4)}`]
    );

    // Seed temporary 100% admin discount voucher strictly restricted to EMAIL_OWNER_A
    const kvRes = await pool.query(`SELECT data FROM system_kv_store WHERE key = 'officex_discounts' LIMIT 1`);
    const existingDiscounts = Array.isArray(kvRes.rows?.[0]?.data) ? kvRes.rows[0].data : [];
    const qaDiscount = {
      id: `qa-${RUN_ID}`,
      code: testCouponCode,
      discountPct: 100,
      type: "user_specific",
      targetUserEmail: EMAIL_OWNER_A,
      applicablePlans: ["ppm"],
      usedCount: 0,
      isActive: true,
      createdAt: new Date().toISOString(),
    };
    await pool.query(
      `INSERT INTO system_kv_store (key, data, updated_at) VALUES ('officex_discounts', $1::jsonb, NOW())
       ON CONFLICT (key) DO UPDATE SET data = $1::jsonb, updated_at = NOW()`,
      [JSON.stringify([qaDiscount, ...existingDiscounts])]
    );

    const kOwnerA = cookieFor(EMAIL_OWNER_A, "owner", ORG_A);
    const kAudA = cookieFor(EMAIL_OWNER_A, "auditor", ORG_A);
    const kOccA = cookieFor(EMAIL_OWNER_A, "occupant", ORG_A);
    const kFmA = cookieFor(EMAIL_MEM_FM, "facility_manager", ORG_A);
    const kOwnerB = cookieFor(EMAIL_OWNER_B, "owner", ORG_B);
    const kVisOnly = cookieFor(EMAIL_VIS_ONLY, "owner", ORG_VIS);
    const kUnsub = cookieFor(EMAIL_UNSUB, "owner", ORG_UNSUB);

    console.log("\n2. Authentication (401), Subscription Gate (402) & CSRF Audit...");
    for (const [m, p] of [
      ["GET", "/api/ops/ppm"],
      ["PATCH", "/api/ops/ppm"],
      ["GET", "/api/ops/assets"],
      ["POST", "/api/ops/assets"],
      ["GET", "/api/ops/core-context"],
      ["GET", "/api/ops/overview"],
      ["GET", "/api/compliance/ppm"],
      ["POST", "/api/ops/ppm/coupon/validate"],
      ["POST", "/api/ops/ppm/razorpay/create-order"],
      ["POST", "/api/ops/ppm/razorpay/verify"],
      ["POST", "/api/pricing/subscribe"],
    ]) {
      const r = await api(p, { method: m, body: m !== "GET" ? {} : undefined });
      check(`401 Unauthenticated ${m} ${p}`, r.status === 401, `got ${r.status}`);
    }

    for (const p of ["/api/ops/ppm", "/api/ops/assets", "/api/ops/core-context", "/api/compliance/ppm"]) {
      const r1 = await api(p, { cookie: kUnsub });
      const r2 = await api(p, { cookie: kVisOnly });
      check(`402 Unsubscribed ${p}`, r1.status === 402, `got ${r1.status}`);
      check(`402 Visitor-only sub CANNOT unlock PPM ${p}`, r2.status === 402, `got ${r2.status}`);
    }

    const csrfCrossOrigin = await api("/api/ops/assets", {
      method: "POST",
      cookie: kOwnerB,
      origin: "https://evil.example",
      body: { name: "Evil", propertyId: PROP_B_1 },
    });
    const csrfFetchSite = await api("/api/ops/ppm/razorpay/create-order", {
      method: "POST",
      cookie: kOwnerA,
      headers: { "sec-fetch-site": "cross-site" },
      body: { propertyCount: 1 },
    });
    check("CSRF blocks cross-site Origin (403)", csrfCrossOrigin.status === 403);
    check("CSRF blocks Sec-Fetch-Site: cross-site (403)", csrfFetchSite.status === 403);

    console.log("\n3. Razorpay Gateway Pricing, Fraud Prevention & Coupon Activation Flow...");
    // User B tries to redeem User A's user-specific coupon -> 400
    const couponSpoof = await api("/api/ops/ppm/coupon/validate", {
      method: "POST",
      cookie: kOwnerB,
      body: { code: testCouponCode, propertyCount: 1 },
    });
    check("User-specific coupon blocked for wrong user (400)", couponSpoof.status === 400, `got ${couponSpoof.status}`);

    // Tampered Razorpay signature rejected on BOTH /api/ops/ppm/razorpay/verify & /api/pricing/subscribe
    const badSigPpm = await api("/api/ops/ppm/razorpay/verify", {
      method: "POST",
      cookie: kOwnerA,
      body: {
        razorpay_order_id: "order_fake_123",
        razorpay_payment_id: "pay_fake_123",
        razorpay_signature: "deadbeefsignature",
        propertyCount: 1,
      },
    });
    const badSigGen = await api("/api/pricing/subscribe", {
      method: "POST",
      cookie: kOwnerA,
      body: {
        productCode: "PPM",
        razorpay_order_id: "order_fake_123",
        razorpay_payment_id: "pay_fake_123",
        razorpay_signature: "deadbeefsignature",
      },
    });
    const noPayGen = await api("/api/pricing/subscribe", {
      method: "POST",
      cookie: kOwnerA,
      body: { productCode: "PPM", planName: "52-Week PPM" },
    });
    check("Forged Razorpay signature rejected on /api/ops/ppm/razorpay/verify (400)", badSigPpm.status === 400);
    check("Forged Razorpay signature rejected on /api/pricing/subscribe (400)", badSigGen.status === 400);
    check("Unpaid /api/pricing/subscribe without coupon rejected (402)", noPayGen.status === 402);

    // Real Razorpay order creation test (only checks server ignores client amount tampering & creates valid INR order if credentials exist)
    const rzpOrderTry = await api("/api/ops/ppm/razorpay/create-order", {
      method: "POST",
      cookie: kOwnerA,
      body: { propertyCount: 2, billingCycle: "annual", amount: 100 }, // attempt ₹1 tamper!
    });
    if (rzpOrderTry.status === 200 && rzpOrderTry.json?.orderId) {
      const expectedPaise = Math.round(6999 * 0.85) * 2 * 12 * 100;
      check("Real Razorpay order ignores client ₹1 tamper & sets authoritative amount", rzpOrderTry.json.amount >= expectedPaise && rzpOrderTry.json.currency === "INR", `amountPaise=${rzpOrderTry.json.amount}`);
    } else {
      console.log(`  [INFO] Real Razorpay create-order returned ${rzpOrderTry.status}: ${rzpOrderTry.json?.message}`);
    }

    // Validate & activate Owner A via authorized coupon -> unlocks PPM cleanly!
    const couponOk = await api("/api/ops/ppm/coupon/validate", {
      method: "POST",
      cookie: kOwnerA,
      body: { code: testCouponCode, propertyCount: 1, billingCycle: "monthly" },
    });
    check("Validates authorized 100% coupon cleanly (200)", couponOk.status === 200 && couponOk.json?.finalPrice === 0);

    const activateOrder = await api("/api/ops/ppm/razorpay/create-order", {
      method: "POST",
      cookie: kOwnerA,
      body: { propertyCount: 1, billingCycle: "monthly", couponCode: testCouponCode, orgName: `${RUN_ID} Org A` },
    });
    check("100% voucher activates 1-building PPM plan (200 freeAccess=true)", activateOrder.status === 200 && activateOrder.json?.freeAccess === true);

    const subStatusA = await api("/api/ops/ppm/subscription/status", { cookie: kOwnerA });
    check("Subscription status confirms active PPM (1 licensed building)", subStatusA.status === 200 && subStatusA.json?.subscribed === true && subStatusA.json?.licensedBuildings === 1);

    console.log("\n4. RBAC, Building Quota & Cross-Org Isolation Audit...");
    const audPost = await api("/api/ops/assets", { method: "POST", cookie: kAudA, body: { name: "Aud Asset", propertyId: PROP_A_1 } });
    const occGet = await api("/api/ops/ppm", { cookie: kOccA });
    check("RBAC: Auditor blocked from registering asset (403)", audPost.status === 403);
    check("RBAC: Occupant blocked from PPM calendar (403)", occGet.status === 403);

    // Invited FM team member in ORG_A accesses ORG_A cleanly, cannot spoof ORG_B!
    const fmCtx = await api(`/api/ops/core-context?orgId=${ORG_A}`, { cookie: kFmA });
    const fmSpoofB = await api(`/api/ops/core-context?orgId=${ORG_B}`, { cookie: kFmA });
    check("Invited FM member accesses Org A Core context", fmCtx.status === 200 && (fmCtx.json?.data?.properties || []).some((p: any) => p.id === PROP_A_1));
    check("Invited FM member CANNOT access Org B via ?orgId=ORG_B", !(fmSpoofB.json?.data?.properties || []).some((p: any) => p.id === PROP_B_1));

    // Building Quota Enforcement (licensedBuildings=1, already has PROP_A_1)
    const addExtraBldg = await api("/api/ops/core-context", {
      method: "POST",
      cookie: kOwnerA,
      body: { propertyName: "Exceed Quota Tower 2" },
    });
    check("Building slot quota blocks adding 2nd building on 1-building plan (403 PPM_BUILDING_LIMIT_REACHED)", addExtraBldg.status === 403 && addExtraBldg.json?.code === "PPM_BUILDING_LIMIT_REACHED");

    // Cross-org asset registration into Org B's property blocked
    const idorPropAsset = await api("/api/ops/assets", {
      method: "POST",
      cookie: kOwnerA,
      body: { name: "Spoof Asset", propertyId: PROP_B_1 },
    });
    check("Cross-org asset registration into Org B property rejected (404)", idorPropAsset.status === 404);

    console.log("\n5. End-to-End 52-Week Asset -> Schedule -> Execution -> Overview Flow...");
    const regAsset = await api("/api/ops/assets", {
      method: "POST",
      cookie: kOwnerA,
      body: {
        propertyId: PROP_A_1,
        name: "Central Chiller #1 QA",
        category: "HVAC",
        frequency: "monthly",
        startWeek: 1,
        vendorName: "Carrier India",
        technicianName: "Suresh Nair",
        amcExpiry: "2027-12-31",
        warrantyExpiry: "2027-12-31",
      },
    });
    check("Register HVAC Monthly Asset auto-generates 12 weekly slots (200)", regAsset.status === 200 && regAsset.json?.scheduledWeeksCount === 12 && String(regAsset.json?.data?.qrToken || "").startsWith("OXPPM-"), `qr=${regAsset.json?.data?.qrToken}`);
    const assetId = regAsset.json?.data?.id;

    // Org B IDOR attempts on Org A's assetId
    const idorPatchAsset = await api("/api/ops/assets", { method: "PATCH", cookie: kOwnerB, body: { id: assetId, name: "Hacked" } });
    const idorDelAsset = await api(`/api/ops/assets?id=${encodeURIComponent(assetId)}`, { method: "DELETE", cookie: kOwnerB });
    const idorPatchPpm = await api("/api/ops/ppm", { method: "PATCH", cookie: kOwnerB, body: { assetId, week: "W01", status: "done" } });
    check("Cross-org IDOR PATCH /api/ops/assets blocked (404)", idorPatchAsset.status === 404);
    check("Cross-org IDOR DELETE /api/ops/assets blocked (404)", idorDelAsset.status === 404);
    check("Cross-org IDOR PATCH /api/ops/ppm blocked (404)", idorPatchPpm.status === 404);

    // Fetch live 52-week PPM & execute W01
    const ppmBefore = await api("/api/ops/ppm", { cookie: kOwnerA });
    const statsBefore = ppmBefore.json?.stats;
    check("GET /api/ops/ppm returns live schedule (totalTasks=12, dueToDate >= 1)", ppmBefore.status === 200 && statsBefore?.totalTasks === 12 && statsBefore?.dueToDateTasks >= 1, JSON.stringify(statsBefore));

    const w01Update = await api("/api/ops/ppm", {
      method: "PATCH",
      cookie: kFmA,
      body: {
        assetId,
        week: "W01",
        status: "done",
        remarks: "Condenser cleaned, pressures 118/265 psi normal",
        workOrderRef: "WO-QA-001",
        checklistResponses: [{ item: "Inspect condenser & evaporator coil cleanliness", checked: true }],
      },
    });
    check("FM executes W01 checklist & marks DONE (200)", w01Update.status === 200 && w01Update.json?.task?.status === "done");

    const ppmAfter = await api("/api/ops/ppm", { cookie: kOwnerA });
    const statsAfter = ppmAfter.json?.stats;
    check("Done task increments doneTasks=1 & updates adherence", statsAfter?.doneTasks === 1 && statsAfter?.onSchedulePct >= (statsBefore?.onSchedulePct ?? 0), JSON.stringify(statsAfter));

    // Verify /api/ops/overview reflects exact real DB numbers (zero dummy mismatch)
    const ov = await api("/api/ops/overview", { cookie: kOwnerA });
    check("GET /api/ops/overview returns real live DB telemetry (assets=1, done=1)", ov.status === 200 && ov.json?.data?.totalAssetsCount === 1 && ov.json?.data?.ppmStats?.doneTasks === 1);

    console.log(`\n=== PPM FULL AUDIT SUMMARY: ${passed} passed, ${failed} failed ===`);
  } finally {
    console.log("\n6. Cleaning up all temporary PPM test records & test voucher...");
    try {
      const kvRes2 = await pool.query(`SELECT data FROM system_kv_store WHERE key = 'officex_discounts' LIMIT 1`);
      if (Array.isArray(kvRes2.rows?.[0]?.data)) {
        const restored = kvRes2.rows[0].data.filter((d: any) => d.code !== testCouponCode);
        await pool.query(`UPDATE system_kv_store SET data = $1::jsonb, updated_at = NOW() WHERE key = 'officex_discounts'`, [JSON.stringify(restored)]);
      }
      await pool.query(`DELETE FROM alert_notifications WHERE org_id IN ($1, $2, $3, $4)`, [ORG_A, ORG_B, ORG_VIS, ORG_UNSUB]).catch(() => {});
      await pool.query(`DELETE FROM ppm_schedules WHERE org_id IN ($1, $2, $3, $4)`, [ORG_A, ORG_B, ORG_VIS, ORG_UNSUB]).catch(() => {});
      await pool.query(`DELETE FROM ppm_assets WHERE org_id IN ($1, $2, $3, $4)`, [ORG_A, ORG_B, ORG_VIS, ORG_UNSUB]).catch(() => {});
      await pool.query(`DELETE FROM entitlements WHERE org_id IN ($1, $2, $3, $4)`, [ORG_A, ORG_B, ORG_VIS, ORG_UNSUB]).catch(() => {});
      await pool.query(`DELETE FROM vc_subscriptions WHERE org_id IN ($1, $2, $3, $4)`, [ORG_A, ORG_B, ORG_VIS, ORG_UNSUB]).catch(() => {});
      await pool.query(`DELETE FROM vc_settings WHERE org_id IN ($1, $2, $3, $4)`, [ORG_A, ORG_B, ORG_VIS, ORG_UNSUB]).catch(() => {});
      await pool.query(`DELETE FROM property WHERE org_id IN ($1, $2, $3, $4)`, [ORG_A, ORG_B, ORG_VIS, ORG_UNSUB]).catch(() => {});
      await pool.query(`DELETE FROM organization_memberships WHERE organization_id IN ($1, $2, $3, $4)`, [ORG_A, ORG_B, ORG_VIS, ORG_UNSUB]).catch(() => {});
      await pool.query(`DELETE FROM client_account WHERE org_id IN ($1, $2, $3, $4)`, [ORG_A, ORG_B, ORG_VIS, ORG_UNSUB]).catch(() => {});
      await pool.query(`DELETE FROM organizations WHERE id IN ($1, $2, $3, $4)`, [ORG_A, ORG_B, ORG_VIS, ORG_UNSUB]).catch(() => {});
      await pool.query(`DELETE FROM organization WHERE id IN ($1, $2, $3, $4)`, [ORG_A, ORG_B, ORG_VIS, ORG_UNSUB]).catch(() => {});
      await pool.query(`DELETE FROM users WHERE id IN ($1, $2, $3, $4)`, [USER_A, USER_B, USER_VIS, USER_FM]).catch(() => {});
      await pool.query(`DELETE FROM audit_logs WHERE action LIKE $1 OR action LIKE $2`, [`%${ORG_A}%`, `%${ORG_B}%`]).catch(() => {});
      console.log("Cleanup complete.");
    } catch (e) {
      console.error("Cleanup warning:", e);
    }
    await pool.end();
  }
  if (failed > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
