import { StatusChip, type StatusTone } from "@/components/StatusChip";
import { scopeLeaveBalancesToEmployee } from "@/lib/data";
import { formatDateIst } from "@/lib/format";
import {
  compOffLastDay,
  summarizeLeaveBalances,
  type LeaveBalanceLine,
} from "@/lib/leave-balance-summary";
import type { CompOffCreditRow } from "@/lib/data";

type BalanceRow = Parameters<typeof summarizeLeaveBalances>[0][number] & {
  employee_id: string;
  updated_at?: string | null;
};

type Props = {
  balances: BalanceRow[];
  codes: Parameters<typeof summarizeLeaveBalances>[1];
  year: number;
  compOffCredits?: CompOffCreditRow[] | undefined;
  /**
   * When given, only this employee's rows are summarised. Callers that already use
   * `myLeaveBalancesQuery` may omit it; it is a guard against an unscoped list being passed in.
   */
  employeeId?: string | null;
};

function chipFor(line: LeaveBalanceLine): {
  tone: StatusTone;
  label: string;
} {
  const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
  switch (line.state) {
    case "available":
      return { tone: "success", label: `${days(line.daysLeft)} left` };
    case "used_up":
      return { tone: "warning", label: "None left" };
    case "over":
      return { tone: "destructive", label: `${days(line.overBy)} over` };
  }
}

/**
 * How much of each leave type the employee has left this year. Advisory only: a request beyond the
 * balance is still accepted, and payroll pays the excess as LOP.
 * Displays individual expiring comp-off tokens with expiry dates (ADR-0031).
 */
export function LeaveBalanceSummary({
  balances,
  codes,
  year,
  compOffCredits,
  employeeId,
}: Props) {
  // `employeeId === undefined` means "already scoped by the caller"; null means "not known yet".
  const own =
    employeeId === undefined
      ? balances
      : scopeLeaveBalancesToEmployee(balances, employeeId);
  const lines = summarizeLeaveBalances(own, codes, year);
  const tokens = compOffCredits ?? [];

  if (lines.length === 0 && tokens.length === 0) return null;

  return (
    <section
      aria-labelledby="leave-balance-heading"
      className="mb-4 surface p-5"
    >
      <h2 id="leave-balance-heading" className="text-section">
        Your leave balance, {year}
      </h2>
      {lines.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-2 text-xs">
          {lines.map((line) => {
            const chip = chipFor(line);
            return (
              <li key={line.codeId} className="flex items-center gap-2">
                <span className="font-medium">{line.label}</span>
                <StatusChip tone={chip.tone} label={chip.label} />
              </li>
            );
          })}
        </ul>
      )}

      {tokens.length > 0 && (
        <div
          className="mt-3 border-t border-border/50 pt-2.5"
          data-testid="expiring-compoff-tokens"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-foreground">
            <span>Expiring comp-off tokens</span>
            <span className="text-xs font-normal text-muted-foreground">
              Up to 90 days, ends 31 December
            </span>
          </div>
          <ul className="mt-1.5 space-y-1 text-xs">
            {tokens
              .map((t) => ({
                ...t,
                expires_on: compOffLastDay(t.date, t.expires_on),
              }))
              .map((token) => (
                <li
                  key={token.id}
                  className="flex items-center justify-between rounded bg-muted/40 px-2 py-1 text-xs"
                >
                  <span>
                    Worked:{" "}
                    <strong className="text-foreground">
                      {formatDateIst(token.date)}
                    </strong>
                  </span>
                  <span className="flex items-center gap-1.5">
                    {token.status === "expired" ? (
                      <span className="rounded bg-destructive/10 px-1.5 py-0.5 text-xs font-medium text-destructive-text">
                        Expired {formatDateIst(token.expires_on)}
                      </span>
                    ) : token.status === "pending" ? (
                      <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
                        Pending (expires{" "}
                        {token.expires_on
                          ? formatDateIst(token.expires_on)
                          : "in 90 days"}
                        )
                      </span>
                    ) : (
                      <span className="rounded bg-warning/10 px-1.5 py-0.5 text-xs font-medium text-warning-text">
                        Expires {formatDateIst(token.expires_on)}
                      </span>
                    )}
                  </span>
                </li>
              ))}
          </ul>
        </div>
      )}

      <p className="mt-2 text-xs text-muted-foreground">
        You can still apply for more than you have left. Days beyond your
        balance are paid as Loss of Pay (LOP).
      </p>
    </section>
  );
}
