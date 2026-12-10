import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { isHrAdmin, meQuery } from "@/lib/data";
import { formatDateTimeIst } from "@/lib/format";
import { StatusChip } from "@/components/StatusChip";
import { EVENT_ACTION_LABEL } from "@/lib/approval";
import { ROLE_LABEL } from "@/lib/roles";
import { escalationLabel, type StageView } from "@/lib/stage-view";
import { cn } from "@/lib/utils";

/** Step-by-step view of one request: approver, outcome, auto-escalation. */
export function StagePanel({
  views,
  nameOf,
  compact = false,
}: {
  views: StageView[];
  nameOf: (id: string | null) => string;
  compact?: boolean;
}) {
  const { data: me } = useQuery(meQuery);
  const isHr = isHrAdmin(me?.roles ?? []);
  if (views.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        No approver set yet.{" "}
        {isHr ? (
          <Link to="/chains" className="font-medium text-foreground underline">
            Set up approval steps
          </Link>
        ) : (
          "Ask your HR admin to set up approval steps."
        )}
      </p>
    );
  }

  return (
    <ol className="space-y-1.5">
      {views.map((view) => {
        const escalation = escalationLabel(view);
        return (
          <li
            key={view.stage.stage_order}
            className={cn(
              "rounded-md border px-2.5 py-2 text-xs shadow-none",
              view.state === "current" && "border-foreground/30 bg-muted/60",
              view.state === "upcoming" && "text-muted-foreground",
            )}
          >
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-medium">
                Step {view.stage.stage_order}:{" "}
                {ROLE_LABEL[view.stage.approver_role]} review
              </span>
              <span className="text-muted-foreground">
                {view.approvers.length > 0
                  ? view.approvers.join(", ")
                  : "No approver available"}
              </span>
              {view.state === "current" && (
                <StatusChip
                  status={view.overdue ? "overdue" : "in_review"}
                  label={escalation ?? undefined}
                />
              )}
            </div>
            {!compact &&
              view.events.map((event) => (
                <div key={event.id} className="mt-1 text-muted-foreground">
                  {EVENT_ACTION_LABEL[event.action] ?? event.action}
                  {event.actor_employee_id
                    ? ` by ${nameOf(event.actor_employee_id)}${
                        event.actor_role
                          ? ` (${ROLE_LABEL[event.actor_role] ?? event.actor_role})`
                          : ""
                      }`
                    : event.action === "auto_approved"
                      ? " by System (timeout)"
                      : ""}{" "}
                  — {formatDateTimeIst(event.created_at)}
                  {event.comment ? ` — ${event.comment}` : ""}
                </div>
              ))}
          </li>
        );
      })}
    </ol>
  );
}
