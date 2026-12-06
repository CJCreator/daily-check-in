/**
 * Wave 4 item 6: Secure Document Link, Notice Buyout approval, asset clearance re-sync.
 *
 * The cores take the database client, audit writer and clock, so these tests run them against a
 * small in-memory fake that mirrors what matters here: conditional updates (so only one request
 * can use a link), whether migration 0131's table and columns exist, and private storage.
 */
import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";

import {
  NOTICE_BUYOUT_APPROVAL_STALE,
  NOTICE_BUYOUT_LABEL,
  NOTICE_BUYOUT_NEEDS_MIGRATION,
  NOTICE_BUYOUT_NOTHING_TO_APPROVE,
  NOTICE_BUYOUT_NOT_APPROVED,
  NOTICE_BUYOUT_REASON_REQUIRED,
  advanceNoticePeriodEmployees,
  assertNoticeBuyoutApproved,
  noticeBuyoutApprovalProblem,
  recordNoticeBuyoutApproval,
} from "@/lib/offboarding.server";
import {
  type CriticalAuditEntry,
  DEFAULT_LINK_DAYS,
  LINK_ALREADY_CLOSED,
  LINK_ANONYMISED,
  LINK_BAD_EXPIRY,
  LINK_NEEDS_MIGRATION,
  LINK_NOT_FORMER,
  LINK_UNAVAILABLE,
  LINK_HR_ONLY,
  generateLinkToken,
  hashLinkToken,
  issueSecureDocumentLinkAsHr,
  listSecureDocumentLinksAsHr,
  revokeSecureDocumentLinkAsHr,
  isWellFormedToken,
  issueSecureDocumentLink,
  listSecureDocumentLinks,
  normaliseLinkDays,
  normaliseLinkDocuments,
  redeemSecureDocumentLink,
  renderConfirmPage,
  renderFilesPage,
  revokeSecureDocumentLink,
} from "@/lib/secure-document-link.server";

type Row = Record<string, unknown>;
type Filter = {
  op: "eq" | "neq" | "in" | "is" | "gt" | "lte";
  field: string;
  val: unknown;
};

/** One rpc() call the fake database received. */
type RpcCall = { fn: string; args: unknown };

/** The chainable query the fake returns. Filters return the chain; awaiting it runs the query. */
interface FakeChain {
  select(): FakeChain;
  insert(p: Row | Row[]): FakeChain;
  update(p: Row): FakeChain;
  delete(): FakeChain;
  eq(field: string, val: unknown): FakeChain;
  neq(field: string, val: unknown): FakeChain;
  in(field: string, val: unknown): FakeChain;
  is(field: string, val: unknown): FakeChain;
  gt(field: string, val: unknown): FakeChain;
  lte(field: string, val: unknown): FakeChain;
  order(): FakeChain;
  maybeSingle(): Promise<{ data: unknown; error: unknown }>;
  single(): Promise<{ data: unknown; error: unknown }>;
  then(
    resolve: (value: unknown) => unknown,
    reject?: (reason: unknown) => unknown,
  ): Promise<unknown>;
}

const HR = "11111111-1111-4111-8111-111111111111";
const HR2 = "22222222-2222-4222-8222-222222222222";
const EMP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const EMP_USER = "abababab-abab-4bab-8bab-abababababab";
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ACTIVE = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const PS1 = "d1000000-0000-4000-8000-000000000001";
const PS2 = "d1000000-0000-4000-8000-000000000002";
const PS_OTHER = "d1000000-0000-4000-8000-000000000003";
const LETTER1 = "e1000000-0000-4000-8000-000000000001";

const NOW = new Date("2026-12-01T05:30:00.000Z"); // 11:00 IST

function seed(): Record<string, Row[]> {
  return {
    employees: [
      {
        id: EMP,
        name: "Asha Rao",
        user_id: EMP_USER,
        offboarding_status: "settled_and_archived",
        deleted_at: null,
      },
      {
        id: OTHER,
        name: "Other",
        user_id: null,
        offboarding_status: "settled_and_archived",
        deleted_at: null,
      },
      {
        id: ACTIVE,
        name: "Current",
        user_id: null,
        offboarding_status: "active",
        deleted_at: null,
      },
    ],
    payslips: [
      {
        id: PS1,
        employee_id: EMP,
        pdf_url: `${EMP}/run-1.pdf`,
        period_start: "2026-05-01",
      },
      {
        id: PS2,
        employee_id: EMP,
        pdf_url: `${EMP}/run-2.pdf`,
        period_start: "2026-06-01",
      },
      {
        id: PS_OTHER,
        employee_id: OTHER,
        pdf_url: `${OTHER}/run-1.pdf`,
        period_start: "2026-05-01",
      },
    ],
    issued_letters: [
      {
        id: LETTER1,
        employee_id: EMP,
        letter_number: "REL/2026/014",
        document: {
          storage_path: `${EMP}/relieving-asha-rao.pdf`,
          employee_id: EMP,
        },
      },
    ],
    secure_document_links: [],
    fnf_settlements: [],
  };
}

