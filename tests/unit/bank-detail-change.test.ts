/**
 * Bank Detail Change (CONTEXT.md, migration 0120): changing an employee's salary bank account
 * needs salary permission, is stored as pending, and applies only after a second authorised
 * person approves it. Runs the same functions saveEmployee and the approve / reject server
 * functions call, against an in-memory stand-in for the service-role client.
 */
import { describe, expect, test } from "bun:test";

import {
  approveBankDetailChange,
  BANK_CHANGE_ALREADY_DECIDED_MESSAGE,
  BANK_CHANGE_OWN_ACCOUNT_MESSAGE,
  BANK_CHANGE_SELF_APPROVAL_MESSAGE,
  BANK_CHANGE_UNAVAILABLE_MESSAGE,
  isMissingTableError,
  listPendingBankDetailChanges,
  loadPendingBankDetailChange,
  planSalaryGuardedFields,
  rejectBankDetailChange,
  requestBankDetailChange,
} from "../../src/lib/bank-detail-change.server";

type Row = Record<string, unknown>;

/** What the fake answers a query with: data (a row, a list or null) and a PostgREST-style error. */
type QueryResult = {
  data: unknown;
  error: { code: string; message: string } | null;
};

/** The chainable query builder the fake hands out. */
interface QueryBuilder {
  select(): QueryBuilder;
  insert(row: Row): QueryBuilder;
  update(row: Row): QueryBuilder;
  delete(): QueryBuilder;
  eq(col: string, val: unknown): QueryBuilder;
  in(col: string, vals: unknown[]): QueryBuilder;
  order(): QueryBuilder;
  maybeSingle(): Promise<QueryResult>;
  single(): Promise<QueryResult>;
  then(
    resolve: (value: QueryResult) => unknown,
    reject: (reason: unknown) => unknown,
  ): Promise<unknown>;
}

/** PostgREST-shaped fake: select, insert, update, delete with eq / in filters. */
function fakeDb(
  seed: Record<string, Row[]>,
  opts: { missingTable?: boolean } = {},
) {
  const tables: Record<string, Row[]> = {};
  for (const [name, rows] of Object.entries(seed))
    tables[name] = rows.map((r) => ({ ...r }));
  let nextId = 1;

  function builder(table: string) {
    const filters: ((r: Row) => boolean)[] = [];
    let op: "select" | "insert" | "update" | "delete" = "select";
    let payload: Row | null = null;
    const api: QueryBuilder = {
      select: () => api,
      insert: (row: Row) => ((op = "insert"), (payload = row), api),
      update: (row: Row) => ((op = "update"), (payload = row), api),
      delete: () => ((op = "delete"), api),
      eq: (col: string, val: unknown) => (
        filters.push((r) => r[col] === val),
        api
      ),
      in: (col: string, vals: unknown[]) => (
        filters.push((r) => vals.includes(r[col])),
        api
      ),
      order: () => api,
      maybeSingle: () => run(true),
      single: () => run(true),
      then: (resolve, reject) => run(false).then(resolve, reject),
    };
    async function run(single: boolean) {
      if (opts.missingTable && table === "bank_detail_changes") {
        return {
          data: null,
          error: {
            code: "PGRST205",
            message:
              "Could not find the table 'public.bank_detail_changes' in the schema cache",
          },
        };
      }
      const rows = (tables[table] ??= []);
      const matching = rows.filter((r) => filters.every((f) => f(r)));
      if (op === "insert") {
        if (
          table === "bank_detail_changes" &&
          payload!.status === "pending" &&
          rows.some(
            (r) =>
              r.employee_id === payload!.employee_id && r.status === "pending",
          )
        ) {
          return { data: null, error: { code: "23505", message: "dup" } };
        }
        const row = {
          id: `row-${nextId++}`,
          requested_at: new Date().toISOString(),
          ...payload,
        };
        rows.push(row);
        return { data: single ? row : [row], error: null };
      }
      if (op === "update") {
        // Mirrors migration 0120's CHECK: an approval is never by the requester.
        if (
          table === "bank_detail_changes" &&
          payload!.status === "approved" &&
          matching.some((r) => r.requested_by === payload!.decided_by)
        ) {
          return { data: null, error: { code: "23514", message: "check" } };
        }
        for (const r of matching) Object.assign(r, payload);
        return { data: matching.map((r) => ({ id: r.id })), error: null };
      }
      if (op === "delete") {
        tables[table] = rows.filter((r) => !matching.includes(r));
        return { data: null, error: null };
      }
      return single
        ? { data: matching[0] ?? null, error: null }
        : { data: matching, error: null };
    }
    return api;
  }
  return { tables, db: { from: (t: string) => builder(t) } };
}

