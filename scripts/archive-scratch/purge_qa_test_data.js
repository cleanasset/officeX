/**
 * Purge temporary UAT QA TEST records from the database
 * Preserves user accounts, organizations, and real properties like 'devasya gold'
 */
const { Pool } = require('pg');
require('dotenv').config({ path: '.env.local' });

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function purgeTestData() {
  const client = await pool.connect();
  try {
    console.log("Starting QA TEST data purge...\n");
    await client.query("BEGIN");

    // 1. Find QA TEST property IDs
    const propRes = await client.query(`
      SELECT id, property_name, property_code 
      FROM property 
      WHERE property_name ILIKE '%QA TEST%' 
         OR property_name ILIKE '%(delete after test)%'
    `);
    const propIds = propRes.rows.map(r => r.id);
    console.log("Found QA TEST properties to purge:", propRes.rows);

    // 2. Find QA TEST tenant / occupant IDs
    const occRes = await client.query(`
      SELECT id, occupant_name, occupant_code, email 
      FROM occupant 
      WHERE occupant_name ILIKE '%QA TEST%' 
         OR occupant_name ILIKE '%QA PARK%'
         OR email ILIKE '%qa.%@example.com'
    `);
    const occIds = occRes.rows.map(r => r.id);
    console.log("Found QA TEST occupants to purge:", occRes.rows);

    // 3. Find buildings & spaces under those properties
    let spaceIds = [];
    let bldIds = [];
    if (propIds.length > 0) {
      const bldRes = await client.query(
        `SELECT id FROM building WHERE property_id = ANY($1)`,
        [propIds]
      );
      bldIds = bldRes.rows.map(r => r.id);

      if (bldIds.length > 0) {
        const spaceRes = await client.query(
          `SELECT id FROM space WHERE building_id = ANY($1)`,
          [bldIds]
        );
        spaceIds = spaceRes.rows.map(r => r.id);
      }
    }
    console.log(`Associated records: ${bldIds.length} buildings, ${spaceIds.length} spaces`);

    // 4. Find contracts tied to those occupants or spaces
    const contractRes = await client.query(`
      SELECT id, contract_code 
      FROM contract 
      WHERE occupant_id = ANY($1) 
         OR space_id = ANY($2)
         OR contract_code ILIKE 'LEAS-53099'
         OR contract_code ILIKE 'LEAS-14156'
    `, [occIds.length > 0 ? occIds : ['00000000-0000-0000-0000-000000000000'], spaceIds.length > 0 ? spaceIds : ['00000000-0000-0000-0000-000000000000']]);
    const contractIds = contractRes.rows.map(r => r.id);
    console.log("Found contracts to purge:", contractRes.rows);

    // 5. Cascade delete contract dependents: rent_step, contract_charge, concession, contract_clause, etc.
    if (contractIds.length > 0) {
      // Find contract charges
      const ccRes = await client.query(
        `SELECT id FROM contract_charge WHERE contract_id = ANY($1)`,
        [contractIds]
      );
      const ccIds = ccRes.rows.map(r => r.id);

      if (ccIds.length > 0) {
        const delSteps = await client.query(`DELETE FROM rent_step WHERE contract_charge_id = ANY($1)`, [ccIds]);
        console.log(`Deleted ${delSteps.rowCount} rent_step records`);
      }

      const delCC = await client.query(`DELETE FROM contract_charge WHERE contract_id = ANY($1)`, [contractIds]);
      console.log(`Deleted ${delCC.rowCount} contract_charge records`);

      const delConc = await client.query(`DELETE FROM concession WHERE contract_id = ANY($1)`, [contractIds]);
      console.log(`Deleted ${delConc.rowCount} concession records`);

      // Delete contract_space mappings if table exists
      try {
        await client.query(`DELETE FROM contract_space WHERE contract_id = ANY($1)`, [contractIds]);
      } catch (e) {}

      // Delete invoices and invoice lines tied to these contracts
      const invRes = await client.query(`SELECT id FROM invoices WHERE contract_id = ANY($1)`, [contractIds]);
      const invIds = invRes.rows.map(r => r.id);
      if (invIds.length > 0) {
        await client.query(`DELETE FROM invoice_line WHERE invoice_id = ANY($1)`, [invIds]);
        await client.query(`DELETE FROM invoices WHERE id = ANY($1)`, [invIds]);
        console.log(`Deleted ${invIds.length} test invoices`);
      }

      // Delete the contracts
      const delCont = await client.query(`DELETE FROM contract WHERE id = ANY($1)`, [contractIds]);
      console.log(`Deleted ${delCont.rowCount} contract records`);
    }

    // 6. Delete spaces, buildings, and properties
    if (spaceIds.length > 0) {
      const delSp = await client.query(`DELETE FROM space WHERE id = ANY($1)`, [spaceIds]);
      console.log(`Deleted ${delSp.rowCount} space records`);
    }

    if (bldIds.length > 0) {
      const delBld = await client.query(`DELETE FROM building WHERE id = ANY($1)`, [bldIds]);
      console.log(`Deleted ${delBld.rowCount} building records`);
    }

    if (propIds.length > 0) {
      // Delete meter readings or pools tied to these properties
      try { await client.query(`DELETE FROM meter_readings WHERE property_id = ANY($1)`, [propIds]); } catch (e) {}
      try { await client.query(`DELETE FROM meters WHERE property_id = ANY($1)`, [propIds]); } catch (e) {}

      const delProp = await client.query(`DELETE FROM property WHERE id = ANY($1)`, [propIds]);
      console.log(`Deleted ${delProp.rowCount} property records`);
    }

    // 7. Delete QA occupants
    if (occIds.length > 0) {
      const delOcc = await client.query(`DELETE FROM occupant WHERE id = ANY($1)`, [occIds]);
      console.log(`Deleted ${delOcc.rowCount} occupant records`);
    }

    // 8. Clear any lingering test notifications
    try {
      await client.query(`DELETE FROM alert_notifications WHERE title ILIKE '%QA TEST%' OR message ILIKE '%QA TEST%'`);
    } catch (e) {}

    await client.query("COMMIT");
    console.log("\nPurge complete! Database successfully committed.");
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Purge error, rolled back:", err);
  } finally {
    client.release();
    await pool.end();
  }
}

purgeTestData();
