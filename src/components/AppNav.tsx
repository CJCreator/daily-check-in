import { Link, useRouterState } from "@tanstack/react-router";
import {
  Banknote,
  CalendarCheck,
  CheckSquare,
  ChevronRight,
  FileText,
  FolderOpen,
  Home,
  LayoutGrid,
  ScrollText,
  Settings,
  User,
  UserRound,
  Users,
  UsersRound,
  Wallet,
} from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";

import type { getManageHubs, getPrimaryNav, HubId, NavPath } from "@/lib/nav";
import { cn } from "@/lib/utils";

type Icon = React.ComponentType<{ className?: string }>;

const PAGE_ICONS: Record<string, Icon> = {
  "/home": Home,
  "/mark": CalendarCheck,
  "/requests": FileText,
  "/approvals": CheckSquare,
  "/my-payslips": Wallet,
  "/my-documents": FolderOpen,
  "/profile": User,
};

const HUB_ICONS: Record<HubId, Icon> = {
  team: UsersRound,
  people: Users,
  payroll: Banknote,
  policies: ScrollText,
  admin: Settings,
  me: UserRound,
};

export function navIcon(path: string): Icon {
  return PAGE_ICONS[path] ?? LayoutGrid;
}

/*
 * Every screen mounts its own shell, so these live outside React: without them the menu would
 * snap shut and jump back to the top on each navigation. Written only from browser events.
 */
const groupChoice = new Map<HubId, boolean>();
let menuScrollTop = 0;

const ITEM =
  "flex min-h-11 items-center gap-3 rounded-md px-3 text-sm font-medium text-muted-foreground transition-colors duration-150 hover:bg-sidebar-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring min-[1280px]:min-h-9";
const ACTIVE =
  "bg-card text-foreground font-semibold shadow-xs hover:bg-card [&>svg]:text-primary";

function NavItemLink({
  to,
  label,
  nested,
  onNavigate,
  onPrefetch,
}: {
  to: NavPath;
  label: string;
  nested?: boolean;
  onNavigate?: (() => void) | undefined;
  onPrefetch?: ((path: string) => void) | undefined;
}) {
  const ItemIcon = navIcon(to);
  return (
    <Link
      to={to}
      onClick={onNavigate}
      onMouseEnter={() => onPrefetch?.(to)}
      onFocus={() => onPrefetch?.(to)}
      // A page under People (for example /employees/offboarding) must not light up /employees too.
      activeOptions={{ exact: true }}
      className={cn(ITEM, nested && "pl-10")}
      activeProps={{ className: ACTIVE }}
    >
      {!nested && <ItemIcon className="size-4 shrink-0" aria-hidden="true" />}
      <span className="min-w-0">{label}</span>
    </Link>
  );
}

/** The full menu: daily pages first, then one collapsible group per hub. Sidebar and drawer. */
export function AppNav({
  label,
  primary,
  hubs,
  onNavigate,
  onPrefetch,
  className,
}: {
  label: string;
  primary: ReturnType<typeof getPrimaryNav>;
  hubs: ReturnType<typeof getManageHubs>;
  onNavigate?: () => void;
  onPrefetch?: (path: string) => void;
  className?: string;
}) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [, setVersion] = useState(0);
  const navRef = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    if (navRef.current) navRef.current.scrollTop = menuScrollTop;
  }, []);

  return (
    <nav
      ref={navRef}
      aria-label={label}
      onScroll={(e) => {
        menuScrollTop = e.currentTarget.scrollTop;
      }}
      className={cn("flex flex-col gap-1 overflow-y-auto p-3", className)}
    >
      {primary.map((item) => (
        <NavItemLink
          key={item.to}
          to={item.to}
          label={item.label}
          onNavigate={onNavigate}
          onPrefetch={onPrefetch}
        />
      ))}

      {hubs.length > 0 && (
        <div className="mt-3 flex flex-col gap-1 border-t border-sidebar-border pt-3">
          {hubs.map((hub) => {
            const HubIcon = HUB_ICONS[hub.id];
            const holdsPage = hub.links.some((link) => link.to === pathname);
            const open =
              groupChoice.get(hub.id) ?? (holdsPage || hubs.length === 1);
            const listId = `nav-group-${label.toLowerCase()}-${hub.id}`;
            return (
              <div key={hub.id}>
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={listId}
                  onClick={() => {
                    groupChoice.set(hub.id, !open);
                    setVersion((v) => v + 1);
                  }}
                  className={cn(
                    ITEM,
                    "w-full cursor-pointer text-left",
                    holdsPage && "text-foreground",
                  )}
                >
                  <HubIcon className="size-4 shrink-0" aria-hidden="true" />
                  <span className="flex-1">{hub.label}</span>
                  <ChevronRight
                    aria-hidden="true"
                    className={cn(
                      "size-4 shrink-0 transition-transform duration-150 ease-out",
                      open && "rotate-90",
                    )}
                  />
                </button>
                <div id={listId} hidden={!open} className="space-y-0.5 pt-0.5">
                  {hub.links.map((link) => (
                    <NavItemLink
                      key={link.to}
                      to={link.to}
                      label={link.label}
                      nested
                      onNavigate={onNavigate}
                      onPrefetch={onPrefetch}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </nav>
  );
}
