import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { GrantHistoryRow } from "@/lib/access.functions";
import { GRANT_AUDIT_LABEL } from "@/lib/role-grants";
import { ROLE_LABEL, type Role } from "@/lib/roles";

import { accessPeopleQuery, grantHistoryQuery } from "./useAccess";

const ALL = "all";

function subjectText(row: GrantHistoryRow): string {
  if (row.action.startsWith("role_")) {
    return ROLE_LABEL[row.subject as Role] ?? row.subject;
  }
  return row.subject;
}

function whenText(iso: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(iso));
}

/** Newest first, 25 to a page, optionally for one person. */
export function GrantHistoryPanel() {
  const [page, setPage] = useState(0);
  const [person, setPerson] = useState(ALL);
  const people = useQuery(accessPeopleQuery);
  const query = useQuery({
    ...grantHistoryQuery(page, person === ALL ? null : person),
    placeholderData: (previous) => previous,
  });

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="history-person">Person</Label>
        <Select
          value={person}
          onValueChange={(v) => {
            setPerson(v);
            setPage(0);
          }}
        >
          <SelectTrigger id="history-person" className="w-64">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Everyone</SelectItem>
            {(people.data ?? []).map((p) => (
              <SelectItem key={p.employeeId} value={p.employeeId}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <QueryState
        query={query}
        isEmpty={(d) => d.rows.length === 0}
        empty={{
          heading: "No changes recorded.",
          subtext: "Role and team changes appear here once they happen.",
        }}
        loadingMessage="Loading the grant history"
      >
        {(data) => {
          const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
          return (
            <div className="space-y-3">
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2">When (IST)</th>
                      <th className="px-3 py-2">Change</th>
                      <th className="px-3 py-2">Person</th>
                      <th className="px-3 py-2">Role or team</th>
                      <th className="px-3 py-2">By</th>
                      <th className="px-3 py-2">Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map((r) => (
                      <tr key={r.id} className="border-t align-top">
                        <td className="whitespace-nowrap px-3 py-2">
                          {whenText(r.createdAt)}
                        </td>
                        <td className="px-3 py-2">
                          {GRANT_AUDIT_LABEL[r.action] ?? r.action}
                        </td>
                        <td className="px-3 py-2">{r.targetName}</td>
                        <td className="px-3 py-2">{subjectText(r)}</td>
                        <td className="px-3 py-2">{r.actorName}</td>
                        <td className="px-3 py-2">{r.reason ?? "-"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">
                  Page {data.page + 1} of {pages}, {data.total} changes
                </span>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={page === 0}
                    onClick={() => setPage((p) => Math.max(0, p - 1))}
                  >
                    Newer
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={page + 1 >= pages}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Older
                  </Button>
                </div>
              </div>
            </div>
          );
        }}
      </QueryState>
    </div>
  );
}
