# CheckInDaily

Enterprise-grade Human Resource Management System (HRMS), granular timekeeping platform, configurable multi-stage leave approval engine, and statutory Indian payroll processing system.

Built on **TanStack Start v1 (React 19, Vite)** and **Supabase PostgreSQL**, CheckInDaily guarantees mathematical determinism, verifiability, and zero unauthenticated data leaks.

---

## Key Architecture & Features

### 1. Granular Timekeeping & Attendance

- Deterministic work sessions, granular clock-in / clock-out punches, and break tracking.
- Configurable attendance codes (Present, Week Off, Paid Holiday, Comp Leave, On Duty, WFH, Late Arrival).
- Attendance lockouts, loss-of-pay (LOP) deductions, and monthly attendance reconciliation.

### 2. Multi-Stage Leave & Approval Engine

- Hierarchical approvals (Direct Manager -> Department Head -> HR Admin).
- Configurable leave types (Earned Leave, Sick Leave, Casual Leave, Comp Off).
- Cumulative leave accrual, calendar year rollover rules, and earned comp-off validity tracking.

### 3. Statutory Indian Payroll & Tax Engine

- Compliant calculations for EPF, ESI, Professional Tax (PT), and Tax Deducted at Source (TDS).
- Dual tax regimes (Old vs. New Regime) with declaration forms and verification workflows.
- Post-publish immutability: payroll runs freeze salary rules into immutable snapshots.
- Automated payslip generation with customizable letterhead and organization profile.

### 4. Employee Offboarding & Full & Final (FnF) Settlement

- Complete exit lifecycle: resignation/termination, multi-departmental clearance checkpoints.
- Statutory gratuity calculations, leave encashment, and synthesized settlement payslips.
- Post-exit Alumni Vault for secure, immutable access to service certificates and tax forms.

### 5. Enterprise Security & Determinism

- **Zero-AI Determinism**: All business logic, wage math, and statutory withholdings run as pure, deterministic TypeScript and SQL functions.
- **Database-Enforced Security**: PostgreSQL Row-Level Security (RLS), column-level access controls, and `SECURITY DEFINER` stored procedures ensure zero data leaks.

---

## Getting Started

### Prerequisites

- [Bun](https://bun.sh) (v1.3.8 pinned runtime)
- Node.js 20+ (for tooling compatibility)
- A Supabase project (local CLI or hosted cloud instance)

### Installation & Environment Setup

1. **Clone the repository:**

   ```sh
   git clone <this-repository-url>
   cd daily-check-in
   ```

2. **Install dependencies:**

   ```sh
   bun install --frozen-lockfile
   ```

3. **Configure environment variables:**
   Copy `.env.example` to `.env` and fill in your Supabase credentials:

   ```sh
   cp .env.example .env
   ```

   Ensure the following key variables are configured in `.env`:
   - `SUPABASE_URL` and `VITE_SUPABASE_URL`: Your Supabase API URL.
   - `SUPABASE_PUBLISHABLE_KEY` and `VITE_SUPABASE_PUBLISHABLE_KEY`: Anon/public API key.
   - `SUPABASE_SERVICE_ROLE_KEY`: Service role secret key (server-only).
   - `DATABASE_URL`: Direct PostgreSQL connection string for migrations and seeding.
   - `LOVABLE_CRON_SECRET`: Secret token for invoking automated cron routes.

4. **Start the development server:**
   ```sh
   bun run dev
   ```

---

## Testing & Verification

```sh
# Run unit test suite
bun test tests/unit

# Run full test suite (unit, integration, perf)
bun run test

# Type checking
bun run typecheck
bun run typecheck:tests

# Linting & Formatting
bun run lint
bun run format

# Asset budgets verification
bun run test:budgets
```

---

## Enterprise Demonstration & Seed Data

To populate the application with a realistic 26-member organization hierarchy, Indian-market salary structures, leave rules, and 2026 holiday calendars:

```sh
# Run the seed engine
bun run seed

# Run verification suite (11 automated integrity checks)
bun run seed:verify

# Rollback demo data safely
bun run seed:rollback
```

For complete documentation on credentials, personas, statutory salary breakdown, leave workflows, and guided demo walkthroughs, see [SEEDED-ONBOARDING-GUIDE.md](docs/SEEDED-ONBOARDING-GUIDE.md).

For comprehensive product architecture and domain specifications, see [docs/PRODUCT-GUIDE.md](docs/PRODUCT-GUIDE.md) and [docs/PROJECT-DOCUMENTATION.md](docs/PROJECT-DOCUMENTATION.md).

---

## Build with Lovable

This project was built with [Lovable](https://lovable.dev).

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/77d6f5af-b6dd-4689-8991-3cc7d2cd034d).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.
