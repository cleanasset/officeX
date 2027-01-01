const { Client } = require('pg');
require('dotenv').config({ path: '.env.local' });
const client = new Client({ connectionString: process.env.DATABASE_URL });
async function check() {
  await client.connect();
  const b = await client.query("SELECT * FROM building WHERE property_id = 'd86508c4-a433-4352-83e5-4993367113af' OR id = 'ed26edae-73f9-4eea-8696-8a483c818066'");
  console.log('BUILDINGS:', b.rows);
  await client.end();
}
check().catch(console.error);
