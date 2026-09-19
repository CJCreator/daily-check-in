-- Attendance Code Usage Index
-- The attendance codes admin screen counts entries per code; without this index
-- each count scans the whole attendance_entries table.

CREATE INDEX IF NOT EXISTS idx_attendance_entries_code_id
  ON public.attendance_entries (code_id);
