import "../src/db";
import { Pool } from "pg";

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS ppm_assets (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        org_id VARCHAR(100) NOT NULL,
        property_id VARCHAR(100) NOT NULL,
        property_name VARCHAR(255) NOT NULL,
        building_name VARCHAR(255),
        floor_or_zone VARCHAR(120),
        asset_code VARCHAR(100) NOT NULL,
        name VARCHAR(255) NOT NULL,
        category VARCHAR(100) NOT NULL,
        oem_make VARCHAR(120),
        serial_number VARCHAR(120),
        criticality VARCHAR(20) NOT NULL DEFAULT 'standard',
        frequency VARCHAR(40) NOT NULL DEFAULT 'monthly',
        start_week INTEGER NOT NULL DEFAULT 1,
        vendor_name VARCHAR(255),
        technician_name VARCHAR(255),
        amc_contract_ref VARCHAR(120),
        amc_expiry DATE,
        warranty_expiry DATE,
        install_date DATE,
        checklist_template JSONB DEFAULT '[]'::jsonb,
        qr_token VARCHAR(120) UNIQUE NOT NULL,
        status VARCHAR(40) NOT NULL DEFAULT 'active',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_ppm_assets_org ON ppm_assets (org_id);
      CREATE INDEX IF NOT EXISTS idx_ppm_assets_prop ON ppm_assets (property_id);
      CREATE INDEX IF NOT EXISTS idx_ppm_assets_cat ON ppm_assets (category);

      CREATE TABLE IF NOT EXISTS ppm_schedules (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        org_id VARCHAR(100) NOT NULL,
        property_id VARCHAR(100) NOT NULL,
        asset_id UUID NOT NULL REFERENCES ppm_assets(id) ON DELETE CASCADE,
        fiscal_year INTEGER NOT NULL,
        week_number INTEGER NOT NULL,
        week_label VARCHAR(8) NOT NULL,
        scheduled_date DATE NOT NULL,
        status VARCHAR(30) NOT NULL DEFAULT 'sched',
        assigned_to VARCHAR(255),
        checklist_responses JSONB DEFAULT '[]'::jsonb,
        readings JSONB DEFAULT '{}'::jsonb,
        evidence_urls JSONB DEFAULT '[]'::jsonb,
        remarks TEXT,
        work_order_ref VARCHAR(120),
        completed_by VARCHAR(255),
        completed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_ppm_sched_org ON ppm_schedules (org_id);
      CREATE INDEX IF NOT EXISTS idx_ppm_sched_asset_year ON ppm_schedules (asset_id, fiscal_year);
      CREATE INDEX IF NOT EXISTS idx_ppm_sched_week ON ppm_schedules (week_number);
    `);
    console.log("ppm_assets and ppm_schedules ensured cleanly.");
  } finally {
    await pool.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
