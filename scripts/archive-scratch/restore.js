const { Client } = require('pg');
require('dotenv').config({ path: '.env.local' });
const client = new Client({ connectionString: process.env.DATABASE_URL });
async function restore() {
  await client.connect();
  
  // 1. Restore property
  const p = await client.query("UPDATE property SET deleted_at = NULL WHERE property_name ILIKE '%shivalik%' RETURNING id, property_name, property_code");
  console.log('Restored Properties:', p.rows);

  // 2. Restore space
  const s = await client.query("UPDATE space SET deleted_at = NULL, occupancy_status = 'occupied' WHERE space_name ILIKE '%shivalik%' RETURNING id, space_name");
  console.log('Restored Spaces:', s.rows);

  // 3. Restore occupant
  const occ = await client.query("UPDATE occupant SET deleted_at = NULL, occupant_status = 'active' WHERE id = '5471e9c8-127f-46e6-a3fa-cf9baf39bcea' OR occupant_name ILIKE '%scalezix venture%' RETURNING id, occupant_name");
  console.log('Restored Occupants:', occ.rows);

  // 4. Restore contract
  const c = await client.query("UPDATE contract SET deleted_at = NULL, contract_status = 'active' WHERE id = 'd4580281-3f94-452d-a339-7ac44d6db338' OR occupant_id = '5471e9c8-127f-46e6-a3fa-cf9baf39bcea' RETURNING id, contract_code, contract_status");
  console.log('Restored Contracts:', c.rows);

  await client.end();
}
restore().catch(console.error);
