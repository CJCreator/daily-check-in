/**
 * Phase 7 step 2: opening leave balances import. Pure parsing and validation, idempotence, the
 * stale-preview refusal, chunking, and that the commit goes through the injected audited
 * adjustment. No mock.module: the server module takes its dependencies as an argument.
 */
import { describe, expect, it } from "bun:test";

import {
  buildTemplateCsv,
  normalizeHeader,
  chunkRows,
  COMMIT_CHUNK_SIZE,
  DEFAULT_REASON,
  parseBalancesCsv,
  parseCsvText,
  parseDays,
  summarizeCommit,
  validateImportRows,
  type BalanceRef,
  type CommitInputRow,
  type RawImportRow,
  type ValidationContext,
} from "@/lib/balances-import";
import {
  commitBalancesChunk,
  finishBalancesImport,
  previewBalancesImport,
  type ImportDeps,
} from "@/lib/balances-import.server";

const YEAR = 2026;

function ctx(over: Partial<ValidationContext> = {}): ValidationContext {
  return {
    currentYear: YEAR,
    employees: [
      {
        id: "e1",
        name: "Asha",
        employee_code: "EMP-1",
        email: "asha@x.test",
        active: true,
        is_archived: false,
        deleted_at: null,
      },
      {
        id: "e2",
        name: "Bala",
        employee_code: "EMP-2",
        email: "bala@x.test",
        active: true,
        is_archived: false,
        deleted_at: null,
      },
      {
        id: "e3",
        name: "Chitra",
        employee_code: "EMP-3",
        email: "chitra@x.test",
        active: false,
        is_archived: false,
        deleted_at: null,
      },
      {
        id: "e4",
        name: "Dev",
        employee_code: "EMP-4",
        email: "dev@x.test",
        active: true,
        is_archived: true,
        deleted_at: null,
      },
    ],
    codes: [
      {
        id: "c1",
        short_code: "CL",
        label: "Casual",
        archived: false,
        hasBalance: true,
      },
      {
        id: "c2",
        short_code: "SL",
        label: "Sick",
        archived: false,
        hasBalance: true,
      },
      {
        id: "c3",
        short_code: "P",
        label: "Present",
        archived: false,
        hasBalance: false,
      },
    ],
    balances: [],
    ...over,
  };
}

function raw(over: Partial<RawImportRow> = {}): RawImportRow {
  return {
    line: 2,
    employeeCode: "EMP-1",
    email: "",
    leaveCode: "CL",
    year: String(YEAR),
    openingDays: "10",
    carriedForwardDays: "",
    reason: "",
    ...over,
  };
}

const one = (r: RawImportRow, c = ctx()) => validateImportRows([r], c)[0]!;

describe("parseBalancesCsv", () => {
  it("reads quoted commas, CRLF, a BOM and trims values", () => {
    const text =
      "\uFEFFEmployee Code, Leave Code ,Year,Opening Days,Reason\r\n" +
      ' EMP-1 ,CL,2026, 12.5 ,"Migrated, from Excel"\r\n';
    const file = parseBalancesCsv(text);
    expect(file.missingColumns).toEqual([]);
    expect(file.rows).toHaveLength(1);
    expect(file.rows[0]).toMatchObject({
      employeeCode: "EMP-1",
      leaveCode: "CL",
      year: "2026",
      openingDays: "12.5",
      reason: "Migrated, from Excel",
      line: 2,
    });
  });

  it("accepts header aliases and an email instead of a code", () => {
    const file = parseBalancesCsv(
      "email,leave_type,year,opening_balance,carry_forward\nasha@x.test,SL,2026,4,1\n",
    );
    expect(file.missingColumns).toEqual([]);
    expect(file.rows[0]).toMatchObject({
      email: "asha@x.test",
      leaveCode: "SL",
      openingDays: "4",
      carriedForwardDays: "1",
    });
  });

  it("reports missing required columns", () => {
    const file = parseBalancesCsv("employee_code,year\nEMP-1,2026\n");
    expect(file.missingColumns).toEqual(["leave_code", "opening_days"]);
    expect(
      parseBalancesCsv("leave_code,year,opening_days\nCL,2026,1\n")
        .missingColumns,
    ).toEqual(["employee_code or email"]);
  });

  it("ignores untouched template rows and counts them, and skips empty lines", () => {
    const file = parseBalancesCsv(
      "employee_code,email,employee_name,leave_code,year,opening_days,carried_forward_days,reason\n" +
        "EMP-1,asha@x.test,Asha,CL,2026,,,\n\n" +
        "EMP-1,asha@x.test,Asha,SL,2026,3,,\n",
    );
    expect(file.fileRowCount).toBe(2);
    expect(file.ignoredBlank).toBe(1);
    expect(file.rows).toHaveLength(1);
    expect(file.rows[0]!.line).toBe(4);
  });

  it("keeps quoted newlines and doubled quotes in one cell", () => {
    expect(parseCsvText('a,"b ""q""\nline",c\n')).toEqual([
      ["a", 'b "q"\nline', "c"],
    ]);
  });
});

