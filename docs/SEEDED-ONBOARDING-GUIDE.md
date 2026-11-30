# Enterprise Company Onboarding & Demonstration Guide

This guide documents the enterprise company onboarding flow, Indian-market statutory compensation architecture, leave policy models, and executable seed infrastructure for **Daily Check-In**.

The seed engine provisions a realistic, fully compliant Indian technology company (**Kiro Technologies India Private Limited**) with a complete 4-tier organizational hierarchy comprising **26 employees across 4 operational departments**.

---

## 1. Executive Summary & Topology

```mermaid
graph TD
    HR["HR Admin (Director - People & Culture)<br/><b>Kavita Rao</b><br/>₹1,20,000 / mo • KRO-001"]
    MGR["Manager (VP of Engineering)<br/><b>Vikramaditya Singhania</b><br/>₹1,80,000 / mo • KRO-002"]

    HR --> MGR

    TL1["Team Lead (Frontend)<br/><b>Arjun Mehta</b><br/>₹95,000 / mo • KRO-011"]
    TL2["Team Lead (Backend)<br/><b>Deepika Raman</b><br/>₹1,00,000 / mo • KRO-012"]
    TL3["Team Lead (DevOps & QA)<br/><b>Siddharth Sen</b><br/>₹90,000 / mo • KRO-013"]
    TL4["Team Lead (Product & Design)<br/><b>Meenakshi Sundaram</b><br/>₹88,000 / mo • KRO-014"]

    MGR --> TL1
    MGR --> TL2
    MGR --> TL3
    MGR --> TL4

    M1["5 Frontend Members<br/>₹20k - ₹60k / mo"]
    M2["5 Backend Members<br/>₹21k - ₹65k / mo"]
    M3["5 DevOps/QA Members<br/>₹20k - ₹58k / mo"]
    M4["5 Design Members<br/>₹19k - ₹55k / mo"]

    TL1 --> M1
    TL2 --> M2
    TL3 --> M3
    TL4 --> M4

    classDef hr fill:#0284c7,stroke:#0369a1,color:#fff;
    classDef mgr fill:#4f46e5,stroke:#4338ca,color:#fff;
    classDef lead fill:#0d9488,stroke:#0f766e,color:#fff;
    classDef mem fill:#334155,stroke:#1e293b,color:#fff;

    class HR hr;
    class MGR mgr;
    class TL1,TL2,TL3,TL4 lead;
    class M1,M2,M3,M4 mem;
```

### Hierarchy Cardinality & Rules

1. **Universal Employee Persona**: Every individual across all roles (Admin, Manager, Team Lead, Member) is fundamentally an employee holding self-attendance obligations.
2. **Team Lead Constraint (1:1)**: Each Team Lead is assigned strictly to **one** department (`teams.lead_employee_id`).
3. **Manager Span (1:Many)**: The Engineering Manager oversees all 4 departments (`manager_teams`).
4. **Upward Escalation Line**:
   - **Members** report to their **Team Lead** (`reporting_manager_id`), with the **Manager** as their skip-level approver (`skip_level_manager_id`) and **HR Admin** as their HR contact (`hr_contact_id`).
   - **Team Leads** report to the **Manager**, with **HR Admin** as their skip-level approver.
   - **Manager** reports to **HR Admin**.
   - **HR Admin** possesses global organization-wide audit and override authority.

---

## 2. Organization Master Data & Company Profile

The seed script creates the canonical company profile (`company_profile`, singleton `id = 1`) anchoring payslip letterheads, tax registrations, and legal identity:

