const { Pool } = require('pg');
require('dotenv').config({ path: '.env.local' });

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

async function main() {
  try {
    const be = await pool.query('SELECT id, legal_name, bank_name, bank_account_number, bank_ifsc, org_id FROM billing_entities');
    console.log('Billing Entities:', be.rows);

    const kv = await pool.query("SELECT * FROM system_kv_store WHERE key LIKE '%bank%'");
    console.log('KV Store:', kv.rows);

    const props = await pool.query('SELECT id, property_name, org_id, deleted_at FROM property WHERE deleted_at IS NULL');
    console.log('Active Properties:', props.rows);
  } catch (err) {
    console.error(err);
  } finally {
    await pool.end();
  }
}

main();
