-- 0121: Payment Batch (CONTEXT.md). The recorded hand-off of one payroll run's net pay to the bank.
--
-- ADR 0029 describes payout_batches / payout_transactions, but 0078 dropped those tables (and the
-- ledger). This adds a minimal replacement that records each bank sheet download:
--
-- payment_batches  one row per successful bank sheet download for a payroll run: who, when, how many
--                  employees, the total amount, and whether the batch is still active or was cancelled
--                  (with who, when and why).
--
-- Guards that hold for the service role too:
--   * at most one active batch per run (partial unique index), so two downloads at the same moment
--     cannot both succeed; the second insert fails and the server refuses the file;
--   * a cancelled batch carries a reason, who cancelled it and when (CHECK);
--   * a cancelled batch is final, and the recorded run, creator, counts and amount never change
--     (trigger);
--   * a payroll run that has a batch cannot be deleted (ON DELETE RESTRICT).
--
-- Reads and writes go only through server functions using the service role. Browser roles hold no
-- privileges and RLS is enabled with no policies, so a signed-in browser sees nothing.
--
-- Before this runs, the server refuses the bank sheet download and says the database update has to
-- be applied first (no file is handed over without a batch record).
--
-- Rollback:
--   DROP TABLE IF EXISTS public.payment_batches;
--   DROP FUNCTION IF EXISTS public.guard_payment_batch();

CREATE TABLE IF NOT EXISTS public.payment_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payroll_run_id uuid NOT NULL REFERENCES public.payroll_runs(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'active',
  employee_count integer NOT NULL,
  total_amount numeric(14, 2) NOT NULL,
  -- auth.users ids of the people involved.
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_by uuid,
  cancelled_at timestamptz,
  cancel_reason text,
  CONSTRAINT payment_batches_status CHECK (status IN ('active', 'cancelled')),
  CONSTRAINT payment_batches_counts CHECK (employee_count > 0 AND total_amount > 0),
  CONSTRAINT payment_batches_cancel_fields CHECK (
    (status = 'active' AND cancelled_by IS NULL AND cancelled_at IS NULL AND cancel_reason IS NULL)
    OR (
      status = 'cancelled'
      AND cancelled_by IS NOT NULL
      AND cancelled_at IS NOT NULL
      AND cancel_reason IS NOT NULL
      AND length(btrim(cancel_reason)) > 0
    )
  ),
  CONSTRAINT payment_batches_reason_length CHECK (
    cancel_reason IS NULL OR length(cancel_reason) <= 500
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS payment_batches_one_active_per_run
  ON public.payment_batches (payroll_run_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS payment_batches_run_idx
  ON public.payment_batches (payroll_run_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.guard_payment_batch()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF OLD.status = 'cancelled' THEN
    RAISE EXCEPTION 'A cancelled payment batch cannot be changed.';
  END IF;
  IF NEW.payroll_run_id IS DISTINCT FROM OLD.payroll_run_id
    OR NEW.employee_count IS DISTINCT FROM OLD.employee_count
    OR NEW.total_amount IS DISTINCT FROM OLD.total_amount
    OR NEW.created_by IS DISTINCT FROM OLD.created_by
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'The details of a payment batch cannot be edited.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS payment_batches_guard ON public.payment_batches;
CREATE TRIGGER payment_batches_guard
  BEFORE UPDATE ON public.payment_batches
  FOR EACH ROW EXECUTE FUNCTION public.guard_payment_batch();

ALTER TABLE public.payment_batches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payment_batches FROM anon, authenticated;
GRANT ALL ON public.payment_batches TO service_role;
