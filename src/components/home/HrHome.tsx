import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";

import { ApprovalInbox } from "@/components/home/ApprovalInbox";
import { ChainIssues } from "@/components/home/ChainIssues";
import { Empty, Panel, Stat, StatRow } from "@/components/home/HomeBits";
import { TodayStatus } from "@/components/home/TodayStatus";
import { employeesQuery, payrollRunsQuery, scopedRequestsQuery } from "@/lib/data";
import { monthLabel } from "@/lib/month";
import { RUN_STATUS_LABEL } from "@/lib/payroll";

export function HrHome() {
  const { data: requests = [] } = useQuery(scopedRequestsQuery);
  const { data: employees = [] } = useQuery(employeesQuery);
  const { data: runs = [] } = useQuery(payrollRunsQuery);

  const pending = requests.filter((r) => r.status === "pending");
  const oldest = [...pending].sort((a, b) => a.created_at.localeCompare(b.created_at))[0];
  const pendingOnboarding = employees.filter((e) => e.status === "pending");
  const inProgress = runs.filter((r) => r.status !== "published");

  return (
    <div className="space-y-4">
      <StatRow>
        <Stat label="Approvals backlog" value={String(pending.length)} hint={oldest ? `oldest ${oldest.date}` : "all clear"} />
        <Stat label="Pending first login" value={String(pendingOnboarding.length)} />
        <Stat label="Runs in progress" value={String(inProgress.length)} />
        <Stat label="People" value={String(employees.filter((e) => e.active).length)} />
      </StatRow>

      <ApprovalInbox />

      <Panel
        title="Payroll"
        action={
          <Link to="/payroll-runs" className="text-xs text-muted-foreground hover:text-foreground">
            Payroll runs
          </Link>
        }
      >
        <ul className="divide-y text-sm">
          {inProgress.map((run) => (
            <li key={run.id} className="flex items-center justify-between gap-2 py-1.5 first:pt-0">
              <span>{monthLabel(run.period_start.slice(0, 7))}</span>
              <span className="text-muted-foreground">{RUN_STATUS_LABEL[run.status]}</span>
              <Link
                to="/payroll-runs"
                search={{ run: run.id } as never}
                className="text-xs underline-offset-2 hover:underline"
              >
                Resume
              </Link>
            </li>
          ))}
        </ul>
        {inProgress.length === 0 && <Empty>No run in progress.</Empty>}
      </Panel>

      <Panel
        title="Pending onboarding"
        action={
          <Link to="/onboard" className="text-xs text-muted-foreground hover:text-foreground">
            Onboard users
          </Link>
        }
      >
        <ul className="divide-y text-sm">
          {pendingOnboarding.map((person) => (
            <li key={person.id} className="flex items-center justify-between gap-2 py-1.5 first:pt-0">
              <span>{person.name}</span>
              <span className="text-xs text-muted-foreground">{person.email}</span>
            </li>
          ))}
        </ul>
        {pendingOnboarding.length === 0 && <Empty>Everyone has signed in.</Empty>}
      </Panel>

      <TodayStatus title="Org today" />
      <ChainIssues />
    </div>
  );
}
