import { setDefaultTimeout } from "bun:test";

import { describe, it, expect, beforeEach, afterEach, spyOn } from "bun:test";

import { dbError, toUserMessage } from "../../src/lib/user-message";
import * as serverUtils from "../../src/lib/server-utils.server";
import { fetchAll } from "../../src/lib/fetch-all";
import { Linter } from "eslint";

// This file reads many source files (or runs a linter); on a busy machine that can take
// longer than the default 5 s per test.
setDefaultTimeout(30_000);

// eslint.config.js is plain JS with no declaration file, so importing it by a literal path fails typecheck.
// A variable specifier keeps TypeScript from resolving it; the module is still loaded at runtime.
const eslintConfigPath = "../../eslint.config.js";
const eslintConfig: unknown = (await import(eslintConfigPath)).default;

const RAW_UNIQUE =
  'duplicate key value violates unique constraint "employees_code_key"';

describe("dbError (REM-035, SRV-33)", () => {
  let errorSpy: ReturnType<typeof spyOn>;

  beforeEach(() => {
    errorSpy = spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    errorSpy.mockRestore();
  });

  it("maps 23505 to a fixed user-safe message", () => {
    const err = dbError({ code: "23505", message: RAW_UNIQUE }, "Fallback.");
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toBe("This record already exists.");
  });

  it("maps the other known Postgres and PostgREST codes", () => {
    expect(dbError({ code: "23P01" }, "Fallback.").message).toBe(
      "This conflicts with an existing record.",
    );
    expect(dbError({ code: "23503" }, "Fallback.").message).toBe(
      "This record is linked to other data and cannot be changed.",
    );
    expect(dbError({ code: "42501" }, "Fallback.").message).toBe(
      "You are not allowed to do this.",
    );
    expect(dbError({ code: "PGRST116" }, "Fallback.").message).toBe(
      "Not found.",
    );
  });

  it("uses the caller fallback for an unknown code", () => {
    const err = dbError(
      { code: "XX999", message: RAW_UNIQUE },
      "Could not save.",
    );
    expect(err.message).toBe("Could not save.");
  });

  it("uses the caller fallback when there is no error code", () => {
    expect(dbError({ message: RAW_UNIQUE }, "Could not save.").message).toBe(
      "Could not save.",
    );
    expect(dbError(null, "Could not save.").message).toBe("Could not save.");
    expect(dbError(undefined, "Could not save.").message).toBe(
      "Could not save.",
    );
  });

  it("never returns raw database text, constraint or column names", () => {
    const err = dbError({ code: "23505", message: RAW_UNIQUE }, "Fallback.");
    expect(err.message).not.toContain("duplicate key");
    expect(err.message).not.toContain("violates");
    expect(err.message).not.toContain("employees_code_key");
  });

  it("keeps the raw code and message server-side in console.error", () => {
    dbError({ code: "23505", message: RAW_UNIQUE }, "Fallback.");
    expect(errorSpy).toHaveBeenCalled();
    const logged = errorSpy.mock.calls.flat().map(String).join("\n");
    expect(logged).toContain("23505");
    expect(logged).toContain("employees_code_key");
  });

  it("falls back for codes that name inherited object properties", () => {
    for (const code of [
      "constructor",
      "toString",
      "__proto__",
      "hasOwnProperty",
    ]) {
      const err = dbError({ code }, "Could not save.");
      expect(err.message).toBe("Could not save.");
    }
  });

  it("attaches no enumerable properties that could cross the server-function boundary", () => {
    const err = dbError({ code: "23505", message: RAW_UNIQUE }, "Fallback.");
    expect(Object.keys(err)).toEqual([]);
    expect((err as { cause?: unknown }).cause).toBeUndefined();
  });
});

