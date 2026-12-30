/**
 * AUTH-08 Two-Step Sign-In recovery (migration 0146): backup codes and the HR reset.
 * Pure helpers, the actions against an in-memory table double, and text checks on the migration
 * and the server-function guards.
 */
import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";

import {
  ALREADY_TWO_STEP,
  BACKUP_CODE_COUNT,
  FEATURE_NOT_READY_PREFIX,
  MAX_FAILED_ATTEMPTS,
  MFA_RECOVERY_NOT_READY,
  NEED_TWO_STEP_SESSION,
  RESET_NO_LOGIN,
  RESET_OWN_REFUSED,
  TOO_MANY_BACKUP_TRIES,
  WRONG_BACKUP_CODE,
  backupCodesRemainingCore,
  findMatchingCode,
  generateBackupCodes,
  generateBackupCodesCore,
  hashBackupCode,
  isRateLimited,
  normalizeBackupCode,
  redeemBackupCodeCore,
  resetEmployeeMfaCore,
  type AdminMfaApi,
} from "@/lib/mfa-recovery.server";
import {
  FEATURE_NOT_READY_PREFIX as CLIENT_PREFIX,
  featureNotReadyText,
  isFeatureNotReady,
} from "@/lib/mfa-recovery.functions";

const root = path.resolve(import.meta.dir, "../..");
const read = (rel: string) =>
  fs.readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n");
const M146 = read("drizzle/migrations/0146_mfa_backup_codes.sql");

/* ------------------------------------------------------------ table double */

type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;

/** Enough of the PostgREST builder for mfa-recovery.server.ts. Missing tables answer 42P01. */
function fakeDb(
  tables: Tables,
  opts: { missing?: string[]; failInsert?: string[] } = {},
) {
  let nextId = 1;
  const audits: Row[] = [];
  function from(table: string) {
    if (table === "audit_logs") {
      return {
        insert: async (row: Row) => {
          audits.push(row);
          return { error: null };
        },
      };
    }
    const filters: ((r: Row) => boolean)[] = [];
    let op: "select" | "insert" | "update" | "delete" = "select";
    let values: Row | Row[] = {};
    let head = false;
    let returning = false;
    const builder: any = {
      select(_cols?: string, o?: { head?: boolean }) {
        if (op === "select") head = !!o?.head;
        else returning = true;
        return builder;
      },
      insert(v: Row | Row[]) {
        op = "insert";
        values = v;
        return builder;
      },
      update(v: Row) {
        op = "update";
        values = v;
        return builder;
      },
      delete() {
        op = "delete";
        return builder;
      },
      eq(c: string, v: unknown) {
        filters.push((r) => r[c] === v);
        return builder;
      },
      is(c: string, v: unknown) {
        filters.push((r) => (r[c] ?? null) === v);
        return builder;
      },
      gte(c: string, v: string) {
        filters.push((r) => String(r[c]) >= v);
        return builder;
      },
      lt(c: string, v: string) {
        filters.push((r) => String(r[c]) < v);
        return builder;
      },
      in(c: string, list: unknown[]) {
        filters.push((r) => list.includes(r[c]));
        return builder;
      },
      not(c: string, _o: string, list: string) {
        const ids = list.replace(/[()]/g, "").split(",");
        filters.push((r) => !ids.includes(String(r[c])));
        return builder;
      },
      limit() {
        return builder;
      },
      maybeSingle() {
        return run().then((res) => ({
          data: (res.data as Row[] | null)?.[0] ?? null,
          error: res.error,
        }));
      },
      then(resolve: (v: unknown) => void, reject: (e: unknown) => void) {
        return run().then(resolve, reject);
      },
    };
    async function run(): Promise<{
      data: unknown;
      error: { code: string; message: string } | null;
      count?: number;
    }> {
      if (opts.missing?.includes(table))
        return {
          data: null,
          error: {
            code: "42P01",
            message: `relation "public.${table}" does not exist`,
          },
        };
      if (op === "insert" && opts.failInsert?.includes(table))
        return {
          data: null,
          error: { code: "XX000", message: "write failed" },
        };
      const rows = (tables[table] ??= []);
      const match = (r: Row) => filters.every((f) => f(r));
      if (op === "insert") {
        const list = (Array.isArray(values) ? values : [values]).map((v) => ({
          id: `id-${nextId++}`,
          created_at: new Date().toISOString(),
          used_at: null,
          ...v,
        }));
        rows.push(...list);
        return { data: returning ? list : null, error: null };
      }
      if (op === "update") {
        const hit = rows.filter(match);
        for (const r of hit) Object.assign(r, values);
        return { data: returning ? hit : null, error: null };
      }
      if (op === "delete") {
        tables[table] = rows.filter((r) => !match(r));
        return { data: null, error: null };
      }
      const hit = rows.filter(match);
      return { data: head ? null : hit, error: null, count: hit.length };
    }
    return builder;
  }
  return { db: { from } as any, audits, tables };
}

