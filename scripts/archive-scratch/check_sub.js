const { Client } = require('pg');
require('dotenv').config({ path: '.env.local' });
const client = new Client({ connectionString: process.env.DATABASE_URL });
async function check() {
  await client.connect();
  const sub = await client.query("SELECT * FROM user_subscriptions WHERE email ILIKE '%jiya%'");
  console.log('user_subscriptions:', sub.rows);

  const u = await client.query("SELECT id, email, role FROM users WHERE email ILIKE '%jiya%'");
  console.log('users table:', u.rows);

  await client.end();
}
check().catch(console.error);
