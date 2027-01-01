import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config();
import { Pool } from "pg";

async function main() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
  });

  try {
    const props = await pool.query(
      `SELECT id, org_id, property_name FROM property WHERE property_name ILIKE '%QA RETEST%' AND deleted_at IS NULL`
    );
    const tens = await pool.query(
      `SELECT id, org_id, occupant_name FROM occupant WHERE occupant_name ILIKE '%QA RETEST%' AND deleted_at IS NULL`
    );
    const contracts = await pool.query(
      `SELECT id, org_id, contract_code FROM contract WHERE contract_code = 'LEAS-94721' AND deleted_at IS NULL`
    );

    console.log("Found QA RETEST rows before cleanup:");
    console.log("  properties:", props.rows);
    console.log("  occupants:", tens.rows);
    console.log("  contracts:", contracts.rows);

    const propIds = props.rows.map((r) => r.id);
    const tenIds = tens.rows.map((r) => r.id);
    const contractIds = contracts.rows.map((r) => r.id);

    if (contractIds.length > 0) {
      await pool.query(`DELETE FROM rent_step WHERE contract_charge_id IN (SELECT id FROM contract_charge WHERE contract_id = ANY($1::uuid[]))`, [contractIds]).catch(() => {});
      await pool.query(`DELETE FROM rent_steps WHERE contract_id = ANY($1::uuid[])`, [contractIds]).catch(() => {});
      await pool.query(`DELETE FROM contract_charge WHERE contract_id = ANY($1::uuid[])`, [contractIds]).catch(() => {});
      await pool.query(`DELETE FROM contract_space WHERE contract_id = ANY($1::uuid[])`, [contractIds]).catch(() => {});
      await pool.query(`DELETE FROM invoice_line WHERE invoice_id IN (SELECT id FROM invoice WHERE contract_id = ANY($1::uuid[]))`, [contractIds]).catch(() => {});
      await pool.query(`DELETE FROM invoice WHERE contract_id = ANY($1::uuid[])`, [contractIds]).catch(() => {});
      await pool.query(`DELETE FROM contract WHERE id = ANY($1::uuid[])`, [contractIds]);
    }

    if (tenIds.length > 0) {
      await pool.query(`DELETE FROM occupant WHERE id = ANY($1::uuid[])`, [tenIds]);
    }

    if (propIds.length > 0) {
      const bldgs = await pool.query(`SELECT id FROM building WHERE property_id = ANY($1::uuid[])`, [propIds]);
      const bldgIds = bldgs.rows.map((r) => r.id);
      if (bldgIds.length > 0) {
        await pool.query(`DELETE FROM space WHERE building_id = ANY($1::uuid[])`, [bldgIds]).catch(() => {});
        await pool.query(`DELETE FROM spaces WHERE building_id = ANY($1::uuid[])`, [bldgIds]).catch(() => {});
        await pool.query(`DELETE FROM building WHERE id = ANY($1::uuid[])`, [bldgIds]).catch(() => {});
        await pool.query(`DELETE FROM buildings WHERE id = ANY($1::uuid[])`, [bldgIds]).catch(() => {});
      }
      await pool.query(`DELETE FROM property WHERE id = ANY($1::uuid[])`, [propIds]).catch(() => {});
      await pool.query(`DELETE FROM properties WHERE id = ANY($1::uuid[])`, [propIds]).catch(() => {});
    }

    // Also delete any remaining rows matching LEAS-94721 / QA RETEST (including soft-deleted duplicates if any, or check active count = 0)
    const afterProps = await pool.query(
      `SELECT id FROM property WHERE property_name ILIKE '%QA RETEST%' AND deleted_at IS NULL`
    );
    const afterTens = await pool.query(
      `SELECT id FROM occupant WHERE occupant_name ILIKE '%QA RETEST%' AND deleted_at IS NULL`
    );
    const afterContracts = await pool.query(
      `SELECT id FROM contract WHERE contract_code = 'LEAS-94721' AND deleted_at IS NULL`
    );
    console.log("After cleanup active counts:", {
      properties: afterProps.rows.length,
      occupants: afterTens.rows.length,
      contracts: afterContracts.rows.length,
    });
  } finally {
    await pool.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
