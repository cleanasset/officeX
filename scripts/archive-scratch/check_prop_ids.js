const { Client } = require('pg');
require('dotenv').config({ path: '.env.local' });
const client = new Client({ connectionString: process.env.DATABASE_URL });
async function check() {
  await client.connect();
  const p = await client.query("SELECT * FROM property WHERE id = 'ed26edae-73f9-4eea-8696-8a483c818066'");
  console.log('PROPERTY ed26edae:', p.rows);

  const p2 = await client.query("SELECT * FROM property WHERE id = 'd86508c4-a433-4352-83e5-4993367113af'");
  console.log('PROPERTY d86508c4:', p2.rows);

  await client.end();
}
check().catch(console.error);
