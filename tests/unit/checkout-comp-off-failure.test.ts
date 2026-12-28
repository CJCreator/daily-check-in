import { expect, mock, test } from "bun:test";
import { checkOutWorkSessionCore } from "@/lib/worktime.functions";
import { InMemoryTestDatabase } from "../fixtures/test-db";

test("a failed comp-off credit does not report a saved check-out as failed", async () => {
  const db = new InMemoryTestDatabase();
  db.tables["work_sessions"] = [
    {
      id: "s1",
      employee_id: "e1",
      date: "2026-12-27",
      check_in_at: "2026-12-27T04:00:00.000Z",
      check_out_at: null,
      break_minutes: 0,
      worked_minutes: null,
    },
  ];
  db.tables["work_breaks"] = [];
  db.tables["work_shift_settings"] = [];
  const real = db.createClient() as unknown as {
    from: (name: string) => unknown;
  };
  // Only the comp-off check reads attendance, after the day is saved.
  const broken: unknown = new Proxy(
    {},
    {
      get: (_t, key) =>
        key === "then"
          ? (ok: (v: unknown) => unknown) =>
              ok({ data: null, error: { message: "boom" } })
          : () => broken,
    },
  );
  let failed = false;
  const client = {
    from: (name: string) => {
      if (name !== "attendance_entries") return real.from(name);
      failed = true;
      return broken;
    },
  };
  const log = console.error;
  const logged = mock(() => {});
  console.error = logged;
  try {
    const result = await checkOutWorkSessionCore(
      client,
      { id: "e1" },
      "2026-12-27",
      "2026-12-27T12:00:00.000Z",
    );
    expect(result.workedMinutes).toBe(480);
  } finally {
    console.error = log;
  }
  expect(failed).toBe(true);
  expect(logged).toHaveBeenCalled();
  expect(db.tables["work_sessions"]?.[0]?.check_out_at).toBe(
    "2026-12-27T12:00:00.000Z",
  );
});