function fakeMfa(
  factors: { id: string; factor_type: string }[],
  opts: { failDelete?: boolean } = {},
) {
  const deleted: string[] = [];
  const mfa: AdminMfaApi = {
    listFactors: async () => ({ data: { factors }, error: null }),
    deleteFactor: async ({ id }) => {
      if (opts.failDelete) return { error: { message: "down" } };
      deleted.push(id);
      return { error: null };
    },
  };
  return { mfa, deleted };
}

const USER = "user-1";
const AAL1 = { aal: "aal1" };
const AAL2 = { aal: "aal2" };

/* ------------------------------------------------------------ helpers */

describe("backup code helpers", () => {
  it("makes ten different codes, XXXX-XXXX-XXXX, from unambiguous characters", () => {
    const codes = generateBackupCodes();
    expect(codes).toHaveLength(BACKUP_CODE_COUNT);
    expect(new Set(codes).size).toBe(BACKUP_CODE_COUNT);
    for (const c of codes)
      expect(c).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){2}$/);
  });

  it("reads typed codes forgivingly: case, spaces, dashes, O for 0, I and L for 1", () => {
    expect(normalizeBackupCode(" abcd-efgh-jk0o ")).toBe("ABCDEFGHJK00");
    expect(normalizeBackupCode("ilIL 2345 6789")).toBe("111123456789");
    expect(normalizeBackupCode("too-short")).toBeNull();
    expect(normalizeBackupCode("UUUU-UUUU-UUUU")).toBeNull();
    expect(normalizeBackupCode(42)).toBeNull();
  });

  it("hashes per person, in the format the table's check allows", () => {
    const a = hashBackupCode("user-a", "ABCDEFGHJK00");
    const b = hashBackupCode("user-b", "ABCDEFGHJK00");
    expect(a).not.toBe(b);
    expect(a).toMatch(/^sha256\$[0-9a-f]{64}$/);
    expect(M146).toContain("code_hash ~ '^sha256\\$[0-9a-f]{64}$'");
  });

  it("finds the matching row without stopping early", () => {
    const rows = [
      { id: "r1", code_hash: hashBackupCode(USER, "AAAAAAAAAAAA") },
      { id: "r2", code_hash: hashBackupCode(USER, "BBBBBBBBBBBB") },
    ];
    expect(findMatchingCode(hashBackupCode(USER, "BBBBBBBBBBBB"), rows)).toBe(
      "r2",
    );
    expect(
      findMatchingCode(hashBackupCode(USER, "CCCCCCCCCCCC"), rows),
    ).toBeNull();
    expect(findMatchingCode("short", rows)).toBeNull();
    const src = read("src/lib/mfa-recovery.server.ts");
    expect(src).toContain("timingSafeEqual(stored, candidate)");
  });

  it("allows five wrong codes, then makes people wait", () => {
    expect(isRateLimited(MAX_FAILED_ATTEMPTS - 1)).toBe(false);
    expect(isRateLimited(MAX_FAILED_ATTEMPTS)).toBe(true);
  });

  it("the FEATURE_NOT_READY prefix is the same on server and client", () => {
    expect(FEATURE_NOT_READY_PREFIX).toBe("FEATURE_NOT_READY:");
    expect(CLIENT_PREFIX).toBe(FEATURE_NOT_READY_PREFIX);
    expect(MFA_RECOVERY_NOT_READY.startsWith(FEATURE_NOT_READY_PREFIX)).toBe(
      true,
    );
    const error = new Error(MFA_RECOVERY_NOT_READY);
    expect(isFeatureNotReady(error)).toBe(true);
    expect(featureNotReadyText(error).startsWith("Backup codes")).toBe(true);
    expect(isFeatureNotReady(new Error("Other"))).toBe(false);
  });
});

