-- Migration 0019: Full & Final (F&F) Settlement Engine and Offboarding Lifecycle
-- Implements ADR 0022, ADR 0023, ADR 0024, and ADR 0025

-- 1. Alter employees table for offboarding lifecycle
ALTER TABLE "employees" 
ADD COLUMN IF NOT EXISTS "offboarding_status" text NOT NULL DEFAULT 'active' 
CHECK ("offboarding_status" IN ('active', 'notice_period', 'clearance_pending', 'settlement_drafted', 'settled_and_archived')),
ADD COLUMN IF NOT EXISTS "resignation_date" date,
ADD COLUMN IF NOT EXISTS "last_working_day" date,
ADD COLUMN IF NOT EXISTS "notice_period_days" integer DEFAULT 60,
ADD COLUMN IF NOT EXISTS "exit_reason" text;

-- 2. F&F Configuration Table
CREATE TABLE IF NOT EXISTS "fnf_settings" (
  "id" integer PRIMARY KEY DEFAULT 1,
  "encashment_wage_basis" text NOT NULL DEFAULT 'basic_only' CHECK ("encashment_wage_basis" IN ('basic_only', 'gross_salary')),
  "encashment_divisor" text NOT NULL DEFAULT 'standard_days' CHECK ("encashment_divisor" IN ('standard_days', 'calendar_days', 'fixed_30_days')),
  "default_notice_days" integer NOT NULL DEFAULT 60,
  "gratuity_min_years" numeric(4,2) NOT NULL DEFAULT 5.0,
  "gratuity_statutory_cap" numeric(12,2) NOT NULL DEFAULT 2000000.00,
  "gratuity_days_multiplier" integer NOT NULL DEFAULT 15,
  "gratuity_month_divisor" integer NOT NULL DEFAULT 26,
  "alumni_portal_days" integer NOT NULL DEFAULT 90,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "single_fnf_settings_row" CHECK ("id" = 1)
);

-- Seed default F&F settings if empty
INSERT INTO "fnf_settings" ("id")
VALUES (1)
ON CONFLICT ("id") DO NOTHING;

-- 3. Departmental Clearance Checkpoints Catalog
CREATE TABLE IF NOT EXISTS "clearance_checkpoints_catalog" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "title" text NOT NULL,
  "department" text NOT NULL,
  "description" text,
  "sort_order" integer NOT NULL DEFAULT 100,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

-- Seed default catalog items if empty
INSERT INTO "clearance_checkpoints_catalog" ("title", "department", "description", "sort_order")
SELECT 'Laptop & Peripheral Hardware Return', 'IT', 'Return company laptop, charger, monitor, and peripherals in good working order', 10
WHERE NOT EXISTS (SELECT 1 FROM "clearance_checkpoints_catalog" WHERE "title" = 'Laptop & Peripheral Hardware Return');

INSERT INTO "clearance_checkpoints_catalog" ("title", "department", "description", "sort_order")
SELECT 'Corporate Email & Cloud Account Deprovisioning', 'IT', 'Revoke GSuite/Office365, AWS, GitHub, and corporate VPN credentials', 20
WHERE NOT EXISTS (SELECT 1 FROM "clearance_checkpoints_catalog" WHERE "title" = 'Corporate Email & Cloud Account Deprovisioning');

INSERT INTO "clearance_checkpoints_catalog" ("title", "department", "description", "sort_order")
SELECT 'Corporate Credit Card & Expense Reconciliation', 'Finance', 'Settle pending travel reimbursements, company card dues, or petty cash balances', 30
WHERE NOT EXISTS (SELECT 1 FROM "clearance_checkpoints_catalog" WHERE "title" = 'Corporate Credit Card & Expense Reconciliation');

INSERT INTO "clearance_checkpoints_catalog" ("title", "department", "description", "sort_order")
SELECT 'Access Badge & Office Key Handover', 'Administration', 'Return building RFID badge, pedestal keys, and biometric enrollment', 40
WHERE NOT EXISTS (SELECT 1 FROM "clearance_checkpoints_catalog" WHERE "title" = 'Access Badge & Office Key Handover');

INSERT INTO "clearance_checkpoints_catalog" ("title", "department", "description", "sort_order")
SELECT 'Knowledge Transfer & Project Documentation Sign-off', 'Operations', 'Handover ongoing projects, credentials, and documentation to assigned replacement', 50
WHERE NOT EXISTS (SELECT 1 FROM "clearance_checkpoints_catalog" WHERE "title" = 'Knowledge Transfer & Project Documentation Sign-off');

