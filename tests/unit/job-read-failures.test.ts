/**
 * A failed database read must stop a job or an approval step, never look like "no rows". Each
 * case below makes one read return { error } and checks the job rejects (or resolves, for the
 * after-save notifications) instead of reporting success or skipping work.
 */
import { describe, expect, it } from "bun:test";

import type { ChainStage } from "../../src/lib/approval";
import {
  loadStages,
  sweepApprovalTimeouts,
} from "../../src/lib/chain-flow.server";
import { runCronJob } from "../../src/lib/cron-job.server";
import {
  notify,
  notifyRunsReady,
  stageApproverUserIds,
} from "../../src/lib/notify.server";
import { sweepWorkSessions } from "../../src/lib/worktime.server";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;
type Failure = { message: string };
type Result = { data: unknown; error: Failure | null };

/** Wraps a fake client so every select on `table` resolves { data: null, error }. */
function failReads<T>(client: T, table: string): T {
  const broken: any = new Proxy(
    {},
    {
      get: (_t, key) =>
        key === "then"
          ? (ok: (v: unknown) => unknown) =>
              ok({ data: null, error: { message: "boom" } })
          : () => broken,
    },
  );
  const real = client as any;
  return new Proxy(real, {
    get(target, key) {
      if (key !== "from") return target[key];
      return (name: string) => {
        const query = target.from(name);
        if (name !== table) return query;
        return new Proxy(query, {
          get(q, k) {
            if (k === "select") return () => broken;
            const value = q[k];
            return typeof value === "function" ? value.bind(q) : value;
          },
        });
      };
    },
  }) as T;
}

/**
 * An in-memory stand-in for the Supabase client: equality, `in` and range filters, inserts,
 * updates and deletes. `failInsert` names tables whose inserts return an error.
 */
function fakeDb(
  seed: Record<string, Row[]>,
  options: {
    failInsert?: string[];
    /** Returns true for a row whose update should fail, leaving it unchanged. */
    failUpdate?: (table: string, row: Row) => boolean;
    rpc?: (args: Row) => Result | Promise<Result>;
  } = {},
) {
  const tables: Record<string, Row[]> = { ...seed };
  const rpcCalls: { name: string; args: Row }[] = [];
  const rowsOf = (name: string) => (tables[name] ??= []);

  function query(table: string) {
    const rows = rowsOf(table);
    const filters: ((r: Row) => boolean)[] = [];
    let mode: "select" | "insert" | "update" | "delete" = "select";
    let payload: Row[] = [];
    let patch: Row = {};
    let limitTo = Number.POSITIVE_INFINITY;
    let rangeFrom = 0;
    let rangeTo = Number.POSITIVE_INFINITY;

    const matched = () => rows.filter((r) => filters.every((keep) => keep(r)));

    async function run(): Promise<Result> {
      if (mode === "insert") {
        if (options.failInsert?.includes(table)) {
          return { data: null, error: { message: "insert failed" } };
        }
        rows.push(...payload);
        return { data: payload, error: null };
      }
      if (mode === "update") {
        const hit = matched();
        const failUpdate = options.failUpdate;
        if (failUpdate && hit.some((r) => failUpdate(table, r))) {
          return { data: null, error: { message: "update failed" } };
        }
        for (const r of hit) Object.assign(r, patch);
        return { data: hit, error: null };
      }
      if (mode === "delete") {
        for (const r of matched()) rows.splice(rows.indexOf(r), 1);
        return { data: null, error: null };
      }
      const hit = matched()
        .slice(rangeFrom, rangeTo + 1)
        .slice(0, limitTo);
      return { data: hit, error: null };
    }

    const q: any = {
      select: () => q,
      eq: (column: string, value: unknown) => {
        filters.push((r) => r[column] === value);
        return q;
      },
      in: (column: string, values: unknown[]) => {
        filters.push((r) => values.includes(r[column]));
        return q;
      },
      is: (column: string, value: unknown) => {
        filters.push((r) => r[column] === value);
        return q;
      },
      like: (column: string, pattern: string) => {
        const suffix = pattern.replace(/^%/, "");
        filters.push((r) => String(r[column] ?? "").endsWith(suffix));
        return q;
      },
      lt: (column: string, value: unknown) => {
        filters.push((r) => String(r[column]) < String(value));
        return q;
      },
      lte: (column: string, value: unknown) => {
        filters.push((r) => String(r[column]) <= String(value));
        return q;
      },
      gte: (column: string, value: unknown) => {
        filters.push((r) => String(r[column]) >= String(value));
        return q;
      },
      order: () => q,
      limit: (n: number) => {
        limitTo = n;
        return q;
      },
      range: (from: number, to: number) => {
        rangeFrom = from;
        rangeTo = to;
        return q;
      },
      maybeSingle: async () => {
        const result = await run();
        const rowsOut = result.data as Row[] | null;
        return {
          data: rowsOut ? (rowsOut[0] ?? null) : null,
          error: result.error,
        };
      },
      insert: (p: Row | Row[]) => {
        mode = "insert";
        payload = Array.isArray(p) ? p : [p];
        return q;
      },
      update: (p: Row) => {
        mode = "update";
        patch = p;
        return q;
      },
      delete: () => {
        mode = "delete";
        return q;
      },
      then: (
        resolve: (v: Result) => unknown,
        reject: (e: unknown) => unknown,
      ) => run().then(resolve, reject),
    };
    return q;
  }

  const client = {
    from: (table: string) => query(table),
    rpc: async (name: string, args: Row) => {
      rpcCalls.push({ name, args });
      return options.rpc
        ? options.rpc(args)
        : { data: { ...NOTHING_MOVED }, error: null };
    },
  };
  return { client, tables, rpcCalls };
}

