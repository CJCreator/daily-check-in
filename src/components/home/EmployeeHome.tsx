import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";

import { HomeHero } from "@/components/home/HomeHero";
import { Empty, Panel, Stat, StatRow } from "@/components/home/HomeBits";
import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { formatDays, summarize } from "@/lib/attendance";
import { resolveVisibleStatus } from "@/lib/approval";
import {
  codesQuery,
  meQuery,
  monthEntriesQuery,
  myPayslipsQuery,
  myRequestsQuery,
} from "@/lib/data";
import { currentMonthKey, isoDate, monthLabel } from "@/lib/month";
import { formatMoney } from "@/lib/payroll";

export function EmployeeHome() {
  const month = currentMonthKey();
  const today = isoDate(new Date());
  const { data: me } = useQuery(meQuery);
  const employeeId = me?.employee?.id;
  const { data: codes = [] } = useQuery(codesQuery);
  const { data: entries = [] } = useQuery(monthEntriesQuery(month, employeeId));
  const { data: requests = [] } = useQuery(myRequestsQuery(employeeId));
  const { data: payslips = [] } = useQuery(myPayslipsQuery(employeeId));

  const codeById = new Map(codes.map((c) => [c.id, c]));
  const approved = entries
    .filter((e) => e.approval_state === "approved")
    .map((e) => codeById.get(e.code_id)?.short_code)
    .filter((c): c is string => !!c);
  const summary = summarize(approved);
  const appliedCount = entries.filter((e) => e.approval_state === "applied").length;
  const markedToday = entries.some((e) => e.date === today);

  const pending = requests.filter((r) => r.status === "pending");
  const latest = [...requests].sort((a, b) =>
    (b.events.at(-1)?.created_at ?? b.date).localeCompare(a.events.at(-1)?.created_at ?? a.date),
  )[0];
  const payslip = payslips[0];

  const isSettled = me?.employee?.offboarding_status === "settled_and_archived";

  if (isSettled) {
    return (
      <div className="space-y-4">
        <HomeHero />

        <Panel
          title="Past Payslips &amp; Financial Archives"
          action={
            <Link to="/my-payslips" className="text-xs text-muted-foreground hover:text-foreground">
              View all payslips
            </Link>
          }
        >
          {payslip ? (
            <div className="flex flex-wrap items-baseline gap-3 text-sm">
              <span className="font-medium">{monthLabel(payslip.period_start.slice(0, 7))}</span>
              <span className="text-muted-foreground">Final Net Pay:</span>
              <span className="font-semibold tabular-nums text-foreground">
                {formatMoney(payslip.net_pay)}
              </span>
              <span className="text-xs text-muted-foreground">
                • {formatDays(payslip.payable_days)} payable days
              </span>
              <Button size="sm" variant="outline" asChild className="ml-auto text-xs">
                <Link to="/my-payslips">Browse Payslips History</Link>
              </Button>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              Your historical payslips and salary vouchers are preserved in your alumni archive.
            </p>
          )}
        </Panel>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <HomeHero />

      <StatRow>
        <Stat label="Present" value={formatDays(summary.present)} hint={monthLabel(month)} />
        <Stat
          label="Approved leave"
          value={formatDays(summary.casual_leave + summary.comp_leave)}
        />
        <Stat label="Applied" value={String(appliedCount)} hint="awaiting approval" />
        <Stat label="Payable days" value={formatDays(summary.payable)} hint="so far this month" />
      </StatRow>

      <Panel
        title="My requests"
        action={
          <Link to="/requests" className="text-xs text-muted-foreground hover:text-foreground">
            View all
          </Link>
        }
      >
        <p className="text-sm">
          <strong className="tabular-nums">{pending.length}</strong> in progress
        </p>
        {latest ? (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
            <span className="tabular-nums text-muted-foreground">{latest.date}</span>
            <span>{codeById.get(latest.code_id)?.label ?? "Leave"}</span>
            <StatusChip status={resolveVisibleStatus(latest.status, latest.events)} />
          </div>
        ) : (
          <Empty
            action={
              <Button size="sm" variant="outline" asChild>
                <Link to="/mark">Mark attendance today</Link>
              </Button>
            }
          >
            No leave requests yet. You can apply for leave or log attendance anytime.
          </Empty>
        )}
      </Panel>

      <Panel
        title="Latest payslip"
        action={
          <Link to="/my-payslips" className="text-xs text-muted-foreground hover:text-foreground">
            View all payslips
          </Link>
        }
      >
        {payslip ? (
          <div className="flex flex-wrap items-baseline gap-3 text-sm">
            <span className="font-medium">{monthLabel(payslip.period_start.slice(0, 7))}</span>
            <span className="text-muted-foreground">Net pay</span>
            <span className="text-lg font-semibold tabular-nums text-foreground">
              {formatMoney(payslip.net_pay)}
            </span>
          </div>
        ) : (
          <Empty>
            No published payslips yet. Payslips appear here once payroll is published by HR.
          </Empty>
        )}
      </Panel>
    </div>
  );
}
