import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * Staff screens only (payslips, requests, claims, my documents). Below the `md` breakpoint it shows
 * stacked cards; from `md` up it shows the table. HR and admin tables keep using DataTableFrame
 * and its sideways scroll, so do not use this for them.
 */
export function ResponsiveList({
  table,
  cards,
  className,
}: {
  table: ReactNode;
  cards: ReactNode;
  className?: string;
}) {
  return (
    <>
      <div className={cn("hidden md:block", className)}>{table}</div>
      <div className={cn("space-y-2.5 md:hidden", className)}>{cards}</div>
    </>
  );
}

/** One stacked card for a ResponsiveList. */
export function ListCard({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "rounded-md border bg-card p-3.5 text-card-foreground shadow-xs",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** A label and value pair inside a ListCard. */
export function ListCardRow({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right tabular-nums text-foreground">
        {children}
      </span>
    </div>
  );
}

export const NO_INTERNET_MESSAGE = "No internet, try again";

/** True when the browser reports no network. Check-in must stop before sending anything. */
export function isOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}
