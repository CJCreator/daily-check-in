/**
 * The request queries read only the rows each screen needs: the decision queue, the months behind
 * coverage warnings and monthly counts, and one day for the hours dashboard. Each one is paged, so
 * a long list is never cut at PostgREST's row cap.
 */
import { afterEach, describe, expect, it } from "bun:test";
import { supabase } from "@/integrations/supabase/client";
import {
  requestQueueQuery,
  requestsInMonthsQuery,
  requestsOnDateQuery,
} from "@/lib/data";

type Call = { method: string; args: unknown[] };
type PostgrestLike = { from: (table: string) => unknown };

// The exported `supabase` is a get-only Proxy; patch its inner PostgREST client instead.
// Same setup as personal-leave-balances.test.ts: placeholders only while the client is created.
const ENV_KEYS = ["SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY"] as const;
const savedEnv = ENV_KEYS.map((k) => [k, process.env[k]] as const);
process.env["SUPABASE_URL"] ||= "http://127.0.0.1:9";
process.env["SUPABASE_PUBLISHABLE_KEY"] ||= "test-publishable-key";
let rest: PostgrestLike;
try {
  rest = (supabase as unknown as { rest: PostgrestLike }).rest;
} finally {
  for (const [k, v] of savedEnv) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}
const originalFrom = rest.from;
afterEach(() => {
  rest.from = originalFrom;
});

/** Records every call on the builder; awaiting it resolves to one empty page. */
let calls: Call[] = [];
let fromCount = 0;
function recordingFrom() {
  calls = [];
  fromCount = 0;
  rest.from = () => {
    fromCount += 1;
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "in", "or", "eq", "order", "range"]) {
      chain[m] = (...args: unknown[]) => {
        calls.push({ method: m, args });
        return chain;
      };
    }
    chain.then = (resolve: (v: unknown) => unknown) =>
      Promise.resolve({ data: [], error: null }).then(resolve);
    return chain;
  };
}

function callsTo(method: string): unknown[][] {
  return calls.filter((c) => c.method === method).map((c) => c.args);
}

describe("requestQueueQuery", () => {
  it("reads pending requests and approved ones with an open cancellation", async () => {
    recordingFrom();
    await (requestQueueQuery.queryFn as () => Promise<unknown>)();
    expect(callsTo("or")).toEqual([
      [
        "status.eq.pending,and(status.eq.approved,cancellation_requested_at.not.is.null)",
      ],
    ]);
    expect(callsTo("order")).toEqual([["id", { ascending: true }]]);
  });
});

describe("requestsInMonthsQuery", () => {
  it("makes no request and returns [] when there are no months", async () => {
    recordingFrom();
    const result = await (
      requestsInMonthsQuery([]).queryFn as () => Promise<unknown>
    )();
    expect(result).toEqual([]);
    expect(fromCount).toBe(0);
  });

  it("covers each month once, in order, with pending and approved rows only", async () => {
    recordingFrom();
    await (
      requestsInMonthsQuery(["2028-02", "2026-08", "2026-08"])
        .queryFn as () => Promise<unknown>
    )();
    expect(callsTo("in")).toEqual([["status", ["pending", "approved"]]]);
    expect(callsTo("or")).toEqual([
      [
        "and(date.gte.2026-08-01,date.lte.2026-08-31),and(date.gte.2028-02-01,date.lte.2028-02-29)",
      ],
    ]);
  });
});

describe("requestsOnDateQuery", () => {
  it("reads pending and approved requests on one day", async () => {
    recordingFrom();
    await (
      requestsOnDateQuery("2026-08-14").queryFn as () => Promise<unknown>
    )();
    expect(callsTo("in")).toEqual([["status", ["pending", "approved"]]]);
    expect(callsTo("eq")).toEqual([["date", "2026-08-14"]]);
  });
});
