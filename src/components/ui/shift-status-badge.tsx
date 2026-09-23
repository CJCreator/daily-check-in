import * as React from "react";
import { cn } from "@/lib/utils";

interface ShiftStatusBadgeProps {
  active: boolean;
  className?: string;
}

export function ShiftStatusBadge({ active, className }: ShiftStatusBadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium",
        active
          ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25"
          : "bg-amber-500/10 text-amber-800 dark:text-amber-300 border border-amber-500/25",
        className,
      )}
    >
      <span
        className={cn(
          "size-1.5 rounded-full",
          active ? "bg-emerald-500 motion-safe:animate-pulse" : "bg-amber-500",
        )}
        aria-hidden="true"
      />
      {active ? "Shift Active" : "Check In"}
    </span>
  );
}
