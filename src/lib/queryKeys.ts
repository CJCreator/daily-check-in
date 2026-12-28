/**
 * Canonical Query Keys and Invalidation Strategy (Ticket 10 & Ticket 32)
 *
 * Single source of truth for all TanStack Query cache keys across the application.
 * Replaces unstructured string arrays with type-safe hierarchical key factories,
 * documents cache lifecycles (TTLs), and specifies explicit mutation invalidation rules.
 */

/**
 * Standard Cache TTL Policies
 */
export const REFERENCE_DATA_TTL_MS = 5 * 60 * 1000; // 5 minutes: Codes, holidays, rules, company profile
export const USER_SESSION_TTL_MS = 60 * 1000; // 1 minute: User roles & identity
export const DYNAMIC_DATA_TTL_MS = 0; // Immediate revalidation: Requests, punches, approvals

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
  managerLinks: () => ["manager-links"] as const,
  signupOpen: () => ["signup-open"] as const,

  // Reference Data (Cached with 5-minute TTL)
  companyProfile: () => ["company_profile"] as const,
  codes: () => ["codes"] as const,
  codeUsage: (codeIds: string[]) =>
    ["code-usage", [...codeIds].sort().join(",")] as const,
  holidays: () => ["holidays"] as const,
  salaryRules: () => ["salary-rules"] as const,
  teams: () => ["teams"] as const,
  employees: () => ["employees"] as const,
  chains: () => ["chains"] as const,
  policyWarningThresholds: () => ["policy-warning-thresholds"] as const,
  locations: () => ["locations"] as const,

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
    queue: () => ["requests", "queue"] as const,
    months: (months: string[]) =>
      ["requests", "months", months.join(",")] as const,
    day: (date: string) => ["requests", "day", date] as const,
    details: (requestId: string) => ["requests", "detail", requestId] as const,
  },

  // Payroll & Payslips
  payrollRuns: () => ["payroll-runs"] as const,
  payrollBlockers: (runId?: string | null) =>
    ["payroll-blockers", runId ?? "none"] as const,
  payrollConflicts: (runId?: string | null) =>
    ["payroll-conflicts", runId ?? "none"] as const,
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

  // Leave Balances, Comp-off Credits & Scheduled Jobs
  leaveBalances: Object.assign(
    (employeeId?: string | null) =>
      employeeId
        ? (["leave-balances", "employee", employeeId] as const)
        : (["leave-balances"] as const),
    {
      all: () => ["leave-balances"] as const,
      employee: (employeeId?: string | null) =>
        ["leave-balances", "employee", employeeId ?? "none"] as const,
    },
  ),
  compOffCredits: Object.assign(() => ["comp-off-credits"] as const, {
    all: () => ["comp-off-credits"] as const,
    pending: () => ["comp-off-credits", "pending"] as const,
    employee: (employeeId?: string | null) =>
      ["comp-off-credits", "employee", employeeId ?? "none"] as const,
  }),
  cronRuns: () => ["cron-runs"] as const,
  scheduledJobRuns: () => ["cron-scheduled-job-runs"] as const,
  latestCronRun: (jobName: string) => ["cron-latest", jobName] as const,

  // Notifications
  notifications: () => ["notifications"] as const,

  // Documents
  documents: Object.assign(() => ["employee-documents"] as const, {
    all: () => ["employee-documents"] as const,
    types: () => ["document-types"] as const,
    mine: () => ["my-documents"] as const,
    employee: (employeeId?: string | null) =>
      ["employee-documents", employeeId ?? "all"] as const,
    expiring: () => ["expiring-documents"] as const,
  }),

  // Onboarding
  onboarding: Object.assign(() => ["onboarding-tasks"] as const, {
    tasks: (owner: string = "all") => ["onboarding-tasks", owner] as const,
    allTasks: () => ["onboarding-tasks"] as const,
    mine: () => ["my-onboarding-tasks"] as const,
    probation: () => ["probation-due"] as const,
    settings: () => ["onboarding-settings"] as const,
  }),

  // Reimbursements
  reimbursements: Object.assign(() => ["reimbursements"] as const, {
    all: (status?: string | null, employeeId?: string | null) =>
      status !== undefined || employeeId !== undefined
        ? ([
            "reimbursements",
            "all",
            status ?? null,
            employeeId ?? null,
          ] as const)
        : (["reimbursements"] as const),
    mine: () => ["reimbursements", "mine"] as const,
    toApprove: () => ["reimbursements", "to-approve"] as const,
    categories: () => ["reimbursement-categories"] as const,
  }),

  // Statutory
  statutory: {
    baseSalaries: () => ["base-salaries"] as const,
    details: () => ["statutory-details"] as const,
  },

  // Worktime / Timekeeping
  worktime: {
    shiftSettings: () => ["work-shift-settings"] as const,
    sessionsAll: () => ["work-sessions"] as const,
    sessionsDay: (date: string) => ["work-sessions", date] as const,
    sessionsEmployeeDay: (employeeId?: string | null, date?: string) =>
      ["work-sessions", "employee", employeeId ?? "none", date] as const,
    sessionsEmployeeDayAll: (employeeId?: string | null, date?: string) =>
      ["work-sessions-all", "employee", employeeId ?? "none", date] as const,
    sessionsEmployeeRange: (
      employeeId: string | null,
      from: string,
      to: string,
    ) => ["work-sessions", "employee", employeeId ?? "none", from, to] as const,
    breaksAll: () => ["work-breaks"] as const,
    breaksSession: (date: string, sessionIds: string[]) =>
      ["work-breaks", date, [...sessionIds].sort().join(",")] as const,
  },

  // Tax Declarations
  taxDeclaration: (financialYear?: string, employeeId?: string | null) =>
    financialYear
      ? (["tax-declaration", financialYear, employeeId || "me"] as const)
      : (["tax-declaration"] as const),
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
 *    - Invalidate `queryKeys.requests.queue()`
 *    - Invalidate `queryKeys.entries.month(month, employeeId)`
 *
 * 3. Approving / Rejecting Request:
 *    - Invalidate `queryKeys.requests.queue()`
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
