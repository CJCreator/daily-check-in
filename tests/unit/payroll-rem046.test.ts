/**
 * REM-046 step 2: value-based precondition on setPayslipDeduction (SRV-27), the fixed YTD
 * rebuild warning on finalize (SRV-34), and the staged PDF publish that writes pdf_url only
 * after the publish RPC succeeds (SRV-25). The helpers take their database and RPC as
 * arguments, so the tests use plain doubles and no mock.module.
 */
import { describe, expect, it } from "bun:test";

import {
  publishStagedPdfs,
  PDF_LINK_WARNING,
  runYtdRebuild,
  SAVE_DEDUCTION_FAILED_MESSAGE,
  STALE_PAYSLIP_MESSAGE,
  updatePayslipDeductionCas,
  YTD_REBUILD_WARNING,
  type StagedPayslipPdf,
} from "@/lib/payroll.server";

type Call = { op: string; args: unknown[] };

/** The chained query builder the payslip double answers; only the calls the code under test makes. */
type QueryDouble = {
  update(values: unknown): QueryDouble;
  eq(column: string, value: unknown): QueryDouble;
  is(column: string, value: unknown): QueryDouble;
  select(columns: string): Promise<{
    data: { id: string }[] | null;
    error: { message: string } | null;
  }>;
};

/** A payslips query double: records each chained call and answers the final select. */
function payslipDb(opts: { matches?: boolean; error?: string }) {
  const calls: Call[] = [];
  const builder: QueryDouble = {
    update(values: unknown) {
      calls.push({ op: "update", args: [values] });
      return builder;
    },
    eq(column: string, value: unknown) {
      calls.push({ op: "eq", args: [column, value] });
      return builder;
    },
    is(column: string, value: unknown) {
      calls.push({ op: "is", args: [column, value] });
      return builder;
    },
    select(columns: string) {
      calls.push({ op: "select", args: [columns] });
      if (opts.error)
        return Promise.resolve({ data: null, error: { message: opts.error } });
      return Promise.resolve({
        data: opts.matches === false ? [] : [{ id: "p1" }],
        error: null,
      });
    },
  };
  const db = {
    from(table: string) {
      calls.push({ op: "from", args: [table] });
      return builder;
    },
  };
  return {
    db: db as unknown as Parameters<typeof updatePayslipDeductionCas>[0],
    calls,
  };
}

const STORED = {
  deduction_pf: "100.00",
  deduction_esi: null,
  deduction_pt: "0",
  deduction_tds: "0",
  deduction_other: "50.00",
  total_deductions: "150.00",
};

describe("SRV-27: setPayslipDeduction compares the stored values before writing", () => {
  it("conditions the write on every stored deduction and total", async () => {
    const { db, calls } = payslipDb({ matches: true });
    await updatePayslipDeductionCas(db, "p1", STORED, {
      deduction_pf: 120,
      total_deductions: 170,
    });
    expect(calls[0]).toEqual({ op: "from", args: ["payslips"] });
    expect(calls[1]).toEqual({
      op: "update",
      args: [{ deduction_pf: 120, total_deductions: 170 }],
    });
    expect(calls[2]).toEqual({ op: "eq", args: ["id", "p1"] });
    const filters = calls.filter((c) => c.op === "eq" || c.op === "is");
    expect(filters).toEqual([
      { op: "eq", args: ["id", "p1"] },
      { op: "eq", args: ["deduction_pf", "100.00"] },
      { op: "is", args: ["deduction_esi", null] },
      { op: "eq", args: ["deduction_pt", "0"] },
      { op: "eq", args: ["deduction_tds", "0"] },
      { op: "eq", args: ["deduction_other", "50.00"] },
      { op: "eq", args: ["total_deductions", "150.00"] },
    ]);
    expect(calls.at(-1)).toEqual({ op: "select", args: ["id"] });
  });

  it("a row that changed since it was read is refused with a fixed message", async () => {
    const { db } = payslipDb({ matches: false });
    await expect(
      updatePayslipDeductionCas(db, "p1", STORED, { deduction_pf: 120 }),
    ).rejects.toThrow(STALE_PAYSLIP_MESSAGE);
    expect(STALE_PAYSLIP_MESSAGE).toMatch(/reload/i);
  });

  it("a database error is replaced by a fixed message with no database text", async () => {
    const { db } = payslipDb({
      error: 'column "deduction_pf" of relation "payslips_v2" does not exist',
    });
    const err = await updatePayslipDeductionCas(db, "p1", STORED, {
      deduction_pf: 120,
    }).catch((e: unknown) => e as Error);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe(SAVE_DEDUCTION_FAILED_MESSAGE);
    expect((err as Error).message).not.toMatch(/payslips_v2|column/);
  });
});