| Field                      | Configured Value                                                                                  | Compliance Rationale                                      |
| :------------------------- | :------------------------------------------------------------------------------------------------ | :-------------------------------------------------------- |
| **Legal Entity Name**      | `Kiro Technologies India Private Limited`                                                         | Registered legal corporate title                          |
| **Brand Name**             | `Kiro`                                                                                            | User-facing display trade name                            |
| **CIN**                    | `U72200KA2024PTC189234`                                                                           | Corporate Identity Number (Ministry of Corporate Affairs) |
| **GSTIN**                  | `29AABCK1234A1Z6`                                                                                 | Karnataka Goods & Services Tax Identification Number      |
| **Company PAN**            | `AABCK1234A`                                                                                      | Permanent Account Number for Income Tax compliance        |
| **Registered Address**     | `Tower B, 7th Floor, RMZ Infinity, Old Madras Road, Bennigana Halli, Bengaluru, Karnataka 560016` | Corporate registered office                               |
| **Authorized Signatory**   | `Kavita Rao`                                                                                      | Director - People & Culture                               |
| **Payslip Header**         | `CONFIDENTIAL SALARY STATEMENT`                                                                   | Typographic letterhead header                             |
| **Custom Deduction Label** | `Voluntary / Welfare Deductions`                                                                  | Explicit itemization on payslips                          |
| **Legal Disclaimer**       | `"This is a computer-generated salary slip and requires no signature..."`                         | Indian IT Act compliance                                  |

---

## 3. Indian-Market Compensation Architecture

Salaries and statutory deductions are parameterized in accordance with Indian labor laws (The Code on Wages, EPF & MP Act 1952, ESI Act 1948, and state-level Professional Tax acts):

### Statutory Computation Rules

$$\text{Gross Pay} = \frac{\text{Base Salary}}{\text{Standard Days (30)}} \times \text{Payable Days}$$

$$\text{Basic Wage} = \text{Gross Pay} \times 50\% \quad \text{(Wage Code Statutory Floor)}$$

$$\text{Provident Fund (PF)} = 12\% \times \min(\text{Basic Wage}, \text{PF Ceiling ₹15,000}) \quad \text{[or Uncapped if } pf\_capped = \text{false]}$$

$$ \text{Employee State Insurance (ESI)} =
\begin{cases}
0.75\% \times \text{Gross Pay} & \text{if Gross Pay} \le \text{₹21,000 and eligible} \\
0 & \text{otherwise}
\end{cases}$$

$$\text{Professional Tax (PT)} =
\begin{cases}
\text{₹200} & \text{if Gross Pay} \ge \text{₹15,000 (Karnataka slab)} \\
0 & \text{otherwise}
\end{cases}$$

$$\text{Net Pay} = \text{Gross Pay} - (\text{PF} + \text{ESI} + \text{PT} + \text{TDS} + \text{Other Deductions})$$

---

### Salary Structure by Role Tier

| Role Tier | Monthly Base (INR) | Annual CTC (INR) | Basic Wage (50%) | PF (12%) | ESI (0.75%) | PT (INR) | TDS (Est.) | Net Pay (Est.) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **HR Admin** | ₹1,20,000 | ₹14.4 LPA | ₹60,000 | ₹1,800 *(cap)* | ₹0 *(exempt)* | ₹200 | ₹10,000 | **₹1,08,000** |
| **Manager** | ₹1,80,000 | ₹21.6 LPA | ₹90,000 | ₹1,800 *(cap)* | ₹0 *(exempt)* | ₹200 | ₹22,000 | **₹1,56,000** |
| **Team Lead (Capped)** | ₹90k - ₹95k | ₹10.8 - 11.4 LPA | ₹45k - ₹47.5k | ₹1,800 *(cap)* | ₹0 *(exempt)* | ₹200 | ₹5.5k - ₹6k | **₹82.5k - ₹87k** |
| **Team Lead (Uncapped)** | ₹1,00,000 | ₹12.0 LPA | ₹50,000 | ₹6,000 *(12%)* | ₹0 *(exempt)* | ₹200 | ₹7,500 | **₹86,300** |
| **Senior Engineer** | ₹55k - ₹65k | ₹6.6 - 7.8 LPA | ₹27.5k - ₹32.5k | ₹1,800 *(cap)* | ₹0 *(exempt)* | ₹200 | ₹1.5k - ₹2.5k | **₹51.5k - ₹60.5k** |
| **Mid-level Engineer** | ₹40k - ₹48k | ₹4.8 - 5.76 LPA | ₹20k - ₹24k | ₹1,800 *(cap)* | ₹0 *(exempt)* | ₹200 | ₹400 - ₹1,000 | **₹37.6k - ₹44.4k** |
| **Associate Engineer** | ₹30k - ₹35k | ₹3.6 - 4.2 LPA | ₹15k - ₹17.5k | ₹1,800 *(cap)* | ₹0 *(exempt)* | ₹200 | ₹0 - ₹200 | **₹28.0k - ₹32.8k** |
| **Graduate Intern (ESI)** | ₹19k - ₹21k | ₹2.28 - 2.52 LPA | ₹9.5k - ₹10.5k | ₹1,140 - ₹1,260 | **₹142 - ₹157** | ₹200 | ₹0 | **₹17.5k - ₹19.4k** |

