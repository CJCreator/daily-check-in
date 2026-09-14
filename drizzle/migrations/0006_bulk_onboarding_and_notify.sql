-- employee profile + hierarchy fields
ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS phone_number text,
  ADD COLUMN IF NOT EXISTS employee_code text,
  ADD COLUMN IF NOT EXISTS reporting_manager_id uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS skip_level_manager_id uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS hr_contact_id uuid REFERENCES public.employees(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS employees_employee_code_key
  ON public.employees (lower(employee_code)) WHERE employee_code IS NOT NULL;

GRANT SELECT (phone_number, employee_code, reporting_manager_id, skip_level_manager_id, hr_contact_id),
      INSERT (phone_number, employee_code, reporting_manager_id, skip_level_manager_id, hr_contact_id),
      UPDATE (phone_number, employee_code, reporting_manager_id, skip_level_manager_id, hr_contact_id)
  ON public.employees TO authenticated;

-- bulk upload batches
CREATE TABLE IF NOT EXISTS public.bulk_upload_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  uploaded_by uuid NOT NULL,
  kind text NOT NULL DEFAULT 'employees',
  filename text NOT NULL,
  status text NOT NULL DEFAULT 'validated' CHECK (status IN ('validated','partially_committed','committed')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.bulk_upload_rows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL REFERENCES public.bulk_upload_batches(id) ON DELETE CASCADE,
  row_number integer NOT NULL,
  raw_data jsonb NOT NULL,
  validation_status text NOT NULL CHECK (validation_status IN ('valid','invalid')),
  validation_errors text,
  committed_employee_id uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS bulk_upload_rows_batch_idx ON public.bulk_upload_rows (batch_id, row_number);

GRANT SELECT ON public.bulk_upload_batches TO authenticated;
GRANT ALL ON public.bulk_upload_batches TO service_role;
GRANT SELECT ON public.bulk_upload_rows TO authenticated;
GRANT ALL ON public.bulk_upload_rows TO service_role;

ALTER TABLE public.bulk_upload_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bulk_upload_rows ENABLE ROW LEVEL SECURITY;

CREATE POLICY "batches readable by hr or uploader"
  ON public.bulk_upload_batches FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'hr_admin') OR uploaded_by = auth.uid());

CREATE POLICY "batch rows readable by hr or uploader"
  ON public.bulk_upload_rows FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.bulk_upload_batches b
    WHERE b.id = batch_id
      AND (public.has_role(auth.uid(), 'hr_admin') OR b.uploaded_by = auth.uid())
  ));

-- notification email log
CREATE TABLE IF NOT EXISTS public.notification_emails_sent (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  template text NOT NULL,
  subject text NOT NULL,
  status text NOT NULL DEFAULT 'sent',
  error text,
  sent_by uuid NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS notification_emails_sent_employee_idx
  ON public.notification_emails_sent (employee_id, sent_at DESC);

GRANT SELECT ON public.notification_emails_sent TO authenticated;
GRANT ALL ON public.notification_emails_sent TO service_role;

ALTER TABLE public.notification_emails_sent ENABLE ROW LEVEL SECURITY;

CREATE POLICY "email log readable by hr or recipient"
  ON public.notification_emails_sent FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'hr_admin')
    OR EXISTS (SELECT 1 FROM public.employees e WHERE e.id = employee_id AND e.user_id = auth.uid())
  );