function makeDb(
  initial: Record<string, Row[]> = seed(),
  opts: {
    missingTables?: string[];
    failingTables?: string[];
    storageFails?: boolean;
  } = {},
) {
  const failing = new Set(opts.failingTables ?? []);
  const tables: Record<string, Row[]> = structuredClone(initial);
  const signed: {
    bucket: string;
    path: string;
    seconds: number;
    download?: string;
  }[] = [];
  const rpcCalls: RpcCall[] = [];
  let nextId = 1;

  const matches = (row: Row, filters: Filter[]) =>
    filters.every((f) => {
      const v = row[f.field];
      switch (f.op) {
        case "eq":
          return v === f.val;
        case "neq":
          return v !== f.val;
        case "in":
          return (f.val as unknown[]).includes(v);
        case "is":
          return (v ?? null) === f.val;
        case "gt":
          return v != null && String(v) > String(f.val);
        case "lte":
          return v != null && String(v) <= String(f.val);
      }
    });

  function from(table: string) {
    let action: "select" | "insert" | "update" | "delete" = "select";
    let payload: Row | Row[] | null = null;
    const filters: Filter[] = [];
    const run = () => {
      if (opts.missingTables?.includes(table))
        return {
          data: null,
          error: {
            code: "42P01",
            message: `relation "public.${table}" does not exist`,
          },
        };
      if (failing.has(table))
        return {
          data: null,
          error: { code: "57014", message: "statement timeout" },
        };
      const rows = (tables[table] ??= []);
      if (action === "insert") {
        const list = (Array.isArray(payload) ? payload : [payload]).map(
          (r) => ({
            id: `00000000-0000-4000-8000-${String(nextId++).padStart(12, "0")}`,
            consumed_at: null,
            revoked_at: null,
            revoked_by: null,
            revoke_reason: null,
            ...structuredClone(r),
          }),
        );
        rows.push(...list);
        return { data: list.map((r: Row) => ({ ...r })), error: null };
      }
      const hit = rows.filter((r) => matches(r, filters));
      if (action === "select")
        return { data: hit.map((r) => ({ ...r })), error: null };
      if (action === "delete") {
        tables[table] = rows.filter((r) => !matches(r, filters));
        return { data: null, error: null };
      }
      for (const r of hit) Object.assign(r, structuredClone(payload));
      return { data: hit.map((r) => ({ id: r.id })), error: null };
    };
    const chain: FakeChain = {
      select: () => chain,
      insert: (p) => ((action = "insert"), (payload = p), chain),
      update: (p) => ((action = "update"), (payload = p), chain),
      delete: () => ((action = "delete"), chain),
      eq: (field: string, val: unknown) => (
        filters.push({ op: "eq", field, val }),
        chain
      ),
      neq: (field: string, val: unknown) => (
        filters.push({ op: "neq", field, val }),
        chain
      ),
      in: (field: string, val: unknown) => (
        filters.push({ op: "in", field, val }),
        chain
      ),
      is: (field: string, val: unknown) => (
        filters.push({ op: "is", field, val }),
        chain
      ),
      gt: (field: string, val: unknown) => (
        filters.push({ op: "gt", field, val }),
        chain
      ),
      lte: (field: string, val: unknown) => (
        filters.push({ op: "lte", field, val }),
        chain
      ),
      order: () => chain,
      maybeSingle: async () => {
        const r = run();
        return { data: r.data ? (r.data[0] ?? null) : null, error: r.error };
      },
      single: async () => {
        const r = run();
        return { data: r.data ? (r.data[0] ?? null) : null, error: r.error };
      },
      then: (resolve, reject) => Promise.resolve(run()).then(resolve, reject),
    };
    return chain;
  }

  const db = {
    from,
    failTable: (t: string) => failing.add(t),
    rpc: async (fn: string, args: unknown) => {
      rpcCalls.push({ fn, args });
      return { data: 0, error: null };
    },
    storage: {
      from: (bucket: string) => ({
        createSignedUrl: async (
          p: string,
          seconds: number,
          o?: { download?: string },
        ) => {
          if (opts.storageFails)
            return { data: null, error: { message: "nope" } };
          signed.push({
            bucket,
            path: p,
            seconds,
            ...(o?.download !== undefined ? { download: o.download } : {}),
          });
          return {
            data: {
              signedUrl: `https://storage.example/${bucket}/${p}?sig=x&exp=${seconds}`,
            },
            error: null,
          };
        },
      }),
    },
  };
  return { db, tables, signed, rpcCalls };
}