> [!NOTE]
> The seed script provisions exactly **4 entry-tier employees** (one in each team: `KRO-105`, `KRO-205`, `KRO-305`, `KRO-405`) earning $\le \text{₹21,000}$ with `is_esi_eligible = true` and statutory 17-digit ESI IP numbers, allowing real-time demonstration of the automated ESI deduction engine.

---

## 4. Complete Seed Persona Directory & Credentials

Each seed run generates a new random demonstration password for all seeded accounts. The password is printed once in the seed output (`Demo Password (shown once)`) and is not stored anywhere. Copy it from that output. Accounts that already existed before a re-seed keep their previous password. Use the password from the run that created them, or re-create the accounts with a fresh rollback and seed.

### Management & Leadership
| Name | Role | Email | Employee Code | Department | Reports To |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Kavita Rao** | `hr_admin` | `kavita.rao@kirotech.in` | `KRO-001` | Executive / HR | *Self / Board* |
| **Vikramaditya Singhania** | `manager` | `vikram.singhania@kirotech.in` | `KRO-002` | Engineering (All) | Kavita Rao |

### Team 1: Frontend Platform
| Name | Role | Email | Code | Base Salary | ESI / PF Status | Reports To |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Arjun Mehta** *(Lead)* | `team_lead` | `arjun.mehta@kirotech.in` | `KRO-011` | ₹95,000 | PF Capped, ESI Exempt | Vikramaditya S. |
| **Rohan Joshi** | `employee` | `rohan.joshi@kirotech.in` | `KRO-101` | ₹60,000 | PF Capped, ESI Exempt | Arjun Mehta |
| **Ananya Sharma** | `employee` | `ananya.sharma@kirotech.in` | `KRO-102` | ₹45,000 | PF Capped, ESI Exempt | Arjun Mehta |
| **Karthik Nair** | `employee` | `karthik.nair@kirotech.in` | `KRO-103` | ₹42,000 | PF Capped, ESI Exempt | Arjun Mehta |
| **Shreya Iyer** | `employee` | `shreya.iyer@kirotech.in` | `KRO-104` | ₹30,000 | PF Capped, ESI Exempt | Arjun Mehta |
| **Tushar Kulkarni** | `employee` | `tushar.kulkarni@kirotech.in` | `KRO-105` | ₹20,000 | **PF Capped, ESI Eligible** | Arjun Mehta |

### Team 2: Backend Infrastructure
| Name | Role | Email | Code | Base Salary | ESI / PF Status | Reports To |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Deepika Raman** *(Lead)*| `team_lead` | `deepika.raman@kirotech.in` | `KRO-012` | ₹1,00,000 | **PF Uncapped**, ESI Exempt | Vikramaditya S. |
| **Varun Reddy** | `employee` | `varun.reddy@kirotech.in` | `KRO-201` | ₹65,000 | PF Capped, ESI Exempt | Deepika Raman |
| **Pooja Bhatt** | `employee` | `pooja.bhatt@kirotech.in` | `KRO-202` | ₹48,000 | PF Capped, ESI Exempt | Deepika Raman |
| **Nikhil Verma** | `employee` | `nikhil.verma@kirotech.in` | `KRO-203` | ₹44,000 | PF Capped, ESI Exempt | Deepika Raman |
| **Divya Menon** | `employee` | `divya.menon@kirotech.in` | `KRO-204` | ₹32,000 | PF Capped, ESI Exempt | Deepika Raman |
| **Amitav Das** | `employee` | `amitav.das@kirotech.in` | `KRO-205` | ₹21,000 | **PF Capped, ESI Eligible** | Deepika Raman |

