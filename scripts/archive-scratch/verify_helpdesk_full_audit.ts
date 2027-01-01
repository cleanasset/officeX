import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config();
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
const RUN_ID = `hqa_${Date.now()}`;
const EMAIL_OWNER_A = `${RUN_ID}_ownera@qa-hd.test`;
const EMAIL_OWNER_B = `${RUN_ID}_ownerb@qa-hd.test`;
const EMAIL_PPM_ONLY = `${RUN_ID}_ppmonly@qa-hd.test`;
const EMAIL_MEM_FM = `${RUN_ID}_memfm@qa-hd.test`;
const EMAIL_TENANT = `${RUN_ID}_tenant@qa-hd.test`;
const EMAIL_UNSUB = `${RUN_ID}_unsub@qa-hd.test`;

const ORG_A = getDeterministicOrgId(EMAIL_OWNER_A);
const ORG_B = getDeterministicOrgId(EMAIL_OWNER_B);
const ORG_PPM = getDeterministicOrgId(EMAIL_PPM_ONLY);
const ORG_UNSUB = getDeterministicOrgId(EMAIL_UNSUB);

const USER_A = getDeterministicUserId(EMAIL_OWNER_A);
const USER_B = getDeterministicUserId(EMAIL_OWNER_B);
const USER_PPM = getDeterministicUserId(EMAIL_PPM_ONLY);
const USER_FM = getDeterministicUserId(EMAIL_MEM_FM);
const USER_TEN = getDeterministicUserId(EMAIL_TENANT);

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
  return { status: res.status, body };
}

