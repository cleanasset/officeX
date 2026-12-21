-- 0012_rent_roll_advanced.sql
-- Additive, idempotent migration for Rent Roll Advanced Features (Phases 1-6)
-- Strictly aligned with OfficeX Rent Roll V2.1 spec (F-01..F-25, §5.10, §13.5-13.8)

-- Phase 5: Retail space types
ALTER TYPE "space_type" ADD VALUE IF NOT EXISTS 'kiosk';
ALTER TYPE "space_type" ADD VALUE IF NOT EXISTS 'atm';
ALTER TYPE "space_type" ADD VALUE IF NOT EXISTS 'ad_space';
ALTER TYPE "space_type" ADD VALUE IF NOT EXISTS 'anchor';

-- Phase 1 & 3: Area breakdown & mixed-use asset class on space
ALTER TABLE "space" ADD COLUMN IF NOT EXISTS "built_up_area_sqft" numeric(14, 2);
ALTER TABLE "space" ADD COLUMN IF NOT EXISTS "asset_class" text;
CREATE INDEX IF NOT EXISTS "space_asset_class_idx" ON "space" ("asset_class");

UPDATE "space"
SET "asset_class" = CASE
  WHEN "space_type"::text IN ('shop', 'kiosk', 'atm', 'ad_space', 'anchor') THEN 'retail'
  WHEN "space_type"::text IN ('shed', 'warehouse') THEN 'industrial'
  WHEN "space_type"::text IN ('cabin', 'desk') THEN 'flex'
  WHEN "space_type"::text = 'parking' THEN 'parking'
  ELSE 'office'
END
WHERE "asset_class" IS NULL;

-- Phase 2 & 4: Head-lease/sub-lease linking + deposit escalation & interest fields on contract
ALTER TABLE "contract" ADD COLUMN IF NOT EXISTS "parent_contract_id" uuid REFERENCES "contract"("id") ON DELETE SET NULL;
ALTER TABLE "contract" ADD COLUMN IF NOT EXISTS "contract_relation_type" text;
ALTER TABLE "contract" ADD COLUMN IF NOT EXISTS "deposit_months" numeric(5, 2);
ALTER TABLE "contract" ADD COLUMN IF NOT EXISTS "top_up_on_escalation" boolean NOT NULL DEFAULT false;
ALTER TABLE "contract" ADD COLUMN IF NOT EXISTS "deposit_interest_rate_pct" numeric(5, 2) NOT NULL DEFAULT 0;
ALTER TABLE "contract" ADD COLUMN IF NOT EXISTS "deposit_interest_compounding" text NOT NULL DEFAULT 'none';
CREATE INDEX IF NOT EXISTS "contract_parent_contract_id_idx" ON "contract" ("parent_contract_id");

-- Phase 5: Retail turnover / MG terms on contract_charge
ALTER TABLE "contract_charge" ADD COLUMN IF NOT EXISTS "turnover_mode" text;
ALTER TABLE "contract_charge" ADD COLUMN IF NOT EXISTS "mg_amount" numeric(14, 2);
ALTER TABLE "contract_charge" ADD COLUMN IF NOT EXISTS "turnover_pct" numeric(6, 3);
ALTER TABLE "contract_charge" ADD COLUMN IF NOT EXISTS "sales_breakpoint" numeric(14, 2);

-- Phase 4: Joint ownership / SPV split table
CREATE TABLE IF NOT EXISTS "property_ownership" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "org_id" uuid NOT NULL REFERENCES "organization"("id") ON DELETE CASCADE,
  "property_id" uuid NOT NULL REFERENCES "property"("id") ON DELETE CASCADE,
  "client_account_id" uuid REFERENCES "client_account"("id") ON DELETE SET NULL,
  "owner_name" text NOT NULL,
  "owner_email" text,
  "owner_pan" text,
  "ownership_pct" numeric(6, 3) NOT NULL,
  "effective_from" date NOT NULL DEFAULT CURRENT_DATE,
  "effective_to" date,
  "is_primary" boolean NOT NULL DEFAULT false,
  "notes" text,
  "created_by" uuid,
  "updated_by" uuid,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "deleted_at" timestamptz
);
CREATE INDEX IF NOT EXISTS "property_ownership_org_prop_idx" ON "property_ownership" ("org_id", "property_id");

