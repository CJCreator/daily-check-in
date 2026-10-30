-- prod-like-blockers.sql
--
-- Adds, on top of scripts/fixtures/prod-like-seed.sql, the data that must make scripts/prod-preflight.sql
-- report BLOCK and WARN rows and that must stop scripts/prod-catch-up-0060-0098.sql before it changes
-- anything. Local use only. Run it inside a transaction you roll back (see the runbook, "Evidence"):
--
--   (echo BEGIN; cat scripts/fixtures/prod-like-blockers.sql; cat scripts/prod-catch-up-0060-0098.sql) | psql -v ON_ERROR_STOP=1
--
-- BLOCK  0079  two sessions for one employee on one day (the unique key is dropped first, as it would
--              have to be for such rows to exist)
-- BLOCK  0095  the same all-location holiday date twice (the old unique key is dropped first)
-- WARN   0078  rows in payout_batches, payout_transactions, gl_journal_entries, gl_journal_lines
-- WARN   0065  a leave request with a status outside the allowed list

SET LOCAL session_replication_role = replica;

ALTER TABLE public.work_sessions DROP CONSTRAINT IF EXISTS work_sessions_employee_id_date_key;
INSERT INTO public.work_sessions (employee_id, date, check_in_at, check_out_at, worked_minutes, punch_sequence)
VALUES ('10000000-0000-4000-8000-000000000004', '2026-08-03', '2026-08-03 19:00+05:30', '2026-08-03 21:00+05:30', 120, 2);

ALTER TABLE public.company_holidays DROP CONSTRAINT IF EXISTS company_holidays_date_key;
INSERT INTO public.company_holidays (date, name, is_optional, year)
VALUES ('2026-08-15', 'Independence Day (entered twice)', false, 2026);

INSERT INTO public.payout_batches (id, payroll_run_id, batch_reference, payment_method, total_amount, total_employees, checksum, status, initiated_by)
VALUES ('70000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000001', 'BATCH-2026-08', 'neft', 230560, 4, 'abc123', 'draft',
        '10000000-0000-4000-8000-000000000001');
INSERT INTO public.payout_transactions (payout_batch_id, payslip_id, employee_id, account_holder_name, account_number, ifsc_code, bank_name, amount, narration)
SELECT '70000000-0000-4000-8000-000000000001', p.id, p.employee_id, p.employee_name, '000111222333', 'HDFC0000001', 'Test Bank', p.net_pay, 'Salary 2026-08'
FROM public.payslips p;
INSERT INTO public.gl_journal_entries (id, payroll_run_id, entry_number, entry_date, description, total_debit, total_credit)
VALUES ('80000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000001', 'JE-2026-08', '2026-08-31', 'Salary August 2026', 230560, 230560);
INSERT INTO public.gl_journal_lines (journal_entry_id, account_code, account_name, line_type, amount)
VALUES ('80000000-0000-4000-8000-000000000001', '5000', 'Salaries', 'debit', 230560),
       ('80000000-0000-4000-8000-000000000001', '2100', 'Salary payable', 'credit', 230560);

UPDATE public.leave_requests SET status = 'on_hold' WHERE id = '40000000-0000-4000-8000-000000000001';

SET LOCAL session_replication_role = origin;
