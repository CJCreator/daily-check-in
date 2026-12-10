import { Link } from "@tanstack/react-router";

import { StatusChip, type StatusIntent } from "@/components/StatusChip";
import {
  STATUS_LABELS,
  type ReadinessCheck,
  type ReadinessStatus,
} from "@/lib/go-live";

const INTENT: Record<ReadinessStatus, StatusIntent> = {
  pass: "success",
  warn: "warning",
  fail: "destructive",
  not_checked: "neutral",
};

export function CheckRow({ check }: { check: ReadinessCheck }) {
  const showCount = check.status === "warn" || check.status === "fail";
  return (
    <li className="flex flex-col gap-1.5 border-b border-border p-3.5 last:border-b-0 sm:flex-row sm:items-start sm:gap-4 print:break-inside-avoid">
      <div className="w-24 shrink-0">
        <StatusChip
          tone={INTENT[check.status]}
          label={STATUS_LABELS[check.status]}
        />
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-sm font-medium text-foreground">{check.title}</p>
        <p className="text-xs text-muted-foreground">{check.explanation}</p>
        {check.examples.length > 0 && (
          <p className="text-xs text-foreground">
            {check.examples.join("; ")}
            {check.count > check.examples.length
              ? `; and ${check.count - check.examples.length} more`
              : ""}
          </p>
        )}
      </div>
      <div className="flex shrink-0 flex-col items-start gap-1 text-xs sm:w-44 sm:items-end">
        {showCount && (
          <span className="tabular-nums text-muted-foreground">
            {check.count} affected
          </span>
        )}
        {check.link && check.status !== "pass" && (
          <Link
            to={check.link.to as "/"}
            className="text-primary underline-offset-2 hover:underline print:hidden"
          >
            {check.link.label}
          </Link>
        )}
      </div>
    </li>
  );
}