### Team 3: DevOps & QA
| Name | Role | Email | Code | Base Salary | ESI / PF Status | Reports To |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Siddharth Sen** *(Lead)* | `team_lead` | `siddharth.sen@kirotech.in` | `KRO-013` | ₹90,000 | PF Capped, ESI Exempt | Vikramaditya S. |
| **Sneha Patil** | `employee` | `sneha.patil@kirotech.in` | `KRO-301` | ₹58,000 | PF Capped, ESI Exempt | Siddharth Sen |
| **Abhinav Saxena** | `employee` | `abhinav.saxena@kirotech.in` | `KRO-302` | ₹45,000 | PF Capped, ESI Exempt | Siddharth Sen |
| **Ritu Chakraborty** | `employee` | `ritu.chakraborty@kirotech.in` | `KRO-303` | ₹40,000 | PF Capped, ESI Exempt | Siddharth Sen |
| **Gaurav Tiwari** | `employee` | `gaurav.tiwari@kirotech.in` | `KRO-304` | ₹30,000 | PF Capped, ESI Exempt | Siddharth Sen |
| **Pranav Hegde** | `employee` | `pranav.hegde@kirotech.in` | `KRO-305` | ₹20,000 | **PF Capped, ESI Eligible** | Siddharth Sen |

### Team 4: Product & Design
| Name | Role | Email | Code | Base Salary | ESI / PF Status | Reports To |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Meenakshi Sundaram** *(Lead)*| `team_lead` | `meenakshi.sundaram@kirotech.in` | `KRO-014` | ₹88,000 | PF Capped, ESI Exempt | Vikramaditya S. |
| **Aishwarya Nair** | `employee` | `aishwarya.nair@kirotech.in` | `KRO-401` | ₹55,000 | PF Capped, ESI Exempt | Meenakshi S. |
| **Rahul Deshmukh** | `employee` | `rahul.deshmukh@kirotech.in` | `KRO-402` | ₹45,000 | PF Capped, ESI Exempt | Meenakshi S. |
| **Tanya Kapoor** | `employee` | `tanya.kapoor@kirotech.in` | `KRO-403` | ₹35,000 | PF Capped, ESI Exempt | Meenakshi S. |
| **Harish Pillai** | `employee` | `harish.pillai@kirotech.in` | `KRO-404` | ₹50,000 | PF Capped, ESI Exempt | Meenakshi S. |
| **Neha Gokhale** | `employee` | `neha.gokhale@kirotech.in` | `KRO-405` | ₹19,000 | **PF Capped, ESI Eligible** | Meenakshi S. |

### Optional test personas (`--with-test-personas`)

Two extra kirotech.in accounts exist only when the seed is run with `--with-test-personas`. They make the two-person steps reachable: publishing payroll (migration 0082) and settling an F&F record (0084) both need a confirmer who is not the preparer, and the admin-only account exercises the admin role (`/access`, `/audit-log`, `/data-retention`, `/go-live`) without any HR permission.

| Name | Role | Email | Code | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| **Imran Qureshi** | `admin` *(only)* | `imran.qureshi@kirotech.in` | `KRO-901` | Admin-only flows; second person for payroll publish |
| **Priya Natarajan** | `hr_admin` | `priya.natarajan@kirotech.in` | `KRO-902` | Second HR: publishes the seeded June 2026 payroll run, confirms F&F settlements |

Seeding them is idempotent (re-running with the flag changes nothing), and `bun run seed:rollback` always removes them, whether or not they were seeded.

### Alumni window

`fnf_settings.alumni_portal_days` is **90** (decision D6). Harish Pillai settled on 2026-06-30, so his alumni portal access closed on 2026-09-28; signing in as him today demonstrates the closed-window state, not a working alumni portal.

---

## 5. Leave Policy & Workflow Architecture

### Configured Leave Types & Rules

| Code | Label | Monthly Accrual | Annual Quota | Max Carry-Forward | Balance Check | Approval Required |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| **CL** | Casual Leave | 1.0 day | 12 days | 3 days | Yes | Yes (2 Stages) |
| **SL** | Sick Leave | 0.5 day | 6 days | 0 days *(lapses)* | Yes | Yes (1 Stage) |
| **PL** | Privilege Leave | 1.5 days | 18 days | 15 days *(encashable)*| Yes | Yes (2 Stages) |
| **WFH**| Work From Home | 0 | Open | 0 | No *(advisory limit = 4)* | No |
| **P** | Present (Office) | N/A | N/A | N/A | No | No (Direct 1-Tap) |
| **WO** | Week Off | N/A | N/A | N/A | No | Implicit Credit |
| **PH** | Paid Holiday | N/A | 11 days | N/A | No | Auto Paid Day |