describe("parseDays", () => {
  it("accepts whole and 1-2 decimal values up to 366", () => {
    expect(parseDays("0", "x")).toEqual({ value: 0 });
    expect(parseDays("12.25", "x")).toEqual({ value: 12.25 });
    expect(parseDays("366", "x")).toEqual({ value: 366 });
  });
  it("rejects non-numeric, negative, over 2 decimals and above 366", () => {
    expect("error" in parseDays("abc", "x")).toBe(true);
    expect("error" in parseDays("1,5", "x")).toBe(true);
    expect("error" in parseDays("-1", "x")).toBe(true);
    expect("error" in parseDays("1.234", "x")).toBe(true);
    expect("error" in parseDays("366.01", "x")).toBe(true);
    expect("error" in parseDays("367", "x")).toBe(true);
  });
});

describe("validateImportRows", () => {
  it("accepts a valid row and shows current and resulting balance", () => {
    const balances: BalanceRef[] = [
      {
        id: "b1",
        employee_id: "e1",
        code_id: "c1",
        year: YEAR,
        carried_forward_days: 2,
        accrued_days: 5,
        used_days: 1,
      },
    ];
    const r = one(raw({ openingDays: "8" }), ctx({ balances }));
    expect(r.status).toBe("change");
    expect(r.current).toMatchObject({ exists: true, accrued: 5, closing: 6 });
    expect(r.resulting).toMatchObject({
      accrued: 8,
      carriedForward: 2,
      closing: 9,
    });
    expect(r.reason).toBe(DEFAULT_REASON);
  });

  it("marks a row that creates a missing balance row", () => {
    const r = one(raw());
    expect(r.status).toBe("change");
    expect(r.current?.exists).toBe(false);
    expect(r.resulting?.closing).toBe(10);
  });

  it("resolves by email, case-insensitively, and rejects a code and email for different people", () => {
    expect(
      one(raw({ employeeCode: "", email: "ASHA@x.test" })).employeeId,
    ).toBe("e1");
    expect(one(raw({ employeeCode: "emp-1" })).employeeId).toBe("e1");
    expect(
      one(raw({ employeeCode: "EMP-1", email: "bala@x.test" })).message,
    ).toMatch(/different people/);
  });

  it("rejects an unknown employee", () => {
    expect(one(raw({ employeeCode: "NOPE" })).message).toMatch(
      /Unknown employee code/,
    );
    expect(one(raw({ employeeCode: "", email: "no@x.test" })).message).toMatch(
      /Unknown employee email/,
    );
    expect(one(raw({ employeeCode: "", email: "" })).status).toBe("error");
  });

  it("rejects inactive and archived employees", () => {
    expect(one(raw({ employeeCode: "EMP-3" })).message).toMatch(
      /inactive or archived/,
    );
    expect(one(raw({ employeeCode: "EMP-4" })).message).toMatch(
      /inactive or archived/,
    );
  });

  it("rejects unknown and non-balance leave codes", () => {
    expect(one(raw({ leaveCode: "ZZ" })).message).toMatch(/Unknown leave code/);
    expect(one(raw({ leaveCode: "P" })).message).toMatch(
      /does not keep a leave balance/,
    );
    expect(one(raw({ leaveCode: "" })).status).toBe("error");
  });

  it("rejects a year outside current year -1 to +1", () => {
    expect(one(raw({ year: String(YEAR - 2) })).status).toBe("error");
    expect(one(raw({ year: String(YEAR + 2) })).status).toBe("error");
    expect(one(raw({ year: String(YEAR - 1) })).status).toBe("change");
    expect(one(raw({ year: String(YEAR + 1) })).status).toBe("change");
    expect(one(raw({ year: "26" })).status).toBe("error");
  });

  it("rejects bad numbers in opening_days and carried_forward_days", () => {
    for (const bad of ["x", "-2", "1.999", "400", ""]) {
      expect(one(raw({ openingDays: bad })).status).toBe("error");
    }
    expect(one(raw({ carriedForwardDays: "-1" })).message).toMatch(
      /carried_forward_days/,
    );
  });

  it("refuses every copy of a duplicate employee, code and year", () => {
    const out = validateImportRows(
      [
        raw({ line: 2 }),
        raw({
          line: 3,
          employeeCode: "",
          email: "asha@x.test",
          openingDays: "9",
        }),
        raw({ line: 4, leaveCode: "SL" }),
      ],
      ctx(),
    );
    expect(out[0]!.status).toBe("error");
    expect(out[1]!.message).toMatch(/Duplicate of line 2/);
    expect(out[2]!.status).toBe("change");
  });

  it("shows no change when the value already matches, and keeps carried forward when omitted", () => {
    const balances: BalanceRef[] = [
      {
        id: "b1",
        employee_id: "e1",
        code_id: "c1",
        year: YEAR,
        carried_forward_days: 2,
        accrued_days: 10,
        used_days: 0,
      },
    ];
    expect(one(raw(), ctx({ balances })).status).toBe("no_change");
    expect(
      one(raw({ carriedForwardDays: "2" }), ctx({ balances })).status,
    ).toBe("no_change");
    expect(
      one(raw({ carriedForwardDays: "3" }), ctx({ balances })).status,
    ).toBe("change");
  });

  it("uses the reason from the file when given", () => {
    expect(one(raw({ reason: "Audit 2025" })).reason).toBe("Audit 2025");
  });
});

