import { useQuery } from "@tanstack/react-query";

import { QueryState } from "@/components/QueryState";
import { ALL_ROLES, ROLE_LABEL } from "@/lib/roles";
import { cn } from "@/lib/utils";

import { SCOPE_LABEL } from "./matrix";
import { permissionMatrixQuery } from "./useAccess";

/** Read-only: which role holds which permission, and at which scope. */
export function PermissionMatrix() {
  const query = useQuery(permissionMatrixQuery);
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Self means own records, Team means the team a person leads, Managed
        means the teams a manager looks after, and Org means everyone.
        Permissions held at org scope by Admin alone are highlighted. This table
        is read-only: it changes only through a database migration.
      </p>
      <QueryState
        query={query}
        empty={{ heading: "No permissions found." }}
        loadingMessage="Loading the permission matrix"
      >
        {(rows) => (
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2">Permission</th>
                  {ALL_ROLES.map((role) => (
                    <th key={role} className="px-3 py-2">
                      {ROLE_LABEL[role]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr
                    key={row.key}
                    className={cn(
                      "border-t",
                      row.orgAdminOnly && "bg-warning/10",
                    )}
                  >
                    <td className="px-3 py-2">
                      <div className="font-medium">{row.key}</div>
                      <div className="text-xs text-muted-foreground">
                        {row.description}
                        {row.orgAdminOnly ? " (Admin only at org scope)" : ""}
                      </div>
                    </td>
                    {ALL_ROLES.map((role) => {
                      const scope = row.cells[role];
                      return (
                        <td
                          key={role}
                          className="px-3 py-2"
                          data-testid={`cell-${row.key}-${role}`}
                        >
                          {scope ? (
                            <span
                              className={cn(
                                scope === "org" && "font-medium",
                                scope !== "org" && "text-muted-foreground",
                              )}
                            >
                              {SCOPE_LABEL[scope]}
                            </span>
                          ) : (
                            <span aria-label="Not granted">-</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </QueryState>
    </div>
  );
}
