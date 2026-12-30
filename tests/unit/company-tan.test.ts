import { describe, expect, test } from "bun:test";

import {
  isProfileTabDirty,
  PROFILE_TAB_FIELDS,
} from "../../src/features/settings/profile-tabs";
import { readTan, TAN_MESSAGE } from "../../src/lib/company.functions";

describe("item 73: company TAN", () => {
  test("is stored in capitals and may be left blank", () => {
    expect(readTan(" blra12345b ")).toBe("BLRA12345B");
    expect(readTan("")).toBeNull();
    expect(readTan(null)).toBeNull();
  });

  test("anything but 4 letters, 5 digits and 1 letter is refused", () => {
    for (const bad of ["BLR12345B", "BLRA1234B", "BLRA123456", "BLRA12345BB"])
      expect(() => readTan(bad)).toThrow(TAN_MESSAGE);
  });

  test("changing it enables saving the company profile", () => {
    expect(PROFILE_TAB_FIELDS.profile).toContain("tan");
    expect(
      isProfileTabDirty(
        "profile",
        { tan: null } as never,
        { tan: "BLRA12345B" } as never,
      ),
    ).toBe(true);
  });
});
