import * as Popover from "@radix-ui/react-popover";
import { Link, type LinkProps } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import {
  getNotificationDestination,
  markNotificationsRead,
  notificationsQuery,
  type Notification,
} from "@/lib/notifications";
import { ALUMNI_PATHS } from "@/lib/nav";
import { Button } from "@/components/ui/button";
import { toastError } from "@/lib/friendly-error";
import { formatRelativeIst } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Whether a former employee can open this page. Two-step sign-in sits outside the menu guard. */
const openToFormer = (to: string) =>
  to === "/mfa" || (ALUMNI_PATHS as readonly string[]).includes(to);

export function NotificationBell({
  formerEmployee = false,
}: {
  /** Settled former employees are offered only the pages they can open. */
  formerEmployee?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const queryClient = useQueryClient();

  const [isDocVisible, setIsDocVisible] = useState(() =>
    typeof document !== "undefined"
      ? document.visibilityState === "visible"
      : true,
  );

  useEffect(() => {
    if (typeof document === "undefined") return;

    const onVisibilityChange = () => {
      const visible = document.visibilityState === "visible";
      setIsDocVisible(visible);
      if (visible) {
        queryClient.invalidateQueries({ queryKey: ["notifications"] });
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [queryClient]);

  const {
    data: items = [],
    isError,
    isPending,
    refetch,
  } = useQuery({
    ...notificationsQuery,
    refetchInterval: isDocVisible ? 60_000 : false,
  });

  const unread = items.filter((n) => !n.read_at);

  // Announce to screen readers only when the unread count goes up, not on every refresh.
  const prevUnread = useRef<number | null>(null);
  const [announcement, setAnnouncement] = useState("");
  useEffect(() => {
    if (isPending) return;
    const count = unread.length;
    const prev = prevUnread.current;
    prevUnread.current = count;
    if (prev !== null && count > prev) {
      setAnnouncement(`${count} unread notifications`);
    } else if (count === 0) {
      setAnnouncement("");
    }
  }, [unread.length, isPending]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const markRead = useMutation({
    mutationFn: (ids: string[]) => markNotificationsRead(ids),
    onMutate: (ids: string[]) => {
      const idSet = new Set(ids);
      queryClient.setQueriesData<Notification[]>(
        { queryKey: ["notifications"] },
        (old) =>
          old?.map((item) =>
            idSet.has(item.id) && !item.read_at
              ? { ...item, read_at: new Date().toISOString() }
              : item,
          ),
      );
    },
    onError: (error) => toastError(error, "Could not mark as read."),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ["notifications"] }),
  });

  const handleNotificationClick = (item: Notification) => {
    setOpen(false);
    if (!item.read_at) {
      markRead.mutate([item.id]);
    }
  };

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <div className="relative">
        <Popover.Trigger asChild>
          <Button
            ref={triggerRef}
            type="button"
            variant="ghost"
            size="icon"
            aria-label={
              unread.length > 0
                ? `Notifications, ${unread.length} unread`
                : "Notifications"
            }
            aria-haspopup="dialog"
            aria-expanded={open}
            className="relative text-muted-foreground hover:text-foreground"
          >
            <Bell className="size-4" aria-hidden="true" />
            {unread.length > 0 && (
              <span
                aria-hidden="true"
                className="absolute right-1 top-1 min-w-4 rounded-sm bg-primary px-1 text-xs font-semibold leading-4 text-primary-foreground"
              >
                {unread.length > 9 ? "9+" : unread.length}
              </span>
            )}
          </Button>
        </Popover.Trigger>
        <span aria-live="polite" className="sr-only">
          {announcement}
        </span>

        {open && (
          <Popover.Portal>
            <Popover.Content
              role="dialog"
              aria-label="Notifications"
              align="end"
              sideOffset={8}
              className="layer-overlay w-80 max-w-[calc(100vw-2rem)] rounded-md border bg-popover shadow-sm outline-none animate-in fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95"
            >
              <div className="flex items-center justify-between border-b px-3 py-2">
                <span className="text-sm font-medium">Notifications</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={unread.length === 0 || markRead.isPending}
                  onClick={() => markRead.mutate(unread.map((n) => n.id))}
                  className="text-muted-foreground hover:text-foreground"
                >
                  Mark all as read
                </Button>
              </div>
              {!formerEmployee && (
                <div className="border-b px-3 py-1">
                  <Link
                    to="/notifications"
                    onClick={() => setOpen(false)}
                    className="flex min-h-[44px] items-center text-xs font-medium text-primary hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                  >
                    See all notifications
                  </Link>
                </div>
              )}
              <ul className="max-h-96 divide-y overflow-auto">
                {items.map((item) => {
                  const dest = getNotificationDestination(item);
                  const rowClass = cn(
                    "block px-3 py-2 text-sm hover:bg-accent transition-colors",
                    !item.read_at && "bg-muted/40",
                  );
                  const body = (
                    <>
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
                        {formatRelativeIst(item.created_at)}
                      </div>
                    </>
                  );
                  return (
                    <li key={item.id}>
                      {formerEmployee && !openToFormer(dest.to) ? (
                        // Nothing to open: pressing it only marks it as read.
                        <button
                          type="button"
                          onClick={() => {
                            if (!item.read_at) markRead.mutate([item.id]);
                          }}
                          className={cn(rowClass, "w-full text-left")}
                        >
                          {body}
                        </button>
                      ) : (
                        <Link
                          to={dest.to as NonNullable<LinkProps["to"]>}
                          search={
                            dest.search as NonNullable<LinkProps["search"]>
                          }
                          onClick={() => handleNotificationClick(item)}
                          className={rowClass}
                        >
                          {body}
                        </Link>
                      )}
                    </li>
                  );
                })}
                {isPending && (
                  <li
                    role="status"
                    aria-label="Loading notifications"
                    className="space-y-3 px-3 py-3"
                  >
                    {[0, 1, 2].map((i) => (
                      <div key={i} className="space-y-1.5" aria-hidden="true">
                        <div className="h-3.5 w-full animate-pulse rounded bg-muted" />
                        <div className="h-3 w-16 animate-pulse rounded bg-muted" />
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
                {!isPending && !isError && items.length === 0 && (
                  <li className="px-3 py-6 text-center text-xs text-muted-foreground">
                    No notifications yet.
                  </li>
                )}
              </ul>
            </Popover.Content>
          </Popover.Portal>
        )}
      </div>
    </Popover.Root>
  );
}
