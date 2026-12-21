-- Standalone Property Marketplace LOI & Lease columns on marketplace_deals
-- Decouples Pillar 1 (Property Marketplace: Discover -> Lease/Buy -> Site Visit -> Deal -> LOI -> Lease)
-- from Pillar 3 (OfficeX.PRO Rent Roll SaaS) while preserving optional export tracking.

ALTER TABLE marketplace_deals
  ADD COLUMN IF NOT EXISTS intent_type varchar(20) NOT NULL DEFAULT 'lease',
  ADD COLUMN IF NOT EXISTS loi_data jsonb,
  ADD COLUMN IF NOT EXISTS lease_data jsonb;

CREATE INDEX IF NOT EXISTS idx_marketplace_deals_intent_type
  ON marketplace_deals (intent_type);
