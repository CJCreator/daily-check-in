-- =============================================================================
-- COMPLETE DEMO SEED SCRIPT: REALISTIC INDIAN COMPANY ONBOARDING FLOW
-- Generated automatically by scripts/seed-company.ts
-- =============================================================================
BEGIN;

-- 1. Company Profile (Singleton id = 1)
INSERT INTO public.company_profile (
  id, legal_name, brand_name, cin, gstin, pan,
  address_line1, address_line2, city, state, pincode,
  signatory_name, signatory_designation, payslip_title, other_deductions_label,
  payslip_disclaimer, show_late_arrivals, show_comp_off, display_aliases
) VALUES (
  1, 'Kiro Technologies India Private Limited', 'Kiro', 'U72200KA2024PTC189234', '29AABCK1234A1Z6', 'AABCK1234A',
  'Tower B, 7th Floor, RMZ Infinity, Old Madras Road', 'Bennigana Halli', 'Bengaluru', 'Karnataka', '560016',
  'Kavita Rao', 'Director - People & Culture', 'CONFIDENTIAL SALARY STATEMENT', 'Voluntary / Welfare Deductions',
  'This is a computer-generated salary slip and requires no signature. Form 16 will reflect consolidated tax withholdings under the Income Tax Act, 1961.', true, true, '{"team_lead":"Team Lead","manager":"Engineering Manager","hr_admin":"People Operations"}'::jsonb
) ON CONFLICT (id) DO UPDATE SET
  legal_name = EXCLUDED.legal_name,
  brand_name = EXCLUDED.brand_name,
  cin = EXCLUDED.cin,
  gstin = EXCLUDED.gstin,
  pan = EXCLUDED.pan,
  address_line1 = EXCLUDED.address_line1,
  address_line2 = EXCLUDED.address_line2,
  city = EXCLUDED.city,
  state = EXCLUDED.state,
  pincode = EXCLUDED.pincode,
  signatory_name = EXCLUDED.signatory_name,
  signatory_designation = EXCLUDED.signatory_designation,
  payslip_title = EXCLUDED.payslip_title,
  other_deductions_label = EXCLUDED.other_deductions_label,
  payslip_disclaimer = EXCLUDED.payslip_disclaimer,
  display_aliases = EXCLUDED.display_aliases;

-- 2. Attendance Codes
INSERT INTO public.attendance_codes (id, short_code, label, color, requires_approval, archived, sort_order, payroll_treatment)
VALUES ('40000000-0000-4000-8000-000000000001', 'P', 'Present (Office)', '#16a34a', false, false, 1, 'paid_working')
ON CONFLICT (id) DO UPDATE SET short_code = EXCLUDED.short_code, label = EXCLUDED.label, color = EXCLUDED.color, requires_approval = EXCLUDED.requires_approval, payroll_treatment = EXCLUDED.payroll_treatment;
INSERT INTO public.attendance_codes (id, short_code, label, color, requires_approval, archived, sort_order, payroll_treatment)
VALUES ('40000000-0000-4000-8000-000000000002', 'WO', 'Week Off', '#94a3b8', false, false, 2, 'paid_non_working')
ON CONFLICT (id) DO UPDATE SET short_code = EXCLUDED.short_code, label = EXCLUDED.label, color = EXCLUDED.color, requires_approval = EXCLUDED.requires_approval, payroll_treatment = EXCLUDED.payroll_treatment;
INSERT INTO public.attendance_codes (id, short_code, label, color, requires_approval, archived, sort_order, payroll_treatment)
VALUES ('40000000-0000-4000-8000-000000000003', 'PH', 'Paid Holiday', '#0ea5e9', false, false, 3, 'paid_non_working')
ON CONFLICT (id) DO UPDATE SET short_code = EXCLUDED.short_code, label = EXCLUDED.label, color = EXCLUDED.color, requires_approval = EXCLUDED.requires_approval, payroll_treatment = EXCLUDED.payroll_treatment;
INSERT INTO public.attendance_codes (id, short_code, label, color, requires_approval, archived, sort_order, payroll_treatment)
VALUES ('40000000-0000-4000-8000-000000000004', 'CL', 'Casual Leave', '#f59e0b', true, false, 4, 'leave_deduction')
ON CONFLICT (id) DO UPDATE SET short_code = EXCLUDED.short_code, label = EXCLUDED.label, color = EXCLUDED.color, requires_approval = EXCLUDED.requires_approval, payroll_treatment = EXCLUDED.payroll_treatment;
INSERT INTO public.attendance_codes (id, short_code, label, color, requires_approval, archived, sort_order, payroll_treatment)
VALUES ('40000000-0000-4000-8000-000000000005', 'WFH', 'Work From Home', '#6366f1', false, false, 5, 'paid_working')
ON CONFLICT (id) DO UPDATE SET short_code = EXCLUDED.short_code, label = EXCLUDED.label, color = EXCLUDED.color, requires_approval = EXCLUDED.requires_approval, payroll_treatment = EXCLUDED.payroll_treatment;
INSERT INTO public.attendance_codes (id, short_code, label, color, requires_approval, archived, sort_order, payroll_treatment)
VALUES ('40000000-0000-4000-8000-000000000006', 'LA', 'Late Arrival', '#ef4444', false, false, 6, 'paid_working')
ON CONFLICT (id) DO UPDATE SET short_code = EXCLUDED.short_code, label = EXCLUDED.label, color = EXCLUDED.color, requires_approval = EXCLUDED.requires_approval, payroll_treatment = EXCLUDED.payroll_treatment;
INSERT INTO public.attendance_codes (id, short_code, label, color, requires_approval, archived, sort_order, payroll_treatment)
VALUES ('40000000-0000-4000-8000-000000000007', 'HCL', 'Half-day Comp Leave', '#d946ef', true, false, 7, 'leave_deduction')
ON CONFLICT (id) DO UPDATE SET short_code = EXCLUDED.short_code, label = EXCLUDED.label, color = EXCLUDED.color, requires_approval = EXCLUDED.requires_approval, payroll_treatment = EXCLUDED.payroll_treatment;
INSERT INTO public.attendance_codes (id, short_code, label, color, requires_approval, archived, sort_order, payroll_treatment)
VALUES ('40000000-0000-4000-8000-000000000008', 'CCL', 'Casual Comp Leave', '#a855f7', true, false, 8, 'leave_deduction')
ON CONFLICT (id) DO UPDATE SET short_code = EXCLUDED.short_code, label = EXCLUDED.label, color = EXCLUDED.color, requires_approval = EXCLUDED.requires_approval, payroll_treatment = EXCLUDED.payroll_treatment;
INSERT INTO public.attendance_codes (id, short_code, label, color, requires_approval, archived, sort_order, payroll_treatment)
VALUES ('40000000-0000-4000-8000-000000000009', 'OD', 'On Duty / Client Visit', '#0d9488', false, false, 9, 'paid_working')
ON CONFLICT (id) DO UPDATE SET short_code = EXCLUDED.short_code, label = EXCLUDED.label, color = EXCLUDED.color, requires_approval = EXCLUDED.requires_approval, payroll_treatment = EXCLUDED.payroll_treatment;
INSERT INTO public.attendance_codes (id, short_code, label, color, requires_approval, archived, sort_order, payroll_treatment)
VALUES ('40000000-0000-4000-8000-000000000010', 'SL', 'Sick Leave', '#ec4899', true, false, 10, 'leave_deduction')
ON CONFLICT (id) DO UPDATE SET short_code = EXCLUDED.short_code, label = EXCLUDED.label, color = EXCLUDED.color, requires_approval = EXCLUDED.requires_approval, payroll_treatment = EXCLUDED.payroll_treatment;
INSERT INTO public.attendance_codes (id, short_code, label, color, requires_approval, archived, sort_order, payroll_treatment)
VALUES ('40000000-0000-4000-8000-000000000011', 'PL', 'Privilege / Annual Leave', '#3b82f6', true, false, 11, 'leave_deduction')
ON CONFLICT (id) DO UPDATE SET short_code = EXCLUDED.short_code, label = EXCLUDED.label, color = EXCLUDED.color, requires_approval = EXCLUDED.requires_approval, payroll_treatment = EXCLUDED.payroll_treatment;

-- 3. Departments / Teams (lead_employee_id deferred)
INSERT INTO public.teams (id, name, lead_employee_id)
VALUES ('10000000-0000-4000-8000-000000000001', 'Frontend Platform', NULL)
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name;
INSERT INTO public.teams (id, name, lead_employee_id)
VALUES ('10000000-0000-4000-8000-000000000002', 'Backend Infrastructure', NULL)
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name;
INSERT INTO public.teams (id, name, lead_employee_id)
VALUES ('10000000-0000-4000-8000-000000000003', 'DevOps & QA', NULL)
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name;
INSERT INTO public.teams (id, name, lead_employee_id)
VALUES ('10000000-0000-4000-8000-000000000004', 'Product & Design', NULL)
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name;

-- 4. Employees & Compensation
INSERT INTO public.employees (
  id, user_id, name, email, employee_code, team_id,
  reporting_manager_id, skip_level_manager_id, hr_contact_id,
  join_date, active, status, base_salary, is_pf_eligible, pf_capped,
  is_esi_eligible, monthly_tds, pan, uan, esi_number, phone_number,
  offboarding_status, resignation_date, last_working_day, exit_date, exit_reason, notice_period_days, first_login_at
) VALUES (
  '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 'Kavita Rao', 'kavita.rao@kirotech.in', 'KRO-001', NULL,
  NULL, NULL, '20000000-0000-4000-8000-000000000001',
  '2023-04-01', true, 'active', 120000, true, true,
  false, 10000, 'AAAPR1234K', '101004561001', NULL, '+91 9845012301',
  'active', NULL, NULL, NULL, NULL, 60, now()
) ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  email = EXCLUDED.email,
  employee_code = EXCLUDED.employee_code,
  team_id = EXCLUDED.team_id,
  reporting_manager_id = EXCLUDED.reporting_manager_id,
  skip_level_manager_id = EXCLUDED.skip_level_manager_id,
  hr_contact_id = EXCLUDED.hr_contact_id,
  base_salary = EXCLUDED.base_salary,
  is_pf_eligible = EXCLUDED.is_pf_eligible,
  pf_capped = EXCLUDED.pf_capped,
  is_esi_eligible = EXCLUDED.is_esi_eligible,
  monthly_tds = EXCLUDED.monthly_tds,
  pan = EXCLUDED.pan,
  uan = EXCLUDED.uan,
  esi_number = EXCLUDED.esi_number,
  phone_number = EXCLUDED.phone_number,
  offboarding_status = EXCLUDED.offboarding_status,
  resignation_date = EXCLUDED.resignation_date,
  last_working_day = EXCLUDED.last_working_day,
  exit_date = EXCLUDED.exit_date,
  exit_reason = EXCLUDED.exit_reason,
  notice_period_days = EXCLUDED.notice_period_days,
  active = EXCLUDED.active,
  status = EXCLUDED.status,
  first_login_at = EXCLUDED.first_login_at;
INSERT INTO public.employees (
  id, user_id, name, email, employee_code, team_id,
  reporting_manager_id, skip_level_manager_id, hr_contact_id,
  join_date, active, status, base_salary, is_pf_eligible, pf_capped,
  is_esi_eligible, monthly_tds, pan, uan, esi_number, phone_number,
  offboarding_status, resignation_date, last_working_day, exit_date, exit_reason, notice_period_days, first_login_at
) VALUES (
  '20000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000002', 'Vikramaditya Singhania', 'vikram.singhania@kirotech.in', 'KRO-002', NULL,
  '20000000-0000-4000-8000-000000000001', NULL, '20000000-0000-4000-8000-000000000001',
  '2023-05-15', true, 'active', 180000, true, true,
  false, 22000, 'BCEPS5678M', '101004561002', NULL, '+91 9845012302',
  'active', NULL, NULL, NULL, NULL, 60, now()
) ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  email = EXCLUDED.email,
  employee_code = EXCLUDED.employee_code,
  team_id = EXCLUDED.team_id,
  reporting_manager_id = EXCLUDED.reporting_manager_id,
  skip_level_manager_id = EXCLUDED.skip_level_manager_id,
  hr_contact_id = EXCLUDED.hr_contact_id,
  base_salary = EXCLUDED.base_salary,
  is_pf_eligible = EXCLUDED.is_pf_eligible,
  pf_capped = EXCLUDED.pf_capped,
  is_esi_eligible = EXCLUDED.is_esi_eligible,
  monthly_tds = EXCLUDED.monthly_tds,
  pan = EXCLUDED.pan,
  uan = EXCLUDED.uan,
  esi_number = EXCLUDED.esi_number,
  phone_number = EXCLUDED.phone_number,
  offboarding_status = EXCLUDED.offboarding_status,
  resignation_date = EXCLUDED.resignation_date,
  last_working_day = EXCLUDED.last_working_day,
  exit_date = EXCLUDED.exit_date,
  exit_reason = EXCLUDED.exit_reason,
  notice_period_days = EXCLUDED.notice_period_days,
  active = EXCLUDED.active,
  status = EXCLUDED.status,
  first_login_at = EXCLUDED.first_login_at;
INSERT INTO public.employees (
  id, user_id, name, email, employee_code, team_id,
  reporting_manager_id, skip_level_manager_id, hr_contact_id,
  join_date, active, status, base_salary, is_pf_eligible, pf_capped,
  is_esi_eligible, monthly_tds, pan, uan, esi_number, phone_number,
  offboarding_status, resignation_date, last_working_day, exit_date, exit_reason, notice_period_days, first_login_at
) VALUES (
  '20000000-0000-4000-8000-000000000011', '30000000-0000-4000-8000-000000000011', 'Arjun Mehta', 'arjun.mehta@kirotech.in', 'KRO-011', '10000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
  '2023-08-01', true, 'active', 95000, true, true,
  false, 6000, 'CPTAM9012N', '101004561011', NULL, '+91 9845012311',
  'active', NULL, NULL, NULL, NULL, 60, now()
) ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  email = EXCLUDED.email,
  employee_code = EXCLUDED.employee_code,
  team_id = EXCLUDED.team_id,
  reporting_manager_id = EXCLUDED.reporting_manager_id,
  skip_level_manager_id = EXCLUDED.skip_level_manager_id,
  hr_contact_id = EXCLUDED.hr_contact_id,
  base_salary = EXCLUDED.base_salary,
  is_pf_eligible = EXCLUDED.is_pf_eligible,
  pf_capped = EXCLUDED.pf_capped,
  is_esi_eligible = EXCLUDED.is_esi_eligible,
  monthly_tds = EXCLUDED.monthly_tds,
  pan = EXCLUDED.pan,
  uan = EXCLUDED.uan,
  esi_number = EXCLUDED.esi_number,
  phone_number = EXCLUDED.phone_number,
  offboarding_status = EXCLUDED.offboarding_status,
  resignation_date = EXCLUDED.resignation_date,
  last_working_day = EXCLUDED.last_working_day,
  exit_date = EXCLUDED.exit_date,
  exit_reason = EXCLUDED.exit_reason,
  notice_period_days = EXCLUDED.notice_period_days,
  active = EXCLUDED.active,
  status = EXCLUDED.status,
  first_login_at = EXCLUDED.first_login_at;
