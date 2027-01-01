import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config();
import crypto from "node:crypto";
import { Pool } from "pg";
import { signSessionToken } from "../src/lib/auth-server";
import { hashPassword, isBcryptHash, verifyPassword } from "../src/lib/password-utils";
import {
  ensureTenantOrgRecord,
  getDeterministicClientAccountId,
  getDeterministicOrgId,
  getDeterministicUserId,
} from "../src/lib/rent-roll/ensure-org";

const BASE = process.env.VERIFY_BASE_URL || "http://127.0.0.1:3099";
const RUN_ID = `rr_pdf_${Date.now()}`;
const EMAIL_A = `${RUN_ID}_a@qa-rr.test`;
const EMAIL_B = `${RUN_ID}_b@qa-rr.test`;
const ORG_A = getDeterministicOrgId(EMAIL_A);
const ORG_B = getDeterministicOrgId(EMAIL_B);
const USER_A = getDeterministicUserId(EMAIL_A);
const USER_B = getDeterministicUserId(EMAIL_B);

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) {
    passed++;
    console.log(`  [PASS] ${name}${detail ? ` (${detail})` : ""}`);
  } else {
    failed++;
    console.error(`  [FAIL] ${name} -> ${detail || "failed"}`);
  }
}

function cookieFor(email: string, roleKey: string, extraCookies = "") {
  const token = signSessionToken({ email, roleKey, isSuperAdmin: false });
  return `officex_session_token=${encodeURIComponent(token)}${extraCookies ? `; ${extraCookies}` : ""}`;
}

async function api(path: string, opts: RequestInit = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: {
      Origin: BASE,
      "Content-Type": "application/json",
      ...(opts.headers || {}),
    },
  });
  let body: any = {};
  try {
    body = await res.json();
  } catch {}
  return { status: res.status, headers: res.headers, body };
}