function auditSpy(fail = false) {
  const calls: CriticalAuditEntry[] = [];
  const fn = async (_db: unknown, entry: CriticalAuditEntry) => {
    if (fail) throw new Error("Could not record audit log: down");
    calls.push(entry);
  };
  return { fn, calls };
}

const fakeForm16 = async () => ({ bytes: new Uint8Array([37, 80, 68, 70]) });

async function issue(
  db: unknown,
  documents: unknown = [{ kind: "payslip", id: PS1 }],
  extra: Partial<{ expiresInDays: unknown; employeeId: string }> = {},
) {
  const audit = auditSpy();
  const res = await issueSecureDocumentLink(
    db,
    {
      employeeId: extra.employeeId ?? EMP,
      documents,
      expiresInDays: extra.expiresInDays,
      actorUserId: HR,
    },
    { audit: audit.fn, now: () => NOW },
  );
  return { res, audit };
}

/* ------------------------------------------------------------------ token */

describe("Secure Document Link token", () => {
  it("is 32 random bytes as 43 base64url characters, different every time", () => {
    const a = generateLinkToken();
    const b = generateLinkToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
    expect(isWellFormedToken(a)).toBe(true);
    expect(isWellFormedToken("short")).toBe(false);
    expect(isWellFormedToken(`${a}x`)).toBe(false);
    expect(isWellFormedToken(null)).toBe(false);
  });

  it("is stored only as a SHA-256 hash", async () => {
    const t = generateLinkToken();
    const h = await hashLinkToken(t);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).not.toContain(t);
    expect(await hashLinkToken(t)).toBe(h);
  });
});

describe("link input checks", () => {
  it("expiry defaults to 7 days, allows 1 to 30, refuses the rest", () => {
    expect(normaliseLinkDays(undefined)).toBe(DEFAULT_LINK_DAYS);
    expect(DEFAULT_LINK_DAYS).toBe(7);
    expect(normaliseLinkDays(30)).toBe(30);
    expect(() => normaliseLinkDays(31)).toThrow(LINK_BAD_EXPIRY);
    expect(() => normaliseLinkDays(0)).toThrow(LINK_BAD_EXPIRY);
    expect(() => normaliseLinkDays(2.5)).toThrow(LINK_BAD_EXPIRY);
  });

  it("needs an explicit list of payslips, Form 16 or letters, de-duplicated", () => {
    expect(() => normaliseLinkDocuments([])).toThrow();
    expect(() => normaliseLinkDocuments([{ kind: "bank", id: PS1 }])).toThrow();
    expect(() =>
      normaliseLinkDocuments([{ kind: "payslip", id: "1 OR 1=1" }]),
    ).toThrow();
    expect(() =>
      normaliseLinkDocuments([{ kind: "form16", financialYear: "2025-27" }]),
    ).toThrow();
    expect(
      normaliseLinkDocuments([
        { kind: "payslip", id: PS1 },
        { kind: "payslip", id: PS1 },
        { kind: "form16", financialYear: "2025-26" },
      ]),
    ).toEqual([
      { kind: "payslip", id: PS1 },
      { kind: "form16", financialYear: "2025-26" },
    ]);
  });
});

/* ------------------------------------------------------------------ issue */

