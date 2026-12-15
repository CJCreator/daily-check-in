import { describe, expect, it, spyOn } from "bun:test";

import { InMemoryTestDatabase } from "../fixtures/test-db";
import {
  checkOutWorkSessionCore,
  startWorkBreakCore,
} from "@/lib/worktime.functions";
import {
  creditCompOffForSession,
  sweepWorkSessions,
} from "@/lib/worktime.server";

type TestClient = ReturnType<InMemoryTestDatabase["createClient"]>;

function seedBaseShift(client: TestClient) {
  return client.from("work_shift_settings").insert({
    id: 1,
    start_time: "09:00:00",
    end_time: "18:00:00",
    checkin_grace_minutes: 30,
    checkout_grace_minutes: 60,
    max_daily_hours: 10,
  });
}

describe("P09 worktime punch and sweep safety", () => {
  it("check-out twice concurrently keeps the first check_out_at and returns the existing closed session", async () => {
    const db = new InMemoryTestDatabase();
    const real = db.createClient();
    await seedBaseShift(real);

    const empId = "00000000-0000-0000-0000-000000000p01";
    const date = "2026-09-23";
    const checkInAt = "2026-09-23T03:30:00.000Z";
    const firstOut = "2026-09-23T12:30:00.000Z";
    const secondOut = "2026-09-23T13:30:00.000Z";

    await real.from("work_sessions").insert({
      id: "ws-race",
      employee_id: empId,
      date,
      check_in_at: checkInAt,
      check_out_at: null,
      auto_checked_out: false,
    });

    // Barrier after work_shift_settings read so both checkOutWorkSessionCore calls
    // pass findOpenSession while check_out_at is still null, then race on UPDATE.
    let settingsReads = 0;
    let releaseBarrier!: () => void;
    const bothReady = new Promise<void>((resolve) => {
      releaseBarrier = resolve;
    });

    const racingClient = new Proxy(real, {
      get(target, prop, receiver) {
        if (prop !== "from") return Reflect.get(target, prop, receiver);
        return (table: string) => {
          const query = target.from(table) as unknown as Record<
            string,
            unknown
          >;
          if (table === "work_shift_settings") {
            const origSelect = query.select as (
              ...args: unknown[]
            ) => Record<string, unknown>;
            query.select = (...args: unknown[]) => {
              const chain = origSelect.apply(query, args);
              const origMaybeSingle =
                chain.maybeSingle as () => Promise<unknown>;
              chain.maybeSingle = async () => {
                const res = await origMaybeSingle.apply(chain);
                settingsReads += 1;
                if (settingsReads === 2) releaseBarrier();
                await bothReady;
                return res;
              };
              return chain;
            };
          }
          return query;
        };
      },
    });

    const [res1, res2] = await Promise.all([
      checkOutWorkSessionCore(racingClient, { id: empId }, date, firstOut),
      checkOutWorkSessionCore(racingClient, { id: empId }, date, secondOut),
    ]);

    const { data: saved } = await real
      .from("work_sessions")
      .select("*")
      .eq("id", "ws-race")
      .single();

    expect(saved.check_out_at).toBe(firstOut);
    expect(saved.worked_minutes).toBe(540);
    expect(res1.ok).toBe(true);
    expect(res2.ok).toBe(true);
    expect(res1.workedMinutes).toBe(540);
    expect(res2.workedMinutes).toBe(540);
    expect(res2.session?.check_out_at).toBe(firstOut);
  });

  it("sweep does not overwrite a session closed before the auto-checkout update", async () => {
    const db = new InMemoryTestDatabase();
    const real = db.createClient();
    await seedBaseShift(real);

    const empId = "00000000-0000-0000-0000-000000000p02";
    const manualOut = "2026-09-22T12:45:00.000Z";
    await real.from("employees").insert({
      id: empId,
      user_id: "user-p02",
      name: "Manual Closer",
      active: true,
      status: "active",
      offboarding_status: "active",
    });
    await real.from("work_sessions").insert({
      id: "ws-sweep-race",
      employee_id: empId,
      date: "2026-09-22",
      check_in_at: "2026-09-22T03:30:00.000Z",
      check_out_at: null,
      auto_checked_out: false,
      is_missing_punch: false,
    });

    // Simulate the employee checking out just before the sweep issues its UPDATE.
    const racingClient = new Proxy(real, {
      get(target, prop, receiver) {
        if (prop !== "from") return Reflect.get(target, prop, receiver);
        return (table: string) => {
          const query = target.from(table) as unknown as Record<
            string,
            unknown
          >;
          if (table === "work_sessions") {
            const origUpdate = query.update as (values: unknown) => unknown;
            query.update = (values: unknown) => {
              const tableRows = db.tables.work_sessions;
              const idx = tableRows.findIndex((r) => r.id === "ws-sweep-race");
              if (idx >= 0 && tableRows[idx].check_out_at === null) {
                tableRows[idx] = {
                  ...tableRows[idx],
                  check_out_at: manualOut,
                  auto_checked_out: false,
                  is_missing_punch: false,
                  worked_minutes: 555,
                };
              }
              return origUpdate.call(query, values);
            };
          }
          return query;
        };
      },
    });

    const res = await sweepWorkSessions(
      racingClient,
      new Date("2026-09-23T20:00:00+05:30"),
    );

    expect(res.autoCheckouts).toBe(0);
    const { data: session } = await real
      .from("work_sessions")
      .select("*")
      .eq("id", "ws-sweep-race")
      .single();
    expect(session.check_out_at).toBe(manualOut);
    expect(session.auto_checked_out).toBe(false);
    expect(session.is_missing_punch).toBe(false);
    expect(session.worked_minutes).toBe(555);
    expect(
      db.tables.notifications.filter((n) => n.type === "unconfirmed_day")
        .length,
    ).toBe(0);
  });

  it("sweep does not count or send notifications when the auto-checkout write fails", async () => {
    const db = new InMemoryTestDatabase();
    const real = db.createClient();
    await seedBaseShift(real);

    const empId = "00000000-0000-0000-0000-000000000p03";
    await real.from("employees").insert({
      id: empId,
      user_id: "user-p03",
      name: "Write Error Employee",
      active: true,
      status: "active",
      offboarding_status: "active",
    });
    await real.from("work_sessions").insert({
      id: "ws-write-fail",
      employee_id: empId,
      date: "2026-09-22",
      check_in_at: "2026-09-22T03:30:00.000Z",
      check_out_at: null,
      auto_checked_out: false,
    });

    interface FailingUpdateChain {
      eq: () => FailingUpdateChain;
      is: () => FailingUpdateChain;
      select: () => Promise<{ data: null; error: { message: string } }>;
    }
    const failingUpdateClient = new Proxy(real, {
      get(target, prop, receiver) {
        if (prop !== "from") return Reflect.get(target, prop, receiver);
        return (table: string) => {
          const query = target.from(table) as unknown as Record<
            string,
            unknown
          >;
          if (table === "work_sessions") {
            query.update = () => {
              const chain: FailingUpdateChain = {
                eq: () => chain,
                is: () => chain,
                select: async () => ({
                  data: null,
                  error: { message: "connection timeout" },
                }),
              };
              return chain;
            };
          }
          return query;
        };
      },
    });

    const spy = spyOn(console, "error").mockImplementation(() => {});
    let res: Awaited<ReturnType<typeof sweepWorkSessions>>;
    try {
      res = await sweepWorkSessions(
        failingUpdateClient,
        new Date("2026-09-23T20:00:00+05:30"),
      );
    } finally {
      spy.mockRestore();
    }

    expect(res.autoCheckouts).toBe(0);
    expect(
      db.tables.notifications.filter((n) => n.type === "unconfirmed_day")
        .length,
    ).toBe(0);
  });

  it("comp-off evaluation with two attendance_entries (half-day leave + punch) chooses paid working code and does not throw", async () => {
    const db = new InMemoryTestDatabase();
    const client = db.createClient();
    await seedBaseShift(client);

    const empId = "00000000-0000-0000-0000-000000000p04";
    const date = "2026-09-27"; // Sunday

    await client.from("employees").insert({
      id: empId,
      user_id: "user-p04",
      name: "Half Day Worker",
      active: true,
      status: "active",
      offboarding_status: "active",
    });
    await client.from("attendance_codes").insert([
      {
        id: "code-cl",
        short_code: "CL",
        label: "Casual Leave",
        payroll_treatment: "paid_leave",
        day_weight: 1,
        archived: false,
      },
      {
        id: "code-p",
        short_code: "P",
        label: "Present",
        payroll_treatment: "paid_working",
        day_weight: 1,
        archived: false,
      },
    ]);
    await client.from("attendance_entries").insert([
      {
        id: "ae-cl",
        employee_id: empId,
        date,
        slot: "first_half",
        code_id: "code-cl",
        approval_state: "approved",
      },
      {
        id: "ae-p",
        employee_id: empId,
        date,
        slot: "second_half",
        code_id: "code-p",
        approval_state: "approved",
      },
    ]);
    await client.from("work_sessions").insert({
      id: "ws-half-day",
      employee_id: empId,
      date,
      check_in_at: "2026-09-27T08:30:00.000Z",
      check_out_at: null,
      auto_checked_out: false,
    });

    // Check-out invokes creditCompOffForSession; two rows must not throw.
    const out = await checkOutWorkSessionCore(
      client,
      { id: empId },
      date,
      "2026-09-27T13:00:00.000Z",
    );
    expect(out.ok).toBe(true);
    expect(out.workedMinutes).toBe(270);

    // Even when downstream comp-off queries fail, creditCompOffForSession logs and does not throw.
    const failingCompOffClient = new Proxy(client, {
      get(target, prop, receiver) {
        if (prop !== "from") return Reflect.get(target, prop, receiver);
        return (table: string) => {
          if (table === "company_holidays") {
            throw new Error("holiday lookup failed");
          }
          return target.from(table);
        };
      },
    });

    const spy = spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(
        creditCompOffForSession(failingCompOffClient, empId, date),
      ).resolves.toBeUndefined();
      expect(spy).toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it("startWorkBreakCore maps unique-violation (23505) on insert to 'A break is already running.'", async () => {
    const db = new InMemoryTestDatabase();
    const real = db.createClient();
    await seedBaseShift(real);

    const empId = "00000000-0000-0000-0000-000000000p05";
    const date = "2026-09-23";
    await real.from("work_sessions").insert({
      id: "ws-break-race",
      employee_id: empId,
      date,
      check_in_at: "2026-09-23T03:30:00.000Z",
      check_out_at: null,
      auto_checked_out: false,
    });

    const conflictClient = new Proxy(real, {
      get(target, prop, receiver) {
        if (prop !== "from") return Reflect.get(target, prop, receiver);
        return (table: string) => {
          const query = target.from(table) as unknown as Record<
            string,
            unknown
          >;
          if (table === "work_breaks") {
            query.insert = () => ({
              select: () => ({
                single: async () => ({
                  data: null,
                  error: { code: "23505", message: "duplicate key" },
                }),
              }),
            });
          }
          return query;
        };
      },
    });

    await expect(
      startWorkBreakCore(conflictClient, { id: empId }, "break", null, date),
    ).rejects.toThrow("A break is already running.");
  });
});
