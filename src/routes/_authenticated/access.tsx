import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";

import { AppShell } from "@/components/AppShell";
import { QueryState } from "@/components/QueryState";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { GrantHistoryPanel } from "@/features/access/GrantHistoryPanel";
import { ManagerTeamsPanel } from "@/features/access/ManagerTeamsPanel";
import { PeopleRolesPanel } from "@/features/access/PeopleRolesPanel";
import { PermissionMatrix } from "@/features/access/PermissionMatrix";
import { accessContextQuery } from "@/features/access/useAccess";

const TABS = ["matrix", "people", "managers", "history"] as const;
type AccessTab = (typeof TABS)[number];

function isAccessTab(value: unknown): value is AccessTab {
  return (
    typeof value === "string" && (TABS as readonly string[]).includes(value)
  );
}

export const Route = createFileRoute("/_authenticated/access")({
  head: () => ({
    meta: [
      { title: "Roles & access — CheckInDaily" },
      {
        name: "description",
        content:
          "See who holds which permission, grant roles, assign manager teams and read the grant history.",
      },
    ],
  }),
  validateSearch: (search: Record<string, unknown>): { tab?: AccessTab } =>
    isAccessTab(search["tab"]) ? { tab: search["tab"] } : {},
  component: AccessPage,
});

function AccessPage() {
  const query = useQuery(accessContextQuery);
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });

  return (
    <AppShell title="Roles & access">
      <QueryState query={query} loadingMessage="Checking your access">
        {(context) => {
          const holds = (key: "roles.assign" | "teams.manage") =>
            context.permissions.includes(key);
          const showManagers = holds("teams.manage");
          const showHistory = holds("roles.assign");
          const requested = search.tab;
          const allowed =
            requested === "managers"
              ? showManagers
              : requested === "history"
                ? showHistory
                : requested !== undefined;
          const active: AccessTab = allowed && requested ? requested : "matrix";
          const blocked =
            (requested === "managers" || requested === "history") && !allowed;
          return (
            <>
              {blocked && (
                <p
                  role="status"
                  className="mb-4 rounded-md border border-info/30 bg-info/10 px-3 py-2 text-sm"
                >
                  You don&apos;t have access to the{" "}
                  {requested === "managers" ? "Manager teams" : "Grant history"}{" "}
                  tab, so the Matrix tab is shown instead.
                </p>
              )}
              <Tabs
                value={active}
                onValueChange={(tab) => {
                  if (isAccessTab(tab)) void navigate({ search: { tab } });
                }}
                className="space-y-4"
              >
                <TabsList>
                  <TabsTrigger value="matrix">Matrix</TabsTrigger>
                  <TabsTrigger value="people">People and roles</TabsTrigger>
                  {showManagers && (
                    <TabsTrigger value="managers">Manager teams</TabsTrigger>
                  )}
                  {showHistory && (
                    <TabsTrigger value="history">Grant history</TabsTrigger>
                  )}
                </TabsList>
                <TabsContent value="matrix">
                  <PermissionMatrix />
                </TabsContent>
                <TabsContent value="people">
                  <PeopleRolesPanel context={context} />
                </TabsContent>
                {showManagers && (
                  <TabsContent value="managers">
                    <ManagerTeamsPanel />
                  </TabsContent>
                )}
                {showHistory && (
                  <TabsContent value="history">
                    <GrantHistoryPanel />
                  </TabsContent>
                )}
              </Tabs>
            </>
          );
        }}
      </QueryState>
    </AppShell>
  );
}
