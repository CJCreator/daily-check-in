-- Migration 0032: Add calculated_at timestamp to payroll_runs to guard against stale finalize
ALTER TABLE payroll_runs
  ADD COLUMN IF NOT EXISTS calculated_at TIMESTAMPTZ DEFAULT NULL;
