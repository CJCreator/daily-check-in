import { describe, expect, test } from "bun:test";

import {
  NEVER_RETENTION_TYPES,
  formatRetentionPeriod,
  isDryRunFresh,
  retentionCutoffDate,
  totalCount,
  validateRetentionDays,
} from "../../src/lib/retention";

describe("retentionCutoffDate", () => {
  test("subtracts the days from today in IST", () => {
    // 2026-10-30 12:00 UTC is 17:30 IST on the 30th.
    const now = new Date("2026-10-30T12:00:00Z");
    expect(retentionCutoffDate(now, 0)).toBe("2026-10-30");
    expect(retentionCutoffDate(now, 1095)).toBe("2023-10-31");
    expect(retentionCutoffDate(now, 2920)).toBe("2018-11-01");
  });

  test("uses the IST calendar day, not the UTC day, around midnight", () => {
    // 19:00 UTC on the 29th is 00:30 IST on the 30th.
    const now = new Date("2026-10-29T19:00:00Z");
    expect(retentionCutoffDate(now, 0)).toBe("2026-10-30");
    // 18:00 UTC on the 29th is still 23:30 IST on the 29th.
    expect(retentionCutoffDate(new Date("2026-10-29T18:00:00Z"), 0)).toBe(
      "2026-10-29",
    );
  });

  test("handles leap days", () => {
    expect(retentionCutoffDate(new Date("2024-03-01T06:00:00Z"), 1)).toBe(
      "2024-02-29",
    );
  });

  test("rejects negative or fractional days", () => {
    expect(() => retentionCutoffDate(new Date(), -1)).toThrow();
    expect(() => retentionCutoffDate(new Date(), 1.5)).toThrow();
  });
});

describe("validateRetentionDays", () => {
  test("refuses anything below the statutory minimum", () => {
    expect(validateRetentionDays(2919, 2920)).toContain("at least 2920");
    expect(validateRetentionDays(2920, 2920)).toBeNull();
    expect(validateRetentionDays(3000, 2920)).toBeNull();
  });

  test("refuses zero, negative and fractional values", () => {
    expect(validateRetentionDays(0, 0)).not.toBeNull();
    expect(validateRetentionDays(-5, 0)).not.toBeNull();
    expect(validateRetentionDays(1.5, 0)).not.toBeNull();
    expect(validateRetentionDays(30, 0)).toBeNull();
  });
});

describe("formatRetentionPeriod", () => {
  test("shows whole years when exact", () => {
    expect(formatRetentionPeriod(2920)).toBe("8 years");
    expect(formatRetentionPeriod(365)).toBe("1 year");
    expect(formatRetentionPeriod(1095)).toBe("3 years");
    expect(formatRetentionPeriod(100)).toBe("100 days");
  });
});

describe("isDryRunFresh", () => {
  const now = new Date("2026-10-30T12:00:00Z");
  const policy = { updated_at: "2026-10-01T00:00:00Z" };

  test("a recent dry run after the last policy change is fresh", () => {
    expect(
      isDryRunFresh(
        { mode: "dry_run", started_at: "2026-10-30T08:00:00Z" },
        [policy],
        now,
      ),
    ).toBe(true);
  });

  test("an old dry run is stale", () => {
    expect(
      isDryRunFresh(
        { mode: "dry_run", started_at: "2026-10-29T08:00:00Z" },
        [policy],
        now,
      ),
    ).toBe(false);
  });

  test("a policy change after the dry run makes it stale", () => {
    expect(
      isDryRunFresh(
        { mode: "dry_run", started_at: "2026-10-30T08:00:00Z" },
        [{ updated_at: "2026-10-30T09:00:00Z" }],
        now,
      ),
    ).toBe(false);
  });

  test("an executed run, or no run, never authorises a purge", () => {
    expect(
      isDryRunFresh(
        { mode: "execute", started_at: "2026-10-30T11:00:00Z" },
        [policy],
        now,
      ),
    ).toBe(false);
    expect(isDryRunFresh(null, [policy], now)).toBe(false);
  });
});

describe("retention catalogue guards", () => {
  test("audit_logs is on the never list", () => {
    expect(NEVER_RETENTION_TYPES).toContain("audit_logs");
  });

  test("totalCount sums the per-type counts", () => {
    expect(totalCount({ a: 2, b: 3 })).toBe(5);
    expect(totalCount({})).toBe(0);
  });
});
