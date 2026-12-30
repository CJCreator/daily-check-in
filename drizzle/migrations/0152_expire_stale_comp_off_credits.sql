-- -----------------------------------------------------------------------------
-- 0152. Comp-off expiry in one transaction.
--
-- The nightly sweep marked credits expired first and took the days off the
-- balance afterwards, in separate calls. A failure in between left the credit
-- expired and the balance too high, and no later run corrected it.
--
-- public.expire_stale_comp_off_credits does both in one call, with the same rules
-- as expireStaleCompOffCredits (src/lib/leave-balance.server.ts): used days are
-- set against the oldest approved credits first, one day per credit, and only the
-- unused part of an expired credit is taken off accrued_days (never below zero).
--
-- The app uses its old path until this is applied, so either order is safe.
-- Rollback: DROP FUNCTION public.expire_stale_comp_off_credits(date);
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.expire_stale_comp_off_credits(p_today date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_expired integer := 0;
  v_decremented numeric := 0;
  v_count integer;
  v_group record;
  v_credit record;
  v_balance public.leave_balances%ROWTYPE;
  v_has_balance boolean;
  v_usage numeric;
  v_consumed numeric;
  v_lost numeric;
BEGIN
  IF p_today IS NULL THEN
    RAISE EXCEPTION 'A date is required.';
  END IF;

  -- Pending credits that lapsed without approval. No balance was ever added for these.
  UPDATE public.comp_off_credits
  SET status = 'expired'
  WHERE status = 'pending' AND COALESCE(expires_on, date + 90) < p_today;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_expired := v_expired + v_count;

  -- Only groups that hold a lapsed approved credit can change.
  FOR v_group IN
    SELECT DISTINCT c.employee_id, c.code_id, EXTRACT(YEAR FROM c.date)::integer AS yr
    FROM public.comp_off_credits c
    WHERE c.status = 'approved' AND COALESCE(c.expires_on, c.date + 90) < p_today
    ORDER BY 1, 2, 3
  LOOP
    SELECT * INTO v_balance FROM public.leave_balances b
    WHERE b.employee_id = v_group.employee_id
      AND b.code_id = v_group.code_id
      AND b.year = v_group.yr
    FOR UPDATE;
    v_has_balance := FOUND;
    v_usage := CASE WHEN v_has_balance THEN v_balance.used_days ELSE 0 END;
    v_lost := 0;

    FOR v_credit IN
      SELECT c.id, COALESCE(c.expires_on, c.date + 90) AS lapses_on
      FROM public.comp_off_credits c
      WHERE c.status = 'approved'
        AND c.employee_id = v_group.employee_id
        AND c.code_id = v_group.code_id
        AND EXTRACT(YEAR FROM c.date)::integer = v_group.yr
      ORDER BY c.date, c.created_at, c.id
      FOR UPDATE
    LOOP
      v_consumed := LEAST(1, GREATEST(0, v_usage));
      v_usage := v_usage - v_consumed;
      IF v_consumed < 1 AND v_credit.lapses_on < p_today THEN
        UPDATE public.comp_off_credits SET status = 'expired' WHERE id = v_credit.id;
        v_expired := v_expired + 1;
        v_lost := v_lost + (1 - v_consumed);
      END IF;
    END LOOP;

    IF v_lost > 0 AND v_has_balance THEN
      UPDATE public.leave_balances
      SET accrued_days = GREATEST(0, accrued_days - v_lost), updated_at = now()
      WHERE id = v_balance.id;
      v_decremented := v_decremented + v_lost;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('expiredCount', v_expired, 'decrementedDays', v_decremented);
END;
$$;

REVOKE ALL ON FUNCTION public.expire_stale_comp_off_credits(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expire_stale_comp_off_credits(date) TO service_role;
