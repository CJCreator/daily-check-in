import { useQuery } from "@tanstack/react-query";

import { QueryState } from "@/components/QueryState";
import { Checkbox } from "@/components/ui/checkbox";

import { managerTeamsQuery, useSetManagerTeam } from "./useAccess";

/** Pick the teams each Manager looks after. Needs the permission to manage teams. */
export function ManagerTeamsPanel() {
  const query = useQuery(managerTeamsQuery);
  const set = useSetManagerTeam();
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Only people with the Manager role appear here. A manager approves
        requests and sees reports for the teams ticked below. Every change is
        recorded in the grant history.
      </p>
      <QueryState
        query={query}
        isEmpty={(d) => d.managers.length === 0}
        empty={{
          heading: "No managers yet.",
          subtext: "Grant the Manager role in People and roles first.",
        }}
        loadingMessage="Loading managers and teams"
      >
        {({ managers, teams }) => (
          <div className="space-y-3">
            {managers.map((m) => (
              <fieldset
                key={m.employeeId}
                className="rounded-md border p-3"
                disabled={set.isPending}
              >
                <legend className="px-1 text-sm font-medium">
                  {m.name}
                  {m.eligible ? "" : " (deactivated)"}
                </legend>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {teams.map((t) => {
                    const checked = m.teamIds.includes(t.id);
                    const id = `mt-${m.employeeId}-${t.id}`;
                    return (
                      <label
                        key={t.id}
                        htmlFor={id}
                        className="flex items-center gap-2 text-sm"
                      >
                        <Checkbox
                          id={id}
                          checked={checked}
                          disabled={!checked && !m.eligible}
                          onCheckedChange={(value) =>
                            set.mutate({
                              managerEmployeeId: m.employeeId,
                              teamId: t.id,
                              assigned: value === true,
                            })
                          }
                        />
                        {t.name}
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            ))}
          </div>
        )}
      </QueryState>
    </div>
  );
}
