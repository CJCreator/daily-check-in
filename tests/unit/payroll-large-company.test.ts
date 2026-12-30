/**
 * A company-wide run for hundreds of people must never put every id into one request: the live
 * server refuses a request that long. The fake here refuses any id list over 200.
 */
import { afterAll, describe, expect, it, mock } from "bun:test";

import {
  hrContext,
  markDays,
  payrollWorld,
  RUN,
} from "../fixtures/payroll-run-world";

let currentAdmin: any = null;
mock.module("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: new Proxy({}, { get: (_t, p) => (currentAdmin as any)[p] }),
}));

const realPdf = { ...(await import("@/lib/pdf.server")) };
mock.module("@/lib/pdf.server", () => ({
  ...realPdf,
  buildPdf: async () => new Uint8Array(),
}));
afterAll(() => {
  mock.module("@/lib/pdf.server", () => realPdf);
});

const payroll = await import("@/lib/payroll.server");
const { inChunks, IN_CHUNK_SIZE } = await import("@/lib/in-chunks");

const TOO_LONG = { code: "414", message: "URI too long" };

function refusingLongLists(client: any) {
  const wrap = (query: any, refused: { hit: boolean }): any =>
    new Proxy(query, {
      get: (t, p) => {
        if (p === "then" && refused.hit)
          return (ok: any) => ok({ data: null, count: null, error: TOO_LONG });
        const value = t[p];
        if (typeof value !== "function") return value;
        return (...args: any[]) => {
          const list =
            p === "in"
              ? args[1]
              : p === "not" && args[1] === "in"
                ? String(args[2]).split(",")
                : [];
          if (list.length > 200) refused.hit = true;
          const next = value.apply(t, args);
          if (p === "then") return next;
          return next && typeof next === "object" ? wrap(next, refused) : next;
        };
      },
    });
  return new Proxy(client, {
    get: (t, p) =>
      p === "from"
        ? (name: string) => wrap(t.from(name), { hit: false })
        : t[p],
  });
}

const PEOPLE = 450;

function bigCompany() {
  const db = payrollWorld({ from: "2026-04-01", to: "2026-04-30" });
  const first = db.tables.employees[0];
  for (let i = 2; i <= PEOPLE; i++) {
    db.tables.employees.push({
      ...first,
      id: `e${i}`,
      user_id: `usr-e${i}`,
      name: `Person ${String(i).padStart(3, "0")}`,
    });
  }
  // A day each: a run with nobody's attendance waits for HR to confirm each person.
  for (let i = 1; i <= PEOPLE; i++)
    markDays(db, "2026-04-01", "2026-04-01", "c-p", `e${i}`);
  currentAdmin = refusingLongLists(db.createClient());
  return db;
}

describe("a company of 450", () => {
  it("calculates, recalculates, finalizes and publishes", async () => {
    const db = bigCompany();
    const context = hrContext(db);
    const rpc = context.supabase.rpc;
    context.supabase.rpc = async (name: string, args: any) => {
      const run = db.tables.payroll_runs[0];
      if (name === "finalize_payroll_run") run.status = "finalized";
      else if (name === "publish_payroll_run") run.status = "published";
      else return rpc(name, args);
      return { data: null, error: null };
    };

    await payroll.calculatePayrollRunCore({ runId: RUN }, context);
    await payroll.calculatePayrollRunCore({ runId: RUN }, context);
    expect(db.tables.payslips).toHaveLength(PEOPLE);

    await payroll.finalizePayrollRunCore({ runId: RUN }, context);
    db.tables.payroll_runs[0].prepared_by_user_id = "usr-other";
    const published = await payroll.publishPayrollRunCore(
      { runId: RUN },
      context,
    );
    expect(published.count).toBe(PEOPLE);
    expect(db.tables.payslips.every((p) => p.pdf_url)).toBe(true);
  }, 60_000);
});

describe("inChunks", () => {
  const ids = Array.from({ length: 450 }, (_, i) => `id-${i}`);

  it("asks in groups and returns rows in the order of the ids", async () => {
    const sizes: number[] = [];
    const { data, error } = await inChunks([...ids, "id-0"], async (chunk) => {
      sizes.push(chunk.length);
      return { data: chunk, error: null };
    });
    expect(error).toBeNull();
    expect(sizes).toEqual([IN_CHUNK_SIZE, IN_CHUNK_SIZE, 50]);
    expect(data).toEqual(ids);
  });

  it("fails the whole read when any group fails", async () => {
    let calls = 0;
    const { data, error } = await inChunks(ids, async (chunk) =>
      ++calls === 2
        ? { data: null, error: TOO_LONG }
        : { data: chunk, error: null },
    );
    expect(data).toBeNull();
    expect(error).toBe(TOO_LONG);
    expect(calls).toBe(2);
  });
});
