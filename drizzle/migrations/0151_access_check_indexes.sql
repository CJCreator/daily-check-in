-- Indexes for the manager and team columns that the leave visibility and access checks filter on
-- (see 0069_leave_requests_visibility_on_can.sql). Plain CREATE INDEX: the migration runner wraps
-- each file in a transaction, so CONCURRENTLY is not allowed here.

CREATE INDEX IF NOT EXISTS employees_reporting_manager_id_idx ON public.employees (reporting_manager_id);
CREATE INDEX IF NOT EXISTS employees_skip_level_manager_id_idx ON public.employees (skip_level_manager_id);
CREATE INDEX IF NOT EXISTS employees_team_id_idx ON public.employees (team_id);