describe("issueSecureDocumentLink", () => {
  it("stores the hash, never the token, and writes a critical audit row without it", async () => {
    const { db, tables } = makeDb();
    const { res, audit } = await issue(db, [
      { kind: "payslip", id: PS1 },
      { kind: "letter", id: LETTER1 },
      { kind: "form16", financialYear: "2025-26" },
    ]);
    expect(res.ok).toBe(true);
    expect(res.linkPath).toBe(`/api/public/document-link#${res.token}`);
    const row = tables["secure_document_links"]![0]!;
    expect(row["token_hash"]).toBe(await hashLinkToken(res.token));
    expect(JSON.stringify(tables)).not.toContain(res.token);
    expect(row["employee_id"]).toBe(EMP);
    expect(row["issued_by"]).toBe(HR);
    expect(row["expires_at"]).toBe("2026-12-08T05:30:00.000Z");
    expect(audit.calls).toHaveLength(1);
    expect(audit.calls[0].action).toBe("secure_document_link_issued");
    expect(audit.calls[0].actorUserId).toBe(HR);
    expect(JSON.stringify(audit.calls)).not.toContain(res.token);
    expect(JSON.stringify(audit.calls)).not.toContain(row["token_hash"]);
  });

  it("refuses a document that belongs to someone else", async () => {
    const { db, tables } = makeDb();
    await expect(
      issue(db, [{ kind: "payslip", id: PS_OTHER }]),
    ).rejects.toThrow(/does not belong/);
    expect(tables["secure_document_links"]).toHaveLength(0);
  });

  it("refuses a current employee and an anonymised record", async () => {
    const { db } = makeDb();
    await expect(
      issue(db, [{ kind: "form16", financialYear: "2025-26" }], {
        employeeId: ACTIVE,
      }),
    ).rejects.toThrow(LINK_NOT_FORMER);
    const s = seed();
    s["pii_anonymised_employees"] = [
      { employee_id: EMP, anonymised_at: "2026-11-01T00:00:00Z" },
    ];
    const { db: db2 } = makeDb(s);
    await expect(issue(db2)).rejects.toThrow(LINK_ANONYMISED);
  });

  it("before migration 0137 (no anonymised table) issuing still works", async () => {
    const { db } = makeDb(seed(), {
      missingTables: ["pii_anonymised_employees"],
    });
    const { res } = await issue(db);
    expect(res.token).toBeTruthy();
  });

  it("refuses to issue when the anonymised check itself fails", async () => {
    const { db } = makeDb(seed(), {
      failingTables: ["pii_anonymised_employees"],
    });
    await expect(issue(db)).rejects.toThrow(
      "Could not check this employee's record",
    );
  });

  it("refuses to hand over files when the anonymised check fails at use time", async () => {
    const { db, tables } = makeDb();
    const { res } = await issue(db);
    db.failTable("pii_anonymised_employees");
    const out = await redeemSecureDocumentLink(db, res.token, {
      audit: auditSpy().fn,
      now: () => NOW,
    });
    expect(out).toEqual({ ok: false, message: LINK_UNAVAILABLE });
    expect(tables["secure_document_links"]![0]!["consumed_at"]).toBeNull();
  });

  it("refuses more than 30 days", async () => {
    const { db } = makeDb();
    await expect(issue(db, undefined, { expiresInDays: 45 })).rejects.toThrow(
      LINK_BAD_EXPIRY,
    );
  });

  it("before migration 0131, issuing is refused with a plain message", async () => {
    const { db } = makeDb(seed(), { missingTables: ["secure_document_links"] });
    await expect(issue(db)).rejects.toThrow(LINK_NEEDS_MIGRATION);
  });

  it("removes the link when the audit row can't be written", async () => {
    const { db, tables } = makeDb();
    const audit = auditSpy(true);
    await expect(
      issueSecureDocumentLink(
        db,
        {
          employeeId: EMP,
          documents: [{ kind: "payslip", id: PS1 }],
          actorUserId: HR,
        },
        { audit: audit.fn, now: () => NOW },
      ),
    ).rejects.toThrow(/audit/);
    expect(tables["secure_document_links"]).toHaveLength(0);
  });

  it("needs a signed-in actor", async () => {
    const { db } = makeDb();
    await expect(
      issueSecureDocumentLink(db, {
        employeeId: EMP,
        documents: [{ kind: "payslip", id: PS1 }],
        actorUserId: "",
      }),
    ).rejects.toThrow(/Sign in/);
  });
});

