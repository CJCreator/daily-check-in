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
import { cn } from "@/lib/utils";

function when(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.round(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

export function NotificationBell() {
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
        // Returning to tab refreshes once immediately
        queryClient.invalidateQueries({ queryKey: ["notifications"] });
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [queryClient]);

  const { data: items = [], isError } = useQuery({
    ...notificationsQuery,
    refetchInterval: isDocVisible ? 60_000 : false,
  });

  const unread = items.filter((n) => !n.read_at);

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
      // Optimistically mark notifications as read to preserve unread badge accuracy
      const idSet = new Set(ids);
      queryClient.setQueryData<Notification[]>(["notifications"], (old = []) =>
        old.map((item) =>
          idSet.has(item.id) && !item.read_at
            ? { ...item, read_at: new Date().toISOString() }
            : item,
        ),
      );
    },
    onSuccess: () =>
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
          <button
            ref={triggerRef}
            type="button"
            aria-label={
              unread.length > 0
                ? `Notifications, ${unread.length} unread`
                : "Notifications"
            }
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className="relative h-11 w-11 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-md border text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <Bell className="size-4" />
            {unread.length > 0 && (
              <span
                aria-hidden="true"
                className="absolute -right-1 -top-1 min-w-4 rounded-sm bg-foreground px-1 text-[11px] font-semibold leading-4 text-background"
              >
                {unread.length > 9 ? "9+" : unread.length}
              </span>
            )}
          </button>
        </Popover.Trigger>
        <span aria-live="polite" className="sr-only">
          {unread.length > 0 ? `${unread.length} unread notifications` : ""}
        </span>

        {open && (
          <Popover.Portal>
            <Popover.Content
              role="dialog"
              aria-label="Notifications"
              align="end"
              sideOffset={8}
              className="z-50 w-80 rounded-md border bg-card shadow-sm outline-none animate-in fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95"
            >
              <div className="flex items-center justify-between border-b px-3 py-2">
                <span className="text-sm font-medium">Notifications</span>
                <button
                  type="button"
                  disabled={unread.length === 0 || markRead.isPending}
                  onClick={() => markRead.mutate(unread.map((n) => n.id))}
                  className="min-h-[44px] px-2 py-1 text-xs text-muted-foreground hover:text-foreground disabled:opacity-40 flex items-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Mark all read
                </button>
              </div>
              <div className="border-b px-3 py-1">
                <Link
                  to="/notifications"
                  onClick={() => setOpen(false)}
                  className="flex min-h-[44px] items-center text-xs font-medium text-primary hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                >
                  See all notifications
                </Link>
              </div>
              <ul className="max-h-96 divide-y overflow-auto">
                {items.map((item) => {
                  const dest = getNotificationDestination(item);
                  return (
                    <li key={item.id}>
                      <Link
                        to={dest.to as NonNullable<LinkProps["to"]>}
                        search={dest.search as NonNullable<LinkProps["search"]>}
                        onClick={() => handleNotificationClick(item)}
                        className={cn(
                          "block px-3 py-2 text-sm hover:bg-accent transition-colors",
                          !item.read_at && "bg-muted/40",
                        )}
                      >
                        <div className={cn(!item.read_at && "font-medium")}>
                          {item.message}
                        </div>
                        <div className="text-[11px] tabular-nums text-muted-foreground">
                          {when(item.created_at)}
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
                {!isError && items.length === 0 && (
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
