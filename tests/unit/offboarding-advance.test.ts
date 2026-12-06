/**
 * Earlier audit B9: nothing advanced an employee from `notice_period` to `clearance_pending` when
 * their last working day arrived, so the offboarding pipeline stalled until someone remembered.
 * `initiateOffboarding` already treats a last working day of today or earlier as clearance-ready;
 * the daily job applies the same rule to people whose date has since come round.
 */
import { describe, expect, it } from "bun:test";
import { InMemoryTestDatabase } from "../fixtures/test-db";
import { advanceNoticePeriodEmployees } from "@/lib/offboarding.server";

const TODAY = "2026-09-29";

function seed() {
  const db = new InMemoryTestDatabase();
  db.tables.employees = [
    {
      id: "past",
      name: "Left Last Week",
      active: true,
      offboarding_status: "notice_period",
      last_working_day: "2026-09-22",
    },
    {
      id: "today",
      name: "Leaves Today",
      active: true,
      offboarding_status: "notice_period",
      last_working_day: TODAY,
    },
    {
      id: "future",
      name: "Still Serving",
      active: true,
      offboarding_status: "notice_period",
      last_working_day: "2026-10-15",
    },
    {
      id: "cleared",
      name: "Already Clearing",
      active: true,
      offboarding_status: "clearance_pending",
      last_working_day: "2026-09-01",
    },
    {
      id: "settled",
      name: "Settled",
      active: false,
      offboarding_status: "settled_and_archived",
      last_working_day: "2026-08-01",
    },
    {
      id: "regular",
      name: "Regular",
      active: true,
      offboarding_status: "none",
      last_working_day: null,
    },
  ];
  db.tables.user_roles = [{ user_id: "u-hr", role: "hr_admin" }];
  return db;
}

/** The stub query chain the fakes return for employee updates. */
interface StubChain {
  eq: () => StubChain;
  select: () => Promise<{ data: unknown; error: { message: string } | null }>;
}

/** A query builder whose update can be replaced by the fake. */
interface UpdatableQuery {
  update(values: unknown): unknown;
}

const statusOf = (db: InMemoryTestDatabase, id: string) =>
  db.tables.employees.find((e) => e.id === id).offboarding_status;

