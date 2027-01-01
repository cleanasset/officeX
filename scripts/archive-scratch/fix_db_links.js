const { Client } = require('pg');
require('dotenv').config({ path: '.env.local' });
const client = new Client({ connectionString: process.env.DATABASE_URL });
async function fix() {
  await client.connect();

  // 1. Restore all buildings belonging to non-deleted properties
  const b = await client.query("UPDATE building SET deleted_at = NULL WHERE property_id IN (SELECT id FROM property WHERE deleted_at IS NULL) RETURNING id, building_name, property_id");
  console.log('Restored Buildings:', b.rows);

  // 2. Check occupant scalezix
  const occ = await client.query("UPDATE occupant SET email = 'jeel@scalezix.com', phone = '9825358618', deleted_at = NULL, occupant_status = 'active' WHERE id = '5471e9c8-127f-46e6-a3fa-cf9baf39bcea' RETURNING id, occupant_name, email, phone");
  console.log('Updated Occupant:', occ.rows);

  // 3. Ensure contract is active
  const c = await client.query("UPDATE contract SET deleted_at = NULL, contract_status = 'active', approval_status = 'approved' WHERE id = 'd4580281-3f94-452d-a339-7ac44d6db338' RETURNING id, contract_code, contract_status");
  console.log('Updated Contract:', c.rows);

  // 4. Ensure space is active and occupied
  const s = await client.query("UPDATE space SET deleted_at = NULL, occupancy_status = 'occupied' WHERE id = 'a85b59b0-4973-44be-8f94-e0c713a6a089' RETURNING id, space_name, occupancy_status");
  console.log('Updated Space:', s.rows);

  await client.end();
}
fix().catch(console.error);