INSERT INTO public.employees (
  id, user_id, name, email, employee_code, team_id,
  reporting_manager_id, skip_level_manager_id, hr_contact_id,
  join_date, active, status, base_salary, is_pf_eligible, pf_capped,
  is_esi_eligible, monthly_tds, pan, uan, esi_number, phone_number,
  offboarding_status, resignation_date, last_working_day, exit_date, exit_reason, notice_period_days, first_login_at
) VALUES (
  '20000000-0000-4000-8000-000000000012', '30000000-0000-4000-8000-000000000012', 'Deepika Raman', 'deepika.raman@kirotech.in', 'KRO-012', '10000000-0000-4000-8000-000000000002',
  '20000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
  '2023-09-01', true, 'active', 100000, true, false,
  false, 7500, 'DRPMR3456P', '101004561012', NULL, '+91 9845012312',
  'active', NULL, NULL, NULL, NULL, 60, now()
) ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  email = EXCLUDED.email,
  employee_code = EXCLUDED.employee_code,
  team_id = EXCLUDED.team_id,
  reporting_manager_id = EXCLUDED.reporting_manager_id,
  skip_level_manager_id = EXCLUDED.skip_level_manager_id,
  hr_contact_id = EXCLUDED.hr_contact_id,
  base_salary = EXCLUDED.base_salary,
  is_pf_eligible = EXCLUDED.is_pf_eligible,
  pf_capped = EXCLUDED.pf_capped,
  is_esi_eligible = EXCLUDED.is_esi_eligible,
  monthly_tds = EXCLUDED.monthly_tds,
  pan = EXCLUDED.pan,
  uan = EXCLUDED.uan,
  esi_number = EXCLUDED.esi_number,
  phone_number = EXCLUDED.phone_number,
  offboarding_status = EXCLUDED.offboarding_status,
  resignation_date = EXCLUDED.resignation_date,
  last_working_day = EXCLUDED.last_working_day,
  exit_date = EXCLUDED.exit_date,
  exit_reason = EXCLUDED.exit_reason,
  notice_period_days = EXCLUDED.notice_period_days,
  active = EXCLUDED.active,
  status = EXCLUDED.status,
  first_login_at = EXCLUDED.first_login_at;
INSERT INTO public.employees (
  id, user_id, name, email, employee_code, team_id,
  reporting_manager_id, skip_level_manager_id, hr_contact_id,
  join_date, active, status, base_salary, is_pf_eligible, pf_capped,
  is_esi_eligible, monthly_tds, pan, uan, esi_number, phone_number,
  offboarding_status, resignation_date, last_working_day, exit_date, exit_reason, notice_period_days, first_login_at
) VALUES (
  '20000000-0000-4000-8000-000000000013', '30000000-0000-4000-8000-000000000013', 'Siddharth Sen', 'siddharth.sen@kirotech.in', 'KRO-013', '10000000-0000-4000-8000-000000000003',
  '20000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
  '2023-10-15', true, 'active', 90000, true, true,
  false, 5500, 'ESSPS7890Q', '101004561013', NULL, '+91 9845012313',
  'active', NULL, NULL, NULL, NULL, 60, now()
) ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  email = EXCLUDED.email,
  employee_code = EXCLUDED.employee_code,
  team_id = EXCLUDED.team_id,
  reporting_manager_id = EXCLUDED.reporting_manager_id,
  skip_level_manager_id = EXCLUDED.skip_level_manager_id,
  hr_contact_id = EXCLUDED.hr_contact_id,
  base_salary = EXCLUDED.base_salary,
  is_pf_eligible = EXCLUDED.is_pf_eligible,
  pf_capped = EXCLUDED.pf_capped,
  is_esi_eligible = EXCLUDED.is_esi_eligible,
  monthly_tds = EXCLUDED.monthly_tds,
  pan = EXCLUDED.pan,
  uan = EXCLUDED.uan,
  esi_number = EXCLUDED.esi_number,
  phone_number = EXCLUDED.phone_number,
  offboarding_status = EXCLUDED.offboarding_status,
  resignation_date = EXCLUDED.resignation_date,
  last_working_day = EXCLUDED.last_working_day,
  exit_date = EXCLUDED.exit_date,
  exit_reason = EXCLUDED.exit_reason,
  notice_period_days = EXCLUDED.notice_period_days,
  active = EXCLUDED.active,
  status = EXCLUDED.status,
  first_login_at = EXCLUDED.first_login_at;
INSERT INTO public.employees (
  id, user_id, name, email, employee_code, team_id,
  reporting_manager_id, skip_level_manager_id, hr_contact_id,
  join_date, active, status, base_salary, is_pf_eligible, pf_capped,
  is_esi_eligible, monthly_tds, pan, uan, esi_number, phone_number,
  offboarding_status, resignation_date, last_working_day, exit_date, exit_reason, notice_period_days, first_login_at
) VALUES (
  '20000000-0000-4000-8000-000000000014', '30000000-0000-4000-8000-000000000014', 'Meenakshi Sundaram', 'meenakshi.sundaram@kirotech.in', 'KRO-014', '10000000-0000-4000-8000-000000000004',
  '20000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
  '2023-11-01', true, 'pending', 88000, true, true,
  false, 5000, 'FTPMS2345R', '101004561014', NULL, '+91 9845012314',
  'active', NULL, NULL, NULL, NULL, 60, NULL
) ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  email = EXCLUDED.email,
  employee_code = EXCLUDED.employee_code,
  team_id = EXCLUDED.team_id,
  reporting_manager_id = EXCLUDED.reporting_manager_id,
  skip_level_manager_id = EXCLUDED.skip_level_manager_id,
  hr_contact_id = EXCLUDED.hr_contact_id,
  base_salary = EXCLUDED.base_salary,
  is_pf_eligible = EXCLUDED.is_pf_eligible,
  pf_capped = EXCLUDED.pf_capped,
  is_esi_eligible = EXCLUDED.is_esi_eligible,
  monthly_tds = EXCLUDED.monthly_tds,
  pan = EXCLUDED.pan,
  uan = EXCLUDED.uan,
  esi_number = EXCLUDED.esi_number,
  phone_number = EXCLUDED.phone_number,
  offboarding_status = EXCLUDED.offboarding_status,
  resignation_date = EXCLUDED.resignation_date,
  last_working_day = EXCLUDED.last_working_day,
  exit_date = EXCLUDED.exit_date,
  exit_reason = EXCLUDED.exit_reason,
  notice_period_days = EXCLUDED.notice_period_days,
  active = EXCLUDED.active,
  status = EXCLUDED.status,
  first_login_at = EXCLUDED.first_login_at;
INSERT INTO public.employees (
  id, user_id, name, email, employee_code, team_id,
  reporting_manager_id, skip_level_manager_id, hr_contact_id,
  join_date, active, status, base_salary, is_pf_eligible, pf_capped,
  is_esi_eligible, monthly_tds, pan, uan, esi_number, phone_number,
  offboarding_status, resignation_date, last_working_day, exit_date, exit_reason, notice_period_days, first_login_at
) VALUES (
  '20000000-0000-4000-8000-000000000101', '30000000-0000-4000-8000-000000000101', 'Rohan Joshi', 'rohan.joshi@kirotech.in', 'KRO-101', '10000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000011', '20000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001',
  '2024-01-10', true, 'active', 60000, true, true,
  false, 2000, 'GUPRJ6789S', '101004561101', NULL, '+91 9845012401',
  'active', NULL, NULL, NULL, NULL, 60, now()
) ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  email = EXCLUDED.email,
  employee_code = EXCLUDED.employee_code,
  team_id = EXCLUDED.team_id,
  reporting_manager_id = EXCLUDED.reporting_manager_id,
  skip_level_manager_id = EXCLUDED.skip_level_manager_id,
  hr_contact_id = EXCLUDED.hr_contact_id,
  base_salary = EXCLUDED.base_salary,
  is_pf_eligible = EXCLUDED.is_pf_eligible,
  pf_capped = EXCLUDED.pf_capped,
  is_esi_eligible = EXCLUDED.is_esi_eligible,
  monthly_tds = EXCLUDED.monthly_tds,
  pan = EXCLUDED.pan,
  uan = EXCLUDED.uan,
  esi_number = EXCLUDED.esi_number,
  phone_number = EXCLUDED.phone_number,
  offboarding_status = EXCLUDED.offboarding_status,
  resignation_date = EXCLUDED.resignation_date,
  last_working_day = EXCLUDED.last_working_day,
  exit_date = EXCLUDED.exit_date,
  exit_reason = EXCLUDED.exit_reason,
  notice_period_days = EXCLUDED.notice_period_days,
  active = EXCLUDED.active,
  status = EXCLUDED.status,
  first_login_at = EXCLUDED.first_login_at;
INSERT INTO public.employees (
  id, user_id, name, email, employee_code, team_id,
  reporting_manager_id, skip_level_manager_id, hr_contact_id,
  join_date, active, status, base_salary, is_pf_eligible, pf_capped,
  is_esi_eligible, monthly_tds, pan, uan, esi_number, phone_number,
  offboarding_status, resignation_date, last_working_day, exit_date, exit_reason, notice_period_days, first_login_at
) VALUES (
  '20000000-0000-4000-8000-000000000102', '30000000-0000-4000-8000-000000000102', 'Ananya Sharma', 'ananya.sharma@kirotech.in', 'KRO-102', '10000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000011', '20000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001',
  '2024-02-15', true, 'active', 45000, true, true,
  false, 800, 'HVQAS0123T', '101004561102', NULL, '+91 9845012402',
  'active', NULL, NULL, NULL, NULL, 60, now()
) ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  email = EXCLUDED.email,
  employee_code = EXCLUDED.employee_code,
  team_id = EXCLUDED.team_id,
  reporting_manager_id = EXCLUDED.reporting_manager_id,
  skip_level_manager_id = EXCLUDED.skip_level_manager_id,
  hr_contact_id = EXCLUDED.hr_contact_id,
  base_salary = EXCLUDED.base_salary,
  is_pf_eligible = EXCLUDED.is_pf_eligible,
  pf_capped = EXCLUDED.pf_capped,
  is_esi_eligible = EXCLUDED.is_esi_eligible,
  monthly_tds = EXCLUDED.monthly_tds,
  pan = EXCLUDED.pan,
  uan = EXCLUDED.uan,
  esi_number = EXCLUDED.esi_number,
  phone_number = EXCLUDED.phone_number,
  offboarding_status = EXCLUDED.offboarding_status,
  resignation_date = EXCLUDED.resignation_date,
  last_working_day = EXCLUDED.last_working_day,
  exit_date = EXCLUDED.exit_date,
  exit_reason = EXCLUDED.exit_reason,
  notice_period_days = EXCLUDED.notice_period_days,
  active = EXCLUDED.active,
  status = EXCLUDED.status,
  first_login_at = EXCLUDED.first_login_at;
INSERT INTO public.employees (
  id, user_id, name, email, employee_code, team_id,
  reporting_manager_id, skip_level_manager_id, hr_contact_id,
  join_date, active, status, base_salary, is_pf_eligible, pf_capped,
  is_esi_eligible, monthly_tds, pan, uan, esi_number, phone_number,
  offboarding_status, resignation_date, last_working_day, exit_date, exit_reason, notice_period_days, first_login_at
) VALUES (
  '20000000-0000-4000-8000-000000000103', '30000000-0000-4000-8000-000000000103', 'Karthik Nair', 'karthik.nair@kirotech.in', 'KRO-103', '10000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000011', '20000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001',
  '2024-03-01', true, 'active', 42000, true, true,
  false, 500, 'IWCKN4567U', '101004561103', NULL, '+91 9845012403',
  'active', NULL, NULL, NULL, NULL, 60, now()
) ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  email = EXCLUDED.email,
  employee_code = EXCLUDED.employee_code,
  team_id = EXCLUDED.team_id,
  reporting_manager_id = EXCLUDED.reporting_manager_id,
  skip_level_manager_id = EXCLUDED.skip_level_manager_id,
  hr_contact_id = EXCLUDED.hr_contact_id,
  base_salary = EXCLUDED.base_salary,
  is_pf_eligible = EXCLUDED.is_pf_eligible,
  pf_capped = EXCLUDED.pf_capped,
  is_esi_eligible = EXCLUDED.is_esi_eligible,
  monthly_tds = EXCLUDED.monthly_tds,
  pan = EXCLUDED.pan,
  uan = EXCLUDED.uan,
  esi_number = EXCLUDED.esi_number,
  phone_number = EXCLUDED.phone_number,
  offboarding_status = EXCLUDED.offboarding_status,
  resignation_date = EXCLUDED.resignation_date,
  last_working_day = EXCLUDED.last_working_day,
  exit_date = EXCLUDED.exit_date,
  exit_reason = EXCLUDED.exit_reason,
  notice_period_days = EXCLUDED.notice_period_days,
  active = EXCLUDED.active,
  status = EXCLUDED.status,
  first_login_at = EXCLUDED.first_login_at;
INSERT INTO public.employees (
  id, user_id, name, email, employee_code, team_id,
  reporting_manager_id, skip_level_manager_id, hr_contact_id,
  join_date, active, status, base_salary, is_pf_eligible, pf_capped,
  is_esi_eligible, monthly_tds, pan, uan, esi_number, phone_number,
  offboarding_status, resignation_date, last_working_day, exit_date, exit_reason, notice_period_days, first_login_at
) VALUES (
  '20000000-0000-4000-8000-000000000104', '30000000-0000-4000-8000-000000000104', 'Shreya Iyer', 'shreya.iyer@kirotech.in', 'KRO-104', '10000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000011', '20000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001',
  '2024-04-15', true, 'active', 30000, true, true,
  false, 0, 'JXESI8901V', '101004561104', NULL, '+91 9845012404',
  'active', NULL, NULL, NULL, NULL, 60, now()
) ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  email = EXCLUDED.email,
  employee_code = EXCLUDED.employee_code,
  team_id = EXCLUDED.team_id,
  reporting_manager_id = EXCLUDED.reporting_manager_id,
  skip_level_manager_id = EXCLUDED.skip_level_manager_id,
  hr_contact_id = EXCLUDED.hr_contact_id,
  base_salary = EXCLUDED.base_salary,
  is_pf_eligible = EXCLUDED.is_pf_eligible,
  pf_capped = EXCLUDED.pf_capped,
  is_esi_eligible = EXCLUDED.is_esi_eligible,
  monthly_tds = EXCLUDED.monthly_tds,
  pan = EXCLUDED.pan,
  uan = EXCLUDED.uan,
  esi_number = EXCLUDED.esi_number,
  phone_number = EXCLUDED.phone_number,
  offboarding_status = EXCLUDED.offboarding_status,
  resignation_date = EXCLUDED.resignation_date,
  last_working_day = EXCLUDED.last_working_day,
  exit_date = EXCLUDED.exit_date,
  exit_reason = EXCLUDED.exit_reason,
  notice_period_days = EXCLUDED.notice_period_days,
  active = EXCLUDED.active,
  status = EXCLUDED.status,
  first_login_at = EXCLUDED.first_login_at;
