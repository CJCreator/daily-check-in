import { describe, it, expect, beforeEach, afterEach, spyOn } from "bun:test";

import { dbError, toUserMessage } from "../../src/lib/user-message";
import * as serverUtils from "../../src/lib/server-utils.server";
import { fetchAll } from "../../src/lib/fetch-all";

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
