const { Client } = require('pg');
require('dotenv').config({ path: '.env.local' });
const client = new Client({ connectionString: process.env.DATABASE_URL });
async function check() {
  await client.connect();
  const res = await client.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'space'");
  console.log('SPACE columns:', res.rows.map(r => r.column_name));
  await client.end();
}
check().catch(console.error);
