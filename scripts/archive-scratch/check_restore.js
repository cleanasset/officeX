const { Client } = require('pg');
require('dotenv').config({ path: '.env.local' });
const client = new Client({ connectionString: process.env.DATABASE_URL });
async function check() {
  await client.connect();
  const p = await client.query("SELECT id, property_name, property_code, total_leasable_area_sqft, city, deleted_at FROM property WHERE property_name ILIKE '%shivalik%'");
  console.log('SHIVALIK PROPERTIES:', p.rows);

  const sp = await client.query("SELECT id, building_id, space_name, space_code, chargeable_area_sqft, occupancy_status, deleted_at FROM space WHERE space_name ILIKE '%shivalik%'");
  console.log('SHIVALIK SPACES:', sp.rows);

  const occ = await client.query("SELECT id, occupant_name, primary_email, primary_phone, deleted_at FROM occupant WHERE occupant_name ILIKE '%scalezix%'");
  console.log('SCALEZIX OCCUPANTS:', occ.rows);

  const c = await client.query("SELECT id, contract_code, space_id, occupant_id, contract_status, deleted_at FROM contract WHERE space_id IN (SELECT id FROM space WHERE space_name ILIKE '%shivalik%')");
  console.log('SHIVALIK CONTRACTS:', c.rows);

  await client.end();
}
check().catch(console.error);
