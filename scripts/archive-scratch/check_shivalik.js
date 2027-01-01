const { Client } = require('pg');
require('dotenv').config({ path: '.env.local' });
const client = new Client({ connectionString: process.env.DATABASE_URL });
async function check() {
  await client.connect();
  const propId = 'd86508c4-a433-4352-83e5-4993367113af';
  const spaces = await client.query('SELECT * FROM space WHERE building_id = $1', [propId]);
  console.log('SPACES:', spaces.rows);

  const occs = await client.query("SELECT * FROM occupant WHERE occupant_name ILIKE '%scalezix%'");
  console.log('OCCUPANTS:', occs.rows);

  const contracts = await client.query("SELECT * FROM contract WHERE space_id IN (SELECT id FROM space WHERE building_id = $1)", [propId]);
  console.log('CONTRACTS:', contracts.rows);

  await client.end();
}
check().catch(console.error);
