-- 0058_payout_and_ledger_integrity.sql
--
-- Audit finding N9: integrity of the money-out and ledger tables added by 0051. The migration
-- declared dual control and double entry as CHECK constraints, but each had a gap the server (which
-- writes as the service role) could fall into or be steered through:
--
--   * dual control was only checked when an approver was present, so a batch could be approved or
--     disbursed with none;
--   * nothing stopped one payslip being paid in two batches, a payout of another amount, to another
--     person, or for a run that is still a draft;
--   * a journal entry's header totals were self-declared; its lines did not have to add up to them;
--   * a posted ledger entry, and a disbursed payout batch, could be rewritten or deleted.
--
-- These are enforced in the database because that is the last line of defence: application code
-- that gets a step wrong, or a direct write, must not be able to move or misstate money.

-- 1. Approval requires an approver. (NOT VALID applies it to new writes; VALIDATE checks any
--    existing rows and, if one violates it, leaves the constraint enforcing new writes only.)
ALTER TABLE public.payout_batches DROP CONSTRAINT IF EXISTS chk_payout_approval_required;
ALTER TABLE public.payout_batches
  ADD CONSTRAINT chk_payout_approval_required
  CHECK (status NOT IN ('approved', 'disbursed') OR approved_by IS NOT NULL) NOT VALID;
DO $$
BEGIN
  ALTER TABLE public.payout_batches VALIDATE CONSTRAINT chk_payout_approval_required;
EXCEPTION
  WHEN check_violation THEN
    RAISE NOTICE 'chk_payout_approval_required: existing payout batches violate it; enforced for new writes only';
END $$;

-- 2. A payout line must match the payslip it pays.
CREATE OR REPLACE FUNCTION public.guard_payout_transaction()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_employee uuid;
  v_net numeric;
  v_run_status text;
BEGIN
  SELECT s.employee_id, s.net_pay, r.status
    INTO v_employee, v_net, v_run_status
  FROM public.payslips s
  JOIN public.payroll_runs r ON r.id = s.payroll_run_id
  WHERE s.id = NEW.payslip_id;

  IF v_run_status NOT IN ('finalized', 'published') THEN
    RAISE EXCEPTION 'Cannot pay a payslip until its payroll run is finalized or published.'
      USING ERRCODE = '23514';
  END IF;
  IF NEW.employee_id IS DISTINCT FROM v_employee THEN
    RAISE EXCEPTION 'This payout belongs to a different employee than the payslip it pays.'
      USING ERRCODE = '23514';
  END IF;
  IF NEW.amount IS DISTINCT FROM v_net THEN
    RAISE EXCEPTION 'Payout amount % does not match the payslip net pay %.', NEW.amount, v_net
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status IN ('pending', 'processed', 'held') AND EXISTS (
    SELECT 1
    FROM public.payout_transactions t
    JOIN public.payout_batches b ON b.id = t.payout_batch_id
    WHERE t.payslip_id = NEW.payslip_id
      AND t.id <> NEW.id
      AND t.status IN ('pending', 'processed', 'held')
      AND b.status NOT IN ('rejected', 'cancelled')
  ) THEN
    RAISE EXCEPTION 'This payslip already has an active payout.' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_payout_transactions_guard ON public.payout_transactions;
CREATE TRIGGER trg_payout_transactions_guard
  BEFORE INSERT OR UPDATE OF payslip_id, employee_id, amount, status ON public.payout_transactions
  FOR EACH ROW EXECUTE FUNCTION public.guard_payout_transaction();

-- 3. A disbursed batch is final. Only the outcome of each transfer (status, failure reason, UTR)
--    may still be recorded against it.
CREATE OR REPLACE FUNCTION public.prevent_disbursed_batch_mutation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'disbursed' THEN
      RAISE EXCEPTION 'A disbursed payout batch cannot be deleted.' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status = 'disbursed'
     AND (to_jsonb(NEW) - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'updated_at') THEN
    RAISE EXCEPTION 'A disbursed payout batch cannot be changed.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_payout_batches_final ON public.payout_batches;
