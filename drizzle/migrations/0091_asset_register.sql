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

-- A settlement cannot settle while the employee still holds an open asset, even if no
-- checkpoint row was ever created for it.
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
