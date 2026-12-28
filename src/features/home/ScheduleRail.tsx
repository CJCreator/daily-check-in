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
import { plural } from "@/lib/format";
import { cn } from "@/lib/utils";

type RollingDay = {
  date: string;
  label: string;
  isToday: boolean;
  code: string | null | undefined;
  color: string | undefined;
  state: string | undefined;
};

/** RIGHT COLUMN of the cockpit: the last-10-days rail, balances, open requests and the days still to mark. */
export function ScheduleRail({
  rollingDays,
  balances,
  codes,
  today,
  requests,
  requestsKnown,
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
  /** False while loading and after a failed read, when a count of zero would be a guess. */
  requestsKnown: boolean;
  waitingCount: number;
  unmarkedPastWorkingDays: number;
  entriesQuery: QueryLike<AttendanceEntry[]>;
  compOffCredits?: CompOffCreditRow[];
}) {
  const queryClient = useQueryClient();
  const { openLeaveSheet } = useLeaveSheet();
  return (
    <div className="space-y-6 lg:col-span-5">
      <section aria-labelledby="last-days-heading" className="surface p-5">
        <h2 id="last-days-heading" className="text-section">
          Last 10 days
        </h2>
        <p className="text-xs text-muted-foreground">
          Select a day to open it in your calendar.
        </p>

        {/* Interactive Timeline Rail */}
        <div className="mt-4 grid grid-cols-5 gap-2">
          {rollingDays.map((item) => (
            <Link
              key={item.date}
              to="/mark"
              search={{
                month: item.date.slice(0, 7),
                employeeId: undefined,
              }}
              title={`${item.label}: ${entriesQuery.isError ? "could not be loaded" : item.code || "not marked"}`}
              className={cn(
                "flex flex-col items-center justify-center rounded-md border p-1.5 text-center transition-colors duration-150 min-h-[44px] min-w-[44px]",
                item.isToday
                  ? "border-primary bg-primary/10"
                  : "border-border/70 hover:border-primary/40 hover:bg-muted/30",
              )}
            >
              {/* The visible text is the link's name, so it cannot disagree with what is shown. */}
              <span className="text-xs text-muted-foreground">
                {item.label.split(" ")[0]}
              </span>
              <span className="text-sm font-semibold tabular-nums">
                {item.label.split(" ")[1]}
              </span>
              <span className="mt-0.5 text-meta">
                {(!entriesQuery.isError && item.code) || "—"}
              </span>
            </Link>
          ))}
        </div>
      </section>

      {/* Balances and apply leave */}
      <div className="space-y-3">
        <LeaveBalanceSummary
          balances={balances}
          codes={codes}
          year={Number(today.slice(0, 4))}
          compOffCredits={compOffCredits}
        />
        <Button
          variant="outline"
          className="min-h-11 w-full"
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
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="surface p-4">
          <div className="text-xs font-semibold text-muted-foreground">
            My open requests
          </div>
          <div className="mt-1 text-lg font-semibold text-foreground">
            {requestsKnown
              ? `${requests.filter((r) => r.status === "pending").length} pending`
              : "—"}
          </div>
          <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-xs">
            <Link
              to="/requests"
              className="flex items-center gap-1 text-primary hover:underline max-md:min-h-11"
            >
              View request history <ArrowUpRight className="size-3" />
            </Link>
            {waitingCount > 0 && (
              <Link
                to="/approvals"
                className="font-medium text-warning-text hover:underline max-md:flex max-md:min-h-11 max-md:items-center"
              >
                {waitingCount} waiting for you
              </Link>
            )}
          </div>
        </div>

        <div className="surface p-4">
          <div className="text-xs font-semibold text-muted-foreground">
            Unmarked days this month
          </div>
          <QueryState query={entriesQuery} className="min-h-24 py-2">
            {() =>
              unmarkedPastWorkingDays === 0 ? (
                <>
                  <div className="mt-1 flex items-center gap-1.5 text-lg font-semibold text-success-text">
                    <CheckCircle2 className="size-4" aria-hidden="true" /> All
                    marked
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Every past working day this month has attendance.
                  </p>
                </>
              ) : (
                <>
                  <div className="mt-1 flex items-center gap-1.5 text-lg font-semibold text-warning-text">
                    <AlertTriangle className="size-4" aria-hidden="true" />
                    {plural(unmarkedPastWorkingDays, "past day")} not marked
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Unmarked days can count as Loss of Pay (LOP).
                  </p>
                  <Link
                    to="/mark"
                    search={{
                      month: today.slice(0, 7),
                      employeeId: undefined,
                    }}
                    className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline max-md:min-h-11"
                  >
                    Mark these days <ArrowUpRight className="size-3" />
                  </Link>
                </>
              )
            }
          </QueryState>
        </div>
      </div>
    </div>
  );
}
