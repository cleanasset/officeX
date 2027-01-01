const { Client } = require('pg');
require('dotenv').config({ path: '.env.local' });
const client = new Client({ connectionString: process.env.DATABASE_URL });
async function check() {
  await client.connect();
  const allP = await client.query("SELECT id, property_name, property_code, city, deleted_at, created_at FROM property ORDER BY created_at DESC LIMIT 10");
  console.log('ALL PROPERTIES (including deleted):', allP.rows);
  await client.end();
}
check().catch(console.error);
