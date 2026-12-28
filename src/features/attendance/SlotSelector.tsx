import { ToggleGroup } from "@/components/ui/toggle-group";
import type { AttendanceSlot } from "@/lib/attendance";

const SLOT_OPTIONS: { value: AttendanceSlot; label: string }[] = [
  { value: "full_day", label: "Full day" },
  { value: "first_half", label: "First half" },
  { value: "second_half", label: "Second half" },
];

/** Which part of the day a check-in covers. One choice at a time; arrow keys move between them. */
export function SlotSelector({
  selected,
  onSelect,
}: {
  selected: AttendanceSlot;
  onSelect: (slot: AttendanceSlot) => void;
}) {
  return (
    <div data-testid="slot-selector">
      <ToggleGroup
        label="Part of the day"
        value={selected}
        onValueChange={onSelect}
        options={SLOT_OPTIONS}
        className="flex w-full [&>button]:min-h-11 [&>button]:min-w-0 [&>button]:flex-1 [&>button]:whitespace-normal max-sm:[&>button]:px-1"
      />
    </div>
  );
}
