-- 0120: Bank Detail Change (CONTEXT.md). A change to an employee's salary bank account needs salary
-- permission and takes effect only after a second authorised person approves it.
--
-- bank_detail_changes  one row per requested change. saveEmployee (service role) inserts it as
--                      'pending' instead of writing the bank columns on public.employees. A second
--                      person holding salary.edit approves it (the new values are then copied onto the
--                      employee) or rejects it. The person who asked can never approve.
--
-- Reads and writes go only through server functions using the service role. Browser roles hold no
-- privileges and RLS is enabled with no policies, so a signed-in browser sees nothing.
--
-- Guards that hold for the service role too:
--   * at most one pending change per employee (partial unique index);
--   * an approved change was decided by someone other than the requester (CHECK);
--   * the requested values and the requester never change, and a rejected change is final (trigger).
--
-- Before this runs, saveEmployee saves every other field and leaves the stored bank details as they
-- are, telling the user that bank changes are unavailable until the database update is applied.
--
-- Rollback:
--   DROP TABLE IF EXISTS public.bank_detail_changes;
--   DROP FUNCTION IF EXISTS public.guard_bank_detail_change();

CREATE TABLE IF NOT EXISTS public.bank_detail_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  bank_name text,
  bank_account_number text,
  bank_ifsc text,
  bank_account_holder_name text,
  status text NOT NULL DEFAULT 'pending',
  -- auth.users ids of the people involved.
  requested_by uuid NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid,
  decided_at timestamptz,
  decision_note text,
  CONSTRAINT bank_detail_changes_status CHECK (status IN ('pending', 'approved', 'rejected')),
  CONSTRAINT bank_detail_changes_decision_fields CHECK (
    (status = 'pending' AND decided_by IS NULL AND decided_at IS NULL)
    OR (status <> 'pending' AND decided_by IS NOT NULL AND decided_at IS NOT NULL)
  ),
  CONSTRAINT bank_detail_changes_second_approver CHECK (
    status <> 'approved' OR decided_by <> requested_by
  ),
  CONSTRAINT bank_detail_changes_note_length CHECK (
    decision_note IS NULL OR length(decision_note) <= 500
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS bank_detail_changes_one_pending
  ON public.bank_detail_changes (employee_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS bank_detail_changes_employee_idx
  ON public.bank_detail_changes (employee_id, requested_at DESC);

CREATE OR REPLACE FUNCTION public.guard_bank_detail_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  -- A rejected change is final. An approved change may only go back to pending, which the server
  -- does when copying the new details onto the employee (or writing its audit row) fails, so the
  -- approval is undone rather than left approved but unapplied.
  IF OLD.status = 'rejected'
    OR (OLD.status = 'approved' AND NEW.status <> 'pending') THEN
    RAISE EXCEPTION 'A decided bank detail change cannot be changed.';
  END IF;
  IF NEW.employee_id IS DISTINCT FROM OLD.employee_id
    OR NEW.bank_name IS DISTINCT FROM OLD.bank_name
    OR NEW.bank_account_number IS DISTINCT FROM OLD.bank_account_number
    OR NEW.bank_ifsc IS DISTINCT FROM OLD.bank_ifsc
    OR NEW.bank_account_holder_name IS DISTINCT FROM OLD.bank_account_holder_name
    OR NEW.requested_by IS DISTINCT FROM OLD.requested_by
    OR NEW.requested_at IS DISTINCT FROM OLD.requested_at THEN
    RAISE EXCEPTION 'The details of a bank detail change cannot be edited.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS bank_detail_changes_guard ON public.bank_detail_changes;
CREATE TRIGGER bank_detail_changes_guard
  BEFORE UPDATE ON public.bank_detail_changes
  FOR EACH ROW EXECUTE FUNCTION public.guard_bank_detail_change();

ALTER TABLE public.bank_detail_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.bank_detail_changes FROM anon, authenticated;
GRANT ALL ON public.bank_detail_changes TO service_role;