/* ------------------------------------------------------------ actions */

describe("generate", () => {
  it("needs an aal2 session", async () => {
    const { db } = fakeDb({});
    await expect(
      generateBackupCodesCore({ userId: USER, claims: AAL1 }, { db }),
    ).rejects.toThrow(NEED_TWO_STEP_SESSION);
  });

  it("stores only hashes, replaces the old set and audits", async () => {
    const { db, tables, audits } = fakeDb({
      mfa_backup_codes: [
        {
          id: "old",
          user_id: USER,
          code_hash: "x",
          created_at: "2026-01-01T00:00:00.000Z",
        },
      ],
    });
    const { codes } = await generateBackupCodesCore(
      { userId: USER, claims: AAL2 },
      { db },
    );
    const stored = tables.mfa_backup_codes!;
    expect(stored).toHaveLength(BACKUP_CODE_COUNT);
    expect(stored.some((r) => r.id === "old")).toBe(false);
    for (const code of codes)
      expect(stored.some((r) => r.code_hash === code)).toBe(false);
    expect(tables.mfa_recovery_events?.[0]?.event).toBe("codes_generated");
    expect(audits[0]?.action).toBe("mfa_backup_codes_generated");
  });

  it("keeps the old codes if the history row can't be written", async () => {
    const { db, tables } = fakeDb(
      {
        mfa_backup_codes: [
          {
            id: "old",
            user_id: USER,
            code_hash: "x",
            created_at: "2026-01-01T00:00:00.000Z",
          },
        ],
      },
      { failInsert: ["mfa_recovery_events"] },
    );
    await expect(
      generateBackupCodesCore({ userId: USER, claims: AAL2 }, { db }),
    ).rejects.toThrow();
    const stored = tables.mfa_backup_codes!;
    expect(stored.map((r) => r.id)).toEqual(["old"]);
  });

  it("removes only codes older than the new set, so two tabs can't wipe each other", () => {
    const src = read("src/lib/mfa-recovery.server.ts");
    const fn = src.slice(
      src.indexOf("export async function generateBackupCodesCore"),
    );
    expect(fn.indexOf("recordCriticalAudit")).toBeLessThan(
      fn.indexOf('remove.lt("created_at", cutoff)'),
    );
  });

  it("before 0146 says FEATURE_NOT_READY and writes nothing", async () => {
    const { db, tables } = fakeDb({}, { missing: ["mfa_backup_codes"] });
    await expect(
      generateBackupCodesCore({ userId: USER, claims: AAL2 }, { db }),
    ).rejects.toThrow(MFA_RECOVERY_NOT_READY);
    expect(tables.mfa_recovery_events ?? []).toHaveLength(0);
  });
});

