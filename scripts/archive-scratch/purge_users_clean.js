const { Pool } = require('pg');
const { createClient } = require('@supabase/supabase-js');
const crypto = require('crypto');
require('dotenv').config({ path: '.env.local' });

function getDeterministicOrgId(email) {
  const clean = email.trim().toLowerCase();
  const hash = crypto.createHash("sha256").update(`officex-org:${clean}`).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

function getDeterministicClientAccountId(email) {
  const clean = email.trim().toLowerCase();
  const hash = crypto.createHash("sha256").update(`officex-client:${clean}`).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

const EMAILS = [
  'jiyapatel181224@gmail.com',
  'jiya.d.patel@tsuniv.edu.in',
  'jiya@scalezix.com'
];

async function purgeAll() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
  });

  const supabaseAdmin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
  );

  const orgIds = EMAILS.map(getDeterministicOrgId);
  const clientIds = EMAILS.map(getDeterministicClientAccountId);

  console.log("Target Emails:", EMAILS);
  console.log("Target Org IDs:", orgIds);

  async function safeDelete(name, query, params) {
    try {
      const res = await pool.query(query, params);
      console.log(`[OK] ${name}: deleted ${res.rowCount} rows`);
    } catch (err) {
      console.log(`[SKIP/WARN] ${name}: ${err.message}`);
    }
  }

  console.log("\n--- Deleting Database Records ---");

  // 1. Payment Allocations & Collections
  await safeDelete("payment_allocation", `DELETE FROM payment_allocation WHERE org_id = ANY($1)`, [orgIds]);
  await safeDelete("deposit_transactions", `DELETE FROM deposit_transactions WHERE org_id = ANY($1)`, [orgIds]);
  await safeDelete("collections", `DELETE FROM collections WHERE org_id = ANY($1)`, [orgIds]);
  await safeDelete("payment", `DELETE FROM payment WHERE org_id = ANY($1)`, [orgIds]);

  // 2. Disputes & Adjustments
  await safeDelete("dispute", `DELETE FROM dispute WHERE org_id = ANY($1)`, [orgIds]);
  await safeDelete("adjustment_notes", `DELETE FROM adjustment_notes WHERE org_id = ANY($1)`, [orgIds]);

  // 3. Invoices & Lines
  await safeDelete("invoice_line", `DELETE FROM invoice_line WHERE org_id = ANY($1)`, [orgIds]);
  await safeDelete("invoices", `DELETE FROM invoices WHERE org_id = ANY($1)`, [orgIds]);

  // 4. Contract Children
  await safeDelete("contract_clause", `DELETE FROM contract_clause WHERE org_id = ANY($1)`, [orgIds]);
  await safeDelete("contract_document", `DELETE FROM contract_document WHERE org_id = ANY($1)`, [orgIds]);
  await safeDelete("rent_step", `DELETE FROM rent_step WHERE org_id = ANY($1)`, [orgIds]);
  await safeDelete("concession", `DELETE FROM concession WHERE org_id = ANY($1)`, [orgIds]);
  await safeDelete("contract_charge", `DELETE FROM contract_charge WHERE org_id = ANY($1)`, [orgIds]);
  await safeDelete("contract_space", `DELETE FROM contract_space WHERE org_id = ANY($1)`, [orgIds]);

  // 5. Contracts & Leases
  await safeDelete("contract", `DELETE FROM contract WHERE org_id = ANY($1)`, [orgIds]);
  await safeDelete("leases", `DELETE FROM leases WHERE org_id = ANY($1)`, [orgIds]);

  // 6. Spaces, Buildings & Properties
  await safeDelete("space", `DELETE FROM space WHERE org_id = ANY($1)`, [orgIds]);
  await safeDelete("building", `DELETE FROM building WHERE org_id = ANY($1)`, [orgIds]);
  await safeDelete("property", `DELETE FROM property WHERE org_id = ANY($1)`, [orgIds]);
  await safeDelete("properties", `DELETE FROM properties WHERE org_id = ANY($1)`, [orgIds]);

  // 7. Metering & Utilities
  await safeDelete("meter_readings", `DELETE FROM meter_readings WHERE org_id = ANY($1)`, [orgIds]);
  await safeDelete("meters", `DELETE FROM meters WHERE org_id = ANY($1)`, [orgIds]);
  await safeDelete("tariffs", `DELETE FROM tariffs WHERE org_id = ANY($1)`, [orgIds]);

  // 8. CAM Pools & Billing Runs
  await safeDelete("cam_pools", `DELETE FROM cam_pools WHERE org_id = ANY($1)`, [orgIds]);
  await safeDelete("billing_runs", `DELETE FROM billing_runs WHERE org_id = ANY($1)`, [orgIds]);

  // 9. Occupants & Tenants
  await safeDelete("occupant", `DELETE FROM occupant WHERE org_id = ANY($1) OR LOWER(email) = ANY($2)`, [orgIds, EMAILS]);
  await safeDelete("tenants", `DELETE FROM tenants WHERE org_id = ANY($1) OR LOWER(contact_email) = ANY($2)`, [orgIds, EMAILS]);

  // 10. Deals
  await safeDelete("deal", `DELETE FROM deal WHERE org_id = ANY($1)`, [orgIds]);
  await safeDelete("deals", `DELETE FROM deals WHERE org_id = ANY($1) OR LOWER(contact_email) = ANY($2)`, [orgIds, EMAILS]);

  // 11. Billing Entities
  await safeDelete("billing_entities", `DELETE FROM billing_entities WHERE org_id = ANY($1)`, [orgIds]);
  await safeDelete("billing_entity", `DELETE FROM billing_entity WHERE org_id = ANY($1) OR LOWER(email) = ANY($2)`, [orgIds, EMAILS]);

  // 12. Client Accounts
  await safeDelete("client_account", `DELETE FROM client_account WHERE org_id = ANY($1) OR id = ANY($2)`, [orgIds, clientIds]);
  await safeDelete("client_accounts", `DELETE FROM client_accounts WHERE org_id = ANY($1) OR id = ANY($2) OR LOWER(contact_email) = ANY($3)`, [orgIds, clientIds, EMAILS]);

  // 13. Other Modules
  await safeDelete("rent_roll_snapshots", `DELETE FROM rent_roll_snapshots WHERE org_id = ANY($1)`, [orgIds]);
  await safeDelete("rent_roll_configurations", `DELETE FROM rent_roll_configurations WHERE org_id = ANY($1)`, [orgIds]);
  await safeDelete("task", `DELETE FROM task WHERE org_id = ANY($1)`, [orgIds]);
  await safeDelete("alert_notifications", `DELETE FROM alert_notifications WHERE org_id = ANY($1)`, [orgIds]);
  await safeDelete("expenses", `DELETE FROM expenses WHERE org_id = ANY($1)`, [orgIds]);
  await safeDelete("owner_statements", `DELETE FROM owner_statements WHERE org_id = ANY($1)`, [orgIds]);

  // 14. Organizations
  await safeDelete("organization", `DELETE FROM organization WHERE id = ANY($1)`, [orgIds]);
  await safeDelete("organizations", `DELETE FROM organizations WHERE id = ANY($1)`, [orgIds]);

  // 15. User Subscriptions & Users
  await safeDelete("user_subscriptions", `DELETE FROM user_subscriptions WHERE LOWER(email) = ANY($1)`, [EMAILS]);
  await safeDelete("users", `DELETE FROM users WHERE LOWER(email) = ANY($1)`, [EMAILS]);

  // 16. Purge from Supabase Auth
  console.log("\n--- Purging Supabase Auth Users ---");
  const { data: usersData, error: listErr } = await supabaseAdmin.auth.admin.listUsers();
  if (listErr) {
    console.error("Error listing Supabase Auth users:", listErr);
  } else {
    const toDelete = usersData.users.filter(u => EMAILS.includes((u.email || '').toLowerCase()));
    console.log(`Found ${toDelete.length} Supabase Auth accounts to delete.`);
    for (const su of toDelete) {
      const { error: delErr } = await supabaseAdmin.auth.admin.deleteUser(su.id);
      if (delErr) {
        console.error(`Error deleting Supabase Auth user ${su.email} (${su.id}):`, delErr);
      } else {
        console.log(`[DELETED] Supabase Auth user: ${su.email} (${su.id})`);
      }
    }
  }

  // 17. Final Verification
  console.log("\n--- Final Verification ---");
  const checkUsers = await pool.query("SELECT email FROM users WHERE LOWER(email) = ANY($1)", [EMAILS]);
  console.log("Remaining users in DB:", checkUsers.rows.length);

  const checkProps = await pool.query("SELECT id, property_name FROM property WHERE org_id = ANY($1)", [orgIds]);
  console.log("Remaining properties in DB:", checkProps.rows.length);

  const checkOccs = await pool.query("SELECT id FROM occupant WHERE org_id = ANY($1)", [orgIds]);
  console.log("Remaining occupants in DB:", checkOccs.rows.length);

  const checkConts = await pool.query("SELECT id FROM contract WHERE org_id = ANY($1)", [orgIds]);
  console.log("Remaining contracts in DB:", checkConts.rows.length);

  const checkInvs = await pool.query("SELECT id FROM invoices WHERE org_id = ANY($1)", [orgIds]);
  console.log("Remaining invoices in DB:", checkInvs.rows.length);

  const { data: finalAuthUsers } = await supabaseAdmin.auth.admin.listUsers();
  const remainingAuth = (finalAuthUsers?.users || []).filter(u => EMAILS.includes((u.email || '').toLowerCase()));
  console.log("Remaining Supabase Auth users:", remainingAuth.length);

  await pool.end();
  console.log("\n🎉 PURGE COMPLETE! CLEAN SLATE READY FOR TESTING.");
}

purgeAll().catch(console.error);
