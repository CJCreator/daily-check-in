/**
 * Canonical Query Keys and Invalidation Strategy (Ticket 10)
 *
 * Single source of truth for all TanStack Query cache keys across the application.
 * Replaces unstructured string arrays with type-safe hierarchical key factories,
 * documents cache lifecycles (TTLs), and specifies explicit mutation invalidation rules.
 */

/**
 * Standard Cache TTL Policies
 */
export const REFERENCE_DATA_TTL_MS = 5 * 60 * 1000; // 5 minutes: Codes, holidays, rules, company profile
export const USER_SESSION_TTL_MS = 60 * 1000;       // 1 minute: User roles & identity
export const DYNAMIC_DATA_TTL_MS = 0;               // Immediate revalidation: Requests, punches, approvals

/**
 * Type-safe query key factories
 */
export const queryKeys = {
  // Authentication & Identity (Scoped to authenticated session)
  me: () => ["me"] as const,
  roles: () => ["all-roles"] as const,
  isSkipLevelOverrider: (employeeId?: string | null) =>
    ["is-skip-level-overrider", employeeId] as const,
  managedTeams: (employeeId?: string | null) =>
    ["managed-teams", employeeId ?? "none"] as const,

  // Reference Data (Cached with 5-minute TTL)
  companyProfile: () => ["company_profile"] as const,
  codes: () => ["codes"] as const,
  holidays: () => ["holidays"] as const,
  salaryRules: () => ["salary-rules"] as const,
  teams: () => ["teams"] as const,
  employees: () => ["employees"] as const,
  chains: () => ["chains"] as const,
  policyWarningThresholds: () => ["policy-warning-thresholds"] as const,

  // Attendance Entries (Scoped by month and/or employee)
  entries: {
    all: () => ["entries"] as const,
    month: (month: string, employeeId?: string | null) =>
      ["entries", month, employeeId ?? "all"] as const,
    day: (date: string) => ["entries", "day", date] as const,
  },

  // Leave Requests & Approvals
  requests: {
    all: () => ["requests"] as const,
    mine: (employeeId?: string | null) =>
      ["requests", "mine", employeeId ?? "none"] as const,
    scoped: () => ["requests", "scope"] as const,
    details: (requestId: string) => ["requests", "detail", requestId] as const,
  },

  // Payroll & Payslips
  payrollRuns: () => ["payroll-runs"] as const,
  payslips: {
    all: () => ["payslips"] as const,
    mine: (employeeId?: string | null) =>
      ["payslips", "mine", employeeId ?? "none"] as const,
    run: (runId: string | null) =>
      ["payslips", "run", runId ?? "none"] as const,
    runEmployeeKeys: (runIds?: string[]) =>
      [
        "payslips",
        "run-employee-keys",
        runIds ? [...runIds].sort().join(",") : "all",
      ] as const,
  },

  // Leave Balances & Scheduled Jobs
  leaveBalances: () => ["leave-balances"] as const,
  cronRuns: () => ["cron-runs"] as const,
  scheduledJobRuns: () => ["cron-scheduled-job-runs"] as const,
  latestCronRun: (jobName: string) => ["cron-latest", jobName] as const,
} as const;

/**
 * Cache Invalidation Guidelines:
 *
 * 1. Punching / Marking Attendance:
 *    - Invalidate `queryKeys.entries.month(month, employeeId)`
 *    - Invalidate `queryKeys.entries.day(date)`
 *    - Do NOT invalidate reference queries (codes, holidays)
 *
 * 2. Submitting / Withdrawing Leave Request:
 *    - Invalidate `queryKeys.requests.mine(employeeId)`
 *    - Invalidate `queryKeys.requests.scoped()`
 *    - Invalidate `queryKeys.entries.month(month, employeeId)`
 *
 * 3. Approving / Rejecting Request:
 *    - Invalidate `queryKeys.requests.scoped()`
 *    - Invalidate `queryKeys.requests.mine(employeeId)`
 *    - Invalidate `queryKeys.entries.month(...)` for target employee
 *    - Invalidate `queryKeys.leaveBalances()`
 *
 * 4. Payroll Run Generation / Finalization:
 *    - Invalidate `queryKeys.payrollRuns()`
 *    - Invalidate `queryKeys.payslips.run(runId)`
 *
 * 5. Sign Out / Session Switch:
 *    - `queryClient.clear()` to prevent any stale permission leaks across logins
 */