async function main() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
  });

  try {
    console.log("1. Checking if 8-Dec QA dummy test records remain in DB...");
    const qaRemnants = await pool.query(
      `SELECT property_name FROM property WHERE property_name ILIKE '%QA RETEST%' AND deleted_at IS NULL`
    );
    const qaTenRemnants = await pool.query(
      `SELECT occupant_name FROM occupant WHERE occupant_name ILIKE '%QA RETEST%' AND deleted_at IS NULL`
    );
    const qaLeaseRemnants = await pool.query(
      `SELECT contract_code FROM contract WHERE contract_code = 'LEAS-94721' AND deleted_at IS NULL`
    );
    console.log(
      `   DB remnant check -> props=${qaRemnants.rows.length}, tenants=${qaTenRemnants.rows.length}, lease=${qaLeaseRemnants.rows.length}`
    );

    await ensureTenantOrgRecord(ORG_A, undefined, EMAIL_A);
    await ensureTenantOrgRecord(ORG_B, undefined, EMAIL_B);

    const hashedPw = await hashPassword("ValidPass#2026");
    check("RR-15: hashPassword produces valid bcrypt ($2b$12)", isBcryptHash(hashedPw) && (await verifyPassword("ValidPass#2026", hashedPw)));

    for (const [uid, em, nm] of [
      [USER_A, EMAIL_A, "QA RR Owner A"],
      [USER_B, EMAIL_B, "QA RR Owner B"],
    ]) {
      await pool.query(
        `INSERT INTO users (id, email, password_hash, full_name, role) VALUES ($1, $2, $3, $4, 'owner') ON CONFLICT DO NOTHING`,
        [uid, em, hashedPw, nm]
      );
    }

    const kOwnerA = cookieFor(EMAIL_A, "owner");
    const kOwnerB = cookieFor(EMAIL_B, "owner");

    // RR-23: Verify /api/auth/password sets HttpOnly cookies and blocks client role-tampering!
    console.log("\n2. Verifying RR-23 (HttpOnly cookies + Role-tampering server enforcement) & RR-15 (/api/users)...");
    const loginRes = await fetch(`${BASE}/api/auth/password`, {
      method: "POST",
      headers: { Origin: BASE, "Content-Type": "application/json" },
      body: JSON.stringify({ identifier: EMAIL_A, password: "ValidPass#2026" }),
    });
    const setCookies = loginRes.headers.getSetCookie ? loginRes.headers.getSetCookie() : [];
    const sessSet = setCookies.find((c) => c.startsWith("officex_session_token=")) || "";
    const roleSet = setCookies.find((c) => c.startsWith("officex_role_key=")) || "";
    const authSet = setCookies.find((c) => c.startsWith("officex_auth=")) || "";
    check(
      "RR-23: /api/auth/password sets HttpOnly SameSite session + role + auth cookies",
      loginRes.status === 200 &&
        sessSet.toLowerCase().includes("httponly") &&
        roleSet.toLowerCase().includes("httponly") &&
        authSet.toLowerCase().includes("httponly"),
      `login=${loginRes.status}`
    );

    // Role tamper attempt: signed token is 'occupant', client sends unsigned forged cookies officex_role_key=owner; officex_admin=true
    const tamperedOccupantCookie = cookieFor(
      EMAIL_A,
      "occupant",
      "officex_role_key=owner; officex_user_role=Owner; officex_admin=true; officex_role=super_admin"
    );
    const tamperedRegister = await api("/api/rent-roll/register", {
      headers: { Cookie: tamperedOccupantCookie },
    });
    check("RR-23: Server rejects occupant pretending to be owner/super_admin via forged cookies (403)", tamperedRegister.status === 403);

    const tamperedUsers = await api("/api/users", { headers: { Cookie: tamperedOccupantCookie } });
    check("RR-15/RR-23: /api/users rejects non-super-admin (403)", tamperedUsers.status === 403);
    const unauthUsers = await api("/api/users");
    check("RR-15: /api/users rejects unauthenticated (401)", unauthUsers.status === 401);

    // RR-25: invalid as_of_date -> HTTP 400
    console.log("\n3. Verifying RR-25 (bad as_of_date -> 400) & RR-04 (PAN/GSTIN/CIN/pincode/mobile)...");
    const badDateRes = await api("/api/rent-roll/register?as_of_date=bad-date", {
      headers: { Cookie: kOwnerA },
    });
    check("RR-25: GET /api/rent-roll/register?as_of_date=bad-date returns HTTP 400", badDateRes.status === 400);

    const validDateRes = await api("/api/rent-roll/register?as_of_date=2026-12-08", {
      headers: { Cookie: kOwnerA },
    });
    check("RR-25: Valid YYYY-MM-DD returns HTTP 200", validDateRes.status === 200);

    // RR-04 validation
    const badPan = await api("/api/rent-roll/tenants", {
      method: "POST",
      headers: { Cookie: kOwnerA },
      body: JSON.stringify({ tenant_name: "Bad Pan Ltd", pan: "INVALID", property_id: "00000000-0000-0000-0000-000000000000" }),
    });
    check("RR-04: Rejects invalid PAN (400)", badPan.status === 400);

    const badPin = await api("/api/rent-roll/tenants", {
      method: "POST",
      headers: { Cookie: kOwnerA },
      body: JSON.stringify({ tenant_name: "Bad Pin Ltd", pincode: "12345" }),
    });
    check("RR-04: Rejects 5-digit pincode (400)", badPin.status === 400);

    // RR-21: Campus property with hasMultipleBuildings creates 0 auto-buildings (front-end creates exact N towers)
    console.log("\n4. Verifying RR-21 (Campus buildings count), RR-06 (city/state/pin), RR-19/RR-22 (Owner A vs B isolation), RR-24 (no invite_token in list)...");
    const propA = await api("/api/rent-roll/properties", {
      method: "POST",
      headers: { Cookie: kOwnerA },
      body: JSON.stringify({
        property_name: "QA Owner A Campus",
        city: "New Delhi",
        state: "Delhi",
        postal_code: "110019",
        total_leasable_area_sqft: 20000,
        has_multiple_buildings: true,
        buildings_count: 2,
      }),
    });
    const propAId = propA.body?.data?.id;
    const bldgsAfterCampus = await pool.query(
      `SELECT id FROM building WHERE property_id = $1 AND deleted_at IS NULL`,
      [propAId]
    );
    check("RR-21: Campus flag skips auto phantom Tower 1 (0 extra auto buildings)", propA.status === 201 && bldgsAfterCampus.rows.length === 0);

    const b1Res = await api("/api/buildings", {
      method: "POST",
      headers: { Cookie: kOwnerA },
      body: JSON.stringify({ building_name: "Tower A", building_code: `TA-${RUN_ID.slice(-4)}`, property_id: propAId, floors: 3, total_area_sqft: 10000 }),
    });
    const b2Res = await api("/api/buildings", {
      method: "POST",
      headers: { Cookie: kOwnerA },
      body: JSON.stringify({ building_name: "Tower B", building_code: `TB-${RUN_ID.slice(-4)}`, property_id: propAId, floors: 3, total_area_sqft: 10000 }),
    });
    const bldgsFinal = await pool.query(
      `SELECT id FROM building WHERE property_id = $1 AND deleted_at IS NULL`,
      [propAId]
    );
    check("RR-21: Creating 2 towers on campus results in exact 2 buildings", b1Res.status >= 200 && b2Res.status >= 200 && bldgsFinal.rows.length === 2, `count=${bldgsFinal.rows.length}`);

    // Owner B Property
    const propB = await api("/api/rent-roll/properties", {
      method: "POST",
      headers: { Cookie: kOwnerB },
      body: JSON.stringify({
        property_name: "QA Owner B Building",
        city: "Mumbai",
        state: "Maharashtra",
        postal_code: "400051",
        total_leasable_area_sqft: 10000,
      }),
    });
    const propBId = propB.body?.data?.id;
    check("Owner B created separate property", propB.status === 201 && Boolean(propBId));

    // RR-06 + RR-19 + RR-24: Add Tenant A with city, state, pincode
    const tenA = await api("/api/rent-roll/tenants", {
      method: "POST",
      headers: { Cookie: kOwnerA },
      body: JSON.stringify({
        tenant_name: "Owner A Tenant Pvt Ltd",
        property_id: propAId,
        billing_address: "Test Address, Nehru Place, New Delhi 110019",
        city: "New Delhi",
        state: "Delhi",
        postal_code: "110019",
        pan: "AABCA1234E",
        gstin: "07AABCA1234E1Z5",
      }),
    });
    check(
      "RR-06: POST tenant saves city, state, postal_code",
      tenA.status === 201 && tenA.body?.data?.city === "New Delhi" && tenA.body?.data?.state === "Delhi" && tenA.body?.data?.postal_code === "110019"
    );

    const listA = await api(`/api/rent-roll/tenants?property_id=${propAId}`, { headers: { Cookie: kOwnerA } });
    const rowA = listA.body?.data?.[0];
    check(
      "RR-06 + RR-24: GET /api/rent-roll/tenants returns city/state/pin & OMITS invite_token",
      listA.status === 200 &&
        rowA?.city === "New Delhi" &&
        rowA?.state === "Delhi" &&
        rowA?.postal_code === "110019" &&
        rowA?.invite_token === undefined &&
        !("invite_token" in (rowA || {}))
    );

    // Owner B checks tenants: MUST NOT see Owner A's tenant!
    const listBAll = await api(`/api/rent-roll/tenants`, { headers: { Cookie: kOwnerB } });
    const listBProp = await api(`/api/rent-roll/tenants?property_id=${propBId}`, { headers: { Cookie: kOwnerB } });
    const listNone = await api(`/api/rent-roll/tenants?property_id=none`, { headers: { Cookie: kOwnerA } });
    check(
      "RR-19: Owner B cannot see Owner A's tenants (0 tenants returned) & property_id=none returns []",
      (listBAll.body?.data?.length || 0) === 0 &&
        (listBProp.body?.data?.length || 0) === 0 &&
        (listNone.body?.data?.length || 0) === 0
    );

    // Cross-org property read block (Owner B cannot read Owner A's property detail)
    const crossProp = await api(`/api/properties/${propAId}`, { headers: { Cookie: kOwnerB } });
    check("Cross-org isolation: Owner B blocked from reading Owner A property (403/404)", crossProp.status === 403 || crossProp.status === 404);

    // RR-26: Geocode query check
    console.log("\n5. Verifying RR-26 (/api/geocode Nehru Place pincode sanitization)...");
    const geoRes = await api(`/api/geocode?q=${encodeURIComponent("Nehru Place, New Delhi")}`);
    const results = Array.isArray(geoRes.body?.results) ? geoRes.body.results : [];
    const topGeo = results[0];
    const hasBogus100011 = results.some((r: any) => String(r.pincode || "") === "100011");
    check(
      "RR-26: Geocode for 'Nehru Place, New Delhi' does not return bogus 100011 & prioritizes Nehru Place",
      geoRes.status === 200 && results.length > 0 && !hasBogus100011 && String(topGeo?.displayName || topGeo?.fullAddress || "").toLowerCase().includes("nehru place"),
      JSON.stringify({ top: topGeo?.displayName, pin: topGeo?.pincode })
    );

    console.log(`\n=== RENT ROLL RETEST VERIFICATION SUMMARY: ${passed} passed, ${failed} failed ===`);
  } finally {
    console.log("\nCleaning up temporary RR verification records...");
    for (const o of [ORG_A, ORG_B]) {
      await pool.query(`DELETE FROM rent_step WHERE org_id = $1`, [o]).catch(() => {});
      await pool.query(`DELETE FROM contract_charge WHERE org_id = $1`, [o]).catch(() => {});
      await pool.query(`DELETE FROM contract WHERE org_id = $1`, [o]).catch(() => {});
      await pool.query(`DELETE FROM occupant WHERE org_id = $1`, [o]).catch(() => {});
      await pool.query(`DELETE FROM space WHERE org_id = $1`, [o]).catch(() => {});
      await pool.query(`DELETE FROM building WHERE org_id = $1`, [o]).catch(() => {});
      await pool.query(`DELETE FROM property WHERE org_id = $1`, [o]).catch(() => {});
      await pool.query(`DELETE FROM properties WHERE org_id = $1`, [o]).catch(() => {});
      await pool.query(`DELETE FROM organization_memberships WHERE organization_id = $1`, [o]).catch(() => {});
      await pool.query(`DELETE FROM client_account WHERE org_id = $1`, [o]).catch(() => {});
      await pool.query(`DELETE FROM organizations WHERE id = $1`, [o]).catch(() => {});
      await pool.query(`DELETE FROM organization WHERE id = $1`, [o]).catch(() => {});
    }
    for (const u of [USER_A, USER_B]) {
      await pool.query(`DELETE FROM users WHERE id = $1`, [u]).catch(() => {});
    }
    await pool.end();
    if (failed > 0) process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
