import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";

import { Empty, Panel } from "@/components/home/HomeBits";
import { categoryOf, contrastText } from "@/lib/attendance";
import { codesQuery, dayEntriesQuery, employeesQuery, teamsQuery } from "@/lib/data";
import { isoDate } from "@/lib/month";

const LEAVE_CATEGORIES = new Set(["casual_leave", "comp_leave", "other"]);

/** Who has marked today, who hasn't, who is on approved leave. */
export function TodayStatus({
  teamIds,
  title = "Today",
}: {
  /** null = every team the viewer can see */
  teamIds?: string[] | null;
  title?: string;
}) {
  const today = isoDate(new Date());
  const { data: employees = [] } = useQuery(employeesQuery);
  const { data: entries = [] } = useQuery(dayEntriesQuery(today));
  const { data: codes = [] } = useQuery(codesQuery);
  const { data: teams = [] } = useQuery(teamsQuery);

  const codeById = new Map(codes.map((c) => [c.id, c]));
  const teamById = new Map(teams.map((t) => [t.id, t.name]));
  const entryByEmployee = new Map(entries.map((e) => [e.employee_id, e]));

  const people = employees
    .filter((e) => e.active)
    .filter((e) => (teamIds && teamIds.length > 0 ? e.team_id && teamIds.includes(e.team_id) : true));

  const marked = people.filter((p) => entryByEmployee.has(p.id));
  const unmarked = people.filter((p) => !entryByEmployee.has(p.id));
  const onLeave = marked.filter((p) => {
    const entry = entryByEmployee.get(p.id)!;
    const code = codeById.get(entry.code_id);
    return (
      entry.approval_state === "approved" && !!code && LEAVE_CATEGORIES.has(categoryOf(code.short_code))
    );
  });

  return (
    <Panel
      title={`${title} · ${today}`}
      action={
        <Link to="/report" className="text-xs text-muted-foreground hover:text-foreground">
          Open report
        </Link>
      }
    >
      <div className="mb-3 flex flex-wrap gap-4 text-sm">
        <span>
          <strong className="tabular-nums">{marked.length}</strong> marked
        </span>
        <span className="text-muted-foreground">
          <strong className="tabular-nums text-foreground">{unmarked.length}</strong> not marked
        </span>
        <span className="text-muted-foreground">
          <strong className="tabular-nums text-foreground">{onLeave.length}</strong> on approved leave
        </span>
      </div>

      <div className="overflow-auto">
        <table className="w-full border-collapse text-xs">
          <tbody>
            {people.map((person) => {
              const entry = entryByEmployee.get(person.id);
              const code = entry ? codeById.get(entry.code_id) : undefined;
              return (
                <tr key={person.id} className="border-t first:border-t-0">
                  <td className="py-1.5 pr-3 font-medium">{person.name}</td>
                  <td className="py-1.5 pr-3 text-muted-foreground">
                    {person.team_id ? (teamById.get(person.team_id) ?? "—") : "No team"}
                  </td>
                  <td className="py-1.5 text-right">
                    {code ? (
                      <span
                        className="inline-flex min-w-9 justify-center rounded px-1.5 py-0.5 text-[11px] font-semibold"
                        style={
                          entry!.approval_state === "approved"
                            ? { backgroundColor: code.color, color: contrastText(code.color) }
                            : undefined
                        }
                      >
                        {code.short_code}
                        {entry!.approval_state !== "approved" ? " · applied" : ""}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">Not marked</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {people.length === 0 && <Empty>No people in this scope.</Empty>}
      </div>
    </Panel>
  );
}
