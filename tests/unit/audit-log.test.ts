import { describe, expect, it } from "bun:test";

import {
  AUDIT_PAGE_SIZE,
  EMPTY_AUDIT_FILTERS,
  REDACTED,
  applyAuditFilters,
  auditRowsToCsv,
  decodeCursor,
  encodeCursor,
  escapeLike,
  formatIstTimestamp,
  humanizeAction,
  isSecretKey,
  istRangeToUtc,
  normalizeFilters,
  redactMetadata,
  summarizeMetadata,
  type AuditQueryBuilder,
  type AuditRow,
} from "@/lib/audit-log";
import { canReachPath, getNavForRole } from "@/lib/nav";
import { getAllowedRoutesForRoles } from "@/lib/command-palette";

type RecordingQuery = AuditQueryBuilder<RecordingQuery>;

/** Records every builder call so a test can read the query that would be sent. */
function recorder() {
  const calls: [string, ...string[]][] = [];
  const record = (method: string, ...args: string[]): RecordingQuery => {
    calls.push([method, ...args]);
    return q;
  };
  const q: RecordingQuery = {
    eq: (column, value) => record("eq", column, value),
    ilike: (column, pattern) => record("ilike", column, pattern),
    gte: (column, value) => record("gte", column, value),
    lt: (column, value) => record("lt", column, value),
    or: (filters) => record("or", filters),
    in: (col, values) => {
      calls.push(["in", col, values.join("|")]);
      return q;
    },
  };
  return { q, calls };
}

const UUID = "11111111-2222-3333-4444-555555555555";

describe("audit log filters", () => {
  it("page size is 50", () => {
    expect(AUDIT_PAGE_SIZE).toBe(50);
  });

  it("normalizes: trims, drops bad dates, swaps a reversed range", () => {
    expect(
      normalizeFilters({
        actor: "  asha ",
        from: "2026-03-10",
        to: "2026-03-01",
        action: "x",
      }),
    ).toMatchObject({ actor: "asha", from: "2026-03-01", to: "2026-03-10" });
    expect(normalizeFilters({ from: "10/03/2026", to: "nonsense" })).toEqual(
      EMPTY_AUDIT_FILTERS,
    );
  });

  it("IST dates become a half-open UTC range", () => {
    // 1 March 00:00 IST is 28 February 18:30 UTC; the range ends before 11 March 00:00 IST.
    expect(istRangeToUtc("2026-03-01", "2026-03-10")).toEqual({
      gte: "2026-02-28T18:30:00.000Z",
      lt: "2026-03-10T18:30:00.000Z",
    });
    expect(istRangeToUtc("", "")).toEqual({ gte: null, lt: null });
    expect(istRangeToUtc("2026-03-01", "").lt).toBeNull();
  });

  it("builds no conditions for empty filters and no cursor", () => {
    const { q, calls } = recorder();
    applyAuditFilters(q, EMPTY_AUDIT_FILTERS, null, null);
    expect(calls).toEqual([]);
  });

  it("applies every filter", () => {
    const { q, calls } = recorder();
    applyAuditFilters(
      q,
      normalizeFilters({
        entityType: "payroll_runs",
        entityId: "abc",
        action: "pay_roll",
        from: "2026-03-01",
        to: "2026-03-01",
      }),
      ["u1", "u2"],
      null,
    );
    expect(calls).toEqual([
      ["in", "actor_user_id", "u1|u2"],
      ["eq", "entity_type", "payroll_runs"],
      ["eq", "entity_id", "abc"],
      ["ilike", "action", "%pay\\_roll%"],
      ["gte", "created_at", "2026-02-28T18:30:00.000Z"],
      ["lt", "created_at", "2026-03-01T18:30:00.000Z"],
    ]);
  });

  it("pages on (created_at, id) strictly older than the cursor", () => {
    const { q, calls } = recorder();
    const createdAt = "2026-03-01T10:00:00.123456+00:00";
    applyAuditFilters(
      q,
      EMPTY_AUDIT_FILTERS,
      null,
      decodeCursor(encodeCursor({ createdAt, id: UUID })),
    );
    expect(calls).toEqual([
      [
        "or",
        `created_at.lt."${createdAt}",and(created_at.eq."${createdAt}",id.lt.${UUID})`,
      ],
    ]);
  });

  it("round-trips a cursor and rejects anything else", () => {
    const cursor = { createdAt: "2026-03-01T10:00:00.5Z", id: UUID };
    expect(decodeCursor(encodeCursor(cursor))).toEqual(cursor);
    expect(decodeCursor(null)).toBeNull();
    expect(decodeCursor("not base64 json")).toBeNull();
    // A cursor cannot smuggle filter syntax into the query.
    const hostile = encodeCursor({
      createdAt: '2026-03-01T10:00:00Z"),id.gt.0,or(x.eq."',
      id: UUID,
    });
    expect(decodeCursor(hostile)).toBeNull();
    expect(
      decodeCursor(
        encodeCursor({ createdAt: "2026-03-01T10:00:00Z", id: "1) or (1=1" }),
      ),
    ).toBeNull();
  });

  it("escapes LIKE wildcards", () => {
    expect(escapeLike("50%_off\\")).toBe("50\\%\\_off\\\\");
  });
});

