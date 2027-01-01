import crypto from "node:crypto";
import { Pool } from "pg";
import { signSessionToken } from "../src/lib/auth-server";
import {
  ensureTenantOrgRecord,
  getDeterministicClientAccountId,
  getDeterministicOrgId,
  getDeterministicUserId,
} from "../src/lib/rent-roll/ensure-org";

const BASE = "http://127.0.0.1:3000";
const RUN_ID = `vext_${Date.now()}`;
const EMAIL = `${RUN_ID}@qa-visitor.test`;
const ORG_ID = getDeterministicOrgId(EMAIL);
const USER_ID = getDeterministicUserId(EMAIL);
const PROP_ID = crypto.randomUUID();

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail?: string) {
  if (ok) {
    passed++;
    console.log(`  [PASS] ${name}${detail ? ` (${detail})` : ""}`);
  } else {
    failed++;
    console.error(`  [FAIL] ${name} -> ${detail || "failed"}`);
  }
}

async function waitForServer() {
  for (let i = 0; i < 30; i++) {
    try {
      const r = await fetch(`${BASE}/api/vc/pass/nonexistent_probe_123456`);
      if (r.status > 0) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error("Server not ready");
}

async function api(path: string, cookie: string, method = "GET", body?: any) {
  const headers: Record<string, string> = { cookie };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (method !== "GET") headers["origin"] = BASE;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

async function main() {
  await waitForServer();
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const clientId = getDeterministicClientAccountId(EMAIL);
  try {
    await ensureTenantOrgRecord(ORG_ID, clientId, EMAIL);
    await pool.query(
      `INSERT INTO users (id, email, password_hash, full_name, role) VALUES ($1, $2, '$2b$10$qaDummyHashPlaceholder00000000000000000000000000000', 'Extra QA Owner', 'owner') ON CONFLICT (id) DO NOTHING`,
      [USER_ID, EMAIL]
    );
    await pool.query(
      `INSERT INTO vc_subscriptions (org_id, org_name, plan_name, status, amount, ends_at) VALUES ($1, $2, 'Speed-Gate Pro (1 building)', 'active', 2999, NOW() + interval '30 days')`,
      [ORG_ID, `${RUN_ID} Org`]
    );
    await pool.query(
      `INSERT INTO property (id, org_id, client_account_id, property_code, property_name, property_type, city, address, total_leasable_area_sqft) VALUES ($1, $2, $3, 'EXT1', 'Edge Case Tower', 'office', 'Mumbai', 'BKC', 10000)`,
      [PROP_ID, ORG_ID, clientId]
    );
    await pool.query(
      `INSERT INTO vc_settings (org_id, approval_rules) VALUES ($1, $2::jsonb) ON CONFLICT (org_id) DO UPDATE SET approval_rules = EXCLUDED.approval_rules`,
      [ORG_ID, JSON.stringify({ visitor_property_ids: [PROP_ID], visitor_licensed_building_count: 1, require_host_approval_walkin: true })]
    );

    const cookie = `officex_session_token=${encodeURIComponent(signSessionToken({ email: EMAIL, roleKey: "owner", isSuperAdmin: false }))}`;

    // 1. Recurring weekdays series + cancel_series
    const start = new Date();
    const end = new Date(start.getTime() + 2 * 60 * 60 * 1000);
    const until = new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const rec = await api("/api/vc/visitors", cookie, "POST", {
      name: "Recurring Vendor",
      mobile: "9811112222",
      hostName: "Extra QA Owner",
      propertyId: PROP_ID,
      visitStart: start.toISOString(),
      visitEnd: end.toISOString(),
      recurrenceRule: "weekdays",
      recurrenceUntil: until,
    });
    check("Recurring weekday series created (>= 3 occurrences)", rec.status === 200 && (rec.json?.data?.occurrenceCount || 0) >= 3, `count=${rec.json?.data?.occurrenceCount}`);
    const cancelSeries = await api("/api/vc/visitors", cookie, "PATCH", {
      visitId: rec.json.data.visitId,
      action: "cancel_series",
      reason: "Schedule paused",
    });
    check("Cancel recurring series succeeds (200)", cancelSeries.status === 200 && cancelSeries.json?.success);
    const checkCancelled = await api("/api/vc/visitors/check-in", cookie, "POST", {
      visitId: rec.json.data.visitId,
    });
    check("Cancelled recurring pass rejected on check-in (VISIT_CANCELLED)", checkCancelled.status === 403 && checkCancelled.json?.clearance === "VISIT_CANCELLED");

    // 2. Approvals: reject reason required + delegate + modify + extend exact +45m math
    const pendingV = await api("/api/vc/visitors", cookie, "POST", {
      name: "WalkIn Edge",
      mobile: "9811113333",
      hostName: "Extra QA Owner",
      propertyId: PROP_ID,
      isWalkIn: true,
      visitStart: start.toISOString(),
      visitEnd: end.toISOString(),
    });
    const pvId = pendingV.json?.data?.visitId;
    const rejNoReason = await api("/api/vc/visitors/approvals", cookie, "POST", {
      visitId: pvId,
      decision: "rejected",
      requireRejectReason: true,
      reason: "",
    });
    check("Reject with requireRejectReason=true rejects empty reason (400)", rejNoReason.status === 400);

    const delegateRes = await api("/api/vc/visitors/approvals", cookie, "POST", {
      visitId: pvId,
      decision: "delegated",
      delegatedToEmail: "backup@example.com",
      delegatedToName: "Backup Host",
      reason: "In meeting",
    });
    check("Delegate approval succeeds (200)", delegateRes.status === 200);

    const newEnd = new Date(end.getTime() + 60 * 60 * 1000);
    const modRes = await api("/api/vc/visitors/approvals", cookie, "POST", {
      visitId: pvId,
      decision: "modified",
      floor: "Floor 9",
      visitEnd: newEnd.toISOString(),
      reason: "Moved to 9th floor",
    });
    check("Modify approval updates window/floor (200)", modRes.status === 200);

    const appOk = await api("/api/vc/visitors/approvals", cookie, "POST", {
      visitId: pvId,
      decision: "approved",
      reason: "Approved now",
    });
    check("Approve pending visit (200)", appOk.status === 200);

    const ciOk = await api("/api/vc/visitors/check-in", cookie, "POST", { visitId: pvId });
    check("Check-in modified & approved visit (200)", ciOk.status === 200);

    // Extend exact +45 mins math
    const ext45 = await api("/api/vc/visitors/extend", cookie, "POST", {
      visitId: pvId,
      extraMinutes: 45,
      reason: "Extending by 45 mins",
    });
    const shiftedDiff = Math.round((new Date(ext45.json?.data?.visitEnd).getTime() - newEnd.getTime()) / 60000);
    check("Extend +45m shifts visitEnd by exact 45 minutes", ext45.status === 200 && shiftedDiff === 45, `diff=${shiftedDiff}m`);

    // 3. Access-events idempotency (in -> duplicate in idempotent=true -> out -> duplicate out idempotent=true)
    const aeIn = await api("/api/vc/access-events", cookie, "POST", {
      visitId: pvId,
      direction: "in",
      accessPoint: "Optical Gate 2",
    });
    check("Access event IN idempotent when already checked_in within/with key", aeIn.status === 200 && aeIn.json?.idempotent === true);
    const aeOut = await api("/api/vc/access-events", cookie, "POST", {
      visitId: pvId,
      direction: "out",
      accessPoint: "Optical Gate 2",
    });
    check("Access event OUT checks visitor out (200)", aeOut.status === 200 && aeOut.json?.data?.status === "checked_out");
    const aeOutDup = await api("/api/vc/access-events", cookie, "POST", {
      visitId: pvId,
      direction: "out",
      accessPoint: "Optical Gate 2",
    });
    check("Second access event OUT returns idempotent=true", aeOutDup.status === 200 && aeOutDup.json?.idempotent === true);

    // 4. Delivery log + PATCH deliveryStatus + Settings + Retention Dry-Run
    const deliv = await api("/api/vc/visitors", cookie, "POST", {
      name: "BlueDart Courier",
      company: "BlueDart",
      mobile: "9811114444",
      visitorType: "delivery",
      propertyId: PROP_ID,
      hostName: "Mailroom",
      visitStart: start.toISOString(),
      visitEnd: end.toISOString(),
    });
    check("Delivery registered (200)", deliv.status === 200);
    const delivPatch = await api("/api/vc/visitors", cookie, "PATCH", {
      visitId: deliv.json.data.visitId,
      deliveryStatus: "delivered",
      reason: "Handed to mailroom",
    });
    check("Delivery status PATCH logged (200)", delivPatch.status === 200);

    const setRes = await api("/api/vc/settings", cookie, "POST", { retentionDays: 180 });
    check("Visitor settings saved (200)", setRes.status === 200 && setRes.json?.data?.retentionDays === 180);

    const retRes = await api("/api/vc/settings/retention", cookie, "POST", { retentionDays: 180, dryRun: true });
    check("Retention dryRun succeeds (200)", retRes.status === 200 && retRes.json?.dryRun === true && retRes.json?.eligibleCount === 0);

    // 5. Public /api/vc/visitors reject test check (create & reject revokes pass)
    const rejTarget = await api("/api/vc/visitors", cookie, "POST", {
      name: "Reject Pass Target",
      mobile: "9811115555",
      hostName: "Extra QA Owner",
      propertyId: PROP_ID,
      requiresApproval: true,
      visitStart: start.toISOString(),
      visitEnd: end.toISOString(),
    });
    const rejRes = await api("/api/vc/visitors/approvals", cookie, "POST", {
      visitId: rejTarget.json.data.visitId,
      decision: "rejected",
      reason: "Cancelled meeting",
    });
    check("Reject revokes pass (200)", rejRes.status === 200);
    const pubRej = await fetch(`${BASE}/api/vc/pass/${encodeURIComponent(rejTarget.json.data.qrToken)}`);
    const pubRejJson = await pubRej.json();
    check("Rejected visit public pass shows revoked/denied", pubRejJson?.data?.passStatus === "revoked" && pubRejJson?.data?.visitStatus === "denied");

    console.log(`\n=== EXTRA EDGE SUMMARY: ${passed} passed, ${failed} failed ===`);
  } finally {
    await pool.query(`DELETE FROM alert_notifications WHERE org_id = $1`, [ORG_ID]).catch(() => {});
    await pool.query(`DELETE FROM vc_access_events WHERE visit_id IN (SELECT id FROM vc_visits WHERE org_id = $1)`, [ORG_ID]).catch(() => {});
    await pool.query(`DELETE FROM vc_approvals WHERE visit_id IN (SELECT id FROM vc_visits WHERE org_id = $1)`, [ORG_ID]).catch(() => {});
    await pool.query(`DELETE FROM vc_vehicles WHERE visit_id IN (SELECT id FROM vc_visits WHERE org_id = $1)`, [ORG_ID]).catch(() => {});
    await pool.query(`DELETE FROM vc_access_passes WHERE visit_id IN (SELECT id FROM vc_visits WHERE org_id = $1)`, [ORG_ID]).catch(() => {});
    await pool.query(`DELETE FROM vc_visits WHERE org_id = $1`, [ORG_ID]).catch(() => {});
    await pool.query(`DELETE FROM vc_visitors WHERE org_id = $1`, [ORG_ID]).catch(() => {});
    await pool.query(`DELETE FROM vc_settings WHERE org_id = $1`, [ORG_ID]).catch(() => {});
    await pool.query(`DELETE FROM vc_subscriptions WHERE org_id = $1`, [ORG_ID]).catch(() => {});
    await pool.query(`DELETE FROM property WHERE org_id = $1`, [ORG_ID]).catch(() => {});
    await pool.query(`DELETE FROM client_account WHERE org_id = $1`, [ORG_ID]).catch(() => {});
    await pool.query(`DELETE FROM organizations WHERE id = $1`, [ORG_ID]).catch(() => {});
    await pool.query(`DELETE FROM organization WHERE id = $1`, [ORG_ID]).catch(() => {});
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER_ID]).catch(() => {});
    await pool.query(`DELETE FROM audit_logs WHERE action LIKE $1`, [`%${ORG_ID}%`]).catch(() => {});
    await pool.end();
  }
  if (failed > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
