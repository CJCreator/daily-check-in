import { describe, expect, it } from "bun:test";
import { QueryClient } from "@tanstack/react-query";

import {
  codesQuery,
  monthEntriesQuery,
  myRequestsQuery,
  ownCompOffCreditsQuery,
  ownLeaveBalancesQuery,
} from "@/lib/attendance.queries";
import { currentMonthKey } from "@/lib/month";
import {
  type HomeBootstrapClient,
  loadHomeBootstrap,
} from "@/lib/home-bootstrap";
import {
  myWorkSessionsQuery,
  shiftSettingsQuery,
  workBreaksQuery,
} from "@/lib/worktime";

const EMPLOYEE = "emp-me";
const TODAY = "2030-03-05";
const YESTERDAY = "2030-03-04";
const MONTH = currentMonthKey();

function payload(overrides: Record<string, unknown> = {}) {
  return {
    employee_id: EMPLOYEE,
    entries: [
      {
        id: "e1",
        employee_id: EMPLOYEE,
        date: TODAY,
        code_id: "code-p",
        slot: "full_day",
        note: null,
        approval_state: "approved",
        leave_request_id: null,
        created_by: null,
      },
    ],
    requests: [
      {
        id: "r1",
        employee_id: EMPLOYEE,
        code_id: "code-cl",
        date: "2030-03-01",
        note: null,
        chain_id: null,
        current_stage: 1,
        status: "pending",
        visible_status: "pending",
        stage_entered_at: null,
        created_at: "2030-02-20T00:00:00Z",
        request_kind: "leave",
        cancellation_requested_at: null,
        cancellation_requested_by: null,
        leave_request_events: [
          {
            id: "v2",
            request_id: "r1",
            stage_order: 1,
            action: "submitted",
            actor_employee_id: EMPLOYEE,
            actor_role: null,
            comment: null,
            created_at: "2030-02-21T00:00:00Z",
          },
          {
            id: "v1",
            request_id: "r1",
            stage_order: 1,
            action: "created",
            actor_employee_id: EMPLOYEE,
            actor_role: null,
            comment: null,
            created_at: "2030-02-20T00:00:00Z",
          },
        ],
      },
    ],
    balances: [
      {
        id: "b1",
        employee_id: EMPLOYEE,
        code_id: "code-cl",
        year: 2030,
        carried_forward_days: 0,
        accrued_days: 12,
        used_days: 1,
        updated_at: "2030-01-01T00:00:00Z",
      },
    ],
    comp_off: [],
    sessions: [
      {
        id: "s-today",
        employee_id: EMPLOYEE,
        date: TODAY,
        check_in_at: "2030-03-05T04:00:00Z",
        check_out_at: null,
        auto_checked_out: false,
        worked_minutes: null,
        break_minutes: null,
        note: null,
      },
      {
        id: "s-yest",
        employee_id: EMPLOYEE,
        date: YESTERDAY,
        check_in_at: "2030-03-04T04:00:00Z",
        check_out_at: "2030-03-04T12:00:00Z",
        auto_checked_out: true,
        worked_minutes: 480,
        break_minutes: 0,
        note: null,
      },
    ],
    breaks: [
      {
        id: "k1",
        session_id: "s-today",
        employee_id: EMPLOYEE,
        kind: "lunch",
        started_at: "2030-03-05T07:00:00Z",
        ended_at: null,
        minutes: null,
        note: null,
      },
    ],
    shift_settings: null,
    codes: [{ id: "code-p", short_code: "P", sort_order: 1 }],
    ...overrides,
  };
}

function fakeClient(result: {
  data: unknown;
  error: { code?: string; message?: string } | null;
}) {
  const calls: { fn: string; args: unknown }[] = [];
  const client: HomeBootstrapClient = {
    rpc: async (fn, args) => {
      calls.push({ fn, args });
      return result;
    },
  };
  return { calls, client };
}

function keysFor() {
  return {
    codes: codesQuery.queryKey,
    entries: monthEntriesQuery(MONTH, EMPLOYEE).queryKey,
    requests: myRequestsQuery(EMPLOYEE).queryKey,
    balances: ownLeaveBalancesQuery(EMPLOYEE).queryKey,
    compOff: ownCompOffCreditsQuery(EMPLOYEE).queryKey,
    today: myWorkSessionsQuery(TODAY, EMPLOYEE).queryKey,
    yesterday: myWorkSessionsQuery(YESTERDAY, EMPLOYEE).queryKey,
    shift: shiftSettingsQuery.queryKey,
    breaks: workBreaksQuery(TODAY, ["s-today"]).queryKey,
  };
}

