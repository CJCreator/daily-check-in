-- 0078: Remove the payout and general-ledger modules (decision D10 in the internal HRMS spec).
--
-- Nothing in the app called these tables or their functions: no server function or screen used
-- them. They were created by 0051 and hardened by 0058 (dual control, draft-first restore rules,
-- and the trigger functions below). Children are dropped before parents. The triggers and the
-- constraint go with their tables, and the functions are dropped after them, so nothing depends
-- on them by then. Policies and grants on these tables are removed with the tables.
--
-- The TDS engine (employee_tax_declarations, payroll_ytd_accumulators) is not touched here.

DROP TABLE IF EXISTS public.payout_transactions;
DROP TABLE IF EXISTS public.payout_batches;
DROP TABLE IF EXISTS public.gl_journal_lines;
DROP TABLE IF EXISTS public.gl_journal_entries;

DROP FUNCTION IF EXISTS public.guard_payout_transaction();
DROP FUNCTION IF EXISTS public.prevent_disbursed_batch_mutation();
DROP FUNCTION IF EXISTS public.prevent_disbursed_transaction_mutation();
DROP FUNCTION IF EXISTS public.guard_journal_entry();
DROP FUNCTION IF EXISTS public.guard_journal_line();
