-- Part A engine: the state of every migration from 0039 to 0098, worked out from the objects that
-- exist, not from a ledger. The marker list is the VALUES block below (one row per object).
CREATE OR REPLACE FUNCTION pg_temp.cu_levels() RETURNS TABLE (mig integer, state text, detail text)
LANGUAGE plpgsql AS $f$
DECLARE
  r record;
  cur integer;
  tested integer := 0;
  met integer := 0;
  missing text := '';
  seen jsonb := '{}'::jsonb;
  v boolean;
BEGIN
  FOR r IN
    SELECT t.mig, t.kind, t.a, t.b, t.sup, t.note
    FROM (VALUES
{{MARKERS}}
    ) AS t(mig, kind, a, b, sup, note)
    ORDER BY t.mig DESC
  LOOP
    IF cur IS DISTINCT FROM r.mig THEN
      IF cur IS NOT NULL THEN
        mig := cur;
        state := CASE WHEN tested = 0 THEN 'not applied' WHEN met = tested THEN 'applied'
                      WHEN met = 0 THEN 'not applied' ELSE 'partial' END;
        detail := CASE WHEN met = tested THEN '' ELSE 'missing: ' || rtrim(missing, '; ') END;
        seen := seen || jsonb_build_object(cur::text, state);
        RETURN NEXT;
      END IF;
      cur := r.mig; tested := 0; met := 0; missing := '';
    END IF;
    v := pg_temp.cu_marker(r.kind, r.a, r.b);
    IF v IS NULL THEN CONTINUE; END IF;
    tested := tested + 1;
    IF v OR (r.sup IS NOT NULL AND seen ->> r.sup::text = 'applied') THEN
      met := met + 1;
    ELSE
      missing := missing || r.note || '; ';
    END IF;
  END LOOP;
  IF cur IS NOT NULL THEN
    mig := cur;
    state := CASE WHEN tested = 0 THEN 'not applied' WHEN met = tested THEN 'applied'
                  WHEN met = 0 THEN 'not applied' ELSE 'partial' END;
    detail := CASE WHEN met = tested THEN '' ELSE 'missing: ' || rtrim(missing, '; ') END;
    RETURN NEXT;
  END IF;
END
$f$;
