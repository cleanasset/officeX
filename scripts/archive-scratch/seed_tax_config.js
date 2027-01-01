const { Pool } = require('pg');
require('dotenv').config({ path: '.env.local' });

async function seedTaxConfig() {
  const connectionString = process.env.ADMIN_DATABASE_URL || process.env.DATABASE_URL;
  const pool = new Pool({ connectionString, ssl: { rejectUnauthorized: false } });

  try {
    const res = await pool.query(
      "SELECT data FROM system_kv_store WHERE key = 'officex_global_pricing'"
    );

    if (res.rows.length > 0 && res.rows[0].data) {
      const current = res.rows[0].data;
      if (!current.taxConfig) {
        current.taxConfig = {
          enabled: true,
          gstMode: "exclusive",
          gstRatePct: 18,
          sacCode: "997212",
        };
        await pool.query(
          "UPDATE system_kv_store SET data = $1, updated_at = NOW() WHERE key = 'officex_global_pricing'",
          [JSON.stringify(current)]
        );
        console.log('Successfully updated officex_global_pricing with default taxConfig!');
      } else {
        console.log('taxConfig already exists:', current.taxConfig);
      }
    }
  } catch (err) {
    console.error('Error:', err);
  } finally {
    await pool.end();
  }
}

seedTaxConfig();
