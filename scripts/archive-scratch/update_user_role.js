const { Client } = require('pg');
require('dotenv').config({ path: '.env.local' });
const client = new Client({ connectionString: process.env.DATABASE_URL });
async function updateRole() {
  await client.connect();
  const res = await client.query("UPDATE users SET role = 'super_admin' WHERE email = 'jiyapatel181224@gmail.com' RETURNING id, email, role");
  console.log('Updated user role in DB:', res.rows);
  await client.end();
}
updateRole().catch(console.error);
