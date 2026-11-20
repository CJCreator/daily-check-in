COMMENT ON TABLE public.payout_transactions IS 'DEPRECATED: unused payout module, scheduled for removal';
COMMENT ON TABLE public.payout_batches IS 'DEPRECATED: unused payout module, scheduled for removal';
COMMENT ON TABLE public.gl_journal_lines IS 'DEPRECATED: unused accounting journal module, scheduled for removal';
COMMENT ON TABLE public.gl_journal_entries IS 'DEPRECATED: unused accounting journal module, scheduled for removal';

DO $$
DECLARE
  v_dupes integer;
BEGIN
  SELECT count(*) INTO v_dupes
  FROM (
    SELECT employee_id, date
    FROM public.work_sessions
    GROUP BY employee_id, date
    HAVING count(*) > 1
  ) d;

  IF v_dupes > 0 THEN
    RAISE EXCEPTION
      '0079 stopped: % employee/day pair(s) in public.work_sessions have more than one session. Merge or delete the extra rows by hand, then re-run the migration.',
      v_dupes;
  END IF;
END $$;

ALTER TABLE public.work_sessions
  DROP CONSTRAINT IF EXISTS work_sessions_employee_date_punch_unique;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    WHERE c.conrelid = 'public.work_sessions'::regclass
      AND c.contype = 'u'
      AND (
        SELECT array_agg(a.attname::text ORDER BY a.attname::text)
        FROM unnest(c.conkey) AS k(attnum)
        JOIN pg_attribute a
          ON a.attrelid = c.conrelid AND a.attnum = k.attnum
      ) = ARRAY['date', 'employee_id']
  ) THEN
    ALTER TABLE public.work_sessions
      ADD CONSTRAINT work_sessions_employee_date_key UNIQUE (employee_id, date);
  END IF;
END $$;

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

ALTER TABLE public.comp_off_credits
  ALTER COLUMN status SET DEFAULT 'pending';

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

REVOKE ALL ON FUNCTION public.accrue_leave_slot(uuid, uuid, integer, integer, numeric, numeric)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accrue_leave_slot(uuid, uuid, integer, integer, numeric, numeric)
  TO service_role;

REVOKE ALL ON FUNCTION public.approve_comp_off_credit(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_comp_off_credit(uuid, uuid)
  TO service_role;

ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS alumni_access_until timestamptz;

ALTER TABLE public.employees
  DROP CONSTRAINT IF EXISTS employees_offboarding_status_check;

ALTER TABLE public.employees
  ADD CONSTRAINT employees_offboarding_status_check
  CHECK (offboarding_status IN (
    'active',
    'notice_period',
    'clearance_pending',
    'settlement_drafted',
    'alumni',
    'settled_and_archived'
  ));

CREATE INDEX IF NOT EXISTS employees_alumni_access_until_idx
  ON public.employees (alumni_access_until)
  WHERE offboarding_status = 'alumni';

CREATE OR REPLACE FUNCTION public.alumni_access_active(_employee_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN e.offboarding_status = 'alumni' THEN
      e.alumni_access_until IS NOT NULL AND now() <= e.alumni_access_until
    WHEN e.offboarding_status IS DISTINCT FROM 'settled_and_archived' THEN true
    WHEN COALESCE(e.last_working_day, e.exit_date) IS NULL THEN false
    ELSE now() <= (
      COALESCE(e.last_working_day, e.exit_date)::timestamptz
      + (COALESCE(fs.alumni_portal_days, 90) || ' days')::interval
    )
  END
  FROM public.employees e
  LEFT JOIN public.fnf_settings fs ON fs.id = 1
  WHERE e.id = _employee_id;
$$;

INSERT INTO public.cron_secrets (name) VALUES ('alumni_expiry') ON CONFLICT (name) DO NOTHING;