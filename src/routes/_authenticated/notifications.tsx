import { createFileRoute, Link, type LinkProps } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { AppShell } from "@/components/AppShell";
import { formatDateTimeIst } from "@/lib/format";
import {
  filterNotifications,
  getNotificationDestination,
  markNotificationsRead,
  notificationsHistoryQuery,
} from "@/lib/notifications";
import { cn } from "@/lib/utils";

// The cast is needed only until routeTree.gen.ts is regenerated (the dev server or build does it);
// after that it can be dropped.
export const Route = createFileRoute("/_authenticated/notifications")({
  head: () => ({
    meta: [
      { title: "Notifications — CheckInDaily" },
      {
        name: "description",
        content: "Your full notification history.",
      },
    ],
  }),
  component: NotificationsPage,
});

function NotificationsPage() {
  const [unreadOnly, setUnreadOnly] = useState(false);
  const queryClient = useQueryClient();
  const {
    data: items = [],
    isPending,
    isError,
  } = useQuery(notificationsHistoryQuery);
  const shown = filterNotifications(items, unreadOnly);
  const unread = items.filter((n) => !n.read_at);

  const markRead = useMutation({
    mutationFn: (ids: string[]) => markNotificationsRead(ids),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["notifications"] }),
  });

  return (
    <AppShell title="Notifications">
      <div className="mx-auto max-w-2xl space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex min-h-[44px] items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={unreadOnly}
              onChange={(e) => setUnreadOnly(e.target.checked)}
              className="size-4"
            />
            Show unread only ({unread.length})
          </label>
          <button
            type="button"
            disabled={unread.length === 0 || markRead.isPending}
            onClick={() => markRead.mutate(unread.map((n) => n.id))}
            className="min-h-[44px] rounded-md border px-3 text-xs hover:bg-accent disabled:opacity-40"
          >
            Mark all read
          </button>
        </div>
        <ul className="divide-y rounded-md border bg-card">
          {shown.map((item) => {
            const dest = getNotificationDestination(item);
            return (
              <li key={item.id}>
                <Link
                  to={dest.to as NonNullable<LinkProps["to"]>}
                  search={dest.search as NonNullable<LinkProps["search"]>}
                  onClick={() => {
                    if (!item.read_at) markRead.mutate([item.id]);
                  }}
                  className={cn(
                    "block px-3 py-2 text-sm transition-colors hover:bg-accent",
                    !item.read_at && "bg-muted/40",
                  )}
                >
                  <div className={cn(!item.read_at && "font-medium")}>
                    {item.message}
                  </div>
                  <div className="text-[11px] tabular-nums text-muted-foreground">
                    {formatDateTimeIst(item.created_at)}
                    {!item.read_at ? " · unread" : ""}
                  </div>
                </Link>
              </li>
            );
          })}
          {isError && (
            <li className="px-3 py-6 text-center text-xs text-destructive-text">
              Unable to load notifications.
            </li>
          )}
          {!isPending && !isError && shown.length === 0 && (
            <li className="px-3 py-6 text-center text-xs text-muted-foreground">
              {unreadOnly ? "Nothing unread." : "No notifications yet."}
            </li>
          )}
        </ul>
      </div>
    </AppShell>
  );
}
