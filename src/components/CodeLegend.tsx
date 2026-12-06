import { contrastText, type AttendanceCode } from "@/lib/attendance";

/**
 * Legend of attendance short codes. Each badge carries its full name as a title (hover) and as
 * visible text beside it, so a tap on a phone shows the name too.
 */
export function CodeLegend({ codes }: { codes: Iterable<AttendanceCode> }) {
  const list = [...codes].filter((c) => c.short_code);
  if (list.length === 0) return null;
  return (
    <section aria-label="Attendance code legend" className="mt-2">
      <h3 className="sr-only">Legend</h3>
      <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
        {list.map((c) => (
          <li key={c.id} className="flex items-center gap-1.5">
            <span
              title={c.label}
              aria-label={`${c.short_code}: ${c.label}`}
              tabIndex={0}
              className="inline-flex min-w-7 items-center justify-center rounded border px-1.5 py-0.5 text-[11px] font-semibold"
              style={
                c.color
                  ? { backgroundColor: c.color, color: contrastText(c.color) }
                  : undefined
              }
            >
              {c.short_code}
            </span>
            <span className="text-muted-foreground">{c.label}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
