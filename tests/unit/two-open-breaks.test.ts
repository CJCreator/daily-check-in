import { expect, test } from "bun:test";
import {
  checkOutWorkSessionCore,
  endWorkBreakCore,
  startWorkBreakCore,
} from "@/lib/worktime.functions";
import { InMemoryTestDatabase } from "../fixtures/test-db";

const DAY = "2026-12-28";

/** Two tabs each started a break, so the day has two open breaks. */
function dayWithTwoOpenBreaks() {
  const db = new InMemoryTestDatabase();
  db.tables["work_sessions"] = [
    {
      id: "s1",
      employee_id: "e1",
      date: DAY,
      check_in_at: "2026-12-28T04:00:00.000Z",
      check_out_at: null,
      break_minutes: 0,
      worked_minutes: null,
    },
  ];
  db.tables["work_breaks"] = ["b1", "b2"].map((id, i) => ({
    id,
    session_id: "s1",
    employee_id: "e1",
    kind: "lunch",
    started_at: `2026-12-28T07:0${i}:00.000Z`,
    ended_at: null,
    minutes: null,
  }));
  db.tables["work_shift_settings"] = [];
  // Like the real API, .maybeSingle() must refuse two rows.
  return { db, client: db.createClient() };
}
const now = "2026-12-28T07:30:00.000Z";

test("check-out works with two open breaks and closes both", async () => {
  const { db, client } = dayWithTwoOpenBreaks();
  await checkOutWorkSessionCore(client, { id: "e1" }, DAY, now);
  expect(db.tables["work_sessions"]?.[0]?.check_out_at).toBe(now);
  expect(db.tables["work_breaks"]?.map((b) => b.ended_at)).toEqual([now, now]);
});

test("ending a break closes both open breaks", async () => {
  const { db, client } = dayWithTwoOpenBreaks();
  const result = await endWorkBreakCore(client, { id: "e1" }, DAY, now);
  expect(result.minutes).toBe(30);
  expect(db.tables["work_breaks"]?.map((b) => b.ended_at)).toEqual([now, now]);
});

test("a third break is refused with the usual message", async () => {
  const { client } = dayWithTwoOpenBreaks();
  await expect(
    startWorkBreakCore(client, { id: "e1" }, "lunch", null, DAY, now),
  ).rejects.toThrow("A break is already running.");
});
