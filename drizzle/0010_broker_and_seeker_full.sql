-- Broker Portal Attribution & RERA KYC Full Schema Migration

ALTER TABLE marketplace_enquiries ADD COLUMN IF NOT EXISTS broker_id uuid;
ALTER TABLE marketplace_enquiries ADD COLUMN IF NOT EXISTS broker_email varchar(255);
ALTER TABLE marketplace_enquiries ADD COLUMN IF NOT EXISTS broker_name varchar(255);

ALTER TABLE marketplace_site_visits ADD COLUMN IF NOT EXISTS broker_id uuid;
ALTER TABLE marketplace_site_visits ADD COLUMN IF NOT EXISTS broker_email varchar(255);

ALTER TABLE marketplace_deals ADD COLUMN IF NOT EXISTS broker_id uuid;
ALTER TABLE marketplace_deals ADD COLUMN IF NOT EXISTS broker_email varchar(255);
ALTER TABLE marketplace_deals ADD COLUMN IF NOT EXISTS broker_name varchar(255);
ALTER TABLE marketplace_deals ADD COLUMN IF NOT EXISTS commission_payout_status varchar(40) DEFAULT 'pending';
ALTER TABLE marketplace_deals ADD COLUMN IF NOT EXISTS commission_tx_id varchar(120);

CREATE TABLE IF NOT EXISTS broker_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  organization_id uuid,
  broker_profile_id uuid,
  broker_type varchar(50) NOT NULL DEFAULT 'INDIVIDUAL',
  company_name varchar(255) NOT NULL,
  contact_person varchar(255) NOT NULL,
  email varchar(255) NOT NULL,
  phone varchar(50),
  rera_applicable boolean NOT NULL DEFAULT true,
  rera_registration_no varchar(80),
  pan varchar(15),
  gstin varchar(20),
  services jsonb DEFAULT '[]'::jsonb,
  operating_cities jsonb DEFAULT '[]'::jsonb,
  operating_micro_markets jsonb DEFAULT '[]'::jsonb,
  years_in_business integer NOT NULL DEFAULT 0,
  team_size_band varchar(50),
  typical_deal_size_band varchar(50),
  bank_account_last4 varchar(10),
  bank_ifsc varchar(20),
  doc_urls jsonb DEFAULT '[]'::jsonb,
  kyc_status varchar(40) NOT NULL DEFAULT 'pending_review',
  admin_notes text,
  reviewed_by varchar(255),
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_broker_applications_email ON broker_applications(email);
CREATE INDEX IF NOT EXISTS idx_broker_applications_status ON broker_applications(kyc_status);