-- 4. F&F Settlements Table
CREATE TABLE IF NOT EXISTS "fnf_settlements" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "employee_id" uuid NOT NULL REFERENCES "employees"("id") ON DELETE CASCADE,
  "status" text NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft', 'approved', 'settled')),
  "resignation_date" date NOT NULL,
  "last_working_day" date NOT NULL,
  "exit_reason" text,
  "notice_required_days" integer NOT NULL DEFAULT 60,
  "notice_served_days" integer NOT NULL DEFAULT 0,
  "notice_shortfall_days" integer NOT NULL DEFAULT 0,
  "notice_recovery_amount" numeric(12,2) NOT NULL DEFAULT 0.00,
  "notice_waived" boolean NOT NULL DEFAULT false,
  "notice_waiver_reason" text,
  "prorated_salary_amount" numeric(12,2) NOT NULL DEFAULT 0.00,
  "prorated_payable_days" numeric(5,2) NOT NULL DEFAULT 0.00,
  "encashed_days" numeric(5,2) NOT NULL DEFAULT 0.00,
  "leave_encashment_amount" numeric(12,2) NOT NULL DEFAULT 0.00,
  "gratuity_amount" numeric(12,2) NOT NULL DEFAULT 0.00,
  "gratuity_years" numeric(4,2) NOT NULL DEFAULT 0.00,
  "gratuity_waived" boolean NOT NULL DEFAULT false,
  "asset_recovery_amount" numeric(12,2) NOT NULL DEFAULT 0.00,
  "gross_settlement" numeric(12,2) NOT NULL DEFAULT 0.00,
  "settlement_tds" numeric(12,2) NOT NULL DEFAULT 0.00,
  "net_settlement" numeric(12,2) NOT NULL DEFAULT 0.00,
  "recovery_demand_amount" numeric(12,2) NOT NULL DEFAULT 0.00,
  "notes" text,
  "approved_by" uuid REFERENCES "employees"("id"),
  "settled_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "unique_active_fnf_per_employee" UNIQUE ("employee_id")
);

-- 5. F&F Clearances Table
CREATE TABLE IF NOT EXISTS "fnf_clearances" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "settlement_id" uuid NOT NULL REFERENCES "fnf_settlements"("id") ON DELETE CASCADE,
  "checkpoint_name" text NOT NULL,
  "department" text NOT NULL,
  "status" text NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending', 'cleared', 'waived')),
  "recovery_amount" numeric(12,2) NOT NULL DEFAULT 0.00,
  "cleared_by" uuid REFERENCES "employees"("id"),
  "notes" text,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

-- 6. Immutability Trigger for Settled Records
CREATE OR REPLACE FUNCTION check_fnf_settlement_lock()
RETURNS trigger AS $$
BEGIN
  IF OLD.status = 'settled' THEN
    RAISE EXCEPTION 'Settled F&F separation records are permanently locked and cannot be modified or deleted.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "trg_check_fnf_settlement_lock" ON "fnf_settlements";
CREATE TRIGGER "trg_check_fnf_settlement_lock"
BEFORE UPDATE OR DELETE ON "fnf_settlements"
FOR EACH ROW
EXECUTE FUNCTION check_fnf_settlement_lock();

-- 7. Row-Level Security Policies
ALTER TABLE "fnf_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "clearance_checkpoints_catalog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "fnf_settlements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "fnf_clearances" ENABLE ROW LEVEL SECURITY;

-- fnf_settings policies
DROP POLICY IF EXISTS "fnf_settings_read_all" ON "fnf_settings";
CREATE POLICY "fnf_settings_read_all" ON "fnf_settings"
FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "fnf_settings_hr_manage" ON "fnf_settings";
CREATE POLICY "fnf_settings_hr_manage" ON "fnf_settings"
FOR ALL TO authenticated USING (has_role(auth.uid(), 'hr_admin'));

-- clearance_checkpoints_catalog policies
DROP POLICY IF EXISTS "checkpoints_catalog_read_all" ON "clearance_checkpoints_catalog";
CREATE POLICY "checkpoints_catalog_read_all" ON "clearance_checkpoints_catalog"
FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "checkpoints_catalog_hr_manage" ON "clearance_checkpoints_catalog";
CREATE POLICY "checkpoints_catalog_hr_manage" ON "clearance_checkpoints_catalog"
FOR ALL TO authenticated USING (has_role(auth.uid(), 'hr_admin'));

-- fnf_settlements policies
DROP POLICY IF EXISTS "fnf_settlements_hr_manage" ON "fnf_settlements";
CREATE POLICY "fnf_settlements_hr_manage" ON "fnf_settlements"
FOR ALL TO authenticated USING (has_role(auth.uid(), 'hr_admin'));

DROP POLICY IF EXISTS "fnf_settlements_employee_read_own_settled" ON "fnf_settlements";
CREATE POLICY "fnf_settlements_employee_read_own_settled" ON "fnf_settlements"
FOR SELECT TO authenticated USING (
  status = 'settled' AND employee_id = (
    SELECT e.id FROM "employees" e WHERE e.user_id = auth.uid()
  )
);

-- fnf_clearances policies
DROP POLICY IF EXISTS "fnf_clearances_hr_manage" ON "fnf_clearances";
CREATE POLICY "fnf_clearances_hr_manage" ON "fnf_clearances"
FOR ALL TO authenticated USING (has_role(auth.uid(), 'hr_admin'));

DROP POLICY IF EXISTS "fnf_clearances_employee_read_own" ON "fnf_clearances";
CREATE POLICY "fnf_clearances_employee_read_own" ON "fnf_clearances"
FOR SELECT TO authenticated USING (
  EXISTS (
    SELECT 1 FROM "fnf_settlements" s
    JOIN "employees" e ON e.id = s.employee_id
    WHERE s.id = fnf_clearances.settlement_id
    AND s.status = 'settled'
    AND e.user_id = auth.uid()
  )
);
