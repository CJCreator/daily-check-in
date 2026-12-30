/**
 * Phase 7 step 2: opening leave balances import against a real Postgres (TEST_DATABASE_URL).
 *
 * The import goes through `adjustLeaveBalance`, the one audited adjustment path. These tests run
 * the real function (and the real commit and preview code) on a small supabase-style adapter over
 * one transaction, so the real `lock_leave_balance` and the real `audit_logs` table are used.
 * Every case runs in a transaction that is rolled back, so no audit row is ever deleted.
 */
import { describe, expect, test } from "bun:test";
import type postgres from "postgres";
import { testDbUrl } from "../fixtures/real-db";
import { adjustLeaveBalance } from "@/lib/leave-balance.server";
import {
  commitBalancesChunk,
  previewBalancesImport,
  type ImportDeps,
} from "@/lib/balances-import.server";
import {
  type BalanceRef,
  type CodeRef,
  type CommitInputRow,
  type EmployeeRef,
  type RawImportRow,
  type ValidationContext,
} from "@/lib/balances-import";
import { skipWithoutDb } from "./skip-guard";

const YEAR = new Date().getFullYear();
const suffix = () => Math.random().toString(36).slice(2, 10).toUpperCase();
const ACTOR = "00000000-0000-0000-0000-0000000000a1";

class Rollback extends Error {}

type Filter = [string, unknown];

/** A balance row as Postgres returns it: numeric columns may come back as strings. */
type RawBalance = Omit<
  BalanceRef,
  "carried_forward_days" | "accrued_days" | "used_days"
> & {
  carried_forward_days: string | number;
  accrued_days: string | number;
  used_days: string | number;
};

/** The service-role client shape the code under test takes. */
type AdminLike = Parameters<typeof adjustLeaveBalance>[0];

type AdapterBuilder = {
  select: (c?: string) => AdapterBuilder;
  update: (v: Record<string, unknown>) => AdapterBuilder;
  insert: (v: Record<string, unknown>) => AdapterBuilder;
  eq: (col: string, val: unknown) => AdapterBuilder;
  is: (col: string, val: null) => AdapterBuilder;
  in: (col: string, vals: unknown[]) => AdapterBuilder;
  upsert: (
    v: Record<string, unknown>[],
    o: { onConflict: string },
  ) => AdapterBuilder;
  maybeSingle: () => AdapterBuilder;
  then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) => void;
};

// Statements are sent with values inlined (simple protocol): parameterised unsafe() calls stalled
// under bun inside this single-connection transaction.
let counter = 0;

/** A SQL literal. Values here are test fixtures, never user input. */
function lit(v: unknown): string {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (typeof v === "object") return `${lit(JSON.stringify(v))}::jsonb`;
  return `'${String(v).replace(/'/g, "''")}'`;
}

