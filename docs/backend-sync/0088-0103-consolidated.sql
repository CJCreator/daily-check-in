-- Consolidated migrations 0088-0103 from drizzle/migrations, in order.
-- For the Lovable backend SQL editor. 0088 drops demo_requests (approved by owner).
-- Built by concatenation; source files are unchanged.
BEGIN;

-- ===== 0088_drop_demo_requests.sql =====
-- Internal-only app: the public landing page and its demo-request flow are
-- gone. DROP TABLE ... CASCADE also removes the table's indexes, constraints,
-- grants and policies (there were none for client roles).
DROP TABLE IF EXISTS public.demo_requests CASCADE;


-- ===== 0089_tax_declarations_server_writes.sql =====
-- 0089: tax declarations and YTD accumulators become server-written (spec D10, WP 6.2).
--
-- Employees declare their regime and investments on /tax-declaration, and payroll keeps year-to-date
-- totals. Both are written only through server functions with the service-role client, after a
-- permission check. The browser role keeps SELECT, and RLS limits it to the owner and to HR
-- (company-wide salary.view). Direct INSERT/UPDATE/DELETE from the browser is revoked, which also
-- closes the old "owner may edit while draft or submitted" policy: an employee could previously set
-- verified_by / status on their own row.

-- 1. Reads: the owner, or company-wide salary.view (HR). Re-stated so the intent is in one place.
DROP POLICY IF EXISTS "tax declarations readable by owner or admin" ON public.employee_tax_declarations;
DROP POLICY IF EXISTS "tax declarations readable by owner or hr" ON public.employee_tax_declarations;
CREATE POLICY "tax declarations readable by owner or hr" ON public.employee_tax_declarations
  FOR SELECT TO authenticated
  USING (
    public.has_org_permission('salary.view')
    OR employee_id = public.current_employee_id()
  );

-- 2. No browser writes: the editable policy goes and the grants are revoked.
DROP POLICY IF EXISTS "tax declarations editable by owner or admin" ON public.employee_tax_declarations;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.employee_tax_declarations FROM authenticated, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.payroll_ytd_accumulators FROM authenticated, anon;
REVOKE SELECT ON public.employee_tax_declarations FROM anon;
REVOKE SELECT ON public.payroll_ytd_accumulators FROM anon;

GRANT SELECT ON public.employee_tax_declarations TO authenticated;
GRANT SELECT ON public.payroll_ytd_accumulators TO authenticated;
GRANT ALL ON public.employee_tax_declarations TO service_role;
GRANT ALL ON public.payroll_ytd_accumulators TO service_role;

-- 3. Financial years are written as '2026-27'. NOT VALID so rows from before this migration are not
--    rechecked; new and changed rows must match.
DO $$
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'employee_tax_declarations_fy_format'
  ) THEN
    ALTER TABLE public.employee_tax_declarations
      ADD CONSTRAINT employee_tax_declarations_fy_format
      CHECK (financial_year ~ '^[0-9]{4}-[0-9]{2}$') NOT VALID;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'payroll_ytd_accumulators_fy_format'
  ) THEN
    ALTER TABLE public.payroll_ytd_accumulators
      ADD CONSTRAINT payroll_ytd_accumulators_fy_format
      CHECK (financial_year ~ '^[0-9]{4}-[0-9]{2}$') NOT VALID;
  END IF;
END $$;


-- ===== 0090_employee_documents.sql =====
-- 0090: employee documents (WP 6.3).
--
-- document_types           the kinds of document HR files (ID proof, contract, ...), each with a
--                          requires_expiry flag.
-- employee_documents       one row per stored file. The file itself lives in the private
--                          'employee-documents' bucket at <employee_id>/<uuid>-<filename>.
-- document_expiry_notices  one row per reminder already sent (document, window, expiry date), so the
--                          daily job never notifies twice for the same window.
--
-- Reads: an employee sees only their own, non-archived documents (documents.view, self scope);
-- HR with documents.manage at org scope sees everything, archived included; nobody else.
-- Writes go through server functions with the service role (upload, replace, archive). The browser
-- roles hold no INSERT, UPDATE or DELETE. The storage bucket policy uses the same rule, through
-- can_read_employee_document_file(), so a file is readable exactly when its row is.

