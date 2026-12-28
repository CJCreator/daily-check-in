/** Positions for the Home "day line": the shift window with worked time and breaks drawn on it. */

export interface DaySegment {
  kind: "work" | "break";
  /** Left edge and width, as a percentage of the line. */
  left: number;
  width: number;
}

export interface DayLine {
  start: Date;
  end: Date;
  /** Shift edges as percentages; they sit inside the line when someone works outside the shift. */
  shiftLeft: number;
  shiftWidth: number;
  segments: DaySegment[];
  /** Null when the current time is outside the line. */
  now: number | null;
}

interface Session {
  check_in_at: string;
  check_out_at: string | null;
}
interface Break {
  started_at: string;
  ended_at: string | null;
}

export function buildDayLine(input: {
  shiftStart: Date;
  shiftEnd: Date;
  sessions: Session[];
  breaks: Break[];
  now: Date;
}): DayLine {
  const now = input.now.getTime();
  const span = (from: string, to: string | null): [number, number] => {
    const a = new Date(from).getTime();
    return [a, Math.max(a, to ? new Date(to).getTime() : now)];
  };
  const work = input.sessions.map((s) => span(s.check_in_at, s.check_out_at));
  const rest = input.breaks.map((b) => span(b.started_at, b.ended_at));

  const shiftStart = input.shiftStart.getTime();
  const shiftEnd = input.shiftEnd.getTime();
  const start = Math.min(shiftStart, ...work.map(([a]) => a));
  const end = Math.max(shiftEnd, ...work.map(([, b]) => b));
  const total = Math.max(1, end - start);
  const at = (t: number) =>
    Math.min(100, Math.max(0, ((t - start) / total) * 100));

  const toSegment =
    (kind: DaySegment["kind"]) =>
    ([a, b]: [number, number]): DaySegment => ({
      kind,
      left: at(a),
      width: at(b) - at(a),
    });

  return {
    start: new Date(start),
    end: new Date(end),
    shiftLeft: at(shiftStart),
    shiftWidth: at(shiftEnd) - at(shiftStart),
    // Breaks come last so they are drawn over the work they interrupt.
    segments: [...work.map(toSegment("work")), ...rest.map(toSegment("break"))],
    now: now >= start && now <= end ? at(now) : null,
  };
}
