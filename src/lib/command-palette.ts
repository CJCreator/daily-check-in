import {
  canReachPath,
  getManageHubs,
  getPrimaryNav,
  NAV_ROUTES,
  type HubId,
  type NavOptions,
  type NavPath,
} from "@/lib/nav";
import type { Role } from "@/lib/roles";
import { holdsAtLeast, type PermissionKey } from "@/lib/permissions";

export type PaletteRoute = {
  path: string;
  label: string;
  category: "Primary" | "Management" | "Administration";
  /** Extra words the palette matches on (from the nav registry). */
  keywords?: readonly string[];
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
  const {
    salary: _salary,
    ctc: _ctc,
    bank_account_number: _bank_account_number,
    ...sanitized
  } = person;
  return sanitized;
}

const HUB_CATEGORY: Record<HubId, PaletteRoute["category"]> = {
  me: "Primary",
  team: "Management",
  people: "Management",
  payroll: "Administration",
  policies: "Administration",
  admin: "Administration",
};

/**
 * The palette's navigation list: exactly the destinations the header and the Manage hubs list
 * (both come from the nav registry), so the palette never offers a route the guard denies.
 */
export function getAllowedRoutesForRoles(
  roles: Role[],
  opts?: NavOptions,
): PaletteRoute[] {
  const byPath = new Map(NAV_ROUTES.map((route) => [route.path, route]));
  const toPaletteRoute = (
    to: NavPath,
    navLabel: string,
    category: PaletteRoute["category"],
  ): PaletteRoute => {
    const route = byPath.get(to);
    const label = opts?.isSettledAlumni
      ? navLabel
      : (route?.paletteLabel ?? navLabel);
    return route?.keywords
      ? { path: to, label, category, keywords: route.keywords }
      : { path: to, label, category };
  };

  const routes = getPrimaryNav(roles, opts).map((item) =>
    toPaletteRoute(item.to, item.label, "Primary"),
  );
  for (const hub of getManageHubs(roles, opts)) {
    for (const link of hub.links) {
      routes.push(toPaletteRoute(link.to, link.label, HUB_CATEGORY[hub.id]));
    }
  }
  return routes;
}

/**
 * Derives safe actions. Each action is offered only when the screen it opens is reachable, so the
 * palette and the guard agree; settled alumni get none (no check-in, no leave). Guaranteed never to
 * contain destructive operations.
 */
export function getAllowedActionsForRoles(
  roles: Role[],
  options?: {
    isClockedIn?: boolean;
    waitingApprovals?: number;
    skipLevelOverride?: boolean;
    isSettledAlumni?: boolean;
  },
): PaletteAction[] {
  if (options?.isSettledAlumni) return [];
  const navOpts: NavOptions = {
    skipLevelOverride: Boolean(options?.skipLevelOverride),
  };
  const reaches = (path: NavPath) => canReachPath(roles, path, navOpts);

  const actions: PaletteAction[] = [];

  // Safe daily actions
  if (holdsAtLeast(roles, "attendance.mark", "self")) {
    actions.push({
      id: "start-day",
      label: options?.isClockedIn ? "View Work Cockpit" : "Start Day",
      description: options?.isClockedIn
        ? "View shift progress on Home"
        : "1-action check-in and start work clock",
      category: "Daily Actions",
      requiredPermission: "attendance.mark",
    });
  }

  if (holdsAtLeast(roles, "leave.apply", "self")) {
    actions.push({
      id: "apply-leave",
      label: "Apply for Leave",
      description: "Submit a planned leave or attendance exception",
      category: "Daily Actions",
      requiredPermission: "leave.apply",
    });
  }

  if (reaches("/approvals")) {
    actions.push({
      id: "approve-next",
      label: "Approve Next Request",
      description: options?.waitingApprovals
        ? `${options.waitingApprovals} request(s) awaiting your decision`
        : "Jump to pending approval queue",
      category: "Approvals",
      requiredPermission: "request.approve",
    });
  }

  if (reaches("/employees")) {
    actions.push({
      id: "find-employee",
      label: "Find Employee",
      description: "Search employee directory and open profile",
      category: "Management",
      requiredPermission: "people.view",
    });
  }

  if (reaches("/payroll-runs")) {
    actions.push({
      id: "create-payroll-draft",
      label: "Create Payroll Draft",
      description: "Initialize and compute a new monthly payroll run",
      category: "Payroll",
      requiredPermission: "payroll.run",
    });
  }

  if (reaches("/onboard")) {
    actions.push({
      id: "onboard-employee",
      label: "Onboard Employee",
      description: "Set up a new employee's profile and invite them",
      category: "Management",
      requiredPermission: "people.onboard",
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