describe("HR-only entry points", () => {
  const session = (allowed: boolean, calls: RpcCall[] = []) => ({
    userId: HR,
    supabase: {
      rpc: async (fn: string, args: unknown) => {
        calls.push({ fn, args });
        return { data: allowed, error: null };
      },
    },
  });

  it("refuse without people.offboard held company-wide: no row, no audit", async () => {
    const { db, tables } = makeDb();
    const audit = auditSpy();
    const calls: RpcCall[] = [];
    await expect(
      issueSecureDocumentLinkAsHr(
        session(false, calls),
        { employeeId: EMP, documents: [{ kind: "payslip", id: PS1 }] },
        { db, audit: audit.fn, now: () => NOW },
      ),
    ).rejects.toThrow(LINK_HR_ONLY);
    expect(calls).toEqual([
      { fn: "has_org_permission", args: { _perm: "people.offboard" } },
    ]);
    expect(tables["secure_document_links"]).toHaveLength(0);
    expect(audit.calls).toHaveLength(0);
    await expect(
      revokeSecureDocumentLinkAsHr(
        session(false),
        { linkId: PS1 },
        { db, audit: audit.fn },
      ),
    ).rejects.toThrow(LINK_HR_ONLY);
    await expect(
      listSecureDocumentLinksAsHr(session(false), EMP, { db }),
    ).rejects.toThrow(LINK_HR_ONLY);
  });

  it("take the actor from the session when allowed", async () => {
    const { db, tables } = makeDb();
    const audit = auditSpy();
    const res = await issueSecureDocumentLinkAsHr(
      session(true),
      { employeeId: EMP, documents: [{ kind: "payslip", id: PS1 }] },
      { db, audit: audit.fn, now: () => NOW },
    );
    expect(tables["secure_document_links"]![0]!["issued_by"]).toBe(HR);
    expect(audit.calls[0].actorUserId).toBe(HR);
    await revokeSecureDocumentLinkAsHr(
      session(true),
      { linkId: res.linkId },
      { db, audit: audit.fn, now: () => NOW },
    );
    expect(tables["secure_document_links"]![0]!["revoked_by"]).toBe(HR);
  });
});

/* ----------------------------------------------------------------- redeem */

describe("redeemSecureDocumentLink", () => {
  it("hands over short-lived signed URLs with generic names, then is used up", async () => {
    const { db, tables, signed } = makeDb();
    const { res } = await issue(db, [
      { kind: "payslip", id: PS1 },
      { kind: "letter", id: LETTER1 },
      { kind: "form16", financialYear: "2025-26" },
    ]);
    const audit = auditSpy();
    const out = await redeemSecureDocumentLink(db, res.token, {
      audit: audit.fn,
      now: () => new Date(NOW.getTime() + 3_600_000),
      renderForm16: fakeForm16,
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.files).toHaveLength(3);
    expect(signed.map((s) => s.bucket).sort()).toEqual([
      "employee-documents",
      "payslips",
    ]);
    expect(signed.every((s) => s.seconds <= 600)).toBe(true);
    // File names carry no person's name.
    for (const f of out.files) expect(f.fileName).not.toMatch(/asha|rao/i);
    expect(out.files.find((f) => "base64" in f)?.fileName).toBe(
      "Form16-2025-26.pdf",
    );
    expect(tables["secure_document_links"]![0]!["consumed_at"]).not.toBeNull();
    expect(audit.calls[0].action).toBe("secure_document_link_used");
    expect(audit.calls[0].actorUserId).toBe(EMP_USER);
    expect(JSON.stringify(audit.calls)).not.toContain(res.token);

    const again = await redeemSecureDocumentLink(db, res.token, {
      audit: audit.fn,
      now: () => NOW,
      renderForm16: fakeForm16,
    });
    expect(again).toEqual({ ok: false, message: LINK_UNAVAILABLE });
  });

  it("only one of two requests at the same moment gets the files", async () => {
    const { db } = makeDb();
    const { res } = await issue(db);
    const audit = auditSpy();
    const deps = { audit: audit.fn, now: () => NOW, renderForm16: fakeForm16 };
    const [a, b] = await Promise.all([
      redeemSecureDocumentLink(db, res.token, deps),
      redeemSecureDocumentLink(db, res.token, deps),
    ]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect(audit.calls).toHaveLength(1);
  });

  it("gives the same generic refusal for junk, unknown, expired and revoked links", async () => {
    const { db } = makeDb();
    const audit = auditSpy();
    const deps = { audit: audit.fn, renderForm16: fakeForm16 };
    const refused = { ok: false, message: LINK_UNAVAILABLE };

    expect(await redeemSecureDocumentLink(db, "not-a-token", deps)).toEqual(
      refused,
    );
    expect(
      await redeemSecureDocumentLink(db, generateLinkToken(), deps),
    ).toEqual(refused);

    const { res: expiring } = await issue(db, undefined, { expiresInDays: 1 });
    expect(
      await redeemSecureDocumentLink(db, expiring.token, {
        ...deps,
        now: () => new Date(NOW.getTime() + 2 * 86_400_000),
      }),
    ).toEqual(refused);

    const { res: revoked } = await issue(db);
    await revokeSecureDocumentLink(
      db,
      { linkId: revoked.linkId, actorUserId: HR2 },
      { audit: audit.fn, now: () => NOW },
    );
    expect(
      await redeemSecureDocumentLink(db, revoked.token, {
        ...deps,
        now: () => NOW,
      }),
    ).toEqual(refused);
  });

  it("refuses generically before migration 0131", async () => {
    const { db } = makeDb(seed(), { missingTables: ["secure_document_links"] });
    expect(await redeemSecureDocumentLink(db, generateLinkToken())).toEqual({
      ok: false,
      message: LINK_UNAVAILABLE,
    });
  });

  it("refuses once the record is anonymised, even with a good link", async () => {
    const { db, tables } = makeDb();
    const { res } = await issue(db);
    tables["pii_anonymised_employees"] = [
      { employee_id: EMP, anonymised_at: "2026-12-01T06:00:00Z" },
    ];
    const out = await redeemSecureDocumentLink(db, res.token, {
      audit: auditSpy().fn,
      now: () => NOW,
    });
    expect(out).toEqual({ ok: false, message: LINK_UNAVAILABLE });
    expect(tables["secure_document_links"]![0]!["consumed_at"]).toBeNull();
  });

  it("re-checks ownership: a document moved to someone else is not handed over", async () => {
    const { db, tables } = makeDb();
    const { res } = await issue(db, [
      { kind: "payslip", id: PS1 },
      { kind: "payslip", id: PS2 },
    ]);
    tables["payslips"]![1]!["employee_id"] = OTHER;
    const out = await redeemSecureDocumentLink(db, res.token, {
      audit: auditSpy().fn,
      now: () => NOW,
    });
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.files).toHaveLength(1);
      expect(out.unavailable).toBe(1);
    }
  });

  it("keeps the link unused when no file can be prepared, or the audit fails", async () => {
    const { db, tables } = makeDb(seed(), { storageFails: true });
    const { res } = await issue(db);
    expect(
      (
        await redeemSecureDocumentLink(db, res.token, {
          audit: auditSpy().fn,
          now: () => NOW,
        })
      ).ok,
    ).toBe(false);
    expect(tables["secure_document_links"]![0]!["consumed_at"]).toBeNull();

    const fresh = makeDb();
    const { res: r2 } = await issue(fresh.db);
    const out = await redeemSecureDocumentLink(fresh.db, r2.token, {
      audit: auditSpy(true).fn,
      now: () => NOW,
    });
    expect(out).toEqual({ ok: false, message: LINK_UNAVAILABLE });
    expect(
      fresh.tables["secure_document_links"]![0]!["consumed_at"],
    ).toBeNull();
  });
});

