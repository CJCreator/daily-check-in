import { describe, expect, test } from "bun:test";

import { buildDayLine } from "@/lib/day-line";

const at = (time: string) => new Date(`2026-12-28T${time}:00+05:30`);
const iso = (time: string) => at(time).toISOString();
const shift = { shiftStart: at("09:00"), shiftEnd: at("19:00") };

describe("day line", () => {
  test("is the bare shift before check-in", () => {
    const line = buildDayLine({
      ...shift,
      sessions: [],
      breaks: [],
      now: at("08:00"),
    });
    expect(line.segments).toEqual([]);
    expect([line.shiftLeft, line.shiftWidth, line.now]).toEqual([0, 100, null]);
  });

  test("draws an open session up to now, with a break over it", () => {
    const line = buildDayLine({
      ...shift,
      sessions: [{ check_in_at: iso("10:00"), check_out_at: null }],
      breaks: [{ started_at: iso("12:00"), ended_at: iso("13:00") }],
      now: at("14:00"),
    });
    expect(line.now).toBeCloseTo(50);
    expect(line.segments.map((s) => s.kind)).toEqual(["work", "break"]);
    expect(line.segments[0]!.left).toBeCloseTo(10);
    expect(line.segments[0]!.width).toBeCloseTo(40);
    expect(line.segments[1]!.left).toBeCloseTo(30);
    expect(line.segments[1]!.width).toBeCloseTo(10);
  });

  test("grows to hold work outside the shift", () => {
    const line = buildDayLine({
      ...shift,
      sessions: [{ check_in_at: iso("08:00"), check_out_at: iso("20:00") }],
      breaks: [],
      now: at("21:00"),
    });
    expect(line.start).toEqual(at("08:00"));
    expect(line.end).toEqual(at("20:00"));
    expect(line.shiftWidth).toBeCloseTo((10 / 12) * 100);
    expect(line.now).toBeNull();
  });

  test("a clock behind the check-in never gives a negative width", () => {
    const line = buildDayLine({
      ...shift,
      sessions: [{ check_in_at: iso("10:00"), check_out_at: null }],
      breaks: [],
      now: at("09:59"),
    });
    expect(line.segments[0]!.width).toBe(0);
  });
});