async function main() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
  });
  const couponCode = `HDTEST100_${Date.now().toString().slice(-6)}`;

  try {
    console.log("1. Seeding isolated Helpdesk test orgs, properties, PPM-only org & test voucher...");
    await ensureTenantOrgRecord(ORG_A, undefined, EMAIL_OWNER_A);
    await ensureTenantOrgRecord(ORG_B, undefined, EMAIL_OWNER_B);
    await ensureTenantOrgRecord(ORG_PPM, undefined, EMAIL_PPM_ONLY);
    await ensureTenantOrgRecord(ORG_UNSUB, undefined, EMAIL_UNSUB);

    for (const [id, email, name] of [
      [USER_A, EMAIL_OWNER_A, "QA Owner A"],
      [USER_B, EMAIL_OWNER_B, "QA Owner B"],
      [USER_PPM, EMAIL_PPM_ONLY, "QA PPM Only"],
      [USER_FM, EMAIL_MEM_FM, "QA Staff FM"],
      [USER_TEN, EMAIL_TENANT, "QA Occupant Tenant"],
    ]) {
      await pool.query(
        `INSERT INTO users (id, email, password_hash, full_name) VALUES ($1, $2, 'qa_test_hash_only', $3) ON CONFLICT DO NOTHING`,
        [id, email, name]
      );
    }

    await pool.query(
      `INSERT INTO organization_memberships (organization_id, user_id, role, status)
       VALUES ($1, $2, 'facility_manager', 'active'), ($1, $3, 'tenant', 'active')
       ON CONFLICT DO NOTHING`,
      [ORG_A, USER_FM, USER_TEN]
    );

    // Properties
    for (const [propId, orgId, email, name] of [
      [PROP_A_1, ORG_A, EMAIL_OWNER_A, "Helios Business Park"],
      [PROP_B_1, ORG_B, EMAIL_OWNER_B, "Titan Corp Tower"],
    ]) {
      await pool.query(
        `INSERT INTO property (id, org_id, client_account_id, property_code, property_name, property_type, city, total_leasable_area_sqft)
         VALUES ($1, $2, $3, $4, $5, 'office', 'Bengaluru', '12000.00') ON CONFLICT DO NOTHING`,
        [propId, orgId, getDeterministicClientAccountId(email), `CODE-${propId.slice(0, 6)}`, name]
      );
    }

    // Active PPM-only & Helpdesk-subscribed Org B
    await pool.query(
      `INSERT INTO vc_subscriptions (org_id, org_name, plan_name, billing_cycle, amount, currency, status, starts_at, ends_at)
       VALUES
         ($1, 'PPM Only Org', '52-Week PPM & Asset QR (1 Building)', 'monthly', '6999.00', 'INR', 'active', NOW(), NOW() + interval '30 days'),
         ($2, 'Owner B Helpdesk', 'Tenant Helpdesk & Rooms (1 Building)', 'monthly', '3499.00', 'INR', 'active', NOW(), NOW() + interval '30 days')`,
      [ORG_PPM, ORG_B]
    );

    // Seed temporary 100% admin discount voucher strictly restricted to EMAIL_OWNER_A
    const kvRes = await pool.query(`SELECT data FROM system_kv_store WHERE key = 'officex_discounts' LIMIT 1`);
    const existingDiscounts = Array.isArray(kvRes.rows?.[0]?.data) ? kvRes.rows[0].data : [];
    const qaDiscount = {
      id: `qa-${RUN_ID}`,
      code: couponCode,
      discountPct: 100,
      type: "user_specific",
      targetUserEmail: EMAIL_OWNER_A,
      applicablePlans: ["helpdesk"],
      usedCount: 0,
      isActive: true,
      createdAt: new Date().toISOString(),
    };
    await pool.query(
      `INSERT INTO system_kv_store (key, data, updated_at) VALUES ('officex_discounts', $1::jsonb, NOW())
       ON CONFLICT (key) DO UPDATE SET data = $1::jsonb, updated_at = NOW()`,
      [JSON.stringify([qaDiscount, ...existingDiscounts])]
    );

    const ownerACookie = cookieFor(EMAIL_OWNER_A, "owner", ORG_A);
    const ownerBCookie = cookieFor(EMAIL_OWNER_B, "owner", ORG_B);
    const ppmOnlyCookie = cookieFor(EMAIL_PPM_ONLY, "owner", ORG_PPM);
    const unsubCookie = cookieFor(EMAIL_UNSUB, "owner", ORG_UNSUB);
    const auditorACookie = cookieFor(EMAIL_OWNER_A, "auditor", ORG_A);
    const fmMemberCookie = cookieFor(EMAIL_MEM_FM, "facility_manager");
    const tenantCookie = cookieFor(EMAIL_TENANT, "tenant", ORG_A);

    console.log("\n2. Auth (401), Subscription Gate (402), Module Isolation & CSRF Audit...");
    for (const ep of [
      "/api/tickets",
      "/api/ops/helpdesk/qr-zones",
      "/api/ops/helpdesk/rooms",
      "/api/ops/helpdesk/broadcasts",
      "/api/ops/core-context?module=helpdesk",
    ]) {
      const r = await api(ep);
      check(`401 Unauthenticated GET ${ep}`, r.status === 401, `got ${r.status}`);
    }

    for (const [label, c] of [
      ["Unsubscribed", unsubCookie],
      ["PPM-only sub CANNOT unlock Helpdesk", ppmOnlyCookie],
    ]) {
      const r1 = await api("/api/tickets", { headers: { Cookie: c } });
      check(`402 ${label} /api/tickets`, r1.status === 402, `got ${r1.status}`);
      const r2 = await api("/api/ops/helpdesk/rooms", { headers: { Cookie: c } });
      check(`402 ${label} /api/ops/helpdesk/rooms`, r2.status === 402, `got ${r2.status}`);
      const r3 = await api("/api/ops/core-context?module=helpdesk", { headers: { Cookie: c } });
      check(`402 ${label} /api/ops/core-context?module=helpdesk`, r3.status === 402, `got ${r3.status}`);
    }

    const csrfRes = await api("/api/tickets", {
      method: "POST",
      headers: { Cookie: ownerACookie, Origin: "https://evil.example.com" },
      body: JSON.stringify({ title: "Spoof", category: "HVAC" }),
    });
    check("CSRF blocks cross-site Origin (403)", csrfRes.status === 403);

    console.log("\n3. Razorpay Gateway Pricing, Fraud Prevention & Coupon Activation...");
    const wrongUserCpn = await api("/api/ops/helpdesk/coupon/validate", {
      method: "POST",
      headers: { Cookie: ownerBCookie },
      body: JSON.stringify({ code: couponCode, propertyCount: 1, billingCycle: "monthly" }),
    });
    check("User-specific coupon blocked for wrong user (400)", wrongUserCpn.status === 400);

    const forgedVerify = await api("/api/ops/helpdesk/razorpay/verify", {
      method: "POST",
      headers: { Cookie: ownerACookie },
      body: JSON.stringify({
        razorpay_order_id: "order_fake",
        razorpay_payment_id: "pay_fake",
        razorpay_signature: "deadbeef",
        propertyCount: 1,
        billingCycle: "monthly",
      }),
    });
    check("Forged Razorpay signature rejected (400)", forgedVerify.status === 400);

    const twoBldgOrder = await api("/api/ops/helpdesk/razorpay/create-order", {
      method: "POST",
      headers: { Cookie: ownerACookie },
      body: JSON.stringify({ propertyCount: 2, billingCycle: "monthly", amountInr: 1, amount: 100 }),
    });
    const expectedPaise = 3499 * 2 * 100;
    check(
      `Server overrides ₹1 tamper on 2-bldg Helpdesk order (amountPaise=${twoBldgOrder.body?.amountPaise})`,
      twoBldgOrder.status === 200 && Number(twoBldgOrder.body?.amountPaise) >= expectedPaise
    );

    const activateFree = await api("/api/ops/helpdesk/razorpay/create-order", {
      method: "POST",
      headers: { Cookie: ownerACookie },
      body: JSON.stringify({ propertyCount: 1, billingCycle: "monthly", couponCode }),
    });
    check("100% voucher activates 1-building Helpdesk plan (200)", activateFree.status === 200 && activateFree.body?.freeAccess === true);

    const subStat = await api("/api/ops/helpdesk/subscription/status", { headers: { Cookie: ownerACookie } });
    check("Subscription status active (1 building)", subStat.status === 200 && subStat.body?.subscribed === true && subStat.body?.licensedBuildings === 1);

    console.log("\n4. RBAC, Tenant Isolation, Building Quota & Cross-Org IDOR...");
    const audPost = await api("/api/tickets", {
      method: "POST",
      headers: { Cookie: auditorACookie },
      body: JSON.stringify({ title: "Audit Write", category: "HVAC" }),
    });
    check("RBAC: Auditor blocked from creating ticket (403)", audPost.status === 403);

    const ctxMem = await api("/api/ops/core-context?module=helpdesk", { headers: { Cookie: fmMemberCookie } });
    check(
      "Invited FM member accesses Org A core-context with real teamAssignees",
      ctxMem.status === 200 &&
        ctxMem.body?.data?.properties?.some((p: any) => p.id === PROP_A_1) &&
        ctxMem.body?.data?.teamAssignees?.some((a: any) => a.email === EMAIL_MEM_FM)
    );

    const ctxCross = await api(`/api/ops/core-context?module=helpdesk&orgId=${ORG_B}`, { headers: { Cookie: fmMemberCookie } });
    check(
      "Invited FM member CANNOT access Org B via ?orgId",
      ctxCross.status !== 200 || !ctxCross.body?.data?.properties?.some((p: any) => p.id === PROP_B_1)
    );

    const quotaErr = await api("/api/ops/core-context", {
      method: "POST",
      headers: { Cookie: ownerACookie },
      body: JSON.stringify({ module: "helpdesk", propertyName: "Second Building Blocked" }),
    });
    check("Building quota blocks 2nd building on 1-building plan (403)", quotaErr.status === 403 && quotaErr.body?.code === "HELPDESK_BUILDING_LIMIT_REACHED");

    const crossPropTicket = await api("/api/tickets", {
      method: "POST",
      headers: { Cookie: ownerACookie },
      body: JSON.stringify({ corePropertyId: PROP_B_1, title: "IDOR Probe", category: "HVAC" }),
    });
    check("Cross-org ticket into Org B property rejected (404)", crossPropTicket.status === 404);

    console.log("\n5. Ticket Lifecycle, Live SLA Breach, 10-Sec QR & Tenant Isolation...");
    const tCreate = await api("/api/tickets", {
      method: "POST",
      headers: { Cookie: ownerACookie },
      body: JSON.stringify({
        corePropertyId: PROP_A_1,
        unit: "Floor 3",
        title: "Chiller Pump Fault",
        category: "HVAC",
        priority: "Critical",
      }),
    });
    const ticketId = tCreate.body?.ticket?.id;
    const ticketCode = tCreate.body?.ticket?.ticketCode;
    check("Create ticket in PostgreSQL (201)", tCreate.status === 201 && Boolean(ticketId));

    const idorPatch = await api("/api/tickets", {
      method: "PATCH",
      headers: { Cookie: ownerBCookie },
      body: JSON.stringify({ id: ticketId, status: "resolved" }),
    });
    check("Cross-org IDOR PATCH /api/tickets blocked (404)", idorPatch.status === 404);

    // Tenant cannot see Owner A's ticket & cannot reassign own ticket
    const tenReadA = await api("/api/tickets", { headers: { Cookie: tenantCookie } });
    check("Tenant only sees own tickets (Owner A ticket hidden)", tenReadA.status === 200 && !tenReadA.body?.tickets?.some((t: any) => t.id === ticketId));

    const tenOwn = await api("/api/tickets", {
      method: "POST",
      headers: { Cookie: tenantCookie },
      body: JSON.stringify({ corePropertyId: PROP_A_1, title: "Tenant Pantry Tap Leak", category: "Plumbing", priority: "High" }),
    });
    const tenTicketId = tenOwn.body?.ticket?.id;
    check("Tenant raises own ticket (201)", tenOwn.status === 201 && Boolean(tenTicketId));

    const tenReassign = await api("/api/tickets", {
      method: "PATCH",
      headers: { Cookie: tenantCookie },
      body: JSON.stringify({ id: tenTicketId, assignee: "Unauthorized Hack" }),
    });
    check("Tenant blocked from reassigning ticket (403)", tenReassign.status === 403);

    // Backdate Owner A's ticket SLA deadline by 2h in DB to test real live breach evaluation
    await pool.query(
      `UPDATE helpdesk_tickets SET sla_resolution_deadline = NOW() - interval '2 hours' WHERE id = $1`,
      [ticketId]
    );
    const listAfterBreach = await api("/api/tickets?includeEvents=1", { headers: { Cookie: ownerACookie } });
    const breachedRow = listAfterBreach.body?.tickets?.find((t: any) => t.id === ticketId);
    check(
      "Live SLA timer auto-detects overdue ticket as Breached",
      breachedRow?.slaState === "Breached" && String(breachedRow?.slaRemaining || "").includes("Overdue by"),
      breachedRow?.slaRemaining
    );

    const resolveTen = await api("/api/tickets", {
      method: "PATCH",
      headers: { Cookie: fmMemberCookie },
      body: JSON.stringify({ id: tenTicketId, assignee: "QA Staff FM", status: "resolved", comment: "Replaced washer." }),
    });
    check("FM assigns & resolves ticket + appends event timeline (200)", resolveTen.status === 200 && resolveTen.body?.ticket?.status === "resolved" && (resolveTen.body?.ticket?.events?.length || 0) >= 2);

    // 10-Second QR Zone flow
    const qrCreate = await api("/api/ops/helpdesk/qr-zones", {
      method: "POST",
      headers: { Cookie: ownerACookie },
      body: JSON.stringify({ corePropertyId: PROP_A_1, floorOrZone: "Lobby", zoneName: "Main Reception Turnstile", defaultCategory: "Security" }),
    });
    const qrToken = qrCreate.body?.zone?.qrToken;
    check("Generate 10-second QR sticker (201)", qrCreate.status === 201 && Boolean(qrToken));

    const pubGet = await fetch(`${BASE}/api/public/helpdesk/${encodeURIComponent(qrToken)}`);
    const pubJson = await pubGet.json();
    check("Public QR GET returns sanitized zone info (no orgId/emails)", pubGet.status === 200 && pubJson?.zone?.zoneName === "Main Reception Turnstile" && !JSON.stringify(pubJson).includes(EMAIL_OWNER_A));

    const pubPost = await fetch(`${BASE}/api/public/helpdesk/${encodeURIComponent(qrToken)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Turnstile badge reader offline", requesterName: "Visitor Reception", priority: "High" }),
    });
    const pubPostJson = await pubPost.json();
    const qrTkCode = pubPostJson?.ticket?.ticketCode;
    check("Public QR POST dispatches ticket without login (201)", pubPost.status === 201 && Boolean(qrTkCode));

    const pubTrack = await (await fetch(`${BASE}/api/public/helpdesk/${encodeURIComponent(qrToken)}?track=${encodeURIComponent(qrTkCode)}`)).json();
    check("Public QR status tracker returns ticket", pubTrack?.trackedTicket?.ticketCode === qrTkCode);

    console.log("\n6. Meeting Rooms, Conflict Prevention (409), Broadcasts & /api/ops/overview...");
    const roomCreate = await api("/api/ops/helpdesk/rooms", {
      method: "POST",
      headers: { Cookie: ownerACookie },
      body: JSON.stringify({ action: "create_room", corePropertyId: PROP_A_1, roomName: "Boardroom Zenith", capacity: 12 }),
    });
    const roomId = roomCreate.body?.room?.id;
    check("Create amenity room (201)", roomCreate.status === 201 && Boolean(roomId));

    const b1 = await api("/api/ops/helpdesk/rooms", {
      method: "POST",
      headers: { Cookie: tenantCookie },
      body: JSON.stringify({ action: "book", roomId, bookingTitle: "Q4 Review", bookingDate: "2026-12-20", startTime: "10:00", endTime: "11:00", attendeeCount: 6 }),
    });
    check("Tenant reserves room 10:00-11:00 (201)", b1.status === 201 && Boolean(b1.body?.booking?.id));

    const bOverlap = await api("/api/ops/helpdesk/rooms", {
      method: "POST",
      headers: { Cookie: ownerACookie },
      body: JSON.stringify({ action: "book", roomId, bookingTitle: "Double Book Test", bookingDate: "2026-12-20", startTime: "10:30", endTime: "11:30", attendeeCount: 4 }),
    });
    check("Overlapping booking blocked (409 ROOM_TIME_CONFLICT)", bOverlap.status === 409 && bOverlap.body?.code === "ROOM_TIME_CONFLICT");

    const bAdjacent = await api("/api/ops/helpdesk/rooms", {
      method: "POST",
      headers: { Cookie: ownerACookie },
      body: JSON.stringify({ action: "book", roomId, bookingTitle: "Adjacent Slot", bookingDate: "2026-12-20", startTime: "11:00", endTime: "12:00", attendeeCount: 4 }),
    });
    check("Adjacent booking 11:00-12:00 succeeds (201)", bAdjacent.status === 201);

    const bcPost = await api("/api/ops/helpdesk/broadcasts", {
      method: "POST",
      headers: { Cookie: ownerACookie },
      body: JSON.stringify({ corePropertyId: PROP_A_1, title: "Scheduled Chiller PM", message: "Chiller maintenance Sunday 8am-10am." }),
    });
    check("Publish tenant broadcast (201)", bcPost.status === 201);

    const ovRes = await api("/api/ops/overview", { headers: { Cookie: ownerACookie } });
    check(
      "/api/ops/overview returns live PostgreSQL ticket & breach telemetry",
      ovRes.status === 200 && Number(ovRes.body?.data?.openTicketsCount) >= 2 && Number(ovRes.body?.data?.breachedTicketsCount) >= 1,
      JSON.stringify({ open: ovRes.body?.data?.openTicketsCount, breached: ovRes.body?.data?.breachedTicketsCount })
    );

    console.log(`\n=== HELPDESK FULL AUDIT SUMMARY: ${passed} passed, ${failed} failed ===`);
  } finally {
    console.log("\nCleaning up temporary Helpdesk QA records...");
    for (const o of [ORG_A, ORG_B, ORG_PPM, ORG_UNSUB]) {
      await pool.query(`DELETE FROM alert_notifications WHERE org_id = $1`, [o]).catch(() => {});
      await pool.query(`DELETE FROM tenant_broadcasts WHERE org_id = $1`, [o]).catch(() => {});
      await pool.query(`DELETE FROM amenity_bookings WHERE org_id = $1`, [o]).catch(() => {});
      await pool.query(`DELETE FROM amenity_rooms WHERE org_id = $1`, [o]).catch(() => {});
      await pool.query(`DELETE FROM helpdesk_qr_zones WHERE org_id = $1`, [o]).catch(() => {});
      await pool.query(`DELETE FROM helpdesk_ticket_events WHERE org_id = $1`, [o]).catch(() => {});
      await pool.query(`DELETE FROM helpdesk_tickets WHERE org_id = $1`, [o]).catch(() => {});
      await pool.query(`DELETE FROM entitlements WHERE org_id = $1`, [o]).catch(() => {});
      await pool.query(`DELETE FROM vc_subscriptions WHERE org_id = $1`, [o]).catch(() => {});
      await pool.query(`DELETE FROM vc_settings WHERE org_id = $1`, [o]).catch(() => {});
      await pool.query(`DELETE FROM organization_memberships WHERE organization_id = $1`, [o]).catch(() => {});
      await pool.query(`DELETE FROM property WHERE org_id = $1`, [o]).catch(() => {});
      await pool.query(`DELETE FROM client_account WHERE org_id = $1`, [o]).catch(() => {});
      await pool.query(`DELETE FROM organizations WHERE id = $1`, [o]).catch(() => {});
      await pool.query(`DELETE FROM organization WHERE id = $1`, [o]).catch(() => {});
      await pool.query(`DELETE FROM audit_logs WHERE action LIKE $1`, [`%${o}%`]).catch(() => {});
    }
    for (const u of [USER_A, USER_B, USER_PPM, USER_FM, USER_TEN]) {
      await pool.query(`DELETE FROM users WHERE id = $1`, [u]).catch(() => {});
    }
    const kvRes2 = await pool.query(`SELECT data FROM system_kv_store WHERE key = 'officex_discounts' LIMIT 1`);
    if (Array.isArray(kvRes2.rows?.[0]?.data)) {
      const restored = kvRes2.rows[0].data.filter((d: any) => d.code !== couponCode);
      await pool.query(`UPDATE system_kv_store SET data = $1::jsonb, updated_at = NOW() WHERE key = 'officex_discounts'`, [JSON.stringify(restored)]).catch(() => {});
    }
    await pool.end();
    if (failed > 0) process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
