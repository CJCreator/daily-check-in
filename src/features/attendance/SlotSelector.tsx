import { cn } from "@/lib/utils";
import type { AttendanceSlot } from "@/lib/attendance";

export function SlotSelector({
  selected,
  onSelect,
}: {
  selected: AttendanceSlot;
  onSelect: (slot: AttendanceSlot) => void;
}) {
  return (
    <div
      data-testid="slot-selector"
      className="flex items-center justify-between gap-1 rounded-md border border-border/80 bg-muted/40 p-1"
    >
      <button
        type="button"
        data-testid="slot-btn-full-day"
        onClick={() => onSelect("full_day")}
        className={cn(
          "flex-1 rounded py-1 text-center text-xs transition-colors",
          selected === "full_day"
            ? "bg-background text-foreground shadow-xs font-semibold"
            : "text-muted-foreground hover:text-foreground font-medium",
        )}
      >
        Full Day
      </button>
      <button
        type="button"
        data-testid="slot-btn-first-half"
        onClick={() => onSelect("first_half")}
        className={cn(
          "flex-1 rounded py-1 text-center text-xs transition-colors",
          selected === "first_half"
            ? "bg-background text-foreground shadow-xs font-semibold"
            : "text-muted-foreground hover:text-foreground font-medium",
        )}
      >
        1st Half
      </button>
      <button
        type="button"
        data-testid="slot-btn-second-half"
        onClick={() => onSelect("second_half")}
        className={cn(
          "flex-1 rounded py-1 text-center text-xs transition-colors",
          selected === "second_half"
            ? "bg-background text-foreground shadow-xs font-semibold"
            : "text-muted-foreground hover:text-foreground font-medium",
        )}
      >
        2nd Half
      </button>
    </div>
  );
}
