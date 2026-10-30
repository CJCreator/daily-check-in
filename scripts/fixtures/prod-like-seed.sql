-- prod-like-seed.sql
--
-- A small, realistic data set for a database that is at migration 0059 (migrations 0000-0038 and 0052,
-- plus scripts/prod-catch-up-0039-0059.sql). It is what the production catch-up kit is tested against
-- (docs/runbooks/production-catch-up-0060-0098.md, "Evidence"). Local use only: never run it against a
-- hosted database. Test data only; every email ends in .test.
--
--   people     1 hr_admin, 1 manager, 1 team lead, 4 employees, 1 employee who left (F&F settled)
--   teams      Engineering (lead: Tara), Operations (lead: Omar), both managed by Meera
--   time       work sessions, attendance entries for August 2026, leave requests and balances
--   calendar   four company holidays
--   payroll    one finalized payroll run (August 2026) with 4 payslips
--   leaving    one settled full and final settlement
--   approvals  a leave chain whose final stage carries a timeout (0077 clears it)
--
-- Usage (psql as a superuser, e.g. supabase_admin on the Supabase image):
--   psql -v ON_ERROR_STOP=1 -f scripts/fixtures/prod-like-seed.sql

BEGIN;

-- The auth.users trigger makes the first sign-up an hr_admin and creates employees; the seed creates
-- those rows itself, so skip user triggers for the auth.users insert only.
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-4000-8000-000000000001', 'hema.hr@acme.test'),
  ('00000000-0000-4000-8000-000000000002', 'meera.manager@acme.test'),
  ('00000000-0000-4000-8000-000000000003', 'tara.lead@acme.test'),
  ('00000000-0000-4000-8000-000000000004', 'ravi@acme.test'),
  ('00000000-0000-4000-8000-000000000005', 'asha@acme.test'),
  ('00000000-0000-4000-8000-000000000006', 'kiran@acme.test'),
  ('00000000-0000-4000-8000-000000000007', 'omar.lead@acme.test'),
  ('00000000-0000-4000-8000-000000000008', 'nikhil@acme.test');
SET LOCAL session_replication_role = origin;

-- ------------------------------------------------------------------ people and teams
INSERT INTO public.employees (id, user_id, name, email, join_date, active, status, employee_code, base_salary, phone_number)
VALUES
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 'Hema Rao',     'hema.hr@acme.test',       '2022-04-01', true,  'active', 'E001', 90000, '9000000001'),
  ('10000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000002', 'Meera Iyer',   'meera.manager@acme.test', '2022-06-01', true,  'active', 'E002', 120000, '9000000002'),
  ('10000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000003', 'Tara Nair',    'tara.lead@acme.test',     '2023-01-16', true,  'active', 'E003', 95000, '9000000003'),
  ('10000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-000000000004', 'Ravi Kumar',   'ravi@acme.test',          '2023-07-03', true,  'active', 'E004', 60000, '9000000004'),
  ('10000000-0000-4000-8000-000000000005', '00000000-0000-4000-8000-000000000005', 'Asha Menon',   'asha@acme.test',          '2024-02-12', true,  'active', 'E005', 55000, '9000000005'),
  ('10000000-0000-4000-8000-000000000006', '00000000-0000-4000-8000-000000000006', 'Kiran Shah',   'kiran@acme.test',         '2024-09-02', true,  'active', 'E006', 52000, '9000000006'),
  ('10000000-0000-4000-8000-000000000007', '00000000-0000-4000-8000-000000000007', 'Omar Sheikh',  'omar.lead@acme.test',     '2023-03-01', true,  'active', 'E007', 85000, '9000000007'),
  ('10000000-0000-4000-8000-000000000008', '00000000-0000-4000-8000-000000000008', 'Nikhil Das',   'nikhil@acme.test',        '2023-05-08', false, 'active', 'E008', 58000, '9000000008');

INSERT INTO public.teams (id, name, lead_employee_id, department) VALUES
  ('20000000-0000-4000-8000-000000000001', 'Engineering', '10000000-0000-4000-8000-000000000003', 'Technology'),
  ('20000000-0000-4000-8000-000000000002', 'Operations',  '10000000-0000-4000-8000-000000000007', 'Operations');

UPDATE public.employees SET team_id = '20000000-0000-4000-8000-000000000001'
  WHERE id IN ('10000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000005');
UPDATE public.employees SET team_id = '20000000-0000-4000-8000-000000000002'
  WHERE id IN ('10000000-0000-4000-8000-000000000006', '10000000-0000-4000-8000-000000000007', '10000000-0000-4000-8000-000000000008');
UPDATE public.employees SET reporting_manager_id = '10000000-0000-4000-8000-000000000003'
  WHERE id IN ('10000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000005');
UPDATE public.employees SET reporting_manager_id = '10000000-0000-4000-8000-000000000007'
  WHERE id IN ('10000000-0000-4000-8000-000000000006', '10000000-0000-4000-8000-000000000008');
UPDATE public.employees SET reporting_manager_id = '10000000-0000-4000-8000-000000000002'
  WHERE id IN ('10000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000007');

INSERT INTO public.manager_teams (manager_employee_id, team_id) VALUES
  ('10000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001'),
  ('10000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000002');

INSERT INTO public.user_roles (user_id, role) VALUES
  ('00000000-0000-4000-8000-000000000001', 'hr_admin'),
  ('00000000-0000-4000-8000-000000000002', 'manager'),
  ('00000000-0000-4000-8000-000000000003', 'team_lead'),
  ('00000000-0000-4000-8000-000000000007', 'team_lead'),
  ('00000000-0000-4000-8000-000000000004', 'employee'),
  ('00000000-0000-4000-8000-000000000005', 'employee'),
  ('00000000-0000-4000-8000-000000000006', 'employee')
