import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config();
import { getAdminPool } from "../src/lib/admin-db";

async function main() {
  const pool = getAdminPool();
  await pool.query(`
    CREATE TABLE IF NOT EXISTS helpdesk_tickets (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id uuid,
      property_id uuid,
      category varchar(100) NOT NULL,
      priority varchar(50) NOT NULL,
      title varchar(255) NOT NULL,
      description text NOT NULL,
      sla_response_deadline timestamptz NOT NULL,
      sla_resolution_deadline timestamptz NOT NULL,
      status varchar(50) DEFAULT 'open',
      created_at timestamptz DEFAULT now()
    );

    ALTER TABLE helpdesk_tickets
      ADD COLUMN IF NOT EXISTS org_id varchar(100),
      ADD COLUMN IF NOT EXISTS ticket_code varchar(32),
      ADD COLUMN IF NOT EXISTS core_property_id varchar(100),
      ADD COLUMN IF NOT EXISTS property_name varchar(255),
      ADD COLUMN IF NOT EXISTS building_name varchar(255),
      ADD COLUMN IF NOT EXISTS unit_or_zone varchar(255),
      ADD COLUMN IF NOT EXISTS asset_id uuid,
      ADD COLUMN IF NOT EXISTS asset_name varchar(255),
      ADD COLUMN IF NOT EXISTS qr_zone_id uuid,
      ADD COLUMN IF NOT EXISTS requester_name varchar(255),
      ADD COLUMN IF NOT EXISTS requester_email varchar(255),
      ADD COLUMN IF NOT EXISTS requester_phone varchar(50),
      ADD COLUMN IF NOT EXISTS assignee_name varchar(255),
      ADD COLUMN IF NOT EXISTS assignee_email varchar(255),
      ADD COLUMN IF NOT EXISTS responded_at timestamptz,
      ADD COLUMN IF NOT EXISTS resolved_at timestamptz,
      ADD COLUMN IF NOT EXISTS closed_at timestamptz,
      ADD COLUMN IF NOT EXISTS resolution_notes text,
      ADD COLUMN IF NOT EXISTS rating integer,
      ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();

    CREATE INDEX IF NOT EXISTS idx_helpdesk_tickets_org ON helpdesk_tickets(org_id);
    CREATE INDEX IF NOT EXISTS idx_helpdesk_tickets_prop ON helpdesk_tickets(core_property_id);

    CREATE TABLE IF NOT EXISTS helpdesk_ticket_events (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      org_id varchar(100) NOT NULL,
      ticket_id uuid NOT NULL REFERENCES helpdesk_tickets(id) ON DELETE CASCADE,
      actor_email varchar(255),
      actor_name varchar(255),
      event_type varchar(50) NOT NULL,
      message text NOT NULL,
      metadata jsonb DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_hd_events_ticket ON helpdesk_ticket_events(ticket_id);
    CREATE INDEX IF NOT EXISTS idx_hd_events_org ON helpdesk_ticket_events(org_id);

    CREATE TABLE IF NOT EXISTS helpdesk_qr_zones (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      org_id varchar(100) NOT NULL,
      core_property_id varchar(100) NOT NULL,
      property_name varchar(255) NOT NULL,
      building_name varchar(255),
      floor_or_zone varchar(120) NOT NULL,
      zone_name varchar(255) NOT NULL,
      default_category varchar(80) NOT NULL DEFAULT 'Facility',
      linked_asset_id uuid,
      linked_asset_name varchar(255),
      qr_token varchar(120) UNIQUE NOT NULL,
      is_active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_hd_qr_org ON helpdesk_qr_zones(org_id);
    CREATE INDEX IF NOT EXISTS idx_hd_qr_prop ON helpdesk_qr_zones(core_property_id);

    CREATE TABLE IF NOT EXISTS amenity_rooms (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      org_id varchar(100) NOT NULL,
      core_property_id varchar(100) NOT NULL,
      property_name varchar(255) NOT NULL,
      building_name varchar(255),
      floor_or_zone varchar(120),
      room_name varchar(255) NOT NULL,
      room_type varchar(50) NOT NULL DEFAULT 'boardroom',
      capacity integer NOT NULL DEFAULT 10,
      amenities jsonb DEFAULT '[]'::jsonb,
      hourly_rate_inr integer NOT NULL DEFAULT 0,
      is_active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_amenity_rooms_org ON amenity_rooms(org_id);
    CREATE INDEX IF NOT EXISTS idx_amenity_rooms_prop ON amenity_rooms(core_property_id);

    CREATE TABLE IF NOT EXISTS amenity_bookings (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      org_id varchar(100) NOT NULL,
      room_id uuid NOT NULL REFERENCES amenity_rooms(id) ON DELETE CASCADE,
      core_property_id varchar(100) NOT NULL,
      booked_by_name varchar(255) NOT NULL,
      booked_by_email varchar(255) NOT NULL,
      tenant_company varchar(255),
      booking_title varchar(255) NOT NULL,
      booking_date date NOT NULL,
      start_time varchar(10) NOT NULL,
      end_time varchar(10) NOT NULL,
      attendee_count integer NOT NULL DEFAULT 1,
      catering_notes text,
      status varchar(30) NOT NULL DEFAULT 'confirmed',
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_amenity_bookings_org ON amenity_bookings(org_id);
    CREATE INDEX IF NOT EXISTS idx_amenity_bookings_room_date ON amenity_bookings(room_id, booking_date);

    CREATE TABLE IF NOT EXISTS tenant_broadcasts (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      org_id varchar(100) NOT NULL,
      core_property_id varchar(100),
      property_name varchar(255),
      title varchar(255) NOT NULL,
      message text NOT NULL,
      severity varchar(30) NOT NULL DEFAULT 'info',
      audience varchar(80) NOT NULL DEFAULT 'All Occupants',
      author_email varchar(255),
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_tenant_broadcasts_org ON tenant_broadcasts(org_id);
  `);
  console.log("Helpdesk, QR zones, amenity rooms/bookings, and broadcasts ensured cleanly.");
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
