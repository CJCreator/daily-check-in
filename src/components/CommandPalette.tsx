import { useEffect, useState, useMemo } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import {
  Calendar,
  CheckCircle,
  Clock,
  Compass,
  FileSpreadsheet,
  FileText,
  History,
  Layers,
  Search,
  Settings,
  User,
  Users,
  Zap,
} from "lucide-react";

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
  sanitizePersonForViewer,
  type PaletteAction,
  type PaletteRoute,
  type ScopedPerson,
} from "@/lib/command-palette";
import { employeesQuery, meQuery, myRequestsQuery } from "@/lib/data";
import { holdsAtLeast } from "@/lib/permissions";
import { getTodayInIst } from "@/lib/timezone";
import { myWorkSessionQuery } from "@/lib/worktime";

export type CommandPaletteProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenApplyLeave?: () => void;
  onSelectPerson?: (personId: string) => void;
};

const RECENT_KEY = "app:palette-recent";

export function CommandPalette({
  open,
  onOpenChange,
  onOpenApplyLeave,
  onSelectPerson,
}: CommandPaletteProps) {
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [recent, setRecent] = useState<
    Array<{ id: string; label: string; path?: string }>
  >([]);

  const { data: me } = useQuery(meQuery);
  const roles = useMemo(() => me?.roles ?? [], [me?.roles]);
  const isHr = holdsAtLeast(roles, "people.edit", "org");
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
        setRecent(JSON.parse(stored).slice(0, 5));
      }
    } catch {
      // localStorage unavailable in private mode
    }
  }, [open]);

  const recordRecent = (item: { id: string; label: string; path?: string }) => {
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
    recordRecent({ id: route.path, label: route.label, path: route.path });
    onOpenChange(false);
    navigate({ to: route.path as any });
  };

  const handleSelectAction = (action: PaletteAction) => {
    recordRecent({ id: action.id, label: action.label });
    onOpenChange(false);

    if (action.id === "start-day") {
      navigate({ to: "/home" as any });
    } else if (action.id === "apply-leave") {
      if (onOpenApplyLeave) {
        onOpenApplyLeave();
      } else {
        navigate({ to: "/requests" as any });
      }
    } else if (action.id === "approve-next") {
      navigate({ to: "/approvals" as any });
    } else if (action.id === "find-employee") {
      navigate({ to: "/employees" as any });
    } else if (action.id === "create-payroll-draft") {
      navigate({ to: "/payroll-runs" as any });
    } else if (action.id === "onboard-employee") {
      navigate({ to: "/onboard" as any });
    }
  };

  const handleSelectPerson = (person: ScopedPerson) => {
    recordRecent({ id: person.id, label: person.name });
    onOpenChange(false);
    if (onSelectPerson) {
      onSelectPerson(person.id);
    } else {
      navigate({ to: "/employees" as any });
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
                onSelect={() => {
                  onOpenChange(false);
                  if (item.path) navigate({ to: item.path as any });
                }}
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
                    <span className="text-[11px] text-muted-foreground">
                      • {person.department}
                    </span>
                  )}
                </div>
                <span className="text-[11px] text-muted-foreground">
                  View profile
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        {/* Scoped Leave Requests Search Results */}
        {searchResults && searchResults.requests.length > 0 && (
          <CommandGroup heading="My Leave Requests">
            {searchResults.requests.map((req) => (
              <CommandItem
                key={req.id}
                onSelect={() => {
                  onOpenChange(false);
                  navigate({ to: "/requests" as any });
                }}
                className="flex items-center justify-between text-xs"
              >
                <div className="flex items-center gap-2">
                  <Calendar className="size-3.5 text-amber-500" />
                  <span>Leave on {req.date}</span>
                </div>
                <span className="text-[11px] capitalize text-muted-foreground">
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
                  <div className="text-[11px] text-muted-foreground">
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
              <span className="text-[11px] text-muted-foreground">
                {route.path}
              </span>
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