const OLD_BANK = {
  bank_name: "HDFC Bank",
  bank_account_number: "111122223333",
  bank_ifsc: "HDFC0001234",
  bank_account_holder_name: "Asha Rao",
};
const NEW_BANK = {
  bank_name: "ICICI Bank",
  bank_account_number: "999988887777",
  bank_ifsc: "ICIC0004321",
  bank_account_holder_name: "Asha Rao",
};

const HR_A = "user-hr-a"; // asks for the change
const HR_B = "user-hr-b"; // second approver
const ASHA_USER = "user-asha";

function seed() {
  return fakeDb({
    employees: [
      {
        id: "emp-asha",
        user_id: ASHA_USER,
        name: "Asha Rao",
        pan: "ABCDE1234F",
        monthly_tds: 2500,
        ...OLD_BANK,
      },
      { id: "emp-hr-a", user_id: HR_A, name: "Priya HR" },
      { id: "emp-hr-b", user_id: HR_B, name: "Vikram HR" },
    ],
    bank_detail_changes: [],
    audit_logs: [],
  });
}

/** What saveEmployee sends for Asha, with the given overrides. */
function savePayload(overrides: Row = {}) {
  return {
    name: "Asha Rao",
    email: "asha@example.in",
    phone_number: "9876543210",
    pan: "ABCDE1234F",
    monthly_tds: 2500,
    ...OLD_BANK,
    ...overrides,
  };
}

const audits: Row[] = [];
const write = async (_db: unknown, entry: Row) => {
  audits.push(entry);
};

/** The saveEmployee update path, using the same helpers in the same order as the handler. */
async function saveAsha(
  db: { from: (table: string) => QueryBuilder },
  tables: Record<string, Row[]>,
  payload: Row,
  canEditSalary: boolean,
  actor: string,
) {
  const before = tables.employees.find((e) => e.id === "emp-asha")!;
  const plan = planSalaryGuardedFields(payload, {
    canEditSalary,
    before: { ...before },
  });
  let bankChange: "none" | "pending" | "unavailable" = "none";
  if (plan.bankChange) {
    const lookup = await loadPendingBankDetailChange(db, "emp-asha");
    if (!lookup.available) bankChange = "unavailable";
    else bankChange = "pending";
  }
  await db.from("employees").update(plan.payload).eq("id", "emp-asha");
  if (plan.bankChange && bankChange === "pending") {
    await requestBankDetailChange(
      db,
      { employeeId: "emp-asha", values: plan.bankChange, requestedBy: actor },
      write,
    );
  }
  return { plan, bankChange };
}

function asha(tables: Record<string, Row[]>) {
  return tables.employees.find((e) => e.id === "emp-asha")!;
}

describe("a profile editor (people.edit only) can't change pay identity", () => {
  test("a new bank account typed in is dropped and the stored account stays", async () => {
    const { db, tables } = seed();
    const { plan } = await saveAsha(
      db,
      tables,
      savePayload({ ...NEW_BANK, phone_number: "9000000000" }),
      false,
      HR_A,
    );
    expect(asha(tables).bank_account_number).toBe(OLD_BANK.bank_account_number);
    expect(asha(tables).bank_ifsc).toBe(OLD_BANK.bank_ifsc);
    expect(asha(tables).phone_number).toBe("9000000000");
    expect(plan.ignoredFields).toContain("bank_account_number");
    expect(tables.bank_detail_changes).toHaveLength(0);
  });

  test("PAN and monthly TDS can't be changed either", async () => {
    const { db, tables } = seed();
    await saveAsha(
      db,
      tables,
      savePayload({ pan: "ZZZZZ9999Z", monthly_tds: 0 }),
      false,
      HR_A,
    );
    expect(asha(tables).pan).toBe("ABCDE1234F");
    expect(asha(tables).monthly_tds).toBe(2500);
  });

  test("a form whose statutory fields never loaded (all blank) doesn't wipe them", async () => {
    const { db, tables } = seed();
    const { plan } = await saveAsha(
      db,
      tables,
      savePayload({
        pan: null,
        monthly_tds: 0,
        bank_name: null,
        bank_account_number: null,
        bank_ifsc: null,
        bank_account_holder_name: null,
      }),
      false,
      HR_A,
    );
    expect(asha(tables)).toMatchObject({ pan: "ABCDE1234F", ...OLD_BANK });
    expect(plan.ignoredFields).toEqual([]);
  });
});