INSERT INTO public.employees (
  id, user_id, name, email, employee_code, team_id,
  reporting_manager_id, skip_level_manager_id, hr_contact_id,
  join_date, active, status, base_salary, is_pf_eligible, pf_capped,
  is_esi_eligible, monthly_tds, pan, uan, esi_number, phone_number,
  offboarding_status, resignation_date, last_working_day, exit_date, exit_reason, notice_period_days, first_login_at
) VALUES (
  '20000000-0000-4000-8000-000000000105', '30000000-0000-4000-8000-000000000105', 'Tushar Kulkarni', 'tushar.kulkarni@kirotech.in', 'KRO-105', '10000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000011', '20000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001',
  '2024-06-01', true, 'active', 20000, true, true,
  true, 0, 'KYFTK2345W', '101004561105', '31001234567890105', '+91 9845012405',
  'active', NULL, NULL, NULL, NULL, 60, now()
) ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  email = EXCLUDED.email,
  employee_code = EXCLUDED.employee_code,
  team_id = EXCLUDED.team_id,
  reporting_manager_id = EXCLUDED.reporting_manager_id,
  skip_level_manager_id = EXCLUDED.skip_level_manager_id,
  hr_contact_id = EXCLUDED.hr_contact_id,
  base_salary = EXCLUDED.base_salary,
  is_pf_eligible = EXCLUDED.is_pf_eligible,
  pf_capped = EXCLUDED.pf_capped,
  is_esi_eligible = EXCLUDED.is_esi_eligible,
  monthly_tds = EXCLUDED.monthly_tds,
  pan = EXCLUDED.pan,
  uan = EXCLUDED.uan,
  esi_number = EXCLUDED.esi_number,
  phone_number = EXCLUDED.phone_number,
  offboarding_status = EXCLUDED.offboarding_status,
  resignation_date = EXCLUDED.resignation_date,
  last_working_day = EXCLUDED.last_working_day,
  exit_date = EXCLUDED.exit_date,
  exit_reason = EXCLUDED.exit_reason,
  notice_period_days = EXCLUDED.notice_period_days,
  active = EXCLUDED.active,
  status = EXCLUDED.status,
  first_login_at = EXCLUDED.first_login_at;
INSERT INTO public.employees (
  id, user_id, name, email, employee_code, team_id,
  reporting_manager_id, skip_level_manager_id, hr_contact_id,
  join_date, active, status, base_salary, is_pf_eligible, pf_capped,
  is_esi_eligible, monthly_tds, pan, uan, esi_number, phone_number,
  offboarding_status, resignation_date, last_working_day, exit_date, exit_reason, notice_period_days, first_login_at
) VALUES (
  '20000000-0000-4000-8000-000000000201', '30000000-0000-4000-8000-000000000201', 'Varun Reddy', 'varun.reddy@kirotech.in', 'KRO-201', '10000000-0000-4000-8000-000000000002',
  '20000000-0000-4000-8000-000000000012', '20000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001',
  '2024-01-15', true, 'active', 65000, true, true,
  false, 2500, 'LZGVR6789X', '101004561201', NULL, '+91 9845012411',
  'active', NULL, NULL, NULL, NULL, 60, now()
) ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  email = EXCLUDED.email,
  employee_code = EXCLUDED.employee_code,
  team_id = EXCLUDED.team_id,
  reporting_manager_id = EXCLUDED.reporting_manager_id,
  skip_level_manager_id = EXCLUDED.skip_level_manager_id,
  hr_contact_id = EXCLUDED.hr_contact_id,
  base_salary = EXCLUDED.base_salary,
  is_pf_eligible = EXCLUDED.is_pf_eligible,
  pf_capped = EXCLUDED.pf_capped,
  is_esi_eligible = EXCLUDED.is_esi_eligible,
  monthly_tds = EXCLUDED.monthly_tds,
  pan = EXCLUDED.pan,
  uan = EXCLUDED.uan,
  esi_number = EXCLUDED.esi_number,
  phone_number = EXCLUDED.phone_number,
  offboarding_status = EXCLUDED.offboarding_status,
  resignation_date = EXCLUDED.resignation_date,
  last_working_day = EXCLUDED.last_working_day,
  exit_date = EXCLUDED.exit_date,
  exit_reason = EXCLUDED.exit_reason,
  notice_period_days = EXCLUDED.notice_period_days,
  active = EXCLUDED.active,
  status = EXCLUDED.status,
  first_login_at = EXCLUDED.first_login_at;
INSERT INTO public.employees (
  id, user_id, name, email, employee_code, team_id,
  reporting_manager_id, skip_level_manager_id, hr_contact_id,
  join_date, active, status, base_salary, is_pf_eligible, pf_capped,
  is_esi_eligible, monthly_tds, pan, uan, esi_number, phone_number,
  offboarding_status, resignation_date, last_working_day, exit_date, exit_reason, notice_period_days, first_login_at
) VALUES (
  '20000000-0000-4000-8000-000000000202', '30000000-0000-4000-8000-000000000202', 'Pooja Bhatt', 'pooja.bhatt@kirotech.in', 'KRO-202', '10000000-0000-4000-8000-000000000002',
  '20000000-0000-4000-8000-000000000012', '20000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001',
  '2024-02-01', true, 'active', 48000, true, true,
  false, 1000, 'MAHPB0123Y', '101004561202', NULL, '+91 9845012412',
  'active', NULL, NULL, NULL, NULL, 60, now()
) ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  email = EXCLUDED.email,
  employee_code = EXCLUDED.employee_code,
  team_id = EXCLUDED.team_id,
  reporting_manager_id = EXCLUDED.reporting_manager_id,
  skip_level_manager_id = EXCLUDED.skip_level_manager_id,
  hr_contact_id = EXCLUDED.hr_contact_id,
  base_salary = EXCLUDED.base_salary,
  is_pf_eligible = EXCLUDED.is_pf_eligible,
  pf_capped = EXCLUDED.pf_capped,
  is_esi_eligible = EXCLUDED.is_esi_eligible,
  monthly_tds = EXCLUDED.monthly_tds,
  pan = EXCLUDED.pan,
  uan = EXCLUDED.uan,
  esi_number = EXCLUDED.esi_number,
  phone_number = EXCLUDED.phone_number,
  offboarding_status = EXCLUDED.offboarding_status,
  resignation_date = EXCLUDED.resignation_date,
  last_working_day = EXCLUDED.last_working_day,
  exit_date = EXCLUDED.exit_date,
  exit_reason = EXCLUDED.exit_reason,
  notice_period_days = EXCLUDED.notice_period_days,
  active = EXCLUDED.active,
  status = EXCLUDED.status,
  first_login_at = EXCLUDED.first_login_at;
INSERT INTO public.employees (
  id, user_id, name, email, employee_code, team_id,
  reporting_manager_id, skip_level_manager_id, hr_contact_id,
  join_date, active, status, base_salary, is_pf_eligible, pf_capped,
  is_esi_eligible, monthly_tds, pan, uan, esi_number, phone_number,
  offboarding_status, resignation_date, last_working_day, exit_date, exit_reason, notice_period_days, first_login_at
) VALUES (
  '20000000-0000-4000-8000-000000000203', '30000000-0000-4000-8000-000000000203', 'Nikhil Verma', 'nikhil.verma@kirotech.in', 'KRO-203', '10000000-0000-4000-8000-000000000002',
  '20000000-0000-4000-8000-000000000012', '20000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001',
  '2024-03-15', true, 'active', 44000, true, true,
  false, 600, 'NBINV4567Z', '101004561203', NULL, '+91 9845012413',
  'active', NULL, NULL, NULL, NULL, 60, now()
) ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  email = EXCLUDED.email,
  employee_code = EXCLUDED.employee_code,
  team_id = EXCLUDED.team_id,
  reporting_manager_id = EXCLUDED.reporting_manager_id,
  skip_level_manager_id = EXCLUDED.skip_level_manager_id,
  hr_contact_id = EXCLUDED.hr_contact_id,
  base_salary = EXCLUDED.base_salary,
  is_pf_eligible = EXCLUDED.is_pf_eligible,
  pf_capped = EXCLUDED.pf_capped,
  is_esi_eligible = EXCLUDED.is_esi_eligible,
  monthly_tds = EXCLUDED.monthly_tds,
  pan = EXCLUDED.pan,
  uan = EXCLUDED.uan,
  esi_number = EXCLUDED.esi_number,
  phone_number = EXCLUDED.phone_number,
  offboarding_status = EXCLUDED.offboarding_status,
  resignation_date = EXCLUDED.resignation_date,
  last_working_day = EXCLUDED.last_working_day,
  exit_date = EXCLUDED.exit_date,
  exit_reason = EXCLUDED.exit_reason,
  notice_period_days = EXCLUDED.notice_period_days,
  active = EXCLUDED.active,
  status = EXCLUDED.status,
  first_login_at = EXCLUDED.first_login_at;
INSERT INTO public.employees (
  id, user_id, name, email, employee_code, team_id,
  reporting_manager_id, skip_level_manager_id, hr_contact_id,
  join_date, active, status, base_salary, is_pf_eligible, pf_capped,
  is_esi_eligible, monthly_tds, pan, uan, esi_number, phone_number,
  offboarding_status, resignation_date, last_working_day, exit_date, exit_reason, notice_period_days, first_login_at
) VALUES (
  '20000000-0000-4000-8000-000000000204', '30000000-0000-4000-8000-000000000204', 'Divya Menon', 'divya.menon@kirotech.in', 'KRO-204', '10000000-0000-4000-8000-000000000002',
  '20000000-0000-4000-8000-000000000012', '20000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001',
  '2024-04-01', true, 'active', 32000, true, true,
  false, 0, 'OCJDM8901A', '101004561204', NULL, '+91 9845012414',
  'active', NULL, NULL, NULL, NULL, 60, now()
) ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  email = EXCLUDED.email,
  employee_code = EXCLUDED.employee_code,
  team_id = EXCLUDED.team_id,
  reporting_manager_id = EXCLUDED.reporting_manager_id,
  skip_level_manager_id = EXCLUDED.skip_level_manager_id,
  hr_contact_id = EXCLUDED.hr_contact_id,
  base_salary = EXCLUDED.base_salary,
  is_pf_eligible = EXCLUDED.is_pf_eligible,
  pf_capped = EXCLUDED.pf_capped,
  is_esi_eligible = EXCLUDED.is_esi_eligible,
  monthly_tds = EXCLUDED.monthly_tds,
  pan = EXCLUDED.pan,
  uan = EXCLUDED.uan,
  esi_number = EXCLUDED.esi_number,
  phone_number = EXCLUDED.phone_number,
  offboarding_status = EXCLUDED.offboarding_status,
  resignation_date = EXCLUDED.resignation_date,
  last_working_day = EXCLUDED.last_working_day,
  exit_date = EXCLUDED.exit_date,
  exit_reason = EXCLUDED.exit_reason,
  notice_period_days = EXCLUDED.notice_period_days,
  active = EXCLUDED.active,
  status = EXCLUDED.status,
  first_login_at = EXCLUDED.first_login_at;
INSERT INTO public.employees (
  id, user_id, name, email, employee_code, team_id,
  reporting_manager_id, skip_level_manager_id, hr_contact_id,
  join_date, active, status, base_salary, is_pf_eligible, pf_capped,
  is_esi_eligible, monthly_tds, pan, uan, esi_number, phone_number,
  offboarding_status, resignation_date, last_working_day, exit_date, exit_reason, notice_period_days, first_login_at
) VALUES (
  '20000000-0000-4000-8000-000000000205', '30000000-0000-4000-8000-000000000205', 'Amitav Das', 'amitav.das@kirotech.in', 'KRO-205', '10000000-0000-4000-8000-000000000002',
  '20000000-0000-4000-8000-000000000012', '20000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001',
  '2024-06-15', true, 'active', 21000, true, true,
  true, 0, 'PDKAD2345B', '101004561205', '31001234567890205', '+91 9845012415',
  'active', NULL, NULL, NULL, NULL, 60, now()
) ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  email = EXCLUDED.email,
  employee_code = EXCLUDED.employee_code,
  team_id = EXCLUDED.team_id,
  reporting_manager_id = EXCLUDED.reporting_manager_id,
  skip_level_manager_id = EXCLUDED.skip_level_manager_id,
  hr_contact_id = EXCLUDED.hr_contact_id,
  base_salary = EXCLUDED.base_salary,
  is_pf_eligible = EXCLUDED.is_pf_eligible,
  pf_capped = EXCLUDED.pf_capped,
  is_esi_eligible = EXCLUDED.is_esi_eligible,
  monthly_tds = EXCLUDED.monthly_tds,
  pan = EXCLUDED.pan,
  uan = EXCLUDED.uan,
  esi_number = EXCLUDED.esi_number,
  phone_number = EXCLUDED.phone_number,
  offboarding_status = EXCLUDED.offboarding_status,
  resignation_date = EXCLUDED.resignation_date,
  last_working_day = EXCLUDED.last_working_day,
  exit_date = EXCLUDED.exit_date,
  exit_reason = EXCLUDED.exit_reason,
  notice_period_days = EXCLUDED.notice_period_days,
  active = EXCLUDED.active,
  status = EXCLUDED.status,
  first_login_at = EXCLUDED.first_login_at;
INSERT INTO public.employees (
  id, user_id, name, email, employee_code, team_id,
  reporting_manager_id, skip_level_manager_id, hr_contact_id,
  join_date, active, status, base_salary, is_pf_eligible, pf_capped,
  is_esi_eligible, monthly_tds, pan, uan, esi_number, phone_number,
  offboarding_status, resignation_date, last_working_day, exit_date, exit_reason, notice_period_days, first_login_at
) VALUES (
  '20000000-0000-4000-8000-000000000301', '30000000-0000-4000-8000-000000000301', 'Sneha Patil', 'sneha.patil@kirotech.in', 'KRO-301', '10000000-0000-4000-8000-000000000003',
  '20000000-0000-4000-8000-000000000013', '20000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001',
  '2024-01-20', true, 'active', 58000, true, true,
  false, 1800, 'QELSP6789C', '101004561301', NULL, '+91 9845012421',
  'active', NULL, NULL, NULL, NULL, 60, now()
) ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  email = EXCLUDED.email,
  employee_code = EXCLUDED.employee_code,
  team_id = EXCLUDED.team_id,
  reporting_manager_id = EXCLUDED.reporting_manager_id,
  skip_level_manager_id = EXCLUDED.skip_level_manager_id,
  hr_contact_id = EXCLUDED.hr_contact_id,
  base_salary = EXCLUDED.base_salary,
  is_pf_eligible = EXCLUDED.is_pf_eligible,
  pf_capped = EXCLUDED.pf_capped,
  is_esi_eligible = EXCLUDED.is_esi_eligible,
  monthly_tds = EXCLUDED.monthly_tds,
  pan = EXCLUDED.pan,
  uan = EXCLUDED.uan,
  esi_number = EXCLUDED.esi_number,
  phone_number = EXCLUDED.phone_number,
  offboarding_status = EXCLUDED.offboarding_status,
  resignation_date = EXCLUDED.resignation_date,
  last_working_day = EXCLUDED.last_working_day,
  exit_date = EXCLUDED.exit_date,
  exit_reason = EXCLUDED.exit_reason,
  notice_period_days = EXCLUDED.notice_period_days,
  active = EXCLUDED.active,
  status = EXCLUDED.status,
  first_login_at = EXCLUDED.first_login_at;
