-- 0179: keep HR's note from the tax proof check, and a metro city tick waiting for HR.
--
-- What: employee_tax_declarations.verification_note and metro_city_claimed.
-- Why: HR typed a reason when refusing a proof and it was thrown away. A metro tick changed
--   after HR's check must not change pay, so it waits here (empty: no change waiting).
-- Access: the existing row policy already limits reads to the employee and company-wide
--   salary.view (HR), and the browser role cannot write the table (0089).
-- Undo: ALTER TABLE public.employee_tax_declarations
--   DROP COLUMN IF EXISTS verification_note, DROP COLUMN IF EXISTS metro_city_claimed;

ALTER TABLE public.employee_tax_declarations
  ADD COLUMN IF NOT EXISTS verification_note text,
  ADD COLUMN IF NOT EXISTS metro_city_claimed boolean;

NOTIFY pgrst, 'reload schema';
