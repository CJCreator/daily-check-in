/**
 * The scheduled approval job reminds the approver of a leave cancellation nobody has decided, at most
 * once every FINAL_STAGE_ESCALATION_DAYS days. Payroll waits on it.
 */
import { describe, expect, it } from "bun:test";

import { remindWaitingCancellations } from "@/lib/chain-flow.server";
import { InMemoryTestDatabase } from "../fixtures/test-db";

function world(cancellationRequestedAt: string | null) {
  const db = new InMemoryTestDatabase();
  db.tables.user_roles.push({ user_id: "usr-hr", role: "hr_admin" });
  db.tables.employees.push({ id: "e1", user_id: "usr-e1", name: "Asha" });
  db.tables.leave_requests.push({
    id: "l-1",
    employee_id: "e1",
    date: "2026-01-12",
    status: "approved",
    chain_id: null,
    cancellation_requested_at: cancellationRequestedAt,
  });
  return db;
}

const sweep = (db: InMemoryTestDatabase) =>
  remindWaitingCancellations(db.createClient());

describe("reminders for a waiting leave cancellation", () => {
  it("reminds the approver, and not again until the wait has passed", async () => {
    const db = world("2026-02-01T00:00:00Z");

    await sweep(db);
    expect(db.tables.notifications).toMatchObject([
      {
        user_id: "usr-hr",
        type: "cancellation_requested",
        related_entity_id: "l-1",
      },
    ]);

    db.tables.notifications[0]!.created_at = new Date().toISOString();
    await sweep(db);
    expect(db.tables.notifications).toHaveLength(1);

    db.tables.notifications[0]!.created_at = "2026-02-01T00:00:00Z";
    await sweep(db);
    expect(db.tables.notifications).toHaveLength(2);
  });

  it("says nothing when no cancellation is waiting", async () => {
    const db = world(null);
    await sweep(db);
    expect(db.tables.notifications).toEqual([]);
  });
});
