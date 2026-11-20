import { StatusChip, type StatusIntent } from "@/components/StatusChip";
import { scopeLeaveBalancesToEmployee } from "@/lib/data";
import {
  summarizeLeaveBalances,
  type LeaveBalanceLine,
} from "@/lib/leave-balance-summary";

type BalanceRow = Parameters<typeof summarizeLeaveBalances>[0][number] & {
  employee_id: string;
  updated_at?: string | null;
};

type Props = {
  balances: BalanceRow[];
  codes: Parameters<typeof summarizeLeaveBalances>[1];
  year: number;
  /**
   * When given, only this employee's rows are summarised (UIS-03). Callers that already use
   * `myLeaveBalancesQuery` may omit it; it is a guard against an unscoped list being passed in.
   */
  employeeId?: string | null;
};

function chipFor(line: LeaveBalanceLine): {
  intent: StatusIntent;
  label: string;
} {
  const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
  switch (line.state) {
    case "available":
      return { intent: "success", label: `${days(line.daysLeft)} left` };
    case "used_up":
      return { intent: "warning", label: "None left" };
    case "over":
      return { intent: "danger", label: `${days(line.overBy)} over` };
  }
}

/**
 * How much of each leave type the employee has left this year. Advisory only: a request beyond the
 * balance is still accepted, and payroll pays the excess as loss of pay (see the 2026-09-17 audit).
 */
export function LeaveBalanceSummary({
  balances,
  codes,
  year,
  employeeId,
}: Props) {
  // `employeeId === undefined` means "already scoped by the caller"; null means "not known yet".
  const own =
    employeeId === undefined
      ? balances
      : scopeLeaveBalancesToEmployee(balances, employeeId);
  const lines = summarizeLeaveBalances(own, codes, year);
  if (lines.length === 0) return null;

  return (
    <section
      aria-labelledby="leave-balance-heading"
      className="mb-4 rounded-md border bg-card p-3"
    >
      <h2 id="leave-balance-heading" className="text-xs font-semibold">
        Your leave balance, {year}
      </h2>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-2 text-xs">
        {lines.map((line) => {
          const chip = chipFor(line);
          return (
            <li key={line.codeId} className="flex items-center gap-2">
              <span className="font-medium">{line.label}</span>
              <StatusChip variant={chip.intent} label={chip.label} />
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-[11px] text-muted-foreground">
        You can still apply for more than you have left. Days beyond your
        balance are paid as loss of pay.
      </p>
    </section>
  );
}
