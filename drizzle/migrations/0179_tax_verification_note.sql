-- 0179: keep HR's note from the tax proof check.
--
-- What: employee_tax_declarations.verification_note.
-- Why: HR typed a reason when refusing a proof and it was thrown away.
-- Access: the existing row policy already limits reads to the employee and company-wide
--   salary.view (HR), and the browser role cannot write the table (0089).
-- Undo: ALTER TABLE public.employee_tax_declarations DROP COLUMN IF EXISTS verification_note;

ALTER TABLE public.employee_tax_declarations
  ADD COLUMN IF NOT EXISTS verification_note text;

NOTIFY pgrst, 'reload schema';