CREATE TRIGGER trg_payout_batches_final
  BEFORE UPDATE OR DELETE ON public.payout_batches
  FOR EACH ROW EXECUTE FUNCTION public.prevent_disbursed_batch_mutation();

CREATE OR REPLACE FUNCTION public.prevent_disbursed_transaction_mutation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_batch_status text;
  v_batch uuid := COALESCE(NEW.payout_batch_id, OLD.payout_batch_id);
BEGIN
  SELECT status INTO v_batch_status FROM public.payout_batches WHERE id = v_batch;
  -- The batch row is already gone when this fires from a cascade; nothing left to protect.
  IF v_batch_status IS DISTINCT FROM 'disbursed' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_OP = 'INSERT' THEN
    RAISE EXCEPTION 'Transfers cannot be added to a disbursed payout batch.' USING ERRCODE = '23514';
  ELSIF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Transfers of a disbursed payout batch cannot be deleted.' USING ERRCODE = '23514';
  END IF;
  IF (to_jsonb(NEW) - 'status' - 'failure_reason' - 'utr_reference')
     IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'failure_reason' - 'utr_reference') THEN
    RAISE EXCEPTION 'Transfers of a disbursed payout batch cannot be redirected or re-priced.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_payout_transactions_final ON public.payout_transactions;
CREATE TRIGGER trg_payout_transactions_final
  BEFORE INSERT OR UPDATE OR DELETE ON public.payout_transactions
  FOR EACH ROW EXECUTE FUNCTION public.prevent_disbursed_transaction_mutation();

-- 4. The ledger. An entry is built up in separate requests (header, then lines), so it is checked at
--    the moment it is posted: its lines must add up to its header, debits equal to credits. Once
--    posted it is immutable, together with its lines.
CREATE OR REPLACE FUNCTION public.guard_journal_entry()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_debit numeric;
  v_credit numeric;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.is_posted THEN
      RAISE EXCEPTION 'Journal entries are created unposted and posted once their lines are added.'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.is_posted THEN
    RAISE EXCEPTION 'A posted journal entry cannot be changed or deleted.' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  IF NEW.is_posted THEN
    SELECT COALESCE(SUM(amount) FILTER (WHERE line_type = 'debit'), 0),
           COALESCE(SUM(amount) FILTER (WHERE line_type = 'credit'), 0)
      INTO v_debit, v_credit
    FROM public.gl_journal_lines WHERE journal_entry_id = NEW.id;
    IF NOT (v_debit = v_credit AND v_debit = NEW.total_debit AND v_credit = NEW.total_credit) THEN
      RAISE EXCEPTION 'Journal entry % does not balance: header debit % / credit %, lines debit % / credit %.',
        NEW.entry_number, NEW.total_debit, NEW.total_credit, v_debit, v_credit
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_gl_journal_entries_guard ON public.gl_journal_entries;
CREATE TRIGGER trg_gl_journal_entries_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.gl_journal_entries
  FOR EACH ROW EXECUTE FUNCTION public.guard_journal_entry();

CREATE OR REPLACE FUNCTION public.guard_journal_line()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_posted boolean;
  v_entry uuid := COALESCE(NEW.journal_entry_id, OLD.journal_entry_id);
BEGIN
  -- When the entry itself is being deleted (cascade) it is already gone; nothing left to protect.
  SELECT is_posted INTO v_posted FROM public.gl_journal_entries WHERE id = v_entry;
  IF v_posted THEN
    RAISE EXCEPTION 'Lines of a posted journal entry cannot be changed.' USING ERRCODE = '23514';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_gl_journal_lines_guard ON public.gl_journal_lines;
CREATE TRIGGER trg_gl_journal_lines_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.gl_journal_lines
  FOR EACH ROW EXECUTE FUNCTION public.guard_journal_line();

-- The trigger functions above are called only by the database.
REVOKE EXECUTE ON FUNCTION public.guard_payout_transaction() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.prevent_disbursed_batch_mutation() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.prevent_disbursed_transaction_mutation() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.guard_journal_entry() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.guard_journal_line() FROM PUBLIC, anon, authenticated;
