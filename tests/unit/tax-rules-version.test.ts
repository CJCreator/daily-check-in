import { expect, it } from "bun:test";

import { taxInputFingerprint } from "@/lib/tax-declarations";

// The fingerprint a draft payroll run is stored with. A change of tax rules must change it, so
// that runs calculated under the old rules ask to be calculated again before finalizing.
it("marks draft runs with the current tax rules", () => {
  expect(
    taxInputFingerprint([
      {
        employeeId: "emp-1",
        source: "declaration",
        regime: "old",
        declarationUpdatedAt: "2026-12-30T00:00:00Z",
        ytdGross: 1,
        ytdTds: 2,
        months: 3,
      },
    ]),
  ).toBe("tds-3|emp-1|declaration|old|2026-12-30T00:00:00Z|1|2|3");
});