/* ----------------------------------------------------------------- revoke */

describe("revokeSecureDocumentLink", () => {
  it("revokes an open link with a critical audit row, and refuses a used one", async () => {
    const { db, tables } = makeDb();
    const { res } = await issue(db);
    const audit = auditSpy();
    await revokeSecureDocumentLink(
      db,
      {
        linkId: res.linkId,
        actorUserId: HR2,
        reason: "Sent to the wrong address",
      },
      { audit: audit.fn, now: () => NOW },
    );
    const row = tables["secure_document_links"]![0]!;
    expect(row["revoked_by"]).toBe(HR2);
    expect(audit.calls[0].action).toBe("secure_document_link_revoked");
    await expect(
      revokeSecureDocumentLink(
        db,
        { linkId: res.linkId, actorUserId: HR2 },
        { audit: audit.fn },
      ),
    ).rejects.toThrow(LINK_ALREADY_CLOSED);

    const { res: used } = await issue(db);
    await redeemSecureDocumentLink(db, used.token, {
      audit: audit.fn,
      now: () => NOW,
    });
    await expect(
      revokeSecureDocumentLink(
        db,
        { linkId: used.linkId, actorUserId: HR2 },
        { audit: audit.fn, now: () => NOW },
      ),
    ).rejects.toThrow(LINK_ALREADY_CLOSED);
  });

  it("undoes the revoke when the audit row can't be written", async () => {
    const { db, tables } = makeDb();
    const { res } = await issue(db);
    await expect(
      revokeSecureDocumentLink(
        db,
        { linkId: res.linkId, actorUserId: HR2 },
        { audit: auditSpy(true).fn, now: () => NOW },
      ),
    ).rejects.toThrow(/audit/);
    expect(tables["secure_document_links"]![0]!["revoked_at"]).toBeNull();
  });

  it("lists links for HR without the hash", async () => {
    const { db } = makeDb();
    await issue(db);
    const list = await listSecureDocumentLinks(db, EMP, NOW);
    expect(list.available).toBe(true);
    expect(list.links[0]!.state).toBe("open");
    expect(JSON.stringify(list)).not.toContain("token");
    const before = makeDb(seed(), { missingTables: ["secure_document_links"] });
    expect((await listSecureDocumentLinks(before.db, EMP)).available).toBe(
      false,
    );
  });
});

