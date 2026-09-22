import * as React from "react";
import { cn } from "@/lib/utils";

interface StatRowProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
}

const StatRow = React.forwardRef<HTMLDivElement, StatRowProps>(
  ({ className, children, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        "grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3 rounded-md border border-border bg-card p-3 shadow-none",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  ),
);
StatRow.displayName = "StatRow";

interface StatProps extends React.HTMLAttributes<HTMLDivElement> {
  label: React.ReactNode;
  value: React.ReactNode;
  hint?: React.ReactNode;
  icon?: React.ReactNode;
}

const Stat = React.forwardRef<HTMLDivElement, StatProps>(
  ({ className, label, value, hint, icon, ...props }, ref) => (
    <div
      ref={ref}
      className={cn("flex flex-col gap-0.5 min-w-0", className)}
      {...props}
    >
      <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground truncate">
        {icon && (
          <span className="shrink-0 text-muted-foreground/80">{icon}</span>
        )}
        <span className="truncate">{label}</span>
      </div>
      <div className="text-base font-semibold tracking-tight text-foreground tabular-nums truncate">
        {value}
      </div>
      {hint && (
        <div className="text-[11px] text-muted-foreground/80 truncate">
          {hint}
        </div>
      )}
    </div>
  ),
);
Stat.displayName = "Stat";

export { StatRow, Stat };