describe("a salary editor's bank change waits for a second approver", () => {
  test("the change is stored as pending and the employee keeps the old account", async () => {
    const { db, tables } = seed();
    const { bankChange, plan } = await saveAsha(
      db,
      tables,
      savePayload({ ...NEW_BANK, pan: "ABCDE1234G" }),
      true,
      HR_A,
    );
    expect(bankChange).toBe("pending");
    expect(plan.payload).not.toHaveProperty("bank_account_number");
    expect(asha(tables)).toMatchObject(OLD_BANK);
    // PAN is salary-permission only, but not a bank change: it is written directly.
    expect(asha(tables).pan).toBe("ABCDE1234G");
    expect(tables.bank_detail_changes).toHaveLength(1);
    expect(tables.bank_detail_changes[0]).toMatchObject({
      status: "pending",
      requested_by: HR_A,
      ...NEW_BANK,
    });
  });

  test("saving without touching the bank fields makes no request", async () => {
    const { db, tables } = seed();
    const { plan } = await saveAsha(db, tables, savePayload(), true, HR_A);
    expect(plan.bankChange).toBeNull();
    expect(tables.bank_detail_changes).toHaveLength(0);
  });

  test("the requester can't approve their own change", async () => {
    const { db, tables } = seed();
    await saveAsha(db, tables, savePayload(NEW_BANK), true, HR_A);
    const changeId = String(tables.bank_detail_changes[0].id);
    await expect(
      approveBankDetailChange(db, { changeId, approverUserId: HR_A }, write),
    ).rejects.toThrow(BANK_CHANGE_SELF_APPROVAL_MESSAGE);
    expect(asha(tables)).toMatchObject(OLD_BANK);
    expect(tables.bank_detail_changes[0].status).toBe("pending");
  });

  test("the account holder can't approve a change to their own account", async () => {
    const { db, tables } = seed();
    await saveAsha(db, tables, savePayload(NEW_BANK), true, HR_A);
    const changeId = String(tables.bank_detail_changes[0].id);
    await expect(
      approveBankDetailChange(
        db,
        { changeId, approverUserId: ASHA_USER },
        write,
      ),
    ).rejects.toThrow(BANK_CHANGE_OWN_ACCOUNT_MESSAGE);
    expect(asha(tables)).toMatchObject(OLD_BANK);
  });

  test("the change applies only after a second person approves, and is audited", async () => {
    audits.length = 0;
    const { db, tables } = seed();
    await saveAsha(db, tables, savePayload(NEW_BANK), true, HR_A);
    expect(asha(tables)).toMatchObject(OLD_BANK);
    const changeId = String(tables.bank_detail_changes[0].id);

    await approveBankDetailChange(
      db,
      { changeId, approverUserId: HR_B },
      write,
    );

    expect(asha(tables)).toMatchObject(NEW_BANK);
    expect(tables.bank_detail_changes[0]).toMatchObject({
      status: "approved",
      decided_by: HR_B,
    });
    expect(audits.map((a) => a.action)).toEqual([
      "bank_detail_change_requested",
      "bank_detail_change_approved",
    ]);
    // Account numbers and IFSC never go into the audit trail.
    const auditText = JSON.stringify(audits);
    expect(auditText).not.toContain(NEW_BANK.bank_account_number);
    expect(auditText).not.toContain(NEW_BANK.bank_ifsc);

    // A decided change can't be approved again.
    await expect(
      approveBankDetailChange(db, { changeId, approverUserId: HR_B }, write),
    ).rejects.toThrow(BANK_CHANGE_ALREADY_DECIDED_MESSAGE);
  });

  test("a failed approval audit puts the old details back", async () => {
    const { db, tables } = seed();
    await saveAsha(db, tables, savePayload(NEW_BANK), true, HR_A);
    const changeId = String(tables.bank_detail_changes[0].id);
    const failing = async () => {
      throw new Error("audit refused");
    };
    await expect(
      approveBankDetailChange(db, { changeId, approverUserId: HR_B }, failing),
    ).rejects.toThrow("audit refused");
    expect(asha(tables)).toMatchObject(OLD_BANK);
    expect(tables.bank_detail_changes[0].status).toBe("pending");
  });

  test("details that cannot be put back leave a trace, without bank numbers (item 117)", async () => {
    const { db, tables } = seed();
    await saveAsha(db, tables, savePayload(NEW_BANK), true, HR_A);
    const changeId = String(tables.bank_detail_changes[0].id);
    let broken = false;
    const down = { data: null, error: { code: "08006", message: "db down" } };
    const flaky = {
      from: (table: string) =>
        broken && table === "employees"
          ? { update: () => ({ eq: async () => down }) }
          : db.from(table),
    };
    const written: { action: string; metadata?: unknown }[] = [];
    const failingOnce = async (
      _db: unknown,
      entry: { action: string; metadata?: unknown },
    ) => {
      if (!broken) {
        broken = true;
        throw new Error("audit refused");
      }
      written.push(entry);
    };

    await expect(
      approveBankDetailChange(
        flaky,
        { changeId, approverUserId: HR_B },
        failingOnce,
      ),
    ).rejects.toThrow("audit refused");

    expect(written.map((e) => e.action)).toEqual([
      "bank_detail_change_undo_failed",
    ]);
    expect(JSON.stringify(written)).not.toContain(NEW_BANK.bank_account_number);
    // The new details are still on the employee, so the request must not reopen as pending.
    expect(tables.bank_detail_changes[0].status).toBe("approved");
  });

  test("a rejected change never applies", async () => {
    audits.length = 0;
    const { db, tables } = seed();
    await saveAsha(db, tables, savePayload(NEW_BANK), true, HR_A);
    const changeId = String(tables.bank_detail_changes[0].id);
    await rejectBankDetailChange(
      db,
      { changeId, deciderUserId: HR_B, note: "Cheque doesn't match" },
      write,
    );
    expect(asha(tables)).toMatchObject(OLD_BANK);
    expect(tables.bank_detail_changes[0].status).toBe("rejected");
    expect(audits.at(-1)?.action).toBe("bank_detail_change_rejected");
    await expect(
      approveBankDetailChange(db, { changeId, approverUserId: HR_B }, write),
    ).rejects.toThrow(BANK_CHANGE_ALREADY_DECIDED_MESSAGE);
  });

  test("a second request while one is pending is refused", async () => {
    const { db, tables } = seed();
    await saveAsha(db, tables, savePayload(NEW_BANK), true, HR_A);
    const lookup = await loadPendingBankDetailChange(db, "emp-asha");
    expect(lookup).toEqual({
      available: true,
      pending: { id: tables.bank_detail_changes[0].id },
    });
    await expect(
      requestBankDetailChange(
        db,
        {
          employeeId: "emp-asha",
          values: { ...NEW_BANK, bank_account_number: "123412341234" },
          requestedBy: HR_B,
        },
        write,
      ),
    ).rejects.toThrow("already waiting for approval");
  });

  test("the approval list masks the account number", async () => {
    const { db, tables } = seed();
    await saveAsha(db, tables, savePayload(NEW_BANK), true, HR_A);
    const list = await listPendingBankDetailChanges(db, "emp-asha", HR_A);
    expect(list.available).toBe(true);
    expect(list.changes[0]).toMatchObject({
      accountNumberLast4: "7777",
      requestedByName: "Priya HR",
      requestedByMe: true,
    });
    expect(JSON.stringify(list)).not.toContain(NEW_BANK.bank_account_number);
  });
});

