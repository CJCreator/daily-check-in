import { describe, expect, it } from "bun:test";

import { publishStagedPdfs, stagedPayslipPdfPath } from "@/lib/payroll.server";

describe("PY-01: stagedPayslipPdfPath and publishStagedPdfs isolation", () => {
  it("(a) returns distinct per-attempt paths for the same employee and run", () => {
    const pathA = stagedPayslipPdfPath({
      employeeId: "emp-1",
      runId: "run-1",
      attemptId: "attempt-1",
    });
    const pathB = stagedPayslipPdfPath({
      employeeId: "emp-1",
      runId: "run-1",
      attemptId: "attempt-2",
    });

    expect(pathA).not.toBe(pathB);
    expect(pathA).toBe("emp-1/run-1/attempt-1.pdf");
    expect(pathB).toBe("emp-1/run-1/attempt-2.pdf");
  });

  it("(b) removes only the failed attempt's own uploaded paths and leaves other objects intact", async () => {
    const winnerPath = stagedPayslipPdfPath({
      employeeId: "emp-1",
      runId: "run-1",
      attemptId: "winner-attempt",
    });
    const loserPath = stagedPayslipPdfPath({
      employeeId: "emp-1",
      runId: "run-1",
      attemptId: "loser-attempt",
    });

    const storage = new Set<string>([winnerPath]);
    const removedBatches: string[][] = [];

    await expect(
      publishStagedPdfs({
        uploadAll: async (uploaded) => {
          storage.add(loserPath);
          uploaded.push({ id: "slip-1", path: loserPath });
        },
        commit: async () => {
          throw new Error("Run already published.");
        },
        setPdfUrl: async () => ({ error: null }),
        removeObjects: async (paths) => {
          removedBatches.push(paths);
          for (const p of paths) storage.delete(p);
        },
      }),
    ).rejects.toThrow("Run already published.");

    expect(removedBatches).toEqual([[loserPath]]);
    expect(storage.has(winnerPath)).toBe(true);
    expect(storage.has(loserPath)).toBe(false);
  });

  it("(c) logs cleanup failure and rethrows the original publish error", async () => {
    const originalError = new Error("publish RPC failed");
    const cleanupError = new Error("storage remove failed");
    const logged: unknown[][] = [];
    const realConsoleError = console.error;
    console.error = (...args: unknown[]) => {
      logged.push(args);
    };

    try {
      await expect(
        publishStagedPdfs({
          uploadAll: async (uploaded) => {
            uploaded.push({ id: "slip-1", path: "emp-1/run-1/attempt-1.pdf" });
          },
          commit: async () => {
            throw originalError;
          },
          setPdfUrl: async () => ({ error: null }),
          removeObjects: async () => {
            throw cleanupError;
          },
        }),
      ).rejects.toThrow("publish RPC failed");
    } finally {
      console.error = realConsoleError;
    }

    expect(logged.length).toBe(1);
    expect(logged[0]?.[0]).toContain("Could not remove staged payslip PDFs:");
    expect(logged[0]?.[1]).toBe(cleanupError);
  });
});
