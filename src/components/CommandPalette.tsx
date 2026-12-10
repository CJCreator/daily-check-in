import { useEffect, useState, useMemo } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Calendar, Compass, History, User, Zap } from "lucide-react";

import {
  CommandDialog,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandSeparator,
} from "@/components/ui/command";
import {
  getAllowedActionsForRoles,
  getAllowedRoutesForRoles,
  executeScopedSearch,
  type PaletteAction,
  type PaletteRoute,
  type ScopedPerson,
} from "@/lib/command-palette";
import { employeesQuery, meQuery, myRequestsQuery } from "@/lib/data";
import { getTodayInIst } from "@/lib/timezone";
import { formatDayShortIst } from "@/lib/format";
import { useLeaveSheet } from "@/components/leave/useLeaveSheet";
import { myWorkSessionQuery } from "@/lib/worktime";

type CommandPaletteProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelectPerson?: (personId: string) => void;
};

function isOpenableRecent(item: RecentItem): boolean {
  return Boolean(
    item.path ||
    item.kind === "person" ||
    item.id === "apply-leave" ||
    ACTION_PATHS[item.id],
  );
}

const RECENT_KEY = "app:palette-recent";

type RecentItem = {
  id: string;
  label: string;
  /** Where to go. Missing on old saved entries; those are resolved from the id. */
  path?: string;
  kind?: "route" | "action" | "person" | "request";
};

/** Pages that the quick actions open (Apply for leave opens the sheet instead). */
const ACTION_PATHS: Record<string, string> = {
  "start-day": "/home",
  "approve-next": "/approvals",
  "find-employee": "/employees",
  "create-payroll-draft": "/payroll-runs",
  "onboard-employee": "/onboard",
};

/** Plain section names shown beside each page instead of the raw address. */
const SECTION_LABELS: Record<PaletteRoute["category"], string> = {
  Primary: "Main menu",
  Management: "Manage",
  Administration: "Admin",
};

/** The requests page has no search options, so every leave result opens the list. */
const REQUESTS_PATH = "/requests";

