import { Clock } from "lucide-react";

import { QueryState, type QueryLike } from "@/components/QueryState";
import {
  deriveWorkSession,
  formatMinutes,
  istClock,
  type WorkBreak,
  type WorkSession,
} from "@/lib/worktime";

export function SessionTimelinePanel({
  timelineDate,
  today,
  sessionsQuery,
  timelineBreaks,
}: {
  timelineDate: string;
  today: string;
  sessionsQuery: QueryLike<WorkSession[]>;
  timelineBreaks: WorkBreak[];
}) {
  return (
    <div className="mb-4 rounded-md border bg-card p-3.5 shadow-xs space-y-2">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Clock className="size-3.5 text-primary" />
          <span className="text-xs font-bold uppercase tracking-wider text-foreground">
            Work Session Timeline ({timelineDate})
          </span>
        </div>
        <span className="text-[11px] text-muted-foreground">
          {timelineDate === today
            ? "Today's shift sessions"
            : "Selected day log"}
        </span>
      </div>

      <QueryState
        query={sessionsQuery}
        empty={{
          heading: `No work clock sessions recorded for ${timelineDate}.`,
        }}
        className="py-2"
      >
        {(timelineSessions) => (
          <div className="divide-y divide-border/60">
            {timelineSessions.map((s, idx) => {
              const sessionBreaks = timelineBreaks.filter(
                (b) => b.session_id === s.id,
              );
              const derived = deriveWorkSession(s, sessionBreaks);
              return (
                <div
                  key={s.id}
                  className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="space-y-0.5">
                    <div className="font-semibold text-foreground flex items-center gap-2">
                      <span>Session{idx > 0 ? ` ${idx + 1}` : ""}</span>
                      {s.check_out_at ? (
                        <span className="text-[11px] font-normal text-emerald-800 dark:text-emerald-400">
                          (Concluded)
                        </span>
                      ) : (
                        <span className="text-[11px] font-semibold text-primary">
                          (Active)
                        </span>
                      )}
                      {s.auto_checked_out && (
                        <span className="text-[11px] text-amber-800 dark:text-amber-400">
                          • Auto checked out
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      In:{" "}
                      <span className="font-mono text-foreground">
                        {istClock(s.check_in_at)}
                      </span>
                      {" • "}
                      Out:{" "}
                      <span className="font-mono text-foreground">
                        {s.check_out_at ? istClock(s.check_out_at) : "Running"}
                      </span>
                      {sessionBreaks.length > 0 &&
                        ` • Breaks: ${derived.breakMinutes}m`}
                    </div>
                  </div>
                  <div className="text-right font-mono font-semibold text-foreground">
                    {formatMinutes(derived.netMinutes)}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </QueryState>
    </div>
  );
}
