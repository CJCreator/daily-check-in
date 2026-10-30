import { useCallback, useState } from "react";

import {
  chunkRows,
  COMMIT_CHUNK_SIZE,
  MAX_IMPORT_ROWS,
  parseBalancesCsv,
  summarizeCommit,
  type CommitInputRow,
  type CommitRowResult,
  type ParsedImportFile,
  type ValidatedRow,
} from "@/lib/balances-import";

export type ImportPhase =
  "choose" | "checking" | "preview" | "committing" | "done";

type PreviewFn = (args: {
  data: { rows: ParsedImportFile["rows"] };
}) => Promise<ValidatedRow[]>;
type CommitFn = (args: {
  data: { batchId: string; rows: CommitInputRow[] };
}) => Promise<CommitRowResult[]>;
type FinishFn = (args: {
  data: {
    batchId: string;
    fileRowCount: number;
    skipped: number;
    failed: number;
    changed: number;
    ignoredBlank: number;
  };
}) => Promise<{ written: number }>;

export type BalancesImportFns = {
  preview: PreviewFn;
  commit: CommitFn;
  finish: FinishFn;
};

/** The import as a small state machine: choose file, preview, commit in chunks, report. */
export function useBalancesImport(fns: BalancesImportFns) {
  const [phase, setPhase] = useState<ImportPhase>("choose");
  const [error, setError] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ParsedImportFile | null>(null);
  const [fileName, setFileName] = useState("");
  const [preview, setPreview] = useState<ValidatedRow[]>([]);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [results, setResults] = useState<CommitRowResult[]>([]);

  const reset = useCallback(() => {
    setPhase("choose");
    setError(null);
    setParsed(null);
    setFileName("");
    setPreview([]);
    setProgress({ done: 0, total: 0 });
    setResults([]);
  }, []);

  const choose = useCallback(
    async (file: File) => {
      setError(null);
      setFileName(file.name);
      const file_ = parseBalancesCsv(await file.text());
      if (file_.missingColumns.length > 0) {
        setError(`The file is missing: ${file_.missingColumns.join(", ")}.`);
        return;
      }
      if (file_.rows.length === 0) {
        setError(
          file_.ignoredBlank > 0
            ? "Every row has blank opening_days. Type the balances into the template first."
            : "The file has no data rows.",
        );
        return;
      }
      if (file_.rows.length > MAX_IMPORT_ROWS) {
        setError(
          `The file has more than ${MAX_IMPORT_ROWS} rows. Split it and upload in parts.`,
        );
        return;
      }
      setParsed(file_);
      setPhase("checking");
      try {
        setPreview(await fns.preview({ data: { rows: file_.rows } }));
        setPhase("preview");
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Could not check the file.",
        );
        setPhase("choose");
      }
    },
    [fns],
  );

  const commit = useCallback(async () => {
    if (!parsed) return;
    const batchId = crypto.randomUUID();
    const rawByLine = new Map(parsed.rows.map((r) => [r.line, r]));
    const toWrite: CommitInputRow[] = [];
    const out: CommitRowResult[] = [];
    for (const v of preview) {
      const base = {
        line: v.line,
        employeeCode: v.employeeCode,
        employeeName: v.employeeName,
        leaveCode: v.leaveCode,
        year: v.year,
      };
      if (v.status === "error") {
        out.push({
          ...base,
          outcome: "failed",
          message: `Not imported: ${v.message}`,
        });
      } else if (v.status === "no_change") {
        out.push({ ...base, outcome: "skipped", message: "No change." });
      } else {
        const raw = rawByLine.get(v.line);
        if (raw && v.current) {
          toWrite.push({
            ...raw,
            expected: {
              exists: v.current.exists,
              accrued: v.current.accrued,
              carriedForward: v.current.carriedForward,
            },
          });
        }
      }
    }
    setPhase("committing");
    setError(null);
    setProgress({ done: 0, total: toWrite.length });
    let done = 0;
    for (const chunk of chunkRows(toWrite, COMMIT_CHUNK_SIZE)) {
      try {
        out.push(...(await fns.commit({ data: { batchId, rows: chunk } })));
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "The request failed.";
        for (const r of chunk) {
          const v = preview.find((p) => p.line === r.line);
          out.push({
            line: r.line,
            employeeCode: v?.employeeCode ?? r.employeeCode,
            employeeName: v?.employeeName ?? "",
            leaveCode: v?.leaveCode ?? r.leaveCode,
            year: v?.year ?? null,
            outcome: "failed",
            message,
          });
        }
      }
      done += chunk.length;
      setProgress({ done, total: toWrite.length });
    }
    out.sort((a, b) => a.line - b.line);
    const counts = summarizeCommit(out);
    try {
      await fns.finish({
        data: {
          batchId,
          fileRowCount: parsed.fileRowCount,
          skipped: counts.skipped,
          failed: counts.failed,
          changed: counts.changed,
          ignoredBlank: parsed.ignoredBlank,
        },
      });
    } catch (err) {
      setError(
        `The balances were processed but the summary audit row failed: ${
          err instanceof Error ? err.message : "unknown error"
        }`,
      );
    }
    setResults(out);
    setPhase("done");
  }, [fns, parsed, preview]);

  return {
    phase,
    error,
    parsed,
    fileName,
    preview,
    progress,
    results,
    choose,
    commit,
    reset,
  };
}
