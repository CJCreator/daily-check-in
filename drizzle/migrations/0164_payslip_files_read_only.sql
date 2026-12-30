-- 0164: nobody can write payslip files from the browser.
--
-- What: drops the three HR write rules on the private payslips bucket (0010). Reading is
-- unchanged. Publishing and clean-up run on the server with the service role.
--
-- Why: publishing is the only writer of payslip files.
--
-- Undo: re-run the three write policies of 0010.

DROP POLICY IF EXISTS "payslips writable by hr admin" ON storage.objects;
DROP POLICY IF EXISTS "payslips updatable by hr admin" ON storage.objects;
DROP POLICY IF EXISTS "payslips deletable by hr admin" ON storage.objects;
