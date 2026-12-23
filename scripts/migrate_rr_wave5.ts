import fs from "fs";
import path from "path";
import { sql } from "drizzle-orm";

for (const envFile of [".env.local", ".env"]) {
  const full = path.resolve(envFile);
  if (!fs.existsSync(full)) continue;
  for (const line of fs.readFileSync(full, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m || process.env[m[1]] !== undefined) continue;
    process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, "");
  }
}

import { db } from "@/db";

/**
 * Safe additive-only migration for Rent Roll Wave 5:
 * - Extends occupancy_status enum with reserved, under_negotiation, renovation, handover (UAT-08-03)
 * - Adds building.asset_class for mixed-use properties (Sim-J)
 * - Adds space.common_area_sqft, space.mezzanine_area_sqft, space.rent_calc_basis (UAT-05-01)
 */
async function main() {
  const statements = [
    `ALTER TYPE occupancy_status ADD VALUE IF NOT EXISTS 'reserved'`,
    `ALTER TYPE occupancy_status ADD VALUE IF NOT EXISTS 'under_negotiation'`,
    `ALTER TYPE occupancy_status ADD VALUE IF NOT EXISTS 'renovation'`,
    `ALTER TYPE occupancy_status ADD VALUE IF NOT EXISTS 'handover'`,
    `ALTER TABLE building ADD COLUMN IF NOT EXISTS asset_class text`,
    `ALTER TABLE space ADD COLUMN IF NOT EXISTS common_area_sqft numeric(12, 2)`,
    `ALTER TABLE space ADD COLUMN IF NOT EXISTS mezzanine_area_sqft numeric(12, 2)`,
    `ALTER TABLE space ADD COLUMN IF NOT EXISTS rent_calc_basis text DEFAULT 'chargeable'`,
  ];

  for (const stmt of statements) {
    try {
      await db.execute(sql.raw(stmt));
      console.log("OK:", stmt);
    } catch (err: any) {
      console.warn("WARN:", stmt, "->", err?.message || err);
    }
  }
  console.log("WAVE5_MIGRATION_DONE");
  process.exit(0);
}

main().catch((e) => {
  console.error("MIGRATION_FATAL:", e);
  process.exit(1);
});
