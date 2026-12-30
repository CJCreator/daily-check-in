import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { AccessContext, AccessPerson } from "@/lib/access.functions";
import { ALL_ROLES, hasRole, ROLE_LABEL, type Role } from "@/lib/roles";

import { AdminEmailDialog } from "./AdminEmailDialog";
import { RoleChangeDialog } from "./RoleChangeDialog";
import { accessPeopleQuery } from "./useAccess";

const ALL = "all";

/** Everyone holds Employee, so the Employee filter matches every person. */
function holdsRole(p: AccessPerson, role: Role): boolean {
  return role === "employee" || hasRole(p.roles, role);
}

function roleList(p: AccessPerson): string {
  const extra = ALL_ROLES.filter(
    (r) => r !== "employee" && hasRole(p.roles, r),
  );
  return ["Employee", ...extra.map((r) => ROLE_LABEL[r])].join(", ");
}

export function PeopleRolesPanel({ context }: { context: AccessContext }) {
  const query = useQuery(accessPeopleQuery);
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState(ALL);
  const [editing, setEditing] = useState<string | null>(null);
  const [emailing, setEmailing] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (query.data ?? []).filter((p) => {
      if (roleFilter !== ALL && !holdsRole(p, roleFilter as Role)) return false;
      if (!term) return true;
      return `${p.name} ${p.email} ${p.employeeCode ?? ""}`
        .toLowerCase()
        .includes(term);
    });
  }, [query.data, search, roleFilter]);

  const editingPerson =
    (query.data ?? []).find((p) => p.employeeId === editing) ?? null;
  const emailingPerson =
    (query.data ?? []).find((p) => p.employeeId === emailing) ?? null;
  const actorIsAdmin = !!query.data?.some(
    (p) => p.userId === context.userId && hasRole(p.roles, "admin"),
  );

  return (
    <div className="space-y-4">
      <div className="space-y-1 text-sm text-muted-foreground">
        <p>Rules that apply here:</p>
        <ul className="list-disc space-y-0.5 pl-5">
          <li>
            Granting or revoking HR or Admin needs the permission to assign
            roles, and a written reason.
          </li>
          <li>Only an Admin can give or remove the Admin role.</li>
          <li>
            Granting or revoking Team Lead or Manager needs the permission to
            assign roles or to manage teams.
          </li>
          <li>Everyone is an employee. That role cannot be revoked.</li>
          <li>
            Nobody can revoke their own Admin role, and the last active Admin
            cannot be revoked.
          </li>
          <li>The last active HR holder cannot be revoked either.</li>
          <li>
            Deactivated or archived employees cannot be granted roles. Every
            change is recorded in the grant history.
          </li>
        </ul>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="access-search">Search</Label>
          <Input
            id="access-search"
            className="w-64"
            placeholder="Name, email or code"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="access-role">Role</Label>
          <Select value={roleFilter} onValueChange={setRoleFilter}>
            <SelectTrigger id="access-role" className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All roles</SelectItem>
              {ALL_ROLES.map((r) => (
                <SelectItem key={r} value={r}>
                  {ROLE_LABEL[r]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <QueryState
        query={{ ...query, data: filtered }}
        empty={{
          heading: "No people match.",
          subtext: "Change the search or the role filter.",
        }}
        loadingMessage="Loading people and roles"
      >
        {(rows) => (
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2">Person</th>
                  <th className="px-3 py-2">Team</th>
                  <th className="px-3 py-2">Roles</th>
                  <th className="px-3 py-2 text-right">Change</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.employeeId} className="border-t">
                    <td className="px-3 py-2">
                      <div className="font-medium">{p.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {p.email}
                        {p.eligible ? "" : " (deactivated)"}
                      </div>
                    </td>
                    <td className="px-3 py-2">{p.teamName ?? "-"}</td>
                    <td className="px-3 py-2">{roleList(p)}</td>
                    <td className="px-3 py-2 text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={`Change roles for ${p.name}`}
                        onClick={() => setEditing(p.employeeId)}
                      >
                        Change roles
                      </Button>
                      {actorIsAdmin && hasRole(p.roles, "admin") && (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Change sign-in email for ${p.name}`}
                          onClick={() => setEmailing(p.employeeId)}
                        >
                          Change sign-in email
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </QueryState>
      <RoleChangeDialog
        person={editingPerson}
        people={query.data ?? []}
        actorUserId={context.userId}
        actorPermissions={context.permissions}
        actorIsAdmin={context.isAdmin}
        onClose={() => setEditing(null)}
      />
      <AdminEmailDialog
        person={emailingPerson}
        onClose={() => setEmailing(null)}
      />
    </div>
  );
}