/* ------------------------------------------------------------------ pages */

describe("public pages", () => {
  it("the confirm page reads the token from the fragment and posts it; it never shows PII", () => {
    const html = renderConfirmPage();
    expect(html).toContain('method="post"');
    expect(html).toContain("location.hash");
    expect(html).toContain("noindex");
  });

  it("the files page escapes what it prints", () => {
    const html = renderFilesPage({
      ok: true,
      files: [
        {
          label: "<script>x</script>",
          fileName: "a.pdf",
          url: "https://s/x?a=1&b=2",
        },
      ],
      unavailable: 0,
      expiresInMinutes: 10,
    });
    expect(html).not.toContain("<script>x");
    expect(html).toContain("&amp;b=2");
  });

  it("the route never uses a link on GET and logs nothing about the request", () => {
    const src = fs.readFileSync(
      path.join(
        import.meta.dir,
        "../../src/routes/api/public/document-link.ts",
      ),
      "utf8",
    );
    const get = src.slice(src.indexOf("GET:"), src.indexOf("POST:"));
    expect(get).not.toContain("redeemSecureDocumentLink");
    expect(src).not.toMatch(/console\./);
  });

  it("migration 0131 keeps the table away from browsers", () => {
    const sql = fs.readFileSync(
      path.join(
        import.meta.dir,
        "../../drizzle/migrations/0131_secure_document_link.sql",
      ),
      "utf8",
    );
    expect(sql).toContain(
      "ALTER TABLE public.secure_document_links ENABLE ROW LEVEL SECURITY",
    );
    expect(sql).toContain(
      "REVOKE ALL ON public.secure_document_links FROM PUBLIC, anon, authenticated",
    );
    expect(sql).not.toMatch(/CREATE POLICY[^;]*secure_document_links/);
    expect(sql).toMatch(/token_hash ~ '\^\[0-9a-f\]\{64\}\$'/);
  });
});

/* ---------------------------------------------------------- Notice Buyout */

function settlement(extra: Row = {}): Row & { id: string } {
  return {
    id: "f0000000-0000-4000-8000-000000000001",
    employee_id: EMP,
    status: "draft",
    notice_shortfall_days: 10,
    notice_recovery_amount: 15000,
    notice_waived: false,
    notice_buyout_approved_by: null,
    notice_buyout_approved_at: null,
    notice_buyout_reason: null,
    notice_buyout_approved_amount: null,
    ...extra,
  };
}

