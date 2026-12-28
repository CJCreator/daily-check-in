import { describe, expect, it } from "bun:test";

import {
  createUndoableCommit,
  restoreAllowedAfterSave,
} from "@/features/reports/undoable-commit";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("createUndoableCommit", () => {
  it("undo before the save starts cancels it and never saves", async () => {
    let saves = 0;
    const item = createUndoableCommit({
      delayMs: 20,
      save: async () => {
        saves++;
        return true;
      },
      restore: async () => {},
    });
    expect(await item.undo()).toBe("cancelled");
    await wait(40);
    expect(saves).toBe(0);
  });

  it("commit then undo restores once, even when undo is pressed twice", async () => {
    let saves = 0;
    let restores = 0;
    const item = createUndoableCommit({
      delayMs: 20,
      save: async () => {
        saves++;
        return true;
      },
      restore: async () => {
        restores++;
      },
    });
    expect(await item.commit()).toBe(true);
    const first = item.undo();
    const second = item.undo();
    expect(await first).toBe("restored");
    expect(await second).toBe("restored");
    expect(saves).toBe(1);
    expect(restores).toBe(1);
  });

  it("a save that resolves false gives not_saved and no restore", async () => {
    let restores = 0;
    const item = createUndoableCommit({
      delayMs: 20,
      save: async () => false,
      restore: async () => {
        restores++;
      },
    });
    await item.commit();
    expect(await item.undo()).toBe("not_saved");
    expect(restores).toBe(0);
  });

  it("a null restore gives cannot_restore", async () => {
    const item = createUndoableCommit({
      delayMs: 20,
      save: async () => true,
      restore: null,
    });
    await item.commit();
    expect(await item.undo()).toBe("cannot_restore");
  });

  it("undo during a slow save waits for it, then restores", async () => {
    const order: string[] = [];
    const item = createUndoableCommit({
      delayMs: 5,
      save: async () => {
        order.push("save-start");
        await wait(30);
        order.push("save-end");
        return true;
      },
      restore: async () => {
        order.push("restore");
      },
    });
    await wait(15); // the delayed save has started
    expect(await item.undo()).toBe("restored");
    expect(order).toEqual(["save-start", "save-end", "restore"]);
  });
});

describe("restoreAllowedAfterSave", () => {
  it("allows a restore only when the save is known to have withdrawn nothing", () => {
    expect(restoreAllowedAfterSave(0)).toBe(true);
    expect(restoreAllowedAfterSave(1)).toBe(false);
  });

  it("refuses when the server did not say how many requests were withdrawn", () => {
    expect(restoreAllowedAfterSave(undefined)).toBe(false);
  });
});
