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
        "flex flex-col items-center justify-center gap-3 py-16 text-center",
        className,
      )}
    >
      {Icon && (
        <Icon className="size-8 text-muted-foreground/50" aria-hidden="true" />
      )}
      <div className="space-y-1">
        <p className="text-sm font-medium text-foreground">{heading}</p>
        {subtext && <p className="text-xs text-muted-foreground">{subtext}</p>}
      </div>
      {action}
    </div>
  );
}
