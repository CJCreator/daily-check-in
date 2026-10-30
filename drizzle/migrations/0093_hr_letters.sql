-- 0093: HR letters (WP 6.4).
--
-- letter_templates   one row per letter type (offer, appointment, experience, relieving) with the
--                    text HR edits; {{placeholders}} are checked by the application before a save.
-- letter_counters    last number issued per letter type and year. Only next_letter_number() moves
--                    it, as one atomic upsert, so two simultaneous issues can never get the same
--                    number (OFF/2026/0007).
-- issued_letters     one row per letter issued: who, which template, the number, the (non-salary)
--                    variables used, and the PDF filed under the employee's documents.
--
-- Reads: HR (letters.issue, org scope) sees templates and every issued letter; an employee sees only
-- their own issued letters. Nobody writes through the browser roles; the server functions use the
-- service role after requireOrgPermission('letters.issue').
-- Rule held in SQL: an experience or relieving letter needs an employee who has started leaving
-- (offboarding_status other than 'active').

-- ------------------------------------------------------------------ templates
CREATE TABLE IF NOT EXISTS public.letter_templates (
  key text PRIMARY KEY,
  label text NOT NULL,
  body text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT letter_templates_key CHECK (key IN ('offer', 'appointment', 'experience', 'relieving')),
  CONSTRAINT letter_templates_label_not_blank CHECK (length(btrim(label)) > 0),
  CONSTRAINT letter_templates_body_not_blank CHECK (length(btrim(body)) > 0)
);

