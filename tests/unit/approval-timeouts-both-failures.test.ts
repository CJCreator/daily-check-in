/** The approval job runs the sweep and the cancellation reminders, and reports whatever failed. */
import { describe, expect, it } from "bun:test";

import { sweepAndRemind } from "@/lib/chain-flow.server";

const db = {} as any;
const fails = (message: string) => async () => {
  throw new Error(message);
};

describe("the approval job", () => {
  it("shows both failures", async () => {
    await expect(
      sweepAndRemind(db, fails("Sweep failed."), fails("Reminders failed.")),
    ).rejects.toThrow("Sweep failed. Reminders failed.");
  });

  it("still sends reminders when the sweep fails, and the other way round", async () => {
    let reminded = false;
    await expect(
      sweepAndRemind(db, fails("Sweep failed."), async () => {
        reminded = true;
      }),
    ).rejects.toThrow("Sweep failed.");
    expect(reminded).toBe(true);
    await expect(
      sweepAndRemind(db, async () => 3, fails("Reminders failed.")),
    ).rejects.toThrow("Reminders failed.");
  });

  it("returns how many requests moved on", async () => {
    expect(
      await sweepAndRemind(
        db,
        async () => 3,
        async () => {},
      ),
    ).toBe(3);
  });
});
