-- Restrict access to the private payslips bucket.
-- Paths are {employee_id}/{payroll_run_id}.pdf

CREATE POLICY "payslips readable by hr admin"
ON storage.objects FOR SELECT
TO authenticated
USING (bucket_id = 'payslips' AND public.has_role(auth.uid(), 'hr_admin'));

CREATE POLICY "payslips readable by owner when published"
ON storage.objects FOR SELECT
TO authenticated
USING (
  bucket_id = 'payslips'
  AND EXISTS (
    SELECT 1
    FROM public.payslips p
    JOIN public.payroll_runs r ON r.id = p.payroll_run_id
    JOIN public.employees e ON e.id = p.employee_id
    WHERE e.user_id = auth.uid()
      AND r.status = 'published'
      AND storage.objects.name = p.employee_id::text || '/' || p.payroll_run_id::text || '.pdf'
  )
);

CREATE POLICY "payslips writable by hr admin"
ON storage.objects FOR INSERT
TO authenticated
WITH CHECK (bucket_id = 'payslips' AND public.has_role(auth.uid(), 'hr_admin'));

CREATE POLICY "payslips updatable by hr admin"
ON storage.objects FOR UPDATE
TO authenticated
USING (bucket_id = 'payslips' AND public.has_role(auth.uid(), 'hr_admin'))
WITH CHECK (bucket_id = 'payslips' AND public.has_role(auth.uid(), 'hr_admin'));

CREATE POLICY "payslips deletable by hr admin"
ON storage.objects FOR DELETE
TO authenticated
USING (bucket_id = 'payslips' AND public.has_role(auth.uid(), 'hr_admin'));