INSERT INTO public.letter_templates (key, label, body) VALUES
('offer', 'Offer letter',
'Dear {{employee_name}},

We are pleased to offer you the position of {{designation}} at {{company_name}}.

Your date of joining will be {{join_date}}. The terms of your employment, including compensation, will be set out in your appointment letter. This offer is subject to the verification of the documents and references you have provided.

Please confirm your acceptance by signing and returning a copy of this letter. We look forward to welcoming you to the team.

Yours sincerely,
{{signatory_name}}
{{signatory_designation}}
{{company_name}}'),
('appointment', 'Appointment letter',
'Dear {{employee_name}},

With reference to your acceptance of our offer, we are pleased to appoint you as {{designation}} at {{company_name}} with effect from {{join_date}}.

You will abide by the policies and code of conduct of the company as updated from time to time. Your employee code is {{employee_code}}. Either party may end the employment by giving notice as set out in the company policy.

We wish you a long and successful association with us.

Yours sincerely,
{{signatory_name}}
{{signatory_designation}}
{{company_name}}'),
('experience', 'Experience certificate',
'TO WHOM IT MAY CONCERN

This is to certify that {{employee_name}} (employee code {{employee_code}}) worked with {{company_name}} as {{designation}} from {{join_date}} to {{last_working_day}}.

During this period we found the conduct and performance of {{employee_name}} to be satisfactory. We wish them every success in the future.

{{signatory_name}}
{{signatory_designation}}
{{company_name}}'),
('relieving', 'Relieving letter',
'Dear {{employee_name}},

This is with reference to your resignation dated {{resignation_date}}. We confirm that you stand relieved from the services of {{company_name}} from the close of working hours on {{last_working_day}}, in the position of {{designation}}.

We thank you for your contribution and wish you well in your future endeavours.

Yours sincerely,
{{signatory_name}}
{{signatory_designation}}
{{company_name}}')
ON CONFLICT (key) DO NOTHING;

-- ------------------------------------------------------------------ numbering
CREATE TABLE IF NOT EXISTS public.letter_counters (
  letter_type text NOT NULL,
  year integer NOT NULL,
  last_number integer NOT NULL DEFAULT 0,
  PRIMARY KEY (letter_type, year),
  CONSTRAINT letter_counters_type CHECK (letter_type IN ('offer', 'appointment', 'experience', 'relieving')),
  CONSTRAINT letter_counters_number CHECK (last_number >= 0)
);

-- One atomic upsert: the row lock serialises concurrent callers, each gets a distinct number.
CREATE OR REPLACE FUNCTION public.next_letter_number(_letter_type text, _year integer)
RETURNS integer
LANGUAGE sql
SET search_path = public
AS $$
  INSERT INTO public.letter_counters AS c (letter_type, year, last_number)
  VALUES (_letter_type, _year, 1)
  ON CONFLICT (letter_type, year)
  DO UPDATE SET last_number = c.last_number + 1
  RETURNING c.last_number;
$$;

REVOKE EXECUTE ON FUNCTION public.next_letter_number(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.next_letter_number(text, integer) TO service_role;

-- ------------------------------------------------------------------ issued letters
CREATE TABLE IF NOT EXISTS public.issued_letters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  template_key text NOT NULL REFERENCES public.letter_templates(key) ON DELETE RESTRICT,
  letter_number text NOT NULL,
  -- The values filled into the template. Salary values are never kept here (salary_included says
  -- whether the letter carries them); the PDF is the record of what was printed.
  variables jsonb NOT NULL DEFAULT '{}'::jsonb,
  salary_included boolean NOT NULL DEFAULT false,
  document_id uuid REFERENCES public.employee_documents(id) ON DELETE SET NULL,
  issued_by uuid,
  issued_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT issued_letters_number_format CHECK (letter_number ~ '^[A-Z]{3}/[0-9]{4}/[0-9]{4,}$')
);
CREATE UNIQUE INDEX IF NOT EXISTS issued_letters_number_unique ON public.issued_letters (letter_number);
CREATE INDEX IF NOT EXISTS issued_letters_employee_idx
  ON public.issued_letters (employee_id, issued_at DESC);

-- An experience or relieving letter only makes sense once the employee has started leaving.
CREATE OR REPLACE FUNCTION public.guard_issued_letter()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_status text;
BEGIN
  IF NEW.template_key IN ('experience', 'relieving') THEN
    SELECT e.offboarding_status INTO v_status FROM public.employees e WHERE e.id = NEW.employee_id;
    IF v_status IS NULL OR v_status = 'active' THEN
      RAISE EXCEPTION 'An experience or relieving letter can only be issued once the employee is in offboarding or has left.'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_issued_letter ON public.issued_letters;
CREATE TRIGGER guard_issued_letter
  BEFORE INSERT ON public.issued_letters
  FOR EACH ROW EXECUTE FUNCTION public.guard_issued_letter();

REVOKE EXECUTE ON FUNCTION public.guard_issued_letter() FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------------ RLS and grants
ALTER TABLE public.letter_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.letter_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.issued_letters ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.letter_templates FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.letter_counters FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.issued_letters FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.letter_templates TO authenticated;
GRANT SELECT ON public.issued_letters TO authenticated;
GRANT ALL ON public.letter_templates TO service_role;
GRANT ALL ON public.letter_counters TO service_role;
GRANT ALL ON public.issued_letters TO service_role;

DROP POLICY IF EXISTS "letter templates readable by letter issuers" ON public.letter_templates;
CREATE POLICY "letter templates readable by letter issuers" ON public.letter_templates
  FOR SELECT TO authenticated
  USING (public.has_org_permission('letters.issue'));

DROP POLICY IF EXISTS "issued letters readable by letter issuers" ON public.issued_letters;
CREATE POLICY "issued letters readable by letter issuers" ON public.issued_letters
  FOR SELECT TO authenticated
  USING (public.has_org_permission('letters.issue'));

DROP POLICY IF EXISTS "issued letters readable by their employee" ON public.issued_letters;
CREATE POLICY "issued letters readable by their employee" ON public.issued_letters
  FOR SELECT TO authenticated
  USING (
    employee_id = public.current_employee_id()
    AND public.alumni_access_active(employee_id)
  );
