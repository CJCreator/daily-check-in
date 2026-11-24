-- 0109: Two-Tier Tax Investment Verification (Ticket 11)
-- Stores verified amounts and attached proof documents on employee_tax_declarations
-- Adds tax_verification_cutoff_date to company_profile

ALTER TABLE public.employee_tax_declarations
  ADD COLUMN IF NOT EXISTS section_80c_verified numeric(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS section_80d_verified numeric(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS section_80ccd_1b_verified numeric(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS section_80e_verified numeric(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS section_80g_verified numeric(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS section_80tta_verified numeric(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS section_24b_verified numeric(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS annual_rent_paid_verified numeric(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS other_exemptions_verified numeric(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS proof_documents jsonb DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS verification_status text DEFAULT 'pending'
    CHECK (verification_status IN ('pending', 'verified', 'rejected', 'partially_verified'));

ALTER TABLE public.company_profile
  ADD COLUMN IF NOT EXISTS tax_verification_cutoff_date text DEFAULT '02-15';
