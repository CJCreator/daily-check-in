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
BEGIN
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
BEGIN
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