describe("toUserMessage (REM-035, FE-47)", () => {
  it("passes through an application message that is not database text", () => {
    expect(
      toUserMessage(
        new Error("Start date must be before end date."),
        "Fallback.",
      ),
    ).toBe("Start date must be before end date.");
  });

  it("asks the person to sign in again when the server refuses the session", () => {
    const signIn = "Your session has expired. Please sign in again.";
    expect(
      toUserMessage(new Error("Unauthorized: Invalid token"), "Fallback."),
    ).toBe(signIn);
    expect(
      toUserMessage(
        "Unauthorized: No authorization header provided",
        "Fallback.",
      ),
    ).toBe(signIn);
  });

  it("replaces raw Postgres text with the fallback", () => {
    expect(toUserMessage(new Error(RAW_UNIQUE), "Could not save.")).toBe(
      "Could not save.",
    );
    expect(
      toUserMessage(
        new Error(
          'null value in column "name" of relation "employees" violates not-null constraint',
        ),
        "Could not save.",
      ),
    ).toBe("Could not save.");
    expect(
      toUserMessage(
        new Error("permission denied for table payslips"),
        "Fallback.",
      ),
    ).toBe("Fallback.");
    expect(
      toUserMessage(
        new Error("PGRST204: Could not find the column"),
        "Fallback.",
      ),
    ).toBe("Fallback.");
  });

  it("maps a PostgREST-shaped object by its code", () => {
    expect(
      toUserMessage({ code: "23505", message: RAW_UNIQUE }, "Fallback."),
    ).toBe("This record already exists.");
  });

  it("accepts a plain string as the message", () => {
    expect(toUserMessage("Leave balance is insufficient.", "Fallback.")).toBe(
      "Leave balance is insufficient.",
    );
    expect(toUserMessage(RAW_UNIQUE, "Fallback.")).toBe("Fallback.");
  });

  it("keeps application messages that only share a word with database text", () => {
    expect(
      toUserMessage(
        new Error("Leave request violates the company policy."),
        "Fallback.",
      ),
    ).toBe("Leave request violates the company policy.");
    expect(
      toUserMessage(
        new Error("Duplicate key achievements cannot be added twice."),
        "Fallback.",
      ),
    ).toBe("Duplicate key achievements cannot be added twice.");
    expect(
      toUserMessage(
        new Error("Permission denied: only managers can approve."),
        "Fallback.",
      ),
    ).toBe("Permission denied: only managers can approve.");
  });

  it("replaces Postgres wording that the broad matcher used to miss", () => {
    expect(
      toUserMessage(
        new Error("could not serialize access due to concurrent update"),
        "Fallback.",
      ),
    ).toBe("Fallback.");
    expect(
      toUserMessage(
        new Error("value too long for type character varying(10)"),
        "Fallback.",
      ),
    ).toBe("Fallback.");
    expect(toUserMessage(new Error("deadlock detected"), "Fallback.")).toBe(
      "Fallback.",
    );
    expect(
      toUserMessage(
        new Error('invalid input value for enum status: "archived"'),
        "Fallback.",
      ),
    ).toBe("Fallback.");
  });

  it("replaces other Postgres and PostgREST phrasings", () => {
    const raw = [
      'insert or update on table "payslips" violates foreign key constraint "payslips_run_fkey"',
      'new row for relation "leave" violates check constraint "leave_days_check"',
      'new row violates row-level security policy for table "payslips"',
      'relation "payslips" does not exist',
      'column "legacy_code" of relation "employees" does not exist',
      "Could not find the 'x' column of 'employees' in the schema cache",
    ];
    for (const message of raw) {
      expect(toUserMessage(new Error(message), "Fallback.")).toBe("Fallback.");
    }
  });

  it("looks up codes with own properties only", () => {
    for (const code of [
      "constructor",
      "toString",
      "__proto__",
      "hasOwnProperty",
    ]) {
      expect(toUserMessage({ code }, "Fallback.")).toBe("Fallback.");
      expect(
        toUserMessage(
          { code, message: "Leave balance is insufficient." },
          "Fallback.",
        ),
      ).toBe("Leave balance is insufficient.");
    }
  });

  it("uses the fallback for empty or unknown input", () => {
    expect(toUserMessage(undefined, "Fallback.")).toBe("Fallback.");
    expect(toUserMessage(null, "Fallback.")).toBe("Fallback.");
    expect(toUserMessage(new Error(""), "Fallback.")).toBe("Fallback.");
    expect(toUserMessage({}, "Fallback.")).toBe("Fallback.");
  });
});

