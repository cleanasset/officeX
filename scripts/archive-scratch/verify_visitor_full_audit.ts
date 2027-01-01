import crypto from "node:crypto";
import { Pool } from "pg";
import { signSessionToken } from "../src/lib/auth-server";
import { ensureTenantOrgRecord, getDeterministicClientAccountId, getDeterministicOrgId, getDeterministicUserId } from "../src/lib/rent-roll/ensure-org";

const BASE = "http://127.0.0.1:3000";
const RUN_ID = `vqa_${Date.now()}`;
const EMAIL_OWNER_A = `${RUN_ID}_ownera@qa-visitor.test`;
const EMAIL_OWNER_B = `${RUN_ID}_ownerb@qa-visitor.test`;
const EMAIL_UNSUB = `${RUN_ID}_unsub@qa-visitor.test`;
const EMAIL_MEM_RECEP = `${RUN_ID}_mem_recep@qa-visitor.test`;

const ORG_A = getDeterministicOrgId(EMAIL_OWNER_A);
const ORG_B = getDeterministicOrgId(EMAIL_OWNER_B);
const ORG_UNSUB = getDeterministicOrgId(EMAIL_UNSUB);
const USER_A = getDeterministicUserId(EMAIL_OWNER_A);
const USER_B = getDeterministicUserId(EMAIL_OWNER_B);
const USER_RECEP = getDeterministicUserId(EMAIL_MEM_RECEP);

const PROP_A_1 = crypto.randomUUID();
const PROP_A_2_UNLICENSED = crypto.randomUUID();
const PROP_B_1 = crypto.randomUUID();
const PERMIT_A_ID = crypto.randomUUID();
const PERMIT_EXPIRED_ID = crypto.randomUUID();

let passed = 0;
let failed = 0;
const findings: Array<{ severity: string; title: string; detail: string }> = [];

function check(name: string, ok: boolean, detail?: string) {
  if (ok) {
    passed++;
    console.log(`  [PASS] ${name}${detail ? ` (${detail})` : ""}`);
  } else {
    failed++;
    console.error(`  [FAIL] ${name} -> ${detail || "assertion failed"}`);
  }
}

