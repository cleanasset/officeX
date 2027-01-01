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

async function inspect() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
  });

  const supabaseAdmin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
  );

  console.log('=== Checking Supabase Auth Users ===');
  const { data: usersData, error: usersErr } = await supabaseAdmin.auth.admin.listUsers();
  if (usersErr) {
    console.error('Supabase listUsers error:', usersErr);
  } else {
    const matchedUsers = usersData.users.filter(u => EMAILS.includes((u.email || '').toLowerCase()));
    console.log(`Found ${matchedUsers.length} Supabase Auth users:`);
    matchedUsers.forEach(u => console.log(` - ID: ${u.id}, Email: ${u.email}, Created: ${u.created_at}`));
  }

  console.log('\n=== Checking Database Tables ===');
  for (const email of EMAILS) {
    const orgId = getDeterministicOrgId(email);
    const clientId = getDeterministicClientAccountId(email);
    console.log(`\nEmail: ${email}`);
    console.log(`OrgId: ${orgId}, ClientId: ${clientId}`);

    // Check users table
    const usersRes = await pool.query("SELECT id, email, role FROM users WHERE LOWER(email) = $1", [email.toLowerCase()]);
    console.log(` - users table rows:`, usersRes.rows);

    // Check properties
    const propRes = await pool.query("SELECT id, property_name, org_id FROM property WHERE org_id = $1", [orgId]);
    console.log(` - property table rows (${propRes.rows.length}):`, propRes.rows.map(p => ({ id: p.id, name: p.property_name })));

    // Check occupants
    const occRes = await pool.query("SELECT id, legal_name, email, org_id FROM occupant WHERE LOWER(email) = $1 OR org_id = $2", [email.toLowerCase(), orgId]);
    console.log(` - occupant table rows (${occRes.rows.length}):`, occRes.rows);

    // Check contracts
    const contRes = await pool.query("SELECT id, contract_code, org_id FROM contract WHERE org_id = $1", [orgId]);
    console.log(` - contract table rows (${contRes.rows.length}):`, contRes.rows.map(c => ({ id: c.id, code: c.contract_code })));

    // Check billing entities
    const beRes = await pool.query("SELECT id, legal_name, org_id FROM billing_entities WHERE org_id = $1", [orgId]);
    console.log(` - billing_entities rows (${beRes.rows.length}):`, beRes.rows);

    // Check subscriptions
    const subRes = await pool.query("SELECT id, user_id, email, plan_name, status FROM user_subscriptions WHERE LOWER(email) = $1", [email.toLowerCase()]);
    console.log(` - user_subscriptions rows:`, subRes.rows);

    // Check organization
    const orgRes = await pool.query("SELECT id, name FROM organization WHERE id = $1", [orgId]);
    console.log(` - organization rows:`, orgRes.rows);
  }

  await pool.end();
}

inspect().catch(console.error);