describe("server-utils.server (REM-035, SRV-36)", () => {
  const saved: Record<string, string | undefined> = {};
  const keys = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"];

  beforeEach(() => {
    for (const k of keys) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
  });

  afterEach(() => {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it("admin() takes no fallback argument", () => {
    expect(serverUtils.admin.length).toBe(0);
  });

  it("admin() rejects when service credentials are missing (no RLS fallback)", async () => {
    const errorSpy = spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(serverUtils.admin()).rejects.toThrow(
        "The server database connection is not configured.",
      );
      const logged = errorSpy.mock.calls.flat().map(String).join("\n");
      expect(logged).toContain("SUPABASE_SERVICE_ROLE_KEY");
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("re-exports the shared fetchAll and dbError helpers", () => {
    expect(serverUtils.fetchAll).toBe(fetchAll);
    expect(serverUtils.dbError).toBe(dbError);
  });
});

// The rule is at error level (severity 2) now that every src/lib call site uses dbError; see
// eslint.config.js. The first Linter run loads the whole config and can take well over the default
// 5 s on a busy machine, so these tests get a longer timeout.
const LINT_TIMEOUT_MS = 60_000;

describe("eslint REM-035 rule (SRV-33)", () => {
  const lint = (code: string) =>
    new Linter({ configType: "flat" }).verify(
      code,
      eslintConfig as never,
      "src/lib/rem035-probe.ts",
    );

  it(
    "errors on throw new Error(error.message) in src/lib",
    () => {
      const messages = lint(
        "export function f(error: any) {\n  throw new Error(error.message);\n}\n",
      );
      const hit = messages.find((m) => m.ruleId === "no-restricted-syntax");
      expect(hit).toBeDefined();
      expect(hit?.severity).toBe(2);
      expect(hit?.message).toContain("dbError");
    },
    LINT_TIMEOUT_MS,
  );

  it(
    "errors on rethrowing a PostgREST error object in src/lib",
    () => {
      const messages = lint(
        "export function f(error: any) {\n  if (error) throw error;\n}\n",
      );
      expect(
        messages.some(
          (m) => m.ruleId === "no-restricted-syntax" && m.severity === 2,
        ),
      ).toBe(true);
    },
    LINT_TIMEOUT_MS,
  );

  it(
    "does not warn on throw dbError(...)",
    () => {
      const messages = lint(
        'import { dbError } from "@/lib/user-message";\nexport function f(error: any) {\n  throw dbError(error, "Could not save.");\n}\n',
      );
      expect(
        messages.filter((m) => m.ruleId === "no-restricted-syntax"),
      ).toEqual([]);
    },
    LINT_TIMEOUT_MS,
  );

  it(
    "catches LogicalExpression, TemplateLiteral, nested error, cast error, return new Error, and member rethrow",
    () => {
      const badSamples = [
        'export function f(insertError: any) { throw new Error(insertError?.message || "Failed."); }',
        "export function f(uploadErr: any) { throw new Error(`Upload failed: ${uploadErr.message}`); }",
        'export function f(invite: any) { throw new Error(invite.error.message || "Failed."); }',
        "export function f(failed: any) { throw new Error(`Job: ${failed.error.message}`); }",
        "export function f(cause: unknown) { throw new Error(`Load: ${(cause as any)?.message}`); }",
        "export function f(error: any) { return new Error(error.message); }",
        "export function f(failed: any) { if (failed?.error) throw failed.error; }",
        "export function f(err: any) { throw new Error(`Bad: ${err.message}`); }",
        "export function f(e: any) { throw new Error(e.message); }",
        "export function f(error: any) { throw new Error(friendly(error.message)); } function friendly(m: string) { return m; }",
      ];
      for (const sample of badSamples) {
        const messages = lint(sample);
        expect(
          messages.some(
            (m) => m.ruleId === "no-restricted-syntax" && m.severity === 2,
          ),
          `Expected REM-035 error for: ${sample}`,
        ).toBe(true);
      }
    },
    LINT_TIMEOUT_MS,
  );

  it(
    "enforces REM-035 inside src/features/** and allows non-DB validation messages",
    () => {
      const featureHits = new Linter({ configType: "flat" }).verify(
        "export function f(catalogue: any) { if (catalogue.error) throw new Error(catalogue.error.message); }\n",
        eslintConfig as never,
        "src/features/access/useAccess.ts",
      );
      expect(
        featureHits.some(
          (m) => m.ruleId === "no-restricted-syntax" && m.severity === 2,
        ),
      ).toBe(true);

      const goodSamples = [
        'export function f(validation: { message: string }) { throw new Error(validation.message ?? "Invalid."); }',
        'export function f(check: { message?: string }) { throw new Error(check.message ?? "Invalid."); }',
        'export function f(issue: { message?: string }) { throw new Error(issue?.message ?? "Invalid."); }',
        'export function f(err: any) { const msg = authErrorMessage(err.message); throw new Error(msg ?? "Failed."); } function authErrorMessage(_m: string) { return "Safe"; }',
        'export function f() { throw new Error("Fixed message."); }',
        "export function f(row: { message: string }) { throw new Error(row.message); }",
      ];
      for (const sample of goodSamples) {
        const messages = lint(sample);
        const hits = messages.filter(
          (m) => m.ruleId === "no-restricted-syntax",
        );
        expect(hits, `Unexpected REM-035 hit for: ${sample}`).toEqual([]);
      }
    },
    LINT_TIMEOUT_MS,
  );
});

describe("dbError: refusals our own database functions write for people (item 61)", () => {
  let errorSpy: ReturnType<typeof spyOn>;

  beforeEach(() => {
    errorSpy = spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    errorSpy.mockRestore();
  });

  const refused = (message: string) =>
    dbError({ code: "P0001", message }, "Fallback.").message;

  it("shows the reason", () => {
    for (const reason of [
      "You cannot approve or reject your own request.",
      "Payroll for September 2026 is finalized, so this day can't be corrected.",
      "Cannot finalize settlement: clearance checkpoints are still pending (IT laptop, ID card).",
    ]) {
      expect(refused(reason)).toBe(reason);
    }
  });

  it("hides a refusal that carries an id or an internal name", () => {
    for (const reason of [
      "employee 5b1c9a2e-7f30-4c1d-9b2a-0d6f3e8a1c44 cannot be deleted",
      "audit_logs is never subject to retention.",
      "check_in_at cannot be set to a forged timestamp far from current time.",
      "Unknown settlement figure gross.",
      "Retention is not implemented for record type notices.",
      'duplicate key value violates unique constraint "employees_code_key"',
    ]) {
      expect(refused(reason)).toBe("Fallback.");
    }
  });

  it("keeps other database codes hidden", () => {
    expect(
      dbError(
        { code: "XX000", message: "You cannot approve your own request." },
        "Fallback.",
      ).message,
    ).toBe("Fallback.");
  });

  const checked = (message: string) =>
    dbError({ code: "23514", message }, "Fallback.").message;

  it("shows a refusal raised as a check violation", () => {
    for (const reason of [
      "This comp-off credit has expired.",
      "Cannot remove the last active Admin account.",
    ]) {
      expect(checked(reason)).toBe(reason);
    }
  });

  it("hides what the database itself says about a failed check", () => {
    for (const reason of [
      'new row for relation "payslips" violates check constraint "payslips_net_check"',
      'value for domain pan violates check constraint "pan_format"',
      'check constraint "payslips_net_check" of relation "payslips" is violated by some row',
      "last_active_admin",
      "last_active_hr_admin",
    ]) {
      expect(checked(reason)).toBe("Fallback.");
    }
  });

  it("drops the parts written for developers", () => {
    expect(
      refused(
        "Concurrent modification: this request was already decided or advanced by another user.",
      ),
    ).toBe("This request was already decided or advanced by another user.");
    expect(
      checked(
        "Payroll for 2026-09-01 is finalized, so this request can't be decided here. Record it as a payroll adjustment in the next payroll period (ADR-0013).",
      ),
    ).toBe(
      "Payroll for 2026-09-01 is finalized, so this request can't be decided here. Record it as a payroll adjustment in the next payroll period.",
    );
  });
});
