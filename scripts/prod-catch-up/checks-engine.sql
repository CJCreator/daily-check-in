-- Part B engine: data and environment checks for the migrations that can fail or destroy data.
-- Each row of the VALUES block is one check:
--   guard   a plain boolean: false means the object it needs does not exist (yet), so the check is n/a
--   n_sql   a query returning the number of problems (0 = fine)
--   sev     what a non-zero count means: BLOCK (a migration would fail), WARN (data is dropped,
--           rewritten or locked, or something needs attention) or OK (information only)
--   shown   optional query for the text shown in the result column (default: the count)
--   sample  optional query returning a short list of examples for the detail column
-- A check that cannot run (its query fails) is reported as BLOCK or WARN according to its severity.
CREATE OR REPLACE FUNCTION pg_temp.cu_checks()
RETURNS TABLE (check_id text, what text, result text, status text, detail text)
LANGUAGE plpgsql AS $f$
DECLARE
  r record;
  n text;
  shown text;
  sample text;
BEGIN
  FOR r IN
    SELECT t.id, t.mig, t.what AS descr, t.guard, t.n_sql, t.sev, t.advice, t.shown_sql, t.sample_sql
    FROM (VALUES
{{CHECKS}}
    ) AS t(id, mig, what, guard, n_sql, sev, advice, shown_sql, sample_sql)
    ORDER BY t.id
  LOOP
    check_id := r.id;
    what := r.mig || ': ' || r.descr;
    IF NOT r.guard THEN
      result := 'n/a';
      status := 'OK';
      detail := 'Not applicable: the table, column or extension it needs is not present.';
      RETURN NEXT;
      CONTINUE;
    END IF;
    n := pg_temp.cu_probe(r.n_sql);
    IF n LIKE 'ERROR:%' THEN
      result := left(n, 160);
      status := CASE WHEN r.sev = 'BLOCK' THEN 'BLOCK' ELSE 'WARN' END;
      detail := 'The check could not run. Send this message back.';
      RETURN NEXT;
      CONTINUE;
    END IF;
    shown := n;
    IF r.shown_sql IS NOT NULL THEN
      shown := pg_temp.cu_probe(r.shown_sql);
    END IF;
    result := shown;
    IF n::numeric > 0 THEN
      status := r.sev;
      sample := '';
      IF r.sample_sql IS NOT NULL THEN
        sample := ' Examples: ' || coalesce(pg_temp.cu_probe(r.sample_sql), '');
      END IF;
      detail := r.advice || sample;
    ELSE
      status := 'OK';
      detail := '';
    END IF;
    RETURN NEXT;
  END LOOP;
END
$f$;