describe("advanceNoticePeriodEmployees", () => {
  it("moves people whose last working day has arrived, and only them", async () => {
    const db = seed();
    const res = await advanceNoticePeriodEmployees(db.createClient(), TODAY);

    expect(res.advanced).toBe(2);
    expect(statusOf(db, "past")).toBe("clearance_pending");
    expect(statusOf(db, "today")).toBe("clearance_pending"); // same rule as initiateOffboarding
    expect(statusOf(db, "future")).toBe("notice_period");
    expect(statusOf(db, "cleared")).toBe("clearance_pending");
    expect(statusOf(db, "settled")).toBe("settled_and_archived");
    expect(statusOf(db, "regular")).toBe("none");
  });

  it("is idempotent: a second run the same day changes nothing", async () => {
    const db = seed();
    const client = db.createClient();
    await advanceNoticePeriodEmployees(client, TODAY);
    const again = await advanceNoticePeriodEmployees(client, TODAY);
    expect(again.advanced).toBe(0);
  });

  it("picks the person up the day their date arrives, not before", async () => {
    const db = seed();
    const client = db.createClient();
    expect(
      (await advanceNoticePeriodEmployees(client, "2026-10-14")).advanced,
    ).toBe(2);
    expect(statusOf(db, "future")).toBe("notice_period");
    expect(
      (await advanceNoticePeriodEmployees(client, "2026-10-15")).advanced,
    ).toBe(1);
    expect(statusOf(db, "future")).toBe("clearance_pending");
  });

  it("tells HR once per person moved, and not for people left alone", async () => {
    const db = seed();
    await advanceNoticePeriodEmployees(db.createClient(), TODAY);

    const notes = db.tables.notifications.filter((n) => n.user_id === "u-hr");
    expect(notes.length).toBe(2);
    expect(notes.map((n) => n.message).join(" ")).toContain("Left Last Week");
    expect(notes.map((n) => n.message).join(" ")).toContain("Leaves Today");
    expect(notes.map((n) => n.message).join(" ")).not.toContain(
      "Still Serving",
    );
    expect(notes.every((n) => n.related_entity_type === "employee")).toBe(true);
  });

  it("does not count or announce a person another process already moved", async () => {
    const db = seed();
    const client = db.createClient();
    // The conditional update finds nobody still in notice_period.
    const raced = {
      ...client,
      from(table: string) {
        const q = client.from(table) as UpdatableQuery;
        if (table === "employees") {
          const chain: StubChain = {
            eq: () => chain,
            select: async () => ({ data: [], error: null }),
          };
          const update = q.update.bind(q);
          q.update = (values: { offboarding_status?: unknown } | undefined) =>
            values?.offboarding_status === "clearance_pending"
              ? chain
              : update(values);
        }
        return q;
      },
    };
    const res = await advanceNoticePeriodEmployees(raced, TODAY);
    expect(res.advanced).toBe(0);
    expect(db.tables.notifications.length).toBe(0);
  });

  it("surfaces a database error rather than reporting success", async () => {
    const db = seed();
    const client = db.createClient();
    const broken = {
      ...client,
      from(table: string) {
        const q = client.from(table) as UpdatableQuery;
        if (table === "employees") {
          const chain: StubChain = {
            eq: () => chain,
            select: async () => ({
              data: null,
              error: { message: "disk full" },
            }),
          };
          const update = q.update.bind(q);
          q.update = (values: { offboarding_status?: unknown } | undefined) =>
            values?.offboarding_status === "clearance_pending"
              ? chain
              : update(values);
        }
        return q;
      },
    };
    // REM-035: raw database text is logged server-side and replaced with a fixed message.
    await expect(advanceNoticePeriodEmployees(broken, TODAY)).rejects.toThrow(
      "Could not load employee details.",
    );
  });
});

import { nextOffboardingStatus } from "@/lib/offboarding.server";

/**
 * Earlier audit B9 (second half): `initiateOffboarding` may be run again on someone already in the
 * pipeline (HR correcting a last working day). It chose the new status from the date alone, so a
 * person in `settlement_drafted` was pulled back to `clearance_pending`.
 */
describe("nextOffboardingStatus", () => {
  const today = "2026-09-29";

  it("starts people in notice period or clearance depending on their last working day", () => {
    expect(nextOffboardingStatus(null, "2026-10-31", today)).toBe(
      "notice_period",
    );
    expect(nextOffboardingStatus("none", "2026-10-31", today)).toBe(
      "notice_period",
    );
    expect(nextOffboardingStatus(null, today, today)).toBe("clearance_pending");
    expect(nextOffboardingStatus("none", "2026-09-01", today)).toBe(
      "clearance_pending",
    );
  });

  it("lets HR move the date either way while the person is still notice/clearance", () => {
    expect(nextOffboardingStatus("notice_period", "2026-09-01", today)).toBe(
      "clearance_pending",
    );
    expect(
      nextOffboardingStatus("clearance_pending", "2026-12-01", today),
    ).toBe("notice_period");
  });

  it("never pulls someone back out of a drafted settlement", () => {
    expect(
      nextOffboardingStatus("settlement_drafted", "2026-12-01", today),
    ).toBe("settlement_drafted");
    expect(
      nextOffboardingStatus("settlement_drafted", "2026-09-01", today),
    ).toBe("settlement_drafted");
  });

  it("leaves a settled and archived person as they are", () => {
    expect(
      nextOffboardingStatus("settled_and_archived", "2026-12-01", today),
    ).toBe("settled_and_archived");
  });
});