describe("redeem", () => {
  async function withCodes() {
    const fake = fakeDb({});
    const { codes } = await generateBackupCodesCore(
      { userId: USER, claims: AAL2 },
      { db: fake.db },
    );
    return { ...fake, codes };
  }

  it("is refused for a session that already passed two-step", async () => {
    const { db, codes } = await withCodes();
    const { mfa } = fakeMfa([]);
    await expect(
      redeemBackupCodeCore(
        { userId: USER, claims: AAL2, code: codes[0]! },
        { db, mfa },
      ),
    ).rejects.toThrow(ALREADY_TWO_STEP);
  });

  it("spends the code, removes the authenticator app and audits", async () => {
    const { db, codes, tables, audits } = await withCodes();
    const { mfa, deleted } = fakeMfa([
      { id: "f1", factor_type: "totp" },
      { id: "p1", factor_type: "phone" },
    ]);
    const result = await redeemBackupCodeCore(
      { userId: USER, claims: AAL1, code: codes[3]!.toLowerCase() },
      { db, mfa },
    );
    expect(result).toEqual({
      factorsRemoved: 1,
      remaining: BACKUP_CODE_COUNT - 1,
    });
    expect(deleted).toEqual(["f1"]);
    expect(audits.map((a) => a.action)).toContain("mfa_backup_code_redeemed");
    expect(
      tables.mfa_recovery_events!.some((e) => e.event === "code_redeemed"),
    ).toBe(true);
    // The same code can't be used twice.
    await expect(
      redeemBackupCodeCore(
        { userId: USER, claims: AAL1, code: codes[3]! },
        { db, mfa },
      ),
    ).rejects.toThrow(WRONG_BACKUP_CODE);
  });

  it("a wrong code is recorded, and too many wait", async () => {
    const { db, tables } = await withCodes();
    const { mfa, deleted } = fakeMfa([{ id: "f1", factor_type: "totp" }]);
    for (let i = 0; i < MAX_FAILED_ATTEMPTS; i++) {
      await expect(
        redeemBackupCodeCore(
          { userId: USER, claims: AAL1, code: "AAAA-AAAA-AAAA" },
          { db, mfa },
        ),
      ).rejects.toThrow(WRONG_BACKUP_CODE);
    }
    expect(
      tables.mfa_recovery_events!.filter((e) => e.event === "code_failed"),
    ).toHaveLength(MAX_FAILED_ATTEMPTS);
    await expect(
      redeemBackupCodeCore(
        { userId: USER, claims: AAL1, code: "AAAA-AAAA-AAAA" },
        { db, mfa },
      ),
    ).rejects.toThrow(TOO_MANY_BACKUP_TRIES);
    expect(deleted).toEqual([]);
  });

  it("gives the code back when the authenticator app can't be removed", async () => {
    const { db, codes, tables } = await withCodes();
    const { mfa } = fakeMfa([{ id: "f1", factor_type: "totp" }], {
      failDelete: true,
    });
    await expect(
      redeemBackupCodeCore(
        { userId: USER, claims: AAL1, code: codes[0]! },
        { db, mfa },
      ),
    ).rejects.toThrow(/Nothing was changed/);
    expect(tables.mfa_backup_codes!.every((r) => r.used_at === null)).toBe(
      true,
    );
  });

  it("counts what is left", async () => {
    const { db } = await withCodes();
    expect(await backupCodesRemainingCore({ userId: USER }, { db })).toEqual({
      remaining: BACKUP_CODE_COUNT,
    });
  });
});

describe("HR reset", () => {
  const employees = [
    { id: "emp-me", user_id: "hr-user" },
    { id: "emp-2", user_id: "user-2" },
    { id: "emp-new", user_id: null },
  ];

  it("refuses the caller's own account", async () => {
    const { db } = fakeDb({ employees });
    const { mfa, deleted } = fakeMfa([{ id: "f1", factor_type: "totp" }]);
    await expect(
      resetEmployeeMfaCore(
        { actorUserId: "hr-user", employeeId: "emp-me" },
        { db, mfa },
      ),
    ).rejects.toThrow(RESET_OWN_REFUSED);
    expect(deleted).toEqual([]);
  });

  it("refuses someone who has never signed in", async () => {
    const { db } = fakeDb({ employees });
    const { mfa } = fakeMfa([]);
    await expect(
      resetEmployeeMfaCore(
        { actorUserId: "hr-user", employeeId: "emp-new" },
        { db, mfa },
      ),
    ).rejects.toThrow(RESET_NO_LOGIN);
  });

  it("before 0146 changes nothing", async () => {
    const { db } = fakeDb({ employees }, { missing: ["mfa_recovery_events"] });
    const { mfa, deleted } = fakeMfa([{ id: "f1", factor_type: "totp" }]);
    await expect(
      resetEmployeeMfaCore(
        { actorUserId: "hr-user", employeeId: "emp-2" },
        { db, mfa },
      ),
    ).rejects.toThrow(MFA_RECOVERY_NOT_READY);
    expect(deleted).toEqual([]);
  });

  it("removes their app and codes, audits and tells them", async () => {
    const { db, tables, audits } = fakeDb({
      employees,
      mfa_backup_codes: [
        { id: "c1", user_id: "user-2", code_hash: "x", used_at: null },
        { id: "c2", user_id: "other", code_hash: "y", used_at: null },
      ],
    });
    const { mfa, deleted } = fakeMfa([{ id: "f9", factor_type: "totp" }]);
    const sent: { userId: string; type: string }[] = [];
    const result = await resetEmployeeMfaCore(
      { actorUserId: "hr-user", employeeId: "emp-2" },
      {
        db,
        mfa,
        notify: async (_db, rows) => {
          sent.push(...rows);
        },
      },
    );
    expect(result).toEqual({ factorsRemoved: 1 });
    expect(deleted).toEqual(["f9"]);
    expect(tables.mfa_backup_codes!.map((r) => r.id)).toEqual(["c2"]);
    expect(audits[0]).toMatchObject({
      action: "mfa_reset_by_admin",
      actor_user_id: "hr-user",
      entity_id: "emp-2",
    });
    expect(tables.mfa_recovery_events![0]).toMatchObject({
      event: "reset_by_admin",
      user_id: "user-2",
      actor_user_id: "hr-user",
    });
    expect(sent).toEqual([
      expect.objectContaining({ userId: "user-2", type: "mfa_reset" }),
    ]);
  });
});