INSERT INTO public.employees (
  id, user_id, name, email, employee_code, team_id,
  reporting_manager_id, skip_level_manager_id, hr_contact_id,
  join_date, active, status, base_salary, is_pf_eligible, pf_capped,
  is_esi_eligible, monthly_tds, pan, uan, esi_number, phone_number,
  offboarding_status, resignation_date, last_working_day, exit_date, exit_reason, notice_period_days, first_login_at
) VALUES (
  '20000000-0000-4000-8000-000000000302', '30000000-0000-4000-8000-000000000302', 'Abhinav Saxena', 'abhinav.saxena@kirotech.in', 'KRO-302', '10000000-0000-4000-8000-000000000003',
  '20000000-0000-4000-8000-000000000013', '20000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001',
  '2024-02-10', true, 'active', 45000, true, true,
  false, 800, 'RFMAS0123D', '101004561302', NULL, '+91 9845012422',
  'active', NULL, NULL, NULL, NULL, 60, now()
) ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  email = EXCLUDED.email,
  employee_code = EXCLUDED.employee_code,
  team_id = EXCLUDED.team_id,
  reporting_manager_id = EXCLUDED.reporting_manager_id,
  skip_level_manager_id = EXCLUDED.skip_level_manager_id,
  hr_contact_id = EXCLUDED.hr_contact_id,
  base_salary = EXCLUDED.base_salary,
  is_pf_eligible = EXCLUDED.is_pf_eligible,
  pf_capped = EXCLUDED.pf_capped,
  is_esi_eligible = EXCLUDED.is_esi_eligible,
  monthly_tds = EXCLUDED.monthly_tds,
  pan = EXCLUDED.pan,
  uan = EXCLUDED.uan,
  esi_number = EXCLUDED.esi_number,
  phone_number = EXCLUDED.phone_number,
  offboarding_status = EXCLUDED.offboarding_status,
  resignation_date = EXCLUDED.resignation_date,
  last_working_day = EXCLUDED.last_working_day,
  exit_date = EXCLUDED.exit_date,
  exit_reason = EXCLUDED.exit_reason,
  notice_period_days = EXCLUDED.notice_period_days,
  active = EXCLUDED.active,
  status = EXCLUDED.status,
  first_login_at = EXCLUDED.first_login_at;
INSERT INTO public.employees (
  id, user_id, name, email, employee_code, team_id,
  reporting_manager_id, skip_level_manager_id, hr_contact_id,
  join_date, active, status, base_salary, is_pf_eligible, pf_capped,
  is_esi_eligible, monthly_tds, pan, uan, esi_number, phone_number,
  offboarding_status, resignation_date, last_working_day, exit_date, exit_reason, notice_period_days, first_login_at
) VALUES (
  '20000000-0000-4000-8000-000000000303', '30000000-0000-4000-8000-000000000303', 'Ritu Chakraborty', 'ritu.chakraborty@kirotech.in', 'KRO-303', '10000000-0000-4000-8000-000000000003',
  '20000000-0000-4000-8000-000000000013', '20000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001',
  '2024-03-01', true, 'active', 40000, true, true,
  false, 400, 'SGNRC4567E', '101004561303', NULL, '+91 9845012423',
  'active', NULL, NULL, NULL, NULL, 60, now()
) ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  email = EXCLUDED.email,
  employee_code = EXCLUDED.employee_code,
  team_id = EXCLUDED.team_id,
  reporting_manager_id = EXCLUDED.reporting_manager_id,
  skip_level_manager_id = EXCLUDED.skip_level_manager_id,
  hr_contact_id = EXCLUDED.hr_contact_id,
  base_salary = EXCLUDED.base_salary,
  is_pf_eligible = EXCLUDED.is_pf_eligible,
  pf_capped = EXCLUDED.pf_capped,
  is_esi_eligible = EXCLUDED.is_esi_eligible,
  monthly_tds = EXCLUDED.monthly_tds,
  pan = EXCLUDED.pan,
  uan = EXCLUDED.uan,
  esi_number = EXCLUDED.esi_number,
  phone_number = EXCLUDED.phone_number,
  offboarding_status = EXCLUDED.offboarding_status,
  resignation_date = EXCLUDED.resignation_date,
  last_working_day = EXCLUDED.last_working_day,
  exit_date = EXCLUDED.exit_date,
  exit_reason = EXCLUDED.exit_reason,
  notice_period_days = EXCLUDED.notice_period_days,
  active = EXCLUDED.active,
  status = EXCLUDED.status,
  first_login_at = EXCLUDED.first_login_at;
INSERT INTO public.employees (
  id, user_id, name, email, employee_code, team_id,
  reporting_manager_id, skip_level_manager_id, hr_contact_id,
  join_date, active, status, base_salary, is_pf_eligible, pf_capped,
  is_esi_eligible, monthly_tds, pan, uan, esi_number, phone_number,
  offboarding_status, resignation_date, last_working_day, exit_date, exit_reason, notice_period_days, first_login_at
) VALUES (
  '20000000-0000-4000-8000-000000000304', '30000000-0000-4000-8000-000000000304', 'Gaurav Tiwari', 'gaurav.tiwari@kirotech.in', 'KRO-304', '10000000-0000-4000-8000-000000000003',
  '20000000-0000-4000-8000-000000000013', '20000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001',
  '2024-04-10', true, 'active', 30000, true, true,
  false, 0, 'THOGT8901F', '101004561304', NULL, '+91 9845012424',
  'notice_period', '2026-08-15', '2026-10-15', '2026-10-15', 'Career growth opportunity', 60, now()
) ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  email = EXCLUDED.email,
  employee_code = EXCLUDED.employee_code,
  team_id = EXCLUDED.team_id,
  reporting_manager_id = EXCLUDED.reporting_manager_id,
  skip_level_manager_id = EXCLUDED.skip_level_manager_id,
  hr_contact_id = EXCLUDED.hr_contact_id,
  base_salary = EXCLUDED.base_salary,
  is_pf_eligible = EXCLUDED.is_pf_eligible,
  pf_capped = EXCLUDED.pf_capped,
  is_esi_eligible = EXCLUDED.is_esi_eligible,
  monthly_tds = EXCLUDED.monthly_tds,
  pan = EXCLUDED.pan,
  uan = EXCLUDED.uan,
  esi_number = EXCLUDED.esi_number,
  phone_number = EXCLUDED.phone_number,
  offboarding_status = EXCLUDED.offboarding_status,
  resignation_date = EXCLUDED.resignation_date,
  last_working_day = EXCLUDED.last_working_day,
  exit_date = EXCLUDED.exit_date,
  exit_reason = EXCLUDED.exit_reason,
  notice_period_days = EXCLUDED.notice_period_days,
  active = EXCLUDED.active,
  status = EXCLUDED.status,
  first_login_at = EXCLUDED.first_login_at;
INSERT INTO public.employees (
  id, user_id, name, email, employee_code, team_id,
  reporting_manager_id, skip_level_manager_id, hr_contact_id,
  join_date, active, status, base_salary, is_pf_eligible, pf_capped,
  is_esi_eligible, monthly_tds, pan, uan, esi_number, phone_number,
  offboarding_status, resignation_date, last_working_day, exit_date, exit_reason, notice_period_days, first_login_at
) VALUES (
  '20000000-0000-4000-8000-000000000305', '30000000-0000-4000-8000-000000000305', 'Pranav Hegde', 'pranav.hegde@kirotech.in', 'KRO-305', '10000000-0000-4000-8000-000000000003',
  '20000000-0000-4000-8000-000000000013', '20000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001',
  '2024-06-01', true, 'active', 20000, true, true,
  true, 0, 'UIPPH2345G', '101004561305', '31001234567890305', '+91 9845012425',
  'active', NULL, NULL, NULL, NULL, 60, now()
) ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  email = EXCLUDED.email,
  employee_code = EXCLUDED.employee_code,
  team_id = EXCLUDED.team_id,
  reporting_manager_id = EXCLUDED.reporting_manager_id,
  skip_level_manager_id = EXCLUDED.skip_level_manager_id,
  hr_contact_id = EXCLUDED.hr_contact_id,
  base_salary = EXCLUDED.base_salary,
  is_pf_eligible = EXCLUDED.is_pf_eligible,
  pf_capped = EXCLUDED.pf_capped,
  is_esi_eligible = EXCLUDED.is_esi_eligible,
  monthly_tds = EXCLUDED.monthly_tds,
  pan = EXCLUDED.pan,
  uan = EXCLUDED.uan,
  esi_number = EXCLUDED.esi_number,
  phone_number = EXCLUDED.phone_number,
  offboarding_status = EXCLUDED.offboarding_status,
  resignation_date = EXCLUDED.resignation_date,
  last_working_day = EXCLUDED.last_working_day,
  exit_date = EXCLUDED.exit_date,
  exit_reason = EXCLUDED.exit_reason,
  notice_period_days = EXCLUDED.notice_period_days,
  active = EXCLUDED.active,
  status = EXCLUDED.status,
  first_login_at = EXCLUDED.first_login_at;
INSERT INTO public.employees (
  id, user_id, name, email, employee_code, team_id,
  reporting_manager_id, skip_level_manager_id, hr_contact_id,
  join_date, active, status, base_salary, is_pf_eligible, pf_capped,
  is_esi_eligible, monthly_tds, pan, uan, esi_number, phone_number,
  offboarding_status, resignation_date, last_working_day, exit_date, exit_reason, notice_period_days, first_login_at
) VALUES (
  '20000000-0000-4000-8000-000000000401', '30000000-0000-4000-8000-000000000401', 'Aishwarya Nair', 'aishwarya.nair@kirotech.in', 'KRO-401', '10000000-0000-4000-8000-000000000004',
  '20000000-0000-4000-8000-000000000014', '20000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001',
  '2024-01-05', true, 'active', 55000, true, true,
  false, 1500, 'VJQAN6789H', '101004561401', NULL, '+91 9845012431',
  'active', NULL, NULL, NULL, NULL, 60, now()
) ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  email = EXCLUDED.email,
  employee_code = EXCLUDED.employee_code,
  team_id = EXCLUDED.team_id,
  reporting_manager_id = EXCLUDED.reporting_manager_id,
  skip_level_manager_id = EXCLUDED.skip_level_manager_id,
  hr_contact_id = EXCLUDED.hr_contact_id,
  base_salary = EXCLUDED.base_salary,
  is_pf_eligible = EXCLUDED.is_pf_eligible,
  pf_capped = EXCLUDED.pf_capped,
  is_esi_eligible = EXCLUDED.is_esi_eligible,
  monthly_tds = EXCLUDED.monthly_tds,
  pan = EXCLUDED.pan,
  uan = EXCLUDED.uan,
  esi_number = EXCLUDED.esi_number,
  phone_number = EXCLUDED.phone_number,
  offboarding_status = EXCLUDED.offboarding_status,
  resignation_date = EXCLUDED.resignation_date,
  last_working_day = EXCLUDED.last_working_day,
  exit_date = EXCLUDED.exit_date,
  exit_reason = EXCLUDED.exit_reason,
  notice_period_days = EXCLUDED.notice_period_days,
  active = EXCLUDED.active,
  status = EXCLUDED.status,
  first_login_at = EXCLUDED.first_login_at;
INSERT INTO public.employees (
  id, user_id, name, email, employee_code, team_id,
  reporting_manager_id, skip_level_manager_id, hr_contact_id,
  join_date, active, status, base_salary, is_pf_eligible, pf_capped,
  is_esi_eligible, monthly_tds, pan, uan, esi_number, phone_number,
  offboarding_status, resignation_date, last_working_day, exit_date, exit_reason, notice_period_days, first_login_at
) VALUES (
  '20000000-0000-4000-8000-000000000402', '30000000-0000-4000-8000-000000000402', 'Rahul Deshmukh', 'rahul.deshmukh@kirotech.in', 'KRO-402', '10000000-0000-4000-8000-000000000004',
  '20000000-0000-4000-8000-000000000014', '20000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001',
  '2024-02-15', true, 'active', 45000, true, true,
  false, 800, 'WKBRD0123I', '101004561402', NULL, '+91 9845012432',
  'settlement_drafted', '2026-08-20', '2026-08-31', '2026-08-31', 'Higher education', 60, now()
) ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  email = EXCLUDED.email,
  employee_code = EXCLUDED.employee_code,
  team_id = EXCLUDED.team_id,
  reporting_manager_id = EXCLUDED.reporting_manager_id,
  skip_level_manager_id = EXCLUDED.skip_level_manager_id,
  hr_contact_id = EXCLUDED.hr_contact_id,
  base_salary = EXCLUDED.base_salary,
  is_pf_eligible = EXCLUDED.is_pf_eligible,
  pf_capped = EXCLUDED.pf_capped,
  is_esi_eligible = EXCLUDED.is_esi_eligible,
  monthly_tds = EXCLUDED.monthly_tds,
  pan = EXCLUDED.pan,
  uan = EXCLUDED.uan,
  esi_number = EXCLUDED.esi_number,
  phone_number = EXCLUDED.phone_number,
  offboarding_status = EXCLUDED.offboarding_status,
  resignation_date = EXCLUDED.resignation_date,
  last_working_day = EXCLUDED.last_working_day,
  exit_date = EXCLUDED.exit_date,
  exit_reason = EXCLUDED.exit_reason,
  notice_period_days = EXCLUDED.notice_period_days,
  active = EXCLUDED.active,
  status = EXCLUDED.status,
  first_login_at = EXCLUDED.first_login_at;
INSERT INTO public.employees (
  id, user_id, name, email, employee_code, team_id,
  reporting_manager_id, skip_level_manager_id, hr_contact_id,
  join_date, active, status, base_salary, is_pf_eligible, pf_capped,
  is_esi_eligible, monthly_tds, pan, uan, esi_number, phone_number,
  offboarding_status, resignation_date, last_working_day, exit_date, exit_reason, notice_period_days, first_login_at
) VALUES (
  '20000000-0000-4000-8000-000000000403', '30000000-0000-4000-8000-000000000403', 'Tanya Kapoor', 'tanya.kapoor@kirotech.in', 'KRO-403', '10000000-0000-4000-8000-000000000004',
  '20000000-0000-4000-8000-000000000014', '20000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001',
  '2024-03-10', true, 'active', 35000, true, true,
  false, 200, 'XLCTK4567J', '101004561403', NULL, '+91 9845012433',
  'clearance_pending', '2026-07-15', '2026-09-15', '2026-09-15', 'Relocating to home town', 60, now()
) ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  email = EXCLUDED.email,
  employee_code = EXCLUDED.employee_code,
  team_id = EXCLUDED.team_id,
  reporting_manager_id = EXCLUDED.reporting_manager_id,
  skip_level_manager_id = EXCLUDED.skip_level_manager_id,
  hr_contact_id = EXCLUDED.hr_contact_id,
  base_salary = EXCLUDED.base_salary,
  is_pf_eligible = EXCLUDED.is_pf_eligible,
  pf_capped = EXCLUDED.pf_capped,
  is_esi_eligible = EXCLUDED.is_esi_eligible,
  monthly_tds = EXCLUDED.monthly_tds,
  pan = EXCLUDED.pan,
  uan = EXCLUDED.uan,
  esi_number = EXCLUDED.esi_number,
  phone_number = EXCLUDED.phone_number,
  offboarding_status = EXCLUDED.offboarding_status,
  resignation_date = EXCLUDED.resignation_date,
  last_working_day = EXCLUDED.last_working_day,
  exit_date = EXCLUDED.exit_date,
  exit_reason = EXCLUDED.exit_reason,
  notice_period_days = EXCLUDED.notice_period_days,
  active = EXCLUDED.active,
  status = EXCLUDED.status,
  first_login_at = EXCLUDED.first_login_at;