describe("template and chunking", () => {
  it("builds one row per employee and code with the year and blank days", () => {
    const csv = buildTemplateCsv(
      [{ employee_code: "EMP-1", email: "asha@x.test", name: "Asha" }],
      ["CL", "SL"],
      YEAR,
    );
    const lines = csv.replace("\uFEFF", "").trim().split("\r\n");
    expect(lines[0]).toBe(
      'employee_code,email,employee_name,leave_code,year,"opening_days (balance today, including this month)",carried_forward_days,reason',
    );
    // The heading with its hint is read as the same column as before.
    expect(
      normalizeHeader("opening_days (balance today, including this month)"),
    ).toBe("opening_days");
    expect(lines).toHaveLength(3);
    expect(lines[1]).toBe(`EMP-1,asha@x.test,Asha,CL,${YEAR},,,`);
  });

  it("splits into chunks of 50", () => {
    expect(COMMIT_CHUNK_SIZE).toBe(50);
    const chunks = chunkRows(Array.from({ length: 120 }, (_, i) => i));
    expect(chunks.map((c) => c.length)).toEqual([50, 50, 20]);
    expect(chunkRows([])).toEqual([]);
  });
});

/** An in-memory balance store with a fake audited adjustment, in place of the database. */
function fakeStore(initial: BalanceRef[] = []) {
  const state = {
    balances: [...initial],
    adjusted: [] as unknown[],
    failFor: new Set<string>(),
  };
  const deps: ImportDeps = {
    loadContext: async () =>
      ctx({ balances: state.balances.map((b) => ({ ...b })) }),
    adjust: async (_db, p) => {
      if (state.failFor.has(p.employeeId)) throw new Error("boom");
      state.adjusted.push(p);
      const i = state.balances.findIndex(
        (b) =>
          b.employee_id === p.employeeId &&
          b.code_id === p.codeId &&
          b.year === p.year,
      );
      const existing = state.balances[i];
      const before = {
        carried_forward_days: existing?.carried_forward_days ?? 0,
        accrued_days: existing?.accrued_days ?? 0,
        used_days: existing?.used_days ?? 0,
      };
      const next: BalanceRef = {
        id: existing?.id ?? `new-${state.balances.length}`,
        employee_id: p.employeeId,
        code_id: p.codeId,
        year: p.year,
        carried_forward_days:
          p.carriedForwardDays ?? before.carried_forward_days,
        accrued_days: p.accruedDays ?? before.accrued_days,
        used_days: before.used_days,
      };
      if (i >= 0) state.balances[i] = next;
      else state.balances.push(next);
      return {
        balanceId: next.id,
        created: i < 0,
        before,
        after: {
          carried_forward_days: next.carried_forward_days,
          accrued_days: next.accrued_days,
          used_days: next.used_days,
        },
      };
    },
  };
  return { state, deps };
}

const DB = {} as never;

async function run(rows: RawImportRow[], store: ReturnType<typeof fakeStore>) {
  const preview = await previewBalancesImport(DB, rows, YEAR, store.deps);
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
        DB,
        { rows: input, actorUserId: "hr", batchId: "batch" },
        YEAR,
        store.deps,
      )
    : [];
  return { preview, results };
}