-- Phase 5: Monthly retail sales declarations
CREATE TABLE IF NOT EXISTS "tenant_sales_declarations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "org_id" uuid NOT NULL REFERENCES "organization"("id") ON DELETE CASCADE,
  "contract_id" uuid NOT NULL REFERENCES "contract"("id") ON DELETE CASCADE,
  "occupant_id" uuid REFERENCES "occupant"("id") ON DELETE SET NULL,
  "period" text NOT NULL,
  "gross_sales" numeric(14, 2) NOT NULL DEFAULT 0,
  "net_sales" numeric(14, 2) NOT NULL DEFAULT 0,
  "document_id" uuid,
  "status" text NOT NULL DEFAULT 'draft',
  "remarks" text,
  "submitted_by" uuid,
  "approved_by" uuid,
  "approved_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "tenant_sales_contract_period_idx" ON "tenant_sales_declarations" ("contract_id", "period");
CREATE INDEX IF NOT EXISTS "tenant_sales_org_period_idx" ON "tenant_sales_declarations" ("org_id", "period");

-- Phase 6: Co-working workspace resources, memberships, and per-use bookings
CREATE TABLE IF NOT EXISTS "workspace_resources" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "org_id" uuid NOT NULL REFERENCES "organization"("id") ON DELETE CASCADE,
  "property_id" uuid NOT NULL REFERENCES "property"("id") ON DELETE CASCADE,
  "space_id" uuid REFERENCES "space"("id") ON DELETE SET NULL,
  "resource_type" text NOT NULL,
  "name" text NOT NULL,
  "capacity" integer NOT NULL DEFAULT 1,
  "hourly_rate" numeric(12, 2) NOT NULL DEFAULT 0,
  "daily_rate" numeric(12, 2) NOT NULL DEFAULT 0,
  "monthly_rate" numeric(12, 2) NOT NULL DEFAULT 0,
  "included_credits_per_seat" numeric(8, 2) NOT NULL DEFAULT 0,
  "status" text NOT NULL DEFAULT 'active',
  "created_by" uuid,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "deleted_at" timestamptz
);
CREATE INDEX IF NOT EXISTS "workspace_resources_org_prop_idx" ON "workspace_resources" ("org_id", "property_id");

CREATE TABLE IF NOT EXISTS "coworking_memberships" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "org_id" uuid NOT NULL REFERENCES "organization"("id") ON DELETE CASCADE,
  "property_id" uuid NOT NULL REFERENCES "property"("id") ON DELETE CASCADE,
  "contract_id" uuid REFERENCES "contract"("id") ON DELETE SET NULL,
  "occupant_id" uuid REFERENCES "occupant"("id") ON DELETE SET NULL,
  "resource_id" uuid REFERENCES "workspace_resources"("id") ON DELETE SET NULL,
  "member_name" text NOT NULL,
  "plan_name" text NOT NULL,
  "billing_basis" text NOT NULL DEFAULT 'contracted',
  "contracted_seats" integer NOT NULL DEFAULT 0,
  "minimum_seats" integer NOT NULL DEFAULT 0,
  "base_package_amount" numeric(14, 2) NOT NULL DEFAULT 0,
  "seat_rate" numeric(12, 2) NOT NULL DEFAULT 0,
  "included_meeting_hours" numeric(8, 2) NOT NULL DEFAULT 0,
  "inclusions_bundled" boolean NOT NULL DEFAULT true,
  "notice_days" integer NOT NULL DEFAULT 30,
  "rolling_monthly" boolean NOT NULL DEFAULT false,
  "start_date" date NOT NULL,
  "end_date" date,
  "status" text NOT NULL DEFAULT 'active',
  "created_by" uuid,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "deleted_at" timestamptz
);
CREATE INDEX IF NOT EXISTS "coworking_memberships_org_prop_idx" ON "coworking_memberships" ("org_id", "property_id");

CREATE TABLE IF NOT EXISTS "resource_bookings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "org_id" uuid NOT NULL REFERENCES "organization"("id") ON DELETE CASCADE,
  "property_id" uuid NOT NULL REFERENCES "property"("id") ON DELETE CASCADE,
  "resource_id" uuid REFERENCES "workspace_resources"("id") ON DELETE SET NULL,
  "occupant_id" uuid REFERENCES "occupant"("id") ON DELETE SET NULL,
  "membership_id" uuid REFERENCES "coworking_memberships"("id") ON DELETE SET NULL,
  "guest_or_member_name" text NOT NULL,
  "booking_type" text NOT NULL,
  "booking_date" date NOT NULL,
  "period" text NOT NULL,
  "quantity" numeric(10, 2) NOT NULL DEFAULT 1,
  "unit_rate" numeric(12, 2) NOT NULL DEFAULT 0,
  "billable_amount" numeric(14, 2) NOT NULL DEFAULT 0,
  "source" text NOT NULL DEFAULT 'manual',
  "invoiced_invoice_id" uuid,
  "status" text NOT NULL DEFAULT 'logged',
  "notes" text,
  "created_by" uuid,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "resource_bookings_org_prop_period_idx" ON "resource_bookings" ("org_id", "property_id", "period");