/** What transition_request returns when a timeout moves nothing. */
const NOTHING_MOVED = {
  status: "pending",
  visible_status: "applied",
  stage_order_completed: null,
  next_stage_order: null,
  skipped_stage_orders: [],
  needs_review: false,
  owner_employee_id: "emp-req",
  approver_role_of_next_stage: null,
  notify_admin: false,
};

const LONG_AGO = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();

/**
 * Requester on team-1; a manager (emp-mgr, signed in) manages team-1; HR is the final step.
 * Stage 1 is a manager step with a 2-day timeout.
 */
const MANAGER_THEN_HR: ChainStage[] = [
  {
    id: "s1",
    stage_order: 1,
    approver_role: "manager",
    timeout_days: 2,
  } as ChainStage,
  {
    id: "s2",
    stage_order: 2,
    approver_role: "hr_admin",
    timeout_days: null,
  } as ChainStage,
];

function chainSeed(requests: Row[]): Record<string, Row[]> {
  return {
    employees: [
      {
        id: "emp-req",
        user_id: "user-req",
        team_id: "team-1",
        status: "active",
        active: true,
      },
      {
        id: "emp-mgr",
        user_id: "user-mgr",
        team_id: null,
        status: "active",
        active: true,
      },
    ],
    manager_teams: [{ team_id: "team-1", manager_employee_id: "emp-mgr" }],
    teams: [],
    user_roles: [],
    approval_chain_stages: MANAGER_THEN_HR.map((s) => ({
      ...s,
      chain_id: "chain-1",
    })),
    leave_requests: requests,
    leave_request_events: [],
    notifications: [],
    audit_logs: [],
  };
}

function request(id: string, stageEnteredAt: string): Row {
  return {
    id,
    employee_id: "emp-req",
    date: "2026-11-02",
    code_id: "code-1",
    chain_id: "chain-1",
    current_stage: 1,
    stage_entered_at: stageEnteredAt,
    request_kind: null,
    status: "pending",
  };
}

describe("a failed read stops the approval step instead of skipping it", () => {
  it("stageApproverUserIds rejects when manager_teams cannot be read", async () => {
    const { client } = fakeDb(chainSeed([]));
    await expect(
      stageApproverUserIds(
        failReads(client, "manager_teams"),
        MANAGER_THEN_HR[0]!,
        "emp-req",
      ),
    ).rejects.toThrow();
  });

  it("loadStages rejects when approval_chain_stages cannot be read", async () => {
    const { client } = fakeDb(chainSeed([]));
    await expect(
      loadStages(failReads(client, "approval_chain_stages"), "chain-1"),
    ).rejects.toThrow();
  });

  it("the approval sweep rejects when leave_requests cannot be read", async () => {
    const { client } = fakeDb(chainSeed([request("req-1", LONG_AGO)]));
    await expect(
      sweepApprovalTimeouts(failReads(client, "leave_requests")),
    ).rejects.toThrow();
  });

  it("a pending manager step with manager_teams unreadable is not skipped", async () => {
    const seed = chainSeed([request("req-1", new Date().toISOString())]);
    const { client, tables } = fakeDb(seed);
    await expect(
      sweepApprovalTimeouts(failReads(client, "manager_teams")),
    ).rejects.toThrow();
    const skipped = tables.leave_request_events!.filter(
      (e) => e.action === "skipped",
    );
    expect(skipped).toHaveLength(0);
  });

  it("two overdue requests, the first failing: rejects with 1 of 2 and the second is still processed", async () => {
    const { client, rpcCalls } = fakeDb(
      chainSeed([request("req-1", LONG_AGO), request("req-2", LONG_AGO)]),
      {
        rpc: (args) =>
          args._request_id === "req-1"
            ? { data: null, error: { message: "boom" } }
            : { data: { ...NOTHING_MOVED }, error: null },
      },
    );
    await expect(sweepApprovalTimeouts(client)).rejects.toThrow("1 of 2");
    expect(rpcCalls.map((c) => c.args._request_id)).toEqual(["req-1", "req-2"]);
  });
});

