import { describe, expect, it } from "bun:test";

import { windowRange } from "@/hooks/useWindowedRows";

describe("windowRange", () => {
  const base = { rowHeight: 38, overscan: 12, viewportHeight: 600 };

  it.each([
    [100, 0, 0, 28, 0, 2736],
    [100, 1900, 38, 78, 1444, 836],
    [5, 1900, 5, 5, 190, 0],
  ])(
    "total %i at scrollTop %i draws rows %i-%i with spacers %i and %i",
    (total, scrollTop, start, end, top, bottom) => {
      const range = windowRange({ ...base, total, scrollTop });
      expect({
        start: range.startIndex,
        end: range.endIndex,
        top: range.topSpacerHeight,
        bottom: range.bottomSpacerHeight,
      }).toEqual({ start, end, top, bottom });
    },
  );
});
