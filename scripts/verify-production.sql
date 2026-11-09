-- verify-production.sql
--
-- Read-only health check of a deployed Supabase database, for the SQL editor. It answers what the
-- repository cannot: which migrations actually ran, whether the security fixes are in force, and
-- whether the scheduled jobs are wired up and running. (Audit findings R1, N1-N9; see
-- docs/TECHNICAL-AUDIT-AND-REMEDIATION.md and docs/AUDIT-LEDGER.md.)
--
-- HOW TO USE
--   1. Open the Supabase dashboard > SQL editor > new query, paste this whole file, run it.
--   2. You get one table: id, what is checked, what was expected, what was found, verdict.
--      PASS / FAIL are decisive. INFO rows are facts to read, not a pass or fail.
--   3. Send the full table back (or paste it into docs/AUDIT-LEDGER.md).
--
-- WHAT IT DOES NOT DO
--   It changes no data and no schema. Its only side effect is a helper function created in the
--   session's temporary schema (pg_temp), which disappears when the session ends. It never reads a
--   token, a salary, or any employee's personal data: only counts, names and catalog metadata.
--   A missing table or column shows up as an ERROR row, not as a failed run.

CREATE OR REPLACE FUNCTION pg_temp.probe(_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v text;
BEGIN
  EXECUTE _sql INTO v;
  RETURN v;
EXCEPTION WHEN OTHERS THEN
  RETURN 'ERROR: ' || SQLERRM;
END
$$;

SELECT
  id,
  what,
  expected,
  actual,
  CASE
    WHEN expected IS NULL THEN 'INFO'
    WHEN actual = expected THEN 'PASS'
    ELSE 'FAIL'
  END AS verdict
FROM (
  SELECT id, what, expected, pg_temp.probe(sql) AS actual
  FROM (VALUES

    -- ---------------------------------------------------------------- 1. Did the migrations run?
    ('A01', 'audit_logs table exists (0029)', 'true',
      $q$select (to_regclass('public.audit_logs') is not null)::text$q$),
    ('A02', 'payroll_runs.calculated_at exists (0032)', 'true',
      $q$select (count(*) = 1)::text from information_schema.columns where table_schema='public' and table_name='payroll_runs' and column_name='calculated_at'$q$),
    ('A03', 'payroll_runs.input_hash exists (0035)', 'true',
      $q$select (count(*) = 1)::text from information_schema.columns where table_schema='public' and table_name='payroll_runs' and column_name='input_hash'$q$),
    ('A04', 'leave_accrual_log and app_config exist (0039)', 'true',
      $q$select (to_regclass('public.leave_accrual_log') is not null and to_regclass('public.app_config') is not null)::text$q$),
    ('A05', 'comp_off_credits exists (0040)', 'true',
      $q$select (to_regclass('public.comp_off_credits') is not null)::text$q$),
    ('A06', 'teams.department exists (0043)', 'true',
      $q$select (count(*) = 1)::text from information_schema.columns where table_schema='public' and table_name='teams' and column_name='department'$q$),
    ('A07', 'storage buckets "branding", "employee-documents" and "payslips" exist (0045, 0090, 0102)', 'true',
      $q$select (count(*) = 3)::text from storage.buckets where id in ('branding','employee-documents','payslips')$q$),
    ('A08', 'employees bank and personal columns exist (0047, 0048)', 'true',
      $q$select (count(*) = 3)::text from information_schema.columns where table_schema='public' and table_name='employees' and column_name in ('bank_account_number','dob','tax_regime')$q$),
    ('A09', 'employee_salary_history exists (0048)', 'true',
      $q$select (to_regclass('public.employee_salary_history') is not null)::text$q$),
    ('A10', 'work_patterns and work_session_corrections exist (0049)', 'true',
      $q$select (to_regclass('public.work_patterns') is not null and to_regclass('public.work_session_corrections') is not null)::text$q$),
    ('A11', 'attendance codes SL, AL, UL, ABS exist (0049)', 'true',
      $q$select (count(*) = 4)::text from public.attendance_codes where short_code in ('SL','AL','UL','ABS')$q$),
    ('A12', 'tax tables exist (0050)', 'true',
      $q$select (to_regclass('public.employee_tax_declarations') is not null and to_regclass('public.payroll_ytd_accumulators') is not null)::text$q$),
    ('A13', 'payout and ledger tables are dropped (0078)', 'true',
      $q$select (to_regclass('public.payout_batches') is null and to_regclass('public.gl_journal_lines') is null)::text$q$),
    ('A14', 'payroll run overlap guard exists (0052)', 'true',
      $q$select (count(*) = 1)::text from pg_trigger where tgname='trg_payroll_runs_scope_overlap'$q$),
    ('A15', 'audit_logs is read-only for signed-in users (0053)', 'false',
      $q$select (has_table_privilege('authenticated','public.audit_logs','INSERT') or has_table_privilege('authenticated','public.audit_logs','DELETE'))::text$q$),
    ('A16', 'is_admin() no longer exists; policies use can() (0054, then Phase 3)', 'true',
      $q$select (not exists (select 1 from pg_proc where proname='is_admin' and pronamespace='public'::regnamespace))::text$q$),
    ('A17', 'signed-in users cannot insert or delete employees directly (0055)', 'false',
      $q$select (has_table_privilege('authenticated','public.employees','INSERT') or has_table_privilege('authenticated','public.employees','DELETE'))::text$q$),
    ('A18', 'signed-in users cannot update join_date directly (0055)', 'false',
      $q$select has_column_privilege('authenticated','public.employees','join_date','UPDATE')::text$q$),
    ('A19', 'anonymous users cannot run trigger_scheduled_route (0056)', 'false',
      $q$select has_function_privilege('anon','public.trigger_scheduled_route(text,text)','EXECUTE')::text$q$),
    ('A20', 'offboarding and approval jobs are scheduled in pg_cron (0057)', '2',
      $q$select count(*)::text from cron.job where jobname in ('offboarding-advance-daily','approval-timeouts-daily')$q$),
    ('A22', 'scheduled-call failures are recorded (0059)', 'true',
      $q$select (to_regprocedure('public.record_scheduled_route_failure(text,text)') is not null)::text$q$),
    ('A31', 'data retention policies are seeded and the weekly report job is scheduled (0092)', 'true',
      $q$select ((select count(*) from public.retention_policies) >= 11 and (select count(*) from cron.job where jobname = 'retention-weekly') = 1)::text$q$),
    ('A32', 'payslips bucket is private, PDF-only, 10 MB cap, as set by 0102 (0102 uses ON CONFLICT DO NOTHING, so this is the drift control)', 'true',
      $q$select (count(*) = 1)::text from storage.buckets where id = 'payslips' and public = false and file_size_limit = 10485760 and allowed_mime_types = array['application/pdf']::text[]$q$),
    ('A23', 'drizzle migration tracking: newest entry, if the platform keeps one', NULL,
      $q$select max(created_at)::text from drizzle.__drizzle_migrations$q$),
    ('A24', 'supabase migration tracking: newest version, if the platform keeps one', NULL,
      $q$select max(version)::text from supabase_migrations.schema_migrations$q$),

    -- ------------------------------------------------------------------ 2. Is access locked down?
    ('B01', 'employee columns readable by signed-in users that must not be', 'none',
      $q$select coalesce(string_agg(a.attname, ',' order by a.attname), 'none')
         from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace
         where n.nspname='public' and c.relname='employees' and a.attnum>0 and not a.attisdropped
           and a.attname in ('base_salary','pan','uan','esi_number','monthly_tds','bank_name','bank_account_number','bank_ifsc','bank_account_holder_name','dob','gender','emergency_contact_name','emergency_contact_phone','current_address','permanent_address','tax_regime')
           and has_column_privilege('authenticated','public.employees',a.attname,'SELECT')$q$),
    ('B02', 'public tables without row-level security', 'none',
      $q$select coalesce(string_agg(c.relname, ',' order by c.relname), 'none') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and not c.relrowsecurity$q$),
    ('B03', 'row policies that apply to anonymous users or PUBLIC', 'none',
      $q$select coalesce(string_agg(tablename||'.'||policyname, ', '), 'none') from pg_policies where schemaname='public' and roles && array['anon','public']::name[]$q$),
    ('B04', 'public functions anonymous users can execute (extension-owned functions excluded)', 'signup_open',
      $q$select coalesce(string_agg(distinct p.proname, ',' order by p.proname), 'none') from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind='f' and has_function_privilege('anon', p.oid, 'EXECUTE') and not exists (select 1 from pg_depend d where d.classid='pg_proc'::regclass and d.objid=p.oid and d.deptype='e')$q$),
    ('B05', 'tables where signed-in or anonymous users can truncate', 'none',
      $q$select coalesce(string_agg(c.relname||':'||r.rolname, ', '), 'none') from pg_class c join pg_namespace n on n.oid=c.relnamespace cross join (values ('anon'),('authenticated')) r(rolname) where n.nspname='public' and c.relkind='r' and has_table_privilege(r.rolname, c.oid, 'TRUNCATE')$q$),
    ('B06', 'hr_admin accounts (must be at least 1: with none, the next sign-up becomes HR admin)', NULL,
      $q$select count(*)::text from public.user_roles where role='hr_admin'$q$),

    -- --------------------------------------------------------- 3. Are the scheduled jobs running?
    ('C01', 'pg_cron and pg_net extensions installed', 'pg_cron,pg_net',
      $q$select coalesce(string_agg(extname, ',' order by extname), 'none') from pg_extension where extname in ('pg_cron','pg_net')$q$),
    ('C02', 'app_base_url is set (jobs stay inert without it; set it only AFTER 0056 is applied)', NULL,
      $q$select coalesce((select value from public.app_config where key='app_base_url'), 'NOT SET')$q$),
    ('C03', 'scheduled jobs in pg_cron', NULL,
      $q$select coalesce(string_agg(jobname||' ['||schedule||']'||case when active then '' else ' INACTIVE' end, '; ' order by jobname), 'none') from cron.job$q$),
    ('C04', 'jobs that have a cron_secrets token (names only)', 'alumni_expiry,approval_timeouts,document_expiry,leave_accrual,leave_rollover,offboarding_advance,probation_review,retention,work_sessions',
      $q$select coalesce(string_agg(name, ',' order by name), 'none') from public.cron_secrets$q$),
    ('C05', 'work_sessions: last recorded run', NULL,
      $q$select coalesce((select status||' at '||started_at::text||coalesce(' - '||error_message,'') from public.cron_job_runs where job_name='work_sessions' order by started_at desc limit 1), 'never run')$q$),
    ('C06', 'approval_timeouts: last recorded run', NULL,
      $q$select coalesce((select status||' at '||started_at::text||coalesce(' - '||error_message,'') from public.cron_job_runs where job_name='approval_timeouts' order by started_at desc limit 1), 'never run')$q$),
    ('C07', 'offboarding_advance: last recorded run', NULL,
      $q$select coalesce((select status||' at '||started_at::text||coalesce(' - '||error_message,'') from public.cron_job_runs where job_name='offboarding_advance' order by started_at desc limit 1), 'never run')$q$),
    ('C08', 'leave_accrual: last recorded run', NULL,
      $q$select coalesce((select status||' at '||started_at::text||coalesce(' - '||error_message,'') from public.cron_job_runs where job_name='leave_accrual' order by started_at desc limit 1), 'never run')$q$),
    ('C09', 'leave_rollover: last recorded run', NULL,
      $q$select coalesce((select status||' at '||started_at::text||coalesce(' - '||error_message,'') from public.cron_job_runs where job_name='leave_rollover' order by started_at desc limit 1), 'never run')$q$),
    ('C10', 'scheduled-job runs recorded in the last 24 hours', NULL,
      $q$select count(*)::text from public.cron_job_runs where started_at > now() - interval '24 hours'$q$),

    -- ----------------------------------------------------------------------- 4. Is the data sound?
    ('D01', 'attendance codes with a payroll treatment payroll does not understand', 'none',
      $q$select coalesce(string_agg(short_code||'='||payroll_treatment, ', '), 'none') from public.attendance_codes where payroll_treatment not in ('paid_working','paid_non_working','unpaid_loss_of_pay','leave_deduction')$q$),
    ('D02', 'payslips with zero net pay (legacy 2026-09-17 finding A4)', NULL,
      $q$select count(*)::text from public.payslips where coalesce(net_pay,0) = 0$q$),
    ('D04', 'audit log rows recorded', NULL,
      $q$select count(*)::text from public.audit_logs$q$),
    ('D05', 'employees in notice period whose last working day has passed (offboarding job backlog)', NULL,
      $q$select count(*)::text from public.employees where offboarding_status='notice_period' and last_working_day <= current_date$q$)

  ) AS c(id, what, expected, sql)
) r
ORDER BY id;