describe("after-save notifications never turn a finished change into an error", () => {
  it("notifyRunsReady resolves when payroll_runs cannot be read", async () => {
    const { client } = fakeDb(chainSeed([]));
    await expect(
      notifyRunsReady(failReads(client, "payroll_runs"), {
        employee_id: "emp-req",
        date: "2026-11-02",
      }),
    ).resolves.toBeUndefined();
  });
});

describe("notify() reports whether the rows were saved", () => {
  it("returns false when the notifications insert fails", async () => {
    const { client } = fakeDb(
      { notifications: [], audit_logs: [] },
      { failInsert: ["notifications"] },
    );
    const saved = await notify(client, [
      { userId: "user-1", type: "request_stage", message: "Moved on." },
    ]);
    expect(saved).toBe(false);
  });

  it("returns true when the rows are saved, and when there is nothing to save", async () => {
    const { client, tables } = fakeDb({ notifications: [], audit_logs: [] });
    expect(
      await notify(client, [
        { userId: "user-1", type: "request_stage", message: "Moved on." },
      ]),
    ).toBe(true);
    expect(tables.notifications).toHaveLength(1);
    expect(await notify(client, [])).toBe(true);
  });
});

describe("the work-session sweep reports what it could not do", () => {
  const NOW = new Date("2026-11-03T12:00:00Z");
  const sessionSeed = (): Record<string, Row[]> => ({
    work_shift_settings: [{ id: 1 }],
    employees: [
      {
        id: "emp-a",
        name: "Asha",
        user_id: "user-a",
        team_id: null,
        status: "active",
        active: true,
      },
      {
        id: "emp-b",
        name: "Ben",
        user_id: "user-b",
        team_id: null,
        status: "active",
        active: true,
      },
    ],
    work_sessions: [
      {
        id: "s-1",
        employee_id: "emp-a",
        date: "2026-11-01",
        check_in_at: "2026-11-01T03:30:00.000Z",
        check_out_at: null,
      },
      {
        id: "s-2",
        employee_id: "emp-b",
        date: "2026-11-02",
        check_in_at: "2026-11-02T03:30:00.000Z",
        check_out_at: null,
      },
    ],
    work_breaks: [],
    company_holidays: [],
    notifications: [],
    audit_logs: [],
  });

  it("rejects, and closes no session, when work_shift_settings cannot be read", async () => {
    const { client, tables } = fakeDb(sessionSeed());
    await expect(
      sweepWorkSessions(failReads(client, "work_shift_settings"), NOW),
    ).rejects.toThrow();
    expect(tables.work_sessions!.every((s) => s.check_out_at === null)).toBe(
      true,
    );
  });

  it("closes the other session, then rejects, when one session update fails", async () => {
    const { client, tables } = fakeDb(sessionSeed(), {
      failUpdate: (table, row) => table === "work_sessions" && row.id === "s-1",
    });
    await expect(sweepWorkSessions(client, NOW)).rejects.toThrow("1 of 2");
    const closed = tables.work_sessions!.find((s) => s.id === "s-2");
    expect(closed?.check_out_at).not.toBeNull();
    const failed = tables.work_sessions!.find((s) => s.id === "s-1");
    expect(failed?.check_out_at).toBeNull();
  });
});

describe("a scheduled job stops when its secret cannot be checked", () => {
  it("runCronJob answers 500, never runs the handler, and records one failure", async () => {
    const { client, tables } = fakeDb({
      cron_secrets: [{ name: "work_sessions", token: "secret-value" }],
      cron_job_runs: [],
    });
    let handlerCalls = 0;
    const job = {
      name: "work_sessions",
      handler: async () => {
        handlerCalls += 1;
        return { itemsProcessed: 0 };
      },
    };
    const response = await runCronJob(
      job,
      new Request("https://app.example/api/cron", {
        method: "POST",
        headers: { authorization: "Bearer secret-value" },
      }),
      {
        client: failReads(client, "cron_secrets"),
        authenticate: async () => new Response("no", { status: 401 }),
        now: () => new Date("2026-11-02T10:00:00Z"),
      },
    );

    expect(response.status).toBe(500);
    const body = (await response.json()) as { error: string };
    expect(body.error).toBe("Could not check the scheduler's secret");
    expect(handlerCalls).toBe(0);
    const runs = tables.cron_job_runs!;
    expect(runs).toHaveLength(1);
    expect(runs[0]!.status).toBe("failure");
  });
});
