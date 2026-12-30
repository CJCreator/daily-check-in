/**
 * Canonical Query Keys and Invalidation Strategy
 *
 * Single source of truth for all TanStack Query cache keys across the application.
 */

export const REFERENCE_DATA_TTL_MS = 5 * 60 * 1000; // Codes, holidays, rules, company profile
export const USER_SESSION_TTL_MS = 60 * 1000; // User roles & identity
export const DYNAMIC_DATA_TTL_MS = 0; // Requests, punches, approvals

export const queryKeys = {
  me: () => ["me"] as const,
  roles: () => ["all-roles"] as const,
  isSkipLevelOverrider: (employeeId?: string | null) =>
    ["is-skip-level-overrider", employeeId] as const,
  managedTeams: (employeeId?: string | null) =>
    ["managed-teams", employeeId ?? "none"] as const,
  managerLinks: () => ["manager-links"] as const,
  signupOpen: () => ["signup-open"] as const,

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

  entries: {
    all: () => ["entries"] as const,
    month: (month: string, employeeId?: string | null) =>
      ["entries", month, employeeId ?? "all"] as const,
    day: (date: string) => ["entries", "day", date] as const,
  },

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

  notifications: () => ["notifications"] as const,

  documents: Object.assign(() => ["employee-documents"] as const, {
    all: () => ["employee-documents"] as const,
    types: () => ["document-types"] as const,
    mine: () => ["my-documents"] as const,
    employee: (employeeId?: string | null) =>
      ["employee-documents", employeeId ?? "all"] as const,
    expiring: () => ["expiring-documents"] as const,
  }),

  onboarding: Object.assign(() => ["onboarding-tasks"] as const, {
    tasks: (owner: string = "all") => ["onboarding-tasks", owner] as const,
    allTasks: () => ["onboarding-tasks"] as const,
    mine: () => ["my-onboarding-tasks"] as const,
    probation: () => ["probation-due"] as const,
    settings: () => ["onboarding-settings"] as const,
  }),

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

  statutory: {
    baseSalaries: () => ["base-salaries"] as const,
    details: () => ["statutory-details"] as const,
  },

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

  taxDeclaration: (financialYear?: string, employeeId?: string | null) =>
    financialYear
      ? (["tax-declaration", financialYear, employeeId || "me"] as const)
      : (["tax-declaration"] as const),
} as const;
