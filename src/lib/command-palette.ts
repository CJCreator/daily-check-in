export type PaletteRoute = {
  path: string;
  label: string;
  category: "Primary" | "Management" | "Administration";
};

export type PaletteAction = {
  id: string;
  label: string;
  description: string;
  category: "Daily Actions" | "Approvals" | "Management" | "Payroll";
  rolesAllowed?: string[];
};

export type ScopedPerson = {
  id: string;
  name: string;
  email?: string;
  department?: string;
  role?: string;
  salary?: number | null;
  ctc?: number | null;
  bank_account_number?: string | null;
};

export const DESTRUCTIVE_KEYWORDS = [
  "delete",
  "terminate",
  "destroy",
  "publish payroll",
  "wipe",
  "drop",
  "finalize f&f",
  "remove employee",
];

/**
 * Checks whether an action name constitutes a forbidden destructive action.
 */
export function isDestructiveAction(label: string): boolean {
  const lower = label.toLowerCase();
  return DESTRUCTIVE_KEYWORDS.some((kw) => lower.includes(kw));
}

/**
 * Strips compensation fields from employee search results for non-HR viewers.
 */
export function sanitizePersonForViewer(
  person: ScopedPerson,
  isHr: boolean,
): ScopedPerson {
  if (isHr) return { ...person };
  const { salary, ctc, bank_account_number, ...sanitized } = person;
  return sanitized;
}

/**
 * Derives navigation routes accessible to the current user's roles.
 */
export function getAllowedRoutesForRoles(roles: string[]): PaletteRoute[] {
  const isHr = roles.includes("hr_admin");
  const isManager = roles.includes("manager");
  const isTeamLead = roles.includes("team_lead");
  const isApprover = isHr || isManager || isTeamLead;

  const routes: PaletteRoute[] = [
    { path: "/home", label: "Home Cockpit", category: "Primary" },
    { path: "/mark", label: "Attendance Calendar", category: "Primary" },
    { path: "/requests", label: "My Leave Requests", category: "Primary" },
    { path: "/my-payslips", label: "My Payslips", category: "Primary" },
  ];

  if (isApprover) {
    routes.push(
      { path: "/approvals", label: "Approval Inbox", category: "Management" },
      {
        path: "/employees",
        label: "Employee Directory",
        category: "Management",
      },
      {
        path: "/report",
        label: "Attendance Matrix Report",
        category: "Management",
      },
      {
        path: "/work-hours",
        label: "Work Hours & Shift Records",
        category: "Management",
      },
    );
  }

  if (isHr) {
    routes.push(
      {
        path: "/payroll-runs",
        label: "Payroll Runs",
        category: "Administration",
      },
      {
        path: "/onboard",
        label: "Onboard New Employee",
        category: "Administration",
      },
      {
        path: "/holidays",
        label: "Company Holidays",
        category: "Administration",
      },
      { path: "/codes", label: "Attendance Codes", category: "Administration" },
      { path: "/chains", label: "Approval Chains", category: "Administration" },
      {
        path: "/salary-rules",
        label: "Salary Rules & Tax",
        category: "Administration",
      },
      {
        path: "/system-health",
        label: "System Health & Cron",
        category: "Administration",
      },
    );
  }

  return routes;
}

/**
 * Derives safe, role-guarded actions. Guaranteed never to contain destructive operations.
 */
export function getAllowedActionsForRoles(
  roles: string[],
  options?: { isClockedIn?: boolean; waitingApprovals?: number },
): PaletteAction[] {
  const isHr = roles.includes("hr_admin");
  const isManager = roles.includes("manager");
  const isTeamLead = roles.includes("team_lead");
  const isApprover = isHr || isManager || isTeamLead;

  const actions: PaletteAction[] = [];

  // Safe daily actions
  actions.push({
    id: "start-day",
    label: options?.isClockedIn ? "View Work Cockpit" : "Start Day",
    description: options?.isClockedIn
      ? "View shift progress on Home"
      : "1-action check-in and start work clock",
    category: "Daily Actions",
  });

  actions.push({
    id: "apply-leave",
    label: "Apply for Leave",
    description: "Submit a planned leave or attendance exception",
    category: "Daily Actions",
  });

  if (isApprover) {
    actions.push({
      id: "approve-next",
      label: "Approve Next Request",
      description: options?.waitingApprovals
        ? `${options.waitingApprovals} request(s) awaiting your decision`
        : "Jump to pending approval queue",
      category: "Approvals",
      rolesAllowed: ["hr_admin", "manager", "team_lead"],
    });

    actions.push({
      id: "find-employee",
      label: "Find Employee",
      description: "Search employee directory and open profile",
      category: "Management",
      rolesAllowed: ["hr_admin", "manager", "team_lead"],
    });
  }

  if (isHr) {
    actions.push({
      id: "create-payroll-draft",
      label: "Create Payroll Draft",
      description: "Initialize and compute a new monthly payroll run",
      category: "Payroll",
      rolesAllowed: ["hr_admin"],
    });

    actions.push({
      id: "onboard-employee",
      label: "Onboard Employee",
      description: "Set up profile, compensation, and statutory IDs",
      category: "Management",
      rolesAllowed: ["hr_admin"],
    });
  }

  // Safety filter: double check no destructive actions exist
  return actions.filter((act) => !isDestructiveAction(act.label));
}

export type ScopedSearchParams = {
  query: string;
  roles: string[];
  people?: ScopedPerson[];
  requests?: Array<{ id: string; date: string; code: string; status: string }>;
  payslips?: Array<{ id: string; month: string; net_pay?: number }>;
  payrollRuns?: Array<{ id: string; month: string; status: string }>;
};

/**
 * Searches across people (sanitized), personal requests, payslips, and HR payroll runs.
 */
export function executeScopedSearch({
  query,
  roles,
  people = [],
  requests = [],
  payslips = [],
  payrollRuns = [],
}: ScopedSearchParams) {
  const clean = query.trim().toLowerCase();
  if (!clean)
    return { people: [], requests: [], payslips: [], payrollRuns: [] };

  const isHr = roles.includes("hr_admin");

  const matchingPeople = people
    .filter(
      (p) =>
        p.name.toLowerCase().includes(clean) ||
        (p.department && p.department.toLowerCase().includes(clean)) ||
        (p.email && p.email.toLowerCase().includes(clean)),
    )
    .slice(0, 5)
    .map((p) => sanitizePersonForViewer(p, isHr));

  const matchingRequests = requests
    .filter(
      (r) =>
        r.date.includes(clean) ||
        r.code.toLowerCase().includes(clean) ||
        r.status.toLowerCase().includes(clean),
    )
    .slice(0, 4);

  const matchingPayslips = payslips
    .filter((p) => p.month.toLowerCase().includes(clean))
    .slice(0, 4);

  const matchingPayrollRuns = isHr
    ? payrollRuns
        .filter(
          (pr) =>
            pr.month.toLowerCase().includes(clean) ||
            pr.status.toLowerCase().includes(clean),
        )
        .slice(0, 4)
    : [];

  return {
    people: matchingPeople,
    requests: matchingRequests,
    payslips: matchingPayslips,
    payrollRuns: matchingPayrollRuns,
  };
}
