/** Gender and work location decide Professional Tax, so changing either marks a draft stale. */
import { describe, expect, it } from "bun:test";

import { computeInputFingerprint } from "@/lib/payroll-run";

const hash = (employee: Record<string, unknown>) =>
  computeInputFingerprint([], [{ id: "e1", ...employee }], []);

describe("finalize notices a changed gender or work location", () => {
  it("changes with gender", async () => {
    expect(await hash({ gender: "female" })).not.toBe(
      await hash({ gender: "male" }),
    );
  });

  it("changes with work location", async () => {
    expect(await hash({ location_id: "pune" })).not.toBe(
      await hash({ location_id: "chennai" }),
    );
  });

  it("is unchanged for a person with neither set", async () => {
    expect(await hash({ gender: null, location_id: null })).toBe(
      await hash({}),
    );
  });
});
