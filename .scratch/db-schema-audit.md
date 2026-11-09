# Database Schema Audit: Employee Master Data, Timekeeping, Tax & Payroll

> **Audit Date:** September 2026  
> **Status:** Completed  
> **Target System:** Supabase PostgreSQL 15+ / TanStack Start  
> **Associated Tickets:** `Ticket - Existing DB Schema Audit.md`, `Ticket - Employee Table Schema.md`, `issues/01-punch-model.md`, `issues/07-adr0001-reversal.md`

---

## 1. Executive Summary

This audit assesses the current Supabase database schema against the comprehensive requirements in [`.scratch/opportunities.md`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/.scratch/opportunities.md) and the architectural constraints in [`.scratch/roles-and-architecture.md`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/.scratch/roles-and-architecture.md).

The application currently has **32 active tables** and **47 historical migration steps**. While foundational schemas exist for basic employee records, workclock punches, and monthly payroll runs, significant gaps exist in demographic depth, multi-punch handling, dynamic income tax accumulation, banking payout structures, and granular auditability.

---

## 2. Table-by-Table Current DDL & Gap Analysis

### 2.1 Table: `public.employees`

#### Current DDL Snapshot

```sql
CREATE TABLE public.employees (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  employee_code TEXT UNIQUE,
  phone_number TEXT,
  join_date DATE NOT NULL DEFAULT CURRENT_DATE,
  status TEXT NOT NULL DEFAULT 'active', -- 'active', 'notice_period', 'clearance_pending', 'settled_and_archived'
  active BOOLEAN NOT NULL DEFAULT true,
  team_id UUID REFERENCES public.teams(id),
  reporting_manager_id UUID REFERENCES public.employees(id),
  skip_level_manager_id UUID REFERENCES public.employees(id),
  hr_contact_id UUID REFERENCES public.employees(id),
  base_salary NUMERIC DEFAULT NULL,
  pan TEXT DEFAULT NULL,
  uan TEXT DEFAULT NULL,
  esi_number TEXT DEFAULT NULL,
  is_pf_eligible BOOLEAN DEFAULT true,
  pf_capped BOOLEAN DEFAULT true,
  is_esi_eligible BOOLEAN DEFAULT true,
  monthly_tds NUMERIC NOT NULL DEFAULT 0,
  shift_start_time TIME DEFAULT '09:30:00',
  shift_end_time TIME DEFAULT '18:30:00',
  resignation_date DATE DEFAULT NULL,
  notice_period_days INTEGER DEFAULT 30,
  exit_date DATE DEFAULT NULL,
  last_working_day DATE DEFAULT NULL,
  exit_reason TEXT DEFAULT NULL,
  offboarding_status TEXT DEFAULT 'none',
  first_login_at TIMESTAMPTZ DEFAULT NULL,
  user_id UUID REFERENCES auth.users(id),
  bank_name TEXT DEFAULT NULL,
  bank_account_number TEXT DEFAULT NULL,
  bank_ifsc TEXT DEFAULT NULL,
  bank_account_holder_name TEXT DEFAULT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

#### Identified Gaps

| Category             | Missing Element                            | Required DDL / Design Impact                                                                                                                                      |
| -------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Demographics**     | DOB, Gender, Emergency Contacts, Addresses | Add `dob DATE`, `gender TEXT`, `emergency_contact_name TEXT`, `emergency_contact_phone TEXT`, `current_address TEXT`, `permanent_address TEXT`.                   |
| **Classification**   | Employment Type & Pay Frequency            | Add `classification TEXT NOT NULL DEFAULT 'full_time'` (`full_time`, `part_time`, `contractor`, `intern`, `hourly`), `pay_frequency TEXT DEFAULT 'monthly'`.      |
| **Tax Regime**       | Regime Election & Window                   | Add `tax_regime TEXT NOT NULL DEFAULT 'new'` (`new` vs `old`), `tax_regime_declared_at TIMESTAMPTZ`.                                                              |
| **Security / Vault** | Encryption at rest for PII                 | Bank accounts, PAN, and salary currently stored as plaintext; requires column-level encryption (`pgcrypto` / Supabase Vault) or strict server-function isolation. |
| **Temporal Data**    | Historical Salary & Transfers              | Single `base_salary` column lacks versioning; requires `employee_salary_history` and `employee_assignments` child tables.                                         |
| **Soft Deletion**    | Deletion / Archival strategy               | Needs `deleted_at TIMESTAMPTZ` and `is_archived BOOLEAN DEFAULT false`.                                                                                           |

---

### 2.2 Table: `public.work_sessions` & `public.work_breaks`

#### Current DDL Snapshot

```sql
CREATE TABLE public.work_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.employees(id),
  date DATE NOT NULL,
  check_in_at TIMESTAMPTZ NOT NULL,
  check_out_at TIMESTAMPTZ DEFAULT NULL,
  break_minutes INTEGER NOT NULL DEFAULT 0,
  worked_minutes INTEGER DEFAULT NULL,
  auto_checked_out BOOLEAN NOT NULL DEFAULT false,
  note TEXT DEFAULT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT work_sessions_employee_date_unique UNIQUE (employee_id, date)
);
```

#### Identified Gaps

| Missing Element         | Required DDL / Design Impact                                                                                                                                                                                                        |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Multi-Punch Support** | Unique constraint `(employee_id, date)` blocks split shifts and multiple punches per day. Must add `punch_sequence INTEGER NOT NULL DEFAULT 1` and update constraint to `(employee_id, date, punch_sequence)` (Option A confirmed). |
| **Missing Punch Flags** | Missing check-out relies solely on `auto_checked_out`. Requires explicit `is_missing_punch BOOLEAN DEFAULT false` and `exception_resolved BOOLEAN DEFAULT false`.                                                                   |
| **Correction Audit**    | Direct edits to `work_sessions` are not tracked. Requires dedicated `work_session_corrections` table for immutable correction workflows.                                                                                            |

---

### 2.3 Table: `public.salary_rules`

#### Current DDL Snapshot

```sql
CREATE TABLE public.salary_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id UUID REFERENCES public.teams(id),
  basic_percentage NUMERIC DEFAULT 50,
  hra_percentage NUMERIC DEFAULT 40,
  pf_rate_percentage NUMERIC DEFAULT 12,
  pf_wage_ceiling NUMERIC DEFAULT 15000,
  esi_rate_percentage NUMERIC DEFAULT 0.75,
  esi_wage_ceiling NUMERIC DEFAULT 21000,
  pt_amount NUMERIC DEFAULT 200,
  pt_threshold_gross NUMERIC DEFAULT 15000,
  pt_slabs JSONB DEFAULT NULL,
  payroll_cutoff_day INTEGER DEFAULT 0,
  pay_divisor_strategy TEXT DEFAULT 'fixed_standard_days',
  standard_days_per_period INTEGER DEFAULT 30,
  cl_monthly_allowance NUMERIC DEFAULT 1.5,
  max_cl_carry_forward NUMERIC DEFAULT 18,
  late_arrivals_per_lop INTEGER DEFAULT 3,
  week_off_pattern TEXT DEFAULT 'saturday_sunday',
  custom_week_off_days INTEGER[] DEFAULT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

