-- Track B Vendor & FM RFQ Marketplace Full Schema Migration

CREATE TABLE IF NOT EXISTS vendor_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  organization_id uuid,
  vendor_profile_id uuid,
  company_name varchar(255) NOT NULL,
  business_type varchar(100) NOT NULL,
  contact_person varchar(255) NOT NULL,
  email varchar(255) NOT NULL,
  phone varchar(50),
  description text,
  gstin varchar(20),
  pan varchar(15),
  categories jsonb DEFAULT '[]'::jsonb,
  cities_served jsonb DEFAULT '[]'::jsonb,
  years_in_business integer NOT NULL DEFAULT 0,
  employee_count integer NOT NULL DEFAULT 0,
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
CREATE INDEX IF NOT EXISTS idx_vendor_applications_email ON vendor_applications(email);
CREATE INDEX IF NOT EXISTS idx_vendor_applications_status ON vendor_applications(kyc_status);

CREATE TABLE IF NOT EXISTS vendor_work_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  work_order_id varchar(80) NOT NULL,
  org_id varchar(100) NOT NULL,
  vendor_email varchar(255),
  log_date varchar(20) NOT NULL,
  shift varchar(40) NOT NULL DEFAULT 'Morning',
  attendance_present integer NOT NULL DEFAULT 0,
  attendance_total integer NOT NULL DEFAULT 0,
  checklist_items jsonb DEFAULT '[]'::jsonb,
  gps_coords varchar(120),
  notes text,
  client_verified boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_vendor_work_logs_wo ON vendor_work_logs(work_order_id);
CREATE INDEX IF NOT EXISTS idx_vendor_work_logs_org ON vendor_work_logs(org_id);

CREATE TABLE IF NOT EXISTS vendor_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  work_order_id varchar(80),
  rfq_id varchar(80),
  vendor_name varchar(255) NOT NULL,
  vendor_email varchar(255),
  reviewer_email varchar(255) NOT NULL,
  reviewer_org_id varchar(100) NOT NULL,
  property_name varchar(255),
  overall_rating numeric(3, 2) NOT NULL,
  quality_rating integer NOT NULL,
  timeliness_rating integer NOT NULL,
  sla_rating integer NOT NULL,
  responsiveness_rating integer NOT NULL,
  professionalism_rating integer NOT NULL,
  comment text,
  recommend boolean NOT NULL DEFAULT true,
  rehire boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_vendor_reviews_vendor ON vendor_reviews(vendor_name);
CREATE INDEX IF NOT EXISTS idx_vendor_reviews_org ON vendor_reviews(reviewer_org_id);

CREATE TABLE IF NOT EXISTS vendor_escrow_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_no varchar(64) UNIQUE NOT NULL,
  work_order_id varchar(80) NOT NULL,
  org_id varchar(100) NOT NULL,
  vendor_name varchar(255) NOT NULL,
  vendor_email varchar(255),
  billing_period varchar(40) NOT NULL,
  gross_amount_inr numeric(14, 2) NOT NULL,
  platform_fee_pct numeric(5, 2) NOT NULL DEFAULT 10.00,
  platform_fee_inr numeric(14, 2) NOT NULL,
  net_payout_inr numeric(14, 2) NOT NULL,
  payment_mode varchar(80) NOT NULL DEFAULT 'Razorpay Escrow Route',
  escrow_status varchar(40) NOT NULL DEFAULT 'escrow_held',
  transaction_id varchar(120),
  paid_date varchar(30),
  released_by varchar(255),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_vendor_escrow_wo ON vendor_escrow_invoices(work_order_id);
CREATE INDEX IF NOT EXISTS idx_vendor_escrow_org ON vendor_escrow_invoices(org_id);
CREATE INDEX IF NOT EXISTS idx_vendor_escrow_vendor ON vendor_escrow_invoices(vendor_email);
