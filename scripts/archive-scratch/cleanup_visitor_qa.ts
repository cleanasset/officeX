import "../src/db";
import fs from "node:fs";
import path from "node:path";
import { Pool } from "pg";

async function run() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const orgs = await pool.query(`SELECT id FROM organizations WHERE slug LIKE 'vcui_%' OR slug LIKE 'vqa_%'`);
  for (const r of orgs.rows) {
    const oid = r.id;
    await pool.query(`DELETE FROM alert_notifications WHERE org_id = $1`, [oid]).catch(() => {});
    await pool.query(`DELETE FROM vc_access_events WHERE visit_id IN (SELECT id FROM vc_visits WHERE org_id = $1)`, [oid]).catch(() => {});
    await pool.query(`DELETE FROM vc_approvals WHERE visit_id IN (SELECT id FROM vc_visits WHERE org_id = $1)`, [oid]).catch(() => {});
    await pool.query(`DELETE FROM vc_vehicles WHERE visit_id IN (SELECT id FROM vc_visits WHERE org_id = $1)`, [oid]).catch(() => {});
    await pool.query(`DELETE FROM vc_access_passes WHERE visit_id IN (SELECT id FROM vc_visits WHERE org_id = $1)`, [oid]).catch(() => {});
    await pool.query(`DELETE FROM vc_visits WHERE org_id = $1`, [oid]).catch(() => {});
    await pool.query(`DELETE FROM vc_visitors WHERE org_id = $1`, [oid]).catch(() => {});
    await pool.query(`DELETE FROM vc_watchlist WHERE org_id = $1`, [oid]).catch(() => {});
    await pool.query(`DELETE FROM vc_settings WHERE org_id = $1`, [oid]).catch(() => {});
    await pool.query(`DELETE FROM vc_subscriptions WHERE org_id = $1`, [oid]).catch(() => {});
    await pool.query(`DELETE FROM property WHERE org_id = $1`, [oid]).catch(() => {});
    await pool.query(`DELETE FROM organization_memberships WHERE organization_id = $1`, [oid]).catch(() => {});
    await pool.query(`DELETE FROM client_account WHERE org_id = $1`, [oid]).catch(() => {});
    await pool.query(`DELETE FROM organizations WHERE id = $1`, [oid]).catch(() => {});
    await pool.query(`DELETE FROM organization WHERE id = $1`, [oid]).catch(() => {});
    await pool.query(`DELETE FROM audit_logs WHERE action LIKE $1`, [`%${oid}%`]).catch(() => {});
  }
  await pool.query(`DELETE FROM users WHERE email LIKE 'vcui_%@qa-visitor.test' OR email LIKE 'vqa_%@qa-visitor.test'`).catch(() => {});
  console.log("Cleaned orgs:", orgs.rows.length);
  await pool.end();

  const scratch = path.join(process.cwd(), "scratch");
  for (const f of fs.readdirSync(scratch)) {
    if (f.startsWith(".edge_tmp_")) {
      fs.rmSync(path.join(scratch, f), { recursive: true, force: true });
      console.log("Removed", f);
    }
  }
}

run();
