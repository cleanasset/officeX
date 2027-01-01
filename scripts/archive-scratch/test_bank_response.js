const http = require('http');

async function testNetbanking() {
  const { Pool } = require('pg');
  require('dotenv').config({ path: '.env.local' });
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
  });

  try {
    const res = await pool.query("SELECT * FROM system_kv_store WHERE key = 'officex_landlord_bank_details'");
    console.log("KV Store bank details:", res.rows[0]);
    const be = await pool.query("SELECT id, legal_name, bank_name, bank_account_number, bank_ifsc FROM billing_entities WHERE bank_account_number IS NOT NULL LIMIT 1");
    console.log("Billing entity bank details:", be.rows[0]);
  } finally {
    await pool.end();
  }
}

testNetbanking().catch(console.error);
