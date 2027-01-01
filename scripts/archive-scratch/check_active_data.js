const { Client } = require('pg');
require('dotenv').config({ path: '.env.local' });
const client = new Client({ connectionString: process.env.DATABASE_URL });
async function check() {
  await client.connect();
  const p = await client.query("SELECT * FROM property WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT 3");
  console.log('ACTIVE PROPERTIES:', p.rows.map(r => ({ id: r.id, name: r.property_name, city: r.city, total_area: r.total_area_sqft || r.leasable_area_sqft })));

  const s = await client.query("SELECT * FROM space WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT 3");
  console.log('ACTIVE SPACES:', s.rows.map(r => ({ id: r.id, property_id: r.property_id, name: r.space_name, area: r.carpet_area_sqft || r.chargeable_area_sqft, status: r.status })));

  const occ = await client.query("SELECT * FROM occupant WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT 3");
  console.log('ACTIVE OCCUPANTS:', occ.rows.map(r => ({ id: r.id, name: r.occupant_name, email: r.primary_email, phone: r.primary_phone })));

  const c = await client.query("SELECT * FROM contract WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT 3");
  console.log('ACTIVE CONTRACTS:', c.rows.map(r => ({ id: r.id, code: r.contract_code, status: r.contract_status, start: r.start_date, end: r.end_date, lock_in: r.lock_in_period_days, model: r.billing_model })));

  await client.end();
}
check().catch(console.error);
