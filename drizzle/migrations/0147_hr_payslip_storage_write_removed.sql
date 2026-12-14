-- 0147: HR users can no longer write, change or delete payslip PDFs directly in storage.
--
-- 0010 added three storage policies on the payslips bucket that let any HR admin upload,
-- overwrite and delete payslip files from the browser. Payslip PDFs are written only by the
-- server (payroll publish, which uses the service-role client), so these policies are not needed.
--
-- Rollback: re-create the three policies exactly as written in 0010_payslip_storage_policies.sql.

DROP POLICY IF EXISTS "payslips writable by hr admin" ON storage.objects;
DROP POLICY IF EXISTS "payslips updatable by hr admin" ON storage.objects;
DROP POLICY IF EXISTS "payslips deletable by hr admin" ON storage.objects;