describe("before migration 0120 is applied", () => {
  test("the save goes through, the bank details stay, and the user is told", async () => {
    const { db, tables } = fakeDb(
      {
        employees: [{ id: "emp-asha", user_id: ASHA_USER, ...OLD_BANK }],
      },
      { missingTable: true },
    );
    const { bankChange } = await saveAsha(
      db,
      tables,
      savePayload({ ...NEW_BANK, phone_number: "9111111111" }),
      true,
      HR_A,
    );
    expect(bankChange).toBe("unavailable");
    expect(asha(tables)).toMatchObject(OLD_BANK);
    expect(asha(tables).phone_number).toBe("9111111111");
    expect(await listPendingBankDetailChanges(db, "emp-asha", HR_B)).toEqual({
      available: false,
      changes: [],
    });
    await expect(
      approveBankDetailChange(
        db,
        { changeId: "x", approverUserId: HR_B },
        write,
      ),
    ).rejects.toThrow(BANK_CHANGE_UNAVAILABLE_MESSAGE);
  });

  test("recognises the missing-table errors from Postgres and PostgREST", () => {
    expect(isMissingTableError({ code: "42P01", message: "x" })).toBe(true);
    expect(isMissingTableError({ code: "PGRST205", message: "x" })).toBe(true);
    expect(isMissingTableError({ code: "23505", message: "dup" })).toBe(false);
    expect(isMissingTableError(null)).toBe(false);
  });
});
