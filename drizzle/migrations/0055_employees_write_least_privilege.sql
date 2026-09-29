-- 0055_employees_write_least_privilege.sql
--
-- Audit finding N5. Every employee write in the application goes through a server function that
-- uses the service-role client after checking the caller's role, validating input, enforcing the
-- offboarding and payroll-period rules and writing an audit entry. The only write the browser
-- makes directly is a per-employee shift start/end time from the work-hours dashboard.
--
-- Despite that, `authenticated` held INSERT, DELETE and UPDATE on a dozen employee columns (0038).
-- The row policies let a team manager through for anyone on the teams they manage, so a manager
-- could call the data API directly and change a report's join_date (payroll pro-ration),
-- notice_period_days, resignation_date, reporting_manager_id or skip_level_manager_id (approval
-- routing), delete the employee, or add employees, with none of the server-side checks and no audit.
--
-- Column privileges are removed with the table privileges, then only the shift columns are granted.
REVOKE INSERT, UPDATE, DELETE ON public.employees FROM authenticated;
GRANT UPDATE (shift_start_time, shift_end_time) ON public.employees TO authenticated;
