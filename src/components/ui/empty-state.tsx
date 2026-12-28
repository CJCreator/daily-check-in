import * as React from "react";
import { cn } from "@/lib/utils";
import type { LucideIcon } from "lucide-react";

interface EmptyStateProps {
  icon?: LucideIcon;
  heading: string;
  subtext?: string;
  action?: React.ReactNode;
  className?: string;
}

export function EmptyState({
  icon: Icon,
  heading,
  subtext,
  action,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex min-h-48 flex-col items-center justify-center gap-4 px-4 py-8 text-center",
        className,
      )}
    >
      {Icon && (
        <span className="flex size-12 items-center justify-center rounded-lg border bg-card text-muted-foreground shadow-xs">
          <Icon className="size-5" aria-hidden="true" />
        </span>
      )}
      <div className="max-w-sm space-y-1">
        <p className="text-sm font-medium text-foreground">{heading}</p>
        {subtext && <p className="text-xs text-muted-foreground">{subtext}</p>}
      </div>
      {action}
    </div>
  );
}