INSERT INTO public.employees (
  id, user_id, name, email, employee_code, team_id,
  reporting_manager_id, skip_level_manager_id, hr_contact_id,
  join_date, active, status, base_salary, is_pf_eligible, pf_capped,
  is_esi_eligible, monthly_tds, pan, uan, esi_number, phone_number,
  offboarding_status, resignation_date, last_working_day, exit_date, exit_reason, notice_period_days, first_login_at
) VALUES (
  '20000000-0000-4000-8000-000000000404', '30000000-0000-4000-8000-000000000404', 'Harish Pillai', 'harish.pillai@kirotech.in', 'KRO-404', '10000000-0000-4000-8000-000000000004',
  '20000000-0000-4000-8000-000000000014', '20000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001',
  '2020-01-15', false, 'inactive', 50000, true, true,
  false, 0, 'YMDHP8901K', '101004561404', NULL, '+91 9845012434',
  'settled_and_archived', '2026-04-30', '2026-06-30', '2026-06-30', 'Personal sabbatical', 60, now()
) ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  email = EXCLUDED.email,
  employee_code = EXCLUDED.employee_code,
  team_id = EXCLUDED.team_id,
  reporting_manager_id = EXCLUDED.reporting_manager_id,
  skip_level_manager_id = EXCLUDED.skip_level_manager_id,
  hr_contact_id = EXCLUDED.hr_contact_id,
  base_salary = EXCLUDED.base_salary,
  is_pf_eligible = EXCLUDED.is_pf_eligible,
  pf_capped = EXCLUDED.pf_capped,
  is_esi_eligible = EXCLUDED.is_esi_eligible,
  monthly_tds = EXCLUDED.monthly_tds,
  pan = EXCLUDED.pan,
  uan = EXCLUDED.uan,
  esi_number = EXCLUDED.esi_number,
  phone_number = EXCLUDED.phone_number,
  offboarding_status = EXCLUDED.offboarding_status,
  resignation_date = EXCLUDED.resignation_date,
  last_working_day = EXCLUDED.last_working_day,
  exit_date = EXCLUDED.exit_date,
  exit_reason = EXCLUDED.exit_reason,
  notice_period_days = EXCLUDED.notice_period_days,
  active = EXCLUDED.active,
  status = EXCLUDED.status,
  first_login_at = EXCLUDED.first_login_at;
INSERT INTO public.employees (
  id, user_id, name, email, employee_code, team_id,
  reporting_manager_id, skip_level_manager_id, hr_contact_id,
  join_date, active, status, base_salary, is_pf_eligible, pf_capped,
  is_esi_eligible, monthly_tds, pan, uan, esi_number, phone_number,
  offboarding_status, resignation_date, last_working_day, exit_date, exit_reason, notice_period_days, first_login_at
) VALUES (
  '20000000-0000-4000-8000-000000000405', '30000000-0000-4000-8000-000000000405', 'Neha Gokhale', 'neha.gokhale@kirotech.in', 'KRO-405', '10000000-0000-4000-8000-000000000004',
  '20000000-0000-4000-8000-000000000014', '20000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001',
  '2024-06-01', true, 'active', 19000, true, true,
  true, 0, 'ZNEGN2345L', '101004561405', '31001234567890405', '+91 9845012435',
  'active', NULL, NULL, NULL, NULL, 60, now()
) ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  email = EXCLUDED.email,
  employee_code = EXCLUDED.employee_code,
  team_id = EXCLUDED.team_id,
  reporting_manager_id = EXCLUDED.reporting_manager_id,
  skip_level_manager_id = EXCLUDED.skip_level_manager_id,
  hr_contact_id = EXCLUDED.hr_contact_id,
  base_salary = EXCLUDED.base_salary,
  is_pf_eligible = EXCLUDED.is_pf_eligible,
  pf_capped = EXCLUDED.pf_capped,
  is_esi_eligible = EXCLUDED.is_esi_eligible,
  monthly_tds = EXCLUDED.monthly_tds,
  pan = EXCLUDED.pan,
  uan = EXCLUDED.uan,
  esi_number = EXCLUDED.esi_number,
  phone_number = EXCLUDED.phone_number,
  offboarding_status = EXCLUDED.offboarding_status,
  resignation_date = EXCLUDED.resignation_date,
  last_working_day = EXCLUDED.last_working_day,
  exit_date = EXCLUDED.exit_date,
  exit_reason = EXCLUDED.exit_reason,
  notice_period_days = EXCLUDED.notice_period_days,
  active = EXCLUDED.active,
  status = EXCLUDED.status,
  first_login_at = EXCLUDED.first_login_at;

-- 5. Link Teams to Team Leads
UPDATE public.teams SET lead_employee_id = '20000000-0000-4000-8000-000000000011' WHERE id = '10000000-0000-4000-8000-000000000001';
UPDATE public.teams SET lead_employee_id = '20000000-0000-4000-8000-000000000012' WHERE id = '10000000-0000-4000-8000-000000000002';
UPDATE public.teams SET lead_employee_id = '20000000-0000-4000-8000-000000000013' WHERE id = '10000000-0000-4000-8000-000000000003';
UPDATE public.teams SET lead_employee_id = '20000000-0000-4000-8000-000000000014' WHERE id = '10000000-0000-4000-8000-000000000004';

-- 6. Manager Teams Mapping (1 Manager -> 4 Teams)
INSERT INTO public.manager_teams (manager_employee_id, team_id)
VALUES ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001')
ON CONFLICT (manager_employee_id, team_id) DO NOTHING;
INSERT INTO public.manager_teams (manager_employee_id, team_id)
VALUES ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000002')
ON CONFLICT (manager_employee_id, team_id) DO NOTHING;
INSERT INTO public.manager_teams (manager_employee_id, team_id)
VALUES ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000003')
ON CONFLICT (manager_employee_id, team_id) DO NOTHING;
INSERT INTO public.manager_teams (manager_employee_id, team_id)
VALUES ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000004')
ON CONFLICT (manager_employee_id, team_id) DO NOTHING;

-- 7. User Roles
INSERT INTO public.user_roles (user_id, role)
VALUES ('30000000-0000-4000-8000-000000000001', 'hr_admin')
ON CONFLICT (user_id, role) DO NOTHING;
INSERT INTO public.user_roles (user_id, role)
VALUES ('30000000-0000-4000-8000-000000000002', 'manager')
ON CONFLICT (user_id, role) DO NOTHING;
INSERT INTO public.user_roles (user_id, role)
VALUES ('30000000-0000-4000-8000-000000000011', 'team_lead')
ON CONFLICT (user_id, role) DO NOTHING;
INSERT INTO public.user_roles (user_id, role)
VALUES ('30000000-0000-4000-8000-000000000012', 'team_lead')
ON CONFLICT (user_id, role) DO NOTHING;
INSERT INTO public.user_roles (user_id, role)
VALUES ('30000000-0000-4000-8000-000000000013', 'team_lead')
ON CONFLICT (user_id, role) DO NOTHING;
INSERT INTO public.user_roles (user_id, role)
VALUES ('30000000-0000-4000-8000-000000000014', 'team_lead')
ON CONFLICT (user_id, role) DO NOTHING;
INSERT INTO public.user_roles (user_id, role)
VALUES ('30000000-0000-4000-8000-000000000101', 'employee')
ON CONFLICT (user_id, role) DO NOTHING;
INSERT INTO public.user_roles (user_id, role)
VALUES ('30000000-0000-4000-8000-000000000102', 'employee')
ON CONFLICT (user_id, role) DO NOTHING;
INSERT INTO public.user_roles (user_id, role)
VALUES ('30000000-0000-4000-8000-000000000103', 'employee')
ON CONFLICT (user_id, role) DO NOTHING;
INSERT INTO public.user_roles (user_id, role)
VALUES ('30000000-0000-4000-8000-000000000104', 'employee')
ON CONFLICT (user_id, role) DO NOTHING;
INSERT INTO public.user_roles (user_id, role)
VALUES ('30000000-0000-4000-8000-000000000105', 'employee')
ON CONFLICT (user_id, role) DO NOTHING;
INSERT INTO public.user_roles (user_id, role)
VALUES ('30000000-0000-4000-8000-000000000201', 'employee')
ON CONFLICT (user_id, role) DO NOTHING;
INSERT INTO public.user_roles (user_id, role)
VALUES ('30000000-0000-4000-8000-000000000202', 'employee')
ON CONFLICT (user_id, role) DO NOTHING;
INSERT INTO public.user_roles (user_id, role)
VALUES ('30000000-0000-4000-8000-000000000203', 'employee')
ON CONFLICT (user_id, role) DO NOTHING;
INSERT INTO public.user_roles (user_id, role)
VALUES ('30000000-0000-4000-8000-000000000204', 'employee')
ON CONFLICT (user_id, role) DO NOTHING;
INSERT INTO public.user_roles (user_id, role)
VALUES ('30000000-0000-4000-8000-000000000205', 'employee')
ON CONFLICT (user_id, role) DO NOTHING;
INSERT INTO public.user_roles (user_id, role)
VALUES ('30000000-0000-4000-8000-000000000301', 'employee')
ON CONFLICT (user_id, role) DO NOTHING;
INSERT INTO public.user_roles (user_id, role)
VALUES ('30000000-0000-4000-8000-000000000302', 'employee')
ON CONFLICT (user_id, role) DO NOTHING;
INSERT INTO public.user_roles (user_id, role)
VALUES ('30000000-0000-4000-8000-000000000303', 'employee')
ON CONFLICT (user_id, role) DO NOTHING;
INSERT INTO public.user_roles (user_id, role)
VALUES ('30000000-0000-4000-8000-000000000304', 'employee')
ON CONFLICT (user_id, role) DO NOTHING;
INSERT INTO public.user_roles (user_id, role)
VALUES ('30000000-0000-4000-8000-000000000305', 'employee')
ON CONFLICT (user_id, role) DO NOTHING;
INSERT INTO public.user_roles (user_id, role)
VALUES ('30000000-0000-4000-8000-000000000401', 'employee')
ON CONFLICT (user_id, role) DO NOTHING;
INSERT INTO public.user_roles (user_id, role)
VALUES ('30000000-0000-4000-8000-000000000402', 'employee')
ON CONFLICT (user_id, role) DO NOTHING;
INSERT INTO public.user_roles (user_id, role)
VALUES ('30000000-0000-4000-8000-000000000403', 'employee')
ON CONFLICT (user_id, role) DO NOTHING;
INSERT INTO public.user_roles (user_id, role)
VALUES ('30000000-0000-4000-8000-000000000404', 'employee')
ON CONFLICT (user_id, role) DO NOTHING;
INSERT INTO public.user_roles (user_id, role)
VALUES ('30000000-0000-4000-8000-000000000405', 'employee')
ON CONFLICT (user_id, role) DO NOTHING;

-- 8. Statutory Salary Rules
INSERT INTO public.salary_rules (
  id, team_id, standard_days_per_period, cl_monthly_allowance, late_arrivals_per_lop,
  basic_percentage, pt_amount, pt_threshold_gross, max_cl_carry_forward,
  pf_rate_percentage, pf_wage_ceiling, esi_rate_percentage, esi_wage_ceiling,
  week_off_pattern, custom_week_off_days
) VALUES (
  '60000000-0000-4000-8000-000000000001', NULL, 30,
  1, 4, 50,
  200, 15000, 3,
  12, 15000, 0.75,
  21000, 'five_day', ARRAY[0,6]
) ON CONFLICT (id) DO UPDATE SET
  cl_monthly_allowance = EXCLUDED.cl_monthly_allowance,
  late_arrivals_per_lop = EXCLUDED.late_arrivals_per_lop,
  basic_percentage = EXCLUDED.basic_percentage,
  pt_amount = EXCLUDED.pt_amount,
  pf_rate_percentage = EXCLUDED.pf_rate_percentage,
  pf_wage_ceiling = EXCLUDED.pf_wage_ceiling;
INSERT INTO public.salary_rules (
  id, team_id, standard_days_per_period, cl_monthly_allowance, late_arrivals_per_lop,
  basic_percentage, pt_amount, pt_threshold_gross, max_cl_carry_forward,
  pf_rate_percentage, pf_wage_ceiling, esi_rate_percentage, esi_wage_ceiling,
  week_off_pattern, custom_week_off_days
) VALUES (
  '60000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000003', NULL,
  1.5, 3, NULL,
  NULL, NULL, 5,
  NULL, NULL, NULL,
  NULL, NULL, NULL
) ON CONFLICT (id) DO UPDATE SET
  cl_monthly_allowance = EXCLUDED.cl_monthly_allowance,
  late_arrivals_per_lop = EXCLUDED.late_arrivals_per_lop,
  basic_percentage = EXCLUDED.basic_percentage,
  pt_amount = EXCLUDED.pt_amount,
  pf_rate_percentage = EXCLUDED.pf_rate_percentage,
  pf_wage_ceiling = EXCLUDED.pf_wage_ceiling;

-- 9. Leave Rules & Accruals
INSERT INTO public.leave_rules (id, code_id, team_id, monthly_allowance, annual_quota, max_carry_forward, requires_balance_check, policy_warning_threshold)
VALUES ('70000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000004', NULL, 1, 12, 3, true, NULL)
ON CONFLICT (id) DO UPDATE SET monthly_allowance = EXCLUDED.monthly_allowance, max_carry_forward = EXCLUDED.max_carry_forward, policy_warning_threshold = EXCLUDED.policy_warning_threshold;
INSERT INTO public.leave_rules (id, code_id, team_id, monthly_allowance, annual_quota, max_carry_forward, requires_balance_check, policy_warning_threshold)
VALUES ('70000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000010', NULL, 0.5, 6, 0, true, NULL)
ON CONFLICT (id) DO UPDATE SET monthly_allowance = EXCLUDED.monthly_allowance, max_carry_forward = EXCLUDED.max_carry_forward, policy_warning_threshold = EXCLUDED.policy_warning_threshold;
INSERT INTO public.leave_rules (id, code_id, team_id, monthly_allowance, annual_quota, max_carry_forward, requires_balance_check, policy_warning_threshold)
VALUES ('70000000-0000-4000-8000-000000000003', '40000000-0000-4000-8000-000000000011', NULL, 1.5, 18, 15, true, NULL)
ON CONFLICT (id) DO UPDATE SET monthly_allowance = EXCLUDED.monthly_allowance, max_carry_forward = EXCLUDED.max_carry_forward, policy_warning_threshold = EXCLUDED.policy_warning_threshold;
INSERT INTO public.leave_rules (id, code_id, team_id, monthly_allowance, annual_quota, max_carry_forward, requires_balance_check, policy_warning_threshold)
VALUES ('70000000-0000-4000-8000-000000000004', '40000000-0000-4000-8000-000000000005', NULL, 0, NULL, 0, false, 4)
ON CONFLICT (id) DO UPDATE SET monthly_allowance = EXCLUDED.monthly_allowance, max_carry_forward = EXCLUDED.max_carry_forward, policy_warning_threshold = EXCLUDED.policy_warning_threshold;
INSERT INTO public.leave_rules (id, code_id, team_id, monthly_allowance, annual_quota, max_carry_forward, requires_balance_check, policy_warning_threshold)
VALUES ('70000000-0000-4000-8000-000000000005', '40000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000003', 1.5, 18, 5, true, NULL)
ON CONFLICT (id) DO UPDATE SET monthly_allowance = EXCLUDED.monthly_allowance, max_carry_forward = EXCLUDED.max_carry_forward, policy_warning_threshold = EXCLUDED.policy_warning_threshold;

