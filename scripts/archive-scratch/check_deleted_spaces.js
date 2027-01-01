const { Client } = require('pg');
require('dotenv').config({ path: '.env.local' });
const client = new Client({ connectionString: process.env.DATABASE_URL });
async function check() {
  await client.connect();
  const spaces = await client.query('SELECT id, building_id, space_name, space_code, chargeable_area_sqft, deleted_at FROM space ORDER BY created_at DESC LIMIT 5');
  console.log('SPACES:', spaces.rows);

  const contracts = await client.query('SELECT id, contract_code, space_id, occupant_id, contract_status, deleted_at FROM contract ORDER BY created_at DESC LIMIT 5');
  console.log('CONTRACTS:', contracts.rows);

  await client.end();
}
check().catch(console.error);
