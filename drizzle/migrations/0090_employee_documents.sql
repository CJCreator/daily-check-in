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
BEGIN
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
BEGIN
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