/** A publish double that records the order of the steps it is asked to run. */
function publishRecorder(opts: {
  uploads: StagedPayslipPdf[];
  rpcError?: string;
  failUrlFor?: string;
  failUpload?: boolean;
  failRemove?: boolean;
}) {
  const order: string[] = [];
  const removed: string[][] = [];
  const io = {
    uploadAll: async (uploaded: StagedPayslipPdf[]) => {
      order.push("upload");
      for (const item of opts.uploads) {
        uploaded.push(item);
        if (opts.failUpload && item.id === opts.uploads.at(-1)!.id) {
          throw new Error("Could not generate payslip PDFs: bucket full");
        }
      }
    },
    commit: async () => {
      order.push("rpc");
      if (opts.rpcError) throw new Error(opts.rpcError);
    },
    setPdfUrl: async (item: StagedPayslipPdf) => {
      order.push(`url:${item.id}`);
      return opts.failUrlFor === item.id
        ? { error: { message: "write refused" } }
        : { error: null };
    },
    removeObjects: async (paths: string[]) => {
      order.push("remove");
      removed.push(paths);
      if (opts.failRemove) throw new Error("storage down");
      return undefined;
    },
  };
  return { io, order, removed };
}

const TWO_PDFS: StagedPayslipPdf[] = [
  { id: "p1", path: "e1/run.pdf" },
  { id: "p2", path: "e2/run.pdf" },
];

describe("SRV-25: publish stages PDFs and commits pdf_url only after the RPC", () => {
  it("runs upload, then the RPC, then writes pdf_url", async () => {
    const { io, order, removed } = publishRecorder({ uploads: TWO_PDFS });
    const result = await publishStagedPdfs(io);
    expect(order).toEqual(["upload", "rpc", "url:p1", "url:p2"]);
    expect(result).toEqual({ count: 2, pdfLinkWarning: null });
    expect(removed).toEqual([]);
  });

  it("a failed RPC removes the staged objects and writes no pdf_url", async () => {
    const { io, order, removed } = publishRecorder({
      uploads: TWO_PDFS,
      rpcError: "Finalize the run before publishing it.",
    });
    await expect(publishStagedPdfs(io)).rejects.toThrow(
      "Finalize the run before publishing it.",
    );
    expect(order).toEqual(["upload", "rpc", "remove"]);
    expect(removed).toEqual([["e1/run.pdf", "e2/run.pdf"]]);
  });

  it("a failed staging step removes the objects already uploaded and skips the RPC", async () => {
    const { io, order, removed } = publishRecorder({
      uploads: TWO_PDFS,
      failUpload: true,
    });
    await expect(publishStagedPdfs(io)).rejects.toThrow("bucket full");
    expect(order).toEqual(["upload", "remove"]);
    expect(removed[0]).toEqual(["e1/run.pdf", "e2/run.pdf"]);
  });

  it("a failed cleanup does not hide the publish error", async () => {
    const { io } = publishRecorder({
      uploads: TWO_PDFS,
      rpcError: "Finalize the run before publishing it.",
      failRemove: true,
    });
    await expect(publishStagedPdfs(io)).rejects.toThrow(
      "Finalize the run before publishing it.",
    );
  });

  it("a failed pdf_url write after a successful publish is reported, not thrown", async () => {
    const { io } = publishRecorder({ uploads: TWO_PDFS, failUrlFor: "p2" });
    const result = await publishStagedPdfs(io);
    expect(result).toEqual({ count: 2, pdfLinkWarning: PDF_LINK_WARNING });
  });
});

describe("SRV-34: a YTD rebuild failure is surfaced as a fixed message", () => {
  it("returns the fixed warning and keeps the raw text out of it", async () => {
    const result = await runYtdRebuild(async () => {
      throw new Error(
        "duplicate key value violates unique constraint ytd_pkey",
      );
    });
    expect(result.ytdWarning).toBe(YTD_REBUILD_WARNING);
    expect(result.ytdWarning).not.toMatch(/ytd_pkey|duplicate key/);
    expect(result.ytdRowsUpdated).toBe(0);
    // The raw reason stays available for the audit row.
    expect(result.ytdError).toContain("ytd_pkey");
  });

  it("reports no warning when the rebuild succeeds", async () => {
    const result = await runYtdRebuild(async () => 3);
    expect(result).toEqual({
      ytdRowsUpdated: 3,
      ytdError: null,
      ytdWarning: null,
    });
  });
});