/* ------------------------------------------------------------ migration and guards */

describe("migration 0146", () => {
  it("is the only migration numbered 0146", () => {
    const files = fs
      .readdirSync(path.join(root, "drizzle/migrations"))
      .filter((f) => f.startsWith("0146_"));
    expect(files).toEqual(["0146_mfa_backup_codes.sql"]);
  });

  it("stores hashes only, with RLS on and no browser access", () => {
    expect(M146).toContain(
      "CREATE TABLE IF NOT EXISTS public.mfa_backup_codes",
    );
    expect(M146).toContain("code_hash text NOT NULL");
    expect(M146).toContain("used_at timestamptz");
    expect(M146).not.toMatch(/\bcode text\b/);
    for (const table of ["mfa_backup_codes", "mfa_recovery_events"]) {
      expect(M146).toContain(
        `ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;`,
      );
      expect(M146).toContain(
        `REVOKE ALL ON public.${table} FROM PUBLIC, anon, authenticated;`,
      );
    }
    expect(M146).not.toContain("CREATE POLICY");
    expect(M146).not.toMatch(/GRANT [^;]* TO authenticated/);
  });

  it("keeps an append-only recovery history", () => {
    expect(M146).toContain(
      "CREATE TABLE IF NOT EXISTS public.mfa_recovery_events",
    );
    expect(M146).toContain(
      "event IN ('codes_generated', 'code_redeemed', 'code_failed', 'reset_by_admin')",
    );
    expect(M146).toContain(
      "BEFORE UPDATE OR DELETE ON public.mfa_recovery_events",
    );
    expect(M146).toContain("BEFORE TRUNCATE ON public.mfa_recovery_events");
    expect(M146).toContain(
      "REVOKE ALL ON public.mfa_recovery_events FROM service_role;",
    );
    expect(M146).toContain(
      "GRANT SELECT, INSERT ON public.mfa_recovery_events TO service_role;",
    );
  });
});

describe("server-function guards", () => {
  const fns = read("src/lib/mfa-recovery.functions.ts");
  const fn = (name: string) => {
    const start = fns.indexOf(`export const ${name}`);
    expect(start, name).toBeGreaterThan(-1);
    const next = fns.indexOf("\nexport const ", start + 1);
    return fns.slice(start, next === -1 ? undefined : next);
  };

  it("every function needs a signed-in user", () => {
    for (const name of [
      "generateMfaBackupCodes",
      "mfaBackupCodesRemaining",
      "resetEmployeeMfa",
    ])
      expect(fn(name)).toContain(".middleware([requireSupabaseAuth])");
    // Signed in but before the code: the person has no authenticator app to give one from.
    expect(fn("redeemMfaBackupCode")).toContain(
      ".middleware([requireSignedIn])",
    );
  });

  it("generate passes the verified claims, so the core can require aal2", () => {
    expect(fn("generateMfaBackupCodes")).toContain("claims: context.claims");
  });

  it("redeem has no two-step gate: it exists for people who can't pass one", () => {
    expect(fn("redeemMfaBackupCode")).not.toContain("requireTwoStepSession");
  });

  it("reset needs two-step, roles.assign at company scope, and audits", () => {
    const reset = fn("resetEmployeeMfa");
    expect(reset).toContain("requireTwoStepSession(context)");
    expect(reset).toContain(
      'requireOrgPermission(context.supabase, "roles.assign", RESET_DENIED)',
    );
    const src = read("src/lib/mfa-recovery.server.ts");
    expect(src).toContain('action: "mfa_reset_by_admin"');
    expect(src).toContain("recordCriticalAudit(");
  });
});
