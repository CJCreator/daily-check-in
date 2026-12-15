/**
 * Behaviour test: sensitive salary and audit server functions must run the Two-Step Sign-In check
 * before they read any data (SEC-01), and bulk uploads need a permission first (SEC-08).
 * The employee functions are tested in two-step-employee-functions.test.ts.
 *
 * Server functions only run inside the Start runtime, so createServerFn is replaced with a small
 * builder that calls the handler directly. The modules the handlers touch are replaced too, and the
 * fake database records any read, so a test fails if data is read before the check.
 */
import { beforeAll, describe, expect, it, mock } from "bun:test";

const TWO_STEP_MESSAGE = "TWO_STEP_REQUIRED_FOR_TEST";
const reads: string[] = [];
let rpcAnswer = true;
let twoStepCalls = 0;

type Handler = (opts: { data: unknown; context: unknown }) => unknown;

mock.module("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validator: ((input: unknown) => unknown) | null = null;
    const builder = {
      middleware: () => builder,
      validator: (fn: (input: unknown) => unknown) => {
        validator = fn;
        return builder;
      },
      handler:
        (handler: Handler) => (opts: { data?: unknown; context: unknown }) =>
          handler({
            data: validator ? validator(opts.data) : opts.data,
            context: opts.context,
          }),
    };
    return builder;
  },
}));

mock.module("@/integrations/supabase/auth-middleware", () => ({
  requireSupabaseAuth: {},
}));

mock.module("@/lib/mfa.server", () => ({
  requireTwoStepSession: async () => {
    twoStepCalls += 1;
    throw new Error(TWO_STEP_MESSAGE);
  },
}));

const recordingAdmin = {
  from: (table: string) => {
    reads.push(`admin:${table}`);
    return {};
  },
};

mock.module("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: recordingAdmin,
}));

function fakeContext() {
  return {
    userId: "00000000-0000-0000-0000-000000000001",
    claims: { aal: "aal1" },
    supabase: {
      rpc: async () => ({ data: rpcAnswer, error: null }),
      from: (table: string) => {
        reads.push(`user:${table}`);
        return {};
      },
    },
  };
}

type Callable = (opts: {
  data?: unknown;
  context: unknown;
}) => Promise<unknown>;

let commitSalaryBatch: Callable;
let listAuditLogs: Callable;
let exportAuditLogs: Callable;
let parseBulkUploadFile: Callable;
let parseHolidayUploadFile: Callable;

beforeAll(async () => {
  const bulkSalaries = await import("@/lib/bulk-salaries.functions");
  const audit = await import("@/lib/audit-log.functions");
  const bulkUpload = await import("@/lib/bulk-upload.functions");
  commitSalaryBatch = bulkSalaries.commitSalaryBatch as unknown as Callable;
  listAuditLogs = audit.listAuditLogs as unknown as Callable;
  exportAuditLogs = audit.exportAuditLogs as unknown as Callable;
  parseBulkUploadFile = bulkUpload.parseBulkUploadFile as unknown as Callable;
  parseHolidayUploadFile =
    bulkUpload.parseHolidayUploadFile as unknown as Callable;
});

const twoStepCases: Array<[string, () => Callable, unknown]> = [
  [
    "commitSalaryBatch",
    () => commitSalaryBatch,
    { batchId: "b1", rowNumbers: [] },
  ],
  ["listAuditLogs", () => listAuditLogs, { filters: {}, cursor: null }],
  ["exportAuditLogs", () => exportAuditLogs, { filters: {} }],
];

describe("two-step sign-in is required before sensitive reads", () => {
  for (const [name, getFn, input] of twoStepCases) {
    it(`${name} rejects when the second sign-in step is missing, before any read`, async () => {
      reads.length = 0;
      rpcAnswer = true;
      twoStepCalls = 0;
      await expect(
        getFn()({ data: input, context: fakeContext() }),
      ).rejects.toThrow(TWO_STEP_MESSAGE);
      expect(twoStepCalls).toBe(1);
      expect(reads).toEqual([]);
    });
  }
});

describe("bulk uploads need a permission before they parse (SEC-08)", () => {
  it("parseBulkUploadFile refuses a caller without people.edit and reads nothing", async () => {
    reads.length = 0;
    rpcAnswer = false;
    await expect(
      parseBulkUploadFile({
        data: { specKey: "employees", contentBase64: "UEsDBA==" },
        context: fakeContext(),
      }),
    ).rejects.toThrow("Only HR Admins can perform this action.");
    expect(reads).toEqual([]);
    rpcAnswer = true;
  });

  it("parseHolidayUploadFile refuses a caller without policies.manage and reads nothing", async () => {
    reads.length = 0;
    rpcAnswer = false;
    await expect(
      parseHolidayUploadFile({
        data: { specKey: "holidays", contentBase64: "UEsDBA==" },
        context: fakeContext(),
      }),
    ).rejects.toThrow("Only HR Admins can perform this action.");
    expect(reads).toEqual([]);
    rpcAnswer = true;
  });
});
