-- Composite Attendance Index
-- Optimize single-employee date range lookups on attendance_entries

CREATE INDEX IF NOT EXISTS idx_attendance_entries_emp_date
  ON public.attendance_entries (employee_id, date);
