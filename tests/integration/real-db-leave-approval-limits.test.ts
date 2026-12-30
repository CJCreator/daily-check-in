/** Issues 33 and 34: approvals and half days on a real Postgres. Every case rolls back. */
import { describe, expect, test } from "bun:test";
import { asRole, testDbUrl, type Fixture } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Ask = {
  date: string;
  slot?: string;
  kind?: "leave" | "regularization";
  code?: "CL" | "LWP" | "SL";
};
type World = {
  approve: (id: string) => Promise<void>;
  as: (role: "owner" | "authenticated") => Promise<void>;
  ids: string[];
  balance: (year: number) => Promise<{ carried: number; used: number } | null>;
  tx: any;
  f: Fixture;
};

/** The signed-in fixture user is HR; the colleague asks for leave. CL has a balance-checked rule. */
async function withRequests(
  asks: Ask[],
  seed: { year: number; carried?: number; accrued: number; used?: number }[],
  fn: (w: World) => Promise<void>,
  extra?: (tx: any) => Promise<void>,
) {
  const ids: string[] = [];
  await asRole(
    "authenticated",
    async (tx, f) => {
      const as = async (role: "owner" | "authenticated") => {
        await tx.unsafe(
          role === "owner" ? "RESET ROLE" : "SET LOCAL ROLE authenticated",
        );
      };
      await fn({
        tx,
        f,
        ids,
        as,
        approve: async (id) => {
          await tx`SELECT public.transition_request(${id}, 'force_approve', 'ok')`;
        },
        balance: async (year) => {
          await as("owner");
          const [r] = await tx`
            SELECT carried_forward_days c, used_days u FROM public.leave_balances
            WHERE employee_id = ${f.colleagueEmployeeId} AND code_id = ${f.attendanceCodeId} AND year = ${year}`;
          await as("authenticated");
          return r ? { carried: Number(r.c), used: Number(r.u) } : null;
        },
      });
    },
    {
      persona: "hr_admin",
      extraSeed: async (tx, f) => {
        await extra?.(tx);
        for (const b of seed) {
          await tx`
            INSERT INTO public.leave_balances (employee_id, code_id, year, carried_forward_days, accrued_days, used_days)
            VALUES (${f.colleagueEmployeeId}, ${f.attendanceCodeId}, ${b.year}, ${b.carried ?? 0}, ${b.accrued}, ${b.used ?? 0})`;
        }
        for (const a of asks) {
          const [{ id }] = await tx`
            INSERT INTO public.leave_requests (employee_id, code_id, date, slot, status, request_kind)
            VALUES (${f.colleagueEmployeeId},
                    (SELECT id FROM public.attendance_codes WHERE short_code = ${a.code ?? "CL"}),
                    ${a.date}, ${a.slot ?? "full_day"}, 'pending', ${a.kind ?? "leave"})
            RETURNING id`;
          ids.push(id);
        }
      },
    },
  );
}

describe.skipIf(skipWithoutDb(!!testDbUrl))("balance check on approval", () => {
  test("no balance row yet: last year's days are carried in, and the approval passes", async () => {
    await withRequests(
      [{ date: "2027-01-04" }],
      [{ year: 2026, accrued: 12, used: 10 }],
      async (w) => {
        await w.approve(w.ids[0]!);
        expect(await w.balance(2027)).toEqual({ carried: 2, used: 1 });
      },
    );
  });

  test("no balance row and nothing to carry: refused", async () => {
    await expect(
      withRequests([{ date: "2027-01-04" }], [], (w) => w.approve(w.ids[0]!)),
    ).rejects.toThrow("Insufficient leave balance");
  });

  test("31 December and 1 January each use their own year", async () => {
    await withRequests(
      [{ date: "2026-12-31" }, { date: "2027-01-01" }],
      [
        { year: 2026, accrued: 1 },
        { year: 2027, accrued: 1 },
      ],
      async (w) => {
        for (const id of w.ids) await w.approve(id);
        expect((await w.balance(2026))!.used).toBe(1);
        expect((await w.balance(2027))!.used).toBe(1);
      },
    );
  });

  test("a type with no leave rule, Loss of Pay and an attendance correction need no balance", async () => {
    await withRequests(
      [
        { date: "2027-01-04", code: "SL" },
        { date: "2027-01-05", code: "LWP" },
        { date: "2027-01-06", kind: "regularization" },
      ],
      [],
      async (w) => {
        for (const id of w.ids) await w.approve(id);
      },
    );
  });

  test("a negative balance refuses the next approval", async () => {
    await expect(
      withRequests(
        [{ date: "2027-01-04", slot: "first_half" }],
        [{ year: 2027, accrued: 1, used: 3 }],
        (w) => w.approve(w.ids[0]!),
      ),
    ).rejects.toThrow("Insufficient leave balance");
  });

  test("Loss of Pay is approved even when HR saved a leave rule for it", async () => {
    await withRequests(
      [{ date: "2027-01-05", code: "LWP" }],
      [],
      (w) => w.approve(w.ids[0]!),
      async (tx) => {
        // What the 'New leave rule' form saves for Leave Without Pay with 0 days a month.
        await tx`
          INSERT INTO public.leave_rules (code_id, monthly_allowance, max_carry_forward, requires_balance_check)
          SELECT id, 0, 0, true FROM public.attendance_codes WHERE short_code = 'LWP'`;
      },
    );
  });
});

describe.skipIf(skipWithoutDb(!!testDbUrl))("two half days", () => {
  test("two halves cost one day, and cancelling one gives back half and keeps the other", async () => {
    await withRequests(
      [
        { date: "2027-02-08", slot: "first_half" },
        { date: "2027-02-08", slot: "second_half" },
      ],
      [{ year: 2027, accrued: 1 }],
      async (w) => {
        for (const id of w.ids) await w.approve(id);
        expect((await w.balance(2027))!.used).toBe(1);

        await w.as("owner");
        await w.tx`UPDATE public.leave_requests SET cancellation_requested_at = now() WHERE id = ${w.ids[0]!}`;
        await w.as("authenticated");
        await w.tx`SELECT public.transition_request(${w.ids[0]!}, 'approve_cancellation', 'ok')`;

        expect((await w.balance(2027))!.used).toBe(0.5);
        await w.as("owner");
        const entries = await w.tx`
          SELECT slot, leave_request_id FROM public.attendance_entries
          WHERE employee_id = ${w.f.colleagueEmployeeId} AND date = '2027-02-08'`;
        expect(Array.from(entries)).toEqual([
          { slot: "second_half", leave_request_id: w.ids[1]! },
        ]);
      },
    );
  });

  for (const [first, second] of [
    ["first_half", "full_day"],
    ["full_day", "second_half"],
    ["first_half", "first_half"],
  ] as const) {
    test(`${first} then ${second} on one date is refused`, async () => {
      await expect(
        withRequests(
          [{ date: "2027-02-08", slot: first }],
          [{ year: 2027, accrued: 5 }],
          async (w) => {
            await w.as("owner");
            await w.tx`
              INSERT INTO public.leave_requests (employee_id, code_id, date, slot, status)
              VALUES (${w.f.colleagueEmployeeId}, ${w.f.attendanceCodeId}, '2027-02-08', ${second}, 'pending')`;
          },
        ),
      ).rejects.toThrow();
    });
  }
});
