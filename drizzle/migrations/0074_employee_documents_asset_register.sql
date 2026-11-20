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

CREATE TABLE IF NOT EXISTS public.document_expiry_notices (
  document_id uuid NOT NULL REFERENCES public.employee_documents(id) ON DELETE CASCADE,
  window_days integer NOT NULL CHECK (window_days IN (0, 7, 30)),
  expires_on date NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (document_id, window_days, expires_on)
);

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

REVOKE EXECUTE ON FUNCTION public.guard_employee_document() FROM PUBLIC, anon, authenticated;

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

CREATE OR REPLACE FUNCTION public.guard_asset_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_open boolean;
BEGIN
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
BEGIN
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

CREATE OR REPLACE FUNCTION public.sync_asset_clearances(_employee uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_settlement uuid;
  v_count integer;
BEGIN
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
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE public.assets SET status = 'assigned' WHERE id = NEW.asset_id;
    PERFORM public.sync_asset_clearances(NEW.employee_id);
    RETURN NEW;
  END IF;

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

CREATE OR REPLACE FUNCTION public.guard_asset_clearance()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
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

CREATE OR REPLACE FUNCTION public.guard_fnf_open_assets()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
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