### Sparse Inheritance Demonstration (DevOps Team)
- **Organization Default**: CL monthly accrual = 1.0 day, carry-forward cap = 3 days, late arrival penalty ratio = 4:1.
- **DevOps Override**: CL monthly accrual = 1.5 days (18 days/yr for 24/7 on-call duty), carry-forward cap = 5 days, late arrival penalty ratio = 3:1.
- **Sparse Resolution**: Fields left null (`standard_days_per_period`, `basic_percentage`, `pt_amount`) dynamically inherit from organization defaults without duplicating rows.

### Multi-Stage Approval Workflows

```mermaid
sequenceDiagram
    autonumber
    actor Emp as Employee (e.g. Ananya)
    participant TL as Step 1: Team Lead (Arjun)
    participant MGR as Step 2: Manager (Vikram)
    participant HR as Auto-Escalation: HR Admin (Kavita)

    Emp->>TL: Submits Casual Leave request
    Note over TL: 2-day Timeout Window
    alt Team Lead Approves within 2 Days
        TL->>MGR: Advances to Step 2
        Note over MGR: 3-day Timeout Window
        MGR-->>Emp: Final Approval Granted (Status: Approved)
    else Timeout Exceeded
        TL--xHR: Auto-escalates to HR Admin
        HR-->>Emp: Administrative Sign-off
    end
```

---

## 6. Execution Instructions & CLI Commands

