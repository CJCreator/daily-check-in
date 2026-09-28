# Employee Master Data: Entity-Relationship Diagram & Schema Architecture

> **Document Status:** Approved Prototype  
> **Source Directory:** [`.scratch/Employee master data/`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/.scratch/Employee%20master%20data)  
> **Target Schema:** Supabase PostgreSQL 15+

---

## 1. Entity-Relationship Diagram (Mermaid ERD)

```mermaid
erDiagram
    EMPLOYEES ||--o{ EMPLOYEE_SALARY_HISTORY : "has revision history"
    EMPLOYEES ||--o{ MANAGER_TEAMS : "manages"
    EMPLOYEES }o--|| TEAMS : "belongs to"
    EMPLOYEES ||--o{ EMPLOYEES : "reports to (manager)"
    EMPLOYEES ||--o{ AUDIT_LOGS : "acted upon"
    TEAMS ||--o| EMPLOYEES : "led by (team lead)"
    TEAMS ||--o{ SALARY_RULES : "configured by"

    EMPLOYEES {
        uuid id PK
        uuid user_id FK "auth.users"
        text name "mandatory"
        text email "unique, mandatory"
        text employee_code "unique"
        text phone_number
        date join_date "mandatory"
        text classification "full_time, part_time, contractor, intern, hourly"
        text pay_frequency "monthly"
        text status "active, notice_period, clearance_pending, settled_and_archived, suspended, lwop"
        boolean active "operational flag"
        uuid team_id FK "public.teams"
        uuid reporting_manager_id FK "public.employees"
        uuid skip_level_manager_id FK "public.employees"
        uuid hr_contact_id FK "public.employees"
        numeric base_salary "sensitive PII"
        text pan "masked in UI, regex validated"
        text uan "12 digits, regex validated"
        text esi_number "17 digits, regex validated"
        text bank_name
        text bank_account_number "masked in UI"
        text bank_ifsc "regex validated"
        text bank_account_holder_name
        text tax_regime "new, old"
        timestamptz tax_regime_declared_at
        date dob
        text gender
        text emergency_contact_name
        text emergency_contact_phone
        text current_address
        text permanent_address
        boolean is_archived "soft deletion"
        timestamptz deleted_at
        timestamptz created_at
    }

    EMPLOYEE_SALARY_HISTORY {
        uuid id PK
        uuid employee_id FK "public.employees"
        date effective_from "start interval"
        date effective_to "null = current"
        numeric base_salary "non-negative"
        text reason "increment, promotion, adjustment"
        uuid revised_by FK "public.employees"
        timestamptz created_at
    }

    TEAMS {
        uuid id PK
        text name "unique"
        uuid lead_employee_id FK "public.employees"
        text department "cost center"
        timestamptz created_at
    }

    MANAGER_TEAMS {
        uuid id PK
        uuid manager_employee_id FK "public.employees"
        uuid team_id FK "public.teams"
        timestamptz created_at
    }

    AUDIT_LOGS {
        uuid id PK
        uuid actor_user_id "actor"
        text action "action name"
        text entity_type "target table"
        uuid entity_id "target record id"
        jsonb metadata "old/new masked values"
        text ip_address
        text user_agent
        timestamptz created_at "immutable"
    }
```

---

## 2. Row-Level Security (RLS) Policy Annotations

| Table                     | Operation               | Allowed Roles  | Policy Rule / Enforcement Mechanism                                                                                                                           |
| ------------------------- | ----------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `employees`               | **SELECT** (General)    | Authenticated  | Can view public columns (`name`, `email`, `employee_code`, `team_id`, `designation`). Self can view personal demographics.                                    |
| `employees`               | **SELECT** (PII/Salary) | HR Admin       | Direct client grants revoked; accessed strictly via `SECURITY DEFINER` server functions (`listStatutoryDetails`, `listBaseSalaries`) logging to `audit_logs`. |
| `employees`               | **UPDATE**              | HR Admin       | Non-HR restricted to self-update on limited non-sensitive profile columns.                                                                                    |
| `employee_salary_history` | **ALL**                 | HR Admin       | Only HR Admins can select, insert, or update revision records. Employees view own via `getEmployeeSalaryHistory`.                                             |
| `teams`                   | **SELECT**              | In-Scope Roles | `public.is_admin()` OR lead of team OR member of team.                                                                                                        |
| `audit_logs`              | **SELECT**              | HR Admin       | Only HR Admins can audit system events.                                                                                                                       |
| `audit_logs`              | **INSERT**              | Service Role   | Append-only via server functions; direct authenticated write forbidden.                                                                                       |
| `audit_logs`              | **UPDATE / DELETE**     | **NONE**       | Hard-locked via PostgreSQL triggers to ensure immutability.                                                                                                   |
