import {
  canOpenAccess,
  canViewAuditLog,
  canViewGoLive,
  canViewPilotReconciliation,
} from "@/lib/nav";
import type { Role } from "@/lib/roles";
import {
  holdsAtLeast,
  roleGrantsAtLeast,
  type PermissionKey,
} from "@/lib/permissions";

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
  requiredPermission?: PermissionKey;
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
export function getAllowedRoutesForRoles(roles: Role[]): PaletteRoute[] {
  const isHr = holdsAtLeast(roles, "people.edit", "org");
  const isManager = roleGrantsAtLeast(
    roles,
    "manager",
    "request.approve",
    "managed",
  );
  const isTeamLead = roleGrantsAtLeast(
    roles,
    "team_lead",
    "request.approve",
    "team",
  );
  const isApprover = isHr || isManager || isTeamLead;

  const routes: PaletteRoute[] = [
    { path: "/home", label: "Home Cockpit", category: "Primary" },
    { path: "/mark", label: "Attendance Calendar", category: "Primary" },
    { path: "/requests", label: "My Leave Requests", category: "Primary" },
    { path: "/my-payslips", label: "My Payslips", category: "Primary" },
    {
      path: "/tax-declaration",
      label: "Tax Declaration",
      category: "Primary",
    },
    { path: "/my-documents", label: "My Documents", category: "Primary" },
    {
      path: "/reimbursements",
      label: "Reimbursement Claims",
      category: "Primary",
    },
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
        path: "/onboarding-checklist",
        label: "Onboarding Checklist",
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
        path: "/assets",
        label: "Company Assets",
        category: "Administration",
      },
      {
        path: "/documents",
        label: "Employee Documents",
        category: "Administration",
      },
      {
        path: "/letters",
        label: "HR Letters",
        category: "Administration",
      },
      {
        path: "/holidays",
        label: "Company Holidays",
        category: "Administration",
      },
      {
        path: "/locations",
        label: "Locations",
        category: "Administration",
      },
      ...(holdsAtLeast(roles, "leave.balance.adjust", "org")
        ? [
            {
              path: "/balances-import",
              label: "Opening Leave Balances",
              category: "Administration" as const,
            },
          ]
        : []),
      {
        path: "/hr-reports",
        label: "HR Reports",
        category: "Administration",
      },
      {
        path: "/policies",
        label: "Policies (Shifts, Leave, Exit)",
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
        path: "/data-retention",
        label: "Data Retention",
        category: "Administration",
      },
      {
        path: "/system-health",
        label: "System Health",
        category: "Administration",
      },
    );
  }

  if (canViewPilotReconciliation(roles)) {
    routes.push({
      path: "/pilot-reconciliation",
      label: "Pilot Reconciliation",
      category: "Administration",
    });
  }

  if (canOpenAccess(roles)) {
    routes.push({
      path: "/access",
      label: "Roles & access",
      category: "Administration",
    });
  }

  if (canViewAuditLog(roles)) {
    routes.push({
      path: "/audit-log",
      label: "Audit log",
      category: "Administration",
    });
  }

  if (canViewGoLive(roles)) {
    routes.push({
      path: "/go-live",
      label: "Go-live readiness",
      category: "Administration",
    });
  }

  return routes;
}

/**
 * Derives safe, role-guarded actions. Guaranteed never to contain destructive operations.
 */
export function getAllowedActionsForRoles(
  roles: Role[],
  options?: { isClockedIn?: boolean; waitingApprovals?: number },
): PaletteAction[] {
  const isHr = holdsAtLeast(roles, "people.edit", "org");
  const isManager = roleGrantsAtLeast(
    roles,
    "manager",
    "request.approve",
    "managed",
  );
  const isTeamLead = roleGrantsAtLeast(
    roles,
    "team_lead",
    "request.approve",
    "team",
  );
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
      requiredPermission: "request.approve",
    });

    actions.push({
      id: "find-employee",
      label: "Find Employee",
      description: "Search employee directory and open profile",
      category: "Management",
      requiredPermission: "people.view",
    });
  }

  if (isHr) {
    actions.push({
      id: "create-payroll-draft",
      label: "Create Payroll Draft",
      description: "Initialize and compute a new monthly payroll run",
      category: "Payroll",
      requiredPermission: "payroll.run",
    });

    actions.push({
      id: "onboard-employee",
      label: "Onboard Employee",
      description: "Set up profile, compensation, and statutory IDs",
      category: "Management",
      requiredPermission: "people.edit",
    });
  }

  // Safety filter: double check no destructive actions exist
  return actions.filter((act) => !isDestructiveAction(act.label));
}

export type ScopedSearchParams = {
  query: string;
  roles: Role[];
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

  const canSeeCompensation = holdsAtLeast(roles, "salary.view", "org");
  const canSeePayrollRuns = holdsAtLeast(roles, "payroll.run", "org");

  const matchingPeople = people
    .filter(
      (p) =>
        p.name.toLowerCase().includes(clean) ||
        (p.department && p.department.toLowerCase().includes(clean)) ||
        (p.email && p.email.toLowerCase().includes(clean)),
    )
    .slice(0, 5)
    .map((p) => sanitizePersonForViewer(p, canSeeCompensation));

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

  const matchingPayrollRuns = canSeePayrollRuns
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
