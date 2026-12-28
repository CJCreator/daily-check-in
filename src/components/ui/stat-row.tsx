import * as React from "react";
import { cn } from "@/lib/utils";

interface StatRowProps extends React.ComponentProps<"div"> {
  children: React.ReactNode;
}

const StatRow = ({ className, children, ref, ...props }: StatRowProps) => (
  <div
    ref={ref}
    className={cn(
      "grid grid-cols-2 gap-4 sm:grid-cols-4 rounded-lg border border-border bg-card p-4 shadow-xs",
      className,
    )}
    {...props}
  >
    {children}
  </div>
);
StatRow.displayName = "StatRow";

interface StatProps extends React.ComponentProps<"div"> {
  label: React.ReactNode;
  value: React.ReactNode;
  hint?: React.ReactNode;
  icon?: React.ReactNode;
}

const Stat = ({
  className,
  label,
  value,
  hint,
  icon,
  ref,
  ...props
}: StatProps) => (
  <div
    ref={ref}
    className={cn("flex flex-col gap-0.5 min-w-0", className)}
    {...props}
  >
    <div className="flex items-center gap-1.5 text-meta text-muted-foreground">
      {icon && <span className="shrink-0 text-muted-foreground">{icon}</span>}
      <span className="truncate">{label}</span>
    </div>
    <div className="text-xl font-semibold tracking-tight text-foreground tabular-nums truncate">
      {value}
    </div>
    {hint && (
      <div className="text-xs text-muted-foreground truncate">{hint}</div>
    )}
  </div>
);
Stat.displayName = "Stat";

export { StatRow, Stat };
