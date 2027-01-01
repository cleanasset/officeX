const { Pool } = require('pg');
require('dotenv').config({ path: '.env.local' });

async function verifyPricingEngine() {
  const connectionString = process.env.ADMIN_DATABASE_URL || process.env.DATABASE_URL;
  if (!connectionString) {
    console.error('No DB connection string found');
    process.exit(1);
  }
  const pool = new Pool({ connectionString, ssl: { rejectUnauthorized: false } });

  try {
    const res = await pool.query(
      "SELECT data FROM system_kv_store WHERE key = 'officex_global_pricing'"
    );
    console.log('Current system_kv_store officex_global_pricing taxConfig:', JSON.stringify(res.rows[0]?.data?.taxConfig, null, 2));

    const calcTax = (basePrice, taxConfig) => {
      const isEnabled = taxConfig?.enabled !== false;
      const rate = isEnabled ? (Number(taxConfig?.gstRatePct) || 18) : 0;
      const mode = taxConfig?.gstMode || 'exclusive';

      let taxable = basePrice;
      let gstAmount = 0;
      let grossTotal = basePrice;

      if (!isEnabled || rate === 0) {
        return { taxable: basePrice, gstAmount: 0, grossTotal: basePrice, rate: 0, mode, gstApplied: false };
      }

      if (mode === 'inclusive') {
        taxable = Math.round((basePrice / (1 + rate / 100)) * 100) / 100;
        gstAmount = Math.round((basePrice - taxable) * 100) / 100;
        grossTotal = basePrice;
      } else {
        taxable = basePrice;
        gstAmount = Math.round(((basePrice * rate) / 100) * 100) / 100;
        grossTotal = taxable + gstAmount;
      }
      return { taxable, gstAmount, grossTotal, rate, mode, gstApplied: true };
    };

    console.log('\n--- Simulation 1: GST Enabled (18% Exclusive) on ₹19,999 (CAFM Essentials) ---');
    console.log(calcTax(19999, { enabled: true, gstRatePct: 18, gstMode: 'exclusive' }));

    console.log('\n--- Simulation 2: GST Disabled / Zero GST (0%) on ₹19,999 ---');
    console.log(calcTax(19999, { enabled: false, gstRatePct: 18, gstMode: 'exclusive' }));

    console.log('\n--- Simulation 3: GST Inclusive (18%) on ₹19,999 ---');
    console.log(calcTax(19999, { enabled: true, gstRatePct: 18, gstMode: 'inclusive' }));

    console.log('\n--- Simulation 4: Marketplace Hot Desk (₹7,999) Exclusive GST ---');
    console.log(calcTax(7999, { enabled: true, gstRatePct: 18, gstMode: 'exclusive' }));

  } catch (err) {
    console.error('Error during test:', err);
  } finally {
    await pool.end();
  }
}

verifyPricingEngine();
