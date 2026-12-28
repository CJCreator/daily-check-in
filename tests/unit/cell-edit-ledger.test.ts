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

describe("in-flight saves per day", () => {
  it("waits for a save that is already running on that day, and only that day", async () => {
    const { createInFlightSaves } =
      await import("@/features/reports/cell-edit-ledger");
    const saves = createInFlightSaves();
    let finish!: (ok: boolean) => void;
    const running = new Promise<boolean>((resolve) => {
      finish = resolve;
    });
    saves.track("emp|2026-03-05", running);

    let settled = false;
    const wait = saves.settled("emp|2026-03-05").then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);

    finish(false);
    await wait;
    expect(settled).toBe(true);

    // Another day has nothing in flight, so it settles at once.
    await saves.settled("emp|2026-03-06");
  });
});

describe("bulk edit waits for in-flight saves", () => {
  it("settles only after every selected day with a running save has finished", async () => {
    const { createInFlightSaves } =
      await import("@/features/reports/cell-edit-ledger");
    const saves = createInFlightSaves();
    let finishA!: (ok: boolean) => void;
    saves.track(
      "e1|2026-03-05",
      new Promise<boolean>((resolve) => {
        finishA = resolve;
      }),
    );

    let settled = false;
    const bulkWait = Promise.all(
      ["e1|2026-03-05", "e2|2026-03-05"].map((key) => saves.settled(key)),
    ).then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);

    finishA(true);
    await bulkWait;
    expect(settled).toBe(true);
  });
});
