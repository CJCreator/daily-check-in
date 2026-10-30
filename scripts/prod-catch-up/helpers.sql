-- Helper functions. They live in the session's temporary schema (pg_temp) and disappear when the
-- session or the transaction's connection ends. They read catalogs only; they change nothing.

-- Runs one query that returns a single value and gives back the value as text. A query that fails
-- (for example because a table does not exist yet) gives back 'ERROR: ...' instead of failing the run.
CREATE OR REPLACE FUNCTION pg_temp.cu_probe(_sql text) RETURNS text
LANGUAGE plpgsql AS $f$
DECLARE
  v text;
BEGIN
  EXECUTE _sql INTO v;
  RETURN v;
EXCEPTION WHEN OTHERS THEN
  RETURN 'ERROR: ' || SQLERRM;
END
$f$;

-- Tests one distinctive object. Returns true (present), false (absent) or NULL (cannot be tested
-- here, for example a cron job when pg_cron is not installed). Kinds:
--   table                     a = schema.table
--   no_table                  a = schema.table; b (optional) = a function that must exist, so that
--                             "absent" is not also true on an older schema where it was never created
--   column                    a = schema.table, b = column
--   function                  a = function with argument types, e.g. public.can(text,uuid)
--   no_function               a = function; b (optional) = a function that must exist (as for no_table)
--   trigger                   a = schema.table, b = trigger name
--   policy                    a = schema.table, b = policy name
--   constraint / no_constraint  a = schema.table, b = constraint name
--   index                     a = schema.index
--   enum                      a = schema.type, b = label
--   cron                      a = job name (NULL when cron.job does not exist)
--   secret                    a = name in public.cron_secrets
--   bucket                    a = storage bucket id
--   src / src_not             a = function, b = LIKE pattern the function body does / does not contain
--   no_exec                   a = role, b = function: the role cannot execute it
--   no_priv                   a = role, b = schema.table:PRIVILEGE: the role does not hold it
--   no_col_priv               a = role, b = schema.table|column: the role cannot UPDATE the column
--   comment                   a = schema.table, b = LIKE pattern for the table comment
--   sql                       a = a boolean expression
CREATE OR REPLACE FUNCTION pg_temp.cu_marker(_kind text, _a text, _b text) RETURNS boolean
LANGUAGE plpgsql AS $f$
DECLARE
  v boolean;
BEGIN
  CASE _kind
    WHEN 'table' THEN RETURN to_regclass(_a) IS NOT NULL;
    WHEN 'no_table' THEN RETURN to_regclass(_a) IS NULL AND (_b IS NULL OR to_regprocedure(_b) IS NOT NULL);
    WHEN 'index' THEN RETURN to_regclass(_a) IS NOT NULL;
    WHEN 'column' THEN
      RETURN EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass(_a) AND attname = _b AND attnum > 0 AND NOT attisdropped);
    WHEN 'function' THEN RETURN to_regprocedure(_a) IS NOT NULL;
    WHEN 'no_function' THEN RETURN to_regprocedure(_a) IS NULL AND (_b IS NULL OR to_regprocedure(_b) IS NOT NULL);
    WHEN 'trigger' THEN
      RETURN EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = to_regclass(_a) AND tgname = _b AND NOT tgisinternal);
    WHEN 'policy' THEN
      RETURN EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = to_regclass(_a) AND polname = _b);
    WHEN 'constraint' THEN
      RETURN EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass(_a) AND conname = _b);
    WHEN 'no_constraint' THEN
      RETURN NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass(_a) AND conname = _b);
    WHEN 'enum' THEN
      RETURN EXISTS (SELECT 1 FROM pg_enum e WHERE e.enumtypid = to_regtype(_a) AND e.enumlabel = _b);
    WHEN 'cron' THEN
      IF to_regclass('cron.job') IS NULL THEN RETURN NULL; END IF;
      EXECUTE 'SELECT EXISTS (SELECT 1 FROM cron.job WHERE jobname = $1)' INTO v USING _a;
      RETURN v;
    WHEN 'secret' THEN
      IF to_regclass('public.cron_secrets') IS NULL THEN RETURN false; END IF;
      EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.cron_secrets WHERE name = $1)' INTO v USING _a;
      RETURN v;
    WHEN 'bucket' THEN
      IF to_regclass('storage.buckets') IS NULL THEN RETURN false; END IF;
      EXECUTE 'SELECT EXISTS (SELECT 1 FROM storage.buckets WHERE id = $1)' INTO v USING _a;
      RETURN v;
    WHEN 'src' THEN
      RETURN EXISTS (SELECT 1 FROM pg_proc WHERE oid = to_regprocedure(_a) AND prosrc LIKE _b);
    WHEN 'src_not' THEN
      RETURN EXISTS (SELECT 1 FROM pg_proc WHERE oid = to_regprocedure(_a) AND prosrc NOT LIKE _b);
    WHEN 'no_exec' THEN
      RETURN COALESCE(NOT has_function_privilege(_a, to_regprocedure(_b), 'EXECUTE'), false);
    WHEN 'no_priv' THEN
      RETURN COALESCE(NOT has_table_privilege(_a, to_regclass(split_part(_b, ':', 1)), split_part(_b, ':', 2)), false);
    WHEN 'no_col_priv' THEN
      RETURN COALESCE(NOT has_column_privilege(_a, to_regclass(split_part(_b, '|', 1)), split_part(_b, '|', 2), 'UPDATE'), false);
    WHEN 'comment' THEN
      RETURN COALESCE(obj_description(to_regclass(_a), 'pg_class') LIKE _b, false);
    WHEN 'sql' THEN
      RETURN COALESCE(pg_temp.cu_probe('SELECT (' || _a || ')::text') = 'true', false);
    ELSE
      RAISE EXCEPTION 'cu_marker: unknown kind %', _kind;
  END CASE;
END
$f$;
