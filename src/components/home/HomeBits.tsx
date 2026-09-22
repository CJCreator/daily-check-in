import { cn } from "@/lib/utils";

export function Panel({
  title,
  action,
  children,
  className,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "rounded-md border border-border bg-card text-card-foreground shadow-none",
        className,
      )}
    >
      <header className="flex items-center justify-between gap-2 border-b border-border/80 px-3.5 py-2.5">
        <h2 className="text-sm font-semibold tracking-tight text-foreground">
          {title}
        </h2>
        {action}
      </header>
      <div className="p-3.5">{children}</div>
    </section>
  );
}

export function Stat({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="min-w-24 border-r border-border px-3.5 py-2.5 last:border-r-0">
      <div className="text-[11px] font-medium text-muted-foreground">
        {label}
      </div>
      <div className="mt-0.5 text-base font-semibold tabular-nums leading-tight text-foreground">
        {value}
      </div>
      {hint && (
        <div className="mt-0.5 text-[11px] text-muted-foreground/80">
          {hint}
        </div>
      )}
    </div>
  );
}

export function StatRow({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap divide-y-0 rounded-md border border-border bg-card text-card-foreground shadow-none">
      {children}
    </div>
  );
}

export function Empty({
  children,
  action,
}: {
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center py-6 text-center">
      <p className="text-xs text-muted-foreground">{children}</p>
      {action && <div className="mt-2.5">{action}</div>}
    </div>
  );
}
