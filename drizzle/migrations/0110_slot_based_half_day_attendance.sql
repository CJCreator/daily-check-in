-- 0107: Slot-based half-day attendance (Ticket 02)
-- Adds slot column to attendance_entries and leave_requests
-- Replaces (employee_id, date) constraint with (employee_id, date, slot)

ALTER TABLE public.attendance_entries
  ADD COLUMN IF NOT EXISTS slot text NOT NULL DEFAULT 'full_day'
  CHECK (slot IN ('full_day', 'first_half', 'second_half'));

ALTER TABLE public.leave_requests
  ADD COLUMN IF NOT EXISTS slot text NOT NULL DEFAULT 'full_day'
  CHECK (slot IN ('full_day', 'first_half', 'second_half'));

-- Drop old single-day unique constraint on attendance_entries
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'attendance_entries_employee_id_date_key'
  ) THEN
    ALTER TABLE public.attendance_entries DROP CONSTRAINT attendance_entries_employee_id_date_key;
  END IF;
END $$;

-- Add composite unique constraint on (employee_id, date, slot)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'attendance_entries_employee_id_date_slot_key'
  ) THEN
    ALTER TABLE public.attendance_entries
      ADD CONSTRAINT attendance_entries_employee_id_date_slot_key UNIQUE (employee_id, date, slot);
  END IF;
END $$;