function recordFinding(severity: string, title: string, detail: string) {
  findings.push({ severity, title, detail });
  console.log(`  [FINDING:${severity}] ${title} -> ${detail}`);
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
  if (opts.origin !== null && (opts.method === "POST" || opts.method === "PATCH" || opts.method === "DELETE")) {
    headers["origin"] = opts.origin || BASE;
  }
  const res = await fetch(`${BASE}${path}`, {
    method: opts.method || "GET",
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  let json: any = null;
  try {
    json = await res.json();
  } catch {}
  return { status: res.status, json, res };
}

async function waitForServer() {
  for (let i = 0; i < 30; i++) {
    try {
      const r = await fetch(`${BASE}/api/vc/pass/nonexistent_probe_token_12345`);
      if (r.status > 0) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("Server at 127.0.0.1:3000 did not start in time");
}

async function main() {
  await waitForServer();
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });

  const createdVisitIds: string[] = [];
  const createdWatchlistIds: string[] = [];

  try {
    console.log("1. Seeding isolated test orgs, properties, subscriptions & permits...");
    const clientA = getDeterministicClientAccountId(EMAIL_OWNER_A);
    const clientB = getDeterministicClientAccountId(EMAIL_OWNER_B);
    await ensureTenantOrgRecord(ORG_A, clientA, EMAIL_OWNER_A);
    await ensureTenantOrgRecord(ORG_B, clientB, EMAIL_OWNER_B);
    await ensureTenantOrgRecord(ORG_UNSUB, getDeterministicClientAccountId(EMAIL_UNSUB), EMAIL_UNSUB);

    await pool.query(
      `INSERT INTO users (id, email, password_hash, full_name, role)
       VALUES ($1, $2, '$2b$10$qaDummyHashPlaceholder00000000000000000000000000000', 'Owner A QA', 'owner'),
              ($3, $4, '$2b$10$qaDummyHashPlaceholder00000000000000000000000000000', 'Owner B QA', 'owner'),
              ($5, $6, '$2b$10$qaDummyHashPlaceholder00000000000000000000000000000', 'Member Recep QA', 'facility_manager')
       ON CONFLICT (id) DO NOTHING`,
      [USER_A, EMAIL_OWNER_A, USER_B, EMAIL_OWNER_B, USER_RECEP, EMAIL_MEM_RECEP]
    );

    await pool.query(
      `INSERT INTO organization_memberships (organization_id, user_id, role, status)
       VALUES ($1, $2, 'receptionist', 'active')
       ON CONFLICT DO NOTHING`,
      [ORG_A, USER_RECEP]
    );

    await pool.query(
      `INSERT INTO vc_subscriptions (org_id, org_name, plan_name, status, amount, ends_at)
       VALUES ($1, $2, 'Speed-Gate Pro (1 building)', 'active', 2999, NOW() + interval '30 days'),
              ($3, $4, 'Speed-Gate Pro (1 building)', 'active', 2999, NOW() + interval '30 days')`,
      [ORG_A, `${RUN_ID} Org A`, ORG_B, `${RUN_ID} Org B`]
    );

    await pool.query(
      `INSERT INTO property (id, org_id, client_account_id, property_code, property_name, property_type, city, address, total_leasable_area_sqft)
       VALUES ($1, $2, $12, $3, $4, 'office', 'Mumbai', 'BKC Test Plot 1', 10000),
              ($5, $2, $12, $6, $7, 'office', 'Pune', 'Hinjewadi Unlicensed', 10000),
              ($8, $9, $13, $10, $11, 'office', 'Bengaluru', 'Outer Ring Rd', 10000)`,
      [
        PROP_A_1, ORG_A, `PA1-${RUN_ID.slice(-4)}`, `${RUN_ID} Alpha Tower`,
        PROP_A_2_UNLICENSED, `PA2-${RUN_ID.slice(-4)}`, `${RUN_ID} Alpha Tower 2 (Unlicensed)`,
        PROP_B_1, ORG_B, `PB1-${RUN_ID.slice(-4)}`, `${RUN_ID} Beta Tower`,
        clientA, clientB,
      ]
    );

    await pool.query(
      `INSERT INTO vc_settings (org_id, approval_rules)
       VALUES ($1, $2::jsonb), ($3, $4::jsonb)
       ON CONFLICT (org_id) DO UPDATE SET approval_rules = EXCLUDED.approval_rules`,
      [
        ORG_A,
        JSON.stringify({
          require_host_approval_walkin: true,
          require_host_approval_prereg: false,
          auto_approve_vip: true,
          block_duplicate_visits: true,
          watchlist_policy: "block",
          early_arrival_minutes: 30,
          late_arrival_minutes: 60,
          overstay_grace_minutes: 15,
          visitor_property_ids: [PROP_A_1],
          visitor_licensed_building_count: 1,
        }),
        ORG_B,
        JSON.stringify({
          visitor_property_ids: [PROP_B_1],
          visitor_licensed_building_count: 1,
        }),
      ]
    );

    await pool.query(
      `INSERT INTO cm_permits (id, property_id, permit_number, permit_type, contractor_name, valid_from, valid_to, status)
       VALUES ($1, $2, $3, 'Electrical', 'Apex Electricals QA', NOW() - interval '1 day', NOW() + interval '2 days', 'active'),
              ($4, $2, $5, 'Hot Work', 'Expired Contractors QA', NOW() - interval '5 days', NOW() - interval '1 day', 'active')`,
      [PERMIT_A_ID, PROP_A_1, `PTW-ACT-${RUN_ID.slice(-4)}`, PERMIT_EXPIRED_ID, `PTW-EXP-${RUN_ID.slice(-4)}`]
    );

    const cOwnerA = cookieFor(EMAIL_OWNER_A, "owner", ORG_A);
    const cRecepA = cookieFor(EMAIL_OWNER_A, "receptionist", ORG_A);
    const cAuditorA = cookieFor(EMAIL_OWNER_A, "auditor", ORG_A);
    const cTenantA = cookieFor(EMAIL_OWNER_A, "tenant", ORG_A);
    const cOwnerB = cookieFor(EMAIL_OWNER_B, "owner", ORG_B);
    const cUnsub = cookieFor(EMAIL_UNSUB, "owner", ORG_UNSUB);
    const cMemberRecep = cookieFor(EMAIL_MEM_RECEP, "receptionist", ORG_A);

    console.log("\n2. Authentication, Subscription & CSRF Security Audit...");
    const unauthRoutes = [
      ["GET", "/api/vc/visitors"],
      ["POST", "/api/vc/visitors"],
      ["GET", "/api/vc/visitors/verify?query=PASS-123"],
      ["POST", "/api/vc/visitors/check-in"],
      ["POST", "/api/vc/visitors/checkout"],
      ["POST", "/api/vc/visitors/approvals"],
      ["GET", "/api/vc/visitors/approvals"],
      ["POST", "/api/vc/visitors/extend"],
      ["GET", "/api/vc/visitors/watchlist"],
      ["POST", "/api/vc/visitors/watchlist"],
      ["GET", "/api/vc/visitors/emergency"],
      ["POST", "/api/vc/visitors/emergency"],
      ["GET", "/api/vc/visitors/audit"],
      ["GET", "/api/vc/access-events"],
      ["POST", "/api/vc/access-events"],
      ["GET", "/api/vc/dashboard"],
      ["GET", "/api/vc/core-context"],
      ["GET", "/api/vc/settings"],
      ["POST", "/api/vc/settings"],
      ["POST", "/api/vc/settings/retention"],
      ["POST", "/api/vc/coupon/validate"],
      ["GET", "/api/v1/visits"],
      ["GET", "/api/v1/visits/watchlist"],
      ["GET", "/api/v1/visits/emergency"],
    ];
    for (const [m, p] of unauthRoutes) {
      const r = await api(p, { method: m, body: m === "POST" ? {} : undefined });
      check(`401 Unauthenticated ${m} ${p}`, r.status === 401, `got ${r.status}`);
    }

    // Sub check (402)
    for (const p of ["/api/vc/visitors", "/api/vc/core-context", "/api/vc/visitors/watchlist", "/api/vc/access-events"]) {
      const r = await api(p, { cookie: cUnsub });
      check(`402 Unsubscribed ${p}`, r.status === 402, `got ${r.status}`);
    }

    // CSRF cross-origin rejection
    const csrfBad = await api("/api/vc/visitors", {
      method: "POST",
      cookie: cOwnerA,
      origin: "https://evil-attacker.example",
      body: { name: "Evil", mobile: "9999999999" },
    });
    check("CSRF blocks cross-site Origin on POST /api/vc/visitors", csrfBad.status === 403, `got ${csrfBad.status}`);

    const csrfCrossSiteHdr = await api("/api/vc/visitors/check-in", {
      method: "POST",
      cookie: cOwnerA,
      headers: { "sec-fetch-site": "cross-site" },
      body: { visitId: crypto.randomUUID() },
    });
    check("CSRF blocks Sec-Fetch-Site: cross-site", csrfCrossSiteHdr.status === 403, `got ${csrfCrossSiteHdr.status}`);

    // RBAC checks
    const audWrite = await api("/api/vc/visitors", {
      method: "POST",
      cookie: cAuditorA,
      body: { name: "X", mobile: "9999999991" },
    });
    check("RBAC: Auditor blocked from POST /api/vc/visitors (403)", audWrite.status === 403, `got ${audWrite.status}`);

    const recepExport = await api("/api/vc/visitors?exportFormat=csv", { cookie: cRecepA });
    check("RBAC: Receptionist blocked from bulk exportFormat=csv (403)", recepExport.status === 403, `got ${recepExport.status}`);

    const recepWatchlistWrite = await api("/api/vc/visitors/watchlist", {
      method: "POST",
      cookie: cRecepA,
      body: { name: "Bad Guy", mobile: "9111111111", reason: "Test" },
    });
    check("RBAC: Receptionist blocked from adding watchlist entry (403)", recepWatchlistWrite.status === 403, `got ${recepWatchlistWrite.status}`);

    const tenantEmg = await api("/api/vc/visitors/emergency", { cookie: cTenantA });
    check("RBAC: Tenant blocked from org-wide emergency rollcall (403)", tenantEmg.status === 403, `got ${tenantEmg.status}`);

    // Member org check! Invited org member (EMAIL_MEM_RECEP in ORG_A) MUST access ORG_A cleanly
    const memCtx = await api(`/api/vc/core-context?orgId=${ORG_A}`, { cookie: cMemberRecep });
    const memProps = memCtx.json?.data?.properties || [];
    check("Invited team member (receptionist) accesses Owner A org properties", memCtx.status === 200 && memProps.length === 1, `status=${memCtx.status} props=${memProps.length}`);

    // Cross-org member spoof check: Member of ORG_A cannot query ORG_B via ?orgId=ORG_B
    const memSpoofB = await api(`/api/vc/core-context?orgId=${ORG_B}`, { cookie: cMemberRecep });
    const memSpoofBProps = memSpoofB.json?.data?.properties || [];
    check("Invited member of Org A CANNOT access Org B via ?orgId=ORG_B", !memSpoofBProps.some((p: any) => p.id === PROP_B_1), `props=${memSpoofBProps.length}`);

    // Check core-context cross-tenant vendor / workOrder zero leakage
    const ctxA = await api("/api/vc/core-context", { cookie: cOwnerA });
    const vendorsA = ctxA.json?.data?.vendors || [];
    const workOrdersA = ctxA.json?.data?.workOrders || [];
    check("core-context loads for Owner A with ZERO leaked cross-tenant vendors/workOrders", ctxA.status === 200 && vendorsA.length === 0 && workOrdersA.length === 0, `vendors=${vendorsA.length}, wo=${workOrdersA.length}`);

    // Building quota enforcement: PROP_A_2_UNLICENSED is NOT in visitor_property_ids
    const unlicensedReg = await api("/api/vc/visitors", {
      method: "POST",
      cookie: cOwnerA,
      body: {
        name: "Unlicensed Prop Guest",
        mobile: "9810000001",
        hostName: "Owner A QA",
        propertyId: PROP_A_2_UNLICENSED,
        propertyName: "Unlicensed Tower",
      },
    });
    check("Quota gate blocks unlicensed building (403 VISITOR_BUILDING_NOT_ACTIVATED)", unlicensedReg.status === 403 && unlicensedReg.json?.code === "VISITOR_BUILDING_NOT_ACTIVATED", `got ${unlicensedReg.status}`);

    console.log("\n3. Full Visitor Pass Lifecycle, Public /pass/[token] PII Audit & Cross-Org IDOR...");
    const now = new Date();
    const startSoon = new Date(now.getTime() - 10 * 60 * 1000).toISOString();
    const endLater = new Date(now.getTime() + 3 * 60 * 60 * 1000).toISOString();

    const preReg = await api("/api/vc/visitors", {
      method: "POST",
      cookie: cOwnerA,
      body: {
        strictValidation: true,
        name: "Rohan Mehta QA",
        company: "Acme Partners",
        mobile: "9820012345",
        email: "rohan.secret.pii@example.com",
        identityType: "aadhaar_last4",
        identityRefToken: "123456789012",
        visitorType: "client",
        propertyId: PROP_A_1,
        propertyName: `${RUN_ID} Alpha Tower`,
        floor: "Floor 7",
        zoneId: "Client Suites",
        hostName: "Owner A QA",
        hostEmail: EMAIL_OWNER_A,
        tenantName: "Scalezix Tenant",
        purpose: "Quarterly Review",
        visitStart: startSoon,
        visitEnd: endLater,
        vehicleReg: "MH01AB9999",
        consentFlag: true,
      },
    });
    check("Pre-register guest succeeds (200)", preReg.status === 200 && preReg.json?.success, JSON.stringify(preReg.json));
    const v1 = preReg.json?.data;
    if (v1?.visitId) createdVisitIds.push(v1.visitId);

    // Check QR token opacity (must NOT expose orgId or passNumber in plain format OXPASS:...)
    const qrToken: string = v1?.qrToken || "";
    check(
      "QR token is opaque random OXP-... (does not contain ORG_A or passNumber or timestamp)",
      qrToken.startsWith("OXP-") && !qrToken.includes(ORG_A) && !qrToken.includes("PASS-"),
      `token=${qrToken}`
    );

    // Check public /api/vc/pass/[token] zero-PII exposure
    const pubPass = await api(`/api/vc/pass/${encodeURIComponent(qrToken)}`);
    check("Public /api/vc/pass/[token] succeeds without login (200)", pubPass.status === 200);
    const pubData = pubPass.json?.data || {};
    const leakedKeys = ["email", "mobile", "phone", "identityRefToken", "identityType", "orgId", "visitId", "visitorId", "hostEmail", "hostPhone", "vehicleReg"].filter(
      (k) => pubData[k] !== undefined
    );
    check("Public /api/vc/pass/[token] exposes ZERO PII/internal IDs", leakedKeys.length === 0, `leaked=${leakedKeys.join(",")}`);

    // Check invalid & short brute-force tokens on public endpoint
    const shortToken = await api("/api/vc/pass/abc");
    const badToken = await api("/api/vc/pass/OXP-nonexistenttoken999");
    check("Public pass rejects short brute-force token (400)", shortToken.status === 400, `got ${shortToken.status}`);
    check("Public pass returns 404 for unknown token", badToken.status === 404, `got ${badToken.status}`);

    // Check if verifying FULL Pass URL (https://officex.pro/pass/OXP-...) works like scanning QR with a phone!
    const verifyRaw = await api(`/api/vc/visitors/verify?query=${encodeURIComponent(qrToken)}`, { cookie: cRecepA });
    const verifyUrl = await api(`/api/vc/visitors/verify?query=${encodeURIComponent(`https://officex.pro/pass/${qrToken}`)}`, { cookie: cRecepA });
    check("Verify by raw qrToken succeeds (200)", verifyRaw.status === 200);
    check("Verify by full /pass/<qrToken> URL succeeds (200)", verifyUrl.status === 200 && verifyUrl.json?.data?.visitId === v1.visitId, `status=${verifyUrl.status}`);

    // Cross-org IDOR tests (Owner B tries to access/mutate Owner A's pass/visit/audit)
    const idorVerify = await api(`/api/vc/visitors/verify?query=${encodeURIComponent(qrToken)}`, { cookie: cOwnerB });
    const idorCheckin = await api("/api/vc/visitors/check-in", { method: "POST", cookie: cOwnerB, body: { visitId: v1.visitId } });
    const idorExtend = await api("/api/vc/visitors/extend", { method: "POST", cookie: cOwnerB, body: { visitId: v1.visitId, extraMinutes: 30, reason: "IDOR probe" } });
    const idorCheckout = await api("/api/vc/visitors/checkout", { method: "POST", cookie: cOwnerB, body: { visitId: v1.visitId } });
    const idorApprove = await api("/api/vc/visitors/approvals", { method: "POST", cookie: cOwnerB, body: { visitId: v1.visitId, decision: "rejected", reason: "IDOR" } });
    const idorAudit = await api(`/api/vc/visitors/audit?visitId=${encodeURIComponent(v1.visitId)}`, { cookie: cOwnerB });
    const idorPatch = await api("/api/vc/visitors", { method: "PATCH", cookie: cOwnerB, body: { visitId: v1.visitId, floor: "Hacked", reason: "IDOR" } });

    check("Cross-org IDOR verify blocked (404)", idorVerify.status === 404, `got ${idorVerify.status}`);
    check("Cross-org IDOR check-in blocked (404)", idorCheckin.status === 404, `got ${idorCheckin.status}`);
    check("Cross-org IDOR extend blocked (404)", idorExtend.status === 404, `got ${idorExtend.status}`);
    check("Cross-org IDOR checkout blocked (404)", idorCheckout.status === 404, `got ${idorCheckout.status}`);
    check("Cross-org IDOR approve blocked (404)", idorApprove.status === 404, `got ${idorApprove.status}`);
    check("Cross-org IDOR audit blocked (404)", idorAudit.status === 404, `got ${idorAudit.status}`);
    check("Cross-org IDOR PATCH blocked (404)", idorPatch.status === 404, `got ${idorPatch.status}`);

    // Duplicate & Vehicle Conflict checks
    const dupReg = await api("/api/vc/visitors", {
      method: "POST",
      cookie: cOwnerA,
      body: {
        name: "Rohan Duplicate",
        mobile: "9820012345",
        propertyId: PROP_A_1,
        visitStart: startSoon,
        visitEnd: endLater,
      },
    });
    check("Duplicate overlapping mobile blocked (409 DUPLICATE_VISIT)", dupReg.status === 409 && dupReg.json?.code === "DUPLICATE_VISIT", `got ${dupReg.status}`);

    const vehReg = await api("/api/vc/visitors", {
      method: "POST",
      cookie: cOwnerA,
      body: {
        name: "Another Driver",
        mobile: "9820099991",
        propertyId: PROP_A_1,
        vehicleReg: "mh01ab9999",
        visitStart: startSoon,
        visitEnd: endLater,
      },
    });
    check("Simultaneous vehicle conflict blocked (409 VEHICLE_CONFLICT)", vehReg.status === 409 && vehReg.json?.code === "VEHICLE_CONFLICT", `got ${vehReg.status}`);

    // Check-in & Duplicate check-in & Checkout & Reuse prevention
    const ci1 = await api("/api/vc/visitors/check-in", {
      method: "POST",
      cookie: cRecepA,
      body: { visitId: v1.visitId, accessPoint: "Main Lobby Gate 1" },
    });
    check("Guest Check-in succeeds (200)", ci1.status === 200 && ci1.json?.success);

    const ciDup = await api("/api/vc/visitors/check-in", {
      method: "POST",
      cookie: cRecepA,
      body: { visitId: v1.visitId, accessPoint: "Main Lobby Gate 1" },
    });
    check("Second check-in while already inside blocked (ALREADY_INSIDE)", ciDup.status !== 200 && ciDup.json?.clearance === "ALREADY_INSIDE", `got ${ciDup.status}`);

    // Emergency rollcall while Rohan is inside
    const emgPost = await api("/api/vc/visitors/emergency", {
      method: "POST",
      cookie: cOwnerA,
      body: { active: true },
    });
    check("Emergency rollcall activate succeeds (200)", emgPost.status === 200);
    const emgGet = await api("/api/vc/visitors/emergency", { cookie: cOwnerA });
    const rohanInside = (emgGet.json?.occupants || []).some((o: any) => o.visitId === v1.visitId);
    check("Emergency rollcall lists checked-in visitor Rohan", rohanInside);
    await api("/api/vc/visitors/emergency", { method: "POST", cookie: cOwnerA, body: { active: false } });

    // Extend validation: empty reason rejected (400), valid reason succeeds (200)
    const extNoReason = await api("/api/vc/visitors/extend", {
      method: "POST",
      cookie: cOwnerA,
      body: { visitId: v1.visitId, extraMinutes: 30, reason: "" },
    });
    check("Extend requires audit reason (400)", extNoReason.status === 400, `got ${extNoReason.status}`);

    const extOk = await api("/api/vc/visitors/extend", {
      method: "POST",
      cookie: cOwnerA,
      body: { visitId: v1.visitId, extraMinutes: 30, reason: "Meeting extended 30m" },
    });
    check("Extend with reason succeeds (200)", extOk.status === 200 && extOk.json?.success);

    // Checkout & pass revocation check
    const co1 = await api("/api/vc/visitors/checkout", {
      method: "POST",
      cookie: cRecepA,
      body: { visitId: v1.visitId, badgeReturned: true },
    });
    check("Checkout succeeds (200)", co1.status === 200 && co1.json?.success);

    const ciReuse = await api("/api/vc/visitors/check-in", {
      method: "POST",
      cookie: cRecepA,
      body: { visitId: v1.visitId },
    });
    check("Returned/checked-out pass cannot be reused (PASS_ALREADY_USED)", ciReuse.status !== 200 && ciReuse.json?.clearance === "PASS_ALREADY_USED", `got ${ciReuse.status} ${ciReuse.json?.clearance}`);

    console.log("\n4. Walk-In Approval Gate, Watchlist Hard-Block, and Contractor PTW Compliance...");
    // Walk-in requires host approval per ORG_A settings
    const walkIn = await api("/api/vc/visitors", {
      method: "POST",
      cookie: cRecepA,
      body: {
        name: "WalkIn Priya QA",
        mobile: "9820077777",
        hostName: "Owner A QA",
        propertyId: PROP_A_1,
        isWalkIn: true,
        visitStart: startSoon,
        visitEnd: endLater,
      },
    });
    check("Walk-in created as pending approval", walkIn.status === 200 && walkIn.json?.data?.approvalStatus === "pending");
    if (walkIn.json?.data?.visitId) createdVisitIds.push(walkIn.json.data.visitId);

    const walkInPremature = await api("/api/vc/visitors/check-in", {
      method: "POST",
      cookie: cRecepA,
      body: { visitId: walkIn.json.data.visitId },
    });
    check("Unapproved walk-in blocked at check-in (APPROVAL_PENDING)", walkInPremature.status !== 200 && walkInPremature.json?.clearance === "APPROVAL_PENDING");

    // Approve & check-in
    const approveWalkIn = await api("/api/vc/visitors/approvals", {
      method: "POST",
      cookie: cOwnerA,
      body: { visitId: walkIn.json.data.visitId, decision: "approved", reason: "Verified host" },
    });
    check("Host approves walk-in (200)", approveWalkIn.status === 200);
    const walkInCheckin = await api("/api/vc/visitors/check-in", {
      method: "POST",
      cookie: cRecepA,
      body: { visitId: walkIn.json.data.visitId },
    });
    check("Approved walk-in now checks in cleanly (200)", walkInCheckin.status === 200);

    // Watchlist hard-block test
    const wlAdd = await api("/api/vc/visitors/watchlist", {
      method: "POST",
      cookie: cOwnerA,
      body: { name: "Blocked Intruder QA", mobile: "9820088888", reason: "Tailgating incident" },
    });
    check("Watchlist add succeeds (200)", wlAdd.status === 200);
    if (wlAdd.json?.data?.id) createdWatchlistIds.push(wlAdd.json.data.id);

    const wlTryReg = await api("/api/vc/visitors", {
      method: "POST",
      cookie: cOwnerA,
      body: {
        name: "Blocked Intruder QA",
        mobile: "9820088888",
        propertyId: PROP_A_1,
        visitStart: startSoon,
        visitEnd: endLater,
      },
    });
    check("Watchlisted visitor hard-blocked at registration (403 WATCHLIST_BLOCKED)", wlTryReg.status === 403 && wlTryReg.json?.code === "WATCHLIST_BLOCKED");

    // Contractor PTW test: without permit vs expired permit vs active permit
    const conNoPtw = await api("/api/vc/visitors", {
      method: "POST",
      cookie: cOwnerA,
      body: {
        name: "NoPermit Tech QA",
        company: "Unknown Mechanicals",
        mobile: "9820066661",
        visitorType: "contractor",
        propertyId: PROP_A_1,
        hostName: "Owner A QA",
        visitStart: startSoon,
        visitEnd: endLater,
      },
    });
    if (conNoPtw.json?.data?.visitId) createdVisitIds.push(conNoPtw.json.data.visitId);
    const conNoPtwCi = await api("/api/vc/visitors/check-in", {
      method: "POST",
      cookie: cRecepA,
      body: { visitId: conNoPtw.json.data.visitId },
    });
    check("Contractor WITHOUT active PTW blocked at gate (CONTRACTOR_COMPLIANCE_BLOCKED)", conNoPtwCi.status === 403 && conNoPtwCi.json?.clearance === "CONTRACTOR_COMPLIANCE_BLOCKED");

    const conExpPtw = await api("/api/vc/visitors", {
      method: "POST",
      cookie: cOwnerA,
      body: {
        name: "Expired Contractors QA",
        company: "Expired Contractors QA",
        mobile: "9820066662",
        visitorType: "contractor",
        propertyId: PROP_A_1,
        hostName: "Owner A QA",
        visitStart: startSoon,
        visitEnd: endLater,
      },
    });
    if (conExpPtw.json?.data?.visitId) createdVisitIds.push(conExpPtw.json.data.visitId);
    const conExpPtwCi = await api("/api/vc/visitors/check-in", {
      method: "POST",
      cookie: cRecepA,
      body: { visitId: conExpPtw.json.data.visitId },
    });
    check("Contractor with EXPIRED PTW blocked at gate (CONTRACTOR_COMPLIANCE_BLOCKED)", conExpPtwCi.status === 403 && conExpPtwCi.json?.clearance === "CONTRACTOR_COMPLIANCE_BLOCKED");

    const conOkPtw = await api("/api/vc/visitors", {
      method: "POST",
      cookie: cOwnerA,
      body: {
        name: "Ramesh Tech",
        company: "Apex Electricals QA",
        mobile: "9820066663",
        visitorType: "contractor",
        propertyId: PROP_A_1,
        hostName: "Owner A QA",
        visitStart: startSoon,
        visitEnd: endLater,
      },
    });
    if (conOkPtw.json?.data?.visitId) createdVisitIds.push(conOkPtw.json.data.visitId);
    const conOkPtwCi = await api("/api/vc/visitors/check-in", {
      method: "POST",
      cookie: cRecepA,
      body: { visitId: conOkPtw.json.data.visitId },
    });
    check("Contractor WITH ACTIVE PTW cleared for check-in (200)", conOkPtwCi.status === 200 && conOkPtwCi.json?.success);

    console.log("\n5. Dashboard KPI Calculation Accuracy & v1/visits Legacy Split Check...");
    // Create a YESTERDAY checked-out visit in ORG_A to verify whether dashboard.visitorStats.expectedToday wrongly counts it!
    const yStart = new Date(Date.now() - 28 * 60 * 60 * 1000).toISOString();
    const yEnd = new Date(Date.now() - 26 * 60 * 60 * 1000).toISOString();
    const yPre = await api("/api/vc/visitors", {
      method: "POST",
      cookie: cOwnerA,
      body: {
        name: "Yesterday Guest QA",
        mobile: "9820055555",
        propertyId: PROP_A_1,
        visitStart: yStart,
        visitEnd: yEnd,
      },
    });
    if (yPre.json?.data?.visitId) createdVisitIds.push(yPre.json.data.visitId);

    const dashA = await api("/api/vc/dashboard", { cookie: cOwnerA });
    const statsA = dashA.json?.data?.visitorStats;
    // Today visits created in ORG_A: v1 (Rohan, checked_out), walkIn (checked_in), conNoPtw (scheduled), conExpPtw (scheduled), conOkPtw (checked_in) = 5 today + 1 yesterday = 6 total!
    // insideNow should be 2 (walkIn + conOkPtw). expectedToday SHOULD be 5 (today), NOT 6!
    check("Dashboard insideNow exact (2 inside: WalkIn + Contractor)", statsA?.insideNow === 2, `got ${statsA?.insideNow}`);
    check("Dashboard expectedToday strictly counts IST today visits (5, excluding yesterday)", statsA?.expectedToday === 5, `got ${statsA?.expectedToday}`);

    // Legacy v1 emergency rollcall safeCount fix check (post v1 visit, mark SAFE, verify safeCount === 1)
    const v1Visit = await api("/api/v1/visits", {
      method: "POST",
      cookie: cOwnerA,
      body: {
        visitorName: "V1 Guest",
        mobile: "9820033333",
        hostName: "Host",
        status: "checked_in",
        checkinAt: new Date().toISOString(),
        visitEnd: endLater,
      },
    });
    const v1VisitId = v1Visit.json?.visit?.id || v1Visit.json?.data?.id;
    if (v1VisitId) {
      await api("/api/v1/visits/emergency", {
        method: "POST",
        cookie: cOwnerA,
        body: { active: true, markedSafeVisits: [v1VisitId] },
      });
      const v1Emg = await api("/api/v1/visits/emergency", { cookie: cOwnerA });
      check("Legacy /api/v1/visits/emergency rollCall returns safeCount === 1", v1Emg.json?.rollCall?.safeCount === 1, JSON.stringify(v1Emg.json?.rollCall));
    }

    console.log(`\n=== AUDIT SUMMARY: ${passed} passed, ${failed} failed, ${findings.length} architectural/calculation findings ===`);
    for (const f of findings) {
      console.log(`  [${f.severity}] ${f.title}\n     -> ${f.detail}`);
    }
  } finally {
    console.log("\n6. Cleaning up all temporary test DB data...");
    try {
      await pool.query(`DELETE FROM alert_notifications WHERE org_id IN ($1, $2, $3)`, [ORG_A, ORG_B, ORG_UNSUB]).catch(() => {});
      await pool.query(`DELETE FROM vc_access_events WHERE visit_id IN (SELECT id FROM vc_visits WHERE org_id IN ($1, $2, $3))`, [ORG_A, ORG_B, ORG_UNSUB]);
      await pool.query(`DELETE FROM vc_approvals WHERE visit_id IN (SELECT id FROM vc_visits WHERE org_id IN ($1, $2, $3))`, [ORG_A, ORG_B, ORG_UNSUB]);
      await pool.query(`DELETE FROM vc_vehicles WHERE visit_id IN (SELECT id FROM vc_visits WHERE org_id IN ($1, $2, $3))`, [ORG_A, ORG_B, ORG_UNSUB]);
      await pool.query(`DELETE FROM vc_access_passes WHERE visit_id IN (SELECT id FROM vc_visits WHERE org_id IN ($1, $2, $3))`, [ORG_A, ORG_B, ORG_UNSUB]);
      await pool.query(`DELETE FROM vc_visits WHERE org_id IN ($1, $2, $3)`, [ORG_A, ORG_B, ORG_UNSUB]);
      await pool.query(`DELETE FROM vc_visitors WHERE org_id IN ($1, $2, $3)`, [ORG_A, ORG_B, ORG_UNSUB]);
      await pool.query(`DELETE FROM vc_watchlist WHERE org_id IN ($1, $2, $3)`, [ORG_A, ORG_B, ORG_UNSUB]);
      await pool.query(`DELETE FROM vc_settings WHERE org_id IN ($1, $2, $3)`, [ORG_A, ORG_B, ORG_UNSUB]);
      await pool.query(`DELETE FROM vc_subscriptions WHERE org_id IN ($1, $2, $3)`, [ORG_A, ORG_B, ORG_UNSUB]);
      await pool.query(`DELETE FROM cm_permits WHERE id IN ($1, $2)`, [PERMIT_A_ID, PERMIT_EXPIRED_ID]);
      await pool.query(`DELETE FROM property WHERE id IN ($1, $2, $3)`, [PROP_A_1, PROP_A_2_UNLICENSED, PROP_B_1]);
      await pool.query(`DELETE FROM org_kv_store WHERE key LIKE $1 OR key LIKE $2`, [`%${ORG_A}%`, `%${ORG_B}%`]).catch(() => {});
      await pool.query(`DELETE FROM organization_memberships WHERE organization_id IN ($1, $2, $3)`, [ORG_A, ORG_B, ORG_UNSUB]);
      await pool.query(`DELETE FROM client_account WHERE org_id IN ($1, $2, $3)`, [ORG_A, ORG_B, ORG_UNSUB]).catch(() => {});
      await pool.query(`DELETE FROM organizations WHERE id IN ($1, $2, $3)`, [ORG_A, ORG_B, ORG_UNSUB]);
      await pool.query(`DELETE FROM organization WHERE id IN ($1, $2, $3)`, [ORG_A, ORG_B, ORG_UNSUB]).catch(() => {});
      await pool.query(`DELETE FROM users WHERE id IN ($1, $2, $3)`, [USER_A, USER_B, USER_RECEP]);
      await pool.query(`DELETE FROM audit_logs WHERE action LIKE $1`, [`%${ORG_A}%`]);
      await pool.query(`DELETE FROM audit_logs WHERE action LIKE $1`, [`%${ORG_B}%`]);
      console.log("Cleanup complete.");
    } catch (e) {
      console.error("Cleanup warning:", e);
    }
    await pool.end();
  }

  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
