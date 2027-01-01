-- Migration 0013: Add additional Rent Roll space_type enum values
-- Idempotent PostgreSQL statements (already applied and verified live in Supabase)

ALTER TYPE space_type ADD VALUE IF NOT EXISTS 'meeting_room';
ALTER TYPE space_type ADD VALUE IF NOT EXISTS 'open_land';
ALTER TYPE space_type ADD VALUE IF NOT EXISTS 'food_court';