-- 10. Approval Chains & Stages
INSERT INTO public.approval_chains (id, code_id, team_id)
VALUES ('50000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000004', NULL)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.approval_chains (id, code_id, team_id)
VALUES ('50000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000001')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.approval_chains (id, code_id, team_id)
VALUES ('50000000-0000-4000-8000-000000000003', '40000000-0000-4000-8000-000000000010', NULL)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.approval_chains (id, code_id, team_id)
VALUES ('50000000-0000-4000-8000-000000000004', '40000000-0000-4000-8000-000000000011', NULL)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.approval_chain_stages (id, chain_id, stage_order, approver_role, timeout_days)
VALUES ('80000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000001', 1, 'team_lead', 2)
ON CONFLICT (id) DO UPDATE SET timeout_days = EXCLUDED.timeout_days;
INSERT INTO public.approval_chain_stages (id, chain_id, stage_order, approver_role, timeout_days)
VALUES ('80000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000001', 2, 'manager', NULL)
ON CONFLICT (id) DO UPDATE SET timeout_days = EXCLUDED.timeout_days;
INSERT INTO public.approval_chain_stages (id, chain_id, stage_order, approver_role, timeout_days)
VALUES ('80000000-0000-4000-8000-000000000011', '50000000-0000-4000-8000-000000000002', 1, 'team_lead', 1)
ON CONFLICT (id) DO UPDATE SET timeout_days = EXCLUDED.timeout_days;
INSERT INTO public.approval_chain_stages (id, chain_id, stage_order, approver_role, timeout_days)
VALUES ('80000000-0000-4000-8000-000000000012', '50000000-0000-4000-8000-000000000002', 2, 'hr_admin', NULL)
ON CONFLICT (id) DO UPDATE SET timeout_days = EXCLUDED.timeout_days;
INSERT INTO public.approval_chain_stages (id, chain_id, stage_order, approver_role, timeout_days)
VALUES ('80000000-0000-4000-8000-000000000021', '50000000-0000-4000-8000-000000000003', 1, 'team_lead', 2)
ON CONFLICT (id) DO UPDATE SET timeout_days = EXCLUDED.timeout_days;
INSERT INTO public.approval_chain_stages (id, chain_id, stage_order, approver_role, timeout_days)
VALUES ('80000000-0000-4000-8000-000000000022', '50000000-0000-4000-8000-000000000003', 2, 'manager', NULL)
ON CONFLICT (id) DO UPDATE SET timeout_days = EXCLUDED.timeout_days;
INSERT INTO public.approval_chain_stages (id, chain_id, stage_order, approver_role, timeout_days)
VALUES ('80000000-0000-4000-8000-000000000031', '50000000-0000-4000-8000-000000000004', 1, 'team_lead', 3)
ON CONFLICT (id) DO UPDATE SET timeout_days = EXCLUDED.timeout_days;
INSERT INTO public.approval_chain_stages (id, chain_id, stage_order, approver_role, timeout_days)
VALUES ('80000000-0000-4000-8000-000000000032', '50000000-0000-4000-8000-000000000004', 2, 'manager', NULL)
ON CONFLICT (id) DO UPDATE SET timeout_days = EXCLUDED.timeout_days;

-- 11. Company Holidays (2026)
INSERT INTO public.company_holidays (id, name, date, is_optional, year)
VALUES ('90000000-0000-4000-8000-000000000001', 'Republic Day', '2026-01-26', false, 2026)
ON CONFLICT (date) DO UPDATE SET name = EXCLUDED.name, is_optional = EXCLUDED.is_optional;
INSERT INTO public.company_holidays (id, name, date, is_optional, year)
VALUES ('90000000-0000-4000-8000-000000000002', 'Holi', '2026-03-03', false, 2026)
ON CONFLICT (date) DO UPDATE SET name = EXCLUDED.name, is_optional = EXCLUDED.is_optional;
INSERT INTO public.company_holidays (id, name, date, is_optional, year)
VALUES ('90000000-0000-4000-8000-000000000003', 'Ugadi / Gudi Padwa', '2026-03-19', true, 2026)
ON CONFLICT (date) DO UPDATE SET name = EXCLUDED.name, is_optional = EXCLUDED.is_optional;
INSERT INTO public.company_holidays (id, name, date, is_optional, year)
VALUES ('90000000-0000-4000-8000-000000000004', 'May Day', '2026-05-01', false, 2026)
ON CONFLICT (date) DO UPDATE SET name = EXCLUDED.name, is_optional = EXCLUDED.is_optional;
INSERT INTO public.company_holidays (id, name, date, is_optional, year)
VALUES ('90000000-0000-4000-8000-000000000005', 'Independence Day', '2026-08-15', false, 2026)
ON CONFLICT (date) DO UPDATE SET name = EXCLUDED.name, is_optional = EXCLUDED.is_optional;
INSERT INTO public.company_holidays (id, name, date, is_optional, year)
VALUES ('90000000-0000-4000-8000-000000000006', 'Ganesh Chaturthi', '2026-09-14', true, 2026)
ON CONFLICT (date) DO UPDATE SET name = EXCLUDED.name, is_optional = EXCLUDED.is_optional;
INSERT INTO public.company_holidays (id, name, date, is_optional, year)
VALUES ('90000000-0000-4000-8000-000000000007', 'Mahatma Gandhi Jayanti', '2026-10-02', false, 2026)
ON CONFLICT (date) DO UPDATE SET name = EXCLUDED.name, is_optional = EXCLUDED.is_optional;
INSERT INTO public.company_holidays (id, name, date, is_optional, year)
VALUES ('90000000-0000-4000-8000-000000000008', 'Dussehra (Maha Navami / Vijayadashami)', '2026-10-20', false, 2026)
ON CONFLICT (date) DO UPDATE SET name = EXCLUDED.name, is_optional = EXCLUDED.is_optional;
INSERT INTO public.company_holidays (id, name, date, is_optional, year)
VALUES ('90000000-0000-4000-8000-000000000009', 'Kannada Rajyotsava', '2026-11-01', false, 2026)
ON CONFLICT (date) DO UPDATE SET name = EXCLUDED.name, is_optional = EXCLUDED.is_optional;
INSERT INTO public.company_holidays (id, name, date, is_optional, year)
VALUES ('90000000-0000-4000-8000-000000000010', 'Diwali (Deepavali / Lakshmi Puja)', '2026-11-08', false, 2026)
ON CONFLICT (date) DO UPDATE SET name = EXCLUDED.name, is_optional = EXCLUDED.is_optional;
INSERT INTO public.company_holidays (id, name, date, is_optional, year)
VALUES ('90000000-0000-4000-8000-000000000011', 'Christmas', '2026-12-25', false, 2026)
ON CONFLICT (date) DO UPDATE SET name = EXCLUDED.name, is_optional = EXCLUDED.is_optional;