describe("Notice Buyout approval", () => {
  it("is called Notice Buyout", () => {
    expect(NOTICE_BUYOUT_LABEL).toBe("Notice Buyout");
  });

  it("blocks finalising until approved for the current amount", () => {
    expect(noticeBuyoutApprovalProblem(settlement())).toBe(
      NOTICE_BUYOUT_NOT_APPROVED,
    );
    expect(() => assertNoticeBuyoutApproved(settlement())).toThrow(
      NOTICE_BUYOUT_NOT_APPROVED,
    );
    const approved = settlement({
      notice_buyout_approved_by: HR,
      notice_buyout_approved_at: "2026-12-01T05:30:00Z",
      notice_buyout_reason: "Joining date at new employer",
      notice_buyout_approved_amount: 15000,
    });
    expect(noticeBuyoutApprovalProblem(approved)).toBeNull();
    expect(
      noticeBuyoutApprovalProblem({
        ...approved,
        notice_recovery_amount: 16000,
      }),
    ).toBe(NOTICE_BUYOUT_APPROVAL_STALE);
    // No shortfall, or waived: nothing to approve.
    expect(
      noticeBuyoutApprovalProblem(settlement({ notice_recovery_amount: 0 })),
    ).toBeNull();
    expect(
      noticeBuyoutApprovalProblem(settlement({ notice_waived: true })),
    ).toBeNull();
  });

  it("before migration 0131 nothing is blocked", () => {
    const pre: Row = settlement();
    delete pre["notice_buyout_approved_by"];
    delete pre["notice_buyout_approved_at"];
    delete pre["notice_buyout_reason"];
    delete pre["notice_buyout_approved_amount"];
    expect(noticeBuyoutApprovalProblem(pre)).toBeNull();
  });

  it("records who approved, when and why, with a critical audit row", async () => {
    const { db, tables } = makeDb({
      ...seed(),
      fnf_settlements: [settlement()],
    });
    const audit = auditSpy();
    const out = await recordNoticeBuyoutApproval(
      db,
      {
        settlementId: settlement()["id"],
        reason: "Early release agreed",
        actorUserId: HR,
      },
      audit.fn,
      () => NOW,
    );
    expect(out.approvedAmount).toBe(15000);
    const row = tables["fnf_settlements"]![0]!;
    expect(row["notice_buyout_approved_by"]).toBe(HR);
    expect(row["notice_buyout_approved_at"]).toBe(NOW.toISOString());
    expect(row["notice_buyout_reason"]).toBe("Early release agreed");
    expect(noticeBuyoutApprovalProblem(row)).toBeNull();
    expect(audit.calls[0].action).toBe("notice_buyout_approved");
  });

  it("refuses without a reason, before the migration, or with nothing to approve", async () => {
    const id = settlement()["id"];
    const { db } = makeDb({ ...seed(), fnf_settlements: [settlement()] });
    await expect(
      recordNoticeBuyoutApproval(
        db,
        { settlementId: id, reason: "ok", actorUserId: HR },
        auditSpy().fn,
      ),
    ).rejects.toThrow(NOTICE_BUYOUT_REASON_REQUIRED);

    const pre: Row = {
      id,
      employee_id: EMP,
      status: "draft",
      notice_recovery_amount: 100,
      notice_waived: false,
    };
    const { db: dbPre } = makeDb({ ...seed(), fnf_settlements: [pre] });
    await expect(
      recordNoticeBuyoutApproval(
        dbPre,
        { settlementId: id, reason: "Agreed early", actorUserId: HR },
        auditSpy().fn,
      ),
    ).rejects.toThrow(NOTICE_BUYOUT_NEEDS_MIGRATION);

    const { db: dbWaived } = makeDb({
      ...seed(),
      fnf_settlements: [settlement({ notice_waived: true })],
    });
    await expect(
      recordNoticeBuyoutApproval(
        dbWaived,
        { settlementId: id, reason: "Agreed early", actorUserId: HR },
        auditSpy().fn,
      ),
    ).rejects.toThrow(NOTICE_BUYOUT_NOTHING_TO_APPROVE);
  });

  it("undoes the approval when the audit row can't be written", async () => {
    const { db, tables } = makeDb({
      ...seed(),
      fnf_settlements: [settlement()],
    });
    await expect(
      recordNoticeBuyoutApproval(
        db,
        {
          settlementId: settlement()["id"],
          reason: "Early release agreed",
          actorUserId: HR,
        },
        auditSpy(true).fn,
      ),
    ).rejects.toThrow(/audit/);
    expect(
      tables["fnf_settlements"]![0]!["notice_buyout_approved_at"],
    ).toBeNull();
  });

  it("migration 0131 adds the approval columns without a trigger that would block finalising early", () => {
    const sql = fs.readFileSync(
      path.join(
        import.meta.dir,
        "../../drizzle/migrations/0131_secure_document_link.sql",
      ),
      "utf8",
    );
    expect(sql).toContain(
      "ADD COLUMN IF NOT EXISTS notice_buyout_approved_at timestamptz",
    );
    expect(sql).not.toMatch(/CREATE TRIGGER[^;]*ON public\.fnf_settlements/);
    expect(sql).toContain("CHECK (status IN ('draft', 'settled'))");
  });
});

/* ------------------------------------------------------- asset re-sync */

describe("asset clearances re-sync when the clearance window opens", () => {
  it("calls sync_asset_clearances for each person moved out of the notice period", async () => {
    const s = seed();
    s["employees"] = [
      {
        id: EMP,
        name: "A",
        offboarding_status: "notice_period",
        last_working_day: "2026-11-30",
      },
      {
        id: OTHER,
        name: "B",
        offboarding_status: "notice_period",
        last_working_day: "2026-12-20",
      },
    ];
    s["user_roles"] = [];
    const { db, rpcCalls } = makeDb(s);
    const out = await advanceNoticePeriodEmployees(db, "2026-12-01");
    expect(out.advanced).toBe(1);
    expect(out.assetSyncFailed).toBe(0);
    expect(rpcCalls).toEqual([
      { fn: "sync_asset_clearances", args: { _employee: EMP } },
    ]);
  });
});