/** The few supabase-js calls adjustLeaveBalance and recordAuditLog use, run as SQL on one tx. */
function adapter(
  tx: postgres.TransactionSql,
  opts: { refuseAudit?: boolean } = {},
) {
  function from(table: string) {
    let op: "select" | "update" | "insert" = "select";
    let cols = "*";
    let values: Record<string, unknown> = {};
    const filters: Filter[] = [];
    let single = false;
    let returning = false;
    const nulls: string[] = [];
    const lists: [string, unknown[]][] = [];
    let many: Record<string, unknown>[] = [];
    let conflict = "";
    const builder: AdapterBuilder = {
      select(c = "*") {
        cols = c;
        if (op !== "select") returning = true;
        return builder;
      },
      update(v: Record<string, unknown>) {
        op = "update";
        values = v;
        return builder;
      },
      insert(v: Record<string, unknown>) {
        op = "insert";
        values = v;
        return builder;
      },
      eq(col: string, val: unknown) {
        filters.push([col, val]);
        return builder;
      },
      is(col: string) {
        nulls.push(col);
        return builder;
      },
      in(col: string, vals: unknown[]) {
        lists.push([col, vals]);
        return builder;
      },
      upsert(v: Record<string, unknown>[], o: { onConflict: string }) {
        op = "insert";
        many = v;
        conflict = ` ON CONFLICT (${o.onConflict}) DO NOTHING`;
        return builder;
      },
      maybeSingle() {
        single = true;
        return builder;
      },
      then(resolve: (v: unknown) => void, reject: (e: unknown) => void) {
        run().then(resolve, reject);
      },
    };
    async function run() {
      if (table === "audit_logs" && op === "insert" && opts.refuseAudit) {
        return { data: null, error: { message: "refused" } };
      }
      const p = lit;
      const clauses = [
        ...filters.map(([c, v]) => `${c} = ${p(v)}`),
        ...nulls.map((c) => `${c} IS NULL`),
        ...lists.map(([c, v]) =>
          v.length ? `${c} IN (${v.map(p).join(", ")})` : "false",
        ),
      ];
      const where = clauses.length ? ` WHERE ${clauses.join(" AND ")}` : "";
      let sql: string;
      if (op === "select") {
        sql = `SELECT ${cols} FROM public.${table}${where}`;
      } else if (op === "update") {
        const sets = Object.entries(values).map(([c, v]) => `${c} = ${p(v)}`);
        sql = `UPDATE public.${table} SET ${sets.join(", ")}${where}${returning ? ` RETURNING ${cols}` : ""}`;
      } else {
        const list = many.length ? many : [values];
        const keys = Object.keys(list[0]!);
        const tuples = list.map(
          (r) => `(${keys.map((k) => p(r[k])).join(", ")})`,
        );
        sql = `INSERT INTO public.${table} (${keys.join(", ")}) VALUES ${tuples.join(", ")}${conflict}${returning ? ` RETURNING ${cols}` : ""}`;
      }
      try {
        const rows = await tx.unsafe(`/* ${++counter} */ ${sql}`);
        const out = Array.from(rows);
        return { data: single ? (out[0] ?? null) : out, error: null };
      } catch (err) {
        return { data: null, error: { message: (err as Error).message } };
      }
    }
    return builder;
  }
  async function rpc(fn: string, args: Record<string, unknown>) {
    const keys = Object.keys(args);
    try {
      const rows = await tx.unsafe(
        `SELECT * FROM public.${fn}(${keys.map((k) => lit(args[k])).join(", ")})`,
      );
      return { data: rows[0] ?? null, error: null };
    } catch (err) {
      return { data: null, error: { message: (err as Error).message } };
    }
  }
  // The fake covers only the calls the code under test makes; it is not a full client.
  return { from, rpc } as unknown as AdminLike;
}

type Seeded = {
  employeeId: string;
  codeId: string;
  shortCode: string;
  email: string;
};

async function inTx(
  opts: { seedAccrued?: number },
  fn: (tx: postgres.TransactionSql, db: AdminLike, s: Seeded) => Promise<void>,
) {
  const { default: postgres } = await import("postgres");
  const sql = postgres(testDbUrl!, {
    max: 1,
    fetch_types: false,
    onnotice: () => {},
  });
  try {
    await sql
      .begin(async (tx) => {
        await tx`SET LOCAL session_replication_role = replica`;
        const email = `imp-${suffix()}@example.test`;
        const [{ id: employeeId }] = await tx`
          INSERT INTO public.employees (name, email, active, employee_code)
          VALUES ('Import Fixture', ${email}, true, ${`IMP-${suffix()}`})
          RETURNING id`;
        const shortCode = `T${suffix().slice(0, 5)}`;
        const [{ id: codeId }] = await tx`
          INSERT INTO public.attendance_codes (short_code, label)
          VALUES (${shortCode}, 'Fixture leave') RETURNING id`;
        if (opts.seedAccrued !== undefined) {
          await tx`INSERT INTO public.leave_balances (employee_id, code_id, year, accrued_days)
                   VALUES (${employeeId}, ${codeId}, ${YEAR}, ${opts.seedAccrued})`;
        }
        await tx`SET LOCAL session_replication_role = origin`;
        await tx.unsafe("SET LOCAL ROLE service_role");
        await fn(tx, adapter(tx), { employeeId, codeId, shortCode, email });
        throw new Rollback();
      })
      .catch((err: unknown) => {
        if (!(err instanceof Rollback)) throw err;
      });
  } finally {
    await sql.end();
  }
}

