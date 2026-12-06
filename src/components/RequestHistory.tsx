import { formatDateTimeIst } from "@/lib/format";
import { EVENT_ACTION_LABEL, type RequestEvent } from "@/lib/approval";
import { ROLE_LABEL } from "@/lib/roles";

export function RequestHistory({
  events,
  nameOf,
}: {
  events: RequestEvent[];
  nameOf: (employeeId: string | null) => string;
}) {
  if (events.length === 0) {
    return <p className="text-xs text-muted-foreground">No activity yet.</p>;
  }
  return (
    <ol className="space-y-1.5 text-xs">
      {events.map((e) => (
        <li
          key={e.id}
          className="flex flex-wrap items-baseline gap-x-2 border-l pl-3"
        >
          <span className="font-medium">
            {EVENT_ACTION_LABEL[e.action] ?? e.action}
          </span>
          <span className="text-muted-foreground">
            {e.stage_order ? `stage ${e.stage_order} — ` : ""}
            {e.actor_role ? `${ROLE_LABEL[e.actor_role]} — ` : ""}
            {nameOf(e.actor_employee_id)}
          </span>
          <span className="text-muted-foreground">
            {formatDateTimeIst(e.created_at)}
          </span>
          {e.comment && (
            <span className="w-full text-muted-foreground">“{e.comment}”</span>
          )}
        </li>
      ))}
    </ol>
  );
}
