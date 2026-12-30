import { describe, expect, it } from "bun:test";

import {
  getEmployeesSeedSpecs,
  getFnfSettlementsData,
} from "../../scripts/seed-company";

describe("seeded F&F settlements match employee offboarding records", () => {
  it("links every unsettled settlement to a non-active employee with matching exit dates", () => {
    const byId = new Map(getEmployeesSeedSpecs().map((e) => [e.id, e]));
    const unsettled = getFnfSettlementsData().filter(
      (s) => s.status !== "settled" && s.settled_at === null,
    );
    expect(unsettled.length).toBeGreaterThan(0);

    for (const s of unsettled) {
      const emp = byId.get(s.employee_id);
      expect(emp, `Missing employee ${s.employee_id}`).toBeDefined();
      expect(
        emp?.offboardingStatus && emp.offboardingStatus !== "active",
        `Settlement ${s.id} points at active employee ${emp?.name}`,
      ).toBe(true);
      expect(emp?.resignationDate).toBe(s.resignation_date);
      expect(emp?.lastWorkingDay).toBe(s.last_working_day);
    }
  });
});
