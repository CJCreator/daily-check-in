import type { DayLine as DayLineData } from "@/lib/day-line";
import { cn } from "@/lib/utils";
import { istClock } from "@/lib/worktime";

/**
 * The working day as one line: the shift window, time worked, breaks and now. Its height never
 * changes, so nothing moves when attendance loads.
 */
export function DayLine({
  line,
  summary,
}: {
  line: DayLineData;
  /** Said instead of the drawing by screen readers. */
  summary: string;
}) {
  const total = line.end.getTime() - line.start.getTime();
  const timeAt = (percent: number) =>
    new Date(line.start.getTime() + (total * percent) / 100);
  const shiftStart = timeAt(line.shiftLeft);
  const shiftEnd = timeAt(line.shiftLeft + line.shiftWidth);
  // The ends of the line are the shift itself unless someone worked before or after it.
  const worksOutsideShift = line.shiftWidth < 99.5;
  return (
    <div>
      <div
        role="img"
        aria-label={summary}
        className="relative h-10 overflow-hidden rounded-md border bg-muted/50"
      >
        <div
          className="absolute inset-y-0 bg-primary/10"
          style={{ left: `${line.shiftLeft}%`, width: `${line.shiftWidth}%` }}
        />
        {line.segments.map((segment, i) => (
          <div
            key={i}
            className={cn(
              "absolute",
              // Breaks differ in height and pattern as well as colour.
              segment.kind === "work"
                ? "inset-y-0 bg-primary"
                : "day-line-break inset-y-0",
            )}
            style={{
              left: `${segment.left}%`,
              width: `max(2px, ${segment.width}%)`,
            }}
          />
        ))}
        {line.now !== null && (
          <div
            className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-foreground ring-2 ring-card"
            style={{ left: `${line.now}%` }}
          />
        )}
      </div>
      <div
        aria-hidden="true"
        className="mt-1.5 flex justify-between text-meta tabular-nums text-muted-foreground"
      >
        <span>{istClock(line.start)}</span>
        <span className="font-normal">
          {worksOutsideShift
            ? `Shift ${istClock(shiftStart)}–${istClock(shiftEnd)} IST`
            : "India time (IST)"}
        </span>
        <span>{istClock(line.end)}</span>
      </div>
    </div>
  );
}