-- 12. Cumulative Leave Balances (2026)
INSERT INTO public.leave_balances (id, employee_id, year, carried_forward_days, accrued_days, used_days, code_id)
VALUES ('a0000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 2026, 3, 9, 0, '40000000-0000-4000-8000-000000000004')
ON CONFLICT (id) DO UPDATE SET carried_forward_days = EXCLUDED.carried_forward_days, accrued_days = EXCLUDED.accrued_days, used_days = EXCLUDED.used_days;
INSERT INTO public.leave_balances (id, employee_id, year, carried_forward_days, accrued_days, used_days, code_id)
VALUES ('a0000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000002', 2026, 3, 9, 1, '40000000-0000-4000-8000-000000000004')
ON CONFLICT (id) DO UPDATE SET carried_forward_days = EXCLUDED.carried_forward_days, accrued_days = EXCLUDED.accrued_days, used_days = EXCLUDED.used_days;
INSERT INTO public.leave_balances (id, employee_id, year, carried_forward_days, accrued_days, used_days, code_id)
VALUES ('a0000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000011', 2026, 3, 9, 2, '40000000-0000-4000-8000-000000000004')
ON CONFLICT (id) DO UPDATE SET carried_forward_days = EXCLUDED.carried_forward_days, accrued_days = EXCLUDED.accrued_days, used_days = EXCLUDED.used_days;
INSERT INTO public.leave_balances (id, employee_id, year, carried_forward_days, accrued_days, used_days, code_id)
VALUES ('a0000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000012', 2026, 3, 9, 3, '40000000-0000-4000-8000-000000000004')
ON CONFLICT (id) DO UPDATE SET carried_forward_days = EXCLUDED.carried_forward_days, accrued_days = EXCLUDED.accrued_days, used_days = EXCLUDED.used_days;
INSERT INTO public.leave_balances (id, employee_id, year, carried_forward_days, accrued_days, used_days, code_id)
VALUES ('a0000000-0000-4000-8000-000000000005', '20000000-0000-4000-8000-000000000013', 2026, 3, 9, 0, '40000000-0000-4000-8000-000000000004')
ON CONFLICT (id) DO UPDATE SET carried_forward_days = EXCLUDED.carried_forward_days, accrued_days = EXCLUDED.accrued_days, used_days = EXCLUDED.used_days;
INSERT INTO public.leave_balances (id, employee_id, year, carried_forward_days, accrued_days, used_days, code_id)
VALUES ('a0000000-0000-4000-8000-000000000006', '20000000-0000-4000-8000-000000000014', 2026, 3, 9, 1, '40000000-0000-4000-8000-000000000004')
ON CONFLICT (id) DO UPDATE SET carried_forward_days = EXCLUDED.carried_forward_days, accrued_days = EXCLUDED.accrued_days, used_days = EXCLUDED.used_days;
INSERT INTO public.leave_balances (id, employee_id, year, carried_forward_days, accrued_days, used_days, code_id)
VALUES ('a0000000-0000-4000-8000-000000000007', '20000000-0000-4000-8000-000000000101', 2026, 1, 9, 2, '40000000-0000-4000-8000-000000000004')
ON CONFLICT (id) DO UPDATE SET carried_forward_days = EXCLUDED.carried_forward_days, accrued_days = EXCLUDED.accrued_days, used_days = EXCLUDED.used_days;
INSERT INTO public.leave_balances (id, employee_id, year, carried_forward_days, accrued_days, used_days, code_id)
VALUES ('a0000000-0000-4000-8000-000000000008', '20000000-0000-4000-8000-000000000102', 2026, 2, 9, 3, '40000000-0000-4000-8000-000000000004')
ON CONFLICT (id) DO UPDATE SET carried_forward_days = EXCLUDED.carried_forward_days, accrued_days = EXCLUDED.accrued_days, used_days = EXCLUDED.used_days;
INSERT INTO public.leave_balances (id, employee_id, year, carried_forward_days, accrued_days, used_days, code_id)
VALUES ('a0000000-0000-4000-8000-000000000009', '20000000-0000-4000-8000-000000000103', 2026, 3, 9, 0, '40000000-0000-4000-8000-000000000004')
ON CONFLICT (id) DO UPDATE SET carried_forward_days = EXCLUDED.carried_forward_days, accrued_days = EXCLUDED.accrued_days, used_days = EXCLUDED.used_days;
INSERT INTO public.leave_balances (id, employee_id, year, carried_forward_days, accrued_days, used_days, code_id)
VALUES ('a0000000-0000-4000-8000-000000000010', '20000000-0000-4000-8000-000000000104', 2026, 1, 9, 1, '40000000-0000-4000-8000-000000000004')
ON CONFLICT (id) DO UPDATE SET carried_forward_days = EXCLUDED.carried_forward_days, accrued_days = EXCLUDED.accrued_days, used_days = EXCLUDED.used_days;
INSERT INTO public.leave_balances (id, employee_id, year, carried_forward_days, accrued_days, used_days, code_id)
VALUES ('a0000000-0000-4000-8000-000000000011', '20000000-0000-4000-8000-000000000105', 2026, 2, 9, 2, '40000000-0000-4000-8000-000000000004')
ON CONFLICT (id) DO UPDATE SET carried_forward_days = EXCLUDED.carried_forward_days, accrued_days = EXCLUDED.accrued_days, used_days = EXCLUDED.used_days;
INSERT INTO public.leave_balances (id, employee_id, year, carried_forward_days, accrued_days, used_days, code_id)
VALUES ('a0000000-0000-4000-8000-000000000012', '20000000-0000-4000-8000-000000000201', 2026, 3, 9, 3, '40000000-0000-4000-8000-000000000004')
ON CONFLICT (id) DO UPDATE SET carried_forward_days = EXCLUDED.carried_forward_days, accrued_days = EXCLUDED.accrued_days, used_days = EXCLUDED.used_days;
INSERT INTO public.leave_balances (id, employee_id, year, carried_forward_days, accrued_days, used_days, code_id)
VALUES ('a0000000-0000-4000-8000-000000000013', '20000000-0000-4000-8000-000000000202', 2026, 1, 9, 0, '40000000-0000-4000-8000-000000000004')
ON CONFLICT (id) DO UPDATE SET carried_forward_days = EXCLUDED.carried_forward_days, accrued_days = EXCLUDED.accrued_days, used_days = EXCLUDED.used_days;
INSERT INTO public.leave_balances (id, employee_id, year, carried_forward_days, accrued_days, used_days, code_id)
VALUES ('a0000000-0000-4000-8000-000000000014', '20000000-0000-4000-8000-000000000203', 2026, 2, 9, 1, '40000000-0000-4000-8000-000000000004')
ON CONFLICT (id) DO UPDATE SET carried_forward_days = EXCLUDED.carried_forward_days, accrued_days = EXCLUDED.accrued_days, used_days = EXCLUDED.used_days;
INSERT INTO public.leave_balances (id, employee_id, year, carried_forward_days, accrued_days, used_days, code_id)
VALUES ('a0000000-0000-4000-8000-000000000015', '20000000-0000-4000-8000-000000000204', 2026, 3, 9, 2, '40000000-0000-4000-8000-000000000004')
ON CONFLICT (id) DO UPDATE SET carried_forward_days = EXCLUDED.carried_forward_days, accrued_days = EXCLUDED.accrued_days, used_days = EXCLUDED.used_days;
INSERT INTO public.leave_balances (id, employee_id, year, carried_forward_days, accrued_days, used_days, code_id)
VALUES ('a0000000-0000-4000-8000-000000000016', '20000000-0000-4000-8000-000000000205', 2026, 1, 9, 3, '40000000-0000-4000-8000-000000000004')
ON CONFLICT (id) DO UPDATE SET carried_forward_days = EXCLUDED.carried_forward_days, accrued_days = EXCLUDED.accrued_days, used_days = EXCLUDED.used_days;
INSERT INTO public.leave_balances (id, employee_id, year, carried_forward_days, accrued_days, used_days, code_id)
VALUES ('a0000000-0000-4000-8000-000000000017', '20000000-0000-4000-8000-000000000301', 2026, 2, 9, 0, '40000000-0000-4000-8000-000000000004')
ON CONFLICT (id) DO UPDATE SET carried_forward_days = EXCLUDED.carried_forward_days, accrued_days = EXCLUDED.accrued_days, used_days = EXCLUDED.used_days;
INSERT INTO public.leave_balances (id, employee_id, year, carried_forward_days, accrued_days, used_days, code_id)
VALUES ('a0000000-0000-4000-8000-000000000018', '20000000-0000-4000-8000-000000000302', 2026, 3, 9, 1, '40000000-0000-4000-8000-000000000004')
ON CONFLICT (id) DO UPDATE SET carried_forward_days = EXCLUDED.carried_forward_days, accrued_days = EXCLUDED.accrued_days, used_days = EXCLUDED.used_days;
INSERT INTO public.leave_balances (id, employee_id, year, carried_forward_days, accrued_days, used_days, code_id)
VALUES ('a0000000-0000-4000-8000-000000000019', '20000000-0000-4000-8000-000000000303', 2026, 1, 9, 2, '40000000-0000-4000-8000-000000000004')
ON CONFLICT (id) DO UPDATE SET carried_forward_days = EXCLUDED.carried_forward_days, accrued_days = EXCLUDED.accrued_days, used_days = EXCLUDED.used_days;
INSERT INTO public.leave_balances (id, employee_id, year, carried_forward_days, accrued_days, used_days, code_id)
VALUES ('a0000000-0000-4000-8000-000000000020', '20000000-0000-4000-8000-000000000304', 2026, 2, 9, 3, '40000000-0000-4000-8000-000000000004')
ON CONFLICT (id) DO UPDATE SET carried_forward_days = EXCLUDED.carried_forward_days, accrued_days = EXCLUDED.accrued_days, used_days = EXCLUDED.used_days;
INSERT INTO public.leave_balances (id, employee_id, year, carried_forward_days, accrued_days, used_days, code_id)
VALUES ('a0000000-0000-4000-8000-000000000021', '20000000-0000-4000-8000-000000000305', 2026, 3, 9, 0, '40000000-0000-4000-8000-000000000004')
ON CONFLICT (id) DO UPDATE SET carried_forward_days = EXCLUDED.carried_forward_days, accrued_days = EXCLUDED.accrued_days, used_days = EXCLUDED.used_days;
INSERT INTO public.leave_balances (id, employee_id, year, carried_forward_days, accrued_days, used_days, code_id)
VALUES ('a0000000-0000-4000-8000-000000000022', '20000000-0000-4000-8000-000000000401', 2026, 1, 9, 1, '40000000-0000-4000-8000-000000000004')
ON CONFLICT (id) DO UPDATE SET carried_forward_days = EXCLUDED.carried_forward_days, accrued_days = EXCLUDED.accrued_days, used_days = EXCLUDED.used_days;
INSERT INTO public.leave_balances (id, employee_id, year, carried_forward_days, accrued_days, used_days, code_id)
VALUES ('a0000000-0000-4000-8000-000000000023', '20000000-0000-4000-8000-000000000402', 2026, 2, 9, 2, '40000000-0000-4000-8000-000000000004')
ON CONFLICT (id) DO UPDATE SET carried_forward_days = EXCLUDED.carried_forward_days, accrued_days = EXCLUDED.accrued_days, used_days = EXCLUDED.used_days;
INSERT INTO public.leave_balances (id, employee_id, year, carried_forward_days, accrued_days, used_days, code_id)
VALUES ('a0000000-0000-4000-8000-000000000024', '20000000-0000-4000-8000-000000000403', 2026, 3, 9, 3, '40000000-0000-4000-8000-000000000004')
ON CONFLICT (id) DO UPDATE SET carried_forward_days = EXCLUDED.carried_forward_days, accrued_days = EXCLUDED.accrued_days, used_days = EXCLUDED.used_days;
INSERT INTO public.leave_balances (id, employee_id, year, carried_forward_days, accrued_days, used_days, code_id)
VALUES ('a0000000-0000-4000-8000-000000000025', '20000000-0000-4000-8000-000000000404', 2026, 1, 9, 0, '40000000-0000-4000-8000-000000000004')
ON CONFLICT (id) DO UPDATE SET carried_forward_days = EXCLUDED.carried_forward_days, accrued_days = EXCLUDED.accrued_days, used_days = EXCLUDED.used_days;
INSERT INTO public.leave_balances (id, employee_id, year, carried_forward_days, accrued_days, used_days, code_id)
VALUES ('a0000000-0000-4000-8000-000000000026', '20000000-0000-4000-8000-000000000405', 2026, 2, 9, 1, '40000000-0000-4000-8000-000000000004')
ON CONFLICT (id) DO UPDATE SET carried_forward_days = EXCLUDED.carried_forward_days, accrued_days = EXCLUDED.accrued_days, used_days = EXCLUDED.used_days;

-- 13. Interactive Demo Attendance & Requests
INSERT INTO public.leave_requests (id, employee_id, code_id, date, note, chain_id, current_stage, status, visible_status, stage_entered_at)
VALUES ('c0000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000102', '40000000-0000-4000-8000-000000000004', '2026-09-26', 'Personal family commitment', '50000000-0000-4000-8000-000000000002', 1, 'pending', 'applied', '2026-09-20T09:00:00Z')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.leave_requests (id, employee_id, code_id, date, note, chain_id, current_stage, status, visible_status, stage_entered_at)
VALUES ('c0000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000101', '40000000-0000-4000-8000-000000000004', '2026-09-26', 'Family wedding attendance', '50000000-0000-4000-8000-000000000002', 2, 'pending', 'applied', '2026-09-20T11:00:00Z')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.leave_requests (id, employee_id, code_id, date, note, chain_id, current_stage, status, visible_status, stage_entered_at)
VALUES ('c0000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000103', '40000000-0000-4000-8000-000000000004', '2026-09-28', 'Extended travel', '50000000-0000-4000-8000-000000000002', 1, 'rejected', 'rejected', '2026-09-19T10:00:00Z')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.leave_requests (id, employee_id, code_id, date, note, chain_id, current_stage, status, visible_status, stage_entered_at)
VALUES ('c0000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000104', '40000000-0000-4000-8000-000000000004', '2026-09-23', 'Dentist appointment', '50000000-0000-4000-8000-000000000002', 1, 'withdrawn', 'withdrawn', '2026-09-19T09:00:00Z')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.leave_requests (id, employee_id, code_id, date, note, chain_id, current_stage, status, visible_status, stage_entered_at)
VALUES ('c0000000-0000-4000-8000-000000000005', '20000000-0000-4000-8000-000000000201', '40000000-0000-4000-8000-000000000004', '2026-09-19', 'Urgent administrative work', '50000000-0000-4000-8000-000000000001', 2, 'pending', 'applied', '2026-09-20T08:00:00Z')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.leave_requests (id, employee_id, code_id, date, note, chain_id, current_stage, status, visible_status, stage_entered_at)
VALUES ('c0000000-0000-4000-8000-000000000006', '20000000-0000-4000-8000-000000000101', '40000000-0000-4000-8000-000000000004', '2026-09-20', 'Attended family function', '50000000-0000-4000-8000-000000000002', 2, 'approved', 'approved', '2026-09-20T12:00:00Z')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.leave_request_events (id, request_id, stage_order, action, actor_employee_id, actor_role, comment)
VALUES ('d0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001', 1, 'applied', '20000000-0000-4000-8000-000000000102', 'employee', 'Applied for 1 day Casual Leave')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.leave_request_events (id, request_id, stage_order, action, actor_employee_id, actor_role, comment)
VALUES ('d0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000002', 1, 'applied', '20000000-0000-4000-8000-000000000101', 'employee', 'Applied for 1 day Casual Leave')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.leave_request_events (id, request_id, stage_order, action, actor_employee_id, actor_role, comment)
VALUES ('d0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000002', 1, 'approved', '20000000-0000-4000-8000-000000000011', 'team_lead', 'Approved by Team Lead; escalated to Engineering Manager for final signoff.')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.leave_request_events (id, request_id, stage_order, action, actor_employee_id, actor_role, comment)
VALUES ('d0000000-0000-4000-8000-000000000004', 'c0000000-0000-4000-8000-000000000003', 1, 'applied', '20000000-0000-4000-8000-000000000103', 'employee', 'Applied for 1 day Casual Leave')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.leave_request_events (id, request_id, stage_order, action, actor_employee_id, actor_role, comment)
VALUES ('d0000000-0000-4000-8000-000000000005', 'c0000000-0000-4000-8000-000000000003', 1, 'rejected', '20000000-0000-4000-8000-000000000011', 'team_lead', 'Sprint release freeze window — critical deployment scheduled for this date.')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.leave_request_events (id, request_id, stage_order, action, actor_employee_id, actor_role, comment)
VALUES ('d0000000-0000-4000-8000-000000000006', 'c0000000-0000-4000-8000-000000000004', 1, 'applied', '20000000-0000-4000-8000-000000000104', 'employee', 'Applied for 1 day Casual Leave')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.leave_request_events (id, request_id, stage_order, action, actor_employee_id, actor_role, comment)
VALUES ('d0000000-0000-4000-8000-000000000007', 'c0000000-0000-4000-8000-000000000004', 1, 'withdrawn', '20000000-0000-4000-8000-000000000104', 'employee', 'Appointment rescheduled to weekend; withdrawing request.')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.leave_request_events (id, request_id, stage_order, action, actor_employee_id, actor_role, comment)
VALUES ('d0000000-0000-4000-8000-000000000008', 'c0000000-0000-4000-8000-000000000005', 1, 'applied', '20000000-0000-4000-8000-000000000201', 'employee', 'Applied for 1 day Casual Leave')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.leave_request_events (id, request_id, stage_order, action, actor_employee_id, actor_role, comment)
VALUES ('d0000000-0000-4000-8000-000000000009', 'c0000000-0000-4000-8000-000000000005', 1, 'auto_approved', 'null', 'team_lead', 'No decision within 2 day(s). Auto-escalated to Engineering Manager stage.')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.leave_request_events (id, request_id, stage_order, action, actor_employee_id, actor_role, comment)
VALUES ('d0000000-0000-4000-8000-000000000010', 'c0000000-0000-4000-8000-000000000006', 1, 'applied', '20000000-0000-4000-8000-000000000101', 'employee', 'Applied for 1 day Casual Leave')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.leave_request_events (id, request_id, stage_order, action, actor_employee_id, actor_role, comment)
VALUES ('d0000000-0000-4000-8000-000000000011', 'c0000000-0000-4000-8000-000000000006', 1, 'approved', '20000000-0000-4000-8000-000000000011', 'team_lead', 'Approved by Team Lead.')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.leave_request_events (id, request_id, stage_order, action, actor_employee_id, actor_role, comment)
VALUES ('d0000000-0000-4000-8000-000000000012', 'c0000000-0000-4000-8000-000000000006', 2, 'approved', '20000000-0000-4000-8000-000000000002', 'manager', 'Final approval granted.')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.attendance_entries (id, employee_id, date, code_id, approval_state, note, leave_request_id)
VALUES ('b0000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '2026-09-21', '40000000-0000-4000-8000-000000000001', 'approved', 'Office check-in (HR Ops)', NULL)
ON CONFLICT (employee_id, date, slot) DO UPDATE SET code_id = EXCLUDED.code_id, approval_state = EXCLUDED.approval_state, note = EXCLUDED.note, leave_request_id = EXCLUDED.leave_request_id;
INSERT INTO public.attendance_entries (id, employee_id, date, code_id, approval_state, note, leave_request_id)
VALUES ('b0000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000002', '2026-09-21', '40000000-0000-4000-8000-000000000001', 'approved', 'Executive sync & sprint reviews', NULL)
ON CONFLICT (employee_id, date, slot) DO UPDATE SET code_id = EXCLUDED.code_id, approval_state = EXCLUDED.approval_state, note = EXCLUDED.note, leave_request_id = EXCLUDED.leave_request_id;
INSERT INTO public.attendance_entries (id, employee_id, date, code_id, approval_state, note, leave_request_id)
VALUES ('b0000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000011', '2026-09-21', '40000000-0000-4000-8000-000000000005', 'approved', 'Remote sprint planning', NULL)
ON CONFLICT (employee_id, date, slot) DO UPDATE SET code_id = EXCLUDED.code_id, approval_state = EXCLUDED.approval_state, note = EXCLUDED.note, leave_request_id = EXCLUDED.leave_request_id;
INSERT INTO public.attendance_entries (id, employee_id, date, code_id, approval_state, note, leave_request_id)
VALUES ('b0000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000101', '2026-09-21', '40000000-0000-4000-8000-000000000001', 'approved', 'Onsite feature implementation', NULL)
ON CONFLICT (employee_id, date, slot) DO UPDATE SET code_id = EXCLUDED.code_id, approval_state = EXCLUDED.approval_state, note = EXCLUDED.note, leave_request_id = EXCLUDED.leave_request_id;
INSERT INTO public.attendance_entries (id, employee_id, date, code_id, approval_state, note, leave_request_id)
VALUES ('b0000000-0000-4000-8000-000000000011', '20000000-0000-4000-8000-000000000102', '2026-09-26', '40000000-0000-4000-8000-000000000004', 'applied', 'Personal family commitment', 'c0000000-0000-4000-8000-000000000001')
ON CONFLICT (employee_id, date, slot) DO UPDATE SET code_id = EXCLUDED.code_id, approval_state = EXCLUDED.approval_state, note = EXCLUDED.note, leave_request_id = EXCLUDED.leave_request_id;
INSERT INTO public.attendance_entries (id, employee_id, date, code_id, approval_state, note, leave_request_id)
VALUES ('b0000000-0000-4000-8000-000000000012', '20000000-0000-4000-8000-000000000101', '2026-09-20', '40000000-0000-4000-8000-000000000004', 'approved', 'Attended family function', 'c0000000-0000-4000-8000-000000000006')
ON CONFLICT (employee_id, date, slot) DO UPDATE SET code_id = EXCLUDED.code_id, approval_state = EXCLUDED.approval_state, note = EXCLUDED.note, leave_request_id = EXCLUDED.leave_request_id;
INSERT INTO public.attendance_entries (id, employee_id, date, code_id, approval_state, note, leave_request_id)
VALUES ('b0000000-0000-4000-8000-000000000013', '20000000-0000-4000-8000-000000000103', '2026-09-28', '40000000-0000-4000-8000-000000000004', 'rejected', 'Extended travel', 'c0000000-0000-4000-8000-000000000003')
ON CONFLICT (employee_id, date, slot) DO UPDATE SET code_id = EXCLUDED.code_id, approval_state = EXCLUDED.approval_state, note = EXCLUDED.note, leave_request_id = EXCLUDED.leave_request_id;
INSERT INTO public.attendance_entries (id, employee_id, date, code_id, approval_state, note, leave_request_id)
VALUES ('b0000000-0000-4000-8000-000000000014', '20000000-0000-4000-8000-000000000104', '2026-09-23', '40000000-0000-4000-8000-000000000004', 'withdrawn', 'Dentist appointment', 'c0000000-0000-4000-8000-000000000004')
ON CONFLICT (employee_id, date, slot) DO UPDATE SET code_id = EXCLUDED.code_id, approval_state = EXCLUDED.approval_state, note = EXCLUDED.note, leave_request_id = EXCLUDED.leave_request_id;
INSERT INTO public.attendance_entries (id, employee_id, date, code_id, approval_state, note, leave_request_id)
VALUES ('b0000000-0000-4000-8000-000000000015', '20000000-0000-4000-8000-000000000201', '2026-09-19', '40000000-0000-4000-8000-000000000004', 'applied', 'Urgent administrative work', 'c0000000-0000-4000-8000-000000000005')
ON CONFLICT (employee_id, date, slot) DO UPDATE SET code_id = EXCLUDED.code_id, approval_state = EXCLUDED.approval_state, note = EXCLUDED.note, leave_request_id = EXCLUDED.leave_request_id;

-- 14. F&F Settings & Checkpoint Catalog
INSERT INTO public.fnf_settings (id, default_notice_days, alumni_portal_days, encashment_divisor, encashment_wage_basis, gratuity_min_years, gratuity_statutory_cap, gratuity_days_multiplier, gratuity_month_divisor)
VALUES (1, 60, 180, 'fixed_30_days', 'basic_only', 5, 2000000, 15, 26)
ON CONFLICT (id) DO UPDATE SET default_notice_days = EXCLUDED.default_notice_days, encashment_divisor = EXCLUDED.encashment_divisor;
INSERT INTO public.clearance_checkpoints_catalog (id, title, department, sort_order, description)
VALUES ('70000000-0000-4000-8000-000000000001', 'IT Asset Return (Laptop, Monitor, Peripherals)', 'IT', 1, 'Ensure company laptop, charging brick, monitors, and security keys are surrendered in good working condition.')
ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, department = EXCLUDED.department, sort_order = EXCLUDED.sort_order;
INSERT INTO public.clearance_checkpoints_catalog (id, title, department, sort_order, description)
VALUES ('70000000-0000-4000-8000-000000000002', 'Identity & Access Revocation (Slack, GitHub, VPN, Email)', 'Security', 2, 'Revoke single sign-on tokens, VPN credentials, and sensitive internal repository access.')
ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, department = EXCLUDED.department, sort_order = EXCLUDED.sort_order;
INSERT INTO public.clearance_checkpoints_catalog (id, title, department, sort_order, description)
VALUES ('70000000-0000-4000-8000-000000000003', 'Finance Dues & Travel Expense Reconciliation', 'Finance', 3, 'Reconcile corporate card expenses, pending travel claims, and employee loan advances.')
ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, department = EXCLUDED.department, sort_order = EXCLUDED.sort_order;
INSERT INTO public.clearance_checkpoints_catalog (id, title, department, sort_order, description)
VALUES ('70000000-0000-4000-8000-000000000004', 'ID Card & Physical Access Badge Return', 'Operations', 4, 'Collect physical office RFID badge, pedestal keys, and parking access permit.')
ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, department = EXCLUDED.department, sort_order = EXCLUDED.sort_order;
INSERT INTO public.clearance_checkpoints_catalog (id, title, department, sort_order, description)
VALUES ('70000000-0000-4000-8000-000000000005', 'Knowledge Transfer & Project Documentation Handover', 'Engineering', 5, 'Signoff by Team Lead / Engineering Manager confirming clean repository handoff and sprint continuity.')
ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, department = EXCLUDED.department, sort_order = EXCLUDED.sort_order;

-- 15. F&F Settlements & Clearances
INSERT INTO public.fnf_settlements (
  id, employee_id, status, resignation_date, last_working_day, exit_reason,
  notice_required_days, notice_served_days, notice_shortfall_days, notice_recovery_amount, notice_waived,
  prorated_payable_days, prorated_salary_amount, encashed_days, leave_encashment_amount,
  gratuity_years, gratuity_amount, gratuity_waived, asset_recovery_amount, settlement_tds,
  gross_settlement, net_settlement, recovery_demand_amount, notes, settled_at
) VALUES (
  '80000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000404', 'settled', '2026-04-30', '2026-06-30', 'Personal sabbatical',
  60, 60, 0, 0, false,
  15, 25000, 8, 6666.67,
  6, 86538.46, false, 0, 2000,
  118205.13, 116205.13, 0, 'Clean 5+ year tenure completion. Gratuity computed under Payment of Gratuity Act, 1972.', '2026-06-30T17:00:00Z'
) ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, net_settlement = EXCLUDED.net_settlement, recovery_demand_amount = EXCLUDED.recovery_demand_amount;
INSERT INTO public.fnf_settlements (
  id, employee_id, status, resignation_date, last_working_day, exit_reason,
  notice_required_days, notice_served_days, notice_shortfall_days, notice_recovery_amount, notice_waived,
  prorated_payable_days, prorated_salary_amount, encashed_days, leave_encashment_amount,
  gratuity_years, gratuity_amount, gratuity_waived, asset_recovery_amount, settlement_tds,
  gross_settlement, net_settlement, recovery_demand_amount, notes, settled_at
) VALUES (
  '80000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000402', 'draft', '2026-08-20', '2026-08-31', 'Higher education',
  60, 12, 48, 20000, true,
  12, 18000, 2, 1500,
  1.5, 0, false, 2500, 0,
  19500, 0, 3000, 'Drafted settlement with net recovery demand due to notice shortfall and asset damage.', NULL
) ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, net_settlement = EXCLUDED.net_settlement, recovery_demand_amount = EXCLUDED.recovery_demand_amount;
INSERT INTO public.fnf_settlements (
  id, employee_id, status, resignation_date, last_working_day, exit_reason,
  notice_required_days, notice_served_days, notice_shortfall_days, notice_recovery_amount, notice_waived,
  prorated_payable_days, prorated_salary_amount, encashed_days, leave_encashment_amount,
  gratuity_years, gratuity_amount, gratuity_waived, asset_recovery_amount, settlement_tds,
  gross_settlement, net_settlement, recovery_demand_amount, notes, settled_at
) VALUES (
  '80000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000403', 'draft', '2026-07-15', '2026-09-15', 'Relocation to European office',
  60, 60, 0, 0, false,
  15, 32500, 5, 5416.67,
  3.5, 0, false, 0, 2500,
  37916.67, 35416.67, 0, 'Departmental clearances in progress.', NULL
) ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, net_settlement = EXCLUDED.net_settlement, recovery_demand_amount = EXCLUDED.recovery_demand_amount;
INSERT INTO public.fnf_settlements (
  id, employee_id, status, resignation_date, last_working_day, exit_reason,
  notice_required_days, notice_served_days, notice_shortfall_days, notice_recovery_amount, notice_waived,
  prorated_payable_days, prorated_salary_amount, encashed_days, leave_encashment_amount,
  gratuity_years, gratuity_amount, gratuity_waived, asset_recovery_amount, settlement_tds,
  gross_settlement, net_settlement, recovery_demand_amount, notes, settled_at
) VALUES (
  '80000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000305', 'draft', '2026-08-15', '2026-10-15', 'New venture / start-up opportunity',
  60, 35, 0, 0, false,
  30, 48000, 4, 3200,
  2, 0, false, 0, 3000,
  51200, 48200, 0, 'Serving notice period. Clearances will initiate 1 week prior to LWD.', NULL
) ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, net_settlement = EXCLUDED.net_settlement, recovery_demand_amount = EXCLUDED.recovery_demand_amount;
INSERT INTO public.fnf_clearances (id, settlement_id, checkpoint_name, department, status, recovery_amount, notes)
VALUES ('f0000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000001', 'IT Asset Return (Laptop, Monitor, Peripherals)', 'IT', 'cleared', 0, 'Verified and approved.')
ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, recovery_amount = EXCLUDED.recovery_amount;
INSERT INTO public.fnf_clearances (id, settlement_id, checkpoint_name, department, status, recovery_amount, notes)
VALUES ('f0000000-0000-4000-8000-000000000002', '80000000-0000-4000-8000-000000000001', 'Identity & Access Revocation (Slack, GitHub, VPN, Email)', 'Security', 'cleared', 0, 'Verified and approved.')
ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, recovery_amount = EXCLUDED.recovery_amount;
INSERT INTO public.fnf_clearances (id, settlement_id, checkpoint_name, department, status, recovery_amount, notes)
VALUES ('f0000000-0000-4000-8000-000000000003', '80000000-0000-4000-8000-000000000001', 'Finance Dues & Travel Expense Reconciliation', 'Finance', 'cleared', 0, 'Verified and approved.')
ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, recovery_amount = EXCLUDED.recovery_amount;
INSERT INTO public.fnf_clearances (id, settlement_id, checkpoint_name, department, status, recovery_amount, notes)
VALUES ('f0000000-0000-4000-8000-000000000004', '80000000-0000-4000-8000-000000000001', 'ID Card & Physical Access Badge Return', 'Operations', 'cleared', 0, 'Verified and approved.')
ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, recovery_amount = EXCLUDED.recovery_amount;
INSERT INTO public.fnf_clearances (id, settlement_id, checkpoint_name, department, status, recovery_amount, notes)
VALUES ('f0000000-0000-4000-8000-000000000005', '80000000-0000-4000-8000-000000000001', 'Knowledge Transfer & Project Documentation Handover', 'Engineering', 'cleared', 0, 'Verified and approved.')
ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, recovery_amount = EXCLUDED.recovery_amount;
INSERT INTO public.fnf_clearances (id, settlement_id, checkpoint_name, department, status, recovery_amount, notes)
VALUES ('f0000000-0000-4000-8000-000000000011', '80000000-0000-4000-8000-000000000002', 'IT Asset Return (Laptop, Monitor, Peripherals)', 'IT', 'cleared', 2500, 'Access keycard unreturned — replacement fee applied.')
ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, recovery_amount = EXCLUDED.recovery_amount;
INSERT INTO public.fnf_clearances (id, settlement_id, checkpoint_name, department, status, recovery_amount, notes)
VALUES ('f0000000-0000-4000-8000-000000000012', '80000000-0000-4000-8000-000000000002', 'Identity & Access Revocation (Slack, GitHub, VPN, Email)', 'Security', 'cleared', 0, 'Cleared.')
ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, recovery_amount = EXCLUDED.recovery_amount;
INSERT INTO public.fnf_clearances (id, settlement_id, checkpoint_name, department, status, recovery_amount, notes)
VALUES ('f0000000-0000-4000-8000-000000000013', '80000000-0000-4000-8000-000000000002', 'Finance Dues & Travel Expense Reconciliation', 'Finance', 'cleared', 0, 'Cleared.')
ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, recovery_amount = EXCLUDED.recovery_amount;
INSERT INTO public.fnf_clearances (id, settlement_id, checkpoint_name, department, status, recovery_amount, notes)
VALUES ('f0000000-0000-4000-8000-000000000014', '80000000-0000-4000-8000-000000000002', 'ID Card & Physical Access Badge Return', 'Operations', 'cleared', 0, 'Cleared.')
ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, recovery_amount = EXCLUDED.recovery_amount;
INSERT INTO public.fnf_clearances (id, settlement_id, checkpoint_name, department, status, recovery_amount, notes)
VALUES ('f0000000-0000-4000-8000-000000000015', '80000000-0000-4000-8000-000000000002', 'Knowledge Transfer & Project Documentation Handover', 'Engineering', 'cleared', 0, 'Cleared.')
ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, recovery_amount = EXCLUDED.recovery_amount;
INSERT INTO public.fnf_clearances (id, settlement_id, checkpoint_name, department, status, recovery_amount, notes)
VALUES ('f0000000-0000-4000-8000-000000000021', '80000000-0000-4000-8000-000000000003', 'IT Asset Return (Laptop, Monitor, Peripherals)', 'IT', 'cleared', 0, 'Verified and cleared.')
ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, recovery_amount = EXCLUDED.recovery_amount;
INSERT INTO public.fnf_clearances (id, settlement_id, checkpoint_name, department, status, recovery_amount, notes)
VALUES ('f0000000-0000-4000-8000-000000000022', '80000000-0000-4000-8000-000000000003', 'Identity & Access Revocation (Slack, GitHub, VPN, Email)', 'Security', 'pending', 0, 'Awaiting final department reconciliation.')
ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, recovery_amount = EXCLUDED.recovery_amount;
INSERT INTO public.fnf_clearances (id, settlement_id, checkpoint_name, department, status, recovery_amount, notes)
VALUES ('f0000000-0000-4000-8000-000000000023', '80000000-0000-4000-8000-000000000003', 'Finance Dues & Travel Expense Reconciliation', 'Finance', 'pending', 0, 'Awaiting final department reconciliation.')
ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, recovery_amount = EXCLUDED.recovery_amount;
INSERT INTO public.fnf_clearances (id, settlement_id, checkpoint_name, department, status, recovery_amount, notes)
VALUES ('f0000000-0000-4000-8000-000000000024', '80000000-0000-4000-8000-000000000003', 'ID Card & Physical Access Badge Return', 'Operations', 'cleared', 0, 'Verified and cleared.')
ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, recovery_amount = EXCLUDED.recovery_amount;
INSERT INTO public.fnf_clearances (id, settlement_id, checkpoint_name, department, status, recovery_amount, notes)
VALUES ('f0000000-0000-4000-8000-000000000025', '80000000-0000-4000-8000-000000000003', 'Knowledge Transfer & Project Documentation Handover', 'Engineering', 'cleared', 0, 'Verified and cleared.')
ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, recovery_amount = EXCLUDED.recovery_amount;
INSERT INTO public.fnf_clearances (id, settlement_id, checkpoint_name, department, status, recovery_amount, notes)
VALUES ('f0000000-0000-4000-8000-000000000031', '80000000-0000-4000-8000-000000000004', 'IT Asset Return (Laptop, Monitor, Peripherals)', 'IT', 'pending', 0, 'Pending initiation on notice completion.')
ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, recovery_amount = EXCLUDED.recovery_amount;
INSERT INTO public.fnf_clearances (id, settlement_id, checkpoint_name, department, status, recovery_amount, notes)
VALUES ('f0000000-0000-4000-8000-000000000032', '80000000-0000-4000-8000-000000000004', 'Identity & Access Revocation (Slack, GitHub, VPN, Email)', 'Security', 'pending', 0, 'Pending initiation on notice completion.')
ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, recovery_amount = EXCLUDED.recovery_amount;
INSERT INTO public.fnf_clearances (id, settlement_id, checkpoint_name, department, status, recovery_amount, notes)
VALUES ('f0000000-0000-4000-8000-000000000033', '80000000-0000-4000-8000-000000000004', 'Finance Dues & Travel Expense Reconciliation', 'Finance', 'pending', 0, 'Pending initiation on notice completion.')
ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, recovery_amount = EXCLUDED.recovery_amount;
INSERT INTO public.fnf_clearances (id, settlement_id, checkpoint_name, department, status, recovery_amount, notes)
VALUES ('f0000000-0000-4000-8000-000000000034', '80000000-0000-4000-8000-000000000004', 'ID Card & Physical Access Badge Return', 'Operations', 'pending', 0, 'Pending initiation on notice completion.')
ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, recovery_amount = EXCLUDED.recovery_amount;
INSERT INTO public.fnf_clearances (id, settlement_id, checkpoint_name, department, status, recovery_amount, notes)
VALUES ('f0000000-0000-4000-8000-000000000035', '80000000-0000-4000-8000-000000000004', 'Knowledge Transfer & Project Documentation Handover', 'Engineering', 'pending', 0, 'Pending initiation on notice completion.')
ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, recovery_amount = EXCLUDED.recovery_amount;

-- 16. Demo Payroll Runs & Payslips
INSERT INTO public.payroll_runs (id, period_start, period_end, status, rule_snapshot, created_by, created_at, finalized_at, published_at)
VALUES ('a0000000-0000-4000-8000-000000000001', '2026-06-01', '2026-06-30', 'published', '{}'::jsonb, '20000000-0000-4000-8000-000000000001', '2026-07-01T08:00:00Z', '2026-07-01T09:00:00Z', '2026-07-01T10:00:00Z')
ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status;
INSERT INTO public.payslips (id, payroll_run_id, employee_id, employee_name, period_start, period_end, present_days, paid_holidays, week_offs, on_duty_wfh_days, comp_off_days, casual_leave_days, late_arrivals, loss_of_pay_days, payable_days, base_salary, gross_pay, net_pay)
VALUES ('a0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000404', 'Harish Pillai', '2026-06-01', '2026-06-30', 22, 0, 8, 0, 0, 0, 0, 0, 30, 50000, 50000, 46200)
ON CONFLICT (id) DO UPDATE SET net_pay = EXCLUDED.net_pay;

COMMIT;
