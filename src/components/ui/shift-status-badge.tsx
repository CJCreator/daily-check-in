import { cn } from "@/lib/utils";

interface ShiftStatusBadgeProps {
  active: boolean;
  className?: string;
}

/** Same tone tokens as StatusChip (success / warning), in a rounded pill with a dot. */
export function ShiftStatusBadge({ active, className }: ShiftStatusBadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-meta whitespace-nowrap",
        active
          ? "bg-success/10 border-success/30 text-success-text"
          : "bg-warning/10 border-warning/30 text-warning-text",
        className,
      )}
    >
      <span
        className={cn(
          "size-1.5 rounded-full",
          active ? "bg-success" : "bg-warning",
        )}
        aria-hidden="true"
      />
      {active ? "Shift active" : "Check in"}
    </span>
  );
}