const auditRows = async (tx: postgres.TransactionSql, entityId: string) =>
  tx`SELECT action, metadata, entity_id FROM public.audit_logs
     WHERE entity_type = 'leave_balance' AND entity_id = ${entityId}
     ORDER BY created_at, id`;

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: adjustLeaveBalance (audited path)",
  () => {
    test("creates a missing balance row and writes a critical-style audit row with before and after", async () => {
      await inTx({}, async (tx, db, s) => {
        const out = await adjustLeaveBalance(db, {
          employeeId: s.employeeId,
          codeId: s.codeId,
          year: YEAR,
          actorUserId: ACTOR,
          reason: "Opening balance, migration to CheckInDaily",
          accruedDays: 12.5,
          metadata: {
            source: "opening_balance_import",
            import_batch_id: "b-1",
          },
        });
        expect(out.created).toBe(true);
        const [bal] = await tx`
        SELECT accrued_days, used_days FROM public.leave_balances WHERE id = ${out.balanceId}`;
        expect(Number(bal.accrued_days)).toBe(12.5);
        const audit = await auditRows(tx, out.balanceId);
        expect(audit).toHaveLength(1);
        expect(audit[0].action).toBe("leave_balance_adjusted");
        expect(audit[0].metadata).toMatchObject({
          reason: "Opening balance, migration to CheckInDaily",
          source: "opening_balance_import",
          import_batch_id: "b-1",
          before: { accrued_days: 0 },
          after: { accrued_days: 12.5 },
        });
      });
    });

    test("refreshes what next year already carried", async () => {
      await inTx({ seedAccrued: 2 }, async (tx, db, s) => {
        await tx`RESET ROLE`;
        await tx`
          INSERT INTO public.leave_rules (code_id, max_carry_forward)
          VALUES (${s.codeId}, 30)`;
        await tx`
          INSERT INTO public.leave_balances (employee_id, code_id, year, carried_forward_days)
          VALUES (${s.employeeId}, ${s.codeId}, ${YEAR + 1}, 2)`;
        await tx.unsafe("SET LOCAL ROLE service_role");
        await adjustLeaveBalance(db, {
          employeeId: s.employeeId,
          codeId: s.codeId,
          year: YEAR,
          actorUserId: ACTOR,
          reason: "Correction",
          accruedDays: 7,
        });
        const [next] = await tx`
          SELECT carried_forward_days c FROM public.leave_balances
          WHERE employee_id = ${s.employeeId} AND year = ${YEAR + 1}`;
        expect(Number(next.c)).toBe(7);
      });
    });

    test("requires a reason and leaves the balance alone without one", async () => {
      await inTx({}, async (tx, db, s) => {
        await expect(
          adjustLeaveBalance(db, {
            employeeId: s.employeeId,
            codeId: s.codeId,
            year: YEAR,
            actorUserId: ACTOR,
            reason: "   ",
            accruedDays: 5,
          }),
        ).rejects.toThrow(/reason is required/);
        const rows = await tx`
        SELECT 1 FROM public.leave_balances WHERE employee_id = ${s.employeeId}`;
        expect(rows).toHaveLength(0);
      });
    });

    test("puts the old values back when the audit row cannot be written", async () => {
      await inTx({ seedAccrued: 3 }, async (tx, _db, s) => {
        // An audit table that refuses the insert.
        const failing = adapter(tx, { refuseAudit: true });
        // Caught explicitly: bun's expect(promise).rejects never settled with this thenable
        // query adapter, which left the transaction open and blocked other DB tests.
        let failure = "";
        try {
          await adjustLeaveBalance(failing, {
            employeeId: s.employeeId,
            codeId: s.codeId,
            year: YEAR,
            actorUserId: ACTOR,
            reason: "x",
            accruedDays: 9,
          });
        } catch (err) {
          failure = String((err as Error).message);
        }
        expect(failure).toMatch(/audit log/);
        const [bal] = await tx`
        SELECT accrued_days FROM public.leave_balances
        WHERE employee_id = ${s.employeeId} AND code_id = ${s.codeId} AND year = ${YEAR}`;
        expect(Number(bal.accrued_days)).toBe(3);
      });
    });
  },
);

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: opening balance import",
  () => {
    function deps(tx: postgres.TransactionSql): ImportDeps {
      return {
        loadContext: async (_db, rows) => {
          const employees = await tx<EmployeeRef[]>`
          SELECT id, name, employee_code, email, active, is_archived, deleted_at
          FROM public.employees`;
          const codes = await tx<
            Omit<CodeRef, "hasBalance">[]
          >`SELECT id, short_code, label, archived FROM public.attendance_codes`;
          const balances = await tx<RawBalance[]>`
          SELECT id, employee_id, code_id, year, carried_forward_days, accrued_days, used_days
          FROM public.leave_balances`;
          void rows;
          const ctx: ValidationContext = {
            currentYear: YEAR,
            employees: Array.from(employees),
            codes: Array.from(codes).map((c) => ({
              ...c,
              hasBalance: true,
            })),
            balances: Array.from(balances).map((b): BalanceRef => ({
              ...b,
              carried_forward_days: Number(b.carried_forward_days),
              accrued_days: Number(b.accrued_days),
              used_days: Number(b.used_days),
            })),
          };
          return ctx;
        },
      };
    }

    async function runImport(
      tx: postgres.TransactionSql,
      db: AdminLike,
      rows: RawImportRow[],
    ) {
      const d = deps(tx);
      const preview = await previewBalancesImport(db, rows, YEAR, d);
      const input: CommitInputRow[] = preview
        .filter((p) => p.status === "change")
        .map((p) => ({
          ...rows.find((r) => r.line === p.line)!,
          expected: {
            exists: p.current!.exists,
            accrued: p.current!.accrued,
            carriedForward: p.current!.carriedForward,
          },
        }));
      const results = input.length
        ? await commitBalancesChunk(
            db,
            { rows: input, actorUserId: ACTOR, batchId: "batch-1" },
            YEAR,
            d,
          )
        : [];
      return { preview, results };
    }

    test("writes balances with audit rows, and a second identical import is a no-op", async () => {
      await inTx({}, async (tx, db, s) => {
        const rows: RawImportRow[] = [
          {
            line: 2,
            employeeCode: "",
            email: s.email,
            leaveCode: s.shortCode,
            year: String(YEAR),
            openingDays: "8.5",
            carriedForwardDays: "2",
            reason: "",
          },
        ];
        const first = await runImport(tx, db, rows);
        expect(first.results.map((r) => r.outcome)).toEqual(["written"]);

        const [bal] = await tx`
        SELECT id, accrued_days, carried_forward_days FROM public.leave_balances
        WHERE employee_id = ${s.employeeId} AND code_id = ${s.codeId} AND year = ${YEAR}`;
        expect(Number(bal.accrued_days)).toBe(8.5);
        expect(Number(bal.carried_forward_days)).toBe(2);
        const audit = await auditRows(tx, bal.id);
        expect(audit).toHaveLength(1);
        expect(audit[0].metadata).toMatchObject({
          reason: "Opening balance, migration to CheckInDaily",
          source: "opening_balance_import",
          import_batch_id: "batch-1",
          file_line: 2,
        });

        const second = await runImport(tx, db, rows);
        expect(second.preview[0]!.status).toBe("no_change");
        expect(second.results).toEqual([]);
        expect(await auditRows(tx, bal.id)).toHaveLength(1);
        const [again] = await tx`
        SELECT accrued_days FROM public.leave_balances WHERE id = ${bal.id}`;
        expect(Number(again.accrued_days)).toBe(8.5);
      });
    });

    test("a changed balance after the preview is refused as changed", async () => {
      await inTx({ seedAccrued: 3 }, async (tx, db, s) => {
        const rows: RawImportRow[] = [
          {
            line: 2,
            employeeCode: "",
            email: s.email,
            leaveCode: s.shortCode,
            year: String(YEAR),
            openingDays: "10",
            carriedForwardDays: "",
            reason: "",
          },
        ];
        const d = deps(tx);
        const preview = await previewBalancesImport(db, rows, YEAR, d);
        await tx`UPDATE public.leave_balances SET accrued_days = 4
               WHERE employee_id = ${s.employeeId} AND code_id = ${s.codeId}`;
        const results = await commitBalancesChunk(
          db,
          {
            rows: [
              {
                ...rows[0]!,
                expected: {
                  exists: true,
                  accrued: preview[0]!.current!.accrued,
                  carriedForward: preview[0]!.current!.carriedForward,
                },
              },
            ],
            actorUserId: ACTOR,
            batchId: "b",
          },
          YEAR,
          d,
        );
        expect(results[0]!.outcome).toBe("changed");
        const [bal] = await tx`
        SELECT accrued_days FROM public.leave_balances
        WHERE employee_id = ${s.employeeId} AND code_id = ${s.codeId}`;
        expect(Number(bal.accrued_days)).toBe(4);
      });
    });
  },
);
