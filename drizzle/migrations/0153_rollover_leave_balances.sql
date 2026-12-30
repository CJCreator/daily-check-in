-- -----------------------------------------------------------------------------
-- 0153. Annual leave rollover as one statement.
--
-- rolloverAnnualBalances (src/lib/leave-balance.server.ts) made several calls per
-- employee and leave code. This inserts every missing new-year row at once, with
-- the same rules:
--   * active employees only, one row per leave code held in the old year;
--   * a row that already exists for the new year is never changed;
--   * carry = min(max(0, closing), cap). Cap: 0 for the comp-off target or CCL;
--     else the team's leave rule; else the org leave rule; else the org salary
--     rule's max_cl_carry_forward; else 3;
--   * rehire floor (0130): nothing is carried from a year before the current
--     period of service, nor out of the start year when the rehire was recorded
--     (IST) in a later year. See carryAllowedIntoYear.
-- Returns the number of rows created.
--
-- The app uses its old path until this is applied, so either order is safe.
-- Rollback: DROP FUNCTION public.rollover_leave_balances(integer, integer);
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rollover_leave_balances(p_from_year integer, p_to_year integer)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_created integer;
BEGIN
  IF p_from_year IS NULL OR p_to_year IS NULL OR p_to_year <> p_from_year + 1 THEN
    RAISE EXCEPTION 'Rollover needs two consecutive years.';
  END IF;

  INSERT INTO public.leave_balances
    (employee_id, code_id, year, carried_forward_days, accrued_days, used_days)
  SELECT
    e.id,
    prev.code_id,
    p_to_year,
    CASE
      WHEN e.service_start_date IS NOT NULL
        AND p_to_year - 1 < EXTRACT(YEAR FROM e.service_start_date)::integer
          + CASE
              WHEN EXTRACT(YEAR FROM (e.rehired_at AT TIME ZONE 'Asia/Kolkata'))
                > EXTRACT(YEAR FROM e.service_start_date) THEN 1
              ELSE 0
            END
      THEN 0
      ELSE LEAST(
        GREATEST(0, prev.carried_forward_days + prev.accrued_days - prev.used_days),
        CASE
          WHEN ac.is_comp_off_credit_target OR ac.short_code = 'CCL' THEN 0
          ELSE COALESCE(team_rule.max_carry_forward, org_rule.max_carry_forward,
                        sr.max_cl_carry_forward, 3)
        END
      )
    END,
    0,
    0
  FROM public.employees e
  JOIN public.leave_balances prev ON prev.employee_id = e.id AND prev.year = p_from_year
  JOIN public.attendance_codes ac ON ac.id = prev.code_id
  LEFT JOIN public.leave_rules team_rule
    ON team_rule.code_id = prev.code_id AND team_rule.team_id = e.team_id
  LEFT JOIN public.leave_rules org_rule
    ON org_rule.code_id = prev.code_id AND org_rule.team_id IS NULL
  LEFT JOIN public.salary_rules sr ON sr.team_id IS NULL
  WHERE e.active
  ON CONFLICT (employee_id, code_id, year) DO NOTHING;

  GET DIAGNOSTICS v_created = ROW_COUNT;
  RETURN v_created;
END;
$$;

REVOKE ALL ON FUNCTION public.rollover_leave_balances(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rollover_leave_balances(integer, integer) TO service_role;
