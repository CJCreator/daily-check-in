import { createFileRoute, Link, type LinkProps } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { AppShell } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { formatDateTimeIst } from "@/lib/format";
import { toastError } from "@/lib/friendly-error";
import {
  filterNotifications,
  getNotificationDestination,
  markNotificationsRead,
  type Notification,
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
    refetch,
  } = useQuery(notificationsHistoryQuery);
  const shown = filterNotifications(items, unreadOnly);
  const unread = items.filter((n) => !n.read_at);

  const markRead = useMutation({
    mutationFn: (ids: string[]) => markNotificationsRead(ids),
    onMutate: (ids: string[]) => {
      const idSet = new Set(ids);
      const now = new Date().toISOString();
      queryClient.setQueriesData<Notification[]>(
        { queryKey: ["notifications"] },
        (old) =>
          old?.map((item) =>
            idSet.has(item.id) && !item.read_at
              ? { ...item, read_at: now }
              : item,
          ),
      );
    },
    onError: (error) => toastError(error, "Could not mark as read."),
    onSettled: () =>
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
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={unread.length === 0 || markRead.isPending}
            onClick={() => markRead.mutate(unread.map((n) => n.id))}
          >
            Mark all as read
          </Button>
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
                  <div
                    className={cn(
                      "flex items-start gap-2",
                      !item.read_at && "font-medium",
                    )}
                  >
                    {!item.read_at && (
                      <>
                        <span
                          aria-hidden="true"
                          className="mt-1.5 size-2 shrink-0 rounded-full bg-info"
                        />
                        <span className="sr-only">Unread: </span>
                      </>
                    )}
                    <span>{item.message}</span>
                  </div>
                  <div className="text-xs tabular-nums text-muted-foreground">
                    {formatDateTimeIst(item.created_at)}
                  </div>
                </Link>
              </li>
            );
          })}
          {isPending && (
            <li
              role="status"
              aria-label="Loading notifications"
              className="space-y-3 px-3 py-3"
            >
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="space-y-1.5" aria-hidden="true">
                  <div className="h-3.5 w-full animate-pulse rounded bg-muted" />
                  <div className="h-3 w-24 animate-pulse rounded bg-muted" />
                </div>
              ))}
            </li>
          )}
          {isError && (
            <li
              role="alert"
              className="space-y-2 px-3 py-6 text-center text-xs text-destructive-text"
            >
              <div>Unable to load notifications.</div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void refetch()}
              >
                Try again
              </Button>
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
