-- -----------------------------------------------------------------------------
-- 0051. Pay Distribution, Direct Deposit & General Ledger Double-Entry Engine
-- -----------------------------------------------------------------------------

-- 1. Payout Batches (NEFT / RTGS / NACH with Four-Eyes Dual Approval)
CREATE TABLE IF NOT EXISTS public.payout_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payroll_run_id UUID NOT NULL REFERENCES public.payroll_runs(id) ON DELETE CASCADE,
  batch_reference TEXT NOT NULL UNIQUE,
  payment_method TEXT NOT NULL DEFAULT 'neft' CHECK (payment_method IN ('neft', 'rtgs', 'nach', 'manual')),
  total_amount NUMERIC NOT NULL CHECK (total_amount >= 0),
  total_employees INTEGER NOT NULL CHECK (total_employees >= 0),
  checksum TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_approval', 'approved', 'disbursed', 'rejected', 'cancelled')),
  initiated_by UUID NOT NULL REFERENCES public.employees(id),
  approved_by UUID REFERENCES public.employees(id),
  disbursed_at TIMESTAMPTZ DEFAULT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_four_eyes_approval CHECK (approved_by IS NULL OR initiated_by <> approved_by)
);

CREATE INDEX IF NOT EXISTS idx_payout_batches_payroll_run
  ON public.payout_batches (payroll_run_id);

CREATE INDEX IF NOT EXISTS idx_payout_batches_status
  ON public.payout_batches (status);

ALTER TABLE public.payout_batches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "payout batches viewable by finance and admin" ON public.payout_batches;
CREATE POLICY "payout batches viewable by finance and admin" ON public.payout_batches
  FOR SELECT TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "payout batches manageable by finance and admin" ON public.payout_batches;
CREATE POLICY "payout batches manageable by finance and admin" ON public.payout_batches
  FOR ALL TO authenticated
  USING (public.is_admin());

GRANT ALL ON public.payout_batches TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.payout_batches TO authenticated;

-- 2. Payout Transactions (Per-Employee Bank Transfer Line Items)
CREATE TABLE IF NOT EXISTS public.payout_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payout_batch_id UUID NOT NULL REFERENCES public.payout_batches(id) ON DELETE CASCADE,
  payslip_id UUID NOT NULL REFERENCES public.payslips(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES public.employees(id),
  account_holder_name TEXT NOT NULL,
  account_number TEXT NOT NULL,
  ifsc_code TEXT NOT NULL CHECK (ifsc_code ~ '^[A-Z]{4}0[A-Z0-9]{6}$'),
  bank_name TEXT NOT NULL,
  amount NUMERIC NOT NULL CHECK (amount > 0),
  narration TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processed', 'failed', 'held')),
  failure_reason TEXT DEFAULT NULL,
  utr_reference TEXT DEFAULT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_payout_transactions_batch
  ON public.payout_transactions (payout_batch_id);

CREATE INDEX IF NOT EXISTS idx_payout_transactions_employee
  ON public.payout_transactions (employee_id);

ALTER TABLE public.payout_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "payout transactions readable by admin or employee" ON public.payout_transactions;
CREATE POLICY "payout transactions readable by admin or employee" ON public.payout_transactions
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR employee_id = public.current_employee_id()
  );

GRANT ALL ON public.payout_transactions TO service_role;
GRANT SELECT ON public.payout_transactions TO authenticated;

-- 3. General Ledger Journal Entries (Double-Entry Balanced Invariant)
CREATE TABLE IF NOT EXISTS public.gl_journal_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payroll_run_id UUID REFERENCES public.payroll_runs(id) ON DELETE CASCADE,
  entry_number TEXT NOT NULL UNIQUE,
  entry_date DATE NOT NULL,
  description TEXT NOT NULL,
  total_debit NUMERIC NOT NULL CHECK (total_debit >= 0),
  total_credit NUMERIC NOT NULL CHECK (total_credit >= 0),
  is_posted BOOLEAN NOT NULL DEFAULT false,
  posted_at TIMESTAMPTZ DEFAULT NULL,
  posted_by UUID REFERENCES public.employees(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_double_entry_balance CHECK (total_debit = total_credit)
);

CREATE INDEX IF NOT EXISTS idx_gl_journal_entries_payroll_run
  ON public.gl_journal_entries (payroll_run_id);

ALTER TABLE public.gl_journal_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "gl journal entries readable by admin" ON public.gl_journal_entries;
CREATE POLICY "gl journal entries readable by admin" ON public.gl_journal_entries
  FOR SELECT TO authenticated
  USING (public.is_admin());

GRANT ALL ON public.gl_journal_entries TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.gl_journal_entries TO authenticated;

-- 4. General Ledger Journal Lines
CREATE TABLE IF NOT EXISTS public.gl_journal_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  journal_entry_id UUID NOT NULL REFERENCES public.gl_journal_entries(id) ON DELETE CASCADE,
  account_code TEXT NOT NULL,
  account_name TEXT NOT NULL,
  line_type TEXT NOT NULL CHECK (line_type IN ('debit', 'credit')),
  amount NUMERIC NOT NULL CHECK (amount > 0),
  cost_center TEXT DEFAULT NULL,
  description TEXT DEFAULT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_gl_journal_lines_journal
  ON public.gl_journal_lines (journal_entry_id);

CREATE INDEX IF NOT EXISTS idx_gl_journal_lines_account
  ON public.gl_journal_lines (account_code);

ALTER TABLE public.gl_journal_lines ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "gl journal lines readable by admin" ON public.gl_journal_lines;
CREATE POLICY "gl journal lines readable by admin" ON public.gl_journal_lines
  FOR SELECT TO authenticated
  USING (public.is_admin());

GRANT ALL ON public.gl_journal_lines TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.gl_journal_lines TO authenticated;
