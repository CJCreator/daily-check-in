import { EVENT_ACTION_LABEL } from "@/lib/approval";
import { ROLE_LABEL } from "@/lib/roles";
import { escalationLabel, type StageView } from "@/lib/stage-view";
import { cn } from "@/lib/utils";

/** Stage-by-stage view of one request: approver, outcome, auto-escalation. */
export function StagePanel({
  views,
  nameOf,
  compact = false,
}: {
  views: StageView[];
  nameOf: (id: string | null) => string;
  compact?: boolean;
}) {
  if (views.length === 0) {
    return <p className="text-xs text-muted-foreground">No approval route configured.</p>;
  }

  return (
    <ol className="space-y-1.5">
      {views.map((view) => {
        const escalation = escalationLabel(view);
        return (
          <li
            key={view.stage.stage_order}
            className={cn(
              "rounded-md border px-2.5 py-2 text-xs",
              view.state === "current" && "border-foreground/30 bg-muted/60",
              view.state === "upcoming" && "text-muted-foreground",
            )}
          >
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-medium">
                Stage {view.stage.stage_order} · {ROLE_LABEL[view.stage.approver_role]}
              </span>
              <span className="text-muted-foreground">
                {view.approvers.length > 0 ? view.approvers.join(", ") : "No approver available"}
              </span>
              {view.state === "current" && (
                <span
                  className={cn(
                    "rounded px-1.5 py-0.5",
                    view.overdue ? "bg-destructive/10 text-destructive" : "bg-background border",
                  )}
                >
                  {escalation}
                </span>
              )}
            </div>
            {!compact &&
              view.events.map((event) => (
                <div key={event.id} className="mt-1 text-muted-foreground">
                  {EVENT_ACTION_LABEL[event.action] ?? event.action}
                  {event.actor_employee_id ? ` by ${nameOf(event.actor_employee_id)}` : ""} ·{" "}
                  {new Date(event.created_at).toLocaleString()}
                  {event.comment ? ` — ${event.comment}` : ""}
                </div>
              ))}
          </li>
        );
      })}
    </ol>
  );
}