### Prerequisites
- [Bun](https://bun.sh) runtime (v1.2+) installed:
  ```powershell
  bun --version
  ```
- A **local** Supabase stack (`supabase start`). The seed reads these variable names (values are never printed):
  - `SUPABASE_URL` (or `VITE_SUPABASE_URL`) and `SUPABASE_SERVICE_ROLE_KEY` for **supabase_client** mode, the only mode that creates logins (`auth.users`). Preferred.
  - `DATABASE_URL` (or `LOVABLE_DB_MIGRATION_URL`) for **postgres_direct** mode, which writes `public.*` only.
  - `SUPABASE_PUBLISHABLE_KEY` (optional) for the sign-in probes; the service-role key is used when it is absent.

> [!WARNING]
> Bun loads `.env` automatically, so a hosted project URL in `.env` would be picked up. The seed, verify and rollback commands print the target host (`[Seed] Target (SUPABASE_URL): host=127.0.0.1 (local)`) and **refuse any non-local host** (anything but `localhost`, `127.x.x.x`, `::1`, `host.docker.internal`, `*.localhost`) unless `--allow-remote` is passed explicitly.

### Execution modes

| Mode | Picked when | Creates logins | Notes |
| :--- | :--- | :---: | :--- |
| `supabase_client` | `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` | Yes | Creates `auth.users`, upserts every table with its real unique key, then finalizes (and publishes) the demo payroll run by signing in as the acting personas and calling the transition RPCs. |
| `postgres_direct` | `DATABASE_URL` only | No | Refuses with a clear message when any seeded persona has no `auth.users` row, instead of reporting success with no logins. Run `supabase_client` mode first. |
| `sql_export` (`--sql`) | no credentials | No | Writes `drizzle/seed.sql`. The script starts with the same `auth.users` guard and aborts before any insert when logins are missing. |
| `mock_in_memory` | `runSeed({ dbInstance })` | n/a | Unit tests and `seed:verify` without credentials. |

### CLI Command Reference

```powershell
# 1. Execute Seed Process (idempotent: run it twice on a clean stack and nothing changes)
# Automatically detects available database mode (Supabase Client, PostgreSQL Direct, or SQL Export)
# Non-local targets (anything other than localhost) are refused unless ALLOW_SEED=1 is set
# and --allow-remote is passed.
bun run seed

# 1b. Also seed the admin-only and second-HR test personas (needed to publish the demo payroll run)
bun scripts/seed-company.ts --with-test-personas

# 2. Run the verification suite: 32 checks = 20 core checks (incl. exact role counts
#    employee=20, team_lead=4, manager=1, hr_admin=1, plus hr_admin=2 / admin=1 when the
#    test personas are present, and a password sign-in probe for every seeded persona)
#    + 12 Phase 6 checks (see "Phase 6 seed data" below).
bun run seed:verify

# 3. Clean Rollback (base personas and test personas, their roles, data and logins).
#    With DATABASE_URL set it runs with triggers suppressed so the locked payroll/F&F rows go too;
#    through the API alone those rows cannot be deleted and the command reports which steps failed.
bun run seed:rollback

# 4. Generate Standalone SQL File (drizzle/seed.sql); add --with-test-personas to include them
bun run seed:sql

# Targeting anything other than the local stack needs an explicit opt-in:
bun run seed -- --allow-remote
```

The demo password is generated per seed run and printed once by the seed (`Demo Password (shown once)`); it is never written to the generated SQL. The sign-in probe of `seed:verify` uses it only when `SEED_DEMO_PASSWORD` is set to that value; otherwise the probe reports the password as unknown.

---

## 7. Guided End-to-End Demonstration Journey

Follow this 5-step script to showcase the onboarding and daily operational workflow:

### Step 1: Company Creation & System Settings
1. Log in as **HR Admin**: `kavita.rao@kirotech.in` / seed password.
2. Navigate to **Settings** (`/company-profile`).
3. Verify the typography letterhead: Legal Name (*Kiro Technologies India Private Limited*), CIN, GSTIN, PAN, and Bangalore address.
4. Navigate to **Policies** (`/attendance-codes` & `/leave-rules`). Review the statutory 50% Basic Wage rule, 12% PF ceiling, ₹21,000 ESI threshold, and multi-stage approval chains.

### Step 2: Department Directory & Reporting Hierarchy
1. Navigate to **People** (`/employees`).
2. Filter by department (*Frontend Platform*, *Backend Infrastructure*, *DevOps & QA*, *Product & Design*).
3. Open **Arjun Mehta** (Team Lead) to show the appointed lead status and upward link to **Vikramaditya Singhania** (Manager).
4. Open **Tushar Kulkarni** (Intern) to show the **ESI Eligible** tag and reporting link to **Arjun Mehta**.

### Step 3: Employee 1-Tap Check-In & Leave Request
1. Open an incognito browser window or log out.
2. Log in as **Ananya Sharma** (`ananya.sharma@kirotech.in` / seed password).
3. Notice the **1-Tap Home Hero Masthead**: tap **Mark Present (Office)**. Instant visual seal confirms attendance for today.
4. Tap **+ Apply for Leave**. Submit a 1-day Casual Leave for next week.
5. Notice the glanceable request badge: `Applied • Awaiting Team Lead review`.

### Step 4: Team Lead Daily Operations Cockpit
1. Log in as **Arjun Mehta** (`arjun.mehta@kirotech.in` / seed password).
2. Notice the zero-exit **Daily Operations Home Cockpit**:
   - **Self Check-In**: Top masthead allows immediate personal check-in.
   - **Actionable Approvals Inbox**: Surfaces Ananya's pending leave request with zero navigation.
   - **Team Today Roster**: Live roster showing Present, WFH, and Unmarked members of the Frontend team.
3. Click **Approve** on Ananya's request. Notice the request advances automatically to Step 2 (*Engineering Manager review*).

### Step 5: Monthly Payroll Execution & Statutory Payslip Generation
1. Switch back to **HR Admin** (`kavita.rao@kirotech.in`).
2. Navigate to **Payroll Runs** (`/payroll-runs`).
3. Click **Create Draft Run** for the current month.
4. Notice the rule snapshot freeze (`rule_snapshot: jsonb`) insulating this batch against subsequent policy changes.
5. Inspect generated employee payslips:
   - **Tushar Kulkarni** (Gross ₹20,000): Reflects ₹1,200 PF, **₹150 ESI (0.75%)**, and ₹200 PT.
   - **Deepika Raman** (Lead, Gross ₹1,00,000): Reflects **₹6,000 uncapped PF (12% of 50k Basic)** and exempt ESI.
   - **Vikramaditya** (Manager, Gross ₹1,80,000): Reflects **₹1,800 capped PF**, ₹22,000 TDS, and ₹200 PT.
6. Click **Finalize**, then sign in as the second HR (`priya.natarajan@kirotech.in`, test personas) or the admin (`imran.qureshi@kirotech.in`) and click **Publish Payslips** (2-step verification with `PUBLISH` confirmation). The preparer cannot publish their own run; payslips are then locked permanently with database-level immutability.

### Seeded payroll history (June 2026)

The seed inserts the June 2026 run as a **draft**, adds Harish Pillai's payslip (gross ₹50,000; deductions ₹3,800 = PF ₹1,800 + PT ₹200 + welfare ₹1,800; net ₹46,200), and only then moves the run through the allowed transitions: Kavita Rao finalizes it; with `--with-test-personas`, Priya Natarajan publishes it. Without the test personas no second publisher exists, so the run stays **finalized** (the payslip is not yet visible to the employee).

### Phase 6 seed data (ISS-07)

The seed also fills the Phase 6 tables so their flows have data on a fresh stack. Rows are keyed by fixed ids (families `e1`–`ed`). Rows keyed by a date (work sessions, tax years) take their id from that date. Dates that a flow reads as "today" are relative to the **seed day** (IST): work sessions, claims, notifications, onboarding due dates, the probation end date, the contract expiry and the tax year. Everything else uses fixed dates.

| Dataset | What is seeded | Flows |
| :--- | :--- | :--- |
| Departments | `teams.department`: Frontend Platform, Backend Infrastructure, DevOps & QA → *Engineering*; Product & Design → *Product & Design* | F-HR-01 |
| Second location | **Chennai Development Centre** (`CHN`, Tamil Nadu) with 4 location holidays (Pongal 15 Jan, Thiruvalluvar Day 16 Jan, Tamil New Year 14 Apr, Ayudha Pooja 19 Oct 2026); Divya Menon and Amitav Das work there; everyone else stays on Head Office | F-HR-20 |
| Document types | All 10 categories of 0090/0096 (ID proof … contract, other, receipt). The migration rows keep their ids; the seed resolves them by key | F-HR-13 |
| Employee documents | 11 documents, at least one of every type: Rohan Joshi (Aadhaar, rental agreement, degree, appointment letter), Ananya Sharma (offer letter, experience certificate), Tushar Kulkarni (internship contract, **expiring in 21 days**), Harish Pillai (relieving letter), Tanya Kapoor (no-dues declaration), two claim receipts. In `supabase_client` mode a small placeholder PDF is stored in the `employee-documents` bucket so each downloads; SQL mode writes the rows only | F-EMP-13, F-HR-13 |
| Assets | 3 assets. Rohan Joshi's MacBook (`KIRO-LT-0101`) and **Tanya Kapoor's Dell Latitude 7440** (`KIRO-LT-0403`) are assigned; a spare monitor is in store. Tanya's assignment gives her open settlement a pending "Return Dell Latitude 7440" checkpoint (trigger of 0091), so her clearance and settlement stay blocked until the laptop is returned | F-HR-15 |
| HR letter | Rohan Joshi's appointment letter **APP/2024/0001**, filed as his appointment-letter document. `letter_counters` (appointment, 2024) is raised to at least 1 so a new letter never reuses the number | F-EMP-13, F-HR-14 |
| Reimbursements | The 6 categories of 0096. **Submitted**: Ananya Sharma, Travel ₹1,850 (expense 3 days before the seed day), waiting for Arjun Mehta. **Approved**: Karthik Nair, Internet and phone ₹999 (12 days before), approved by Arjun Mehta and unpaid, so the next payroll run pays it. Each claim has its receipt and history events | F-EMP-14, F-HR-16 |
| Tax declarations | For the financial year of the seed day: Vikramaditya Singhania (old regime, verified by Kavita Rao), Deepika Raman (old regime with rent, submitted), Rohan Joshi (new regime, submitted) | F-EMP-12 |
| Onboarding & probation | Meenakshi Sundaram: the 7 checklist tasks of 0094 (3 done, 1 waived, 1 overdue, 2 upcoming) and `probation_end_date` = seed day + 7 (`on_probation`), inside the 7-day review window, so the probation-review job notifies Vikramaditya Singhania | F-TL-09, F-HR-19, F-MGR-08 |
| Work sessions | Frontend Platform (Arjun Mehta + 5 members), the **last 5 working days before the seed day** (weekends and mandatory holidays skipped). Each day has an office check-in around 09:10–09:40 IST, a lunch break and a check-out around 18:15–18:55, plus the matching `P` attendance entry. The seed day itself is left open so check-in can be tested. A day the person is on leave is skipped (Rohan Joshi's approved leave). A day that already has a real session keeps that session | Work Hours, F-TL-*, F-HR-* |
| Notifications | 6 recent bell items: approval waiting for Arjun Mehta and Vikramaditya Singhania, Karthik Nair's rejection, Rohan Joshi's approval, Arjun's claim to review, Karthik's approved claim | F-EMP-16 |
| Salary history | 52 rows: for each of the 26 employees, the joining salary (from the join date) and the April 2026 annual revision to today's salary | ISS-18 (history API) |

**Idempotency.** On a re-run, catalogue and master rows (location, departments, probation, document types, categories) are upserted. Lifecycle rows (documents, letters, assignments, claims, events, declarations, tasks, sessions, notifications, salary history) are insert-only (`ON CONFLICT DO NOTHING`), so a re-run never undoes what a flow changed. An asset assignment that already exists is never re-inserted, because the 0091 guard would refuse it. On a later day a re-run adds that day's work sessions, and the rows written earlier keep their original dates. For a baseline that matches the current day, rebuild the stack and seed again.

**Rollback.** With `DATABASE_URL`, `seed:rollback` deletes the Phase 6 rows of the seeded people (claims and their history, letters, assignments, documents and their stored files, tasks, declarations, salary history, sessions, notifications), the seeded assets, and the Chennai location with its holidays. Through the API alone, the append-only claim history and the approved claim cannot be deleted (0096), so that path reports those steps as failed.

---

## 8. Verification & Idempotency Safeguards

The seed process includes multi-layered safeguards:
- **Idempotency**: All records are keyed by deterministic UUIDs. Every upsert names its table's real unique key (`user_roles (user_id, role)`, `manager_teams (manager_employee_id, team_id)`, `leave_balances (employee_id, code_id, year)`, `payslips (payroll_run_id, employee_id)`, `attendance_entries (employee_id, date)`, primary keys elsewhere), GoTrue's "already been registered" answer counts as success, and locked rows (finalized/published payroll, settled F&F) are never rewritten. Seeding twice on a clean stack is a no-op the second time.
- **Clean-stack safety**: on an empty database the bootstrap trigger (migration 0022) grants `hr_admin` to the first login; the seed makes that login Kavita Rao and removes any stray bootstrap grant from non-HR personas, so role counts stay exact.
- **Target Guard**: `bun run seed`, `seed:rollback`, `seed:verify` and dry runs print the target host and refuse any non-local `DATABASE_URL` or `SUPABASE_URL` unless `ALLOW_SEED=1` is set exactly **and** `--allow-remote` is passed. Use both only for a throwaway database. The production migration URL is never read.
- **Random Demo Password**: a new password is generated per run and printed once. It is never committed to the repository or written to `drizzle/seed.sql`. Accounts that already existed keep their previous password.
- **Rollback Safety**: `bun run seed:rollback` filters by the deterministic UUID sets (base and test personas), so pre-existing users or production records are never touched.
- **Automated Test Coverage**: `bun test tests/unit/seed-company.test.ts` covers the target guards, the random demo password, the upsert conflict targets, the payroll insert order and deductions, the already-registered handling, the test personas, the 90-day alumni window and the verify sign-in probe. `bun test tests/unit/seed-phase6-data.test.ts` checks the Phase 6 rows against the schema read from the migrations (NOT NULL, enums, column types, foreign keys by id). It also covers the dates relative to the seed day, insert-only client and SQL modes, the 12 Phase 6 verify checks, and rollback.
- **Phase 6 verify checks** (`seed:verify`): team departments; the CHN location with 4 holidays and 2 employees; 10 document types; 11 documents covering every type; 3 assets, 2 open assignments and Tanya Kapoor's pending asset checkpoint; the issued letter and its document; 1 submitted and 1 approved claim, each with a receipt and history; declarations for 3 employees; Meenakshi Sundaram's 7 tasks and probation date; Frontend Platform sessions over at least 5 days for 6 people, each closed with a break; 6 notifications; 52 salary history rows.
$$