describe("commit", () => {
  it("calls the audited adjustment for each changed row with the reason and batch metadata", async () => {
    const store = fakeStore();
    const { results } = await run(
      [
        raw({ line: 2 }),
        raw({ line: 3, employeeCode: "EMP-2", reason: "Audit" }),
      ],
      store,
    );
    expect(summarizeCommit(results).written).toBe(2);
    expect(store.state.adjusted).toHaveLength(2);
    expect(store.state.adjusted[0]).toMatchObject({
      employeeId: "e1",
      codeId: "c1",
      year: YEAR,
      accruedDays: 10,
      actorUserId: "hr",
      reason: DEFAULT_REASON,
      metadata: {
        source: "opening_balance_import",
        import_batch_id: "batch",
        file_line: 2,
      },
    });
    expect(store.state.adjusted[1]).toMatchObject({ reason: "Audit" });
  });

  it("is idempotent: the same file twice changes nothing the second time", async () => {
    const store = fakeStore();
    const rows = [
      raw({ line: 2 }),
      raw({
        line: 3,
        leaveCode: "SL",
        openingDays: "6",
        carriedForwardDays: "1",
      }),
    ];
    const first = await run(rows, store);
    expect(summarizeCommit(first.results).written).toBe(2);
    const second = await run(rows, store);
    expect(second.preview.every((p) => p.status === "no_change")).toBe(true);
    expect(second.results).toEqual([]);
    expect(store.state.adjusted).toHaveLength(2);
  });

  it("refuses a stale preview and returns the row as changed", async () => {
    const store = fakeStore([
      {
        id: "b1",
        employee_id: "e1",
        code_id: "c1",
        year: YEAR,
        carried_forward_days: 0,
        accrued_days: 3,
        used_days: 0,
      },
    ]);
    const rows = [raw({ line: 2 }), raw({ line: 3, employeeCode: "EMP-2" })];
    const preview = await previewBalancesImport(DB, rows, YEAR, store.deps);
    // Someone changes Asha's balance after the preview.
    store.state.balances[0] = { ...store.state.balances[0]!, accrued_days: 4 };
    const input: CommitInputRow[] = preview.map((p, i) => ({
      ...rows[i]!,
      expected: {
        exists: p.current!.exists,
        accrued: p.current!.accrued,
        carriedForward: p.current!.carriedForward,
      },
    }));
    const results = await commitBalancesChunk(
      DB,
      { rows: input, actorUserId: "hr", batchId: "b" },
      YEAR,
      store.deps,
    );
    expect(results[0]).toMatchObject({
      outcome: "changed",
      message: expect.stringContaining("Preview again"),
    });
    expect(results[1]!.outcome).toBe("written");
    expect(store.state.adjusted).toHaveLength(1);
  });

  it("continues past a failed row and reports the reason", async () => {
    const store = fakeStore();
    store.state.failFor.add("e1");
    const { results } = await run(
      [raw({ line: 2 }), raw({ line: 3, employeeCode: "EMP-2" })],
      store,
    );
    expect(results.map((r) => r.outcome)).toEqual(["failed", "written"]);
    expect(results[0]!.message).toBe("boom");
  });

  it("revalidates on the server: a bad row sent to commit is failed, not written", async () => {
    const store = fakeStore();
    const bad: CommitInputRow = {
      ...raw({ line: 2, openingDays: "-5" }),
      expected: { exists: false, accrued: 0, carriedForward: 0 },
    };
    const results = await commitBalancesChunk(
      DB,
      { rows: [bad], actorUserId: "hr", batchId: "b" },
      YEAR,
      store.deps,
    );
    expect(results[0]!.outcome).toBe("failed");
    expect(store.state.adjusted).toHaveLength(0);
  });
});

describe("finishBalancesImport", () => {
  it("writes one batch audit row with the counts and the file row count", async () => {
    const seen: unknown[] = [];
    const out = await finishBalancesImport(
      DB,
      {
        actorUserId: "hr",
        batchId: "b1",
        fileRowCount: 120,
        skipped: 5,
        failed: 2,
        changed: 1,
        ignoredBlank: 3,
      },
      {
        countWritten: async () => 112,
        audit: async (_d, e) => void seen.push(e),
      },
    );
    expect(out.written).toBe(112);
    expect(seen).toEqual([
      {
        actorUserId: "hr",
        entityType: "leave_balance_import",
        entityId: "b1",
        action: "leave_balances_imported",
        metadata: {
          file_row_count: 120,
          written: 112,
          skipped: 5,
          failed: 2,
          changed_since_preview: 1,
          ignored_blank_rows: 3,
        },
      },
    ]);
  });
});
