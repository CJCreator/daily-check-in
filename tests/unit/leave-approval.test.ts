import test from "node:test";
import assert from "node:assert/strict";

import { InMemoryTestDatabase } from "../fixtures/test-db";
import { seedDatabase } from "../fixtures/seed";
import * as flowFns from "../../src/lib/chain-flow.server";
import {
  decide,
  decideBatch,
  override,
  withdraw,
} from "../../src/lib/leave-approval.server";

const actor = { employeeId: "emp-mgr-003", roles: ["manager" as const] };

test("Leave Approval: decisions reject an empty rejection reason before touching the database", async () => {
  const db = new InMemoryTestDatabase();
  await seedDatabase(db);

  await assert.rejects(
    () =>
      decide(
        db.createClient(),
        flowFns,
        { requestId: "missing", action: "reject", comment: "  " },
        actor,
      ),
    { message: /reason is required/i },
  );
});

test("Leave Approval: a batch reports each failed request without aborting the others", async () => {
  const db = new InMemoryTestDatabase();
  await seedDatabase(db);

  const result = await decideBatch(
    db.createClient(),
    flowFns,
    ["missing-a", "missing-b"],
    "approve",
    null,
    actor,
  );

  assert.equal(result.total, 2);
  assert.deepEqual(result.succeeded, []);
  assert.deepEqual(
    result.failed.map((failure) => failure.id),
    ["missing-a", "missing-b"],
  );
  assert.match(result.failed[0]!.reason, /not found/i);
});

test("Leave Approval: override rejects an unknown request through the same module", async () => {
  const db = new InMemoryTestDatabase();
  await seedDatabase(db);

  await assert.rejects(
    () =>
      override(
        db.createClient(),
        flowFns,
        { requestId: "missing", action: "approve", comment: null },
        actor,
      ),
    { message: /not found/i },
  );
});

test("Leave Approval: withdrawal is part of the same module and rejects an unknown request", async () => {
  const db = new InMemoryTestDatabase();
  await seedDatabase(db);

  await assert.rejects(
    () =>
      withdraw(
        db.createClient(),
        flowFns,
        { requestId: "missing" },
        { employeeId: actor.employeeId },
      ),
    { message: /not found/i },
  );
});