export function CommandPalette({
  open,
  onOpenChange,
  onSelectPerson,
}: CommandPaletteProps) {
  const navigate = useNavigate();
  // Palette paths come from runtime registries, so they cannot be checked against
  // TanStack Router's literal route union; the cast is confined to this helper.
  const goTo = (to: string) => navigate({ to: to as never });
  const { openLeaveSheet } = useLeaveSheet();
  const [search, setSearch] = useState("");
  const [recent, setRecent] = useState<RecentItem[]>([]);

  const { data: me } = useQuery(meQuery);
  const roles = useMemo(() => me?.roles ?? [], [me?.roles]);
  const employeeId = me?.employee?.id;

  const today = getTodayInIst();
  const { data: session = null } = useQuery(
    myWorkSessionQuery(today, employeeId),
  );
  const isClockedIn = Boolean(session?.check_in_at && !session?.check_out_at);

  const { data: allEmployees = [] } = useQuery({
    ...employeesQuery,
    enabled: open,
  });
  const { data: myRequests = [] } = useQuery({
    ...myRequestsQuery(employeeId),
    enabled: open && !!employeeId,
  });

  // Load recent searches from localStorage
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(RECENT_KEY);
      if (stored) {
        // Old saved entries with nowhere to go would do nothing when clicked; drop them.
        const saved = JSON.parse(stored) as RecentItem[];
        setRecent(saved.filter(isOpenableRecent).slice(0, 5));
      }
    } catch {
      // localStorage unavailable in private mode
    }
  }, [open]);

  const recordRecent = (item: RecentItem) => {
    try {
      const updated = [
        item,
        ...recent.filter((r) => r.id !== item.id && r.label !== item.label),
      ].slice(0, 5);
      setRecent(updated);
      window.localStorage.setItem(RECENT_KEY, JSON.stringify(updated));
    } catch {
      // ignore
    }
  };

  const allowedRoutes = useMemo(() => getAllowedRoutesForRoles(roles), [roles]);
  const allowedActions = useMemo(
    () => getAllowedActionsForRoles(roles, { isClockedIn }),
    [roles, isClockedIn],
  );

  // Scoped Search Results
  const searchResults = useMemo(() => {
    if (!search.trim()) return null;
    return executeScopedSearch({
      query: search,
      roles,
      people: allEmployees.map((e) => ({
        id: e.id,
        name: e.name || "Employee",
        email: e.email,
      })),
      requests: myRequests.map((r) => ({
        id: r.id,
        date: r.date,
        code: r.code_id,
        status: r.status,
      })),
    });
  }, [search, roles, allEmployees, myRequests]);

  const handleSelectRoute = (route: PaletteRoute) => {
    recordRecent({
      id: route.path,
      label: route.label,
      kind: "route",
      path: route.path,
    });
    onOpenChange(false);
    goTo(route.path);
  };

  const handleSelectAction = (action: PaletteAction) => {
    recordRecent({
      id: action.id,
      label: action.label,
      kind: "action",
      ...(ACTION_PATHS[action.id] ? { path: ACTION_PATHS[action.id] } : {}),
    });
    onOpenChange(false);

    if (action.id === "apply-leave") {
      openLeaveSheet();
    } else {
      const to = ACTION_PATHS[action.id];
      if (to) goTo(to);
    }
  };

  const handleSelectRecent = (item: RecentItem) => {
    onOpenChange(false);
    if (item.kind === "person") {
      if (onSelectPerson) onSelectPerson(item.id);
      else goTo("/employees");
      return;
    }
    if (item.kind === "request") {
      goTo(REQUESTS_PATH);
      return;
    }
    if (item.id === "apply-leave") {
      openLeaveSheet();
      return;
    }
    const to = item.path ?? ACTION_PATHS[item.id];
    if (to) goTo(to);
  };

  const handleSelectPerson = (person: ScopedPerson) => {
    recordRecent({
      id: person.id,
      label: person.name,
      kind: "person",
      path: "/employees",
    });
    onOpenChange(false);
    if (onSelectPerson) {
      onSelectPerson(person.id);
    } else {
      goTo("/employees");
    }
  };

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange}>
      <CommandInput
        placeholder="Type a command, search people, requests, or pages..."
        value={search}
        onValueChange={setSearch}
      />
      <CommandList className="max-h-96">
        <CommandEmpty>No matching results found.</CommandEmpty>

        {/* Recent Items (when query is empty) */}
        {!search.trim() && recent.length > 0 && (
          <CommandGroup heading="Recent">
            {recent.map((item) => (
              <CommandItem
                key={item.id}
                onSelect={() => handleSelectRecent(item)}
                className="gap-2 text-xs"
              >
                <History className="size-3.5 text-muted-foreground" />
                <span>{item.label}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        {/* Scoped People Search Results */}
        {searchResults && searchResults.people.length > 0 && (
          <CommandGroup heading="People">
            {searchResults.people.map((person) => (
              <CommandItem
                key={person.id}
                onSelect={() => handleSelectPerson(person)}
                className="flex items-center justify-between text-xs"
              >
                <div className="flex items-center gap-2">
                  <User className="size-3.5 text-primary" />
                  <span className="font-medium text-foreground">
                    {person.name}
                  </span>
                  {person.department && (
                    <span className="text-xs text-muted-foreground">
                      • {person.department}
                    </span>
                  )}
                </div>
                <span className="text-xs text-muted-foreground">
                  View profile
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        {/* Scoped Leave Requests Search Results */}
        {searchResults && searchResults.requests.length > 0 && (
          <CommandGroup heading="My leave requests">
            {searchResults.requests.map((req) => (
              <CommandItem
                key={req.id}
                onSelect={() => {
                  recordRecent({
                    id: `request:${req.id}`,
                    label: `Leave on ${formatDayShortIst(req.date)}`,
                    kind: "request",
                    path: REQUESTS_PATH,
                  });
                  onOpenChange(false);
                  goTo(REQUESTS_PATH);
                }}
                className="flex items-center justify-between text-xs"
              >
                <div className="flex items-center gap-2">
                  <Calendar className="size-3.5 text-warning-text" />
                  <span>Leave on {formatDayShortIst(req.date)}</span>
                </div>
                <span className="text-xs capitalize text-muted-foreground">
                  {req.status}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        {/* Safe Actions Group */}
        <CommandGroup heading="Actions">
          {allowedActions.map((action) => (
            <CommandItem
              key={action.id}
              onSelect={() => handleSelectAction(action)}
              className="flex items-center justify-between text-xs"
            >
              <div className="flex items-center gap-2">
                <Zap className="size-3.5 text-primary" />
                <div>
                  <div className="font-semibold">{action.label}</div>
                  <div className="text-xs text-muted-foreground">
                    {action.description}
                  </div>
                </div>
              </div>
            </CommandItem>
          ))}
        </CommandGroup>

        <CommandSeparator />

        {/* Role-Scoped Navigation Group */}
        <CommandGroup heading="Navigation">
          {allowedRoutes.map((route) => (
            <CommandItem
              key={route.path}
              onSelect={() => handleSelectRoute(route)}
              className="flex items-center justify-between text-xs"
            >
              <div className="flex items-center gap-2">
                <Compass className="size-3.5 text-muted-foreground" />
                <span>{route.label}</span>
              </div>
              <span className="text-xs text-muted-foreground">
                {SECTION_LABELS[route.category]}
              </span>
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
