-- -----------------------------------------------------------------------------
-- 0113. Browser reads on non-sensitive columns added after the column-scoped grants
--       (issue inventory UIS-01, UIS-02 and UIS-21; REQ-029).
--
-- `authenticated` reads public.company_profile (0033) and public.employees (0029, 0094, 0095)
-- column by column. Columns added by later migrations were never granted, so any read that
-- names them fails with "permission denied for table ...":
--
--   company_profile.logo_pdf_url (0045), optional_holiday_quota (0041)
--     companyProfileQuery (src/lib/data.ts) selects logo_pdf_url, so every signed-in screen lost
--     its brand name, logo, payslip title and display aliases (UIS-01).
--   employees.classification, deleted_at, is_archived (0048), alumni_access_until (0081)
--     getHrReportsFn selects classification and filters on deleted_at with the caller's JWT, so
--     HR Reports never loads (UIS-02). getPilotReconciliationFn selects deleted_at and is_archived;
--     payslipDownloadUrl selects alumni_access_until.
--
-- These describe the organisation's records, not the person's private data, and row-level
-- security still decides which rows a caller sees. Only SELECT is granted; write privileges are
-- unchanged (0098 left `authenticated` with none on public.employees).
--
-- Deliberately NOT granted. They stay readable only through the service-role server functions:
--   employees: base_salary, pay_frequency, bank_name, bank_account_number, bank_ifsc,
--     bank_account_holder_name, pan, uan, esi_number, monthly_tds, tax_regime,
--     tax_regime_declared_at, dob, gender, current_address, permanent_address,
--     emergency_contact_name, emergency_contact_phone
--   company_profile: cin, gstin, pan, tan
--
-- tests/integration/real-db-browser-column-grants.test.ts asserts both lists, and checks every
-- column that browser code or a caller-JWT server function reads from these two tables.
--
-- Rollback (restores the 0098 state; the reads listed above fail again):
--   REVOKE SELECT (logo_pdf_url, optional_holiday_quota) ON public.company_profile FROM authenticated;
--   REVOKE SELECT (classification, deleted_at, is_archived, alumni_access_until)
--     ON public.employees FROM authenticated;
-- -----------------------------------------------------------------------------

GRANT SELECT (logo_pdf_url, optional_holiday_quota)
  ON public.company_profile TO authenticated;

GRANT SELECT (classification, deleted_at, is_archived, alumni_access_until)
  ON public.employees TO authenticated;
