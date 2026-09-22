import * as React from "react";
import { cn } from "@/lib/utils";

interface EmptyProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
  action?: React.ReactNode;
  icon?: React.ReactNode;
}

export function Empty({
  children,
  action,
  icon,
  className,
  ...props
}: EmptyProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center py-6 px-4 text-center rounded-md border border-dashed border-border bg-card/50",
        className,
      )}
      {...props}
    >
      {icon && <div className="mb-2 text-muted-foreground/60">{icon}</div>}
      <p className="text-xs text-muted-foreground max-w-sm">{children}</p>
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}