describe("loadHomeBootstrap", () => {
  it("seeds every key the individual reads use, and those reads then send nothing", async () => {
    const queryClient = new QueryClient();
    const { client, calls } = fakeClient({ data: payload(), error: null });

    const seeded = await loadHomeBootstrap(
      client,
      queryClient,
      EMPLOYEE,
      TODAY,
    );

    expect(seeded).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.fn).toBe("home_bootstrap");
    expect(calls[0]?.args).toEqual({
      _today: TODAY,
      _month_start: expect.any(String),
      _month_end: expect.any(String),
    });

    const keys = keysFor();
    for (const key of Object.values(keys)) {
      expect(queryClient.getQueryData(key)).not.toBeUndefined();
    }
    expect(queryClient.getQueryData(keys.entries)).toEqual(payload().entries);
    expect(queryClient.getQueryData(keys.today)).toEqual([
      payload().sessions[0],
    ]);
    expect(queryClient.getQueryData(keys.yesterday)).toEqual([
      payload().sessions[1],
    ]);
    expect(queryClient.getQueryData(keys.breaks)).toEqual(payload().breaks);
    expect(queryClient.getQueryData(keys.shift)).toMatchObject({
      start_time: "09:30:00",
      max_daily_hours: 10,
    });

    // Individual reads: their query function must never run once the cache is seeded.
    const reads = [
      codesQuery,
      monthEntriesQuery(MONTH, EMPLOYEE),
      myRequestsQuery(EMPLOYEE),
      ownLeaveBalancesQuery(EMPLOYEE),
      ownCompOffCreditsQuery(EMPLOYEE),
      myWorkSessionsQuery(TODAY, EMPLOYEE),
      myWorkSessionsQuery(YESTERDAY, EMPLOYEE),
      shiftSettingsQuery,
      workBreaksQuery(TODAY, ["s-today"]),
    ];
    const fetched: string[] = [];
    for (const read of reads) {
      await queryClient.ensureQueryData({
        queryKey: read.queryKey,
        queryFn: () => {
          fetched.push(JSON.stringify(read.queryKey));
          return [];
        },
      });
    }
    expect(fetched).toEqual([]);
  });

  it("maps requests through the same mapping as the individual request read", async () => {
    const queryClient = new QueryClient();
    const { client } = fakeClient({ data: payload(), error: null });
    await loadHomeBootstrap(client, queryClient, EMPLOYEE, TODAY);
    const seeded = queryClient.getQueryData<{ events: { id: string }[] }[]>(
      myRequestsQuery(EMPLOYEE).queryKey,
    );
    // Events are sorted by created_at, as the individual read does.
    expect(seeded?.[0]?.events.map((e) => e.id)).toEqual(["v1", "v2"]);
  });

  it("seeds the default shift when no settings row exists", async () => {
    const queryClient = new QueryClient();
    const { client } = fakeClient({
      data: payload({ shift_settings: null }),
      error: null,
    });
    await loadHomeBootstrap(client, queryClient, EMPLOYEE, TODAY);
    expect(queryClient.getQueryData(shiftSettingsQuery.queryKey)).toMatchObject(
      {
        start_time: "09:30:00",
        end_time: "18:30:00",
        max_daily_hours: 10,
      },
    );
  });

  it("seeds nothing and returns false when the function is not deployed yet (PGRST202)", async () => {
    const queryClient = new QueryClient();
    const { client } = fakeClient({
      data: null,
      error: { code: "PGRST202", message: "Could not find the function" },
    });
    expect(await loadHomeBootstrap(client, queryClient, EMPLOYEE, TODAY)).toBe(
      false,
    );
    for (const key of Object.values(keysFor())) {
      expect(queryClient.getQueryData(key)).toBeUndefined();
    }
  });

  it("returns false for 42883 (function missing) as well", async () => {
    const queryClient = new QueryClient();
    const { client } = fakeClient({
      data: null,
      error: { code: "42883", message: "function does not exist" },
    });
    expect(await loadHomeBootstrap(client, queryClient, EMPLOYEE, TODAY)).toBe(
      false,
    );
    expect(queryClient.getQueryData(keysFor().entries)).toBeUndefined();
  });

  it("throws the shared database error for any other failure", async () => {
    const queryClient = new QueryClient();
    const error = {
      code: "42501",
      message: "permission denied for function home_bootstrap",
    };
    const { client } = fakeClient({ data: null, error });
    await expect(
      loadHomeBootstrap(client, queryClient, EMPLOYEE, TODAY),
    ).rejects.toThrow("You are not allowed to do this.");
    expect(queryClient.getQueryData(keysFor().entries)).toBeUndefined();
  });

  it("keeps data a check-in already wrote to a key", async () => {
    const queryClient = new QueryClient();
    const keys = keysFor();
    const newer = [
      {
        id: "e-new",
        employee_id: EMPLOYEE,
        date: TODAY,
        code_id: "code-wfh",
        note: null,
        approval_state: "applied" as const,
        leave_request_id: null,
      },
    ];
    queryClient.setQueryData(keys.entries, newer);

    const { client } = fakeClient({ data: payload(), error: null });
    await loadHomeBootstrap(client, queryClient, EMPLOYEE, TODAY);

    expect(queryClient.getQueryData(keys.entries)).toBe(newer);
    expect(queryClient.getQueryData(keys.requests)).toBeDefined();
  });

  it("seeds nothing when a write invalidated it while it was in flight", async () => {
    const queryClient = new QueryClient();
    const { client } = fakeClient({ data: payload(), error: null });
    const result = await queryClient.fetchQuery({
      queryKey: ["home-bootstrap", EMPLOYEE, TODAY],
      queryFn: async () => {
        // The leave sheet saves and invalidates before this read answers.
        await queryClient.invalidateQueries(
          { queryKey: ["home-bootstrap"] },
          { cancelRefetch: false },
        );
        return loadHomeBootstrap(client, queryClient, EMPLOYEE, TODAY);
      },
    });
    expect(result).toBe(false);
    for (const key of Object.values(keysFor())) {
      expect(queryClient.getQueryData(key)).toBeUndefined();
    }
  });

  it("seeds nothing when the answer is for a different employee", async () => {
    const queryClient = new QueryClient();
    const { client } = fakeClient({
      data: payload({ employee_id: "someone-else" }),
      error: null,
    });
    expect(await loadHomeBootstrap(client, queryClient, EMPLOYEE, TODAY)).toBe(
      false,
    );
    for (const key of Object.values(keysFor())) {
      expect(queryClient.getQueryData(key)).toBeUndefined();
    }
  });
});
