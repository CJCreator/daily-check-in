-- 0183: let System health see which database updates have been applied.
--
-- What: applied_migration_hashes() returns the fingerprints db:migrate:prod recorded.
-- Why:  System health compares them with the update files the app was built with, so a missing
--       update is named instead of the database being reported as fine.
-- Server only (service role). Re-running this file is a no-op.
--
-- Rollback:
--   DROP FUNCTION IF EXISTS public.applied_migration_hashes();

CREATE OR REPLACE FUNCTION public.applied_migration_hashes()
RETURNS SETOF text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.role() IS NOT NULL AND auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'You are not allowed to do this.' USING ERRCODE = '42501';
  END IF;
  IF to_regclass('drizzle.__drizzle_migrations') IS NULL THEN
    RETURN;
  END IF;
  RETURN QUERY EXECUTE 'SELECT hash FROM drizzle.__drizzle_migrations';
END;
$$;

REVOKE ALL ON FUNCTION public.applied_migration_hashes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.applied_migration_hashes() TO service_role;