#### Identified Gaps

| Missing Element              | Required DDL / Design Impact                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Overtime & Night Premium** | No parameters for overtime thresholds or premiums. Add `overtime_daily_threshold_hours NUMERIC DEFAULT 9.0`, `overtime_weekly_threshold_hours NUMERIC DEFAULT 48.0`, `overtime_rate_multiplier NUMERIC DEFAULT 2.0`, `night_premium_multiplier NUMERIC DEFAULT 1.25`, `night_window_start TIME DEFAULT '22:00:00'`, `night_window_end TIME DEFAULT '06:00:00'`. |
| **Rounding Rules**           | Partial hour rounding configuration missing. Add `rounding_interval_minutes INTEGER DEFAULT 15`, `rounding_strategy TEXT DEFAULT 'nearest'` (`nearest`, `floor`, `ceil`).                                                                                                                                                                                       |
| **Income Tax Slabs**         | Slabs are currently missing from DB. Slabs should either be stored in `salary_rules` or in a dedicated `tax_slabs` table.                                                                                                                                                                                                                                       |

---

### 2.4 Table: `public.payslips` & `public.payroll_runs`

#### Current DDL Snapshot

```sql
CREATE TABLE public.payroll_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period_month INTEGER NOT NULL CHECK (period_month BETWEEN 1 AND 12),
  period_year INTEGER NOT NULL CHECK (period_year >= 2020),
  scope_type TEXT NOT NULL DEFAULT 'organization',
  scope_id UUID DEFAULT NULL,
  status TEXT NOT NULL DEFAULT 'draft', -- 'draft', 'finalized', 'published'
  rule_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finalized_at TIMESTAMPTZ DEFAULT NULL,
  published_at TIMESTAMPTZ DEFAULT NULL
);

CREATE TABLE public.payslips (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payroll_run_id UUID NOT NULL REFERENCES public.payroll_runs(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES public.employees(id),
  base_salary NUMERIC NOT NULL,
  hra NUMERIC DEFAULT 0,
  special_allowance NUMERIC DEFAULT 0,
  gross_pay NUMERIC NOT NULL,
  net_pay NUMERIC NOT NULL,
  total_deductions NUMERIC NOT NULL,
  deduction_pf NUMERIC DEFAULT 0,
  deduction_esi NUMERIC DEFAULT 0,
  deduction_pt NUMERIC DEFAULT 0,
  deduction_tds NUMERIC DEFAULT 0,
  deduction_other NUMERIC DEFAULT 0,
  loss_of_pay_days NUMERIC NOT NULL DEFAULT 0,
  present_days NUMERIC NOT NULL DEFAULT 0,
  paid_holidays NUMERIC NOT NULL DEFAULT 0,
  week_off_days NUMERIC NOT NULL DEFAULT 0,
  paid_leave_days NUMERIC NOT NULL DEFAULT 0,
  late_arrivals INTEGER NOT NULL DEFAULT 0,
  on_duty_wfh_days NUMERIC NOT NULL DEFAULT 0,
  manual_deductions JSONB DEFAULT NULL,
  pan TEXT DEFAULT NULL,
  uan TEXT DEFAULT NULL,
  esi_number TEXT DEFAULT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

#### Identified Gaps

| Missing Element                      | Required DDL / Design Impact                                                                                                                                                                                  |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Overtime & Differential Earnings** | Payslips lack granular fields for overtime and night pay. Add `overtime_hours NUMERIC DEFAULT 0`, `overtime_earnings NUMERIC DEFAULT 0`, `night_hours NUMERIC DEFAULT 0`, `night_earnings NUMERIC DEFAULT 0`. |
| **Tax Regime Snapshot**              | Payslips must snapshot the tax regime applied during calculation. Add `tax_regime TEXT DEFAULT 'new'`.                                                                                                        |
| **YTD Accumulators**                 | No YTD tracking for Form 16 / tax calculation. Add `ytd_gross_pay NUMERIC DEFAULT 0`, `ytd_tax_deducted NUMERIC DEFAULT 0`.                                                                                   |
| **Direct Deposit Payout Link**       | No link to banking disbursement batches. Add `payout_batch_id UUID REFERENCES public.payout_batches(id)`.                                                                                                     |

---

## 3. Migration Complexity & Risk Assessment

| Table / Subsystem           | Complexity | Risk Factors                                                                                                                                           | Recommended Strategy                                                                                                             |
| --------------------------- | :--------: | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `employees`                 |  **High**  | Core dependency across all modules; RLS column-level grants already modified multiple times (0029, 0038).                                              | **Expand-Contract**: Add nullable/defaulted columns first, backfill data, then apply strict NOT NULL and format checks.          |
| `work_sessions`             | **Medium** | Unique constraint modification from `(employee_id, date)` to `(employee_id, date, punch_sequence)` will invalidate legacy assumption of 1 row per day. | **Expand-Contract**: Add `punch_sequence DEFAULT 1`, update constraint, update query functions to aggregate daily total minutes. |
| `salary_rules`              |  **Low**   | Standalone rule configuration table with org-wide default row (`team_id IS NULL`).                                                                     | **Direct Alteration**: Add columns with defaults (`DEFAULT 9.0`, `DEFAULT 2.0`, etc.) and update `DEFAULT_RULE` constants.       |
| `payroll_runs` & `payslips` | **Medium** | Historical published payslips must remain 100% immutable (ADR 0013).                                                                                   | **Additive Migration**: Add new columns with `DEFAULT 0` or `DEFAULT NULL`. Do not alter existing published records.             |
| `tax_accumulators` (New)    |  **Low**   | Net-new table structure scoped to `(employee_id, fiscal_year)`.                                                                                        | **New DDL**: Clean creation with primary key, foreign keys, and RLS.                                                             |
| `payout_batches` (New)      |  **Low**   | Net-new banking disbursement and GL integration tables.                                                                                                | **New DDL**: Clean creation with four-eyes sign-off triggers.                                                                    |

---

## 4. Migration Execution Roadmap

1. **Step 1 (Schema Expansion)**: Deploy non-destructive migrations adding new columns with sensible defaults (`drizzle/migrations/0048_...sql`).
2. **Step 2 (Constraint & Trigger Hardening)**: Apply regex format validation triggers (PAN, UAN, IFSC) and composite index updates.
3. **Step 3 (RLS & Grant Re-baseline)**: Update Supabase RLS policies and column-level grants to safeguard newly added PII fields from client-side scraping.
4. **Step 4 (Client & API Binding)**: Update `src/integrations/supabase/types.ts` and server functions (`employee.functions.ts`, `payroll.functions.ts`) to utilize new fields.
