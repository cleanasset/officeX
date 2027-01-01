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

async function inspectAll() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
  });

  const orgIds = EMAILS.map(getDeterministicOrgId);
  const clientIds = EMAILS.map(getDeterministicClientAccountId);

  console.log("Org IDs:", orgIds);
  console.log("Client IDs:", clientIds);

  // List all tables that have org_id column
  const orgTablesRes = await pool.query(`
    SELECT table_name 
    FROM information_schema.columns 
    WHERE column_name = 'org_id' AND table_schema = 'public'
  `);
  console.log("Tables with org_id:", orgTablesRes.rows.map(r => r.table_name));

  // List all tables that have email column
  const emailTablesRes = await pool.query(`
    SELECT table_name, column_name 
    FROM information_schema.columns 
    WHERE column_name LIKE '%email%' AND table_schema = 'public'
  `);
  console.log("Tables with email columns:", emailTablesRes.rows);

  // Find user IDs in users table
  const userRows = await pool.query("SELECT id, email FROM users WHERE LOWER(email) = ANY($1)", [EMAILS]);
  console.log("Users in users table:", userRows.rows);
  const userIds = userRows.rows.map(u => u.id);

  // Check counts in all related tables
  for (const row of orgTablesRes.rows) {
    const table = row.table_name;
    try {
      const res = await pool.query(`SELECT count(*) FROM "${table}" WHERE org_id = ANY($1)`, [orgIds]);
      if (parseInt(res.rows[0].count) > 0) {
        console.log(` - ${table}: ${res.rows[0].count} rows match org_id`);
      }
    } catch (e) {
      console.log(` - error querying ${table}:`, e.message);
    }
  }

  // Check tables with email
  for (const row of emailTablesRes.rows) {
    const table = row.table_name;
    const col = row.column_name;
    try {
      const res = await pool.query(`SELECT count(*) FROM "${table}" WHERE LOWER("${col}") = ANY($1)`, [EMAILS]);
      if (parseInt(res.rows[0].count) > 0) {
        console.log(` - ${table}.${col}: ${res.rows[0].count} rows match email`);
      }
    } catch (e) {
      console.log(` - error querying ${table}.${col}:`, e.message);
    }
  }

  // Check user_subscriptions and kv_store
  const subRes = await pool.query("SELECT count(*) FROM user_subscriptions WHERE LOWER(email) = ANY($1)", [EMAILS]);
  console.log(` - user_subscriptions: ${subRes.rows[0].count} rows`);

  await pool.end();
}

inspectAll().catch(console.error);
