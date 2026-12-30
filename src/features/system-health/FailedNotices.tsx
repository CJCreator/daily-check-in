import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { QueryState } from "@/components/QueryState";
import { getFailedNotices } from "@/lib/database-health.functions";
import { formatDateTimeIst, plural } from "@/lib/format";

const KIND_LABEL = {
  notice_not_saved: "In-app notice not saved",
  cliq_not_sent: "Zoho Cliq post not sent",
} as const;

export function FailedNotices({ enabled }: { enabled: boolean }) {
  const load = useServerFn(getFailedNotices);
  const query = useQuery({
    queryKey: ["admin", "failed-notices"],
    queryFn: async () => load(),
    enabled,
  });

  return (
    <section aria-labelledby="failed-notices-heading" className="surface">
      <div className="border-b p-3">
        <h2 id="failed-notices-heading" className="text-xs font-semibold">
          Failed notices
        </h2>
        <p className="text-xs text-muted-foreground">
          The latest 20 notices that did not reach the app or Zoho Cliq.
        </p>
      </div>
      <QueryState query={query}>
        {({ available, events }) =>
          !available ? (
            <p className="p-3 text-xs text-muted-foreground">
              Ask your admin to apply update 0182 to keep a record of failed
              notices.
            </p>
          ) : events.length === 0 ? (
            <p className="p-3 text-xs text-muted-foreground">
              No failed notices recorded.
            </p>
          ) : (
            <ul className="divide-y text-xs">
              {events.map((e) => (
                <li
                  key={e.id}
                  className="flex flex-wrap justify-between gap-x-3 gap-y-1 px-3 py-2"
                >
                  <span className="font-medium">
                    {KIND_LABEL[e.kind]}
                    {e.item_count > 1
                      ? ` (${plural(e.item_count, "notice")})`
                      : ""}
                  </span>
                  <span className="break-all text-muted-foreground">
                    {e.detail}
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    {formatDateTimeIst(e.created_at)}
                  </span>
                </li>
              ))}
            </ul>
          )
        }
      </QueryState>
    </section>
  );
}
