const { Pool } = require('pg');
require('dotenv').config({ path: '.env.local' });

async function verifyPerItemGstStorage() {
  const connectionString = process.env.ADMIN_DATABASE_URL || process.env.DATABASE_URL;
  const pool = new Pool({ connectionString, ssl: { rejectUnauthorized: false } });

  try {
    const res = await pool.query(
      "SELECT data FROM system_kv_store WHERE key = 'officex_global_pricing'"
    );
    const config = res.rows[0]?.data;
    console.log('Current Tax Config in DB:');
    console.log(JSON.stringify(config.taxConfig, null, 2));

    // Test updating itemOverrides
    const testOverrides = {
      hotDesk: { enabled: true, gstRatePct: 18, gstMode: 'exclusive' },
      dayPass: { enabled: false, gstRatePct: 0, gstMode: 'exclusive' },
      cafmEssentials: { enabled: true, gstRatePct: 18, gstMode: 'inclusive' },
      rentRollStarter: { enabled: false, gstRatePct: 0, gstMode: 'exclusive' },
    };

    config.taxConfig = {
      ...config.taxConfig,
      itemOverrides: {
        ...(config.taxConfig?.itemOverrides || {}),
        ...testOverrides,
      }
    };

    await pool.query(
      "UPDATE system_kv_store SET data = $1, updated_at = NOW() WHERE key = 'officex_global_pricing'",
      [JSON.stringify(config)]
    );

    // Read back
    const verifyRes = await pool.query(
      "SELECT data FROM system_kv_store WHERE key = 'officex_global_pricing'"
    );
    console.log('\nVerified Saved Item Overrides from DB:');
    console.log(JSON.stringify(verifyRes.rows[0]?.data?.taxConfig?.itemOverrides, null, 2));

  } catch (err) {
    console.error('Error:', err);
  } finally {
    await pool.end();
  }
}

verifyPerItemGstStorage();
