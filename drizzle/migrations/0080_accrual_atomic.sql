-- -----------------------------------------------------------------------------
-- 0080. Atomic leave accrual and comp-off approval (spec 5.4, WP 4.7, bug L9).
--
-- L9: the accrual slot was claimed in leave_accrual_log before the balance was
-- updated, so a failed balance update lost that month for good.
--
-- public.accrue_leave_slot does the claim and the balance update in one
-- function call. A plpgsql function runs in the caller's transaction, so if
-- the balance update fails, the log row rolls back with it and the month can
-- be retried.
--
-- Comp-off credits now need approval, a minimum-hours check (done in the app)
-- and an expiry date. public.approve_comp_off_credit flips the credit to
-- approved and adds the day to the balance in one call.
--
-- Both functions are SECURITY DEFINER with a fixed search_path. Only
-- service_role may execute them, so a browser session cannot credit balances
-- directly.
-- -----------------------------------------------------------------------------

-- 1. Comp-off credits: approval state, the hours that qualified the credit, and an expiry.
--    Existing rows were already credited when they were written, so they become 'approved'.
ALTER TABLE public.comp_off_credits
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'approved',
  ADD COLUMN IF NOT EXISTS worked_minutes integer,
  ADD COLUMN IF NOT EXISTS expires_on date,
  ADD COLUMN IF NOT EXISTS approved_by uuid,
  ADD COLUMN IF NOT EXISTS approved_at timestamptz;

ALTER TABLE public.comp_off_credits
  DROP CONSTRAINT IF EXISTS comp_off_credits_status_check;
ALTER TABLE public.comp_off_credits
  ADD CONSTRAINT comp_off_credits_status_check
  CHECK (status IN ('pending', 'approved', 'rejected'));

-- New credits start pending. Only the approval function moves them on.
ALTER TABLE public.comp_off_credits
  ALTER COLUMN status SET DEFAULT 'pending';

-- 2. Accrual: claim the (employee, code, year, month) slot and credit the balance in one call.
--    Returns true when this call credited the month, false when the month was already claimed.
--    Raises if the balance row is missing, which rolls back the claim too. The caller creates the
--    row first (getOrInitializeLeaveBalance), so carry-forward is applied before this runs.
CREATE OR REPLACE FUNCTION public.accrue_leave_slot(
  p_employee_id uuid,
  p_code_id uuid,
  p_year integer,
  p_month integer,
  p_amount numeric,
  p_annual_quota numeric
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_claimed uuid;
BEGIN
  INSERT INTO public.leave_accrual_log (employee_id, code_id, year, month, amount)
  VALUES (p_employee_id, p_code_id, p_year, p_month, p_amount)
  ON CONFLICT (employee_id, code_id, year, month) DO NOTHING
  RETURNING id INTO v_claimed;

  IF v_claimed IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.leave_balances
  SET accrued_days = CASE
        WHEN p_annual_quota IS NULL THEN accrued_days + p_amount
        ELSE LEAST(accrued_days + p_amount, p_annual_quota)
      END,
      updated_at = now()
  WHERE employee_id = p_employee_id
    AND code_id = p_code_id
    AND year = p_year;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'leave balance row missing for accrual (employee %, code %, year %)',
      p_employee_id, p_code_id, p_year
      USING ERRCODE = 'no_data_found';
  END IF;

  RETURN true;
END;
$$;

-- 3. Comp-off approval: lock the credit, check it is pending and not expired, then approve it and
--    credit the balance in the same transaction. The expiry date is in IST, like the rest of the
--    date logic (ADR-0009).
CREATE OR REPLACE FUNCTION public.approve_comp_off_credit(
  p_credit_id uuid,
  p_approver_user_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  c public.comp_off_credits%ROWTYPE;
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  SELECT * INTO c FROM public.comp_off_credits WHERE id = p_credit_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Comp-off credit not found.' USING ERRCODE = 'no_data_found';
  END IF;

  IF c.status <> 'pending' THEN
    RAISE EXCEPTION 'Only a pending comp-off credit can be approved.'
      USING ERRCODE = 'check_violation';
  END IF;

  IF c.expires_on IS NOT NULL AND c.expires_on < v_today THEN
    RAISE EXCEPTION 'This comp-off credit has expired.' USING ERRCODE = 'check_violation';
  END IF;

  UPDATE public.comp_off_credits
  SET status = 'approved', approved_by = p_approver_user_id, approved_at = now()
  WHERE id = c.id;

  UPDATE public.leave_balances
  SET accrued_days = accrued_days + 1, updated_at = now()
  WHERE employee_id = c.employee_id
    AND code_id = c.code_id
    AND year = EXTRACT(YEAR FROM c.date)::integer;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'leave balance row missing for comp-off credit %', c.id
      USING ERRCODE = 'no_data_found';
  END IF;

  RETURN true;
END;
$$;

-- 4. Grants. Revoke from the browser roles first, since Supabase grants execute on new public
--    functions by default. Only service_role may call either function.
REVOKE ALL ON FUNCTION public.accrue_leave_slot(uuid, uuid, integer, integer, numeric, numeric)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accrue_leave_slot(uuid, uuid, integer, integer, numeric, numeric)
  TO service_role;

REVOKE ALL ON FUNCTION public.approve_comp_off_credit(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_comp_off_credit(uuid, uuid)
  TO service_role;
