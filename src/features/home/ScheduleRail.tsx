import { Link } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
} from "lucide-react";

import { LeaveBalanceSummary } from "@/components/LeaveBalanceSummary";
import { useLeaveSheet } from "@/components/leave/useLeaveSheet";
import { QueryState, type QueryLike } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import type { AttendanceEntry } from "@/lib/attendance";
import type { CompOffCreditRow } from "@/lib/data";
import { cn } from "@/lib/utils";

type RollingDay = {
  date: string;
  label: string;
  isToday: boolean;
  code: string | null | undefined;
  color: string | undefined;
  state: string | undefined;
};

/** RIGHT COLUMN of the cockpit: the last-10-days rail, balances, open requests and the compliance guardrail. */
export function ScheduleRail({
  rollingDays,
  balances,
  codes,
  today,
  requests,
  waitingCount,
  unmarkedPastWorkingDays,
  entriesQuery,
  compOffCredits,
}: {
  rollingDays: RollingDay[];
  balances: Parameters<typeof LeaveBalanceSummary>[0]["balances"];
  codes: Parameters<typeof LeaveBalanceSummary>[0]["codes"];
  today: string;
  requests: { status: string }[];
  waitingCount: number;
  unmarkedPastWorkingDays: number;
  entriesQuery: QueryLike<AttendanceEntry[]>;
  compOffCredits?: CompOffCreditRow[];
}) {
  const queryClient = useQueryClient();
  const { openLeaveSheet } = useLeaveSheet();
  return (
    <div className="flex flex-col justify-between rounded-md border bg-card p-5 shadow-xs lg:col-span-7 space-y-4">
      <div>
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
            Last 10 days
          </span>
          <span className="text-[11px] text-muted-foreground">
            Tap a day to open it in your calendar
          </span>
        </div>

        {/* Interactive Timeline Rail */}
        <div className="mt-3 grid grid-cols-5 gap-2 sm:grid-cols-5 md:grid-cols-10">
          {rollingDays.map((item) => (
            <Link
              key={item.date}
              to="/mark"
              search={{
                month: item.date.slice(0, 7),
                employeeId: undefined,
              }}
              aria-label={`${item.label}: ${item.code || "not marked"}`}
              className={cn(
                "flex flex-col items-center justify-center rounded-md border p-2 text-center transition-all min-h-[44px] min-w-[44px]",
                item.isToday
                  ? "border-primary bg-primary/10 ring-2 ring-primary/40 font-bold"
                  : "border-border/70 hover:border-primary/40 hover:bg-muted/30",
              )}
            >
              <span className="text-[11px] text-muted-foreground">
                {item.label.split(" ")[0]}
              </span>
              <span className="text-xs font-bold tabular-nums">
                {item.label.split(" ")[1]}
              </span>
              <span className="mt-1 text-[11px] font-semibold">
                {item.code || "—"}
              </span>
            </Link>
          ))}
        </div>
      </div>

      {/* Balances and apply leave */}
      <div className="space-y-2 border-t border-border/50 pt-2">
        <LeaveBalanceSummary
          balances={balances}
          codes={codes}
          year={Number(today.slice(0, 4))}
          compOffCredits={compOffCredits}
        />
        <Button
          size="sm"
          variant="outline"
          data-testid="btn-apply-leave"
          onClick={() =>
            openLeaveSheet({
              onSuccess: () =>
                void queryClient.invalidateQueries({
                  queryKey: ["requests"],
                }),
            })
          }
        >
          <Calendar className="mr-1.5 size-3.5" /> Apply leave
        </Button>
      </div>

      {/* Pending Requests & Month Summary */}
      <div className="grid gap-3 sm:grid-cols-2 pt-2 border-t border-border/50">
        <div className="rounded-md border bg-background p-3">
          <div className="text-[11px] font-semibold text-muted-foreground">
            My Open Requests
          </div>
          <div className="mt-1 text-lg font-bold text-foreground">
            {requests.filter((r) => r.status === "pending").length} active
          </div>
          <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[11px]">
            <Link
              to="/requests"
              className="text-primary hover:underline flex items-center gap-1"
            >
              View workflow history <ArrowUpRight className="size-3" />
            </Link>
            {waitingCount > 0 && (
              <Link
                to="/approvals"
                className="font-medium text-amber-800 dark:text-amber-400 hover:underline"
              >
                {waitingCount} waiting for you
              </Link>
            )}
          </div>
        </div>

        <div className="rounded-md border bg-background p-3">
          <div className="text-[11px] font-semibold text-muted-foreground">
            Compliance Guardrail
          </div>
          <QueryState query={entriesQuery}>
            {() =>
              unmarkedPastWorkingDays === 0 ? (
                <>
                  <div className="mt-1 text-lg font-bold text-emerald-800 dark:text-emerald-400 flex items-center gap-1.5">
                    <CheckCircle2 className="size-4" /> 100% Up to Date
                  </div>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Zero un-marked Loss of Pay days
                  </p>
                </>
              ) : (
                <>
                  <div className="mt-1 text-lg font-bold text-amber-800 dark:text-amber-400 flex items-center gap-1.5">
                    <AlertTriangle className="size-4" />{" "}
                    {unmarkedPastWorkingDays} Unmarked Day
                    {unmarkedPastWorkingDays === 1 ? "" : "s"}
                  </div>
                  <p className="mt-1 text-[11px] text-amber-800/90 dark:text-amber-300/90">
                    {unmarkedPastWorkingDays} past working day
                    {unmarkedPastWorkingDays === 1 ? "" : "s"} missing
                    attendance. Contact lead.
                  </p>
                </>
              )
            }
          </QueryState>
        </div>
      </div>
    </div>
  );
}
