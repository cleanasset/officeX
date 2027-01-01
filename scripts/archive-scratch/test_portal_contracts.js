const { Client } = require('pg');
require('dotenv').config({ path: '.env.local' });
const client = new Client({ connectionString: process.env.DATABASE_URL });
async function check() {
  await client.connect();

  // Test full contracts query from summary route
  const contractsQuery = `
    SELECT 
      c.id,
      c.contract_code,
      c.contract_status,
      c.start_date,
      c.end_date,
      c.deposit_amount_inr,
      c.lock_in_period_days,
      c.notice_period_days,
      c.remarks,
      s.space_name,
      s.space_code,
      s.chargeable_area_sqft,
      b.building_name,
      p.id as property_id,
      p.property_name,
      p.total_leasable_area_sqft
    FROM contract c
    JOIN space s ON c.space_id = s.id AND s.deleted_at IS NULL
    JOIN building b ON s.building_id = b.id AND b.deleted_at IS NULL
    JOIN property p ON b.property_id = p.id AND p.deleted_at IS NULL
    WHERE c.occupant_id = '5471e9c8-127f-46e6-a3fa-cf9baf39bcea'
      AND c.deleted_at IS NULL
      AND c.contract_status != 'terminated';
  `;
  const res = await client.query(contractsQuery);
  console.log('PORTAL CONTRACTS FOUND:', res.rows);

  await client.end();
}
check().catch(console.error);
