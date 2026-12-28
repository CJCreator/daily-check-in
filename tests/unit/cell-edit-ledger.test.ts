import { describe, expect, it } from "bun:test";

import { createCellEditLedger } from "@/features/reports/cell-edit-ledger";

describe("cell edit ledger", () => {
  it("only the latest edit of a day is the one that may undo", () => {
    const ledger = createCellEditLedger<object>();
    const first = {};
    const second = {};
    ledger.record("e1|2026-09-02", first);
    ledger.record("e1|2026-09-02", second);
    expect(ledger.isLatest("e1|2026-09-02", first)).toBe(false);
    expect(ledger.isLatest("e1|2026-09-02", second)).toBe(true);
  });

  it("a bulk edit forgets the selected days, so their pending Undo is refused", () => {
    const ledger = createCellEditLedger<object>();
    const single = {};
    ledger.record("e1|2026-09-02", single);
    ledger.record("e2|2026-09-02", {});
    ledger.forget(["e1|2026-09-02"]);
    expect(ledger.isLatest("e1|2026-09-02", single)).toBe(false);
    expect(ledger.isLatest("e2|2026-09-02", single)).toBe(false);
  });

  it("days that were not selected keep their latest edit", () => {
    const ledger = createCellEditLedger<object>();
    const kept = {};
    ledger.record("e2|2026-09-02", kept);
    ledger.forget(["e1|2026-09-02"]);
    expect(ledger.isLatest("e2|2026-09-02", kept)).toBe(true);
  });
});
