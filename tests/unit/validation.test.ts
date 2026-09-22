import { describe, expect, test } from "bun:test";
import { z } from "zod";

import { fields, parseInput } from "../../src/lib/validation";

const holiday = parseInput(
  z.object({
    holiday_date: fields.isoDate("Holiday date"),
    name: fields.requiredText("Holiday name"),
    is_optional: z.coerce.boolean().optional().default(false),
  }),
);

describe("parseInput", () => {
  test("trims text and applies defaults", () => {
    expect(
      holiday({ holiday_date: "2026-01-26", name: "  Republic Day " }),
    ).toEqual({
      holiday_date: "2026-01-26",
      name: "Republic Day",
      is_optional: false,
    });
  });

  test("throws the first issue as a readable message", () => {
    expect(() => holiday({ holiday_date: "2026-01-26", name: "   " })).toThrow(
      "Holiday name is required.",
    );
    expect(() => holiday({ holiday_date: "26/01/2026", name: "x" })).toThrow(
      "Holiday date must be a valid date (YYYY-MM-DD).",
    );
    expect(() => holiday(undefined)).toThrow();
  });
});