-- ------------------------------------------------------------------ document types
CREATE TABLE IF NOT EXISTS public.document_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL,
  label text NOT NULL,
  requires_expiry boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 100,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT document_types_key_format CHECK (key ~ '^[a-z][a-z0-9_]*$'),
  CONSTRAINT document_types_label_not_blank CHECK (length(btrim(label)) > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS document_types_key_unique ON public.document_types (key);

INSERT INTO public.document_types (key, label, requires_expiry, sort_order) VALUES
  ('id_proof', 'ID proof', false, 10),
  ('address_proof', 'Address proof', false, 20),
  ('education_certificate', 'Education certificate', false, 30),
  ('experience_certificate', 'Experience certificate', false, 40),
  ('offer_letter', 'Offer letter', false, 50),
  ('appointment_letter', 'Appointment letter', false, 60),
  ('relieving_letter', 'Relieving letter', false, 70),
  ('contract', 'Contract', true, 80),
  ('other', 'Other', false, 90)
ON CONFLICT (key) DO NOTHING;

-- ------------------------------------------------------------------ documents
CREATE TABLE IF NOT EXISTS public.employee_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  type_id uuid NOT NULL REFERENCES public.document_types(id) ON DELETE RESTRICT,
  title text NOT NULL,
  file_name text NOT NULL,
  storage_path text NOT NULL,
  content_type text NOT NULL,
  size_bytes integer NOT NULL,
  issued_on date,
  expires_on date,
  uploaded_by uuid,
  replaces_document_id uuid REFERENCES public.employee_documents(id) ON DELETE SET NULL,
  archived_at timestamptz,
  archived_by uuid,
  archive_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT employee_documents_title_not_blank CHECK (length(btrim(title)) > 0),
  CONSTRAINT employee_documents_content_type CHECK (
    content_type IN ('application/pdf', 'image/png', 'image/jpeg')
  ),
  CONSTRAINT employee_documents_size CHECK (size_bytes > 0 AND size_bytes <= 10485760),
  CONSTRAINT employee_documents_dates CHECK (
    issued_on IS NULL OR expires_on IS NULL OR expires_on >= issued_on
  ),
  CONSTRAINT employee_documents_path_layout CHECK (
    storage_path LIKE employee_id::text || '/%'
  ),
  CONSTRAINT employee_documents_archive_reason_needs_archive CHECK (
    archive_reason IS NULL OR archived_at IS NOT NULL
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS employee_documents_path_unique
  ON public.employee_documents (storage_path);
CREATE INDEX IF NOT EXISTS employee_documents_employee_idx
  ON public.employee_documents (employee_id, created_at DESC);
CREATE INDEX IF NOT EXISTS employee_documents_expiry_idx
  ON public.employee_documents (expires_on) WHERE archived_at IS NULL AND expires_on IS NOT NULL;

-- A document whose type requires an expiry date cannot be filed without one, and the file's owner
-- and location never change after insert (a move would break the path rule the bucket relies on).
CREATE OR REPLACE FUNCTION public.guard_employee_document()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
  IF TG_OP = 'INSERT' THEN
    IF NEW.expires_on IS NULL AND EXISTS (
      SELECT 1 FROM public.document_types t WHERE t.id = NEW.type_id AND t.requires_expiry
    ) THEN
      RAISE EXCEPTION 'This document type requires an expiry date.'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.employee_id IS DISTINCT FROM OLD.employee_id
     OR NEW.storage_path IS DISTINCT FROM OLD.storage_path
     OR NEW.type_id IS DISTINCT FROM OLD.type_id
     OR NEW.size_bytes IS DISTINCT FROM OLD.size_bytes
     OR NEW.content_type IS DISTINCT FROM OLD.content_type THEN
    RAISE EXCEPTION 'A stored document''s owner, type, file and location cannot change. Upload a replacement instead.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_employee_document ON public.employee_documents;
CREATE TRIGGER guard_employee_document
  BEFORE INSERT OR UPDATE ON public.employee_documents
  FOR EACH ROW EXECUTE FUNCTION public.guard_employee_document();

-- ------------------------------------------------------------------ reminders already sent
CREATE TABLE IF NOT EXISTS public.document_expiry_notices (
  document_id uuid NOT NULL REFERENCES public.employee_documents(id) ON DELETE CASCADE,
  window_days integer NOT NULL CHECK (window_days IN (0, 7, 30)),
  expires_on date NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (document_id, window_days, expires_on)
);

-- ------------------------------------------------------------------ RLS and grants
ALTER TABLE public.document_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_expiry_notices ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.document_types FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.employee_documents FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.document_expiry_notices FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.document_types TO authenticated;
GRANT SELECT ON public.employee_documents TO authenticated;
GRANT ALL ON public.document_types TO service_role;
GRANT ALL ON public.employee_documents TO service_role;
GRANT ALL ON public.document_expiry_notices TO service_role;

DROP POLICY IF EXISTS "document types readable by signed-in users" ON public.document_types;
CREATE POLICY "document types readable by signed-in users" ON public.document_types
  FOR SELECT TO authenticated
  USING (auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS "documents readable by document managers" ON public.employee_documents;
CREATE POLICY "documents readable by document managers" ON public.employee_documents
  FOR SELECT TO authenticated
  USING (public.has_org_permission('documents.manage'));

DROP POLICY IF EXISTS "documents readable by their owner" ON public.employee_documents;
CREATE POLICY "documents readable by their owner" ON public.employee_documents
  FOR SELECT TO authenticated
  USING (
    archived_at IS NULL
    AND employee_id = public.current_employee_id()
    AND public.can('documents.view', employee_id)
    AND public.alumni_access_active(employee_id)
  );

-- ------------------------------------------------------------------ storage
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'employee-documents',
  'employee-documents',
  false,
  10485760,
  ARRAY['application/pdf', 'image/png', 'image/jpeg']::text[]
)
ON CONFLICT (id) DO NOTHING;

-- Same rule as the table policies, keyed by the object path <employee_id>/<uuid>-<filename>.
CREATE OR REPLACE FUNCTION public.can_read_employee_document_file(_object_name text)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT _object_name IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.employee_documents d
    WHERE d.storage_path = _object_name
      AND (
        public.has_org_permission('documents.manage')
        OR (
          d.archived_at IS NULL
          AND d.employee_id = public.current_employee_id()
          AND public.can('documents.view', d.employee_id)
          AND public.alumni_access_active(d.employee_id)
        )
      )
  );
$$;

REVOKE EXECUTE ON FUNCTION public.can_read_employee_document_file(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_employee_document_file(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_read_employee_document_file(text) TO service_role;

DROP POLICY IF EXISTS "employee documents readable by authorized users" ON storage.objects;
CREATE POLICY "employee documents readable by authorized users"
ON storage.objects FOR SELECT
TO authenticated
USING (
  bucket_id = 'employee-documents'
  AND public.can_read_employee_document_file(storage.objects.name)
);
-- No INSERT, UPDATE or DELETE policy for the browser roles: files are written only by the server
-- functions with the service role, after they have checked the caller and validated the file.

REVOKE EXECUTE ON FUNCTION public.guard_employee_document() FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------------ daily expiry reminders
-- Scheduler for /api/public/cron/document-expiry, same pattern as 0057 and 0081.
-- Inert (a NOTICE, no error) until app_config.app_base_url is set.
INSERT INTO public.cron_secrets (name) VALUES ('document_expiry') ON CONFLICT (name) DO NOTHING;

DO $$
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    -- Daily at 08:30 IST = 03:00 UTC.
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'document-expiry-daily') THEN
      PERFORM cron.unschedule('document-expiry-daily');
    END IF;
    PERFORM cron.schedule(
      'document-expiry-daily',
      '0 3 * * *',
      $job$SELECT public.trigger_scheduled_route('document_expiry', '/api/public/cron/document-expiry')$job$
    );
  END IF;
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'pg_cron registration skipped: %', SQLERRM;
END $$;


-- ===== 0091_asset_register.sql =====
-- 0091: asset register (WP 6.6) and exit clearance integration.
--
-- assets            one row per company asset (laptop, phone, badge ...).
-- asset_assignments who holds it, since when, and how it ended (returned, or recovered /
--                   written off with an amount).
--
-- Rules held in SQL, not only in the server functions:
--   * an asset has at most one open assignment (partial unique index);
--   * an asset in status lost or retired cannot be assigned, nor one already assigned;
--   * returning sets the asset back to available; recording a recovery marks it lost;
--   * assets.status cannot say 'assigned' without an open assignment, or leave 'assigned'
--     while one is open;
--   * exit: an open assignment gives the employee's F&F settlement a clearance checkpoint
--     "Return <asset name>" (fnf_clearances.asset_assignment_id). That checkpoint cannot be
--     cleared or waived while the assignment is open, and the settlement cannot be settled
--     while the employee holds an open assignment. Returning or recovering the asset clears
--     the checkpoint and puts recovered_value into recovery_amount, which the F&F draft
--     already sums into asset_recovery_amount.
-- Reads: HR (assets.manage) sees everything; an employee sees only their own assignments and
-- the assets on them. Writes go through server functions (service role).

CREATE TABLE IF NOT EXISTS public.assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tag text NOT NULL,
  name text NOT NULL,
  category text NOT NULL DEFAULT 'other',
  serial_number text,
  purchase_date date,
  status text NOT NULL DEFAULT 'available'
    CHECK (status IN ('available', 'assigned', 'lost', 'retired')),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT assets_tag_not_blank CHECK (length(btrim(tag)) > 0),
  CONSTRAINT assets_name_not_blank CHECK (length(btrim(name)) > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS assets_tag_unique ON public.assets (lower(tag));

CREATE TABLE IF NOT EXISTS public.asset_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id uuid NOT NULL REFERENCES public.assets(id) ON DELETE RESTRICT,
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  assigned_on date NOT NULL DEFAULT CURRENT_DATE,
  assigned_by uuid,
  returned_on date,
  returned_condition text,
  recovered_value numeric(12,2) CHECK (recovered_value IS NULL OR recovered_value >= 0),
  recovered_on date,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT asset_assignment_one_ending CHECK (returned_on IS NULL OR recovered_on IS NULL),
  CONSTRAINT asset_assignment_recovery_has_value
    CHECK (recovered_on IS NULL OR recovered_value IS NOT NULL),
  CONSTRAINT asset_assignment_return_after_assign
    CHECK (returned_on IS NULL OR returned_on >= assigned_on)
);
CREATE UNIQUE INDEX IF NOT EXISTS asset_assignments_one_open
  ON public.asset_assignments (asset_id)
  WHERE returned_on IS NULL AND recovered_on IS NULL;
CREATE INDEX IF NOT EXISTS asset_assignments_employee_idx
  ON public.asset_assignments (employee_id);

ALTER TABLE public.fnf_clearances
  ADD COLUMN IF NOT EXISTS asset_assignment_id uuid
  REFERENCES public.asset_assignments(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS fnf_clearances_asset_assignment_unique
  ON public.fnf_clearances (asset_assignment_id) WHERE asset_assignment_id IS NOT NULL;

-- ---------------------------------------------------------------- RLS and grants
ALTER TABLE public.assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.asset_assignments ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.assets FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.asset_assignments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.assets TO authenticated;
GRANT SELECT ON public.asset_assignments TO authenticated;
GRANT ALL ON public.assets TO service_role;
GRANT ALL ON public.asset_assignments TO service_role;

DROP POLICY IF EXISTS "assets readable by asset managers" ON public.assets;
CREATE POLICY "assets readable by asset managers" ON public.assets
  FOR SELECT TO authenticated USING (public.can('assets.manage'));

DROP POLICY IF EXISTS "assets readable by current or past holder" ON public.assets;
CREATE POLICY "assets readable by current or past holder" ON public.assets
  FOR SELECT TO authenticated USING (
    EXISTS (
      SELECT 1 FROM public.asset_assignments a
      WHERE a.asset_id = assets.id AND a.employee_id = public.current_employee_id()
    )
  );

DROP POLICY IF EXISTS "assignments readable by asset managers" ON public.asset_assignments;
CREATE POLICY "assignments readable by asset managers" ON public.asset_assignments
  FOR SELECT TO authenticated USING (public.can('assets.manage'));

DROP POLICY IF EXISTS "assignments readable by holder" ON public.asset_assignments;
CREATE POLICY "assignments readable by holder" ON public.asset_assignments
  FOR SELECT TO authenticated USING (employee_id = public.current_employee_id());

-- ---------------------------------------------------------------- asset guards
CREATE OR REPLACE FUNCTION public.guard_asset_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_open boolean;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'assigned' THEN
      RAISE EXCEPTION 'An asset becomes assigned only by assigning it to an employee.';
    END IF;
    RETURN NEW;
  END IF;
  NEW.updated_at := now();
  SELECT EXISTS (
    SELECT 1 FROM public.asset_assignments
    WHERE asset_id = NEW.id AND returned_on IS NULL AND recovered_on IS NULL
  ) INTO v_open;
  IF v_open AND NEW.status <> 'assigned' THEN
    RAISE EXCEPTION 'This asset is assigned to an employee. Record its return or recovery first.';
  END IF;
  IF NOT v_open AND NEW.status = 'assigned' THEN
    RAISE EXCEPTION 'An asset becomes assigned only by assigning it to an employee.';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_assets_guard_status ON public.assets;
CREATE TRIGGER trg_assets_guard_status
  BEFORE INSERT OR UPDATE ON public.assets
  FOR EACH ROW EXECUTE FUNCTION public.guard_asset_status();

CREATE OR REPLACE FUNCTION public.guard_asset_assignment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_status text;
  IF TG_OP = 'INSERT' THEN
    IF NEW.returned_on IS NOT NULL OR NEW.recovered_on IS NOT NULL THEN
      RAISE EXCEPTION 'A new assignment starts open.';
    END IF;
    SELECT status INTO v_status FROM public.assets WHERE id = NEW.asset_id FOR UPDATE;
    IF v_status IS NULL THEN
      RAISE EXCEPTION 'Asset not found.';
    END IF;
    IF v_status IN ('lost', 'retired') THEN
      RAISE EXCEPTION 'A % asset cannot be assigned.', v_status;
    END IF;
    IF v_status <> 'available' THEN
      RAISE EXCEPTION 'This asset is already assigned. Return it first.';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.asset_id <> OLD.asset_id OR NEW.employee_id <> OLD.employee_id
     OR NEW.assigned_on <> OLD.assigned_on THEN
    RAISE EXCEPTION 'An assignment cannot be moved to another asset or employee.';
  END IF;
  IF OLD.returned_on IS NOT NULL OR OLD.recovered_on IS NOT NULL THEN
    RAISE EXCEPTION 'This assignment is already closed.';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_asset_assignments_guard ON public.asset_assignments;
CREATE TRIGGER trg_asset_assignments_guard
  BEFORE INSERT OR UPDATE ON public.asset_assignments
  FOR EACH ROW EXECUTE FUNCTION public.guard_asset_assignment();

-- Add the "Return <asset>" checkpoint for every open assignment of an employee whose F&F
-- settlement is not yet settled. Called after an assignment is made and by offboarding.
CREATE OR REPLACE FUNCTION public.sync_asset_clearances(_employee uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_settlement uuid;
  v_count integer;
  SELECT id INTO v_settlement FROM public.fnf_settlements
   WHERE employee_id = _employee AND status <> 'settled';
  IF v_settlement IS NULL THEN
    RETURN 0;
  END IF;
  INSERT INTO public.fnf_clearances (settlement_id, checkpoint_name, department, status, recovery_amount, asset_assignment_id)
  SELECT v_settlement, 'Return ' || s.name, 'Assets', 'pending', 0, a.id
    FROM public.asset_assignments a
    JOIN public.assets s ON s.id = a.asset_id
   WHERE a.employee_id = _employee AND a.returned_on IS NULL AND a.recovered_on IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.fnf_clearances c WHERE c.asset_assignment_id = a.id);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.asset_assignment_after_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_settlement uuid;
  IF TG_OP = 'INSERT' THEN
    UPDATE public.assets SET status = 'assigned' WHERE id = NEW.asset_id;
    PERFORM public.sync_asset_clearances(NEW.employee_id);
    RETURN NEW;
  END IF;

  -- UPDATE that closed the assignment
  IF NEW.returned_on IS NOT NULL THEN
    UPDATE public.assets SET status = 'available' WHERE id = NEW.asset_id;
  ELSIF NEW.recovered_on IS NOT NULL THEN
    UPDATE public.assets SET status = 'lost' WHERE id = NEW.asset_id;
  END IF;

  IF NEW.returned_on IS NOT NULL OR NEW.recovered_on IS NOT NULL THEN
    UPDATE public.fnf_clearances c
       SET status = 'cleared',
           recovery_amount = COALESCE(NEW.recovered_value, 0),
           updated_at = now()
      FROM public.fnf_settlements s
     WHERE c.asset_assignment_id = NEW.id AND s.id = c.settlement_id AND s.status <> 'settled'
    RETURNING c.settlement_id INTO v_settlement;
    IF v_settlement IS NOT NULL THEN
      -- The recovery total changed: an earlier preparation no longer covers it.
      UPDATE public.fnf_settlements s
         SET asset_recovery_amount = (SELECT COALESCE(SUM(recovery_amount), 0)
                                        FROM public.fnf_clearances WHERE settlement_id = s.id),
             prepared_by_user_id = NULL,
             updated_at = now()
       WHERE s.id = v_settlement;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_asset_assignments_after_write ON public.asset_assignments;
CREATE TRIGGER trg_asset_assignments_after_write
  AFTER INSERT OR UPDATE ON public.asset_assignments
  FOR EACH ROW EXECUTE FUNCTION public.asset_assignment_after_write();

-- An asset checkpoint cannot be cleared or waived while the asset is still out.
CREATE OR REPLACE FUNCTION public.guard_asset_clearance()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
  IF NEW.asset_assignment_id IS NOT NULL AND NEW.status IN ('cleared', 'waived') THEN
    IF EXISTS (
      SELECT 1 FROM public.asset_assignments a
       WHERE a.id = NEW.asset_assignment_id AND a.returned_on IS NULL AND a.recovered_on IS NULL
    ) THEN
      RAISE EXCEPTION 'This asset has not been returned. Record the return, or record it as recovered with an amount, before clearing it.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_fnf_clearances_guard_asset ON public.fnf_clearances;
CREATE TRIGGER trg_fnf_clearances_guard_asset
  BEFORE INSERT OR UPDATE ON public.fnf_clearances
  FOR EACH ROW EXECUTE FUNCTION public.guard_asset_clearance();

-- A settlement cannot settle while the employee still holds an open asset, even if no
-- checkpoint row was ever created for it.
CREATE OR REPLACE FUNCTION public.guard_fnf_open_assets()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
  IF NEW.status = 'settled' AND OLD.status IS DISTINCT FROM 'settled' AND EXISTS (
    SELECT 1 FROM public.asset_assignments a
     WHERE a.employee_id = NEW.employee_id AND a.returned_on IS NULL AND a.recovered_on IS NULL
  ) THEN
    RAISE EXCEPTION 'Cannot settle: this employee still holds company assets. Record each as returned, or recovered with an amount.';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_fnf_settlements_open_assets ON public.fnf_settlements;
CREATE TRIGGER trg_fnf_settlements_open_assets
  BEFORE UPDATE ON public.fnf_settlements
  FOR EACH ROW EXECUTE FUNCTION public.guard_fnf_open_assets();

REVOKE EXECUTE ON FUNCTION public.guard_asset_status() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.guard_asset_assignment() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.sync_asset_clearances(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.asset_assignment_after_write() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.guard_asset_clearance() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.guard_fnf_open_assets() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_asset_clearances(uuid) TO service_role;


-- ===== 0092_data_retention.sql =====
-- -----------------------------------------------------------------------------
-- 0092. Data retention (WP 6.9).
--
-- Admin sets how long each record type is kept. The database refuses any period shorter than the
-- statutory minimum, and no browser role (nor the service role) can change that minimum: only a
-- migration can. A weekly scheduled run produces a dry-run report; a purge runs only when an admin
-- confirms it on /data-retention after a fresh dry run.
--
-- STATUTORY FLOORS (assumptions, to be confirmed with the company's accountant):
--   payroll runs, payslips, F&F settlements, tax declarations / Form 16 data: 8 years (2920 days),
--     the conservative reading of the Income-tax and PF / ESI record rules.
--   attendance entries, work sessions, leave requests, leave balances: 3 years (1095 days),
--     the conservative reading of the labour-law register rules.
--   notifications, sent-email log, scheduled-job log: no statutory period (0), operational data.
--
-- audit_logs is NOT a retention type. The CHECK on record_type and retention_candidates() both
-- refuse it, so it can never be selected, archived or purged by this feature.
--
-- Payroll types (payroll_runs, payslips, fnf_settlements, employee_tax_declarations) carry
-- implemented = false: their policy row exists so the period and floor are recorded, but no
-- archive/purge executor exists, because finalized and published payroll rows are locked by
-- database guards (0012, 0082). A later migration that adds an executor flips implemented.
--
-- EXTENSION POINT (WP 6.3 documents): add a seed row to retention_policies, a WHEN branch in
-- retention_candidates(), retention_archive_rows() and retention_delete_rows(), and set
-- implemented = true, all in that package's own migration. Nothing else in this file changes.
-- -----------------------------------------------------------------------------

-- 1. Policies ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.retention_policies (
  record_type text PRIMARY KEY,
  label text NOT NULL,
  description text NOT NULL DEFAULT '',
  retention_days integer NOT NULL,
  statutory_minimum_days integer NOT NULL DEFAULT 0,
  action text NOT NULL DEFAULT 'archive',
  enabled boolean NOT NULL DEFAULT false,
  implemented boolean NOT NULL DEFAULT false,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT retention_policies_action_check CHECK (action IN ('archive', 'purge')),
  CONSTRAINT retention_policies_positive CHECK (retention_days > 0 AND statutory_minimum_days >= 0),
  CONSTRAINT retention_policies_statutory_floor CHECK (retention_days >= statutory_minimum_days),
  CONSTRAINT retention_policies_never_audit CHECK (record_type <> 'audit_logs'),
  CONSTRAINT retention_policies_enabled_needs_executor CHECK (NOT enabled OR implemented)
);

ALTER TABLE public.retention_policies ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "retention policies readable by settings managers" ON public.retention_policies;
CREATE POLICY "retention policies readable by settings managers" ON public.retention_policies
  FOR SELECT TO authenticated
  USING (public.has_org_permission('settings.manage'));

REVOKE ALL ON public.retention_policies FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.retention_policies TO authenticated;
GRANT SELECT, UPDATE ON public.retention_policies TO service_role;

-- The floor, the key and the executor flag are changed by migrations only. This trigger is
-- SECURITY INVOKER on purpose: current_user is the caller's database role, so a migration (run as
-- the owner) passes and every API role is refused.
CREATE OR REPLACE FUNCTION public.guard_retention_policy()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
  IF current_user IN ('anon', 'authenticated', 'service_role') THEN
    IF TG_OP IN ('INSERT', 'DELETE') THEN
      RAISE EXCEPTION 'Retention record types are added or removed by a migration only.';
    END IF;
    IF NEW.record_type IS DISTINCT FROM OLD.record_type
       OR NEW.statutory_minimum_days IS DISTINCT FROM OLD.statutory_minimum_days
       OR NEW.implemented IS DISTINCT FROM OLD.implemented THEN
      RAISE EXCEPTION 'The statutory minimum can only be changed by a migration.';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.guard_retention_policy() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_retention_policy_guard ON public.retention_policies;
CREATE TRIGGER trg_retention_policy_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.retention_policies
  FOR EACH ROW EXECUTE FUNCTION public.guard_retention_policy();

INSERT INTO public.retention_policies
  (record_type, label, description, retention_days, statutory_minimum_days, action, enabled, implemented)
VALUES
  ('payroll_runs', 'Payroll runs',
   'Monthly payroll runs. Statutory minimum 8 years.', 2920, 2920, 'archive', false, false),
  ('payslips', 'Payslips',
   'Employee payslips. Statutory minimum 8 years.', 2920, 2920, 'archive', false, false),
  ('fnf_settlements', 'Full and final settlements',
   'Final settlement records. Statutory minimum 8 years.', 2920, 2920, 'archive', false, false),
  ('employee_tax_declarations', 'Tax declarations and Form 16 data',
   'Tax declarations and the data behind Form 16. Statutory minimum 8 years.', 2920, 2920, 'archive', false, false),
  ('attendance_entries', 'Attendance entries',
   'Daily attendance entries of archived employees. Statutory minimum 3 years.', 1825, 1095, 'archive', true, true),
  ('work_sessions', 'Work sessions and breaks',
   'Check-in and check-out sessions, with their breaks and corrections, of archived employees. Statutory minimum 3 years.',
   1825, 1095, 'archive', true, true),
  ('leave_requests', 'Leave records',
   'Leave requests and their approval events for archived employees. Statutory minimum 3 years.',
   1825, 1095, 'archive', true, true),
  ('leave_balances', 'Leave balances',
   'Yearly leave balances of archived employees. Statutory minimum 3 years.', 1825, 1095, 'archive', true, true),
  ('notifications', 'Notifications',
   'In-app notifications. No statutory minimum.', 365, 0, 'purge', true, true),
  ('notification_emails_sent', 'Sent email log',
   'Log of notification emails sent. No statutory minimum.', 365, 0, 'purge', true, true),
  ('cron_job_runs', 'Scheduled job log',
   'Run history of scheduled jobs. No statutory minimum.', 365, 0, 'purge', true, true)
ON CONFLICT (record_type) DO NOTHING;

-- 2. Run history and cold storage --------------------------------------------
CREATE TABLE IF NOT EXISTS public.retention_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at timestamptz NOT NULL DEFAULT now(),
  mode text NOT NULL,
  counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  started_by uuid,
  CONSTRAINT retention_runs_mode_check CHECK (mode IN ('dry_run', 'execute'))
);
CREATE INDEX IF NOT EXISTS retention_runs_started_at_idx ON public.retention_runs (started_at DESC);

ALTER TABLE public.retention_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "retention runs readable by settings managers" ON public.retention_runs;
CREATE POLICY "retention runs readable by settings managers" ON public.retention_runs
  FOR SELECT TO authenticated
  USING (public.has_org_permission('settings.manage'));

REVOKE ALL ON public.retention_runs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.retention_runs TO authenticated;
GRANT SELECT, INSERT ON public.retention_runs TO service_role;

-- Rows moved out of live tables by an 'archive' policy. Service role only: no policy, no grant.
CREATE TABLE IF NOT EXISTS public.retention_archive (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid REFERENCES public.retention_runs (id),
  record_type text NOT NULL,
  source_id uuid NOT NULL,
  payload jsonb NOT NULL,
  archived_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT retention_archive_never_audit CHECK (record_type <> 'audit_logs')
);
CREATE INDEX IF NOT EXISTS retention_archive_type_idx ON public.retention_archive (record_type, archived_at);

ALTER TABLE public.retention_archive ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.retention_archive FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.retention_archive TO service_role;

-- 3. Cutoff and candidates ---------------------------------------------------
-- Records dated before this IST calendar date are past their retention period.
CREATE OR REPLACE FUNCTION public.retention_cutoff(_days integer)
RETURNS date
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT ((now() AT TIME ZONE 'Asia/Kolkata')::date - _days);
$$;
REVOKE EXECUTE ON FUNCTION public.retention_cutoff(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.retention_cutoff(integer) TO service_role;

-- True when a payroll run that is not yet published still covers this date: its rows are needed.
CREATE OR REPLACE FUNCTION public.retention_in_open_run(_date date)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.payroll_runs r
    WHERE r.status <> 'published' AND _date BETWEEN r.period_start AND r.period_end
  );
$$;
REVOKE EXECUTE ON FUNCTION public.retention_in_open_run(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.retention_in_open_run(date) TO service_role;

-- The employee is archived (alumni window closed). Anyone active, in notice, or still alumni is kept.
CREATE OR REPLACE FUNCTION public.retention_employee_archived(_employee_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.employees e
    WHERE e.id = _employee_id
      AND (e.is_archived OR e.offboarding_status = 'settled_and_archived')
  );
$$;
REVOKE EXECUTE ON FUNCTION public.retention_employee_archived(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.retention_employee_archived(uuid) TO service_role;

-- The single definition of "what is eligible". Dry run counts it, execute removes exactly it.
CREATE OR REPLACE FUNCTION public.retention_candidates(_type text, _cutoff date)
RETURNS SETOF uuid
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  v_ts timestamptz := (_cutoff::timestamp AT TIME ZONE 'Asia/Kolkata');
  IF _type = 'audit_logs' THEN
    RAISE EXCEPTION 'audit_logs is never subject to retention.';
  END IF;

  IF _type = 'attendance_entries' THEN
    RETURN QUERY
      SELECT a.id FROM public.attendance_entries a
      WHERE a.date < _cutoff
        AND public.retention_employee_archived(a.employee_id)
        AND NOT public.retention_in_open_run(a.date);
  ELSIF _type = 'work_sessions' THEN
    RETURN QUERY
      SELECT s.id FROM public.work_sessions s
      WHERE s.date < _cutoff
        AND public.retention_employee_archived(s.employee_id)
        AND NOT public.retention_in_open_run(s.date);
  ELSIF _type = 'leave_requests' THEN
    RETURN QUERY
      SELECT l.id FROM public.leave_requests l
      WHERE l.date < _cutoff
        AND public.retention_employee_archived(l.employee_id)
        AND NOT public.retention_in_open_run(l.date)
        AND NOT EXISTS (SELECT 1 FROM public.payroll_run_overrides o WHERE o.leave_request_id = l.id);
  ELSIF _type = 'leave_balances' THEN
    RETURN QUERY
      SELECT b.id FROM public.leave_balances b
      WHERE make_date(b.year, 12, 31) < _cutoff
        AND public.retention_employee_archived(b.employee_id);
  ELSIF _type = 'notifications' THEN
    RETURN QUERY SELECT n.id FROM public.notifications n WHERE n.created_at < v_ts;
  ELSIF _type = 'notification_emails_sent' THEN
    RETURN QUERY SELECT n.id FROM public.notification_emails_sent n WHERE n.sent_at < v_ts;
  ELSIF _type = 'cron_job_runs' THEN
    RETURN QUERY SELECT c.id FROM public.cron_job_runs c WHERE c.started_at < v_ts;
  ELSE
    RAISE EXCEPTION 'Retention is not implemented for record type %.', _type;
  END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.retention_candidates(text, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.retention_candidates(text, date) TO service_role;

-- 4. Archive and delete executors --------------------------------------------
CREATE OR REPLACE FUNCTION public.retention_archive_rows(_type text, _ids uuid[], _run uuid)
RETURNS integer
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_n integer;
  IF _type = 'attendance_entries' THEN
    INSERT INTO public.retention_archive (run_id, record_type, source_id, payload)
      SELECT _run, _type, t.id, to_jsonb(t) FROM public.attendance_entries t WHERE t.id = ANY (_ids);
  ELSIF _type = 'work_sessions' THEN
    INSERT INTO public.retention_archive (run_id, record_type, source_id, payload)
      SELECT _run, _type, t.id,
        to_jsonb(t)
          || jsonb_build_object(
               'breaks', COALESCE((SELECT jsonb_agg(to_jsonb(b)) FROM public.work_breaks b WHERE b.session_id = t.id), '[]'::jsonb),
               'corrections', COALESCE((SELECT jsonb_agg(to_jsonb(c)) FROM public.work_session_corrections c WHERE c.session_id = t.id), '[]'::jsonb))
      FROM public.work_sessions t WHERE t.id = ANY (_ids);
  ELSIF _type = 'leave_requests' THEN
    INSERT INTO public.retention_archive (run_id, record_type, source_id, payload)
      SELECT _run, _type, t.id,
        to_jsonb(t)
          || jsonb_build_object(
               'events', COALESCE((SELECT jsonb_agg(to_jsonb(e)) FROM public.leave_request_events e WHERE e.request_id = t.id), '[]'::jsonb))
      FROM public.leave_requests t WHERE t.id = ANY (_ids);
  ELSIF _type = 'leave_balances' THEN
    INSERT INTO public.retention_archive (run_id, record_type, source_id, payload)
      SELECT _run, _type, t.id, to_jsonb(t) FROM public.leave_balances t WHERE t.id = ANY (_ids);
  ELSIF _type = 'notifications' THEN
    INSERT INTO public.retention_archive (run_id, record_type, source_id, payload)
      SELECT _run, _type, t.id, to_jsonb(t) FROM public.notifications t WHERE t.id = ANY (_ids);
  ELSIF _type = 'notification_emails_sent' THEN
    INSERT INTO public.retention_archive (run_id, record_type, source_id, payload)
      SELECT _run, _type, t.id, to_jsonb(t) FROM public.notification_emails_sent t WHERE t.id = ANY (_ids);
  ELSIF _type = 'cron_job_runs' THEN
    INSERT INTO public.retention_archive (run_id, record_type, source_id, payload)
      SELECT _run, _type, t.id, to_jsonb(t) FROM public.cron_job_runs t WHERE t.id = ANY (_ids);
  ELSE
    RAISE EXCEPTION 'Retention is not implemented for record type %.', _type;
  END IF;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.retention_archive_rows(text, uuid[], uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.retention_archive_rows(text, uuid[], uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.retention_delete_rows(_type text, _ids uuid[])
RETURNS integer
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_n integer;
  IF _type = 'attendance_entries' THEN
    DELETE FROM public.attendance_entries WHERE id = ANY (_ids);
  ELSIF _type = 'work_sessions' THEN
    DELETE FROM public.work_sessions WHERE id = ANY (_ids);
  ELSIF _type = 'leave_requests' THEN
    DELETE FROM public.leave_requests WHERE id = ANY (_ids);
  ELSIF _type = 'leave_balances' THEN
    DELETE FROM public.leave_balances WHERE id = ANY (_ids);
  ELSIF _type = 'notifications' THEN
    DELETE FROM public.notifications WHERE id = ANY (_ids);
  ELSIF _type = 'notification_emails_sent' THEN
    DELETE FROM public.notification_emails_sent WHERE id = ANY (_ids);
  ELSIF _type = 'cron_job_runs' THEN
    DELETE FROM public.cron_job_runs WHERE id = ANY (_ids);
  ELSE
    RAISE EXCEPTION 'Retention is not implemented for record type %.', _type;
  END IF;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.retention_delete_rows(text, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.retention_delete_rows(text, uuid[]) TO service_role;

-- 5. The run: one transaction for the deletion, the run record and the audit row ------
CREATE OR REPLACE FUNCTION public.retention_run(_mode text, _started_by uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_run uuid := gen_random_uuid();
  v_counts jsonb := '{}'::jsonb;
  v_policy record;
  v_ids uuid[];
  v_n integer;
  v_last_change timestamptz;
  IF _mode NOT IN ('dry_run', 'execute') THEN
    RAISE EXCEPTION 'Unknown retention mode %.', _mode;
  END IF;

  IF _mode = 'execute' THEN
    SELECT max(updated_at) INTO v_last_change FROM public.retention_policies;
    IF NOT EXISTS (
      SELECT 1 FROM public.retention_runs r
      WHERE r.mode = 'dry_run'
        AND r.started_at > now() - interval '24 hours'
        AND r.started_at >= COALESCE(v_last_change, '-infinity'::timestamptz)
    ) THEN
      RAISE EXCEPTION 'Run a fresh dry run before purging. Policies changed or the last dry run is more than 24 hours old.';
    END IF;
    IF _started_by IS NULL THEN
      RAISE EXCEPTION 'A purge needs the signed-in admin who requested it.';
    END IF;
  END IF;

  -- The run row exists first so archived rows can reference it.
  INSERT INTO public.retention_runs (id, mode, counts, started_by)
  VALUES (v_run, _mode, '{}'::jsonb, _started_by);

  FOR v_policy IN
    SELECT * FROM public.retention_policies
    WHERE enabled AND implemented
    ORDER BY record_type
  LOOP
    SELECT COALESCE(array_agg(c), ARRAY[]::uuid[]) INTO v_ids
    FROM public.retention_candidates(v_policy.record_type, public.retention_cutoff(v_policy.retention_days)) AS c;

    IF _mode = 'execute' AND cardinality(v_ids) > 0 THEN
      IF v_policy.action = 'archive' THEN
        PERFORM public.retention_archive_rows(v_policy.record_type, v_ids, v_run);
      END IF;
      v_n := public.retention_delete_rows(v_policy.record_type, v_ids);
    ELSE
      v_n := cardinality(v_ids);
    END IF;
    v_counts := v_counts || jsonb_build_object(v_policy.record_type, v_n);
  END LOOP;

  UPDATE public.retention_runs SET counts = v_counts WHERE id = v_run;

  IF _mode = 'execute' THEN
    INSERT INTO public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
    VALUES (_started_by, 'retention_purge', 'retention_runs', v_run::text,
            jsonb_build_object('critical', true, 'runId', v_run, 'counts', v_counts));
  END IF;

  RETURN jsonb_build_object('run_id', v_run, 'mode', _mode, 'counts', v_counts);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.retention_run(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.retention_run(text, uuid) TO service_role;

-- 6. Weekly dry-run schedule (Sunday 02:00 IST = Saturday 20:30 UTC), same pattern as 0081.
INSERT INTO public.cron_secrets (name) VALUES ('retention') ON CONFLICT (name) DO NOTHING;

DO $$
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'retention-weekly') THEN
      PERFORM cron.unschedule('retention-weekly');
    END IF;
    PERFORM cron.schedule(
      'retention-weekly',
      '30 20 * * 6',
      $job$SELECT public.trigger_scheduled_route('retention', '/api/public/cron/retention')$job$
    );
  END IF;
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'pg_cron registration skipped: %', SQLERRM;
END $$;


-- ===== 0093_hr_letters.sql =====
-- 0093: HR letters (WP 6.4).
--
-- letter_templates   one row per letter type (offer, appointment, experience, relieving) with the
--                    text HR edits; {{placeholders}} are checked by the application before a save.
-- letter_counters    last number issued per letter type and year. Only next_letter_number() moves
--                    it, as one atomic upsert, so two simultaneous issues can never get the same
--                    number (OFF/2026/0007).
-- issued_letters     one row per letter issued: who, which template, the number, the (non-salary)
--                    variables used, and the PDF filed under the employee's documents.
--
-- Reads: HR (letters.issue, org scope) sees templates and every issued letter; an employee sees only
-- their own issued letters. Nobody writes through the browser roles; the server functions use the
-- service role after requireOrgPermission('letters.issue').
-- Rule held in SQL: an experience or relieving letter needs an employee who has started leaving
-- (offboarding_status other than 'active').

-- ------------------------------------------------------------------ templates
CREATE TABLE IF NOT EXISTS public.letter_templates (
  key text PRIMARY KEY,
  label text NOT NULL,
  body text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT letter_templates_key CHECK (key IN ('offer', 'appointment', 'experience', 'relieving')),
  CONSTRAINT letter_templates_label_not_blank CHECK (length(btrim(label)) > 0),
  CONSTRAINT letter_templates_body_not_blank CHECK (length(btrim(body)) > 0)
);

INSERT INTO public.letter_templates (key, label, body) VALUES
('offer', 'Offer letter',
'Dear {{employee_name}},

We are pleased to offer you the position of {{designation}} at {{company_name}}.

Your date of joining will be {{join_date}}. The terms of your employment, including compensation, will be set out in your appointment letter. This offer is subject to the verification of the documents and references you have provided.

Please confirm your acceptance by signing and returning a copy of this letter. We look forward to welcoming you to the team.

Yours sincerely,
{{signatory_name}}
{{signatory_designation}}
{{company_name}}'),
('appointment', 'Appointment letter',
'Dear {{employee_name}},

With reference to your acceptance of our offer, we are pleased to appoint you as {{designation}} at {{company_name}} with effect from {{join_date}}.

You will abide by the policies and code of conduct of the company as updated from time to time. Your employee code is {{employee_code}}. Either party may end the employment by giving notice as set out in the company policy.

We wish you a long and successful association with us.

Yours sincerely,
{{signatory_name}}
{{signatory_designation}}
{{company_name}}'),
('experience', 'Experience certificate',
'TO WHOM IT MAY CONCERN

This is to certify that {{employee_name}} (employee code {{employee_code}}) worked with {{company_name}} as {{designation}} from {{join_date}} to {{last_working_day}}.

During this period we found the conduct and performance of {{employee_name}} to be satisfactory. We wish them every success in the future.

{{signatory_name}}
{{signatory_designation}}
{{company_name}}'),
('relieving', 'Relieving letter',
'Dear {{employee_name}},

This is with reference to your resignation dated {{resignation_date}}. We confirm that you stand relieved from the services of {{company_name}} from the close of working hours on {{last_working_day}}, in the position of {{designation}}.

We thank you for your contribution and wish you well in your future endeavours.

Yours sincerely,
{{signatory_name}}
{{signatory_designation}}
{{company_name}}')
ON CONFLICT (key) DO NOTHING;

-- ------------------------------------------------------------------ numbering
CREATE TABLE IF NOT EXISTS public.letter_counters (
  letter_type text NOT NULL,
  year integer NOT NULL,
  last_number integer NOT NULL DEFAULT 0,
  PRIMARY KEY (letter_type, year),
  CONSTRAINT letter_counters_type CHECK (letter_type IN ('offer', 'appointment', 'experience', 'relieving')),
  CONSTRAINT letter_counters_number CHECK (last_number >= 0)
);

-- One atomic upsert: the row lock serialises concurrent callers, each gets a distinct number.
CREATE OR REPLACE FUNCTION public.next_letter_number(_letter_type text, _year integer)
RETURNS integer
LANGUAGE sql
SET search_path = public
AS $$
  INSERT INTO public.letter_counters AS c (letter_type, year, last_number)
  VALUES (_letter_type, _year, 1)
  ON CONFLICT (letter_type, year)
  DO UPDATE SET last_number = c.last_number + 1
  RETURNING c.last_number;
$$;

REVOKE EXECUTE ON FUNCTION public.next_letter_number(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.next_letter_number(text, integer) TO service_role;

-- ------------------------------------------------------------------ issued letters
CREATE TABLE IF NOT EXISTS public.issued_letters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  template_key text NOT NULL REFERENCES public.letter_templates(key) ON DELETE RESTRICT,
  letter_number text NOT NULL,
  -- The values filled into the template. Salary values are never kept here (salary_included says
  -- whether the letter carries them); the PDF is the record of what was printed.
  variables jsonb NOT NULL DEFAULT '{}'::jsonb,
  salary_included boolean NOT NULL DEFAULT false,
  document_id uuid REFERENCES public.employee_documents(id) ON DELETE SET NULL,
  issued_by uuid,
  issued_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT issued_letters_number_format CHECK (letter_number ~ '^[A-Z]{3}/[0-9]{4}/[0-9]{4,}$')
);
CREATE UNIQUE INDEX IF NOT EXISTS issued_letters_number_unique ON public.issued_letters (letter_number);
CREATE INDEX IF NOT EXISTS issued_letters_employee_idx
  ON public.issued_letters (employee_id, issued_at DESC);

-- An experience or relieving letter only makes sense once the employee has started leaving.
CREATE OR REPLACE FUNCTION public.guard_issued_letter()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_status text;
  IF NEW.template_key IN ('experience', 'relieving') THEN
    SELECT e.offboarding_status INTO v_status FROM public.employees e WHERE e.id = NEW.employee_id;
    IF v_status IS NULL OR v_status = 'active' THEN
      RAISE EXCEPTION 'An experience or relieving letter can only be issued once the employee is in offboarding or has left.'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_issued_letter ON public.issued_letters;
CREATE TRIGGER guard_issued_letter
  BEFORE INSERT ON public.issued_letters
  FOR EACH ROW EXECUTE FUNCTION public.guard_issued_letter();

REVOKE EXECUTE ON FUNCTION public.guard_issued_letter() FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------------ RLS and grants
ALTER TABLE public.letter_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.letter_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.issued_letters ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.letter_templates FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.letter_counters FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.issued_letters FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.letter_templates TO authenticated;
GRANT SELECT ON public.issued_letters TO authenticated;
GRANT ALL ON public.letter_templates TO service_role;
GRANT ALL ON public.letter_counters TO service_role;
GRANT ALL ON public.issued_letters TO service_role;

DROP POLICY IF EXISTS "letter templates readable by letter issuers" ON public.letter_templates;
CREATE POLICY "letter templates readable by letter issuers" ON public.letter_templates
  FOR SELECT TO authenticated
  USING (public.has_org_permission('letters.issue'));

DROP POLICY IF EXISTS "issued letters readable by letter issuers" ON public.issued_letters;
CREATE POLICY "issued letters readable by letter issuers" ON public.issued_letters
  FOR SELECT TO authenticated
  USING (public.has_org_permission('letters.issue'));

DROP POLICY IF EXISTS "issued letters readable by their employee" ON public.issued_letters;
CREATE POLICY "issued letters readable by their employee" ON public.issued_letters
  FOR SELECT TO authenticated
  USING (
    employee_id = public.current_employee_id()
    AND public.alumni_access_active(employee_id)
  );


-- ===== 0094_onboarding_checklist.sql =====
-- 0094: onboarding checklist and probation (WP 6.5).
--
-- onboarding_task_templates  the default checklist HR hands every new hire (accounts, equipment,
--                            documents, induction), each with an owner role and a due offset.
-- onboarding_tasks           one row per hire per template, copied at onboarding so later edits to a
--                            template never rewrite a hire's checklist. Unique per (employee, key).
-- onboarding_settings        one row: default probation length and how many days before the end the
--                            review reminder goes out.
-- probation_review_notices   one row per probation reminder already sent (employee, window, end date).
-- onboarding_task_reminders  one row per overdue-task reminder already sent (task, day).
-- employees.probation_*      probation end date, status and confirmation date.
--
-- Reads: the hire sees their own tasks; people.view in scope (team lead, manager) sees their people's;
-- HR sees all. Templates and settings are readable by HR only. Writes go through server functions with
-- the service role. The browser roles hold no INSERT, UPDATE or DELETE on any of these tables, and
-- the probation columns on employees are outside the column grants of 0055, so only the service role
-- can set them.

-- ------------------------------------------------------------------ settings
CREATE TABLE IF NOT EXISTS public.onboarding_settings (
  id boolean PRIMARY KEY DEFAULT true,
  probation_months integer NOT NULL DEFAULT 6,
  review_reminder_days integer NOT NULL DEFAULT 7,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  CONSTRAINT onboarding_settings_singleton CHECK (id),
  CONSTRAINT onboarding_settings_months CHECK (probation_months BETWEEN 0 AND 24),
  CONSTRAINT onboarding_settings_reminder CHECK (review_reminder_days BETWEEN 0 AND 60)
);
INSERT INTO public.onboarding_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

-- ------------------------------------------------------------------ templates
CREATE TABLE IF NOT EXISTS public.onboarding_task_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL,
  title text NOT NULL,
  description text,
  category text NOT NULL,
  owner text NOT NULL,
  due_offset_days integer NOT NULL DEFAULT 0,
  required boolean NOT NULL DEFAULT true,
  active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 100,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT onboarding_task_templates_key_format CHECK (key ~ '^[a-z][a-z0-9_]*$'),
  CONSTRAINT onboarding_task_templates_title_not_blank CHECK (length(btrim(title)) > 0),
  CONSTRAINT onboarding_task_templates_category CHECK (
    category IN ('accounts', 'equipment', 'documents', 'induction', 'other')
  ),
  CONSTRAINT onboarding_task_templates_owner CHECK (owner IN ('hr', 'manager', 'employee')),
  CONSTRAINT onboarding_task_templates_offset CHECK (due_offset_days BETWEEN 0 AND 365)
);
CREATE UNIQUE INDEX IF NOT EXISTS onboarding_task_templates_key_unique
  ON public.onboarding_task_templates (key);

INSERT INTO public.onboarding_task_templates
  (key, title, description, category, owner, due_offset_days, required, sort_order) VALUES
  ('email_and_system_accounts', 'Create email and system accounts',
   'Work email and the accounts the role needs.', 'accounts', 'hr', 0, true, 10),
  ('laptop_and_access_card', 'Issue laptop and access card',
   'Hand over the laptop and access card and record them in the asset register.', 'equipment', 'hr', 0, true, 20),
  ('id_proof_upload', 'Upload your ID proof',
   'Upload a copy of a government ID in My Documents.', 'documents', 'employee', 3, true, 30),
  ('bank_details', 'Share your bank details',
   'Give HR your bank account details so salary can be paid.', 'documents', 'employee', 3, true, 40),
  ('induction_meeting', 'Hold the induction meeting',
   'Walk the new hire through the team, tools and first-month goals.', 'induction', 'manager', 1, true, 50),
  ('policy_acknowledgement', 'Read and acknowledge company policies',
   'Read the leave, attendance and conduct policies.', 'induction', 'employee', 7, true, 60),
  ('thirty_day_check_in', '30-day check-in',
   'Review how the first month went with the new hire.', 'induction', 'manager', 30, true, 70)
ON CONFLICT (key) DO NOTHING;

-- ------------------------------------------------------------------ tasks
CREATE TABLE IF NOT EXISTS public.onboarding_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  template_key text NOT NULL,
  title text NOT NULL,
  category text NOT NULL DEFAULT 'other',
  owner text NOT NULL,
  due_on date NOT NULL,
  required boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'pending',
  completed_by uuid,
  completed_at timestamptz,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT onboarding_tasks_owner CHECK (owner IN ('hr', 'manager', 'employee')),
  CONSTRAINT onboarding_tasks_status CHECK (status IN ('pending', 'done', 'waived')),
  CONSTRAINT onboarding_tasks_title_not_blank CHECK (length(btrim(title)) > 0),
  CONSTRAINT onboarding_tasks_closed_has_time CHECK (
    (status = 'pending') = (completed_at IS NULL)
  ),
  CONSTRAINT onboarding_tasks_note_length CHECK (note IS NULL OR length(note) <= 500)
);
CREATE UNIQUE INDEX IF NOT EXISTS onboarding_tasks_employee_template_unique
  ON public.onboarding_tasks (employee_id, template_key);
CREATE INDEX IF NOT EXISTS onboarding_tasks_open_idx
  ON public.onboarding_tasks (due_on) WHERE status = 'pending';

-- ------------------------------------------------------------------ reminders already sent
CREATE TABLE IF NOT EXISTS public.probation_review_notices (
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  window_days integer NOT NULL CHECK (window_days >= 0),
  probation_end_date date NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (employee_id, window_days, probation_end_date)
);

CREATE TABLE IF NOT EXISTS public.onboarding_task_reminders (
  task_id uuid NOT NULL REFERENCES public.onboarding_tasks(id) ON DELETE CASCADE,
  reminded_on date NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (task_id, reminded_on)
);

-- ------------------------------------------------------------------ probation on employees
-- Existing people are confirmed; only people onboarded from now on start on probation.
ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS probation_end_date date,
  ADD COLUMN IF NOT EXISTS probation_status text NOT NULL DEFAULT 'confirmed',
  ADD COLUMN IF NOT EXISTS probation_confirmed_on date;

DO $$
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'employees_probation_status_check'
  ) THEN
    ALTER TABLE public.employees
      ADD CONSTRAINT employees_probation_status_check
      CHECK (probation_status IN ('on_probation', 'confirmed', 'extended'));
  END IF;
END $$;

-- Reads of employees are column-by-column for the browser roles (0038, 0055, 0095), so the probation
-- columns are granted for SELECT explicitly. They are deliberately not granted for UPDATE.
GRANT SELECT (probation_end_date, probation_status, probation_confirmed_on)
  ON public.employees TO authenticated;

-- ------------------------------------------------------------------ RLS and grants
ALTER TABLE public.onboarding_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.onboarding_task_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.onboarding_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.probation_review_notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.onboarding_task_reminders ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.onboarding_settings FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.onboarding_task_templates FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.onboarding_tasks FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.probation_review_notices FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.onboarding_task_reminders FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.onboarding_settings TO authenticated;
GRANT SELECT ON public.onboarding_task_templates TO authenticated;
GRANT SELECT ON public.onboarding_tasks TO authenticated;
GRANT ALL ON public.onboarding_settings TO service_role;
GRANT ALL ON public.onboarding_task_templates TO service_role;
GRANT ALL ON public.onboarding_tasks TO service_role;
GRANT ALL ON public.probation_review_notices TO service_role;
GRANT ALL ON public.onboarding_task_reminders TO service_role;

DROP POLICY IF EXISTS "onboarding settings readable by hr" ON public.onboarding_settings;
CREATE POLICY "onboarding settings readable by hr" ON public.onboarding_settings
  FOR SELECT TO authenticated
  USING (public.has_org_permission('policies.manage') OR public.has_org_permission('people.edit'));

DROP POLICY IF EXISTS "onboarding templates readable by hr" ON public.onboarding_task_templates;
CREATE POLICY "onboarding templates readable by hr" ON public.onboarding_task_templates
  FOR SELECT TO authenticated
  USING (public.has_org_permission('policies.manage') OR public.has_org_permission('people.edit'));

DROP POLICY IF EXISTS "onboarding tasks readable by their owner" ON public.onboarding_tasks;
CREATE POLICY "onboarding tasks readable by their owner" ON public.onboarding_tasks
  FOR SELECT TO authenticated
  USING (
    employee_id = public.current_employee_id()
    AND public.alumni_access_active(employee_id)
  );

-- people.view in scope: HR (org), a manager (managed teams) or a team lead (their team).
DROP POLICY IF EXISTS "onboarding tasks readable in people scope" ON public.onboarding_tasks;
CREATE POLICY "onboarding tasks readable in people scope" ON public.onboarding_tasks
  FOR SELECT TO authenticated
  USING (public.can('people.view', employee_id));

-- ------------------------------------------------------------------ daily reminders
-- Scheduler for /api/public/cron/probation-review, same pattern as 0057, 0081 and 0090.
-- Inert (a NOTICE, no error) until app_config.app_base_url is set.
INSERT INTO public.cron_secrets (name) VALUES ('probation_review') ON CONFLICT (name) DO NOTHING;

DO $$
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    -- Daily at 09:00 IST = 03:30 UTC.
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'probation-review-daily') THEN
      PERFORM cron.unschedule('probation-review-daily');
    END IF;
    PERFORM cron.schedule(
      'probation-review-daily',
      '30 3 * * *',
      $job$SELECT public.trigger_scheduled_route('probation_review', '/api/public/cron/probation-review')$job$
    );
  END IF;
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'pg_cron registration skipped: %', SQLERRM;
END $$;


-- ===== 0095_locations_holiday_calendars.sql =====
-- -----------------------------------------------------------------------------
-- 0095. Locations and holiday calendars per location (WP 6.8).
--
-- locations: the offices a company runs. One default "Head Office" row (code HO) is seeded and
-- every existing employee is assigned to it, so nothing changes on day one.
-- employees.location_id: NOT NULL after the backfill. An insert that names no location gets the
-- default office (column default), so older insert paths keep working. Browser roles can read the column
-- but hold no INSERT or UPDATE on it: it changes only through the HR employee-edit server path.
-- company_holidays.location_id: null = every location, otherwise that location only. The same date
-- may exist once for all locations and once per location. An employee's holidays on a date are the
-- union of the null rows and the rows for their location (src/lib/holidays.ts).
-- A location that still has active employees cannot be deactivated (trigger below).
-- -----------------------------------------------------------------------------

-- 1. Locations ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  code text NOT NULL,
  city text NOT NULL DEFAULT '',
  state text NOT NULL DEFAULT '',
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT locations_name_not_blank CHECK (length(btrim(name)) > 0),
  CONSTRAINT locations_code_format CHECK (code ~ '^[A-Z0-9_-]{1,20}$')
);

CREATE UNIQUE INDEX IF NOT EXISTS locations_code_uidx ON public.locations (code);
CREATE UNIQUE INDEX IF NOT EXISTS locations_name_uidx ON public.locations (lower(btrim(name)));

ALTER TABLE public.locations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "locations readable by signed-in users" ON public.locations;
CREATE POLICY "locations readable by signed-in users" ON public.locations
  FOR SELECT TO authenticated
  USING (true);

-- Writes happen through server functions (service role) after requireOrgPermission('policies.manage').
REVOKE ALL ON public.locations FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.locations TO authenticated;
GRANT ALL ON public.locations TO service_role;

INSERT INTO public.locations (name, code, city, state)
VALUES ('Head Office', 'HO', '', '')
ON CONFLICT (code) DO NOTHING;

-- A location with active employees cannot be deactivated.
CREATE OR REPLACE FUNCTION public.guard_location_deactivation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_count integer;
  IF OLD.active AND NOT NEW.active THEN
    SELECT count(*) INTO v_count
    FROM public.employees
    WHERE location_id = OLD.id AND active;
    IF v_count > 0 THEN
      RAISE EXCEPTION 'Cannot deactivate location % because % active employee(s) are assigned to it. Move them first.', OLD.name, v_count
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.guard_location_deactivation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS locations_guard_deactivation ON public.locations;
CREATE TRIGGER locations_guard_deactivation
  BEFORE UPDATE OF active ON public.locations
  FOR EACH ROW EXECUTE FUNCTION public.guard_location_deactivation();

-- 2. employees.location_id ------------------------------------------------------
ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS location_id uuid REFERENCES public.locations (id) ON DELETE RESTRICT;

UPDATE public.employees
SET location_id = (SELECT id FROM public.locations WHERE code = 'HO')
WHERE location_id IS NULL;

-- An insert that names no location gets the default office. This is a column default (not a
-- trigger) so it also applies while triggers are suppressed, as when fixtures or restores load rows.
CREATE OR REPLACE FUNCTION public.default_location_id()
RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT id FROM public.locations ORDER BY (code = 'HO') DESC, created_at LIMIT 1
$$;
REVOKE EXECUTE ON FUNCTION public.default_location_id() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.default_location_id() TO service_role;

ALTER TABLE public.employees ALTER COLUMN location_id SET DEFAULT public.default_location_id();

ALTER TABLE public.employees ALTER COLUMN location_id SET NOT NULL;
CREATE INDEX IF NOT EXISTS employees_location_idx ON public.employees (location_id);

-- Readable by signed-in users (their calendar is resolved from it); never writable by browser roles.
GRANT SELECT (location_id) ON public.employees TO authenticated;

-- 3. company_holidays.location_id -----------------------------------------------
ALTER TABLE public.company_holidays
  ADD COLUMN IF NOT EXISTS location_id uuid REFERENCES public.locations (id) ON DELETE RESTRICT;

-- The old rule was one holiday per date. Drop whichever unique constraint covers only (date).
DO $$
DECLARE
  v_name text;
  FOR v_name IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.company_holidays'::regclass
      AND c.contype = 'u'
      AND array_length(c.conkey, 1) = 1
      AND (SELECT attname FROM pg_attribute
           WHERE attrelid = c.conrelid AND attnum = c.conkey[1]) = 'date'
  LOOP
    EXECUTE format('ALTER TABLE public.company_holidays DROP CONSTRAINT %I', v_name);
  END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS company_holidays_all_locations_date_uidx
  ON public.company_holidays (date) WHERE location_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS company_holidays_location_date_uidx
  ON public.company_holidays (date, location_id) WHERE location_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS company_holidays_location_idx ON public.company_holidays (location_id);


-- ===== 0096_reimbursements.sql =====
-- 0096: reimbursement claims (WP 6.7).
--
-- An employee files a claim with a receipt; an approver decides it through
-- public.transition_reimbursement (one transaction: row lock, compare-and-set on the status, event
-- row); the next payroll run pays it as a non-taxable earning, and finalize_payroll_run marks it paid
-- in the same transaction as the run's status change.
--
-- reimbursement_categories  small lookup (travel, meals, ...), seeded here.
-- reimbursement_claims      one row per claim. The receipt is a stored employee document.
-- reimbursement_events      append-only history, like leave_request_events.
-- payslips.reimbursements / payslips.reimbursement_items
--                           what a payslip pays on top of net salary. gross_pay is untouched, so the
--                           gross used for TDS and statutory deductions never includes a claim.
--
-- Reads: the employee sees their own claims and events; an approver sees the claims of people they can
-- approve for (can('request.approve', employee_id)); HR with payroll.run or reports.hr at org scope
-- sees all. Browser roles hold no INSERT, UPDATE or DELETE: claims are written by server functions with
-- the service role and by the two functions below.

-- ------------------------------------------------------------------ receipt document type
INSERT INTO public.document_types (key, label, requires_expiry, sort_order)
VALUES ('receipt', 'Receipt', false, 95)
ON CONFLICT (key) DO NOTHING;

-- ------------------------------------------------------------------ categories
CREATE TABLE IF NOT EXISTS public.reimbursement_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL,
  label text NOT NULL,
  sort_order integer NOT NULL DEFAULT 100,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reimbursement_categories_key_format CHECK (key ~ '^[a-z][a-z0-9_]*$'),
  CONSTRAINT reimbursement_categories_label_not_blank CHECK (length(btrim(label)) > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS reimbursement_categories_key_unique
  ON public.reimbursement_categories (key);

INSERT INTO public.reimbursement_categories (key, label, sort_order) VALUES
  ('travel', 'Travel', 10),
  ('meals', 'Meals', 20),
  ('internet_phone', 'Internet and phone', 30),
  ('medical', 'Medical', 40),
  ('office_supplies', 'Office supplies', 50),
  ('other', 'Other', 90)
ON CONFLICT (key) DO NOTHING;

-- ------------------------------------------------------------------ claims
CREATE TABLE IF NOT EXISTS public.reimbursement_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  category_id uuid NOT NULL REFERENCES public.reimbursement_categories(id) ON DELETE RESTRICT,
  amount numeric(12,2) NOT NULL,
  expense_date date NOT NULL,
  description text NOT NULL,
  receipt_document_id uuid NOT NULL REFERENCES public.employee_documents(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'pending',
  decided_by uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  decided_at timestamptz,
  decision_comment text,
  forced boolean NOT NULL DEFAULT false,
  payroll_run_id uuid REFERENCES public.payroll_runs(id) ON DELETE RESTRICT,
  payslip_id uuid REFERENCES public.payslips(id) ON DELETE RESTRICT,
  paid_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reimbursement_claims_amount CHECK (amount > 0 AND amount <= 10000000),
  CONSTRAINT reimbursement_claims_description_not_blank CHECK (length(btrim(description)) > 0),
  CONSTRAINT reimbursement_claims_status CHECK (
    status IN ('pending', 'approved', 'rejected', 'withdrawn', 'paid')
  ),
  CONSTRAINT reimbursement_claims_paid_fields CHECK (
    (status = 'paid' AND payroll_run_id IS NOT NULL AND payslip_id IS NOT NULL AND paid_on IS NOT NULL)
    OR (status <> 'paid' AND payroll_run_id IS NULL AND payslip_id IS NULL AND paid_on IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS reimbursement_claims_employee_idx
  ON public.reimbursement_claims (employee_id, created_at DESC);
CREATE INDEX IF NOT EXISTS reimbursement_claims_status_idx
  ON public.reimbursement_claims (status, expense_date);
CREATE INDEX IF NOT EXISTS reimbursement_claims_run_idx
  ON public.reimbursement_claims (payroll_run_id) WHERE payroll_run_id IS NOT NULL;

DROP TRIGGER IF EXISTS reimbursement_claims_touch ON public.reimbursement_claims;
CREATE TRIGGER reimbursement_claims_touch
  BEFORE UPDATE ON public.reimbursement_claims
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- ------------------------------------------------------------------ events
CREATE TABLE IF NOT EXISTS public.reimbursement_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id uuid NOT NULL REFERENCES public.reimbursement_claims(id) ON DELETE RESTRICT,
  action text NOT NULL,
  actor_employee_id uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  actor_role public.app_role,
  comment text,
  -- clock_timestamp, not now(): steps taken inside one transaction keep their order in the history.
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT reimbursement_events_action CHECK (
    action IN ('submitted', 'approved', 'rejected', 'withdrawn', 'paid')
  )
);
ALTER TABLE public.reimbursement_events
  ALTER COLUMN created_at SET DEFAULT clock_timestamp();
CREATE INDEX IF NOT EXISTS reimbursement_events_claim_idx
  ON public.reimbursement_events (claim_id, created_at);

-- ------------------------------------------------------------------ guards
-- A claim's owner, amount, date, category and receipt never change after filing. A decided claim is
-- final; an approved claim can only become paid, and only with the run and payslip that pay it. A paid
-- claim cannot change at all. These hold for the service role too.
CREATE OR REPLACE FUNCTION public.guard_reimbursement_claim()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
  IF TG_OP = 'DELETE' THEN
    IF OLD.status IN ('approved', 'paid') THEN
      RAISE EXCEPTION 'An approved or paid reimbursement claim cannot be deleted.';
    END IF;
    RETURN OLD;
  END IF;

  IF NEW.employee_id IS DISTINCT FROM OLD.employee_id
     OR NEW.category_id IS DISTINCT FROM OLD.category_id
     OR NEW.amount IS DISTINCT FROM OLD.amount
     OR NEW.expense_date IS DISTINCT FROM OLD.expense_date
     OR NEW.description IS DISTINCT FROM OLD.description
     OR NEW.receipt_document_id IS DISTINCT FROM OLD.receipt_document_id THEN
    RAISE EXCEPTION 'A filed reimbursement claim cannot be edited. Withdraw it and file a new one.';
  END IF;

  IF OLD.status = 'paid' THEN
    RAISE EXCEPTION 'A paid reimbursement claim cannot change.';
  END IF;
  IF OLD.status IN ('rejected', 'withdrawn') THEN
    RAISE EXCEPTION 'This reimbursement claim is already resolved.';
  END IF;
  IF OLD.status = 'approved' AND NEW.status NOT IN ('approved', 'paid') THEN
    RAISE EXCEPTION 'An approved reimbursement claim can only be paid.';
  END IF;
  IF OLD.status = 'pending' AND NEW.status = 'paid' THEN
    RAISE EXCEPTION 'A reimbursement claim must be approved before it is paid.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_reimbursement_claim ON public.reimbursement_claims;
CREATE TRIGGER guard_reimbursement_claim
  BEFORE UPDATE OR DELETE ON public.reimbursement_claims
  FOR EACH ROW EXECUTE FUNCTION public.guard_reimbursement_claim();

-- Filing writes the first history row in the same statement. A row restored from a backup (an old
-- created_at, or any status but pending) is not a filing: its history comes back with the backup.
CREATE OR REPLACE FUNCTION public.log_reimbursement_submitted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
  IF NEW.status <> 'pending' OR NEW.created_at < now() - interval '5 minutes' THEN
    RETURN NEW;
  END IF;
  INSERT INTO public.reimbursement_events (claim_id, action, actor_employee_id)
  VALUES (NEW.id, 'submitted', NEW.employee_id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS log_reimbursement_submitted ON public.reimbursement_claims;
CREATE TRIGGER log_reimbursement_submitted
  AFTER INSERT ON public.reimbursement_claims
  FOR EACH ROW EXECUTE FUNCTION public.log_reimbursement_submitted();

CREATE OR REPLACE FUNCTION public.guard_reimbursement_event()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
  RAISE EXCEPTION 'Reimbursement history is append-only.';
END;
$$;

DROP TRIGGER IF EXISTS guard_reimbursement_event ON public.reimbursement_events;
CREATE TRIGGER guard_reimbursement_event
  BEFORE UPDATE OR DELETE ON public.reimbursement_events
  FOR EACH ROW EXECUTE FUNCTION public.guard_reimbursement_event();

REVOKE EXECUTE ON FUNCTION public.guard_reimbursement_claim() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.log_reimbursement_submitted() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.guard_reimbursement_event() FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------------ payslip earning
ALTER TABLE public.payslips
  ADD COLUMN IF NOT EXISTS reimbursements numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS reimbursement_items jsonb NOT NULL DEFAULT '[]'::jsonb;

-- ------------------------------------------------------------------ RLS and grants
ALTER TABLE public.reimbursement_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reimbursement_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reimbursement_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.reimbursement_categories FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.reimbursement_claims FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.reimbursement_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.reimbursement_categories TO authenticated;
GRANT SELECT ON public.reimbursement_claims TO authenticated;
GRANT SELECT ON public.reimbursement_events TO authenticated;
GRANT ALL ON public.reimbursement_categories TO service_role;
GRANT ALL ON public.reimbursement_claims TO service_role;
GRANT ALL ON public.reimbursement_events TO service_role;

DROP POLICY IF EXISTS "reimbursement categories readable by signed-in users" ON public.reimbursement_categories;
CREATE POLICY "reimbursement categories readable by signed-in users" ON public.reimbursement_categories
  FOR SELECT TO authenticated
  USING (auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS "reimbursement claims readable by owner" ON public.reimbursement_claims;
CREATE POLICY "reimbursement claims readable by owner" ON public.reimbursement_claims
  FOR SELECT TO authenticated
  USING (employee_id = public.current_employee_id());

DROP POLICY IF EXISTS "reimbursement claims readable by approvers" ON public.reimbursement_claims;
CREATE POLICY "reimbursement claims readable by approvers" ON public.reimbursement_claims
  FOR SELECT TO authenticated
  USING (public.can('request.approve', employee_id));

DROP POLICY IF EXISTS "reimbursement claims readable by payroll and HR reports" ON public.reimbursement_claims;
CREATE POLICY "reimbursement claims readable by payroll and HR reports" ON public.reimbursement_claims
  FOR SELECT TO authenticated
  USING (public.has_org_permission('payroll.run') OR public.has_org_permission('reports.hr'));

-- History is visible exactly when its claim is (the subquery runs under the claim policies above).
DROP POLICY IF EXISTS "reimbursement events readable with their claim" ON public.reimbursement_events;
CREATE POLICY "reimbursement events readable with their claim" ON public.reimbursement_events
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.reimbursement_claims c WHERE c.id = claim_id));

-- ------------------------------------------------------------------ decisions
-- approve / reject / withdraw / force_approve / force_reject on a pending claim.
--   * the claimant can only withdraw, and only while the claim is pending;
--   * nobody decides their own claim;
--   * approve and reject need request.approve over the claimant (org, managed team or led team);
--   * force_approve and force_reject are HR step-in and need request.approve at org scope;
--   * a rejection needs a reason.
-- The row is locked first and every change is compare-and-set on the status, so two approvers racing
-- one claim produce exactly one decision.
CREATE OR REPLACE FUNCTION public.transition_reimbursement(_claim_id uuid, _action text, _comment text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_claim public.reimbursement_claims%ROWTYPE;
  v_uid uuid := auth.uid();
  v_actor uuid;
  v_org boolean;
  v_forced boolean;
  v_approving boolean;
  v_new text;
  v_role public.app_role;
  v_rows integer;
  IF _action NOT IN ('approve', 'reject', 'withdraw', 'force_approve', 'force_reject') THEN
    RAISE EXCEPTION 'Unknown action.';
  END IF;
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to act on this claim.';
  END IF;
  v_actor := public.current_employee_id();
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Your account isn''t linked to an employee record.';
  END IF;

  SELECT * INTO v_claim FROM public.reimbursement_claims WHERE id = _claim_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Claim not found.';
  END IF;

  IF _action = 'withdraw' THEN
    IF v_claim.employee_id IS DISTINCT FROM v_actor THEN
      RAISE EXCEPTION 'Claim not found.';
    END IF;
    IF v_claim.status <> 'pending' THEN
      RAISE EXCEPTION 'Only a pending claim can be withdrawn.';
    END IF;
    UPDATE public.reimbursement_claims SET status = 'withdrawn'
    WHERE id = v_claim.id AND status = 'pending';
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows = 0 THEN
      RAISE EXCEPTION 'Concurrent modification: this claim was already decided or changed by another user.';
    END IF;
    INSERT INTO public.reimbursement_events (claim_id, action, actor_employee_id, comment)
    VALUES (v_claim.id, 'withdrawn', v_actor, NULLIF(btrim(COALESCE(_comment, '')), ''));
    RETURN jsonb_build_object(
      'status', 'withdrawn', 'claim_id', v_claim.id, 'employee_id', v_claim.employee_id,
      'amount', v_claim.amount, 'forced', false);
  END IF;

  v_approving := _action IN ('approve', 'force_approve');
  v_forced := _action IN ('force_approve', 'force_reject');

  IF NOT v_approving AND btrim(COALESCE(_comment, '')) = '' THEN
    RAISE EXCEPTION 'A reason is required to reject a claim.';
  END IF;
  IF v_claim.status <> 'pending' THEN
    RAISE EXCEPTION 'This claim is already resolved.';
  END IF;
  -- The claimant can never decide their own claim.
  IF v_claim.employee_id = v_actor THEN
    RAISE EXCEPTION 'You cannot approve or reject your own claim.';
  END IF;

  v_org := public.has_org_permission('request.approve');
  IF v_forced THEN
    IF NOT v_org THEN
      RAISE EXCEPTION 'Only HR Admins can force-resolve claims.';
    END IF;
  ELSIF NOT v_org AND NOT public.can('request.approve', v_claim.employee_id) THEN
    RAISE EXCEPTION 'You can''t act on this claim.';
  END IF;

  v_role := CASE
    WHEN public.has_role(v_uid, 'hr_admin') THEN 'hr_admin'::public.app_role
    WHEN public.has_role(v_uid, 'manager') THEN 'manager'::public.app_role
    WHEN public.has_role(v_uid, 'team_lead') THEN 'team_lead'::public.app_role
    WHEN v_org THEN 'hr_admin'::public.app_role
    ELSE 'manager'::public.app_role
  END;

  v_new := CASE WHEN v_approving THEN 'approved' ELSE 'rejected' END;
  UPDATE public.reimbursement_claims
  SET status = v_new, decided_by = v_actor, decided_at = now(),
      decision_comment = NULLIF(btrim(COALESCE(_comment, '')), ''), forced = v_forced
  WHERE id = v_claim.id AND status = 'pending';
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN
    RAISE EXCEPTION 'Concurrent modification: this claim was already decided or changed by another user.';
  END IF;

  INSERT INTO public.reimbursement_events (claim_id, action, actor_employee_id, actor_role, comment)
  VALUES (v_claim.id, v_new, v_actor, v_role,
          COALESCE(NULLIF(btrim(COALESCE(_comment, '')), ''),
                   CASE WHEN v_forced THEN 'Decided by HR Admin' ELSE NULL END));

  RETURN jsonb_build_object(
    'status', v_new, 'claim_id', v_claim.id, 'employee_id', v_claim.employee_id,
    'amount', v_claim.amount, 'forced', v_forced);
END;
$$;

REVOKE ALL ON FUNCTION public.transition_reimbursement(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transition_reimbursement(uuid, text, text) TO authenticated, service_role;

-- ------------------------------------------------------------------ finalize pays the claims
-- Same function as 0082, plus: every claim listed on a payslip of this run becomes paid, with the run
-- and payslip that paid it, in the same transaction as the status change. A claim that is no longer
-- approved and unpaid (paid by another run, say) aborts the finalize, so nothing is paid twice;
-- recalculating the run drops it.
CREATE OR REPLACE FUNCTION public.finalize_payroll_run(_run_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_actor uuid;
  v_end date;
  v_slip record;
  v_item jsonb;
  v_sum numeric;
  v_paid_on date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_rows integer;
  IF NOT public.has_org_permission('payroll.run') THEN
    RAISE EXCEPTION 'Only HR / Admin can do this.';
  END IF;
  UPDATE public.payroll_runs
     SET status = 'finalized', finalized_at = now()
   WHERE id = _run_id AND status = 'draft'
   RETURNING period_end INTO v_end;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only a draft run can be finalized.';
  END IF;

  v_actor := public.current_employee_id();

  FOR v_slip IN
    SELECT id, employee_id, reimbursements, reimbursement_items
    FROM public.payslips WHERE payroll_run_id = _run_id
  LOOP
    v_sum := 0;
    FOR v_item IN SELECT * FROM jsonb_array_elements(v_slip.reimbursement_items)
    LOOP
      UPDATE public.reimbursement_claims
         SET status = 'paid', payroll_run_id = _run_id, payslip_id = v_slip.id, paid_on = v_paid_on
       WHERE id = (v_item ->> 'claim_id')::uuid
         AND status = 'approved'
         AND employee_id = v_slip.employee_id
         AND amount = (v_item ->> 'amount')::numeric
         AND expense_date <= v_end;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows = 0 THEN
        RAISE EXCEPTION 'A reimbursement claim in this run is no longer payable. Recalculate the run before finalizing it.';
      END IF;
      v_sum := v_sum + (v_item ->> 'amount')::numeric;

      INSERT INTO public.reimbursement_events (claim_id, action, actor_employee_id, comment)
      VALUES ((v_item ->> 'claim_id')::uuid, 'paid', v_actor, 'Paid in payroll run ' || _run_id::text);
      IF v_uid IS NOT NULL THEN
        INSERT INTO public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
        VALUES (v_uid, 'reimbursement_paid', 'reimbursement_claims', v_item ->> 'claim_id',
                jsonb_build_object(
                  'employeeId', v_slip.employee_id,
                  'amount', (v_item ->> 'amount')::numeric,
                  'payrollRunId', _run_id,
                  'payslipId', v_slip.id,
                  'paidOn', v_paid_on));
      END IF;
    END LOOP;

    IF v_sum <> COALESCE(v_slip.reimbursements, 0) THEN
      RAISE EXCEPTION 'A payslip''s reimbursements do not match its claims. Recalculate the run before finalizing it.';
    END IF;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.finalize_payroll_run(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finalize_payroll_run(uuid) TO authenticated;


-- ===== 0097_audit_logs_append_only.sql =====
-- -----------------------------------------------------------------------------
-- 0097. audit_logs is append-only. UPDATE, DELETE and TRUNCATE fail for every role,
-- including service_role and the table owner (triggers fire for owners; only a session
-- that sets session_replication_role = replica, which needs superuser, bypasses them).
-- Retention (0092) never touches audit_logs, and restore inserts only.
-- Trigger functions are not callable by browser roles (0085 rule).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_audit_logs_append_only()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
  RAISE EXCEPTION 'audit_logs is append-only: audit rows cannot be updated, deleted or truncated.'
    USING ERRCODE = 'restrict_violation';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.guard_audit_logs_append_only() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS audit_logs_no_update_delete ON public.audit_logs;
CREATE TRIGGER audit_logs_no_update_delete
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.guard_audit_logs_append_only();

DROP TRIGGER IF EXISTS audit_logs_no_truncate ON public.audit_logs;
CREATE TRIGGER audit_logs_no_truncate
  BEFORE TRUNCATE ON public.audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION public.guard_audit_logs_append_only();

-- Keyset paging for the audit log viewer (newest first).
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_id ON public.audit_logs (created_at DESC, id DESC);


-- ===== 0098_revoke_role_guarded_and_shift_write.sql =====
-- -----------------------------------------------------------------------------
-- 0098. Two hardening changes from WP 3.3 / 3.5 / 3.6.
--
-- 1. public.revoke_role_guarded(): the last-Admin guard as one atomic step.
--    The earlier guard (src/lib/role-grants.server.ts) deleted the row, counted the active
--    holders that remained and put the row back when none did. That left a brief window with no
--    Admin and could not be made atomic through PostgREST. This function takes an advisory lock
--    for the role, refuses to remove the last active holder of `admin`, and only then deletes.
--    "Active holder" is the definition the TypeScript rules use (isEmployeeActive in
--    src/lib/role-grants.ts): the employee is active, not archived, not deleted and not
--    settled_and_archived. Revoking a role from someone who is not an active holder is never
--    refused, because it cannot reduce the number of active Admins.
--    Returns true when a row was removed, false when the person did not hold the role.
--    Only the service role may call it (same invariants as 0085).
--
-- 2. Shift times are no longer written from the browser. The work-hours dashboard now calls the
--    server function setEmployeeShift (checks people.edit, policies.manage or manager scope, and
--    writes an audit row). The column grant from 0055 is removed, so `authenticated` holds no
--    write privilege on public.employees at all.
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.revoke_role_guarded(_user_id uuid, _role public.app_role)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _held boolean;
  _target_active boolean;
  _others integer;
  -- One revoke per role at a time, held until this transaction ends.
  PERFORM pg_advisory_xact_lock(hashtextextended('revoke_role_guarded:' || _role::text, 0));

  SELECT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role
  ) INTO _held;
  IF NOT _held THEN
    RETURN false;
  END IF;

  IF _role = 'admin' THEN
    SELECT EXISTS (
      SELECT 1 FROM public.employees e
      WHERE e.user_id = _user_id
        AND e.active = true
        AND NOT COALESCE(e.is_archived, false)
        AND e.deleted_at IS NULL
        AND e.offboarding_status IS DISTINCT FROM 'settled_and_archived'
    ) INTO _target_active;

    IF _target_active THEN
      SELECT count(*) INTO _others
      FROM public.user_roles ur
      JOIN public.employees e ON e.user_id = ur.user_id
      WHERE ur.role = 'admin'
        AND ur.user_id <> _user_id
        AND e.active = true
        AND NOT COALESCE(e.is_archived, false)
        AND e.deleted_at IS NULL
        AND e.offboarding_status IS DISTINCT FROM 'settled_and_archived';
      IF _others = 0 THEN
        RAISE EXCEPTION 'last_active_admin'
          USING ERRCODE = 'check_violation',
                HINT = 'Grant Admin to someone else first.';
      END IF;
    END IF;
  END IF;

  DELETE FROM public.user_roles WHERE user_id = _user_id AND role = _role;
  RETURN true;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.revoke_role_guarded(uuid, public.app_role) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_role_guarded(uuid, public.app_role) TO service_role;

REVOKE UPDATE (shift_start_time, shift_end_time) ON public.employees FROM authenticated;


-- ===== 0099_transition_request_payroll_lock.sql =====
-- 0099: payroll lock on approval and force-resolve (REM-011, finding DB-04, ADR-0013, decision D2).
--
-- Before this migration, transition_request approved a leave request, or force-resolved it, without
-- checking payroll. Approving it wrote the attendance entry and moved the leave balance, even when a
-- finalized or published payroll run covered the date. Cancellation (0083) and regularization (0086)
-- already check the lock. Approval did not.
--
-- This migration is the 0086 transition_request body, unchanged except for one check. Before the
-- decision is written, an approve, approve_complete, force_approve or force_reject for a request
-- dated inside a finalized or published run is refused with a message that points to the next payroll
-- period. payroll_locked_for (0087) is the same rule as payrollLockState, so this matches the
-- TypeScript check in assertPayrollOpenForApproval (leave-approval.server.ts).
--
-- Not changed here: a plain stage reject, and the timeout sweep. A plain stage reject sets the request
-- to rejected and deletes its attendance entry, so the database still writes under a locked date. The
-- timeout path can approve a request without a user, and it does not reach the check. Both are recorded
-- in the REM-011 report as open decisions, not silently changed.
--
-- Why force_reject is refused but a plain reject is not: force_reject is an HR force-resolve. It runs
-- on the same path as force_approve and is locked with it. A plain reject is a stage decision whose
-- treatment under a locked date has not been decided, so this migration leaves it as it was rather
-- than choose for the product owner.

CREATE OR REPLACE FUNCTION public.transition_request(_request_id uuid, _action text, _comment text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req public.leave_requests%ROWTYPE;
  v_stage public.approval_chain_stages%ROWTYPE;
  v_cur public.approval_chain_stages%ROWTYPE;
  v_bal public.leave_balances%ROWTYPE;
  v_uid uuid := auth.uid();
  v_actor uuid;
  v_is_service boolean;
  v_has_stage boolean := false;
  v_org boolean := false;
  v_forced boolean := false;
  v_approving boolean;
  v_allowed boolean;
  v_owner_team uuid;
  v_actor_role public.app_role;
  v_status text;
  v_completed integer := NULL;
  v_next integer := NULL;
  v_next_role text := NULL;
  v_skipped integer[] := '{}';
  v_needs_review boolean := false;
  v_became_approved boolean := false;
  v_rows integer;
  v_year integer;
  v_weight numeric;
  IF _action NOT IN (
    'approve', 'approve_complete', 'reject', 'withdraw', 'force_approve', 'force_reject', 'timeout',
    'request_cancellation', 'approve_cancellation', 'reject_cancellation'
  ) THEN
    RAISE EXCEPTION 'Unknown action.';
  END IF;

  -- Skip the browser-facing self-punch check for this transaction only (see 0077 section 2).
  PERFORM set_config('kiro.transition_request', 'on', true);

  -- An attendance correction has no cancellation. It was never a leave, so no balance was moved.
  IF _action IN ('request_cancellation', 'approve_cancellation', 'reject_cancellation') AND EXISTS (
    SELECT 1 FROM public.leave_requests WHERE id = _request_id AND request_kind = 'regularization'
  ) THEN
    RAISE EXCEPTION 'An attendance correction can''t be cancelled once it is decided.';
  END IF;

  IF _action IN ('request_cancellation', 'approve_cancellation', 'reject_cancellation') THEN
    RETURN public.transition_cancellation(_request_id, _action, _comment);
  END IF;

  v_is_service := COALESCE(
    (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role') = 'service_role',
    false
  );
  v_approving := _action IN ('approve', 'approve_complete', 'force_approve');

  SELECT * INTO v_req FROM public.leave_requests WHERE id = _request_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Request not found.';
  END IF;
  v_status := v_req.status;

  IF _action = 'timeout' THEN
    IF NOT v_is_service THEN
      RAISE EXCEPTION 'Only the approval scheduler can time out a request.';
    END IF;
  ELSE
    IF v_uid IS NULL THEN
      RAISE EXCEPTION 'Sign in to act on this request.';
    END IF;
    v_actor := public.current_employee_id();
    IF v_actor IS NULL THEN
      RAISE EXCEPTION 'Your account isn''t linked to an employee record.';
    END IF;
  END IF;

  IF v_req.chain_id IS NOT NULL THEN
    SELECT * INTO v_stage FROM public.approval_chain_stages
    WHERE chain_id = v_req.chain_id AND stage_order = v_req.current_stage;
    v_has_stage := FOUND;
  END IF;

  IF _action = 'timeout' THEN
    -- Nothing to do unless the current stage is pending, has a timeout, is not the last stage, is
    -- overdue, and is not an HR stage with nobody else to act (F92).
    IF v_status <> 'pending' OR NOT v_has_stage OR v_stage.timeout_days IS NULL THEN
      RETURN public.transition_result(v_status, NULL, NULL, NULL, v_skipped, false, v_req.employee_id);
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.approval_chain_stages s
      WHERE s.chain_id = v_req.chain_id AND s.stage_order > v_stage.stage_order
    ) THEN
      RETURN public.transition_result(v_status, NULL, NULL, NULL, v_skipped, false, v_req.employee_id);
    END IF;
    IF v_req.stage_entered_at + make_interval(days => v_stage.timeout_days) > now() THEN
      RETURN public.transition_result(v_status, NULL, NULL, NULL, v_skipped, false, v_req.employee_id);
    END IF;
    IF v_stage.approver_role = 'hr_admin' AND NOT public.stage_has_approver('hr_admin', v_req.employee_id) THEN
      RETURN public.transition_result(v_status, NULL, NULL, NULL, v_skipped, false, v_req.employee_id);
    END IF;

    v_completed := v_stage.stage_order;
    INSERT INTO public.leave_request_events (request_id, stage_order, action, actor_role, comment)
    VALUES (v_req.id, v_stage.stage_order, 'auto_approved', v_stage.approver_role,
            'No decision within ' || v_stage.timeout_days || ' day(s).');

  ELSIF _action = 'withdraw' THEN
    IF v_req.employee_id IS DISTINCT FROM v_actor THEN
      RAISE EXCEPTION 'Request not found.';
    END IF;
    IF v_status <> 'pending' THEN
      RAISE EXCEPTION 'Only a pending request can be withdrawn. An approved leave needs a cancellation request.';
    END IF;

    UPDATE public.leave_requests SET status = 'withdrawn'
    WHERE id = v_req.id AND status = 'pending';
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows = 0 THEN
      RAISE EXCEPTION 'Could not withdraw request: it may have already been updated.';
    END IF;

    INSERT INTO public.leave_request_events (request_id, action, actor_employee_id)
    VALUES (v_req.id, 'withdrawn', v_actor);
    v_status := 'withdrawn';

  ELSE
    -- Decisions: approve, approve_complete, reject, force_approve, force_reject.
    IF _action IN ('reject', 'force_reject') AND btrim(COALESCE(_comment, '')) = '' THEN
      RAISE EXCEPTION 'A reason is required to reject a request.';
    END IF;
    IF v_status <> 'pending' THEN
      RAISE EXCEPTION 'This request is already resolved.';
    END IF;
    -- The requester can never decide their own request (L5).
    IF v_req.employee_id = v_actor THEN
      RAISE EXCEPTION 'You cannot approve or reject your own request.';
    END IF;

    v_org := public.has_org_permission('request.approve');

    IF NOT v_has_stage THEN
      IF NOT v_org THEN
        IF _action IN ('force_approve', 'force_reject') THEN
          RAISE EXCEPTION 'Only HR Admins can force-resolve requests.';
        ELSIF v_req.chain_id IS NULL THEN
          RAISE EXCEPTION 'This request has no approval chain.';
        ELSE
          RAISE EXCEPTION 'This request''s approval step no longer exists.';
        END IF;
      END IF;
      v_forced := true;
      v_actor_role := 'hr_admin';
    ELSIF _action IN ('force_approve', 'force_reject') THEN
      RAISE EXCEPTION 'This request still has an approval step. Decide that step instead.';
    ELSE
      IF _action = 'approve_complete' AND NOT v_org THEN
        RAISE EXCEPTION 'Only HR Admins can approve every remaining step.';
      END IF;
      IF NOT v_org THEN
        -- Same scope as canActorActOnStage (approval-authority.ts): a manager of the team may act on
        -- manager and team lead stages; the team lead may act on team lead stages.
        SELECT e.team_id INTO v_owner_team FROM public.employees e WHERE e.id = v_req.employee_id;
        v_allowed := v_owner_team IS NOT NULL AND (
          (v_stage.approver_role IN ('manager', 'team_lead')
            AND public.has_role(v_uid, 'manager')
            AND EXISTS (
              SELECT 1 FROM public.manager_teams mt
              WHERE mt.team_id = v_owner_team AND mt.manager_employee_id = v_actor))
          OR (v_stage.approver_role = 'team_lead' AND public.is_team_lead_of(v_owner_team))
        );
        IF NOT v_allowed THEN
          RAISE EXCEPTION 'You can''t act on this step.';
        END IF;
      END IF;
      v_actor_role := CASE
        WHEN public.has_role(v_uid, 'hr_admin') THEN 'hr_admin'::public.app_role
        WHEN public.has_role(v_uid, 'manager') THEN 'manager'::public.app_role
        WHEN public.has_role(v_uid, 'team_lead') THEN 'team_lead'::public.app_role
        ELSE v_stage.approver_role
      END;
    END IF;

    -- REM-011 (DB-04): an approval or force-resolve writes attendance and moves the leave balance.
    -- Refuse it when payroll covering the date is finalized or published (D2, ADR-0013). Placed after
    -- the authority checks, so an unauthorised caller still gets the authority message first.
    IF _action IN ('approve', 'approve_complete', 'force_approve', 'force_reject')
      AND public.payroll_locked_for(v_req.employee_id, v_req.date) THEN
      RAISE EXCEPTION 'Payroll for % is finalized, so this request can''t be decided here. Record it as a payroll adjustment in the next payroll period (ADR-0013).', v_req.date
        USING ERRCODE = 'check_violation';
    END IF;

    IF v_forced THEN
      IF v_approving THEN
        UPDATE public.leave_requests SET status = 'approved'
        WHERE id = v_req.id AND status = 'pending';
        GET DIAGNOSTICS v_rows = ROW_COUNT;
        IF v_rows = 0 THEN
          RAISE EXCEPTION 'Concurrent modification: this request was already decided or advanced by another user.';
        END IF;
        INSERT INTO public.leave_request_events (request_id, stage_order, action, actor_employee_id, actor_role, comment)
        VALUES (v_req.id, NULL, 'approved', v_actor, 'hr_admin',
                COALESCE(NULLIF(_comment, ''), 'Force-resolved by HR Admin'));
        v_status := 'approved';
        v_became_approved := true;
      ELSE
        UPDATE public.leave_requests SET status = 'rejected'
        WHERE id = v_req.id AND status = 'pending';
        GET DIAGNOSTICS v_rows = ROW_COUNT;
        IF v_rows = 0 THEN
          RAISE EXCEPTION 'Concurrent modification: this request was already decided or advanced by another user.';
        END IF;
        INSERT INTO public.leave_request_events (request_id, stage_order, action, actor_employee_id, actor_role, comment)
        VALUES (v_req.id, NULL, 'rejected', v_actor, 'hr_admin', _comment);
        v_status := 'rejected';
      END IF;

    ELSIF _action = 'reject' THEN
      UPDATE public.leave_requests SET status = 'rejected'
      WHERE id = v_req.id AND status = 'pending' AND current_stage = v_req.current_stage;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows = 0 THEN
        RAISE EXCEPTION 'Concurrent modification: this request was already decided or advanced by another user.';
      END IF;
      INSERT INTO public.leave_request_events (request_id, stage_order, action, actor_employee_id, actor_role, comment)
      VALUES (v_req.id, v_stage.stage_order, 'rejected', v_actor, v_actor_role, _comment);
      v_status := 'rejected';

    ELSIF _action = 'approve_complete' THEN
      v_completed := v_stage.stage_order;
      FOR v_cur IN
        SELECT * FROM public.approval_chain_stages
        WHERE chain_id = v_req.chain_id AND stage_order >= v_stage.stage_order
        ORDER BY stage_order
      LOOP
        INSERT INTO public.leave_request_events (request_id, stage_order, action, actor_employee_id, actor_role, comment)
        VALUES (v_req.id, v_cur.stage_order, 'approved', v_actor, v_actor_role, _comment);
      END LOOP;
      UPDATE public.leave_requests SET status = 'approved'
      WHERE id = v_req.id AND status = 'pending' AND current_stage = v_req.current_stage;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows = 0 THEN
        RAISE EXCEPTION 'Concurrent modification: this request was already decided or advanced by another user.';
      END IF;
      v_status := 'approved';
      v_became_approved := true;

    ELSE
      -- approve: record the stage decision; the advance step below moves the request on.
      v_completed := v_stage.stage_order;
      INSERT INTO public.leave_request_events (request_id, stage_order, action, actor_employee_id, actor_role, comment)
      VALUES (v_req.id, v_stage.stage_order, 'approved', v_actor, v_actor_role, _comment);
    END IF;
  END IF;

  -- Advance after a stage approval or a timeout. Stages with nobody to act are skipped. An HR
  -- stage with nobody to act and no later stage stops the request for review (L5).
  IF (_action = 'approve' AND v_has_stage) OR _action = 'timeout' THEN
    FOR v_cur IN
      SELECT * FROM public.approval_chain_stages
      WHERE chain_id = v_req.chain_id AND stage_order > v_stage.stage_order
      ORDER BY stage_order
    LOOP
      IF public.stage_has_approver(v_cur.approver_role, v_req.employee_id) THEN
        v_next := v_cur.stage_order;
        v_next_role := v_cur.approver_role::text;
        EXIT;
      END IF;
      IF v_cur.approver_role = 'hr_admin' AND NOT EXISTS (
        SELECT 1 FROM public.approval_chain_stages s2
        WHERE s2.chain_id = v_req.chain_id AND s2.stage_order > v_cur.stage_order
      ) THEN
        v_next := v_cur.stage_order;
        v_next_role := 'hr_admin';
        v_needs_review := true;
        EXIT;
      END IF;
      INSERT INTO public.leave_request_events (request_id, stage_order, action, actor_role, comment)
      VALUES (v_req.id, v_cur.stage_order, 'skipped', v_cur.approver_role,
              'No active approver for this stage — skipped.');
      v_skipped := v_skipped || v_cur.stage_order;
    END LOOP;

    IF v_next IS NOT NULL THEN
      UPDATE public.leave_requests
      SET current_stage = v_next, stage_entered_at = now()
      WHERE id = v_req.id AND status = 'pending' AND current_stage = v_req.current_stage;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows = 0 THEN
        RAISE EXCEPTION 'Concurrent modification: this request was already decided or advanced by another user.';
      END IF;
      IF v_needs_review THEN
        INSERT INTO public.leave_request_events (request_id, stage_order, action, actor_role, comment)
        VALUES (v_req.id, v_next, 'needs_review', 'hr_admin',
                'No eligible HR / Admin approver is available for this step.');
      END IF;
    ELSE
      UPDATE public.leave_requests SET status = 'approved'
      WHERE id = v_req.id AND status = 'pending' AND current_stage = v_req.current_stage;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows = 0 THEN
        RAISE EXCEPTION 'Concurrent modification: this request was already decided or advanced by another user.';
      END IF;
      v_status := 'approved';
      v_became_approved := true;
    END IF;
  END IF;

  -- Attendance entry and leave balance follow the final status. A regularization writes the entry
  -- only; it never moves a leave balance.
  IF v_status = 'approved' THEN
    INSERT INTO public.attendance_entries (employee_id, date, code_id, note, approval_state, leave_request_id)
    VALUES (v_req.employee_id, v_req.date, v_req.code_id, v_req.note, 'approved', v_req.id)
    ON CONFLICT (employee_id, date) DO UPDATE SET
      code_id = EXCLUDED.code_id,
      note = EXCLUDED.note,
      approval_state = EXCLUDED.approval_state,
      leave_request_id = EXCLUDED.leave_request_id;

    IF v_became_approved AND v_req.request_kind <> 'regularization' THEN
      v_year := EXTRACT(YEAR FROM v_req.date)::integer;
      v_weight := public.leave_code_weight(v_req.code_id);
      v_bal := public.lock_leave_balance(v_req.employee_id, v_req.code_id, v_year);
      UPDATE public.leave_balances
      SET used_days = used_days + v_weight, updated_at = now()
      WHERE id = v_bal.id;
    END IF;
  ELSIF v_status IN ('rejected', 'withdrawn') THEN
    DELETE FROM public.attendance_entries WHERE leave_request_id = v_req.id;
  ELSE
    UPDATE public.attendance_entries SET approval_state = 'applied' WHERE leave_request_id = v_req.id;
  END IF;

  UPDATE public.leave_requests
  SET visible_status = CASE WHEN v_status = 'pending' THEN 'applied' ELSE v_status END
  WHERE id = v_req.id;

  RETURN public.transition_result(
    v_status, v_completed, v_next, v_next_role, v_skipped, v_needs_review, v_req.employee_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.transition_request(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transition_request(uuid, text, text) TO authenticated, service_role;


-- ===== 0100_signup_link_pending_only.sql =====
-- REM-013 (findings DB-02, DB-19): narrow the sign-up linking in handle_new_user() and make
-- employee e-mail unique (case-insensitive).
--
-- DB-02: the post-bootstrap branch re-pointed employees.user_id for ANY row whose e-mail matched
-- the new auth user, including rows already linked to another auth user. A sign-up could take over
-- or lock out a real employee before e-mail confirmation. The branch is removed. A sign-up now
-- links only a PENDING, UNLINKED employee row, and only with `user_id IS NULL` in the UPDATE too.
--
-- DB-19: employees.email had no unique index, so the e-mail match picked an arbitrary row.
-- The unique index on lower(email) makes the match deterministic.
--
-- Bootstrap (empty user_roles) is unchanged.
--
-- Preflight: if duplicate e-mails already exist, this migration stops with a clear message. It does
-- not delete or rewrite any row. Resolve the duplicates by hand, then re-run the migration.

DO $$
DECLARE
  v_duplicates integer;
  SELECT count(*) INTO v_duplicates
  FROM (
    SELECT 1
    FROM public.employees
    GROUP BY lower(email)
    HAVING count(*) > 1
  ) AS dup;

  IF v_duplicates > 0 THEN
    RAISE EXCEPTION
      'Migration 0100 aborted: % e-mail address(es) appear on more than one employee row (case-insensitive). No rows were changed. Find them with: SELECT lower(email), count(*) FROM public.employees GROUP BY 1 HAVING count(*) > 1; resolve them by hand, then re-run.',
      v_duplicates;
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_has_roles boolean;
  v_existing uuid;
  SELECT EXISTS (SELECT 1 FROM public.user_roles) INTO v_has_roles;

  IF NOT v_has_roles THEN
    SELECT id INTO v_existing
    FROM public.employees
    WHERE user_id IS NULL AND lower(email) = lower(NEW.email)
    LIMIT 1;

    IF v_existing IS NOT NULL THEN
      UPDATE public.employees
      SET user_id = NEW.id, status = 'active', first_login_at = now()
      WHERE id = v_existing AND user_id IS NULL;
    ELSE
      INSERT INTO public.employees (user_id, name, email, status)
      VALUES (
        NEW.id,
        COALESCE(NEW.raw_user_meta_data ->> 'name', split_part(NEW.email, '@', 1)),
        NEW.email,
        'active'
      )
      ON CONFLICT (user_id) DO NOTHING;
    END IF;

    INSERT INTO public.user_roles (user_id, role)
    VALUES (NEW.id, 'hr_admin'::public.app_role)
    ON CONFLICT DO NOTHING;

    RETURN NEW;
  END IF;

  -- Pending onboarding account awaiting first login. Only an unlinked row can be claimed.
  SELECT id INTO v_existing
  FROM public.employees
  WHERE user_id IS NULL
    AND status = 'pending'
    AND lower(email) = lower(NEW.email)
  LIMIT 1;

  IF v_existing IS NOT NULL THEN
    UPDATE public.employees
    SET user_id = NEW.id
    WHERE id = v_existing AND user_id IS NULL;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Sign-ups are closed. Ask your administrator to create your account.';
END;
$function$;

CREATE UNIQUE INDEX IF NOT EXISTS employees_email_lower_key
  ON public.employees (lower(email));


-- ===== 0101_last_admin_guard_unified.sql =====
-- -----------------------------------------------------------------------------
-- 0101. One last-admin guard for admin and hr_admin on every write path (DB-14, REM-016).
--
-- Before this migration the guard was split three ways:
--   * guard_last_hr_admin (0020) covered hr_admin on user_roles only, and counted e.active alone;
--   * revoke_role_guarded (0098) covered admin only, and only through the RPC;
--   * a direct DELETE of an admin row, or a deactivation, archive or hard delete of the holder on
--     employees, was not guarded for either role.
--
-- After this migration one definition and one lock cover every path:
--   * "active holder" is public.is_active_employee_standing: active, not archived, not deleted, not
--     settled_and_archived, and not alumni (D8, provisional). The guard and the TypeScript rules in
--     src/lib/role-grants.ts (isEmployeeActive) use this same definition.
--   * has_role() does NOT use the same definition. It excludes active = false and the offboarding
--     statuses alumni and settled_and_archived. It does not look at is_archived or deleted_at, so it
--     can still return true for an archived or soft-deleted employee whose active flag is true. The
--     guard does not count such a person as a holder. Recorded as NEW-REM-016F-1; not changed here.
--   * Statement-level AFTER triggers on user_roles and employees refuse any statement that leaves
--     admin or hr_admin without an active holder when the statement touched an active holder. They
--     run for every caller (owner, service_role, authenticated). They check the statement's final
--     state, so a bulk DELETE of every holder is refused as one unit.
--   * revoke_role_guarded keeps its signature, grants and 'last_active_admin' message, adds the
--     'last_active_hr_admin' refusal for HR Admin, and takes the same lock and definition.
--
-- Lock order (REM-016 fix). Every path takes the advisory lock 'last_admin_guard' before it takes any
-- row lock on user_roles or employees:
--   1. revoke_role_guarded takes the lock first, then reads and deletes.
--   2. A BEFORE STATEMENT trigger (take_last_admin_guard_lock) takes the same lock before any UPDATE or
--      DELETE statement on user_roles or employees touches a row. A BEFORE statement trigger cannot read
--      the old rows, so it takes the lock for every such statement, not only those that touch a holder.
--      The cost: UPDATE and DELETE statements on those two tables queue behind each other for the length
--      of their transaction. Inserts are not locked.
--   3. The AFTER statement checks only read, under the lock held since step 1 or 2. They do not take it.
-- A direct DELETE that held a row lock while it waited for the lock could deadlock with the RPC, which
-- held the lock while it waited for the row. Taking the lock first on both paths removes that cycle.
--
-- Migration 0101 is unreleased. This revision replaces its earlier body in place, so no new migration
-- number was added and drizzle/migrations/meta/_journal.json is unchanged.
--
-- Nothing is dropped except the superseded trigger and function. No data is changed.
-- -----------------------------------------------------------------------------

-- 1. One definition of an active employee, shared by the guard, the RPC and the helpers.
CREATE OR REPLACE FUNCTION public.is_active_employee_standing(
  _active boolean,
  _is_archived boolean,
  _deleted_at timestamptz,
  _offboarding_status text
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT COALESCE(_active, false)
    AND NOT COALESCE(_is_archived, false)
    AND _deleted_at IS NULL
    AND _offboarding_status IS DISTINCT FROM 'settled_and_archived'
    AND _offboarding_status IS DISTINCT FROM 'alumni';
$$;

-- Only the guard triggers and the RPC use it, and they run as the owner, so browser roles do not need it.
REVOKE EXECUTE ON FUNCTION public.is_active_employee_standing(boolean, boolean, timestamptz, text)
  FROM PUBLIC, anon, authenticated;

-- 2. Active holders of a role, leaving out one user (NULL leaves nobody out).
CREATE OR REPLACE FUNCTION public.active_role_holder_count(_role public.app_role, _except_user uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT count(DISTINCT ur.user_id)::integer
  FROM public.user_roles ur
  JOIN public.employees e ON e.user_id = ur.user_id
  WHERE ur.role = _role
    AND ur.user_id IS DISTINCT FROM _except_user
    AND public.is_active_employee_standing(e.active, e.is_archived, e.deleted_at, e.offboarding_status);
$$;

-- The count reads every user's roles, so browser roles do not get it directly. The triggers and the
-- RPC are SECURITY DEFINER and reach it as the owner.
REVOKE EXECUTE ON FUNCTION public.active_role_holder_count(public.app_role, uuid)
  FROM PUBLIC, anon, authenticated;

-- 3. has_role() excludes alumni (D8). Same signature, so existing grants and policies are kept. It does
--    not exclude is_archived or deleted_at; see the header and NEW-REM-016F-1.
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.employees e
    WHERE e.user_id = _user_id
      AND (e.active = false OR e.offboarding_status IN ('alumni', 'settled_and_archived'))
  );
$$;

-- 4. Statement-level guards. A row-level check would see the statement's starting snapshot and let
--    every row through, because each row still sees the others. The AFTER statement check sees the
--    final state, so bulk writes are judged as a whole.
--
--    The lock comes first. take_last_admin_guard_lock is a BEFORE STATEMENT trigger on UPDATE and DELETE
--    of user_roles and employees, so it runs before any row of the statement is locked. The AFTER checks
--    below count under that lock and do not take it again. Lock order is in the header.
CREATE OR REPLACE FUNCTION public.take_last_admin_guard_lock()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
  PERFORM pg_advisory_xact_lock(hashtextextended('last_admin_guard', 0));
  RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.take_last_admin_guard_lock()
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.guard_last_admin_on_user_roles()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _role public.app_role;
  _removed_holder boolean;
  IF NOT EXISTS (
    SELECT 1
    FROM old_rows o
    JOIN public.employees e ON e.user_id = o.user_id
    WHERE o.role IN ('admin', 'hr_admin')
      AND public.is_active_employee_standing(e.active, e.is_archived, e.deleted_at, e.offboarding_status)
  ) THEN
    RETURN NULL;
  END IF;

  -- The lock is already held: take_last_admin_guard_lock ran BEFORE this statement.
  FOREACH _role IN ARRAY ARRAY['admin'::public.app_role, 'hr_admin'::public.app_role] LOOP
    SELECT EXISTS (
      SELECT 1
      FROM old_rows o
      JOIN public.employees e ON e.user_id = o.user_id
      WHERE o.role = _role
        AND public.is_active_employee_standing(e.active, e.is_archived, e.deleted_at, e.offboarding_status)
    ) INTO _removed_holder;
    IF _removed_holder AND public.active_role_holder_count(_role, NULL) = 0 THEN
      IF _role = 'admin' THEN
        RAISE EXCEPTION 'Cannot remove the last active Admin account.'
          USING ERRCODE = 'check_violation', HINT = 'Grant Admin to someone else first.';
      END IF;
      RAISE EXCEPTION 'Cannot remove the last active HR Admin account.'
        USING ERRCODE = 'check_violation', HINT = 'Grant HR Admin to someone else first.';
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_last_admin_on_employees()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _role public.app_role;
  _removed_holder boolean;
  IF NOT EXISTS (
    SELECT 1
    FROM old_rows o
    WHERE public.is_active_employee_standing(o.active, o.is_archived, o.deleted_at, o.offboarding_status)
      AND EXISTS (
        SELECT 1 FROM public.user_roles ur
        WHERE ur.user_id = o.user_id AND ur.role IN ('admin', 'hr_admin')
      )
  ) THEN
    RETURN NULL;
  END IF;

  -- The lock is already held: take_last_admin_guard_lock ran BEFORE this statement.
  FOREACH _role IN ARRAY ARRAY['admin'::public.app_role, 'hr_admin'::public.app_role] LOOP
    SELECT EXISTS (
      SELECT 1
      FROM old_rows o
      WHERE public.is_active_employee_standing(o.active, o.is_archived, o.deleted_at, o.offboarding_status)
        AND EXISTS (
          SELECT 1 FROM public.user_roles ur WHERE ur.user_id = o.user_id AND ur.role = _role
        )
    ) INTO _removed_holder;
    IF _removed_holder AND public.active_role_holder_count(_role, NULL) = 0 THEN
      IF _role = 'admin' THEN
        RAISE EXCEPTION 'Cannot deactivate or remove the last active Admin account.'
          USING ERRCODE = 'check_violation', HINT = 'Grant Admin to someone else first.';
      END IF;
      RAISE EXCEPTION 'Cannot deactivate or remove the last active HR Admin account.'
        USING ERRCODE = 'check_violation', HINT = 'Grant HR Admin to someone else first.';
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;

-- Trigger functions run when their table changes, not when called, so browser roles do not need EXECUTE.
REVOKE EXECUTE ON FUNCTION public.guard_last_admin_on_user_roles(), public.guard_last_admin_on_employees()
  FROM PUBLIC, anon, authenticated;

-- 5. Replace the superseded row-level trigger and its function. A transition table allows one event
--    per trigger and no column list, so each statement type gets its own trigger.
DROP TRIGGER IF EXISTS trg_guard_last_hr_admin ON public.user_roles;
DROP FUNCTION IF EXISTS public.guard_last_hr_admin();

-- Lock first (see the header). BEFORE STATEMENT runs before any row of the statement is locked.
DROP TRIGGER IF EXISTS trg_last_admin_lock_user_roles ON public.user_roles;
CREATE TRIGGER trg_last_admin_lock_user_roles
  BEFORE UPDATE OR DELETE ON public.user_roles
  FOR EACH STATEMENT EXECUTE FUNCTION public.take_last_admin_guard_lock();

DROP TRIGGER IF EXISTS trg_last_admin_lock_employees ON public.employees;
CREATE TRIGGER trg_last_admin_lock_employees
  BEFORE UPDATE OR DELETE ON public.employees
  FOR EACH STATEMENT EXECUTE FUNCTION public.take_last_admin_guard_lock();

DROP TRIGGER IF EXISTS trg_guard_last_admin_user_roles_upd ON public.user_roles;
CREATE TRIGGER trg_guard_last_admin_user_roles_upd
  AFTER UPDATE ON public.user_roles
  REFERENCING OLD TABLE AS old_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.guard_last_admin_on_user_roles();

DROP TRIGGER IF EXISTS trg_guard_last_admin_user_roles_del ON public.user_roles;
CREATE TRIGGER trg_guard_last_admin_user_roles_del
  AFTER DELETE ON public.user_roles
  REFERENCING OLD TABLE AS old_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.guard_last_admin_on_user_roles();

DROP TRIGGER IF EXISTS trg_guard_last_admin_employees_upd ON public.employees;
CREATE TRIGGER trg_guard_last_admin_employees_upd
  AFTER UPDATE ON public.employees
  REFERENCING OLD TABLE AS old_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.guard_last_admin_on_employees();

DROP TRIGGER IF EXISTS trg_guard_last_admin_employees_del ON public.employees;
CREATE TRIGGER trg_guard_last_admin_employees_del
  AFTER DELETE ON public.employees
  REFERENCING OLD TABLE AS old_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.guard_last_admin_on_employees();

-- 6. revoke_role_guarded: same signature, grants and error code. The pre-check gives the RPC caller a
--    clear error before the delete. The triggers stay the backstop for every other path. The check
--    now covers hr_admin as well as admin, and it applies only to the two guarded roles.
CREATE OR REPLACE FUNCTION public.revoke_role_guarded(_user_id uuid, _role public.app_role)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _held boolean;
  _target_active boolean;
  PERFORM pg_advisory_xact_lock(hashtextextended('last_admin_guard', 0));

  SELECT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role
  ) INTO _held;
  IF NOT _held THEN
    RETURN false;
  END IF;

  IF _role IN ('admin', 'hr_admin') THEN
    SELECT EXISTS (
      SELECT 1 FROM public.employees e
      WHERE e.user_id = _user_id
        AND public.is_active_employee_standing(e.active, e.is_archived, e.deleted_at, e.offboarding_status)
    ) INTO _target_active;

    IF _target_active AND public.active_role_holder_count(_role, _user_id) = 0 THEN
      IF _role = 'admin' THEN
        RAISE EXCEPTION 'last_active_admin'
          USING ERRCODE = 'check_violation', HINT = 'Grant Admin to someone else first.';
      END IF;
      RAISE EXCEPTION 'last_active_hr_admin'
        USING ERRCODE = 'check_violation', HINT = 'Grant HR Admin to someone else first.';
    END IF;
  END IF;

  DELETE FROM public.user_roles WHERE user_id = _user_id AND role = _role;
  RETURN true;
END;
$$;


-- ===== 0102_fnf_delete_holiday_guard_payslips_bucket.sql =====
-- 0102: F&F DELETE trigger returns OLD; holiday guard filters finalized/published and sets
-- search_path; payslips bucket created.
--
-- DB-06: check_fnf_settlement_lock (0019) returned NEW on every call. On DELETE NEW is NULL, so the
--        row was silently kept and DELETE reported 0 rows. It now returns OLD on DELETE and NEW on
--        UPDATE. Settled records are still refused on both.
-- DB-33: check_company_holiday_payroll_lock (0018) blocked a holiday edit while ANY payroll run,
--        including a draft, covered the date. It now counts only finalized or published runs,
--        which are the only ones payroll treats as locked (see 0013, 0024, 0030). On UPDATE it
--        returns NEW, so an allowed edit is actually stored. Returning OLD silently discarded it.
-- REM-038 (F1): the guard now refuses when EITHER the old date or the new date falls inside a
--        finalized or published run, so a holiday cannot be moved into a locked period. The trigger
--        fires on every UPDATE, not only UPDATE OF date, so a location-only edit is also covered.
--        Payroll runs are company-wide (no team or location scope), so the check is overlap-only:
--        a run covering a date locks that date for every location. Holidays outside every locked
--        period behave as before.
-- DB-25: the payslips bucket was used by the app and by 0010/0017 policies but no migration created
--        it, so a fresh database lacked it. It is created here: private, PDF only, same size cap as
--        employee-documents (0090). The app uploads {employee_id}/{payroll_run_id}.pdf as
--        application/pdf (src/lib/payroll.functions.ts).
--        REM-038 (F3): the insert uses ON CONFLICT DO NOTHING, which leaves an existing
--        payslips bucket unchanged. If one already exists with different settings, this
--        migration does not correct it.
--        scripts/verify-production.sql row A32 is the control for that drift.
--
-- This migration was unreleased when REM-038 edited it in place. No other migration was changed.
-- Only function bodies are replaced, one trigger is rebound and one bucket is inserted. No table,
-- column or row is dropped or deleted. The F&F trigger from 0019 keeps its binding.

-- -----------------------------------------------------------------------------
-- 1. F&F settlement lock: DELETE returns OLD, UPDATE returns NEW
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_fnf_settlement_lock()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
  IF OLD.status = 'settled' THEN
    RAISE EXCEPTION 'Settled F&F separation records are permanently locked and cannot be modified or deleted.';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- 2. Holiday payroll guard: only finalized or published runs lock a holiday date
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_company_holiday_payroll_lock()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_run_count INT;
  v_new_date DATE := NULL;
  IF TG_OP = 'UPDATE' THEN
    v_new_date := NEW.date;
  END IF;

  -- Refuse when the old date or the new date is inside a finalized or published run.
  SELECT COUNT(*) INTO v_run_count
  FROM public.payroll_runs
  WHERE status IN ('finalized', 'published')
    AND (
      (OLD.date >= period_start AND OLD.date <= period_end)
      OR (v_new_date IS NOT NULL AND v_new_date >= period_start AND v_new_date <= period_end)
    );

  IF v_run_count > 0 THEN
    RAISE EXCEPTION 'Cannot delete or alter holiday on % because a finalized or published payroll run covers this date (the old or the new date). Delete or finalize the payroll run first.', OLD.date;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

-- Rebind the guard so it fires on every UPDATE (REM-038 F1a). Replaces the 0018 binding,
-- which fired only on UPDATE OF date and so missed location-only edits.
DROP TRIGGER IF EXISTS company_holidays_payroll_guard ON public.company_holidays;
CREATE TRIGGER company_holidays_payroll_guard
  BEFORE DELETE OR UPDATE ON public.company_holidays
  FOR EACH ROW EXECUTE FUNCTION public.check_company_holiday_payroll_lock();

-- -----------------------------------------------------------------------------
-- 3. payslips storage bucket (private, PDF only)
-- -----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'payslips',
  'payslips',
  false,
  10485760,
  ARRAY['application/pdf']::text[]
)
ON CONFLICT (id) DO NOTHING;


-- ===== 0103_grant_matrix_as_code.sql =====
-- 0103: the browser grant matrix, as code (REM-041).
--
-- Findings:
--   DB-08  authenticated (and anon) held INSERT/UPDATE/DELETE on ~35 public tables. The app writes
--          those through server functions (service_role). The only direct browser write left is
--          notifications.read_at (src/lib/notifications.ts). Revoke everything else.
--   DB-22  write policies left behind by earlier revokes: a future GRANT would silently reopen them.
--          Drop them. FOR ALL policies also grant reads, so each is replaced by an equivalent
--          FOR SELECT policy with the same predicate; reads do not change.
--   DB-21  EXECUTE on trigger functions stayed with authenticated (0056 granted it, 0085 revoked only
--          four). Triggers fire without EXECUTE, so revoke it from every trigger function. Invoker
--          functions without a fixed search_path get one.
--   DB-23  role_permissions was readable by every signed-in user. Scope it to roles.assign holders
--          and to the caller's own roles. permissions (the key catalogue) stays readable.
--   DB-20  can_access_payslip_file(uuid, text) let any signed-in user ask about any user id. The
--          body now uses auth.uid(). The signature stays, so the storage policy is unchanged.
--   DB-18  employees: DELETE was already revoked from authenticated and its policy was dead. A
--          BEFORE DELETE guard refuses to delete an employee who is still referenced through a
--          CASCADE, RESTRICT or NO ACTION foreign key, so no history is removed silently. SET NULL
--          references are not guarded (see the REM-041 report).
--
-- Rules: no DROP TABLE/COLUMN, no data deletion. Every privilege revoked here can be restored with
-- GRANT. Written to replay on a fresh 0000..0102 database.

-- ---------------------------------------------------------------------------
-- 1. Table-level writes: anon and authenticated lose INSERT/UPDATE/DELETE everywhere.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t record;
  FOR t IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
  LOOP
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE ON TABLE public.%I FROM anon, authenticated', t.relname);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 2. Column-level writes left over from earlier column grants. Table-level REVOKE does not remove
--    them, so each one is revoked explicitly.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  a record;
  FOR a IN
    SELECT DISTINCT c.relname, att.attname, acl.privilege_type, r.rolname
    FROM pg_attribute att
    JOIN pg_class c ON c.oid = att.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL aclexplode(att.attacl) acl
    JOIN pg_roles r ON r.oid = acl.grantee
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p')
      AND r.rolname IN ('anon', 'authenticated')
      AND acl.privilege_type IN ('INSERT', 'UPDATE')
  LOOP
    EXECUTE format('REVOKE %s (%I) ON TABLE public.%I FROM %I',
                   a.privilege_type, a.attname, a.relname, a.rolname);
  END LOOP;
END $$;

-- The one direct browser write: a signed-in user marks their own notifications read.
GRANT UPDATE (read_at) ON public.notifications TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. Dead write policies (their grants are gone). Dropped, not converted.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "entries deletable by authorized role" ON public.attendance_entries;
DROP POLICY IF EXISTS "entries insertable by authorized role" ON public.attendance_entries;
DROP POLICY IF EXISTS "entries updatable by authorized role" ON public.attendance_entries;
DROP POLICY IF EXISTS "employees deletable in managed scope" ON public.employees;
DROP POLICY IF EXISTS "employees insertable in managed scope" ON public.employees;
DROP POLICY IF EXISTS "employees updatable in managed scope" ON public.employees;
DROP POLICY IF EXISTS "requests insertable by owner" ON public.leave_requests;
DROP POLICY IF EXISTS "teams updatable by their manager" ON public.teams;
DROP POLICY IF EXISTS "Delete own or managed breaks" ON public.work_breaks;
DROP POLICY IF EXISTS "Log breaks for self or managed employee" ON public.work_breaks;
DROP POLICY IF EXISTS "Update own or managed breaks" ON public.work_breaks;
DROP POLICY IF EXISTS "Check in for self or managed employee" ON public.work_sessions;
DROP POLICY IF EXISTS "Update own or managed work session" ON public.work_sessions;

-- ---------------------------------------------------------------------------
-- 4. FOR ALL policies: replace each with a FOR SELECT policy using the same predicate, so reads
--    are unchanged and the write half disappears.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "chain stages managed by hr admin" ON public.approval_chain_stages;
CREATE POLICY "chain stages managed by hr admin (read)" ON public.approval_chain_stages
  FOR SELECT TO authenticated USING (public.has_org_permission('policies.manage'));

DROP POLICY IF EXISTS "chains managed by hr admin" ON public.approval_chains;
CREATE POLICY "chains managed by hr admin (read)" ON public.approval_chains
  FOR SELECT TO authenticated USING (public.has_org_permission('policies.manage'));

DROP POLICY IF EXISTS "codes managed by hr admin" ON public.attendance_codes;
CREATE POLICY "codes managed by hr admin (read)" ON public.attendance_codes
  FOR SELECT TO authenticated USING (public.has_org_permission('policies.manage'));

DROP POLICY IF EXISTS "checkpoints_catalog_hr_manage" ON public.clearance_checkpoints_catalog;
CREATE POLICY "checkpoints_catalog_hr_manage (read)" ON public.clearance_checkpoints_catalog
  FOR SELECT TO authenticated USING (public.has_org_permission('people.offboard'));

DROP POLICY IF EXISTS "company holidays writable by hr only" ON public.company_holidays;
CREATE POLICY "company holidays writable by hr only (read)" ON public.company_holidays
  FOR SELECT TO authenticated USING (public.has_org_permission('policies.manage'));

DROP POLICY IF EXISTS "company profile writable by hr only" ON public.company_profile;
CREATE POLICY "company profile writable by hr only (read)" ON public.company_profile
  FOR SELECT TO authenticated USING (public.has_org_permission('settings.manage'));

DROP POLICY IF EXISTS "salary history hr admin only" ON public.employee_salary_history;
CREATE POLICY "salary history hr admin only (read)" ON public.employee_salary_history
  FOR SELECT TO authenticated USING (public.has_org_permission('salary.edit'));

DROP POLICY IF EXISTS "fnf_clearances_hr_manage" ON public.fnf_clearances;
CREATE POLICY "fnf_clearances_hr_manage (read)" ON public.fnf_clearances
  FOR SELECT TO authenticated USING (public.has_org_permission('fnf.settle'));

DROP POLICY IF EXISTS "fnf_settings_hr_manage" ON public.fnf_settings;
CREATE POLICY "fnf_settings_hr_manage (read)" ON public.fnf_settings
  FOR SELECT TO authenticated USING (public.has_org_permission('fnf.settle'));

DROP POLICY IF EXISTS "fnf_settlements_hr_manage" ON public.fnf_settlements;
CREATE POLICY "fnf_settlements_hr_manage (read)" ON public.fnf_settlements
  FOR SELECT TO authenticated USING (public.has_org_permission('fnf.settle'));

DROP POLICY IF EXISTS "leave balances writable by hr only" ON public.leave_balances;
CREATE POLICY "leave balances writable by hr only (read)" ON public.leave_balances
  FOR SELECT TO authenticated USING (public.has_org_permission('leave.balance.adjust'));

DROP POLICY IF EXISTS "leave rules writable by hr only" ON public.leave_rules;
CREATE POLICY "leave rules writable by hr only (read)" ON public.leave_rules
  FOR SELECT TO authenticated USING (public.has_org_permission('policies.manage'));

DROP POLICY IF EXISTS "manager teams managed by hr admin" ON public.manager_teams;
CREATE POLICY "manager teams managed by hr admin (read)" ON public.manager_teams
  FOR SELECT TO authenticated USING (public.has_org_permission('teams.manage'));

DROP POLICY IF EXISTS "notification templates writable by hr only" ON public.notification_templates;
CREATE POLICY "notification templates writable by hr only (read)" ON public.notification_templates
  FOR SELECT TO authenticated USING (public.has_org_permission('settings.manage'));

DROP POLICY IF EXISTS "payroll overrides hr only" ON public.payroll_run_overrides;
CREATE POLICY "payroll overrides hr only (read)" ON public.payroll_run_overrides
  FOR SELECT TO authenticated USING (public.has_org_permission('payroll.run'));

DROP POLICY IF EXISTS "payroll runs hr only" ON public.payroll_runs;
CREATE POLICY "payroll runs hr only (read)" ON public.payroll_runs
  FOR SELECT TO authenticated USING (public.has_org_permission('payroll.run'));

DROP POLICY IF EXISTS "payslips writable by hr" ON public.payslips;
CREATE POLICY "payslips writable by hr (read)" ON public.payslips
  FOR SELECT TO authenticated USING (public.has_org_permission('payroll.run'));

DROP POLICY IF EXISTS "salary rules hr only" ON public.salary_rules;
CREATE POLICY "salary rules hr only (read)" ON public.salary_rules
  FOR SELECT TO authenticated USING (public.has_org_permission('payroll.run'));

DROP POLICY IF EXISTS "teams managed by hr admin" ON public.teams;
CREATE POLICY "teams managed by hr admin (read)" ON public.teams
  FOR SELECT TO authenticated USING (public.has_org_permission('teams.manage'));

DROP POLICY IF EXISTS "roles managed by hr admin" ON public.user_roles;
CREATE POLICY "roles managed by hr admin (read)" ON public.user_roles
  FOR SELECT TO authenticated USING (public.has_org_permission('roles.assign'));

DROP POLICY IF EXISTS "HR admins manage shift settings" ON public.work_shift_settings;
CREATE POLICY "HR admins manage shift settings (read)" ON public.work_shift_settings
  FOR SELECT TO authenticated USING (public.has_org_permission('policies.manage'));

-- ---------------------------------------------------------------------------
-- 5. role_permissions (DB-23): the grant matrix is visible to roles.assign holders, and each
--    signed-in user sees the rows for the roles they hold. The permissions catalogue stays open.
--    has_org_permission() and can() are SECURITY DEFINER, so they still read the whole table.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "role permissions readable" ON public.role_permissions;
CREATE POLICY "role permissions readable by roles.assign holders or own roles" ON public.role_permissions
  FOR SELECT TO authenticated
  USING (
    public.has_org_permission('roles.assign')
    OR role_key IN (
      SELECT ur.role::text FROM public.user_roles ur WHERE ur.user_id = auth.uid()
    )
  );

-- ---------------------------------------------------------------------------
-- 6. Trigger functions (DB-21): no role needs EXECUTE on them. The trigger still fires.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  f record;
  FOR f IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prorettype = 'trigger'::regtype
      AND NOT EXISTS (SELECT 1 FROM pg_depend d
                      WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f.sig);
  END LOOP;
END $$;

-- Invoker functions with no fixed search_path get one (DB-21).
DO $$
DECLARE
  f record;
  FOR f IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prokind = 'f' AND NOT p.prosecdef AND p.proconfig IS NULL
      AND NOT EXISTS (SELECT 1 FROM pg_depend d
                      WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path = public', f.sig);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 7. Payslip-file helper (DB-20): the answer depends on the caller's session, never on an id the
--    caller supplies. The storage policy passes auth.uid(), so behaviour for signed-in users is
--    unchanged.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_access_payslip_file(_user_id uuid, _object_name text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage
AS $$
DECLARE
  v_uid uuid := auth.uid();
  -- _user_id is accepted for signature compatibility only. Ignoring it stops a caller from
  -- probing another user's payslip existence.
  IF v_uid IS NULL OR _object_name IS NULL THEN
    RETURN false;
  END IF;

  IF public.has_role(v_uid, 'hr_admin') THEN
    RETURN true;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.payslips p
    JOIN public.payroll_runs r ON r.id = p.payroll_run_id
    JOIN public.employees e ON e.id = p.employee_id
    WHERE e.user_id = v_uid
      AND r.status = 'published'
      AND _object_name = p.employee_id::text || '/' || p.payroll_run_id::text || '.pdf'
      AND public.alumni_access_active(e.id)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.can_access_payslip_file(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_payslip_file(uuid, text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8. Employees DELETE guard (DB-18). A hard delete is refused while any CASCADE, RESTRICT or
--    NO ACTION foreign key still points at the employee, so history is never removed silently.
--    The refusal names the table. Offboarding is the supported path.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_employee_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r record;
  v_found boolean;
  FOR r IN
    SELECT c.conrelid::regclass::text AS tbl, a.attname AS col
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f'
      AND c.confrelid = 'public.employees'::regclass
      AND c.confdeltype IN ('a', 'c', 'r')
      AND array_length(c.conkey, 1) = 1
  LOOP
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s WHERE %I = $1)', r.tbl, r.col)
      INTO v_found USING OLD.id;
    IF v_found THEN
      RAISE EXCEPTION 'employee % is still referenced by % and cannot be deleted; offboard the employee instead',
        OLD.id, r.tbl
        USING ERRCODE = '23503';
    END IF;
  END LOOP;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_employee_delete() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS employees_delete_guard ON public.employees;
CREATE TRIGGER employees_delete_guard
  BEFORE DELETE ON public.employees
  FOR EACH ROW EXECUTE FUNCTION public.guard_employee_delete();

COMMIT;
