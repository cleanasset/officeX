const { Client } = require('pg');
require('dotenv').config({ path: '.env.local' });
const client = new Client({ connectionString: process.env.DATABASE_URL });
async function check() {
  await client.connect();
  const c = await client.query("SELECT * FROM contract WHERE contract_code = 'LEAS-73856'");
  console.log('CONTRACT:', c.rows);

  if (c.rows.length > 0) {
    const s = await client.query("SELECT * FROM space WHERE id = $1", [c.rows[0].space_id]);
    console.log('SPACE:', s.rows);

    if (s.rows.length > 0) {
      const b = await client.query("SELECT * FROM building WHERE id = $1", [s.rows[0].building_id]);
      console.log('BUILDING:', b.rows);
      
      const allB = await client.query("SELECT * FROM building");
      console.log('ALL BUILDINGS:', allB.rows);
    }

    const occ = await client.query("SELECT * FROM occupant WHERE id = $1", [c.rows[0].occupant_id]);
    console.log('OCCUPANT:', occ.rows);
  }

  await client.end();
}
check().catch(console.error);