ON CONFLICT DO NOTHING;

-- ------------------------------------------------------------------ calendar
INSERT INTO public.company_holidays (date, name, is_optional, year) VALUES
  ('2026-08-15', 'Independence Day', false, 2026),
  ('2026-10-02', 'Gandhi Jayanti',   false, 2026),
  ('2026-11-08', 'Diwali',           false, 2026),
  ('2026-12-25', 'Christmas',        true,  2026);

-- ------------------------------------------------------------------ approvals
INSERT INTO public.approval_chains (id, code_id, team_id)
SELECT '30000000-0000-4000-8000-000000000001', c.id, NULL FROM public.attendance_codes c WHERE c.short_code = 'CL';
INSERT INTO public.approval_chain_stages (chain_id, stage_order, approver_role, timeout_days) VALUES
  ('30000000-0000-4000-8000-000000000001', 1, 'team_lead', 2),
  ('30000000-0000-4000-8000-000000000001', 2, 'hr_admin', 3);

-- ------------------------------------------------------------------ leave balances and requests
INSERT INTO public.leave_balances (employee_id, code_id, year, accrued_days, used_days, carried_forward_days)
SELECT e.id, c.id, 2026, 7.5, 1.0, 2.0
FROM public.employees e CROSS JOIN public.attendance_codes c
WHERE c.short_code = 'CL' AND e.id <> '10000000-0000-4000-8000-000000000008'
ON CONFLICT DO NOTHING;

INSERT INTO public.leave_requests (id, employee_id, code_id, date, note, chain_id, current_stage, status, visible_status)
SELECT v.id::uuid, v.emp::uuid, c.id, v.d::date, v.note, '30000000-0000-4000-8000-000000000001', v.stage, v.status, v.status
FROM (VALUES
  ('40000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000004', '2026-09-14', 'Family function',  1, 'pending'),
  ('40000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000005', '2026-08-20', 'Medical visit',    2, 'approved'),
  ('40000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000006', '2026-08-24', 'Personal work',    1, 'rejected')
) AS v(id, emp, d, note, stage, status)
CROSS JOIN public.attendance_codes c WHERE c.short_code = 'CL';

-- ------------------------------------------------------------------ attendance
-- Weekdays 3 to 7 August 2026 for four employees (present), and the approved leave day.
INSERT INTO public.attendance_entries (employee_id, date, code_id, approval_state, created_by)
SELECT e.id, d::date, c.id, 'applied', '10000000-0000-4000-8000-000000000001'
FROM public.employees e
CROSS JOIN generate_series('2026-08-03'::date, '2026-08-07'::date, interval '1 day') AS d
CROSS JOIN public.attendance_codes c
WHERE c.short_code = 'P'
  AND e.id IN ('10000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000005',
               '10000000-0000-4000-8000-000000000006', '10000000-0000-4000-8000-000000000003');
INSERT INTO public.attendance_entries (employee_id, date, code_id, approval_state, leave_request_id, created_by)
SELECT '10000000-0000-4000-8000-000000000005', '2026-08-20', c.id, 'applied', '40000000-0000-4000-8000-000000000002',
       '10000000-0000-4000-8000-000000000001'
FROM public.attendance_codes c WHERE c.short_code = 'CL';

INSERT INTO public.work_sessions (employee_id, date, check_in_at, check_out_at, worked_minutes, break_minutes)
SELECT e.id, d::date, d + time '09:30', d + time '18:15', 525 - 45, 45
FROM public.employees e
CROSS JOIN generate_series('2026-08-03'::date, '2026-08-05'::date, interval '1 day') AS d
WHERE e.id IN ('10000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000005',
               '10000000-0000-4000-8000-000000000006');

-- ------------------------------------------------------------------ payroll: one finalized run
INSERT INTO public.payroll_runs (id, period_start, period_end, team_id, status, created_by, calculated_at)
VALUES ('50000000-0000-4000-8000-000000000001', '2026-08-01', '2026-08-31', NULL, 'draft',
        '10000000-0000-4000-8000-000000000001', '2026-09-01 10:00+05:30');

INSERT INTO public.payslips (payroll_run_id, employee_id, employee_name, period_start, period_end, present_days, payable_days,
                             base_salary, gross_pay, deductions, net_pay, total_deductions, basic_wage)
SELECT '50000000-0000-4000-8000-000000000001', e.id, e.name, '2026-08-01', '2026-08-31', 22, 31,
       e.base_salary, e.base_salary, round(e.base_salary * 0.12), e.base_salary - round(e.base_salary * 0.12),
       round(e.base_salary * 0.12), round(e.base_salary * 0.5)
FROM public.employees e
WHERE e.id IN ('10000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000004',
               '10000000-0000-4000-8000-000000000005', '10000000-0000-4000-8000-000000000006');

UPDATE public.payroll_runs SET status = 'finalized', finalized_at = '2026-09-02 12:00+05:30'
 WHERE id = '50000000-0000-4000-8000-000000000001';

-- ------------------------------------------------------------------ an employee who left: settled F&F
UPDATE public.employees
   SET exit_date = '2026-07-31', resignation_date = '2026-06-30', last_working_day = '2026-07-31',
       offboarding_status = 'settled_and_archived', notice_period_days = 30
 WHERE id = '10000000-0000-4000-8000-000000000008';

INSERT INTO public.fnf_settlements (id, employee_id, status, resignation_date, last_working_day, exit_reason,
                                    gross_settlement, net_settlement, approved_by, settled_at)
VALUES ('60000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000008', 'settled',
        '2026-06-30', '2026-07-31', 'Resigned', 61000, 58500, '10000000-0000-4000-8000-000000000001', '2026-08-10 15:00+05:30');

COMMIT;
