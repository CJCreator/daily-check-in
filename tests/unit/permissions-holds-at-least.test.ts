import { describe, expect, test } from "bun:test";
import { holdsAtLeast } from "../../src/lib/permissions";

describe("holdsAtLeast", () => {
  test("HR holds request.approve company-wide, so it holds it at every reach", () => {
    expect(holdsAtLeast(["hr_admin"], "request.approve", "org")).toBe(true);
    expect(holdsAtLeast(["hr_admin"], "request.approve", "team")).toBe(true);
  });

  test("a manager holds request.approve at managed reach, but not company-wide", () => {
    expect(holdsAtLeast(["manager"], "request.approve", "managed")).toBe(true);
    expect(holdsAtLeast(["manager"], "request.approve", "org")).toBe(false);
  });

  test("a team lead holds request.approve at team reach only", () => {
    expect(holdsAtLeast(["team_lead"], "request.approve", "team")).toBe(true);
    expect(holdsAtLeast(["team_lead"], "request.approve", "managed")).toBe(
      false,
    );
  });

  test("an employee holds no approval reach", () => {
    expect(holdsAtLeast(["employee"], "request.approve", "team")).toBe(false);
  });

  test("the widest grant across several roles counts", () => {
    expect(
      holdsAtLeast(["team_lead", "manager"], "request.approve", "managed"),
    ).toBe(true);
  });
});

import { roleGrantsAtLeast } from "../../src/lib/permissions";

describe("roleGrantsAtLeast", () => {
  test("a manager's team-lead path is not satisfied by the manager's broader reach", () => {
    expect(
      roleGrantsAtLeast(["manager"], "team_lead", "request.approve", "team"),
    ).toBe(false);
    expect(
      roleGrantsAtLeast(["team_lead"], "team_lead", "request.approve", "team"),
    ).toBe(true);
  });

  test("the named role must be held, even if another role is wider", () => {
    expect(
      roleGrantsAtLeast(["hr_admin"], "manager", "request.approve", "managed"),
    ).toBe(false);
    expect(
      roleGrantsAtLeast(["manager"], "manager", "request.approve", "managed"),
    ).toBe(true);
  });
});