describe("audit metadata redaction", () => {
  it("masks keys named like secrets, in any casing and nesting", () => {
    const input = {
      password: "p",
      newPassword: "p",
      access_token: "t",
      refreshToken: "t",
      client_secret: "s",
      bank_account_number: "123456789012",
      bankAccountNumber: "123",
      accountNumber: "1",
      pan: "ABCDE1234F",
      employee_pan: "ABCDE1234F",
      aadhaar: "1",
      aadhaar_number: "1",
      apiKey: "k",
      nested: { deep: [{ token: "x", keep: 1 }] },
    };
    const out = redactMetadata(input) as Record<string, unknown> & {
      nested: { deep: unknown[] };
    };
    for (const key of Object.keys(input).filter((k) => k !== "nested")) {
      expect(out[key]).toBe(REDACTED);
    }
    expect(out.nested.deep[0]).toEqual({ token: REDACTED, keep: 1 });
  });

  it("keeps ordinary keys, including ones that merely contain secret letters", () => {
    const input = {
      reason: "late",
      company: "x",
      panel: "y",
      spanDays: 3,
      tokenizer: "kept?",
      count: 4,
      amount: 100,
    };
    const out = redactMetadata(input) as Record<string, unknown>;
    expect(out.reason).toBe("late");
    expect(out.panel).toBe("y");
    expect(out.spanDays).toBe(3);
    expect(out.count).toBe(4);
    expect(out.amount).toBe(100);
    expect(isSecretKey("panel")).toBe(false);
    expect(isSecretKey("pan_number")).toBe(true);
  });

  it("does not mutate its input and tolerates non-objects", () => {
    const input = { token: "t" };
    redactMetadata(input);
    expect(input.token).toBe("t");
    expect(redactMetadata(null)).toBeNull();
    expect(redactMetadata("text")).toBe("text");
    expect(redactMetadata(5)).toBe(5);
  });

  it("summaries never contain a secret value", () => {
    const text = summarizeMetadata({
      reason: "late",
      password: "hunter2",
      bank_account_number: "99887766",
    });
    expect(text).toContain("reason: late");
    expect(text).not.toContain("hunter2");
    expect(text).not.toContain("99887766");
  });

  it("summarizes nested values briefly and truncates", () => {
    expect(summarizeMetadata({ before: { a: 1 }, ids: [1, 2] })).toBe(
      "before: details; ids: 2 items",
    );
    expect(summarizeMetadata({ note: "x".repeat(400) }, 50).length).toBe(50);
    expect(summarizeMetadata({})).toBe("");
    expect(summarizeMetadata(null)).toBe("");
  });

  it("humanizes action names", () => {
    expect(humanizeAction("calculate_payroll_run")).toBe(
      "Calculate payroll run",
    );
  });
});

describe("audit timestamp format", () => {
  it("renders an explicit dd-MMM-yyyy pattern in IST, independent of ICU", () => {
    // 18:30 UTC is midnight IST, so the calendar day rolls over here.
    expect(formatIstTimestamp("2026-03-01T18:30:00.000Z")).toBe(
      "02-Mar-2026, 00:00:00 IST",
    );
    expect(formatIstTimestamp("2026-03-01T18:29:59.999Z")).toBe(
      "01-Mar-2026, 23:59:59 IST",
    );
    expect(formatIstTimestamp("2026-12-31T18:30:00Z")).toBe(
      "01-Jan-2027, 00:00:00 IST",
    );
    expect(formatIstTimestamp("2026-09-05T07:05:09+00:00")).toBe(
      "05-Sep-2026, 12:35:09 IST",
    );
  });

  it("returns the input unchanged when it is not a date", () => {
    expect(formatIstTimestamp("not a date")).toBe("not a date");
  });
});

describe("audit CSV", () => {
  const row: AuditRow = {
    id: UUID,
    createdAt: "2026-03-01T18:30:00.000Z",
    actorUserId: "u1",
    actorName: "Asha, Rao",
    action: "role_granted",
    entityType: "user_roles",
    entityId: "=cmd",
    metadata: { role: "hr", token: "secret-value" },
  };

  it("writes a header, redacts, quotes and guards against formulas", () => {
    const csv = auditRowsToCsv([row]);
    const [header, line] = csv.split("\n");
    expect(header).toContain("Time (IST)");
    expect(line).toContain("02-Mar-2026");
    expect(line).toContain('"Asha, Rao"');
    expect(line).toContain("'=cmd");
    expect(line).not.toContain("secret-value");
    expect(line).toContain("[redacted]");
  });
});

describe("audit log navigation", () => {
  it("only audit.view holders reach /audit-log", () => {
    expect(canReachPath(["admin"], "/audit-log")).toBe(true);
    expect(canReachPath(["hr_admin"], "/audit-log")).toBe(true);
    for (const roles of [
      ["employee"],
      ["team_lead"],
      ["manager"],
      ["manager", "team_lead"],
    ] as const) {
      expect(canReachPath([...roles], "/audit-log")).toBe(false);
      expect(getNavForRole([...roles]).some((i) => i.to === "/audit-log")).toBe(
        false,
      );
    }
  });

  it("lists the entry and the palette route for admin, and every nav item is reachable", () => {
    expect(getNavForRole(["admin"]).map((i) => i.to)).toContain("/audit-log");
    expect(getAllowedRoutesForRoles(["admin"]).map((r) => r.path)).toContain(
      "/audit-log",
    );
    expect(
      getAllowedRoutesForRoles(["manager"]).map((r) => r.path),
    ).not.toContain("/audit-log");
    for (const item of getNavForRole(["admin"])) {
      expect(canReachPath(["admin"], item.to)).toBe(true);
    }
  });
});
