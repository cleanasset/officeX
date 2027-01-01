const { Client } = require('pg');
require('dotenv').config({ path: '.env.local' });
const client = new Client({ connectionString: process.env.DATABASE_URL });
async function check() {
  await client.connect();
  const q = `
    SELECT 
      o.id as occupant_id,
      o.occupant_name,
      o.email,
      o.phone,
      c.id as contract_id,
      c.contract_code,
      c.contract_status,
      s.space_name,
      b.building_name,
      p.id as property_id,
      p.property_name,
      p.total_leasable_area_sqft
    FROM occupant o
    LEFT JOIN contract c ON c.occupant_id = o.id AND c.deleted_at IS NULL AND c.contract_status != 'terminated'
    LEFT JOIN space s ON c.space_id = s.id AND s.deleted_at IS NULL
    LEFT JOIN building b ON s.building_id = b.id AND b.deleted_at IS NULL
    LEFT JOIN property p ON b.property_id = p.id AND p.deleted_at IS NULL
    WHERE o.deleted_at IS NULL AND o.occupant_name ILIKE '%scalezix%';
  `;
  const res = await client.query(q);
  console.log('PORTAL SUMMARY QUERY RESULT:', res.rows);
  await client.end();
}
check().catch(console.error);
